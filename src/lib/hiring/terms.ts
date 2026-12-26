// How a post's pay is earned, said before anyone applies, and the arithmetic
// of settling it. Pure, so the desk, the job page, the settlement and the
// tests read one answer.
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
//   INCENTIVE RULES belong to a post with variable pay: its tasks, each with a
//   weight (the weights add up to 100), the evidence that shows it delivered,
//   its deadline and whether part-delivery earns part of its share; who
//   reviews; what work that partly meets the standard keeps; what late work
//   keeps; how and when it is paid; how long there is to appeal. They are part
//   of the post's pay: changing them undoes its approval, and the job page
//   shows them once the pay is approved.
//   A PLAN is one person's copy of those rules for one period, with dates for
//   deadlines, fixed before the period starts. It is settled once, by a person.
//   CREDIT. A task earns its weight's share of the variable pay times its
//   credit. Nothing delivered earns nothing, and the fixed pay never moves.
//   A blocker moves the deadline by the days it lasted. A shortfall the
//   reviewer finds was outside the person's control earns full credit, so an
//   external delay, or a reply outside approved hours, is never a penalty.
//   MILESTONES belong to an independent contract: each one's fee, what makes
//   it accepted, the revisions included, how long review takes and when an
//   accepted milestone is paid. The post's pay is their total.
//
// No figure lives in this file. Rules and fees are rows in the database.

import { money, perPhrase } from './pay';

export const CREDIT_RULES = {
  none: 'Earned only when delivered in full',
  proportional: 'Earned in proportion to what is delivered',
} as const;
export type CreditRule = keyof typeof CREDIT_RULES;

export const QUALITY = {
  meets: 'Meets the standard',
  partly: 'Partly meets it',
  fails: 'Does not meet it',
} as const;
export type Quality = keyof typeof QUALITY;

export const MAX_TASKS = 20;
export const MAX_MILESTONES = 20;
export const TERM_TEXT_MAX = 400;
export const PAY_WITHIN_DAYS = { min: 1, max: 90 } as const;
export const APPEAL_DAYS = { min: 7, max: 60 } as const;
export const REVIEW_DAYS = { min: 1, max: 60 } as const;
export const REVISIONS_MAX = 10;

export interface RuleTask {
  title: string;
  /** Whole per cent of the variable pay; a post's weights add up to 100. */
  weight: number;
  evidence: string;
  /** On a post, words ("by the 25th of each month"); on a plan, a date. */
  deadline: string;
  credit: CreditRule;
}

export interface IncentiveRules {
  tasks: RuleTask[];
  /** Who reviews the work: a role or a name. */
  reviewer: string;
  /** Per cent of a task's credit kept when its quality partly meets the standard. */
  partlyPercent: number;
  /** Per cent kept for late delivery the person could have avoided. */
  latePercent: number;
  /** How it is paid, in words. */
  payout: string;
  payWithinDays: number;
  appealDays: number;
}

export interface MilestoneTerm {
  title: string;
  feeMinor: number;
  /** What makes the milestone accepted. */
  acceptance: string;
  /** Revisions included in the fee. */
  revisions: number;
  /** Days the organisation takes to accept it or ask for a revision. */
  reviewDays: number;
  /** Days after acceptance by which it is paid. */
  payWithinDays: number;
}

const text = (x: unknown, max = TERM_TEXT_MAX) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** A whole number from a number or digits; NaN otherwise, so a check can say what is wrong. */
export const whole = (x: unknown): number => {
  if (typeof x === 'number') return Number.isInteger(x) ? x : Number.NaN;
  if (typeof x === 'string' && /^\s*\d{1,9}\s*$/.test(x)) return Number(x.trim());
  return Number.NaN;
};
const within = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;

/** A post's incentive rules as stored (vacancies.pay_components.incentive); null when it has none. */
export function rulesOf(payComponents: unknown): IncentiveRules | null {
  const p: any = payComponents && typeof payComponents === 'object' ? (payComponents as any).incentive : null;
  if (!p || typeof p !== 'object') return null;
  const tasks: RuleTask[] = (Array.isArray(p.tasks) ? p.tasks : []).slice(0, MAX_TASKS).map((t: any) => ({
    title: text(t?.title, 160),
    weight: whole(t?.weight),
    evidence: text(t?.evidence),
    deadline: text(t?.deadline, 160),
    credit: t?.credit === 'proportional' ? 'proportional' : 'none',
  }));
  return {
    tasks,
    reviewer: text(p.reviewer, 160),
    partlyPercent: whole(p.partlyPercent),
    latePercent: whole(p.latePercent),
    payout: text(p.payout),
    payWithinDays: whole(p.payWithinDays),
    appealDays: whole(p.appealDays),
  };
}

/** A post's milestones as stored (vacancies.pay_components.milestones). */
export function milestonesOf(payComponents: unknown): MilestoneTerm[] {
  const p: any = payComponents && typeof payComponents === 'object' ? (payComponents as any).milestones : null;
  if (!Array.isArray(p)) return [];
  return p.slice(0, MAX_MILESTONES).map((m: any) => ({
    title: text(m?.title, 160),
    feeMinor: whole(m?.feeMinor),
    acceptance: text(m?.acceptance),
    revisions: whole(m?.revisions),
    reviewDays: whole(m?.reviewDays),
    payWithinDays: whole(m?.payWithinDays),
  }));
}

/** The variable pay's ceiling from the post's pay parts, when it has one above zero. */
export function variableMaxOf(payComponents: unknown): number | null {
  const v = payComponents && typeof payComponents === 'object' ? (payComponents as any).variableMaxMinor : null;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

const PART_KEYS = ['variableMaxMinor', 'variableBasis', 'commission', 'benefits', 'targetMinor', 'maxAttainableMinor'];

/** Whether a post's pay stores any part beyond its fixed figure (read in full by src/db/recruitment.ts payPartsOf). */
export function hasPayParts(payComponents: unknown): boolean {
  const p: any = payComponents && typeof payComponents === 'object' ? payComponents : {};
  return PART_KEYS.some((k) => (typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] >= 0) || (typeof p[k] === 'string' && p[k].trim() !== ''));
}

const AMOUNT_KEYS = ['variableMaxMinor', 'targetMinor', 'maxAttainableMinor'];

/** Whether a post's pay parts hold an amount above zero: variable pay, the pay at target or the most it can earn. */
export function hasAmountParts(payComponents: unknown): boolean {
  const p: any = payComponents && typeof payComponents === 'object' ? payComponents : {};
  return AMOUNT_KEYS.some((k) => typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] > 0);
}

const forThe = (period: string) => (period === 'engagement' ? 'for the engagement' : `by the ${period}`);

/**
 * What stops a post's pay changing how it is paid, its currency or its period
 * while it holds parts, rules or milestones set for the old ones; null when
 * nothing does. Variable pay and its rules belong to a paid post whose pay is
 * given by the month or the year (a plan covers one such period); milestones
 * belong to a post paid by milestone. The parts' amounts and the milestones'
 * fees are in the post's currency, and the parts and rules are for its period:
 * in another, each would say something nobody approved. A key left out of
 * `next` is not being changed.
 */
export function payTermsKept(
  v: { payKind?: string | null; payComponents?: unknown; salaryCurrency?: string | null; salaryPeriod?: string | null },
  next: { payKind?: string | null; salaryPeriod?: string | null; salaryCurrency?: string | null },
): string | null {
  const kind = next.payKind ?? v.payKind;
  const rules = rulesOf(v.payComponents) != null;
  if ((hasPayParts(v.payComponents) || rules) && kind !== 'paid') {
    return 'This post\'s pay has parts or rules for variable pay, which only a paid post has. Take them off under the post\'s pay first, then change how it is paid.';
  }
  if (milestonesOf(v.payComponents).length && kind !== 'milestone') {
    return 'This post sets out milestones, which only a post paid by milestone has. Take them off under its milestones first (leave every box empty and save), then change how it is paid.';
  }
  if (kind === 'paid' && (variableMaxOf(v.payComponents) != null || rules) && next.salaryPeriod !== undefined && !['month', 'year'].includes(String(next.salaryPeriod ?? ''))) {
    return 'This post has variable pay, which is earned a month or a year at a time: give the pay by the month or the year, or take the variable pay and its rules off first.';
  }
  const was = v.salaryCurrency || 'INR';
  if ((hasAmountParts(v.payComponents) || milestonesOf(v.payComponents).length > 0) && next.salaryCurrency !== undefined && (next.salaryCurrency || 'INR') !== was) {
    return `This post's pay parts or milestones are amounts in ${was}. Keep the pay in ${was}, or take them off first and give them again in the new currency.`;
  }
  if (kind === 'paid' && (hasAmountParts(v.payComponents) || rules) && next.salaryPeriod !== undefined && v.salaryPeriod && next.salaryPeriod !== v.salaryPeriod) {
    return `This post's pay parts and rules are ${forThe(v.salaryPeriod)}. Keep the pay ${forThe(v.salaryPeriod)}, or take them off first and give them again for the new period.`;
  }
  return null;
}

/** What is wrong with a post's incentive rules; empty when they can be approved. */
export function rulesProblems(r: IncentiveRules): string[] {
  const out: string[] = [];
  if (!r.tasks.length) out.push('Add at least one task.');
  r.tasks.forEach((t, i) => {
    const n = `Task ${i + 1}`;
    if (!t.title) out.push(`${n}: give it a name.`);
    if (!within(t.weight, 1, 100)) out.push(`${n}: its weight is a whole number from 1 to 100.`);
    if (!t.evidence) out.push(`${n}: say what evidence shows it was delivered.`);
    if (!t.deadline) out.push(`${n}: give its deadline.`);
  });
  const sum = r.tasks.reduce((s, t) => s + (Number.isInteger(t.weight) ? t.weight : 0), 0);
  if (r.tasks.length && sum !== 100) out.push(`The weights add up to ${sum}; they must add up to 100.`);
  if (!r.reviewer) out.push('Name who reviews the work.');
  if (!within(r.partlyPercent, 0, 100)) out.push('Say what share of its credit work that partly meets the standard keeps, from 0 to 100 per cent.');
  if (!within(r.latePercent, 0, 100)) out.push('Say what share late work keeps when the delay was within the person\'s control, from 0 to 100 per cent.');
  if (!r.payout) out.push('Say how the variable pay is paid.');
  if (!within(r.payWithinDays, PAY_WITHIN_DAYS.min, PAY_WITHIN_DAYS.max)) out.push(`Say within how many days of the review it is paid: ${PAY_WITHIN_DAYS.min} to ${PAY_WITHIN_DAYS.max}.`);
  if (!within(r.appealDays, APPEAL_DAYS.min, APPEAL_DAYS.max)) out.push(`Give the days allowed to appeal after the review: ${APPEAL_DAYS.min} to ${APPEAL_DAYS.max}.`);
  return out;
}

/** What is wrong with a post's milestones; empty when they can be approved. */
export function milestoneProblems(ms: MilestoneTerm[]): string[] {
  const out: string[] = [];
  if (!ms.length) out.push('Add at least one milestone.');
  ms.forEach((m, i) => {
    const n = `Milestone ${i + 1}`;
    if (!m.title) out.push(`${n}: give it a name.`);
    if (!Number.isInteger(m.feeMinor) || m.feeMinor <= 0) out.push(`${n}: enter its fee.`);
    if (!m.acceptance) out.push(`${n}: say what makes it accepted.`);
    if (!within(m.revisions, 0, REVISIONS_MAX)) out.push(`${n}: the revisions included are a whole number from 0 to ${REVISIONS_MAX}.`);
    if (!within(m.reviewDays, REVIEW_DAYS.min, REVIEW_DAYS.max)) out.push(`${n}: say within how many days a delivery is reviewed: ${REVIEW_DAYS.min} to ${REVIEW_DAYS.max}.`);
    if (!within(m.payWithinDays, PAY_WITHIN_DAYS.min, PAY_WITHIN_DAYS.max)) out.push(`${n}: say within how many days of acceptance it is paid: ${PAY_WITHIN_DAYS.min} to ${PAY_WITHIN_DAYS.max}.`);
  });
  return out;
}

export const milestoneTotal = (ms: MilestoneTerm[]) => ms.reduce((s, m) => s + (Number.isInteger(m.feeMinor) && m.feeMinor > 0 ? m.feeMinor : 0), 0);

/** An amount to the paisa when it has paise, to the rupee when it has none. */
export function exactMoney(minor: number, currency: string): string {
  if (minor % 100 === 0) return money(minor, currency);
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** The job page's lines for a post's incentive rules, in a fixed order. */
export function rulesLines(r: IncentiveRules, currency: string, period: string, variableMaxMinor: number | null): Array<{ label: string; text: string }> {
  const per = period ? ` ${perPhrase(period)}` : '';
  const out: Array<{ label: string; text: string }> = [];
  const upTo = variableMaxMinor ? `Up to ${exactMoney(variableMaxMinor, currency)}${per}` : 'The variable pay';
  out.push({
    label: 'How variable pay is earned',
    text: `${upTo}, shared across ${plural(r.tasks.length, 'task')} by weight and reviewed by ${r.reviewer}. With no qualifying delivery it is nothing; the fixed pay never changes.`,
  });
  for (const t of r.tasks) {
    out.push({ label: `${t.weight}%: ${t.title}`, text: `Evidence: ${t.evidence}. Deadline: ${t.deadline}. ${CREDIT_RULES[t.credit]}.`.replace(/\.\./g, '.') });
  }
  out.push({
    label: 'Quality and lateness',
    text: `Work that partly meets the standard keeps ${r.partlyPercent}% of its share; work that does not meet it earns nothing for that task. Late work keeps ${r.latePercent}% when the delay was within your control. A shortfall the reviewer finds was outside your control is credited in full.`,
  });
  out.push({
    label: 'Delays you cannot control',
    text: 'A blocker you report moves the deadline by the days it lasted. A task an external blocker stopped is credited in full, and a reply outside your approved hours never counts against you.',
  });
  out.push({
    label: 'Payment and appeal',
    text: `${r.payout.replace(/\.$/, '')}. Paid within ${plural(r.payWithinDays, 'day')} of the review. You can appeal within ${plural(r.appealDays, 'day')} of it; pay once earned is never taken back.`,
  });
  return out;
}

/** A plan's own copy of the rules, read back from its row and its tasks: what governs it, whatever the post says now. */
export function rulesFromPlan(plan: {
  reviewerLabel: string; partlyPercent: number; latePercent: number; payoutRule: string; payWithinDays: number; appealDays: number;
}, tasks: Array<{ title: string; weight: number; evidence: string; deadline: unknown; deadlineWords?: string | null; creditRule: string }>): IncentiveRules {
  return {
    tasks: tasks.map((t) => ({
      title: t.title, weight: Number(t.weight), evidence: t.evidence,
      deadline: `${String(t.deadline).slice(0, 10)}${t.deadlineWords ? ` (${t.deadlineWords})` : ''}`,
      credit: t.creditRule === 'proportional' ? 'proportional' : 'none',
    })),
    reviewer: plan.reviewerLabel, partlyPercent: Number(plan.partlyPercent), latePercent: Number(plan.latePercent),
    payout: plan.payoutRule, payWithinDays: Number(plan.payWithinDays), appealDays: Number(plan.appealDays),
  };
}

/** The job page's lines for a post's milestones, then their total. */
export function milestoneLines(ms: MilestoneTerm[], currency: string): Array<{ label: string; text: string }> {
  const out = ms.map((m, i) => ({
    label: `${i + 1}. ${m.title}`,
    text: `${exactMoney(m.feeMinor, currency)}. Accepted when: ${m.acceptance.replace(/\.$/, '')}. ${m.revisions === 0 ? 'No revisions included' : `${plural(m.revisions, 'revision')} included`}. Reviewed within ${plural(m.reviewDays, 'day')} of delivery; paid within ${plural(m.payWithinDays, 'day')} of acceptance.`,
  }));
  if (ms.length) {
    out.push({ label: 'All milestones', text: `${exactMoney(milestoneTotal(ms), currency)} for the engagement. Each milestone is paid on its own once accepted, and is never taken back.` });
  }
  return out;
}

// ─── Settling ───────────────────────────────────────────────────────────────

/** YYYY-MM-DD plus whole days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + Math.trunc(days)));
  return t.toISOString().slice(0, 10);
}

/** YYYY-MM-DD plus whole months, kept to the month's last day (31 January plus a month is 28 or 29 February). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + Math.trunc(months), 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/**
 * One pay period counted from a plan's first day: a month or a year of days.
 * A plan covers at most that, and its share of the variable pay is the
 * period's ceiling times the days it covers over the days in the period, so
 * plans that never overlap never add up to more than the ceiling for the time
 * they cover.
 */
export function payPeriodFrom(start: string, period: 'month' | 'year'): { lastDay: string; days: number } {
  const next = addMonths(start, period === 'month' ? 1 : 12);
  return { lastDay: addDays(next, -1), days: daysBetween(start, next) };
}

/** A plan's ceiling: the whole period's, or its share by days for a shorter plan. */
export function planCeiling(periodMaxMinor: number, spanDays: number, periodDays: number): number {
  if (spanDays >= periodDays) return Math.trunc(periodMaxMinor);
  return Number((BigInt(Math.trunc(periodMaxMinor)) * BigInt(Math.max(0, Math.trunc(spanDays)))) / BigInt(Math.max(1, Math.trunc(periodDays))));
}

/** Whole days from one YYYY-MM-DD to another. */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export const isDate = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().startsWith(x);

/** One task's recorded outcome, as the reviewer settles it. */
export interface TaskOutcome {
  weight: number;
  credit: CreditRule;
  /** YYYY-MM-DD. */
  deadline: string;
  deliveredPercent: number | null;
  deliveredOn: string | null;
  quality: Quality | null;
  /** Days an external blocker held the work up: they move the deadline. */
  blockedDays: number;
  /** Whether a shortfall was within the person's control; null until the reviewer says. */
  controllable: boolean | null;
}

export interface Credit {
  /** Basis points of the task's share: 10,000 is all of it. */
  creditBp: number;
  why: string;
  /** What the reviewer must record before the task can be settled. */
  needs: string[];
  shortfall: boolean;
  /** Days late after the deadline moved for blockers; 0 when on time. */
  daysLate: number;
}

/** What one task earns of its share, and why. */
export function taskCredit(o: TaskOutcome, rules: { partlyPercent: number; latePercent: number }): Credit {
  const needs: string[] = [];
  const d = o.deliveredPercent;
  const delivered = d != null && Number.isInteger(d) && d >= 0 && d <= 100;
  if (!delivered) needs.push('Record how much of it was delivered, from 0 to 100 per cent.');
  if (delivered && d > 0) {
    if (!o.deliveredOn) needs.push('Record the day it was delivered.');
    if (!o.quality) needs.push('Grade its quality.');
  }
  const blocked = Math.max(0, Math.trunc(Number(o.blockedDays) || 0));
  const dueBy = addDays(o.deadline, blocked);
  const daysLate = delivered && d > 0 && o.deliveredOn ? Math.max(0, daysBetween(dueBy, o.deliveredOn)) : 0;
  const shortfall = delivered && (d < 100 || (o.quality != null && o.quality !== 'meets') || daysLate > 0);
  if (shortfall && o.controllable == null) needs.push('Say whether the shortfall was within the person\'s control.');
  if (needs.length) return { creditBp: 0, why: '', needs, shortfall, daysLate };
  if (!shortfall) {
    return { creditBp: 10_000, why: blocked ? `Delivered in full, to the standard, by the deadline moved ${plural(blocked, 'day')} for blockers.` : 'Delivered in full, to the standard, on time.', needs, shortfall, daysLate };
  }
  if (o.controllable === false) {
    return { creditBp: 10_000, why: 'Credited in full: the reviewer found the shortfall was outside the person\'s control.', needs, shortfall, daysLate };
  }
  const base = o.credit === 'none' ? (d === 100 ? 100 : 0) : d!;
  const q = d === 0 ? 0 : o.quality === 'meets' ? 100 : o.quality === 'partly' ? rules.partlyPercent : 0;
  const l = daysLate > 0 ? rules.latePercent : 100;
  const creditBp = Math.floor((base * q * l) / 100);
  const parts: string[] = [];
  if (d === 0) parts.push('nothing was delivered');
  else if (d! < 100) parts.push(o.credit === 'none' ? `${d}% delivered, and this task is earned only in full` : `${d}% delivered`);
  if (d! > 0 && o.quality !== 'meets') parts.push(`quality ${o.quality === 'partly' ? `partly meets the standard, keeping ${rules.partlyPercent}%` : 'does not meet the standard'}`);
  if (daysLate > 0) parts.push(`${plural(daysLate, 'day')} late, keeping ${rules.latePercent}%`);
  return { creditBp, why: `Earns ${(creditBp / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}% of its share: ${parts.join('; ')}.`, needs, shortfall, daysLate };
}

/** A task's money: its weight's share of the variable pay, times its credit. Never above the share. */
export function taskEarned(variableMaxMinor: number, weight: number, creditBp: number): number {
  return Number((BigInt(Math.max(0, Math.trunc(variableMaxMinor))) * BigInt(Math.max(0, Math.trunc(weight))) * BigInt(Math.max(0, Math.min(10_000, Math.trunc(creditBp))))) / 1_000_000n);
}

/**
 * Settle a whole plan: each task's credit and money, the total, and what still
 * has to be recorded. The total is the variable pay times the weighted credit,
 * to the paisa: each task is first floored, and the paise that leaves are
 * given one each to the tasks with the largest remainders, so a plan earned in
 * full pays exactly its maximum.
 */
export function settle(variableMaxMinor: number, tasks: TaskOutcome[], rules: { partlyPercent: number; latePercent: number }) {
  const max = BigInt(Math.max(0, Math.trunc(variableMaxMinor)));
  const lines = tasks.map((t) => {
    const c = taskCredit(t, rules);
    const exact = c.needs.length ? 0n : max * BigInt(Math.max(0, Math.trunc(t.weight))) * BigInt(Math.max(0, Math.min(10_000, Math.trunc(c.creditBp))));
    return { ...c, earnedMinor: Number(exact / 1_000_000n), exact };
  });
  const total = lines.reduce((s, l) => s + l.exact, 0n) / 1_000_000n;
  let left = Number(total) - lines.reduce((s, l) => s + l.earnedMinor, 0);
  const byRemainder = lines.map((l, i) => ({ i, r: l.exact % 1_000_000n })).filter((x) => x.r > 0n).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    lines[i].earnedMinor += 1;
    left -= 1;
  }
  const needs = lines.flatMap((l, i) => l.needs.map((n) => `Task ${i + 1}: ${n}`));
  const out = lines.map(({ exact: _exact, ...l }) => l);
  return { ready: needs.length === 0, needs, lines: out, earnedMinor: out.reduce((s, l) => s + l.earnedMinor, 0) };
}
