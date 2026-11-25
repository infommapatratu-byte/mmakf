// The office's member records desk: every person on the register — learners,
// applicants, parents, staff — found, opened, corrected and served in one place
// (/admin/records).
//
// The owner, 23 November 2026: many learners are offline. The office must be
// able to add them from the paper or Google membership form, keep their
// details right, take their fees, send them their receipts by email, and
// upgrade their course — without the learner ever signing in.
//
// What this module adds is the desk; the acts are the register's own:
//   - a learner is created by createPerson() (src/db/federation.ts), placed and
//     audited as every person is; a duplicate by name and date of birth is
//     refused, naming the record that already exists;
//   - a parent is linked by assertRelationship() (src/db/identity.ts): an
//     ASSERTED link the guardianship desk verifies, never authority by itself;
//   - name, date of birth and gender are governed: the desk files a change
//     request (requestProfileChange) that another officer decides at
//     /admin/profile-changes — except for the super admin, who changes them
//     directly (owner, 25 November 2026), audited with old and new values;
//   - a payment is recordEarlierPayment() (src/db/recorded-payments.ts): order,
//     receipt in the one series, ledger, and the receipt email;
//   - the form's other answers (school, parents, emergency number, address as
//     written, purpose) are kept in person_office_details (drizzle/0099), read
//     by this desk only.

import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as s from './schema';
import * as idn from './identity.schema';
import { createPerson, writeAudit, type AuditContext } from './federation';
import { assertCan, assertCanAnywhere, canAnywhere, isSuperAdmin, type Principal } from '@/lib/rbac';
import { assertRelationship, requestProfileChange } from './identity';

type DB = any;

export class RecordsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RecordsError';
    this.code = code;
  }
}

export const OFFICE_FIELDS = {
  fatherName: "Father's name",
  motherName: "Mother's name",
  guardianName: "Guardian's name",
  school: 'School or college',
  address: 'Address (as written on the form)',
  emergencyPhone: 'Emergency contact number',
  purpose: 'Purpose of joining',
  formDate: 'Date of the membership form',
  formReference: 'Form or payment reference',
  classDays: 'Class days (Executive programme: e.g. Sat, or Tue and Thu)',
  notes: "Office's notes",
} as const;
export type OfficeField = keyof typeof OFFICE_FIELDS;
export type OfficeDetails = Partial<Record<OfficeField, string>>;

export const RECORD_FILTERS = {
  all: 'Everyone',
  applicants: 'Applicants (not yet admitted)',
  active: 'Admitted members',
  no_account: 'Offline (no sign-in)',
  office: 'Added by the office',
  staff: 'Staff and officials (hold a role)',
} as const;
export type RecordFilter = keyof typeof RECORD_FILTERS;

const clean = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const phoneOf = (v: unknown) => String(v ?? '').replace(/[^\d+]/g, '').slice(0, 16) || null;
const emailOf = (v: unknown) => {
  const e = String(v ?? '').trim().toLowerCase();
  if (!e) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) throw new RecordsError('bad_email', 'That email address is not valid.');
  return e;
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const GENDERS = ['male', 'female', 'other'];

function officeDetailsFrom(input: Record<string, unknown>): OfficeDetails {
  const out: OfficeDetails = {};
  for (const k of Object.keys(OFFICE_FIELDS) as OfficeField[]) {
    const v = k === 'emergencyPhone' ? phoneOf(input[k]) : clean(input[k], k === 'notes' || k === 'address' ? 600 : 200);
    if (v) out[k] = v;
  }
  return out;
}

async function saveOfficeDetails(db: DB, ctx: AuditContext, personId: number, details: OfficeDetails) {
  const [old] = await db.select().from(idn.personOfficeDetails).where(eq(idn.personOfficeDetails.personId, personId)).limit(1);
  if (old) {
    await db.update(idn.personOfficeDetails).set({ details: details as any, updatedByUserId: ctx.principal.userId ?? null, updatedAt: new Date() })
      .where(eq(idn.personOfficeDetails.personId, personId));
  } else {
    await db.insert(idn.personOfficeDetails).values({ personId, details: details as any, updatedByUserId: ctx.principal.userId ?? null });
  }
  // Which fields changed, never their values: these are a family's details.
  const changed = (Object.keys(OFFICE_FIELDS) as OfficeField[]).filter((k) => (old?.details?.[k] ?? '') !== (details[k] ?? ''));
  if (changed.length) await writeAudit(db, ctx, { entityType: 'person', entityId: personId, action: 'update', newValue: { officeDetailsChanged: changed } });
}

// ─── Finding people ─────────────────────────────────────────────────────────

export async function findRecords(db: DB, principal: Principal, opts: { q?: string; filter?: RecordFilter; limit?: number } = {}) {
  assertCanAnywhere(principal, 'person:read');
  const q = clean(opts.q, 80);
  const conds: any[] = [];
  if (q) {
    const digits = q.replace(/\D/g, '');
    if (/^MMAKF-/i.test(q)) conds.push(eq(s.persons.federationId, q.toUpperCase()));
    else if (q.includes('@')) conds.push(sql`lower(${s.persons.email}) like ${`%${q.toLowerCase()}%`}`);
    else if (digits.length >= 5 && digits.length === q.replace(/[\s+-]/g, '').length) conds.push(sql`regexp_replace(coalesce(${s.persons.phone}, ''), '[^0-9]', '', 'g') like ${`%${digits}%`}`);
    else conds.push(ilike(s.persons.fullName, `%${q.replace(/[%_]/g, '')}%`));
  }
  const hasAccount = sql<boolean>`exists (select 1 from users u where u.person_id = ${s.persons.id})`;
  const holdsRole = sql<boolean>`exists (select 1 from users u join role_bindings rb on rb.user_id = u.id where u.person_id = ${s.persons.id} and rb.status = 'active')`;
  switch (opts.filter) {
    case 'applicants': conds.push(eq(s.persons.status, 'pending' as any)); break;
    case 'active': conds.push(eq(s.persons.status, 'active' as any)); break;
    case 'no_account': conds.push(sql`not ${hasAccount}`); break;
    case 'office': conds.push(sql`${s.persons.sourceRef} like 'office:%'`); break;
    case 'staff': conds.push(holdsRole); break;
    default: break;
  }
  const rows = await db.select({
    id: s.persons.id, federationId: s.persons.federationId, fullName: s.persons.fullName, dob: s.persons.dob,
    gender: s.persons.gender, phone: s.persons.phone, email: s.persons.email, status: s.persons.status,
    dojo: s.dojos.name, hasAccount, holdsRole,
    lastPaidAt: sql<Date | null>`(select max(o.paid_at) from orders o where o.person_id = ${s.persons.id} and o.paid_at is not null)`,
  }).from(s.persons).leftJoin(s.dojos, eq(s.dojos.id, s.persons.dojoId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(s.persons.updatedAt), desc(s.persons.id)).limit(Math.min(opts.limit ?? 100, 300));
  const pii = canAnywhere(principal, 'person:read_pii');
  return (rows as any[]).map((r) => (pii ? r : { ...r, dob: null, phone: r.phone ? '••••' : null, email: r.email ? '••••' : null }));
}

// ─── Adding a learner from a form ───────────────────────────────────────────

export interface NewLearner {
  fullName: string;
  /** From the form. Optional: a learner known only by name and mobile can be added, and the date filled in later. */
  dob?: string | null;
  gender?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  dojoId?: number | null;
  stateUnitId?: number | null;
  /** active: admitted. pending: an applicant the office has not admitted yet. */
  status: 'active' | 'pending';
  /** A parent already on the register, by member ID: linked as the learner's parent. */
  parentMemberId?: string | null;
  details?: Record<string, unknown>;
}

export async function addLearner(db: DB, ctx: AuditContext, input: NewLearner, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'person:write');
  const fullName = clean(input.fullName, 120);
  if (fullName.length < 2) throw new RecordsError('name_required', 'Enter the learner’s full name as on the form.');
  const dob = String(input.dob ?? '').trim() || null;
  if (dob && (!ISO.test(dob) || Number.isNaN(Date.parse(dob)) || dob > now.toISOString().slice(0, 10) || dob < '1920-01-01')) {
    throw new RecordsError('bad_dob', 'That date of birth is not a real date.');
  }
  const gender = input.gender ? String(input.gender).toLowerCase() : null;
  if (gender && !GENDERS.includes(gender)) throw new RecordsError('bad_gender', 'Gender is male, female or other.');
  const email = emailOf(input.email);
  const phone = phoneOf(input.phone);

  // The same human being twice is the mistake an office typing from forms
  // makes: the same name with the same date of birth, or — when no date is
  // known — with the same mobile number.
  if (!dob && !phone) throw new RecordsError('dob_or_phone', 'Give the date of birth or the mobile number, so the learner cannot be added twice.');
  const twin = (await db.select({ federationId: s.persons.federationId }).from(s.persons)
    .where(and(sql`lower(${s.persons.fullName}) = ${fullName.toLowerCase()}`, dob ? eq(s.persons.dob, dob) : sql`regexp_replace(coalesce(${s.persons.phone}, ''), '[^0-9]', '', 'g') = ${phone!.replace(/\D/g, '')}`)).limit(1))[0];
  if (twin) throw new RecordsError('already_on_register', `${fullName}${dob ? `, born ${dob},` : ' with that mobile number'} is already on the register as ${twin.federationId}. Open that record instead.`);

  let parent: { id: number; fullName: string } | null = null;
  if (input.parentMemberId) {
    const id = clean(input.parentMemberId, 40).toUpperCase();
    [parent] = await db.select({ id: s.persons.id, fullName: s.persons.fullName }).from(s.persons).where(eq(s.persons.federationId, id)).limit(1);
    if (!parent) throw new RecordsError('unknown_parent', `No one on the register has the member ID ${id}.`);
  }

  return db.transaction(async (tx: DB) => {
    const person = await createPerson(tx, ctx, {
      fullName, dob, gender, phone, email, city: clean(input.city, 80) || null,
      dojoId: input.dojoId ?? null, stateUnitId: input.stateUnitId ?? null,
      status: input.status === 'active' ? 'active' : 'pending',
      sourceRef: `office:${randomUUID()}`,
    } as any);
    const details = officeDetailsFrom(input.details ?? {});
    if (Object.keys(details).length) await saveOfficeDetails(tx, ctx, person.id, details);
    if (parent) {
      await assertRelationship(tx, ctx, {
        holderPersonId: parent.id, subjectPersonId: person.id, type: 'parent',
        evidence: { source: 'office', note: 'Entered by the office from the membership form; to be verified at /admin/guardianships.' },
      });
    }
    return { id: person.id, federationId: person.federationId, parent: parent?.fullName ?? null };
  });
}

// ─── One record ─────────────────────────────────────────────────────────────

export async function recordView(db: DB, principal: Principal, personId: number, now: Date = new Date()) {
  assertCanAnywhere(principal, 'person:read');
  const [person] = await db.select({
    p: s.persons, dojo: s.dojos.name, state: s.stateUnits.name,
  }).from(s.persons).leftJoin(s.dojos, eq(s.dojos.id, s.persons.dojoId)).leftJoin(s.stateUnits, eq(s.stateUnits.id, s.persons.stateUnitId))
    .where(eq(s.persons.id, personId)).limit(1);
  if (!person) throw new RecordsError('not_found', 'That record does not exist.');
  const pii = canAnywhere(principal, 'person:read_pii');
  const p = person.p;

  const [office] = pii ? await db.select().from(idn.personOfficeDetails).where(eq(idn.personOfficeDetails.personId, personId)).limit(1) : [];
  const accounts = await db.select({ id: s.users.id, email: s.users.email, status: s.users.status, lastLoginAt: s.users.lastLoginAt, mustChangePassword: s.users.mustChangePassword })
    .from(s.users).where(eq(s.users.personId, personId));
  const roles = accounts.length
    ? await db.select({ userId: s.roleBindings.userId, role: s.roleBindings.role, scopeType: s.roleBindings.scopeType, scopeId: s.roleBindings.scopeId })
      .from(s.roleBindings).where(and(inArray(s.roleBindings.userId, accounts.map((a: any) => a.id)), eq(s.roleBindings.status, 'active' as any)))
    : [];

  // Family: who holds a relationship to them, and whom they hold one to.
  const rel = await db.select({
    id: idn.personRelationships.id, holder: idn.personRelationships.holderPersonId, subject: idn.personRelationships.subjectPersonId,
    type: idn.personRelationships.type, status: idn.personRelationships.status,
  }).from(idn.personRelationships)
    .where(and(or(eq(idn.personRelationships.holderPersonId, personId), eq(idn.personRelationships.subjectPersonId, personId)), inArray(idn.personRelationships.status, ['asserted', 'verified'])));
  const otherIds = [...new Set((rel as any[]).map((r) => (r.holder === personId ? r.subject : r.holder)))];
  const others = otherIds.length ? await db.select({ id: s.persons.id, fullName: s.persons.fullName, federationId: s.persons.federationId }).from(s.persons).where(inArray(s.persons.id, otherIds)) : [];
  const family = (rel as any[]).map((r) => {
    const otherId = r.holder === personId ? r.subject : r.holder;
    const o = (others as any[]).find((x) => x.id === otherId);
    return { id: r.id, otherId, name: o?.fullName ?? '—', federationId: o?.federationId ?? null, type: r.type, status: r.status, direction: r.holder === personId ? 'holds' : 'held' };
  });

  // Money: every paid order, its receipt and the secure receipt link.
  const orders = await db.select({
    id: s.orders.id, orderNo: s.orders.orderNo, paidAt: s.orders.paidAt, totalPaise: s.orders.totalPaise, status: s.orders.status,
    notes: s.orders.notes, reductions: s.orders.reductions,
    description: sql<string>`(select string_agg(description, '; ' order by id) from order_lines where order_id = ${s.orders.id})`,
    invoiceNo: s.invoices.invoiceNo, verifyToken: s.invoices.verifyToken,
    provider: sql<string | null>`(select provider from payments where order_id = ${s.orders.id} and status = 'captured' order by id limit 1)`,
  }).from(s.orders).leftJoin(s.invoices, eq(s.invoices.orderId, s.orders.id))
    .where(and(eq(s.orders.personId, personId), isNotNull(s.orders.paidAt)))
    .orderBy(desc(s.orders.paidAt)).limit(200);

  const { feesDueFor } = await import('./fees-due');
  const { hasPaidAdmission } = await import('./admission');
  const { upgradeOffers, paidOnCourse } = await import('./course-upgrades');
  const { FEE_MASTER } = await import('@/data/fee-master-2026');
  const dues = await feesDueFor(db, personId, now).catch(() => []);
  const admissionPaid = await hasPaidAdmission(db, personId).catch(() => false);
  const courses: Array<{ code: string; label: string; paidPaise: number }> = [];
  for (const f of FEE_MASTER.filter((x) => x.kind === 'course')) {
    const paid = await paidOnCourse(db, personId, f.code);
    if (paid.paidPaise) courses.push({ code: f.code, label: f.label, paidPaise: paid.paidPaise });
  }
  const upgrades = await upgradeOffers(db, personId, now);
  const changes = await db.select({ ref: idn.profileChangeRequests.ref, field: idn.profileChangeRequests.field, status: idn.profileChangeRequests.status, createdAt: idn.profileChangeRequests.createdAt })
    .from(idn.profileChangeRequests).where(and(eq(idn.profileChangeRequests.personId, personId), inArray(idn.profileChangeRequests.status, ['submitted', 'under_review'] as any)));

  return {
    pii,
    person: {
      id: p.id, federationId: p.federationId, fullName: p.fullName, status: p.status, sourceRef: p.sourceRef,
      dob: pii ? p.dob : null, gender: pii ? p.gender : null, phone: pii ? p.phone : null, email: pii ? p.email : null,
      city: p.city, dojoId: p.dojoId, stateUnitId: p.stateUnitId, dojo: person.dojo, state: person.state,
      createdAt: p.createdAt, updatedAt: p.updatedAt, offline: String(p.sourceRef ?? '').startsWith('office:'),
    },
    office: (office?.details ?? {}) as OfficeDetails,
    accounts, roles, family, orders, dues, admissionPaid, courses, upgrades, changes,
  };
}

// ─── Correcting a record ────────────────────────────────────────────────────

async function placementOf(db: DB, personId: number) {
  const [p] = await db.select().from(s.persons).where(eq(s.persons.id, personId)).limit(1);
  if (!p) throw new RecordsError('not_found', 'That record does not exist.');
  return p;
}

/**
 * Save the office's corrections. Contact details, city, admission status and
 * the form's answers change at once; name, date of birth and gender become
 * change requests for another officer to decide.
 */
export async function saveRecord(db: DB, ctx: AuditContext, personId: number, input: Record<string, unknown>) {
  const p = await placementOf(db, personId);
  assertCan(ctx.principal, 'person:write', { stateUnitId: p.stateUnitId, districtUnitId: p.districtUnitId, dojoId: p.dojoId, personId: p.id } as any);
  const direct: Record<string, unknown> = {};
  if (input.phone !== undefined) direct.phone = phoneOf(input.phone);
  if (input.email !== undefined) direct.email = emailOf(input.email);
  if (input.city !== undefined) direct.city = clean(input.city, 80) || null;
  if (input.status === 'active' || input.status === 'pending') direct.status = input.status;
  const changedDirect = Object.keys(direct).filter((k) => (p as any)[k] !== direct[k]);
  if (changedDirect.length) {
    await db.update(s.persons).set({ ...Object.fromEntries(changedDirect.map((k) => [k, direct[k]])), updatedAt: new Date() }).where(eq(s.persons.id, personId));
    await writeAudit(db, ctx, { entityType: 'person', entityId: personId, action: 'update', newValue: { changed: changedDirect, ...(direct.status ? { status: direct.status } : {}) } });
  }
  if (input.details && typeof input.details === 'object') await saveOfficeDetails(db, ctx, personId, officeDetailsFrom(input.details as Record<string, unknown>));

  // Governed fields: requests, never edits — except a field the record does
  // not have yet (a learner added without a date of birth), which the office
  // fills in from the form as it would have at creation.
  const requested: string[] = [];
  const filled: string[] = [];
  const governed: Array<[string, unknown]> = [['fullName', input.fullName], ['dob', input.dob], ['gender', input.gender]];
  for (const [field, raw] of governed) {
    if (raw === undefined) continue;
    const value = field === 'gender' ? String(raw ?? '').toLowerCase().trim() : clean(raw, 120);
    if (!value) continue;
    const current = (p as any)[field] == null ? '' : String((p as any)[field]);
    if (value === current) continue;
    if (field === 'dob' && !ISO.test(value)) throw new RecordsError('bad_dob', 'Enter the date of birth as a date.');
    if (field === 'gender' && !GENDERS.includes(value)) throw new RecordsError('bad_gender', 'Gender is male, female or other.');
    if (!current) {
      await db.update(s.persons).set({ [field]: value, updatedAt: new Date() }).where(eq(s.persons.id, personId));
      await writeAudit(db, ctx, { entityType: 'person', entityId: personId, action: 'update', newValue: { filledFromForm: field } });
      filled.push(field);
      continue;
    }
    // The super admin may change a governed field directly (owner, 25 November
    // 2026: "super admin can do anything"); the old and new values are audited.
    if (isSuperAdmin(ctx.principal)) {
      await db.update(s.persons).set({ [field]: value, updatedAt: new Date() }).where(eq(s.persons.id, personId));
      await writeAudit(db, ctx, { entityType: 'person', entityId: personId, action: 'update', oldValue: { [field]: current }, newValue: { [field]: value, governedChangeBySuperAdmin: true } });
      filled.push(field);
      continue;
    }
    const r = await requestProfileChange(db, ctx, { personId, field, newValue: value, evidence: { source: 'office', note: 'Corrected from the membership form at /admin/records.' } });
    requested.push(`${field} (${r.ref})`);
  }
  return { changed: [...changedDirect, ...filled], requested };
}

/** Link a parent already on the register to a learner (asserted, for the guardianship desk to verify). */
export async function linkParent(db: DB, ctx: AuditContext, childId: number, parentMemberId: string) {
  const id = clean(parentMemberId, 40).toUpperCase();
  const [parent] = await db.select({ id: s.persons.id }).from(s.persons).where(eq(s.persons.federationId, id)).limit(1);
  if (!parent) throw new RecordsError('unknown_parent', `No one on the register has the member ID ${id}.`);
  return assertRelationship(db, ctx, {
    holderPersonId: parent.id, subjectPersonId: childId, type: 'parent',
    evidence: { source: 'office', note: 'Linked by the office at /admin/records; to be verified at /admin/guardianships.' },
  });
}
