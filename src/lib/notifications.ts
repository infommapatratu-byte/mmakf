// Notifications. Q-21.
//
// The `notifications` table exists and nothing writes to it. This is the engine
// that turns domain events into messages, and the transport that delivers them.
//
// THE RULE THAT SHAPES IT: DO NOT SPAM. A federation that emails a member about
// every event in the system trains them to ignore it, and the one message that
// mattered — a grading result, a safeguarding acknowledgement, a membership
// about to lapse — arrives in a stream they stopped reading months ago.
//
// So: every notification is derived from a domain event that ALREADY happened,
// deduplicated, batched where batching is honest, and suppressed where the
// recipient has said no. Nothing here invents a reason to contact someone.
//
// WHAT IS NOT CONFIGURED IS NOT SENT. No email provider exists in this project's
// dependencies. `transportStatus()` reports that plainly and messages queue
// rather than being silently dropped — a notification that was never delivered
// and never recorded as undelivered is worse than one that failed loudly.

import { commsRule, ROUTINE_EMAIL_TOPIC } from './comms-policy';
import { and, asc, desc, eq, inArray, isNull, ne, not, notInArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { log } from '@/lib/observability';

type DB = any;

export class NotificationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'NotificationError';
    this.code = code;
  }
}

// ─── What a member may be told about ────────────────────────────────────────

/**
 * The event types that produce a notification, and who receives each.
 *
 * A domain event NOT listed here produces nothing. That is deliberate: the feed
 * carries far more than a member needs to hear about, and an allow-list is the
 * only version of this that stays quiet by default.
 *
 * `essential` messages cannot be unsubscribed from. A grading result, a
 * certificate revocation and a safeguarding acknowledgement are consequences of
 * the federation's own decisions about that person — suppressing them would let
 * someone opt out of being told their credential was withdrawn.
 */
export const NOTIFIABLE = {
  GRADING_APPROVED:    { audience: 'subject', essential: true,  title: 'Your grading result' },
  CERTIFICATE_ISSUED:  { audience: 'subject', essential: true,  title: 'Your certificate has been issued' },
  CERTIFICATE_REVOKED: { audience: 'subject', essential: true,  title: 'A certificate has been withdrawn' },
  MEMBERSHIP_EXPIRING: { audience: 'subject', essential: true,  title: 'Your membership is due for renewal' },
  // ESSENTIAL, like its membership sibling. Something the member PAID FOR is
  // about to stop working; a preference switch that let the federation stop
  // saying so would turn a lapse into a surprise at the door.
  ENTITLEMENT_EXPIRING:{ audience: 'subject', essential: true,  title: 'Something on your MMAKF record is due for renewal' },
  ENTRY_CONFIRMED:     { audience: 'subject', essential: true,  title: 'Your competition entry is confirmed' },
  RESULT_FINALIZED:    { audience: 'subject', essential: false, title: 'Competition results published' },
  DRAW_PUBLISHED:      { audience: 'entrants', essential: false, title: 'The draw has been published' },
  RANKING_UPDATED:     { audience: 'subject', essential: false, title: 'National rankings updated' },
  LIVE_STARTED:        { audience: 'enrolled', essential: false, title: 'A live class has started' },
  // Reminders (src/db/engagement-reminders.ts): routine, so in the app and on
  // WhatsApp, and a member may switch each one off.
  LIVE_CLASS_SOON:        { audience: 'enrolled', essential: false, title: 'Your live class starts soon' },
  CLASS_SESSION_REMINDER: { audience: 'booked_active', essential: false, title: 'Your class is coming up' },
  EVENT_ENTRY_SOON:       { audience: 'event_entrants', essential: false, title: 'An event you entered is coming up' },
  COURSE_NUDGE:           { audience: 'subject', essential: false, title: 'Pick up your course where you left off' },
  AFFILIATION_EXPIRING:{ audience: 'unit',    essential: true,  title: 'Your affiliation is due for renewal' },
  CASE_ACKNOWLEDGED:   { audience: 'subject', essential: true,  title: 'Your report has been received' },
  APPROVAL_REQUESTED:  { audience: 'approvers', essential: true, title: 'An approval is waiting for you' },
  // The office's activity alerts (src/db/office-alerts.ts), pushed straight to
  // office accounts every five minutes. Essential, so a preference never mutes them.
  OFFICE_ACTIVITY:     { audience: 'office', essential: true, title: 'New activity for the office' },
  // ESSENTIAL, and not a preference anybody may switch off: somebody is
  // otherwise going to a dojo for a class that is not happening. The audience
  // is 'booked' — the people who actually hold a place on that occurrence,
  // which is a query this system can answer exactly rather than approximately.
  CLASS_SESSION_CANCELLED: { audience: 'booked', essential: true, title: 'A class has been cancelled' },
  CLASS_SESSION_RESCHEDULED: { audience: 'booked', essential: true, title: 'A class has moved' },
  // THE CLUB'S OWN MEMBERS, and only a CLUB's. See the 'unit_members' case in
  // resolveRecipients(): a national or state publication resolves to nobody
  // rather than to every member in the country.
  SCHEDULE_PUBLISHED: { audience: 'unit_members', essential: true, title: 'Your club’s timings have changed' },
  // ESSENTIAL, and not a preference anybody may switch off. A refunded
  // programme closes the technical library, the live classes and the course
  // material its members were using, and a learner who is not told reads that
  // as the site being broken. The audience is the programme's ROLL — an exact
  // query against program_participants, not an estimate — and it excludes
  // anybody who has already left it.
  PROGRAM_ACCESS_REVOKED: { audience: 'programme_roll', essential: true, title: 'Your programme access has ended' },

  // ── What a STUDENT buys (migration 0042) ─────────────────────────────────
  //
  // All four ESSENTIAL, and all four addressed to 'subject' — the named person
  // whose right to train it is, carried as `personId` on every one of these
  // payloads so `resolveRecipients()` never has to fall back to the entity id.
  //
  // Essential because every one of them is a consequence of the federation's own
  // decision about something that person PAID FOR. A preference switch that let
  // MMAKF stop saying "your training starts on the 3rd", "it has been extended",
  // "it has been withdrawn" or "you have been moved to another club" would turn
  // each of those into a child standing outside a hall.
  //
  // There is no entry here for a student MEMBERSHIP, and there never will be:
  // students do not hold one, so there is nothing to tell them about.
  TRAINING_ENTITLEMENT_GRANTED: { audience: 'subject', essential: true, title: 'Your training is confirmed' },
  TRAINING_RENEWED:             { audience: 'subject', essential: true, title: 'Your training has been renewed' },
  TRAINING_ACCESS_ENDED:        { audience: 'subject', essential: true, title: 'Your training entitlement has ended' },
  TRAINING_ENROLMENT_TRANSFERRED: { audience: 'subject', essential: true, title: 'You have been transferred to another club' },

  // ── The marketplace (migration 0029) ──────────────────────────────────────
  //
  // BUYER events and SELLER events are separate types, not one event with two
  // audiences. The two need different facts: a buyer is told their parcel is on
  // its way, a seller is told they have an order to pack. Publishing once and
  // choosing the recipient afterwards is how a buyer receives a seller's
  // dispatch deadline.
  //
  // ALL ESSENTIAL, and none a preference anybody may switch off. Each is a
  // consequence of a transaction the recipient is a party to: a parcel that has
  // left, money that has moved, goods somebody wants to send back, a decision
  // on a shop's standing. A preference that let MMAKF stop saying "your order
  // was dispatched" would turn a delivery into a doorstep surprise, and one
  // that suppressed "a return is waiting for your decision" would run the
  // seller's own response clock down for them.
  //
  // The judgement call is the review notice, essential for the same reason: a
  // published review is a public statement about that shop which the seller may
  // reply to, and a reply window they were never told about is not a right.
  MARKETPLACE_ORDER_PLACED:    { audience: 'buyer', essential: true, title: 'Your order has been placed' },
  MARKETPLACE_ORDER_PAID:      { audience: 'buyer', essential: true, title: 'Payment received for your order' },
  MARKETPLACE_ORDER_SHIPPED:   { audience: 'buyer', essential: true, title: 'Your order has been dispatched' },
  MARKETPLACE_ORDER_DELIVERED: { audience: 'buyer', essential: true, title: 'Your order has been delivered' },
  MARKETPLACE_RETURN_DECIDED:  { audience: 'buyer', essential: true, title: 'A decision on your return' },
  MARKETPLACE_REFUND_ISSUED:   { audience: 'buyer', essential: true, title: 'A refund has been issued to you' },

  MARKETPLACE_SELLER_ORDER_PLACED:         { audience: 'seller', essential: true, title: 'You have a new order' },
  MARKETPLACE_SELLER_ORDER_PAID:           { audience: 'seller', essential: true, title: 'An order has been paid for' },
  MARKETPLACE_SELLER_RETURN_REQUESTED:     { audience: 'seller', essential: true, title: 'A buyer has asked to return goods' },
  MARKETPLACE_SELLER_REFUND_POSTED:        { audience: 'seller', essential: true, title: 'A refund has been posted against your account' },
  MARKETPLACE_SELLER_REVIEW_PUBLISHED:     { audience: 'seller', essential: true, title: 'A review of your shop has been published' },
  MARKETPLACE_SELLER_LOW_STOCK:            { audience: 'seller', essential: true, title: 'Stock has fallen to your own low-stock level' },
  MARKETPLACE_SELLER_VERIFICATION_DECIDED: { audience: 'seller', essential: true, title: 'A verification decision on your seller account' },
  MARKETPLACE_PAYOUT_PAID:                 { audience: 'seller', essential: true, title: 'A payout to you has been paid' },

  // Job applications (src/db/applicant-desk.ts). Queued straight onto the applicant's account, so the
  // audience resolves to nobody here; NOT essential, so they go by web push and never by email —
  // recruitment emails only the offer letter (owner, 28 November 2026).
  JOB_APPLICATION_UPDATED: { audience: 'applicant', essential: false, title: 'An update on your job application' },
  JOB_APPLICATION_MESSAGE: { audience: 'applicant', essential: false, title: 'A message about your job application' },

  // Support conversations (src/db/support-conversations.ts). Queued straight onto the account that
  // started the conversation, so the audience resolves to nobody here; not essential, so by web push
  // and in the bell, never by email (the owner's brief: in-house support, not email).
  SUPPORT_TICKET_REPLY: { audience: 'requester', essential: false, title: 'A reply from MMAKF support' },

} as const;

export type NotifiableEvent = keyof typeof NOTIFIABLE;

export function isNotifiable(eventType: string): eventType is NotifiableEvent {
  return Object.prototype.hasOwnProperty.call(NOTIFIABLE, eventType);
}

// ─── Transport ──────────────────────────────────────────────────────────────

export interface TransportStatus {
  channel: string;
  configured: boolean;
  reason: string;
}

/**
 * What can actually be delivered right now.
 *
 * `in_app` always works — it is a row this system owns. Everything else needs a
 * provider that is not a dependency of this project, and saying so is the point:
 * a federation that believes it is emailing members and is not has a worse
 * problem than one that knows it is not.
 */
/**
 * SMTP, for a federation whose mail lives in an ordinary mailbox (GoDaddy /
 * Titan: smtp.titan.email, port 465, implicit TLS). All three of host, user and
 * password must be present; a partial configuration is NOT configured, so a
 * missing password parks mail in the queue instead of failing every row.
 */
export function smtpConfig(): { host: string; port: number; secure: boolean; user: string; pass: string } | null {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 465) || 465;
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  return { host, port, secure, user, pass };
}

/**
 * Karate India Network's own mailbox (owner, 24 December 2026: "mail should go
 * by connect@karate.net.in for KIN"). With Titan or GoDaddy mail the sender must
 * be the mailbox that signs in, so KIN needs its own: KIN_SMTP_USER and
 * KIN_SMTP_PASS in Vercel, KIN_EMAIL_FROM for the name it is sent in, and
 * KIN_SMTP_HOST / KIN_SMTP_PORT only when that mailbox is on another server.
 * Not set, KIN's email goes from the federation mailbox, as before.
 */
export function kinSmtpConfig(): { host: string; port: number; secure: boolean; user: string; pass: string; from: string } | null {
  const user = (process.env.KIN_SMTP_USER || '').trim();
  const pass = process.env.KIN_SMTP_PASS || '';
  const host = (process.env.KIN_SMTP_HOST || process.env.SMTP_HOST || '').trim();
  if (!host || !user || !pass) return null;
  const port = Number(process.env.KIN_SMTP_PORT || process.env.SMTP_PORT || 465) || 465;
  const secureVar = process.env.KIN_SMTP_SECURE ?? process.env.SMTP_SECURE;
  const secure = secureVar ? secureVar === 'true' : port === 465;
  const from = (process.env.KIN_EMAIL_FROM || '').trim() || `Karate India Network <${user}>`;
  return { host, port, secure, user, pass, from };
}

/** Karate India Network's mailbox, as /admin/communications shows it: the address, never the password. */
export function kinMailStatus(): { configured: boolean; reason: string } {
  const kin = kinSmtpConfig();
  return kin
    ? { configured: true, reason: `Password links, codes and "password changed" notices asked for on karate.net.in, and KIN staff sign-in details, go from Karate India Network's own mailbox, ${kin.user}, via ${kin.host}. Its other email still goes from the federation mailbox.` }
    : { configured: false, reason: "Karate India Network has no mailbox of its own yet, so its email goes from the federation mailbox. To send it from connect@karate.net.in, add KIN_SMTP_USER, KIN_SMTP_PASS and KIN_EMAIL_FROM in Vercel's Production settings." };
}

/** Which institution an email is sent for: each in its own name, from its own mailbox when it has one. */
export type MailBrand = 'mmakf' | 'kin';

function emailConfigured(): boolean {
  return Boolean(process.env.EMAIL_FROM && (process.env.EMAIL_PROVIDER_URL || smtpConfig()));
}

export function transportStatus(): TransportStatus[] {
  return [
    {
      channel: 'in_app',
      configured: true,
      reason: 'Delivered inside MMAKF. Always available.',
    },
    {
      channel: 'email',
      configured: emailConfigured(),
      reason: emailConfigured()
        ? (smtpConfig() ? `Configured (SMTP via ${smtpConfig()!.host}).` : 'Configured (HTTP provider).')
        : 'No email transport is configured (set EMAIL_FROM plus either SMTP_HOST/SMTP_USER/SMTP_PASS or EMAIL_PROVIDER_URL). Email notifications are QUEUED, not sent.',
    },
    {
      channel: 'sms',
      configured: Boolean(process.env.SMS_PROVIDER_URL),
      reason: process.env.SMS_PROVIDER_URL
        ? 'Configured.'
        : 'No SMS provider is configured (SMS_PROVIDER_URL unset). SMS notifications are QUEUED, not sent.',
    },
  ];
}

// channelConfigured() lived here and had exactly one caller: a per-row check
// inside deliverQueued()'s loop, which is the shape that wedged the queue. The
// decision is now made once, in the query, so a helper that answers it per row
// is not just unused — it is the tempting wrong answer to keep within reach.

// ─── Queueing ───────────────────────────────────────────────────────────────

export interface QueueInput {
  personId?: number | null;
  userId?: number | null;
  channel?: 'in_app' | 'email' | 'sms';
  title: string;
  body: string;
  linkUrl?: string | null;
  domainEventId?: number | null;
  /** 'high' for formal and account mail (communication policy); delivered first and from the quota's reserve. */
  priority?: 'high' | 'normal' | 'low';
}

/**
 * Queue one notification.
 *
 * DEDUPLICATED ON THE DOMAIN EVENT. A consumer that is retried — which is the
 * normal way a cursor-based consumer behaves after a failure — must not send the
 * same person the same message twice. The guard is a lookup rather than a unique
 * index because a person may legitimately receive the same event on two channels.
 */
export async function queue(db: DB, input: QueueInput) {
  const channel = input.channel ?? 'in_app';

  if (input.domainEventId != null && input.personId != null) {
    const existing = (await db
      .select({ id: s.notifications.id })
      .from(s.notifications)
      .where(and(
        eq(s.notifications.domainEventId, input.domainEventId),
        eq(s.notifications.personId, input.personId),
        eq(s.notifications.channel, channel)
      ))
      .limit(1))[0];
    if (existing) return { ...existing, deduplicated: true };
  }

  const [row] = await db.insert(s.notifications).values({
    personId: input.personId ?? null,
    userId: input.userId ?? null,
    channel,
    title: input.title.slice(0, 200),
    body: input.body.slice(0, 2000),
    linkUrl: input.linkUrl ?? null,
    domainEventId: input.domainEventId ?? null,
    priority: input.priority ?? 'normal',
    // Queued, never "sent". Only a transport that actually delivered may say so.
    status: 'queued',
  }).returning();

  return { ...row, deduplicated: false };
}

// ─── Delivery ───────────────────────────────────────────────────────────────

export interface DeliveryReport {
  attempted: number;
  delivered: number;
  queuedNoTransport: number;
  failed: number;
  errors: string[];
  /** Emails left queued because today's quota is spent (or kept for formal mail). */
  deferredQuota?: number;
  /** Emails left queued because email is paused: the mailbox refused (see emailPause()). */
  deferredPaused?: number;
  /** Why email is paused, and until when, when it is. */
  emailPaused?: string;
}

// ─── The daily email quota (communication policy, 14 November 2026) ─────────
//
// The mailbox the federation sends from allows only so many messages a day.
// EMAIL_DAILY_QUOTA states it; while it is unset, nothing is held back and the
// count is only reported. When it is set, priority decides: formal and account
// mail ('high') may use the whole quota, everything else stops while the
// reserve (EMAIL_QUOTA_RESERVE_PERCENT, 20 by default) is all that is left, so a
// receipt is never refused because reminders spent the day's allowance.
export function emailQuota(env: Record<string, string | undefined> = process.env): { limit: number | null; reserve: number } {
  const limit = Number(env.EMAIL_DAILY_QUOTA);
  if (!Number.isInteger(limit) || limit <= 0) return { limit: null, reserve: 0 };
  const pct = Number(env.EMAIL_QUOTA_RESERVE_PERCENT ?? 20);
  const reserve = Math.ceil((limit * (Number.isFinite(pct) && pct >= 0 && pct <= 90 ? pct : 20)) / 100);
  return { limit, reserve };
}

/**
 * A direct email that went from Karate India Network's own mailbox (kinSmtpConfig()). It is recorded so
 * the email is accounted for, but it says nothing about the federation mailbox: it is not in that
 * mailbox's daily count, and it does not close the office's task about that mailbox.
 */
const KIN_DIRECT = 'direct-kin';
const notKinDirect = () => sql`${s.notifications.template} is distinct from ${KIN_DIRECT}`;

/** Emails handed to the federation mailbox's provider since midnight in India. */
export async function emailsSentToday(db: DB, now: Date = new Date()): Promise<number> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(s.notifications)
    .where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'sent'), notKinDirect(),
      sql`${s.notifications.sentAt} >= (${day}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`));
  return Number(row?.n ?? 0);
}

// ─── When the mailbox refuses: stop, wait, and do not hammer it ─────────────
//
// A wrong password refuses every email the same way, and so does a mailbox at
// its provider's sending limit. Trying every queued email in turn, every five
// minutes, is hundreds of refused sign-ins a day (owner, 18 November 2026: the
// setting was wrong for days), and a provider may lock a mailbox for less,
// which would shut out the people who use it by hand as well. So the first
// refusal of either kind stops email for the rest of the run, leaves the rest
// queued, and pauses email for EMAIL_PAUSE_MINUTES; then it is tried once more.
// A wrong setting can only be corrected by a new deployment, so a new one tries
// at once; "Check the mailbox" and a test email that goes end a pause as well.
// The office is told once a day. Nothing is lost: what waits is still queued.
export const EMAIL_PAUSE_MINUTES = 15;
const EMAIL_PAUSE_KEY = 'emailPause';

export interface EmailPause { kind: 'config' | 'limit'; reason: string; until: string; deployment: string }

/** This deployment. SMTP_* values change only with a new one. */
function deploymentId(): string {
  return process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || process.env.MMAKF_COMMIT || 'local';
}

/** The pause on email in force now, if any. */
export async function emailPause(db: DB, now: Date = new Date()): Promise<EmailPause | null> {
  try {
    const [row] = await db.select({ value: s.commsSettings.value }).from(s.commsSettings)
      .where(eq(s.commsSettings.key, EMAIL_PAUSE_KEY)).limit(1);
    const p = row?.value as EmailPause | undefined;
    if (!p?.until || !(new Date(p.until).getTime() > now.getTime())) return null;
    if (p.kind === 'config' && p.deployment !== deploymentId()) return null;
    return p;
  } catch {
    return null;   // a pause that cannot be read never stops email
  }
}

export async function pauseEmail(db: DB, kind: EmailPause['kind'], reason: string, now: Date = new Date()): Promise<EmailPause> {
  const value: EmailPause = {
    kind,
    reason: String(reason).slice(0, 400),
    until: new Date(now.getTime() + EMAIL_PAUSE_MINUTES * 60_000).toISOString(),
    deployment: deploymentId(),
  };
  try {
    await db.insert(s.commsSettings).values({ key: EMAIL_PAUSE_KEY, value })
      .onConflictDoUpdate({ target: s.commsSettings.key, set: { value, updatedAt: now } });
  } catch (err: any) {
    log.warn('notifications.pause_failed', { detail: String(err?.message ?? err).slice(0, 200) });
  }
  return value;
}

/** End the pause, or only a pause of one kind: the mailbox signed in, or an email went. */
export async function clearEmailPause(db: DB, kind?: EmailPause['kind']): Promise<void> {
  try {
    await db.delete(s.commsSettings).where(and(
      eq(s.commsSettings.key, EMAIL_PAUSE_KEY),
      ...(kind ? [sql`${s.commsSettings.value}->>'kind' = ${kind}`] : []),
    ));
  } catch { /* a pause ends by itself */ }
}

/** "Email is paused until 11:05 am: …", in India's time. */
export function pauseText(p: EmailPause): string {
  const until = new Date(p.until).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  return `Email is paused until ${until}, then tried again. ${p.reason}`;
}

/** Pause email after the mailbox refused, and tell the office, once a day. */
async function noteMailboxRefusal(db: DB, kind: EmailPause['kind'], message: string): Promise<EmailPause> {
  const pause = await pauseEmail(db, kind, message);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  // Once a day, but again the same day if the first task closed itself
  // (closeResolvedMailTasks()) and the mailbox has refused since.
  let key = `email-${kind}:${day}`;
  try {
    const o = await import('@/db/operations.schema');
    // ONE OPEN TASK PER PROBLEM. A new one each day piled up sixteen identical
    // tasks while a wrong mailbox password went unfixed (December 2026); the
    // open one already says what to do, and closes itself when email goes.
    const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(o.tasks)
      .where(and(sql`${o.tasks.idempotencyKey} like ${`comms:email-${kind}:%`}`, inArray(o.tasks.status, ['open', 'in_progress', 'blocked'])));
    if (Number(open?.n ?? 0) > 0) return pause;
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(o.tasks)
      .where(and(sql`${o.tasks.idempotencyKey} like ${`comms:${key}%`}`, inArray(o.tasks.status, ['done', 'cancelled'])));
    const closed = Number(row?.n ?? 0);
    if (closed > 0) key = `${key}:${closed + 1}`;
  } catch { /* the day's key */ }
  await alertFailedCritical(db, kind === 'config'
    ? { key, title: 'Email cannot be sent: the mailbox setting needs correcting', detail: `${message} Email is paused and tried again every ${EMAIL_PAUSE_MINUTES} minutes; once the setting is fixed in Vercel and redeployed it goes at once, and email that failed for this reason in the last week is sent again automatically. Check it on /admin/communications. This task closes itself when email is going out again.` }
    : { key, title: 'Email is waiting: the mailbox reached its sending limit', detail: `${message} Queued email is tried again every ${EMAIL_PAUSE_MINUTES} minutes and goes as soon as the provider allows; nothing is lost. If this happens often, lower EMAIL_DAILY_QUOTA in Vercel so the site stops short of the limit. This task closes itself when email is going out again.` });
  return pause;
}

const PRIORITY_ORDER = sql`case ${s.notifications.priority} when 'high' then 0 when 'normal' then 1 else 2 end`;

/**
 * Deliver queued notifications.
 *
 * Runs on a schedule. Three outcomes, and the middle one is the important one:
 *
 *   sent               a transport accepted it
 *   queued_no_transport  no provider is configured — it stays queued, visibly
 *   failed             a provider rejected it, with the reason recorded
 *
 * A message with no transport is NOT marked failed and NOT silently discarded.
 * It waits, and the report says how many are waiting, so configuring a provider
 * later delivers the backlog rather than losing it.
 */
export async function deliverQueued(db: DB, limit = 100): Promise<DeliveryReport> {
  const report: DeliveryReport = {
    attempted: 0, delivered: 0, queuedNoTransport: 0, failed: 0, errors: [],
  };

  // THE QUEUE COULD WEDGE PERMANENTLY, AND ON THIS DEPLOYMENT IT WOULD HAVE.
  //
  // This selected the oldest `limit` queued rows REGARDLESS of channel, then
  // skipped any row whose channel had no transport — correctly leaving its
  // status `queued`, so that configuring a provider later delivers the backlog
  // rather than losing it. Both halves are right and the combination is not:
  // a skipped row keeps status `queued` and keeps its id, so it sorts into the
  // same first hundred tomorrow, and the day after, forever.
  //
  // Neither email nor SMS is configured here. Once a hundred email rows
  // accumulate ahead of everything else, the page is entirely email, every one
  // is skipped, and NOTHING BEHIND THEM EVER DRAINS — including the in_app rows
  // that need no transport at all and would deliver immediately. The report
  // would show attempted: 100, delivered: 0, failed: 0 every night, which reads
  // like a queue with nothing to do.
  //
  // So the filter moves into the query. Rows on an unconfigured channel are not
  // selected, cannot occupy the page, and keep their status untouched — the
  // promise that they are parked rather than lost is unchanged, and it is now
  // kept without holding the rest of the queue behind them.
  const deliverable = transportStatus().filter((t) => t.configured).map((t) => t.channel);

  // COUNTED OVER THE WHOLE QUEUE, NOT THE PAGE. The old counter incremented
  // inside the loop, so it could never report more than `limit` however large
  // the parked backlog grew — and the warning it feeds exists precisely to tell
  // an operator how much is waiting on a provider nobody has configured. A
  // number that silently saturates at 100 is the wrong number to act on.
  const [parked] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.notifications)
    .where(and(
      eq(s.notifications.status, 'queued'),
      notInArray(s.notifications.channel, deliverable),
    ));
  report.queuedNoTransport = Number(parked?.n ?? 0);

  // THE DAILY EMAIL QUOTA IS APPLIED IN THE QUERY TOO, for the same reason:
  // email the day can no longer send is not selected, so a backlog of it cannot
  // fill the page ahead of in-app rows that need no allowance at all. The check
  // inside the loop only stops one page from overrunning what is left.
  const quota = emailQuota();
  // The mailbox refused a little while ago (a wrong setting, or its sending
  // limit): no email is tried until the pause ends. See emailPause().
  let paused = deliverable.includes('email') ? await emailPause(db) : null;
  let emailRoom = quota.limit == null || !deliverable.includes('email') ? Infinity : quota.limit - await emailsSentToday(db);
  const held = paused || emailRoom <= 0 ? eq(s.notifications.channel, 'email')
    : emailRoom <= quota.reserve ? and(eq(s.notifications.channel, 'email'), ne(s.notifications.priority, 'high'))
    : null;
  report.deferredQuota = 0;
  report.deferredPaused = 0;
  if (paused) report.emailPaused = pauseText(paused);
  if (held) {
    const [h] = await db.select({ n: sql<number>`count(*)::int` }).from(s.notifications)
      .where(and(eq(s.notifications.status, 'queued'), held));
    if (paused) report.deferredPaused = Number(h?.n ?? 0);
    else report.deferredQuota = Number(h?.n ?? 0);
  }

  // Formal and account mail first (communication policy), then oldest first.
  const pending = await db
    .select()
    .from(s.notifications)
    .where(and(
      eq(s.notifications.status, 'queued'),
      inArray(s.notifications.channel, deliverable),
      ...(held ? [not(held)] : []),
    ))
    .orderBy(PRIORITY_ORDER, asc(s.notifications.id))
    .limit(limit);

  for (const n of pending) {
    // Paused during this run: the rest of the email waits, still queued.
    if (n.channel === 'email' && paused) { report.deferredPaused = (report.deferredPaused ?? 0) + 1; continue; }
    if (n.channel === 'email' && quota.limit != null) {
      // Spent, or only the reserve left and this is not formal mail: it waits
      // for tomorrow's allowance, still queued, nothing lost.
      if (emailRoom <= 0 || (n.priority !== 'high' && emailRoom <= quota.reserve)) { report.deferredQuota++; continue; }
    }
    report.attempted++;

    if (n.channel === 'in_app') {
      // Nothing to deliver: the row IS the notification.
      await db.update(s.notifications)
        .set({ status: 'sent', sentAt: new Date() })
        .where(eq(s.notifications.id, n.id));
      report.delivered++;
      continue;
    }

    // No unconfigured-channel guard here any more: the query above cannot
    // return one. Re-adding a skip inside this loop would reintroduce the
    // head-of-line block, because a row skipped here keeps its place in the
    // ordering that selected it.

    try {
      if (n.channel === 'email') emailRoom--;
      await sendVia(n.channel, n, db);
      await db.update(s.notifications)
        .set({ status: 'sent', sentAt: new Date(), failureReason: null })
        .where(eq(s.notifications.id, n.id));
      report.delivered++;
    } catch (err: any) {
      const message = String(err?.message ?? err).slice(0, 400);
      // The mailbox itself refused (its sending limit, or a wrong setting), so
      // every other email would be refused the same way: email stops here.
      const mailbox = n.channel !== 'email' ? null : isLimitRefusal(message) ? 'limit' : isConfigFailure(message) ? 'config' : null;
      if (mailbox === 'limit') {
        // Not this message's fault, and not lost: it waits, still queued.
        await db.update(s.notifications)
          .set({ status: 'queued', failureReason: message })
          .where(eq(s.notifications.id, n.id));
        report.deferredPaused = (report.deferredPaused ?? 0) + 1;
      } else {
        await db.update(s.notifications)
          .set({ status: 'failed', failureReason: message })
          .where(eq(s.notifications.id, n.id));
        report.failed++;
        report.errors.push(`#${n.id}: ${message}`);
      }
      if (mailbox) {
        // One task for the mailbox, not one per message: they all go once it
        // is put right (a wrong setting's failures are sent again by
        // retryConfigFailures()).
        paused = await noteMailboxRefusal(db, mailbox, message);
        report.emailPaused = pauseText(paused);
        continue;
      }
      // A formal message that could not be sent is put in front of the office.
      if (n.priority === 'high') await alertFailedCritical(db, { key: `notification:${n.id}`, title: `A ${n.channel} message could not be sent: ${String(n.title).slice(0, 120)}`, detail: `Notification #${n.id} to ${n.recipientName ?? (n.personId ? `person #${n.personId}` : 'a recipient')} failed: ${message}. Send it another way, or correct the address, then resend.` });
    }
  }

  if (report.queuedNoTransport > 0) {
    // Surfaced, not swallowed: a growing backlog is how an operator learns a
    // provider was never configured.
    log.warn('notifications.no_transport', {
      count: report.queuedNoTransport,
      detail: 'Notifications are queued because no provider is configured. They are not lost, and will send once one is.',
    });
  }

  return report;
}

/**
 * Hand a message to a provider.
 *
 * Deliberately a thin HTTP POST rather than a vendor SDK: the federation should
 * be able to change email provider without changing this file, and adding an SDK
 * for something this simple is a dependency taken on for no benefit.
 *
 * The recipient address is resolved HERE, from the person record, and never
 * passed in — so a caller cannot redirect a notification to an address of its
 * choosing.
 */
async function sendVia(channel: string, notification: any, db: DB): Promise<void> {
  const person = notification.personId
    ? (await db.select().from(s.persons).where(eq(s.persons.id, notification.personId)).limit(1))[0]
    : null;

  // THE ADDRESS CAN COME FROM TWO PLACES, AND THIS READ ONLY ONE OF THEM.
  //
  // `notifications.recipient_email` was added in migration 0011 for exactly the
  // case this function used to refuse. Its own comment in
  // src/db/governance.schema.ts says so: "A school principal who filled in the
  // application wizard is not a member, has no person record and no user row —
  // and is exactly who the acknowledgement is for."
  //
  // dispatch() in src/db/automations.ts writes that column, and admits a row
  // when ANY of recipientEmail / userId / personId is present. This function
  // then threw 'no_recipient' the moment personId was null, so every
  // automation-created acknowledgement to a non-member failed permanently — and
  // `failed` is terminal here, with no retry and no dead-letter. The producer
  // and the consumer disagreed about where the address lives, and the consumer
  // won silently.
  //
  // THE PERSON'S OWN RECORD STILL WINS where there is one. recipient_email is a
  // point-in-time copy of whatever was typed into a form; a person row is the
  // register's canonical, correctable, contact-verified address. Preferring the
  // snapshot would mean a member who corrected a typo in their address kept
  // receiving mail at the old one forever.
  const direct = channel === 'email' ? (notification.recipientEmail || null) : null;
  const onRecord = person ? (channel === 'email' ? person.email : person.phone) : null;
  const to = onRecord || direct;

  if (!to) {
    // The two codes are kept apart because they need different repairs: nothing
    // to address at all, versus a known person the federation holds no address
    // for. Q9-style queue triage reads these, and collapsing them would hide
    // which rows are fixable by editing a person record.
    if (!person && !direct) {
      throw new NotificationError(
        'no_recipient',
        `This notification carries no person record and no ${channel === 'email' ? 'recipient email' : 'mobile number'} to send to.`
      );
    }
    throw new NotificationError(
      'no_address',
      `That member has no ${channel === 'email' ? 'email address' : 'mobile number'} on record.`
    );
  }

  if (channel === 'email' && smtpConfig()) {
    await sendViaSmtp(to, notification);
    return;
  }

  const endpoint = channel === 'email' ? process.env.EMAIL_PROVIDER_URL : process.env.SMS_PROVIDER_URL;
  const res = await fetch(endpoint!, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.NOTIFICATION_PROVIDER_TOKEN
        ? { Authorization: `Bearer ${process.env.NOTIFICATION_PROVIDER_TOKEN}` }
        : {}),
    },
    body: JSON.stringify({
      to,
      from: process.env.EMAIL_FROM,
      subject: notification.title,
      text: notification.body,
      // The link is absolute so it survives being forwarded, which members do.
      link: notification.linkUrl ? `https://www.mmakf.in${notification.linkUrl}` : undefined,
    }),
  });

  if (!res.ok) {
    throw new NotificationError('provider_rejected', `Provider returned HTTP ${res.status}`);
  }
}

/**
 * Send one email now, without queueing it.
 *
 * For a message that must not sit in the notification table — a temporary
 * password, above all. Sent through the same SMTP mailbox or HTTP provider as
 * every notification; with neither configured it reports so and sends nothing,
 * and the caller offers the office another way to send it.
 */
export interface DirectEmailOptions {
  /**
   * Given, the send is held to the day's email quota and counted in it (the
   * communication policy): a row is written with a plain label, never the text
   * or the address, which a direct send exists not to keep.
   */
  db?: DB;
  /** 'high' (account and formal mail) may use the quota's reserve; anything else may not. */
  priority?: 'high' | 'normal' | 'low';
  /** What the office sees in the delivery record, e.g. "Sign-in details". */
  label?: string;
  /**
   * Try even while email is paused (emailPause()): the office's test email,
   * which is how it finds out the mailbox works again. Needs `db`.
   */
  ignorePause?: boolean;
  /** Karate India Network's email goes from its own mailbox when it has one (kinSmtpConfig()). */
  brand?: MailBrand;
}

export async function sendEmailNow(to: string, subject: string, text: string, opts: DirectEmailOptions = {}): Promise<{ sent: boolean; reason: string | null }> {
  const address = String(to ?? '').trim();
  if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(address)) return { sent: false, reason: 'That email address cannot be used.' };
  const priority = opts.priority ?? 'normal';
  const kin = opts.brand === 'kin' ? kinSmtpConfig() : null;
  if (kin) {
    // Karate India Network's own mailbox: its own limits, so the federation
    // mailbox's pause and quota do not hold it back.
    const viaKin = await sendDirect(address, subject, text, kin);
    if (viaKin.sent) {
      await recordDirect(opts.db, opts.label, priority, KIN_DIRECT);
      return viaKin;
    }
    // It refused: logged for the office, then the federation mailbox carries it.
    log.warn('email.kin_mailbox_failed', { label: opts.label ?? 'Direct email', reason: withoutAddresses(viaKin.reason) });
  }
  if (!emailConfigured()) return { sent: false, reason: 'The federation mailbox is not connected yet (SMTP_PASS is not set), so it was not emailed.' };
  let paused: EmailPause | null = null;
  if (opts.db) {
    // The mailbox refused a little while ago: this is not tried either, so a
    // run of sign-in emails cannot become a run of refused sign-ins.
    paused = await emailPause(opts.db);
    if (paused && !opts.ignorePause) return { sent: false, reason: `${pauseText(paused)} It was not emailed; send it again after that, or another way.` };
    const quota = emailQuota();
    if (quota.limit != null) {
      const room = quota.limit - await emailsSentToday(opts.db);
      if (room <= 0 || (priority !== 'high' && room <= quota.reserve)) {
        return { sent: false, reason: "Today's email allowance is used up, or only the part kept for receipts and other formal mail is left. It was not emailed; send it another way, or again tomorrow." };
      }
    }
  }
  const sent = await sendDirect(address, subject, text);
  if (!sent.sent) log.warn('email.direct_failed', { label: opts.label ?? 'Direct email', brand: opts.brand ?? 'mmakf', reason: withoutAddresses(sent.reason) });
  if (!sent.sent && opts.db && sent.reason) {
    // The mailbox itself refused: email pauses, and the office is told.
    const kind = isLimitRefusal(sent.reason) ? 'limit' : isConfigFailure(sent.reason) ? 'config' : null;
    if (kind) await noteMailboxRefusal(opts.db, kind, sent.reason);
  }
  if (sent.sent && opts.db) {
    // It went, so the mailbox works: any pause ends.
    if (paused) await clearEmailPause(opts.db);
    await recordDirect(opts.db, opts.label, priority);
  }
  return sent;
}

/** A mailbox's refusal, fit for the server log: any email address in it is left out, and it is kept short. */
export function withoutAddresses(reason: unknown): string {
  return String(reason ?? '').replace(/[^\s<>()"',;:@]+@[^\s<>()"',;:@]+\.[^\s<>()"',;:@]+/g, '<address>').slice(0, 300);
}

/** A sent direct email's place in the day's count: a plain label, never the text or the address. */
async function recordDirect(db: DB | undefined, label: string | undefined, priority: 'high' | 'normal' | 'low', template: 'direct' | typeof KIN_DIRECT = 'direct'): Promise<void> {
  if (!db) return;
  try {
    await db.insert(s.notifications).values({
      channel: 'email', title: (label ?? 'Direct email').slice(0, 200),
      body: 'Sent directly. The text and the address are not kept.',
      template, priority, status: 'sent', sentAt: new Date(),
    });
  } catch (err: any) {
    // The email went; only its place in the day's count is missing.
    log.warn('notifications.direct_record_failed', { detail: String(err?.message ?? err).slice(0, 200) });
  }
}

async function sendDirect(address: string, subject: string, text: string, own?: ReturnType<typeof kinSmtpConfig>): Promise<{ sent: boolean; reason: string | null }> {
  try {
    if (own) {
      await sendViaSmtp(address, { title: subject, body: text, linkUrl: null }, own);
    } else if (smtpConfig()) {
      await sendViaSmtp(address, { title: subject, body: text, linkUrl: null });
    } else {
      const res = await fetch(process.env.EMAIL_PROVIDER_URL!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.NOTIFICATION_PROVIDER_TOKEN ? { Authorization: `Bearer ${process.env.NOTIFICATION_PROVIDER_TOKEN}` } : {}),
        },
        body: JSON.stringify({ to: address, from: process.env.EMAIL_FROM, subject, text }),
      });
      if (!res.ok) return { sent: false, reason: `The email provider refused it (HTTP ${res.status}).` };
    }
    return { sent: true, reason: null };
  } catch (err: any) {
    return { sent: false, reason: String(err?.message ?? err).slice(0, 400) };
  }
}

/**
 * What a mail server's refusal means, in words the office can act on (owner,
 * 18 November 2026: "SMTP: Invalid login: 535 5.7.8" reached the Accounts page
 * as it came). Configuration problems name the setting to change; the raw
 * reply is kept at the end for whoever fixes it. `config` and `limit` mean the
 * mailbox refused, not this message: every other email would be refused the
 * same way, so email pauses (emailPause()).
 */
export function explainSmtpError(err: any): { text: string; config: boolean; limit: boolean } {
  const raw = String(err?.message ?? err ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const code = String(err?.code ?? '');
  const reply = Number(err?.responseCode ?? (/\b([45]\d\d)\b/.exec(raw)?.[1] ?? 0));
  if (code === 'EAUTH' || reply === 535 || /invalid login|authentication failed/i.test(raw)) {
    return { config: true, limit: false, text: `The mailbox refused the sign-in: SMTP_USER or SMTP_PASS in Vercel is wrong, or SMTP_HOST is not this mailbox's server (for GoDaddy mail it is smtpout.secureserver.net). Nothing was sent. (${raw})` };
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED'].includes(code) || /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|getaddrinfo/i.test(raw)) {
    return { config: true, limit: false, text: `The mail server could not be reached: check SMTP_HOST and SMTP_PORT in Vercel (465 for a secure connection). Nothing was sent. (${raw})` };
  }
  // The provider's own sending limit, before the sender and recipient checks
  // because its reply can name either: GoDaddy allows a mailbox 500 emails in
  // any 24 hours and answers past that with, for example, "550 User has
  // exceeded its 24-hour sending limit".
  if (SENDING_LIMIT.test(raw) && !/\bsize\b/i.test(raw)) {
    return { config: false, limit: true, text: `The mailbox has reached its mail provider's sending limit, so no more email can go from it for now (GoDaddy allows 500 in any 24 hours, counting mail sent from the mailbox in Outlook or on a phone, but not from webmail). Queued email waits and goes by itself later; an email sent straight away, such as sign-in details or a test, needs sending again later. (${raw})` };
  }
  if (code === 'EENVELOPE' && /sender|from/i.test(raw) || reply === 553 || /sender address rejected|not owned by user/i.test(raw)) {
    return { config: true, limit: false, text: `The mail server refused the sender: EMAIL_FROM in Vercel must be the same mailbox as SMTP_USER (for example "MMAKF <admin@mmakf.in>"). Nothing was sent. (${raw})` };
  }
  if (reply === 550 || reply === 551 || /recipient|mailbox unavailable|user unknown/i.test(raw)) {
    return { config: false, limit: false, text: `The recipient's address was refused; check it is spelt correctly. (${raw})` };
  }
  return { config: false, limit: false, text: `SMTP: ${raw}` };
}

/**
 * A provider's refusal for having sent too much, in the words providers use.
 * Not "over quota", which is a recipient's full mailbox.
 */
const SENDING_LIMIT = /\b(exceed|reached)\w*\b.{0,40}\b(limit|quota)|\b(sending|relay|daily|per[- ]day|24[- ]hours?|hourly)\b.{0,20}\b(limit|quota)|\btoo many (messages|recipients|mails?|emails?)\b|\brate[- ]?limit/i;

function smtpTransport(cfg: NonNullable<ReturnType<typeof smtpConfig>>, nodemailer: any) {
  return (nodemailer.default ?? nodemailer).createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/** Sign in to the mailbox and send nothing: whether email can go out right now. */
export async function checkMailbox(): Promise<{ ok: boolean; detail: string }> {
  const cfg = smtpConfig();
  if (!cfg) return { ok: false, detail: emailConfigured() ? 'Email goes through an HTTP provider; there is no mailbox to sign in to.' : 'No mailbox is set: SMTP_HOST, SMTP_USER and SMTP_PASS are needed in Vercel.' };
  try {
    const nodemailer: any = await import('nodemailer');
    await smtpTransport(cfg, nodemailer).verify();
    return { ok: true, detail: `Signed in to ${cfg.user} at ${cfg.host}:${cfg.port}. Email can be sent.` };
  } catch (err: any) {
    return { ok: false, detail: explainSmtpError(err).text };
  }
}

/** "Check the mailbox" for Karate India Network's own mailbox: signs in and sends nothing. Null when it has none. */
export async function checkKinMailbox(): Promise<{ ok: boolean; detail: string } | null> {
  const cfg = kinSmtpConfig();
  if (!cfg) return null;
  try {
    const nodemailer: any = await import('nodemailer');
    await smtpTransport(cfg, nodemailer).verify();
    return { ok: true, detail: `Karate India Network: signed in to ${cfg.user} at ${cfg.host}:${cfg.port}.` };
  } catch (err: any) {
    return { ok: false, detail: `Karate India Network's mailbox (${cfg.user}): ${explainSmtpError(err).text.replace(/SMTP_(USER|PASS|HOST|PORT)/g, 'KIN_SMTP_$1')}` };
  }
}

/** Whether a stored failure reason is a mailbox-setting problem (which a corrected setting cures). */
export const isConfigFailure = (reason: unknown) => /mailbox refused the sign-in|could not be reached|refused the sender|Invalid login|authentication failed|ECONNREFUSED|ETIMEDOUT/i.test(String(reason ?? ''));

/** Whether a stored failure reason is the provider's sending limit (explainSmtpError()). */
export const isLimitRefusal = (reason: unknown) => /reached its mail provider's sending limit/i.test(String(reason ?? ''));

/**
 * Email that failed only because the mailbox setting was wrong goes again once
 * the mailbox accepts a sign-in: receipts and confirmations from the last week
 * are not lost to an outage. Run by the cron before delivery. While email is
 * paused for the setting the mailbox is not asked again until the pause ends,
 * unless the office asks (`force`, "Check the mailbox").
 */
export async function retryConfigFailures(db: DB, opts: { days?: number; verify?: () => Promise<{ ok: boolean; detail?: string }>; force?: boolean } = {}): Promise<{ checked: boolean; requeued: number }> {
  const since = new Date(Date.now() - (opts.days ?? 7) * 86_400_000);
  const failed = await db.select({ id: s.notifications.id, reason: s.notifications.failureReason }).from(s.notifications)
    .where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'failed'), sql`${s.notifications.createdAt} > ${since.toISOString()}::timestamptz`))
    .limit(500);
  const ids = failed.filter((r: any) => isConfigFailure(r.reason)).map((r: any) => r.id);
  if (!ids.length) return { checked: false, requeued: 0 };
  if (!opts.force && (await emailPause(db))?.kind === 'config') return { checked: false, requeued: 0 };
  const mailbox = await (opts.verify ?? checkMailbox)();
  if (!mailbox.ok) {
    await pauseEmail(db, 'config', mailbox.detail ?? 'The mailbox still refuses the sign-in.');
    return { checked: true, requeued: 0 };
  }
  await clearEmailPause(db, 'config');
  const rows = await db.update(s.notifications).set({ status: 'queued', failureReason: null })
    .where(and(inArray(s.notifications.id, ids), eq(s.notifications.status, 'failed'))).returning({ id: s.notifications.id });
  return { checked: true, requeued: rows.length };
}

/**
 * Send one email through the configured SMTP mailbox. The link, which the HTTP
 * provider receives as a field, is appended to the text so it survives in a
 * plain message. A rejection throws, explained (explainSmtpError()), so
 * deliverQueued() records the reason.
 */
async function sendViaSmtp(to: string, notification: any, own?: ReturnType<typeof kinSmtpConfig>): Promise<void> {
  const cfg = own ?? smtpConfig()!;
  const nodemailer: any = await import('nodemailer');
  const transport = smtpTransport(cfg, nodemailer);
  const link = notification.linkUrl ? `

Open: https://www.mmakf.in${notification.linkUrl}` : '';
  try {
    await transport.sendMail({
      from: own ? own.from : process.env.EMAIL_FROM,
      to,
      subject: String(notification.title ?? ''),
      text: `${notification.body ?? ''}${link}`,
    });
  } catch (err: any) {
    throw new NotificationError('provider_rejected', explainSmtpError(err).text);
  }
}

/**
 * Give every ESSENTIAL inbox notification an email twin.
 *
 * notifyForEvent() writes the in-app row only. Receipts of record — a grading
 * result, a certificate, a confirmed entry, a confirmed enrolment — must also
 * reach the member's mailbox, so this pairs each recent essential in-app row
 * with an email row. queue() dedupes on (domain event, person, channel), so a
 * rerun queues nothing twice. Rows written while no transport is configured
 * park, and send once one is.
 */
export async function queueEmailForEssentialNotifications(db: DB, limit = 200): Promise<{ considered: number; queued: number }> {
  // THE COMMUNICATION POLICY DECIDES (src/lib/comms-policy.ts, owner's brief
  // of 14 November 2026). Every in-app notice is mirrored to WhatsApp by the
  // automations; only FORMAL ones — confirmations, results, certificates,
  // receipts — are also emailed, as 'high' priority. A ROUTINE notice (a class
  // moved, a fee falling due, a renewal reminder) is emailed only to a member
  // who asked for routine email in their own settings, so routine reminders
  // never spend the day's email quota by default.
  const types = Object.keys(NOTIFIABLE);
  const formal = types.filter((t) => commsRule(t).email);
  const routine = types.filter((t) => !commsRule(t).email);
  const asked = new Set<number>(
    (await db.select({ personId: s.users.personId })
      .from(s.notificationPreferences)
      .innerJoin(s.users, eq(s.users.id, s.notificationPreferences.userId))
      .where(and(eq(s.notificationPreferences.topic, ROUTINE_EMAIL_TOPIC), eq(s.notificationPreferences.channelEmail, true))))
      .map((r: any) => r.personId).filter((x: any) => x != null),
  );
  const rows = await db
    .select({
      personId: s.notifications.personId,
      title: s.notifications.title,
      body: s.notifications.body,
      linkUrl: s.notifications.linkUrl,
      domainEventId: s.notifications.domainEventId,
      eventType: s.domainEvents.eventType,
    })
    .from(s.notifications)
    .innerJoin(s.domainEvents, eq(s.notifications.domainEventId, s.domainEvents.id))
    .where(and(
      eq(s.notifications.channel, 'in_app'),
      inArray(s.domainEvents.eventType, (asked.size ? [...formal, ...routine] : formal) as any),
      sql`${s.notifications.createdAt} > now() - interval '7 days'`,
    ))
    .orderBy(desc(s.notifications.id))
    .limit(limit);
  let queued = 0;
  for (const r of rows) {
    if (r.personId == null || r.domainEventId == null) continue;
    const rule = commsRule(String(r.eventType));
    if (!rule.email && !asked.has(r.personId)) continue;
    const result: any = await queue(db, {
      personId: r.personId,
      channel: 'email',
      title: r.title,
      body: r.body,
      linkUrl: r.linkUrl,
      domainEventId: r.domainEventId,
      priority: rule.email ? rule.priority : 'low',
    });
    if (!result.deduplicated) queued++;
  }
  return { considered: rows.length, queued };
}

/**
 * Whether this account, or an account of this person, asked for routine
 * reminders by email as well (/my/notifications). Every module that writes a
 * routine reminder itself, rather than through a domain event, asks this
 * before queueing an email, and queues it as 'low' priority when the answer is
 * yes: routine reminders never spend the day's email quota by default.
 */
export async function wantsRoutineEmail(db: DB, who: { userId?: number | null; personId?: number | null }): Promise<boolean> {
  const ids = who.userId != null ? [who.userId]
    : who.personId != null ? (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, who.personId))).map((u: any) => u.id)
    : [];
  if (!ids.length) return false;
  const [p] = await db.select({ id: s.notificationPreferences.id }).from(s.notificationPreferences)
    .where(and(inArray(s.notificationPreferences.userId, ids), eq(s.notificationPreferences.topic, ROUTINE_EMAIL_TOPIC), eq(s.notificationPreferences.channelEmail, true)))
    .limit(1);
  return Boolean(p);
}

/**
 * Put a formal message that could not be delivered in front of the office, as
 * a task, once per message. Never throws: the failure itself is already on the
 * message's own row.
 */
export async function alertFailedCritical(db: DB, input: { key: string; title: string; detail: string }): Promise<void> {
  try {
    const { createTask } = await import('@/db/tasks');
    const { legacyAdminPrincipal } = await import('@/lib/rbac');
    await createTask(db, { principal: legacyAdminPrincipal(), authority: 'communication policy' } as any, {
      title: input.title.slice(0, 200), detail: input.detail, subjectKind: 'notification', subjectId: null,
      assignedRole: 'FEDERATION_ADMIN', priority: 'urgent', dueAt: null, idempotencyKey: `comms:${input.key}`.slice(0, 200),
    } as any);
  } catch (err: any) {
    log.warn('notifications.alert_failed', { key: input.key, detail: String(err?.message ?? err).slice(0, 200) });
  }
}

/**
 * Close the office's mail tasks whose problem has gone away, so nobody sends by
 * hand what has already gone (owner, 18 November 2026: email failed for days
 * on a wrong setting, and each formal message became a task telling the office
 * to send it another way). A message's task closes once that message has been
 * sent; a mailbox task (setting, sending limit) once an email has gone out
 * since it was raised. Run by the cron after delivery. Never throws.
 */
export async function closeResolvedMailTasks(db: DB): Promise<{ closed: number }> {
  try {
    const o = await import('@/db/operations.schema');
    const open = await db.select({ id: o.tasks.id, status: o.tasks.status, key: o.tasks.idempotencyKey, createdAt: o.tasks.createdAt })
      .from(o.tasks)
      .where(and(sql`${o.tasks.idempotencyKey} like ${'comms:%'}`, inArray(o.tasks.status, ['open', 'in_progress', 'blocked'])))
      .limit(200);
    if (!open.length) return { closed: 0 };
    const messageId = (key: unknown) => Number(/^comms:notification:(\d+)$/.exec(String(key ?? ''))?.[1] ?? 0);
    const ids = open.map((t: any) => messageId(t.key)).filter((id: number) => id > 0);
    const sentAt = new Map<number, Date>();
    if (ids.length) {
      const rows = await db.select({ id: s.notifications.id, at: s.notifications.sentAt }).from(s.notifications)
        .where(and(inArray(s.notifications.id, ids), eq(s.notifications.status, 'sent')));
      for (const r of rows) sentAt.set(r.id, r.at ? new Date(r.at) : new Date());
    }
    // The federation mailbox's own sends only: one from KIN's mailbox proves nothing about it.
    const [last] = await db.select({ at: sql<string | Date | null>`max(${s.notifications.sentAt})` }).from(s.notifications)
      .where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'sent'), notKinDirect()));
    const lastEmail = last?.at ? new Date(last.at) : null;
    const when = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const { completeTask, cancelTask } = await import('@/db/tasks');
    const { legacyAdminPrincipal } = await import('@/lib/rbac');
    const ctx = { principal: legacyAdminPrincipal(), authority: 'communication policy', reason: 'The problem this task reported has gone away.' } as any;
    let closed = 0;
    for (const t of open) {
      const id = messageId(t.key);
      const outcome = id && sentAt.has(id)
        ? `Sent by the website on ${when(sentAt.get(id)!)}, once the problem had cleared. Nothing to resend.`
        : /^comms:email-(config|limit):/.test(String(t.key)) && lastEmail && lastEmail.getTime() > new Date(t.createdAt).getTime()
          ? `Email is going out again: the last one went on ${when(lastEmail)}.`
          : null;
      if (!outcome) continue;
      try {
        if (t.status === 'blocked') await cancelTask(db, ctx, t.id, outcome);
        else await completeTask(db, ctx, t.id, outcome);
        closed++;
      } catch (err: any) {
        log.warn('notifications.task_close_failed', { taskId: t.id, detail: String(err?.message ?? err).slice(0, 200) });
      }
    }
    return { closed };
  } catch (err: any) {
    log.warn('notifications.task_close_failed', { detail: String(err?.message ?? err).slice(0, 200) });
    return { closed: 0 };
  }
}

// ─── Reads ──────────────────────────────────────────────────────────────────

/**
 * A person's own notifications.
 *
 * Takes no id: it reads the CALLER's, resolved from their user record. That is
 * the structural way to make reading someone else's impossible, rather than a
 * check that must be remembered.
 */
export async function myNotifications(db: DB, principal: Principal, limit = 50) {
  if (principal.userId == null) return [];

  const user = (await db
    .select({ personId: s.users.personId })
    .from(s.users)
    .where(eq(s.users.id, principal.userId))
    .limit(1))[0];

  if (!user?.personId) return [];

  return db
    .select({
      id: s.notifications.id,
      title: s.notifications.title,
      body: s.notifications.body,
      linkUrl: s.notifications.linkUrl,
      status: s.notifications.status,
      readAt: s.notifications.readAt,
      createdAt: s.notifications.createdAt,
    })
    .from(s.notifications)
    .where(and(
      eq(s.notifications.personId, user.personId),
      eq(s.notifications.channel, 'in_app')
    ))
    .orderBy(desc(s.notifications.id))
    .limit(limit);
}

/** Mark as read. Scoped to the caller's own rows by the same construction. */
export async function markRead(db: DB, principal: Principal, notificationIds: number[]) {
  if (principal.userId == null || !notificationIds.length) return 0;

  const user = (await db
    .select({ personId: s.users.personId })
    .from(s.users)
    .where(eq(s.users.id, principal.userId))
    .limit(1))[0];
  if (!user?.personId) return 0;

  const rows = await db.update(s.notifications)
    .set({ readAt: new Date() })
    .where(and(
      eq(s.notifications.personId, user.personId),
      inArray(s.notifications.id, notificationIds.slice(0, 200)),
      isNull(s.notifications.readAt)
    ))
    .returning({ id: s.notifications.id });

  return rows.length;
}

/**
 * The operator's view of the queue.
 *
 * `oldestQueued` is the number that matters: a backlog with nothing older than a
 * few minutes is a working system, and one with a message from three weeks ago
 * is a provider nobody configured.
 */
export async function queueHealth(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'content:read');

  const counts = await db
    .select({ status: s.notifications.status, channel: s.notifications.channel, n: sql<number>`count(*)::int` })
    .from(s.notifications)
    .groupBy(s.notifications.status, s.notifications.channel);

  const oldest = (await db
    .select({ createdAt: s.notifications.createdAt })
    .from(s.notifications)
    .where(eq(s.notifications.status, 'queued'))
    .orderBy(asc(s.notifications.id))
    .limit(1))[0];

  return {
    counts,
    oldestQueued: oldest?.createdAt ?? null,
    transports: transportStatus(),
  };
}

// ─── Fan-out from the event feed ────────────────────────────────────────────

/**
 * Turn one domain event into notifications.
 *
 * Called by a consumer of the event feed. Returns the number queued so the
 * consumer can report it.
 *
 * Every recipient is resolved from the EVENT'S OWN payload and the database —
 * never from a list the caller supplies. A notification fan-out that accepts a
 * recipient list is a mail-merge waiting to be pointed at the whole membership.
 */
export async function notifyForEvent(
  db: DB,
  ctx: AuditContext,
  event: { id: number; eventType: string; entityType: string; entityId: string; payload: any }
): Promise<number> {
  if (!isNotifiable(event.eventType)) return 0;

  const spec = NOTIFIABLE[event.eventType];
  const recipients = await resolveRecipients(db, event, spec.audience);
  let queued = 0;

  for (const personId of recipients) {
    const result = await queue(db, {
      personId,
      channel: 'in_app',
      title: spec.title,
      body: describe(event),
      linkUrl: linkFor(event),
      domainEventId: event.id,
    });
    if (!(result as any).deduplicated) queued++;
  }

  if (queued > 0) {
    await writeAudit(db, ctx, {
      entityType: 'notification',
      entityId: event.id,
      action: 'create',
      newValue: { eventType: event.eventType, recipients: queued },
    });
  }
  return queued;
}

/** Who receives this event, resolved from the database. */
async function resolveRecipients(db: DB, event: any, audience: string): Promise<number[]> {
  switch (audience) {
    // ── The marketplace's two audiences ────────────────────────────────────
    //
    // NEITHER FALLS BACK TO THE ENTITY ID, and that is the whole reason they
    // exist rather than reusing 'subject'. A marketplace entity is an order, a
    // seller order or a shop; `Number(entityId)` read as a person id addresses
    // a notice to whoever holds that number in `persons`, who is a stranger.
    //
    // Both resolve through a real query and BOTH RETURN [] WHEN THEY CANNOT.
    // Publishing nothing is the correct answer for a guest checkout with no
    // person record — the same rule the MEMBERSHIP_EXPIRING comment in
    // src/lib/domain-events.ts sets out.

    case 'buyer': {
      // The person who placed the order. Taken from the payload where the
      // producer put it, and otherwise read from the order itself — never from
      // the entity id.
      const fromPayload = Number(event.payload?.buyerPersonId);
      if (Number.isFinite(fromPayload) && fromPayload > 0) return [fromPayload];

      const orderId = Number(event.payload?.orderId);
      if (!Number.isFinite(orderId)) return [];
      const rows = await db
        .select({ personId: s.orders.personId })
        .from(s.orders)
        .where(eq(s.orders.id, orderId))
        .limit(1);
      const personId = rows[0]?.personId;
      // A guest checkout has no person record. Nobody is notified, rather than
      // somebody arbitrary being notified.
      return personId ? [personId] : [];
    }

    case 'seller': {
      // The PERSON BEHIND THE SHOP, because a notification is delivered to a
      // person and a seller is a business.
      //
      // TWO HOPS, IN THE SAME ORDER AS sellerRecipient() in
      // src/db/marketplace-events.ts — the seller's own personId first, then
      // the person behind the user that holds the account. THE TWO MUST AGREE.
      // The producer decides whether to publish AT ALL by asking that function,
      // so an audience resolving fewer sellers than the producer does would
      // publish an event about a trader and then deliver it to nobody — which
      // reads on the feed as a notice that was sent.
      //
      // A seller with no person record at either hop receives nothing. That is
      // a gap in the register rather than a licence to guess, and guessing
      // would send a trader's order flow to a stranger.
      const sellerId = Number(event.payload?.sellerId);
      if (!Number.isFinite(sellerId)) return [];

      const rows = await db
        .select({ personId: s.sellers.personId, userId: s.sellers.userId })
        .from(s.sellers)
        .where(eq(s.sellers.id, sellerId))
        .limit(1);
      if (!rows.length) return [];
      if (rows[0].personId != null) return [Number(rows[0].personId)];

      // `sellers.userId` is NOT NULL, but a user need not be a person: a shared
      // office credential is attributable to nobody, which is exactly why
      // /portal/seller/_gate.ts carries a 'shared_credential' state of its own.
      const users = await db
        .select({ personId: s.users.personId })
        .from(s.users)
        .where(eq(s.users.id, rows[0].userId))
        .limit(1);
      const personId = users[0]?.personId;
      return personId ? [Number(personId)] : [];
    }


    case 'subject': {
      const id = Number(event.payload?.personId ?? event.entityId);
      return Number.isFinite(id) ? [id] : [];
    }
    case 'entrants': {
      const categoryId = Number(event.payload?.categoryId);
      if (!Number.isFinite(categoryId)) return [];
      const rows = await db
        .select({ personId: s.eventEntries.personId })
        .from(s.eventEntries)
        .where(and(
          eq(s.eventEntries.categoryId, categoryId),
          inArray(s.eventEntries.status, ['confirmed', 'checked_in', 'weighed_in'])
        ));
      return rows.map((r: any) => r.personId).filter(Boolean);
    }
    case 'event_entrants': {
      // Everyone entered in the event, in any category, whose entry still
      // stands — individual entrants and the members of team entries.
      const eventId = Number(event.payload?.eventId ?? event.entityId);
      if (!Number.isFinite(eventId)) return [];
      const standing = ['confirmed', 'checked_in', 'weighed_in'] as const;
      const solo = await db.select({ personId: s.eventEntries.personId }).from(s.eventEntries)
        .where(and(eq(s.eventEntries.eventId, eventId), inArray(s.eventEntries.status, standing as any)));
      const team = await db.select({ personId: s.entryMembers.personId }).from(s.entryMembers)
        .innerJoin(s.eventEntries, eq(s.eventEntries.id, s.entryMembers.entryId))
        .where(and(eq(s.eventEntries.eventId, eventId), inArray(s.eventEntries.status, standing as any)));
      return [...new Set<number>([...solo, ...team].map((r: any) => r.personId).filter(Boolean))];
    }
    case 'booked_active': {
      // A reminder goes only to places still held — unlike 'booked', which
      // must also reach the places a cancellation has just released.
      const sessionId = Number(event.payload?.sessionId ?? event.entityId);
      if (!Number.isFinite(sessionId)) return [];
      const rows = await db.select({ personId: s.bookings.personId }).from(s.bookings)
        .where(and(eq(s.bookings.classSessionId, sessionId), inArray(s.bookings.status, ['requested', 'proposed', 'confirmed', 'rescheduled'])));
      return [...new Set<number>(rows.map((r: any) => r.personId).filter(Boolean))];
    }
    case 'enrolled': {
      const courseId = Number(event.payload?.courseId);
      if (!Number.isFinite(courseId)) return [];
      const rows = await db
        .select({ personId: s.enrolments.personId })
        .from(s.enrolments)
        .where(and(eq(s.enrolments.courseId, courseId), eq(s.enrolments.status, 'active')));
      return rows.map((r: any) => r.personId).filter(Boolean);
    }
    case 'booked': {
      // The people holding a live place on that occurrence. Read from
      // `bookings` rather than from an attendance list, because attendance is
      // recorded after the fact and this message has to arrive before it.
      const sessionId = Number(event.payload?.sessionId ?? event.entityId);
      if (!Number.isFinite(sessionId)) return [];
      const rows = await db
        .select({ personId: s.bookings.personId })
        .from(s.bookings)
        .where(and(
          eq(s.bookings.classSessionId, sessionId),
          // 'cancelled' IS included: cancelSession() releases every place in the
          // same transaction that cancels the session, so by the time this runs
          // the bookings it must tell about are already cancelled. Filtering
          // them out would notify nobody, which is the failure this exists to
          // prevent.
          inArray(s.bookings.status, ['requested', 'proposed', 'confirmed', 'rescheduled', 'cancelled'])
        ));
      // Set<number>, stated rather than inferred: `filter(Boolean)` has already
      // dropped every null personId, but the inference through the spread lands
      // on unknown[] and the function promises number[].
      return [...new Set<number>(rows.map((r: any) => r.personId).filter(Boolean))];
    }
    case 'programme_roll': {
      // THE PEOPLE ON THAT PROGRAMME, and only that programme. Read from
      // program_participants, which is the same table the access check in
      // src/db/activation.ts reads, so the people told are exactly the people
      // whose access changed.
      //
      // Participants held only as a display name — a school cohort the
      // federation keeps no person record for — have no person id and no inbox,
      // and resolve to nobody. That is honest: they hear through the desk that
      // handled the refund, not through a person record this system invented in
      // order to have somewhere to send a message.
      const programId = Number(event.payload?.programId ?? event.entityId);
      if (!Number.isFinite(programId)) return [];
      const rows = await db
        .select({ personId: s.programParticipants.personId })
        .from(s.programParticipants)
        .where(and(
          eq(s.programParticipants.programId, programId),
          isNull(s.programParticipants.leftOn)
        ));
      return [...new Set<number>(rows.map((r: any) => r.personId).filter(Boolean))];
    }
    case 'unit_members': {
      // THE PEOPLE WHO TRAIN THERE. `persons.dojoId` is where a member is
      // placed, so this is a query and not an estimate.
      //
      // AND IT IS DELIBERATELY LIMITED TO A CLUB. A schedule published at
      // national, state or district scope resolves to NOBODY here — not
      // because those changes do not matter, but because "every member of the
      // federation" is a fan-out this system must never perform on the strength
      // of one administrator saving a form. When MMAKF wants a national
      // announcement it is a circular, which is a different act with a
      // different approval path.
      if (event.payload?.ownerScope !== 'dojo') return [];
      const dojoId = Number(event.payload?.ownerId);
      if (!Number.isFinite(dojoId)) return [];
      const rows = await db
        .select({ id: s.persons.id })
        .from(s.persons)
        .where(and(eq(s.persons.dojoId, dojoId), eq(s.persons.status, 'active')));
      return rows.map((r: any) => r.id).filter(Boolean);
    }
    case 'approvers': {
      // Resolved from role bindings, and the REQUESTER is excluded — they cannot
      // approve their own request, so telling them one is waiting is noise.
      const requesterUserId = Number(event.payload?.requestedByUserId);
      const rows = await db
        .select({ userId: s.roleBindings.userId })
        .from(s.roleBindings)
        .where(and(
          inArray(s.roleBindings.role, ['SUPER_ADMIN', 'FEDERATION_ADMIN', 'PRESIDENT']),
          eq(s.roleBindings.status, 'active')
        ));
      const userIds = [...new Set(rows.map((r: any) => r.userId))]
        .filter((id) => id !== requesterUserId);
      if (!userIds.length) return [];
      const people = await db
        .select({ personId: s.users.personId })
        .from(s.users)
        .where(inArray(s.users.id, userIds as number[]));
      return people.map((p: any) => p.personId).filter(Boolean);
    }
    case 'office': {
      // The federation's office accounts (src/db/office-alerts.ts OFFICE_ROLES.mmakf).
      const rows = await db.select({ userId: s.roleBindings.userId }).from(s.roleBindings)
        .where(and(inArray(s.roleBindings.role, ['SUPER_ADMIN', 'FEDERATION_ADMIN']), eq(s.roleBindings.status, 'active')));
      const userIds = [...new Set(rows.map((r: any) => r.userId))];
      if (!userIds.length) return [];
      const people = await db.select({ personId: s.users.personId }).from(s.users).where(inArray(s.users.id, userIds as number[]));
      return people.map((p: any) => p.personId).filter(Boolean);
    }
    default:
      // An unrecognised audience notifies NOBODY. Fail closed: the alternative
      // is a fan-out to everyone.
      return [];
  }
}

/**
 * The message body.
 *
 * Deliberately terse and factual, and it NEVER carries a decision's substance —
 * "Your grading result is available" rather than the result itself. A
 * notification travels through channels the federation does not control; the
 * record it points to is where the detail belongs.
 */
function describe(event: { eventType: string; payload: any }): string {
  switch (event.eventType) {
    case 'GRADING_APPROVED':
      return 'Your grading result has been recorded. Open your passport to see it.';
    case 'CERTIFICATE_ISSUED':
      return 'A certificate has been issued to you. It is available in your passport and is publicly verifiable.';
    case 'CERTIFICATE_REVOKED':
      return 'A certificate issued to you has been withdrawn. Open your passport for the details, or contact the federation office.';
    case 'MEMBERSHIP_EXPIRING':
      return `Your MMAKF membership is due for renewal${event.payload?.expiresOn ? ` on ${event.payload.expiresOn}` : ''}.`;
    case 'PROGRAM_ACCESS_REVOKED':
      return 'Your MMAKF training programme has ended, and the material that came with it — the technical library, live classes and course material — is no longer available. Contact your institution or the federation office if that is unexpected.';
    case 'ENTITLEMENT_EXPIRING':
      // Names WHAT is running out and WHEN, because "something is expiring"
      // sends the reader to the app to find out which of several things it is —
      // and the subject word is a category, never the thing's own details.
      return `Your MMAKF ${String(event.payload?.subject ?? 'record').replace(/_/g, ' ')} is due for renewal` +
        `${event.payload?.expiresOn ? ` on ${event.payload.expiresOn}` : ''}. Renew it before it lapses.`;
    case 'ENTRY_CONFIRMED':
      return 'Your competition entry has been confirmed.';
    case 'RESULT_FINALIZED':
      return 'Results have been published for a competition you entered.';
    case 'DRAW_PUBLISHED':
      return 'The draw has been published for a category you entered.';
    case 'RANKING_UPDATED':
      return 'The national rankings have been updated.';
    case 'CLASS_SESSION_RESCHEDULED':
      return `${event.payload?.className ?? 'A class'} has moved from ${String(event.payload?.previousStartsAt ?? '').slice(0, 16).replace('T', ' ')} to ${String(event.payload?.startsAt ?? '').slice(0, 16).replace('T', ' ')}. Your place moved with it.`;
    case 'SCHEDULE_PUBLISHED':
      // NOT the new hours themselves. A timetable is a table, the body of a
      // notification is one line, and half a timetable is worse than none —
      // the reader goes to the page, which has all of it.
      return `Your club has published new timings, in force from ${event.payload?.effectiveFrom ?? 'a date shown on the schedule'}. Check the class you attend before your next session.`;
    case 'CLASS_SESSION_CANCELLED':
      // Names the class and the time, because "a class has been cancelled" sends
      // somebody to open the app to find out which one — and the person most
      // likely to miss the message is the one already on their way.
      return `${event.payload?.className ?? 'A class'} on ${String(event.payload?.startsAt ?? '').slice(0, 16).replace('T', ' ')} has been cancelled. Your place has been released; no fee applies.`;
    case 'LIVE_STARTED':
      return 'A live class has started on a course you are enrolled on.';
    case 'LIVE_CLASS_SOON':
      return `${event.payload?.title ?? 'Your live class'} starts at ${event.payload?.when ?? 'the time shown on the Live page'}. Join from the Live page when it begins.`;
    case 'CLASS_SESSION_REMINDER':
      return `${event.payload?.className ?? 'Your class'} is on ${event.payload?.when ?? 'the date on your schedule'}.` +
        `${event.payload?.bring ? ` What to bring: ${event.payload.bring}.` : ''}`;
    case 'EVENT_ENTRY_SOON':
      return `${event.payload?.title ?? 'An event you entered'} is on ${event.payload?.startsOn ?? 'the date on its page'}` +
        `${event.payload?.venue ? ` at ${event.payload.venue}` : ''}.` +
        `${event.payload?.bring ? ` What to bring: ${event.payload.bring}.` : ''} Where to buy each item is on the competitions page.`;
    case 'COURSE_NUDGE':
      return `Continue ${event.payload?.courseTitle ?? 'your course'}` +
        `${event.payload?.nextLesson ? `: next up, ${event.payload.nextLesson}` : ''}.`;
    case 'AFFILIATION_EXPIRING':
      return 'Your affiliation is due for renewal.';
    case 'CASE_ACKNOWLEDGED':
      return 'Your report has been received by the federation.';
    case 'APPROVAL_REQUESTED':
      return 'A request is waiting for your approval.';
    default:
      return 'There is an update on your MMAKF record.';
  }
}

function linkFor(event: { eventType: string; payload: any }): string {
  switch (event.eventType) {
    case 'GRADING_APPROVED':
    case 'CERTIFICATE_ISSUED':
    case 'CERTIFICATE_REVOKED':
    case 'MEMBERSHIP_EXPIRING':
    case 'ENTITLEMENT_EXPIRING':
      return '/my/passport';
    case 'ENTRY_CONFIRMED':
    case 'RESULT_FINALIZED':
    case 'DRAW_PUBLISHED':
      return '/competitions';
    case 'RANKING_UPDATED':
      return '/rankings';
    case 'LIVE_STARTED':
    case 'LIVE_CLASS_SOON':
      return '/live';
    case 'CLASS_SESSION_REMINDER':
      return '/my/schedule';
    case 'EVENT_ENTRY_SOON':
      return '/competitions';
    case 'COURSE_NUDGE':
      return Number.isFinite(Number(event.payload?.courseId)) ? `/my/courses#course-${Number(event.payload.courseId)}` : '/my/courses';
    case 'APPROVAL_REQUESTED':
      return '/admin/approvals';
    case 'CLASS_SESSION_CANCELLED':
    case 'CLASS_SESSION_RESCHEDULED':
    case 'SCHEDULE_PUBLISHED':
      return '/my/schedule';
    case 'PROGRAM_ACCESS_REVOKED':
      return '/my';

    // ── The marketplace ───────────────────────────────────────────────────
    //
    // BUYER EVENTS AND SELLER EVENTS GO TO DIFFERENT PAGES, which is the whole
    // reason they are separate event types. Before /my/orders existed these all
    // fell to the default below and a buyer told their parcel had been
    // dispatched was handed a dashboard with no mention of it.
    case 'MARKETPLACE_ORDER_PLACED':
    case 'MARKETPLACE_ORDER_PAID':
    case 'MARKETPLACE_ORDER_SHIPPED':
    case 'MARKETPLACE_ORDER_DELIVERED':
    case 'MARKETPLACE_RETURN_DECIDED':
    case 'MARKETPLACE_REFUND_ISSUED':
      return '/my/orders';

    case 'MARKETPLACE_SELLER_ORDER_PLACED':
    case 'MARKETPLACE_SELLER_ORDER_PAID':
    case 'MARKETPLACE_SELLER_RETURN_REQUESTED':
      return '/portal/seller/orders';

    case 'MARKETPLACE_SELLER_LOW_STOCK':
      return '/portal/seller/products';

    case 'MARKETPLACE_SELLER_REFUND_POSTED':
    case 'MARKETPLACE_PAYOUT_PAID':
      return '/portal/seller/money';

    // The shop's standing and what it has been asked to accept both live on the
    // seller's overview, which is also where a published review is answered.
    case 'MARKETPLACE_SELLER_VERIFICATION_DECIDED':
    case 'MARKETPLACE_SELLER_REVIEW_PUBLISHED':
    case 'MARKETPLACE_POLICY_PUBLISHED':
      return '/portal/seller';

    default:
      return '/my';
  }
}
