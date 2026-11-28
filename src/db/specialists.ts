// The specialist marketplace and consultation billing (0119).
//
// A specialist — a coach, referee, sports scientist, physiotherapist,
// nutritionist, psychologist — applies on their own account with their
// credentials. The federation verifies them (marketplace:verify) and, as a
// separate decision, approves the rate they proposed (finance:write). Only a
// verified specialist with an APPROVED rate appears in the directory and can
// accept a consultation; the amount billed is that approved rate, fixed at the
// moment of acceptance. Completing a consultation issues its invoice; finance
// records the payment. Only the person who had the consultation can rate it,
// once, and the directory ranks by the Bayesian average of those ratings.
//
// Nothing is seeded: no specialist, profile, rate or review exists until a
// real person creates it and the federation decides on it.

import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import * as s from './schema';
import { specialists, consultationRequests } from './extras.schema';
import { writeAudit, type AuditContext } from './federation';
import { isUniqueViolation } from './pgerror';
import { assertCanAnywhere, canAnywhere, type Principal } from '@/lib/rbac';
import { bayesianAverage } from '@/lib/algorithms';

type DB = any;

export class SpecialistError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'SpecialistError'; }
}
export const isSpecialistError = (e: unknown): e is SpecialistError => e instanceof SpecialistError;

export const DISCIPLINES = {
  coaching: 'Coaching', kata: 'Kata', kumite: 'Kumite', refereeing: 'Refereeing and judging',
  sports_science: 'Sports science', strength_conditioning: 'Strength and conditioning', physiotherapy: 'Physiotherapy',
  nutrition: 'Sports nutrition', sport_psychology: 'Sport psychology', first_aid: 'First aid and safety',
} as const;
export type Discipline = keyof typeof DISCIPLINES;
export const MODES = { online: 'Online', in_person: 'In person', both: 'Online or in person' } as const;
export const STATUS_WORDS: Record<string, string> = { applied: 'With the federation for verification', verified: 'Verified', rejected: 'Not approved', suspended: 'Suspended' };
export const REQUEST_WORDS: Record<string, string> = { requested: 'Waiting for the specialist', accepted: 'Accepted', declined: 'Declined', completed: 'Completed', cancelled: 'Cancelled' };

async function nextRef(db: DB, prefix: string, year = new Date().getFullYear()): Promise<string> {
  await db.insert(s.idSequences).values({ prefix, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + 1` })
    .where(and(eq(s.idSequences.prefix, prefix), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  return `MMAKF-${prefix}-${year}-${String((rows[0]?.next ?? 1) - 1).padStart(6, '0')}`;
}

function text(v: unknown, label: string, { required = false, max = 200 } = {}): string | null {
  const t = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) { if (required) throw new SpecialistError('bad_input', `${label} is required.`); return null; }
  if (t.length > max) throw new SpecialistError('bad_input', `${label} can be up to ${max} characters.`);
  return t;
}

/** "1,500" or "1500.50" rupees → paise. Blank → null. */
export function rupeesToPaise(v: unknown): number | null {
  const t = String(v ?? '').replace(/[₹,\s]/g, '');
  if (!t) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) throw new SpecialistError('bad_input', 'Give the rate in rupees, for example 1500.');
  return Math.round(Number(t) * 100);
}

// ─── Specialists ────────────────────────────────────────────────────────────

export async function applyAsSpecialist(db: DB, principal: Principal, input: Record<string, unknown>) {
  if (principal.userId == null) throw new SpecialistError('signed_out', 'Sign in to apply.');
  const discipline = String(input.discipline ?? '');
  if (!(discipline in DISCIPLINES)) throw new SpecialistError('bad_input', 'Choose your field.');
  const modes = String(input.modes ?? '');
  if (!(modes in MODES)) throw new SpecialistError('bad_input', 'Choose how you consult.');
  try {
    const [row] = await db.insert(specialists).values({
      ref: await nextRef(db, 'SPC'), userId: principal.userId, discipline, modes,
      displayName: text(input.displayName, 'Name', { required: true, max: 120 })!,
      credentials: text(input.credentials, 'Credentials', { required: true, max: 2000 })!,
      bio: text(input.bio, 'About you', { max: 2000 }),
      languages: text(input.languages, 'Languages', { max: 200 }),
      city: text(input.city, 'City', { max: 120 }),
      state: text(input.state, 'State', { max: 80 }),
      rateMinor: rupeesToPaise(input.rate),
    }).returning();
    await writeAudit(db, { principal, reason: null, authority: 'self' }, { entityType: 'specialist', entityId: row.id, action: 'create', newValue: { ref: row.ref, discipline } });
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new SpecialistError('duplicate', 'Your account already has a specialist application.');
    throw err;
  }
}

export async function mySpecialist(db: DB, userId: number) {
  const [sp] = await db.select().from(specialists).where(and(eq(specialists.userId, userId), ne(specialists.status, 'rejected'))).orderBy(desc(specialists.id)).limit(1);
  if (!sp) {
    const [rejected] = await db.select().from(specialists).where(eq(specialists.userId, userId)).orderBy(desc(specialists.id)).limit(1);
    return rejected ? { specialist: rejected, requests: [] } : null;
  }
  const requests = await db.select().from(consultationRequests).where(eq(consultationRequests.specialistId, sp.id)).orderBy(desc(consultationRequests.id)).limit(100);
  return { specialist: sp, requests };
}

export async function specialistDesk(db: DB, principal: Principal) {
  if (!canAnywhere(principal, 'marketplace:verify') && !canAnywhere(principal, 'finance:write')) assertCanAnywhere(principal, 'marketplace:verify');
  const rows = await db.select().from(specialists).orderBy(sql`case when ${specialists.status} = 'applied' then 0 when ${specialists.rateStatus} = 'proposed' and ${specialists.rateMinor} is not null then 1 else 2 end`, desc(specialists.id)).limit(200);
  const billing = await db.select({ c: consultationRequests, name: specialists.displayName }).from(consultationRequests)
    .innerJoin(specialists, eq(specialists.id, consultationRequests.specialistId))
    .where(eq(consultationRequests.billingStatus, 'invoiced')).orderBy(asc(consultationRequests.updatedAt)).limit(200);
  return { specialists: rows, toCollect: billing.map((b: any) => ({ ...b.c, specialistName: b.name })) };
}

export async function decideSpecialist(db: DB, ctx: AuditContext, id: number, decision: 'verify' | 'reject' | 'suspend' | 'reinstate', note: unknown) {
  assertCanAnywhere(ctx.principal, 'marketplace:verify');
  const [sp] = await db.select().from(specialists).where(eq(specialists.id, Number(id))).limit(1);
  if (!sp) throw new SpecialistError('not_found', 'No such specialist.');
  const allowed: Record<string, string[]> = { verify: ['applied'], reject: ['applied'], suspend: ['verified'], reinstate: ['suspended'] };
  if (!allowed[decision].includes(sp.status)) throw new SpecialistError('bad_state', `This specialist is ${sp.status}.`);
  const reason = text(note, 'A note', { required: decision !== 'verify', max: 1000 });
  const status = { verify: 'verified', reject: 'rejected', suspend: 'suspended', reinstate: 'verified' }[decision];
  const [row] = await db.update(specialists).set({ status, decisionNote: reason, decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date(), updatedAt: new Date() }).where(eq(specialists.id, sp.id)).returning();
  await writeAudit(db, { ...ctx, reason }, { entityType: 'specialist', entityId: sp.id, action: 'update', oldValue: { status: sp.status }, newValue: { status } });
  return row;
}

/** Finance approves the rate the specialist proposed. Changing a rate later needs approving again. */
export async function approveRate(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const [sp] = await db.select().from(specialists).where(eq(specialists.id, Number(id))).limit(1);
  if (!sp || sp.rateMinor == null) throw new SpecialistError('no_rate', 'There is no proposed rate to approve.');
  const [row] = await db.update(specialists).set({ rateStatus: 'approved', rateApprovedByUserId: ctx.principal.userId ?? null, rateApprovedAt: new Date(), updatedAt: new Date() }).where(eq(specialists.id, sp.id)).returning();
  await writeAudit(db, ctx, { entityType: 'specialist', entityId: sp.id, action: 'approve', newValue: { rateMinor: sp.rateMinor } });
  return row;
}

/** The specialist proposes a new rate; it is not used until finance approves it. */
export async function proposeRate(db: DB, principal: Principal, rate: unknown) {
  const mine = principal.userId != null ? await mySpecialist(db, principal.userId) : null;
  if (!mine) throw new SpecialistError('not_found', 'You are not registered as a specialist.');
  const minor = rupeesToPaise(rate);
  if (minor == null) throw new SpecialistError('bad_input', 'Give a rate.');
  const [row] = await db.update(specialists).set({ rateMinor: minor, rateStatus: 'proposed', rateApprovedByUserId: null, rateApprovedAt: null, updatedAt: new Date() }).where(eq(specialists.id, mine.specialist.id)).returning();
  return row;
}

/** The public directory: verified specialists with an approved rate, best rated first (Bayesian average). */
export async function directory(db: DB, opts: { discipline?: string } = {}) {
  const where = [eq(specialists.status, 'verified'), eq(specialists.rateStatus, 'approved'), isNotNull(specialists.rateMinor)];
  if (opts.discipline && opts.discipline in DISCIPLINES) where.push(eq(specialists.discipline, opts.discipline));
  const rows = await db.select({ id: specialists.id, ref: specialists.ref, displayName: specialists.displayName, discipline: specialists.discipline, credentials: specialists.credentials, bio: specialists.bio, languages: specialists.languages, city: specialists.city, state: specialists.state, modes: specialists.modes, rateMinor: specialists.rateMinor })
    .from(specialists).where(and(...where)).limit(300);
  const ids = rows.map((r: any) => r.id);
  const ratings = ids.length
    ? await db.select({ id: consultationRequests.specialistId, rating: consultationRequests.rating }).from(consultationRequests)
      .where(and(inArray(consultationRequests.specialistId, ids), eq(consultationRequests.status, 'completed'), isNotNull(consultationRequests.rating)))
    : [];
  return rows.map((r: any) => {
    const mine = ratings.filter((x: any) => x.id === r.id).map((x: any) => Number(x.rating));
    return { ...r, ratingCount: mine.length, ratingMean: mine.length ? mine.reduce((a: number, b: number) => a + b, 0) / mine.length : null, rank: bayesianAverage(mine) };
  }).sort((a: any, b: any) => (b.rank ?? 0) - (a.rank ?? 0) || a.displayName.localeCompare(b.displayName));
}

// ─── Consultations ──────────────────────────────────────────────────────────

export async function requestConsultation(db: DB, principal: Principal, specialistId: number, input: Record<string, unknown>) {
  if (principal.userId == null) throw new SpecialistError('signed_out', 'Sign in to ask for a consultation.');
  const [sp] = await db.select().from(specialists).where(eq(specialists.id, Number(specialistId))).limit(1);
  if (!sp || sp.status !== 'verified' || sp.rateStatus !== 'approved') throw new SpecialistError('not_available', 'That specialist is not taking consultations.');
  if (sp.userId === principal.userId) throw new SpecialistError('bad_input', 'You cannot book yourself.');
  const mode = String(input.mode ?? '');
  if (!['online', 'in_person'].includes(mode) || (sp.modes !== 'both' && sp.modes !== mode)) throw new SpecialistError('bad_input', 'Choose a way this specialist consults.');
  const [row] = await db.insert(consultationRequests).values({
    ref: await nextRef(db, 'CON'), specialistId: sp.id, requesterUserId: principal.userId, mode,
    topic: text(input.topic, 'What it is about', { required: true, max: 200 })!,
    details: text(input.details, 'Details', { max: 2000 }),
    preferredTimes: text(input.preferredTimes, 'Times that suit you', { max: 300 }),
  }).returning();
  return row;
}

async function ownRequest(db: DB, principal: Principal, id: number) {
  const [r] = await db.select({ c: consultationRequests, owner: specialists.userId, rateMinor: specialists.rateMinor, rateStatus: specialists.rateStatus, status: specialists.status })
    .from(consultationRequests).innerJoin(specialists, eq(specialists.id, consultationRequests.specialistId))
    .where(eq(consultationRequests.id, Number(id))).limit(1);
  if (!r) throw new SpecialistError('not_found', 'No such consultation.');
  return r;
}

/** The specialist accepts (at their approved rate, fixed now) or declines. */
export async function respondToRequest(db: DB, principal: Principal, id: number, decision: 'accept' | 'decline', input: Record<string, unknown> = {}) {
  const r = await ownRequest(db, principal, id);
  if (r.owner !== principal.userId) throw new SpecialistError('not_yours', 'Only the specialist can answer this request.');
  if (r.c.status !== 'requested') throw new SpecialistError('bad_state', `This request is ${r.c.status}.`);
  if (decision === 'accept') {
    if (r.status !== 'verified' || r.rateStatus !== 'approved' || r.rateMinor == null) throw new SpecialistError('not_approved', 'Your rate must be approved by the federation before you accept consultations.');
    // A date-time from a form has no zone: it is India time, as the person typed it.
    const raw = String(input.scheduledAt ?? '').trim();
    const when = new Date(/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}${raw.length === 16 ? ':00' : ''}+05:30`);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60_000) throw new SpecialistError('bad_input', 'Give a date and time in the future.');
    const [row] = await db.update(consultationRequests).set({ status: 'accepted', scheduledAt: when, meetingNote: text(input.meetingNote, 'How you will meet', { max: 500 }), amountMinor: r.rateMinor, updatedAt: new Date() })
      .where(and(eq(consultationRequests.id, r.c.id), eq(consultationRequests.status, 'requested'))).returning();
    return row;
  }
  const [row] = await db.update(consultationRequests).set({ status: 'declined', meetingNote: text(input.meetingNote, 'A note', { max: 500 }), updatedAt: new Date() })
    .where(and(eq(consultationRequests.id, r.c.id), eq(consultationRequests.status, 'requested'))).returning();
  return row;
}

/** The specialist marks it held: the invoice is issued at the amount fixed on acceptance. */
export async function completeConsultation(db: DB, principal: Principal, id: number) {
  const r = await ownRequest(db, principal, id);
  if (r.owner !== principal.userId) throw new SpecialistError('not_yours', 'Only the specialist can mark this held.');
  if (r.c.status !== 'accepted') throw new SpecialistError('bad_state', `This consultation is ${r.c.status}.`);
  const [row] = await db.update(consultationRequests).set({ status: 'completed', billingStatus: 'invoiced', invoiceRef: await nextRef(db, 'CINV'), updatedAt: new Date() })
    .where(and(eq(consultationRequests.id, r.c.id), eq(consultationRequests.status, 'accepted'))).returning();
  return row;
}

export async function cancelConsultation(db: DB, principal: Principal, id: number) {
  const r = await ownRequest(db, principal, id);
  if (r.owner !== principal.userId && r.c.requesterUserId !== principal.userId) throw new SpecialistError('not_yours', 'Only the two people involved can cancel.');
  if (!['requested', 'accepted'].includes(r.c.status)) throw new SpecialistError('bad_state', `This consultation is ${r.c.status}.`);
  const [row] = await db.update(consultationRequests).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(consultationRequests.id, r.c.id)).returning();
  return row;
}

/** Finance records the payment of an invoiced consultation. */
export async function recordConsultationPayment(db: DB, ctx: AuditContext, id: number, reference: unknown) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const ref = text(reference, 'The payment reference', { required: true, max: 120 })!;
  const [row] = await db.update(consultationRequests).set({ billingStatus: 'paid', paidReference: ref, paidAt: new Date(), updatedAt: new Date() })
    .where(and(eq(consultationRequests.id, Number(id)), eq(consultationRequests.billingStatus, 'invoiced'))).returning();
  if (!row) throw new SpecialistError('bad_state', 'That consultation is not waiting for payment.');
  await writeAudit(db, ctx, { entityType: 'consultation', entityId: row.id, action: 'update', newValue: { billingStatus: 'paid', reference: ref } });
  return row;
}

/** Only the person who had the consultation rates it, once, after it was held. */
export async function rateConsultation(db: DB, principal: Principal, id: number, rating: unknown, review: unknown) {
  const r = await ownRequest(db, principal, id);
  if (r.c.requesterUserId !== principal.userId) throw new SpecialistError('not_yours', 'Only the person who had the consultation can rate it.');
  if (r.c.status !== 'completed') throw new SpecialistError('bad_state', 'A consultation is rated after it is held.');
  if (r.c.rating != null) throw new SpecialistError('already', 'You have already rated this consultation.');
  const n = Number(rating);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new SpecialistError('bad_input', 'Choose a rating from 1 to 5.');
  const [row] = await db.update(consultationRequests).set({ rating: n, review: text(review, 'Your review', { max: 1000 }), ratedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(consultationRequests.id, r.c.id), sql`${consultationRequests.rating} is null`)).returning();
  return row;
}

export async function myConsultations(db: DB, userId: number) {
  return db.select({ c: consultationRequests, name: specialists.displayName, discipline: specialists.discipline })
    .from(consultationRequests).innerJoin(specialists, eq(specialists.id, consultationRequests.specialistId))
    .where(eq(consultationRequests.requesterUserId, userId)).orderBy(desc(consultationRequests.id)).limit(100)
    .then((rows: any[]) => rows.map((r) => ({ ...r.c, specialistName: r.name, discipline: r.discipline })));
}
