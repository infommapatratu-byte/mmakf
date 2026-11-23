// Deadline-based registration pricing (src/db/registration-pricing.ts), the
// NKL 2027 price list (src/data/nkl-2027-pricing.ts), the awards catalogue and
// its liability and payouts (src/db/edition-awards.ts), and the personnel plan
// (src/db/personnel-plan.ts).
//
// The owner, 23 November 2026: "The minimum individual participation/
// application fee is USD $50 for EVERY participant" … "Final Registration
// Deadline: 1 February 2027" … "Late registration/extended consideration
// deadline: 20 February 2027, subject to availability and administrator
// approval" … "I approve the NKL 2027 awards and prize structure."

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, and } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { setupEdition } from '../src/db/edition-setup';
import { enterEvent } from '../src/db/competition';
import {
  validatePlan, phaseAt, periodWindows, registrationCloses, inrPaiseFor, priceBoard, projectedRevenue, istDay,
  savePricingPlan, setFeeStatus, approveAllProposed, decideLateEntry, grantPricingException, setCapacity,
  categoryFeeCode, entryWindow, PricingError, type PricingPlan,
} from '../src/db/registration-pricing';
import { nkl2027Plan, NKL_2027_PERIODS } from '../src/data/nkl-2027-pricing';
import { NKL_2027_AWARDS } from '../src/data/nkl-2027-awards';
import {
  loadAwardsCatalogue, editionAwardState, updateAward, payoutsFromResults, setPayoutStatus, recordAwardWinner,
  overallStandings, publishApprovedAwards,
} from '../src/db/edition-awards';
import { loadPersonnelPlan, editionBudget, updateRole, approveCompensation, appointmentEntitlements, recordPersonnelPayment } from '../src/db/personnel-plan';
import { assertEntryLinesPayable, entryFeesDue, EntryFeeError } from '../src/db/entry-fees';
import { delegationServiceFeesDue, assertDelegationFeeLinesPayable } from '../src/db/delegation-fees';
import { createOrder, beginPayment, confirmPayment } from '../src/db/orders';
import { editionFaq } from '../src/lib/nkl-faq';
import { countdownText } from '../src/scripts/countdown';
import type { Principal } from '../src/lib/rbac';

let db: any;
let JH: number, DOJO: number, PRES: number;
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;
const NOW = new Date('2026-11-23T06:00:00Z');
const at = (iso: string) => new Date(iso);
const plus = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const defaultPlan = () => nkl2027Plan({ editionLabel: '2027', individualCategories: 12, teamCategoriesBySize: { 3: 2 } }, NOW);

/** The NKL plan with its periods moved to run from today, so the checkout (which reads the real date) charges them. */
function liveplan(label: string, ends: [number, number, number, number]): PricingPlan {
  const today = istDay(new Date());
  const p = nkl2027Plan({ editionLabel: label, individualCategories: 12, teamCategoriesBySize: { 3: 2 } });
  p.periods = NKL_2027_PERIODS.map((x, i) => ({ ...x, endsOn: plus(today, ends[i]) }));
  return p;
}

async function athlete(name: string, gender = 'male', dob = '2000-05-05') {
  const p = await createPerson(db, ctx(national), { fullName: name, stateUnitId: JH, dojoId: DOJO } as any);
  const federationId = `MMAKF-MEM-T${crypto.randomInt(100000, 999999)}`;
  await db.update(s.persons).set({ status: 'active', dob, gender, federationId }).where(eq(s.persons.id, p.id));
  await db.insert(s.memberships).values({ personId: p.id, category: 'athlete', validFrom: '2026-01-01', validTo: '2099-12-31', status: 'active' as any });
  return { ...p, federationId };
}

const base = (label: string, pricing: PricingPlan | null, over: Record<string, unknown> = {}) => ({
  title: `National Karate League ${label}`, editionLabel: label,
  startsOn: '2027-04-09', endsOn: '2027-04-11', datesStatus: 'proposed' as const,
  city: 'Guwahati, Assam', cityStatus: 'proposed' as const, venue: null, venueStatus: 'proposed' as const,
  registrationClosesAt: null,
  categories: [{ group: 'SEN' as const, discipline: 'kata' as const }, { group: 'SEN' as const, discipline: 'kumite' as const }, { group: 'SEN' as const, discipline: 'team_kata' as const }],
  approvePolicy: true, sanctionedByPersonId: PRES, sanctionReference: `MMAKF/NKL/${label}/01`, openRegistration: true,
  pricing, ...over,
});

const captured = (providerOrderId: string, amountPaise: number) => ({
  providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId, amountPaise, currency: 'INR', status: 'captured', method: 'upi',
}) as any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  [{ id: DOJO }] = await db.insert(s.dojos).values({ code: 'DJ-A', name: 'Ranchi Academy', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  PRES = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
}, 120_000);

describe('the NKL 2027 price list', () => {
  it('is the owner’s schedule: US$50 early bird rising to US$100, normal close 1 February, late close 20 February', () => {
    const p = defaultPlan();
    validatePlan(p);
    const ind = p.fees.find((f) => f.basis === 'individual_entry')!;
    expect(ind.usdCents).toEqual([5000, 6500, 8000, 10000]);
    expect(ind.status).toBe('approved');
    expect(Math.min(...ind.usdCents)).toBe(5000);
    expect(registrationCloses(p)).toMatchObject({ normalOn: '2027-02-01', lateOn: '2027-02-20' });
    // Teams pay the individual fee for each athlete, so every participant pays at least US$50.
    expect(p.fees.find((f) => f.teamSize === 3)!.usdCents).toEqual([15000, 19500, 24000, 30000]);
    expect(p.fees.find((f) => f.teamSize === 5)!.usdCents).toEqual([25000, 32500, 40000, 50000]);
    // Everything the brief asked to be generated is there, and everything that is not the owner's own figure is proposed.
    const labels = p.fees.map((f) => f.label).join(' | ');
    for (const word of ['Coach', 'Team manager', 'medical', 'Referee', 'Judge', 'Technical official', 'Media', 'VIP', 'Volunteer', 'amendment', 'substitution', 'accreditation card', 'delegation']) expect(labels).toContain(word);
    // Team (delegation) registration is in force on the owner's later instruction; the rest is proposed.
    expect(p.fees.filter((f) => f.basis === 'delegation').map((f) => [f.usdCents[0], f.status, f.decidedBy])).toEqual([
      [10000, 'approved', "Owner's instruction of 23 November 2026 (team registration fees in force)"],
      [20000, 'approved', "Owner's instruction of 23 November 2026 (team registration fees in force)"],
    ]);
    expect(p.fees.filter((f) => !['individual_entry', 'team_entry', 'delegation'].includes(f.basis)).every((f) => f.status === 'proposed' || f.status === 'proposed_exempt')).toBe(true);
    for (const f of p.fees) for (const k of ['covers', 'eligibility', 'includes', 'deadline', 'refund', 'taxes', 'discounts'] as const) expect(String(f[k]).length).toBeGreaterThan(5);
    expect(p.rules.join(' ')).toMatch(/same fees/);
  });

  it('moves period by period on the IST calendar, and closes', () => {
    const p = defaultPlan();
    expect(phaseAt(p, at('2026-11-23T06:00:00Z'))).toMatchObject({ phase: 'open', window: { key: 'early' }, next: { key: 'standard', startsOn: '2026-12-16' } });
    expect(phaseAt(p, at('2026-12-15T18:29:00Z')).window?.key).toBe('early');       // 23:59 IST on the 15th
    expect(phaseAt(p, at('2026-12-15T18:31:00Z')).window?.key).toBe('standard');    // 00:01 IST on the 16th
    expect(phaseAt(p, at('2027-02-01T18:00:00Z')).window?.key).toBe('final');
    expect(phaseAt(p, at('2027-02-02T06:00:00Z'))).toMatchObject({ phase: 'late', window: { key: 'late' } });
    expect(phaseAt(p, at('2027-02-21T06:00:00Z'))).toMatchObject({ phase: 'closed', window: null });
    expect(periodWindows(p).map((w) => w.startsOn)).toEqual([null, '2026-12-16', '2027-01-11', '2027-02-02']);
  });

  it('charges in rupees at the edition’s rate, rounded half-up to ₹10, with no float', () => {
    const p = defaultPlan();
    expect(p.rate.rupeesPerUsd4).toBe(937650);
    expect(inrPaiseFor(p, 5000)).toBe(469000);     // US$50 × 93.765 = ₹4,688.25 → ₹4,690
    expect(inrPaiseFor(p, 10000)).toBe(938000);    // ₹9,376.50 → ₹9,380
    expect(inrPaiseFor({ ...p, rate: { ...p.rate, roundToRupees: 1 } }, 5000)).toBe(468800);
  });

  it('shows the fee now, the next increase and the deadlines; projects revenue', () => {
    const p = defaultPlan();
    const b = priceBoard(p, NOW);
    const ind = b.fees.find((f) => f.group === 'athletes')!;
    expect(ind).toMatchObject({ nowCents: 5000, nowPaise: 469000, nextCents: 6500 });
    expect(b.normalCloseOn).toBe('2027-02-01');
    expect(b.lateCloseOn).toBe('2027-02-20');
    expect(b.fees.some((f) => f.status === 'proposed')).toBe(false);           // only what is approved is shown
    expect(b.pendingCount).toBeGreaterThan(0);
    const r = projectedRevenue(p, NOW);
    expect(r.rows.find((x) => x.code === 'nkl.2027.individual')).toMatchObject({ qty: 96, nowCents: 96 * 5000 });
    expect(r.minCents).toBeLessThan(r.maxCents);
    expect(r.nowCents).toBe(r.approvedNowCents + r.proposedNowCents);
  });

  it('refuses a price list that breaks the federation’s rules', () => {
    const p = defaultPlan();
    const ind = (q: PricingPlan) => q.fees.find((f) => f.basis === 'individual_entry')!;
    const below = defaultPlan(); ind(below).usdCents = [4000, 6500, 8000, 10000];
    expect(() => validatePlan(below)).toThrow(/at least US\$50/);
    const falls = defaultPlan(); ind(falls).usdCents = [5000, 6500, 6000, 10000];
    expect(() => validatePlan(falls)).toThrow(/cheaper/);
    const short = defaultPlan(); ind(short).usdCents = [5000, 6500];
    expect(() => validatePlan(short)).toThrow(/one amount for each/);
    const team = defaultPlan(); team.fees.find((f) => f.teamSize === 3)!.usdCents = [10000, 19500, 24000, 30000];
    expect(() => validatePlan(team)).toThrow(/team of 3/);
    const order = defaultPlan(); order.periods = [...order.periods].reverse();
    expect(() => validatePlan(order)).toThrow(PricingError);
    const zero = defaultPlan(); zero.fees.find((f) => f.code.endsWith('coach'))!.usdCents = [0];
    expect(() => validatePlan(zero)).toThrow(/exemption/);
    expect(() => validatePlan(p)).not.toThrow();
  });

  it('decides an entry’s window: open, a late application, closed, or let in by an exception', () => {
    const p = defaultPlan();
    expect(entryWindow(p, { personIds: [1] }, at('2026-12-01T06:00:00Z'))).toEqual({ refuse: null, late: null, exception: null });
    expect(entryWindow(p, { personIds: [1] }, at('2027-02-05T06:00:00Z')).late?.status).toBe('pending');
    expect(entryWindow(p, { personIds: [1] }, at('2027-02-25T06:00:00Z')).refuse).toMatch(/closed on 2027-02-20/);
    const x = { ...p, exceptions: [{ id: 'x1', scope: 'person' as const, refId: 1, refLabel: 'A', until: '2027-03-01T18:29:59.999Z', reason: 'flight cancelled', grantedBy: 'office', grantedAt: NOW.toISOString() }] };
    expect(entryWindow(x, { personIds: [1] }, at('2027-02-25T06:00:00Z'))).toMatchObject({ refuse: null, late: { status: 'approved', exceptionId: 'x1' } });
    expect(entryWindow(x, { personIds: [2] }, at('2027-02-25T06:00:00Z')).refuse).toBeTruthy();
  });

  it('counts down in words', () => {
    expect(countdownText(3 * 86400000 + 5 * 3600000)).toBe('3 days 5 hours');
    expect(countdownText(90 * 60000)).toBe('1 hour 30 minutes');
    expect(countdownText(0)).toBe('');
  });
});

describe('an edition set up with the price list and the awards catalogue', () => {
  let ev: any;
  it('puts the fees on sale as dated rows, charges every category from them and closes at the end of the late period', async () => {
    const r = await setupEdition(db, ctx(national), { ...base('LIVE', liveplan('live', [5, 15, 25, 35])), awards: { load: true, publish: true } } as any, new Date());
    ev = r.event;
    expect(r.pricing!.entered).toBeGreaterThan(0);
    const rows = (await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.individual'))).sort((x: any, y: any) => String(x.effectiveFrom).localeCompare(String(y.effectiveFrom)));
    expect(rows.map((x: any) => Number(x.amountPaise))).toEqual([469000, 609000, 750000, 938000]);
    expect(rows.every((x: any) => x.active && /Owner's instruction of 23 November 2026/.test(x.approvedBy))).toBe(true);
    expect(rows.at(-1).effectiveTo).toBeNull();                         // the late price stays payable for accepted late applications
    const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, ev.id));
    expect(new Set(cats.filter((c: any) => c.discipline !== 'team_kata').map((c: any) => c.feeCode))).toEqual(new Set(['nkl.live.individual']));
    expect(new Set(cats.filter((c: any) => c.discipline === 'team_kata').map((c: any) => c.feeCode))).toEqual(new Set(['nkl.live.team-3']));
    const closes = registrationCloses(liveplan('live', [5, 15, 25, 35]));
    expect(new Date(r.event.registrationClosesAt).toISOString()).toBe(closes.lateAt!.toISOString());
    // Proposed fees are in the plan but not in the register.
    expect(await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.coach'))).toHaveLength(0);
    // Awards: the owner's approved ones published, the generated additions proposed.
    expect(r.awards!.created).toBe(NKL_2027_AWARDS.length);
    expect(r.awards!.proposed).toBe(NKL_2027_AWARDS.filter((a) => !a.approved).length);
  });

  it('charges the period’s price at checkout, refuses a page showing a stale price, and keeps the period on the receipt', async () => {
    const a = await athlete('Priced Athlete');
    const [kata] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, ev.id), eq(s.eventCategories.code, 'SEN-M-KAT')));
    const entry = await enterEvent(db, ctx(national), { categoryId: kata.id, personId: a.id });
    expect(entry.status).toBe('fee_pending');
    const [due] = await entryFeesDue(db, [entry.id]);
    expect(due).toMatchObject({ feeCode: 'nkl.live.individual', amountPaise: 469000, usdCents: 5000, periodLabel: 'Early bird' });
    const line = { kind: 'event_entry', refType: 'event_entry', refId: entry.id, feeCode: 'nkl.live.individual' };
    await expect(assertEntryLinesPayable(db, [{ ...line, shownPaise: 400000 }])).rejects.toThrow(/is now ₹4,690/);
    await assertEntryLinesPayable(db, [{ ...line, shownPaise: 469000 }]);
    const order = await createOrder(db, null, { email: 'a@example.in', lines: [{ ...line, description: 'x' } as any] });
    expect(order.subtotalPaise).toBe(469000);
    const [ol] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    expect(ol.description).toMatch(/Early bird \(US\$50\)/);
    // An order raised in a period expires when that price does.
    const endOfPeriod = new Date(`${plus(istDay(new Date()), 5)}T23:59:59.999+05:30`).getTime();
    expect(new Date(order.expiresAt).getTime()).toBeLessThanOrEqual(endOfPeriod);
    const pay = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, captured(pay.providerOrderId, order.totalPaise));
    const [after] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entry.id));
    expect(after.status).toBe('confirmed');
  });

  it('approving a proposed fee puts it on sale; a price change retires the old rows and keeps them as history', async () => {
    await setFeeStatus(db, ctx(national), ev.id, 'nkl.live.coach', 'approved', new Date());
    const coach = await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.coach'));
    expect(coach).toHaveLength(1);
    expect(coach[0]).toMatchObject({ active: true, kind: 'other', amountPaise: 375000 });
    await expect(setFeeStatus(db, ctx(compAdmin), ev.id, 'nkl.live.judge', 'approved')).rejects.toThrow();
    const r = await approveAllProposed(db, ctx(national), ev.id, new Date());
    expect(r.approved).toBeGreaterThan(5);
    expect((await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.media')))).toHaveLength(0);   // an exemption has no row
    const [row] = await db.select({ p: s.competitionEvents.registrationPricing }).from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id));
    const plan = row.p as PricingPlan;
    expect(plan.fees.find((f) => f.code === 'nkl.live.media')!.status).toBe('exempt');
    // Nothing changed: saving again writes nothing.
    expect(await savePricingPlan(db, ctx(national), ev.id, plan, new Date())).toMatchObject({ entered: 0, retired: 0 });
    // A new rate re-prices every remaining row, from today.
    const before = (await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.individual'))).length;
    const changed = await savePricingPlan(db, ctx(national), ev.id, { ...plan, rate: { ...plan.rate, rupeesPerUsd4: 900000 } }, new Date());
    expect(changed.retired).toBeGreaterThanOrEqual(4);
    const all = await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'nkl.live.individual'));
    expect(all.length).toBe(before + 4);
  });

  it('charges a delegation its registration and its staff accreditation once approved, never twice', async () => {
    const [d] = await db.insert(s.delegations).values({ code: 'DEL-LIVE-1', eventId: ev.id, name: 'Ranchi Academy', organisationKind: 'dojo', dojoId: DOJO, status: 'approved' }).returning();
    const coach = await athlete('Delegation Coach', 'female', '1985-01-01');
    const mgr = await athlete('Delegation Manager', 'male', '1980-01-01');
    await db.insert(s.delegationMembers).values([{ delegationId: d.id, personId: coach.id, role: 'coach' }, { delegationId: d.id, personId: mgr.id, role: 'team_manager' }]);
    const due = await delegationServiceFeesDue(db, d.id);
    expect(due.map((x) => [x.code, x.qty])).toEqual([['nkl.live.delegation-club', 1], ['nkl.live.coach', 1], ['nkl.live.team-manager', 1]]);
    const line = (code: string, over: Record<string, unknown> = {}) => ({ kind: 'other', refType: 'nkl_delegation_fee', refId: d.id, feeCode: code, quantity: 1, ...over });
    await expect(assertDelegationFeeLinesPayable(db, [line('nkl.live.coach', { quantity: 2 })])).rejects.toThrow(/1 due, not 2/);
    await expect(assertDelegationFeeLinesPayable(db, [line('nkl.live.delegation-state')])).rejects.toThrow(/not due/);
    await expect(assertDelegationFeeLinesPayable(db, [line('nkl.live.coach', { shownPaise: 1 })])).rejects.toThrow(/is now/);
    await assertDelegationFeeLinesPayable(db, [line('nkl.live.coach'), line('nkl.live.delegation-club')]);
    const order = await createOrder(db, null, { email: 'club@example.in', lines: [line('nkl.live.coach'), line('nkl.live.delegation-club')].map((l) => ({ ...l, description: 'x' })) as any });
    const pay = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, captured(pay.providerOrderId, order.totalPaise));
    expect((await delegationServiceFeesDue(db, d.id)).map((x) => x.code)).toEqual(['nkl.live.team-manager']);
  });

  it('caps a category, and a full category refuses the next entry', async () => {
    const [kumite] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, ev.id), eq(s.eventCategories.code, 'SEN-M-KUM-60')));
    expect(await setCapacity(db, ctx(national), { eventId: ev.id, which: kumite.id, maxEntries: 1 })).toBe(1);
    await enterEvent(db, ctx(national), { categoryId: kumite.id, personId: (await athlete('First In')).id });
    await expect(enterEvent(db, ctx(national), { categoryId: kumite.id, personId: (await athlete('Second In')).id })).rejects.toThrow(/full|maximum|entries/i);
  });
});

describe('late applications and exceptions', () => {
  it('in the late period an entry waits for the federation, is paid only once accepted, or is closed when refused', async () => {
    const r = await setupEdition(db, ctx(national), base('LATE', liveplan('late', [-30, -20, -1, 10])) as any, new Date());
    const [kata] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, r.event.id), eq(s.eventCategories.code, 'SEN-M-KAT')));
    const a = await athlete('Late Athlete');
    const e = await enterEvent(db, ctx(national), { categoryId: kata.id, personId: a.id });
    const [row] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, e.id));
    expect(row.lateReview).toMatchObject({ status: 'pending' });
    expect(await entryFeesDue(db, [e.id])).toHaveLength(0);
    const line = { kind: 'event_entry', refType: 'event_entry', refId: e.id, feeCode: 'nkl.late.individual' };
    await expect(assertEntryLinesPayable(db, [line])).rejects.toThrow(/awaiting the federation's decision/);
    await expect(decideLateEntry(db, ctx(national), { entryId: e.id, decision: 'refuse' })).rejects.toThrow(/Say why/);
    await decideLateEntry(db, ctx(compAdmin), { entryId: e.id, decision: 'approve', note: 'Space in the category; documents verified.' });
    const [due] = await entryFeesDue(db, [e.id]);
    expect(due).toMatchObject({ amountPaise: 938000, usdCents: 10000, periodLabel: 'Late registration' });
    await assertEntryLinesPayable(db, [line]);

    const b = await athlete('Refused Athlete');
    const e2 = await enterEvent(db, ctx(national), { categoryId: kata.id, personId: b.id });
    await decideLateEntry(db, ctx(national), { entryId: e2.id, decision: 'refuse', note: 'Category full.' });
    const [refused] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, e2.id));
    expect(refused).toMatchObject({ status: 'ineligible', ineligibleReason: 'Late application not accepted: Category full.' });
    await expect(assertEntryLinesPayable(db, [{ ...line, refId: e2.id }])).rejects.toThrow(EntryFeeError);
  });

  it('after the late period nothing is accepted, except under an exception the federation granted', async () => {
    const r = await setupEdition(db, ctx(national), base('SHUT', liveplan('shut', [-30, -20, -10, 1])) as any, new Date());
    const [row] = await db.select({ p: s.competitionEvents.registrationPricing }).from(s.competitionEvents).where(eq(s.competitionEvents.id, r.event.id));
    const plan = row.p as PricingPlan;
    const today = istDay(new Date());
    await savePricingPlan(db, ctx(national), r.event.id, { ...plan, periods: plan.periods.map((p, i) => ({ ...p, endsOn: plus(today, -40 + i * 10) })) }, new Date());
    const [kata] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, r.event.id), eq(s.eventCategories.code, 'SEN-F-KAT')));
    const a = await athlete('After Deadline', 'female');
    await expect(enterEvent(db, ctx(national), { categoryId: kata.id, personId: a.id })).rejects.toThrow(/closed on/);
    await expect(grantPricingException(db, ctx(national), { eventId: r.event.id, scope: 'person', refId: a.id, untilDay: plus(today, 3), reason: '' })).rejects.toThrow(/Say why/);
    await grantPricingException(db, ctx(national), { eventId: r.event.id, scope: 'person', refId: a.id, untilDay: plus(today, 3), reason: 'Flight cancelled; approved by the Competition Director.' });
    const e = await enterEvent(db, ctx(national), { categoryId: kata.id, personId: a.id });
    const [entry] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, e.id));
    expect(entry.lateReview).toMatchObject({ status: 'approved' });
    const [due] = await entryFeesDue(db, [e.id]);
    expect(due.usdCents).toBe(10000);                 // the late price, still payable
    const other = await athlete('No Exception', 'female');
    await expect(enterEvent(db, ctx(national), { categoryId: kata.id, personId: other.id })).rejects.toThrow(/closed/);
  });
});

describe('the awards catalogue', () => {
  it('loads once, publishes, and works out the liability from the categories the edition runs', async () => {
    const r = await setupEdition(db, ctx(national), base('AWD', liveplan('awd', [5, 15, 25, 35])) as any, new Date());
    const first = await loadAwardsCatalogue(db, ctx(national), r.event.id, { publish: false });
    expect(first.created).toBe(NKL_2027_AWARDS.length);
    expect((await loadAwardsCatalogue(db, ctx(national), r.event.id, { publish: true })).created).toBe(0);   // never twice
    await expect(loadAwardsCatalogue(db, ctx(compAdmin), r.event.id)).rejects.toThrow();
    const st = await editionAwardState(db, r.event.id);
    expect(st.counts).toEqual({ individual: 12, team: 2 });
    const gold = st.liability.rows.find((x) => x.title.startsWith('Individual gold'))!;
    expect(gold).toMatchObject({ amountPaise: 100000_00, times: 12 });
    expect(st.liability.rows.find((x) => x.title.startsWith('Individual bronze'))!.times).toBe(24);
    // ₹24 lakh individual + ₹12 lakh team + ₹10 lakh overall + ₹14 lakh special = ₹60 lakh.
    expect(st.liability.totalPaise).toBe(600_000_000);
    expect(st.liability.proposedPaise).toBe(0);
    expect(await publishApprovedAwards(db, ctx(national), r.event.id)).toBe(NKL_2027_AWARDS.filter((a) => a.approved).length);
    const names = st.awards.map((a) => a.title);
    for (const t of ['League MVP', 'Best Coach', 'Fair Play', 'Spirit of Karate', 'Lifetime Achievement Award', 'Federation Recognition Award', 'Overall state/delegation champion', 'Team champion']) expect(names).toContain(t);
    expect(new Set(names).size).toBe(names.length);
  });

  it('a change by someone without the sanction authority goes back to proposed', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, 'AWD'));
    const st = await editionAwardState(db, ev.id);
    const mvp = st.awards.find((a) => a.key === 'special.mvp')!;
    const changed = await updateAward(db, ctx(compAdmin), { eventId: ev.id, awardId: mvp.id, amountPaise: 250000_00 });
    expect(changed).toMatchObject({ status: 'proposed', amountPaise: 250000_00 });
    const kept = await updateAward(db, ctx(national), { eventId: ev.id, awardId: st.awards.find((a) => a.key === 'special.fair-play')!.id, title: 'Fair Play Award' });
    expect(kept.status).toBe('published');
  });

  it('pays category prizes from official results only, once, and the overall titles follow the medal table', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, 'AWD'));
    const [kata] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, ev.id), eq(s.eventCategories.code, 'SEN-M-KAT')));
    const [d] = await db.insert(s.delegations).values({ code: 'DEL-T1', eventId: ev.id, name: 'Jharkhand', organisationKind: 'state', stateUnitId: JH, status: 'approved' }).returning();
    const medal = async (name: string, placing: number, m: string, status = 'final') => {
      const p = await athlete(name);
      const [e] = await db.insert(s.eventEntries).values({ entryNo: `MMAKF-ENT-T-${crypto.randomInt(1e6)}`, eventId: ev.id, categoryId: kata.id, personId: p.id, dojoId: DOJO, stateUnitId: JH, status: 'confirmed', delegationId: d.id }).returning();
      await db.insert(s.competitionResults).values({ eventId: ev.id, categoryId: kata.id, entryId: e.id, personId: p.id, placing, medal: m as any, status: status as any });
    };
    await medal('Gold One', 1, 'gold', 'provisional');
    expect((await payoutsFromResults(db, ctx(national), ev.id)).created).toBe(0);            // provisional pays nothing
    await db.update(s.competitionResults).set({ status: 'final' as any }).where(eq(s.competitionResults.categoryId, kata.id));
    await medal('Silver One', 2, 'silver');
    await medal('Bronze One', 3, 'bronze');
    await medal('Bronze Two', 3, 'bronze');
    const made = await payoutsFromResults(db, ctx(national), ev.id);
    expect(made.created).toBe(4);
    expect((await payoutsFromResults(db, ctx(national), ev.id)).created).toBe(0);            // never twice
    const st = await editionAwardState(db, ev.id);
    expect(st.payouts.map((p) => p.amountPaise).sort((x, y) => y - x)).toEqual([100000_00, 50000_00, 25000_00, 25000_00]);
    const gold = st.payouts.find((p) => p.place === 1)!;
    await expect(setPayoutStatus(db, ctx(national), { eventId: ev.id, payoutId: gold.id, status: 'paid' })).rejects.toThrow(/cannot become/);
    await setPayoutStatus(db, ctx(national), { eventId: ev.id, payoutId: gold.id, status: 'approved' });
    await expect(setPayoutStatus(db, ctx(compAdmin), { eventId: ev.id, payoutId: gold.id, status: 'paid', reference: 'UTR1' })).rejects.toThrow();
    await expect(setPayoutStatus(db, ctx(national), { eventId: ev.id, payoutId: gold.id, status: 'paid' })).rejects.toThrow(/reference/);
    const paid = await setPayoutStatus(db, ctx(national), { eventId: ev.id, payoutId: gold.id, status: 'paid', reference: 'UTR-2027-0001' });
    expect(paid.history.map((h) => h.status)).toEqual(['due', 'approved', 'paid']);
    const table = await overallStandings(db, ev.id);
    expect(table[0]).toMatchObject({ name: 'Jharkhand', gold: 1, silver: 1, bronze: 2, rank: 1 });
    const mvp = st.awards.find((a) => a.key === 'special.mvp')!;
    await expect(recordAwardWinner(db, ctx(national), { eventId: ev.id, awardId: mvp.id, recipientName: 'Gold One', citation: 'x' })).rejects.toThrow(/Approve the award/);   // sent back to proposed above
    const fair = st.awards.find((a) => a.key === 'special.fair-play')!;
    await expect(recordAwardWinner(db, ctx(national), { eventId: ev.id, awardId: fair.id, recipientName: 'Silver One', citation: '' })).rejects.toThrow(/reason/);
    const w = await recordAwardWinner(db, ctx(national), { eventId: ev.id, awardId: fair.id, recipientName: 'Silver One', citation: 'Helped an injured opponent off the tatami.' });
    expect(w).toMatchObject({ amountPaise: 50000_00, status: 'due', source: 'jury' });
  });
});

describe('the personnel plan', () => {
  it('generates the roles, keeps every amount proposed until finance approves it, and adds up the budget', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, 'AWD'));
    const plan = await loadPersonnelPlan(db, ctx(compAdmin), ev.id, { tatamis: 4 });
    await expect(loadPersonnelPlan(db, ctx(compAdmin), ev.id)).rejects.toThrow(/already has/);
    expect(plan.params).toEqual({ tatamis: 4, days: 4 });
    const depts = new Set(plan.roles.map((r) => r.department));
    for (const d of ['leadership', 'committees', 'refereeing', 'technical', 'medical', 'athletes', 'logistics', 'media', 'security', 'administration', 'volunteers']) expect(depts.has(d)).toBe(true);
    expect(plan.roles.find((r) => r.key === 'referee')!.headcount).toBe(12);
    expect(plan.roles.every((r) => r.status === 'proposed') && plan.bands.every((b) => b.status === 'proposed')).toBe(true);
    expect(plan.roles.find((r) => r.key === 'referee')!.qualification).toMatch(/verified/);
    const st = await editionAwardState(db, ev.id);
    const budget = editionBudget(plan, { prizeApprovedPaise: st.liability.approvedPaise, prizeProposedPaise: st.liability.proposedPaise, categories: [{ discipline: 'kata' }, { discipline: 'team_kata', teamSize: 3 }], projectedAthletes: 100, trophies: 20 });
    expect(budget.personnelRupees).toBeGreaterThan(0);
    expect(budget.prizeRupees).toBe(st.liability.totalPaise / 100);
    expect(budget.totalRupees).toBe(budget.personnelRupees + budget.materialsRupees + budget.prizeRupees + budget.contingencyRupees);
    expect(budget.approvedPersonnelRupees).toBe(0);
    await expect(approveCompensation(db, ctx(compAdmin), { eventId: ev.id })).rejects.toThrow();
    const approved = await approveCompensation(db, ctx(national), { eventId: ev.id });
    expect(approved.roles.every((r) => r.status === 'approved')).toBe(true);
    const changed = await updateRole(db, ctx(compAdmin), { eventId: ev.id, key: 'referee', changes: { headcount: 16 } });
    expect(changed.roles.find((r) => r.key === 'referee')).toMatchObject({ headcount: 16, status: 'proposed' });
  });

  it('works out an appointed official’s entitlement and refuses to pay more than it', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, 'AWD'));
    const p = await athlete('Appointed Judge', 'female', '1980-01-01');
    const [appt] = await db.insert(s.eventOfficials).values({ eventId: ev.id, personId: p.id, role: 'judge', licenceSnapshot: { asAt: '2027-04-09', validity: { valid: true } } as any }).returning();
    const [row] = await db.select({ p: s.competitionEvents.personnelPlan }).from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id));
    const ents = await appointmentEntitlements(db, ev.id, row.p as any);
    const mine = ents.find((x) => x.appointmentId === appt.id)!;
    expect(mine).toMatchObject({ planRole: 'Judge (kumite and kata)', approved: true, entitlementRupees: (2500 + 800 + 400) * 4 });
    await expect(recordPersonnelPayment(db, ctx(national), { eventId: ev.id, appointmentId: appt.id, amountRupees: 99999, reference: 'UTR9' })).rejects.toThrow(/more than/);
    await expect(recordPersonnelPayment(db, ctx(compAdmin), { eventId: ev.id, appointmentId: appt.id, amountRupees: 1000, reference: 'UTR9' })).rejects.toThrow();
    const after = await recordPersonnelPayment(db, ctx(national), { eventId: ev.id, appointmentId: appt.id, amountRupees: 14800, reference: 'UTR-J-1' });
    expect(after.payments).toHaveLength(1);
  });
});

describe('the questions answer from the price list and the catalogue', () => {
  it('states the fee now, the next rise and both deadlines, and summarises the prizes without ranking the league', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, 'AWD'));
    const st = await editionAwardState(db, ev.id);
    const faq = editionFaq({
      title: 'National Karate League AWD', code: ev.code,
      facts: { dates: { label: 'Dates', confirmed: false, value: null, proposed: '9 April 2027 – 11 April 2027' }, city: { label: 'City', confirmed: false, value: null, proposed: 'Guwahati, Assam' }, venue: { label: 'Venue', confirmed: false, value: null } } as any,
      registrationOpen: true, registrationClosesAt: null, ageGroups: ['Senior'], categoryCount: 14, hasTeamCategories: true,
      fees: [], awards: st.awards.filter((a) => a.status === 'published'), pricing: priceBoard(defaultPlan(), NOW), counts: st.counts,
    });
    const fee = faq.find((f) => /entry fee/.test(f.q))!.a;
    expect(fee).toMatch(/Early bird, until 15 December 2026: Individual category entry US\$50 \(₹4,690\)/);
    expect(fee).toMatch(/rises to US\$65 \(₹6,090\) on 16 December 2026/);
    expect(fee).toMatch(/closes on 1 February 2027; late applications are considered until 20 February 2027/);
    const prize = faq.find((f) => /prize money/.test(f.q))!.a;
    expect(prize).toMatch(/In every individual category: gold ₹1,00,000, silver ₹50,000 and each bronze ₹25,000/);
    expect(prize).toMatch(/In every team category: gold ₹3,00,000/);
    expect(prize).not.toMatch(/\bbest\b|highest|world'?s|biggest|largest|number one/i);
  });
});

describe('the doors are wired', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('admin desks exist and are linked from every NKL section', () => {
    for (const p of ['src/pages/admin/nkl-fees.astro', 'src/pages/admin/nkl-awards.astro', 'src/pages/admin/nkl-personnel.astro']) expect(existsSync(p)).toBe(true);
    const tabs = read('src/components/NklAdminTabs.astro');
    for (const href of ['/admin/nkl-fees', '/admin/nkl-awards', '/admin/nkl-personnel']) expect(tabs).toContain(href);
    expect(read('src/pages/admin/nkl.astro')).toContain('<NklAdminTabs');
    expect(read('src/pages/admin/nkl-fees.astro')).toContain('savePricingPlan(db(), ctx,');
    expect(read('src/pages/admin/nkl-fees.astro')).toContain('decideLateEntry(db(), ctx,');
    expect(read('src/pages/admin/nkl-awards.astro')).toContain('loadAwardsCatalogue(db(), ctx,');
    expect(read('src/pages/admin/nkl-awards.astro')).toContain('payoutsFromResults(db(), ctx,');
    expect(read('src/pages/admin/nkl-personnel.astro')).toContain('appointOfficial(db(), ctx,');
    expect(read('src/pages/admin/nkl-personnel.astro')).toContain('grantLicence(db(), ctx,');
    expect(read('src/pages/admin/nkl.astro')).toContain("f.get('usePriceList') === 'yes'");
  });
  it('the public pages show the fee and deadlines, and a stale price cannot be paid', () => {
    expect(read('src/pages/national-karate-league/[code].astro')).toContain('<RegistrationFees board={board}');
    expect(read('src/pages/compete/[code].astro')).toContain('<RegistrationFees board={board}');
    expect(read('src/pages/compete/[code].astro')).toContain('shownPaise: Number(li.dataset.shown)');
    expect(read('src/pages/compete/[code].astro')).toContain('delegationServiceFeesDue(db(), current.id)');
    expect(read('src/pages/api/payments/checkout.ts')).toContain('assertDelegationFeeLinesPayable(db(), lines)');
    expect(read('src/pages/events.astro')).toContain('shownPaise: payFee.amountPaise');
    expect(read('src/pages/api/payments/checkout.ts')).toContain('shownPaise: Number.isInteger(l?.shownPaise)');
    expect(read('src/components/RegistrationFees.astro')).toContain("from '@/scripts/countdown'");
    expect(categoryFeeCode(defaultPlan(), { discipline: 'team_kumite', teamSize: 5 })).toBe('nkl.2027.team-5');
  });
});
