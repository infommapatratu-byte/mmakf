// Deadline-based registration pricing for a competition edition.
//
// An edition's price list (competition_events.registration_pricing, drizzle/
// 0098) is a set of consecutive price PERIODS — early bird, standard, final,
// then the late period that needs the federation's approval — and a catalogue
// of FEES, each in US dollars per period (or one flat amount), with what it
// covers, who may pay it, its refund and tax terms, and its status:
//
//   approved         charged: written to the fee register (fee_schedule) as one
//                    dated row per period, so the checkout prices it from the
//                    row in force on the day, exactly as it prices every fee;
//   proposed         in the matrix and the projected revenue, never charged;
//   exempt           approved at no charge;
//   proposed_exempt  proposed at no charge.
//
// The fee register is the ONLY thing the checkout reads. This module keeps the
// register's rows for an edition in step with its price list, so a change of
// period is a change of row at midnight IST — nothing has to run for the price
// to move, and an order raised before midnight expires at midnight
// (src/db/orders.ts). The amount, the period and the rate are on the order
// line's description, so the receipt says which price was paid.
//
// Normal registration closes at the end of the last ordinary period. During a
// late period an entry is a LATE APPLICATION: held until the federation accepts
// it, and payable only then. After the late period nothing is accepted, unless
// an administrator has granted an exception for that delegation or person.

import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, assertCanAnywhere } from '@/lib/rbac';

type DB = any;

export class PricingError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
  }
}
export const isPricingError = (e: unknown): e is PricingError => (e as any)?.name === 'PricingError';

export type FeeGroup = 'athletes' | 'teams' | 'delegations' | 'personnel' | 'officials' | 'accreditation' | 'services';
export type FeeBasis = 'individual_entry' | 'team_entry' | 'delegation' | 'member' | 'request';
export type PlanFeeStatus = 'approved' | 'proposed' | 'exempt' | 'proposed_exempt';

export const FEE_GROUPS: Record<FeeGroup, string> = {
  athletes: 'Athletes', teams: 'Teams', delegations: 'Delegations, academies and states',
  personnel: 'Coaches, managers and delegation staff', officials: 'Referees, judges and technical officials',
  accreditation: 'Media, guests and volunteers', services: 'Amendments, substitutions and other services',
};
export const FEE_STATUS_LABEL: Record<PlanFeeStatus, string> = {
  approved: 'In force', proposed: 'Proposed — awaiting approval', exempt: 'No fee (approved)', proposed_exempt: 'No fee — awaiting approval',
};

export interface PricePeriod { key: string; label: string; endsOn: string; late?: boolean }

export interface PlanFee {
  code: string;
  label: string;
  group: FeeGroup;
  basis: FeeBasis;
  unit: string;
  teamSize?: number | null;
  roles?: string[];
  organisationKinds?: string[];
  tiered: boolean;
  /** Cents. Tiered: one per period, in period order. Flat: one amount. */
  usdCents: number[];
  status: PlanFeeStatus;
  decidedBy?: string | null;
  decidedOn?: string | null;
  covers: string;
  eligibility: string;
  includes: string;
  extras: string;
  deadline: string;
  refund: string;
  lateFee: string;
  discounts: string;
  taxes: string;
  /** online: paid through the registration pages. office: raised by the federation office. */
  collection: 'online' | 'office';
  projectedQty: number;
}

export interface PricingException {
  id: string;
  scope: 'delegation' | 'person';
  refId: number;
  refLabel: string;
  /** The end of the IST day the exception runs to, as an ISO instant. */
  until: string;
  reason: string;
  grantedBy: string;
  grantedAt: string;
  revokedAt?: string | null;
  revokedBy?: string | null;
}

export interface PricingPlan {
  version: 1;
  baseCurrency: 'USD';
  rate: { rupeesPerUsd4: number; source: string; asOf: string; roundToRupees: number };
  periods: PricePeriod[];
  fees: PlanFee[];
  rules: string[];
  refundPolicy: string;
  lateNotice: string;
  exceptions: PricingException[];
  authority: string;
  updatedAt: string;
  updatedBy: string;
}

// ─── Dates ──────────────────────────────────────────────────────────────────

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The federation's calendar day (IST), as src/db/orders.ts federationToday(). */
export function istDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export const endOfIstDay = (day: string) => new Date(`${day}T23:59:59.999+05:30`);
const shiftDay = (day: string, by: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

export function parsePlan(v: unknown): PricingPlan | null {
  const p = v as PricingPlan | null;
  return p && typeof p === 'object' && p.version === 1 && Array.isArray(p.periods) && Array.isArray(p.fees) && p.rate ? p : null;
}

export interface PeriodWindow extends PricePeriod { index: number; startsOn: string | null }

/** Each period with the day it starts: the day after the one before it ends. */
export function periodWindows(plan: PricingPlan): PeriodWindow[] {
  return plan.periods.map((p, index) => ({ ...p, index, startsOn: index === 0 ? null : shiftDay(plan.periods[index - 1].endsOn, 1) }));
}

/** When normal registration closes, and when the late period does. */
export function registrationCloses(plan: PricingPlan) {
  const normal = [...plan.periods].reverse().find((p) => !p.late);
  const late = [...plan.periods].reverse().find((p) => p.late) ?? null;
  const normalOn = normal ? normal.endsOn : plan.periods[0].endsOn;
  return { normalOn, lateOn: late?.endsOn ?? null, normalAt: endOfIstDay(normalOn), lateAt: late ? endOfIstDay(late.endsOn) : null };
}

export type Phase = 'open' | 'late' | 'closed';

/** The period in force at an instant, and whether registration is open, late or closed. */
export function phaseAt(plan: PricingPlan, now: Date = new Date()): { phase: Phase; window: PeriodWindow | null; next: PeriodWindow | null } {
  const day = istDay(now);
  const windows = periodWindows(plan);
  const i = windows.findIndex((w) => day <= w.endsOn && (!w.startsOn || day >= w.startsOn));
  if (i < 0) return { phase: 'closed', window: null, next: null };
  return { phase: windows[i].late ? 'late' : 'open', window: windows[i], next: windows[i + 1] ?? null };
}

// ─── Money ──────────────────────────────────────────────────────────────────

/** Rupees, in paise, for an amount in US cents at the edition's rate, rounded half-up to its step. */
export function inrPaiseFor(plan: PricingPlan, usdCents: number): number {
  const step = Math.max(1, plan.rate.roundToRupees || 1) * 100;     // paise
  // paise = cents × (rupees per dollar); the rate is held × 10,000.
  const exact = usdCents * plan.rate.rupeesPerUsd4;                  // paise × 10,000
  return Math.floor((exact + (step * 10000) / 2) / (step * 10000)) * step;
}

export const usdText = (cents: number) => `US$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const rateText = (plan: PricingPlan) => `₹${(plan.rate.rupeesPerUsd4 / 10000).toLocaleString('en-IN', { maximumFractionDigits: 4 })} per US$`;
export const rateFromText = (v: unknown): number | null => {
  const t = String(v ?? '').replace(/[₹,\s]/g, '');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 10000 + Number(frac.padEnd(4, '0'));
};
export const centsFromText = (v: unknown): number | null => {
  const t = String(v ?? '').replace(/[$,\sUS]/gi, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
};

/** A fee's amount in a period, in cents. */
export function feeCentsAt(fee: PlanFee, index: number): number {
  return fee.tiered ? (fee.usdCents[index] ?? fee.usdCents[fee.usdCents.length - 1] ?? 0) : (fee.usdCents[0] ?? 0);
}

// ─── Validation ─────────────────────────────────────────────────────────────

const CODE = /^[a-z0-9][a-z0-9.\-]{2,79}$/;
export const MIN_INDIVIDUAL_CENTS = 5000;

export function validatePlan(plan: PricingPlan): void {
  const bad = (code: string, msg: string) => { throw new PricingError(code, msg); };
  if (!plan || plan.version !== 1) bad('bad_plan', 'This is not a price list.');
  const { rate } = plan;
  if (!Number.isInteger(rate?.rupeesPerUsd4) || rate.rupeesPerUsd4 < 10 * 10000 || rate.rupeesPerUsd4 > 500 * 10000) bad('bad_rate', 'Give the conversion rate in rupees per US dollar, for example 93.765.');
  if (!String(rate.source ?? '').trim()) bad('rate_source_required', 'Say where the conversion rate comes from, for example the FBIL reference rate of a given day.');
  if (![1, 10, 50, 100].includes(rate.roundToRupees)) bad('bad_rounding', 'Rupee amounts are rounded to ₹1, ₹10, ₹50 or ₹100.');

  const periods = plan.periods ?? [];
  if (!periods.length || periods.length > 12) bad('bad_periods', 'A price list has between one and twelve price periods.');
  const keys = new Set<string>();
  let seenLate = false;
  let prev = '';
  for (const p of periods) {
    if (!String(p.label ?? '').trim()) bad('period_label', 'Every price period needs a name.');
    if (!ISO_DAY.test(String(p.endsOn ?? ''))) bad('period_date', `Give the last day of “${p.label}”.`);
    if (keys.has(p.key)) bad('period_key', 'Two price periods have the same key.');
    keys.add(p.key);
    if (prev && p.endsOn <= prev) bad('period_order', `“${p.label}” must end after the period before it.`);
    if (seenLate && !p.late) bad('late_order', 'Late periods come after every ordinary period.');
    seenLate = seenLate || Boolean(p.late);
    prev = p.endsOn;
  }
  if (periods.every((p) => p.late)) bad('no_ordinary_period', 'At least one period must be ordinary registration, before any late period.');

  const codes = new Set<string>();
  const teamSizes = new Set<number>();
  let individual = 0;
  for (const f of plan.fees ?? []) {
    if (!CODE.test(String(f.code ?? ''))) bad('fee_code', `“${f.label}” needs a fee code of lower-case letters, digits, dots and dashes.`);
    if (codes.has(f.code)) bad('fee_code_twice', `The fee code ${f.code} is used twice.`);
    codes.add(f.code);
    if (!String(f.label ?? '').trim()) bad('fee_label', 'Every fee needs a name.');
    if (!(f.group in FEE_GROUPS)) bad('fee_group', `“${f.label}” is in no known group.`);
    if (!['approved', 'proposed', 'exempt', 'proposed_exempt'].includes(f.status)) bad('fee_status', `“${f.label}” has no valid status.`);
    const amounts = f.usdCents ?? [];
    if (f.tiered ? amounts.length !== periods.length : amounts.length !== 1) {
      bad('fee_amounts', f.tiered ? `“${f.label}” needs one amount for each of the ${periods.length} price periods.` : `“${f.label}” has one amount.`);
    }
    if (amounts.some((c) => !Number.isInteger(c) || c < 0 || c > 10_000_000)) bad('fee_amount', `An amount for “${f.label}” is not a valid dollar figure.`);
    const exempt = f.status === 'exempt' || f.status === 'proposed_exempt';
    if (exempt && amounts.some((c) => c !== 0)) bad('exempt_amount', `“${f.label}” is marked as having no fee, so its amount must be zero.`);
    if (!exempt && amounts.some((c) => c === 0)) bad('zero_fee', `“${f.label}” has a zero amount. A fee is either charged or marked as an exemption.`);
    if (f.tiered) for (let i = 1; i < amounts.length; i++) if (amounts[i] < amounts[i - 1]) bad('price_falls', `“${f.label}” would get cheaper in a later period. Prices rise towards the deadline.`);
    if (f.basis === 'individual_entry') {
      individual++;
      if (amounts.some((c) => c < MIN_INDIVIDUAL_CENTS)) bad('below_minimum', `The individual entry fee is at least ${usdText(MIN_INDIVIDUAL_CENTS)} in every period: the federation's minimum for every participant.`);
    }
    if (f.basis === 'team_entry') {
      const n = Number(f.teamSize);
      if (!Number.isInteger(n) || n < 2) bad('team_size', `“${f.label}” must say how many athletes the team has.`);
      if (teamSizes.has(n)) bad('team_size_twice', `Two team fees are for teams of ${n}.`);
      teamSizes.add(n);
      if (amounts.some((c) => c < MIN_INDIVIDUAL_CENTS * n)) bad('below_minimum', `A team of ${n} pays at least ${usdText(MIN_INDIVIDUAL_CENTS * n)}: ${usdText(MIN_INDIVIDUAL_CENTS)} for each participant.`);
    }
    if (!Number.isInteger(f.projectedQty) || f.projectedQty < 0) bad('projected_qty', `The projected number for “${f.label}” is not a whole number.`);
  }
  if (individual !== 1) bad('individual_fee', 'The price list has exactly one individual entry fee.');
}

// ─── Reading a price list ───────────────────────────────────────────────────

/** The fee a category is entered under, from the edition's price list. */
export function categoryFeeCode(plan: PricingPlan, category: { discipline: string; teamSize?: number | null }): string | null {
  const team = category.discipline === 'team_kata' || category.discipline === 'team_kumite';
  const fee = team
    ? plan.fees.find((f) => f.basis === 'team_entry' && Number(f.teamSize) === Number(category.teamSize))
    : plan.fees.find((f) => f.basis === 'individual_entry');
  return fee?.code ?? null;
}

export interface BoardFee {
  code: string; label: string; unit: string; group: FeeGroup; tiered: boolean; status: PlanFeeStatus;
  covers: string; includes: string; eligibility: string; refund: string; lateFee: string; deadline: string; taxes: string; discounts: string;
  nowCents: number | null; nowPaise: number | null; nextCents: number | null; nextPaise: number | null;
  schedule: Array<{ key: string; label: string; cents: number; paise: number }>;
}

/** What an applicant is shown: the period in force, the next increase, the deadlines and every fee in force. */
export function priceBoard(plan: PricingPlan, now: Date = new Date()) {
  const { phase, window, next } = phaseAt(plan, now);
  const closes = registrationCloses(plan);
  const windows = periodWindows(plan);
  const shown = plan.fees.filter((f) => f.status === 'approved' || f.status === 'exempt');
  const fees: BoardFee[] = shown.map((f) => {
    const nowCents = window ? feeCentsAt(f, window.index) : null;
    const nextCents = next && f.tiered ? feeCentsAt(f, next.index) : null;
    return {
      code: f.code, label: f.label, unit: f.unit, group: f.group, tiered: f.tiered, status: f.status,
      covers: f.covers, includes: f.includes, eligibility: f.eligibility, refund: f.refund, lateFee: f.lateFee,
      deadline: f.deadline, taxes: f.taxes, discounts: f.discounts,
      nowCents, nowPaise: nowCents == null ? null : inrPaiseFor(plan, nowCents),
      nextCents: nextCents != null && nextCents !== nowCents ? nextCents : null,
      nextPaise: nextCents != null && nextCents !== nowCents ? inrPaiseFor(plan, nextCents) : null,
      schedule: windows.map((w) => ({ key: w.key, label: w.label, cents: feeCentsAt(f, w.index), paise: inrPaiseFor(plan, feeCentsAt(f, w.index)) })),
    };
  });
  return {
    phase,
    current: window,
    next,
    windows,
    normalCloseOn: closes.normalOn,
    lateCloseOn: closes.lateOn,
    normalCloseAt: closes.normalAt.toISOString(),
    lateCloseAt: closes.lateAt?.toISOString() ?? null,
    /** The next moment anything changes for an applicant: a price rise or a deadline. */
    nextChangeAt: window ? endOfIstDay(window.endsOn).toISOString() : null,
    rate: `${rateText(plan)} (${plan.rate.source})`,
    fees,
    pendingCount: plan.fees.filter((f) => f.status === 'proposed' || f.status === 'proposed_exempt').length,
    rules: plan.rules,
    refundPolicy: plan.refundPolicy,
    lateNotice: plan.lateNotice,
  };
}
export type PriceBoard = ReturnType<typeof priceBoard>;

/** Projected registration revenue: at today's prices, and the range from the cheapest to the dearest period. */
export function projectedRevenue(plan: PricingPlan, now: Date = new Date()) {
  const { window } = phaseAt(plan, now);
  const at = window?.index ?? plan.periods.length - 1;
  const rows = plan.fees.map((f) => {
    const counted = f.status === 'approved' || f.status === 'proposed';
    const qty = counted ? f.projectedQty : 0;
    const nowC = feeCentsAt(f, at) * qty;
    const minC = Math.min(...(f.tiered ? f.usdCents : [f.usdCents[0] ?? 0])) * qty;
    const maxC = Math.max(...(f.tiered ? f.usdCents : [f.usdCents[0] ?? 0])) * qty;
    return { code: f.code, label: f.label, status: f.status, qty, nowCents: nowC, minCents: minC, maxCents: maxC, nowPaise: inrPaiseFor(plan, feeCentsAt(f, at)) * qty };
  });
  const sum = (k: 'nowCents' | 'minCents' | 'maxCents' | 'nowPaise', which?: PlanFeeStatus) => rows.filter((r) => !which || r.status === which).reduce((n, r) => n + r[k], 0);
  return {
    rows,
    atPeriod: plan.periods[at]?.label ?? null,
    nowCents: sum('nowCents'), minCents: sum('minCents'), maxCents: sum('maxCents'), nowPaise: sum('nowPaise'),
    approvedNowCents: sum('nowCents', 'approved'), proposedNowCents: sum('nowCents', 'proposed'),
  };
}

export function exceptionFor(plan: PricingPlan | null, who: { delegationId?: number | null; personIds?: number[] }, now: Date = new Date()): PricingException | null {
  if (!plan) return null;
  return (plan.exceptions ?? []).find((x) => !x.revokedAt && new Date(x.until).getTime() >= now.getTime() && (
    (x.scope === 'delegation' && who.delegationId != null && x.refId === who.delegationId)
    || (x.scope === 'person' && (who.personIds ?? []).includes(x.refId))
  )) ?? null;
}

// ─── Writing a price list ───────────────────────────────────────────────────

const eventScope = (event: any) => ({ stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId });

async function loadEvent(db: DB, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new PricingError('unknown_event', 'Unknown competition.');
  return event;
}

interface DesiredRow { effectiveFrom: string; effectiveTo: string | null; amountPaise: number; label: string; notes: string }

function desiredRows(plan: PricingPlan, fee: PlanFee, today: string): DesiredRow[] {
  if (fee.status !== 'approved') return [];
  // Shown on the public fee schedule: the dollar figure and the rate, nothing internal.
  const note = (cents: number) => `${usdText(cents)}, charged in rupees at ${rateText(plan)} (${plan.rate.source}), rounded to ₹${plan.rate.roundToRupees}.`;
  if (!fee.tiered) {
    const c = fee.usdCents[0];
    return [{ effectiveFrom: today, effectiveTo: null, amountPaise: inrPaiseFor(plan, c), label: `${fee.label} (${usdText(c)})`, notes: note(c) }];
  }
  // The last period's price stays in force after it ends: a late application
  // accepted after the deadline, or an entry let in by an exception, is paid
  // at it. Nobody can buy it without an entry the engine accepted.
  const windows = periodWindows(plan);
  const last = windows.length - 1;
  return windows
    .filter((w) => w.endsOn >= today || w.index === last)
    .map((w) => {
      const c = feeCentsAt(fee, w.index);
      return {
        effectiveFrom: !w.startsOn || w.startsOn < today ? today : w.startsOn,
        effectiveTo: w.index === last ? null : w.endsOn,
        amountPaise: inrPaiseFor(plan, c),
        label: `${fee.label} — ${w.label}${w.late ? ', subject to approval' : ''} (${usdText(c)})`,
        notes: note(c),
      };
    });
}

/**
 * Keep the fee register's rows for the price list's fees in step with it.
 * Unchanged rows are left alone; a changed price retires the old row (it
 * stays as history) and enters the new one. Never touches a code the price
 * list does not name.
 */
export async function syncFeeRegister(db: DB, ctx: AuditContext, plan: PricingPlan, now: Date = new Date()) {
  const today = istDay(now);
  const yesterday = shiftDay(today, -1);
  let entered = 0;
  let retired = 0;
  for (const fee of plan.fees) {
    const desired = desiredRows(plan, fee, today);
    const rows = await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, fee.code));
    const live = rows.filter((r: any) => r.active && (!r.effectiveTo || String(r.effectiveTo) >= today));
    const kept = new Set<number>();
    const missing: DesiredRow[] = [];
    for (const d of desired) {
      const m = live.find((r: any) => !kept.has(r.id)
        && Number(r.amountPaise) === d.amountPaise && r.label === d.label
        && String(r.effectiveTo ?? '') === String(d.effectiveTo ?? '')
        && (String(r.effectiveFrom) === d.effectiveFrom || (d.effectiveFrom === today && String(r.effectiveFrom) <= today)));
      if (m) kept.add(m.id); else missing.push(d);
    }
    for (const r of live.filter((x: any) => !kept.has(x.id))) {
      const future = String(r.effectiveFrom) > today;
      await db.update(s.feeSchedule).set({ effectiveTo: yesterday, ...(future ? { active: false } : {}) }).where(eq(s.feeSchedule.id, r.id));
      await writeAudit(db, ctx, {
        entityType: 'fee_schedule', entityId: r.id, action: 'revoke',
        oldValue: { effectiveTo: r.effectiveTo, amountPaise: Number(r.amountPaise) }, newValue: { effectiveTo: yesterday, replacedByPriceList: true },
      });
      retired++;
    }
    for (const d of missing) {
      const [row] = await db.insert(s.feeSchedule).values({
        code: fee.code, label: d.label, kind: fee.basis === 'individual_entry' || fee.basis === 'team_entry' ? 'event_entry' : 'other',
        amountPaise: d.amountPaise, effectiveFrom: d.effectiveFrom, effectiveTo: d.effectiveTo,
        approvedBy: fee.decidedBy || plan.authority, notes: d.notes, active: true,
      }).returning();
      await writeAudit(db, ctx, {
        entityType: 'fee_schedule', entityId: row.id, action: 'create',
        newValue: { code: fee.code, amountPaise: d.amountPaise, effectiveFrom: d.effectiveFrom, effectiveTo: d.effectiveTo, label: d.label },
      });
      entered++;
    }
  }
  return { entered, retired };
}

/**
 * Save an edition's price list and put it into effect: the fee register rows,
 * the registration closing time (the end of the late period, or of normal
 * registration when there is none), and each category's fee. In the caller's
 * transaction when given one.
 */
export async function savePricingPlan(db: DB, ctx: AuditContext, eventId: number, plan: PricingPlan, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  assertCanAnywhere(ctx.principal, 'feeframework:publish');
  validatePlan(plan);
  const others = await db.select({ id: s.competitionEvents.id, pricing: s.competitionEvents.registrationPricing }).from(s.competitionEvents);
  for (const o of others as any[]) {
    if (o.id === event.id) continue;
    const theirs = parsePlan(o.pricing);
    const clash = theirs?.fees.find((f) => plan.fees.some((g) => g.code === f.code));
    if (clash) throw new PricingError('code_in_use', `The fee code ${clash.code} belongs to another competition's price list.`);
  }
  const categories = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id));
  for (const c of categories as any[]) {
    const code = categoryFeeCode(plan, c);
    if (!code) throw new PricingError('category_without_fee', `${c.label} has no fee in the price list (a team of ${c.teamSize ?? '?'}). Add a team fee for that size.`);
  }
  const stamped: PricingPlan = { ...plan, updatedAt: now.toISOString(), updatedBy: String((ctx.principal as any)?.label ?? 'administrator') };
  const work = async (tx: DB) => {
    const synced = await syncFeeRegister(tx, ctx, stamped, now);
    const closes = registrationCloses(stamped);
    await tx.update(s.competitionEvents).set({
      registrationPricing: stamped as any,
      registrationClosesAt: closes.lateAt ?? closes.normalAt,
      updatedAt: now,
    }).where(eq(s.competitionEvents.id, event.id));
    let recoded = 0;
    for (const c of categories as any[]) {
      const code = categoryFeeCode(stamped, c);
      if (code && code !== c.feeCode) {
        await tx.update(s.eventCategories).set({ feeCode: code }).where(eq(s.eventCategories.id, c.id));
        recoded++;
      }
    }
    await writeAudit(tx, ctx, {
      entityType: 'competition_event', entityId: event.id, action: 'update',
      oldValue: { registrationClosesAt: event.registrationClosesAt, pricing: Boolean(event.registrationPricing) },
      newValue: { registrationClosesAt: (closes.lateAt ?? closes.normalAt).toISOString(), periods: stamped.periods.map((p) => `${p.label} to ${p.endsOn}`), fees: stamped.fees.map((f) => `${f.code}:${f.status}:${f.usdCents.join('/')}`) },
    });
    return { ...synced, recoded };
  };
  // Inside a caller's transaction this is a savepoint: all of it, or none.
  return db.transaction(work);
}

/** The edition's price list as stored, or null. */
export async function editionPricing(db: DB, eventId: number): Promise<PricingPlan | null> {
  const [row] = await db.select({ p: s.competitionEvents.registrationPricing }).from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  return parsePlan(row?.p);
}

async function requirePlan(db: DB, event: any): Promise<PricingPlan> {
  const plan = parsePlan(event.registrationPricing);
  if (!plan) throw new PricingError('no_price_list', 'This competition has no price list yet.');
  return plan;
}

/** Approve, exempt, or send back to proposed one fee of the price list. Approving puts it on sale. */
export async function setFeeStatus(db: DB, ctx: AuditContext, eventId: number, code: string, status: PlanFeeStatus, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  const plan = await requirePlan(db, event);
  const fee = plan.fees.find((f) => f.code === code);
  if (!fee) throw new PricingError('unknown_fee', 'That fee is not in this price list.');
  const by = String((ctx.principal as any)?.label ?? 'administrator');
  const decided = status === 'approved' || status === 'exempt';
  const usdCents = status === 'exempt' || status === 'proposed_exempt' ? fee.usdCents.map(() => 0) : fee.usdCents;
  if ((status === 'approved' || status === 'proposed') && usdCents.some((c) => c === 0)) {
    throw new PricingError('needs_amount', `Give “${fee.label}” an amount before it can be ${status === 'approved' ? 'approved' : 'proposed'} as a charge.`);
  }
  const next: PricingPlan = {
    ...plan,
    fees: plan.fees.map((f) => (f.code === code ? { ...f, status, usdCents, decidedBy: decided ? `${by} on ${istDay(now)}` : null, decidedOn: decided ? istDay(now) : null } : f)),
  };
  return savePricingPlan(db, ctx, eventId, next, now);
}

/** Approve every proposed fee (and proposed exemption) in one act. */
export async function approveAllProposed(db: DB, ctx: AuditContext, eventId: number, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  const plan = await requirePlan(db, event);
  const by = `${String((ctx.principal as any)?.label ?? 'administrator')} on ${istDay(now)}`;
  let approved = 0;
  const next: PricingPlan = {
    ...plan,
    fees: plan.fees.map((f) => {
      if (f.status === 'proposed') { approved++; return { ...f, status: 'approved', decidedBy: by, decidedOn: istDay(now) }; }
      if (f.status === 'proposed_exempt') { approved++; return { ...f, status: 'exempt', decidedBy: by, decidedOn: istDay(now) }; }
      return f;
    }),
  };
  const r = await savePricingPlan(db, ctx, eventId, next, now);
  return { ...r, approved };
}

// ─── Late applications and exceptions ───────────────────────────────────────

export interface LateReview {
  status: 'pending' | 'approved' | 'refused';
  requestedAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  note?: string | null;
  exceptionId?: string | null;
}

/**
 * What enterEvent() needs to know about a price list at the moment of entry:
 * whether the entry is refused (closed, no exception), a late application, or
 * ordinary. Pure.
 */
export function entryWindow(plan: PricingPlan | null, who: { delegationId?: number | null; personIds?: number[] }, now: Date = new Date()):
  { refuse: string | null; late: LateReview | null; exception: PricingException | null } {
  if (!plan) return { refuse: null, late: null, exception: null };
  const { phase } = phaseAt(plan, now);
  const exception = exceptionFor(plan, who, now);
  if (phase === 'open') return { refuse: null, late: null, exception: null };
  if (phase === 'closed' && !exception) {
    const closes = registrationCloses(plan);
    return { refuse: `Registration closed on ${closes.lateOn ?? closes.normalOn}. A later entry needs an exception granted by the federation.`, late: null, exception: null };
  }
  // Late, or closed with an exception: an exception is the federation's acceptance in advance.
  const late: LateReview = exception
    ? { status: 'approved', requestedAt: now.toISOString(), decidedAt: now.toISOString(), decidedBy: exception.grantedBy, note: `Exception: ${exception.reason}`, exceptionId: exception.id }
    : { status: 'pending', requestedAt: now.toISOString() };
  return { refuse: null, late, exception };
}

export async function lateApplications(db: DB, eventId: number) {
  const rows = await db.select({
    id: s.eventEntries.id, entryNo: s.eventEntries.entryNo, status: s.eventEntries.status, lateReview: s.eventEntries.lateReview,
    createdAt: s.eventEntries.createdAt, categoryLabel: s.eventCategories.label, categoryId: s.eventCategories.id,
    maxEntries: s.eventCategories.maxEntries, personName: s.persons.fullName, federationId: s.persons.federationId,
    delegationId: s.eventEntries.delegationId,
  }).from(s.eventEntries)
    .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
    .leftJoin(s.persons, eq(s.persons.id, s.eventEntries.personId))
    .where(and(eq(s.eventEntries.eventId, eventId), sql`${s.eventEntries.lateReview} is not null`));
  return (rows as any[]).sort((a, b) => a.id - b.id);
}

/** Accept or refuse a late application. Refusing it ends the entry; accepting it makes it payable. */
export async function decideLateEntry(db: DB, ctx: AuditContext, input: { entryId: number; decision: 'approve' | 'refuse'; note?: string | null }, now: Date = new Date()) {
  const [entry] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, input.entryId)).limit(1);
  if (!entry) throw new PricingError('unknown_entry', 'That entry is not on the register.');
  const event = await loadEvent(db, entry.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const review = entry.lateReview as LateReview | null;
  if (!review || review.status !== 'pending') throw new PricingError('not_pending', `Entry ${entry.entryNo} is not a late application awaiting a decision.`);
  const note = String(input.note ?? '').trim().slice(0, 300) || null;
  if (input.decision === 'refuse' && !note) throw new PricingError('reason_required', 'Say why the late application is not accepted; the applicant is told.');
  const next: LateReview = { ...review, status: input.decision === 'approve' ? 'approved' : 'refused', decidedAt: now.toISOString(), decidedBy: String((ctx.principal as any)?.label ?? 'administrator'), note };
  await db.update(s.eventEntries).set({
    lateReview: next as any,
    ...(input.decision === 'refuse' ? { status: 'ineligible', ineligibleReason: `Late application not accepted: ${note}` } : {}),
    updatedAt: now,
  }).where(eq(s.eventEntries.id, entry.id));
  await writeAudit(db, ctx, { entityType: 'event_entry', entityId: entry.id, action: 'update', oldValue: { lateReview: review.status, status: entry.status }, newValue: { lateReview: next.status, note } });
  return next;
}

/** Let a delegation or a person enter after the deadline, until a given day. */
export async function grantPricingException(
  db: DB, ctx: AuditContext,
  input: { eventId: number; scope: 'delegation' | 'person'; refId: number; untilDay: string; reason: string },
  now: Date = new Date(),
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const plan = await requirePlan(db, event);
  const reason = String(input.reason ?? '').trim();
  if (!reason) throw new PricingError('reason_required', 'Say why the exception is granted; it is on the record.');
  if (!ISO_DAY.test(String(input.untilDay ?? '')) || input.untilDay < istDay(now)) throw new PricingError('bad_until', 'Give the last day the exception runs to: today or later.');
  let refLabel = '';
  if (input.scope === 'delegation') {
    const [d] = await db.select().from(s.delegations).where(and(eq(s.delegations.id, input.refId), eq(s.delegations.eventId, event.id))).limit(1);
    if (!d) throw new PricingError('unknown_delegation', 'That delegation is not registered for this competition.');
    refLabel = `${d.name} (${d.code})`;
  } else {
    const [p] = await db.select({ name: s.persons.fullName, federationId: s.persons.federationId }).from(s.persons).where(eq(s.persons.id, input.refId)).limit(1);
    if (!p) throw new PricingError('unknown_person', 'That person is not on the register.');
    refLabel = `${p.name}${p.federationId ? ` (${p.federationId})` : ''}`;
  }
  const x: PricingException = {
    id: randomUUID().slice(0, 8), scope: input.scope, refId: input.refId, refLabel,
    until: endOfIstDay(input.untilDay).toISOString(), reason: reason.slice(0, 300),
    grantedBy: String((ctx.principal as any)?.label ?? 'administrator'), grantedAt: now.toISOString(),
  };
  const next = { ...plan, exceptions: [...(plan.exceptions ?? []), x] };
  // The engine's closing time is left alone: enterEvent() lets an entry covered
  // by an exception past it, and the public pages keep saying "closed".
  await db.update(s.competitionEvents).set({ registrationPricing: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: { pricingException: x } });
  return x;
}

export async function revokePricingException(db: DB, ctx: AuditContext, input: { eventId: number; id: string }, now: Date = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const plan = await requirePlan(db, event);
  const x = (plan.exceptions ?? []).find((e) => e.id === input.id && !e.revokedAt);
  if (!x) throw new PricingError('unknown_exception', 'That exception is not in force.');
  const next = { ...plan, exceptions: plan.exceptions.map((e) => (e.id === x.id ? { ...e, revokedAt: now.toISOString(), revokedBy: String((ctx.principal as any)?.label ?? 'administrator') } : e)) };
  await db.update(s.competitionEvents).set({ registrationPricing: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: { pricingExceptionRevoked: x.id } });
}

/** Set the most entries a category takes, for every category of a kind or for one. Null removes the limit. */
export async function setCapacity(db: DB, ctx: AuditContext, input: { eventId: number; which: 'individual' | 'team' | 'all' | number; maxEntries: number | null }) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  if (input.maxEntries != null && (!Number.isInteger(input.maxEntries) || input.maxEntries < 1 || input.maxEntries > 1024)) {
    throw new PricingError('bad_capacity', 'A category takes between 1 and 1,024 entries, or has no limit.');
  }
  const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id));
  const team = (c: any) => c.discipline === 'team_kata' || c.discipline === 'team_kumite';
  const target = (cats as any[]).filter((c) => (typeof input.which === 'number' ? c.id === input.which : input.which === 'all' || (input.which === 'team') === team(c)));
  if (!target.length) throw new PricingError('no_categories', 'No category matches.');
  await db.update(s.eventCategories).set({ maxEntries: input.maxEntries }).where(inArray(s.eventCategories.id, target.map((c) => c.id)));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: { capacity: input.maxEntries, categories: target.length } });
  return target.length;
}
