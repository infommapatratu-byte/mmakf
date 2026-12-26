// The hiring rules every post is held to — pure, so the desk, the careers
// pages, the apply form, the migrations' tests and the publication gate all
// read the same sentences and the same numbers.
//
// Owner's specification of 25 December 2026 (Hiring.md), with the owner's
// decisions on it (docs/hiring/CHECKLIST.md, H-1 to H-4):
//
//   LEVELS are structured, never read from a title. An Assistant post has no
//   experience minimum (18 months is preferred, not required); Associate and
//   every level above it needs at least 24 months of verified, relevant
//   experience, plus the post's own approved criteria (licences, grades,
//   qualifications), which are kept. Paid or unpaid internships, projects,
//   research, freelance work, a business of one's own and other evidenced
//   involvement all count. Direct entry at any level is allowed.
//
//   INTERNSHIPS last 3 to 6 months at exactly 40 hours a week, training
//   included. No experience requirement, no fee or deposit, no promise of a
//   job. Mentorship, learning goals, reviews, a completion record, the right to
//   withdraw and a way to raise a grievance are part of every one. Unpaid only
//   where that is lawful and the internship is genuinely a learning post: in
//   India no statute bars an unpaid, learning-focused internship, but one that
//   does a paid post's regular work can bring the intern within the Code on
//   Wages, 2019. Outside India the law differs country by country, so an
//   unpaid internship abroad is held until that country's position is
//   confirmed. Incompatible terms are held for revision, never published.
//
//   PUBLICATION needs four confirmations by an approver: the work is real and
//   described (responsibilities, acceptance criteria, schedule), a named person
//   supervises it, the budget for it exists, and it complies with these rules.
//   Posts that were already live before the gate keep taking applications
//   (H-2); the desk lists what each still needs.
//
//   SEATS: total = the approved headcount; joined = people who started;
//   reserved = offers waiting for an answer, and accepted offers whose holder
//   has not started yet; available = the rest. With 8 seats and 3 joined, 5
//   remain to fill. Time, application volume, shortlists and offers alone
//   never close a post: it recruits until its headcount joins, or an
//   authorised person closes it with a reason.
//
//   PAY TERMS are said before anyone applies: a post paid by milestone sets
//   out its milestones, and a post with variable pay sets out how it is earned
//   (src/lib/hiring/terms.ts). Both are part of the budget check.

import { milestonesOf, milestoneProblems, milestoneTotal, rulesOf, rulesProblems, variableMaxOf } from './terms';

// ─── Levels ─────────────────────────────────────────────────────────────────

/** The ladder, intern to C-suite, then the two engagements that sit beside it. */
export const LEVEL_ORDER = [
  'internship', 'assistant', 'associate', 'executive', 'specialist', 'team_lead',
  'manager', 'director', 'vp', 'c_suite', 'consultant', 'volunteer',
] as const;
export type LevelKey = (typeof LEVEL_ORDER)[number];

/** Months of relevant experience a level requires: the federation's floor, whatever a post says. */
export const EXPERIENCE_FLOOR_MONTHS: Record<LevelKey, number> = {
  internship: 0, assistant: 0, volunteer: 0,
  associate: 24, executive: 24, specialist: 24, team_lead: 24, manager: 24,
  director: 24, vp: 24, c_suite: 24, consultant: 24,
};

/** Preferred but not required. */
export const PREFERRED_MONTHS: Partial<Record<LevelKey, number>> = { assistant: 18 };

export const isLevel = (v: unknown): v is LevelKey => (LEVEL_ORDER as readonly string[]).includes(String(v));

export function experienceFloorMonths(level: unknown): number {
  return isLevel(level) ? EXPERIENCE_FLOOR_MONTHS[level] : 0;
}

/** What counts as relevant experience, said once. */
export const WHAT_COUNTS = 'Paid or unpaid internships, projects, research, freelance work, a business of your own and other involvement you can evidence all count. Overlapping periods are counted once.';

/** The experience rule for a level, in one sentence for the public. */
export function experienceRuleText(level: unknown): string {
  if (level === 'internship' || level === 'volunteer') return 'No experience needed.';
  // 'entry' is the older name of Assistant (H-3); a post may still carry it.
  if (level === 'assistant' || level === 'entry') return `No minimum: ${PREFERRED_MONTHS.assistant} months of relevant experience is preferred, not required.`;
  const floor = experienceFloorMonths(level);
  // A level the ladder does not know has no rule to state: say nothing rather than "at least 0 months".
  return floor ? `At least ${floor} months of relevant experience, verified. ${WHAT_COUNTS}` : '';
}

/** The level a legacy "entry" post becomes (owner's decision H-3): Assistant unless it already asks for two years. */
export function levelForLegacyEntry(minExperienceYears: number | null | undefined): LevelKey {
  return Number(minExperienceYears ?? 0) >= 2 ? 'associate' : 'assistant';
}

// ─── Internship policy ──────────────────────────────────────────────────────

export const INTERNSHIP = {
  minMonths: 3,
  maxMonths: 6,
  hoursPerWeek: 40,
} as const;

/** The terms every internship carries, shown on its page and in its offer. */
export const INTERNSHIP_TERMS: ReadonlyArray<{ key: string; label: string; text: string }> = [
  { key: 'length', label: 'Length', text: `${INTERNSHIP.minMonths} to ${INTERNSHIP.maxMonths} months, agreed in your offer.` },
  { key: 'hours', label: 'Hours', text: `${INTERNSHIP.hoursPerWeek} hours a week, training included, in weekly slots you propose when you apply and agree with your supervisor.` },
  { key: 'experience', label: 'Experience', text: 'None needed.' },
  { key: 'mentorship', label: 'Mentorship', text: 'A named supervisor guides your work and meets you every week.' },
  { key: 'learning', label: 'Learning goals', text: 'Written into a learning plan in your first week, with your supervisor.' },
  { key: 'reviews', label: 'Reviews', text: 'Halfway through and at the end, in writing, against your learning goals.' },
  { key: 'completion', label: 'Completion record', text: 'When you finish: your dates, hours, the work you did and what you learned, signed by your supervisor.' },
  { key: 'withdrawal', label: 'Withdrawing', text: 'You can leave at any time by telling your supervisor or HR. Nothing is charged and nothing is held back.' },
  { key: 'grievance', label: 'Raising a concern', text: 'Go to HR, or to your supervisor’s manager if it is about your supervisor. You get an answer in writing, and nobody is penalised for raising a concern.' },
  { key: 'fees', label: 'Fees', text: 'None. Nobody at MMAKF will ask you for an application fee, a deposit or any other payment.' },
  { key: 'job', label: 'Afterwards', text: 'An internship does not promise a job. A later move to a post goes through HR, and your completion record goes with you.' },
];

export const UNPAID_NOTICE = 'Unpaid internship: there is no stipend. It is a learning post with a supervisor, training and a completion record — not a substitute for a paid job.';
/** A volunteer post that is unpaid is not an internship, and is never called one. */
export const UNPAID_VOLUNTEER_NOTICE = 'Unpaid: this is voluntary work, with no pay or stipend.';
export const unpaidNotice = (level: string | null | undefined) => (level === 'internship' ? UNPAID_NOTICE : UNPAID_VOLUNTEER_NOTICE);

/**
 * What an applicant confirms, one box each, never ticked for them. Each has a
 * version: a change of wording is a new version, so what a person agreed to
 * can always be read back exactly.
 */
export const ACKNOWLEDGEMENTS = {
  unpaid: { version: 'unpaid-2026-12-25', text: 'I understand this internship is unpaid: there is no stipend.' },
  unpaid_volunteer: { version: 'unpaid-volunteer-2026-12-25', text: 'I understand this post is voluntary and unpaid: there is no pay or stipend.' },
} as const;
export type AcknowledgementKey = keyof typeof ACKNOWLEDGEMENTS;

/** What is kept when a box is ticked: its version and the moment, nothing else. */
export function acknowledgement(key: AcknowledgementKey, at: Date = new Date()): string {
  return `${ACKNOWLEDGEMENTS[key].version} at ${at.toISOString()}`;
}

export interface PolicyProblem { code: string; text: string }

/** The fields the rules read. Every one is optional, so a partial row can be checked. */
export interface PostTerms {
  level?: string | null;
  employmentType?: string | null;
  payKind?: string | null;
  country?: string | null;
  title?: string | null;
  description?: string | null;
  responsibilities?: string | null;
  qualifications?: string | null;
  experience?: string | null;
  skills?: string | null;
  minExperienceYears?: number | null;
  durationMinMonths?: number | null;
  durationMaxMonths?: number | null;
  hoursPerWeek?: number | null;
  trainingHoursPerWeek?: number | null;
  learningGoals?: string | null;
  schedule?: string | null;
  acceptanceCriteria?: string | null;
  supervisorName?: string | null;
  supervisorUserId?: number | null;
  salaryStatus?: string | null;
  salaryMinMinor?: number | null;
  salaryMaxMinor?: number | null;
  salaryPeriod?: string | null;
  minAge?: number | null;
  departmentCode?: string | null;
  /** The pay parts, incentive rules and milestones (vacancies.pay_components; src/lib/hiring/terms.ts). */
  payComponents?: unknown;
}

const FEE_WORDS = /\b(?:application|registration|processing|training|joining|security|placement)\s+(?:fees?|charges?|deposits?)\b|\b(?:refundable|security)\s+deposit\b|\bdeposit\s+of\b|\bpay\s+(?:a|the|us|mmakf)\s+(?:fee|deposit|amount)\b/i;
const GUARANTEE_WORDS = /\b(?:guarantee[ds]?|assured|promised?)\s+(?:a\s+|of\s+)?(?:job|employment|placement|offer|position|post)\b|\b(?:job|placement)\s+guarantee\b|\b100\s*%\s+placement\b/i;
const NO_EXPERIENCE = /\bno\s+(?:prior\s+)?experience\b|\bnone\s+(?:needed|required)\b|^\s*$/i;

const inIndia = (country: unknown) => !country || String(country).trim().toLowerCase() === 'india';

/** Text of a post a reader takes as its terms: where a fee, deposit or job promise would hide. */
function termsText(v: PostTerms): string {
  return [v.title, v.description, v.responsibilities, v.qualifications, v.experience, v.skills, v.schedule, v.learningGoals].filter(Boolean).join('\n');
}

/**
 * What stops an internship being published under the policy. Empty means it
 * complies. Unknown values (null) that the policy fixes are problems too:
 * "hours not set" is not "40 hours".
 */
export function internshipProblems(v: PostTerms): PolicyProblem[] {
  if (v.level !== 'internship') return [];
  const out: PolicyProblem[] = [];
  if (v.employmentType && !['intern', 'apprentice'].includes(v.employmentType)) {
    out.push({ code: 'type', text: 'An internship is engaged as an internship, not as a job.' });
  }
  const lo = v.durationMinMonths;
  const hi = v.durationMaxMonths;
  if (lo == null || hi == null) out.push({ code: 'duration', text: `Set the length: between ${INTERNSHIP.minMonths} and ${INTERNSHIP.maxMonths} months.` });
  else if (lo < INTERNSHIP.minMonths || hi > INTERNSHIP.maxMonths || lo > hi) out.push({ code: 'duration', text: `The length must be between ${INTERNSHIP.minMonths} and ${INTERNSHIP.maxMonths} months (it says ${lo} to ${hi}).` });
  if (v.hoursPerWeek == null) out.push({ code: 'hours', text: `Set the hours: exactly ${INTERNSHIP.hoursPerWeek} a week, training included.` });
  else if (Number(v.hoursPerWeek) !== INTERNSHIP.hoursPerWeek) out.push({ code: 'hours', text: `An internship is exactly ${INTERNSHIP.hoursPerWeek} hours a week, training included (it says ${v.hoursPerWeek}).` });
  if (v.trainingHoursPerWeek != null && (v.trainingHoursPerWeek < 0 || v.trainingHoursPerWeek >= INTERNSHIP.hoursPerWeek)) {
    out.push({ code: 'training', text: `Training is part of the ${INTERNSHIP.hoursPerWeek} hours: from 0 to ${INTERNSHIP.hoursPerWeek - 1} of them.` });
  }
  if (Number(v.minExperienceYears ?? 0) > 0 || !NO_EXPERIENCE.test(String(v.experience ?? ''))) {
    out.push({ code: 'experience', text: 'An internship cannot ask for experience. Say "No experience needed."' });
  }
  const text = termsText(v);
  if (FEE_WORDS.test(text)) out.push({ code: 'fees', text: 'The post mentions a fee, charge or deposit. Interns are never asked to pay anything: remove it.' });
  if (GUARANTEE_WORDS.test(text)) out.push({ code: 'guarantee', text: 'The post promises a job or placement. An internship never guarantees employment: remove the promise.' });
  if (v.minAge != null && v.minAge < 16) out.push({ code: 'age', text: 'Nobody under 16 can be an intern.' });
  if (v.payKind === 'unpaid') {
    if (!String(v.learningGoals ?? '').trim()) out.push({ code: 'learning_goals', text: 'An unpaid internship must be a learning post: write its learning goals.' });
    if (!inIndia(v.country)) out.push({ code: 'unpaid_abroad', text: 'Unpaid internships outside India are held until that country’s law is confirmed to allow one. Pay a stipend, or record the legal confirmation.' });
  }
  return out;
}

/** The experience a post states must not fall below its level's floor. */
export function experienceFloorProblems(v: PostTerms): PolicyProblem[] {
  const floor = experienceFloorMonths(v.level);
  if (!floor) return [];
  const statedMonths = Number(v.minExperienceYears ?? 0) * 12;
  if (statedMonths >= floor) return [];
  return [{ code: 'experience_floor', text: `This level needs at least ${floor} months of relevant experience; the post asks for ${statedMonths ? `${statedMonths} months` : 'none'}. Raise the minimum to ${floor / 12} years.` }];
}

/** Every rule a post must meet before it can be published, in one list. */
export function complianceProblems(v: PostTerms): PolicyProblem[] {
  const out = [...internshipProblems(v), ...experienceFloorProblems(v)];
  if (v.payKind && !['paid', 'unpaid', 'milestone'].includes(v.payKind)) out.push({ code: 'pay_kind', text: 'Say whether the post is paid, unpaid or paid by milestone.' });
  if (v.payKind === 'unpaid' && v.level !== 'internship' && v.level !== 'volunteer') {
    out.push({ code: 'unpaid_job', text: 'Only an internship or a volunteer post can be unpaid. A job is paid.' });
  }
  return out;
}

// ─── Readiness to publish ───────────────────────────────────────────────────

export const READINESS_ASPECTS = ['work', 'supervision', 'budget', 'compliance'] as const;
export type Aspect = (typeof READINESS_ASPECTS)[number];
export const ASPECT_LABEL: Record<Aspect, string> = {
  work: 'The work',
  supervision: 'Supervision',
  budget: 'Budget',
  compliance: 'Compliance',
};
/** What a confirmation of each aspect says the approver has checked. */
export const ASPECT_MEANS: Record<Aspect, string> = {
  work: 'The work exists and is described: responsibilities, how good work is judged, and the weekly schedule.',
  supervision: 'A named person will supervise whoever takes this post, from their first day.',
  budget: 'The pay or stipend is approved and budgeted; for an unpaid post, the supervision time and any expenses are.',
  compliance: 'The post meets the hiring rules: level, experience floor, internship terms, age and pay.',
};

export interface AspectState { aspect: Aspect; label: string; confirmed: boolean; needs: string[] }

/** What a post still needs before it can be published, aspect by aspect. */
export function readiness(v: PostTerms, confirmed: Iterable<string>): { ready: boolean; aspects: AspectState[]; needs: string[] } {
  const done = new Set(confirmed);
  const blank = (x: unknown) => !String(x ?? '').trim();
  const needs: Record<Aspect, string[]> = { work: [], supervision: [], budget: [], compliance: [] };
  if (blank(v.responsibilities)) needs.work.push('Write the responsibilities.');
  if (blank(v.acceptanceCriteria)) needs.work.push('Say how good work is judged (acceptance criteria).');
  if (blank(v.schedule) && v.hoursPerWeek == null) needs.work.push('Give the weekly schedule or hours.');
  if (v.level === 'internship' && blank(v.learningGoals)) needs.work.push('Write the learning goals.');
  if (blank(v.supervisorName) && !v.supervisorUserId) needs.supervision.push('Name the supervisor.');
  if (v.payKind === 'milestone') {
    // An independent contract discloses each milestone's fee, acceptance, revisions and payment; its pay is their total.
    const ms = milestonesOf(v.payComponents);
    if (!ms.length || milestoneProblems(ms).length) needs.budget.push('Set out the milestones: each one\'s fee, what makes it accepted, the revisions included and when it is paid.');
    else if (Number(v.salaryMinMinor ?? v.salaryMaxMinor ?? -1) !== milestoneTotal(ms) || Number(v.salaryMaxMinor ?? v.salaryMinMinor ?? -1) !== milestoneTotal(ms)
      || (v.salaryPeriod !== undefined && v.salaryPeriod !== 'engagement')) needs.budget.push('The pay is not the milestones\' total: save the milestones again.');
    else if (v.salaryStatus !== 'approved') needs.budget.push('Approve the pay.');
  } else if (v.payKind !== 'unpaid') {
    if (v.salaryMinMinor == null && v.salaryMaxMinor == null) needs.budget.push('Enter the pay.');
    else if (v.salaryStatus !== 'approved') needs.budget.push('Approve the pay.');
    // Variable pay is earned under rules fixed before anyone applies.
    const rules = rulesOf(v.payComponents);
    if (variableMaxOf(v.payComponents) && (!rules || rulesProblems(rules).length)) needs.budget.push('Set out how the variable pay is earned: the tasks and their weights, evidence, deadlines, reviewer, partial credit, quality and payout rules.');
  }
  for (const p of complianceProblems(v)) needs.compliance.push(p.text);
  const aspects = READINESS_ASPECTS.map((aspect) => {
    if (!done.has(aspect)) needs[aspect].push(`${ASPECT_LABEL[aspect]}: confirm it.`);
    return { aspect, label: ASPECT_LABEL[aspect], confirmed: done.has(aspect), needs: needs[aspect] };
  });
  const all = aspects.flatMap((a) => a.needs);
  return { ready: all.length === 0, aspects, needs: all };
}

// ─── Seats ──────────────────────────────────────────────────────────────────

export interface Seats { total: number; joined: number; reserved: number; available: number; toFill: number }

/** Seat arithmetic. Never negative; never more joined or reserved than there are seats to show. */
export function seatSummary(openings: number | null | undefined, joined = 0, reserved = 0): Seats {
  const total = Math.max(0, Math.trunc(Number(openings ?? 0)));
  const j = Math.max(0, Math.trunc(joined));
  const r = Math.max(0, Math.trunc(reserved));
  return { total, joined: j, reserved: r, available: Math.max(0, total - j - r), toFill: Math.max(0, total - j) };
}

/** "8 seats · 3 joined · 2 reserved · 3 available" — only the parts that are not zero, total always. */
export function seatLine(s: Seats): string {
  const n = (x: number) => x.toLocaleString('en-IN');
  const parts = [`${n(s.total)} ${s.total === 1 ? 'seat' : 'seats'}`];
  if (s.joined) parts.push(`${n(s.joined)} joined`);
  if (s.reserved) parts.push(`${n(s.reserved)} reserved by ${s.reserved === 1 ? 'an offer' : 'offers'}`);
  parts.push(`${n(s.available)} available`);
  return parts.join(' · ');
}

// ─── Where a post stands ────────────────────────────────────────────────────

export type RecruitingState =
  | 'draft' | 'awaiting_approval' | 'approved' | 'recruiting' | 'fully_reserved'
  | 'paused' | 'held' | 'filled' | 'closed' | 'cancelled';

export const RECRUITING_LABEL: Record<RecruitingState, string> = {
  draft: 'Draft',
  awaiting_approval: 'Awaiting approval',
  approved: 'Approved, not published',
  recruiting: 'Recruiting',
  fully_reserved: 'Every seat reserved: waitlist',
  paused: 'Paused',
  held: 'On compliance hold',
  filled: 'Filled: every seat joined',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

export function recruitingState(
  v: { status: string; published?: boolean | null; pausedAt?: unknown; holdReason?: string | null },
  seats?: Seats | null,
): RecruitingState {
  switch (v.status) {
    case 'draft': return 'draft';
    case 'submitted': case 'under_review': return 'awaiting_approval';
    case 'filled': return 'filled';
    case 'closed': return 'closed';
    case 'withdrawn': return 'cancelled';
    default: break;
  }
  if (v.holdReason) return 'held';
  if (v.pausedAt) return 'paused';
  if (!v.published) return 'approved';
  if (seats && seats.total > 0 && seats.available === 0 && seats.toFill > 0) return 'fully_reserved';
  return 'recruiting';
}

/** Whether a post is in active distribution: the careers list, the sitemap, job markup and feeds. */
export function isDistributed(v: { status: string; published?: boolean | null; pausedAt?: unknown; holdReason?: string | null }): boolean {
  return v.status === 'open' && !!v.published && !v.pausedAt && !v.holdReason;
}

// ─── Pay, as a reader needs it ──────────────────────────────────────────────

export const PAY_KIND_LABEL: Record<string, string> = {
  paid: 'Paid',
  unpaid: 'Unpaid',
  milestone: 'Paid by milestone',
};
