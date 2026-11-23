// An edition's personnel plan: roles and their qualification and appointment
// rules, compensation bands, and the budget they add up to with the prize
// money and the medals, trophies and certificates
// (competition_events.personnel_plan, drizzle/0098).
//
// Generated from src/data/nkl-personnel.ts, then the federation's to change.
// Every amount starts PROPOSED and is approved by finance ('finance:write');
// a role or band changed by someone without that authority goes back to
// proposed. None of it is public. The people actually appointed come from the
// officials register (event_officials, src/db/officials.ts): their entitlement
// is worked out from their role's band, and a payment is recorded with its
// reference — never with bank details.

import { eq } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, assertCanAnywhere, canAnywhere } from '@/lib/rbac';
import {
  COMPENSATION_BANDS, TRAVEL_ROUND_TRIP_RUPEES, DEPARTMENTS, MATERIAL_COSTS, CONTINGENCY_PERCENT, APPOINTMENT_ROLE,
  generateRoles, STANDARD_RULES, type Band, type GeneratedRole, type PersonnelParams,
} from '@/data/nkl-personnel';

type DB = any;

export class PersonnelError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PersonnelError';
    this.code = code;
  }
}

export type ApprovalStatus = 'proposed' | 'approved';
export interface PlanBand extends Band { status: ApprovalStatus; decidedBy?: string | null }
export interface PlanRole extends GeneratedRole { status: ApprovalStatus; custom?: boolean; decidedBy?: string | null }
export interface PersonnelPayment { appointmentId: number; personId: number; amountRupees: number; reference: string; by: string; at: string }

export interface PersonnelPlan {
  version: 1;
  params: PersonnelParams;
  bands: PlanBand[];
  roles: PlanRole[];
  materials: typeof MATERIAL_COSTS;
  contingencyPercent: number;
  payments: PersonnelPayment[];
  updatedAt: string;
  updatedBy: string;
}

const who = (ctx: AuditContext) => String((ctx.principal as any)?.label ?? 'administrator');
const eventScope = (event: any) => ({ stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId });

export function parsePersonnelPlan(v: unknown): PersonnelPlan | null {
  const p = v as PersonnelPlan | null;
  return p && p.version === 1 && Array.isArray(p.roles) && Array.isArray(p.bands) ? p : null;
}

/** The generated plan for an edition: tatamis from its schedule, days from its dates plus a briefing day. */
export function defaultPersonnelPlan(params: PersonnelParams, now: Date = new Date()): PersonnelPlan {
  return {
    version: 1,
    params,
    bands: COMPENSATION_BANDS.map((b) => ({ ...b, status: 'proposed' })),
    roles: generateRoles(params).map((r) => ({ ...r, status: 'proposed' })),
    materials: { ...MATERIAL_COSTS },
    contingencyPercent: CONTINGENCY_PERCENT,
    payments: [],
    updatedAt: now.toISOString(),
    updatedBy: 'Generated from the NKL personnel framework',
  };
}

export function editionDays(event: { startsOn?: string | null; endsOn?: string | null }): number {
  if (!event.startsOn) return 4;
  const a = new Date(`${String(event.startsOn).slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${String(event.endsOn ?? event.startsOn).slice(0, 10)}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / 86400000) + 1) + 1;
}

/** What one person in a role costs, and the role in total, in rupees. */
export function roleCost(plan: PersonnelPlan, role: PlanRole) {
  const band = plan.bands.find((b) => b.key === role.band);
  if (!band) return { band: null, perPerson: 0, total: 0, parts: { honorarium: 0, perDiem: 0, local: 0, travel: 0, room: 0 } };
  const d = role.days;
  const parts = {
    honorarium: band.dailyRupees * d,
    perDiem: band.perDiemRupees * d,
    local: band.localRupees * d,
    travel: Math.round(TRAVEL_ROUND_TRIP_RUPEES[band.travel] * role.outstationShare),
    room: Math.round(band.roomRupees * d * role.outstationShare),
  };
  const perPerson = parts.honorarium + parts.perDiem + parts.local + parts.travel + parts.room;
  return { band, perPerson, total: perPerson * role.headcount, parts };
}

/**
 * The edition's whole commitment: personnel by department, prize money,
 * medals, trophies, certificates and accreditation, and a contingency.
 */
export function editionBudget(
  plan: PersonnelPlan,
  input: { prizeApprovedPaise: number; prizeProposedPaise: number; categories: Array<{ discipline: string; teamSize?: number | null }>; projectedAthletes: number; trophies: number },
) {
  const departments = Object.entries(DEPARTMENTS).map(([key, label]) => {
    const roles = plan.roles.filter((r) => r.department === key);
    return {
      key, label,
      headcount: roles.reduce((n, r) => n + r.headcount, 0),
      rupees: roles.reduce((n, r) => n + roleCost(plan, r).total, 0),
      approvedRupees: roles.filter((r) => r.status === 'approved' && plan.bands.find((b) => b.key === r.band)?.status === 'approved').reduce((n, r) => n + roleCost(plan, r).total, 0),
    };
  }).filter((d) => d.headcount > 0);
  const team = input.categories.filter((c) => c.discipline === 'team_kata' || c.discipline === 'team_kumite');
  const individual = input.categories.length - team.length;
  const medals = individual * 4 + team.reduce((n, c) => n + 4 * Math.max(1, Number(c.teamSize) || 3), 0);
  const staff = plan.roles.reduce((n, r) => n + r.headcount, 0);
  const materials = {
    medals, medalsRupees: medals * plan.materials.medalRupees,
    trophies: input.trophies, trophiesRupees: input.trophies * plan.materials.trophyRupees,
    certificates: input.projectedAthletes + medals, certificatesRupees: (input.projectedAthletes + medals) * plan.materials.certificateRupees,
    accreditation: input.projectedAthletes + staff, accreditationRupees: (input.projectedAthletes + staff) * plan.materials.accreditationRupees,
  };
  const personnelRupees = departments.reduce((n, d) => n + d.rupees, 0);
  const materialsRupees = materials.medalsRupees + materials.trophiesRupees + materials.certificatesRupees + materials.accreditationRupees;
  const prizeRupees = Math.round((input.prizeApprovedPaise + input.prizeProposedPaise) / 100);
  const base = personnelRupees + materialsRupees + prizeRupees;
  const contingencyRupees = Math.round((base * plan.contingencyPercent) / 100);
  return {
    departments, personnelRupees, staff, materials, materialsRupees,
    prizeRupees, prizeApprovedRupees: Math.round(input.prizeApprovedPaise / 100),
    contingencyRupees, totalRupees: base + contingencyRupees,
    approvedPersonnelRupees: departments.reduce((n, d) => n + d.approvedRupees, 0),
  };
}

async function loadEvent(db: DB, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new PersonnelError('unknown_event', 'Unknown competition.');
  return event;
}
async function requirePlan(db: DB, event: any) {
  const plan = parsePersonnelPlan(event.personnelPlan);
  if (!plan) throw new PersonnelError('no_plan', 'This competition has no personnel plan yet.');
  return plan;
}
async function save(db: DB, ctx: AuditContext, event: any, plan: PersonnelPlan, audit: Record<string, unknown>, now: Date) {
  const next = { ...plan, updatedAt: now.toISOString(), updatedBy: who(ctx) };
  await db.update(s.competitionEvents).set({ personnelPlan: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: { personnelPlan: audit } as any });
  return next;
}

/** Generate the plan for an edition. Refuses to overwrite one that exists. */
export async function loadPersonnelPlan(db: DB, ctx: AuditContext, eventId: number, input: { tatamis?: number } = {}, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  if (parsePersonnelPlan(event.personnelPlan)) throw new PersonnelError('plan_exists', 'This edition already has a personnel plan; change it rather than generating it again.');
  let tatamis = input.tatamis ?? 0;
  if (!tatamis) {
    try { tatamis = (await db.select({ id: s.tatamis.id }).from(s.tatamis).where(eq(s.tatamis.eventId, event.id))).length; } catch { tatamis = 0; }
  }
  const plan = defaultPersonnelPlan({ tatamis: Math.min(12, Math.max(1, tatamis || 4)), days: editionDays(event) }, now);
  return save(db, ctx, event, plan, { generated: plan.roles.length, tatamis: plan.params.tatamis, days: plan.params.days }, now);
}

const MAY_APPROVE = (ctx: AuditContext) => canAnywhere(ctx.principal, 'finance:write');

/** Change a role. A change by someone without finance authority returns it to proposed. */
export async function updateRole(
  db: DB, ctx: AuditContext,
  input: { eventId: number; key: string; changes: Partial<Pick<PlanRole, 'title' | 'band' | 'headcount' | 'days' | 'outstationShare' | 'perAssignmentRupees' | 'qualification' | 'documents' | 'appointment' | 'responsibilities' | 'reportsTo' | 'department'>> },
  now: Date = new Date(),
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const plan = await requirePlan(db, event);
  const role = plan.roles.find((r) => r.key === input.key);
  if (!role) throw new PersonnelError('unknown_role', 'That role is not in the plan.');
  const c = input.changes;
  const next: PlanRole = { ...role };
  if (c.title !== undefined) { if (!String(c.title).trim()) throw new PersonnelError('title_required', 'A role needs a title.'); next.title = String(c.title).trim().slice(0, 120); }
  if (c.band !== undefined) { if (!plan.bands.some((b) => b.key === c.band)) throw new PersonnelError('unknown_band', 'Choose one of the compensation bands.'); next.band = c.band; }
  if (c.department !== undefined) { if (!(c.department in DEPARTMENTS)) throw new PersonnelError('unknown_department', 'Choose a department.'); next.department = c.department; }
  if (c.headcount !== undefined) { if (!Number.isInteger(c.headcount) || c.headcount < 0 || c.headcount > 2000) throw new PersonnelError('bad_headcount', 'Headcount is a whole number.'); next.headcount = c.headcount; }
  if (c.days !== undefined) { if (!Number.isInteger(c.days) || c.days < 0 || c.days > 60) throw new PersonnelError('bad_days', 'Days is a whole number.'); next.days = c.days; }
  if (c.outstationShare !== undefined) { if (!(c.outstationShare >= 0 && c.outstationShare <= 1)) throw new PersonnelError('bad_share', 'The share travelling from outside is between 0 and 100%.'); next.outstationShare = c.outstationShare; }
  if (c.perAssignmentRupees !== undefined) { if (!Number.isInteger(c.perAssignmentRupees) || c.perAssignmentRupees < 0) throw new PersonnelError('bad_amount', 'Give the amount in whole rupees.'); next.perAssignmentRupees = c.perAssignmentRupees; }
  for (const k of ['qualification', 'documents', 'appointment', 'responsibilities', 'reportsTo'] as const) {
    if (c[k] !== undefined) next[k] = String(c[k]).trim().slice(0, 600);
  }
  const money = c.band !== undefined || c.headcount !== undefined || c.days !== undefined || c.outstationShare !== undefined || c.perAssignmentRupees !== undefined;
  if (money && !MAY_APPROVE(ctx)) next.status = 'proposed';
  const plan2 = { ...plan, roles: plan.roles.map((r) => (r.key === role.key ? next : r)) };
  return save(db, ctx, event, plan2, { role: role.key, changes: c, status: next.status }, now);
}

/** Add a role the generated plan does not have. */
export async function addRole(db: DB, ctx: AuditContext, input: { eventId: number; title: string; department: string; band: string; headcount: number; qualification: string; responsibilities: string }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const plan = await requirePlan(db, event);
  const title = String(input.title ?? '').trim();
  if (!title) throw new PersonnelError('title_required', 'A role needs a title.');
  if (!(input.department in DEPARTMENTS)) throw new PersonnelError('unknown_department', 'Choose a department.');
  if (!plan.bands.some((b) => b.key === input.band)) throw new PersonnelError('unknown_band', 'Choose one of the compensation bands.');
  if (!Number.isInteger(input.headcount) || input.headcount < 0) throw new PersonnelError('bad_headcount', 'Headcount is a whole number.');
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'role';
  let key = base;
  for (let i = 2; plan.roles.some((r) => r.key === key); i++) key = `${base}-${i}`;
  const role: PlanRole = {
    key, department: input.department, title: title.slice(0, 120), band: input.band, headcount: input.headcount, days: plan.params.days,
    outstationShare: 0, perAssignmentRupees: 0, qualification: String(input.qualification ?? '').trim().slice(0, 600) || 'To be defined by the federation.',
    documents: 'Government photo identity and the MMAKF member ID.', appointment: 'Appointed by the Event Director.',
    responsibilities: String(input.responsibilities ?? '').trim().slice(0, 600) || 'To be defined.', reportsTo: 'Event Director',
    validity: STANDARD_RULES.validity, suspension: STANDARD_RULES.suspension, verification: STANDARD_RULES.verification,
    status: 'proposed', custom: true,
  };
  return save(db, ctx, event, { ...plan, roles: [...plan.roles, role] }, { roleAdded: key }, now);
}

export async function removeRole(db: DB, ctx: AuditContext, input: { eventId: number; key: string }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const plan = await requirePlan(db, event);
  if (!plan.roles.some((r) => r.key === input.key)) throw new PersonnelError('unknown_role', 'That role is not in the plan.');
  return save(db, ctx, event, { ...plan, roles: plan.roles.filter((r) => r.key !== input.key) }, { roleRemoved: input.key }, now);
}

/** Change a band's amounts (finance only); it returns to proposed until approved. */
export async function updateBand(db: DB, ctx: AuditContext, input: { eventId: number; key: string; dailyRupees: number; perDiemRupees: number; localRupees: number; roomRupees: number }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  assertCanAnywhere(ctx.principal, 'finance:write');
  const plan = await requirePlan(db, event);
  const band = plan.bands.find((b) => b.key === input.key);
  if (!band) throw new PersonnelError('unknown_band', 'That band is not in the plan.');
  for (const k of ['dailyRupees', 'perDiemRupees', 'localRupees', 'roomRupees'] as const) {
    if (!Number.isInteger(input[k]) || input[k] < 0 || input[k] > 1_000_000) throw new PersonnelError('bad_amount', 'Give every amount in whole rupees.');
  }
  const next: PlanBand = { ...band, dailyRupees: input.dailyRupees, perDiemRupees: input.perDiemRupees, localRupees: input.localRupees, roomRupees: input.roomRupees, status: 'proposed', decidedBy: null };
  return save(db, ctx, event, { ...plan, bands: plan.bands.map((b) => (b.key === band.key ? next : b)) }, { band: band.key, from: band, to: next }, now);
}

/** Approve the compensation: every band and role, or one of them. Finance's act. */
export async function approveCompensation(db: DB, ctx: AuditContext, input: { eventId: number; band?: string; role?: string }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  assertCanAnywhere(ctx.principal, 'finance:write');
  const plan = await requirePlan(db, event);
  const by = `${who(ctx)} on ${now.toISOString().slice(0, 10)}`;
  const all = !input.band && !input.role;
  const bands = plan.bands.map((b) => (all || b.key === input.band ? { ...b, status: 'approved' as const, decidedBy: by } : b));
  const roles = plan.roles.map((r) => (all || r.key === input.role ? { ...r, status: 'approved' as const, decidedBy: by } : r));
  return save(db, ctx, event, { ...plan, bands, roles }, { approved: all ? 'all' : input.band ?? input.role }, now);
}

/** The people appointed to the edition, what their role entitles them to, and what has been paid. */
export async function appointmentEntitlements(db: DB, eventId: number, plan: PersonnelPlan) {
  const rows = await db.select({
    id: s.eventOfficials.id, personId: s.eventOfficials.personId, role: s.eventOfficials.role, mat: s.eventOfficials.mat,
    name: s.persons.fullName, federationId: s.persons.federationId, licence: s.eventOfficials.licenceSnapshot,
  }).from(s.eventOfficials)
    .innerJoin(s.persons, eq(s.persons.id, s.eventOfficials.personId))
    .where(eq(s.eventOfficials.eventId, eventId));
  return (rows as any[]).map((r) => {
    const role = plan.roles.find((x) => x.key === (APPOINTMENT_ROLE[r.role] ?? r.role)) ?? null;
    const band = role ? plan.bands.find((b) => b.key === role.band) ?? null : null;
    const entitlement = role && band ? (band.dailyRupees + band.perDiemRupees + band.localRupees) * role.days : 0;
    const paid = plan.payments.filter((p) => p.appointmentId === r.id);
    return {
      appointmentId: r.id, personId: r.personId, name: r.name, federationId: r.federationId, role: r.role, mat: r.mat,
      planRole: role?.title ?? null, band: band?.label ?? null, approved: role?.status === 'approved' && band?.status === 'approved',
      entitlementRupees: entitlement, paidRupees: paid.reduce((n, p) => n + p.amountRupees, 0), payments: paid,
      licenceVerified: Boolean(r.licence),
    };
  });
}

/** Record a payment to an appointed person, with its reference. Finance's act; approved compensation only. */
export async function recordPersonnelPayment(db: DB, ctx: AuditContext, input: { eventId: number; appointmentId: number; amountRupees: number; reference: string }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCanAnywhere(ctx.principal, 'finance:write');
  const plan = await requirePlan(db, event);
  const [appt] = await db.select().from(s.eventOfficials).where(eq(s.eventOfficials.id, input.appointmentId)).limit(1);
  if (!appt || appt.eventId !== event.id) throw new PersonnelError('unknown_appointment', 'That appointment is not for this edition.');
  const ent = (await appointmentEntitlements(db, event.id, plan)).find((e) => e.appointmentId === appt.id);
  if (!ent?.approved) throw new PersonnelError('not_approved', 'This role’s compensation is not approved yet; approve it before paying.');
  if (!Number.isInteger(input.amountRupees) || input.amountRupees <= 0) throw new PersonnelError('bad_amount', 'Give the amount paid in whole rupees.');
  if (ent.paidRupees + input.amountRupees > ent.entitlementRupees) throw new PersonnelError('over_entitlement', `That would pay more than the ₹${ent.entitlementRupees.toLocaleString('en-IN')} the role entitles; travel and rooms are settled as expense claims.`);
  const reference = String(input.reference ?? '').trim().slice(0, 120);
  if (!reference) throw new PersonnelError('reference_required', 'Give the payment reference (the bank transfer number).');
  const payment: PersonnelPayment = { appointmentId: appt.id, personId: appt.personId, amountRupees: input.amountRupees, reference, by: who(ctx), at: now.toISOString() };
  return save(db, ctx, event, { ...plan, payments: [...plan.payments, payment] }, { payment: { appointmentId: appt.id, amountRupees: input.amountRupees, reference } }, now);
}

