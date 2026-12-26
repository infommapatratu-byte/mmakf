// How a post's pay is earned, said before Apply, and the arithmetic of
// settling it (src/lib/hiring/terms.ts), without a database.
//
// Owner's specification of 25 December 2026 (Hiring.md, Compensation):
// "Define task weights, evidence, deadlines, reviewer, partial credit,
// quality and payout rules in advance. Zero qualifying delivery may mean zero
// variable incentive. ... For genuine independent contracts disclose
// milestone fees, acceptance, revisions and settlement. Never erase earned
// pay. ... No penalties for external delays or off-slot responses."

import { describe, it, expect } from 'vitest';
import {
  rulesOf, rulesProblems, rulesLines, milestonesOf, milestoneProblems, milestoneLines, milestoneTotal,
  taskCredit, taskEarned, settle, addDays, daysBetween, isDate, exactMoney, variableMaxOf, whole,
  rulesFromPlan, addMonths, payPeriodFrom, planCeiling,
  type IncentiveRules, type MilestoneTerm, type TaskOutcome,
} from '../src/lib/hiring/terms';

const rules = (over: Partial<IncentiveRules> = {}): IncentiveRules => ({
  tasks: [
    { title: 'Monthly report', weight: 60, evidence: 'The filed report', deadline: 'By the 5th', credit: 'proportional' },
    { title: 'Bank reconciliation', weight: 40, evidence: 'The signed reconciliation', deadline: 'By the last day', credit: 'none' },
  ],
  reviewer: 'Head of finance', partlyPercent: 50, latePercent: 80, payout: 'With the next month\'s salary', payWithinDays: 30, appealDays: 14,
  ...over,
});
const milestone = (over: Partial<MilestoneTerm> = {}): MilestoneTerm => ({
  title: 'Syllabus', feeMinor: 4_000_000, acceptance: 'The head coach signs it off', revisions: 2, reviewDays: 7, payWithinDays: 15, ...over,
});
const out = (over: Partial<TaskOutcome> = {}): TaskOutcome => ({
  weight: 100, credit: 'proportional', deadline: '2027-01-31', deliveredPercent: 100, deliveredOn: '2027-01-30', quality: 'meets',
  blockedDays: 0, controllable: null, ...over,
});
const R = { partlyPercent: 50, latePercent: 80 };

describe('incentive rules, set in advance', () => {
  it('needs every task described, weights adding to 100, a reviewer and the payout rules', () => {
    expect(rulesProblems(rules())).toEqual([]);
    expect(rulesProblems(rules({ tasks: [] }))).toContain('Add at least one task.');
    const p = rulesProblems(rules({
      tasks: [{ title: '', weight: 0, evidence: '', deadline: '', credit: 'none' }],
      reviewer: '', partlyPercent: 101, latePercent: -1, payout: '', payWithinDays: 0, appealDays: 3,
    }));
    expect(p).toEqual([
      'Task 1: give it a name.', 'Task 1: its weight is a whole number from 1 to 100.', 'Task 1: say what evidence shows it was delivered.',
      'Task 1: give its deadline.', 'The weights add up to 0; they must add up to 100.', 'Name who reviews the work.',
      'Say what share of its credit work that partly meets the standard keeps, from 0 to 100 per cent.',
      "Say what share late work keeps when the delay was within the person's control, from 0 to 100 per cent.",
      'Say how the variable pay is paid.', 'Say within how many days of the review it is paid: 1 to 90.',
      'Give the days allowed to appeal after the review: 7 to 60.',
    ]);
    const r = rules();
    r.tasks[1].weight = 30;
    expect(rulesProblems(r)).toEqual(['The weights add up to 90; they must add up to 100.']);
  });

  it('reads stored rules defensively', () => {
    expect(rulesOf(null)).toBeNull();
    expect(rulesOf({ variableMaxMinor: 5 })).toBeNull();
    const r = rulesOf({ incentive: { ...rules(), tasks: [{ title: '  Report  ', weight: '60', evidence: 'x', deadline: 'y', credit: 'odd' }] } });
    expect(r!.tasks[0]).toEqual({ title: 'Report', weight: 60, evidence: 'x', deadline: 'y', credit: 'none' });
    expect(whole('7')).toBe(7);
    expect(whole('7.5')).toBeNaN();
    expect(variableMaxOf({ variableMaxMinor: 0 })).toBeNull();
    expect(variableMaxOf({ variableMaxMinor: 500_000 })).toBe(500_000);
  });

  it('says on the job page that zero delivery can mean zero, that blockers are no penalty, and that earned pay stays', () => {
    const lines = rulesLines(rules(), 'INR', 'month', 500_000);
    const text = lines.map((l) => `${l.label}: ${l.text}`).join('\n');
    expect(lines[0]).toEqual({ label: 'How variable pay is earned', text: 'Up to ₹5,000 a month, shared across 2 tasks by weight and reviewed by Head of finance. With no qualifying delivery it is nothing; the fixed pay never changes.' });
    expect(text).toContain('60%: Monthly report: Evidence: The filed report. Deadline: By the 5th. Earned in proportion to what is delivered.');
    expect(text).toContain('40%: Bank reconciliation: Evidence: The signed reconciliation. Deadline: By the last day. Earned only when delivered in full.');
    // Every quality outcome is said in advance, "does not meet it" included (taskCredit gives it 0%).
    expect(text).toContain('Work that partly meets the standard keeps 50% of its share; work that does not meet it earns nothing for that task. Late work keeps 80% when the delay was within your control. A shortfall the reviewer finds was outside your control is credited in full.');
    expect(text).toContain('A task an external blocker stopped is credited in full, and a reply outside your approved hours never counts against you.');
    expect(text).toContain("With the next month's salary. Paid within 30 days of the review. You can appeal within 14 days of it; pay once earned is never taken back.");
    expect(text).not.toMatch(/\.\./);
    // The figure is the one the contract pays, to the paisa.
    expect(rulesLines(rules(), 'INR', 'month', 500_050)[0].text).toMatch(/^Up to ₹5,000\.50 a month,/);
  });

  it('reads a plan\'s own copy back as rules, its dates beside the words they came from', () => {
    const r = rulesFromPlan(
      { reviewerLabel: 'Head of finance', partlyPercent: 50, latePercent: 80, payoutRule: 'With the salary', payWithinDays: 30, appealDays: 14 },
      [{ title: 'Monthly report', weight: 60, evidence: 'The filed report', deadline: '2027-02-25', deadlineWords: 'By the 25th', creditRule: 'proportional' },
        { title: 'Bank reconciliation', weight: 40, evidence: 'The signed reconciliation', deadline: '2027-02-28', deadlineWords: null, creditRule: 'none' }],
    );
    expect(rulesProblems(r)).toEqual([]);
    expect(r.tasks.map((t) => [t.deadline, t.credit])).toEqual([['2027-02-25 (By the 25th)', 'proportional'], ['2027-02-28', 'none']]);
    expect(rulesLines(r, 'INR', '', 250_000)[0].text).toMatch(/^Up to ₹2,500, shared across 2 tasks/);
  });
});

describe('milestones, disclosed', () => {
  it('needs each fee, its acceptance, the revisions included, the review time and the payment time', () => {
    expect(milestoneProblems([milestone()])).toEqual([]);
    expect(milestoneProblems([])).toEqual(['Add at least one milestone.']);
    expect(milestoneProblems([milestone({ title: '', feeMinor: 0, acceptance: '', revisions: 11, reviewDays: 0, payWithinDays: 91 })])).toEqual([
      'Milestone 1: give it a name.', 'Milestone 1: enter its fee.', 'Milestone 1: say what makes it accepted.',
      'Milestone 1: the revisions included are a whole number from 0 to 10.', 'Milestone 1: say within how many days a delivery is reviewed: 1 to 60.',
      'Milestone 1: say within how many days of acceptance it is paid: 1 to 90.',
    ]);
    expect(milestonesOf({ milestones: [milestone(), { title: 'Two', feeMinor: '5' }] })).toHaveLength(2);
    expect(milestoneTotal([milestone(), milestone({ feeMinor: 1_000_000 })])).toBe(5_000_000);
  });

  it('shows each fee, how it is accepted, the revisions and the payment, then the total', () => {
    const lines = milestoneLines([milestone(), milestone({ title: 'Videos', feeMinor: 1_500_000, revisions: 0, acceptance: 'Ten videos are published.' })], 'INR');
    expect(lines).toEqual([
      { label: '1. Syllabus', text: '₹40,000. Accepted when: The head coach signs it off. 2 revisions included. Reviewed within 7 days of delivery; paid within 15 days of acceptance.' },
      { label: '2. Videos', text: '₹15,000. Accepted when: Ten videos are published. No revisions included. Reviewed within 7 days of delivery; paid within 15 days of acceptance.' },
      { label: 'All milestones', text: '₹55,000 for the engagement. Each milestone is paid on its own once accepted, and is never taken back.' },
    ]);
    // Fees are shown as the contract pays them, never rounded.
    const thirds = milestoneLines([milestone({ feeMinor: 33_333 }), milestone({ title: 'Two', feeMinor: 33_333 }), milestone({ title: 'Three', feeMinor: 33_333 })], 'INR');
    expect(thirds.map((l) => l.text.slice(0, 7))).toEqual(['₹333.33', '₹333.33', '₹333.33', '₹999.99']);
  });
});

describe('settling a task', () => {
  it('credits full delivery, on time and to the standard, in full', () => {
    expect(taskCredit(out(), R)).toMatchObject({ creditBp: 10_000, needs: [], shortfall: false });
  });

  it('pays nothing for nothing delivered, when that was within the person\'s control', () => {
    const c = taskCredit(out({ deliveredPercent: 0, deliveredOn: null, quality: null, controllable: true }), R);
    expect(c).toMatchObject({ creditBp: 0, needs: [] });
    expect(c.why).toBe('Earns 0% of its share: nothing was delivered.');
  });

  it('never penalises a shortfall outside the person\'s control', () => {
    expect(taskCredit(out({ deliveredPercent: 0, deliveredOn: null, quality: null, controllable: false }), R).creditBp).toBe(10_000);
    expect(taskCredit(out({ deliveredOn: '2027-02-10', controllable: false }), R).creditBp).toBe(10_000);
  });

  it('moves the deadline by the days a blocker lasted, so a blocked delivery is on time', () => {
    const c = taskCredit(out({ deliveredOn: '2027-02-03', blockedDays: 3 }), R);
    expect(c).toMatchObject({ creditBp: 10_000, shortfall: false, daysLate: 0 });
    expect(c.why).toBe('Delivered in full, to the standard, by the deadline moved 3 days for blockers.');
    expect(taskCredit(out({ deliveredOn: '2027-02-04', blockedDays: 3, controllable: true }), R)).toMatchObject({ creditBp: 8_000, daysLate: 1 });
  });

  it('applies partial credit, quality and lateness as the rules say', () => {
    expect(taskCredit(out({ deliveredPercent: 60, controllable: true }), R).creditBp).toBe(6_000);
    expect(taskCredit(out({ deliveredPercent: 60, credit: 'none', controllable: true }), R).creditBp).toBe(0);
    expect(taskCredit(out({ quality: 'partly', controllable: true }), R).creditBp).toBe(5_000);
    expect(taskCredit(out({ quality: 'fails', controllable: true }), R).creditBp).toBe(0);
    const c = taskCredit(out({ deliveredPercent: 60, quality: 'partly', deliveredOn: '2027-02-02', controllable: true }), R);
    expect(c.creditBp).toBe(2_400);
    expect(c.why).toBe('Earns 24% of its share: 60% delivered; quality partly meets the standard, keeping 50%; 2 days late, keeping 80%.');
  });

  it('says what the reviewer must record first', () => {
    expect(taskCredit(out({ deliveredPercent: null }), R).needs).toEqual(['Record how much of it was delivered, from 0 to 100 per cent.']);
    expect(taskCredit(out({ deliveredOn: null, quality: null }), R).needs).toEqual(['Record the day it was delivered.', 'Grade its quality.']);
    expect(taskCredit(out({ deliveredPercent: 50 }), R).needs).toEqual(["Say whether the shortfall was within the person's control."]);
  });
});

describe('settling a plan', () => {
  it('shares the variable pay by weight and credit, never above the maximum', () => {
    const s1 = settle(500_000, [
      out({ weight: 60, deliveredPercent: 50, controllable: true }),
      out({ weight: 40, credit: 'none', deliveredPercent: 0, deliveredOn: null, quality: null, controllable: false }),
    ], R);
    expect(s1).toMatchObject({ ready: true, earnedMinor: 150_000 + 200_000 });
    expect(settle(500_000, [out({ weight: 100, deliveredPercent: 0, deliveredOn: null, quality: null, controllable: true })], R).earnedMinor).toBe(0);
    // Full delivery pays exactly the maximum: the paise left by rounding down go to the largest remainders.
    const odd = settle(100_001, [out({ weight: 33 }), out({ weight: 33 }), out({ weight: 34 })], R);
    expect(odd.earnedMinor).toBe(100_001);
    expect(odd.lines.map((l) => l.earnedMinor)).toEqual([33_000, 33_000, 34_001]);
    expect(odd.lines[0]).not.toHaveProperty('exact');
    const part = settle(100_000, [out({ weight: 50, deliveredPercent: 33, controllable: true }), out({ weight: 50, deliveredPercent: 33, controllable: true })], R);
    expect(part.earnedMinor).toBe(33_000);
    expect(part.lines.map((l) => l.earnedMinor)).toEqual([16_500, 16_500]);
    expect(taskEarned(9_000_000_000_000, 100, 10_000)).toBe(9_000_000_000_000);
    expect(taskEarned(1_000, 50, 20_000)).toBe(500);
  });

  it('is not ready while a task lacks its outcome', () => {
    const s1 = settle(500_000, [out({ weight: 50 }), out({ weight: 50, deliveredPercent: null })], R);
    expect(s1.ready).toBe(false);
    expect(s1.needs).toEqual(['Task 2: Record how much of it was delivered, from 0 to 100 per cent.']);
  });
});

describe('dates and money', () => {
  it('counts days and checks dates', () => {
    expect(addDays('2027-01-30', 3)).toBe('2027-02-02');
    expect(daysBetween('2027-01-30', '2027-02-02')).toBe(3);
    expect(isDate('2027-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2027-1-5')).toBe(false);
    expect(exactMoney(150_050, 'INR')).toBe('₹1,500.50');
    expect(exactMoney(150_000, 'INR')).toBe('₹1,500');
  });

  it('counts a pay period from a plan\'s first day, and shares a shorter plan\'s ceiling by its days', () => {
    expect(addMonths('2027-01-15', 1)).toBe('2027-02-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(payPeriodFrom('2027-06-01', 'month')).toEqual({ lastDay: '2027-06-30', days: 30 });
    expect(payPeriodFrom('2027-06-16', 'month')).toEqual({ lastDay: '2027-07-15', days: 30 });
    expect(payPeriodFrom('2027-03-15', 'year')).toEqual({ lastDay: '2028-03-14', days: 366 });
    expect(planCeiling(600_000, 30, 30)).toBe(600_000);
    expect(planCeiling(600_000, 15, 30)).toBe(300_000);
    expect(planCeiling(100, 1, 3)).toBe(33);
    expect(planCeiling(9_000_000_000_000, 1, 365)).toBe(24_657_534_246);
  });
});
