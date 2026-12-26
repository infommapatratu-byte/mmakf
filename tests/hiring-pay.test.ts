// Pay held against the market, and the parts of a post's pay (Hiring R2).
//
// Owner's specification of 25 December 2026 (Hiring.md, Compensation):
// "Research comparable role, seniority, location and engagement using
// multiple current sources. Store links, dates, currency, period, confidence
// and review date. Flag stale bands and hold unsupported figures for review.
// Separate fixed pay, variable range including zero, commission, benefits,
// target and attainable maximum."
//
//   · the verdict (src/lib/hiring/pay.ts) without a database;
//   · evidence on a real register: proposed until a person accepts it, a
//     rejected source kept with its reason;
//   · a figure the evidence does not back is held: approved only with a
//     written reason, kept with it, and every approval dated for review;
//   · the parts of the pay, checked, undoing the approval when they change,
//     and shown on the job page only once the pay is approved;
//   · the researched sources load as proposed, and only where a super
//     administrator exists.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import {
  payBacking, payPartsProblems, payPartsLines, ageMonths, inPeriod, reviewDateFrom, perPhrase,
  EVIDENCE_MIN_SOURCES, EVIDENCE_MAX_AGE_MONTHS, type Evidence,
} from '../src/lib/hiring/pay';
import { addEvidence, reviewEvidence, evidenceList, evidenceCounts, bandEvidence, minorFrom, heldText, staleApprovals } from '../src/db/pay-evidence';
import {
  createCatalogueVacancy, approveSalary, salarySupport, setPayParts, careerVacancy, savePayScale, approvePayScales, payScalesJudged, setIncentiveRules,
} from '../src/db/recruitment';
import { publishReady } from './helpers/hiring';
import { ForbiddenError, type Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';

const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const hr: Principal = { userId: 50, label: 'hr officer', bindings: bind('HR_OFFICER') };
const recruiter: Principal = { userId: 51, label: 'recruiter', bindings: bind('RECRUITER') };
const approver: Principal = { userId: 52, label: 'approver', bindings: bind('HIRING_APPROVER') };
const chief: Principal = { userId: 53, label: 'chief@example.test', bindings: bind('SUPER_ADMIN') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });
const TODAY = '2026-12-25';

let db: any;
let pg: PGlite;

/** A paid executive post in Finance, at ₹30,000–₹45,000 a month. */
function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Accounts Executive', department: 'Finance and accounts', level: 'Executive',
    employment_type: 'Permanent', openings: '2', country: 'India', state: 'Gujarat', city: 'Ahmedabad',
    work_arrangement: 'On site', international: 'No',
    description: 'Keep the federation\'s books.', responsibilities: 'Record receipts; reconcile the bank every week',
    qualifications: 'A degree in commerce', experience: 'Two years in an accounts office', skills: '',
    reports_to: 'Accounts Manager', salary_currency: 'INR', salary_min: '30000', salary_max: '45000', salary_period: 'month',
    opens_on: '', closes_on: '', authorization_ref: '', ...over,
  };
}

/** A source for executives, in rupees a month, accepted by the approver unless told otherwise. */
async function source(over: Record<string, string> = {}, accept = true) {
  const e = await addEvidence(db, ctx(hr), {
    level: 'executive', roleCompared: 'Accounts executive', location: 'India', sourceName: 'Salary site', url: `https://example.test/${Math.random().toString(36).slice(2)}`,
    sourceDate: '2026-10', currency: 'INR', period: 'month', low: '25000', high: '50000', confidence: 'medium', ...over,
  }, TODAY);
  if (accept) await reviewEvidence(db, ctx(approver), [e.id], 'accepted');
  return e;
}

beforeAll(async () => {
  pg = new PGlite();
  for (const f of MIGRATIONS) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      const t = stmt.trim();
      if (t) await pg.exec(t);
    }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [50, 51, 52, 53]) await db.insert(s.users).values({ id, email: `u${id}@test.invalid`, status: 'active' }).onConflictDoNothing();
});

beforeEach(async () => {
  for (const t of ['job_application_events', 'job_applications', 'vacancy_readiness', 'vacancies', 'recruitment_pay_scales', 'pay_evidence', 'role_bindings', 'domain_events', 'audit_events', 'departments']) {
    await db.execute(`delete from ${t}`);
  }
});

// ─── The verdict, without a database ────────────────────────────────────────

describe('the verdict on a figure', () => {
  const ev = (over: Partial<Evidence> = {}): Evidence => ({ currency: 'INR', period: 'month', lowMinor: 2_500_000, highMinor: 5_000_000, sourceDate: '2026-10', confidence: 'medium', status: 'accepted', ...over });
  const fig = { currency: 'INR', period: 'month', minMinor: 3_000_000, maxMinor: 4_500_000 };

  it('backs a figure only with two accepted, current sources in its own currency', () => {
    expect(EVIDENCE_MIN_SOURCES).toBe(2);
    expect(payBacking(fig, [], TODAY).state).toBe('none');
    expect(payBacking(fig, [ev({ status: 'proposed' })], TODAY)).toMatchObject({ state: 'awaiting', awaiting: 1 });
    // A dollar source waiting for review can never back a rupee figure, so it is not counted as waiting for it.
    expect(payBacking(fig, [ev({ status: 'proposed', currency: 'USD' })], TODAY)).toMatchObject({ state: 'none', awaiting: 0 });
    expect(payBacking(fig, [ev()], TODAY).state).toBe('thin');
    expect(payBacking(fig, [ev(), ev({ lowMinor: 2_800_000, highMinor: 4_600_000 })], TODAY)).toMatchObject({ state: 'supported', sources: 2, lowMinor: 2_500_000, highMinor: 5_000_000 });
    // Dollars say nothing about a rupee figure.
    expect(payBacking(fig, [ev({ currency: 'USD' }), ev({ currency: 'USD' })], TODAY).state).toBe('none');
    // A rejected source never counts.
    expect(payBacking(fig, [ev(), ev({ status: 'rejected' })], TODAY).state).toBe('thin');
  });

  it('holds a figure above the market or wholly below it, and flags stale evidence and passed review dates', () => {
    const two = [ev(), ev()];
    expect(payBacking({ ...fig, maxMinor: 5_400_000 }, two, TODAY).state).toBe('supported'); // within a tenth above the top
    expect(payBacking({ ...fig, maxMinor: 5_600_000 }, two, TODAY).state).toBe('unsupported');
    expect(payBacking({ ...fig, minMinor: 1_000_000, maxMinor: 2_000_000 }, two, TODAY).state).toBe('below');
    const old = [ev({ sourceDate: '2024-01' }), ev({ sourceDate: '2024-06' })];
    expect(EVIDENCE_MAX_AGE_MONTHS).toBe(18);
    expect(payBacking(fig, old, TODAY).state).toBe('stale');
    expect(payBacking(fig, two, TODAY, '2026-12-01').state).toBe('stale');
    expect(payBacking(fig, two, TODAY, '2027-06-25').state).toBe('supported');
  });

  it('converts months and years, and compares an hourly rate only with an hourly figure', () => {
    expect(inPeriod(100, 'month', 'year')).toBe(1200);
    expect(inPeriod(1200, 'year', 'month')).toBe(100);
    expect(inPeriod(100, 'hour', 'month')).toBeNull();
    const yearly = [ev({ period: 'year', lowMinor: 30_000_000, highMinor: 60_000_000 }), ev({ period: 'year', lowMinor: 30_000_000, highMinor: 60_000_000 })];
    expect(payBacking(fig, yearly, TODAY)).toMatchObject({ state: 'supported', lowMinor: 2_500_000, highMinor: 5_000_000 });
    expect(payBacking(fig, [ev({ period: 'hour' }), ev({ period: 'hour' })], TODAY).state).toBe('none');
    expect(ageMonths('2026-10', TODAY)).toBe(2);
    expect(ageMonths(null, TODAY)).toBeNull();
    expect(reviewDateFrom('2026-12-25')).toBe('2027-06-25');
    expect(reviewDateFrom('2026-08-31')).toBe('2027-02-28');
    expect([perPhrase('month'), perPhrase('year'), perPhrase('hour'), perPhrase('engagement')]).toEqual(['a month', 'a year', 'an hour', 'for the engagement']);
  });

  it('says a held figure needs a written reason, in words an approver can act on', () => {
    const t = heldText(payBacking(fig, [], TODAY));
    expect(t).toBe('Held for review: No accepted market evidence in this currency and period: add at least two current sources. To approve it all the same, write why (at least 10 characters).');
  });
});

describe('the parts of the pay, without a database', () => {
  const fixed = { currency: 'INR', period: 'month', minMinor: 3_000_000, maxMinor: 4_500_000 };

  it('variable pay runs from zero and says what it is paid for; target and maximum hang together', () => {
    expect(payPartsProblems(fixed, { variableMaxMinor: 1_000_000, variableBasis: 'Fees collected on time', targetMinor: 4_000_000, maxAttainableMinor: 5_500_000 })).toEqual([]);
    expect(payPartsProblems(fixed, { variableMaxMinor: -1 })).toContain('Variable pay cannot be negative.');
    expect(payPartsProblems(fixed, { variableMaxMinor: 1_000_000 })).toContain('Say what the variable pay is paid for, and how delivery is judged.');
    expect(payPartsProblems(fixed, { targetMinor: 2_000_000 })).toContain('The target cannot be below the fixed pay.');
    expect(payPartsProblems(fixed, { targetMinor: 4_000_000, maxAttainableMinor: 3_500_000 })).toContain('The attainable maximum cannot be below the target.');
    expect(payPartsProblems(fixed, { variableMaxMinor: 500_000, variableBasis: 'x', maxAttainableMinor: 6_000_000 }))
      .toContain('The attainable maximum is more than fixed plus variable pay: say what commission makes up the difference.');
  });

  it('reads them out plainly, zero included', () => {
    expect(payPartsLines('INR', 'month', { variableMaxMinor: 1_000_000, variableBasis: 'Fees collected on time', targetMinor: 4_000_000, maxAttainableMinor: 5_500_000, benefits: 'Health cover' })).toEqual([
      { label: 'Variable pay', text: '₹0 to ₹10,000 a month, on what you deliver: Fees collected on time. With no qualifying delivery it can be nothing.' },
      { label: 'At target', text: '₹40,000 a month, fixed and variable together.' },
      { label: 'Most you can earn', text: '₹55,000 a month.' },
      { label: 'Benefits', text: 'Health cover' },
    ]);
  });
});

// ─── Evidence on the register ───────────────────────────────────────────────

describe('market evidence', () => {
  it('is added for review by hiring:write and counts only once hiring:decide accepts it', async () => {
    await expect(addEvidence(db, ctx(approver), { level: 'executive', roleCompared: 'x', location: 'India', sourceName: 'y', url: 'https://example.test/a', currency: 'INR', period: 'month', low: '1', confidence: 'high' }, TODAY))
      .rejects.toBeInstanceOf(ForbiddenError);
    const e = await source({}, false);
    expect(e).toMatchObject({ status: 'proposed', gatheredBy: 'hr officer', lowMinor: 2_500_000, highMinor: 5_000_000 });
    await expect(reviewEvidence(db, ctx(recruiter), [e.id], 'accepted')).rejects.toBeInstanceOf(ForbiddenError);
    expect(await reviewEvidence(db, ctx(approver), [e.id], 'accepted')).toEqual({ changed: 1, skipped: 0 });
    const [row] = await db.select().from(w.payEvidence).where(eq(w.payEvidence.id, e.id));
    expect(row).toMatchObject({ status: 'accepted', reviewedByLabel: 'approver' });
    expect(await evidenceCounts(db)).toEqual({ proposed: 0, accepted: 1, rejected: 0 });
  });

  it('refuses a source without a link, a figure, a sane date or a known level, and the same source twice', async () => {
    const base = { level: 'executive', roleCompared: 'Accounts executive', location: 'India', sourceName: 'S', url: 'https://example.test/same', currency: 'INR', period: 'month', low: '25000', high: '50000', confidence: 'medium' };
    await expect(addEvidence(db, ctx(), { ...base, url: 'example.test' }, TODAY)).rejects.toMatchObject({ code: 'bad_evidence' });
    await expect(addEvidence(db, ctx(), { ...base, low: '', high: '' }, TODAY)).rejects.toMatchObject({ code: 'bad_evidence' });
    await expect(addEvidence(db, ctx(), { ...base, low: '60000' }, TODAY)).rejects.toMatchObject({ message: 'The low end is above the high end.' });
    await expect(addEvidence(db, ctx(), { ...base, sourceDate: '2027-01' }, TODAY)).rejects.toMatchObject({ message: 'The source\'s date is in the future.' });
    await expect(addEvidence(db, ctx(), { ...base, level: 'emperor' }, TODAY)).rejects.toMatchObject({ code: 'bad_evidence' });
    await expect(addEvidence(db, ctx(), { ...base, period: 'week' }, TODAY)).rejects.toMatchObject({ code: 'bad_evidence' });
    await expect(addEvidence(db, ctx(), { ...base, low: 'lots' }, TODAY)).rejects.toMatchObject({ code: 'bad_amount' });
    await addEvidence(db, ctx(), base, TODAY);
    await expect(addEvidence(db, ctx(), base, TODAY)).rejects.toMatchObject({ code: 'duplicate' });
    expect(minorFrom('25,000.5')).toBe(2_500_050);
    expect(minorFrom('')).toBeNull();
  });

  it('a rejected source needs the reason, stays on record and stops counting', async () => {
    const e = await source();
    await expect(reviewEvidence(db, ctx(approver), [e.id], 'rejected')).rejects.toMatchObject({ code: 'reason' });
    await reviewEvidence(db, ctx(approver), [e.id], 'rejected', 'The page shows different figures.');
    const [row] = await db.select().from(w.payEvidence).where(eq(w.payEvidence.id, e.id));
    expect(row).toMatchObject({ status: 'rejected', reviewNote: 'The page shows different figures.' });
    expect(await bandEvidence(db, { level: 'executive' })).toEqual([]);
    expect((await evidenceList(db, { status: 'rejected' })).total).toBe(1);
    // Accepting is for proposed sources: a rejected one is not quietly revived.
    expect(await reviewEvidence(db, ctx(approver), [e.id], 'accepted')).toEqual({ changed: 0, skipped: 1 });
  });

  it('for a band: the level in its department or in any, never another department\'s', async () => {
    await source({ departmentCode: 'FINANCE', url: 'https://example.test/fin' });
    await source({ url: 'https://example.test/any' });
    await source({ departmentCode: 'SECURITY', url: 'https://example.test/sec' });
    const fin = await bandEvidence(db, { level: 'executive', departmentCode: 'FINANCE' });
    expect(fin.map((r: any) => r.url).sort()).toEqual(['https://example.test/any', 'https://example.test/fin']);
    expect((await bandEvidence(db, { level: 'executive' })).map((r: any) => r.url)).toEqual(['https://example.test/any']);
    expect(await bandEvidence(db, { level: 'manager' })).toEqual([]);
  });
});

// ─── Holding unsupported figures ────────────────────────────────────────────

describe('approving pay', () => {
  it('holds a post\'s figure the evidence does not back until the approver writes why, and keeps the reason', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields());
    expect((await salarySupport(db, v.id, TODAY))!.support.state).toBe('none');
    await expect(approveSalary(db, ctx(approver), v.id, undefined, TODAY)).rejects.toMatchObject({ code: 'pay_held', message: expect.stringMatching(/^Held for review: No accepted market evidence/) });
    await expect(approveSalary(db, ctx(approver), v.id, 'fine', TODAY)).rejects.toMatchObject({ code: 'pay_held' });
    await approveSalary(db, ctx(approver), v.id, 'Matches what the Ahmedabad office pays today.', TODAY);
    const [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, v.id));
    expect(row).toMatchObject({ salaryStatus: 'approved', salaryApprovalReason: 'Matches what the Ahmedabad office pays today.', salaryReviewBy: '2027-06-25' });
    const approvals = (await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityType, 'vacancy'))).filter((a: any) => a.action === 'approve');
    expect(approvals[0]).toMatchObject({ reason: 'Matches what the Ahmedabad office pays today.', newValue: expect.objectContaining({ backing: 'none', reviewBy: '2027-06-25' }) });
  });

  it('approves a backed figure without a reason, and holds one above the market', async () => {
    await source({ url: 'https://example.test/1' });
    await source({ url: 'https://example.test/2', low: '28000', high: '46000' });
    const ok = await createCatalogueVacancy(db, ctx(recruiter), fields());
    expect((await salarySupport(db, ok.id, TODAY))!.support).toMatchObject({ state: 'supported', sources: 2 });
    await approveSalary(db, ctx(approver), ok.id, undefined, TODAY);
    const [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, ok.id));
    expect(row).toMatchObject({ salaryStatus: 'approved', salaryApprovalReason: null, salaryReviewBy: '2027-06-25' });

    const high = await createCatalogueVacancy(db, ctx(recruiter), fields({ title: 'Senior Accounts Executive', salary_min: '60000', salary_max: '90000' }));
    await expect(approveSalary(db, ctx(approver), high.id, undefined, TODAY)).rejects.toMatchObject({ code: 'pay_held', message: expect.stringMatching(/above every accepted source/) });
  });

  it('a changed figure loses its approval, its reason and its review date', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields());
    await approveSalary(db, ctx(approver), v.id, 'Matches what the Ahmedabad office pays today.', TODAY);
    const { updateDraftVacancy } = await import('../src/db/recruitment');
    const changed = await updateDraftVacancy(db, ctx(recruiter), v.id, fields({ salary_min: '35000' }));
    expect(changed).toMatchObject({ salaryStatus: 'proposed', salaryApprovalReason: null, salaryReviewBy: null });
  });

  it('holds a pay scale too: the Chief Executive approves it with a reason, or once the evidence backs it', async () => {
    const x = await savePayScale(db, ctx(chief), { level: 'executive', appliesTo: 'all', currency: 'INR', min: '30000', max: '45000', period: 'month' });
    const first = await approvePayScales(db, ctx(chief), [x.id], {}, TODAY);
    expect(first).toEqual({ approved: 0, held: [{ id: x.id, text: expect.stringMatching(/^Held for review:/) }] });
    let [judged] = await payScalesJudged(db, TODAY);
    expect(judged.support.state).toBe('none');
    await source({ url: 'https://example.test/1' });
    await source({ url: 'https://example.test/2' });
    [judged] = await payScalesJudged(db, TODAY);
    expect(judged.support.state).toBe('supported');
    expect(await approvePayScales(db, ctx(chief), [x.id], {}, TODAY)).toEqual({ approved: 1, held: [] });
    const [row] = await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.id, x.id));
    expect(row).toMatchObject({ status: 'approved', approvalReason: null, reviewBy: '2027-06-25' });
    // Past its review date the approved band shows on the desk's "look again" list.
    expect(await staleApprovals(db, TODAY)).toEqual([]);
    expect((await staleApprovals(db, '2027-07-01')).map((r: any) => r.scale.id)).toEqual([x.id]);
  });
});

// ─── The parts of a post's pay ──────────────────────────────────────────────

describe('the parts of a post\'s pay', () => {
  it('are checked, undo the approval when they change, and show on the job page only once the pay is approved', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields());
    await expect(setPayParts(db, ctx(recruiter), v.id, { variableMax: '10000' })).rejects.toMatchObject({ code: 'bad_pay_parts', message: 'Say what the variable pay is paid for, and how delivery is judged.' });
    await expect(setPayParts(db, ctx(recruiter), v.id, { target: '20000' })).rejects.toMatchObject({ message: 'The target cannot be below the fixed pay.' });
    await expect(setPayParts(db, ctx(recruiter), v.id, { variableMax: 'a lot' })).rejects.toMatchObject({ code: 'bad_pay_parts' });
    expect(await setPayParts(db, ctx(recruiter), v.id, { variableMax: '10,000', variableBasis: 'Fees collected on time', target: '40000', maxAttainable: '55000', benefits: 'Health cover' }))
      .toEqual({ changed: true, approvalUndone: false });
    expect(await setPayParts(db, ctx(recruiter), v.id, { variableMax: '10000', variableBasis: 'Fees collected on time', target: '40000', maxAttainable: '55000', benefits: 'Health cover' }))
      .toEqual({ changed: false, approvalUndone: false });
    // Variable pay is earned under rules set out before anyone applies (tests/pay-records.test.ts).
    await setIncentiveRules(db, ctx(recruiter), v.id, {
      title: ['Fees collected'], weight: ['100'], evidence: ['The fee register'], deadline: ['By the 10th'], credit: ['proportional'],
      reviewer: 'Head of finance', partlyPercent: '50', latePercent: '80', payout: 'With the salary', payWithinDays: '30', appealDays: '14',
    });

    await publishReady(db, ctx(chief), [v.id]);
    const page = await careerVacancy(db, v.slug);
    expect(page.payParts.map((p: any) => p.label)).toEqual(['Variable pay', 'At target', 'Most you can earn', 'Benefits']);
    expect(page).not.toHaveProperty('payComponents');

    // On the live post, approved pay is changed by someone who can approve it again.
    await expect(setPayParts(db, ctx(recruiter), v.id, { variableMax: '12000', variableBasis: 'Fees collected on time', target: '40000', maxAttainable: '57000' }))
      .rejects.toMatchObject({ code: 'approver' });
    // Changing a part undoes the approval: the page says "To be confirmed" and shows no parts until it is approved again.
    expect(await setPayParts(db, ctx(chief), v.id, { variableMax: '12000', variableBasis: 'Fees collected on time', target: '40000', maxAttainable: '57000' }))
      .toEqual({ changed: true, approvalUndone: true });
    // A confirmation is of what the post said when it was given: the budget is confirmed again for the new amounts.
    const budget = await db.select().from(w.vacancyReadiness).where(eq(w.vacancyReadiness.vacancyId, v.id));
    expect(budget.filter((r: any) => r.aspect === 'budget').map((r: any) => r.state)).toEqual(['confirmed', 'withdrawn']);
    const after = await careerVacancy(db, v.slug);
    expect(after.salary).toBe('To be confirmed');
    expect(after.payParts).toEqual([]);
  });

  it('an unpaid post has none', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields({ salary_min: '', salary_max: '', salary_period: '' }));
    await db.update(w.vacancies).set({ payKind: 'unpaid' }).where(eq(w.vacancies.id, v.id));
    await expect(setPayParts(db, ctx(recruiter), v.id, { benefits: 'Lunch' })).rejects.toMatchObject({ message: 'An unpaid post has no pay to divide into parts.' });
  });
});

// ─── The researched sources ─────────────────────────────────────────────────

describe('the researched sources (0155)', () => {
  const SQL = readFileSync('drizzle/0155_pay_evidence_research.sql', 'utf8');

  it('load as proposed, only where a super administrator exists, once', async () => {
    await pg.exec(SQL);
    expect(await evidenceCounts(db)).toEqual({ proposed: 0, accepted: 0, rejected: 0 });
    await db.insert(s.roleBindings).values({ userId: 53, role: 'SUPER_ADMIN', scopeType: 'national', status: 'active' } as any);
    await pg.exec(SQL);
    const counts = await evidenceCounts(db);
    expect(counts).toEqual({ proposed: 178, accepted: 0, rejected: 0 });
    await pg.exec(SQL);
    expect(await evidenceCounts(db)).toEqual(counts);
    const rows: any[] = await db.select().from(w.payEvidence);
    expect(rows.every((r) => /^https?:\/\//.test(r.url) && /^[A-Z]{3}$/.test(r.currency) && r.gatheredBy === 'Claude, web research of 25 December 2026')).toBe(true);
    expect(new Set(rows.map((r) => r.market))).toEqual(new Set(['india', 'international']));
    const audit = (await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityType, 'pay_evidence')));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: 53, newValue: { sources: 178, status: 'proposed' } });
  });

  it('back nothing until accepted', async () => {
    await db.insert(s.roleBindings).values({ userId: 53, role: 'SUPER_ADMIN', scopeType: 'national', status: 'active' } as any);
    await pg.exec(SQL);
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields());
    const { support } = (await salarySupport(db, v.id, TODAY))!;
    expect(support.state).toBe('awaiting');
    expect(support.sources).toBe(0);
  });
});

// ─── The desk ───────────────────────────────────────────────────────────────

describe('the desk', () => {
  const page = readFileSync('src/pages/admin/hiring.astro', 'utf8');

  it('asks for the reason only when a figure is held, and keeps each act behind its permission', () => {
    expect(page).toContain("await approveSalary(db(), ctx, num('vacancyId')!, get('reason'), undefined, get('seen'));");
    expect(page).toContain('<input type="hidden" name="seen" value={payFingerprint(vacancy)} />');
    expect(page).toContain("{backing?.support.state !== 'supported' && (");
    expect(page).toContain("'pay-parts': 'hiring:write', 'evidence-add': 'hiring:write', 'evidence-review': 'hiring:decide',");
    expect(page).toContain('Object.fromEntries(ids.map((i) => [i, get(`reason-${i}`)]))');
  });

  it('links every source so a reviewer can open it, without passing the desk\'s address on', () => {
    expect(page).toContain('<a href={e.url} rel="noopener noreferrer nofollow" target="_blank">{e.sourceName}</a>');
  });

  it('the approval centre holds what the evidence does not back and says where to approve it', () => {
    const centre = readFileSync('src/db/approval-centre.ts', 'utf8');
    expect(centre).toContain("if (err?.code !== 'pay_held') throw err;");
    expect(centre).toContain('failed: r.held.map(');
  });
});
