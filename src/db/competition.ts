// Competition events, categories and entries — the gate a championship stands on.
//
//   EVENT → TECHNICAL REVIEW → SANCTION → PUBLICATION → REGISTRATION →
//   ENTRY (eligibility decided and evidenced) → CHECK-IN → WEIGH-IN → COMPETITION
//
// Two things make this module worth having.
//
// FIRST, THE LIFECYCLE IS A STATE MACHINE, NOT A COLUMN. `eventStatus` has
// fourteen values; a free-text update would let a draft become live, or
// registration open on an event nobody ever sanctioned. Every legal transition is
// enumerated below and everything else is refused. A championship that was never
// sanctioned is not a federation event, and this is where that is enforced.
//
// SECOND, AN ENTRY CARRIES ITS OWN JUSTIFICATION. `enterEvent` stores the
// eligibility decision AND the evidence behind it, exactly as grading.ts does,
// so a refusal can be explained months later from the record rather than
// re-derived from regulations that have since changed.
//
// WHAT THIS MODULE DOES NOT DO: it does not know a single MMAKF competition
// rule. Age bounds, weight bounds, minimum grades, entry quotas and fees are
// CONFIGURATION carried on the category row. An unset bound is not checked, and
// the stored result says it was not set — never that the athlete cleared a
// threshold nobody approved.

import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import * as s from './schema';
import { PUBLIC_EVENT_STATUSES } from './competition.schema';
import { allocateFederationId, resolvePlacement, writeAudit, type AuditContext } from './federation';
import {
  assertCan, assertCanAnywhere, can, canAnywhere, visibleScopes,
  ForbiddenError, type Action, type Principal, type Resource,
} from '@/lib/rbac';
import { isUniqueViolation } from './pgerror';
import { entryWindow, parsePlan } from './registration-pricing';

type DB = any; // drizzle client (postgres.js in prod, PGlite in tests)

export class CompetitionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CompetitionError';
    this.code = code;
  }
}

export type EventStatus = (typeof s.eventStatus.enumValues)[number];
export type EntryStatus = (typeof s.entryStatus.enumValues)[number];
export type Discipline = (typeof s.disciplineKind.enumValues)[number];

const TEAM_DISCIPLINES: readonly Discipline[] = ['team_kata', 'team_kumite'];

// ─── The lifecycle ──────────────────────────────────────────────────────────

/**
 * Every legal move, exhaustively. Anything not listed here is refused.
 *
 * Read it as the federation's calendar policy in one place: an event is
 * technically reviewed, then sanctioned, then published, and only then may
 * registration open. Cancellation is reachable from anywhere before results
 * exist and from nowhere after — cancelling a championship that already produced
 * medals would falsify them.
 *
 * Exported because a state machine nobody can inspect is a state machine nobody
 * can trust: an admin screen renders the legal moves from this map rather than
 * keeping its own copy that can drift out of step.
 */
export const LEGAL_TRANSITIONS: Record<EventStatus, readonly EventStatus[]> = {
  draft: ['technical_review', 'cancelled'],
  technical_review: ['draft', 'sanction_review', 'cancelled'],
  // → approved is deliberately ABSENT: approval is what sanctionEvent() does,
  //   and it needs a sanctioning authority and a reference.
  sanction_review: ['technical_review', 'cancelled'],
  approved: ['published', 'postponed', 'cancelled'],
  published: ['registration_open', 'postponed', 'cancelled'],
  registration_open: ['registration_closed', 'postponed', 'cancelled'],
  registration_closed: ['registration_open', 'check_in', 'postponed', 'cancelled'],
  check_in: ['live', 'cancelled'],
  live: ['results_pending', 'cancelled'],
  results_pending: ['results_final'],
  results_final: ['archived'],
  archived: [],
  cancelled: [],
  // A postponed event has ALREADY been sanctioned — it keeps its authority and
  // its reference — so it resumes by being published again on the new date.
  // `approved` must not appear here (or anywhere in this map): transitionEvent
  // refuses that target unconditionally, and an admin screen rendering this map
  // as "the legal moves" would otherwise offer a button that always throws.
  // The map is the contract; it must not promise a move the module refuses.
  postponed: ['published', 'cancelled'],
};

// Statuses at which an event is public information. A FIFTH copy of this list
// lived here under a DIFFERENT NAME, which is why the duplication survived so
// long — nobody greps for a rule they believe is called something else. There
// is now one definition, in the schema beside the enum it constrains.
const PUBLIC_STATUSES: readonly EventStatus[] = PUBLIC_EVENT_STATUSES as readonly EventStatus[];

/** Once here, the entry list is history and must not be rewritten. */
const RESULTS_LOCKED_STATUSES: readonly EventStatus[] = ['results_final', 'archived'];

function eventPlacement(event: any): Resource {
  return {
    stateUnitId: event.stateUnitId,
    districtUnitId: event.districtUnitId,
    dojoId: event.organiserDojoId,
  };
}

async function loadEvent(db: DB, eventId: number) {
  const row = (await db.select().from(s.competitionEvents)
    .where(eq(s.competitionEvents.id, eventId)).limit(1))[0];
  if (!row) throw new CompetitionError('unknown_event', 'Unknown competition event');
  return row;
}

async function loadCategory(db: DB, categoryId: number) {
  const row = (await db.select().from(s.eventCategories)
    .where(eq(s.eventCategories.id, categoryId)).limit(1))[0];
  if (!row) throw new CompetitionError('unknown_category', 'Unknown event category');
  return row;
}

/**
 * May this principal read this event?
 *
 * Scope normally decides. The exception is a NATIONAL event, which carries no
 * state or district placement and would therefore be invisible to every scoped
 * administrator — including the state admin who has to enter athletes for it.
 * Once published, an event is public information, so any principal holding
 * `competition:read` somewhere may see it. An unpublished national event stays
 * national-only: open on the published, closed on the drafts.
 */
function assertEventReadable(principal: Principal, event: any): void {
  if (can(principal, 'competition:read', eventPlacement(event))) return;
  if (event.stateUnitId == null && event.districtUnitId == null
      && PUBLIC_STATUSES.includes(event.status)
      && canAnywhere(principal, 'competition:read')) return;
  throw new ForbiddenError('competition:read');
}

// ─── Events ─────────────────────────────────────────────────────────────────

export interface NewEvent {
  title: string;
  kind: (typeof s.eventKind.enumValues)[number];
  startsOn?: string | null;
  endsOn?: string | null;
  venue?: string | null;
  city?: string | null;
  stateUnitId?: number | null;
  districtUnitId?: number | null;
  organiserDojoId?: number | null;
  registrationOpensAt?: Date | null;
  registrationClosesAt?: Date | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  description?: string | null;
  rulesetVersion?: string | null;
}

/**
 * Create an event. It always starts in `draft`.
 *
 * The status is NOT taken from the caller. Accepting one would let a client post
 * an event straight into `registration_open` and skip sanction entirely — the
 * exact failure the state machine exists to prevent.
 */
export async function createEvent(db: DB, ctx: AuditContext, input: NewEvent) {
  // Resolve the placement BEFORE authorising, so the scope check is made against
  // a hierarchy that actually exists rather than one the caller asserted.
  const placement = await resolvePlacement(db, {
    stateUnitId: input.stateUnitId,
    districtUnitId: input.districtUnitId,
    dojoId: input.organiserDojoId,
  });
  assertCan(ctx.principal, 'competition:write', placement);

  if (!input.title?.trim()) {
    throw new CompetitionError('title_required', 'An event needs a title.');
  }
  if (input.startsOn && input.endsOn && input.endsOn < input.startsOn) {
    throw new CompetitionError(
      'dates_inverted',
      `An event cannot end (${input.endsOn}) before it starts (${input.startsOn}).`
    );
  }
  if (input.registrationOpensAt && input.registrationClosesAt
      && input.registrationClosesAt.getTime() < input.registrationOpensAt.getTime()) {
    throw new CompetitionError(
      'registration_window_inverted',
      'Registration cannot close before it opens.'
    );
  }

  const code = await allocateFederationId(db, 'EVT');
  const [row] = await db.insert(s.competitionEvents).values({
    code,
    title: input.title.trim(),
    kind: input.kind,
    status: 'draft',
    startsOn: input.startsOn ?? null,
    endsOn: input.endsOn ?? null,
    venue: input.venue ?? null,
    city: input.city ?? null,
    stateUnitId: placement.stateUnitId,
    districtUnitId: placement.districtUnitId,
    organiserDojoId: placement.dojoId,
    registrationOpensAt: input.registrationOpensAt ?? null,
    registrationClosesAt: input.registrationClosesAt ?? null,
    contactEmail: input.contactEmail ?? null,
    contactPhone: input.contactPhone ?? null,
    description: input.description ?? null,
    rulesetVersion: input.rulesetVersion ?? null,
  }).returning();

  await writeAudit(db, ctx, {
    entityType: 'competition_event',
    entityId: row.id,
    action: 'create',
    newValue: { code, title: row.title, kind: row.kind, status: 'draft' },
  });
  return row;
}

/**
 * Move an event to another status, or refuse.
 *
 * A reason is mandatory on EVERY move. A calendar that shows a national
 * championship was cancelled but not why is worthless to the clubs that had
 * already booked travel, and the audit row is the only place that answer
 * survives.
 */
export async function transitionEvent(
  db: DB,
  ctx: AuditContext,
  input: { eventId: number; to: EventStatus; reason: string },
  now: Date = new Date()
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventPlacement(event));

  if (!input.reason?.trim()) {
    throw new CompetitionError('reason_required', 'Every status change must record why it was made.');
  }
  const from: EventStatus = event.status;
  if (input.to === from) {
    throw new CompetitionError('no_change', `This event is already ${from.replace(/_/g, ' ')}.`);
  }
  if (input.to === 'approved') {
    // The one transition that cannot be made by status alone: approval IS the
    // sanction, and a sanction without an authority and a reference is a claim
    // rather than a record.
    throw new CompetitionError(
      'requires_sanction',
      'An event becomes approved only through sanctionEvent(), which records the sanctioning authority and reference.'
    );
  }
  const legal = LEGAL_TRANSITIONS[from] ?? [];
  if (!legal.includes(input.to)) {
    throw new CompetitionError(
      'illegal_transition',
      legal.length === 0
        ? `An event that is ${from.replace(/_/g, ' ')} is final and cannot change status.`
        : `An event cannot go from ${from.replace(/_/g, ' ')} to ${input.to.replace(/_/g, ' ')}. Legal next steps: ${legal.join(', ')}.`
    );
  }

  // Guards the map alone cannot express. Each fails closed.
  if (input.to === 'registration_open') {
    if (!event.sanctionedAt) {
      throw new CompetitionError(
        'not_sanctioned',
        'Registration cannot open on an event that has not been sanctioned.'
      );
    }
    // A competition is entered by category, so it needs some. A seminar, camp,
    // training session, Dan training, grading or course is registered for
    // without categories (src/db/event-registrations.ts, 25 November 2026).
    const COMPETITIONS = ['national_championship', 'open_national', 'state_championship', 'district_championship', 'selection_trial'];
    const counted = COMPETITIONS.includes(String(event.kind))
      ? await db.select({ n: sql<number>`count(*)::int` }).from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id))
      : [{ n: 1 }];
    if (Number(counted[0]?.n ?? 0) === 0) {
      throw new CompetitionError(
        'no_categories',
        'Registration cannot open on an event with no categories to enter.'
      );
    }
  }

  const patch: Record<string, unknown> = { status: input.to, updatedAt: now };
  if (input.to === 'results_final') {
    // The point of no return for this event's entry list.
    patch.resultsFinalisedAt = now;
    patch.resultsFinalisedByUserId = ctx.principal.userId ?? null;
  }

  const [row] = await db.update(s.competitionEvents).set(patch)
    .where(eq(s.competitionEvents.id, event.id)).returning();

  await writeAudit(db, { ...ctx, reason: input.reason.trim() }, {
    entityType: 'competition_event',
    entityId: event.id,
    action: input.to === 'results_final' ? 'finalize' : input.to === 'cancelled' ? 'reject' : 'update',
    oldValue: { status: from },
    newValue: { status: input.to, at: now.toISOString(), by: ctx.principal.label },
  });
  return row;
}

/**
 * Sanction an event: who authorised it, and under what reference.
 *
 * This is the transition `transitionEvent` refuses to make, because it is the
 * one that carries authority. Re-sanctioning is refused rather than allowed to
 * overwrite — a second reference silently replacing the first would erase the
 * record of who actually approved the championship.
 */
export async function sanctionEvent(
  db: DB,
  ctx: AuditContext,
  input: {
    eventId: number;
    sanctionedByPersonId: number;
    sanctionReference: string;
    rulesetVersion?: string | null;
    reason?: string | null;
  },
  now: Date = new Date()
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:sanction', eventPlacement(event));

  if (!input.sanctionReference?.trim()) {
    throw new CompetitionError(
      'sanction_reference_required',
      'A sanction must record the federation reference it was issued under.'
    );
  }
  if (event.sanctionedAt) {
    throw new CompetitionError(
      'already_sanctioned',
      `This event was already sanctioned under ${event.sanctionReference ?? 'an unrecorded reference'}.`
    );
  }
  if (event.status !== 'sanction_review') {
    throw new CompetitionError(
      'not_in_sanction_review',
      `Only an event in sanction review can be sanctioned; this one is ${event.status.replace(/_/g, ' ')}.`
    );
  }

  const person = (await db.select().from(s.persons)
    .where(eq(s.persons.id, input.sanctionedByPersonId)).limit(1))[0];
  if (!person) {
    throw new CompetitionError('unknown_person', 'The sanctioning person is not on the federation register.');
  }

  const [row] = await db.update(s.competitionEvents).set({
    status: 'approved',
    sanctionedByPersonId: input.sanctionedByPersonId,
    sanctionedAt: now,
    sanctionReference: input.sanctionReference.trim(),
    rulesetVersion: input.rulesetVersion ?? event.rulesetVersion ?? null,
    updatedAt: now,
  }).where(eq(s.competitionEvents.id, event.id)).returning();

  await writeAudit(
    db,
    { ...ctx, reason: input.reason ?? null, authority: input.sanctionReference.trim() },
    {
      entityType: 'competition_event',
      entityId: event.id,
      action: 'approve',
      oldValue: { status: event.status, sanctionedAt: null },
      newValue: {
        status: 'approved',
        sanctionedByPersonId: input.sanctionedByPersonId,
        sanctionReference: input.sanctionReference.trim(),
        sanctionedAt: now.toISOString(),
      },
    }
  );
  return row;
}

// ─── Categories ─────────────────────────────────────────────────────────────

export interface NewCategory {
  eventId: number;
  code: string;
  label: string;
  discipline: Discipline;
  gender?: string | null;
  ageGroup?: string | null;
  minAgeYears?: number | null;
  maxAgeYears?: number | null;
  bornOnOrAfter?: string | null;
  bornOnOrBefore?: string | null;
  minWeightGrams?: number | null;
  maxWeightGrams?: number | null;
  minGradeOrdinal?: number | null;
  minGradeKind?: 'kyu' | 'dan' | null;
  teamSize?: number | null;
  drawFormat?: (typeof s.drawFormat.enumValues)[number] | null;
  maxEntries?: number | null;
  entriesPerDojo?: number | null;
  feeCode?: string | null;
  displayOrder?: number;
}

/** Categories may still be added while the event is being built and advertised. */
const CATEGORY_EDITABLE_STATUSES: readonly EventStatus[] = [
  'draft', 'technical_review', 'sanction_review', 'approved', 'published', 'registration_open',
];

/**
 * The one reserved category-gender label.
 *
 * There is deliberately NO list of permitted genders here. Which gender labels
 * exist, and how they are spelled, is the federation's — `persons.gender` is
 * free text filled in by MMAKF's own registration process, so a module that
 * enumerated `female | male | mixed` would be refusing the federation
 * permission to configure the categories it actually runs. A category gender is
 * therefore stored as given (case-folded) and compared literally against the
 * competitor's recorded gender, which is reportable either way.
 *
 * `mixed` is reserved only because it is the absence of a restriction rather
 * than a value any competitor is recorded as, and the eligibility check says so
 * in as many words.
 */
const OPEN_GENDER = 'mixed';

/** 1 → 1st, 2 → 2nd, 3 → 3rd, 11 → 11th. The naive `${n}th` produced "3th kyu". */
function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

function assertWholeNumber(value: number | null | undefined, field: string, min = 0): void {
  if (value == null) return;
  if (!Number.isInteger(value)) {
    // Weight is grams and age is years — both integers. A float here is either a
    // kilogram figure that was never converted or a rounding error waiting to
    // decide a medal.
    throw new CompetitionError('not_an_integer', `${field} must be a whole number; received ${value}.`);
  }
  if (value < min) {
    throw new CompetitionError('out_of_range', `${field} must be at least ${min}; received ${value}.`);
  }
}

/**
 * Add a category to an event.
 *
 * Every bound here is OPTIONAL, because every bound is MMAKF's to set. What this
 * function guarantees is only that a bound the federation DID set is coherent: a
 * maximum below its minimum is not a strict category, it is a category nobody
 * can ever enter, and it would otherwise be discovered on the morning of the
 * championship.
 */
export async function addCategory(db: DB, ctx: AuditContext, input: NewCategory) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventPlacement(event));

  if (!CATEGORY_EDITABLE_STATUSES.includes(event.status)) {
    throw new CompetitionError(
      'event_not_editable',
      `Categories cannot be added to an event that is ${event.status.replace(/_/g, ' ')}.`
    );
  }
  if (!input.code?.trim() || !input.label?.trim()) {
    throw new CompetitionError('code_and_label_required', 'A category needs both a code and a label.');
  }

  assertWholeNumber(input.minAgeYears, 'Minimum age');
  assertWholeNumber(input.maxAgeYears, 'Maximum age');
  assertWholeNumber(input.minWeightGrams, 'Minimum weight (grams)');
  assertWholeNumber(input.maxWeightGrams, 'Maximum weight (grams)');
  assertWholeNumber(input.maxEntries, 'Maximum entries', 1);
  assertWholeNumber(input.entriesPerDojo, 'Entries per dojo', 1);
  assertWholeNumber(input.teamSize, 'Team size', 1);
  assertWholeNumber(input.minGradeOrdinal, 'Minimum grade ordinal', 1);

  if (input.minAgeYears != null && input.maxAgeYears != null && input.minAgeYears > input.maxAgeYears) {
    throw new CompetitionError(
      'age_bounds_inverted',
      `Minimum age ${input.minAgeYears} is above maximum age ${input.maxAgeYears}; no athlete could enter.`
    );
  }
  if (input.bornOnOrAfter && input.bornOnOrBefore && input.bornOnOrAfter > input.bornOnOrBefore) {
    throw new CompetitionError(
      'birth_window_inverted',
      `Born-on-or-after ${input.bornOnOrAfter} is later than born-on-or-before ${input.bornOnOrBefore}; no athlete could enter.`
    );
  }
  if (input.minWeightGrams != null && input.maxWeightGrams != null
      && input.minWeightGrams > input.maxWeightGrams) {
    throw new CompetitionError(
      'weight_bounds_inverted',
      `Minimum weight ${input.minWeightGrams}g is above maximum weight ${input.maxWeightGrams}g; no athlete could enter.`
    );
  }

  const isTeam = TEAM_DISCIPLINES.includes(input.discipline);
  if (isTeam && (input.teamSize == null || input.teamSize < 2)) {
    throw new CompetitionError(
      'team_size_required',
      'A team category must state how many competitors make up a team.'
    );
  }
  if (!isTeam && input.teamSize != null) {
    throw new CompetitionError(
      'team_size_not_applicable',
      'An individual category cannot carry a team size.'
    );
  }

  // A gender restriction is stored exactly as the federation configured it. The
  // only refusal is a blank one, which is neither a restriction nor an absence
  // and would sit in the record meaning nothing.
  if (input.gender != null && !input.gender.trim()) {
    throw new CompetitionError(
      'blank_gender',
      'A category gender must either be set to a label the federation uses, or left unset for no restriction.'
    );
  }
  // A grade bound with no kind cannot be applied — kyu ordinals descend and dan
  // ordinals ascend, so "ordinal 5" means nothing on its own.
  if ((input.minGradeOrdinal == null) !== (input.minGradeKind == null)) {
    throw new CompetitionError(
      'grade_bound_incomplete',
      'A minimum grade needs both an ordinal and a kind (kyu or dan).'
    );
  }
  if (input.minGradeKind && !['kyu', 'dan'].includes(input.minGradeKind)) {
    throw new CompetitionError('unknown_grade_kind', 'Minimum grade kind must be kyu or dan.');
  }

  let row;
  try {
    [row] = await db.insert(s.eventCategories).values({
      eventId: input.eventId,
      code: input.code.trim(),
      label: input.label.trim(),
      discipline: input.discipline,
      gender: input.gender ? input.gender.trim().toLowerCase() : null,
      ageGroup: input.ageGroup ?? null,
      minAgeYears: input.minAgeYears ?? null,
      maxAgeYears: input.maxAgeYears ?? null,
      bornOnOrAfter: input.bornOnOrAfter ?? null,
      bornOnOrBefore: input.bornOnOrBefore ?? null,
      minWeightGrams: input.minWeightGrams ?? null,
      maxWeightGrams: input.maxWeightGrams ?? null,
      minGradeOrdinal: input.minGradeOrdinal ?? null,
      minGradeKind: input.minGradeKind ?? null,
      teamSize: input.teamSize ?? null,
      drawFormat: input.drawFormat ?? null,
      maxEntries: input.maxEntries ?? null,
      entriesPerDojo: input.entriesPerDojo ?? null,
      feeCode: input.feeCode ?? null,
      displayOrder: input.displayOrder ?? 0,
    }).returning();
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new CompetitionError(
        'duplicate_category',
        `This event already has a category with the code ${input.code.trim()}.`
      );
    }
    throw err;
  }

  await writeAudit(db, ctx, {
    entityType: 'event_category',
    entityId: row.id,
    action: 'create',
    newValue: { eventId: input.eventId, code: row.code, label: row.label, discipline: row.discipline },
  });
  return row;
}

// ─── Eligibility ────────────────────────────────────────────────────────────

export interface EligibilityCheck {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface EligibilityResult {
  eligible: boolean;
  /** Every rule considered, whether it passed, and the value it saw. */
  checks: EligibilityCheck[];
  reasons: string[];
  checkedAt: string;
  /** The date age and membership cover were tested against (YYYY-MM-DD). */
  asOf: string;
  /** Where that date came from — the event's first day, or failing that, today. */
  asOfBasis: 'competition_start' | 'entry_date';
  /** Present for team entries: the same decision, per member. */
  members?: Array<{ personId: number; eligible: boolean; checks: EligibilityCheck[]; reasons: string[] }>;
}

function ageOn(dob: string, on: Date): number {
  const born = new Date(`${dob}T00:00:00Z`);
  let age = on.getUTCFullYear() - born.getUTCFullYear();
  const m = on.getUTCMonth() - born.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < born.getUTCDate())) age--;
  return age;
}

/**
 * Decide whether one person may enter one category.
 *
 * Every rule comes from the CATEGORY, which MMAKF configures per event. Nothing
 * here invents an age band, a weight class or a minimum grade: an unset bound is
 * reported as unset and passes, because failing an athlete against a threshold
 * nobody approved is a worse error than admitting one the regulations never
 * excluded.
 *
 * The whole check list is returned and stored, so a refusal can be explained
 * from the record instead of re-derived from a category that may since have been
 * edited.
 *
 * AUTHORISED AGAINST THE COMPETITOR, not the event. The answer is a reading of
 * one person's record — their grade, their membership standing, their age band,
 * whether they are suspended — so an endpoint that exposed it ungated would let
 * anyone enumerate person ids and learn all of it. You may ask this question
 * about a competitor you administer.
 */
export async function checkEntryEligibility(
  db: DB,
  principal: Principal,
  personId: number,
  categoryId: number,
  on: Date = new Date()
): Promise<EligibilityResult> {
  const checks: EligibilityCheck[] = [];
  const reasons: string[] = [];

  const person = (await db.select().from(s.persons).where(eq(s.persons.id, personId)).limit(1))[0];
  if (!person) throw new CompetitionError('unknown_person', 'Unknown person');
  assertCan(principal, 'competition:read', {
    stateUnitId: person.stateUnitId, districtUnitId: person.districtUnitId, dojoId: person.dojoId,
  });
  const category = await loadCategory(db, categoryId);
  const event = await loadEvent(db, category.eventId);

  // WHICH DAY IS THE QUESTION ASKED ABOUT?
  //
  // Age bands and membership cover are questions about the DAY OF COMPETITION,
  // not the day an entry happens to be keyed in. Entries commonly open months
  // ahead: testing them against "today" admits a competitor whose membership
  // lapses before the championship, refuses one who is a year young in March
  // but inside the band in September, and produces a stored record that
  // contradicts the rule it claims to have applied.
  //
  // Where the event states no start date the check falls back to the entry
  // date, and `asOfBasis` says so — an assumption the federation can see is an
  // assumption it can correct.
  const asOf: string = event.startsOn ?? on.toISOString().slice(0, 10);
  const asOfBasis: 'competition_start' | 'entry_date' = event.startsOn ? 'competition_start' : 'entry_date';
  const asOfLabel = asOfBasis === 'competition_start'
    ? `${asOf} (first day of competition)`
    : `${asOf} (date of entry; this event states no start date)`;

  // 1. The person's own record must be in good standing.
  //
  //    A record the person made themselves at /register is 'pending' until the
  //    office verifies it. That is not bad standing: refusing it turned away
  //    every athlete who registered online, so nobody could enter (owner, 30
  //    November 2026: "no one is registering"). It passes, and says so; the
  //    entry list is still reviewed before the draw. Inactive, suspended and
  //    deceased records are refused as before.
  const personActive = person.status === 'active';
  const personPending = person.status === 'pending';
  checks.push({
    rule: 'person_active',
    passed: personActive || personPending,
    detail: personPending ? 'person status pending: a self-registered record awaiting the office’s verification' : `person status ${person.status}`,
  });
  if (!personActive && !personPending) reasons.push('The membership record is not active.');

  // 2. A current membership covering the day of competition. Insurance and
  //    safeguarding hang off this; a lapsed membership is not a technicality.
  const memberships = await db.select().from(s.memberships).where(and(
    eq(s.memberships.personId, personId),
    eq(s.memberships.status, 'active')
  ));
  const covering = memberships.filter((m: any) =>
    m.validFrom <= asOf && (!m.validTo || m.validTo >= asOf));
  // An athlete pays no membership (src/db/student-rule.ts): a registered member
  // record with its MMAKF member ID IS their membership, and they never hold a
  // membership term. Only a person who has held terms and let them lapse is
  // refused for the lapse.
  const anyTerm = memberships.length > 0 || (await db.select({ id: s.memberships.id }).from(s.memberships)
    .where(eq(s.memberships.personId, personId)).limit(1)).length > 0;
  const registeredMember = !anyTerm && Boolean(person.federationId);
  const membershipOk = covering.length > 0 || registeredMember;
  checks.push({
    rule: 'membership_active',
    passed: membershipOk,
    detail: covering.length > 0
      ? `${covering.length} active membership(s) covering ${asOfLabel}`
      : registeredMember
        ? `registered member ${person.federationId}; an athlete holds no membership term (student rule)`
        : memberships.length
          ? `${memberships.length} active membership(s) on record, none covering ${asOfLabel}`
          : `no active membership on record covering ${asOfLabel}`,
  });
  if (!membershipOk) reasons.push(`No active federation membership covering ${asOfLabel}.`);

  // 3. Birth-date window. Karate regulations define age by year of birth on the
  //    day of competition rather than by exact age — which is why the category
  //    carries dates and not only a number.
  if (category.bornOnOrAfter == null && category.bornOnOrBefore == null) {
    checks.push({
      rule: 'age_birth_window',
      passed: true,
      detail: 'no birth-date window set for this category',
    });
  } else if (!person.dob) {
    checks.push({
      rule: 'age_birth_window',
      passed: false,
      detail: 'no date of birth on record, so the birth-date window cannot be checked',
    });
    reasons.push('A date of birth is required to check this category’s birth-date window.');
  } else {
    const afterOk = category.bornOnOrAfter == null || person.dob >= category.bornOnOrAfter;
    const beforeOk = category.bornOnOrBefore == null || person.dob <= category.bornOnOrBefore;
    const passed = afterOk && beforeOk;
    checks.push({
      rule: 'age_birth_window',
      passed,
      detail: `born ${person.dob}; window ${category.bornOnOrAfter ?? 'unset'} .. ${category.bornOnOrBefore ?? 'unset'}`,
    });
    if (!passed) {
      reasons.push(
        `This category is for competitors born ${category.bornOnOrAfter ?? 'any time'} to ${category.bornOnOrBefore ?? 'any time'}; this competitor was born ${person.dob}.`
      );
    }
  }

  // 4. Exact-age bounds, when the category states them instead of, or as well
  //    as, the birth-date window.
  if (category.minAgeYears == null && category.maxAgeYears == null) {
    checks.push({ rule: 'age_years', passed: true, detail: 'no age bound set for this category' });
  } else if (!person.dob) {
    checks.push({
      rule: 'age_years',
      passed: false,
      detail: 'no date of birth on record, so the age bound cannot be checked',
    });
    reasons.push('A date of birth is required to check this category’s age bounds.');
  } else {
    const age = ageOn(person.dob, new Date(`${asOf}T00:00:00Z`));
    const passed = (category.minAgeYears == null || age >= category.minAgeYears)
      && (category.maxAgeYears == null || age <= category.maxAgeYears);
    checks.push({
      rule: 'age_years',
      passed,
      detail: `age ${age} on ${asOfLabel}; bounds ${category.minAgeYears ?? 'unset'} .. ${category.maxAgeYears ?? 'unset'}`,
    });
    if (!passed) {
      reasons.push(
        `This category is for ages ${category.minAgeYears ?? 'any'} to ${category.maxAgeYears ?? 'any'}; this competitor is ${age} on ${asOf}.`
      );
    }
  }

  // 5. Gender. A category with none set, or set to mixed, is open.
  const want = category.gender?.trim().toLowerCase() ?? null;
  if (!want || want === OPEN_GENDER) {
    checks.push({
      rule: 'gender',
      passed: true,
      detail: want === OPEN_GENDER ? 'category is mixed' : 'no gender restriction set for this category',
    });
  } else if (!person.gender) {
    checks.push({ rule: 'gender', passed: false, detail: `category is ${want}; no gender on record` });
    reasons.push('This category is restricted by gender and none is recorded for this competitor.');
  } else {
    const passed = person.gender.trim().toLowerCase() === want;
    checks.push({ rule: 'gender', passed, detail: `category is ${want}; competitor is ${person.gender}` });
    if (!passed) reasons.push(`This category is for ${want} competitors.`);
  }

  // 6. Minimum grade.
  //
  //    THE TRAP: kyu ordinals DESCEND towards mastery (10th kyu is a beginner,
  //    1st kyu is the highest kyu) while dan ordinals ASCEND. Comparing them the
  //    same way silently admits every beginner to a category meant for advanced
  //    competitors, and reads as correct in review. Hence the split below — and
  //    hence a bound with no kind is refused rather than guessed at.
  if (category.minGradeOrdinal == null) {
    checks.push({ rule: 'min_grade', passed: true, detail: 'no minimum grade set for this category' });
  } else if (!category.minGradeKind) {
    checks.push({
      rule: 'min_grade',
      passed: false,
      detail: `minimum ordinal ${category.minGradeOrdinal} set with no grade kind, so the rule cannot be applied`,
    });
    reasons.push('This category’s minimum grade is incomplete and cannot be applied.');
  } else {
    const ranks = await db.select().from(s.rankRecords).where(and(
      eq(s.rankRecords.personId, personId),
      eq(s.rankRecords.status, 'active')
    ));
    const dan = ranks.find((r: any) => r.kind === 'dan');
    const kyu = ranks.find((r: any) => r.kind === 'kyu');
    let passed: boolean;
    let detail: string;

    if (category.minGradeKind === 'dan') {
      passed = Boolean(dan) && dan.gradeOrdinal >= category.minGradeOrdinal;
      detail = dan
        ? `holds ${dan.gradeLabel} (dan ${dan.gradeOrdinal}), minimum dan ${category.minGradeOrdinal}`
        : `holds no active dan grade, minimum dan ${category.minGradeOrdinal}`;
    } else if (dan) {
      // Any dan grade sits above every kyu grade. Refusing a black belt from a
      // "minimum 5th kyu" category would be an obviously wrong answer.
      passed = true;
      detail = `holds ${dan.gradeLabel}, which is above every kyu grade`;
    } else {
      passed = Boolean(kyu) && kyu.gradeOrdinal <= category.minGradeOrdinal;
      detail = kyu
        ? `holds ${kyu.gradeLabel} (kyu ${kyu.gradeOrdinal}), minimum kyu ${category.minGradeOrdinal}`
        : `holds no active kyu grade, minimum kyu ${category.minGradeOrdinal}`;
    }
    checks.push({ rule: 'min_grade', passed, detail });
    if (!passed) {
      // Ordinal suffixes are computed, not concatenated: "3th kyu" on a refusal
      // notice is the sort of thing a club quotes back at the federation.
      reasons.push(
        category.minGradeKind === 'dan'
          ? `This category requires at least ${ordinal(category.minGradeOrdinal)} dan.`
          : `This category requires at least ${ordinal(category.minGradeOrdinal)} kyu.`
      );
    }
  }

  return {
    eligible: reasons.length === 0,
    checks,
    reasons,
    checkedAt: on.toISOString(),
    asOf,
    asOfBasis,
  };
}

// ─── Entries ────────────────────────────────────────────────────────────────

/**
 * Enter a competitor, or a team, into a category.
 *
 * The eligibility decision is stored WITH its evidence, and an ineligible entry
 * is still recorded — a refusal is part of the history and the club is owed an
 * explanation it can read back.
 *
 * An eligible entry becomes `fee_pending` rather than `confirmed` when the
 * category carries a fee code and no order is attached. That is not an invented
 * fee: the fee code is configuration the federation put on the category, and
 * confirming the entry regardless would assert a payment nobody recorded.
 */
export async function enterEvent(
  db: DB,
  ctx: AuditContext,
  input: {
    categoryId: number;
    personId?: number | null;
    /** Required for team categories; every member is checked in their own right. */
    members?: Array<{ personId: number; role?: string | null; position?: number | null }>;
    dojoId?: number | null;
    orderId?: number | null;
    /**
     * Hold an otherwise-confirmable entry at `submitted` for a human decision.
     *
     * An officer entering an athlete they administer has already made the
     * decision; a member of the public entering themselves has not, and the
     * federation says so on the entry form — the Tournament Commission confirms
     * the category before the event. The flag is set by the intake path, never
     * by a request body, so a public submission cannot confirm itself.
     */
    reviewRequired?: boolean;
    /** The delegation entering this competitor (src/db/nkl.ts), stored on the entry. */
    delegationId?: number | null;
    /**
     * An approved substitution (src/db/withdrawals.ts) — set by that module,
     * never by a request body. A replacement is entered after registration has
     * closed, so the registration status and window are not applied to it;
     * every eligibility rule still is, and the event must be sanctioned and
     * not yet finished.
     */
    substitution?: {
      replacesEntryId: number;
      /** The replaced entry's fee was settled, so it carries over to the replacement. */
      feeCarriedOver: boolean;
    };
  },
  now: Date = new Date()
) {
  const category = await loadCategory(db, input.categoryId);
  const event = await loadEvent(db, category.eventId);
  const isTeam = TEAM_DISCIPLINES.includes(category.discipline);

  const memberIds = isTeam
    ? (input.members ?? []).map((m) => m.personId)
    : input.personId != null ? [input.personId] : [];
  if (memberIds.length === 0) {
    throw new CompetitionError(
      'no_competitor',
      isTeam ? 'A team entry must name its members.' : 'An entry must name a competitor.'
    );
  }
  if (new Set(memberIds).size !== memberIds.length) {
    throw new CompetitionError('duplicate_member', 'The same person appears twice in this team.');
  }

  const people = await db.select().from(s.persons).where(inArray(s.persons.id, memberIds));
  if (people.length !== memberIds.length) {
    throw new CompetitionError('unknown_person', 'One or more competitors are not on the federation register.');
  }

  // AUTHORISATION FIRST, and against the COMPETITOR's placement rather than the
  // event's: entering an athlete is an act over that athlete's record, and an
  // administrator must not be able to reach another state's competitors by
  // picking a national event. It also comes before the event checks below, so an
  // unauthorised caller learns nothing about the event's state.
  for (const p of people) {
    assertCan(ctx.principal, 'competition:write', {
      stateUnitId: p.stateUnitId, districtUnitId: p.districtUnitId, dojoId: p.dojoId,
    });
  }

  if (isTeam) {
    if (category.teamSize == null) {
      throw new CompetitionError(
        'team_size_not_configured',
        'This team category states no team size, so a team cannot be validated against it.'
      );
    }
    if (memberIds.length !== category.teamSize) {
      throw new CompetitionError(
        'team_size_mismatch',
        `This category is for teams of ${category.teamSize}; ${memberIds.length} competitor(s) were named.`
      );
    }
  }

  // A championship nobody sanctioned must not take entries, whatever its status
  // column says. A status can be written straight into the table; a sanction
  // carries an authority and a reference. Check the fact, not the label.
  if (!event.sanctionedAt) {
    throw new CompetitionError(
      'not_sanctioned',
      'This event has not been sanctioned by the federation and cannot take entries.'
    );
  }
  if (input.substitution) {
    if (!['registration_open', 'registration_closed', 'check_in', 'live'].includes(event.status)) {
      throw new CompetitionError(
        'substitution_closed',
        `A replacement cannot be entered: this event is ${event.status.replace(/_/g, ' ')}.`
      );
    }
  } else if (event.status !== 'registration_open') {
    throw new CompetitionError(
      'registration_closed',
      `Entries are not open: this event is ${event.status.replace(/_/g, ' ')}.`
    );
  }
  // An unset window is not enforced, and the stored snapshot below says so.
  if (!input.substitution && event.registrationOpensAt && now.getTime() < new Date(event.registrationOpensAt).getTime()) {
    throw new CompetitionError(
      'registration_not_yet_open',
      `Registration opens ${new Date(event.registrationOpensAt).toISOString()}.`
    );
  }
  // An edition with a price list (src/db/registration-pricing.ts) closes normal
  // registration at the end of its last ordinary period. In a late period the
  // entry is a late application, held until the federation accepts it; after
  // it, only an exception granted for this delegation or person lets it in.
  const priceWindow = input.substitution
    ? { refuse: null, late: null, exception: null }
    : entryWindow(parsePlan(event.registrationPricing), { delegationId: input.delegationId ?? null, personIds: memberIds }, now);
  if (priceWindow.refuse) throw new CompetitionError('registration_closed', priceWindow.refuse);
  if (!input.substitution && !priceWindow.exception && event.registrationClosesAt && now.getTime() > new Date(event.registrationClosesAt).getTime()) {
    throw new CompetitionError(
      'registration_closed',
      `Registration closed ${new Date(event.registrationClosesAt).toISOString()}.`
    );
  }

  const lead = people.find((p: any) => p.id === memberIds[0]);
  const dojoId = input.dojoId ?? lead?.dojoId ?? null;

  // Quotas, only where the federation set them.
  const live = await db.select().from(s.eventEntries).where(and(
    eq(s.eventEntries.categoryId, category.id),
    sql`${s.eventEntries.status} NOT IN ('withdrawn', 'ineligible')`
  ));
  if (category.maxEntries != null && live.length >= category.maxEntries) {
    throw new CompetitionError(
      'category_full',
      `This category is limited to ${category.maxEntries} entries and is full.`
    );
  }
  if (category.entriesPerDojo != null && dojoId != null) {
    const fromDojo = live.filter((e: any) => e.dojoId === dojoId).length;
    if (fromDojo >= category.entriesPerDojo) {
      throw new CompetitionError(
        'dojo_quota_reached',
        `This category allows ${category.entriesPerDojo} entries per dojo, and this dojo already has ${fromDojo}.`
      );
    }
  }

  // For a team the unique index cannot help — personId is null on the entry row
  // — so the double-entry guard is explicit here.
  if (isTeam) {
    const clash = await db
      .select({ personId: s.entryMembers.personId })
      .from(s.entryMembers)
      .innerJoin(s.eventEntries, eq(s.entryMembers.entryId, s.eventEntries.id))
      .where(and(
        eq(s.eventEntries.categoryId, category.id),
        inArray(s.entryMembers.personId, memberIds),
        sql`${s.eventEntries.status} <> 'withdrawn'`
      ));
    if (clash.length) {
      throw new CompetitionError(
        'already_entered',
        'One or more of these competitors is already entered in this category.'
      );
    }
  }

  const perMember: Array<{ personId: number } & EligibilityResult> = [];
  for (const id of memberIds) {
    perMember.push({
      personId: id,
      ...(await checkEntryEligibility(db, ctx.principal, id, category.id, now)),
    });
  }
  const eligible = perMember.every((m) => m.eligible);
  const eligibility: EligibilityResult = {
    eligible,
    checks: isTeam
      ? perMember.map((m) => ({
          rule: `member_${m.personId}`,
          passed: m.eligible,
          detail: m.eligible ? 'eligible' : m.reasons.join(' '),
        }))
      : perMember[0].checks,
    reasons: perMember.flatMap((m) => m.reasons),
    checkedAt: now.toISOString(),
    // Every member is checked against the same event, so the date the age and
    // membership rules were tested against is one fact, not one per member.
    asOf: perMember[0].asOf,
    asOfBasis: perMember[0].asOfBasis,
    ...(isTeam
      ? {
          members: perMember.map((m) => ({
            personId: m.personId, eligible: m.eligible, checks: m.checks, reasons: m.reasons,
          })),
        }
      : {}),
  };

  const feeOutstanding = Boolean(category.feeCode) && input.orderId == null && !input.substitution?.feeCarriedOver;
  const status: EntryStatus = !eligible
    ? 'ineligible'
    : feeOutstanding
      ? 'fee_pending'
      : input.reviewRequired || priceWindow.late?.status === 'pending'
        ? 'submitted'
        : 'confirmed';

  const entryNo = await allocateFederationId(db, 'ENT');
  let row;
  try {
    [row] = await db.insert(s.eventEntries).values({
      entryNo,
      eventId: event.id,
      categoryId: category.id,
      // A team entry has no single owning person; its members are rows of their
      // own, which also keeps the (category, person) unique index meaningful.
      personId: isTeam ? null : memberIds[0],
      dojoId,
      stateUnitId: lead?.stateUnitId ?? null,
      status,
      eligibilityCheckedAt: now,
      // Frozen evidence: the decision, the category as it stood, the
      // registration window that was (or was not) enforced, and the sanction the
      // event was running under.
      eligibilitySnapshot: {
        ...eligibility,
        category: {
          code: category.code, label: category.label, discipline: category.discipline,
          gender: category.gender, bornOnOrAfter: category.bornOnOrAfter,
          bornOnOrBefore: category.bornOnOrBefore, minAgeYears: category.minAgeYears,
          maxAgeYears: category.maxAgeYears, minWeightGrams: category.minWeightGrams,
          maxWeightGrams: category.maxWeightGrams, minGradeOrdinal: category.minGradeOrdinal,
          minGradeKind: category.minGradeKind, teamSize: category.teamSize,
        },
        registrationWindow: {
          opensAt: event.registrationOpensAt ?? null,
          closesAt: event.registrationClosesAt ?? null,
          enforced: Boolean(event.registrationOpensAt || event.registrationClosesAt),
        },
        sanction: { reference: event.sanctionReference, sanctionedAt: event.sanctionedAt },
      },
      ineligibleReason: eligible ? null : eligibility.reasons.join(' '),
      orderId: input.orderId ?? null,
      delegationId: input.delegationId ?? null,
      replacesEntryId: input.substitution?.replacesEntryId ?? null,
      lateReview: priceWindow.late as any,
    }).returning();
  } catch (err) {
    if (isUniqueViolation(err)) {
      // The unique index is (categoryId, personId) and does NOT exclude
      // withdrawn entries, so a club that withdrew a competitor and tried to
      // re-enter them was told "already entered" — a refusal that reads as
      // wrong to the only people who can act on it. Name the entry and the
      // state it is actually in, so the refusal is defensible from the record.
      const [clash] = await db.select({
        entryNo: s.eventEntries.entryNo, status: s.eventEntries.status,
      }).from(s.eventEntries).where(and(
        eq(s.eventEntries.categoryId, category.id),
        eq(s.eventEntries.personId, memberIds[0])
      )).limit(1);
      throw new CompetitionError(
        'already_entered',
        clash
          ? `This competitor already has entry ${clash.entryNo} in this category (${clash.status.replace(/_/g, ' ')}); a second entry cannot be created.`
          : 'This competitor is already entered in this category.'
      );
    }
    throw err;
  }

  if (isTeam) {
    for (const [i, m] of (input.members ?? []).entries()) {
      await db.insert(s.entryMembers).values({
        entryId: row.id,
        personId: m.personId,
        role: m.role ?? 'competitor',
        position: m.position ?? i + 1,
      });
    }
  }

  await writeAudit(db, ctx, {
    entityType: 'event_entry',
    entityId: row.id,
    action: 'create',
    newValue: {
      entryNo, eventId: event.id, categoryId: category.id,
      competitors: memberIds, status, eligible,
    },
  });

  return { ...row, eligibility };
}

// ─── Public entry intake ────────────────────────────────────────────────────

/**
 * Who the federation is acting as when it accepts an entry from the public.
 *
 * The same device src/db/applications.ts uses, and for the same reason. A
 * competitor filling in the form on /events is not signed in and holds no
 * authority, but writing to the entry register demands 'competition:write'.
 * Rather than loosening that check — which would leave the endpoint writing
 * federation records on an anonymous caller's say-so — the intake path acts
 * explicitly AS THE FEDERATION, under a label that says so in every audit row.
 *
 * The important property: this principal is constructed here and is never
 * derived from a request. No header, cookie or body field can cause a caller to
 * be treated as the system.
 */
export function systemEntryIntakePrincipal(): Principal {
  return {
    userId: null,
    label: 'system:event-entry-intake',
    bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }],
  };
}

export function systemEntryIntakeContext(opts: { ip?: string | null; requestId?: string | null } = {}): AuditContext {
  return {
    principal: systemEntryIntakePrincipal(),
    ip: opts.ip ?? null,
    requestId: opts.requestId ?? null,
    reason: 'Entry submitted by the competitor through the public entry form.',
    authority: 'MMAKF event entry intake',
  };
}

export interface PublicEntryInput {
  /** The event's immutable code, never its display title. */
  eventCode: string;
  /** The category's code within that event. */
  categoryCode: string;
  /** The competitor's own federation membership number. */
  federationId: string;
  /** Their date of birth, YYYY-MM-DD — proof they hold that number. */
  dob: string;
  /**
   * The event's participation policy, accepted on the form (NKL brief, Part
   * 12): required when the event names a policy. `version` is the version the
   * form showed, so a policy replaced while the form was open is read again.
   */
  policy?: { accept?: boolean; name?: string; actingAs?: 'self' | 'guardian'; version?: string } | null;
  /**
   * The signed-in account's own member record (owner, 30 November 2026: one
   * smooth form, /enter/<code>). Set by the endpoint from the session, never
   * from the request body; when set, the number and date of birth are not asked.
   */
  selfPersonId?: number | null;
  /** The athlete's gender as they state it on the form: kept only when their record has none ('female' | 'male'). */
  declaredGender?: string | null;
}

// ─── Participation policies (the event's withdrawal, refund and substitution terms) ──

/** The approved policy in force under a code, or null when none is approved. */
export async function approvedPolicy(db: DB, code: string) {
  const [row] = await db.select().from(s.competitionPolicies)
    .where(and(eq(s.competitionPolicies.code, String(code).toUpperCase()), eq(s.competitionPolicies.status, 'approved')))
    .orderBy(desc(s.competitionPolicies.approvedAt)).limit(1);
  return row ?? null;
}

const acceptanceIpHash = (ip?: string | null) => (ip ? createHash('sha256').update(ip).digest('base64url').slice(0, 22) : null);

/**
 * Record one acceptance of a policy version: who accepted (the account, if
 * any), for whom (a person or a delegation), the typed name, the role and the
 * time; audited. The single writer of `policy_acceptances`, for the public
 * entry form here and for src/db/nkl.ts acceptPolicy().
 */
export async function recordPolicyAcceptance(
  db: DB,
  ctx: AuditContext,
  input: { policy: { id: number; code: string; version: string }; eventId: number; acceptedName: string; personId?: number | null; delegationId?: number | null; actingAs: 'self' | 'guardian' | 'delegation' },
  now: Date = new Date()
) {
  const [row] = await db.insert(s.policyAcceptances).values({
    policyId: input.policy.id, eventId: input.eventId, userId: (ctx.principal as any)?.userId ?? null,
    personId: input.personId ?? null, delegationId: input.delegationId ?? null,
    acceptedName: input.acceptedName.slice(0, 120), actingAs: input.actingAs, ipHash: acceptanceIpHash((ctx as any).ip), acceptedAt: now,
  }).returning();
  await writeAudit(db, ctx, {
    entityType: 'policy_acceptance', entityId: row.id, action: 'create',
    newValue: { eventId: input.eventId, policy: `${input.policy.code} v${input.policy.version}`, personId: input.personId ?? null, delegationId: input.delegationId ?? null, actingAs: input.actingAs },
  });
  return row;
}

export interface PublicEntryResult {
  entryId: number;
  entryNo: string;
  status: EntryStatus;
  eventCode: string;
  eventTitle: string;
  categoryCode: string;
  categoryLabel: string;
  eligible: boolean;
  /** Why an entry was refused, in the competitor's own terms. */
  reasons: string[];
  /** True when this submission matched an entry that already existed. */
  duplicate: boolean;
}

/** Trim, cap and normalise one field of a public submission. */
function intakeField(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function publicEntryResult(entry: any, event: any, category: any, duplicate: boolean): PublicEntryResult {
  const snapshot = (entry.eligibilitySnapshot ?? {}) as any;
  return {
    entryId: entry.id,
    entryNo: entry.entryNo,
    status: entry.status as EntryStatus,
    eventCode: event.code,
    eventTitle: event.title,
    categoryCode: category.code,
    categoryLabel: category.label,
    eligible: entry.status !== 'ineligible',
    reasons: Array.isArray(snapshot.reasons) ? snapshot.reasons.map(String) : [],
    duplicate,
  };
}

/**
 * Accept an entry submitted by a competitor from the public site.
 *
 * THIS IS THE ONLY WAY A PUBLIC ENTRY ENTERS THE FEDERATION'S RECORDS, and it
 * writes to the same `event_entries` table that draws, results and the annual
 * report read. Before this existed the public form appended to a Redis list
 * that no register, no draw and no report ever read: an entry was submitted, a
 * reference was issued, and the entry reached nothing.
 *
 * WHAT THE CLIENT MAY SAY, and what it may not:
 *
 *  · it names an EVENT and a CATEGORY by code, and both are looked up here — a
 *    code that is not published, not sanctioned or not open is refused;
 *  · it names a COMPETITOR by federation membership number and date of birth,
 *    and the person is resolved from the register. The two must agree, and a
 *    mismatch is reported identically to an unknown number so the endpoint
 *    cannot be used to test whether a membership number exists;
 *  · it says NOTHING about eligibility, scope, dojo, state or status. Every one
 *    of those is derived here from the competitor's own record.
 *
 * IDEMPOTENT. The same competitor entering the same category twice gets the
 * same entry back, not a second one. Two guards, because they fail at different
 * moments: the read below catches the double-clicked button, and the unique
 * index (category_id, person_id) catches two requests that raced past it.
 */
export async function submitPublicEntry(
  db: DB,
  input: PublicEntryInput,
  now: Date = new Date(),
  audit: { ip?: string | null; requestId?: string | null } = {}
): Promise<PublicEntryResult> {
  const ctx = systemEntryIntakeContext(audit);

  const eventCode = intakeField(input.eventCode, 64).toUpperCase();
  const categoryCode = intakeField(input.categoryCode, 64).toUpperCase();
  const federationId = intakeField(input.federationId, 64).toUpperCase();
  const dob = intakeField(input.dob, 10);
  const selfPersonId = Number.isInteger(input.selfPersonId) && (input.selfPersonId as number) > 0 ? (input.selfPersonId as number) : null;

  if (!eventCode || !categoryCode) {
    throw new CompetitionError('unknown_category', 'Choose the event and the category you are entering.');
  }
  if (!selfPersonId && !federationId) {
    throw new CompetitionError('unknown_competitor', 'Your federation membership number is required.');
  }
  // Checked before the lookup so a malformed date is a clear message rather
  // than an unhelpful "no member matches".
  if (!selfPersonId && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(`${dob}T00:00:00Z`)))) {
    throw new CompetitionError('bad_date_of_birth', 'Give the date of birth as YYYY-MM-DD.');
  }

  // The event, by its immutable code. Only an event the federation has
  // published exists as far as this endpoint is concerned; the sanction and
  // registration-window checks are enterEvent's, and are not repeated here.
  const event = (await db.select().from(s.competitionEvents)
    .where(eq(s.competitionEvents.code, eventCode)).limit(1))[0];
  if (!event || !PUBLIC_STATUSES.includes(event.status)) {
    throw new CompetitionError('unknown_event', 'That event is not open for entries.');
  }

  const category = (await db.select().from(s.eventCategories)
    .where(and(eq(s.eventCategories.eventId, event.id), eq(s.eventCategories.code, categoryCode)))
    .limit(1))[0];
  if (!category) {
    throw new CompetitionError('unknown_category', 'That category is not part of this event.');
  }

  // A team entry names competitors this form cannot verify, and the members are
  // rows of their own. Refused by name rather than half-created.
  if (TEAM_DISCIPLINES.includes(category.discipline)) {
    throw new CompetitionError(
      'team_entry_not_public',
      'Team entries are made by the unit rather than through this form. Ask your dojo to enter the team.'
    );
  }

  // The competitor, from the register. Membership number AND date of birth, so
  // a number quoted on a certificate is not on its own enough to enter somebody
  // else. One message for both failures — see the note above.
  let person = selfPersonId
    ? (await db.select().from(s.persons).where(eq(s.persons.id, selfPersonId)).limit(1))[0]
    : (await db.select().from(s.persons)
        .where(and(eq(s.persons.federationId, federationId), eq(s.persons.dob, dob)))
        .limit(1))[0];
  if (!person) {
    throw new CompetitionError(
      'unknown_competitor',
      selfPersonId
        ? 'Your account has no member record yet. Finish it on My MMAKF (one short form), then enter.'
        : 'No federation member matches that membership number and date of birth.'
    );
  }

  // The athlete's own statement of their gender, for a record that has none:
  // a gendered category cannot be checked without it. Never overwrites a
  // recorded value; the office sees it was self-declared.
  const declared = intakeField(input.declaredGender, 10).toLowerCase();
  if (!person.gender && (declared === 'female' || declared === 'male')) {
    await db.update(s.persons).set({ gender: declared, updatedAt: new Date() })
      .where(and(eq(s.persons.id, person.id), isNull(s.persons.gender)));
    await writeAudit(db, ctx, {
      entityType: 'person', entityId: person.id, action: 'update',
      newValue: { gender: declared, source: 'self-declared on a competition entry', eventCode: event.code },
    });
    person = { ...person, gender: declared };
  }

  /** The existing entry for this competitor in this category, if there is one. */
  const findExisting = async () =>
    (await db.select().from(s.eventEntries)
      .where(and(eq(s.eventEntries.categoryId, category.id), eq(s.eventEntries.personId, person.id)))
      .limit(1))[0];

  const existing = await findExisting();
  if (existing) {
    // A withdrawn entry is not a duplicate submission — it is a competitor
    // trying to re-enter a category they were taken out of. The unique index
    // does not exclude withdrawn rows, so this cannot be granted here; say so
    // plainly rather than returning the withdrawn entry as though it were live.
    if (existing.status === 'withdrawn') {
      throw new CompetitionError(
        'already_entered',
        `Entry ${existing.entryNo} for this category was withdrawn. Ask the Tournament Commission to reinstate it; a second entry cannot be created.`
      );
    }
    // A replay is still an event worth recording: it is evidence that the
    // competitor tried again, and it must be visible that no second entry was
    // created as a result.
    await writeAudit(db, ctx, {
      entityType: 'event_entry',
      entityId: existing.id,
      action: 'create',
      newValue: {
        channel: 'public_intake',
        outcome: 'duplicate_ignored',
        entryNo: existing.entryNo,
        eventCode: event.code,
        categoryCode: category.code,
        federationId: person.federationId,
        status: existing.status,
      },
    });
    return publicEntryResult(existing, event, category, true);
  }

  // The event's participation policy (withdrawal, refund, substitution): an
  // event that names one takes entries only once a version is approved, and
  // only from someone who has accepted that version on the form. Checked
  // before anything is written; the acceptance is recorded with the entry.
  let policyToRecord: { policy: any; name: string; actingAs: 'self' | 'guardian' } | null = null;
  if (event.policyCode) {
    const policy = await approvedPolicy(db, event.policyCode);
    if (!policy) {
      throw new CompetitionError('policy_not_approved', 'Entries for this event open once the federation approves its participation policy.');
    }
    const p = input.policy ?? null;
    if (!p || p.accept !== true) {
      throw new CompetitionError('policy_not_accepted', `Read and accept the ${policy.title} (version ${policy.version}) to enter this event.`);
    }
    if (p.version != null && String(p.version) !== String(policy.version)) {
      throw new CompetitionError('policy_changed', `The participation policy was updated to version ${policy.version} while the form was open. Read the new version and accept it again.`);
    }
    const name = intakeField(p.name, 120);
    if (name.length < 2) throw new CompetitionError('policy_name_required', 'Type your full name to accept the participation policy.');
    const actingAs = p.actingAs === 'guardian' ? 'guardian' : 'self';
    policyToRecord = { policy, name, actingAs };
  }

  let row: any;
  try {
    row = await enterEvent(
      db,
      ctx,
      { categoryId: category.id, personId: person.id, reviewRequired: true },
      now
    );
  } catch (err) {
    // Two requests raced past the read above and the database refused the
    // second. The entry the winner created is the answer to both.
    if (err instanceof CompetitionError && err.code === 'already_entered') {
      const raced = await findExisting();
      if (raced && raced.status !== 'withdrawn') return publicEntryResult(raced, event, category, true);
    }
    throw err;
  }

  if (policyToRecord) {
    await recordPolicyAcceptance(db, ctx, {
      policy: policyToRecord.policy, eventId: event.id, acceptedName: policyToRecord.name,
      personId: person.id, actingAs: policyToRecord.actingAs,
    }, now);
  }

  await writeAudit(db, ctx, {
    entityType: 'event_entry',
    entityId: row.id,
    action: 'create',
    newValue: {
      channel: 'public_intake',
      outcome: 'entered',
      entryNo: row.entryNo,
      eventCode: event.code,
      categoryCode: category.code,
      federationId: person.federationId,
      status: row.status,
      eligible: row.status !== 'ineligible',
    },
  });

  return publicEntryResult(row, event, category, false);
}

async function loadEntry(db: DB, entryId: number) {
  const entry = (await db.select().from(s.eventEntries)
    .where(eq(s.eventEntries.id, entryId)).limit(1))[0];
  if (!entry) throw new CompetitionError('unknown_entry', 'Unknown entry');
  const event = await loadEvent(db, entry.eventId);
  const category = await loadCategory(db, entry.categoryId);
  return { entry, event, category };
}

/**
 * OFFICIAL RECORDS LOCK.
 *
 * Once an event's results are final, its entry list is history: check-in times,
 * weigh-in weights and withdrawals are the evidence behind medals that have
 * already been published. Every mutation of an entry goes through here, because
 * a lock that one function forgets is not a lock — `recordWeighIn` could
 * previously rewrite the recorded weight of a competitor in a finalised
 * championship, and the row would carry no sign that it had ever said anything
 * else.
 */
/**
 * The lock as a QUESTION, for callers that must decide rather than throw.
 *
 * src/db/entitlements.ts asks it: a payment that clears after the results are
 * final cannot change the entry list, but it must not raise either — the money
 * has already been taken, and the answer is a recorded, refundable refusal
 * rather than an exception. Exported so the two places that care read ONE
 * definition of "locked"; a second copy of the status list is how a lock ends
 * up holding in one module and not the other.
 */
export function entriesAreLocked(event: { status?: string | null; resultsFinalisedAt?: Date | string | null }): boolean {
  return Boolean(event.resultsFinalisedAt) || RESULTS_LOCKED_STATUSES.includes(event.status as EventStatus);
}

function assertEntriesUnlocked(event: any, what: string): void {
  if (entriesAreLocked(event)) {
    throw new CompetitionError(
      'results_final',
      `This event’s results are final; ${what} can no longer be changed. Record a correction against the result instead.`
    );
  }
}

function assertEntryWritable(principal: Principal, entry: any, event: any): void {
  // The entry's own placement, falling back to the event's for an entry that
  // carries none — never an empty resource, which only a national binding
  // satisfies. Fail closed.
  assertCan(principal, 'competition:write', {
    stateUnitId: entry.stateUnitId ?? event.stateUnitId,
    districtUnitId: event.districtUnitId,
    dojoId: entry.dojoId,
  });
}

/** Check a competitor in on the day. */
export async function checkIn(db: DB, ctx: AuditContext, entryId: number, now: Date = new Date()) {
  const { entry, event } = await loadEntry(db, entryId);
  assertEntryWritable(ctx.principal, entry, event);
  assertEntriesUnlocked(event, 'a check-in');

  if (!['check_in', 'live'].includes(event.status)) {
    throw new CompetitionError(
      'check_in_not_open',
      `Check-in is not open: this event is ${event.status.replace(/_/g, ' ')}.`
    );
  }
  if (entry.status === 'checked_in' || entry.status === 'weighed_in') {
    throw new CompetitionError('already_checked_in', 'This entry is already checked in.');
  }
  if (entry.status !== 'confirmed') {
    // Covers ineligible, withdrawn, disqualified and — deliberately —
    // fee_pending: checking in an entry whose fee was never recorded would
    // assert a payment that does not exist.
    throw new CompetitionError(
      'entry_not_confirmed',
      `Only a confirmed entry can check in; this one is ${entry.status.replace(/_/g, ' ')}.`
    );
  }

  const [row] = await db.update(s.eventEntries).set({
    status: 'checked_in', checkedInAt: now, updatedAt: now,
  }).where(eq(s.eventEntries.id, entryId)).returning();

  await writeAudit(db, ctx, {
    entityType: 'event_entry',
    entityId: entryId,
    action: 'update',
    oldValue: { status: entry.status },
    newValue: { status: 'checked_in', checkedInAt: now.toISOString() },
  });
  return row;
}

export interface WeighInResult {
  entry: any;
  grams: number;
  /** null when the category sets no weight bound — the rule was not set. */
  withinLimit: boolean | null;
  detail: string;
}

/**
 * Record an official weigh-in, in GRAMS.
 *
 * Grams as integers, never kilograms as a float: 61.4 is not representable in
 * binary floating point, and a weight class decided by the last digit is exactly
 * where that bites. The recording official is required — an anonymous weight is
 * not evidence.
 *
 * A weight outside the category's bounds is RECORDED and reported, but the entry
 * is deliberately NOT auto-disqualified. Whether a failed weigh-in ends a
 * competitor's day, and whether they get a second attempt, is MMAKF competition
 * regulation. This function states the measurement and the fact that it falls
 * outside the configured limits, and leaves the decision to the officials who
 * hold it.
 */
export async function recordWeighIn(
  db: DB,
  ctx: AuditContext,
  input: { entryId: number; grams: number; officialPersonId: number },
  now: Date = new Date()
): Promise<WeighInResult> {
  const { entry, event, category } = await loadEntry(db, input.entryId);
  assertEntryWritable(ctx.principal, entry, event);
  assertEntriesUnlocked(event, 'a weigh-in');

  if (!Number.isInteger(input.grams)) {
    throw new CompetitionError(
      'weight_not_integer',
      `Weight is recorded in whole grams; received ${input.grams}.`
    );
  }
  if (input.grams <= 0) {
    throw new CompetitionError('weight_out_of_range', 'A recorded weight must be greater than zero.');
  }

  const official = (await db.select().from(s.persons)
    .where(eq(s.persons.id, input.officialPersonId)).limit(1))[0];
  if (!official) {
    throw new CompetitionError('unknown_official', 'The recording official is not on the federation register.');
  }

  if (!['checked_in', 'weighed_in'].includes(entry.status)) {
    throw new CompetitionError(
      'not_checked_in',
      `Only a checked-in entry can be weighed; this one is ${entry.status.replace(/_/g, ' ')}.`
    );
  }

  const hasBound = category.minWeightGrams != null || category.maxWeightGrams != null;
  const withinLimit = hasBound
    ? (category.minWeightGrams == null || input.grams >= category.minWeightGrams)
      && (category.maxWeightGrams == null || input.grams <= category.maxWeightGrams)
    : null;
  const detail = hasBound
    ? `${input.grams}g against bounds ${category.minWeightGrams ?? 'unset'} .. ${category.maxWeightGrams ?? 'unset'}`
    : `${input.grams}g; no weight limit set for this category`;

  const [row] = await db.update(s.eventEntries).set({
    weighInGrams: input.grams,
    weighInAt: now,
    weighInByPersonId: input.officialPersonId,
    // The measurement always stands; the STATUS only advances when it is inside
    // the configured limits, so an out-of-limit competitor cannot drift onto the
    // mat without an official making a decision.
    status: withinLimit === false ? entry.status : 'weighed_in',
    updatedAt: now,
  }).where(eq(s.eventEntries.id, input.entryId)).returning();

  await writeAudit(db, ctx, {
    entityType: 'event_entry',
    entityId: input.entryId,
    action: 'update',
    oldValue: { weighInGrams: entry.weighInGrams ?? null, status: entry.status },
    newValue: {
      weighInGrams: input.grams, withinLimit, detail,
      recordedBy: input.officialPersonId, at: now.toISOString(), status: row.status,
    },
  });

  return { entry: row, grams: input.grams, withinLimit, detail };
}

/** Withdraw an entry. The reason is mandatory and stays on the record. */
export async function withdraw(
  db: DB,
  ctx: AuditContext,
  input: { entryId: number; reason: string },
  now: Date = new Date()
) {
  const { entry, event } = await loadEntry(db, input.entryId);
  assertEntryWritable(ctx.principal, entry, event);

  if (!input.reason?.trim()) {
    throw new CompetitionError('reason_required', 'A withdrawal must record why it was made.');
  }
  if (entry.status === 'withdrawn') {
    throw new CompetitionError('already_withdrawn', 'This entry is already withdrawn.');
  }
  // Withdrawing an entry after the results are official would change who
  // competed in a championship that has already been published.
  assertEntriesUnlocked(event, 'an entry');

  const [row] = await db.update(s.eventEntries).set({
    status: 'withdrawn', withdrawnReason: input.reason.trim(), updatedAt: now,
  }).where(eq(s.eventEntries.id, input.entryId)).returning();

  await writeAudit(db, { ...ctx, reason: input.reason.trim() }, {
    entityType: 'event_entry',
    entityId: input.entryId,
    action: 'update',
    oldValue: { status: entry.status },
    newValue: { status: 'withdrawn', withdrawnReason: input.reason.trim() },
  });
  return row;
}

/** The statuses an entry can sit in while it is still waiting on the office. */
export const ENTRY_AWAITING_DECISION: readonly EntryStatus[] = [
  'draft', 'submitted', 'eligibility_check', 'fee_pending', 'ineligible',
];

export interface EntryDecision {
  entryId: number;
  decision: 'confirm' | 'reject';
  /** Required to reject: a refusal the federation cannot explain is not a decision. */
  reason?: string;
}

export interface EntryDecisionResult {
  entryId: number;
  entryNo: string;
  from: EntryStatus;
  to: EntryStatus;
  /** False when the entry was already in the decided state — a replay, not an error. */
  changed: boolean;
}

/**
 * Decide one entry in the register.
 *
 * The counterpart to submitPublicEntry: an entry that arrives from the public
 * form is held at `submitted` and somebody with authority over that competitor
 * has to move it. Without this the register filled up and nothing in it could
 * ever be worked.
 *
 * IDEMPOTENT BY DESIGN. Confirming an entry that is already confirmed, or
 * rejecting one already withdrawn, reports `changed: false` and writes nothing
 * — a double-clicked button is not an error and must not append a second
 * decision to the trail.
 *
 * WHAT IT REFUSES, AND WHY:
 *
 *  · `fee_pending` — the category carries a fee code and no order is attached.
 *    Confirming would assert a payment nobody recorded. The fee has to be
 *    recorded against the entry first.
 *  · `ineligible` — the stored eligibility decision says this competitor does
 *    not meet the category's own rules. Overriding it here would leave a record
 *    whose evidence contradicts its status.
 *  · anything past confirmation — checked in, weighed in, disqualified — is
 *    match-day history, not a queue item.
 */
export async function decideEntry(
  db: DB,
  ctx: AuditContext,
  input: EntryDecision,
  now: Date = new Date()
): Promise<EntryDecisionResult> {
  const { entry, event } = await loadEntry(db, input.entryId);
  assertEntryWritable(ctx.principal, entry, event);

  const from = entry.status as EntryStatus;
  const reason = (input.reason ?? '').trim();

  if (input.decision === 'reject') {
    if (from === 'withdrawn') {
      return { entryId: entry.id, entryNo: entry.entryNo, from, to: 'withdrawn', changed: false };
    }
    // withdraw() holds the reason rule, the results lock and the audit row.
    await withdraw(db, ctx, { entryId: entry.id, reason }, now);
    return { entryId: entry.id, entryNo: entry.entryNo, from, to: 'withdrawn', changed: true };
  }

  if (from === 'confirmed') {
    return { entryId: entry.id, entryNo: entry.entryNo, from, to: 'confirmed', changed: false };
  }
  assertEntriesUnlocked(event, 'an entry decision');

  if (from === 'fee_pending') {
    throw new CompetitionError(
      'fee_outstanding',
      `Entry ${entry.entryNo} carries an entry fee that has not been recorded against it. Record the payment before confirming; confirming now would assert a fee the federation has no record of.`
    );
  }
  if (from === 'ineligible') {
    throw new CompetitionError(
      'ineligible_entry',
      `Entry ${entry.entryNo} was refused on eligibility and cannot be confirmed. ${entry.ineligibleReason ?? ''}`.trim()
    );
  }
  if (!ENTRY_AWAITING_DECISION.includes(from)) {
    throw new CompetitionError(
      'not_decidable',
      `Entry ${entry.entryNo} is ${from.replace(/_/g, ' ')} and is no longer waiting on a decision.`
    );
  }

  await db.update(s.eventEntries)
    .set({ status: 'confirmed', updatedAt: now })
    .where(eq(s.eventEntries.id, entry.id));

  await writeAudit(db, reason ? { ...ctx, reason } : ctx, {
    entityType: 'event_entry',
    entityId: entry.id,
    action: 'approve',
    oldValue: { status: from },
    newValue: { status: 'confirmed', entryNo: entry.entryNo },
  });

  return { entryId: entry.id, entryNo: entry.entryNo, from, to: 'confirmed', changed: true };
}

// ─── Reads ──────────────────────────────────────────────────────────────────

/**
 * Scope filter for the event list.
 *
 * Returns null for national reach and `sql\`false\`` for none, so the caller
 * always filters IN THE QUERY rather than after it — knowing an id must never be
 * enough to read a row.
 */
function eventScopeCondition(principal: Principal, action: Action) {
  const scopes = visibleScopes(principal, action);
  if (scopes.kind === 'all') return null;
  if (scopes.kind === 'none') return sql`false`;

  const clauses: any[] = [];
  if (scopes.states.length) clauses.push(inArray(s.competitionEvents.stateUnitId, scopes.states));
  if (scopes.districts.length) clauses.push(inArray(s.competitionEvents.districtUnitId, scopes.districts));
  if (scopes.dojos.length) clauses.push(inArray(s.competitionEvents.organiserDojoId, scopes.dojos));
  // Published national events are public information; see assertEventReadable.
  clauses.push(and(
    isNull(s.competitionEvents.stateUnitId),
    isNull(s.competitionEvents.districtUnitId),
    inArray(s.competitionEvents.status, [...PUBLIC_STATUSES])
  ));
  return clauses.length === 1 ? clauses[0] : or(...clauses);
}

export async function listEvents(
  db: DB,
  principal: Principal,
  opts: { status?: EventStatus[]; limit?: number } = {}
) {
  // Gate on holding the action anywhere; the SQL filter below does the scoping,
  // so a state admin lists their own state rather than being refused outright.
  assertCanAnywhere(principal, 'competition:read');
  const conds: any[] = [];
  const scope = eventScopeCondition(principal, 'competition:read');
  if (scope) conds.push(scope);
  if (opts.status?.length) conds.push(inArray(s.competitionEvents.status, opts.status));

  const q = db.select().from(s.competitionEvents);
  const filtered = conds.length ? q.where(and(...conds)) : q;
  return filtered.orderBy(asc(s.competitionEvents.startsOn)).limit(opts.limit ?? 100);
}

export async function eventWithCategories(db: DB, principal: Principal, eventId: number) {
  const event = await loadEvent(db, eventId);
  assertEventReadable(principal, event);
  const categories = await db.select().from(s.eventCategories)
    .where(eq(s.eventCategories.eventId, eventId))
    .orderBy(asc(s.eventCategories.displayOrder), asc(s.eventCategories.code));
  return { event, categories };
}

/**
 * The entry list for one category.
 *
 * Columns are named explicitly rather than selected wholesale, so a later schema
 * addition cannot quietly widen what an entry list discloses. No dates of birth,
 * no contact details — an entry list says who is competing, it is not a member
 * export.
 */
export async function categoryEntries(db: DB, principal: Principal, categoryId: number) {
  const category = await loadCategory(db, categoryId);
  const event = await loadEvent(db, category.eventId);
  assertEventReadable(principal, event);

  const rows = await db
    .select({
      entryId: s.eventEntries.id,
      entryNo: s.eventEntries.entryNo,
      status: s.eventEntries.status,
      personId: s.eventEntries.personId,
      fullName: s.persons.fullName,
      federationId: s.persons.federationId,
      dojoId: s.eventEntries.dojoId,
      stateUnitId: s.eventEntries.stateUnitId,
      seed: s.eventEntries.seed,
      drawPosition: s.eventEntries.drawPosition,
      checkedInAt: s.eventEntries.checkedInAt,
      weighInGrams: s.eventEntries.weighInGrams,
      ineligibleReason: s.eventEntries.ineligibleReason,
      withdrawnReason: s.eventEntries.withdrawnReason,
    })
    .from(s.eventEntries)
    .leftJoin(s.persons, eq(s.eventEntries.personId, s.persons.id))
    .where(eq(s.eventEntries.categoryId, categoryId))
    .orderBy(asc(s.eventEntries.id));

  // `competition:read` is held by athletes, instructors, referees and every
  // other dojo — an entry list is close to public. The STATUS of an entry
  // belongs on it; the free-text reason behind a refusal or a withdrawal does
  // not, because it quotes a membership lapse, an injury or a suspension. The
  // reason is disclosed per row to the administrators who could have written it
  // — the same placement test that governs writing the entry — and withheld
  // otherwise, with the row saying it was withheld rather than that none exists.
  const entries = rows.map((r: any) => {
    const mayReadReasons = can(principal, 'competition:write', {
      stateUnitId: r.stateUnitId ?? event.stateUnitId,
      districtUnitId: event.districtUnitId,
      dojoId: r.dojoId,
    });
    return mayReadReasons
      ? { ...r, reasonsWithheld: false }
      : {
          ...r,
          ineligibleReason: null,
          withdrawnReason: null,
          reasonsWithheld: Boolean(r.ineligibleReason || r.withdrawnReason),
        };
  });

  return { category, entries };
}

/**
 * What the public may enter, right now.
 *
 * ONE definition of "open for entries", so the form and the endpoint cannot
 * disagree about it — a form offering an event submitPublicEntry then refuses is
 * how a competitor concludes the federation is broken. Everything here is a
 * fact on the event row: published status, a recorded sanction, and a
 * registration window that is either unset or currently open.
 *
 * Takes no principal deliberately. It is a public read and discloses only what
 * an entrant needs in order to enter: codes and labels, no entry counts, no
 * competitor names, no contact details.
 */
export async function entryOpenCatalogue(db: DB, now: Date = new Date()) {
  const events = await db.select({
    code: s.competitionEvents.code,
    title: s.competitionEvents.title,
    kind: s.competitionEvents.kind,
    startsOn: s.competitionEvents.startsOn,
    endsOn: s.competitionEvents.endsOn,
    venue: s.competitionEvents.venue,
    city: s.competitionEvents.city,
    id: s.competitionEvents.id,
    registrationClosesAt: s.competitionEvents.registrationClosesAt,
    policyCode: s.competitionEvents.policyCode,
    factStatus: s.competitionEvents.factStatus,
    registrationPricing: s.competitionEvents.registrationPricing,
  })
    .from(s.competitionEvents)
    .where(and(
      eq(s.competitionEvents.status, 'registration_open'),
      sql`${s.competitionEvents.sanctionedAt} IS NOT NULL`,
      // lte()/gte() map the Date through the column: a Date inside a raw sql``
      // template passes on PGlite and throws on the production driver.
      or(isNull(s.competitionEvents.registrationOpensAt), lte(s.competitionEvents.registrationOpensAt, now)),
      or(isNull(s.competitionEvents.registrationClosesAt), gte(s.competitionEvents.registrationClosesAt, now))
    ))
    .orderBy(asc(s.competitionEvents.startsOn), asc(s.competitionEvents.id));

  // The policy each event asks entrants to accept. An event whose policy is
  // not approved yet takes no entries (submitPublicEntry refuses them), so it
  // is not offered.
  const policies = new Map<string, any>();
  for (const code of new Set((events as any[]).map((e) => e.policyCode).filter(Boolean) as string[])) {
    policies.set(code, await approvedPolicy(db, code));
  }

  const ids = (events as any[]).map((e) => e.id);
  const categories = ids.length
    ? await db.select({
        eventId: s.eventCategories.eventId,
        code: s.eventCategories.code,
        label: s.eventCategories.label,
        discipline: s.eventCategories.discipline,
        displayOrder: s.eventCategories.displayOrder,
      })
        .from(s.eventCategories)
        .where(inArray(s.eventCategories.eventId, ids))
        .orderBy(asc(s.eventCategories.displayOrder), asc(s.eventCategories.code))
    : [];

  return (events as any[]).map((e) => ({
    code: e.code,
    title: e.title,
    kind: e.kind,
    startsOn: e.startsOn,
    endsOn: e.endsOn,
    venue: e.venue,
    city: e.city,
    registrationClosesAt: e.registrationClosesAt,
    factStatus: e.factStatus ?? null,
    /** The price list (src/db/registration-pricing.ts), for the fee now and the deadlines. */
    // Exceptions name people and delegations: never carried to a public page.
    registrationPricing: e.registrationPricing ? { ...e.registrationPricing, exceptions: [] } : null,
    // Team categories are entered by a club or state team (/compete), not here.
    teamCategories: (categories as any[]).filter((c) => c.eventId === e.id && TEAM_DISCIPLINES.includes(c.discipline)).length,
    policy: e.policyCode && policies.get(e.policyCode)
      ? { code: policies.get(e.policyCode).code, version: policies.get(e.policyCode).version, title: policies.get(e.policyCode).title, body: policies.get(e.policyCode).body }
      : null,
    policyPending: Boolean(e.policyCode && !policies.get(e.policyCode)),
    // Team categories are omitted: submitPublicEntry refuses them, so offering
    // one here would be an invitation the server declines.
    categories: (categories as any[])
      .filter((c) => c.eventId === e.id && !TEAM_DISCIPLINES.includes(c.discipline))
      .map((c) => ({ code: c.code, label: c.label, discipline: c.discipline })),
  })).filter((e) => e.categories.length > 0 && !e.policyPending);
}

/**
 * Entries waiting on a decision, scoped IN SQL.
 *
 * The scope filter is a predicate on the query rather than a filter applied to
 * the rows afterwards (§53): knowing an entry id must never be enough to read
 * it. A principal with no `competition:write` binding anywhere gets `false` and
 * therefore no rows, not an exception — this feeds a panel that other queues
 * share, and an operator who may work one queue and not another should see the
 * one they may work.
 */
export async function pendingEntryRegister(db: DB, principal: Principal, limit = 100) {
  const scopes = visibleScopes(principal, 'competition:write');
  const conds: any[] = [inArray(s.eventEntries.status, ENTRY_AWAITING_DECISION as any)];

  if (scopes.kind === 'none') {
    conds.push(sql`false`);
  } else if (scopes.kind === 'scoped') {
    const clauses: any[] = [];
    if (scopes.states.length) clauses.push(inArray(s.eventEntries.stateUnitId, scopes.states));
    if (scopes.dojos.length) clauses.push(inArray(s.eventEntries.dojoId, scopes.dojos));
    conds.push(clauses.length ? (clauses.length === 1 ? clauses[0] : or(...clauses)) : sql`false`);
  }

  return db.select({
    entryId: s.eventEntries.id,
    entryNo: s.eventEntries.entryNo,
    status: s.eventEntries.status,
    createdAt: s.eventEntries.createdAt,
    ineligibleReason: s.eventEntries.ineligibleReason,
    eventTitle: s.competitionEvents.title,
    eventCode: s.competitionEvents.code,
    categoryLabel: s.eventCategories.label,
    categoryCode: s.eventCategories.code,
    competitor: s.persons.fullName,
    federationId: s.persons.federationId,
  })
    .from(s.eventEntries)
    .innerJoin(s.competitionEvents, eq(s.eventEntries.eventId, s.competitionEvents.id))
    .innerJoin(s.eventCategories, eq(s.eventEntries.categoryId, s.eventCategories.id))
    .leftJoin(s.persons, eq(s.eventEntries.personId, s.persons.id))
    .where(and(...conds))
    .orderBy(asc(s.eventEntries.createdAt), asc(s.eventEntries.id))
    .limit(Math.min(Math.max(limit, 1), 500));
}
