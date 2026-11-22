// Setting up a competition edition in one act (src/db/edition-setup.ts), the
// WKF category template it builds from (src/data/wkf-categories.ts), and paying
// an entry fee online (src/db/entry-fees.ts → checkout → entitlement).
//
// The owner, 22 November 2026: "make it live for registration". Registration
// needs an edition that is sanctioned, published and open, with categories and
// fees; an entry with a fee needs a way to be paid.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, and } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { setupEdition, planCategories, EditionSetupError, DEFAULT_ENTRY_FEES } from '../src/db/edition-setup';
import { WKF_AGE_GROUPS, WKF_RULES } from '../src/data/wkf-categories';
import { publicEdition, createDelegation, addDelegationMember, submitDelegation, decideDelegation, acceptPolicy, enterForDelegation, proposeAward, setAwardStatus, removeAward, publicAwards } from '../src/db/nkl';
import { editionFaq } from '../src/lib/nkl-faq';
import { entryOpenCatalogue } from '../src/db/competition';
import { assertEntryLinesPayable, entryFeesDue, delegationFeesDue, EntryFeeError } from '../src/db/entry-fees';
import { createOrder, beginPayment, confirmPayment } from '../src/db/orders';
import type { Principal } from '../src/lib/rbac';
import type { VerifiedPayment } from '../src/lib/payments';

let db: any;
let JH: number, DOJO: number, PRES: number;
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
let manager: Principal;
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;
const NOW = new Date('2026-11-23T06:00:00Z');
const today = new Date().toISOString().slice(0, 10);

const base = () => ({
  title: 'National Karate League 2027', editionLabel: '2027',
  startsOn: '2027-04-09', endsOn: '2027-04-11', datesStatus: 'proposed' as const,
  city: 'Guwahati, Assam', cityStatus: 'proposed' as const, venue: null, venueStatus: 'proposed' as const,
  registrationClosesAt: null,
  categories: [{ group: 'SEN' as const, discipline: 'kata' as const }, { group: 'SEN' as const, discipline: 'kumite' as const }, { group: 'SEN' as const, discipline: 'team_kata' as const }],
  approvePolicy: true, sanctionedByPersonId: 0, sanctionReference: 'MMAKF/NKL/2027/01', openRegistration: true,
});

const eventCount = async () => (await db.select({ id: s.competitionEvents.id }).from(s.competitionEvents)).length;

const captured = (over: Partial<VerifiedPayment> = {}): VerifiedPayment => ({
  providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: '', amountPaise: 0,
  currency: 'INR', status: 'captured', method: 'upi', ...over,
});

async function athlete(name: string, gender = 'male', dob = '2000-05-05') {
  const p = await createPerson(db, ctx(national), { fullName: name, stateUnitId: JH, dojoId: DOJO } as any);
  await db.update(s.persons).set({ status: 'active', dob, gender }).where(eq(s.persons.id, p.id));
  await db.insert(s.memberships).values({ personId: p.id, category: 'athlete', validFrom: '2026-01-01', validTo: '2099-12-31', status: 'active' as any });
  return p;
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  [{ id: DOJO }] = await db.insert(s.dojos).values({ code: 'DJ-A', name: 'Ranchi Academy', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  PRES = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
  manager = { userId: 40, label: 'dojo-admin', bindings: [{ role: 'DOJO_ADMIN', scopeType: 'dojo', scopeId: DOJO }] };
  // The approved entry fees, as the fee register holds them in production.
  for (const [code, label, paise] of [['event.kata', 'Kata event entry', 50000], ['event.kumite', 'Kumite event entry', 50000], ['event.tournament.team-entry', 'Team tournament entry', 150000]] as const) {
    await db.insert(s.feeSchedule).values({ code, label, kind: 'event_entry', amountPaise: paise, effectiveFrom: '2026-01-01', approvedBy: 'Federation', active: true });
  }
}, 120_000);

describe('the WKF category template', () => {
  it('holds the WKF 2024 age groups and weight divisions exactly as printed', () => {
    expect(WKF_RULES.version).toBe('2024.00');
    const byKey = Object.fromEntries(WKF_AGE_GROUPS.map((g) => [g.key, g]));
    const kg = (list: any[]) => list.map((w) => `${w.over ? '+' : '-'}${w.kg}`);
    expect(kg(byKey.SEN.kumite.male)).toEqual(['-60', '-67', '-75', '-84', '+84']);
    expect(kg(byKey.SEN.kumite.female)).toEqual(['-50', '-55', '-61', '-68', '+68']);
    expect(kg(byKey.U21.kumite.male)).toEqual(['-60', '-67', '-75', '-84', '+84']);
    expect(kg(byKey.JUN.kumite.male)).toEqual(['-55', '-61', '-68', '-76', '+76']);
    expect(kg(byKey.JUN.kumite.female)).toEqual(['-48', '-53', '-59', '-66', '+66']);
    expect(kg(byKey.CAD.kumite.male)).toEqual(['-52', '-57', '-63', '-70', '+70']);
    expect(kg(byKey.CAD.kumite.female)).toEqual(['-47', '-54', '-61', '+61']);
    expect(kg(byKey.U14.kumite.male)).toEqual(['-40', '-45', '-50', '-55', '+55']);
    expect(kg(byKey.U14.kumite.female)).toEqual(['-42', '-47', '-52', '+52']);
    expect([byKey.U14, byKey.CAD, byKey.JUN, byKey.U21, byKey.SEN].map((g) => [g.minAge, g.maxAge])).toEqual([[12, 13], [14, 15], [16, 17], [18, 20], [18, null]]);
  });

  it('plans one category per sex, and per weight division for kumite, with the right limits, sizes and fees', () => {
    const plan = planCategories([{ group: 'SEN', discipline: 'kumite' }, { group: 'U14', discipline: 'kata' }, { group: 'SEN', discipline: 'team_kumite' }]);
    const kumite = plan.filter((p) => p.discipline === 'kumite');
    expect(kumite).toHaveLength(10);
    const light = kumite.find((p) => p.code === 'SEN-M-KUM-60')!;
    expect(light).toMatchObject({ label: 'Senior Male Kumite −60 kg', maxWeightGrams: 60000, minWeightGrams: null, gender: 'male', minAgeYears: 18, maxAgeYears: null, feeCode: 'event.kumite' });
    const heavy = kumite.find((p) => p.code === 'SEN-F-KUM-68P')!;
    expect(heavy).toMatchObject({ label: 'Senior Female Kumite +68 kg', minWeightGrams: 68001, maxWeightGrams: null, gender: 'female' });
    expect(plan.filter((p) => p.discipline === 'kata').map((p) => p.code)).toEqual(['U14-M-KAT', 'U14-F-KAT']);
    const teams = plan.filter((p) => p.discipline === 'team_kumite');
    expect(teams.map((t) => [t.gender, t.teamSize, t.feeCode])).toEqual([['male', 5, 'event.tournament.team-entry'], ['female', 3, 'event.tournament.team-entry']]);
    expect(new Set(plan.map((p) => p.code)).size).toBe(plan.length);
  });
});

describe('setting up an edition', () => {
  it('refuses, and writes nothing, without a sanction reference, a sanctioning person, categories or an approved fee', async () => {
    const before = await eventCount();
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES, sanctionReference: '  ' }, NOW)).rejects.toThrow(/reference/);
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: null }, NOW)).rejects.toThrow(/who sanctions/);
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES, categories: [] }, NOW)).rejects.toThrow(/at least one/);
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES, fees: { kata: 'event.nothing' } }, NOW)).rejects.toThrow(/not an approved fee/);
    expect(await eventCount()).toBe(before);
  });

  it('rolls everything back when a later step refuses — no half-made edition', async () => {
    const before = await eventCount();
    // Not approving the policy and asking to open registration fails AFTER the
    // event and its categories were written inside the transaction.
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES, approvePolicy: false }, NOW)).rejects.toThrow(EditionSetupError);
    // A role that may write competitions but not sanction them fails at the sanction.
    await expect(setupEdition(db, ctx(compAdmin), { ...base(), sanctionedByPersonId: PRES }, NOW)).rejects.toThrow();
    expect(await eventCount()).toBe(before);
    expect((await db.select().from(s.eventCategories)).length).toBe(0);
  });

  it('creates, sanctions, publishes and opens the edition; proposed facts stay proposed', async () => {
    const r = await setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES }, NOW);
    expect(r.opened).toBe(true);
    expect(r.categories).toBe(2 + 10 + 2);
    expect(r.policy).toMatchObject({ code: 'NKL-PARTICIPATION', version: '1', approvedNow: true });
    expect(r.event).toMatchObject({
      status: 'registration_open', seriesCode: 'NKL', editionLabel: '2027', policyCode: 'NKL-PARTICIPATION',
      sanctionReference: 'MMAKF/NKL/2027/01', sanctionedByPersonId: PRES, startsOn: '2027-04-09', endsOn: '2027-04-11',
    });
    expect(r.event.factStatus).toMatchObject({ dates: 'proposed', city: 'proposed' });

    const view = publicEdition(r.event);
    expect(view.facts.dates).toMatchObject({ confirmed: false, value: null, proposed: '9 April 2027 – 11 April 2027' });
    expect(view.facts.city).toMatchObject({ confirmed: false, proposed: 'Guwahati, Assam' });
    expect(view.confirmedStart).toBeNull();   // no structured-data date while it is only proposed

    const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, r.event.id));
    expect(cats.every((c: any) => c.feeCode === DEFAULT_ENTRY_FEES[c.discipline as keyof typeof DEFAULT_ENTRY_FEES])).toBe(true);
    const open = await entryOpenCatalogue(db, NOW);
    expect(open.map((e: any) => e.code)).toContain(r.event.code);

    const audits = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'competition_event'), eq(s.auditEvents.entityId, String(r.event.id))));
    expect(audits.length).toBeGreaterThanOrEqual(6);

    // The same edition cannot be set up twice.
    await expect(setupEdition(db, ctx(national), { ...base(), sanctionedByPersonId: PRES }, NOW)).rejects.toThrow(/already exists/);
  });
});

describe('paying an entry fee', () => {
  it('a team entry waits for its fee, the checkout refuses a wrong one, and payment confirms it', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, '2027'));
    const a = await athlete('Fee Athlete');
    const coach = await athlete('Fee Coach', 'female', '1985-01-01');
    const d = await createDelegation(db, ctx(manager), { eventId: ev.id, name: 'Ranchi Academy', organisationKind: 'dojo', dojoId: DOJO }, NOW);
    await addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: a.id, role: 'athlete' }, NOW);
    await addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: coach.id, role: 'coach' }, NOW);
    await acceptPolicy(db, ctx(manager), { eventId: ev.id, acceptedName: 'Team Manager', delegationId: d.id, actingAs: 'delegation' } as any, NOW);
    await submitDelegation(db, ctx(manager), d.id, NOW);
    await decideDelegation(db, ctx(national), { delegationId: d.id, decision: 'approve', note: 'ok' } as any, NOW);
    const [kumite] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, ev.id), eq(s.eventCategories.code, 'SEN-M-KUM-75')));
    const [res] = await enterForDelegation(db, ctx(manager), { delegationId: d.id, entries: [{ categoryId: kumite.id, personId: a.id }] }, NOW);
    expect(res).toMatchObject({ ok: true, status: 'fee_pending' });

    const due = await delegationFeesDue(db, d.id);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ feeCode: 'event.kumite', amountPaise: 50000, entryNo: res.entryNo });
    const entryId = due[0].entryId;

    const line = (over: Record<string, unknown> = {}) => ({ kind: 'event_entry', refType: 'event_entry', refId: entryId, feeCode: 'event.kumite', ...over });
    await expect(assertEntryLinesPayable(db, [line({ feeCode: 'event.kata' })])).rejects.toThrow(/own category's fee/);
    await expect(assertEntryLinesPayable(db, [line(), line()])).rejects.toThrow(/twice/);
    await expect(assertEntryLinesPayable(db, [line({ refId: undefined })])).rejects.toThrow(EntryFeeError);
    await expect(assertEntryLinesPayable(db, [line({ refId: 999999 })])).rejects.toThrow(/not on the register/);
    await assertEntryLinesPayable(db, [line()]);                 // the right fee for a live entry passes
    await assertEntryLinesPayable(db, [{ kind: 'product', variantId: 1 } as any]);   // other lines pass untouched

    const order = await createOrder(db, null, { email: 'team@example.in', lines: [{ ...line(), description: 'Entry fee' } as any] });
    expect(order.totalPaise).toBeGreaterThanOrEqual(50000);
    const payment = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, captured({ providerOrderId: payment.providerOrderId, amountPaise: order.totalPaise }));

    const [after] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entryId));
    expect(after.status).toBe('confirmed');
    expect(after.orderId).toBe(order.id);
    expect(await entryFeesDue(db, [entryId])).toHaveLength(0);
    await expect(assertEntryLinesPayable(db, [line()])).rejects.toThrow(/already been paid/);
  });

  it('a payment for the wrong fee does not clear the entry, even if it reached an order', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, '2027'));
    const [team] = await db.select().from(s.eventCategories).where(and(eq(s.eventCategories.eventId, ev.id), eq(s.eventCategories.code, 'SEN-M-KAT')));
    const a = await athlete('Underpayer');
    const [entry] = await db.insert(s.eventEntries).values({ entryNo: `MMAKF-ENT-2026-${crypto.randomInt(100000, 999999)}`, eventId: ev.id, categoryId: team.id, personId: a.id, dojoId: DOJO, stateUnitId: JH, status: 'fee_pending' }).returning();
    // The checkout would refuse this line; an order made some other way is still checked when the money arrives.
    const order = await createOrder(db, null, { email: 'x@example.in', lines: [{ kind: 'event_entry', refType: 'event_entry', refId: entry.id, feeCode: 'event.kumite', description: 'Wrong fee' } as any] });
    const payment = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, captured({ providerOrderId: payment.providerOrderId, amountPaise: order.totalPaise }));
    const [ent] = await db.select().from(s.entitlements).where(eq(s.entitlements.orderId, order.id));
    expect(ent.status).toBe('blocked');
    expect(ent.reason).toMatch(/charged event\.kata/);
    const [after] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entry.id));
    expect(after.status).toBe('fee_pending');
  });
});

describe('the doors are wired', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('the checkout checks entry lines before an order exists', () => {
    const src = read('src/pages/api/payments/checkout.ts');
    expect(src.indexOf('assertEntryLinesPayable(')).toBeGreaterThan(0);
    expect(src.indexOf('assertEntryLinesPayable(')).toBeLessThan(src.indexOf('createOrder(db()'));
  });
  it('the team workspace and the individual form both offer the fee', () => {
    expect(read('src/pages/compete/[code].astro')).toContain('delegationFeesDue(');
    expect(read('src/pages/compete/[code].astro')).toContain("from '@/scripts/pay-checkout'");
    expect(read('src/pages/api/event-register.ts')).toContain('entryFeesDue(');
    expect(read('src/pages/events.astro')).toContain("from '@/scripts/pay-checkout'");
  });
  it('the league admin sets an edition up from the form', () => {
    const src = read('src/pages/admin/nkl.astro');
    expect(src).toContain("case 'setup-edition'");
    expect(src).toContain('setupEdition(db(), ctx,');
  });
});

describe('awards and prize money', () => {
  it('are proposed by the office, approved and published by the sanctioning authority, and shown only once published', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, '2027'));
    await expect(proposeAward(db, ctx(national), { eventId: ev.id, kind: 'prize_money', title: 'Senior kumite winners' })).rejects.toThrow(/needs an amount/);
    await expect(proposeAward(db, ctx(national), { eventId: ev.id, kind: 'medal', title: 'Medals', amountPaise: 100 })).rejects.toThrow(/Only prize money/);
    const list = await proposeAward(db, ctx(compAdmin), { eventId: ev.id, kind: 'prize_money', title: 'Senior kumite winners', amountPaise: 2500000, detail: 'Each Senior kumite category winner' });
    const prize = list[list.length - 1];
    expect(prize).toMatchObject({ status: 'proposed', amountPaise: 2500000 });
    await proposeAward(db, ctx(national), { eventId: ev.id, kind: 'medal', title: 'Gold, silver and bronze medals in every category' });

    const read = async () => (await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id)))[0];
    expect(publicAwards(await read())).toHaveLength(0);                       // proposed is never public
    await expect(setAwardStatus(db, ctx(compAdmin), { eventId: ev.id, awardId: prize.id, status: 'approved' })).rejects.toThrow();
    await expect(setAwardStatus(db, ctx(national), { eventId: ev.id, awardId: prize.id, status: 'published' })).rejects.toThrow(/Approve the award/);
    await setAwardStatus(db, ctx(national), { eventId: ev.id, awardId: prize.id, status: 'approved' });
    expect(publicAwards(await read())).toHaveLength(0);                       // approved is not yet public
    await setAwardStatus(db, ctx(national), { eventId: ev.id, awardId: prize.id, status: 'published' });
    const shown = publicAwards(await read());
    expect(shown.map((a) => a.title)).toEqual(['Senior kumite winners']);
    await expect(removeAward(db, ctx(national), { eventId: ev.id, awardId: prize.id })).rejects.toThrow(/taken back to proposed/);
  });

  it('the questions page answers from the record: proposed stays proposed, unannounced stays unannounced, no superlatives', async () => {
    const [ev] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.editionLabel, '2027'));
    const view = publicEdition(ev);
    const base = { title: 'National Karate League 2027', code: ev.code, facts: view.facts, registrationOpen: true, registrationClosesAt: null, ageGroups: ['Under 14', 'Senior'], categoryCount: 14, hasTeamCategories: true, fees: [{ label: 'Kata event entry', amountPaise: 50000 }] };
    const none = editionFaq({ ...base, awards: [] });
    const text = (f: any[]) => f.map((x) => `${x.q} ${x.a}`).join(' ');
    expect(text(none)).toContain('is proposed for 9 April 2027 – 11 April 2027');
    expect(text(none)).toContain('Guwahati, Assam is the proposed host city');
    expect(text(none)).toContain('announced on this page once the federation approves them');
    expect(text(none)).toContain(`www.mmakf.in/compete/${ev.code}`);
    expect(text(none)).toContain('Kata event entry: ₹500');
    const withPrize = editionFaq({ ...base, awards: publicAwards(ev) });
    expect(text(withPrize)).toContain('Yes: Senior kumite winners (₹25,000)');
    expect(text(withPrize)).not.toMatch(/\bbest\b|highest|world'?s|biggest|largest|number one|no\. ?1/i);
  });

  it('the edition page names the edition once and answers its questions in structured data', () => {
    const src = readFileSync('src/pages/national-karate-league/[code].astro', 'utf8');
    expect(src).toContain('!v.title.includes(v.editionLabel)');
    expect(src).toContain('faqGraph(faq)');
    expect(src).toContain('publicAwards(found.event)');
    expect(src).toContain('/compete/${encodeURIComponent(v.code)}');
  });
});

