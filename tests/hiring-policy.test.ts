// The hiring rules (src/lib/hiring/policy.ts) and the role map
// (src/data/hiring/role-map.ts), pinned without a database.
//
// Owner's specification of 25 December 2026 (Hiring.md) and decisions H-1 to
// H-4 (docs/hiring/CHECKLIST.md):
//   · Assistant: no experience minimum, 18 months preferred. Associate and
//     every level above: at least 24 months.
//   · An internship: 3 to 6 months, exactly 40 hours a week with training
//     inside them, no experience, no fee, no promise of a job; unpaid only in
//     India and only as a learning post with learning goals.
//   · Publication needs the work, a named supervisor, the budget and
//     compliance confirmed; seats are total, joined, reserved and available.
//   · Every department mapped, no duplicate roles, one 8-seat listing per
//     MMAKF specialisation that takes interns.

import { describe, it, expect } from 'vitest';
import {
  LEVEL_ORDER, EXPERIENCE_FLOOR_MONTHS, experienceFloorMonths, experienceRuleText, levelForLegacyEntry,
  INTERNSHIP, INTERNSHIP_TERMS, internshipProblems, experienceFloorProblems, complianceProblems,
  readiness, READINESS_ASPECTS, seatSummary, seatLine, recruitingState, isDistributed,
  ACKNOWLEDGEMENTS, acknowledgement, type PostTerms,
} from '../src/lib/hiring/policy';
import {
  DEPARTMENT_MAP, allRoles, internshipSpecialisations, SEATS_PER_INTERNSHIP, LEGACY_INTERN_TITLES, coverageGaps,
} from '../src/data/hiring/role-map';
import { LEVELS, levelKey, levelLabel } from '../src/db/recruitment';

/** An internship that meets every rule; each test breaks one thing. */
const intern = (over: Partial<PostTerms> = {}): PostTerms => ({
  level: 'internship', employmentType: 'intern', payKind: 'unpaid', country: 'India', title: 'Accounts Payable Intern',
  description: 'Learn accounts payable on real work.', responsibilities: 'Check invoices against approved bills.',
  qualifications: 'None required: the internship teaches the work.', experience: 'No experience needed.',
  minExperienceYears: 0, durationMinMonths: 3, durationMaxMonths: 6, hoursPerWeek: 40, trainingHoursPerWeek: 8,
  learningGoals: 'Learn: the three-way match.', schedule: '40 hours a week, in slots agreed with the supervisor.',
  acceptanceCriteria: 'Reviewed halfway and at the end.', supervisorName: 'A. Supervisor', minAge: 18, ...over,
});
const codes = (p: Array<{ code: string }>) => p.map((x) => x.code);

describe('levels and the experience floor', () => {
  it('runs intern to C-suite, and the catalogue offers the same ladder, Assistant in place of entry', () => {
    expect(LEVEL_ORDER.slice(0, 3)).toEqual(['internship', 'assistant', 'associate']);
    expect(Object.keys(LEVELS)).not.toContain('entry');
    for (const k of Object.keys(LEVELS)) expect(LEVEL_ORDER as readonly string[]).toContain(k);
    // An older post saying "entry" reads as Assistant everywhere (H-3).
    expect(levelKey('entry')).toBe('assistant');
    expect(levelLabel('entry')).toBe(levelLabel('assistant'));
  });

  it('asks nothing of an intern or an Assistant and 24 months of everyone from Associate up', () => {
    expect(EXPERIENCE_FLOOR_MONTHS.internship).toBe(0);
    expect(EXPERIENCE_FLOOR_MONTHS.assistant).toBe(0);
    for (const l of ['associate', 'executive', 'specialist', 'team_lead', 'manager', 'director', 'vp', 'c_suite', 'consultant'] as const) {
      expect(experienceFloorMonths(l)).toBe(24);
    }
    expect(experienceFloorMonths('not-a-level')).toBe(0);
  });

  it('states each rule in one sentence, and nothing for a level it does not know', () => {
    expect(experienceRuleText('internship')).toBe('No experience needed.');
    expect(experienceRuleText('assistant')).toMatch(/^No minimum: 18 months .* preferred, not required\.$/);
    expect(experienceRuleText('entry')).toBe(experienceRuleText('assistant'));
    expect(experienceRuleText('manager')).toMatch(/^At least 24 months of relevant experience, verified\. Paid or unpaid internships/);
    expect(experienceRuleText('nonsense')).toBe('');
    expect(experienceRuleText('manager')).not.toMatch(/\b0 months/);
  });

  it('makes an older entry post an Assistant unless it already asks for two years', () => {
    expect(levelForLegacyEntry(0)).toBe('assistant');
    expect(levelForLegacyEntry(null)).toBe('assistant');
    expect(levelForLegacyEntry(1)).toBe('assistant');
    expect(levelForLegacyEntry(2)).toBe('associate');
  });

  it('refuses a post below its level floor and accepts one at it', () => {
    expect(codes(experienceFloorProblems({ level: 'associate', minExperienceYears: 1 }))).toEqual(['experience_floor']);
    expect(experienceFloorProblems({ level: 'associate', minExperienceYears: 1 })[0].text).toMatch(/at least 24 months.*asks for 12 months.*2 years/);
    expect(experienceFloorProblems({ level: 'manager', minExperienceYears: 2 })).toEqual([]);
    expect(experienceFloorProblems({ level: 'assistant', minExperienceYears: 0 })).toEqual([]);
  });
});

describe('internship terms', () => {
  it('accepts an internship that meets every rule', () => {
    expect(internshipProblems(intern())).toEqual([]);
    expect(complianceProblems(intern())).toEqual([]);
  });

  it('holds 3 to 6 months, exactly 40 hours, training inside them', () => {
    expect(codes(internshipProblems(intern({ durationMinMonths: 2 })))).toEqual(['duration']);
    expect(codes(internshipProblems(intern({ durationMaxMonths: 7 })))).toEqual(['duration']);
    expect(codes(internshipProblems(intern({ durationMinMonths: null })))).toEqual(['duration']);
    expect(codes(internshipProblems(intern({ hoursPerWeek: 35 })))).toEqual(['hours']);
    expect(codes(internshipProblems(intern({ hoursPerWeek: null })))).toEqual(['hours']);
    expect(codes(internshipProblems(intern({ trainingHoursPerWeek: 40 })))).toEqual(['training']);
    expect(INTERNSHIP).toEqual({ minMonths: 3, maxMonths: 6, hoursPerWeek: 40 });
  });

  it('asks no experience, takes no fee or deposit and promises no job', () => {
    expect(codes(internshipProblems(intern({ minExperienceYears: 1 })))).toEqual(['experience']);
    expect(codes(internshipProblems(intern({ experience: 'One year in an accounts office.' })))).toEqual(['experience']);
    expect(internshipProblems(intern({ experience: 'None required: the internship teaches the work.' }))).toEqual([]);
    expect(codes(internshipProblems(intern({ description: 'A registration fee of 500 applies.' })))).toEqual(['fees']);
    expect(codes(internshipProblems(intern({ description: 'A refundable deposit is taken at joining.' })))).toEqual(['fees']);
    expect(codes(internshipProblems(intern({ description: 'Guaranteed job at the end.' })))).toEqual(['guarantee']);
    expect(codes(internshipProblems(intern({ description: '100% placement for every intern.' })))).toEqual(['guarantee']);
    // Saying there is no fee is not a fee.
    expect(internshipProblems(intern({ description: 'Nobody at MMAKF will ask you for any payment.' }))).toEqual([]);
  });

  it('is engaged as an internship, never under 16', () => {
    expect(codes(internshipProblems(intern({ employmentType: 'contract' })))).toEqual(['type']);
    expect(codes(internshipProblems(intern({ minAge: 15 })))).toEqual(['age']);
  });

  it('is unpaid only as a learning post and only in India', () => {
    expect(codes(internshipProblems(intern({ learningGoals: '' })))).toEqual(['learning_goals']);
    expect(codes(internshipProblems(intern({ country: 'Nepal' })))).toEqual(['unpaid_abroad']);
    // Paid abroad is a matter for that country's law, not held by this rule.
    expect(internshipProblems(intern({ country: 'Nepal', payKind: 'paid' }))).toEqual([]);
  });

  it('lets only an internship or a volunteer post be unpaid', () => {
    expect(codes(complianceProblems({ level: 'executive', payKind: 'unpaid', minExperienceYears: 2 }))).toEqual(['unpaid_job']);
    expect(complianceProblems({ level: 'volunteer', payKind: 'unpaid' })).toEqual([]);
    expect(codes(complianceProblems({ level: 'executive', payKind: 'barter', minExperienceYears: 2 }))).toEqual(['pay_kind']);
  });

  it('carries mentorship, learning goals, reviews, a completion record, withdrawal and a grievance route', () => {
    const keys = INTERNSHIP_TERMS.map((t) => t.key);
    for (const k of ['length', 'hours', 'experience', 'mentorship', 'learning', 'reviews', 'completion', 'withdrawal', 'grievance', 'fees', 'job']) {
      expect(keys).toContain(k);
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(INTERNSHIP_TERMS.find((t) => t.key === 'job')!.text).toMatch(/does not promise a job/);
  });
});

describe('the publication gate', () => {
  const all = [...READINESS_ASPECTS];

  it('is ready only when the facts are there and all four checks are confirmed', () => {
    expect(readiness(intern(), all)).toMatchObject({ ready: true, needs: [] });
    const none = readiness(intern(), []);
    expect(none.ready).toBe(false);
    expect(none.needs).toEqual(['The work: confirm it.', 'Supervision: confirm it.', 'Budget: confirm it.', 'Compliance: confirm it.']);
  });

  it('names what is missing, aspect by aspect', () => {
    const r = readiness(intern({ supervisorName: '', acceptanceCriteria: null, schedule: null, hoursPerWeek: null, learningGoals: '' }), all);
    const by = Object.fromEntries(r.aspects.map((a) => [a.aspect, a.needs]));
    expect(by.work).toEqual([
      'Say how good work is judged (acceptance criteria).', 'Give the weekly schedule or hours.', 'Write the learning goals.',
    ]);
    expect(by.supervision).toEqual(['Name the supervisor.']);
    // An unpaid internship needs no pay figure; its terms are what compliance checks.
    expect(by.budget).toEqual([]);
    expect(by.compliance.join(' ')).toMatch(/Set the hours/);
    expect(by.compliance.join(' ')).toMatch(/learning goals/);
  });

  it('wants a paid post\'s pay entered, then approved', () => {
    const job: PostTerms = { level: 'executive', payKind: 'paid', minExperienceYears: 2, responsibilities: 'x', acceptanceCriteria: 'y', schedule: 'z', supervisorName: 'S' };
    expect(readiness(job, all).needs).toEqual(['Enter the pay.']);
    expect(readiness({ ...job, salaryMinMinor: 2_500_000, salaryStatus: 'proposed' }, all).needs).toEqual(['Approve the pay.']);
    expect(readiness({ ...job, salaryMinMinor: 2_500_000, salaryStatus: 'approved' }, all).ready).toBe(true);
    // Paid by milestone: the milestones are set out first, and their total is the pay to approve.
    expect(readiness({ ...job, payKind: 'milestone' }, all).needs).toEqual(["Set out the milestones: each one's fee, what makes it accepted, the revisions included and when it is paid."]);
    const milestones = [{ title: 'Syllabus', feeMinor: 4_000_000, acceptance: 'The head coach signs it off', revisions: 2, reviewDays: 7, payWithinDays: 15 }];
    expect(readiness({ ...job, payKind: 'milestone', payComponents: { milestones }, salaryMinMinor: 4_000_000, salaryStatus: 'proposed' }, all).needs).toEqual(['Approve the pay.']);
    expect(readiness({ ...job, payKind: 'milestone', payComponents: { milestones }, salaryMinMinor: 4_000_000, salaryStatus: 'approved' }, all).ready).toBe(true);
    // Approved pay that is not the milestones' total, for the engagement, is not what the contract pays.
    expect(readiness({ ...job, payKind: 'milestone', payComponents: { milestones }, salaryMinMinor: 3_000_000, salaryPeriod: 'month', salaryStatus: 'approved' }, all).needs)
      .toEqual(["The pay is not the milestones' total: save the milestones again."]);
    expect(readiness({ ...job, payKind: 'milestone', payComponents: { milestones }, salaryMinMinor: 4_000_000, salaryMaxMinor: 4_000_000, salaryPeriod: 'month', salaryStatus: 'approved' }, all).needs)
      .toEqual(["The pay is not the milestones' total: save the milestones again."]);
    expect(readiness({ ...job, payKind: 'milestone', payComponents: { milestones }, salaryMinMinor: 4_000_000, salaryMaxMinor: 4_000_000, salaryPeriod: 'engagement', salaryStatus: 'approved' }, all).ready).toBe(true);
    // Variable pay needs its rules set out before anyone applies.
    const paid = { ...job, salaryMinMinor: 2_500_000, salaryStatus: 'approved', payComponents: { variableMaxMinor: 500_000, variableBasis: 'Monthly reports' } };
    expect(readiness(paid, all).needs).toEqual(['Set out how the variable pay is earned: the tasks and their weights, evidence, deadlines, reviewer, partial credit, quality and payout rules.']);
    const incentive = { tasks: [{ title: 'Report', weight: 100, evidence: 'The filed report', deadline: 'By the 5th', credit: 'none' }], reviewer: 'Head of finance', partlyPercent: 50, latePercent: 80, payout: 'With the next salary', payWithinDays: 30, appealDays: 14 };
    expect(readiness({ ...paid, payComponents: { ...paid.payComponents, incentive } }, all).ready).toBe(true);
  });
});

describe('seats', () => {
  it('counts total, joined, reserved and available, never below zero', () => {
    expect(seatSummary(8, 3, 2)).toEqual({ total: 8, joined: 3, reserved: 2, available: 3, toFill: 5 });
    expect(seatSummary(8, 3, 0).toFill).toBe(5);
    expect(seatSummary(2, 2, 1)).toMatchObject({ available: 0, toFill: 0 });
    expect(seatSummary(null)).toEqual({ total: 0, joined: 0, reserved: 0, available: 0, toFill: 0 });
    expect(seatSummary(-4, -1, -1).available).toBe(0);
  });

  it('says only the parts that are not zero, the total always', () => {
    expect(seatLine(seatSummary(8))).toBe('8 seats · 8 available');
    expect(seatLine(seatSummary(8, 3, 2))).toBe('8 seats · 3 joined · 2 reserved by offers · 3 available');
    expect(seatLine(seatSummary(1, 0, 1))).toBe('1 seat · 1 reserved by an offer · 0 available');
    expect(seatLine(seatSummary(1200))).toBe('1,200 seats · 1,200 available');
  });

  it('reads where a post stands, holds and pauses before publication', () => {
    expect(recruitingState({ status: 'draft' })).toBe('draft');
    expect(recruitingState({ status: 'submitted' })).toBe('awaiting_approval');
    expect(recruitingState({ status: 'open', published: false })).toBe('approved');
    expect(recruitingState({ status: 'open', published: true })).toBe('recruiting');
    expect(recruitingState({ status: 'open', published: true, pausedAt: new Date() })).toBe('paused');
    expect(recruitingState({ status: 'open', published: true, pausedAt: new Date(), holdReason: 'Terms' })).toBe('held');
    expect(recruitingState({ status: 'open', published: true }, seatSummary(2, 1, 1))).toBe('fully_reserved');
    expect(recruitingState({ status: 'filled' })).toBe('filled');
    expect(recruitingState({ status: 'withdrawn' })).toBe('cancelled');
  });

  it('distributes only an open, published post that is neither paused nor held', () => {
    expect(isDistributed({ status: 'open', published: true })).toBe(true);
    expect(isDistributed({ status: 'open', published: false })).toBe(false);
    expect(isDistributed({ status: 'open', published: true, pausedAt: new Date() })).toBe(false);
    expect(isDistributed({ status: 'open', published: true, holdReason: 'x' })).toBe(false);
    expect(isDistributed({ status: 'closed', published: true })).toBe(false);
  });
});

describe('acknowledgements', () => {
  it('keeps the version of the sentence ticked and the moment, nothing else', () => {
    const at = new Date('2026-12-25T10:00:00.000Z');
    expect(acknowledgement('unpaid', at)).toBe('unpaid-2026-12-25 at 2026-12-25T10:00:00.000Z');
    expect(acknowledgement('unpaid_volunteer', at)).toBe('unpaid-volunteer-2026-12-25 at 2026-12-25T10:00:00.000Z');
    expect(ACKNOWLEDGEMENTS.unpaid.text).toMatch(/internship is unpaid/);
    expect(ACKNOWLEDGEMENTS.unpaid_volunteer.text).toMatch(/voluntary and unpaid/);
  });
});

describe('the role map', () => {
  it('has no duplicate department, role code or role name', () => {
    const depts = DEPARTMENT_MAP.map((d) => d.code);
    expect(new Set(depts).size).toBe(depts.length);
    const roles = allRoles();
    expect(new Set(roles.map((r) => r.code)).size).toBe(roles.length);
    expect(new Set(roles.map((r) => r.name.toLowerCase())).size).toBe(roles.length);
    for (const r of roles) expect(r.code.startsWith(`${r.department.code}.`)).toBe(true);
  });

  it('gives every role its outcomes, skills, assessment and training, and every department its supervisor', () => {
    for (const d of DEPARTMENT_MAP) {
      expect(d.supervisor.trim(), d.code).not.toBe('');
      expect(d.owner.trim(), d.code).not.toBe('');
      for (const r of d.roles) {
        expect(r.outcomes.length, r.code).toBeGreaterThan(0);
        expect(r.skills.length, r.code).toBeGreaterThan(0);
        expect(r.assessment.trim(), r.code).not.toBe('');
        expect(r.training.trim(), r.code).not.toBe('');
        expect(r.subdomain && d.subdomains.includes(r.subdomain), `${r.code} subdomain`).toBe(true);
      }
    }
  });

  it('lists one 8-seat internship per MMAKF specialisation that takes interns, and never a licensed act', () => {
    const specs = internshipSpecialisations();
    expect(SEATS_PER_INTERNSHIP).toBe(8);
    expect(specs.length).toBe(141);
    for (const s of specs) {
      expect(s.department.org).toBe('mmakf');
      // A licence on a role that takes interns states its boundary: what only the holder does, or what comes first.
      for (const l of s.licences ?? []) expect(l, s.code).toMatch(/\b(?:only|never|does not|before)\b/i);
    }
  });

  it('maps every older internship title to a specialisation that takes interns', () => {
    const intern = new Set(internshipSpecialisations().map((s) => s.code));
    for (const [title, code] of Object.entries(LEGACY_INTERN_TITLES)) expect(intern.has(code), title).toBe(true);
  });

  it('reports its gaps, and none of them is a duplicate', () => {
    const gaps = coverageGaps();
    expect(gaps.some((g) => /^Duplicate role name/.test(g))).toBe(false);
    expect(gaps.some((g) => /collaborator .* not mapped/.test(g))).toBe(false);
    // KIN's specialisations are mapped; their listings wait for karate.net.in's own careers pages.
    expect(gaps.some((g) => /Karate India Network/.test(g))).toBe(DEPARTMENT_MAP.some((d) => d.org === 'kin'));
  });
});
