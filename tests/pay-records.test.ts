// One person's pay under the terms they were hired on (Hiring R2):
// incentive rules and milestones on the post, then plans, reviews, milestones,
// appeals and corrections on a real register (src/db/pay-records.ts,
// drizzle/0156_hiring_pay_records.sql).
//
// Owner's specification of 25 December 2026 (Hiring.md, Compensation):
// "Define task weights, evidence, deadlines, reviewer, partial credit,
// quality and payout rules in advance. Zero qualifying delivery may mean zero
// variable incentive. Protect earned wages and statutory rights. For genuine
// independent contracts disclose milestone fees, acceptance, revisions and
// settlement. Never erase earned pay. Record blockers, approved time,
// controllable work, review, appeal and corrections. Integrate existing
// warnings with human review. No penalties for external delays or off-slot
// responses."

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import * as o from '../src/db/operations.schema';
import {
  createCatalogueVacancy, setPayParts, setIncentiveRules, setMilestones, careerVacancy, approveSalary, publicPayParts, payFingerprint, updateDraftVacancy,
  savePayScale, approvePayScales, applyScalesToOpenPosts,
} from '../src/db/recruitment';
import { approvalCounts } from '../src/db/approval-centre';
import { hasPayParts } from '../src/lib/hiring/terms';
import { applyForVacancy, makeOffer, acceptOffer } from '../src/db/workforce';
import { publicationCheck, setPostTerms, confirmedAspects } from '../src/db/hiring-lifecycle';
import {
  createPlan, setPlanTask, fixPlan, withdrawPlan, recordResult, reviewPlan, markPlanPaid,
  startMilestones, submitMilestone, decideMilestone, settleMilestone, cancelMilestone,
  raiseAppeal, decideAppeal, addCorrection, markCorrectionPaid, personPayRecords, myPayRecords, payRecordsDesk, planWarnings, agreedTerms,
} from '../src/db/pay-records';
import { publishReady } from './helpers/hiring';
import { ForbiddenError, type Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';

const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const hr: Principal = { userId: 60, label: 'hr officer', bindings: bind('HR_OFFICER') };
const hr2: Principal = { userId: 61, label: 'second hr officer', bindings: bind('HR_OFFICER') };
const recruiter: Principal = { userId: 62, label: 'recruiter', bindings: bind('RECRUITER') };
const stranger: Principal = { userId: 63, label: 'federation admin', bindings: bind('FEDERATION_ADMIN') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });

// Plans are fixed before their periods start, so "today" is passed in.
const TODAY = '2027-01-10';

let db: any;
let pg: PGlite;

function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Accounts Executive', department: 'Finance and accounts', level: 'Executive',
    employment_type: 'Permanent', openings: '4', country: 'India', state: 'Gujarat', city: 'Ahmedabad',
    work_arrangement: 'On site', international: 'No',
    description: 'Keep the federation\'s books.', responsibilities: 'Record receipts; reconcile the bank every week',
    qualifications: 'A degree in commerce', experience: 'Two years in an accounts office', skills: '',
    reports_to: 'Accounts Manager', salary_currency: 'INR', salary_min: '30000', salary_max: '40000', salary_period: 'month',
    opens_on: '', closes_on: '', authorization_ref: '', ...over,
  };
}
const RULES = {
  title: ['Monthly report', 'Bank reconciliation', ''], weight: ['60', '40', ''], evidence: ['The filed report', 'The signed reconciliation', ''],
  deadline: ['By the 25th', 'By the last day', ''], credit: ['proportional', 'none', 'none'],
  reviewer: 'Head of finance', partlyPercent: '50', latePercent: '80', payout: 'With the next month\'s salary', payWithinDays: '30', appealDays: '14',
};
const MILESTONES = {
  title: ['Syllabus', 'Videos'], fee: ['40000', '15,000'], acceptance: ['The head coach signs it off', 'Ten videos are published'],
  revisions: ['1', '0'], reviewDays: ['7', '5'], payWithinDays: ['15', '10'],
};

let n = 0;
/** Applied, offered and accepted on a post. */
async function hire(slug: string, employmentType = 'permanent') {
  n += 1;
  const r = await applyForVacancy(db, { slug, applicantName: `Worker ${n}`, applicantEmail: `worker${n}@test.invalid`, dateOfBirth: '1996-04-01' } as any);
  const [app] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference));
  const offer = await makeOffer(db, ctx(), { applicationId: app.id, employmentType, proposedStartOn: '2027-01-01' } as any);
  const { employment } = await acceptOffer(db, ctx(), offer.id);
  return employment;
}
/** A login for the hired person, so they can read and appeal their own records. */
async function loginFor(employment: any, roles: any[] = []): Promise<Principal> {
  const [u] = await db.insert(s.users).values({ personId: employment.personId, email: `p${employment.personId}@test.invalid` }).returning({ id: s.users.id });
  return { userId: u.id, label: `person ${employment.personId}`, bindings: roles };
}
const sqlFails = async (q: string) => {
  try { await pg.exec(q); return null; } catch (e: any) { return String(e.message); }
};

let paid: any;
let contract: any;

beforeAll(async () => {
  pg = new PGlite();
  for (const f of MIGRATIONS) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema: { ...s, ...w, ...o } });
  for (const id of [60, 61, 62, 63]) await db.insert(s.users).values({ id, email: `u${id}@test.invalid`, status: 'active' }).onConflictDoNothing();

  // A paid post with variable pay, its rules set before anyone applies.
  paid = await createCatalogueVacancy(db, ctx(), fields());
  await setPayParts(db, ctx(), paid.id, { variableMax: '5000', variableBasis: 'The monthly report and the reconciliation' });
  // An independent contract paid by milestone.
  contract = await createCatalogueVacancy(db, ctx(), fields({
    title: 'Curriculum Writer', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '2',
  }));
}, 120_000);

describe('the post says how its pay is earned before anyone applies', () => {
  it('holds a post with variable pay until its rules are set out', async () => {
    const check = (await publicationCheck(db, [paid.id])).get(paid.id)!;
    expect(check.needs).toContain('Set out how the variable pay is earned: the tasks and their weights, evidence, deadlines, reviewer, partial credit, quality and payout rules.');
  });

  it('checks the rules, keeps them beside the pay parts, and undoes the pay approval when they change', async () => {
    await expect(setIncentiveRules(db, ctx(recruiter), paid.id, { ...RULES, weight: ['60', '30', ''] })).rejects.toMatchObject({ code: 'bad_terms', message: expect.stringMatching(/add up to 90; they must add up to 100/) });
    await expect(setIncentiveRules(db, ctx(stranger), paid.id, RULES)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setIncentiveRules(db, ctx(), contract.id, RULES)).rejects.toMatchObject({ message: expect.stringMatching(/sets out its milestones instead/) });
    await approveSalary(db, ctx(), paid.id, 'Test: no market evidence is held in a test database.');
    const r = await setIncentiveRules(db, ctx(recruiter), paid.id, RULES);
    expect(r).toEqual({ changed: true, approvalUndone: true });
    expect(await setIncentiveRules(db, ctx(recruiter), paid.id, RULES)).toEqual({ changed: false, approvalUndone: false });
    // Changing a pay part keeps the rules.
    await setPayParts(db, ctx(), paid.id, { variableMax: '5000', variableBasis: 'The report and the reconciliation, as the rules say' });
    const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, paid.id));
    expect(v.payComponents.incentive.tasks.map((t: any) => t.weight)).toEqual([60, 40]);
    expect(v.payComponents.variableBasis).toMatch(/as the rules say/);
  });

  it('shows the rules on the job page once the pay is approved', async () => {
    await publishReady(db, ctx(), [paid.id]);
    const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, paid.id));
    paid = v;
    const page = await careerVacancy(db, v.slug);
    const text = page!.payTerms.incentive.map((l: any) => `${l.label}: ${l.text}`).join('\n');
    expect(text).toContain('Up to ₹5,000 a month, shared across 2 tasks by weight and reviewed by Head of finance. With no qualifying delivery it is nothing');
    expect(text).toContain('60%: Monthly report');
    expect(text).toContain('a reply outside your approved hours never counts against you');
    expect((page as any).payComponents).toBeUndefined();
  });

  it('sets out an independent contract\'s milestones, and makes their total the pay', async () => {
    expect((await publicationCheck(db, [contract.id])).get(contract.id)!.needs).toContain("Set out the milestones: each one's fee, what makes it accepted, the revisions included and when it is paid.");
    await expect(setMilestones(db, ctx(), contract.id, { ...MILESTONES, fee: ['forty', '15000'] })).rejects.toMatchObject({ message: 'Milestone 1: the fee is not an amount: write digits, such as 40000.' });
    await expect(setMilestones(db, ctx(), contract.id, { ...MILESTONES, acceptance: ['', 'x'] })).rejects.toMatchObject({ message: expect.stringMatching(/Milestone 1: say what makes it accepted/) });
    await expect(setMilestones(db, ctx(), paid.id, MILESTONES)).rejects.toMatchObject({ message: expect.stringMatching(/Only a post paid by milestone/) });
    const r = await setMilestones(db, ctx(), contract.id, MILESTONES);
    expect(r).toMatchObject({ changed: true, totalMinor: 5_500_000 });
    const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, contract.id));
    expect(v).toMatchObject({ salaryMinMinor: 5_500_000, salaryMaxMinor: 5_500_000, salaryPeriod: 'engagement', salaryStatus: 'proposed' });
    await publishReady(db, ctx(), [contract.id]);
    const [live] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, contract.id));
    contract = live;
    const page = await careerVacancy(db, live.slug);
    expect(page!.salary).toMatch(/55,000 for the engagement/);
    expect(page!.payTerms.milestones).toEqual([
      { label: '1. Syllabus', text: '₹40,000. Accepted when: The head coach signs it off. 1 revision included. Reviewed within 7 days of delivery; paid within 15 days of acceptance.' },
      { label: '2. Videos', text: '₹15,000. Accepted when: Ten videos are published. No revisions included. Reviewed within 5 days of delivery; paid within 10 days of acceptance.' },
      { label: 'All milestones', text: '₹55,000 for the engagement. Each milestone is paid on its own once accepted, and is never taken back.' },
    ]);
  });

  it('keeps a milestone post\'s pay to its milestones: in step, in a real currency, and approved as read', async () => {
    // Pay parts are a paid post's only: a milestone post shows none, and takes none.
    expect(publicPayParts({ payKind: 'milestone', salaryStatus: 'approved', salaryCurrency: 'INR', salaryPeriod: 'engagement', payComponents: { variableMaxMinor: 500_000, variableBasis: 'Reports' } })).toEqual([]);
    await expect(setPayParts(db, ctx(), contract.id, { benefits: 'Lunch on review days' })).rejects.toMatchObject({ code: 'bad_pay_parts', message: expect.stringMatching(/paid its milestones' fees/) });
    // A currency is checked whenever one is typed, with a figure or without.
    const writerFields = fields({ title: 'Grading Writer', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '' });
    await expect(createCatalogueVacancy(db, ctx(), { ...writerFields, salary_currency: 'Rs.' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Salary currency must be a three-letter code/) });
    const writer = await createCatalogueVacancy(db, ctx(), writerFields);
    await setMilestones(db, ctx(), writer.id, MILESTONES);
    // Milestones and the pay kind go together: a post that sets them out stays paid by milestone until they are taken off.
    await expect(setPostTerms(db, ctx(), writer.id, { pay_kind: 'paid' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/only a post paid by milestone has/) });
    // One switched to paid before that check, and corrected to a monthly figure: switched back, its pay is the milestones' total again.
    await db.update(w.vacancies).set({ payKind: 'paid', salaryMinMinor: 3_000_000, salaryMaxMinor: 3_000_000, salaryPeriod: 'month' }).where(eq(w.vacancies.id, writer.id));
    await setPostTerms(db, ctx(), writer.id, { pay_kind: 'milestone' });
    const read = async () => (await db.select().from(w.vacancies).where(eq(w.vacancies.id, writer.id)))[0];
    expect(await read()).toMatchObject({ salaryMinMinor: 5_500_000, salaryMaxMinor: 5_500_000, salaryPeriod: 'engagement', salaryStatus: 'proposed' });
    // Out of step again, with a part kept from when it was paid: the gate says so, approval refuses, and saving the same milestones puts it right.
    await db.update(w.vacancies).set({ salaryMinMinor: 3_000_000, salaryMaxMinor: 3_000_000, salaryPeriod: 'month', payComponents: { ...(await read()).payComponents, benefits: 'Health cover' } }).where(eq(w.vacancies.id, writer.id));
    const gate = async () => (await publicationCheck(db, [writer.id])).get(writer.id)!.needs;
    expect(await gate()).toContain("The pay is not the milestones' total: save the milestones again.");
    await expect(approveSalary(db, ctx(), writer.id, 'Test: no market evidence is held in a test database.')).rejects.toMatchObject({ code: 'out_of_step' });
    expect(await setMilestones(db, ctx(), writer.id, MILESTONES)).toMatchObject({ changed: true, totalMinor: 5_500_000 });
    expect(await gate()).not.toContain("The pay is not the milestones' total: save the milestones again.");
    // A milestone post is paid its fees and nothing else: the part kept from when it was paid is gone.
    expect(Object.keys((await read()).payComponents)).toEqual(['milestones']);
    expect(await setMilestones(db, ctx(), writer.id, MILESTONES)).toMatchObject({ changed: false });
    // The approval form carries the pay as the approver read it: a change made since is read first.
    const seen = payFingerprint(await read());
    expect(seen).toMatch(/^[0-9a-f]{24}$/);
    await setMilestones(db, ctx(), writer.id, { ...MILESTONES, fee: ['41000', '15000'] });
    await expect(approveSalary(db, ctx(), writer.id, 'Test: no market evidence is held in a test database.', TODAY, seen)).rejects.toMatchObject({ code: 'changed' });
    expect((await read()).salaryStatus).toBe('proposed');
    await approveSalary(db, ctx(), writer.id, 'Test: no market evidence is held in a test database.', TODAY, payFingerprint(await read()));
    expect((await read()).salaryStatus).toBe('approved');
  });
});

describe('a plan, fixed in advance', () => {
  let emp: any;
  beforeAll(async () => { emp = await hire(paid.slug); });

  it('starts from the post\'s rules, one pay period at a time, never already under way', async () => {
    await expect(createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-01-01', periodEnd: '2027-01-31' }, TODAY)).rejects.toMatchObject({ code: 'in_advance' });
    await expect(createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-03-31' }, TODAY)).rejects.toMatchObject({ code: 'dates', message: 'One plan covers one pay period: from 2027-02-01, a month runs to 2027-02-28 (28 days).' });
    await expect(createPlan(db, ctx(recruiter), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY)).rejects.toBeInstanceOf(ForbiddenError);
    const plan = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY);
    expect(plan).toMatchObject({ status: 'draft', variableMaxMinor: 500_000, currency: 'INR', reviewerLabel: 'Head of finance', partlyPercent: 50, latePercent: 80, appealDays: 14 });
    expect(plan.reference).toMatch(/^MMAKF-INC-\d{4}-[0-9A-Z]{8}$/);
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id));
    expect(tasks.map((t: any) => [t.title, t.weight, t.creditRule, t.deadline, t.deadlineWords])).toEqual([
      ['Monthly report', 60, 'proportional', '2027-02-28', 'By the 25th'], ['Bank reconciliation', 40, 'none', '2027-02-28', 'By the last day'],
    ]);
    await expect(setPlanTask(db, ctx(), tasks[0].id, { deadline: '2027-03-05' })).rejects.toMatchObject({ message: expect.stringMatching(/inside the plan's period/) });
    await setPlanTask(db, ctx(), tasks[0].id, { deadline: '2027-02-25' });
  });

  it('is fixed only before its period starts, and then its terms never change', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.employmentId, emp.id));
    await expect(fixPlan(db, ctx(), plan.id, '2027-02-02')).rejects.toMatchObject({ code: 'in_advance' });
    await fixPlan(db, ctx(), plan.id, '2027-02-01');
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id));
    await expect(setPlanTask(db, ctx(), tasks[0].id, { deadline: '2027-02-20' })).rejects.toMatchObject({ code: 'fixed' });
    expect(await sqlFails(`UPDATE incentive_plans SET variable_max_minor = 1 WHERE id = ${plan.id}`)).toMatch(/plan_fixed/);
    expect(await sqlFails(`UPDATE incentive_tasks SET weight = 50 WHERE id = ${tasks[0].id}`)).toMatch(/plan_fixed/);
    expect(await sqlFails(`DELETE FROM incentive_tasks WHERE id = ${tasks[0].id}`)).toMatch(/plan_fixed/);
    expect(await sqlFails(`DELETE FROM incentive_plans WHERE id = ${plan.id}`)).toMatch(/plan_kept/);
    // No second plan for the same days.
    const twin = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-15', periodEnd: '2027-03-10' }, TODAY);
    await expect(fixPlan(db, ctx(), twin.id, TODAY)).rejects.toMatchObject({ code: 'overlap' });
    await withdrawPlan(db, ctx(), twin.id, 'Overlaps the February plan.', TODAY);
    // A fixed plan is withdrawn only before its period starts.
    await expect(withdrawPlan(db, ctx(), plan.id, 'Changed our mind about it.', '2027-02-01')).rejects.toMatchObject({ code: 'started' });
  });

  it('settles under human review: blockers and external causes are no penalty, and less than the maximum says why', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(and(eq(w.incentivePlans.employmentId, emp.id), eq(w.incentivePlans.status, 'fixed')));
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    // A warning from the work queue: the report's task was escalated twice and finished late.
    const [q] = await db.insert(o.tasks).values({
      ref: 'MMAKF-TSK-2027-000001', title: 'February report', status: 'done', escalationLevel: 2,
      // Completed at 00:30 on 28 February, India time (27 February in UTC); blocked at 01:00 on 22 February (21 February in UTC).
      dueAt: new Date('2027-02-20T12:00:00Z'), completedAt: new Date('2027-02-27T19:00:00Z'),
    }).returning();
    await db.insert(o.taskEvents).values({ taskId: q.id, kind: 'blocked', note: 'The bank statement had not arrived.', at: new Date('2027-02-21T19:30:00Z') });
    await setPlanTask(db, ctx(), tasks[0].id, { workTask: 'mmakf-tsk-2027-000001' });
    await expect(setPlanTask(db, ctx(), tasks[0].id, { workTask: 'MMAKF-TSK-2027-999999' })).rejects.toMatchObject({ code: 'no_task' });
    // The record shows the reference it follows, so the page's form keeps it when saved again.
    const shown = (await personPayRecords(db, hr, emp.id)).plans.find((p: any) => p.id === plan.id)!;
    expect(shown.tasks.map((t: any) => t.workRef)).toEqual(['MMAKF-TSK-2027-000001', null]);

    await expect(recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '50' }, '2027-03-02')).rejects.toMatchObject({ message: expect.stringMatching(/Give the day it was delivered. Grade its quality. Say what evidence you checked./) });
    await expect(recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '50', deliveredOn: '2027-03-09', quality: 'meets', evidenceNote: 'x y z' }, '2027-03-02')).rejects.toMatchObject({ message: expect.stringMatching(/in the future/) });
    await expect(recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '100', deliveredOn: '2027-02-27', quality: 'meets', evidenceNote: 'The filed report', blockedDays: '2', blockerNote: 'bank' }, '2027-03-02')).rejects.toMatchObject({ message: expect.stringMatching(/Describe the blocker/) });
    // Half the report, two days after the deadline moved by a two-day blocker... within the person's control.
    await recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '50', deliveredOn: '2027-02-27', quality: 'meets', evidenceNote: 'The filed report, half done', blockedDays: '0', controllable: 'yes' }, '2027-03-02');
    // The reconciliation was not done: the bank never sent the statement, which is outside the person's control.
    await recordResult(db, ctx(), tasks[1].id, { deliveredPercent: '0', blockedDays: '10', blockerNote: 'The bank did not send the February statement.', controllable: 'no' }, '2027-03-02');

    await expect(reviewPlan(db, ctx(), plan.id, 'Early review attempt.', '2027-02-27')).rejects.toMatchObject({ code: 'early' });
    await expect(reviewPlan(db, ctx(), plan.id, '', '2027-03-02')).rejects.toMatchObject({ code: 'reason' });

    // Approved time from the timesheet, in the period only.
    await db.insert(w.workRecords).values([
      { employmentId: emp.id, workDate: '2027-02-10', minutes: 480, status: 'approved' },
      { employmentId: emp.id, workDate: '2027-02-11', minutes: 240, status: 'submitted' },
      { employmentId: emp.id, workDate: '2027-03-01', minutes: 480, status: 'approved' },
    ]);
    const r = await reviewPlan(db, ctx(), plan.id, 'Half the report was filed late; the reconciliation waited on the bank.', '2027-03-02');
    // Report: 60% of ₹5,000 × 50% × 80% (two days late, within control) = ₹1,200. Reconciliation: 40% credited in full = ₹2,000.
    expect(r).toEqual({ earnedMinor: 120_000 + 200_000, appealBy: '2027-03-16', payBy: '2027-04-01' });
    const [after] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.id, plan.id));
    expect(after).toMatchObject({ status: 'reviewed', earnedMinor: 320_000, approvedMinutes: 480, reviewedByLabel: 'hr officer' });
    expect(after.warnings.map((x: any) => x.text)).toEqual([
      'Escalated 2 times in the work queue.', 'Completed 8 days after its due date (2027-02-20).', 'Blocked on 2027-02-22: The bank statement had not arrived.',
    ]);
    const settled = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    expect(settled.map((t: any) => [t.creditBp, t.earnedMinor])).toEqual([[4_000, 120_000], [10_000, 200_000]]);
    expect(settled[1].creditReason).toMatch(/outside the person's control/);

    // Earned pay is never erased: the review is final.
    await expect(recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '0', controllable: 'yes' }, '2027-03-03')).rejects.toMatchObject({ code: 'stage' });
    await expect(reviewPlan(db, ctx(), plan.id, 'Again, to lower it.', '2027-03-03')).rejects.toMatchObject({ code: 'stage' });
    expect(await sqlFails(`UPDATE incentive_plans SET earned_minor = 0 WHERE id = ${plan.id}`)).toMatch(/plan_settled/);
    expect(await sqlFails(`UPDATE incentive_plans SET status = 'fixed' WHERE id = ${plan.id}`)).toMatch(/plan_status/);
    expect(await sqlFails(`UPDATE incentive_tasks SET earned_minor = 0 WHERE id = ${tasks[0].id}`)).toMatch(/plan_settled/);
  });

  it('pays nothing when nothing qualifying was delivered within the person\'s control, and the fixed pay is untouched', async () => {
    const plan = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-03-01', periodEnd: '2027-03-31' }, '2027-02-20');
    await fixPlan(db, ctx(), plan.id, '2027-02-20');
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id));
    for (const t of tasks) await recordResult(db, ctx(), t.id, { deliveredPercent: '0', controllable: 'yes' }, '2027-04-01');
    const r = await reviewPlan(db, ctx(), plan.id, 'Neither task was delivered, and nothing outside their control stopped them.', '2027-04-01');
    expect(r.earnedMinor).toBe(0);
    const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, paid.id));
    expect([v.salaryMinMinor, v.salaryMaxMinor]).toEqual([3_000_000, 4_000_000]);
  });

  it('is never reviewed by the person it pays', async () => {
    const plan = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-05-01', periodEnd: '2027-05-31' }, '2027-04-20');
    const self = await loginFor(emp, bind('HR_OFFICER'));
    await expect(fixPlan(db, ctx(self), plan.id, '2027-04-20')).rejects.toMatchObject({ code: 'own' });
    await fixPlan(db, ctx(), plan.id, '2027-04-20');
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id));
    for (const t of tasks) await recordResult(db, ctx(), t.id, { deliveredPercent: '100', deliveredOn: '2027-05-20', quality: 'meets', evidenceNote: 'Seen in the ledger' }, '2027-05-21');
    await expect(reviewPlan(db, ctx(self), plan.id, '', '2027-05-21')).rejects.toMatchObject({ code: 'own' });
    // Everything delivered in full: reviewed before the period ends, with no reason needed.
    expect((await reviewPlan(db, ctx(), plan.id, '', '2027-05-21')).earnedMinor).toBe(500_000);
  });

  it('takes an appeal from the person, decided by someone else, adding pay but never above the maximum', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.periodStart, '2027-02-01'));
    // The worker's own login, holding no role at all.
    const [u] = await db.select().from(s.users).where(eq(s.users.personId, emp.personId));
    const person: Principal = { userId: u.id, label: 'the worker', bindings: [] };
    await expect(raiseAppeal(db, ctx(person), { subject: 'incentive_plan', subjectId: plan.id, grounds: 'short' }, '2027-03-05')).rejects.toMatchObject({ code: 'invalid' });
    const appeal = await raiseAppeal(db, ctx(person), { subject: 'incentive_plan', subjectId: plan.id, grounds: 'The report was late because the auditor held the ledger.' }, '2027-03-05');
    expect(appeal).toMatchObject({ status: 'open', raisedOn: '2027-03-05' });
    await expect(raiseAppeal(db, ctx(person), { subject: 'incentive_plan', subjectId: plan.id, grounds: 'A second appeal on the same plan.' }, '2027-03-06')).rejects.toMatchObject({ code: 'open' });
    // The reviewer does not decide an appeal against their own review.
    await expect(decideAppeal(db, ctx(hr), appeal.id, { decision: 'upheld', note: 'I agree with myself.' }, '2027-03-07')).rejects.toMatchObject({ code: 'independent' });
    await expect(decideAppeal(db, ctx(hr2), appeal.id, { decision: 'upheld', note: 'The auditor held the ledger.', amount: '2000' }, '2027-03-07')).rejects.toMatchObject({ code: 'cap' });
    await decideAppeal(db, ctx(hr2), appeal.id, { decision: 'upheld', note: 'The auditor held the ledger: the lateness was not within their control.', amount: '300' }, '2027-03-07');
    const corrections = await db.select().from(w.payCorrections).where(eq(w.payCorrections.subjectId, plan.id));
    expect(corrections).toHaveLength(1);
    // Made on the day the appeal was decided, whatever the clock says.
    expect(corrections[0].madeOn).toBe('2027-03-07');
    expect(corrections[0]).toMatchObject({ amountMinor: 30_000, appealId: appeal.id, madeByLabel: 'second hr officer' });
    // The appeal names the decision it is about, and whose it was.
    expect(appeal).toMatchObject({ decisionRound: 1, againstLabel: 'hr officer' });
    // One correction per appeal, in the register too.
    expect(await sqlFails(`INSERT INTO pay_corrections (subject, subject_id, employment_id, amount_minor, currency, reason, made_by_label, appeal_id) VALUES ('incentive_plan', ${plan.id}, ${emp.id}, 1, 'INR', 'Twice for one appeal.', 'x', ${appeal.id})`)).toMatch(/pay_corrections_appeal_uk/);
    expect(await sqlFails(`UPDATE pay_appeals SET status = 'dismissed' WHERE id = ${appeal.id}`)).toMatch(/appeal_decided/);
    // One appeal per review, even inside the window.
    await expect(raiseAppeal(db, ctx(person), { subject: 'incentive_plan', subjectId: plan.id, grounds: 'A second point about the same review.' }, '2027-03-08')).rejects.toMatchObject({ code: 'appealed' });
    // Too late after the window.
    await expect(raiseAppeal(db, ctx(person), { subject: 'incentive_plan', subjectId: plan.id, grounds: 'Another point, raised after the window.' }, '2027-03-17')).rejects.toMatchObject({ code: 'late' });
  });

  it('corrects only upwards, and keeps every correction', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.periodStart, '2027-02-01'));
    await expect(addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: plan.id, amount: '-100', reason: 'Paid too much last time.' })).rejects.toMatchObject({ code: 'invalid' });
    // A typographic minus is a minus too, never read as a plus.
    for (const minus of ['\u2212100', '\u2013100', '\u2014100', '\uFE63100', '\uFF0D100']) {
      await expect(addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: plan.id, amount: minus, reason: 'Paid too much last time.' }), minus).rejects.toMatchObject({ code: 'invalid' });
    }
    await expect(addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: plan.id, amount: '1501', reason: 'Above what the plan can pay.' })).rejects.toMatchObject({ code: 'cap' });
    const c = await addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: plan.id, amount: '0', reason: 'The blocker note named the wrong bank; corrected.' });
    expect(c.amountMinor).toBe(0);
    expect(await sqlFails(`INSERT INTO pay_corrections (subject, subject_id, employment_id, amount_minor, currency, reason, made_by_label) VALUES ('incentive_plan', ${plan.id}, ${emp.id}, -5, 'INR', 'minus', 'x')`)).toMatch(/pay_corrections_amount_ck/);
    expect(await sqlFails(`UPDATE pay_corrections SET amount_minor = 100 WHERE id = ${c.id}`)).toMatch(/append_only/);
    expect(await sqlFails(`DELETE FROM pay_corrections WHERE id = ${c.id}`)).toMatch(/append_only/);
    expect(await sqlFails(`DELETE FROM pay_record_events`)).toMatch(/append_only/);
  });

  it('records the payment as payroll reports it, then keeps it', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.periodStart, '2027-02-01'));
    await expect(markPlanPaid(db, ctx(), plan.id, { paidOn: '2027-03-20', reference: 'PR' }, '2027-03-20')).rejects.toMatchObject({ code: 'invalid' });
    await expect(markPlanPaid(db, ctx(), plan.id, { paidOn: '2027-03-01', reference: 'PAYROLL-0301' }, '2027-03-20')).rejects.toMatchObject({ message: expect.stringMatching(/before it was reviewed/) });
    // Payroll says what the payment included: the appeal's correction is ticked; one that adds no pay, or is not this plan's, cannot be.
    const ticks = await db.select().from(w.payCorrections).where(and(eq(w.payCorrections.subject, 'incentive_plan'), eq(w.payCorrections.subjectId, plan.id))).orderBy(w.payCorrections.id);
    await expect(markPlanPaid(db, ctx(), plan.id, { paidOn: '2027-03-20', reference: 'PAYROLL-2027-03', corrections: [String(ticks[1].id)] }, '2027-03-20'))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/adds no pay/) });
    await expect(markPlanPaid(db, ctx(), plan.id, { paidOn: '2027-03-20', reference: 'PAYROLL-2027-03', corrections: ['999999'] }, '2027-03-20'))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/not one of this record's/) });
    await markPlanPaid(db, ctx(), plan.id, { paidOn: '2027-03-20', reference: 'PAYROLL-2027-03', corrections: [String(ticks[0].id)] }, '2027-03-20');
    expect(await sqlFails(`UPDATE incentive_plans SET paid_reference = 'X' WHERE id = ${plan.id}`)).toMatch(/plan_paid/);
    // The appeal's correction is paid with the plan; the one that added no pay has nothing to pay.
    const before = await db.select().from(w.payCorrections).where(and(eq(w.payCorrections.subject, 'incentive_plan'), eq(w.payCorrections.subjectId, plan.id))).orderBy(w.payCorrections.id);
    expect(before.map((c: any) => [c.amountMinor, c.paidOn, c.paidReference])).toEqual([[30_000, '2027-03-20', 'PAYROLL-2027-03'], [0, null, null]]);
    const [paidEvent] = await db.select().from(w.payRecordEvents).where(and(eq(w.payRecordEvents.subjectId, plan.id), eq(w.payRecordEvents.kind, 'paid')));
    expect(paidEvent).toMatchObject({ amountMinor: 350_000, note: 'Paid on 2027-03-20, reference PAYROLL-2027-03, with ₹300 in corrections.' });
    await expect(markCorrectionPaid(db, ctx(), before[1].id, { paidOn: '2027-03-20', reference: 'PAYROLL-X' }, '2027-03-20')).rejects.toMatchObject({ message: expect.stringMatching(/adds no pay/) });
    expect(await sqlFails(`UPDATE pay_corrections SET paid_on = '2027-03-20', paid_reference = 'X' WHERE id = ${before[1].id}`)).toMatch(/pay_corrections_paid_ck/);
    expect(await sqlFails(`UPDATE pay_corrections SET paid_reference = 'CHANGED' WHERE id = ${before[0].id}`)).toMatch(/correction_paid/);
    expect(await sqlFails(`UPDATE pay_corrections SET reason = 'Reworded later.' WHERE id = ${before[0].id}`)).toMatch(/append_only/);

    // A correction made after the payment is owed on its own, and waits on the office's list until it is paid.
    const late = await addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: plan.id, amount: '200', reason: 'A second blocker day was missed in the review.' }, '2027-03-21');
    const owed = (await payRecordsDesk(db, hr, '2027-03-21')).due.find((d: any) => d.what === `Pay the correction of ₹200 on the plan ${plan.reference}`);
    expect(owed).toMatchObject({ employmentId: emp.id });
    expect(owed!.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(markCorrectionPaid(db, ctx(), late.id, { paidOn: '2027-03-22', reference: 'PAYROLL-EXTRA' }, '2027-03-21')).rejects.toMatchObject({ message: expect.stringMatching(/today or earlier/) });
    await expect(markCorrectionPaid(db, ctx(), late.id, { paidOn: '2020-01-01', reference: 'PAYROLL-EXTRA' }, '2027-03-21')).rejects.toMatchObject({ message: expect.stringMatching(/before the correction was made/) });
    const self = (await db.select().from(s.users).where(eq(s.users.personId, emp.personId)))[0];
    await expect(markCorrectionPaid(db, ctx({ userId: self.id, label: 'the worker', bindings: bind('HR_OFFICER') }), late.id, { paidOn: '2027-03-21', reference: 'PAYROLL-EXTRA' }, '2027-03-21')).rejects.toMatchObject({ code: 'own' });
    await markCorrectionPaid(db, ctx(), late.id, { paidOn: '2027-03-21', reference: 'PAYROLL-EXTRA' }, '2027-03-21');
    await expect(markCorrectionPaid(db, ctx(), late.id, { paidOn: '2027-03-21', reference: 'PAYROLL-EXTRA' }, '2027-03-21')).rejects.toMatchObject({ message: expect.stringMatching(/already recorded/) });
    expect((await payRecordsDesk(db, hr, '2027-03-21')).due.some((d: any) => d.what.startsWith('Pay the correction'))).toBe(false);

    // A correction on a plan not yet paid is paid with it when payroll's payment includes it.
    const [march] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.periodStart, '2027-03-01'));
    const withPlan = await addCorrection(db, ctx(), { subject: 'incentive_plan', subjectId: march.id, amount: '100', reason: 'The bank\'s delay was confirmed afterwards.' }, '2027-04-02');
    await expect(markCorrectionPaid(db, ctx(), withPlan.id, { paidOn: '2027-04-05', reference: 'PAYROLL-0405' }, '2027-04-05')).rejects.toMatchObject({ message: expect.stringMatching(/tick this correction if that payment included it/) });
    expect((await payRecordsDesk(db, hr, '2027-04-05')).due.find((d: any) => d.what === `Pay the plan ${march.reference}`)).toBeTruthy();
    // One made after the payment day cannot have been in that payment: it stays owed, and is paid on its own.
    const [{ id: later }] = (await pg.query(`INSERT INTO pay_corrections (subject, subject_id, employment_id, amount_minor, currency, reason, made_by_label, made_on, created_at)
      VALUES ('incentive_plan', ${march.id}, ${emp.id}, 5000, 'INR', 'Found after payroll ran.', 'hr officer', '2027-04-10', '2027-04-10T06:00:00Z') RETURNING id`)).rows as any[];
    await expect(markPlanPaid(db, ctx(), march.id, { paidOn: '2027-04-05', reference: 'PAYROLL-0405', corrections: [String(withPlan.id), String(later)] }, '2027-04-12'))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/was made on 2027-04-10, after the payment day/) });
    await markPlanPaid(db, ctx(), march.id, { paidOn: '2027-04-05', reference: 'PAYROLL-0405', corrections: [String(withPlan.id)] }, '2027-04-12');
    const marchCs = await db.select().from(w.payCorrections).where(and(eq(w.payCorrections.subject, 'incentive_plan'), eq(w.payCorrections.subjectId, march.id))).orderBy(w.payCorrections.id);
    expect(marchCs.map((c: any) => [c.amountMinor, c.paidOn, c.paidReference])).toEqual([[10_000, '2027-04-05', 'PAYROLL-0405'], [5_000, null, null]]);
    expect((await payRecordsDesk(db, hr, '2027-04-12')).due.find((d: any) => d.what === `Pay the correction of ₹50 on the plan ${march.reference}`)).toBeTruthy();
    await markCorrectionPaid(db, ctx(), later, { paidOn: '2027-04-12', reference: 'PAYROLL-0412' }, '2027-04-12');
  });

  it('shows the person their own records, and nobody else without hr:read', async () => {
    const [u] = await db.select().from(s.users).where(eq(s.users.personId, emp.personId));
    const mine = await myPayRecords(db, { userId: u.id, label: 'me', bindings: [] });
    expect(mine!.own).toBe(true);
    expect(mine!.plans.find((p: any) => p.periodStart === '2027-02-01')).toMatchObject({ status: 'paid', earnedMinor: 320_000, correctedMinor: 50_000 });
    expect(mine!.events.some((e: any) => e.kind === 'appeal_upheld')).toBe(true);
    await expect(personPayRecords(db, stranger, emp.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await myPayRecords(db, stranger)).toBeNull();
  });
});

describe('an independent contract\'s milestones', () => {
  let emp: any;
  let me: Principal;
  beforeAll(async () => {
    emp = await hire(contract.slug, 'contract');
    me = await loginFor(emp);
  });

  it('starts once, on the terms the offer set out, which never change', async () => {
    // The post's milestones change after the offer: the contract keeps the ones it was offered, and the budget is confirmed again.
    await expect(setMilestones(db, ctx(recruiter), contract.id, { ...MILESTONES, fee: ['10000', '15000'] })).rejects.toMatchObject({ code: 'approver' });
    expect(await setMilestones(db, ctx(), contract.id, { ...MILESTONES, fee: ['10000', '15000'] })).toMatchObject({ changed: true, approvalUndone: true, totalMinor: 2_500_000 });
    expect((await confirmedAspects(db, [contract.id])).get(contract.id)?.has('budget') ?? false).toBe(false);
    expect((await personPayRecords(db, hr, emp.id)).termsFrom).toBe('offer');
    expect(await startMilestones(db, ctx(), emp.id)).toBe(2);
    await expect(startMilestones(db, ctx(), emp.id)).rejects.toMatchObject({ code: 'started' });
    const ms = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, emp.id)).orderBy(w.milestoneRecords.position);
    expect(ms.map((m: any) => [m.title, m.feeMinor, m.revisionsIncluded, m.reviewDays, m.payWithinDays, m.status])).toEqual([
      ['Syllabus', 4_000_000, 1, 7, 15, 'open'], ['Videos', 1_500_000, 0, 5, 10, 'open'],
    ]);
    expect(await sqlFails(`UPDATE milestone_records SET fee_minor = 1 WHERE id = ${ms[0].id}`)).toMatch(/milestone_terms/);
    expect(await sqlFails(`DELETE FROM milestone_records WHERE id = ${ms[0].id}`)).toMatch(/milestone_kept/);
    // The person's plan cannot be started on a milestone post.
    await expect(createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY)).rejects.toMatchObject({ code: 'no_rules' });
  });

  it('takes a delivery from the contractor, allows the revisions included, and declines only once they are used', async () => {
    const [m] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.title, 'Syllabus'));
    await expect(submitMilestone(db, ctx(me), m.id, { note: 'done' }, '2027-01-12')).rejects.toMatchObject({ code: 'invalid' });
    expect(await submitMilestone(db, ctx(me), m.id, { note: 'The syllabus, shared read-only at the usual drive link.' }, '2027-01-12')).toEqual({ reviewBy: '2027-01-19' });
    await expect(decideMilestone(db, ctx(me), m.id, 'accepted', '', '2027-01-13')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideMilestone(db, ctx(), m.id, 'declined', 'Does not cover kata at all.', '2027-01-13')).rejects.toMatchObject({ code: 'revisions_left', message: expect.stringMatching(/1 revision of the 1 included is left/) });
    await expect(decideMilestone(db, ctx(), m.id, 'revision', 'kata', '2027-01-13')).rejects.toMatchObject({ code: 'reason' });
    await decideMilestone(db, ctx(), m.id, 'revision', 'Add the kata for each belt, as the acceptance asks.', '2027-01-13');
    // The request for a revision is appealed once; dismissed, it stands.
    const first = await raiseAppeal(db, ctx(me), { subject: 'milestone', subjectId: m.id, grounds: 'Kata are not part of what makes it accepted.' }, '2027-01-13');
    expect(first).toMatchObject({ decisionRound: 1, againstLabel: 'hr officer' });
    // While the appeal is open the milestone waits for it.
    await expect(submitMilestone(db, ctx(me), m.id, { note: 'Kata added for every belt, same link.' }, '2027-01-13')).rejects.toMatchObject({ code: 'appeal_open' });
    expect((await personPayRecords(db, me, emp.id)).milestones[0]).toMatchObject({ appealOpen: true, appealedThisRound: true });
    await decideAppeal(db, ctx(hr2), first.id, { decision: 'dismissed', note: 'The acceptance names the kata for each belt.' }, '2027-01-14');
    await expect(raiseAppeal(db, ctx(me), { subject: 'milestone', subjectId: m.id, grounds: 'Asking again about the same request.' }, '2027-01-14')).rejects.toMatchObject({ code: 'appealed' });
    await submitMilestone(db, ctx(me), m.id, { note: 'Kata added for every belt, same link.' }, '2027-01-15');
    await expect(decideMilestone(db, ctx(), m.id, 'revision', 'One more change, please.', '2027-01-16')).rejects.toMatchObject({ code: 'revisions_used' });
    await decideMilestone(db, ctx(), m.id, 'declined', 'The head coach did not sign it off: the grading section is missing.', '2027-01-16');
    const [after] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, m.id));
    expect(after).toMatchObject({ status: 'declined', submissions: 2, revisionsUsed: 1 });
    expect(await sqlFails(`UPDATE milestone_records SET revisions_used = 0 WHERE id = ${m.id}`)).toMatch(/milestone_history/);
  });

  it('accepts a declined milestone on an appeal decided by someone else, and the fee is then earned', async () => {
    const [m] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.title, 'Syllabus'));
    const appeal = await raiseAppeal(db, ctx(me), { subject: 'milestone', subjectId: m.id, grounds: 'Grading is in section 4; the acceptance asks for nothing more.' }, '2027-01-17');
    await expect(decideAppeal(db, ctx(hr), appeal.id, { decision: 'upheld', note: 'On reflection it is all there.' }, '2027-01-18')).rejects.toMatchObject({ code: 'independent' });
    await decideAppeal(db, ctx(hr2), appeal.id, { decision: 'upheld', note: 'Section 4 covers grading; it meets the acceptance.' }, '2027-01-18');
    const [after] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, m.id));
    expect(after).toMatchObject({ status: 'accepted', acceptedOn: '2027-01-18', payBy: '2027-02-02' });
    expect(await sqlFails(`UPDATE milestone_records SET status = 'revision' WHERE id = ${m.id}`)).toMatch(/milestone_status/);
    expect(await sqlFails(`UPDATE milestone_records SET pay_by = '2027-12-31' WHERE id = ${m.id}`)).toMatch(/milestone_earned/);
    const travel = await addCorrection(db, ctx(), { subject: 'milestone', subjectId: m.id, amount: '500', reason: 'The travel to the review was agreed in writing.' }, '2027-01-20');
    // One appeal per decision: the request for a revision had one, and the decline another.
    const rounds = await db.select().from(w.payAppeals).where(and(eq(w.payAppeals.subject, 'milestone'), eq(w.payAppeals.subjectId, m.id))).orderBy(w.payAppeals.id);
    expect(rounds.map((a: any) => [a.decisionRound, a.againstLabel, a.status])).toEqual([[1, 'hr officer', 'dismissed'], [2, 'hr officer', 'upheld']]);
    expect(await sqlFails(`INSERT INTO pay_appeals (subject, subject_id, employment_id, grounds, raised_on, raised_by_label, decision_round) VALUES ('milestone', ${m.id}, ${emp.id}, 'Raised twice.', '2027-01-18', 'x', 2)`)).toMatch(/pay_appeals_decision_uk/);
    await settleMilestone(db, ctx(), m.id, { paidOn: '2027-01-30', reference: 'NEFT-0130', corrections: [String(travel.id)] }, '2027-01-30');
    expect(await sqlFails(`UPDATE milestone_records SET decided_by_label = 'someone else' WHERE id = ${m.id}`)).toMatch(/milestone_(earned|settled)/);
    expect(await sqlFails(`UPDATE milestone_records SET id = 999999 WHERE id = ${m.id}`)).toMatch(/milestone_terms/);
    expect(await sqlFails(`UPDATE milestone_records SET settled_reference = 'X' WHERE id = ${m.id}`)).toMatch(/milestone_settled/);
    const [paidTravel] = await db.select().from(w.payCorrections).where(eq(w.payCorrections.id, travel.id));
    expect(paidTravel).toMatchObject({ paidOn: '2027-01-30', paidReference: 'NEFT-0130' });
  });

  it('cancels only a milestone with nothing delivered, and lists what waits on the office', async () => {
    const [v] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.title, 'Videos'));
    await submitMilestone(db, ctx(), v.id, { note: 'Ten videos published on the channel, recorded by the office.' }, '2027-01-20');
    await expect(cancelMilestone(db, ctx(), v.id, 'No longer needed by us.')).rejects.toMatchObject({ code: 'stage' });
    const desk = await payRecordsDesk(db, hr, '2027-01-26');
    expect(desk.people.map((p: any) => p.postTitle)).toEqual(expect.arrayContaining(['Accounts Executive', 'Curriculum Writer']));
    expect(desk.due.find((d: any) => d.what === 'Decide the delivery of "Videos"')).toMatchObject({ dueOn: '2027-01-25', overdue: true });
    await expect(payRecordsDesk(db, recruiter)).rejects.toBeInstanceOf(ForbiddenError);
    await decideMilestone(db, ctx(), v.id, 'accepted', '', '2027-01-26');
    const records = await personPayRecords(db, me, emp.id);
    expect(records.milestones.map((m: any) => m.status)).toEqual(['settled', 'accepted']);
  });
});

describe('terms kept with the offer, and the register\'s guards', () => {
  let post: any;
  let first: any;
  beforeAll(async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Payroll Executive', openings: '3' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '6000', variableBasis: 'The payroll runs and the filings' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    await publishReady(db, ctx(), [made.id]);
    [post] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, made.id));
    first = await hire(post.slug);
  });

  it('keeps the terms an offer was made on: a later change to the post is for later hires', async () => {
    const [offer] = await db.select().from(w.jobOffers).where(eq(w.jobOffers.employmentId, first.id));
    expect(offer.payTerms).toMatchObject({
      payKind: 'paid', salaryStatus: 'approved', salaryCurrency: 'INR', salaryPeriod: 'month', salaryMinMinor: 3_000_000, salaryMaxMinor: 4_000_000,
      payComponents: { variableMaxMinor: 600_000, incentive: { partlyPercent: 50, latePercent: 80, reviewer: 'Head of finance' } },
    });
    expect(await sqlFails(`UPDATE job_offers SET pay_terms = '{}'::jsonb WHERE id = ${offer.id}`)).toMatch(/offer_terms/);
    // On the live post, approved pay is changed by someone who can approve it again, and goes back for approval.
    await expect(setIncentiveRules(db, ctx(recruiter), post.id, { ...RULES, partlyPercent: '0', latePercent: '0' })).rejects.toMatchObject({ code: 'approver' });
    expect(await setIncentiveRules(db, ctx(), post.id, { ...RULES, partlyPercent: '0', latePercent: '0' })).toEqual({ changed: true, approvalUndone: true });
    // No offer is made on pay waiting for approval.
    const r = await applyForVacancy(db, { slug: post.slug, applicantName: 'Waiting Applicant', applicantEmail: 'waiting@test.invalid', dateOfBirth: '1995-02-01' } as any);
    const [app] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference));
    await expect(makeOffer(db, ctx(), { applicationId: app.id, employmentType: 'permanent', proposedStartOn: '2027-01-01' } as any))
      .rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/waiting for approval/) });
    await approveSalary(db, ctx(), post.id, 'Test: no market evidence is held in a test database.');
    const second = await hire(post.slug);
    const a = await createPlan(db, ctx(), { employmentId: first.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY);
    const b = await createPlan(db, ctx(), { employmentId: second.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY);
    expect([a.partlyPercent, a.latePercent]).toEqual([50, 80]);
    expect([b.partlyPercent, b.latePercent]).toEqual([0, 0]);
    expect(await personPayRecords(db, hr, first.id)).toMatchObject({ termsFrom: 'offer', offerRef: offer.reference, terms: { approved: true, rules: { partlyPercent: 50 } } });
    expect((await agreedTerms(db, second.id)).terms.rules!.partlyPercent).toBe(0);
  });

  it('shares a shorter plan\'s ceiling by its days, and keeps each plan to one pay period', async () => {
    const half = await createPlan(db, ctx(), { employmentId: first.id, periodStart: '2027-06-01', periodEnd: '2027-06-15' }, TODAY);
    expect(half.variableMaxMinor).toBe(300_000);
    const [made] = await db.select().from(w.payRecordEvents).where(and(eq(w.payRecordEvents.subject, 'incentive_plan'), eq(w.payRecordEvents.subjectId, half.id)));
    expect(made.note).toBe('2027-06-01 to 2027-06-15, up to ₹3,000 (15 days of the 30 days in the month that carries ₹6,000), on the rules the offer set out.');
    expect((await createPlan(db, ctx(), { employmentId: first.id, periodStart: '2027-06-16', periodEnd: '2027-07-15' }, TODAY)).variableMaxMinor).toBe(600_000);
    await expect(createPlan(db, ctx(), { employmentId: first.id, periodStart: '2027-06-16', periodEnd: '2027-07-16' }, TODAY))
      .rejects.toMatchObject({ code: 'dates', message: 'One plan covers one pay period: from 2027-06-16, a month runs to 2027-07-15 (30 days).' });
    // Variable pay is earned a month or a year at a time.
    const hourly = await createCatalogueVacancy(db, ctx(), fields({ title: 'Payroll Clerk', salary_min: '300', salary_max: '400', salary_period: 'hour' }));
    await expect(setPayParts(db, ctx(), hourly.id, { variableMax: '500', variableBasis: 'Payslips checked' }))
      .rejects.toMatchObject({ code: 'bad_pay_parts', message: expect.stringMatching(/a month or a year at a time/) });
  });

  it('keeps plans and tasks where they were made, checks a plan written straight in, and refuses emptying a table', async () => {
    const plans = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.employmentId, first.id)).orderBy(w.incentivePlans.id);
    const [t] = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plans[0].id)).limit(1);
    expect(await sqlFails(`UPDATE incentive_tasks SET plan_id = ${plans[1].id} WHERE id = ${t.id}`)).toMatch(/plan_fixed: task \d+ stays on the plan it was made for/);
    expect(await sqlFails(`UPDATE incentive_plans SET id = 999999 WHERE id = ${plans[0].id}`)).toMatch(/plan_kept/);
    await fixPlan(db, ctx(), plans[0].id, TODAY);
    expect(await sqlFails(`INSERT INTO incentive_plans (reference, employment_id, title, period_start, period_end, currency, variable_max_minor, reviewer_label,
        partly_percent, late_percent, payout_rule, pay_within_days, appeal_days, status, fixed_at)
      VALUES ('MMAKF-INC-2027-TESTONLY', ${first.id}, 'Twin', '2027-02-10', '2027-02-20', 'INR', 100, 'x', 0, 0, 'x', 30, 14, 'fixed', now())`)).toMatch(/plan_overlap/);
    for (const table of ['incentive_plans', 'incentive_tasks', 'milestone_records', 'pay_appeals', 'pay_corrections', 'pay_record_events']) {
      expect(await sqlFails(`TRUNCATE ${table} CASCADE`), table).toMatch(/append_only/);
    }
    const idx = (await pg.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'milestone_records_employment_position_uk'`)).rows as any[];
    expect(idx[0]?.indexdef).toMatch(/^CREATE UNIQUE INDEX .*employment_id.*position/);
  });

  it('counts a work-queue task as not completed only once it is overdue, in India time', async () => {
    const [plan] = await db.select().from(w.incentivePlans).where(and(eq(w.incentivePlans.employmentId, first.id), eq(w.incentivePlans.status, 'fixed')));
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    // Due at 00:30 on 20 February, India time: still 19 February in UTC.
    const [q] = await db.insert(o.tasks).values({ ref: 'MMAKF-TSK-2027-000042', title: 'Payroll run', status: 'open', dueAt: new Date('2027-02-19T19:00:00Z') }).returning();
    await setPlanTask(db, ctx(), tasks[0].id, { workTask: q.ref });
    const linked = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    expect(await planWarnings(db, linked, '2027-02-20')).toEqual([]);
    expect((await planWarnings(db, linked, '2027-02-21')).map((x) => x.text)).toEqual(['Not completed; it was due on 2027-02-20.']);
  });

  it('settles a race one way: a second start, decision or correction finds the first', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Kata Video Editor', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '1' }));
    await setMilestones(db, ctx(), made.id, MILESTONES);
    await publishReady(db, ctx(), [made.id]);
    const [job] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, made.id));
    const editor = await hire(job.slug, 'contract');
    const starts = await Promise.allSettled([startMilestones(db, ctx(), editor.id), startMilestones(db, ctx(), editor.id)]);
    expect(starts.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((starts.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'started' });
    const ms = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, editor.id)).orderBy(w.milestoneRecords.position);
    expect(ms).toHaveLength(2);
    // Two decisions on one appeal at once: one stands, and the milestone follows it.
    await submitMilestone(db, ctx(), ms[0].id, { note: 'The syllabus, delivered to the office.' }, '2027-01-12');
    await decideMilestone(db, ctx(), ms[0].id, 'revision', 'Add the kata for each belt, as the acceptance asks.', '2027-01-13');
    const appeal = await raiseAppeal(db, ctx(), { subject: 'milestone', subjectId: ms[0].id, grounds: 'The contractor says the acceptance does not ask for kata.' }, '2027-01-13');
    const decided = await Promise.allSettled([
      decideAppeal(db, ctx(hr2), appeal.id, { decision: 'upheld', note: 'The acceptance does not name the kata.' }, '2027-01-14'),
      decideAppeal(db, ctx(hr2), appeal.id, { decision: 'dismissed', note: 'The acceptance names the kata for each belt.' }, '2027-01-14'),
    ]);
    expect(decided.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [a] = await db.select().from(w.payAppeals).where(eq(w.payAppeals.id, appeal.id));
    const [m0] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, ms[0].id));
    expect(m0.status).toBe(a.status === 'upheld' ? 'accepted' : 'revision');
    // Two corrections at once that together pass a plan's maximum: one is refused.
    const [march] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.periodStart, '2027-03-01'));
    const race = await Promise.allSettled([
      addCorrection(db, ctx(hr2), { subject: 'incentive_plan', subjectId: march.id, amount: '3000', reason: 'The first of two corrections sent together.' }),
      addCorrection(db, ctx(hr2), { subject: 'incentive_plan', subjectId: march.id, amount: '3000', reason: 'The second of two corrections sent together.' }),
    ]);
    expect(race.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((race.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'cap' });
  });
});

describe('the pages', () => {
  const admin = readFileSync('src/pages/admin/pay-records.astro', 'utf8');
  const mine = readFileSync('src/pages/employee/pay.astro', 'utf8');

  it('keeps the office page behind hr:read, and every change behind hr:write, re-checked on each post', () => {
    expect(admin).toMatch(/<AdminShell[\s\S]*?requires="hr:read"/);
    expect(admin).toMatch(/const mayWrite = !!principal && canAnywhere\(principal, 'hr:write'\)/);
    expect(admin).toMatch(/\} else if \(!mayWrite\) \{\s*Astro\.response\.status = 403;/);
    expect(admin).toContain("rateLimit(Astro.request, 'admin-pay-records'");
    for (const act of ['plan-create', 'plan-task', 'plan-fix', 'plan-withdraw', 'result', 'plan-review', 'plan-paid', 'ms-start', 'ms-submit', 'ms-decide', 'ms-settle', 'ms-cancel', 'appeal-raise', 'appeal-decide', 'correction', 'correction-paid']) {
      expect(admin, act).toContain(`act === '${act}'`);
      expect(admin, act).toContain(`value="${act}"`);
    }
    // A fragment that comes back from the form is kept only in the page's own shapes.
    expect(admin).toContain('/^(?:plan|ms)-\\d{1,9}$|^milestones$/.test(anchor)');
  });

  it('lets the person act only on their own record, and says the amounts are before deductions', () => {
    expect(mine).toContain('<EmployeeShell');
    expect(mine).toContain("rateLimit(Astro.request, 'employee-pay'");
    expect(mine).toMatch(/const mine = await myPayRecords\(db\(\), identity\.principal\)/);
    expect(mine).toMatch(/if \(!ownsIt\) \{\s*Astro\.response\.status = 403;/);
    expect(mine).toContain('before tax and statutory deductions, which payroll applies');
    // Results, reviews and payments are the office's, never posted from here.
    for (const fn of ['recordResult', 'reviewPlan', 'markPlanPaid', 'decideMilestone', 'settleMilestone', 'decideAppeal', 'addCorrection']) expect(mine, fn).not.toContain(fn);
    for (const page of [admin, mine]) expect(page).toContain("'Cache-Control', 'no-store, max-age=0'");
  });

  it('is in both menus', async () => {
    const { EMPLOYEE_NAV, ADMIN_GROUPS } = await import('../src/lib/surface');
    expect(EMPLOYEE_NAV.map((n) => n.href)).toContain('/employee/pay');
    expect(ADMIN_GROUPS.flatMap((g) => g.modules).find((m) => m.href === '/admin/pay-records')).toMatchObject({ action: 'hr:read' });
  });
});

describe('offers made only on terms that can be kept, corrections to a post, a blocker\'s days, and the desk', () => {
  let post: any;
  beforeAll(async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Treasury Executive', openings: '6' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '6000', variableBasis: 'The treasury reports and the reconciliations' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    await publishReady(db, ctx(), [made.id]);
    [post] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, made.id));
  });
  const applicant = async (slug: string, name: string) => {
    n += 1;
    const r = await applyForVacancy(db, { slug, applicantName: name, applicantEmail: `applicant${n}@test.invalid`, dateOfBirth: '1995-02-01' } as any);
    return (await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference)))[0];
  };
  const reason = 'Test: no market evidence is held in a test database.';

  it('makes no offer on variable pay without its rules, or on a milestone post without its milestones', async () => {
    // The rules taken off a live post: its variable pay is left with nothing to earn it by.
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Receivables Executive', openings: '2' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '4000', variableBasis: 'Collections made on time' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    await publishReady(db, ctx(), [made.id]);
    const [live] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, made.id));
    const app = await applicant(live.slug, 'Rules Gone');
    expect(await setIncentiveRules(db, ctx(), made.id, { clear: true })).toMatchObject({ changed: true });
    await approveSalary(db, ctx(), made.id, reason);
    await expect(makeOffer(db, ctx(), { applicationId: app.id, employmentType: 'permanent', proposedStartOn: '2027-01-01' } as any))
      .rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/variable pay with no complete rules for earning it/) });
    // Every milestone emptied on a live contract post.
    const job = await createCatalogueVacancy(db, ctx(), fields({ title: 'Kata Illustrator', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '1' }));
    await setMilestones(db, ctx(), job.id, MILESTONES);
    await publishReady(db, ctx(), [job.id]);
    const [contractLive] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, job.id));
    const app2 = await applicant(contractLive.slug, 'Milestones Gone');
    expect(await setMilestones(db, ctx(), job.id, { title: [], fee: [], acceptance: [], revisions: [], reviewDays: [], payWithinDays: [] })).toMatchObject({ changed: true, totalMinor: 0 });
    await expect(makeOffer(db, ctx(), { applicationId: app2.id, employmentType: 'contract', proposedStartOn: '2027-01-01' } as any))
      .rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/does not yet set its milestones out in full/) });
    // A period no plan can cover, however it came about.
    await db.update(w.vacancies).set({ salaryPeriod: 'hour' }).where(eq(w.vacancies.id, post.id));
    const app3 = await applicant(post.slug, 'Paid By The Hour');
    await expect(makeOffer(db, ctx(), { applicationId: app3.id, employmentType: 'permanent', proposedStartOn: '2027-01-01' } as any))
      .rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/a month or a year at a time/) });
    await db.update(w.vacancies).set({ salaryPeriod: 'month' }).where(eq(w.vacancies.id, post.id));
  });

  it('refuses an approval sent from a page opened before the pay changed, even once someone approved the change', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Audit Executive', openings: '1' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '5000', variableBasis: 'The audit files closed' });
    await approveSalary(db, ctx(), made.id, reason);
    const read = async () => (await db.select().from(w.vacancies).where(eq(w.vacancies.id, made.id)))[0];
    await setPayParts(db, ctx(), made.id, { variableMax: '5000', variableBasis: 'The audit files closed' });
    const opened = payFingerprint(await read());
    await setPayParts(db, ctx(), made.id, { variableMax: '50000', variableBasis: 'The audit files closed' });
    await approveSalary(db, ctx(hr2), made.id, reason);
    await expect(approveSalary(db, ctx(), made.id, reason, TODAY, opened)).rejects.toMatchObject({ code: 'changed', message: expect.stringMatching(/approved as it reads now/) });
    // The same page code, sent again for the pay as it is, is a quiet no-op.
    await approveSalary(db, ctx(), made.id, reason, TODAY, payFingerprint(await read()));
  });

  it('keeps a post\'s parts, rules and milestones possible when its draft is corrected or its pay kind changes', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Billing Executive', openings: '1' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '5000', variableBasis: 'Invoices raised on time', target: '42000' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Billing Executive', openings: '1', salary_min: '300', salary_max: '400', salary_period: 'hour' })))
      .rejects.toMatchObject({ code: 'bad_terms', message: expect.stringMatching(/earned a month or a year at a time/) });
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Billing Executive', openings: '1', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '' })))
      .rejects.toMatchObject({ code: 'bad_terms', message: expect.stringMatching(/only a paid post has/) });
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Billing Executive', openings: '1', salary_min: '45000', salary_max: '50000' })))
      .rejects.toMatchObject({ code: 'bad_pay_parts', message: expect.stringMatching(/The target cannot be below the fixed pay/) });
    await expect(setPostTerms(db, ctx(), made.id, { pay_kind: 'milestone' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/only a paid post has/) });
    // A correction the parts still fit is made.
    expect(await updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Billing Executive', openings: '1', salary_min: '32000', salary_max: '40000' }))).toMatchObject({ salaryMinMinor: 3_200_000 });
  });

  it('keeps a plan to days the person is employed', async () => {
    const app = await applicant(post.slug, 'Joins Mid Month');
    const offer = await makeOffer(db, ctx(), { applicationId: app.id, employmentType: 'permanent', proposedStartOn: '2027-02-15' } as any);
    const { employment } = await acceptOffer(db, ctx(), offer.id);
    await expect(createPlan(db, ctx(), { employmentId: employment.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY))
      .rejects.toMatchObject({ code: 'dates', message: 'This employment starts on 2027-02-15: a plan covers days the person is employed, so start it on 2027-02-15 or later.' });
    expect((await createPlan(db, ctx(), { employmentId: employment.id, periodStart: '2027-02-15', periodEnd: '2027-03-14' }, TODAY)).variableMaxMinor).toBe(600_000);
    await db.update(w.employments).set({ noticeEndsOn: '2027-04-10' }).where(eq(w.employments.id, employment.id));
    await expect(createPlan(db, ctx(), { employmentId: employment.id, periodStart: '2027-04-01', periodEnd: '2027-04-30' }, TODAY))
      .rejects.toMatchObject({ code: 'dates', message: 'This employment ends on 2027-04-10: end the plan on or before that day.' });
  });

  it('gives the person the days a blocker moved a deadline by, before the review, and the desk waits for them', async () => {
    const emp = await hire(post.slug);
    const plan = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY);
    await fixPlan(db, ctx(), plan.id, TODAY);
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    await recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '100', deliveredOn: '2027-02-20', quality: 'meets', evidenceNote: 'The filed report' }, '2027-03-01');
    await recordResult(db, ctx(), tasks[1].id, { deliveredPercent: '0', blockedDays: '10', blockerNote: 'The bank held the statement for ten days.', controllable: 'yes' }, '2027-03-01');
    const reviewLine = async (day: string) => (await payRecordsDesk(db, hr, day)).due.filter((d) => d.what.includes(plan.reference)).map((d) => d.what);
    expect(await reviewLine('2027-03-01')).toEqual([]);
    expect(await reviewLine('2027-03-11')).toEqual([`Review the plan ${plan.reference}: the last deadline a blocker moved was 2027-03-10`]);
    await expect(reviewPlan(db, ctx(hr2), plan.id, 'Reviewing as soon as the month ends.', '2027-03-01'))
      .rejects.toMatchObject({ code: 'early', message: '"Bank reconciliation" was held up 10 days by a blocker, so its deadline moved to 2027-03-10: review the plan after that, or once it is delivered in full.' });
    // Delivered within the days the blocker gave: on time, and earned in full.
    await recordResult(db, ctx(), tasks[1].id, { deliveredPercent: '100', deliveredOn: '2027-03-08', quality: 'meets', evidenceNote: 'The signed reconciliation', blockedDays: '10', blockerNote: 'The bank held the statement for ten days.', controllable: 'yes' }, '2027-03-08');
    expect(await reviewPlan(db, ctx(hr2), plan.id, '', '2027-03-08')).toMatchObject({ earnedMinor: 600_000 });
  });

  it('tells the office to withdraw a draft whose period started before it was fixed', async () => {
    const emp = await hire(post.slug);
    const draft = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-05-01', periodEnd: '2027-05-31' }, TODAY);
    const line = async (day: string) => (await payRecordsDesk(db, hr, day)).due.filter((d) => d.what.includes(draft.reference)).map((d) => [d.what, d.overdue]);
    expect(await line('2027-04-20')).toEqual([[`Fix the plan ${draft.reference} (2027-05-01 to 2027-05-31) before 2027-05-01`, false]]);
    expect(await line('2027-05-02')).toEqual([[`Withdraw the draft plan ${draft.reference} (2027-05-01 to 2027-05-31): its period started before it was fixed, so it can no longer be fixed`, true]]);
    await expect(fixPlan(db, ctx(), draft.id, '2027-05-02')).rejects.toMatchObject({ code: 'in_advance' });
  });

  it('settles a delivery and an appeal sent at the same moment one way', async () => {
    const job = await createCatalogueVacancy(db, ctx(), fields({ title: 'Grading Video Editor', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '1' }));
    await setMilestones(db, ctx(), job.id, MILESTONES);
    await publishReady(db, ctx(), [job.id]);
    const [live] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, job.id));
    const editor = await hire(live.slug, 'contract');
    const me = await loginFor(editor);
    await startMilestones(db, ctx(), editor.id);
    const [m] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, editor.id)).orderBy(w.milestoneRecords.position);
    await submitMilestone(db, ctx(me), m.id, { note: 'The syllabus, shared read-only at the usual link.' }, '2027-01-12');
    await decideMilestone(db, ctx(), m.id, 'revision', 'Add the kata for each belt, as the acceptance asks.', '2027-01-13');
    const both = await Promise.allSettled([
      raiseAppeal(db, ctx(me), { subject: 'milestone', subjectId: m.id, grounds: 'The acceptance does not ask for the kata.' }, '2027-01-14'),
      submitMilestone(db, ctx(me), m.id, { note: 'The revision, with the kata added for each belt.' }, '2027-01-14'),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [now] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, m.id));
    const open = await db.select().from(w.payAppeals).where(and(eq(w.payAppeals.subjectId, m.id), eq(w.payAppeals.subject, 'milestone')));
    // Either the appeal came first and the milestone waits for it, or the delivery did and there is no appeal.
    if (open.length) expect([now.status, now.submissions, open[0].status]).toEqual(['revision', 1, 'open']);
    else expect([now.status, now.submissions]).toEqual(['submitted', 2]);
  });
});

describe('second reviews: a scale approves a figure alone, how a post is paid, a restore, and records kept as they happened', () => {
  const reason = 'Test: no market evidence is held in a test database.';
  const chief: Principal = { userId: 64, label: 'chief executive', bindings: bind('SUPER_ADMIN') };
  const read = async (id: number) => (await db.select().from(w.vacancies).where(eq(w.vacancies.id, id)))[0];
  let live: any;
  beforeAll(async () => {
    await db.insert(s.users).values({ id: 64, email: 'u64@test.invalid', status: 'active' }).onConflictDoNothing();
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Reconciliations Executive', openings: '4' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '6000', variableBasis: 'The reconciliations closed on time' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    await publishReady(db, ctx(), [made.id]);
    live = await read(made.id);
  });

  it('asks for the fixed pay when a correction would leave parts with nothing to be measured against', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Payroll Audit Executive', openings: '1' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '5000', variableBasis: 'Payroll run on time' });
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Payroll Audit Executive', openings: '1', salary_min: '', salary_max: '' })))
      .rejects.toMatchObject({ code: 'bad_pay_parts', message: expect.stringMatching(/no fixed pay to measure them against/) });
  });

  it('lets an approved scale approve a figure alone, never the parts or rules beside it, nor change their currency or period', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Settlements Executive', openings: '1' }));
    await setPayParts(db, ctx(), made.id, { variableMax: '5000', variableBasis: 'Settlements closed on time' });
    await setIncentiveRules(db, ctx(), made.id, RULES);
    const x = await savePayScale(db, ctx(chief), { level: 'executive', appliesTo: 'all', currency: 'INR', min: '30000', max: '45000', period: 'month' });
    expect(await approvePayScales(db, ctx(chief), [x.id], { [x.id]: 'Test: set by the board for every executive post.' }, TODAY)).toEqual({ approved: 1, held: [] });
    // The pay left blank takes the scale's figure as proposed: the variable pay and its rules are approved with it, on the post's page.
    expect(await updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Settlements Executive', openings: '1', salary_min: '', salary_max: '' })))
      .toMatchObject({ salaryMinMinor: 3_000_000, salaryMaxMinor: 4_500_000, salaryStatus: 'proposed' });
    // A post with no parts takes it approved, as the scale is.
    const plain = await createCatalogueVacancy(db, ctx(), fields({ title: 'Ledger Executive', openings: '1' }));
    expect(await updateDraftVacancy(db, ctx(), plain.id, fields({ title: 'Ledger Executive', openings: '1', salary_min: '', salary_max: '' })))
      .toMatchObject({ salaryMinMinor: 3_000_000, salaryStatus: 'approved' });
    // Amounts in rupees stay in rupees; parts and rules by the month stay by the month.
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Settlements Executive', openings: '1', salary_currency: 'USD', salary_min: '3000', salary_max: '4000' })))
      .rejects.toMatchObject({ code: 'bad_terms', message: expect.stringMatching(/amounts in INR. Keep the pay in INR/) });
    await expect(updateDraftVacancy(db, ctx(), made.id, fields({ title: 'Settlements Executive', openings: '1', salary_min: '400000', salary_max: '500000', salary_period: 'year' })))
      .rejects.toMatchObject({ code: 'bad_terms', message: expect.stringMatching(/are by the month. Keep the pay by the month/) });
  });

  it('applies a scale to plain paid posts with no pay, and gives none to a post paid by milestone or to pay with parts', async () => {
    const bare = async (title: string, over: Record<string, string> = {}) => {
      const p = await createCatalogueVacancy(db, ctx(), fields({ title, openings: '1', ...over }));
      // As a post made before the scale was approved: no pay yet.
      await db.update(w.vacancies).set({ salaryMinMinor: null, salaryMaxMinor: null, salaryStatus: 'to_be_confirmed', salaryApprovedByUserId: null, salaryApprovedAt: null, salaryReviewBy: null })
        .where(eq(w.vacancies.id, p.id));
      return p;
    };
    const plain = await bare('Cash Executive');
    const parted = await bare('Expenses Executive');
    await setPayParts(db, ctx(), parted.id, { benefits: 'Health cover for the family' });
    // A post paid by milestone made while a scale covers its level takes none: it is paid its milestones' total.
    const byMilestone = await createCatalogueVacancy(db, ctx(), fields({ title: 'Ledger Illustrator', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '1' }));
    expect(byMilestone).toMatchObject({ salaryMinMinor: null, salaryStatus: 'to_be_confirmed' });
    expect((await applyScalesToOpenPosts(db, ctx(chief))).updated).toBeGreaterThanOrEqual(1);
    expect(await read(plain.id)).toMatchObject({ salaryMinMinor: 3_000_000, salaryMaxMinor: 4_500_000, salaryStatus: 'approved' });
    expect(await read(parted.id)).toMatchObject({ salaryMinMinor: null, salaryStatus: 'to_be_confirmed' });
    expect(await read(byMilestone.id)).toMatchObject({ salaryMinMinor: null, salaryStatus: 'to_be_confirmed' });
  });

  it('undoes a pay approval when how the post is paid changes, and gives a post paid by milestone no figure until its milestones are set out', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Grants Writer', openings: '1', salary_min: '50000', salary_max: '60000' }));
    await approveSalary(db, ctx(), made.id, reason);
    await setPostTerms(db, ctx(), made.id, { pay_kind: 'milestone' });
    expect(await read(made.id)).toMatchObject({ payKind: 'milestone', salaryMinMinor: null, salaryMaxMinor: null, salaryStatus: 'to_be_confirmed', salaryApprovedByUserId: null, salaryApprovedAt: null });
    await setMilestones(db, ctx(), made.id, MILESTONES);
    expect(await read(made.id)).toMatchObject({ salaryMinMinor: 5_500_000, salaryMaxMinor: 5_500_000, salaryPeriod: 'engagement', salaryStatus: 'proposed' });
  });

  // PGlite runs one session, so this checks the outcome the lock keeps, not the lock itself.
  it('settles a change of how a post is paid and a change to its parts, sent together, one way', async () => {
    const made = await createCatalogueVacancy(db, ctx(), fields({ title: 'Procurement Executive', openings: '1' }));
    const both = await Promise.allSettled([
      setPostTerms(db, ctx(), made.id, { pay_kind: 'milestone' }),
      setPayParts(db, ctx(), made.id, { benefits: 'Health cover for the family' }),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const v = await read(made.id);
    // Either the kind changed first and the parts were refused, or the parts came first and the kind stayed paid.
    expect(v.payKind === 'milestone' ? hasPayParts(v.payComponents) : v.payKind !== 'paid').toBe(false);
  });

  it('keeps pay with parts, rules or milestones out of the one-press salary approvals', async () => {
    const counts = () => approvalCounts(db, chief);
    const start = await counts();
    const parted = await createCatalogueVacancy(db, ctx(), fields({ title: 'Collections Executive', openings: '1' }));
    await setPayParts(db, ctx(), parted.id, { variableMax: '3000', variableBasis: 'Collections made on time' });
    const mid = await counts();
    expect([mid.ready - start.ready, mid.look - start.look]).toEqual([0, 1]);
    await createCatalogueVacancy(db, ctx(), fields({ title: 'Petty Cash Executive', openings: '1', salary_min: '31000', salary_max: '41000' }));
    const end = await counts();
    expect([end.ready - mid.ready, end.look - mid.look]).toEqual([1, 0]);
  });

  it('lets a restore, and only a restore, load the tasks of a plan that left draft', async () => {
    const [p] = (await pg.query(`SELECT id FROM incentive_plans WHERE status = 'paid' ORDER BY id LIMIT 1`)).rows as any[];
    const add = `INSERT INTO incentive_tasks (plan_id, title, weight, evidence, credit_rule, deadline) VALUES (${p.id}, 'Restored task', 10, 'The file', 'none', '2027-02-25')`;
    const inRestore = async (q: string) => {
      try { await pg.exec(`BEGIN; SELECT set_config('mmakf.restoring', 'on', true); ${q}; ROLLBACK;`); return null; } catch (e: any) { await pg.exec('ROLLBACK').catch(() => {}); return String(e.message); }
    };
    expect(await sqlFails(add)).toMatch(/plan_fixed/);
    expect(await inRestore(add)).toBeNull();
    // The restore's word lasts for its own transaction, and adds tasks only: none is removed.
    expect(await sqlFails(add)).toMatch(/plan_fixed/);
    expect(await inRestore(`DELETE FROM incentive_tasks WHERE plan_id = ${p.id}`)).toMatch(/plan_fixed/);
  });

  it('keeps a plan under way to its review: no results before its period, and none withdrawn after', async () => {
    const emp = await hire(live.slug);
    const plan = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-02-01', periodEnd: '2027-02-28' }, TODAY);
    await fixPlan(db, ctx(), plan.id, TODAY);
    const tasks = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, plan.id)).orderBy(w.incentiveTasks.position);
    await expect(recordResult(db, ctx(), tasks[1].id, { deliveredPercent: '0', blockedDays: '3', blockerNote: 'The bank has not opened the account yet.', controllable: 'no' }, '2027-01-20'))
      .rejects.toMatchObject({ code: 'stage', message: 'The plan\'s period starts on 2027-02-01: results are recorded once it is under way.' });
    await recordResult(db, ctx(), tasks[0].id, { deliveredPercent: '100', deliveredOn: '2027-02-10', quality: 'meets', evidenceNote: 'The filed report' }, '2027-02-12');
    expect(await sqlFails(`UPDATE incentive_plans SET status = 'withdrawn', withdrawn_reason = 'By hand.' WHERE id = ${plan.id}`)).toMatch(/plan_under_way/);
    await expect(withdrawPlan(db, ctx(), plan.id, 'The post was closed early.', '2027-02-12')).rejects.toMatchObject({ code: 'started' });
    expect(await sqlFails(`UPDATE incentive_plans SET created_at = now() - interval '1 year' WHERE id = ${plan.id}`)).toMatch(/plan_fixed/);
    // A withdrawn plan is kept as it was.
    const draft = await createPlan(db, ctx(), { employmentId: emp.id, periodStart: '2027-03-01', periodEnd: '2027-03-31' }, TODAY);
    await withdrawPlan(db, ctx(), draft.id, 'Planned in error for March.', TODAY);
    expect(await sqlFails(`UPDATE incentive_plans SET withdrawn_reason = 'Reworded later.' WHERE id = ${draft.id}`)).toMatch(/plan_kept/);
  });

  it('counts each delivery and each revision once, as it happens, and keeps a cancelled milestone as it was', async () => {
    const job = await createCatalogueVacancy(db, ctx(), fields({ title: 'Kata Narrator', employment_type: 'Contract', pay_kind: 'Paid by milestone', salary_min: '', salary_max: '', salary_period: '', openings: '1' }));
    await setMilestones(db, ctx(), job.id, MILESTONES);
    await publishReady(db, ctx(), [job.id]);
    const narrator = await hire((await read(job.id)).slug, 'contract');
    await startMilestones(db, ctx(), narrator.id);
    const [m, m2] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, narrator.id)).orderBy(w.milestoneRecords.position);
    expect(await sqlFails(`UPDATE milestone_records SET status = 'submitted', submitted_on = '2027-01-12' WHERE id = ${m.id}`)).toMatch(/milestone_history/);
    expect(await sqlFails(`UPDATE milestone_records SET submissions = 3 WHERE id = ${m.id}`)).toMatch(/milestone_history/);
    await submitMilestone(db, ctx(), m.id, { note: 'The syllabus, shared read-only at the usual link.' }, '2027-01-12');
    expect(await sqlFails(`UPDATE milestone_records SET status = 'revision' WHERE id = ${m.id}`)).toMatch(/milestone_history/);
    await decideMilestone(db, ctx(), m.id, 'revision', 'Add the kata for each belt, as the acceptance asks.', '2027-01-13');
    expect((await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, m.id)))[0]).toMatchObject({ status: 'revision', submissions: 1, revisionsUsed: 1 });
    expect(await sqlFails(`UPDATE milestone_records SET created_at = now() WHERE id = ${m.id}`)).toMatch(/milestone_terms/);
    await cancelMilestone(db, ctx(), m2.id, 'The videos are no longer needed.');
    expect(await sqlFails(`UPDATE milestone_records SET cancelled_reason = 'Reworded later.' WHERE id = ${m2.id}`)).toMatch(/milestone_kept/);
  });
});
