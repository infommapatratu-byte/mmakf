// National Karate League, phase A (docs/NKL-IMPLEMENTATION-PLAN.md):
// series settings and confirmed facts, participation policies and their
// acceptance, delegations, the withdrawal and substitution workflow, and the
// weigh-in log. Against every migration, on a throwaway PGlite.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, and } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { createEvent, transitionEvent, sanctionEvent, addCategory, enterEvent, checkIn, submitPublicEntry, entryOpenCatalogue } from '../src/db/competition';
import { generateDraw, publishDraw } from '../src/db/draws';
import {
  setSeriesSettings, publicEdition, seriesEditions, draftPolicy, approvePolicy, acceptPolicy, hasAcceptedPolicy,
  createDelegation, addDelegationMember, submitDelegation, decideDelegation, enterForDelegation, delegationDashboard, eventDelegations,
  editionReadiness,
} from '../src/db/nkl';
import { requestWithdrawal, reviewWithdrawal, decideWithdrawal, closeWithdrawal, eventWithdrawals } from '../src/db/withdrawals';
import { cloneEventConfiguration } from '../src/db/event-clone';
import {
  registerScale, recordWeighing, correctWeighing, requestException, decideException, weighInBoard, weightOutcome,
} from '../src/db/weigh-in';
import type { Principal } from '../src/lib/rbac';

let db: any, JH: number, DOJO_A: number, DOJO_B: number, PRES_P: number, OFFICIAL: number;
const NOW = new Date('2026-12-01T06:00:00Z');
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const president: Principal = { userId: 2, label: 'president', bindings: [{ role: 'PRESIDENT', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
let manager: Principal;
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;

async function athlete(name: string, over: { dob?: string; gender?: string; dojoId?: number } = {}) {
  const p = await createPerson(db, ctx(national), { fullName: name, stateUnitId: JH, dojoId: over.dojoId ?? DOJO_A } as any);
  await db.update(s.persons).set({ status: 'active', dob: over.dob ?? '2005-05-05', gender: over.gender ?? 'male' }).where(eq(s.persons.id, p.id));
  // Valid long past the suite's own dates, so nothing here expires.
  await db.insert(s.memberships).values({ personId: p.id, category: 'athlete', validFrom: '2026-01-01', validTo: '2099-12-31', status: 'active' as any });
  return p;
}

async function openEvent(cats: Array<Record<string, unknown>>) {
  const ev = await createEvent(db, ctx(national), { title: 'National Karate League 2027', kind: 'national_championship', startsOn: '2027-02-01', endsOn: '2027-02-02', stateUnitId: JH, venue: 'Ranchi Indoor Stadium', city: 'Ranchi' } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'technical_review', reason: 'ready' }, NOW);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'sanction_review', reason: 'cleared' }, NOW);
  await sanctionEvent(db, ctx(president), { eventId: ev.id, sanctionedByPersonId: PRES_P, sanctionReference: 'MMAKF/SANC/NKL/2027' }, NOW);
  const categories = [];
  for (const c of cats) {
    categories.push(await addCategory(db, ctx(national), { eventId: ev.id, code: `C-${Math.random().toString(36).slice(2, 7).toUpperCase()}`, label: 'Senior Male Kumite -75kg', discipline: 'kumite', gender: 'male', ...c } as any));
  }
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'published', reason: 'published' }, NOW);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'registration_open', reason: 'open' }, NOW);
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id));
  return { event, categories };
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  [{ id: DOJO_A }] = await db.insert(s.dojos).values({ code: 'DJ-A', name: 'Ranchi Academy', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  [{ id: DOJO_B }] = await db.insert(s.dojos).values({ code: 'DJ-B', name: 'Bokaro Dojo', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  PRES_P = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
  OFFICIAL = (await createPerson(db, ctx(national), { fullName: 'Weigh-in Official', stateUnitId: JH } as any)).id;
  manager = { userId: 40, label: 'dojo-admin', bindings: [{ role: 'DOJO_ADMIN', scopeType: 'dojo', scopeId: DOJO_A }] };
}, 120_000);

describe('an NKL edition and its public facts', () => {
  it('shows a fact only once it is confirmed', async () => {
    const { event } = await openEvent([{}]);
    await setSeriesSettings(db, ctx(national), event.id, { seriesCode: 'nkl', editionLabel: '2027', factStatus: { venue: 'proposed', dates: 'confirmed', city: 'confirmed' } });
    const [row] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, event.id));
    const view = publicEdition(row);
    expect(row.seriesCode).toBe('NKL');
    expect(view.facts.venue).toMatchObject({ confirmed: false, value: null });
    expect(view.facts.city).toMatchObject({ confirmed: true, value: 'Ranchi' });
    expect(view.confirmedStart).toBe('2027-02-01');
    expect((await seriesEditions(db)).map((e: any) => e.id)).toContain(event.id);
    await expect(setSeriesSettings(db, ctx(national), event.id, { weightToleranceGrams: -5 })).rejects.toThrow(/tolerance/);
    await expect(setSeriesSettings(db, ctx(national), event.id, { factStatus: { venue: 'maybe' as any } })).rejects.toThrow(/confirmed or proposed/);
  });
});

describe('the participation policy', () => {
  it('cannot be accepted until approved; acceptance records version, time and account', async () => {
    const { event } = await openEvent([{}]);
    await setSeriesSettings(db, ctx(national), event.id, { policyCode: 'NKL-TEST-1' });
    const v1 = await draftPolicy(db, ctx(national), { code: 'NKL-TEST-1', version: '1', title: 'Withdrawal, refund and substitution', body: 'Entry fees are generally non-refundable…' });
    const a = await athlete('Policy Athlete');
    await expect(acceptPolicy(db, ctx(manager), { eventId: event.id, acceptedName: 'Policy Athlete', personId: a.id })).rejects.toThrow(/not been approved/);
    await expect(approvePolicy(db, ctx(compAdmin), { policyId: v1.id, note: 'x' })).rejects.toThrow();
    await approvePolicy(db, ctx(president), { policyId: v1.id, note: 'Approved by the Competition Directorate, 1 Dec 2026' });
    const { acceptance, policy } = await acceptPolicy(db, ctx(manager), { eventId: event.id, acceptedName: 'Policy Athlete', personId: a.id }, NOW);
    expect(acceptance).toMatchObject({ policyId: v1.id, userId: 40, acceptedName: 'Policy Athlete' });
    expect(policy.version).toBe('1');
    expect((await hasAcceptedPolicy(db, { eventId: event.id, personId: a.id })).accepted).toBe(true);
    // A new approved version must be accepted again.
    const v2 = await draftPolicy(db, ctx(national), { code: 'NKL-TEST-1', version: '2', title: 'Withdrawal, refund and substitution', body: 'Revised.' });
    await approvePolicy(db, ctx(president), { policyId: v2.id, note: 'Revision approved' });
    expect((await hasAcceptedPolicy(db, { eventId: event.id, personId: a.id })).accepted).toBe(false);
    await expect(draftPolicy(db, ctx(national), { code: 'NKL-TEST-1', version: '2', title: 't', body: 'b' })).rejects.toThrow(/never edited/);
  });
});

describe('delegations', () => {
  it('a manager runs their own delegation; entries go through eligibility, with exact reasons', async () => {
    const { event, categories } = await openEvent([{ minAgeYears: 18, maxAgeYears: 40 }]);
    await setSeriesSettings(db, ctx(national), event.id, { policyCode: 'NKL-TEST-D' });
    const p = await draftPolicy(db, ctx(national), { code: 'NKL-TEST-D', version: '1', title: 'Policy', body: 'Text' });
    await approvePolicy(db, ctx(president), { policyId: p.id, note: 'ok' });
    const d = await createDelegation(db, ctx(manager), { eventId: event.id, name: 'Ranchi Academy', organisationKind: 'dojo', dojoId: DOJO_A });
    expect(d.code).toMatch(/^MMAKF-DEL-/);
    const adult = await athlete('Adult Fighter');
    const child = await athlete('Too Young', { dob: '2015-01-01' });
    const coach = await athlete('Coach Ravi');
    const elsewhere = await athlete('Bokaro Athlete', { dojoId: DOJO_B });
    await addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: adult.id, role: 'athlete' });
    await addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: child.id, role: 'athlete' });
    await expect(addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: elsewhere.id, role: 'athlete' })).rejects.toThrow(/not registered with this delegation’s dojo/);
    await expect(submitDelegation(db, ctx(manager), d.id)).rejects.toThrow(/coach or a team manager/);
    await addDelegationMember(db, ctx(manager), { delegationId: d.id, personId: coach.id, role: 'coach' });
    await submitDelegation(db, ctx(manager), d.id);
    await expect(enterForDelegation(db, ctx(manager), { delegationId: d.id, entries: [{ categoryId: categories[0].id, personId: adult.id }] })).rejects.toThrow(/must be approved/);
    await expect(decideDelegation(db, ctx(national), { delegationId: d.id, decision: 'reject' })).rejects.toThrow(/Say why/);
    await decideDelegation(db, ctx(national), { delegationId: d.id, decision: 'approve' });
    await expect(enterForDelegation(db, ctx(manager), { delegationId: d.id, entries: [{ categoryId: categories[0].id, personId: adult.id }] })).rejects.toThrow(/Accept the participation policy/);
    await acceptPolicy(db, ctx(manager), { eventId: event.id, acceptedName: 'Coach Ravi', delegationId: d.id });
    const results = await enterForDelegation(db, ctx(manager), { delegationId: d.id, entries: [
      { categoryId: categories[0].id, personId: adult.id },
      { categoryId: categories[0].id, personId: child.id },
      { categoryId: categories[0].id, personId: elsewhere.id },
    ] });
    expect(results[0]).toMatchObject({ ok: true });
    expect(results[1].ok).toBe(false);
    expect(results[1].reason).toMatch(/age|years/i);
    expect(results[2]).toMatchObject({ ok: false, reason: 'Every competitor must be an athlete of this delegation.' });
    const dash = await delegationDashboard(db, manager, d.id);
    expect(dash.members).toHaveLength(3);
    // A refused entry leaves no row behind, only its reasons.
    expect(dash.entries.map((e: any) => e.status)).toEqual(['confirmed']);
    // The office's list counts each delegation's own athletes and entries (the subquery once read its own ids, so every count was 0).
    expect((await eventDelegations(db, national, event.id)).find((x: any) => x.id === d.id)).toMatchObject({ athletes: 2, entries: 1 });
    // An athlete is in one delegation per event.
    const d2 = await createDelegation(db, ctx(national), { eventId: event.id, name: 'Jharkhand State', organisationKind: 'state', stateUnitId: JH });
    await expect(addDelegationMember(db, ctx(national), { delegationId: d2.id, personId: adult.id, role: 'athlete' })).rejects.toThrow(/already an athlete of Ranchi Academy/);
  });
});

describe('withdrawal and substitution', () => {
  it('a plain withdrawal is recorded against the deadline and, once approved, withdraws the entry', async () => {
    const { event, categories } = await openEvent([{}]);
    await setSeriesSettings(db, ctx(national), event.id, { withdrawalDeadlineAt: '2027-01-30T06:30:00Z' });
    const a = await athlete('Withdrawing Athlete');
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    const w = await requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'Injured in training', evidence: [{ label: 'Doctor’s note' }] }, NOW);
    expect(w).toMatchObject({ status: 'withdrawal_requested', phase: 'before_draw', withdrawalDeadlineMet: true });
    expect(w.ref).toMatch(/^MMAKF-WDR-/);
    await expect(requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'again' }, NOW)).rejects.toThrow(/already an open/);
    await reviewWithdrawal(db, ctx(national), w.id, NOW);
    // Withdrawing is not a refund ground.
    await expect(decideWithdrawal(db, ctx(national), { withdrawalId: w.id, decision: 'approve', note: 'n', refund: { basis: 'withdrew', amountPaise: 100 } }, NOW)).rejects.toThrow(/Withdrawing is not one of them/);
    const done = await decideWithdrawal(db, ctx(national), { withdrawalId: w.id, decision: 'approve' }, NOW);
    expect(done.status).toBe('approved');
    const [after] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entry.id));
    expect(after.status).toBe('withdrawn');
    expect((await closeWithdrawal(db, ctx(national), { withdrawalId: w.id })).status).toBe('closed');
    const list = await eventWithdrawals(db, national, event.id);
    expect(list[0]).toMatchObject({ athlete: 'Withdrawing Athlete', statusLabel: 'Closed' });
  });

  it('an ineligible replacement is refused at once, with the reasons, and nothing is recorded', async () => {
    const { event, categories } = await openEvent([{ gender: 'male' }]);
    const a = await athlete('Original Athlete');
    const wrong = await athlete('Wrong Division', { gender: 'female' });
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    await expect(requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'Exams', replacementPersonId: wrong.id }, NOW))
      .rejects.toThrow(/not eligible for/);
    expect((await db.select().from(s.entryWithdrawals).where(eq(s.entryWithdrawals.eventId, event.id)))).toHaveLength(0);
  });

  it('no replacement after the substitution deadline', async () => {
    const { event, categories } = await openEvent([{}]);
    await setSeriesSettings(db, ctx(national), event.id, { substitutionDeadlineAt: '2026-11-30T00:00:00Z' });
    const a = await athlete('Late Original');
    const b = await athlete('Late Replacement');
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    await expect(requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'Late', replacementPersonId: b.id }, NOW)).rejects.toThrow(/substitution deadline passed/);
    expect((await requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'Late' }, NOW)).status).toBe('withdrawal_requested');
  });

  it('before the draw a replacement takes the entry, with the fee carried over', async () => {
    const { categories } = await openEvent([{}]);
    const a = await athlete('Replaced Athlete');
    const b = await athlete('Replacement Athlete');
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    const w = await requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'Family emergency', replacementPersonId: b.id }, NOW);
    expect(w.status).toBe('replacement_requested');
    const done = await decideWithdrawal(db, ctx(national), { withdrawalId: w.id, decision: 'approve' }, NOW);
    expect(done.status).toBe('replacement_approved');
    const [fresh] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, done.replacementEntryId));
    expect(fresh).toMatchObject({ personId: b.id, status: 'confirmed', replacesEntryId: entry.id });
    const [old] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entry.id));
    expect(old.status).toBe('withdrawn');
    expect(old.withdrawnReason).toMatch(/Replaced by MMAKF-ENT-/);
  });

  it('after the draw a replacement needs the stricter approval, and takes the bouts not yet started', async () => {
    const { event, categories } = await openEvent([{ drawFormat: 'single_elimination' }]);
    const people = [await athlete('Drawn One'), await athlete('Drawn Two'), await athlete('Drawn Three'), await athlete('Drawn Four')];
    const entries = [];
    for (const p of people) entries.push(await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: p.id }, NOW));
    await transitionEvent(db, ctx(national), { eventId: event.id, to: 'registration_closed', reason: 'closed' }, NOW);
    const { draw } = await generateDraw(db, ctx(national), { categoryId: categories[0].id, seed: 'nkl-test' }, NOW);
    await publishDraw(db, ctx(national), draw.id, NOW);
    const sub = await athlete('Late Substitute');
    const w = await requestWithdrawal(db, ctx(national), { entryId: entries[0].id, reason: 'Injury', replacementPersonId: sub.id }, NOW);
    expect(w.phase).toBe('after_draw');
    await expect(decideWithdrawal(db, ctx(compAdmin), { withdrawalId: w.id, decision: 'approve' }, NOW)).rejects.toThrow();
    const done = await decideWithdrawal(db, ctx(national), { withdrawalId: w.id, decision: 'approve' }, NOW);
    const ms = await db.select().from(s.matches).where(eq(s.matches.categoryId, categories[0].id));
    const sides = ms.flatMap((m: any) => [m.redEntryId, m.blueEntryId]);
    expect(sides).toContain(done.replacementEntryId);
    expect(sides).not.toContain(entries[0].id);
  });

  it('a refund is recorded only under a listed exception', async () => {
    const { categories } = await openEvent([{}]);
    const a = await athlete('Cancelled Category Athlete');
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    const w = await requestWithdrawal(db, ctx(national), { entryId: entry.id, reason: 'The organiser cancelled the category' }, NOW);
    const done = await decideWithdrawal(db, ctx(national), { withdrawalId: w.id, decision: 'approve', note: 'Category cancelled for lack of entries', refund: { basis: 'category_cancelled', amountPaise: 150000 } }, NOW);
    expect(done).toMatchObject({ refundBasis: 'category_cancelled', refundAmountPaise: 150000 });
  });
});

describe('the weigh-in log', () => {
  it('official weights need a calibrated scale; failures, corrections and exceptions are all on the record', async () => {
    const { event, categories } = await openEvent([{ maxWeightGrams: 75000 }]);
    await setSeriesSettings(db, ctx(national), event.id, { weightToleranceGrams: 200 });
    const a = await athlete('Weighed Athlete');
    const entry = await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);
    await transitionEvent(db, ctx(national), { eventId: event.id, to: 'registration_closed', reason: 'closed' }, NOW);
    await transitionEvent(db, ctx(national), { eventId: event.id, to: 'check_in', reason: 'day one' }, NOW);
    // An unofficial check never moves the entry.
    const u = await recordWeighing(db, ctx(national), { entryId: entry.id, kind: 'unofficial', grams: 76000, operatorPersonId: OFFICIAL }, NOW);
    expect(u.outcome).toBe('failed');
    await checkIn(db, ctx(national), entry.id, NOW);
    await expect(recordWeighing(db, ctx(national), { entryId: entry.id, kind: 'official', grams: 75100, scaleCode: 'S1', operatorPersonId: OFFICIAL }, NOW)).rejects.toThrow(/not registered/);
    await registerScale(db, ctx(national), { eventId: event.id, code: 's2', label: 'Spare scale' });
    await expect(recordWeighing(db, ctx(national), { entryId: entry.id, kind: 'official', grams: 75100, scaleCode: 'S2', operatorPersonId: OFFICIAL }, NOW)).rejects.toThrow(/no calibration record/);
    await registerScale(db, ctx(national), { eventId: event.id, code: 's1', label: 'Main scale', calibratedOn: '2026-11-20', certificateRef: 'CAL-778', checkWeightGrams: 50000, checkReadingGrams: 50000 });
    // Within the 200 g tolerance.
    const first = await recordWeighing(db, ctx(national), { entryId: entry.id, kind: 'official', grams: 75150, scaleCode: 'S1', operatorPersonId: OFFICIAL }, NOW);
    expect(first.outcome).toBe('passed');
    expect(first.entry.status).toBe('weighed_in');
    // The figure was mis-keyed: a correction keeps the original.
    const fixed = await correctWeighing(db, ctx(national), { recordId: first.record.id, grams: 75400, reason: 'Operator keyed 75150; the scale read 75400' }, NOW);
    expect(fixed.outcome).toBe('failed');
    const records = await db.select().from(s.weighInRecords).where(eq(s.weighInRecords.entryId, entry.id));
    expect(records.find((r: any) => r.id === first.record.id)).toMatchObject({ grams: 75150, outcome: 'passed' });
    let board = await weighInBoard(db, national, event.id);
    expect(board.rows[0]).toMatchObject({ status: 'failed_weight', statusLabel: 'Failed weight' });
    const ex = await requestException(db, ctx(national), { entryId: entry.id, reason: 'Scale S1 found reading 300 g heavy at re-check' }, NOW);
    board = await weighInBoard(db, national, event.id);
    expect(board.rows[0].status).toBe('exception_pending');
    await expect(decideException(db, ctx(compAdmin), { exceptionId: ex.id, decision: 'approve', note: 'x' }, NOW)).rejects.toThrow();
    await decideException(db, ctx(president), { exceptionId: ex.id, decision: 'approve', note: 'Scale fault confirmed by the Chief Referee' }, NOW);
    const [after] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entry.id));
    expect(after.status).toBe('weighed_in');
    board = await weighInBoard(db, national, event.id);
    expect(board.rows[0].status).toBe('approved_exception');
    // Weigh-in data is for officials only.
    await expect(weighInBoard(db, manager, event.id)).rejects.toThrow();
  });

  it('applies the tolerance on both sides of the limits', () => {
    expect(weightOutcome(75200, { maxWeightGrams: 75000 }, 200)).toBe('passed');
    expect(weightOutcome(75201, { maxWeightGrams: 75000 }, 200)).toBe('failed');
    expect(weightOutcome(66800, { minWeightGrams: 67000, maxWeightGrams: 75000 }, 200)).toBe('passed');
    expect(weightOutcome(60000, {}, 0)).toBe('no_limit');
  });
});

// NKL-09: the public entry form asks for the event's participation policy.
describe('the public entry form and the participation policy', () => {
  it('takes no entries until a version is approved, then only with acceptance, recorded with the entry', async () => {
    const { event, categories } = await openEvent([{}]);
    await setSeriesSettings(db, ctx(national), event.id, { policyCode: 'NKL-TEST-PUB' });
    const a = await athlete('Public Entrant');
    const [person] = await db.select().from(s.persons).where(eq(s.persons.id, a.id));
    const base = { eventCode: event.code, categoryCode: categories[0].code, federationId: person.federationId, dob: '2005-05-05' };

    // Not offered while the policy is unapproved, and refused if submitted anyway.
    expect((await entryOpenCatalogue(db, NOW)).some((e: any) => e.code === event.code)).toBe(false);
    await expect(submitPublicEntry(db, base, NOW)).rejects.toThrow(/approves its participation policy/);

    const v1 = await draftPolicy(db, ctx(national), { code: 'NKL-TEST-PUB', version: '1', title: 'Withdrawal, refund and substitution policy', body: 'Entry fees are generally non-refundable.' });
    await approvePolicy(db, ctx(president), { policyId: v1.id, note: 'Approved' });
    const offered = (await entryOpenCatalogue(db, NOW)).find((e: any) => e.code === event.code);
    expect(offered?.policy).toMatchObject({ code: 'NKL-TEST-PUB', version: '1', title: 'Withdrawal, refund and substitution policy' });

    await expect(submitPublicEntry(db, base, NOW)).rejects.toThrow(/accept the Withdrawal, refund and substitution policy \(version 1\)/);
    await expect(submitPublicEntry(db, { ...base, policy: { accept: true, name: 'P', version: '1' } }, NOW)).rejects.toThrow(/full name/);
    await expect(submitPublicEntry(db, { ...base, policy: { accept: true, name: 'Public Entrant', version: '0' } }, NOW)).rejects.toThrow(/updated to version 1/);
    // Nothing was written by the refusals.
    expect(await db.select().from(s.eventEntries).where(eq(s.eventEntries.eventId, event.id))).toHaveLength(0);
    expect(await db.select().from(s.policyAcceptances).where(eq(s.policyAcceptances.eventId, event.id))).toHaveLength(0);

    const entered = await submitPublicEntry(db, { ...base, policy: { accept: true, name: 'Parent of the Entrant', actingAs: 'guardian', version: '1' } }, NOW);
    expect(entered.entryNo).toBeTruthy();
    expect(entered.duplicate).toBe(false);
    const accepted = await db.select().from(s.policyAcceptances).where(and(eq(s.policyAcceptances.eventId, event.id), eq(s.policyAcceptances.personId, a.id)));
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({ policyId: v1.id, acceptedName: 'Parent of the Entrant', actingAs: 'guardian', userId: null });
    expect((await hasAcceptedPolicy(db, { eventId: event.id, personId: a.id })).accepted).toBe(true);

    // The same entry again is the same entry, and no second acceptance.
    const again = await submitPublicEntry(db, { ...base, policy: { accept: true, name: 'Parent of the Entrant', actingAs: 'guardian', version: '1' } }, NOW);
    expect(again).toMatchObject({ duplicate: true, entryNo: entered.entryNo });
    expect(await db.select().from(s.policyAcceptances).where(eq(s.policyAcceptances.eventId, event.id))).toHaveLength(1);
  });

  it('an event without a policy takes entries as before, and the catalogue offers it', async () => {
    const { event, categories } = await openEvent([{}]);
    const a = await athlete('No Policy Entrant');
    const [person] = await db.select().from(s.persons).where(eq(s.persons.id, a.id));
    const offered = (await entryOpenCatalogue(db, NOW)).find((e: any) => e.code === event.code);
    expect(offered).toMatchObject({ policy: null, policyPending: false });
    const r = await submitPublicEntry(db, { eventCode: event.code, categoryCode: categories[0].code, federationId: person.federationId, dob: '2005-05-05' }, NOW);
    expect(r.entryNo).toBeTruthy();
  });

  it('the events page form sends what the engine takes', () => {
    const page = readFileSync('src/pages/events.astro', 'utf8');
    expect(page).toContain('entryOpenCatalogue(');
    expect(page).toContain('JSON.stringify({ eventCode, categoryCode, federationId: f.get(\'federationId\'), dob: f.get(\'dob\'), policy })');
    expect(page).not.toMatch(/name="phone"/);
    expect(readFileSync('src/pages/api/event-register.ts', 'utf8')).toContain('policy: body.policy');
  });
});

// NKL-10: the readiness checklist reads the edition's own records.
describe('edition readiness', () => {
  it('separates the office\'s work from the federation\'s decisions, and moves as the records do', async () => {
    const { event } = await openEvent([{ maxWeightGrams: 75000 }, { label: 'Senior Male Kumite Open' }]);
    let r = await editionReadiness(db, national, event.id, NOW);
    const state = (key: string) => r.checks.find((c) => c.key === key)?.state;
    expect(state('sanction')).toBe('done');
    expect(state('fact-dates')).toBe('decision');
    expect(state('policy')).toBe('todo');
    expect(state('categories')).toBe('done');
    expect(state('weights')).toBe('done');          // the open category is marked open
    expect(state('fees')).toBe('decision');         // no category has an entry fee
    expect(state('tatamis')).toBe('todo');
    expect(state('scales')).toBe('todo');
    expect(state('officials')).toBe('todo');
    expect(r.decisions).toBeGreaterThan(0);

    await setSeriesSettings(db, ctx(national), event.id, { policyCode: 'NKL-TEST-R', factStatus: { dates: 'confirmed', venue: 'confirmed', city: 'confirmed' }, weightToleranceGrams: 200 });
    r = await editionReadiness(db, national, event.id, NOW);
    expect(state('fact-dates')).toBe('done');
    expect(state('policy')).toBe('decision');       // set, not yet approved
    expect(state('tolerance')).toBe('done');
    const v = await draftPolicy(db, ctx(national), { code: 'NKL-TEST-R', version: '1', title: 'Policy', body: 'Text' });
    await approvePolicy(db, ctx(president), { policyId: v.id, note: 'ok' });
    await registerScale(db, ctx(national), { eventId: event.id, code: 'S1', label: 'Scale 1', calibratedOn: '2026-11-30', certificateRef: 'CAL-1' } as any);
    r = await editionReadiness(db, national, event.id, NOW);
    expect(state('policy')).toBe('done');
    expect(state('scales')).toBe('done');

    // An unweighed, un-open kumite category is the office's to fix.
    await addCategory(db, ctx(national), { eventId: event.id, code: 'C-NOWEIGHT', label: 'Senior Male Kumite', discipline: 'kumite', gender: 'male' } as any);
    r = await editionReadiness(db, national, event.id, NOW);
    expect(state('weights')).toBe('todo');

    // Readable only with competition:read in the event's scope.
    const outsider: Principal = { userId: 99, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
    await expect(editionReadiness(db, outsider, event.id, NOW)).rejects.toThrow();
  });
});

// EVT-01: a new edition from an earlier one's configuration, and nothing else.
describe('cloning an event configuration', () => {
  it('copies settings and categories, moves birth-year limits, and never copies people, entries, sanction or deadlines', async () => {
    const { event, categories } = await openEvent([
      { label: 'Cadet Male Kumite -61kg', maxWeightGrams: 61000, bornOnOrAfter: '2010-01-01', bornOnOrBefore: '2011-12-31', feeCode: 'event.entry.individual' },
      { label: 'Senior Female Kata', discipline: 'kata', gender: 'female', minAgeYears: 18 },
    ]);
    await setSeriesSettings(db, ctx(national), event.id, {
      seriesCode: 'NKL', editionLabel: '2027', policyCode: 'NKL-TEST-C', weightToleranceGrams: 200, substitutionAfterDraw: 'never',
      withdrawalDeadlineAt: new Date('2027-01-20T12:30:00Z'), factStatus: { dates: 'confirmed', venue: 'confirmed', city: 'confirmed' },
    });
    const a = await athlete('Cloned Not', { dob: '2010-06-01' });
    await enterEvent(db, ctx(national), { categoryId: categories[0].id, personId: a.id }, NOW);

    const r = await cloneEventConfiguration(db, ctx(national), { sourceEventId: event.id, title: 'National Karate League 2028', startsOn: '2028-02-05', endsOn: '2028-02-06', editionLabel: '2028' });
    expect(r).toMatchObject({ categories: 2, yearsShifted: 1, birthBoundsKept: 0 });
    const n = r.event;
    expect(n).toMatchObject({ status: 'draft', sanctionedAt: null, sanctionReference: null, registrationOpensAt: null, registrationClosesAt: null,
      withdrawalDeadlineAt: null, substitutionDeadlineAt: null, seriesCode: 'NKL', editionLabel: '2028', policyCode: 'NKL-TEST-C',
      weightToleranceGrams: 200, substitutionAfterDraw: 'never', venue: 'Ranchi Indoor Stadium', startsOn: '2028-02-05' });
    expect(n.code).not.toBe(event.code);
    expect(n.factStatus).toEqual({ dates: 'proposed', venue: 'proposed', city: 'proposed' });

    const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, n.id));
    const cadet = cats.find((c: any) => c.label === 'Cadet Male Kumite -61kg');
    expect(cadet).toMatchObject({ maxWeightGrams: 61000, bornOnOrAfter: '2011-01-01', bornOnOrBefore: '2012-12-31', feeCode: 'event.entry.individual', code: categories[0].code });
    expect(cats.find((c: any) => c.label === 'Senior Female Kata')).toMatchObject({ discipline: 'kata', gender: 'female', minAgeYears: 18 });
    expect(await db.select().from(s.eventEntries).where(eq(s.eventEntries.eventId, n.id))).toHaveLength(0);
    expect(await db.select().from(s.eventOfficials).where(eq(s.eventOfficials.eventId, n.id))).toHaveLength(0);

    // Without a new start date, birth-year limits stay as they were, and that is reported.
    const kept = await cloneEventConfiguration(db, ctx(national), { sourceEventId: event.id, title: 'Draft copy' });
    expect(kept).toMatchObject({ yearsShifted: 0, birthBoundsKept: 1 });

    const outsider: Principal = { userId: 98, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
    await expect(cloneEventConfiguration(db, ctx(outsider), { sourceEventId: event.id, title: 'Nope' })).rejects.toThrow();
  });
});
