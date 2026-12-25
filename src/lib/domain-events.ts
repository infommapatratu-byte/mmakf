// The domain event spine — the federation's internal data feed.
//
// Every significant state change is appended here ONCE, and consumers read from
// the feed rather than each polling its own tables. That is what lets
// notifications, analytics, the live scoreboard and any future mobile app agree
// with one another instead of each computing its own version of the truth. When
// two surfaces disagree about whether a result is final, the argument is settled
// by the feed, not by whichever query ran most recently.
//
// FOUR PROPERTIES THIS MODULE IS BUILT AROUND:
//
//  1. APPEND-ONLY. There is no update path and no delete path for an event in
//     this file, on purpose. A wrong event is corrected by appending a corrective
//     event, never by rewriting history — a consumer that already acted on the
//     original must be able to see what it acted on.
//
//  2. CLASSIFICATION IS MANDATORY AND FAILS CLOSED. Every event carries a
//     data_class. An event type may not be published BELOW the floor its
//     catalogue entry declares, so a safeguarding event cannot be marked public
//     by a careless caller. Reads are clamped to the caller's clearance; nothing
//     above it is returned, ever.
//
//  3. EACH CONSUMER OWNS ITS OWN CURSOR. A consumer that throws stops at the
//     failing event and does not advance past it, and it cannot stall any other
//     consumer, because no consumer shares state with another.
//
//  4. DELIVERY IS AT-LEAST-ONCE FOR EVENTS THE CURSOR CAN SEE, AND THIS MODULE
//     SAYS WHERE THAT ENDS RATHER THAN PRETENDING IT DOES NOT. The cursor is
//     written after the batch, so a process killed mid-batch re-delivers and
//     handlers must be idempotent. The cursor is an `id` watermark, and `id` is
//     allocated at the START of a publish rather than at its commit, so an event
//     can become visible BELOW a cursor that has already passed it and never be
//     delivered at all. See `consume()` — the gap is named there, with what it
//     would take to close it, because a consumer silently missing one event is
//     the failure this whole module exists to prevent.
//
// WHY PUBLISHING IS NOT AUTHORISATION-GATED, when every other module gates first:
// `publish()` records a fact that an already-authorised mutation has produced.
// The authorisation happened at the mutation. Gating here would let a permission
// gap silently drop an event, and a feed that is missing events is worse than one
// a caller was not entitled to write to — every downstream surface would then be
// quietly wrong, with nothing to show that it was. The gate that matters for the
// feed is on the READ side, and it is `readFeed()`.

import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCan, can, canAnywhere, type Principal } from '@/lib/rbac';
import { isUniqueViolation } from '@/db/pgerror';
import { log } from '@/lib/observability';

type DB = any; // drizzle client (postgres.js in prod, PGlite in tests)

export class DomainEventError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainEventError';
    this.code = code;
  }
}

// ─── Classification ─────────────────────────────────────────────────────────

/** Derived from the schema enum rather than restated, so the two cannot drift. */
export type Classification = (typeof s.dataClass.enumValues)[number];

/**
 * The sensitivity ladder. Typed as `Record<Classification, number>`, which makes
 * the compiler reject a new data_class value that nobody has placed on the
 * ladder — the alternative is a new classification silently ranking as
 * `undefined` and comparing false against everything, i.e. failing OPEN.
 */
const RANK: Record<Classification, number> = {
  public: 0,
  member: 1,
  official: 2,
  confidential: 3,
  restricted: 4,
  highly_restricted: 5,
};

export const CLASSIFICATIONS = Object.keys(RANK) as Classification[];

/** The most restrictive level there is. Used wherever a default is needed. */
export const MOST_RESTRICTIVE: Classification = 'highly_restricted';

/**
 * Events above this are never given a public projection, whatever their
 * catalogue entry says. A second, independent gate: `publicFields` is a
 * developer's declaration, and this is the check that survives a mistaken one.
 */
const PUBLIC_PROJECTION_CEILING: Classification = 'member';

function atMost(a: Classification, b: Classification): Classification {
  return RANK[a] <= RANK[b] ? a : b;
}

// ─── The event catalogue ────────────────────────────────────────────────────

export interface EventTypeSpec {
  /**
   * The LEAST restrictive classification this event may be published at.
   * Publishing below it is refused. Publishing above it is allowed — a producer
   * may always be more careful than the catalogue requires.
   */
  floor: Classification;
  /**
   * ALLOWLIST of payload PATHS that may reach a public surface.
   *
   * An allowlist, never a denylist: a denylist fails open the day a producer
   * adds a field nobody remembered to exclude, and that field is exactly the one
   * that will turn out to be a date of birth. A path not named here does not
   * appear in the public projection, and a producer using different key names
   * simply gets a smaller projection rather than a leak.
   *
   * THE ALLOWLIST APPLIES AT EVERY DEPTH, not just the top level. Naming a bare
   * key allows it ONLY when its value is a JSON scalar, or an array of scalars.
   * The moment a value is an object — or an array containing objects — its
   * contents have not been declared, and undeclared contents are precisely what
   * leaks: `placings: [{ place, personId, dateOfBirth }]` would have carried a
   * date of birth onto a scoreboard under a one-word allowlist entry.
   *
   * To publish inside a structure, declare the paths: 'placings.place' names
   * `place` on each element of `placings` and nothing else. A structure with no
   * declared paths is WITHHELD, and named in the projection's `withheld` list so
   * the omission is visible rather than silent. Which sub-fields of a result,
   * a draw or a certificate MMAKF publishes is the federation's editorial
   * decision; where it has not made one, this module publishes nothing and says
   * so, rather than guessing on the federation's behalf.
   *
   * Empty means the event has NO public form at all.
   */
  publicFields: readonly string[];
  /**
   * The payload keys a CONSUMER is entitled to rely on.
   *
   * Not a validator and not a schema — the payload may carry more, and often
   * should. This is the contract between a producer and the consumers named
   * below: if `notifications` resolves a recipient from `personId`, then
   * `personId` is declared here and a producer that stops sending it has broken
   * something a test can name. Declared only where a consumer actually reads
   * the payload; an event nothing consumes has no contract to keep.
   *
   * WHY THIS EXISTS AT ALL. The whole defect this registry was extended to fix
   * was three modules using three names for one fact. Naming the fact was not
   * enough — `APPROVAL_REQUESTED` matched by name while the consumer read
   * `requestedByUserId` from a payload whose producer wrote `requester.userId`,
   * so the requester was notified of their own request. A name agreement with
   * no payload agreement is still a mismatch, just a quieter one.
   */
  payload?: readonly string[];
  /**
   * The consumers that act on this event, by name.
   *
   * A consumer name here is the same string its cursor is kept under, so
   * `cursorReport()` and this table can be read against each other. An empty or
   * absent list means the event is on the feed for the record and for the
   * generic feed readers, and nothing acts on it — which is a legitimate state
   * and is different from a consumer that was meant to exist and does not.
   */
  consumers?: readonly string[];
  /** What the event means, one line — this is the feed's documentation. */
  means: string;
}

/**
 * Every consumer that owns a cursor on this feed.
 *
 * Declared here so `catalogueDefects()` can reject an event that names a
 * consumer nobody runs — the failure mode being an event type wired to a
 * consumer that was renamed or never written, which looks exactly like a
 * working link until somebody checks.
 */
export const CONSUMERS = {
  notifications: 'Turns a domain event into notification rows — src/lib/notifications.ts.',
} as const;

export type ConsumerName = keyof typeof CONSUMERS;

/**
 * Every event the federation publishes.
 *
 * A union type, so a typo in an event name is a compile error rather than an
 * event nobody is subscribed to. Adding a producer means adding a line here
 * first, which is the point: the feed's vocabulary is reviewed in one place.
 *
 * Floors are set conservatively. Where it is genuinely MMAKF's decision whether
 * something is published — whether a grading calendar is advertised, whether a
 * disciplinary sanction is named — the floor stays internal and the federation
 * can expose the public form deliberately through a surface that says so. An
 * unset editorial policy is not licence to guess.
 */
export const EVENT_TYPES = {
  // People and membership
  PERSON_REGISTERED: {
    floor: 'member', publicFields: [],
    means: 'A person record was created.',
  },
  MEMBERSHIP_CREATED: {
    floor: 'member', publicFields: [],
    means: 'A membership was issued for a person in a category.',
  },
  MEMBERSHIP_RENEWED: {
    floor: 'member', publicFields: [],
    means: 'An existing membership was extended to a new validity period.',
  },
  MEMBERSHIP_REVOKED: {
    floor: 'official', publicFields: [],
    means: 'A membership was revoked, with a recorded reason.',
  },
  /**
   * A membership is approaching its end date.
   *
   * On the catalogue because `NOTIFIABLE` has always named it and a name the
   * allow-list expects but the catalogue refuses is an event that can never be
   * published — `publish()` rejects an unknown type outright.
   *
   * IT NOW HAS A PRODUCER: `raiseRenewalNotices()` in
   * src/db/programme-lifecycle.ts, a scheduled sweep over the ENTITLEMENT that
   * paid for the membership, joined to `memberships.valid_to` for the
   * authoritative end date. Two things about it are worth knowing here.
   *
   * How many days of notice MMAKF gives is still federation policy nobody has
   * set, so the sweep takes the window as an argument and REFUSES to run without
   * one rather than defaulting to a number this system chose. And the sweep
   * publishes nothing for an entitlement it cannot resolve a person for —
   * `resolveRecipients('subject')` falls back to the entity id, so an event
   * without `personId` would address the notice to whoever shares an id with the
   * membership.
   */
  MEMBERSHIP_EXPIRING: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'membershipId', 'expiresOn'],
    consumers: ['notifications'],
    means: 'A membership is within its renewal window and has not been renewed.',
  },
  /**
   * The same fact about everything a payment buys that is NOT a membership — a
   * course enrolment running out, a credential with an end date on it.
   *
   * Its own type rather than a widened MEMBERSHIP_EXPIRING, because a consumer
   * counting lapsing memberships must not be handed expiring course access, and
   * because the member-facing wording for the two is not the same sentence.
   */
  ENTITLEMENT_EXPIRING: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'entitlementId', 'subject', 'expiresOn'],
    consumers: ['notifications'],
    means: 'An entitlement is within its renewal window and has not been renewed.',
  },

  // Grading, ranks and certificates
  GRADING_SCHEDULED: {
    floor: 'member', publicFields: [],
    means: 'A grading event was placed on the calendar.',
  },
  GRADING_APPROVED: {
    floor: 'official', publicFields: [],
    payload: ['personId', 'candidateId', 'outcome'],
    consumers: ['notifications'],
    means: 'A panel decision was recorded for a candidate.',
  },
  GRADING_LOCKED: {
    floor: 'official', publicFields: [],
    means: 'A grading was locked; its scores and decisions are now immutable.',
  },
  RANK_AWARDED: {
    floor: 'member',
    // The public register already shows holder, grade and provenance; nothing
    // here is wider than that surface.
    publicFields: ['federationId', 'gradeLabel', 'kind', 'awardedOn', 'provenance'],
    means: 'A rank record became active for a person.',
  },
  CERTIFICATE_ISSUED: {
    floor: 'member',
    publicFields: ['certificateNo', 'grade', 'awardedOn', 'issuingAuthority', 'provenance'],
    payload: ['personId', 'certificateId', 'certificateNo'],
    consumers: ['notifications'],
    means: 'A certificate was issued against a recorded pass.',
  },
  CERTIFICATE_REVOKED: {
    floor: 'member',
    // Revocation is deliberately visible: a credential that merely disappeared
    // would be indistinguishable from one that never existed, which is exactly
    // what someone presenting a revoked certificate would prefer.
    //
    // The REASON is deliberately NOT public. It is free text written by an
    // official and can name a disciplinary or safeguarding matter, a third
    // party, or a minor; whether the federation names why a credential was
    // withdrawn is an editorial decision MMAKF has not made, and an allowlist
    // cannot bound what a human typed into a free-text field. The FACT of
    // revocation is what protects the person checking the credential, and that
    // is what travels. When the federation decides, it adds the path here.
    publicFields: ['certificateNo', 'revokedOn'],
    payload: ['personId', 'certificateId', 'certificateNo'],
    consumers: ['notifications'],
    means: 'A certificate was revoked, with a recorded reason.',
  },

  // Competition
  COMPETITION_SANCTIONED: {
    floor: 'member',
    publicFields: ['competitionId', 'code', 'title', 'startsOn', 'venue'],
    means: 'A competition was sanctioned by the federation.',
  },
  ENTRY_CREATED: {
    floor: 'member', publicFields: [],
    means: 'An entry was lodged for a competitor or team in a category.',
  },
  /**
   * Named ENTRY_CONFIRMED, not ENTRY_ACCEPTED.
   *
   * The entry table's own terminal state for a clean entry is `confirmed`, and
   * `NOTIFIABLE` has always listed ENTRY_CONFIRMED. The catalogue said
   * ENTRY_ACCEPTED, so the producer, the store and the notification allow-list
   * were three vocabularies for one fact and no message could ever be matched
   * to it. Renamed at the definition rather than bridged by a translation
   * table: a second name for a fact is how the mismatch comes back.
   */
  ENTRY_CONFIRMED: {
    floor: 'member', publicFields: [],
    payload: ['entryId', 'personId', 'competitionId', 'categoryId'],
    consumers: ['notifications'],
    means: 'An entry was confirmed after eligibility review and any fee due.',
  },
  ENTRY_REJECTED: {
    floor: 'member', publicFields: [],
    means: 'An entry was refused, with the eligibility evidence recorded.',
  },
  DRAW_PUBLISHED: {
    floor: 'member',
    // The seed travels with the public form on purpose: a draw nobody can
    // reproduce is a draw nobody can challenge.
    publicFields: ['drawId', 'competitionId', 'categoryId', 'publishedAt', 'randomSeed'],
    payload: ['drawId', 'competitionId', 'categoryId'],
    consumers: ['notifications'],
    means: 'A draw was published and is reproducible from its seed.',
  },
  MATCH_STARTED: {
    floor: 'member',
    publicFields: ['matchId', 'competitionId', 'categoryId', 'round', 'tatami'],
    means: 'A match was started on a tatami.',
  },
  MATCH_COMPLETED: {
    floor: 'member',
    publicFields: ['matchId', 'competitionId', 'categoryId', 'round', 'winnerEntryId', 'scoreAka', 'scoreAo'],
    means: 'A match finished and its outcome was recorded.',
  },
  RESULT_FINALIZED: {
    floor: 'member',
    publicFields: ['competitionId', 'categoryId', 'placings', 'finalizedAt'],
    payload: ['competitionId', 'categoryId'],
    consumers: ['notifications'],
    means: 'A category result was finalised. From this point the record is locked.',
  },
  RESULT_CORRECTED: {
    floor: 'member',
    // A correction supersedes rather than edits, so the public form must name
    // the result it replaces or the change cannot be explained.
    publicFields: ['competitionId', 'categoryId', 'supersedesResultId', 'placings', 'correctedAt'],
    means: 'A finalised result was superseded by a correction, under recorded authority.',
  },
  PROTEST_LODGED: {
    floor: 'official', publicFields: [],
    means: 'A protest was lodged against a match or a decision.',
  },
  PROTEST_DECIDED: {
    floor: 'official', publicFields: [],
    means: 'A protest was decided.',
  },
  RANKING_UPDATED: {
    floor: 'member',
    publicFields: ['rankingPeriodId', 'rulesetId', 'categoryId', 'publishedAt'],
    payload: ['rankingPeriodId'],
    consumers: ['notifications'],
    means: 'A ranking period was recalculated and published.',
  },
  SQUAD_SELECTED: {
    floor: 'official', publicFields: [],
    means: 'A national squad selection was recorded.',
  },

  // Units and affiliation
  AFFILIATION_APPLIED: {
    floor: 'official', publicFields: [],
    means: 'A dojo or unit applied for affiliation.',
  },
  AFFILIATION_CHARTERED: {
    floor: 'member',
    publicFields: ['unitType', 'code', 'name', 'charteredOn'],
    means: 'A unit was chartered or a dojo affiliated.',
  },
  AFFILIATION_LAPSED: {
    floor: 'member',
    publicFields: ['unitType', 'code', 'lapsedOn'],
    means: 'An affiliation or charter lapsed or was withdrawn.',
  },
  /**
   * The warning before AFFILIATION_LAPSED. Same standing as
   * MEMBERSHIP_EXPIRING: named by `NOTIFIABLE`, no producer yet, and the
   * catalogue entry is what makes writing one a single change.
   */
  AFFILIATION_EXPIRING: {
    floor: 'official', publicFields: [],
    payload: ['unitId', 'unitType', 'expiresOn'],
    consumers: ['notifications'],
    means: 'A unit affiliation is within its renewal window and has not been renewed.',
  },

  // Broadcast, live and education
  LIVE_STARTED: {
    floor: 'member',
    publicFields: ['channel', 'title', 'startedAt', 'watchUrl'],
    payload: ['courseId'],
    consumers: ['notifications'],
    means: 'A live broadcast or live class went on air.',
  },

  // Reminders (src/db/engagement-reminders.ts), published by the 5-minute
  // notify cron, once each (a correlation id per occurrence). Routine notices
  // under the communication policy: in the app and on WhatsApp, not email.
  LIVE_CLASS_SOON: {
    floor: 'member', publicFields: [],
    payload: ['courseId', 'liveClassId', 'title', 'startsAt', 'when'],
    consumers: ['notifications'],
    means: 'A live class on a course starts within the hour; the learners enrolled on the course are reminded.',
  },
  CLASS_SESSION_REMINDER: {
    floor: 'member', publicFields: [],
    payload: ['sessionId', 'className', 'startsAt', 'when', 'bring'],
    consumers: ['notifications'],
    means: 'A class someone holds a place on starts within a day; they are reminded, with what to bring.',
  },
  EVENT_ENTRY_SOON: {
    floor: 'member', publicFields: [],
    payload: ['eventId', 'title', 'kind', 'startsOn', 'venue', 'bring'],
    consumers: ['notifications'],
    means: 'A competition, camp, grading or course someone has entered starts within three days; they are reminded, with what to bring.',
  },
  COURSE_NUDGE: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'courseId', 'enrolmentId', 'courseTitle', 'nextLesson'],
    consumers: ['notifications'],
    means: 'A learner has not opened an active course for a week; they are shown where to pick it up (at most once every three weeks per course).',
  },
  LIVE_ENDED: {
    floor: 'member',
    publicFields: ['channel', 'title', 'endedAt'],
    means: 'A live broadcast or live class ended.',
  },
  BROADCAST_PUBLISHED: {
    floor: 'member',
    publicFields: ['channel', 'title', 'publishedAt', 'watchUrl'],
    means: 'A recording was published to a channel.',
  },
  COURSE_ENROLLED: {
    floor: 'member', publicFields: [],
    means: 'A person enrolled on a course.',
  },
  LESSON_COMPLETED: {
    floor: 'member', publicFields: [],
    means: 'A person completed a lesson.',
  },
  QUIZ_ATTEMPTED: {
    floor: 'member', publicFields: [],
    means: 'A quiz attempt was recorded.',
  },

  // Governance
  DOCUMENT_PUBLISHED: {
    floor: 'member',
    publicFields: ['code', 'title', 'version', 'effectiveFrom'],
    means: 'A version of an official document was published.',
  },
  DOCUMENT_SUPERSEDED: {
    floor: 'member',
    publicFields: ['code', 'version', 'supersededBy'],
    means: 'A document version was superseded by a later one.',
  },
  MEETING_MINUTES_APPROVED: {
    floor: 'official', publicFields: [],
    means: 'Minutes of a meeting were approved.',
  },
  RESOLUTION_RECORDED: {
    floor: 'official', publicFields: [],
    means: 'A resolution was recorded with its outcome.',
  },

  // Money. Confidential throughout: an order names a person and an amount.
  /**
   * An institution agreed to a quoted figure.
   *
   * Its own type rather than a reuse of ORDER_PAID, because it is the moment
   * the federation acquires a RECEIVABLE and nothing has been paid yet. A
   * consumer counting income must not find agreements in the total, and a
   * consumer chasing unpaid invoices needs precisely this event and cannot get
   * it from ORDER_PAID, which by definition never fires for the ones that go
   * unpaid.
   *
   * Confidential, and not because the amount is embarrassing. The payload names
   * an institution, a person at that institution and a sum together, which is a
   * sharper disclosure about a third party than any of the three alone.
   */
  QUOTE_ACCEPTED: {
    floor: 'confidential', publicFields: [],
    payload: ['quoteId', 'quoteVersionId', 'institutionId', 'totalMinor', 'currency'],
    means: 'An institution accepted a quotation at a specific figure, which the federation recorded with its evidence.',
  },
  /**
   * An accepted quotation became payable: an order, an invoice and — where a
   * gateway is configured — a payment link.
   *
   * NOT a claim that money can actually move. The payload's `blockedReason`
   * says so when it cannot, which today it always does: MMAKF has no configured
   * payment provider, so the order and the invoice exist and the link is a page
   * that reports how to pay instead of a checkout. An event type that could only
   * be published on success would have made the federation's real state
   * invisible to every consumer.
   */
  QUOTE_PAYMENT_LINK_ISSUED: {
    floor: 'confidential', publicFields: [],
    payload: ['quoteVersionId', 'orderId', 'orderNo', 'amountMinor', 'currency', 'provider', 'blockedReason'],
    means: 'An accepted quotation was turned into an order and an invoice, with a payment link where a provider is configured.',
  },
  ORDER_PAID: {
    floor: 'confidential', publicFields: [],
    means: 'An order was marked paid against a verified capture.',
  },
  PAYMENT_FAILED: {
    floor: 'confidential', publicFields: [],
    means: 'A payment attempt failed.',
  },
  REFUND_ISSUED: {
    floor: 'confidential', publicFields: [],
    means: 'A refund was issued against a payment.',
  },
  INVOICE_ISSUED: {
    floor: 'confidential', publicFields: [],
    means: 'An invoice was issued for an order.',
  },
  SETTLEMENT_RECORDED: {
    floor: 'confidential', publicFields: [],
    means: 'A gateway settlement was reconciled to the ledger.',
  },

  // Entitlements — what the money actually bought. Confidential for the same
  // reason as the rest of this section: the payload names a person, an order
  // and a credential together, which is a sharper disclosure than any of the
  // three alone.
  ENTITLEMENT_ACTIVATED: {
    floor: 'confidential', publicFields: [],
    means: 'A server-verified payment activated the thing it paid for.',
  },
  /**
   * Money was taken and the thing could NOT be issued.
   *
   * On the feed as its own type rather than as a failed activation, because it
   * is not a fault to be retried — it is a refund somebody has to decide about.
   * A payment that clears while the entry it paid for has become ineligible
   * leaves the federation holding money for a service it will not deliver, and
   * the one unacceptable outcome is that nobody hears about it.
   */
  ENTITLEMENT_BLOCKED: {
    floor: 'confidential', publicFields: [],
    means: 'A payment was captured but what it bought could not be activated, with a reason.',
  },
  ENTITLEMENT_REVOKED: {
    floor: 'confidential', publicFields: [],
    means: 'A completed refund reversed an entitlement; the record is kept, not deleted.',
  },

  // Casework. These are the reason classification exists at all.
  // ── Training, engagement and operations (added with migration 0011) ──
  INSTITUTION_APPLICATION_SUBMITTED: {
    floor: 'official', publicFields: [],
    means: 'An institution applied for an MMAKF training programme.',
  },
  /**
   * The individual and parent path — /start/individual.
   *
   * Its own type rather than a reuse of INSTITUTION_APPLICATION_SUBMITTED,
   * because the two are not the same fact and a consumer counting institutional
   * applications must not be handed enquiries from parents.
   *
   * The floor matches its institutional sibling. The PAYLOAD is what keeps this
   * safe rather than the floor: producers put identifiers and a `involvesMinor`
   * flag on the feed and never the participant's own details, so an event about
   * a seven-year-old carries no fact about the seven-year-old.
   */
  TRAINING_ENQUIRY_SUBMITTED: {
    floor: 'official', publicFields: [],
    means: 'An individual, or a parent on a child’s behalf, asked MMAKF for training.',
  },
  INSTITUTION_APPLICATION_ROUTED: {
    floor: 'official', publicFields: [],
    means: 'An institutional application was assigned to a department or administrator.',
  },
  INSTITUTION_APPLICATION_DECIDED: {
    floor: 'official', publicFields: [],
    means: 'An institutional application was approved, declined or otherwise concluded.',
  },
  QUOTE_ISSUED: {
    floor: 'official', publicFields: [],
    means: 'A quotation was issued to an institution under a stated fee framework version.',
  },
  QUOTE_APPROVED: {
    floor: 'official', publicFields: [],
    means: 'A quotation was approved internally and may be sent.',
  },
  /**
   * The engine could not price a completed application, and said so.
   *
   * ITS OWN TYPE, not a QUOTE_ISSUED with a null total, because they are not the
   * same fact and a consumer counting quotations must never be handed the ones
   * that do not exist. It is also the only honest way for the feed to record
   * what happens today: MMAKF has published no fee framework, so every
   * application currently produces this event and none produces QUOTE_ISSUED.
   *
   * The payload names the application and the reason. IT CARRIES NO AMOUNT, and
   * cannot: there is no amount. A zero here would travel to every consumer as a
   * price the federation quoted.
   *
   * 'official' matches its siblings — the reason quotes the fee engine on where
   * the federation's own rulebook does not reach, which is not public material.
   */
  QUOTE_MANUAL_QUOTATION_REQUIRED: {
    floor: 'official', publicFields: [],
    means: 'A completed application could not be priced from a published rule, so a person prepares the quotation.',
  },
  /**
   * A quotation was computed and DELIBERATELY NOT ISSUED.
   *
   * Distinct from QUOTE_ISSUED because the institution has not been sent
   * anything, and distinct from QUOTE_APPROVED because nobody has agreed to it
   * yet. A rule the framework marks `requiresApproval` fired — a large
   * discount, an unusual multiplier — and `issueQuote()` parked the version in
   * 'awaiting_approval'.
   *
   * NOT reused from the two-person-control vocabulary above. APPROVAL_REQUESTED
   * carries a `requestId` into `approval_requests` and its notification
   * consumer resolves approvers from that row; publishing it for a quotation
   * with no such row would address a message to nobody and say it had been sent.
   */
  QUOTE_HELD_FOR_APPROVAL: {
    floor: 'official', publicFields: [],
    means: 'A quotation was computed but a rule requires a person to approve it before it is issued.',
  },
  CONTRACT_SIGNED: {
    floor: 'official', publicFields: [],
    means: 'An institution signed an agreement for a programme.',
  },
  PROGRAM_SCHEDULED: {
    floor: 'official', publicFields: [],
    payload: ['programId', 'sessionId', 'seq', 'startsAt', 'endsAt'],
    means: 'A training programme was scheduled into sessions.',
  },
  /**
   * A verified payment activated a programme for a stated period.
   *
   * NO CONSUMER, and that is a decision rather than an omission. The event
   * carries the period and the resources so the feed, the audit trail and any
   * future reporting can answer "what did that school actually buy" — but there
   * is nobody to notify at the moment it fires. The roll is EMPTY when a
   * programme is activated: participants are registered against it afterwards,
   * and each of them learns what they can reach when they are put on the roll.
   * A fan-out here would reach nobody and would look, in a year, like a
   * notification path that had broken.
   */
  PROGRAM_ACTIVATED: {
    floor: 'official', publicFields: [],
    payload: ['programId', 'institutionId', 'validFrom', 'validTo', 'entitlementId', 'resources'],
    means: 'A server-verified payment activated a training programme for an explicit period, with the resources it includes.',
  },
  /**
   * A completed refund closed a programme's doors.
   *
   * NOTIFIABLE, and essential. This is the one message in this group somebody
   * genuinely needs: the technical library and the live classes stop working,
   * and a learner who is not told will read that as the site being broken. The
   * audience is the roll — an exact query, not an estimate — and by the time a
   * refund completes the roll is populated, which is the difference between
   * this event and its sibling above.
   */
  PROGRAM_ACCESS_REVOKED: {
    floor: 'official', publicFields: [],
    payload: ['programId', 'entitlementId', 'grantsRevoked', 'reason'],
    consumers: ['notifications'],
    means: 'A refund revoked a programme entitlement; the grants it carried are closed, with the record kept.',
  },
  PROGRAM_SESSION_DELIVERED: {
    floor: 'official', publicFields: [],
    means: 'A programme session was delivered and attendance recorded.',
  },
  /**
   * The programme reached its end date with its sessions delivered and its
   * register written, and its participants were assessed for certification.
   *
   * ASSESSED, NOT CERTIFIED. Nothing was issued when this was published: the
   * event records that eligibility now exists and that a task is waiting for the
   * authority who may act on it. A consumer that treated this as "certificates
   * went out" would be describing an act no person has yet taken.
   *
   * No `consumers`, deliberately. Whether an institution is written to when its
   * programme closes is a decision MMAKF has not made, and a notification wired
   * up here would make it by default.
   */
  PROGRAM_COMPLETED: {
    floor: 'official', publicFields: [],
    means: 'A training programme completed; its participants were assessed for certification.',
  },

  // ── What a STUDENT buys (migration 0042) ─────────────────────────────────
  //
  // These four are about an individual and their right to train, and they are
  // deliberately NOT the PROGRAM_* family above, which is about an institution's
  // contracted programme. A consumer counting school programmes must not be
  // handed a child's monthly training, and the member-facing wording for the two
  // is not the same sentence.
  //
  // NOTE WHAT IS ABSENT: there is no TRAINING_MEMBERSHIP_* anything. A student
  // does not pay a membership fee for being a student, so no event on this feed
  // can report that they did.
  /**
   * A server-verified payment bought a person the right to train, for an
   * explicit period, under a named price version.
   *
   * NOTIFIABLE and essential. The person paid for something and needs to know it
   * worked, when it starts and when it ends — a student who is not told their
   * dates finds out by being turned away, which is the failure this whole module
   * exists to prevent.
   *
   * `floor: 'member'` rather than 'official': the subject of this event is the
   * one being notified, and clamping it above their own clearance would mean the
   * notification consumer could see it and the person it is about could not.
   */
  TRAINING_ENTITLEMENT_GRANTED: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'entitlementId', 'productId', 'validFrom', 'validUntil'],
    consumers: ['notifications'],
    means: 'A verified payment granted a person the right to train for an explicit period, at a recorded price version.',
  },
  /**
   * A recurring training plan produced its next term.
   *
   * Its own type rather than a second GRANTED, because "your training is
   * confirmed" and "your training has been extended to March" are different
   * sentences to the same person, and because a renewal-rate report that had to
   * separate the two by reading a sequence number would eventually stop doing so.
   */
  TRAINING_RENEWED: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'entitlementId', 'renewedFromEntitlementId', 'validFrom', 'validUntil'],
    consumers: ['notifications'],
    means: 'A training entitlement was renewed into a new term; the previous term keeps its own record.',
  },
  /**
   * A revocation ended somebody's right to train before its period did.
   *
   * ESSENTIAL, and the most important message in this group: the person is going
   * to arrive at a dojo and be turned away otherwise. It is NOT published when an
   * entitlement simply expires — expiry needs no event, because nothing changed
   * except the date, and ENTITLEMENT_EXPIRING already carries the warning.
   */
  TRAINING_ACCESS_ENDED: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'entitlementId', 'productId', 'reason'],
    consumers: ['notifications'],
    means: 'A training entitlement was revoked before its period ended; the record is kept, not deleted.',
  },
  /**
   * A student moved club, and their live training moved with them.
   *
   * THE PERSON IS NOT DUPLICATED and the event says so by carrying ONE personId
   * across two enrolment ids. A consumer that saw a transfer as a departure and
   * an arrival would double-count the federation's students every time one moved
   * town.
   */
  TRAINING_ENROLMENT_TRANSFERRED: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'fromClubId', 'toClubId', 'fromEnrolmentId', 'toEnrolmentId', 'effectiveOn'],
    consumers: ['notifications'],
    means: 'A student transferred between clubs; the enrolment moved, the history stayed, and the person is the same record.',
  },

  COACH_APPLICATION_SUBMITTED: {
    floor: 'official', publicFields: [],
    means: 'Somebody applied to teach for MMAKF.',
  },
  COACH_APPROVED: {
    floor: 'official', publicFields: [],
    means: 'A coach completed the recruitment stages and was approved.',
  },
  COACH_ASSIGNMENT_RECOMMENDED: {
    floor: 'official', publicFields: [],
    means: 'The assignment engine shortlisted coaches for a programme. A recommendation, not an appointment.',
  },
  COACH_ASSIGNMENT_CONFIRMED: {
    floor: 'official', publicFields: [],
    means: 'A named administrator confirmed a coach onto a programme.',
  },
  // SCHEDULE_CHANGED WAS HERE, AND IS RETIRED ON PURPOSE.
  //
  // It meant "a session was moved or cancelled; the institution, coach and
  // participants are affected" — which is exactly what CLASS_SESSION_CANCELLED
  // and CLASS_SESSION_RESCHEDULED below mean, and those two have producers
  // (src/db/scheduling.ts), a consumer ('notifications') and audiences
  // NOTIFIABLE can actually resolve. SCHEDULE_CHANGED had none of the three: no
  // `publish()` call anywhere in the repository named it, nothing consumed it,
  // and it carried no payload contract.
  //
  // A type in this catalogue is a PROMISE that the federation publishes that
  // fact. One nobody publishes is a promise the system does not keep, and it
  // reads to the next engineer as a fact they can subscribe to. Retired rather
  // than given an invented producer, because the fact it describes is already
  // on the feed under two names that work.
  //
  // If a genuinely distinct official-floor event is ever needed — "this club's
  // WEEK changed", as opposed to one session moving — add it with a producer
  // and a consumer in the same change.
  TASK_ESCALATED: {
    floor: 'official', publicFields: [],
    means: 'A task passed its escalation deadline and was raised to a higher role.',
  },
  SUPPORT_TICKET_ESCALATED: {
    floor: 'official', publicFields: [],
    means: 'A support ticket passed its published response deadline without a reply.',
  },

  SUPPORT_TICKET_OPENED: {
    floor: 'confidential', publicFields: [],
    means: 'A support ticket was opened.',
  },
  /**
   * The support desk answered a conversation. The notification is queued
   * straight onto the account that started it. Carries the reference only.
   */
  SUPPORT_TICKET_REPLY: {
    floor: 'confidential', publicFields: [],
    payload: ['ticketNo'],
    consumers: ['notifications'],
    means: 'The support desk replied to a conversation. Told to the account that started it only.',
  },
  DISCIPLINARY_CASE_OPENED: {
    floor: 'restricted', publicFields: [],
    means: 'A disciplinary case was opened.',
  },
  DISCIPLINARY_DECISION_RECORDED: {
    floor: 'restricted', publicFields: [],
    means: 'A disciplinary case was decided.',
  },
  MEDICAL_RECORD_UPDATED: {
    floor: 'highly_restricted', publicFields: [],
    means: 'A medical record was created or amended.',
  },
  SAFEGUARDING_CASE_OPENED: {
    floor: 'highly_restricted', publicFields: [],
    means: 'A safeguarding concern was received.',
  },
  SAFEGUARDING_CASE_UPDATED: {
    floor: 'highly_restricted', publicFields: [],
    means: 'A safeguarding case changed state.',
  },

  /**
   * A report was received and the person who made it is being told so.
   *
   * DELIBERATELY NOT a safeguarding event, and deliberately at 'member'. It
   * carries the reporter's own person id and a reference — nothing about the
   * concern, the subject or the case. That separation is what lets the
   * notification consumer read it at all: SAFEGUARDING_CASE_OPENED is
   * highly_restricted and no message about it may ever leave the case file.
   *
   * NO PRODUCER YET, and the reason is a real gap rather than an oversight:
   * `reportConcern()` stores a reporter's NAME and CONTACT as free text and no
   * person id, so there is nobody on the record to address. Acknowledgement is
   * returned to the reporter in the response instead. Wiring this needs the
   * report form to identify a signed-in reporter, which is a product decision.
   */
  CASE_ACKNOWLEDGED: {
    floor: 'member', publicFields: [],
    payload: ['personId', 'caseRef'],
    consumers: ['notifications'],
    means: 'Receipt of a report was acknowledged to the person who made it.',
  },

  // ── Scheduling (src/db/scheduling.ts) ──
  //
  // A TIMETABLE CHANGE IS AN EVENT BECAUSE SOMEBODY HAS TO BE TOLD. The
  // federation's instruction is explicit: when a Sunday class moves from 08:00
  // to 09:00, the students, the parents, the coach and the club administrator
  // are notified, and none of that should need a developer.
  SCHEDULE_PUBLISHED: {
    floor: 'member', publicFields: [],
    payload: ['scheduleId', 'versionId', 'ownerScope', 'ownerId', 'effectiveFrom'],
    consumers: ['notifications'],
    means: 'A new edition of a schedule was put in force, superseding the one before it.',
  },
  /**
   * One occurrence called off.
   *
   * This is the one with a named audience, and the reason is that it is the one
   * with a KNOWN audience: the people holding a place on that session are rows
   * in `bookings`. A schedule change at club level affects everyone who trains
   * there, and "everyone who trains there" is not a query this system can
   * answer honestly yet — so SCHEDULE_PUBLISHED above reaches only the
   * audience NOTIFIABLE can name, rather than fanning out to a list somebody
   * guessed at. The feed itself is drained by the 'notifications' consumer in
   * src/pages/api/cron/reconcile.ts; before that runner existed, every type
   * here declared an audience and none of them was ever told.
   */
  CLASS_SESSION_CANCELLED: {
    floor: 'member', publicFields: [],
    payload: ['sessionId', 'classId', 'className', 'startsAt'],
    consumers: ['notifications'],
    means: 'A class occurrence was cancelled and every place held on it was released.',
  },
  /**
   * The same class, at a different time.
   *
   * A DIFFERENT EVENT FROM CANCELLATION, and the difference is what the member
   * is told: a cancelled class is a place lost, a rescheduled one is a place
   * that moved. `sessionId` is the SUCCESSOR — the session the recipient now
   * holds — because a notification whose link points at the session that no
   * longer runs sends the reader to a dead end.
   */
  CLASS_SESSION_RESCHEDULED: {
    floor: 'member', publicFields: [],
    payload: ['sessionId', 'previousSessionId', 'classId', 'className', 'startsAt', 'previousStartsAt'],
    consumers: ['notifications'],
    means: 'A class occurrence was moved to a new time, and every place held on it moved with it.',
  },

  /**
   * A deliberate announcement that a timetable changed.
   *
   * NO CONSUMER, and that is the difference between this and every other
   * notifiable event. The consumer pattern resolves an audience AT CONSUME TIME,
   * which is exactly wrong here: src/db/schedule-announce.ts froze the audience
   * when the announcement was drafted, an administrator authorised THAT NUMBER,
   * and above a threshold a second person agreed to it. Re-resolving later would
   * send to a set nobody approved.
   *
   * So this event is the RECORD, and the notification rows are written by the
   * module inside the same transaction — with this event's id on each of them,
   * which is what makes queue()'s deduplication work and a retried send
   * incapable of writing to anybody twice.
   */
  SCHEDULE_ANNOUNCED: {
    floor: 'member', publicFields: [],
    payload: ['announcementId', 'scheduleId', 'versionId', 'ownerScope', 'ownerId', 'audienceCount'],
    means: 'A schedule change was announced to the members of a unit, with the audience frozen and authorised.',
  },

  // ── Two-person control (src/lib/approvals.ts) ──
  //
  // These were already being appended straight into `domain_events` with no
  // catalogue entry, so they had no floor the module enforced, no public-form
  // declaration, and `publish()` would have refused them. APPROVAL_REQUESTED in
  // particular was listed in `NOTIFIABLE` with a recipient resolver already
  // written for it, and could never have matched.
  //
  // The floor is 'official' — the same floor approvals.ts applies itself — and
  // a request raised more sensitively than that keeps its own higher
  // classification, because every event for a request inherits the request's.
  APPROVAL_REQUESTED: {
    floor: 'official', publicFields: [],
    payload: ['requestId', 'action', 'requester'],
    consumers: ['notifications'],
    means: 'A consequential act was requested and is waiting for a second person.',
  },
  // The office's activity alerts (owner, 5 December 2026). Delivered by
  // src/db/office-alerts.ts straight to office accounts; offered to the
  // notifications consumer so the topic is a real, pushable one.
  OFFICE_ACTIVITY: {
    floor: 'official', publicFields: [],
    payload: ['count'],
    consumers: ['notifications'],
    means: 'Something new for the office: an order, a payment, an application, an enquiry or a ticket.',
  },
  APPROVAL_GRANTED: {
    floor: 'official', publicFields: [],
    means: 'One person agreed to a request under two-person control.',
  },
  APPROVAL_REJECTED: {
    floor: 'official', publicFields: [],
    means: 'A request under two-person control was refused, or withdrawn by its requester.',
  },
  APPROVAL_EXECUTED: {
    floor: 'official', publicFields: [],
    means: 'An approved request was carried out, with its outcome recorded.',
  },
  APPROVAL_EXECUTION_FAILED: {
    floor: 'official', publicFields: [],
    means: 'An approved request was attempted and the handler failed.',
  },

  // ── Identity, guardianship and consent (src/db/identity.ts) ──
  //
  // THE FLOORS IN THIS SECTION ARE THE WHOLE OF IT, so the reasoning is written
  // out once here rather than restated on every line.
  //
  // `domain_events` carries no state, district or dojo column. Scope cannot be
  // applied to the feed row by row, so classification is the ONLY filter a read
  // passes through — see `clearanceFor()`. That is what makes 'official' the
  // wrong answer for everything in this section: 'official' is
  // `canAnywhere('person:read_pii')`, which is every dojo and every state
  // administrator in the federation, and "who is authorised to act for this
  // named child" must not become legible to an administrator four states away
  // with no connection to the child and no reason to be told.
  //
  // 'confidential' is national reach, but it also admits the national finance
  // officer, who holds `finance:read`. A finance officer has no business in a
  // child's guardianship, in a consent decision taken on a child's behalf, or in
  // a request to change a gender marker. Those sit at 'restricted': national
  // `audit:read` only — the same population that already reads the audit trail
  // every one of these acts writes to, and no wider.
  //
  // EVERY ENTRY HERE DECLARES `publicFields: []`, AND ALWAYS WILL. None of this
  // has a public form; MMAKF has published no editorial policy that would create
  // one; and an allowlist on a guardianship event is a leak waiting for the
  // first producer who adds a field. A guardianship event that put a child's
  // identity onto a public feed is the worst thing this catalogue could ship, so
  // the answer to "which of these fields are public?" is settled once, here, as
  // none of them.
  //
  // NO ENTRY NAMES A CONSUMER, and that is a statement rather than an omission.
  // `NOTIFIABLE` in src/lib/notifications.ts lists none of them, and a consumer
  // named here without a matching allow-list entry is a wire drawn on a diagram
  // and nowhere else. If a guardian must be TOLD something, the pattern is
  // CASE_ACKNOWLEDGED above — a SEPARATE event at 'member' carrying the
  // recipient's own person id and nothing whatever about the subject — never a
  // lowered floor on one of these.
  /**
   * A contact was PROVEN, and the only entry in this section below 'restricted'.
   *
   * It carries no relationship, no policy decision and no governed attribute:
   * only that a named person now has a proven channel of a stated kind. The band
   * that matches is the one whose holders may already read the contact rows
   * themselves — national `person:read_pii`. The national finance officer reads
   * it too, and that is accepted deliberately rather than by oversight: whether
   * a member can be reached is squarely within chasing an unpaid fee, and no
   * contact VALUE is on the feed for anybody to read.
   *
   * The value, the verification method and the evidence reference all stay off
   * the feed. Two of those three are free text somebody typed, and no allowlist
   * can bound what a human put in a free-text field.
   */
  PERSON_CONTACT_VERIFIED: {
    floor: 'confidential', publicFields: [],
    means: 'A person proved a contact of a stated kind. The value itself is not on the feed.',
  },
  /**
   * Somebody CLAIMED to stand in a relationship to another person.
   *
   * A claim, never a fact: `assertRelationship()` writes status 'asserted', and
   * that confers nothing anywhere in src/db/identity.ts. It is on the feed at
   * the same floor as the verified form on purpose — a false claim about a child
   * is at least as interesting as a true one, and reading it must not be easier
   * than reading the decision that followed.
   */
  GUARDIANSHIP_ASSERTED: {
    floor: 'restricted', publicFields: [],
    means: 'A relationship to another person was claimed and awaits a decision. A claim confers nothing.',
  },
  GUARDIANSHIP_VERIFIED: {
    floor: 'restricted', publicFields: [],
    means: 'A claimed relationship was verified. Capabilities may now be granted on it, one at a time.',
  },
  /**
   * A claim was REFUSED.
   *
   * Its own type rather than an outcome field on GUARDIANSHIP_VERIFIED,
   * following APPROVAL_GRANTED / APPROVAL_REJECTED above. Somebody attempted to
   * attach themselves to another person's record and was turned away; a consumer
   * that has to react to that must not first have to open a payload to discover
   * which of two facts it is holding.
   */
  GUARDIANSHIP_REJECTED: {
    floor: 'restricted', publicFields: [],
    means: 'A claimed relationship was refused. Nothing was granted and nothing may be granted on it.',
  },
  GUARDIANSHIP_REVOKED: {
    floor: 'restricted', publicFields: [],
    means: 'A relationship was ended, taking every capability granted on it with it.',
  },
  GUARDIAN_CAPABILITY_GRANTED: {
    floor: 'restricted', publicFields: [],
    means: 'A guardian was granted ONE named capability over the person they are guardian of.',
  },
  GUARDIAN_CAPABILITY_REVOKED: {
    floor: 'restricted', publicFields: [],
    means: 'One granted guardian capability was withdrawn. The relationship itself may still stand.',
  },
  /**
   * A consent decision was recorded — granted, or refused.
   *
   * 'restricted' because ONE type here has to cover the guardian case:
   * `recordConsent()` accepts capacity 'guardian', which is a parent consenting
   * on a minor's behalf, so this type inherits the minor's sensitivity on every
   * instance it will ever carry, and a floor is set for the worst instance
   * rather than the typical one. Splitting the type so that one half could never
   * carry a minor would permit a lower floor for that half; that split is
   * MMAKF's to make, and it is not made here on the federation's behalf.
   *
   * The payload names the POLICY and its VERSION and nothing else about what was
   * agreed. The ip and user-agent hashes the consent row carries never travel.
   */
  CONSENT_RECORDED: {
    floor: 'restricted', publicFields: [],
    means: 'A consent decision was recorded against a named policy at a named version.',
  },
  /**
   * Consent was WITHDRAWN.
   *
   * Its own type because withdrawal is the decision that obliges somebody to
   * STOP doing something — take the photograph down, drop the mailing — and a
   * consumer of "stop" must not have to read a decision field to find it among
   * the grants. Same floor and the same reason: a guardian may withdraw on a
   * child's behalf, so this type carries the minor case too.
   */
  CONSENT_WITHDRAWN: {
    floor: 'restricted', publicFields: [],
    means: 'A previously recorded consent was withdrawn. Whatever it permitted is no longer permitted.',
  },
  /**
   * Two records might be one human being, and a person has been asked.
   *
   * 'restricted' reads heavily for a data-quality queue until you look at what
   * the payload must carry to be worth publishing: the SIGNALS that linked the
   * pair. "These two records share a verified telephone number" is a household
   * inference about two named people who may both be children, and the feed has
   * no scope filter that would keep it anywhere near the district that raised it.
   *
   * Raised, never merged. Nothing in src/db/identity.ts rewrites one person's
   * records onto another, and this event does not mean that something did.
   */
  DUPLICATE_CANDIDATE_RAISED: {
    floor: 'restricted', publicFields: [],
    means: 'Two records scored high enough to be worth a human looking at. A question, not a finding.',
  },
  DUPLICATE_DECIDED: {
    floor: 'restricted', publicFields: [],
    means: 'A human decided a suspected duplicate. A merge decision is RECORDED; no records are merged.',
  },
  /**
   * A governed field was asked to change.
   *
   * The FIELD NAME on its own is the sensitive part, which is why no value ever
   * goes on the feed and why the floor is where it is: `GOVERNED_FIELDS`
   * includes `gender`, and "this person has asked to change their gender marker"
   * is not a fact to make legible to every scoped administrator in the
   * federation. The old and the new value never travel either — a name and a
   * date of birth are precisely what the rest of this section keeps off the feed.
   */
  PROFILE_CHANGE_REQUESTED: {
    floor: 'restricted', publicFields: [],
    means: 'A change to a governed field was requested. The field is named; neither value is on the feed.',
  },
  /**
   * The decision, and whether it actually took effect.
   *
   * `applied` is on the payload because approval and application are not the
   * same event here: `decideProfileChange()` refuses to write over a record that
   * moved while the request sat in the queue. A consumer told only "approved"
   * would believe a change happened that did not.
   */
  PROFILE_CHANGE_DECIDED: {
    floor: 'restricted', publicFields: [],
    means: 'A governed change request was approved or rejected, and either applied or not.',
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // THE MARKETPLACE (migration 0029)
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // Producers live in src/db/marketplace-events.ts, which carries its own copy
  // of these specs and a marketplaceCatalogueGaps() that compares the two. The
  // copy is not duplication for its own sake: every one of these was on that
  // module before it was on this catalogue, which meant publish() rejected all
  // twenty-one at runtime — this object is an ALLOW-LIST, and a producer naming
  // a type it does not carry throws the first time a real order is placed.
  // tests/marketplace-events.test.ts fails if the two ever drift.
  //
  // ─── WHY THE NOTIFIABLE ONES ARE ALL 'member' ─────────────────────────────
  //
  // Not because a stranger's purchase is public. Because THE NOTIFICATIONS
  // DRAIN IS CAPPED THERE: src/pages/api/cron/reconcile.ts consumes this feed
  // with { maxClassification: 'member' }, and consume() steps over anything
  // above the cap WITHOUT ERRORING. An event that carries a notifications
  // consumer and sits at 'official' is a notice nobody ever receives, and the
  // feed row looks exactly like one that was delivered.
  //
  // So the sensitivity is handled by the PAYLOAD instead, which is the honest
  // place for it. Not one of these carries a public field, and the payloads
  // built in marketplace-events.ts deliberately omit the buyer's address, phone
  // and email, the seller's bank details, the amount of a payout, the evidence
  // behind a fraud signal, and the storage key of any document. Where a figure
  // genuinely must travel it goes on a SEPARATE, higher-classified event with
  // no notifications consumer — MARKETPLACE_PAYOUT_INITIATED carries the amount
  // at 'confidential' precisely so MARKETPLACE_PAYOUT_PAID can reach the seller.
  //
  // A producer may still be MORE careful than its floor: publishFraudSignal()
  // asks for 'restricted' when the subject is a named individual rather than a
  // shop. publish() permits that and refuses the reverse.

  // ── The buyer's side of the transaction ───────────────────────────────────
  MARKETPLACE_ORDER_PLACED: {
    floor: 'member', publicFields: [],
    payload: ['orderId', 'orderNo', 'buyerPersonId', 'sellerOrderCount'],
    consumers: ['notifications'],
    means: 'A marketplace basket was placed and split into one seller order per seller.',
  },
  MARKETPLACE_ORDER_PAID: {
    floor: 'member', publicFields: [],
    payload: ['orderId', 'orderNo', 'buyerPersonId'],
    consumers: ['notifications'],
    means: 'A marketplace basket was paid for against a verified capture.',
  },
  MARKETPLACE_ORDER_SHIPPED: {
    floor: 'member', publicFields: [],
    payload: ['sellerOrderId', 'sellerOrderNo', 'orderId', 'buyerPersonId', 'trackingRecorded'],
    consumers: ['notifications'],
    means: 'A seller dispatched their part of a marketplace basket.',
  },
  MARKETPLACE_ORDER_DELIVERED: {
    floor: 'member', publicFields: [],
    payload: ['sellerOrderId', 'sellerOrderNo', 'orderId', 'buyerPersonId'],
    consumers: ['notifications'],
    means: 'A dispatched consignment was recorded as delivered.',
  },
  MARKETPLACE_RETURN_DECIDED: {
    floor: 'member', publicFields: [],
    payload: ['returnRequestId', 'returnRef', 'sellerOrderId', 'buyerPersonId', 'outcome'],
    consumers: ['notifications'],
    means: 'A seller decided a buyer’s return request; the reason stays on the record.',
  },
  MARKETPLACE_REFUND_ISSUED: {
    floor: 'member', publicFields: [],
    payload: ['returnRequestId', 'returnRef', 'sellerOrderId', 'buyerPersonId'],
    consumers: ['notifications'],
    means: 'A refund was issued to a buyer against a return. The amount is not on the feed.',
  },

  // ── The seller's side of the same transaction ─────────────────────────────
  //
  // SEPARATE TYPES from the buyer's, not one event addressed twice. The two
  // audiences need different facts: a buyer is told their parcel is on its way,
  // a seller is told they have an order to pack. Publishing once and choosing
  // the recipient later is how a buyer receives a seller's dispatch deadline —
  // and how a seller's notice would have to carry the buyer's person id.
  MARKETPLACE_SELLER_ORDER_PLACED: {
    floor: 'member', publicFields: [],
    payload: ['sellerOrderId', 'sellerOrderNo', 'sellerId'],
    consumers: ['notifications'],
    means: 'A seller received a new order to fulfil.',
  },
  MARKETPLACE_SELLER_ORDER_PAID: {
    floor: 'member', publicFields: [],
    payload: ['sellerOrderId', 'sellerOrderNo', 'sellerId', 'dispatchByIso'],
    consumers: ['notifications'],
    means: 'Payment cleared on a seller order; the dispatch clock, where one exists, started.',
  },
  MARKETPLACE_SELLER_RETURN_REQUESTED: {
    floor: 'member', publicFields: [],
    payload: ['returnRequestId', 'returnRef', 'sellerId', 'sellerOrderId', 'respondByIso'],
    consumers: ['notifications'],
    means: 'A buyer asked to return goods and the seller has to decide.',
  },
  MARKETPLACE_SELLER_REFUND_POSTED: {
    floor: 'member', publicFields: [],
    payload: ['returnRequestId', 'sellerId', 'sellerOrderId'],
    consumers: ['notifications'],
    means: 'A refund was posted against a seller’s account. The figure stays on the settlement.',
  },
  MARKETPLACE_SELLER_REVIEW_PUBLISHED: {
    floor: 'member', publicFields: [],
    payload: ['reviewId', 'reviewKind', 'sellerId'],
    consumers: ['notifications'],
    means: 'A moderated review of a seller or of their product was published.',
  },
  MARKETPLACE_SELLER_LOW_STOCK: {
    floor: 'member', publicFields: [],
    payload: ['variantId', 'sellerId', 'noticeKey'],
    consumers: ['notifications'],
    means: 'A variant fell to or below a threshold the seller themselves published.',
  },
  MARKETPLACE_SELLER_VERIFICATION_DECIDED: {
    floor: 'member', publicFields: [],
    payload: ['sellerId'],
    consumers: ['notifications'],
    means: 'A verification decision was recorded on a seller account. The check and the outcome stay on the record.',
  },
  MARKETPLACE_PAYOUT_PAID: {
    floor: 'member', publicFields: [],
    payload: ['payoutId', 'payoutRef', 'sellerId', 'settlementId'],
    consumers: ['notifications'],
    means: 'A payout to a seller was confirmed as paid. The amount is on the statement, not on the feed.',
  },

  // ── Published to everybody who trades here ────────────────────────────────
  MARKETPLACE_POLICY_PUBLISHED: {
    floor: 'member', publicFields: [],
    means: 'A version of a marketplace policy was published and became the current one.',
  },

  // ── Money, and the decisions behind it. NO notifications consumer. ────────
  MARKETPLACE_PAYOUT_INITIATED: {
    floor: 'confidential', publicFields: [],
    means: 'A payout instruction was created against an approved settlement. No money has moved.',
  },
  MARKETPLACE_SETTLEMENT_BLOCKED: {
    floor: 'confidential', publicFields: [],
    means: 'A settlement or payout could not proceed, with a stated reason from a closed list.',
  },
  MARKETPLACE_PAYMENT_MISMATCH: {
    floor: 'confidential', publicFields: [],
    means: 'A captured amount did not match a marketplace order total. An integration fault or an attack; a human decides which.',
  },

  // ── Governance, and things nobody has decided yet ─────────────────────────
  MARKETPLACE_SELLER_APPLIED: {
    floor: 'official', publicFields: [],
    means: 'Somebody applied to sell on the MMAKF marketplace and is waiting for a decision.',
  },
  MARKETPLACE_PRODUCT_REPORTED: {
    floor: 'official', publicFields: [],
    means: 'A buyer reported a problem with a product or an order to the federation.',
  },
  MARKETPLACE_FRAUD_SIGNAL_RAISED: {
    floor: 'confidential', publicFields: [],
    means: 'A detector raised a fraud signal for a human to look at. A signal decides nothing.',
  },

  // ── The operational team register (src/db/team.ts) ────────────────────────
  //
  // WHY EVERY ENTRY HERE DECLARES `publicFields: []`, INCLUDING THE PUBLISHED
  // ONE. It is tempting to give TEAM_APPOINTMENT_PUBLISHED a public projection
  // — the appointment is, after all, about to appear on www.mmakf.in over the
  // federation's masthead, so nothing in it is secret.
  //
  // The page is the federation's public statement, and it can be corrected,
  // unpublished or scoped. The feed is APPEND-ONLY. A public projection here
  // would mean that unpublishing somebody removes them from the page and leaves
  // a permanent public record that they once held the post — the opposite of
  // what the person who asked to be taken down expects, and a worse leak than
  // the page itself because it cannot be undone. So the public form is the
  // page; the feed stays internal.
  //
  // The floors: an appointment is ordinary establishment news, and 'official'
  // is `canAnywhere('person:read_pii')` — every state and dojo administrator.
  // Knowing who now runs the competition desk is squarely within that.
  TEAM_APPOINTMENT_CREATED: {
    floor: 'official', publicFields: [],
    means: 'A person was recorded as holding a post in the federation office. Not yet public.',
  },
  TEAM_APPOINTMENT_UPDATED: {
    floor: 'official', publicFields: [],
    means: 'The title, department, responsibility or public profile of an appointment changed.',
  },
  TEAM_APPOINTMENT_PUBLISHED: {
    floor: 'official', publicFields: [],
    means: 'An appointment was made visible on the public federation site.',
  },
  TEAM_APPOINTMENT_UNPUBLISHED: {
    floor: 'official', publicFields: [],
    means: 'An appointment was withdrawn from the public federation site. The post itself may continue.',
  },
  TEAM_APPOINTMENT_ENDED: {
    floor: 'official', publicFields: [],
    means: 'A person stopped holding a post. Says nothing about why, and nothing about their membership or rank.',
  },
  /**
   * SUSPENSION IS THE ONE THAT IS NOT ESTABLISHMENT NEWS.
   *
   * An officer suspended from their post is, in almost every real case, an
   * officer under investigation — and 'official' would broadcast that to every
   * dojo administrator in India. Migration 0056's header promises this register
   * never exposes disciplinary information; publishing the suspension at
   * 'official' would break that promise through the feed rather than the table,
   * which is exactly the kind of leak a schema guarantee does not catch.
   *
   * 'restricted' is national `audit:read` — the same population that already
   * reads the audit row this act writes, and no wider. NOT 'confidential',
   * which admits the national finance officer, who has no business in it.
   *
   * The REASON stays off the feed entirely. It is free text somebody typed, and
   * no allowlist can bound what a human put in a free-text field.
   */
  TEAM_APPOINTMENT_SUSPENDED: {
    floor: 'restricted', publicFields: [],
    means: 'A post was suspended. The reason is deliberately not on the feed.',
  },

  // ── The workforce (src/db/workforce.ts, migration 0058) ───────────────────
  //
  // THE FLOOR FOR THIS WHOLE SECTION IS 'restricted', AND THE REASONING IS THE
  // SAME ONE THE IDENTITY SECTION SETS OUT ABOVE, so it is written once here.
  //
  // `domain_events` carries no scope column, so classification is the ONLY
  // filter a read passes through. That makes 'official' — which is
  // `canAnywhere('person:read_pii')`, every state and dojo administrator in
  // India — the wrong answer for anything about somebody's employment.
  //
  // 'confidential' is national reach but admits the national finance officer,
  // who holds `finance:read`. A finance officer has no business knowing that a
  // named colleague took sick leave or that another was dismissed.
  //
  // So: 'restricted', which is national `audit:read` — the same population that
  // already reads the audit row every one of these acts writes, and no wider.
  // PART X of the directive says HR data must not reach ordinary
  // administrators, and `hr:read` sits outside NATIONAL_FULL precisely so that
  // holds. An event feed that leaked the same facts at a lower floor would undo
  // that control through a side door, which is the failure mode a schema
  // guarantee cannot catch.
  //
  // EVERY ENTRY DECLARES `publicFields: []`, AND ALWAYS WILL. None of this has
  // a public form. An allowlist on an employment event is a leak waiting for
  // the first producer who adds a field.
  //
  // NO REASON, NO EXIT REASON AND NO AMOUNT IS ON THE FEED. 'dismissed' is a
  // fact about a named person; a leave reason is routinely medical; and both
  // are free text or near it, which no allowlist can bound.
  EMPLOYMENT_STARTED: {
    floor: 'restricted', publicFields: [],
    means: 'The federation began employing somebody. Carries no pay and no personal detail.',
  },
  EMPLOYMENT_ENDED: {
    floor: 'restricted', publicFields: [],
    means: 'An employment ended. The exit reason is deliberately not on the feed.',
  },
  LEAVE_REQUESTED: {
    floor: 'restricted', publicFields: [],
    means: 'An employee asked for leave. The reason they gave is not on the feed — it is routinely medical.',
  },
  LEAVE_DECIDED: {
    floor: 'restricted', publicFields: [],
    means: 'A leave request was approved or refused.',
  },
  EXPENSE_CLAIM_SUBMITTED: {
    floor: 'restricted', publicFields: [],
    means: 'An employee submitted an expense claim for a decision.',
  },
  /**
   * The one that is genuinely about the federation rather than about a person.
   *
   * A published vacancy is an advertisement MMAKF is actively making to the
   * world, so 'official' is right: it should reach the administrators who might
   * pass it on. It carries the reference and the title and names nobody.
   */
  VACANCY_PUBLISHED: {
    floor: 'official', publicFields: [],
    means: 'MMAKF advertised a post. Names nobody; carries the reference and the title.',
  },
  /**
   * The same advert stopping or starting again (Hiring.md, 25 December 2026:
   * "remove closed posts from distribution"): paused, resumed, held, released,
   * closed, filled or reopened. Every copy of the advert — an app's list, a
   * job board, a dashboard — follows the reference to its new state.
   */
  VACANCY_DISTRIBUTION_CHANGED: {
    floor: 'official', publicFields: [],
    means: 'A post stopped or restarted taking applications. Names nobody; carries the reference and the new state.',
  },
  /**
   * A change to one applicant's own application, or a message to them from the
   * recruiting team (src/db/applicant-desk.ts, 28 November 2026). 'confidential':
   * it concerns a named private individual, and only their own account is told —
   * the notification is queued straight onto that account, so the consumer's
   * audience resolves to nobody else. Carries the reference only.
   */
  JOB_APPLICATION_UPDATED: {
    floor: 'confidential', publicFields: [],
    payload: ['reference'],
    consumers: ['notifications'],
    means: "A job application moved: a stage, an interview, an offer or a close. Told to the applicant's own account only.",
  },
  JOB_APPLICATION_MESSAGE: {
    floor: 'confidential', publicFields: [],
    payload: ['reference'],
    consumers: ['notifications'],
    means: "The recruiting team wrote to an applicant about their application. Told to the applicant's own account only.",
  },
  /**
   * NOT 'official', unlike the vacancy above, and the difference is the point.
   *
   * A vacancy is about a job; an application is about a named private
   * individual who has told the federation, in confidence, that they want to
   * leave their current employer. Broadcasting that at 'official' — every dojo
   * administrator in India — could cost somebody their existing job.
   *
   * The applicant's NAME AND EMAIL ARE NOT ON THE FEED even at 'restricted'.
   */
  JOB_APPLICATION_RECEIVED: {
    floor: 'restricted', publicFields: [],
    means: 'Somebody applied for a post. The applicant is not named on the feed.',
  },
  JOB_OFFER_ISSUED: {
    floor: 'restricted', publicFields: [],
    means: 'An offer of employment was issued. Carries no pay and does not name the candidate.',
  },

} as const satisfies Record<string, EventTypeSpec>;

export type DomainEventType = keyof typeof EVENT_TYPES;

export function isDomainEventType(name: string): name is DomainEventType {
  return Object.prototype.hasOwnProperty.call(EVENT_TYPES, name);
}

function specFor(eventType: string): EventTypeSpec | undefined {
  return (EVENT_TYPES as Record<string, EventTypeSpec>)[eventType];
}

/**
 * Catalogue self-check, asserted by the test suite.
 *
 * Returns contradictions rather than throwing at import: a static table either
 * always fails or never does, and a module that refuses to load in production
 * over a developer's typo takes the whole site down. The test is the right place
 * for this to fail.
 */
export function catalogueDefects(): string[] {
  const defects: string[] = [];
  for (const [name, spec] of Object.entries(EVENT_TYPES) as Array<[string, EventTypeSpec]>) {
    if (!(spec.floor in RANK)) {
      defects.push(`${name}: floor '${spec.floor}' is not on the ladder`);
    }
    if (spec.publicFields.length && RANK[spec.floor] > RANK[PUBLIC_PROJECTION_CEILING]) {
      defects.push(
        `${name}: declares public fields but its floor '${spec.floor}' is above '${PUBLIC_PROJECTION_CEILING}'`
      );
    }
    if (new Set(spec.publicFields).size !== spec.publicFields.length) {
      defects.push(`${name}: duplicate keys in publicFields`);
    }
    // A path is what the projector walks; a malformed one would silently match
    // nothing, and a field that silently publishes nothing is indistinguishable
    // from one the federation chose to withhold.
    for (const path of spec.publicFields) {
      if (!path.trim() || path.split('.').some((part) => !part.trim())) {
        defects.push(`${name}: '${path}' is not a usable payload path`);
      }
    }
    // 'placings' AND 'placings.place' together is a contradiction: the first
    // says the value is a scalar, the second says it is a structure. Rather than
    // let one silently win, the catalogue is wrong and must say which it means.
    for (const path of spec.publicFields) {
      if (!path.includes('.')) continue;
      const root = path.split('.')[0];
      if (spec.publicFields.includes(root)) {
        defects.push(`${name}: '${root}' is declared both as a whole value and as a path prefix`);
      }
    }
    // A consumer name that no consumer answers to is a wire drawn on a diagram
    // and nowhere else. It reads as a working link right up until somebody asks
    // why nothing happened.
    for (const consumer of spec.consumers ?? []) {
      if (!Object.prototype.hasOwnProperty.call(CONSUMERS, consumer)) {
        defects.push(`${name}: names consumer '${consumer}', which is not in CONSUMERS`);
      }
    }
    // A consumer reads the payload. If nothing is declared, the producer and
    // the consumer have agreed on nothing and the next rename breaks them
    // silently — which is the defect this registry was extended to end.
    if (spec.consumers?.length && !spec.payload?.length) {
      defects.push(`${name}: has consumers but declares no payload keys for them to rely on`);
    }
    for (const key of spec.payload ?? []) {
      if (!key.trim()) defects.push(`${name}: blank payload key`);
    }
    if (!spec.means?.trim()) defects.push(`${name}: no description`);
  }
  return defects;
}

/** Every event type a named consumer is registered against, in catalogue order. */
export function eventsFor(consumer: string): DomainEventType[] {
  return (Object.entries(EVENT_TYPES) as Array<[DomainEventType, EventTypeSpec]>)
    .filter(([, spec]) => (spec.consumers ?? []).includes(consumer))
    .map(([name]) => name);
}

// ─── Rows ───────────────────────────────────────────────────────────────────

export interface DomainEventRow {
  id: number;
  eventType: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  classification: Classification;
  actorUserId: number | null;
  actorLabel: string | null;
  correlationId: string | null;
  occurredAt: Date;
  publishedAt: Date | null;
}

/** What a public consumer — a scoreboard, an unauthenticated API — may see. */
export interface PublicEvent {
  id: number;
  eventType: DomainEventType;
  entityType: string;
  entityId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
  /**
   * Paths the catalogue names as public but whose value this projection would
   * not vouch for — a structure whose shape the federation has not declared.
   *
   * Returned rather than dropped in silence so a public surface can render
   * "not published by the federation" instead of implying the event carried
   * nothing. A withheld field is a configuration gap the federation can close;
   * an invisible one is a gap nobody discovers.
   */
  withheld: string[];
}

// ─── Publishing ─────────────────────────────────────────────────────────────

export interface PublishInput {
  eventType: DomainEventType;
  entityType: string;
  entityId: string | number;
  payload: Record<string, unknown>;
  /** Omitted means the catalogue floor — never something more permissive. */
  classification?: Classification;
  actor?: Principal | { userId?: number | null; label?: string | null } | null;
  /**
   * The producer's own idempotency key for this LOGICAL event: the same business
   * fact published twice must carry the same correlationId. See `publish()` for
   * what that buys and what it does not.
   */
  correlationId?: string | null;
  /**
   * When the fact HAPPENED, if that is not now — a result finalised at 14:03 and
   * appended at 14:05 is two different timestamps, and conflating them makes the
   * feed lie about the day's timeline. `publishedAt` always records the append.
   */
  occurredAt?: Date;
}

export interface PublishResult {
  event: DomainEventRow;
  /** True when this correlationId was already on the feed; nothing was appended. */
  duplicate: boolean;
}

function actorOf(actor: PublishInput['actor']): { userId: number | null; label: string | null } {
  if (!actor) return { userId: null, label: null };
  const label = 'label' in actor && actor.label ? String(actor.label) : null;
  const userId = 'userId' in actor && actor.userId != null ? Number(actor.userId) : null;
  return { userId, label };
}

/**
 * Append one event to the feed.
 *
 * CLASSIFICATION. `classification` may raise an event's sensitivity above the
 * catalogue floor but never lower it: a caller passing 'public' for a
 * safeguarding event is refused rather than obeyed. Omitting it takes the floor,
 * and an event type with no catalogue entry is refused outright — an
 * unrecognised event has no known sensitivity, and the safe answer to "how
 * private is this?" is never "not very".
 *
 * IDEMPOTENCY, honestly stated. When `correlationId` is given, an event already
 * on the feed with the same (eventType, entityType, entityId, correlationId) is
 * returned as `duplicate: true` and NOTHING is appended — PROVIDED the fact
 * being republished is the same fact. A republish carrying a DIFFERENT payload
 * or a different classification is refused with `correlation_conflict` rather
 * than reported as a duplicate: the feed is append-only, so the first event
 * stands either way, and quietly answering "duplicate" would send the producer
 * away believing the feed now carries its corrected version when it does not.
 * The way to change what the feed says is a corrective event, and the producer
 * has to be told that rather than left to assume otherwise.
 *
 * Two guards implement the duplicate case:
 *   · a read-then-write check, which catches the ordinary retry; and
 *   · a unique-violation catch, which is what would make it airtight — but only
 *     once the federation adds the matching unique index.
 * WITHOUT that index, two truly simultaneous publishes can both find nothing and
 * both insert, leaving two rows for one fact. This is written so that the index
 * is the only thing that has to change. Claiming "idempotent" while relying on a
 * read-then-write alone would be a promise this module cannot keep — and a
 * consumer would be the one to discover it.
 *
 * SHARED-SCHEMA NOTE — the index this wants:
 *   CREATE UNIQUE INDEX domain_events_correlation_uk ON domain_events
 *     (event_type, entity_type, entity_id, correlation_id)
 *     WHERE correlation_id IS NOT NULL;
 */
export async function publish(db: DB, input: PublishInput): Promise<PublishResult> {
  const spec = specFor(input.eventType);
  if (!spec) {
    throw new DomainEventError(
      'unknown_event_type',
      `'${input.eventType}' is not a published event type. Add it to EVENT_TYPES before publishing it.`
    );
  }

  const entityId = String(input.entityId ?? '').trim();
  if (!entityId) throw new DomainEventError('bad_entity', 'An event must name the entity it is about.');
  if (!input.entityType?.trim()) {
    throw new DomainEventError('bad_entity', 'An event must name the entity type it is about.');
  }
  if (input.payload == null || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
    throw new DomainEventError('bad_payload', 'An event payload must be an object.');
  }

  const classification = input.classification ?? spec.floor;
  if (!(classification in RANK)) {
    throw new DomainEventError('bad_classification', `Unknown classification '${classification}'.`);
  }
  if (RANK[classification] < RANK[spec.floor]) {
    throw new DomainEventError(
      'classification_too_low',
      `${input.eventType} may not be published below '${spec.floor}'; '${classification}' was requested.`
    );
  }

  const correlationId = input.correlationId?.trim() || null;
  const now = new Date();

  if (correlationId) {
    const existing = await findByCorrelation(db, input.eventType, input.entityType, entityId, correlationId);
    if (existing) return asDuplicate(existing, input, classification);
  }

  const actor = actorOf(input.actor);

  try {
    const [row] = await db.insert(s.domainEvents).values({
      eventType: input.eventType,
      entityType: input.entityType,
      entityId,
      payload: input.payload,
      classification,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      correlationId,
      occurredAt: input.occurredAt ?? now,
      publishedAt: now,
    }).returning();
    return { event: row as DomainEventRow, duplicate: false };
  } catch (err) {
    if (correlationId && isUniqueViolation(err)) {
      const existing = await findByCorrelation(db, input.eventType, input.entityType, entityId, correlationId);
      if (existing) return asDuplicate(existing, input, classification);
    }
    throw err;
  }
}

/**
 * Key order and JSON round-tripping are not differences. A payload that came
 * back out of jsonb has been through JSON already, so the incoming one is put
 * through it too — otherwise a Date the producer passed would compare unequal to
 * the ISO string the database stored, and every retry would look like a conflict.
 */
function canonicalJson(value: unknown): string {
  const normalise = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalise);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        out[k] = normalise((v as Record<string, unknown>)[k]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalise(JSON.parse(JSON.stringify(value ?? null))));
}

/**
 * Decide whether a republish under an existing correlationId is the same fact.
 *
 * Classification counts as part of the fact: a producer republishing the same
 * payload at a HIGHER sensitivity has decided the first row is under-protected,
 * and the first row cannot be edited to match. Reporting that as a harmless
 * duplicate leaves the feed carrying the more permissive classification with
 * nobody aware of it.
 */
function asDuplicate(
  existing: DomainEventRow,
  input: PublishInput,
  classification: Classification
): PublishResult {
  const payloadDiffers = canonicalJson(existing.payload) !== canonicalJson(input.payload);
  const classDiffers = existing.classification !== classification;
  if (payloadDiffers || classDiffers) {
    throw new DomainEventError(
      'correlation_conflict',
      `correlationId '${input.correlationId}' is already on the feed as event ${existing.id} ` +
      `with a different ${payloadDiffers ? 'payload' : 'classification'}. The feed is append-only: ` +
      'event ' + existing.id + ' stands. Publish a corrective event rather than reusing the key.'
    );
  }
  return { event: existing, duplicate: true };
}

async function findByCorrelation(
  db: DB,
  eventType: string,
  entityType: string,
  entityId: string,
  correlationId: string
): Promise<DomainEventRow | null> {
  const rows = await db.select().from(s.domainEvents).where(and(
    eq(s.domainEvents.eventType, eventType),
    eq(s.domainEvents.entityType, entityType),
    eq(s.domainEvents.entityId, entityId),
    eq(s.domainEvents.correlationId, correlationId)
  )).orderBy(asc(s.domainEvents.id)).limit(1);
  return (rows[0] as DomainEventRow) ?? null;
}

// ─── Reading ────────────────────────────────────────────────────────────────

/**
 * The classification a principal may read up to.
 *
 * Derived from the RBAC engine, never from a local role list. `can(p, action,
 * {})` with an empty resource matches only a NATIONAL binding — that is exactly
 * the distinction that matters here, and it is expressed through the policy
 * module rather than by reading role names locally.
 *
 * Why national reach is the dividing line: the feed carries no state, district or
 * dojo columns, so scope cannot be applied to it row by row. Classification is
 * therefore the only gate available, and a state or dojo administrator must not
 * inherit a national officer's clearance over a national feed.
 *
 * Deny by default: an unrecognised or unbound principal reads the public feed
 * and nothing else.
 */
export function clearanceFor(principal: Principal | null | undefined): Classification {
  if (!principal) return 'public';
  if (can(principal, 'safeguarding:read', {})) return 'highly_restricted';
  if (can(principal, 'audit:read', {})) return 'restricted';
  if (can(principal, 'person:read_pii', {}) || can(principal, 'finance:read', {})) return 'confidential';
  // Scoped administrators: real authority over people, but no national reach.
  if (canAnywhere(principal, 'person:read_pii')) return 'official';
  if (canAnywhere(principal, 'content:read')) return 'member';
  return 'public';
}

export interface FeedQuery {
  /** Exclusive: return events with id strictly greater than this. */
  sinceId?: number;
  eventTypes?: DomainEventType[];
  entityType?: string;
  entityId?: string | number;
  limit?: number;
  /**
   * A ceiling the caller imposes on ITSELF, never a way to raise its own: the
   * effective clearance is the LOWER of this and what the principal holds.
   *
   * An internal page that is mirrored publicly pins this, so it renders the same
   * whoever happens to be signed in — otherwise an administrator reviewing that
   * page would see more than it shows the public, and would be the last person
   * to notice the difference.
   */
  upTo?: Classification;
}

export interface FeedResult {
  /** The clearance actually applied. Returned so a short read is explainable. */
  clearance: Classification;
  events: DomainEventRow[];
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

/**
 * A bound that is not a number is not a bound.
 *
 * NaN and Infinity pass through Math.max/Math.min untouched and reach the query
 * as a broken limit, so a caller doing `Number(searchParams.get('limit'))` on
 * absent or junk input would get an error at the driver at best — and any change
 * that made that path lenient would get an unbounded read. Anything not finite
 * takes the default, which is the only answer that cannot widen a query.
 */
function boundedCount(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(Math.max(1, n), max);
}

/**
 * The one place a classification ceiling is turned into SQL.
 *
 * The filter is an IN list built from the ladder and applied in the query, not a
 * post-filter in JavaScript: a restricted row must never be fetched into the
 * process that is about to serialise a response, because sooner or later
 * somebody adds a field to that serialisation.
 */
async function selectEvents(db: DB, ceiling: Classification, query: FeedQuery): Promise<DomainEventRow[]> {
  const allowed = CLASSIFICATIONS.filter((c) => RANK[c] <= RANK[ceiling]);

  const where = [inArray(s.domainEvents.classification, allowed)];
  if (query.sinceId != null) where.push(gt(s.domainEvents.id, query.sinceId));
  if (query.eventTypes?.length) where.push(inArray(s.domainEvents.eventType, query.eventTypes as string[]));
  if (query.entityType) where.push(eq(s.domainEvents.entityType, query.entityType));
  if (query.entityId != null) where.push(eq(s.domainEvents.entityId, String(query.entityId)));

  const limit = boundedCount(query.limit, DEFAULT_LIMIT, MAX_LIMIT);

  // Ordered by id, not by a timestamp. `id` is the only total order the feed
  // has: two events can share an occurredAt to the microsecond, and a clock that
  // steps backwards would otherwise reorder history.
  const rows = await db.select().from(s.domainEvents)
    .where(and(...where))
    .orderBy(asc(s.domainEvents.id))
    .limit(limit);

  return rows as DomainEventRow[];
}

/**
 * Read RAW events, in id order, never returning anything above the caller's
 * clearance.
 *
 * This returns whole events, payloads included, so it is an internal surface.
 * `ctx` may be null — that is an unauthenticated caller, and it reads only what
 * is classified 'public', which in practice is almost nothing. That is not an
 * oversight: the public does not read the raw feed, it reads `publicFeed()`,
 * where every field has been named in advance.
 */
export async function readFeed(
  db: DB,
  ctx: { principal?: Principal | null } | null,
  query: FeedQuery = {}
): Promise<FeedResult> {
  const held = clearanceFor(ctx?.principal);
  const clearance = query.upTo ? atMost(query.upTo, held) : held;
  return { clearance, events: await selectEvents(db, clearance, query) };
}

// ─── The projector ──────────────────────────────────────────────────────────
//
// A one-level allowlist is not an allowlist. `publicFields: ['placings']` reads
// like a decision that placings are public, but it publishes whatever the
// producer happened to put inside them — and the thing inside a placing is a
// competitor. The allowlist below therefore applies at EVERY depth: a declared
// name publishes a JSON scalar (or an array of scalars) and nothing else, and
// reaching inside a structure requires declaring the path.
//
// Fail closed, and say so: a value whose shape has not been declared is withheld
// and NAMED, so the federation sees a configuration gap rather than a blank.

interface FieldNode {
  /** Declared in its own right, i.e. as a whole value rather than a prefix. */
  leaf: boolean;
  children: Map<string, FieldNode>;
}

function isJsonScalar(v: unknown): boolean {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

/** Compiled path trees, memoised per catalogue entry — the catalogue is static. */
const PATH_TREES = new WeakMap<EventTypeSpec, Map<string, FieldNode>>();

function allowedPaths(spec: EventTypeSpec): Map<string, FieldNode> {
  let tree = PATH_TREES.get(spec);
  if (!tree) {
    tree = compilePaths(spec.publicFields);
    PATH_TREES.set(spec, tree);
  }
  return tree;
}

function compilePaths(publicFields: readonly string[]): Map<string, FieldNode> {
  const tree = new Map<string, FieldNode>();
  for (const path of publicFields) {
    let level = tree;
    let node: FieldNode | undefined;
    for (const part of path.split('.')) {
      node = level.get(part);
      if (!node) {
        node = { leaf: false, children: new Map() };
        level.set(part, node);
      }
      level = node.children;
    }
    if (node) node.leaf = true;
  }
  return tree;
}

type Projected = { ok: true; value: unknown } | { ok: false };
const WITHHOLD: Projected = { ok: false };

function projectValue(value: unknown, node: FieldNode): Projected {
  if (node.children.size === 0) {
    // Declared as a whole value. Only scalars travel; a structure here has
    // undeclared contents, and undeclared contents are the leak.
    if (isJsonScalar(value)) return { ok: true, value };
    if (Array.isArray(value) && value.every(isJsonScalar)) return { ok: true, value };
    return WITHHOLD;
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const element of value) {
      const projected = projectObject(element, node.children);
      // One element the projector cannot vouch for withholds the WHOLE list. A
      // partial placings list is worse than none: it looks complete, and the
      // person missing from it is the one with a complaint.
      if (!projected.ok) return WITHHOLD;
      out.push(projected.value);
    }
    return { ok: true, value: out };
  }

  return projectObject(value, node.children);
}

/**
 * Project a payload against an explicit path allowlist.
 *
 * Exported because this is where the whole public-surface guarantee lives, and
 * the nested case cannot be exercised through the catalogue until MMAKF declares
 * a nested path — which is the federation's editorial decision, not this
 * module's to make up for the sake of test coverage. A caller building a new
 * public surface can also use it directly on a non-event payload.
 */
export function projectPayload(
  payload: Record<string, unknown> | null | undefined,
  publicFields: readonly string[]
): { payload: Record<string, unknown>; withheld: string[] } {
  const source = (payload ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const withheld: string[] = [];
  for (const [key, node] of compilePaths(publicFields)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const projected = projectValue(source[key], node);
    if (projected.ok) out[key] = projected.value;
    else withheld.push(key);
  }
  return { payload: out, withheld };
}

function projectObject(value: unknown, children: Map<string, FieldNode>): Projected {
  // Paths were declared into this value, so a scalar or a null here means the
  // producer's shape and the catalogue's disagree. Publishing on a disagreement
  // is how the wrong field ends up public.
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return WITHHOLD;

  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, child] of children) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const projected = projectValue(source[key], child);
    if (!projected.ok) return WITHHOLD;
    out[key] = projected.value;
  }
  return { ok: true, value: out };
}

/**
 * Redact an event down to its public projection, or null when it has none.
 *
 * This is what lets ONE publish call feed both an internal dashboard and a
 * public scoreboard. Publishing the same fact twice, once for each audience, is
 * how the two surfaces start disagreeing.
 *
 * Two independent refusals, because one is not enough: the event's own
 * classification must be at or below the public ceiling, AND the catalogue must
 * name the fields. Either alone would be a single point of failure.
 */
export function toPublicProjection(event: DomainEventRow | null | undefined): PublicEvent | null {
  if (!event) return null;
  const spec = specFor(event.eventType);
  if (!spec) return null;                                   // unknown type → nothing is public
  if (!spec.publicFields.length) return null;
  if (RANK[event.classification] > RANK[PUBLIC_PROJECTION_CEILING]) return null;

  const { payload, withheld } = projectPayload(event.payload, spec.publicFields);

  // No actor, no correlationId, no classification: who recorded a result, and
  // under which internal key, is not the public's business — and the actor is
  // the field most likely to name a person.
  return {
    id: event.id,
    eventType: event.eventType as DomainEventType,
    entityType: event.entityType,
    entityId: event.entityId,
    occurredAt: event.occurredAt instanceof Date
      ? event.occurredAt.toISOString()
      : String(event.occurredAt),
    payload,
    withheld,
  };
}

/**
 * The feed as an anonymous consumer — a scoreboard, an unauthenticated API —
 * sees it.
 *
 * WHY THIS DOES NOT SIMPLY CALL `readFeed()` WITH A NULL PRINCIPAL. Two
 * different questions are being answered, and conflating them produces either a
 * leak or an empty page. `classification` says who may read the RAW event, and
 * almost nothing is raw-public: a MATCH_COMPLETED payload can legitimately carry
 * an injury note. `publicFields` says which named fields of that same event may
 * be shown to anyone. So this reads up to the public-projection ceiling and then
 * redacts — the redaction is the gate here, not the classification, and it is an
 * allowlist, so a payload key nobody anticipated cannot travel through it.
 *
 * Events with no public form drop out entirely rather than appearing empty.
 */
export async function publicFeed(db: DB, query: FeedQuery = {}): Promise<PublicEvent[]> {
  const events = await selectEvents(db, PUBLIC_PROJECTION_CEILING, query);
  return events.map(toPublicProjection).filter((e): e is PublicEvent => e !== null);
}

// ─── Consumer cursors ───────────────────────────────────────────────────────
//
// WHERE THE CURSOR LIVES, and why it is not its own table.
//
// A per-consumer cursor is a named integer counter that must survive a restart
// and advance atomically. `id_sequences` is exactly that — (prefix, year) unique,
// `next` an integer, already used for atomic allocation — and this module owns no
// migration, so inventing a table here would mean shipping DDL outside the
// migration chain. The reuse is namespaced twice over so it can never collide
// with a federation-ID prefix: the key carries a ':' (federation IDs are
// MMAKF-<PREFIX>-<year>-<n> and no prefix contains one) and the year is 0, which
// is never a real year.
//
// The trade-off is named rather than hidden: `next` here means "highest event id
// this consumer has finished with", which is a different meaning from the
// allocator's "next number to hand out". A dedicated `domain_event_cursors` table
// is the right long-term home and belongs in the next migration; nothing outside
// the three functions below would change.

const CURSOR_PREFIX = 'EVENTCURSOR';
const CURSOR_YEAR = 0;
const CONSUMER_NAME = /^[a-z0-9][a-z0-9_.:-]{1,60}$/i;

function cursorKey(consumer: string): string {
  if (!CONSUMER_NAME.test(consumer ?? '')) {
    throw new DomainEventError(
      'bad_consumer_name',
      'A consumer name must be 2–61 characters of letters, digits, dot, dash, underscore or colon.'
    );
  }
  return `${CURSOR_PREFIX}:${consumer}`;
}

/** The highest event id this consumer has finished with. 0 = it has read nothing. */
export async function cursorFor(db: DB, consumer: string): Promise<number> {
  const rows = await db.select().from(s.idSequences).where(and(
    eq(s.idSequences.prefix, cursorKey(consumer)),
    eq(s.idSequences.year, CURSOR_YEAR)
  )).limit(1);
  return Number(rows[0]?.next ?? 0);
}

/**
 * Move a cursor forward.
 *
 * greatest(), never a plain assignment: two runners of the same consumer can
 * overlap, and the slower one finishing second must not rewind the feed and
 * cause a re-delivery storm. Forward is the only safe direction here; the one
 * way back is `resetCursor()`, which is deliberate and audited.
 */
async function advanceCursor(db: DB, consumer: string, toId: number): Promise<void> {
  await db.insert(s.idSequences)
    .values({ prefix: cursorKey(consumer), year: CURSOR_YEAR, next: toId })
    .onConflictDoUpdate({
      target: [s.idSequences.prefix, s.idSequences.year],
      set: { next: sql`greatest(${s.idSequences.next}, ${toId})` },
    });
}

export type EventHandler = (event: DomainEventRow) => void | Promise<void>;

export interface ConsumeOptions {
  batchSize?: number;
  /**
   * Refuse to hand this consumer anything above the given level. Events above it
   * are stepped over and counted as `skipped`, and the cursor DOES advance past
   * them — a consumer that is not entitled to an event will never become
   * entitled to it, so stopping would wedge it permanently on a row it must
   * never see.
   */
  maxClassification?: Classification;
}

export interface ConsumeResult {
  consumer: string;
  /** Cursor before and after this run. */
  from: number;
  to: number;
  delivered: number;
  skipped: number;
  /**
   * WHICH events were stepped over for classification, not merely how many.
   *
   * The cursor advances past a skipped event, so it will never be offered to
   * this consumer again; "skipped: 3" leaves nobody able to say what those three
   * were. An operator asking why a downstream surface is missing a fact has to
   * be able to reconstruct the answer from what this call returned.
   */
  skippedEventIds: number[];
  /** The event whose handler threw. The cursor stops immediately before it. */
  failedAtEventId: number | null;
  failureMessage: string | null;
  /** There is probably more waiting: the batch filled, or it stopped on a failure. */
  more: boolean;
}

const DEFAULT_BATCH = 100;
const MAX_BATCH = 1000;

/**
 * Process a consumer's unread events, in id order, advancing its own cursor.
 *
 * SAFE TO RE-RUN. The cursor is the only state. Re-running after a success is a
 * no-op; re-running after a failure retries from the failing event.
 *
 * A FAILING CONSUMER DOES NOT ADVANCE PAST THE FAILURE. A handler that throws
 * stops the batch at that event, and the cursor is left pointing at the last
 * event that actually succeeded. The feed is a chain of state changes; skipping
 * a failure would leave that consumer's view permanently derived from an
 * incomplete history, and nothing downstream would ever know it had happened.
 *
 * AND IT DOES NOT BLOCK ANY OTHER CONSUMER. Cursors are per consumer and no lock
 * is held across a handler call, so notifications being broken cannot stall
 * analytics.
 *
 * DELIVERY IS AT-LEAST-ONCE FOR ANYTHING THE CURSOR SEES. The cursor is written
 * after the batch, so a process killed mid-batch re-delivers events whose
 * handler had already run. HANDLERS MUST THEREFORE BE IDEMPOTENT, and the feed
 * offers two keys to do it with:
 *   · `event.id` — unique per appended row. A consumer that records the ids it
 *     has applied, or writes under a uniqueness constraint keyed on
 *     (consumer, event id), is safe against re-delivery.
 *   · `event.correlationId` — the PRODUCER's key for the logical fact. Two rows
 *     can share it if the producer raced (see `publish()`), so a consumer that
 *     must act once per FACT rather than once per row keys on this instead.
 * Which to use is the consumer's decision and it should be a conscious one: id
 * means "once per row", correlationId means "once per fact".
 *
 * WHERE AT-LEAST-ONCE STOPS BEING TRUE, stated because a consumer that silently
 * misses one event is exactly the failure this module exists to prevent.
 * `domain_events.id` is a serial: the number is taken when a publish BEGINS, not
 * when it commits. Two concurrent publishers can therefore commit out of order —
 * the transaction holding id 41 commits after the one holding id 42. A consumer
 * reading in between sees 42, advances its cursor to 42, and event 41 appears a
 * moment later BELOW the cursor, where `id > cursor` will never select it again.
 * It is not re-delivered, it is not delivered. Nothing in this file can detect
 * it: to the cursor, that consumer is perfectly caught up, and `cursorReport()`
 * will show a lag of zero.
 *
 * Two remedies exist and neither belongs to this module alone:
 *   · order the feed by COMMIT rather than by allocation — a commit-ordered
 *     column, which needs a migration and a producer-side change; or
 *   · hold consumers a fixed interval behind the head, so a row cannot appear
 *     behind a cursor unless a transaction outlived the interval. That trades
 *     delivery latency for completeness, and how much latency the live
 *     scoreboard may carry is the federation's call, not an engineer's.
 * Until one is taken, a consumer whose correctness cannot survive a missed event
 * must reconcile against its source tables rather than trust the cursor alone.
 * Sequential publishers — the current callers, all of which publish inside one
 * request — are not exposed to this.
 */
export async function consume(
  db: DB,
  consumer: string,
  handler: EventHandler,
  opts: ConsumeOptions = {}
): Promise<ConsumeResult> {
  const from = await cursorFor(db, consumer);
  const batchSize = boundedCount(opts.batchSize, DEFAULT_BATCH, MAX_BATCH);
  const cap = opts.maxClassification;
  if (cap && !(cap in RANK)) {
    throw new DomainEventError('bad_classification', `Unknown classification '${cap}'.`);
  }

  // The whole batch is read regardless of classification and then stepped over.
  // Filtering in SQL instead would silently shrink the batch and make `more` lie
  // about whether the consumer had caught up.
  const rows = await db.select().from(s.domainEvents)
    .where(gt(s.domainEvents.id, from))
    .orderBy(asc(s.domainEvents.id))
    .limit(batchSize) as DomainEventRow[];

  let to = from;
  let delivered = 0;
  const skippedEventIds: number[] = [];
  let failedAtEventId: number | null = null;
  let failureMessage: string | null = null;

  for (const event of rows) {
    if (cap && RANK[event.classification] > RANK[cap]) {
      skippedEventIds.push(event.id);
      to = event.id;
      continue;
    }
    try {
      await handler(event);
    } catch (err) {
      failedAtEventId = event.id;
      failureMessage = err instanceof Error ? err.message : String(err);
      break;                                   // `to` stays at the last success
    }
    delivered++;
    to = event.id;
  }

  if (to > from) await advanceCursor(db, consumer, to);

  return {
    consumer,
    from,
    to,
    delivered,
    skipped: skippedEventIds.length,
    skippedEventIds,
    failedAtEventId,
    failureMessage,
    more: failedAtEventId != null || rows.length === batchSize,
  };
}

/**
 * Move a consumer's cursor deliberately — a replay, or a skip past an event a
 * broken handler can never process.
 *
 * The one operation that can move a cursor BACKWARDS, so it is the one that is
 * gated and audited. A replay re-runs every downstream effect the consumer has;
 * that is an administrative act with consequences, not a maintenance detail, and
 * the record has to show who ordered it and why.
 *
 * GATED ON A NATIONAL BINDING, via `can(p, 'audit:read', {})` — the same test
 * `clearanceFor()` applies, and for the same reason. The feed carries no state,
 * district or dojo column, so a cursor is a NATIONAL object; there is no such
 * thing as replaying one state's share of it. `assertCanAnywhere` would have
 * been the wrong gate and an outright contradiction: a dojo-scoped holder of
 * `audit:read` would have been able to order a replay of every consumer in the
 * federation while being unable to read a single event above 'public'.
 */
export async function resetCursor(
  db: DB,
  ctx: AuditContext,
  consumer: string,
  toEventId: number
): Promise<void> {
  assertCan(ctx.principal, 'audit:read', {});
  if (!ctx.reason?.trim()) {
    throw new DomainEventError('reason_required', 'Moving a consumer cursor requires a reason.');
  }
  if (!Number.isInteger(toEventId) || toEventId < 0) {
    throw new DomainEventError('bad_cursor', 'A cursor position must be a non-negative integer.');
  }

  const key = cursorKey(consumer);
  const before = await cursorFor(db, consumer);

  await db.insert(s.idSequences)
    .values({ prefix: key, year: CURSOR_YEAR, next: toEventId })
    .onConflictDoUpdate({
      target: [s.idSequences.prefix, s.idSequences.year],
      set: { next: toEventId },
    });

  await writeAudit(db, ctx, {
    entityType: 'domain_event_cursor',
    entityId: consumer,
    action: 'update',
    oldValue: { cursor: before },
    newValue: { cursor: toEventId },
  });
}

/**
 * Every consumer cursor with its lag, for an operations screen.
 *
 * Gated, because every other read in this module is. It names the federation's
 * internal consumers, the size of the feed and how far behind each one is —
 * which is an operational map of what the federation runs and where it is
 * currently blind. Same national `audit:read` test as `resetCursor()`, so the
 * authority to see a cursor and the authority to move it stay together.
 */
export async function cursorReport(
  db: DB,
  ctx: { principal?: Principal | null } | null
): Promise<{
  head: number;
  consumers: Array<{ consumer: string; cursor: number; lag: number }>;
}> {
  assertCan(ctx?.principal, 'audit:read', {});

  const headRows = await db
    .select({ head: sql<number>`coalesce(max(${s.domainEvents.id}), 0)::int` })
    .from(s.domainEvents);
  const head = Number(headRows[0]?.head ?? 0);

  const rows = await db.select().from(s.idSequences).where(and(
    eq(s.idSequences.year, CURSOR_YEAR),
    sql`${s.idSequences.prefix} LIKE ${CURSOR_PREFIX + ':%'}`
  ));

  return {
    head,
    consumers: rows
      .map((r: any) => ({
        consumer: String(r.prefix).slice(CURSOR_PREFIX.length + 1),
        cursor: Number(r.next),
        lag: Math.max(0, head - Number(r.next)),
      }))
      .sort((a: { consumer: string }, b: { consumer: string }) => a.consumer.localeCompare(b.consumer)),
  };
}
