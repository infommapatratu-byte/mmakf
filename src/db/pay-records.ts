// One person's pay under the terms they were hired on: incentive plans for a
// period, an independent contract's milestones, appeals and corrections.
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
//
// EMPLOYMENT DATA. Reading someone's records takes hr:read (or being them, or
// their line manager); changing them takes hr:write. A person reads their own
// in the employee area, where they also record a milestone's delivery and
// raise an appeal.
//
//   THE TERMS are the ones the person's offer was made on: when an offer is
//   issued, the post's pay (its figure, parts, incentive rules and milestones)
//   is kept with it (job_offers.pay_terms, src/db/workforce.ts makeOffer), and
//   everything here is copied from that. A later change to the post is for
//   later hires. An offer made before terms were kept with offers falls back
//   to the post's own, and the pages say so.
//   A PLAN is copied from those rules, given dates for its deadlines, and
//   fixed on or before the day its period starts: rules set once the work is
//   under way are not set in advance. It covers at most one pay period (a
//   month or a year of days from its first day), and a shorter plan carries
//   the period's variable pay in proportion to its days, so plans that never
//   overlap never pay more than the ceiling for the time they cover. Once
//   fixed, its terms do not change (the database refuses), and it can be
//   withdrawn only before its period starts.
//   RESULTS are recorded task by task: how much was delivered and when, the
//   evidence seen, its quality, blockers and the days they lasted, and whether
//   a shortfall was within the person's control. A plan's task can point at a
//   task in the work queue, whose warnings (escalations, blocks, a missed due
//   time) are put in front of the reviewer. A warning never moves pay.
//   THE REVIEW is a person's, never the worker's own, and never automatic. It
//   settles every task's credit and the plan's pay at once, from the results
//   as they stand at that moment, notes the approved time from the timesheet,
//   and opens the appeal window. A review that pays less than the maximum
//   says why.
//   EARNED PAY IS NEVER ERASED. A review is not redone; a correction adds pay
//   beside it, and nothing takes pay away. When the office records a payment
//   it says which of the record's corrections that payment included; any
//   other stays owed, on the office's list, until its own payment is
//   recorded. The figures here are the variable pay earned, before tax and
//   statutory deductions, which payroll applies; nothing here pays anyone,
//   and a payment is recorded as payroll reports it.
//   MILESTONES are copied from the terms the contract was offered on when it
//   starts. A delivery is accepted, sent back for one of the revisions
//   included, or (only once those are used) declined with reasons; a declined
//   milestone can be accepted on appeal. Accepted is earned.
//   APPEALS: one per decision (a plan's review once; a milestone's decision
//   on each delivery once), decided by someone other than the person
//   appealing and other than the person whose decision is appealed, as it
//   stood when the appeal was raised. While a milestone's appeal is open the
//   milestone waits for it.

import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import * as o from './operations.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere, ForbiddenError, type Principal } from '@/lib/rbac';
import { reference } from '@/lib/refs';
import { actorPerson, canReadEmployment } from './workforce';
import { istToday } from './pay-evidence';
import { isUniqueViolation, raisedBy } from './pgerror';
import { majorToMinor } from './recruitment';
import {
  rulesOf, rulesProblems, milestonesOf, milestoneProblems, variableMaxOf, settle, addDays, daysBetween, isDate, exactMoney,
  payPeriodFrom, planCeiling, QUALITY, type Quality, type CreditRule,
} from '@/lib/hiring/terms';

type DB = any;

export class PayRecordError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'PayRecordError';
  }
}
export const isPayRecordError = (e: unknown): e is PayRecordError => e instanceof PayRecordError;

/** The shortest reason, grounds or decision note a person is asked for. */
export const NOTE_MIN = 10;

export const PLAN_STATUS: Record<string, string> = {
  draft: 'Draft: dates still being set', fixed: 'Fixed: the period is under way or ahead', reviewed: 'Reviewed: to be paid',
  paid: 'Paid', withdrawn: 'Withdrawn',
};
export const MILESTONE_STATUS: Record<string, string> = {
  open: 'Not delivered yet', submitted: 'Delivered, waiting for review', revision: 'Revision asked for', declined: 'Declined',
  accepted: 'Accepted: to be paid', settled: 'Paid', cancelled: 'Cancelled',
};
export const APPEAL_STATUS: Record<string, string> = { open: 'Open', upheld: 'Upheld', dismissed: 'Dismissed' };
export const SUBJECTS = { incentive_plan: 'Incentive plan', milestone: 'Milestone' } as const;
/** What each entry in a record's history says happened. */
export const EVENT_LABEL: Record<string, string> = {
  created: 'Plan started', fixed: 'Plan fixed', withdrawn: 'Plan withdrawn', result: 'Result recorded', reviewed: 'Reviewed and settled',
  paid: 'Payment recorded', started: 'Milestone started', submitted: 'Delivered', resubmitted: 'Revision delivered',
  accepted: 'Accepted', revision: 'Revision asked for', declined: 'Declined', cancelled: 'Cancelled',
  appeal: 'Appeal raised', appeal_upheld: 'Appeal upheld', appeal_dismissed: 'Appeal dismissed',
  correction: 'Correction added', correction_paid: 'Correction paid',
};
export type Subject = keyof typeof SUBJECTS;

const clean = (v: unknown, max = 600) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim().slice(0, max);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const dateOf = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
/** Any kind of minus or dash: a pasted "−500" is a deduction, and pay is never taken away. */
const MINUS = /[-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/;
/** An amount in major units to minor; NaN for anything that is not one, a minus sign of any kind included. */
const amountOf = (x: unknown): number | null => (MINUS.test(String(x ?? '')) ? Number.NaN : majorToMinor(x));
const CURRENCY = /^[A-Z]{3}$/;
/** The day a moment fell on in India. */
const istDay = (x: unknown) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date(x as any));
/** The day a plan was reviewed, as its own dates count it. */
const reviewedOn = (p: any) => addDays(dateOf(p.appealBy), -Number(p.appealDays));
/** "by the month", "for the engagement": how a period's pay is said. */
const byThe = (period: string) => (period === 'engagement' ? 'for the engagement' : `by the ${period}`);

/** Friendlier words for what the database refuses. */
function refused(err: unknown): never {
  if (isPayRecordError(err)) throw err;
  if (raisedBy(err, 'plan_overlap')) throw new PayRecordError('overlap', 'This person already has a plan for part of that period. One plan covers a period, so no day is paid twice.');
  if (raisedBy(err, 'plan_fixed')) throw new PayRecordError('fixed', 'The plan is fixed: its terms no longer change.');
  if (raisedBy(err, 'plan_settled')) throw new PayRecordError('settled', 'The plan is settled: what the review found stays as it is. Add a correction instead.');
  if (raisedBy(err, 'plan_status') || raisedBy(err, 'milestone_status')) throw new PayRecordError('stage', 'That step does not follow from where the record stands now. Reload the page.');
  if (raisedBy(err, 'milestone_earned')) throw new PayRecordError('earned', 'The milestone is accepted: its fee is earned, and that does not change.');
  if (raisedBy(err, 'plan_under_way')) throw new PayRecordError('started', 'Results are recorded on this plan, so it runs to its review: nothing earned under it is lost.');
  throw err;
}

/** Someone else acted on the same record a moment ago. */
const tooLate = () => new PayRecordError('stage', 'Someone else changed this record a moment ago. Reload the page to see where it stands.');

// ─── Who, and whose ─────────────────────────────────────────────────────────

async function employmentOf(db: DB, employmentId: number) {
  const [row] = await db.select({ e: w.employments, fullName: s.persons.fullName })
    .from(w.employments).innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .where(eq(w.employments.id, employmentId)).limit(1);
  if (!row) throw new PayRecordError('not_found', 'No such employment.');
  return { ...row.e, fullName: row.fullName as string };
}

/** The post a person was hired to: the vacancy of the accepted offer that made their employment. */
export async function postOf(db: DB, employmentId: number) {
  return (await agreedTerms(db, employmentId)).post;
}

/** Terms read from a post, or from the copy of a post's pay kept with an offer. */
export interface TermsSource {
  payKind?: string | null; salaryStatus?: string | null; salaryCurrency?: string | null; salaryPeriod?: string | null;
  salaryMinMinor?: number | null; salaryMaxMinor?: number | null; payComponents?: unknown;
}

/**
 * The pay terms a person was hired on: the copy kept with their accepted
 * offer ('offer'), or, for an offer made before terms were kept with offers,
 * the post as it reads now ('post'). Plans and milestones are copied from
 * these, so a later change to the post never reaches someone already hired.
 */
export async function agreedTerms(db: DB, employmentId: number) {
  const [row] = await db.select({ v: w.vacancies, payTerms: w.jobOffers.payTerms, offerRef: w.jobOffers.reference }).from(w.jobOffers)
    .innerJoin(w.vacancies, eq(w.vacancies.id, w.jobOffers.vacancyId))
    .where(and(eq(w.jobOffers.employmentId, employmentId), eq(w.jobOffers.status, 'accepted'))).orderBy(desc(w.jobOffers.id)).limit(1);
  if (!row) return { post: null, source: null as TermsSource | null, from: null as 'offer' | 'post' | null, offerRef: null as string | null, terms: postTerms(null) };
  const kept = row.payTerms && typeof row.payTerms === 'object' ? (row.payTerms as TermsSource) : null;
  const source: TermsSource = kept ?? row.v;
  return { post: row.v, source, from: (kept ? 'offer' : 'post') as 'offer' | 'post', offerRef: row.offerRef as string, terms: postTerms(source) };
}

async function isTheirs(db: DB, principal: Principal, employment: { personId: number }) {
  const me = await actorPerson(db, principal);
  return me != null && me === employment.personId;
}

async function assertMayRead(db: DB, principal: Principal, employment: any) {
  if (!(await canReadEmployment(db, principal, employment))) throw new ForbiddenError('hr:read');
}

/** hr:write, and never on one's own pay. */
async function assertMayDecide(db: DB, principal: Principal, employment: any, what: string) {
  assertCanAnywhere(principal, 'hr:write');
  if (await isTheirs(db, principal, employment)) throw new PayRecordError('own', `You cannot ${what} on your own pay: someone else does.`);
}

async function note(db: DB, principal: Principal, e: { employmentId: number; subject: string; subjectId: number; kind: string; note?: string | null; amountMinor?: number | null }) {
  await db.insert(w.payRecordEvents).values({
    employmentId: e.employmentId, subject: e.subject, subjectId: e.subjectId, kind: e.kind,
    note: e.note ?? null, amountMinor: e.amountMinor ?? null,
    actorUserId: principal.userId ?? null, actorLabel: principal.label || 'unknown',
  });
}

/** The rules and milestones in a set of terms, if valid, and whether that pay was approved. */
export function postTerms(v: TermsSource | null | undefined) {
  if (!v) return { rules: null, milestones: [], approved: false, variableMaxMinor: null as number | null };
  const approved = v.salaryStatus === 'approved';
  const rules = v.payKind === 'paid' ? rulesOf(v.payComponents) : null;
  const ms = v.payKind === 'milestone' ? milestonesOf(v.payComponents) : [];
  return {
    rules: rules && !rulesProblems(rules).length ? rules : null,
    milestones: ms.length && !milestoneProblems(ms).length ? ms : [],
    approved,
    variableMaxMinor: variableMaxOf(v.payComponents),
  };
}

// ─── Plans ──────────────────────────────────────────────────────────────────

async function planOf(db: DB, planId: number, lock?: 'update' | 'share') {
  const q = db.select().from(w.incentivePlans).where(eq(w.incentivePlans.id, planId));
  const [p] = await (lock ? q.for(lock) : q.limit(1));
  if (!p) throw new PayRecordError('not_found', 'No such plan.');
  return p;
}

async function tasksOf(db: DB, planId: number, lock = false) {
  const q = db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.planId, planId)).orderBy(asc(w.incentiveTasks.position), asc(w.incentiveTasks.id));
  return lock ? q.for('update') : q;
}

/**
 * Start a person's plan for one period from the rules they were hired on. A
 * draft: each task's deadline starts at the period's last day and is set from
 * the rules' words before the plan is fixed.
 */
export async function createPlan(db: DB, ctx: AuditContext, input: { employmentId: number; periodStart: unknown; periodEnd: unknown; title?: unknown }, today: string = istToday()) {
  const employment = await employmentOf(db, input.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'set a plan');
  if (employment.status === 'ended') throw new PayRecordError('ended', 'This employment has ended.');
  const { post, source, from, terms } = await agreedTerms(db, employment.id);
  if (!post || !source) throw new PayRecordError('no_rules', 'This employment did not come from an offer on a post, so there are no agreed rules to keep a plan by.');
  if (!terms.rules || !terms.approved) {
    throw new PayRecordError('no_rules', from === 'offer'
      ? 'The offer this person accepted set out no approved rules for variable pay, so no plan can be kept for them. Their terms are the ones they were offered.'
      : 'This person\'s post has no approved rules for variable pay. Set them on the post, approve its pay, then start the plan.');
  }
  if (!terms.variableMaxMinor) {
    throw new PayRecordError('no_variable', from === 'offer'
      ? 'The offer this person accepted has no variable pay, so no plan can be kept for them.'
      : 'This person\'s post has no variable-pay amount. Set it under the parts of the pay, approve the pay, then start the plan.');
  }
  const period = String(source.salaryPeriod ?? '');
  if (period !== 'month' && period !== 'year') {
    throw new PayRecordError('period', `This person is paid ${period ? byThe(period) : 'with no period given'}: plans are kept for pay by the month or by the year.`);
  }
  const currency = String(source.salaryCurrency || 'INR');
  if (!CURRENCY.test(currency)) throw new PayRecordError('currency', `The currency on this person's terms (${currency}) is not a three-letter code such as INR, so no plan can be kept in it.`);
  const start = String(input.periodStart ?? '').trim();
  const end = String(input.periodEnd ?? '').trim();
  if (!isDate(start) || !isDate(end)) throw new PayRecordError('dates', 'Give the period\'s first and last days.');
  if (end < start) throw new PayRecordError('dates', 'The period ends before it starts.');
  if (start < today) throw new PayRecordError('in_advance', `A plan is set before its period starts: start it on ${today} or later.`);
  const joined = dateOf(employment.startedOn);
  if (start < joined) throw new PayRecordError('dates', `This employment starts on ${joined}: a plan covers days the person is employed, so start it on ${joined} or later.`);
  const leaves = [employment.endedOn, employment.noticeEndsOn].filter(Boolean).map(dateOf).sort()[0];
  if (leaves && end > leaves) throw new PayRecordError('dates', `This employment ends on ${leaves}: end the plan on or before that day.`);
  const span = daysBetween(start, end) + 1;
  const one = payPeriodFrom(start, period);
  if (span > one.days) throw new PayRecordError('dates', `One plan covers one pay period: from ${start}, a ${period} runs to ${one.lastDay} (${plural(one.days, 'day')}).`);
  const ceiling = planCeiling(terms.variableMaxMinor, span, one.days);
  if (ceiling < 1) throw new PayRecordError('dates', 'The period is too short to carry any of the variable pay. Give it more days.');
  const r = terms.rules;
  const title = clean(input.title, 160) || `${post.title}: ${start} to ${end}`;
  const share = span < one.days ? ` (${plural(span, 'day')} of the ${plural(one.days, 'day')} in the ${period} that carries ${exactMoney(terms.variableMaxMinor, currency)})` : '';
  let plan: any;
  await db.transaction(async (tx: DB) => {
    [plan] = await tx.insert(w.incentivePlans).values({
      reference: reference('INC'), employmentId: employment.id, vacancyId: post.id, title, periodStart: start, periodEnd: end,
      currency, variableMaxMinor: ceiling, reviewerLabel: r.reviewer,
      partlyPercent: r.partlyPercent, latePercent: r.latePercent, payoutRule: r.payout, payWithinDays: r.payWithinDays, appealDays: r.appealDays,
      createdByUserId: ctx.principal.userId ?? null,
    }).returning();
    await tx.insert(w.incentiveTasks).values(r.tasks.map((t, i) => ({
      planId: plan.id, position: i, title: t.title, weight: t.weight, evidence: t.evidence, creditRule: t.credit, deadline: end, deadlineWords: t.deadline,
    })));
    await note(tx, ctx.principal, {
      employmentId: employment.id, subject: 'incentive_plan', subjectId: plan.id, kind: 'created',
      note: `${start} to ${end}, up to ${exactMoney(ceiling, currency)}${share}, on the rules ${from === 'offer' ? 'the offer set out' : 'the post sets out'}.`,
    });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'incentive_plan', entityId: plan.id, action: 'create', newValue: { employmentId: employment.id, vacancyId: post.id, periodStart: start, periodEnd: end, variableMaxMinor: ceiling, terms: from } });
  return plan;
}

/** A draft plan's task: its deadline. A draft or fixed plan's task: the work-queue task it watches, by reference. */
export async function setPlanTask(db: DB, ctx: AuditContext, taskId: number, input: { deadline?: unknown; workTask?: unknown }) {
  const [t] = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.id, taskId)).limit(1);
  if (!t) throw new PayRecordError('not_found', 'No such task.');
  const plan = await planOf(db, t.planId);
  const employment = await employmentOf(db, plan.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'set a plan');
  const set: Record<string, unknown> = {};
  if (input.deadline !== undefined && String(input.deadline).trim() && String(input.deadline).trim() !== dateOf(t.deadline)) {
    if (plan.status !== 'draft') throw new PayRecordError('fixed', 'The plan is fixed: its deadlines no longer change.');
    const d = String(input.deadline).trim();
    if (!isDate(d) || d < dateOf(plan.periodStart) || d > dateOf(plan.periodEnd)) throw new PayRecordError('dates', `A deadline falls inside the plan's period, ${dateOf(plan.periodStart)} to ${dateOf(plan.periodEnd)}.`);
    set.deadline = d;
  }
  if (input.workTask !== undefined) {
    if (!['draft', 'fixed'].includes(plan.status)) throw new PayRecordError('settled', 'The plan is settled.');
    const ref = clean(input.workTask, 40).toUpperCase();
    if (!ref) set.taskId = null;
    else {
      const [q] = await db.select({ id: o.tasks.id }).from(o.tasks).where(eq(o.tasks.ref, ref)).limit(1);
      if (!q) throw new PayRecordError('no_task', `No task in the work queue has the reference ${ref}.`);
      set.taskId = q.id;
    }
    if ((set.taskId ?? null) === (t.taskId ?? null)) delete set.taskId;
  }
  if (!Object.keys(set).length) return { changed: false };
  try {
    await db.update(w.incentiveTasks).set({ ...set, updatedAt: new Date() }).where(eq(w.incentiveTasks.id, taskId));
  } catch (err) { refused(err); }
  await writeAudit(db, ctx, { entityType: 'incentive_task', entityId: taskId, action: 'update', oldValue: { deadline: dateOf(t.deadline), taskId: t.taskId }, newValue: set });
  return { changed: true };
}

/**
 * Fix a plan: from now its terms are the person's, and do not change. Only on
 * or before the day its period starts, which is what "in advance" means.
 */
export async function fixPlan(db: DB, ctx: AuditContext, planId: number, today: string = istToday()) {
  const plan = await planOf(db, planId);
  const employment = await employmentOf(db, plan.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'fix a plan');
  if (plan.status !== 'draft') throw new PayRecordError('stage', 'Only a draft plan is fixed.');
  if (today > dateOf(plan.periodStart)) throw new PayRecordError('in_advance', `The period started on ${dateOf(plan.periodStart)}: a plan is fixed before its period starts. Withdraw this draft and start one for a later period.`);
  const tasks = await tasksOf(db, planId);
  if (!tasks.length) throw new PayRecordError('empty', 'The plan has no tasks.');
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.incentivePlans).set({ status: 'fixed', fixedAt: new Date(), fixedByUserId: ctx.principal.userId ?? null, fixedByLabel: ctx.principal.label, updatedAt: new Date() })
      .where(and(eq(w.incentivePlans.id, planId), eq(w.incentivePlans.status, 'draft'))).returning({ id: w.incentivePlans.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, { employmentId: plan.employmentId, subject: 'incentive_plan', subjectId: planId, kind: 'fixed', note: 'Before its period started. Its terms no longer change.' });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'incentive_plan', entityId: planId, action: 'approve', newValue: { status: 'fixed' } });
}

/** Withdraw a plan: a draft at any time, a fixed plan only before its period starts. */
export async function withdrawPlan(db: DB, ctx: AuditContext, planId: number, reason: unknown, today: string = istToday()) {
  const plan = await planOf(db, planId);
  const employment = await employmentOf(db, plan.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'withdraw a plan');
  const why = clean(reason);
  if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Say why the plan is withdrawn (at least ${NOTE_MIN} characters).`);
  if (plan.status === 'fixed' && today >= dateOf(plan.periodStart)) {
    throw new PayRecordError('started', 'The period has started: the plan runs to its review, so nothing earned under it is lost.');
  }
  if (!['draft', 'fixed'].includes(plan.status)) throw new PayRecordError('stage', 'Only a draft, or a fixed plan whose period has not started, is withdrawn.');
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.incentivePlans).set({ status: 'withdrawn', withdrawnReason: why, updatedAt: new Date() })
      .where(and(eq(w.incentivePlans.id, planId), eq(w.incentivePlans.status, plan.status))).returning({ id: w.incentivePlans.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, { employmentId: plan.employmentId, subject: 'incentive_plan', subjectId: planId, kind: 'withdrawn', note: why });
  }).catch(refused);
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'incentive_plan', entityId: planId, action: 'update', oldValue: { status: plan.status }, newValue: { status: 'withdrawn' } });
}

export interface ResultInput {
  deliveredPercent?: unknown; deliveredOn?: unknown; quality?: unknown; blockedDays?: unknown; blockerNote?: unknown;
  controllable?: unknown; evidenceNote?: unknown; note?: unknown;
}

/** Record what happened to one task of a fixed plan. It can be corrected until the review. */
export async function recordResult(db: DB, ctx: AuditContext, taskId: number, input: ResultInput, today: string = istToday()) {
  const [t] = await db.select().from(w.incentiveTasks).where(eq(w.incentiveTasks.id, taskId)).limit(1);
  if (!t) throw new PayRecordError('not_found', 'No such task.');
  const plan = await planOf(db, t.planId);
  const employment = await employmentOf(db, plan.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'record results');
  if (plan.status !== 'fixed') throw new PayRecordError('stage', plan.status === 'draft' ? 'Fix the plan first: results are recorded against fixed terms.' : 'The plan is settled.');
  // Nothing has happened under a plan before its period: until then it can still be withdrawn, and once results are recorded it cannot.
  if (today < dateOf(plan.periodStart)) throw new PayRecordError('stage', `The plan's period starts on ${dateOf(plan.periodStart)}: results are recorded once it is under way.`);
  const problems: string[] = [];
  const pctText = clean(input.deliveredPercent, 6);
  const delivered = /^\d{1,3}$/.test(pctText) ? Number(pctText) : Number.NaN;
  if (!(delivered >= 0 && delivered <= 100)) problems.push('Say how much was delivered, from 0 to 100 per cent.');
  const on = clean(input.deliveredOn, 10);
  if (on && !isDate(on)) problems.push('The day it was delivered is not a date.');
  if (on && isDate(on) && on > today) problems.push('The day it was delivered is in the future.');
  if (on && isDate(on) && on < dateOf(plan.periodStart)) problems.push('It was delivered before the plan\'s period started.');
  const quality = clean(input.quality, 10);
  if (quality && !(quality in QUALITY)) problems.push('Choose a quality grade from the list.');
  if (delivered > 0 && !on) problems.push('Give the day it was delivered.');
  if (delivered > 0 && !quality) problems.push('Grade its quality.');
  const evidence = clean(input.evidenceNote);
  if (delivered > 0 && evidence.length < 3) problems.push('Say what evidence you checked.');
  const blockedText = clean(input.blockedDays, 4) || '0';
  const blocked = /^\d{1,3}$/.test(blockedText) ? Number(blockedText) : Number.NaN;
  if (!(blocked >= 0 && blocked <= 366)) problems.push('Blocked days are a whole number from 0 to 366.');
  const blocker = clean(input.blockerNote);
  if (blocked > 0 && blocker.length < NOTE_MIN) problems.push(`Describe the blocker (at least ${NOTE_MIN} characters): what held the work up, and from when.`);
  const c = clean(input.controllable, 4);
  const controllable = c === 'yes' ? true : c === 'no' ? false : null;
  if (problems.length) throw new PayRecordError('invalid', problems.join(' '));
  const set = {
    deliveredPercent: delivered, deliveredOn: delivered > 0 ? on : null, quality: delivered > 0 ? quality : null,
    blockedDays: blocked, blockerNote: blocked > 0 ? blocker : null, controllable,
    evidenceNote: evidence || null, resultNote: clean(input.note) || null,
    recordedByUserId: ctx.principal.userId ?? null, recordedByLabel: ctx.principal.label, recordedAt: new Date(), updatedAt: new Date(),
  };
  // The plan is held while the result is written, so a review settling at the same moment sees it or refuses it.
  await db.transaction(async (tx: DB) => {
    const held = await planOf(tx, plan.id, 'share');
    if (held.status !== 'fixed') throw new PayRecordError('stage', 'The plan was reviewed a moment ago: its results are settled. Reload the page.');
    await tx.update(w.incentiveTasks).set(set).where(eq(w.incentiveTasks.id, taskId));
    await note(tx, ctx.principal, {
      employmentId: plan.employmentId, subject: 'incentive_plan', subjectId: plan.id, kind: 'result',
      note: `${t.title}: ${delivered}% delivered${on && delivered > 0 ? ` on ${on}` : ''}${quality && delivered > 0 ? `, ${QUALITY[quality as Quality].toLowerCase()}` : ''}${blocked ? `, blocked ${plural(blocked, 'day')}` : ''}${controllable === false ? ', shortfall outside their control' : controllable === true ? ', shortfall within their control' : ''}.`,
    });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'incentive_task', entityId: taskId, action: 'update', newValue: { deliveredPercent: delivered, deliveredOn: set.deliveredOn, quality: set.quality, blockedDays: blocked, controllable } });
}

/** A task's outcome as the arithmetic reads it. */
function outcomeOf(t: any) {
  return {
    weight: Number(t.weight), credit: t.creditRule as CreditRule, deadline: dateOf(t.deadline),
    deliveredPercent: t.deliveredPercent == null ? null : Number(t.deliveredPercent), deliveredOn: t.deliveredOn ? dateOf(t.deliveredOn) : null,
    quality: (t.quality ?? null) as Quality | null, blockedDays: Number(t.blockedDays ?? 0), controllable: t.controllable ?? null,
  };
}

/**
 * The day a task's deadline moved to for a blocker, while the task still waits on
 * the person: not delivered in full and not found outside their control. Null
 * when nothing moved it, or nothing waits on it.
 */
export function movedDeadline(t: { deadline: unknown; blockedDays?: unknown; deliveredPercent?: unknown; controllable?: unknown }): string | null {
  const days = Number(t.blockedDays ?? 0);
  if (!(days > 0) || Number(t.deliveredPercent) === 100 || t.controllable === false) return null;
  return addDays(dateOf(t.deadline), days);
}

/** What the settlement of a fixed plan would be now: the review's preview. */
export function preview(plan: any, tasks: any[]) {
  return settle(Number(plan.variableMaxMinor), tasks.map(outcomeOf), { partlyPercent: plan.partlyPercent, latePercent: plan.latePercent });
}

/**
 * The work queue's warnings for a plan's tasks: escalations, blocks and missed
 * due times, as the reviewer is to weigh them, in India's days. A warning
 * moves no pay; the reviewer decides whether a shortfall was within the
 * person's control. A task not yet due is not late.
 */
export async function planWarnings(db: DB, tasks: any[], today: string = istToday()): Promise<Array<{ task: string; ref: string; text: string }>> {
  const linked = tasks.filter((t) => t.taskId);
  if (!linked.length) return [];
  const ids = linked.map((t) => t.taskId);
  const rows: any[] = await db.select().from(o.tasks).where(inArray(o.tasks.id, ids));
  const events: any[] = await db.select().from(o.taskEvents).where(and(inArray(o.taskEvents.taskId, ids), inArray(o.taskEvents.kind, ['blocked', 'escalated']))).orderBy(asc(o.taskEvents.id));
  const out: Array<{ task: string; ref: string; text: string }> = [];
  for (const t of linked) {
    const q = rows.find((r) => r.id === t.taskId);
    if (!q) continue;
    const at = (x: any) => (x ? istDay(x) : null);
    if (q.escalationLevel > 0) out.push({ task: t.title, ref: q.ref, text: `Escalated ${plural(q.escalationLevel, 'time')} in the work queue.` });
    const due = at(q.dueAt);
    const done = at(q.completedAt);
    if (due && done && done > due) out.push({ task: t.title, ref: q.ref, text: `Completed ${plural(daysBetween(due, done), 'day')} after its due date (${due}).` });
    if (due && !done && due < today && !['done', 'cancelled'].includes(q.status)) out.push({ task: t.title, ref: q.ref, text: `Not completed; it was due on ${due}.` });
    for (const e of events.filter((x) => x.taskId === q.id && x.kind === 'blocked')) {
      out.push({ task: t.title, ref: q.ref, text: `Blocked on ${at(e.at)}${e.note ? `: ${String(e.note).slice(0, 200).replace(/[.\s]+$/, '')}` : ''}.` });
    }
  }
  return out;
}

/**
 * Review a fixed plan: settle every task's credit and the plan's pay, once. By
 * a person with hr:write who is not the worker. After the period ends, or
 * earlier only when every task is delivered in full. The plan and its tasks
 * are held while it settles, so a result recorded at the same moment is
 * either in the settlement or refused.
 */
export async function reviewPlan(db: DB, ctx: AuditContext, planId: number, reviewNote: unknown, today: string = istToday()) {
  const first = await planOf(db, planId);
  const employment = await employmentOf(db, first.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'review a plan');
  if (first.status !== 'fixed') throw new PayRecordError('stage', first.status === 'draft' ? 'Fix the plan first.' : 'The plan is already reviewed.');
  const why = clean(reviewNote, 1200);
  let s1: ReturnType<typeof preview> | null = null;
  let plan: any = first;
  let warnings: Array<{ task: string; ref: string; text: string }> = [];
  await db.transaction(async (tx: DB) => {
    plan = await planOf(tx, planId, 'update');
    if (plan.status !== 'fixed') throw new PayRecordError('stage', 'Someone else reviewed this plan a moment ago. Reload the page.');
    const tasks = await tasksOf(tx, planId, true);
    const allDone = tasks.every((t: any) => t.deliveredPercent === 100);
    if (today <= dateOf(plan.periodEnd) && !allDone) throw new PayRecordError('early', `The period runs to ${dateOf(plan.periodEnd)}: review it after that, or once every task is delivered in full.`);
    // A blocker moves a deadline by the days it lasted (the disclosed rule): those days are the person's.
    const held = tasks.find((t: any) => { const d = movedDeadline(t); return d != null && today <= d; });
    if (held) throw new PayRecordError('early', `"${held.title}" was held up ${plural(Number(held.blockedDays), 'day')} by a blocker, so its deadline moved to ${movedDeadline(held)}: review the plan after that, or once it is delivered in full.`);
    const s = preview(plan, tasks);
    if (!s.ready) throw new PayRecordError('incomplete', `Record these first. ${s.needs.join(' ')}`);
    if (s.earnedMinor < Number(plan.variableMaxMinor) && why.length < NOTE_MIN) {
      throw new PayRecordError('reason', `The plan pays less than its maximum: say why, in the review note (at least ${NOTE_MIN} characters). The person reads it.`);
    }
    const [mins] = await tx.select({ m: sql<number>`coalesce(sum(${w.workRecords.minutes}), 0)::int` }).from(w.workRecords)
      .where(and(eq(w.workRecords.employmentId, plan.employmentId), eq(w.workRecords.status, 'approved' as any),
        gte(w.workRecords.workDate, dateOf(plan.periodStart)), lte(w.workRecords.workDate, dateOf(plan.periodEnd))));
    warnings = await planWarnings(tx, tasks, today);
    for (let i = 0; i < tasks.length; i++) {
      await tx.update(w.incentiveTasks).set({ creditBp: s.lines[i].creditBp, earnedMinor: s.lines[i].earnedMinor, creditReason: s.lines[i].why, updatedAt: new Date() })
        .where(eq(w.incentiveTasks.id, tasks[i].id));
    }
    const [done] = await tx.update(w.incentivePlans).set({
      status: 'reviewed', reviewedAt: new Date(), reviewedByUserId: ctx.principal.userId ?? null, reviewedByLabel: ctx.principal.label,
      reviewNote: why || null, earnedMinor: s.earnedMinor, approvedMinutes: Number(mins?.m ?? 0), warnings,
      appealBy: addDays(today, plan.appealDays), payBy: addDays(today, plan.payWithinDays), updatedAt: new Date(),
    }).where(and(eq(w.incentivePlans.id, planId), eq(w.incentivePlans.status, 'fixed'))).returning({ id: w.incentivePlans.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, { employmentId: plan.employmentId, subject: 'incentive_plan', subjectId: planId, kind: 'reviewed', note: why || 'Reviewed: every task earned in full.', amountMinor: s.earnedMinor });
    s1 = s;
  }).catch(refused);
  const settled = s1!;
  await writeAudit(db, why ? { ...ctx, reason: why } : ctx, {
    entityType: 'incentive_plan', entityId: planId, action: 'approve',
    newValue: { status: 'reviewed', earnedMinor: settled.earnedMinor, of: Number(plan.variableMaxMinor), warnings: warnings.length },
  });
  return { earnedMinor: settled.earnedMinor, appealBy: addDays(today, plan.appealDays), payBy: addDays(today, plan.payWithinDays) };
}

/** The correction ids a payment form ticked: whole numbers, once each. */
function idsOf(x: unknown): number[] {
  const list = Array.isArray(x) ? x : x == null || x === '' ? [] : [x];
  return [...new Set(list.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
}

/**
 * Record that payroll paid a reviewed plan. `corrections` names the plan's
 * unpaid corrections this payment included; any other stays owed and is paid
 * on its own.
 */
export async function markPlanPaid(db: DB, ctx: AuditContext, planId: number, input: { paidOn?: unknown; reference?: unknown; corrections?: unknown }, today: string = istToday()) {
  const plan = await planOf(db, planId);
  const employment = await employmentOf(db, plan.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'record a payment');
  if (plan.status !== 'reviewed') throw new PayRecordError('stage', plan.status === 'paid' ? 'The payment is already recorded.' : 'Only a reviewed plan is paid.');
  const paidOn = clean(input.paidOn, 10);
  const ref = clean(input.reference, 120);
  if (!isDate(paidOn) || paidOn > today) throw new PayRecordError('invalid', 'Give the day it was paid: today or earlier.');
  if (paidOn < reviewedOn(plan)) throw new PayRecordError('invalid', 'It cannot have been paid before it was reviewed.');
  if (ref.length < 3) throw new PayRecordError('invalid', 'Give the payroll or bank reference of the payment.');
  const ids = idsOf(input.corrections);
  let withCorrections = 0;
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.incentivePlans).set({ status: 'paid', paidOn, paidReference: ref, paidByUserId: ctx.principal.userId ?? null, updatedAt: new Date() })
      .where(and(eq(w.incentivePlans.id, planId), eq(w.incentivePlans.status, 'reviewed'))).returning({ id: w.incentivePlans.id });
    if (!done) throw new PayRecordError('stage', 'The payment was recorded a moment ago. Reload the page.');
    withCorrections = await payCorrectionsWith(tx, 'incentive_plan', planId, { paidOn, ref, by: ctx.principal.userId ?? null }, ids);
    await note(tx, ctx.principal, {
      employmentId: plan.employmentId, subject: 'incentive_plan', subjectId: planId, kind: 'paid',
      note: `Paid on ${paidOn}, reference ${ref}${withCorrections ? `, with ${exactMoney(withCorrections, plan.currency)} in corrections` : ''}.`, amountMinor: Number(plan.earnedMinor) + withCorrections,
    });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'incentive_plan', entityId: planId, action: 'update', newValue: { status: 'paid', paidOn, reference: ref, corrections: ids } });
}

// ─── Milestones ─────────────────────────────────────────────────────────────

async function milestoneOf(db: DB, id: number, lock?: 'update') {
  const q = db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.id, id));
  const [m] = await (lock ? q.for(lock) : q.limit(1));
  if (!m) throw new PayRecordError('not_found', 'No such milestone.');
  return m;
}

/** Is an appeal on this record open? A milestone waits for it. */
async function appealOpen(db: DB, subject: string, id: number) {
  const [a] = await db.select({ id: w.payAppeals.id }).from(w.payAppeals)
    .where(and(eq(w.payAppeals.subject, subject), eq(w.payAppeals.subjectId, id), eq(w.payAppeals.status, 'open'))).limit(1);
  return !!a;
}
const waitsForAppeal = () => new PayRecordError('appeal_open', 'An appeal on this milestone is open. It is decided first; the milestone then moves on from what the decision says.');

/** Start an independent contractor's milestones from the terms their contract was offered on. Once per contract. */
export async function startMilestones(db: DB, ctx: AuditContext, employmentId: number) {
  const employment = await employmentOf(db, employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'start a contract\'s milestones');
  if (employment.status === 'ended') throw new PayRecordError('ended', 'This engagement has ended.');
  const { post, source, from, terms } = await agreedTerms(db, employment.id);
  if (!post || !source || !terms.milestones.length || !terms.approved) {
    throw new PayRecordError('no_milestones', from === 'offer'
      ? 'The offer this contractor accepted set out no approved milestones, so none can be started. Their terms are the ones they were offered.'
      : 'This person\'s post has no approved milestones. Set them on the post and approve its pay first.');
  }
  const currency = String(source.salaryCurrency || 'INR');
  if (!CURRENCY.test(currency)) throw new PayRecordError('currency', `The currency on this contract's terms (${currency}) is not a three-letter code such as INR, so its milestones cannot be kept in it.`);
  const [had] = await db.select({ n: sql<number>`count(*)::int` }).from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, employment.id));
  if (Number(had?.n ?? 0) > 0) throw new PayRecordError('started', 'This contract\'s milestones are already started.');
  let rows: any[] = [];
  try {
    await db.transaction(async (tx: DB) => {
      rows = await tx.insert(w.milestoneRecords).values(terms.milestones.map((m, i) => ({
        employmentId: employment.id, vacancyId: post.id, position: i, title: m.title, feeMinor: m.feeMinor, currency,
        acceptance: m.acceptance, revisionsIncluded: m.revisions, reviewDays: m.reviewDays, payWithinDays: m.payWithinDays,
        createdByUserId: ctx.principal.userId ?? null,
      }))).returning({ id: w.milestoneRecords.id });
      for (const r of rows) await note(tx, ctx.principal, { employmentId: employment.id, subject: 'milestone', subjectId: r.id, kind: 'started', note: from === 'offer' ? 'On the terms the offer set out.' : 'On the terms the post sets out.' });
    });
  } catch (err) {
    // Two starts at once: the other one made them (milestone_records_employment_position_uk).
    if (isUniqueViolation(err)) throw new PayRecordError('started', 'This contract\'s milestones are already started.');
    refused(err);
  }
  await writeAudit(db, ctx, { entityType: 'employment', entityId: employment.id, action: 'update', newValue: { milestonesStarted: rows.length, terms: from } });
  return rows.length;
}

/** A delivery: by the contractor themselves, or recorded for them by the office. */
export async function submitMilestone(db: DB, ctx: AuditContext, id: number, input: { note?: unknown }, today: string = istToday()) {
  const m = await milestoneOf(db, id);
  const employment = await employmentOf(db, m.employmentId);
  const own = await isTheirs(db, ctx.principal, employment);
  if (!own) assertCanAnywhere(ctx.principal, 'hr:write');
  if (!['open', 'revision'].includes(m.status)) throw new PayRecordError('stage', `This milestone is ${MILESTONE_STATUS[m.status]?.toLowerCase() ?? m.status}: there is nothing to deliver.`);
  if (await appealOpen(db, 'milestone', id)) throw waitsForAppeal();
  const what = clean(input.note, 1200);
  if (what.length < NOTE_MIN) throw new PayRecordError('invalid', `Say what was delivered and where it can be seen (at least ${NOTE_MIN} characters). Links, not passwords.`);
  const reviewBy = addDays(today, m.reviewDays);
  await db.transaction(async (tx: DB) => {
    // Held while delivered, so an appeal raised at the same moment is either first (and this waits for it) or after.
    const now = await milestoneOf(tx, id, 'update');
    if (now.status !== m.status || now.submissions !== m.submissions) throw tooLate();
    if (await appealOpen(tx, 'milestone', id)) throw waitsForAppeal();
    const [done] = await tx.update(w.milestoneRecords).set({ status: 'submitted', submissions: m.submissions + 1, submittedOn: today, reviewBy, updatedAt: new Date() })
      .where(and(eq(w.milestoneRecords.id, id), eq(w.milestoneRecords.status, m.status), eq(w.milestoneRecords.submissions, m.submissions))).returning({ id: w.milestoneRecords.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, { employmentId: m.employmentId, subject: 'milestone', subjectId: id, kind: m.status === 'revision' ? 'resubmitted' : 'submitted', note: what });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'milestone', entityId: id, action: 'update', newValue: { status: 'submitted', reviewBy, by: own ? 'contractor' : 'office' } });
  return { reviewBy };
}

/** Accept a delivered milestone, send it back for an included revision, or (revisions used) decline it with reasons. */
export async function decideMilestone(db: DB, ctx: AuditContext, id: number, decision: unknown, decisionNote: unknown, today: string = istToday()) {
  const m = await milestoneOf(db, id);
  const employment = await employmentOf(db, m.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'decide a milestone');
  if (m.status !== 'submitted') throw new PayRecordError('stage', 'Only a delivered milestone waiting for review is decided.');
  if (await appealOpen(db, 'milestone', id)) throw waitsForAppeal();
  const why = clean(decisionNote, 1200);
  const left = m.revisionsIncluded - m.revisionsUsed;
  const base = { decidedAt: new Date(), decidedByUserId: ctx.principal.userId ?? null, decidedByLabel: ctx.principal.label, decisionNote: why || null, updatedAt: new Date() };
  let set: Record<string, unknown>;
  if (decision === 'accepted') {
    set = { ...base, status: 'accepted', acceptedOn: today, payBy: addDays(today, m.payWithinDays) };
  } else if (decision === 'revision') {
    if (left <= 0) throw new PayRecordError('revisions_used', `The ${plural(m.revisionsIncluded, 'revision')} included ${m.revisionsIncluded === 1 ? 'is' : 'are'} used. Accept it, or decline it with your reasons.`);
    if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Say what must change, measured against what makes it accepted (at least ${NOTE_MIN} characters).`);
    set = { ...base, status: 'revision', revisionsUsed: m.revisionsUsed + 1 };
  } else if (decision === 'declined') {
    if (left > 0) throw new PayRecordError('revisions_left', `Ask for a revision first: ${plural(left, 'revision')} of the ${m.revisionsIncluded} included ${left === 1 ? 'is' : 'are'} left.`);
    if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Say why it does not meet what makes it accepted (at least ${NOTE_MIN} characters). The contractor can appeal.`);
    set = { ...base, status: 'declined' };
  } else {
    throw new PayRecordError('invalid', 'Choose: accept, ask for a revision, or decline.');
  }
  await db.transaction(async (tx: DB) => {
    const now = await milestoneOf(tx, id, 'update');
    if (now.status !== 'submitted' || now.submissions !== m.submissions) throw tooLate();
    if (await appealOpen(tx, 'milestone', id)) throw waitsForAppeal();
    const [done] = await tx.update(w.milestoneRecords).set(set)
      .where(and(eq(w.milestoneRecords.id, id), eq(w.milestoneRecords.status, 'submitted'), eq(w.milestoneRecords.submissions, m.submissions))).returning({ id: w.milestoneRecords.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, {
      employmentId: m.employmentId, subject: 'milestone', subjectId: id, kind: String(decision),
      note: decision === 'accepted' ? `Accepted. To be paid by ${set.payBy}.${why ? ` ${why}` : ''}` : why, amountMinor: decision === 'accepted' ? Number(m.feeMinor) : null,
    });
  }).catch(refused);
  await writeAudit(db, why ? { ...ctx, reason: why } : ctx, { entityType: 'milestone', entityId: id, action: decision === 'accepted' ? 'approve' : 'reject', newValue: { status: set.status } });
}

/** Record that an accepted milestone was paid, and which of its unpaid corrections that payment included. */
export async function settleMilestone(db: DB, ctx: AuditContext, id: number, input: { paidOn?: unknown; reference?: unknown; corrections?: unknown }, today: string = istToday()) {
  const m = await milestoneOf(db, id);
  const employment = await employmentOf(db, m.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'record a payment');
  if (m.status !== 'accepted') throw new PayRecordError('stage', m.status === 'settled' ? 'The payment is already recorded.' : 'Only an accepted milestone is paid.');
  const paidOn = clean(input.paidOn, 10);
  const ref = clean(input.reference, 120);
  if (!isDate(paidOn) || paidOn > today) throw new PayRecordError('invalid', 'Give the day it was paid: today or earlier.');
  if (paidOn < dateOf(m.acceptedOn)) throw new PayRecordError('invalid', 'It cannot have been paid before it was accepted.');
  if (ref.length < 3) throw new PayRecordError('invalid', 'Give the payment\'s reference.');
  const ids = idsOf(input.corrections);
  let withCorrections = 0;
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.milestoneRecords).set({ status: 'settled', settledOn: paidOn, settledReference: ref, settledByUserId: ctx.principal.userId ?? null, updatedAt: new Date() })
      .where(and(eq(w.milestoneRecords.id, id), eq(w.milestoneRecords.status, 'accepted'))).returning({ id: w.milestoneRecords.id });
    if (!done) throw new PayRecordError('stage', 'The payment was recorded a moment ago. Reload the page.');
    withCorrections = await payCorrectionsWith(tx, 'milestone', id, { paidOn, ref, by: ctx.principal.userId ?? null }, ids);
    await note(tx, ctx.principal, {
      employmentId: m.employmentId, subject: 'milestone', subjectId: id, kind: 'paid',
      note: `Paid on ${paidOn}, reference ${ref}${withCorrections ? `, with ${exactMoney(withCorrections, m.currency)} in corrections` : ''}.`, amountMinor: Number(m.feeMinor) + withCorrections,
    });
  }).catch(refused);
  await writeAudit(db, ctx, { entityType: 'milestone', entityId: id, action: 'update', newValue: { status: 'settled', paidOn, reference: ref, corrections: ids } });
}

/** Cancel a milestone nothing has been delivered for, with the reason. */
export async function cancelMilestone(db: DB, ctx: AuditContext, id: number, reason: unknown) {
  const m = await milestoneOf(db, id);
  const employment = await employmentOf(db, m.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'cancel a milestone');
  if (m.status !== 'open') throw new PayRecordError('stage', 'Only a milestone with nothing delivered is cancelled. A delivered one is decided.');
  const why = clean(reason);
  if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Say why it is cancelled (at least ${NOTE_MIN} characters).`);
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.milestoneRecords).set({ status: 'cancelled', cancelledReason: why, updatedAt: new Date() })
      .where(and(eq(w.milestoneRecords.id, id), eq(w.milestoneRecords.status, 'open'))).returning({ id: w.milestoneRecords.id });
    if (!done) throw tooLate();
    await note(tx, ctx.principal, { employmentId: m.employmentId, subject: 'milestone', subjectId: id, kind: 'cancelled', note: why });
  }).catch(refused);
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'milestone', entityId: id, action: 'update', newValue: { status: 'cancelled' } });
}

// ─── Appeals and corrections ────────────────────────────────────────────────

async function subjectOf(db: DB, subject: string, id: number, lock?: 'update') {
  if (subject === 'incentive_plan') return { kind: 'incentive_plan' as const, row: await planOf(db, id, lock) };
  if (subject === 'milestone') return { kind: 'milestone' as const, row: await milestoneOf(db, id, lock) };
  throw new PayRecordError('invalid', 'An appeal is about an incentive plan or a milestone.');
}

/** A correction's day: when it was made, in India. */
/** The day a correction was made, as kept with it (pay_corrections.made_on). */
const madeOn = (c: any) => (c.madeOn ? dateOf(c.madeOn) : istDay(c.createdAt));

/** Is the record a correction belongs to already paid? Then the correction is paid on its own. */
const subjectPaid = (kind: string, row: any) => (kind === 'incentive_plan' ? row.status === 'paid' : row.status === 'settled');

/**
 * Mark the corrections a record's payment included as paid with it; returns
 * what they add. Each must be the record's own, add pay, be unpaid, and have
 * been made on or before the payment day.
 */
async function payCorrectionsWith(tx: DB, subject: string, id: number, p: { paidOn: string; ref: string; by: number | null }, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const rows: any[] = await tx.select().from(w.payCorrections)
    .where(and(eq(w.payCorrections.subject, subject), eq(w.payCorrections.subjectId, id), inArray(w.payCorrections.id, ids))).for('update');
  for (const want of ids) {
    const c = rows.find((r) => r.id === want);
    if (!c) throw new PayRecordError('invalid', 'A correction ticked as paid with this payment is not one of this record\'s. Reload the page.');
    const sum = exactMoney(Number(c.amountMinor), c.currency);
    if (Number(c.amountMinor) <= 0) throw new PayRecordError('invalid', `The correction of ${madeOn(c)} adds no pay, so no payment includes it.`);
    if (c.paidOn) throw new PayRecordError('invalid', `The correction of ${sum} is already recorded as paid.`);
    if (madeOn(c) > p.paidOn) throw new PayRecordError('invalid', `The correction of ${sum} was made on ${madeOn(c)}, after the payment day, so this payment cannot have included it. Record its own payment once payroll pays it.`);
  }
  const done: any[] = await tx.update(w.payCorrections).set({ paidOn: p.paidOn, paidReference: p.ref, paidByUserId: p.by })
    .where(and(inArray(w.payCorrections.id, ids), sql`${w.payCorrections.paidOn} IS NULL`))
    .returning({ amountMinor: w.payCorrections.amountMinor });
  if (done.length !== ids.length) throw tooLate();
  return done.reduce((n, r) => n + Number(r.amountMinor), 0);
}

/** Record that payroll paid a correction its record's payment did not include. */
export async function markCorrectionPaid(db: DB, ctx: AuditContext, correctionId: number, input: { paidOn?: unknown; reference?: unknown }, today: string = istToday()) {
  const [c] = await db.select().from(w.payCorrections).where(eq(w.payCorrections.id, correctionId)).limit(1);
  if (!c) throw new PayRecordError('not_found', 'No such correction.');
  const employment = await employmentOf(db, c.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'record a payment');
  if (Number(c.amountMinor) <= 0) throw new PayRecordError('stage', 'This correction adds no pay, so there is nothing to pay.');
  if (c.paidOn) throw new PayRecordError('stage', 'The payment is already recorded.');
  const { kind, row } = await subjectOf(db, c.subject, c.subjectId);
  if (!subjectPaid(kind, row)) throw new PayRecordError('stage', `The ${kind === 'milestone' ? 'milestone' : 'plan'} is not paid yet: when you record its payment, tick this correction if that payment included it.`);
  const paidOn = clean(input.paidOn, 10);
  const ref = clean(input.reference, 120);
  if (!isDate(paidOn) || paidOn > today) throw new PayRecordError('invalid', 'Give the day it was paid: today or earlier.');
  if (paidOn < madeOn(c)) throw new PayRecordError('invalid', 'It cannot have been paid before the correction was made.');
  if (ref.length < 3) throw new PayRecordError('invalid', 'Give the payroll or bank reference of the payment.');
  await db.transaction(async (tx: DB) => {
    const [done] = await tx.update(w.payCorrections).set({ paidOn, paidReference: ref, paidByUserId: ctx.principal.userId ?? null })
      .where(and(eq(w.payCorrections.id, correctionId), sql`${w.payCorrections.paidOn} IS NULL`)).returning({ id: w.payCorrections.id });
    if (!done) throw new PayRecordError('stage', 'The payment is already recorded.');
    await note(tx, ctx.principal, { employmentId: c.employmentId, subject: c.subject, subjectId: c.subjectId, kind: 'correction_paid', note: `Paid on ${paidOn}, reference ${ref}.`, amountMinor: Number(c.amountMinor) });
  }).catch((err: unknown) => {
    if (raisedBy(err, 'correction_paid')) throw new PayRecordError('stage', 'The payment is already recorded.');
    refused(err);
  });
  await writeAudit(db, ctx, { entityType: 'pay_correction', entityId: correctionId, action: 'update', newValue: { paidOn, reference: ref } });
}

/** Corrections added so far to a record, in minor units. */
async function correctedSoFar(db: DB, subject: string, id: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${w.payCorrections.amountMinor}), 0)::bigint` }).from(w.payCorrections)
    .where(and(eq(w.payCorrections.subject, subject), eq(w.payCorrections.subjectId, id)));
  return Number(r?.n ?? 0);
}

/** A plan's room for more pay, read while the plan is held: never above its maximum. */
async function roomOn(tx: DB, plan: any) {
  return Number(plan.variableMaxMinor) - Number(plan.earnedMinor) - (await correctedSoFar(tx, 'incentive_plan', plan.id));
}

/** Which decision an appeal now would be about, and whose it was. */
function decisionOf(kind: 'incentive_plan' | 'milestone', row: any) {
  return kind === 'incentive_plan'
    ? { round: 1, byUserId: row.reviewedByUserId ?? null, byLabel: row.reviewedByLabel ?? null }
    : { round: Math.max(1, Number(row.submissions)), byUserId: row.decidedByUserId ?? null, byLabel: row.decidedByLabel ?? null };
}

/**
 * Appeal a review or a milestone decision: by the person themselves, or
 * recorded for them by the office. A plan's review within its appeal window; a
 * milestone sent back or declined, while it stands so. One appeal per
 * decision.
 */
export async function raiseAppeal(db: DB, ctx: AuditContext, input: { subject: unknown; subjectId: number; grounds: unknown }, today: string = istToday()) {
  const { kind, row } = await subjectOf(db, String(input.subject), input.subjectId);
  const employment = await employmentOf(db, row.employmentId);
  const own = await isTheirs(db, ctx.principal, employment);
  if (!own) assertCanAnywhere(ctx.principal, 'hr:write');
  if (kind === 'incentive_plan') {
    if (!['reviewed', 'paid'].includes(row.status)) throw new PayRecordError('stage', 'Only a reviewed plan is appealed.');
    if (today > dateOf(row.appealBy)) throw new PayRecordError('late', `The appeal window closed on ${dateOf(row.appealBy)}. The office can still add a correction if something was wrong.`);
  } else if (!['revision', 'declined'].includes(row.status)) {
    throw new PayRecordError('stage', 'A milestone is appealed while a revision is asked for or it is declined.');
  }
  const d = decisionOf(kind, row);
  const already = async () => {
    const [same] = await db.select({ status: w.payAppeals.status }).from(w.payAppeals)
      .where(and(eq(w.payAppeals.subject, kind), eq(w.payAppeals.subjectId, row.id), eq(w.payAppeals.decisionRound, d.round))).limit(1);
    if (!same) return null;
    return same.status === 'open'
      ? new PayRecordError('open', 'An appeal on this is already open. It is decided first.')
      : new PayRecordError('appealed', kind === 'incentive_plan'
        ? 'This review has already been appealed, and the appeal was decided. The office can still add a correction if something was wrong.'
        : 'This decision has already been appealed, and the appeal was decided.');
  };
  const before = await already();
  if (before) throw before;
  const grounds = clean(input.grounds, 2000);
  if (grounds.length < NOTE_MIN) throw new PayRecordError('invalid', `Say what was wrong and what you ask for (at least ${NOTE_MIN} characters).`);
  let appeal: any;
  try {
    await db.transaction(async (tx: DB) => {
      // The record is held, and read again: the appeal is about the decision standing now, by whoever made it.
      const { row: now } = await subjectOf(tx, kind, row.id, 'update');
      const still = kind === 'incentive_plan' ? ['reviewed', 'paid'].includes(now.status) : ['revision', 'declined'].includes(now.status);
      const dn = decisionOf(kind, now);
      if (!still || dn.round !== d.round || dn.byUserId !== d.byUserId) throw tooLate();
      [appeal] = await tx.insert(w.payAppeals).values({
        subject: kind, subjectId: row.id, employmentId: row.employmentId, grounds, raisedOn: today,
        raisedByUserId: ctx.principal.userId ?? null, raisedByLabel: own ? ctx.principal.label : `${ctx.principal.label}, for ${employment.fullName}`,
        decisionRound: d.round, againstUserId: d.byUserId, againstLabel: d.byLabel,
      }).returning();
      await note(tx, ctx.principal, { employmentId: row.employmentId, subject: kind, subjectId: row.id, kind: 'appeal', note: grounds });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw (await already()) ?? new PayRecordError('open', 'An appeal on this is already open. It is decided first.');
    refused(err);
  }
  await writeAudit(db, ctx, { entityType: 'pay_appeal', entityId: appeal.id, action: 'create', newValue: { subject: kind, subjectId: row.id, round: d.round } });
  return appeal;
}

/**
 * Decide an appeal: by hr:write, never by the person appealing, the person
 * whose pay it is, or the person whose decision is appealed. Upheld on a plan,
 * it can add pay (never above the plan's maximum); upheld on a milestone, the
 * milestone is accepted.
 */
export async function decideAppeal(db: DB, ctx: AuditContext, appealId: number, input: { decision: unknown; note: unknown; amount?: unknown }, today: string = istToday()) {
  const [a] = await db.select().from(w.payAppeals).where(eq(w.payAppeals.id, appealId)).limit(1);
  if (!a) throw new PayRecordError('not_found', 'No such appeal.');
  const employment = await employmentOf(db, a.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'decide an appeal');
  if (a.status !== 'open') throw new PayRecordError('stage', 'This appeal is already decided.');
  const me = ctx.principal.userId ?? null;
  if (me == null) throw new PayRecordError('independent', 'An appeal is decided by a named person signed in as themselves, so that who decided it is on the record.');
  if (me === a.raisedByUserId || me === a.againstUserId) {
    throw new PayRecordError('independent', 'Someone other than the person who made the decision, and other than the person appealing, decides an appeal.');
  }
  const decision = String(input.decision);
  if (!['upheld', 'dismissed'].includes(decision)) throw new PayRecordError('invalid', 'Choose: uphold the appeal, or dismiss it.');
  const why = clean(input.note, 1200);
  if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Give the decision's reasons (at least ${NOTE_MIN} characters). The person reads them.`);
  let amount = 0;
  if (decision === 'upheld' && a.subject === 'incentive_plan') {
    const m = amountOf(input.amount);
    if (m != null && Number.isNaN(m)) throw new PayRecordError('invalid', 'The pay to add is an amount: write digits, such as 1500, or leave it empty.');
    amount = m ?? 0;
  }
  let row: any;
  try {
    await db.transaction(async (tx: DB) => {
      // The record is held while the appeal is decided, so the room for pay is read once and the decision lands once.
      ({ row } = await subjectOf(tx, a.subject, a.subjectId, 'update'));
      // An appeal is about one decision: upheld, it accepts the milestone only while that decision still stands.
      if (decision === 'upheld' && a.subject === 'milestone' && Number(a.decisionRound) !== Math.max(1, Number(row.submissions))) {
        throw new PayRecordError('stage', 'The milestone was delivered again after this appeal was raised, so the decision it is about no longer stands. Dismiss it with your reasons, and decide the new delivery.');
      }
      if (amount > 0) {
        const room = await roomOn(tx, row);
        if (amount > room) throw new PayRecordError('cap', `At most ${exactMoney(Math.max(0, room), row.currency)} more can be added: the plan never pays above its maximum.`);
      }
      const [done] = await tx.update(w.payAppeals).set({ status: decision, decidedAt: new Date(), decidedByUserId: me, decidedByLabel: ctx.principal.label, decisionNote: why })
        .where(and(eq(w.payAppeals.id, appealId), eq(w.payAppeals.status, 'open'))).returning({ id: w.payAppeals.id });
      if (!done) throw new PayRecordError('stage', 'Someone else decided this appeal a moment ago. Reload the page.');
      if (amount > 0) {
        await tx.insert(w.payCorrections).values({
          subject: a.subject, subjectId: row.id, employmentId: a.employmentId, amountMinor: amount, currency: row.currency,
          reason: `Appeal upheld: ${why}`, appealId, madeByUserId: me, madeByLabel: ctx.principal.label, madeOn: today,
        });
      }
      if (decision === 'upheld' && a.subject === 'milestone') {
        const [moved] = await tx.update(w.milestoneRecords).set({ status: 'accepted', acceptedOn: today, payBy: addDays(today, row.payWithinDays), updatedAt: new Date() })
          .where(and(eq(w.milestoneRecords.id, row.id), inArray(w.milestoneRecords.status, ['revision', 'declined']))).returning({ id: w.milestoneRecords.id });
        if (!moved) throw tooLate();
      }
      await note(tx, ctx.principal, {
        employmentId: a.employmentId, subject: a.subject, subjectId: row.id, kind: `appeal_${decision}`,
        note: why, amountMinor: decision === 'upheld' ? (a.subject === 'milestone' ? Number(row.feeMinor) : amount || null) : null,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new PayRecordError('stage', 'Someone else decided this appeal a moment ago. Reload the page.');
    refused(err);
  }
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'pay_appeal', entityId: appealId, action: decision === 'upheld' ? 'approve' : 'reject', newValue: { status: decision, amountMinor: amount || null } });
}

/**
 * Add a correction to a settled record: pay added, or zero to correct the
 * record alone. Never negative: nothing takes earned pay away. A plan's total
 * never goes above its maximum; the plan is held while that is checked.
 */
export async function addCorrection(db: DB, ctx: AuditContext, input: { subject: unknown; subjectId: number; amount?: unknown; reason: unknown }, today: string = istToday()) {
  const first = await subjectOf(db, String(input.subject), input.subjectId);
  const employment = await employmentOf(db, first.row.employmentId);
  await assertMayDecide(db, ctx.principal, employment, 'correct a record');
  const m = amountOf(input.amount);
  if (m != null && Number.isNaN(m)) throw new PayRecordError('invalid', 'A correction adds pay, or nothing: write digits, such as 1500, or 0.');
  const amount = m ?? 0;
  const why = clean(input.reason, 1200);
  if (why.length < NOTE_MIN) throw new PayRecordError('reason', `Say what was wrong and what this corrects (at least ${NOTE_MIN} characters).`);
  let c: any;
  await db.transaction(async (tx: DB) => {
    const { kind, row } = await subjectOf(tx, first.kind, first.row.id, 'update');
    if (kind === 'incentive_plan' && !['reviewed', 'paid'].includes(row.status)) throw new PayRecordError('stage', 'Until the review, change the results instead.');
    if (kind === 'milestone' && !['accepted', 'settled'].includes(row.status)) throw new PayRecordError('stage', 'Only an accepted milestone takes a correction.');
    if (kind === 'incentive_plan') {
      const room = await roomOn(tx, row);
      if (amount > room) throw new PayRecordError('cap', `At most ${exactMoney(Math.max(0, room), row.currency)} more can be added: the plan never pays above its maximum.`);
    }
    [c] = await tx.insert(w.payCorrections).values({
      subject: kind, subjectId: row.id, employmentId: row.employmentId, amountMinor: amount, currency: row.currency,
      reason: why, madeByUserId: ctx.principal.userId ?? null, madeByLabel: ctx.principal.label, madeOn: today,
    }).returning();
    await note(tx, ctx.principal, { employmentId: row.employmentId, subject: kind, subjectId: row.id, kind: 'correction', note: why, amountMinor: amount });
  }).catch(refused);
  await writeAudit(db, { ...ctx, reason: why }, { entityType: first.kind, entityId: first.row.id, action: 'update', newValue: { correctionMinor: amount } });
  return c;
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** One person's records: the terms they were hired on, plans with tasks, milestones, appeals, corrections and history. */
export async function personPayRecords(db: DB, principal: Principal, employmentId: number) {
  const employment = await employmentOf(db, employmentId);
  await assertMayRead(db, principal, employment);
  const agreed = await agreedTerms(db, employmentId);
  const plans: any[] = await db.select().from(w.incentivePlans).where(eq(w.incentivePlans.employmentId, employmentId)).orderBy(desc(w.incentivePlans.periodStart), desc(w.incentivePlans.id));
  const planIds = plans.map((p) => p.id);
  const tasks: any[] = planIds.length ? await db.select().from(w.incentiveTasks).where(inArray(w.incentiveTasks.planId, planIds)).orderBy(asc(w.incentiveTasks.position), asc(w.incentiveTasks.id)) : [];
  const milestones: any[] = await db.select().from(w.milestoneRecords).where(eq(w.milestoneRecords.employmentId, employmentId)).orderBy(asc(w.milestoneRecords.position), asc(w.milestoneRecords.id));
  const appeals: any[] = await db.select().from(w.payAppeals).where(eq(w.payAppeals.employmentId, employmentId)).orderBy(desc(w.payAppeals.id));
  const corrections: any[] = await db.select().from(w.payCorrections).where(eq(w.payCorrections.employmentId, employmentId)).orderBy(asc(w.payCorrections.id));
  const events: any[] = await db.select().from(w.payRecordEvents).where(eq(w.payRecordEvents.employmentId, employmentId)).orderBy(desc(w.payRecordEvents.id)).limit(100);
  // The work-queue reference each task follows, so a form shows it and saving keeps it.
  const linked = [...new Set(tasks.filter((t) => t.taskId).map((t) => t.taskId as number))];
  const refs = new Map<number, string>(linked.length ? (await db.select({ id: o.tasks.id, ref: o.tasks.ref }).from(o.tasks).where(inArray(o.tasks.id, linked))).map((r: any) => [r.id, r.ref]) : []);
  const byPlan = new Map<number, any[]>();
  for (const t of tasks) byPlan.set(t.planId, [...(byPlan.get(t.planId) ?? []), { ...t, workRef: t.taskId ? refs.get(t.taskId) ?? null : null }]);
  const added = (subject: string, id: number) => corrections.filter((c) => c.subject === subject && c.subjectId === id).reduce((n, c) => n + Number(c.amountMinor), 0);
  const appealsOn = (subject: string, id: number) => appeals.filter((a) => a.subject === subject && a.subjectId === id);
  const withPlans = await Promise.all(plans.map(async (p) => {
    const ts = byPlan.get(p.id) ?? [];
    return {
      ...p, tasks: ts,
      preview: p.status === 'fixed' ? preview(p, ts) : null,
      warnings: p.status === 'fixed' ? await planWarnings(db, ts) : (p.warnings ?? []),
      correctedMinor: added('incentive_plan', p.id),
      appeals: appealsOn('incentive_plan', p.id),
      /** One appeal per review: once raised, there is no other. */
      appealed: appealsOn('incentive_plan', p.id).length > 0,
      corrections: corrections.filter((c) => c.subject === 'incentive_plan' && c.subjectId === p.id),
    };
  }));
  return {
    employment, post: agreed.post, source: agreed.source, termsFrom: agreed.from, offerRef: agreed.offerRef, terms: agreed.terms,
    own: await isTheirs(db, principal, employment),
    plans: withPlans,
    milestones: milestones.map((m) => ({
      ...m, correctedMinor: added('milestone', m.id),
      appeals: appealsOn('milestone', m.id),
      /** While an appeal is open the milestone waits for it. */
      appealOpen: appealsOn('milestone', m.id).some((a) => a.status === 'open'),
      /** The decision standing now has had its one appeal. */
      appealedThisRound: appealsOn('milestone', m.id).some((a) => Number(a.decisionRound) === Math.max(1, Number(m.submissions))),
      corrections: corrections.filter((c) => c.subject === 'milestone' && c.subjectId === m.id),
    })),
    appeals, corrections, events,
  };
}

/** The caller's own records, or null when the caller is not employed. */
export async function myPayRecords(db: DB, principal: Principal) {
  const me = await actorPerson(db, principal);
  if (!me) return null;
  const [e] = await db.select({ id: w.employments.id }).from(w.employments)
    .where(and(eq(w.employments.personId, me), sql`${w.employments.status} <> 'ended'`)).limit(1);
  return e ? personPayRecords(db, principal, e.id) : null;
}

/**
 * The office's view: everyone whose terms pay this way, and what waits on
 * whom (plans to fix, review or pay, deliveries to decide, milestones to pay,
 * corrections owed, appeals to decide), soonest due first.
 */
export async function payRecordsDesk(db: DB, principal: Principal, today: string = istToday()) {
  assertCanAnywhere(principal, 'hr:read');
  const people: any[] = await db.select({
    employmentId: w.employments.id, employeeNo: w.employments.employeeNo, status: w.employments.status, fullName: s.persons.fullName,
    vacancyId: w.vacancies.id, postTitle: w.vacancies.title, payKind: w.vacancies.payKind, salaryStatus: w.vacancies.salaryStatus, payComponents: w.vacancies.payComponents,
    payTerms: w.jobOffers.payTerms,
  }).from(w.jobOffers)
    .innerJoin(w.employments, eq(w.employments.id, w.jobOffers.employmentId))
    .innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .innerJoin(w.vacancies, eq(w.vacancies.id, w.jobOffers.vacancyId))
    .where(and(eq(w.jobOffers.status, 'accepted'), sql`${w.employments.status} <> 'ended'`))
    .orderBy(asc(s.persons.fullName)).limit(1000);
  const withTerms = people.map(({ payTerms, ...p }) => {
    const src: TermsSource = payTerms && typeof payTerms === 'object' ? payTerms : p;
    return { ...p, payKind: src.payKind, termsFrom: payTerms ? 'offer' : 'post', terms: postTerms(src) };
  }).filter((p) => p.terms.rules || p.terms.milestones.length || p.payKind === 'milestone' || p.terms.variableMaxMinor);
  const plans: any[] = await db.select({ p: w.incentivePlans, fullName: s.persons.fullName }).from(w.incentivePlans)
    .innerJoin(w.employments, eq(w.employments.id, w.incentivePlans.employmentId)).innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .where(inArray(w.incentivePlans.status, ['draft', 'fixed', 'reviewed'])).orderBy(asc(w.incentivePlans.periodEnd)).limit(500);
  const ms: any[] = await db.select({ m: w.milestoneRecords, fullName: s.persons.fullName }).from(w.milestoneRecords)
    .innerJoin(w.employments, eq(w.employments.id, w.milestoneRecords.employmentId)).innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .where(inArray(w.milestoneRecords.status, ['submitted', 'accepted'])).orderBy(asc(w.milestoneRecords.id)).limit(500);
  const appeals: any[] = await db.select({ a: w.payAppeals, fullName: s.persons.fullName }).from(w.payAppeals)
    .innerJoin(w.employments, eq(w.employments.id, w.payAppeals.employmentId)).innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .where(eq(w.payAppeals.status, 'open')).orderBy(asc(w.payAppeals.id)).limit(500);
  const due: Array<{ employmentId: number; fullName: string; what: string; dueOn: string | null; overdue: boolean }> = [];
  // A fixed plan is reviewed once its period ends and every deadline a blocker moved has passed.
  const fixedIds = plans.filter(({ p }) => p.status === 'fixed').map(({ p }) => p.id as number);
  const fixedTasks: any[] = fixedIds.length ? await db.select().from(w.incentiveTasks).where(inArray(w.incentiveTasks.planId, fixedIds)) : [];
  for (const { p, fullName } of plans) {
    const end = dateOf(p.periodEnd);
    const start = dateOf(p.periodStart);
    if (p.status === 'draft' && today <= start) due.push({ employmentId: p.employmentId, fullName, what: `Fix the plan ${p.reference} (${start} to ${end}) before ${start}`, dueOn: start, overdue: false });
    if (p.status === 'draft' && today > start) due.push({ employmentId: p.employmentId, fullName, what: `Withdraw the draft plan ${p.reference} (${start} to ${end}): its period started before it was fixed, so it can no longer be fixed`, dueOn: start, overdue: true });
    if (p.status === 'fixed') {
      const moved = fixedTasks.filter((t) => t.planId === p.id).map(movedDeadline).filter((d): d is string => d != null).sort().pop() ?? null;
      const from = moved && moved > end ? moved : end;
      if (today > from) due.push({ employmentId: p.employmentId, fullName, what: from === end ? `Review the plan ${p.reference}: its period ended on ${end}` : `Review the plan ${p.reference}: the last deadline a blocker moved was ${from}`, dueOn: from, overdue: true });
    }
    if (p.status === 'reviewed') due.push({ employmentId: p.employmentId, fullName, what: `Pay the plan ${p.reference}`, dueOn: dateOf(p.payBy), overdue: today > dateOf(p.payBy) });
  }
  for (const { m, fullName } of ms) {
    if (m.status === 'submitted') due.push({ employmentId: m.employmentId, fullName, what: `Decide the delivery of "${m.title}"`, dueOn: dateOf(m.reviewBy), overdue: today > dateOf(m.reviewBy) });
    if (m.status === 'accepted') due.push({ employmentId: m.employmentId, fullName, what: `Pay the accepted milestone "${m.title}"`, dueOn: dateOf(m.payBy), overdue: today > dateOf(m.payBy) });
  }
  // Corrections owed on their own: their record is paid, and its payment did not include them.
  const owed: any[] = await db.select({ c: w.payCorrections, fullName: s.persons.fullName }).from(w.payCorrections)
    .innerJoin(w.employments, eq(w.employments.id, w.payCorrections.employmentId)).innerJoin(s.persons, eq(s.persons.id, w.employments.personId))
    .where(and(sql`${w.payCorrections.paidOn} IS NULL`, sql`${w.payCorrections.amountMinor} > 0`)).orderBy(asc(w.payCorrections.id)).limit(500);
  const planIdsOwed = [...new Set(owed.filter(({ c }) => c.subject === 'incentive_plan').map(({ c }) => c.subjectId as number))];
  const msIdsOwed = [...new Set(owed.filter(({ c }) => c.subject === 'milestone').map(({ c }) => c.subjectId as number))];
  const planRows = new Map<number, any>(planIdsOwed.length ? (await db.select().from(w.incentivePlans).where(inArray(w.incentivePlans.id, planIdsOwed))).map((r: any) => [r.id, r]) : []);
  const msRows = new Map<number, any>(msIdsOwed.length ? (await db.select().from(w.milestoneRecords).where(inArray(w.milestoneRecords.id, msIdsOwed))).map((r: any) => [r.id, r]) : []);
  for (const { c, fullName } of owed) {
    const kind = c.subject === 'milestone' ? 'milestone' : 'incentive_plan';
    const row = kind === 'milestone' ? msRows.get(c.subjectId) : planRows.get(c.subjectId);
    if (!row || !subjectPaid(kind, row)) continue; // paid with its record, whose own entry is above
    const dueOn = addDays(madeOn(c), Number(row.payWithinDays));
    due.push({ employmentId: c.employmentId, fullName, what: `Pay the correction of ${exactMoney(Number(c.amountMinor), c.currency)} on ${kind === 'milestone' ? `"${row.title}"` : `the plan ${row.reference}`}`, dueOn, overdue: today > dueOn });
  }
  for (const { a, fullName } of appeals) {
    due.push({ employmentId: a.employmentId, fullName, what: `Decide the appeal raised on ${dateOf(a.raisedOn)} about ${a.subject === 'milestone' ? 'a milestone' : 'an incentive plan'}`, dueOn: null, overdue: false });
  }
  due.sort((x, y) => Number(y.overdue) - Number(x.overdue) || String(x.dueOn ?? '9999').localeCompare(String(y.dueOn ?? '9999')));
  return { people: withTerms, due };
}
