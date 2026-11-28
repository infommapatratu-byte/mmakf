// Women's Self-Defence — the Premium Small-Batch option (0121; owner, 28 November 2026).
//
// A NEW, administratively controlled offering. The workflow is the owner's:
//   1. An enquiry records the preferred location and schedule and how many
//      women would join (at most six).
//   2. The office forms a batch only with a female instructor — a person on
//      the register recorded as female with an active instructor
//      qualification, or a Lady Instructor on the federation's published
//      people list (0123; owner, 28 November 2026: Sensei Sumitra Devi) — and
//      a venue and schedule it has confirmed.
//   3. The office approves the batch. Places are confirmed only in an approved
//      batch, and never beyond six. Nothing enrols automatically.
//   4. The premium fee can be paid only by someone with a confirmed place
//      (src/db/public-fees.ts asks `hasConfirmedPremiumPlace`).
// Where no batch exists, the public page offers an enquiry — never admission —
// and it lists a batch only once it is approved with a venue and a schedule.

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { pgTable, serial, text, integer, timestamp, date } from 'drizzle-orm/pg-core';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { get } from '@/lib/storage';

type DB = any;
const DESK = 'program:write' as const;
export const PREMIUM_CAPACITY = 6;
export const PREMIUM_FEE_PREFIX = 'womens-self-defence.onsite.premium.';

export const premiumBatches = pgTable('premium_batches', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  programme: text('programme').notNull().default('womens-self-defence'),
  city: text('city').notNull(),
  venue: text('venue'),
  schedule: text('schedule'),
  startsOn: date('starts_on'),
  instructorPersonId: integer('instructor_person_id'),
  /** An instructor from the published people list (0123); checked against it, never free text. */
  instructorName: text('instructor_name'),
  capacity: integer('capacity').notNull().default(6),
  status: text('status').notNull().default('proposed'),
  notes: text('notes'),
  approvedByUserId: integer('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const premiumEnquiries = pgTable('premium_enquiries', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  programme: text('programme').notNull().default('womens-self-defence'),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  userId: integer('user_id'),
  city: text('city').notNull(),
  area: text('area'),
  preferredDays: text('preferred_days'),
  preferredTimes: text('preferred_times'),
  participants: integer('participants').notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('new'),
  batchId: integer('batch_id'),
  decisionNote: text('decision_note'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export class PremiumError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'PremiumError'; }
}
export const isPremiumError = (e: unknown): e is PremiumError => e instanceof PremiumError;

async function nextRef(db: DB, prefix: string, year = new Date().getFullYear()): Promise<string> {
  await db.insert(s.idSequences).values({ prefix, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + 1` })
    .where(and(eq(s.idSequences.prefix, prefix), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  return `MMAKF-${prefix}-${year}-${String((rows[0]?.next ?? 1) - 1).padStart(6, '0')}`;
}

function clean(v: unknown, label: string, { required = false, max = 200 } = {}): string | null {
  const t = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) { if (required) throw new PremiumError('bad_input', `${label} is required.`); return null; }
  if (t.length > max) throw new PremiumError('bad_input', `${label} can be up to ${max} characters.`);
  return t;
}

// ─── Enquiries ──────────────────────────────────────────────────────────────

export async function submitPremiumEnquiry(db: DB, principal: Principal | null, input: Record<string, unknown>) {
  const participants = Number(input.participants);
  if (!Number.isInteger(participants) || participants < 1 || participants > PREMIUM_CAPACITY) throw new PremiumError('bad_input', `A premium batch takes at most ${PREMIUM_CAPACITY} women. Give a number from 1 to ${PREMIUM_CAPACITY}.`);
  const phone = clean(input.phone, 'Phone', { required: true, max: 40 })!;
  if (phone.replace(/\D/g, '').length < 10) throw new PremiumError('bad_input', 'Give a phone number the office can call.');
  const email = clean(input.email, 'Email', { max: 254 });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PremiumError('bad_input', 'That email address does not look right.');
  const [row] = await db.insert(premiumEnquiries).values({
    ref: await nextRef(db, 'WPE'),
    name: clean(input.name, 'Name', { required: true, max: 120 })!,
    phone, email, userId: principal?.userId ?? null,
    city: clean(input.city, 'City or town', { required: true, max: 120 })!,
    area: clean(input.area, 'Area or locality', { max: 160 }),
    preferredDays: clean(input.preferredDays, 'Preferred days', { max: 160 }),
    preferredTimes: clean(input.preferredTimes, 'Preferred times', { max: 160 }),
    participants, notes: clean(input.notes, 'Notes', { max: 1000 }),
  }).returning();
  return row;
}

/** The desk: enquiries waiting, by city, and every batch with its seats. */
export async function premiumDesk(db: DB, principal: Principal) {
  assertCanAnywhere(principal, DESK);
  const enquiries = await db.select().from(premiumEnquiries).orderBy(asc(premiumEnquiries.city), asc(premiumEnquiries.createdAt)).limit(500);
  const batches = await db.select({ b: premiumBatches, registered: s.persons.fullName }).from(premiumBatches)
    .leftJoin(s.persons, eq(s.persons.id, premiumBatches.instructorPersonId))
    .orderBy(desc(premiumBatches.id)).limit(200);
  const seats = new Map<number, number>();
  for (const e of enquiries as any[]) if (e.batchId && ['placed', 'confirmed'].includes(e.status)) seats.set(e.batchId, (seats.get(e.batchId) ?? 0) + e.participants);
  const demand = new Map<string, { city: string; enquiries: number; women: number }>();
  for (const e of enquiries as any[]) {
    if (e.status !== 'new') continue;
    const k = e.city.trim().toLowerCase();
    const d = demand.get(k) ?? { city: e.city.trim(), enquiries: 0, women: 0 };
    d.enquiries++; d.women += e.participants;
    demand.set(k, d);
  }
  return {
    enquiries,
    batches: (batches as any[]).map((x) => ({
      ...x.b,
      instructor: x.registered ?? x.b.instructorName ?? null,
      instructorKey: x.b.instructorPersonId ? `p:${x.b.instructorPersonId}` : x.b.instructorName ? `n:${x.b.instructorName}` : '',
      seatsTaken: seats.get(x.b.id) ?? 0,
    })),
    demand: [...demand.values()].sort((a, b) => b.women - a.women),
  };
}

/** Female instructors on the register: a person recorded as female who holds an active instructor qualification. */
export async function registeredFemaleInstructors(db: DB): Promise<Array<{ id: number; name: string }>> {
  return db.selectDistinct({ id: s.persons.id, name: s.persons.fullName }).from(s.persons)
    .innerJoin(s.instructorQuals, eq(s.instructorQuals.personId, s.persons.id))
    .where(and(sql`lower(${s.persons.gender}) = 'female'`, eq(s.instructorQuals.status, 'active')))
    .orderBy(asc(s.persons.fullName)).limit(500);
}

/**
 * A Lady Instructor on the federation's published people list (/people, the
 * office's Leadership list). The role is the federation's own words — "Lady
 * Instructor · Tournament Secretary" — so a woman named as an instructor there
 * qualifies, and nobody else does.
 */
const PUBLISHED_FEMALE_INSTRUCTOR = /\b(lady|female|wom[ae]n'?s?)\b[^·|,]*\binstructor\b|\binstructor\b[^·|,]*\b(for|of)\s+wom[ae]n\b/i;
export async function publishedFemaleInstructors(): Promise<string[]> {
  let list: any[] = [];
  try { list = ((await get<any[]>('leadership')) ?? []) as any[]; } catch { list = []; }
  return [...new Set(list
    .filter((p) => p && typeof p.name === 'string' && PUBLISHED_FEMALE_INSTRUCTOR.test(String(p.role ?? '')))
    .map((p) => String(p.name).trim()).filter(Boolean))];
}

export interface FemaleInstructor { key: string; name: string; source: 'register' | 'people'; id: number | null }
const TITLES = /^(sensei|shihan|sempai|senpai|kyoshi|renshi|hanshi)\s+/;
const norm = (x: string) => x.toLowerCase().replace(TITLES, '').replace(/\s+/g, ' ').trim();

/** Everyone a premium batch may be formed with: the register first, then the published people list. */
export async function femaleInstructors(db: DB): Promise<FemaleInstructor[]> {
  const registered = await registeredFemaleInstructors(db);
  const out: FemaleInstructor[] = registered.map((p) => ({ key: `p:${p.id}`, name: p.name, source: 'register', id: p.id }));
  const seen = new Set(out.map((x) => norm(x.name)));
  for (const name of await publishedFemaleInstructors()) {
    if (seen.has(norm(name))) continue;
    seen.add(norm(name));
    out.push({ key: `n:${name}`, name, source: 'people', id: null });
  }
  return out;
}

/** The instructor a form chose — `p:<person id>`, `n:<published name>`, or a bare person id — checked against the list. */
async function chosenInstructor(db: DB, input: Record<string, unknown>): Promise<{ instructorPersonId: number | null; instructorName: string | null } | null> {
  const raw = String(input.instructor ?? (input.instructorPersonId ? `p:${input.instructorPersonId}` : '')).trim();
  if (!raw) return null;
  const hit = (await femaleInstructors(db)).find((x) => x.key === raw);
  if (!hit) throw new PremiumError('not_female_instructor', "Choose a female instructor from the register or the federation's people list.");
  return hit.source === 'register' ? { instructorPersonId: hit.id, instructorName: null } : { instructorPersonId: null, instructorName: hit.name };
}

// ─── Batches ────────────────────────────────────────────────────────────────

export async function createPremiumBatch(db: DB, ctx: AuditContext, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, DESK);
  const instructor = await chosenInstructor(db, input);
  const startsOn = clean(input.startsOn, 'Start date', { max: 10 });
  if (startsOn && !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw new PremiumError('bad_input', 'The start date must be a date.');
  const [row] = await db.insert(premiumBatches).values({
    ref: await nextRef(db, 'WPB'),
    city: clean(input.city, 'City or town', { required: true, max: 120 })!,
    venue: clean(input.venue, 'Venue', { max: 200 }), schedule: clean(input.schedule, 'Schedule', { max: 200 }),
    startsOn, instructorPersonId: instructor?.instructorPersonId ?? null, instructorName: instructor?.instructorName ?? null,
    notes: clean(input.notes, 'Notes', { max: 1000 }), createdByUserId: ctx.principal.userId ?? null,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'premium_batch', entityId: row.id, action: 'create', newValue: { ref: row.ref, city: row.city } });
  return row;
}

/** Approve a batch: only once its female instructor, venue and schedule are confirmed. */
export async function approvePremiumBatch(db: DB, ctx: AuditContext, batchId: number) {
  assertCanAnywhere(ctx.principal, DESK);
  const [b] = await db.select().from(premiumBatches).where(eq(premiumBatches.id, Number(batchId))).limit(1);
  if (!b) throw new PremiumError('not_found', 'No such batch.');
  if (b.status !== 'proposed') throw new PremiumError('bad_state', `This batch is ${b.status}.`);
  if (!b.instructorPersonId && !b.instructorName) throw new PremiumError('no_instructor', 'Assign a female instructor before approving the batch.');
  const list = await femaleInstructors(db);
  const still = b.instructorPersonId
    ? list.some((p) => p.id === b.instructorPersonId)
    : list.some((p) => p.source === 'people' && p.name === b.instructorName);
  if (!still) throw new PremiumError('not_female_instructor', 'The assigned instructor is no longer a female instructor on the register or the people list.');
  if (!b.venue || !b.schedule) throw new PremiumError('incomplete', 'Confirm the venue and the schedule before approving the batch.');
  const [row] = await db.update(premiumBatches).set({ status: 'approved', approvedByUserId: ctx.principal.userId ?? null, approvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(premiumBatches.id, b.id), eq(premiumBatches.status, 'proposed'))).returning();
  await writeAudit(db, ctx, { entityType: 'premium_batch', entityId: b.id, action: 'approve', newValue: { status: 'approved' } });
  return row;
}

export async function updatePremiumBatch(db: DB, ctx: AuditContext, batchId: number, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, DESK);
  const [b] = await db.select().from(premiumBatches).where(eq(premiumBatches.id, Number(batchId))).limit(1);
  if (!b || !['proposed', 'approved'].includes(b.status)) throw new PremiumError('bad_state', 'Only a proposed or approved batch can be changed.');
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if ('venue' in input) patch.venue = clean(input.venue, 'Venue', { max: 200 });
  if ('schedule' in input) patch.schedule = clean(input.schedule, 'Schedule', { max: 200 });
  if ('startsOn' in input) { const d = clean(input.startsOn, 'Start date', { max: 10 }); if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new PremiumError('bad_input', 'The start date must be a date.'); patch.startsOn = d; }
  const instructor = await chosenInstructor(db, input);
  if (instructor) { patch.instructorPersonId = instructor.instructorPersonId; patch.instructorName = instructor.instructorName; }
  const [row] = await db.update(premiumBatches).set(patch).where(eq(premiumBatches.id, b.id)).returning();
  return row;
}

/**
 * Place an enquiry in a batch. The batch row is locked first, so two places
 * taken at once can never pass six between them.
 */
export async function placeEnquiry(db: DB, ctx: AuditContext, enquiryId: number, batchId: number) {
  assertCanAnywhere(ctx.principal, DESK);
  return db.transaction(async (tx: DB) => {
    const locked = await tx.execute(sql`select id, capacity, status from premium_batches where id = ${Number(batchId)} for update`);
    const b = (locked.rows ?? locked)[0];
    if (!b || !['proposed', 'approved'].includes(b.status)) throw new PremiumError('bad_state', 'Places are given only in a proposed or approved batch.');
    const [e] = await tx.select().from(premiumEnquiries).where(eq(premiumEnquiries.id, Number(enquiryId))).limit(1);
    if (!e || e.status !== 'new') throw new PremiumError('bad_state', 'Only a new enquiry can be placed.');
    const [{ n }] = await tx.select({ n: sql<number>`coalesce(sum(${premiumEnquiries.participants}), 0)::int` }).from(premiumEnquiries)
      .where(and(eq(premiumEnquiries.batchId, Number(batchId)), inArray(premiumEnquiries.status, ['placed', 'confirmed'])));
    if (Number(n) + e.participants > Number(b.capacity)) throw new PremiumError('full', `This batch has ${Number(b.capacity) - Number(n)} place${Number(b.capacity) - Number(n) === 1 ? '' : 's'} left; this enquiry is for ${e.participants}.`);
    const [row] = await tx.update(premiumEnquiries).set({ status: 'placed', batchId: Number(batchId), decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() })
      .where(and(eq(premiumEnquiries.id, e.id), eq(premiumEnquiries.status, 'new'))).returning();
    return row;
  });
}

/** Confirm a place — only in an APPROVED batch. The participant may then pay the premium fee. */
export async function confirmEnquiry(db: DB, ctx: AuditContext, enquiryId: number) {
  assertCanAnywhere(ctx.principal, DESK);
  const [x] = await db.select({ e: premiumEnquiries, status: premiumBatches.status }).from(premiumEnquiries)
    .leftJoin(premiumBatches, eq(premiumBatches.id, premiumEnquiries.batchId)).where(eq(premiumEnquiries.id, Number(enquiryId))).limit(1);
  if (!x || x.e.status !== 'placed') throw new PremiumError('bad_state', 'Only a placed enquiry can be confirmed.');
  if (x.status !== 'approved') throw new PremiumError('not_approved', 'Approve the batch before confirming places in it.');
  const [row] = await db.update(premiumEnquiries).set({ status: 'confirmed', decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() })
    .where(and(eq(premiumEnquiries.id, x.e.id), eq(premiumEnquiries.status, 'placed'))).returning();
  await writeAudit(db, ctx, { entityType: 'premium_enquiry', entityId: x.e.id, action: 'approve', newValue: { status: 'confirmed', batchId: x.e.batchId } });
  return row;
}

export async function declineEnquiry(db: DB, ctx: AuditContext, enquiryId: number, note: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const [row] = await db.update(premiumEnquiries).set({ status: 'declined', batchId: null, decisionNote: clean(note, 'A note for the enquirer', { required: true, max: 500 }), decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() })
    .where(and(eq(premiumEnquiries.id, Number(enquiryId)), inArray(premiumEnquiries.status, ['new', 'placed']))).returning();
  if (!row) throw new PremiumError('bad_state', 'That enquiry cannot be declined now.');
  return row;
}

// ─── What the public sees, and the payment guard ────────────────────────────

/** Approved batches with a venue and a schedule — the only ones ever shown as scheduled. */
export async function scheduledPremiumBatches(db: DB) {
  const rows = await db.select().from(premiumBatches)
    .where(and(eq(premiumBatches.status, 'approved'), sql`${premiumBatches.venue} is not null`, sql`${premiumBatches.schedule} is not null`))
    .orderBy(asc(premiumBatches.city), asc(premiumBatches.startsOn)).limit(100);
  const ids = rows.map((r: any) => r.id);
  const taken = ids.length
    ? await db.select({ id: premiumEnquiries.batchId, n: sql<number>`coalesce(sum(${premiumEnquiries.participants}), 0)::int` }).from(premiumEnquiries)
      .where(and(inArray(premiumEnquiries.batchId, ids), inArray(premiumEnquiries.status, ['placed', 'confirmed']))).groupBy(premiumEnquiries.batchId)
    : [];
  return rows.map((r: any) => ({ city: r.city, venue: r.venue, schedule: r.schedule, startsOn: r.startsOn, placesLeft: Math.max(0, r.capacity - Number(taken.find((t: any) => t.id === r.id)?.n ?? 0)) }));
}

/** May this person pay the premium fee? Only with a confirmed place in an approved batch. */
export async function hasConfirmedPremiumPlace(db: DB, personId: number): Promise<boolean> {
  const [u] = await db.select({ id: s.users.id, email: s.users.email }).from(s.users).where(eq(s.users.personId, personId)).limit(1);
  if (!u) return false;
  const [x] = await db.select({ id: premiumEnquiries.id }).from(premiumEnquiries)
    .innerJoin(premiumBatches, eq(premiumBatches.id, premiumEnquiries.batchId))
    .where(and(eq(premiumEnquiries.status, 'confirmed'), eq(premiumBatches.status, 'approved'),
      sql`(${premiumEnquiries.userId} = ${u.id} or lower(${premiumEnquiries.email}) = lower(${u.email ?? ''}))`))
    .limit(1);
  return Boolean(x);
}
