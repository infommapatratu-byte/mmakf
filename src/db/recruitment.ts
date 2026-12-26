// The recruitment catalogue: capacity for 100,000 openings across India and
// abroad, entered by HR — never invented — and approved before anyone sees it.
//
// Owner's brief, 27 November 2026: "100,000 is the system's capacity and
// recruitment target, not permission to invent vacancies. Never fabricate job
// titles, departments, opening counts, locations, salaries, reporting
// structures or hiring approvals ... Unapproved salaries must display as 'To be
// confirmed'." And: "do not cause anything which suddenly spikes the compute".
//
// Built ON the recruitment model of migration 0058 (src/db/workforce.ts):
// vacancies, job applications, interviews and offers stay the one model. This
// module adds the catalogue fields, the approval workflow, spreadsheet imports,
// configurable candidate stages, the public search, the applicant's own link
// to their application, and the dashboard.
//
// THE WORKFLOW
//   Draft → Submitted → Under review → Approved → Published → Closed / Filled /
//   Cancelled. In the table: draft, submitted, under_review, open (approved),
//   open + published, closed, filled, withdrawn (cancelled). hiring:write
//   drafts, corrects and submits; hiring:decide reviews, approves, publishes,
//   closes and approves salaries. Nothing is published by an upload. An
//   approved vacancy is changed by returning it to draft, which takes it off
//   the careers page until it is approved again.
//
// SALARY is approved separately (approveSalary). Until it is, the public sees
// "To be confirmed" — whatever figure HR typed. Changing the figure undoes the
// approval. A figure the accepted market evidence does not back is HELD
// (src/db/pay-evidence.ts): approving it needs a written reason, kept with it.
// Every approval sets the date the figure is next reviewed.
//
// COMPUTE. Spreadsheets are parsed in the browser (src/lib/spreadsheet.ts) and
// arrive in chunks of at most 300 rows; an import turns at most 200 rows into
// vacancies per request, in a handful of statements, inside one transaction
// that a second click waits behind. Every list is paged. No cron.

import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import { departments } from './team.schema';
import { writeAudit, hashIp, type AuditContext } from './federation';
import { assertCanAnywhere, canAnywhere, isSuperAdmin, ForbiddenError, type Principal } from '@/lib/rbac';
import { moveApplication } from './workforce';
import { reference } from '@/lib/refs';
import { formatMinor } from '@/lib/inr';
import { excelSerialToIso, toCsv } from '@/lib/spreadsheet';
import { describeDeciders } from './deciders';
import { INTERNSHIP, experienceFloorMonths, internshipProblems, PREFERRED_MONTHS, UNPAID_NOTICE } from '@/lib/hiring/policy';
import { publicationCheck, mergeOnPublish, seatCounts, withdrawOpenOffers, confirmedAspects } from './hiring-lifecycle';
import { isUniqueViolation } from './pgerror';
import { bandEvidence, bandsEvidence, judge, heldText, REASON_MIN } from './pay-evidence';
import { reviewDateFrom, payPartsProblems, payPartsLines, type PayParts, type Support } from '@/lib/hiring/pay';
import {
  rulesOf, rulesProblems, rulesLines, milestonesOf, milestoneProblems, milestoneLines, milestoneTotal, variableMaxOf, whole, payTermsKept, hasAmountParts,
  MAX_TASKS, MAX_MILESTONES, TERM_TEXT_MAX, type IncentiveRules, type MilestoneTerm, type RuleTask,
} from '@/lib/hiring/terms';

type DB = any;

export class RecruitmentError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RecruitmentError';
    this.code = code;
  }
}
export const isRecruitmentError = (e: unknown): e is RecruitmentError => e instanceof RecruitmentError;

// ─── Catalogues ─────────────────────────────────────────────────────────────

/**
 * The levels, intern to C-suite (owner's specification of 25 December 2026):
 * structured, never read from a title. Assistant has no experience minimum
 * (18 months preferred); Associate and every level above it needs at least
 * 24 months of relevant experience (src/lib/hiring/policy.ts). "Entry" is
 * retired (decision H-3): a sheet or link that still says it means Assistant.
 */
export const LEVELS = {
  internship: 'Internship or trainee',
  assistant: 'Assistant',
  associate: 'Associate',
  executive: 'Executive (junior or senior)',
  specialist: 'Specialist or professional',
  team_lead: 'Team leader or supervisor',
  manager: 'Manager or senior manager',
  director: 'Director or department head',
  vp: 'Vice president or executive leadership',
  c_suite: 'C-suite or institutional leadership',
  consultant: 'Consultant, adviser or contractual',
  volunteer: 'Volunteer or event workforce',
} as const;
export type Level = keyof typeof LEVELS;
/** Retired level names and what they mean now. */
export const LEGACY_LEVELS: Record<string, Level> = { entry: 'assistant', 'entry level': 'assistant', 'entry level or associate': 'assistant' };
/** A level as stored, read the current way ("entry" is Assistant). */
export function levelKey(v: unknown): Level | null {
  const k = String(v ?? '').trim();
  if (k in LEVELS) return k as Level;
  return LEGACY_LEVELS[k.toLowerCase()] ?? null;
}
/** The level's name for a reader. */
export const levelLabel = (v: unknown): string => {
  const k = levelKey(v);
  return k ? LEVELS[k] : '';
};

export const EMPLOYMENT_TYPES = {
  permanent: 'Permanent', fixed_term: 'Fixed term', contract: 'Contract', consultant: 'Consultant',
  intern: 'Internship', apprentice: 'Apprenticeship', volunteer: 'Volunteer', secondment: 'Secondment',
} as const;

export const WORK_ARRANGEMENTS = { on_site: 'On site', hybrid: 'Hybrid', remote: 'Remote', field: 'Field-based (travelling)' } as const;

export const SALARY_PERIODS = { month: 'a month', year: 'a year', hour: 'an hour', session: 'a session', engagement: 'for the engagement' } as const;
export const PERIOD_WORDS = { month: 'month', year: 'year', hour: 'hour', session: 'session', engagement: 'engagement' } as const;

/** The departments the brief names. HR can add others at the desk; an import may use these by name or code. */
export const DEPARTMENT_CATALOGUE: Array<{ code: string; name: string }> = [
  { code: 'ADMIN', name: 'Administration and operations' },
  { code: 'HR', name: 'Human resources and recruitment' },
  { code: 'FINANCE', name: 'Finance and accounts' },
  { code: 'LEGAL', name: 'Legal and compliance' },
  { code: 'ANALYTICS', name: 'Business intelligence and analytics' },
  { code: 'IT', name: 'Information technology and cybersecurity' },
  { code: 'AI', name: 'Artificial intelligence and research' },
  { code: 'EDUCATION', name: 'Education, training and development' },
  { code: 'SPORTSCI', name: 'Sports science and athlete development' },
  { code: 'INSTRUCTION', name: 'Karate instruction and coaching' },
  { code: 'OFFICIALS', name: 'Refereeing, judging and technical officials' },
  { code: 'EVENTS', name: 'Events and tournament management' },
  { code: 'INTERNATIONAL', name: 'International relations' },
  { code: 'COMMS', name: 'Marketing, communications and public relations' },
  { code: 'PARTNERSHIPS', name: 'Partnerships, sponsorships and fundraising' },
  { code: 'PROCUREMENT', name: 'Procurement and supply chain' },
  { code: 'FACILITIES', name: 'Infrastructure and facilities' },
  { code: 'MEDICAL', name: 'Medical and athlete welfare' },
  { code: 'REGIONAL', name: 'Regional, state and district administration' },
  { code: 'SECURITY', name: 'Security, protection and risk' },
  // Owner, 28 November 2026: programmes for corporates, government and institutions, and MMAKF Globe.
  { code: 'SALES', name: 'Sales and business development' },
  { code: 'PROGRAMMES', name: 'Programmes for corporates, government and institutions' },
  { code: 'GOVT', name: 'Government relations and liaison' },
  { code: 'GLOBE', name: 'MMAKF Globe: institutions worldwide' },
];

// The grade ladder and its parser live in src/lib/karate-grades.ts, beside the
// owner's teaching floors (28 November 2026); re-exported here for the desk.
import { KARATE_GRADES, parseGrade, teachingMinimum, isTeachingPost, INSTRUCTOR_MIN_GRADE } from '@/lib/karate-grades';
export { KARATE_GRADES, parseGrade };

/** Every stage a recruitment may use; each vacancy uses its own selection, in this order. */
export const STAGES = {
  received: 'Application received',
  screening: 'Eligibility screening',
  documents: 'Document verification',
  written: 'Written examination',
  domain: 'Domain-specific assessment',
  practical: 'Practical examination',
  group: 'Group discussion',
  technical: 'Technical interview',
  hr: 'HR interview',
  leadership: 'Leadership assessment',
  background: 'Background verification',
  final: 'Final selection',
  offer: 'Offer',
  acceptance: 'Offer accepted',
  onboarding: 'Onboarding',
} as const;
export type Stage = keyof typeof STAGES;
export const STAGE_ORDER = Object.keys(STAGES) as Stage[];

/** What each stage means for the candidate, in one sentence. None promises a time. */
export const STAGE_NEXT: Record<Stage, string> = {
  received: 'The recruiting office has your application.',
  screening: "Your application is checked against the post's requirements: age, grade, qualifications and experience.",
  documents: 'You may be asked for your certificates and proof of identity, to check them against what you wrote.',
  written: 'A written examination, on a date the office gives you.',
  domain: 'An assessment of the knowledge the post needs.',
  practical: 'A practical examination: instructors teach and demonstrate.',
  group: 'A group discussion with other candidates.',
  technical: 'An interview with a panel about the work itself.',
  hr: 'An interview with HR about the terms, the place and when you could start.',
  leadership: 'An assessment of how you lead people.',
  background: 'Your references, records and police verification are checked.',
  final: 'The panel makes its final selection.',
  offer: 'If you are selected, you receive a written offer to accept or decline.',
  acceptance: 'You have accepted the offer.',
  onboarding: 'Joining: your contract, induction and first day.',
};

/** The funnel's milestones, each the first of a run of stages in STAGE_ORDER. */
export const FUNNEL_STEPS: Array<{ key: string; label: string; from: Stage }> = [
  { key: 'applied', label: 'Applied', from: 'received' },
  { key: 'screening', label: 'Screened', from: 'screening' },
  { key: 'documents', label: 'Documents checked', from: 'documents' },
  { key: 'assessment', label: 'Tests and assessments', from: 'written' },
  { key: 'interview', label: 'Interviews', from: 'technical' },
  { key: 'background', label: 'Background checked', from: 'background' },
  { key: 'selected', label: 'Selected', from: 'final' },
  { key: 'offer', label: 'Offered', from: 'offer' },
  { key: 'hired', label: 'Hired', from: 'acceptance' },
];

/**
 * The recruitment funnel: how many applications got at least as far as each
 * milestone, how many moved on from the one before, and how many were lost at
 * each (not taken forward, withdrawn, or an offer declined). Pure — it counts
 * the rows it is given, grouped or one per application. Given a post's own
 * stages, milestones that post does not use are left out.
 */
export function hiringFunnel(rows: Array<{ stage: string; status: string; n?: number | string }>, stages?: string[] | null) {
  const idx = (st: string) => Math.max(0, STAGE_ORDER.indexOf(st as Stage));
  const n = (r: { n?: number | string }) => (r.n == null ? 1 : Number(r.n));
  // An accepted offer is a hire whatever stage the record was left at.
  const reach = (r: { stage: string; status: string }) => (r.status === 'accepted' ? Math.max(idx(r.stage), idx('acceptance')) : idx(r.stage));
  const LOST = ['rejected', 'withdrawn', 'declined'];
  const total = rows.reduce((t, r) => t + n(r), 0);
  const bounds = FUNNEL_STEPS.map((st, i) => ({ ...st, lo: idx(st.from), hi: i + 1 < FUNNEL_STEPS.length ? idx(FUNNEL_STEPS[i + 1].from) : STAGE_ORDER.length }));
  const used = stages?.length ? bounds.filter((b) => b.key === 'applied' || b.key === 'hired' || stages.some((st) => idx(st) >= b.lo && idx(st) < b.hi)) : bounds;
  let prev: number | null = null;
  const steps = used.map((b, i) => {
    const hi = i + 1 < used.length ? used[i + 1].lo : STAGE_ORDER.length;
    const reached = rows.filter((r) => reach(r) >= b.lo).reduce((t, r) => t + n(r), 0);
    const lost = rows.filter((r) => LOST.includes(r.status) && reach(r) >= b.lo && reach(r) < hi).reduce((t, r) => t + n(r), 0);
    const step = {
      key: b.key, label: b.label, reached, lost,
      pct: total ? Math.round((reached / total) * 100) : 0,
      conv: prev == null ? null : prev ? Math.round((reached / prev) * 100) : 0,
    };
    prev = reached;
    return step;
  });
  const count = (pred: (status: string) => boolean) => rows.filter((r) => pred(r.status)).reduce((t, r) => t + n(r), 0);
  const hired = count((st) => st === 'accepted');
  return {
    total, steps, hired,
    inProgress: count((st) => !CLOSED_APPLICATION.includes(st)),
    notTakenForward: count((st) => st === 'rejected'),
    withdrawn: count((st) => st === 'withdrawn'),
    declined: count((st) => st === 'declined'),
    hireRate: total ? Math.round((hired / total) * 1000) / 10 : 0,
  };
}
/** Stages every vacancy keeps: where an application starts, and the offer at the end. */
export const FIXED_STAGES: Stage[] = ['received', 'final', 'offer', 'acceptance', 'onboarding'];

const TAIL: Stage[] = ['final', 'offer', 'acceptance', 'onboarding'];
/** The stages a new vacancy starts with, by level (and for teaching and officiating, by department). HR can change them. */
export function defaultStages(level: string | null, departmentCode?: string | null): Stage[] {
  // An intern is not tested on a licensed act; one working near children is background-checked
  // (the same list scripts/hiring/internship-listings.mjs gives the 8-seat listings).
  if (level === 'internship') {
    return departmentCode === 'SECURITY' || departmentCode === 'INSTRUCTION' || departmentCode === 'OFFICIALS'
      ? ['received', 'screening', 'documents', 'hr', 'background', ...TAIL]
      : ['received', 'screening', 'documents', 'hr', ...TAIL];
  }
  if (departmentCode === 'SECURITY') {
    // A practical test, and a background check before anyone guards people or children.
    return ['received', 'screening', 'documents', 'practical', 'technical', 'background', 'hr', ...TAIL];
  }
  if (departmentCode === 'INSTRUCTION' || departmentCode === 'OFFICIALS') {
    // A teaching or officiating demonstration, and a background check before working with children.
    return ['received', 'screening', 'documents', 'practical', 'technical', 'background', ...TAIL];
  }
  switch (level) {
    case 'volunteer': return ['received', 'screening', 'documents', 'hr', ...TAIL];
    case 'entry': case 'assistant': case 'associate': case 'executive': return ['received', 'screening', 'documents', 'written', 'hr', ...TAIL];
    case 'manager': case 'director':
      return ['received', 'screening', 'documents', 'written', 'domain', 'group', 'technical', 'hr', 'leadership', 'background', ...TAIL];
    case 'vp': case 'c_suite': return [...STAGE_ORDER];
    default: return ['received', 'screening', 'documents', 'written', 'domain', 'practical', 'technical', 'hr', ...TAIL];
  }
}

/** A candidate's stage, as the application's broad status the rest of the system reads. */
const STATUS_OF_STAGE: Record<Stage, string> = {
  received: 'received', screening: 'screening', documents: 'screening',
  written: 'shortlisted', domain: 'shortlisted', practical: 'shortlisted', group: 'shortlisted',
  technical: 'interviewing', hr: 'interviewing', leadership: 'interviewing', background: 'interviewing', final: 'interviewing',
  offer: 'offered', acceptance: 'accepted', onboarding: 'accepted',
};

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', closed: 'Closed', filled: 'Filled', withdrawn: 'Cancelled' };
/** What the office and the public call each state of a vacancy. */
export function statusLabel(v: { status: string; published?: boolean | null; pausedAt?: unknown; holdReason?: string | null }): string {
  if (v.status === 'open') {
    if (v.holdReason) return 'On compliance hold';
    if (v.pausedAt) return 'Paused';
    return v.published ? 'Published' : 'Approved';
  }
  return STATUS_LABEL[v.status] ?? v.status;
}

/** The desk's status filter. */
export const STATUS_FILTERS = {
  all: 'All', pending: 'Awaiting approval', draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', approved: 'Approved, not published',
  published: 'Published', paused: 'Paused or on hold', closed: 'Closed', filled: 'Filled', cancelled: 'Cancelled',
  listings: 'Internship listings (8 seats)',
} as const;

const ENDED = ['withdrawn', 'closed', 'filled'] as const;
const CLOSED_APPLICATION = ['accepted', 'declined', 'rejected', 'withdrawn'];

// ─── Values in, values out ──────────────────────────────────────────────────

const clean = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanText = (v: unknown, max = 8000) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim().slice(0, max);
const key = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A search term for ILIKE, with its own wildcards taken literally. */
const likeAny = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const istToday = (now: Date = new Date()) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** An option by its key, its label, or a label that starts with the value ("Specialist" → specialist). */
export function pick<T extends Record<string, string>>(value: unknown, options: T): keyof T | null {
  const k = key(value);
  if (!k) return null;
  for (const [o, label] of Object.entries(options)) {
    if (key(o) === k || key(label) === k) return o as keyof T;
  }
  for (const [o, label] of Object.entries(options)) {
    if (key(label).startsWith(k)) return o as keyof T;
  }
  return null;
}

/** "50,000" or "50000.50" in rupees (or any currency's major unit) → minor units, without arithmetic on the amount. */
export function majorToMinor(text: unknown): number | null {
  const original = String(text ?? '').trim();
  if (!original) return null;
  // A leading symbol or currency code is allowed (₹, Rs., INR, USD); words are not.
  const t = original.replace(/[,\s]/g, '').replace(/^(?:[A-Za-z]{2,3}\.?)?[^\w.]*/, '');
  const m = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return NaN;
  return Number(`${m[1]}${(m[2] ?? '').padEnd(2, '0')}`);
}

/** The reverse, for a form: 5000000 → "50000"; 5000050 → "50000.50". */
export function minorToMajorText(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(Number(minor))) return '';
  const digits = String(Math.trunc(Number(minor))).padStart(3, '0');
  const frac = digits.slice(-2);
  return `${digits.slice(0, -2)}${frac === '00' ? '' : `.${frac}`}`;
}

/** A date as HR may type it (2027-01-31, 31/01/2027, 31-01-2027) or as Excel stores it. */
export function parseDate(text: unknown): string | null | 'bad' {
  const t = clean(text, 40);
  if (!t) return null;
  const valid = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
  };
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return valid(t) ? t : 'bad';
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return valid(iso) ? iso : 'bad';
  }
  if (/^\d{5}(\.0+)?$/.test(t)) return excelSerialToIso(Number(t)) ?? 'bad';
  return 'bad';
}

/** An amount in any currency, from its minor units, grouped and without arithmetic on it. */
export function money(minor: number, currency: string): string {
  if (currency === 'INR') return formatMinor(minor).replace(/\.00$/, '');
  const digits = String(Math.trunc(minor)).padStart(3, '0');
  const int = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = digits.slice(-2);
  return `${currency} ${int}${frac === '00' ? '' : `.${frac}`}`;
}

/** What the public sees for pay: only an APPROVED salary, otherwise "To be confirmed". */
export function salaryText(v: { salaryStatus?: string | null; salaryMinMinor?: number | null; salaryMaxMinor?: number | null; salaryCurrency?: string | null; salaryPeriod?: string | null }): string {
  if (v.salaryStatus !== 'approved' || (v.salaryMinMinor == null && v.salaryMaxMinor == null)) return 'To be confirmed';
  return salaryFigure(v);
}

/** The figure itself, approved or not — for the desk, never for the public. */
export function salaryFigure(v: { salaryMinMinor?: number | null; salaryMaxMinor?: number | null; salaryCurrency?: string | null; salaryPeriod?: string | null }): string {
  if (v.salaryMinMinor == null && v.salaryMaxMinor == null) return 'None entered';
  const cur = v.salaryCurrency || 'INR';
  const per = v.salaryPeriod && v.salaryPeriod in SALARY_PERIODS ? ` ${SALARY_PERIODS[v.salaryPeriod as keyof typeof SALARY_PERIODS]}` : '';
  const lo = v.salaryMinMinor != null ? money(Number(v.salaryMinMinor), cur) : null;
  const hi = v.salaryMaxMinor != null ? money(Number(v.salaryMaxMinor), cur) : null;
  if (lo && hi && lo !== hi) return `${lo} – ${hi}${per}`;
  return `${lo ?? hi}${per}`;
}

const slugify = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export function dedupeKey(v: { title: string; departmentCode: string; country: string; state: string | null; city: string | null; level: string; employmentType: string }): string {
  return [key(v.title), v.departmentCode, key(v.country), key(v.state), key(v.city), v.level, v.employmentType].join('|');
}

// ─── The template ───────────────────────────────────────────────────────────

export interface Column { key: string; label: string; required: boolean; help: string; long?: boolean }

/** The spreadsheet's columns, in order. A heading may be the label (with or without the *) or the key. */
export const COLUMNS: Column[] = [
  { key: 'title', label: 'Job title', required: true, help: 'As the post will be advertised.' },
  { key: 'department', label: 'Department', required: true, help: 'A department on the desk, by name or code.' },
  { key: 'level', label: 'Employment level', required: true, help: Object.values(LEVELS).join('; ') },
  { key: 'employment_type', label: 'Employment type', required: true, help: Object.values(EMPLOYMENT_TYPES).join('; ') },
  { key: 'openings', label: 'Number of openings', required: true, help: 'A whole number from 1 to 100,000. One row may be many openings.' },
  { key: 'country', label: 'Country', required: true, help: 'India, or another country for an international post.' },
  { key: 'state', label: 'State', required: false, help: 'Required for a post in India that is not remote.' },
  { key: 'city', label: 'City', required: false, help: 'Optional.' },
  { key: 'work_arrangement', label: 'Work arrangement', required: true, help: 'On site; Hybrid; Remote' },
  { key: 'international', label: 'International', required: false, help: 'Yes or No. A country other than India is international.' },
  { key: 'description', label: 'Job description', required: true, help: 'What the post is.', long: true },
  { key: 'responsibilities', label: 'Responsibilities', required: true, help: 'One per line, or separated by semicolons.', long: true },
  { key: 'qualifications', label: 'Required qualifications', required: true, help: 'Including grades or licences where they are required.', long: true },
  { key: 'experience', label: 'Required experience', required: true, help: 'For example: 3 years teaching children.', long: true },
  { key: 'skills', label: 'Skills and competencies', required: false, help: 'Optional.', long: true },
  { key: 'reports_to', label: 'Reports to', required: true, help: 'The post or position the holder reports to.' },
  { key: 'salary_currency', label: 'Salary currency', required: false, help: 'INR unless stated; a three-letter code such as USD for an international post.' },
  { key: 'salary_min', label: 'Salary from', required: false, help: 'In rupees (or the currency named). Shown only once approved.' },
  { key: 'salary_max', label: 'Salary to', required: false, help: 'Optional; at least the "from" figure.' },
  { key: 'salary_period', label: 'Salary period', required: false, help: 'month; year; hour; session; engagement' },
  { key: 'opens_on', label: 'Applications open', required: false, help: 'A date, for example 2026-12-01.' },
  { key: 'closes_on', label: 'First review of applications', required: false, help: 'A date for the first shortlist. The post stays open after it, until every seat has joined or an approver closes it.' },
  { key: 'authorization_ref', label: 'Hiring authorization reference', required: false, help: 'The resolution or approval this hiring rests on.' },
  { key: 'min_age', label: 'Minimum age', required: false, help: 'Blank means 18. Never below 18 for a security post (Private Security Agencies (Regulation) Act, 2005); 16 is possible only for an internship or volunteer post.' },
  { key: 'max_age', label: 'Maximum age', required: false, help: 'Optional.' },
  { key: 'min_experience', label: 'Minimum years of experience', required: false, help: 'Associate and above: at least 2 (24 months); blank means 2. Assistant and internship: none. Applicants with less are flagged for review, never refused by the system.' },
  { key: 'required_grade', label: 'Required karate grade', required: false, help: 'For example 1st Dan. Applicants below it are flagged.' },
  // 0149: what the publication gate reads (src/lib/hiring/policy.ts).
  { key: 'pay_kind', label: 'Paid or unpaid', required: false, help: 'Paid; Unpaid; Paid by milestone. Internships are unpaid unless stated; only an internship or a volunteer post can be unpaid.' },
  { key: 'duration_months', label: 'Length in months', required: false, help: 'For an internship: 3 to 6, for example "3 to 6" (the default). Optional for other posts.' },
  { key: 'hours_per_week', label: 'Hours a week', required: false, help: 'An internship is exactly 40, training included (the default).' },
  { key: 'training_hours', label: 'Training hours a week', required: false, help: 'Part of the weekly hours, not on top of them. Optional.' },
  { key: 'schedule', label: 'Weekly schedule', required: false, help: 'When the work happens, for example "Monday to Friday, 9.30 to 6". Needed before publication.', long: true },
  { key: 'acceptance_criteria', label: 'How good work is judged', required: false, help: 'What the work is measured against. Needed before publication.', long: true },
  { key: 'learning_goals', label: 'Learning goals', required: false, help: 'For an internship: what the intern learns, and the task that shows it. Needed before an unpaid internship is published.', long: true },
  { key: 'supervisor', label: 'Supervisor', required: false, help: 'The named person who supervises whoever takes the post. Needed before publication.' },
];

/** Headings older sheets used, and the column each now means. */
export const COLUMN_ALIASES: Record<string, string> = { 'applications close': 'closes_on' };

export const PAY_KINDS = { paid: 'Paid', unpaid: 'Unpaid', milestone: 'Paid by milestone' } as const;
export const headerLabel = (c: Column) => `${c.label}${c.required ? ' *' : ''}`;

/** The blank template: the headings only, so nothing in it can be imported by mistake. */
export function templateCsv(): string {
  return toCsv([COLUMNS.map(headerLabel)]);
}

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep', 'Puducherry',
];

/**
 * Karate instructors in every state and union territory (owner, 27 November
 * 2026: "we need thousands of karate instructors in all regions of India").
 * A STARTING SHEET, not vacancies: one row per state and union territory with
 * the post described, and the decisions left blank for HR — how many openings
 * in each place, the employment type, the qualifications and experience
 * required, the reporting line and the pay. A row with a blank required field
 * is refused on upload, so nothing can be imported until HR has decided it.
 * The description and responsibilities are a draft for HR to edit; the
 * approval step records who approved the final wording.
 */
export function karateInstructorSheetCsv(): string {
  const rows = INDIAN_STATES.map((state) => {
    const row: Record<string, string> = {
      title: 'Karate Instructor',
      department: 'Karate instruction and coaching',
      level: LEVELS.specialist,
      country: 'India',
      state,
      work_arrangement: WORK_ARRANGEMENTS.on_site,
      international: 'No',
      description: `Teach Shotokan Karate-Do to children and adults in ${state}, to the federation's syllabus, at MMAKF and affiliated classes.`,
      responsibilities: 'Teach classes to the federation syllabus; prepare students for gradings; keep attendance and fees in the MMAKF system; follow the federation safeguarding rules when teaching children; take part in federation events.',
      salary_currency: 'INR',
    };
    return COLUMNS.map((c) => row[c.key] ?? '');
  });
  return toCsv([COLUMNS.map(headerLabel), ...rows]);
}

/** Which column each heading is. Unknown headings are ignored and reported. */
export function mapHeader(header: string[]): { index: Record<string, number>; unknown: string[]; missing: string[] } {
  const index: Record<string, number> = {};
  const unknown: string[] = [];
  header.forEach((h, i) => {
    const k = key(String(h).replace(/\*/g, ''));
    const alias = COLUMN_ALIASES[k];
    const col = COLUMNS.find((c) => key(c.key) === k || key(c.label) === k || c.key === alias);
    if (col && index[col.key] == null) index[col.key] = i;
    else if (k) unknown.push(String(h).slice(0, 60));
  });
  const missing = COLUMNS.filter((c) => c.required && index[c.key] == null).map((c) => c.label);
  return { index, unknown, missing };
}

// ─── Validation: one row ────────────────────────────────────────────────────

export interface DepartmentRef { id: number | null; code: string; name: string; active?: boolean }

export interface VacancyFields {
  title: string; departmentCode: string; departmentName: string; level: Level; employmentType: string; openings: number;
  country: string; state: string | null; city: string | null; workArrangement: string; international: boolean;
  description: string; responsibilities: string; qualifications: string; experience: string; skills: string | null;
  reportsTo: string; salaryCurrency: string; salaryMinMinor: number | null; salaryMaxMinor: number | null; salaryPeriod: string | null;
  opensOn: string | null; closesOn: string | null; authorizationRef: string | null;
  minAge: number; maxAge: number | null; minExperienceYears: number | null; requiredGrade: string | null;
  /** 0149: paid, unpaid or by milestone; the internship's length and hours; what the gate reads. */
  payKind: string; durationMinMonths: number | null; durationMaxMonths: number | null;
  hoursPerWeek: number | null; trainingHoursPerWeek: number | null;
  schedule: string | null; acceptanceCriteria: string | null; learningGoals: string | null; supervisorName: string | null;
  /** True when the pay came from an approved pay scale rather than from the sheet. */
  salaryFromScale?: boolean;
  /** Who approved that scale, and when — the salary's approval, since the scale is the approval. */
  scaleApprovedBy?: number | null;
  scaleApprovedAt?: Date | string | null;
  scaleReviewBy?: string | null;
}

/** Find a department by code or name: on the desk first (active or not), then in the brief's catalogue. */
export function findDepartment(value: unknown, onDesk: DepartmentRef[]): DepartmentRef | null {
  const k = key(value);
  if (!k) return null;
  const hit = onDesk.find((d) => key(d.code) === k || key(d.name) === k);
  if (hit) return hit;
  const cat = DEPARTMENT_CATALOGUE.find((d) => key(d.code) === k || key(d.name) === k);
  if (!cat) return null;
  // The catalogue's code may already be on the desk under another name.
  return onDesk.find((d) => d.code === cat.code) ?? { id: null, code: cat.code, name: cat.name, active: true };
}

export function validateFields(raw: Record<string, unknown>, onDesk: DepartmentRef[], scales: PayScale[] = []): { fields: VacancyFields | null; errors: string[] } {
  const errors: string[] = [];
  const need = (k: string, label: string, max = 200, text = false) => {
    const v = text ? cleanText(raw[k], max) : clean(raw[k], max);
    if (!v) errors.push(`${label} is required.`);
    return v;
  };
  const title = need('title', 'Job title', 160);
  const dept = findDepartment(raw.department, onDesk);
  if (!clean(raw.department)) errors.push('Department is required.');
  else if (!dept) errors.push(`Department "${clean(raw.department, 80)}" is not on the desk. Add it under Recruitment → Departments, or use one of the listed departments.`);
  else if (dept.active === false) errors.push(`Department "${dept.name}" is switched off on the desk.`);
  const level = pick(raw.level, LEVELS) ?? LEGACY_LEVELS[key(raw.level)] ?? null;
  if (!clean(raw.level)) errors.push('Employment level is required.');
  else if (!level) errors.push(`Employment level "${clean(raw.level, 60)}" is not one of: ${Object.values(LEVELS).join('; ')}.`);
  const type = pick(raw.employment_type, EMPLOYMENT_TYPES);
  if (!clean(raw.employment_type)) errors.push('Employment type is required.');
  else if (!type) errors.push(`Employment type "${clean(raw.employment_type, 60)}" is not one of: ${Object.values(EMPLOYMENT_TYPES).join('; ')}.`);
  const openingsText = clean(raw.openings, 20).replace(/,/g, '').replace(/\.0+$/, '');
  const openings = Number(openingsText);
  if (!openingsText) errors.push('Number of openings is required.');
  else if (!/^\d+$/.test(openingsText) || openings < 1 || openings > 100_000) errors.push(`Number of openings must be a whole number from 1 to 100,000 (it says "${clean(raw.openings, 20)}").`);
  const country = need('country', 'Country', 80);
  const arrangement = pick(raw.work_arrangement, WORK_ARRANGEMENTS);
  if (!clean(raw.work_arrangement)) errors.push('Work arrangement is required.');
  else if (!arrangement) errors.push('Work arrangement must be On site, Hybrid or Remote.');
  const inIndia = key(country) === 'india';
  let state = clean(raw.state, 80) || null;
  if (inIndia && arrangement !== 'remote' && arrangement !== 'field' && !state) errors.push('State is required for a post in India that is on site or hybrid.');
  if (state && inIndia) {
    const known = INDIAN_STATES.find((x) => key(x) === key(state));
    if (!known) errors.push(`State "${state}" is not an Indian state or union territory.`);
    else state = known;
  }
  const intlText = key(raw.international);
  if (intlText && !['yes', 'y', 'true', '1', 'no', 'n', 'false', '0'].includes(intlText)) errors.push('International must be Yes or No.');
  const international = !inIndia || ['yes', 'y', 'true', '1'].includes(intlText);
  const description = need('description', 'Job description', 8000, true);
  const responsibilities = need('responsibilities', 'Responsibilities', 8000, true);
  const qualifications = need('qualifications', 'Required qualifications', 8000, true);
  // An internship asks for no experience, so a blank says so rather than being refused.
  const experience = level === 'internship' && !cleanText(raw.experience, 2000) ? 'No experience needed.' : need('experience', 'Required experience', 2000, true);
  const reportsTo = need('reports_to', 'Reports to', 160);
  const currency = (clean(raw.salary_currency, 3) || (inIndia ? 'INR' : '')).toUpperCase();
  const minMinor = majorToMinor(raw.salary_min);
  const maxMinor = majorToMinor(raw.salary_max);
  if (Number.isNaN(minMinor)) errors.push(`Salary from must be a number (it says "${clean(raw.salary_min, 30)}").`);
  if (Number.isNaN(maxMinor)) errors.push(`Salary to must be a number (it says "${clean(raw.salary_max, 30)}").`);
  const lo = minMinor != null && !Number.isNaN(minMinor) ? minMinor : null;
  const hi = maxMinor != null && !Number.isNaN(maxMinor) ? maxMinor : null;
  const anySalary = lo != null || hi != null;
  // Checked whenever one is typed, figure or none: a post paid by milestone takes its figure from its milestones, in this currency.
  const typedCurrency = clean(raw.salary_currency, 12).toUpperCase();
  if ((anySalary || typedCurrency) && !/^[A-Z]{3}$/.test(typedCurrency || currency)) errors.push('Salary currency must be a three-letter code such as INR or USD.');
  if (lo != null && hi != null && hi < lo) errors.push('Salary to cannot be less than salary from.');
  const period = pick(raw.salary_period, PERIOD_WORDS);
  if (clean(raw.salary_period) && !period) errors.push('Salary period must be month, year, hour, session or engagement.');
  if (anySalary && !period && !clean(raw.salary_period)) errors.push('Salary period is required when a salary is given.');
  const opensOn = parseDate(raw.opens_on);
  const closesOn = parseDate(raw.closes_on);
  if (opensOn === 'bad') errors.push(`Applications open is not a date (it says "${clean(raw.opens_on, 30)}").`);
  if (closesOn === 'bad') errors.push(`Applications close is not a date (it says "${clean(raw.closes_on, 30)}").`);
  if (opensOn && closesOn && opensOn !== 'bad' && closesOn !== 'bad' && closesOn < opensOn) errors.push('Applications cannot close before they open.');
  // Eligibility. An adult post unless it is an internship or volunteer post,
  // and never below 18 in security (the Private Security Agencies (Regulation)
  // Act, 2005, sets 18 for private security staff).
  const intOf = (v: unknown, label: string, lo: number, hi: number): number | null => {
    const t = clean(v, 10).replace(/\.0+$/, '');
    if (!t) return null;
    if (!/^\d+$/.test(t) || Number(t) < lo || Number(t) > hi) { errors.push(`${label} must be a whole number from ${lo} to ${hi} (it says "${clean(v, 10)}").`); return null; }
    return Number(t);
  };
  const youngAllowed = (level === 'internship' || level === 'volunteer') && dept?.code !== 'SECURITY';
  const minAgeGiven = intOf(raw.min_age, 'Minimum age', 14, 70);
  const minAge = minAgeGiven ?? 18;
  if (minAgeGiven != null && minAgeGiven < 18) {
    if (dept?.code === 'SECURITY') errors.push('A security post cannot take anyone under 18: the Private Security Agencies (Regulation) Act, 2005 sets 18 as the minimum age for private security staff, and armed posts need 21 for an arms licence.');
    else if (!youngAllowed) errors.push('The minimum age cannot be below 18 for a paid post. Only an internship or volunteer post may take 16- and 17-year-olds.');
    else if (minAgeGiven < 16) errors.push('The minimum age cannot be below 16.');
  }
  const maxAge = intOf(raw.max_age, 'Maximum age', 16, 80);
  if (maxAge != null && maxAge < minAge) errors.push('The maximum age cannot be below the minimum age.');
  // THE EXPERIENCE FLOOR (owner, 25 December 2026): Associate and above need at
  // least 24 months, so a blank means 2 years and less is refused; an Assistant
  // post and an internship ask for none.
  let minExperienceYears = intOf(raw.min_experience, 'Minimum years of experience', 0, 50);
  const floorYears = experienceFloorMonths(level) / 12;
  if (level === 'assistant' && minExperienceYears) {
    errors.push(`An Assistant post has no experience minimum: ${PREFERRED_MONTHS.assistant} months is preferred, not required. Leave it blank, or choose Associate, which needs 2 years.`);
  } else if (level === 'internship' && minExperienceYears) {
    errors.push('An internship cannot ask for experience. Leave the minimum blank.');
  } else if (floorYears && minExperienceYears == null) {
    minExperienceYears = floorYears;
  } else if (floorYears && minExperienceYears != null && minExperienceYears < floorYears) {
    errors.push(`${LEVELS[level as Level]} posts need at least ${floorYears} years (${floorYears * 12} months) of relevant experience; this one asks for ${minExperienceYears}. Raise it, or choose Assistant.`);
  }
  // Paid or unpaid, and an internship's terms (src/lib/hiring/policy.ts).
  const payKindText = clean(raw.pay_kind, 30);
  const payKind = payKindText ? pick(payKindText, PAY_KINDS) : (level === 'internship' ? 'unpaid' : 'paid');
  if (!payKind) errors.push('Paid or unpaid must be Paid, Unpaid or Paid by milestone.');
  else if (payKind === 'unpaid' && level !== 'internship' && level !== 'volunteer') errors.push('Only an internship or a volunteer post can be unpaid. A job is paid.');
  else if (payKind === 'unpaid' && !inIndia) errors.push(`An unpaid ${level === 'internship' ? 'internship' : 'post'} outside India waits until that country's law is confirmed to allow one. Make it paid.`);
  const durationText = clean(raw.duration_months, 20);
  let durationMinMonths: number | null = null;
  let durationMaxMonths: number | null = null;
  if (durationText) {
    const m = /^(\d{1,2})(?:\s*(?:to|-|–|—)\s*(\d{1,2}))?$/i.exec(durationText.replace(/\s*months?$/i, ''));
    if (!m) errors.push(`Length in months must be a number or a range such as "3 to 6" (it says "${durationText}").`);
    else { durationMinMonths = Number(m[1]); durationMaxMonths = Number(m[2] ?? m[1]); }
  } else if (level === 'internship') {
    durationMinMonths = INTERNSHIP.minMonths;
    durationMaxMonths = INTERNSHIP.maxMonths;
  }
  if (durationMinMonths != null && durationMaxMonths != null && durationMinMonths > durationMaxMonths) errors.push('The shortest length cannot be longer than the longest.');
  if (level === 'internship' && durationMinMonths != null && (durationMinMonths < INTERNSHIP.minMonths || (durationMaxMonths ?? 0) > INTERNSHIP.maxMonths)) {
    errors.push(`An internship lasts ${INTERNSHIP.minMonths} to ${INTERNSHIP.maxMonths} months.`);
  }
  const hoursPerWeek = intOf(raw.hours_per_week, 'Hours a week', 1, 60) ?? (level === 'internship' ? INTERNSHIP.hoursPerWeek : null);
  if (level === 'internship' && hoursPerWeek !== INTERNSHIP.hoursPerWeek) errors.push(`An internship is exactly ${INTERNSHIP.hoursPerWeek} hours a week, training included.`);
  const trainingHoursPerWeek = intOf(raw.training_hours, 'Training hours a week', 0, 59);
  if (trainingHoursPerWeek != null && hoursPerWeek != null && trainingHoursPerWeek >= hoursPerWeek) errors.push('Training is part of the weekly hours, so it must be fewer than them.');
  if (level === 'internship' && type && type !== 'intern' && type !== 'apprentice') errors.push('An internship is engaged as an internship (or an apprenticeship), not as a job.');
  let requiredGrade: string | null = null;
  if (clean(raw.required_grade)) {
    const g = parseGrade(raw.required_grade);
    if (!g) errors.push(`Required karate grade "${clean(raw.required_grade, 30)}" is not a grade (for example 1st Kyu or 2nd Dan).`);
    else requiredGrade = g.label;
  }
  // A KARATE TEACHING POST NEVER TAKES 1st DAN (owner, 28 November 2026): it
  // asks for 2nd Dan at least, and a blank grade is filled with that floor.
  if (title && isTeachingPost(title, level)) {
    const floor = parseGrade(INSTRUCTOR_MIN_GRADE)!;
    const own = requiredGrade ? parseGrade(requiredGrade) : null;
    if (own && own.rank < floor.rank) errors.push(`A karate teaching post asks for ${floor.label} or above; ${own.label} is not accepted.`);
    else if (!own) requiredGrade = floor.label;
  }

  // A pay scale the Chief Executive approved covers this post: blank pay takes
  // the scale; pay below the scale's floor is refused.
  let salaryFromScale = false;
  let scaleApprovedBy: number | null = null;
  let scaleApprovedAt: Date | string | null = null;
  let scaleReviewBy: string | null = null;
  let payLo = lo;
  let payHi = hi;
  let payCurrency = currency || 'INR';
  let payPeriod: string | null = period ? String(period) : null;
  if (payKind === 'unpaid' && anySalary) errors.push('An unpaid post has no pay: leave the salary blank, or make it paid.');
  // No fee, no deposit, no promise of a job in an internship's wording.
  if (level === 'internship') {
    const words = internshipProblems({
      level, title, description, responsibilities, qualifications, experience, skills: cleanText(raw.skills, 4000),
      schedule: cleanText(raw.schedule, 1000), learningGoals: cleanText(raw.learning_goals, 3000),
    });
    // The wording is refused as it is typed; length and hours are checked above, the rest at publication.
    for (const p of words) if (p.code === 'fees' || p.code === 'guarantee' || p.code === 'experience') errors.push(p.text);
  }
  // A scale is for a paid post's figure: an unpaid post has none, and a post paid by milestone is paid their total.
  if (dept && level && payKind === 'paid') {
    const scale = scaleFor({ level: String(level), departmentCode: dept.code, international }, scales);
    if (scale) {
      if (!anySalary) {
        payLo = Number(scale.minMinor);
        payHi = scale.maxMinor != null ? Number(scale.maxMinor) : null;
        payCurrency = scale.currency;
        payPeriod = scale.period;
        salaryFromScale = true;
        scaleApprovedBy = scale.approvedByUserId ?? null;
        scaleApprovedAt = scale.approvedAt ?? null;
        scaleReviewBy = scale.reviewBy ?? null;
      } else if (payCurrency === scale.currency && payPeriod === scale.period) {
        const offered = payLo ?? payHi;
        if (offered != null && offered < Number(scale.minMinor)) {
          errors.push(`The pay is below the approved pay scale for ${LEVELS[level as Level].toLowerCase()} posts${scale.departmentCode ? ` in ${dept.name}` : scale.appliesTo === 'international' ? ' that are international' : ''}: it starts at ${money(Number(scale.minMinor), scale.currency)} ${SALARY_PERIODS[scale.period as keyof typeof SALARY_PERIODS] ?? ''}. Raise it, or leave the pay blank to use the scale.`.replace(/ +\./g, '.'));
        }
      }
    }
  }

  if (errors.length || !dept) return { fields: null, errors };
  return {
    errors,
    fields: {
      title, departmentCode: dept.code, departmentName: dept.name, level: level as Level, employmentType: String(type), openings,
      country: inIndia ? 'India' : country, state, city: clean(raw.city, 80) || null, workArrangement: String(arrangement), international,
      description, responsibilities, qualifications, experience, skills: cleanText(raw.skills, 4000) || null, reportsTo,
      salaryCurrency: payCurrency, salaryMinMinor: payLo, salaryMaxMinor: payHi,
      salaryPeriod: payPeriod, opensOn: opensOn as string | null, closesOn: closesOn as string | null,
      authorizationRef: clean(raw.authorization_ref, 160) || null,
      minAge, maxAge, minExperienceYears, requiredGrade, salaryFromScale, scaleApprovedBy, scaleApprovedAt, scaleReviewBy,
      payKind: String(payKind), durationMinMonths, durationMaxMonths, hoursPerWeek, trainingHoursPerWeek,
      schedule: cleanText(raw.schedule, 1000) || null, acceptanceCriteria: cleanText(raw.acceptance_criteria, 2000) || null,
      learningGoals: cleanText(raw.learning_goals, 3000) || null, supervisorName: clean(raw.supervisor, 160) || null,
    },
  };
}

/** A vacancy as the form's values, to correct a draft. */
export function formValuesOf(v: any, departmentName?: string | null): Record<string, string> {
  return {
    title: v.title ?? '', department: departmentName ?? '', level: levelLabel(v.level) || (v.level ?? ''),
    employment_type: EMPLOYMENT_TYPES[v.employmentType as keyof typeof EMPLOYMENT_TYPES] ?? v.employmentType ?? '',
    openings: String(v.openings ?? ''), country: v.country ?? 'India', state: v.state ?? '', city: v.city ?? '',
    work_arrangement: WORK_ARRANGEMENTS[v.workArrangement as keyof typeof WORK_ARRANGEMENTS] ?? '',
    international: v.international ? 'Yes' : 'No', description: v.description ?? '', responsibilities: v.responsibilities ?? '',
    qualifications: v.qualifications ?? '', experience: v.experience ?? '', skills: v.skills ?? '', reports_to: v.reportsTo ?? '',
    salary_currency: v.salaryCurrency ?? 'INR', salary_min: minorToMajorText(v.salaryMinMinor), salary_max: minorToMajorText(v.salaryMaxMinor),
    salary_period: v.salaryPeriod ?? '', opens_on: v.opensOn ?? '', closes_on: v.closesOn ?? '', authorization_ref: v.authorizationRef ?? '',
    min_age: v.minAge != null ? String(v.minAge) : '', max_age: v.maxAge != null ? String(v.maxAge) : '',
    min_experience: v.minExperienceYears != null ? String(v.minExperienceYears) : '', required_grade: v.requiredGrade ?? '',
    pay_kind: PAY_KINDS[v.payKind as keyof typeof PAY_KINDS] ?? '',
    duration_months: v.durationMinMonths != null ? (v.durationMaxMonths != null && v.durationMaxMonths !== v.durationMinMonths ? `${v.durationMinMonths} to ${v.durationMaxMonths}` : String(v.durationMinMonths)) : '',
    hours_per_week: v.hoursPerWeek != null ? String(v.hoursPerWeek) : '', training_hours: v.trainingHoursPerWeek != null ? String(v.trainingHoursPerWeek) : '',
    schedule: v.schedule ?? '', acceptance_criteria: v.acceptanceCriteria ?? '', learning_goals: v.learningGoals ?? '', supervisor: v.supervisorName ?? '',
  };
}

// ─── Pay scales ─────────────────────────────────────────────────────────────
//
// Owner, 27 November 2026: international posts, and posts at the level
// international candidates apply for, "into global standard, highly paid".
// The Chief Executive sets the scale (only in the database: the repository is
// public) and approves it; an approved scale then fills the pay of every post
// it covers that has none, and refuses pay below its floor. Nothing here
// invents a figure.

export interface PayScale {
  id: number; level: string; departmentCode: string | null; appliesTo: string; currency: string;
  minMinor: number; maxMinor: number | null; period: string; status: string;
  approvedByUserId?: number | null; approvedAt?: Date | string | null;
  /** 0153: when the scale is next reviewed, and why it was approved if the evidence did not back it. */
  reviewBy?: string | null; approvalReason?: string | null;
}

/** The approved scale that covers a post: one for its department first, then one for its level. */
export function scaleFor(post: { level: string; departmentCode: string; international: boolean }, scales: PayScale[]): PayScale | null {
  // A scale saved under a retired level name ("entry") covers the level it became (Assistant).
  const want = levelKey(post.level) ?? post.level;
  const approved = scales.filter((x) => x.status === 'approved' && (levelKey(x.level) ?? x.level) === want);
  const pick = (dept: boolean, appliesTo: string) => approved.find((x) => (dept ? x.departmentCode === post.departmentCode : !x.departmentCode) && x.appliesTo === appliesTo);
  // An international post is paid on the international scale (the owner's "global
  // best") before any scale written for posts in India; a post in India never is.
  if (post.international) return pick(true, 'international') ?? pick(false, 'international') ?? pick(true, 'all') ?? pick(false, 'all') ?? null;
  return pick(true, 'all') ?? pick(false, 'all') ?? null;
}

export async function payScales(db: DB): Promise<PayScale[]> {
  return db.select().from(w.recruitmentPayScales).orderBy(asc(w.recruitmentPayScales.level), asc(w.recruitmentPayScales.id));
}
async function approvedScales(db: DB): Promise<PayScale[]> {
  return db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'approved'));
}

/** Propose a scale, or change one (a change goes back to proposed). Approving is the Chief Executive's. */
export async function savePayScale(db: DB, ctx: AuditContext, input: { id?: number | null; level: unknown; departmentCode?: unknown; appliesTo?: unknown; currency?: unknown; min: unknown; max?: unknown; period?: unknown }) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const level = clean(input.level, 30);
  if (!(level in LEVELS)) throw new RecruitmentError('bad_scale', 'Choose an employment level.');
  const appliesTo = clean(input.appliesTo, 20) === 'all' ? 'all' : 'international';
  const currency = (clean(input.currency, 3) || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new RecruitmentError('bad_scale', 'The currency is a three-letter code such as USD, EUR or INR.');
  const period = clean(input.period, 20) || 'year';
  if (!(period in PERIOD_WORDS)) throw new RecruitmentError('bad_scale', 'The period is month, year, hour, session or engagement.');
  const min = majorToMinor(input.min);
  const max = majorToMinor(input.max);
  if (min == null || Number.isNaN(min) || min <= 0) throw new RecruitmentError('bad_scale', 'The scale needs a starting figure above zero.');
  if (max != null && (Number.isNaN(max) || max < min)) throw new RecruitmentError('bad_scale', 'The top of the scale cannot be below its start.');
  let departmentCode: string | null = clean(input.departmentCode, 30).toUpperCase() || null;
  if (departmentCode && !DEPARTMENT_CATALOGUE.some((d) => d.code === departmentCode)) {
    const [d] = await db.select({ code: departments.code }).from(departments).where(eq(departments.code, departmentCode)).limit(1);
    if (!d) throw new RecruitmentError('bad_scale', `There is no department with the code ${departmentCode}.`);
  }
  const values = { level, departmentCode, appliesTo, currency, minMinor: min, maxMinor: max, period, status: 'proposed', approvedByUserId: null, approvedAt: null, approvalReason: null, reviewBy: null, updatedAt: new Date() };
  let row: any;
  if (input.id) {
    [row] = await db.update(w.recruitmentPayScales).set(values).where(eq(w.recruitmentPayScales.id, Number(input.id))).returning();
    if (!row) throw new RecruitmentError('not_found', 'No such pay scale.');
  } else {
    const [clash] = await db.select({ id: w.recruitmentPayScales.id }).from(w.recruitmentPayScales)
      .where(and(eq(w.recruitmentPayScales.level, level), departmentCode ? eq(w.recruitmentPayScales.departmentCode, departmentCode) : isNull(w.recruitmentPayScales.departmentCode), eq(w.recruitmentPayScales.appliesTo, appliesTo))).limit(1);
    if (clash) throw new RecruitmentError('scale_exists', 'That scale already exists. Change it instead of adding another.');
    [row] = await db.insert(w.recruitmentPayScales).values({ ...values, proposedByUserId: ctx.principal.userId ?? null }).returning();
  }
  await writeAudit(db, ctx, { entityType: 'pay_scale', entityId: row.id, action: input.id ? 'update' : 'create', newValue: { level, departmentCode, appliesTo, currency, minMinor: min, maxMinor: max, period, status: 'proposed' } });
  return row;
}

/** How the accepted market evidence judges a scale's range today. */
export function scaleSupport(x: PayScale, evidence: any[], today: string = istToday()): Support {
  return judge({ currency: x.currency, period: x.period, minMinor: Number(x.minMinor), maxMinor: x.maxMinor == null ? null : Number(x.maxMinor) }, evidence, today, x.reviewBy ?? null);
}

/** Every scale with the evidence for its band and the verdict on it, for the desk. */
export async function payScalesJudged(db: DB, today: string = istToday()) {
  const scales = await payScales(db);
  const ev = await bandsEvidence(db, scales.map((x) => ({ level: levelKey(x.level) ?? x.level, departmentCode: x.departmentCode })));
  return scales.map((x) => {
    const evidence = ev.get(`${levelKey(x.level) ?? x.level}|${String(x.departmentCode ?? '').toUpperCase()}`) ?? [];
    // A proposed scale is judged as it would stand once approved: its old review date no longer applies.
    const support = scaleSupport(x.status === 'approved' ? x : { ...x, reviewBy: null }, evidence, today);
    return { ...x, evidence, support };
  });
}

/**
 * Approve proposed scales. The Chief Executive's act: only a super
 * administrator. A scale the accepted evidence does not back is held: it is
 * approved only with a written reason in `reasons` (by scale id), and is
 * otherwise returned in `held`, with why.
 */
export async function approvePayScales(db: DB, ctx: AuditContext, ids: number[], reasons: Record<string | number, unknown> = {}, today: string = istToday()) {
  if (!isSuperAdmin(ctx.principal)) throw new ForbiddenError('hiring:decide');
  const list = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, BULK_LIMIT);
  const held: Array<{ id: number; text: string }> = [];
  if (!list.length) return { approved: 0, held };
  const proposed: PayScale[] = await db.select().from(w.recruitmentPayScales)
    .where(and(inArray(w.recruitmentPayScales.id, list), eq(w.recruitmentPayScales.status, 'proposed')));
  const ev = await bandsEvidence(db, proposed.map((x) => ({ level: levelKey(x.level) ?? x.level, departmentCode: x.departmentCode })));
  let approved = 0;
  for (const x of proposed) {
    const support = scaleSupport({ ...x, reviewBy: null }, ev.get(`${levelKey(x.level) ?? x.level}|${String(x.departmentCode ?? '').toUpperCase()}`) ?? [], today);
    const why = clean(reasons[x.id] ?? reasons[String(x.id)], 600);
    if (support.state !== 'supported' && why.length < REASON_MIN) { held.push({ id: x.id, text: heldText(support) }); continue; }
    const [r] = await db.update(w.recruitmentPayScales).set({
      status: 'approved', approvedByUserId: ctx.principal.userId ?? null, approvedAt: new Date(),
      approvalReason: why || null, reviewBy: reviewDateFrom(today), updatedAt: new Date(),
    }).where(and(eq(w.recruitmentPayScales.id, x.id), eq(w.recruitmentPayScales.status, 'proposed'))).returning({ id: w.recruitmentPayScales.id });
    if (!r) continue;
    approved++;
    await writeAudit(db, why ? { ...ctx, reason: why } : ctx, { entityType: 'pay_scale', entityId: r.id, action: 'approve', newValue: { status: 'approved', backing: support.state, reviewBy: reviewDateFrom(today) } });
  }
  return { approved, held };
}

export async function removePayScale(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const [row] = await db.delete(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.id, id)).returning();
  if (!row) throw new RecruitmentError('not_found', 'No such pay scale.');
  await writeAudit(db, ctx, { entityType: 'pay_scale', entityId: id, action: 'delete', oldValue: { level: row.level, departmentCode: row.departmentCode, appliesTo: row.appliesTo } });
}

/**
 * Give every live paid post an approved scale covers, and that has no pay yet,
 * the scale's range as its pay — approved, because the scale is. An unpaid post
 * has no pay, a post paid by milestone is paid their total, and pay with parts,
 * rules or milestones is approved with them on the post's page: a scale's
 * approval is of its figure alone, so those are left as they are.
 */
export async function applyScalesToOpenPosts(db: DB, ctx: AuditContext) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const scales = await approvedScales(db);
  if (!scales.length) return { updated: 0 };
  const plain = and(notInArray(w.vacancies.status, [...ENDED] as any), eq(w.vacancies.payKind, 'paid'),
    isNull(w.vacancies.salaryMinMinor), isNull(w.vacancies.salaryMaxMinor), isNull(w.vacancies.payComponents));
  const posts: any[] = await db.select({ id: w.vacancies.id, level: w.vacancies.level, international: w.vacancies.international, departmentCode: departments.code })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(plain)
    .limit(1000);
  let updated = 0;
  for (const p of posts) {
    const scale = p.level ? scaleFor({ level: p.level, departmentCode: p.departmentCode ?? '', international: !!p.international }, scales) : null;
    if (!scale) continue;
    const done: any[] = await db.update(w.vacancies).set({
      salaryMinMinor: Number(scale.minMinor), salaryMaxMinor: scale.maxMinor != null ? Number(scale.maxMinor) : null,
      salaryCurrency: scale.currency, salaryPeriod: scale.period,
      // The scale was approved, so the salary is: no second approval of the same figure.
      // Its review date is the scale's; any reason for approving it is on the scale.
      salaryStatus: 'approved', salaryApprovedByUserId: scale.approvedByUserId ?? null, salaryApprovedAt: scale.approvedAt ? new Date(scale.approvedAt as any) : new Date(),
      salaryReviewBy: scale.reviewBy ?? null, salaryApprovalReason: null,
      updatedAt: new Date(),
    }).where(and(eq(w.vacancies.id, p.id), plain)).returning({ id: w.vacancies.id });
    // Counted only when it took the figure: a post given pay, parts or another kind a moment ago is left.
    if (done.length) updated++;
  }
  if (updated) await writeAudit(db, ctx, { entityType: 'pay_scale', entityId: null, action: 'update', newValue: { appliedToPosts: updated } });
  return { updated };
}

// ─── Departments ────────────────────────────────────────────────────────────

export async function deskDepartments(db: DB): Promise<DepartmentRef[]> {
  return db.select({ id: departments.id, code: departments.code, name: departments.name, active: departments.active })
    .from(departments).orderBy(asc(departments.name));
}

/** Department ids for these catalogue codes, creating any the desk does not have yet (audited). */
async function departmentIds(db: DB, ctx: AuditContext, wanted: Array<{ code: string; name: string }>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const codes = [...new Set(wanted.map((d) => d.code))];
  if (!codes.length) return out;
  const had = await db.select({ id: departments.id, code: departments.code }).from(departments).where(inArray(departments.code, codes));
  for (const d of had as any[]) out.set(d.code, d.id);
  for (const code of codes) {
    if (out.has(code)) continue;
    const name = wanted.find((d) => d.code === code)!.name;
    const [row] = await db.insert(departments).values({ code, name }).onConflictDoNothing().returning({ id: departments.id });
    if (row) {
      await writeAudit(db, ctx, { entityType: 'department', entityId: row.id, action: 'create', newValue: { code, name, via: 'recruitment catalogue' } });
      out.set(code, row.id);
    } else {
      const [again] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, code)).limit(1);
      out.set(code, again.id);
    }
  }
  return out;
}

/** A department the brief did not list, added by an approver. */
export async function addDepartment(db: DB, ctx: AuditContext, input: { code: string; name: string }) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const code = clean(input.code, 30).toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  const name = clean(input.name, 120);
  if (code.length < 2 || name.length < 3) throw new RecruitmentError('bad_department', 'A department needs a code (letters and digits) and a name.');
  const [row] = await db.insert(departments).values({ code, name }).onConflictDoNothing().returning();
  if (!row) throw new RecruitmentError('department_exists', `A department with the code ${code} already exists.`);
  await writeAudit(db, ctx, { entityType: 'department', entityId: row.id, action: 'create', newValue: { code, name, via: 'recruitment' } });
  return row;
}

// ─── Creating and correcting vacancies ──────────────────────────────────────

function fieldColumns(f: VacancyFields) {
  return {
    title: f.title,
    summary: f.description.slice(0, 280),
    description: f.description,
    requirements: f.qualifications,
    responsibilities: f.responsibilities,
    qualifications: f.qualifications,
    experience: f.experience,
    skills: f.skills,
    level: f.level,
    employmentType: f.employmentType as any,
    location: [f.city, f.state, f.workArrangement === 'remote' ? 'Remote' : null, f.country].filter(Boolean).join(', '),
    country: f.country,
    state: f.state,
    city: f.city,
    workArrangement: f.workArrangement,
    international: f.international,
    openings: f.openings,
    salaryCurrency: f.salaryCurrency,
    salaryMinMinor: f.salaryMinMinor,
    salaryMaxMinor: f.salaryMaxMinor,
    salaryPeriod: f.salaryPeriod,
    reportsTo: f.reportsTo,
    authorizationRef: f.authorizationRef,
    minAge: f.minAge,
    maxAge: f.maxAge,
    minExperienceYears: f.minExperienceYears,
    requiredGrade: f.requiredGrade,
    opensOn: f.opensOn,
    closesOn: f.closesOn,
    dedupeKey: dedupeKey(f),
    payKind: f.payKind,
    durationMinMonths: f.durationMinMonths,
    durationMaxMonths: f.durationMaxMonths,
    hoursPerWeek: f.hoursPerWeek,
    trainingHoursPerWeek: f.trainingHoursPerWeek,
    schedule: f.schedule,
    acceptanceCriteria: f.acceptanceCriteria,
    learningGoals: f.learningGoals,
    supervisorName: f.supervisorName,
  };
}

/**
 * A new vacancy's row. The public address is made once, here, from the title,
 * the place and the reference's random part, and never changes afterwards —
 * correcting a title must not move a link a candidate has already shared.
 */
function vacancyValues(f: VacancyFields, deptId: number, ctx: AuditContext, extra: Record<string, unknown> = {}) {
  const ref = reference('VAC');
  const place = f.city || f.state || (f.workArrangement === 'remote' ? 'remote' : f.country);
  return {
    reference: ref,
    departmentId: deptId,
    slug: `${slugify(f.title)}-${slugify(place)}-${ref.slice(-8).toLowerCase()}`,
    ...fieldColumns(f),
    ...salaryApproval(f),
    stages: defaultStages(f.level, f.departmentCode),
    status: 'draft' as any,
    published: false,
    createdByUserId: ctx.principal.userId ?? null,
    ...extra,
  };
}

/**
 * The salary's status on a new or corrected post: approved when it IS an
 * approved pay scale (the Chief Executive approved that scale), proposed when
 * HR typed a figure, and "to be confirmed" when there is none.
 */
function salaryApproval(f: VacancyFields): Record<string, unknown> {
  if (f.salaryFromScale) {
    return { salaryStatus: 'approved', salaryApprovedByUserId: f.scaleApprovedBy ?? null, salaryApprovedAt: f.scaleApprovedAt ? new Date(f.scaleApprovedAt as any) : new Date(), salaryReviewBy: f.scaleReviewBy ?? null, salaryApprovalReason: null };
  }
  return { salaryStatus: f.salaryMinMinor != null || f.salaryMaxMinor != null ? 'proposed' : 'to_be_confirmed', salaryApprovedByUserId: null, salaryApprovedAt: null, salaryReviewBy: null, salaryApprovalReason: null };
}

async function liveDuplicate(db: DB, keyValue: string, exceptId?: number) {
  const conds: any[] = [eq(w.vacancies.dedupeKey, keyValue), notInArray(w.vacancies.status, [...ENDED] as any)];
  if (exceptId) conds.push(ne(w.vacancies.id, exceptId));
  const [dupe] = await db.select({ reference: w.vacancies.reference }).from(w.vacancies).where(and(...conds)).limit(1);
  return dupe ?? null;
}

/** One vacancy from the desk's form: a draft, never advertised. */
export async function createCatalogueVacancy(db: DB, ctx: AuditContext, raw: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const { fields, errors } = validateFields(raw, await deskDepartments(db), await approvedScales(db));
  if (!fields) throw new RecruitmentError('invalid', errors.join(' '));
  const dupe = await liveDuplicate(db, dedupeKey(fields));
  if (dupe) throw new RecruitmentError('duplicate', `The same post already exists as ${dupe.reference}. Change its openings instead of adding another.`);
  const ids = await departmentIds(db, ctx, [{ code: fields.departmentCode, name: fields.departmentName }]);
  const [row] = await db.insert(w.vacancies).values(vacancyValues(fields, ids.get(fields.departmentCode)!, ctx)).returning();
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: row.id, action: 'create', newValue: { reference: row.reference, title: row.title, openings: row.openings, status: 'draft' } });
  return row;
}

/** Correct a DRAFT. An approved vacancy is returned to draft first, so a change is never published unapproved. */
export async function updateDraftVacancy(db: DB, ctx: AuditContext, vacancyId: number, raw: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  // Locked, as the pay's parts, rules and milestones are when they change
  // (lockedPost): a correction is checked against the post as it stands.
  return db.transaction((tx: DB) => correctDraft(tx, ctx, vacancyId, raw));
}

async function correctDraft(db: DB, ctx: AuditContext, vacancyId: number, raw: Record<string, unknown>) {
  const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).for('update').limit(1);
  if (!v) throw new RecruitmentError('not_found', 'No such vacancy.');
  if (v.status !== 'draft') throw new RecruitmentError('stage', 'Only a draft can be corrected. An approver can return this vacancy to draft first.');
  const { fields, errors } = validateFields(raw, await deskDepartments(db), await approvedScales(db));
  if (!fields) throw new RecruitmentError('invalid', errors.join(' '));
  const dupe = await liveDuplicate(db, dedupeKey(fields), vacancyId);
  if (dupe) throw new RecruitmentError('duplicate', `The same post already exists as ${dupe.reference}.`);
  // The pay's parts, rules and milestones were set for how the post is paid, in
  // its currency and for its period: a correction keeps them possible, and
  // meaning what they said.
  const termsProblem = payTermsKept(v, { payKind: fields.payKind, salaryPeriod: fields.salaryPeriod, salaryCurrency: fields.salaryCurrency });
  if (termsProblem) throw new RecruitmentError('bad_terms', termsProblem);
  // A pay scale's approval is of its figure alone: pay that also has parts,
  // rules or milestones takes the scale's figure as proposed, and is approved
  // with them on the post's page.
  if (fields.salaryFromScale && payHasTerms(v)) fields.salaryFromScale = false;
  const parts = fields.payKind === 'paid' ? storedParts(v) : null;
  if (parts) {
    const problems = payPartsProblems({ currency: fields.salaryCurrency, period: fields.salaryPeriod, minMinor: fields.salaryMinMinor, maxMinor: fields.salaryMaxMinor }, parts);
    if (hasAmountParts(v.payComponents) && fields.salaryMinMinor == null && fields.salaryMaxMinor == null) {
      problems.unshift('There is no fixed pay to measure them against: enter it.');
    }
    if (problems.length) throw new RecruitmentError('bad_pay_parts', `The corrected pay no longer fits its parts: ${problems.join(' ')} Correct the parts first, or the figure.`);
  }
  // A post paid by milestone takes its pay from its milestones, whatever the form's salary boxes say.
  const ms = fields.payKind === 'milestone' ? milestonesOf(v.payComponents) : [];
  if (ms.length) Object.assign(fields, { salaryMinMinor: milestoneTotal(ms), salaryMaxMinor: milestoneTotal(ms), salaryPeriod: 'engagement', salaryFromScale: false });
  const ids = await departmentIds(db, ctx, [{ code: fields.departmentCode, name: fields.departmentName }]);
  const salaryChanged = Number(v.salaryMinMinor ?? -1) !== Number(fields.salaryMinMinor ?? -1)
    || Number(v.salaryMaxMinor ?? -1) !== Number(fields.salaryMaxMinor ?? -1)
    || (v.salaryCurrency ?? 'INR') !== fields.salaryCurrency || (v.salaryPeriod ?? null) !== fields.salaryPeriod;
  const set: Record<string, unknown> = { ...fieldColumns(fields), departmentId: ids.get(fields.departmentCode)!, updatedAt: new Date() };
  if (salaryChanged || fields.salaryFromScale) Object.assign(set, salaryApproval(fields));
  const [row] = await db.update(w.vacancies).set(set).where(eq(w.vacancies.id, vacancyId)).returning();
  // A confirmation is of what the post said when it was given: a corrected draft is confirmed again.
  const confirmed: any[] = await db.selectDistinctOn([w.vacancyReadiness.aspect], { aspect: w.vacancyReadiness.aspect, state: w.vacancyReadiness.state })
    .from(w.vacancyReadiness).where(eq(w.vacancyReadiness.vacancyId, vacancyId)).orderBy(w.vacancyReadiness.aspect, desc(w.vacancyReadiness.id));
  const undo = confirmed.filter((c) => c.state === 'confirmed');
  if (undo.length) {
    await db.insert(w.vacancyReadiness).values(undo.map((c) => ({
      vacancyId, aspect: c.aspect, state: 'withdrawn', note: 'The draft was corrected: confirm again.',
      actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
    })));
  }
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', oldValue: { title: v.title, openings: v.openings }, newValue: { title: row.title, openings: row.openings, salaryReset: salaryChanged } });
  return row;
}

// ─── Spreadsheet imports ────────────────────────────────────────────────────

export const STAGE_CHUNK = 300;
export const IMPORT_BATCH = 200;

function importRef(): string {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let r = '';
  for (const b of crypto.randomBytes(8)) r += A[b % 32];
  return `MMAKF-IMP-${new Date().getUTCFullYear()}-${r}`;
}

export async function startImport(db: DB, ctx: AuditContext, input: { filename: string; totalRows: number; header: string[] }) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const total = Number(input.totalRows);
  if (!Number.isInteger(total) || total < 1) throw new RecruitmentError('empty', 'The file has no rows under its headings.');
  if (total > 20_000) throw new RecruitmentError('too_many', 'At most 20,000 rows in one file: split it into smaller files.');
  const map = mapHeader(Array.isArray(input.header) ? input.header.map(String) : []);
  if (map.missing.length) throw new RecruitmentError('missing_columns', `The file is missing these columns: ${map.missing.join(', ')}. Download the template for the headings.`);
  const [row] = await db.insert(w.vacancyImports).values({
    ref: importRef(), filename: clean(input.filename, 160) || 'upload', status: 'staging', totalRows: total,
    uploadedByUserId: ctx.principal.userId ?? null, uploadedByLabel: ctx.principal.label ?? null,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'vacancy_import', entityId: row.id, action: 'create', newValue: { ref: row.ref, filename: row.filename, totalRows: total } });
  return { id: row.id as number, ref: row.ref as string, unknownColumns: map.unknown };
}

/** The raw cells of a row as the template's fields. */
function rawOf(cells: string[], index: Record<string, number>): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const c of COLUMNS) raw[c.key] = index[c.key] != null ? String(cells[index[c.key]] ?? '').slice(0, 8000) : '';
  return raw;
}

/**
 * Validate one chunk of rows and keep each with its errors. Each row carries
 * the number it has in the sheet (the heading is row 1). A chunk sent twice —
 * a retry after a dropped connection — is not counted twice.
 */
export async function stageRows(db: DB, ctx: AuditContext, importId: number, input: { header: string[]; rows: Array<{ n: number; c: string[] }> }) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [imp] = await db.select().from(w.vacancyImports).where(eq(w.vacancyImports.id, importId)).limit(1);
  if (!imp) throw new RecruitmentError('not_found', 'No such import.');
  if (imp.status !== 'staging') throw new RecruitmentError('stage', 'This import has already been checked.');
  const sent = Array.isArray(input.rows) ? input.rows : [];
  if (sent.length > STAGE_CHUNK) throw new RecruitmentError('chunk', `At most ${STAGE_CHUNK} rows at a time.`);
  const byNo = new Map<number, string[]>();
  for (const r of sent) {
    const n = Number(r?.n);
    if (Number.isInteger(n) && n >= 2 && n <= 2_000_000 && Array.isArray(r?.c) && !byNo.has(n)) byNo.set(n, r.c.slice(0, 60).map((x) => String(x ?? '')));
  }
  const nos = [...byNo.keys()];
  const had = nos.length ? new Set((await db.select({ n: w.vacancyImportRows.rowNo }).from(w.vacancyImportRows)
    .where(and(eq(w.vacancyImportRows.importId, importId), inArray(w.vacancyImportRows.rowNo, nos))) as any[]).map((r) => Number(r.n))) : new Set<number>();
  const fresh = nos.filter((n) => !had.has(n));
  if (imp.stagedRows + fresh.length > imp.totalRows) throw new RecruitmentError('chunk', 'More rows arrived than the file declared. Cancel this import and upload the file again.');
  const { index } = mapHeader((Array.isArray(input.header) ? input.header : []).map(String));
  const onDesk = await deskDepartments(db);
  const scales = await approvedScales(db);
  const checked = fresh.map((n) => {
    const raw = rawOf(byNo.get(n)!, index);
    const { fields, errors } = validateFields(raw, onDesk, scales);
    return { n, raw, fields, errors: [...errors], key: fields ? dedupeKey(fields) : null };
  });
  // Duplicates: within this chunk, earlier in this file, or already a live vacancy.
  const keys = [...new Set(checked.map((c) => c.key).filter(Boolean) as string[])];
  const live = keys.length ? new Set((await db.select({ k: w.vacancies.dedupeKey }).from(w.vacancies)
    .where(and(inArray(w.vacancies.dedupeKey, keys), notInArray(w.vacancies.status, [...ENDED] as any))) as any[]).map((r) => r.k)) : new Set<string>();
  const earlier = keys.length ? new Set((await db.select({ k: w.vacancyImportRows.dedupeKey }).from(w.vacancyImportRows)
    .where(and(eq(w.vacancyImportRows.importId, importId), inArray(w.vacancyImportRows.dedupeKey, keys), inArray(w.vacancyImportRows.status, ['valid', 'imported']))) as any[]).map((r) => r.k)) : new Set<string>();
  const seen = new Set<string>();
  const values = checked.map((c) => {
    let status = c.errors.length ? 'invalid' : 'valid';
    if (status === 'valid' && c.key) {
      if (live.has(c.key)) { status = 'duplicate'; c.errors.push('The same post is already on the desk (same title, department, place, level and type). Change its openings there instead.'); }
      else if (earlier.has(c.key) || seen.has(c.key)) { status = 'duplicate'; c.errors.push('The same post appears earlier in this file. Put all its openings in one row.'); }
      seen.add(c.key);
    }
    return { importId, rowNo: c.n, data: c.raw, errors: c.errors, status, dedupeKey: c.key, openings: c.fields?.openings ?? null };
  });
  if (!values.length) return { staged: 0, valid: 0, invalid: 0, alreadyStaged: had.size };
  // The rows and the counts together, or neither.
  const inserted: any[] = await db.transaction(async (tx: DB) => {
    const made: any[] = await tx.insert(w.vacancyImportRows).values(values).onConflictDoNothing().returning({ status: w.vacancyImportRows.status });
    if (made.length) {
      const ok = made.filter((v) => v.status === 'valid').length;
      await tx.update(w.vacancyImports).set({
        stagedRows: sql`${w.vacancyImports.stagedRows} + ${made.length}`,
        validRows: sql`${w.vacancyImports.validRows} + ${ok}`,
        invalidRows: sql`${w.vacancyImports.invalidRows} + ${made.length - ok}`,
        updatedAt: new Date(),
      }).where(eq(w.vacancyImports.id, importId));
    }
    return made;
  });
  const valid = inserted.filter((v) => v.status === 'valid').length;
  return { staged: inserted.length, valid, invalid: inserted.length - valid, alreadyStaged: had.size };
}

/** Every row has arrived: the import waits for HR to look at it. */
export async function finishImport(db: DB, ctx: AuditContext, importId: number) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [imp] = await db.select().from(w.vacancyImports).where(eq(w.vacancyImports.id, importId)).limit(1);
  if (!imp) throw new RecruitmentError('not_found', 'No such import.');
  if (imp.status !== 'staging') throw new RecruitmentError('stage', 'This import is not waiting to be checked.');
  if (imp.stagedRows < imp.totalRows) {
    throw new RecruitmentError('incomplete', `Only ${imp.stagedRows} of ${imp.totalRows} rows arrived. Cancel this import and upload the file again.`);
  }
  const [u] = await db.update(w.vacancyImports).set({ status: 'validated', updatedAt: new Date() })
    .where(and(eq(w.vacancyImports.id, importId), eq(w.vacancyImports.status, 'staging'))).returning();
  if (!u) throw new RecruitmentError('stage', 'This import is not waiting to be checked.');
  await writeAudit(db, ctx, { entityType: 'vacancy_import', entityId: importId, action: 'update', newValue: { status: 'validated', valid: u.validRows, invalid: u.invalidRows } });
  return u;
}

/**
 * Turn the next batch of valid rows into vacancies — drafts, or submitted for
 * approval if the uploader asked. Never published. Call again until done; an
 * interrupted import continues from where it stopped, and a second request at
 * the same time waits for the first and then finds its rows already imported.
 */
export async function importBatch(db: DB, ctx: AuditContext, importId: number, opts: { submit?: boolean } = {}) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  return db.transaction(async (tx: DB) => {
    const [imp] = await tx.select().from(w.vacancyImports).where(eq(w.vacancyImports.id, importId)).limit(1).for('update');
    if (!imp) throw new RecruitmentError('not_found', 'No such import.');
    if (!['validated', 'importing'].includes(imp.status)) {
      throw new RecruitmentError('stage', imp.status === 'imported' ? 'This import is complete.' : imp.status === 'cancelled' ? 'This import was cancelled.' : 'Check the file before importing it.');
    }
    const submit = imp.status === 'importing' ? Boolean(imp.submitOnImport) : Boolean(opts.submit);
    const now = new Date();
    const batch: any[] = await tx.select().from(w.vacancyImportRows)
      .where(and(eq(w.vacancyImportRows.importId, importId), eq(w.vacancyImportRows.status, 'valid')))
      .orderBy(asc(w.vacancyImportRows.rowNo)).limit(IMPORT_BATCH);

    // Validate again — a department may have been switched off since the check.
    const onDesk = await deskDepartments(tx);
    const scales = await approvedScales(tx);
    const ready: Array<{ rowId: number; fields: VacancyFields }> = [];
    const nowInvalid: Array<{ rowId: number; errors: string[] }> = [];
    for (const r of batch) {
      const { fields, errors } = validateFields(r.data ?? {}, onDesk, scales);
      if (fields) ready.push({ rowId: r.id, fields });
      else nowInvalid.push({ rowId: r.id, errors });
    }
    // Duplicates of live vacancies, or of another row in this batch.
    const keys = [...new Set(ready.map((x) => dedupeKey(x.fields)))];
    const live = keys.length ? new Set((await tx.select({ k: w.vacancies.dedupeKey }).from(w.vacancies)
      .where(and(inArray(w.vacancies.dedupeKey, keys), notInArray(w.vacancies.status, [...ENDED] as any))) as any[]).map((r) => r.k)) : new Set<string>();
    const seen = new Set<string>();
    const toCreate: typeof ready = [];
    const dupes: number[] = [];
    for (const x of ready) {
      const k = dedupeKey(x.fields);
      if (live.has(k) || seen.has(k)) dupes.push(x.rowId);
      else { seen.add(k); toCreate.push(x); }
    }

    let created = 0;
    let openings = 0;
    if (toCreate.length) {
      const ids = await departmentIds(tx, ctx, toCreate.map((x) => ({ code: x.fields.departmentCode, name: x.fields.departmentName })));
      const values = toCreate.map((x) => vacancyValues(x.fields, ids.get(x.fields.departmentCode)!, ctx, {
        importId, ...(submit ? { status: 'submitted', submittedAt: now } : {}),
      }));
      const made: any[] = await tx.insert(w.vacancies).values(values).returning({ id: w.vacancies.id, dedupeKey: w.vacancies.dedupeKey });
      const idByKey = new Map(made.map((m) => [m.dedupeKey, m.id]));
      const pairs = toCreate.map((x) => [x.rowId, idByKey.get(dedupeKey(x.fields))] as [number, number]).filter((p) => p[1] != null);
      if (pairs.length) {
        await tx.update(w.vacancyImportRows).set({
          status: 'imported',
          vacancyId: sql`(case ${w.vacancyImportRows.id} ${sql.join(pairs.map(([rid, vid]) => sql`when ${rid}::int then ${vid}::int`), sql` `)} end)`,
        }).where(inArray(w.vacancyImportRows.id, pairs.map((p) => p[0])));
      }
      created = made.length;
      for (const x of toCreate) openings += x.fields.openings;
    }
    if (dupes.length) {
      await tx.update(w.vacancyImportRows).set({ status: 'duplicate', errors: ['The same post was added to the desk before this row was imported.'] })
        .where(inArray(w.vacancyImportRows.id, dupes));
    }
    for (const x of nowInvalid) {
      await tx.update(w.vacancyImportRows).set({ status: 'invalid', errors: x.errors }).where(eq(w.vacancyImportRows.id, x.rowId));
    }
    const moved = dupes.length + nowInvalid.length;
    const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(w.vacancyImportRows)
      .where(and(eq(w.vacancyImportRows.importId, importId), eq(w.vacancyImportRows.status, 'valid')));
    const remaining = Number(left?.n ?? 0);
    const done = remaining === 0;
    const [u] = await tx.update(w.vacancyImports).set({
      status: done ? 'imported' : 'importing',
      submitOnImport: submit,
      importedRows: sql`${w.vacancyImports.importedRows} + ${created}`,
      importedOpenings: sql`${w.vacancyImports.importedOpenings} + ${openings}`,
      validRows: sql`${w.vacancyImports.validRows} - ${moved}`,
      invalidRows: sql`${w.vacancyImports.invalidRows} + ${moved}`,
      finishedAt: done ? now : null,
      updatedAt: now,
    }).where(eq(w.vacancyImports.id, importId)).returning();
    if (created || moved) {
      await writeAudit(tx, ctx, { entityType: 'vacancy_import', entityId: importId, action: 'update', newValue: { imported: created, openings, refused: moved, as: submit ? 'submitted' : 'draft', done } });
    }
    return { created, openings, refused: moved, remaining, done, importedRows: Number(u.importedRows), importedOpenings: Number(u.importedOpenings) };
  });
}

export async function cancelImport(db: DB, ctx: AuditContext, importId: number) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [u] = await db.update(w.vacancyImports).set({ status: 'cancelled', updatedAt: new Date() })
    .where(and(eq(w.vacancyImports.id, importId), inArray(w.vacancyImports.status, ['staging', 'validated']))).returning();
  if (!u) throw new RecruitmentError('stage', 'Only an import that has not started importing can be cancelled.');
  await writeAudit(db, ctx, { entityType: 'vacancy_import', entityId: importId, action: 'update', newValue: { status: 'cancelled' } });
  return u;
}

export async function listImports(db: DB, principal: Principal, limit = 20) {
  assertCanAnywhere(principal, 'hiring:read');
  return db.select().from(w.vacancyImports).orderBy(desc(w.vacancyImports.id)).limit(Math.min(50, limit));
}

export type ImportShow = 'problems' | 'valid' | 'imported';

export async function importDetail(db: DB, principal: Principal, importId: number, opts: { show?: ImportShow; page?: number } = {}) {
  assertCanAnywhere(principal, 'hiring:read');
  const [imp] = await db.select().from(w.vacancyImports).where(eq(w.vacancyImports.id, importId)).limit(1);
  if (!imp) return null;
  const show: ImportShow = opts.show ?? 'problems';
  const statuses = show === 'problems' ? ['invalid', 'duplicate'] : show === 'valid' ? ['valid'] : ['imported'];
  const page = Math.max(1, Math.trunc(Number(opts.page) || 1));
  const rows = await db.select().from(w.vacancyImportRows)
    .where(and(eq(w.vacancyImportRows.importId, importId), inArray(w.vacancyImportRows.status, statuses)))
    .orderBy(asc(w.vacancyImportRows.rowNo)).limit(50).offset((page - 1) * 50);
  const counts = await db.select({ status: w.vacancyImportRows.status, n: sql<number>`count(*)::int`, openings: sql<number>`coalesce(sum(${w.vacancyImportRows.openings}), 0)::int` })
    .from(w.vacancyImportRows).where(eq(w.vacancyImportRows.importId, importId)).groupBy(w.vacancyImportRows.status);
  const by: Record<string, { n: number; openings: number }> = {};
  for (const c of counts as any[]) by[c.status] = { n: Number(c.n), openings: Number(c.openings) };
  return { imp, rows: rows as any[], counts: by, show, page };
}

export async function importRow(db: DB, principal: Principal, importId: number, rowId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  const [row] = await db.select().from(w.vacancyImportRows)
    .where(and(eq(w.vacancyImportRows.importId, importId), eq(w.vacancyImportRows.id, rowId))).limit(1);
  return row ?? null;
}

/** Correct a refused row in place. A corrected row joins the import; if the import had finished, it can be resumed. */
export async function correctRow(db: DB, ctx: AuditContext, importId: number, rowId: number, raw: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [imp] = await db.select().from(w.vacancyImports).where(eq(w.vacancyImports.id, importId)).limit(1);
  if (!imp) throw new RecruitmentError('not_found', 'No such import.');
  if (!['validated', 'importing', 'imported'].includes(imp.status)) throw new RecruitmentError('stage', 'Rows can be corrected once the file has been checked.');
  const [row] = await db.select().from(w.vacancyImportRows).where(and(eq(w.vacancyImportRows.importId, importId), eq(w.vacancyImportRows.id, rowId))).limit(1);
  if (!row) throw new RecruitmentError('not_found', 'No such row.');
  if (!['invalid', 'duplicate'].includes(row.status)) throw new RecruitmentError('stage', 'Only a refused row can be corrected here.');
  const data: Record<string, string> = {};
  for (const c of COLUMNS) data[c.key] = String(raw[c.key] ?? '').slice(0, 8000);
  const { fields, errors } = validateFields(data, await deskDepartments(db), await approvedScales(db));
  let status = fields ? 'valid' : 'invalid';
  const k = fields ? dedupeKey(fields) : null;
  if (fields && k) {
    if (await liveDuplicate(db, k)) { status = 'duplicate'; errors.push('The same post is already on the desk. Change its openings there instead.'); }
    else {
      const [other] = await db.select({ id: w.vacancyImportRows.id }).from(w.vacancyImportRows)
        .where(and(eq(w.vacancyImportRows.importId, importId), eq(w.vacancyImportRows.dedupeKey, k), ne(w.vacancyImportRows.id, rowId), inArray(w.vacancyImportRows.status, ['valid', 'imported']))).limit(1);
      if (other) { status = 'duplicate'; errors.push('The same post appears in another row of this file.'); }
    }
  }
  await db.update(w.vacancyImportRows).set({ data, errors, status, dedupeKey: k, openings: fields?.openings ?? null }).where(eq(w.vacancyImportRows.id, rowId));
  if (status === 'valid') {
    await db.update(w.vacancyImports).set({
      validRows: sql`${w.vacancyImports.validRows} + 1`, invalidRows: sql`${w.vacancyImports.invalidRows} - 1`,
      ...(imp.status === 'imported' ? { status: 'importing', finishedAt: null } : {}), updatedAt: new Date(),
    }).where(eq(w.vacancyImports.id, importId));
  }
  await writeAudit(db, ctx, { entityType: 'vacancy_import', entityId: importId, action: 'update', newValue: { correctedRow: row.rowNo, status } });
  return { status, errors };
}

/** The rows that were refused, with the reasons, to correct in the spreadsheet and upload again. */
export async function rejectedRowsCsv(db: DB, principal: Principal, importId: number): Promise<string> {
  assertCanAnywhere(principal, 'hiring:read');
  const rows = await db.select().from(w.vacancyImportRows)
    .where(and(eq(w.vacancyImportRows.importId, importId), inArray(w.vacancyImportRows.status, ['invalid', 'duplicate'])))
    .orderBy(asc(w.vacancyImportRows.rowNo)).limit(20_000);
  return toCsv([
    ['Row in your file', 'Why it was refused', ...COLUMNS.map(headerLabel)],
    ...(rows as any[]).map((r) => [r.rowNo, ((r.errors as string[]) ?? []).join(' '), ...COLUMNS.map((c) => (r.data as any)?.[c.key] ?? '')]),
  ]);
}

// ─── The approval workflow ──────────────────────────────────────────────────

export const ACTIONS = {
  submit: { from: ['draft'], to: 'submitted', needs: 'hiring:write', label: 'Submit for approval' },
  review: { from: ['submitted'], to: 'under_review', needs: 'hiring:decide', label: 'Take under review' },
  approve: { from: ['submitted', 'under_review'], to: 'open', needs: 'hiring:decide', label: 'Approve' },
  return: { from: ['submitted', 'under_review', 'open'], to: 'draft', needs: 'hiring:decide', label: 'Return to draft' },
  publish: { from: ['open'], to: 'open', needs: 'hiring:decide', label: 'Publish on the careers page' },
  unpublish: { from: ['open'], to: 'open', needs: 'hiring:decide', label: 'Take off the careers page' },
  close: { from: ['open'], to: 'closed', needs: 'hiring:decide', label: 'Close' },
  fill: { from: ['open'], to: 'filled', needs: 'hiring:decide', label: 'Mark filled' },
  cancel: { from: ['draft', 'submitted', 'under_review', 'open'], to: 'withdrawn', needs: 'hiring:decide', label: 'Cancel' },
  reopen: { from: ['closed', 'filled'], to: 'open', needs: 'hiring:decide', label: 'Reopen' },
} as const;
export type Action = keyof typeof ACTIONS;
export const BULK_LIMIT = 200;
/**
 * The acts that need a reason on record. A post recruits until its headcount
 * joins or an authorised person closes it with a logged reason (owner,
 * 25 December 2026); returning and cancelling were already explained.
 */
export const NEEDS_REASON: Action[] = ['return', 'cancel', 'close', 'fill', 'reopen'];

/** Which actions a vacancy in this state offers to this principal. */
export function actionsFor(v: { status: string; published?: boolean | null }, principal: Principal | null | undefined): Action[] {
  if (!principal) return [];
  return (Object.keys(ACTIONS) as Action[]).filter((a) => {
    const spec = ACTIONS[a];
    if (!(spec.from as readonly string[]).includes(v.status)) return false;
    if (a === 'publish' && v.published) return false;
    if (a === 'unpublish' && !v.published) return false;
    return canAnywhere(principal, spec.needs as any);
  });
}

/**
 * Apply an action to one vacancy or many (at most 200 at a time). Each vacancy
 * moves only from the states the action allows; the rest are left as they
 * are and counted. Every change is audited, vacancy by vacancy, in one
 * statement; publishing also tells the federation's feed, as one publication
 * by publishVacancy() does.
 */
export async function actOnVacancies(db: DB, ctx: AuditContext, ids: number[], action: Action, note?: string | null) {
  const a = ACTIONS[action];
  if (!a) throw new RecruitmentError('action', 'Unknown action.');
  assertCanAnywhere(ctx.principal, a.needs as any);
  const list = [...new Set((ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!list.length) throw new RecruitmentError('none', 'Choose at least one vacancy.');
  if (list.length > BULK_LIMIT) throw new RecruitmentError('too_many', `At most ${BULK_LIMIT} vacancies at a time.`);
  const reason = clean(note, 300);
  if (NEEDS_REASON.includes(action) && !reason) {
    throw new RecruitmentError('note', action === 'return' || action === 'cancel'
      ? 'Say why: the person who drafted it reads the reason.'
      : 'Say why: a post is closed, filled or reopened only with a reason on record.');
  }
  const now = new Date();
  const set: Record<string, unknown> = { status: a.to, updatedAt: now };
  const where: any[] = [inArray(w.vacancies.id, list), inArray(w.vacancies.status, a.from as any)];
  // What was on the careers page before this act, so the feeds can be told it left.
  const wasLive: any[] = ['close', 'fill', 'cancel', 'return', 'unpublish'].includes(action)
    ? await db.select({ id: w.vacancies.id }).from(w.vacancies).where(and(inArray(w.vacancies.id, list), eq(w.vacancies.published, true)))
    : [];
  // THE PUBLICATION GATE (owner, 25 December 2026): only a post whose work,
  // supervisor, budget and compliance are confirmed is published. The others
  // are left where they are, with what each still needs.
  // Each refusal carries a code the desk words: 'checks' (the publication gate),
  // 'seats' (every seat joined) or 'listing' (the specialisation has a live listing).
  const blocked: Array<{ id: number; reference: string; needs: string[]; code: 'checks' | 'seats' | 'listing' }> = [];
  if (action === 'publish') {
    const candidates: any[] = await db.select({ id: w.vacancies.id, reference: w.vacancies.reference }).from(w.vacancies)
      .where(and(inArray(w.vacancies.id, list), eq(w.vacancies.status, 'open'), eq(w.vacancies.published, false)));
    const check = await publicationCheck(db, candidates.map((c) => c.id));
    const ready = candidates.filter((c) => check.get(c.id)?.ready).map((c) => c.id);
    for (const c of candidates) if (!check.get(c.id)?.ready) blocked.push({ id: c.id, reference: c.reference, needs: check.get(c.id)?.needs ?? [], code: 'checks' });
    where[0] = inArray(w.vacancies.id, ready.length ? ready : [0]);
  }
  if (action === 'submit') set.submittedAt = now;
  if (action === 'approve') { set.approvedByUserId = ctx.principal.userId ?? null; set.approvedAt = now; }
  if (action === 'publish') { delete set.status; set.published = true; set.publishedAt = now; where.push(eq(w.vacancies.published, false), sql`${w.vacancies.slug} is not null`); }
  if (action === 'unpublish') { delete set.status; set.published = false; where.push(eq(w.vacancies.published, true)); }
  if (['close', 'fill', 'cancel', 'return'].includes(action)) set.published = false;
  if (action === 'return') { set.approvedByUserId = null; set.approvedAt = null; }
  if (action === 'close' || action === 'fill' || action === 'cancel') {
    Object.assign(set, { closedReason: reason, closedAt: now, closedByUserId: ctx.principal.userId ?? null, closedManually: true });
  }
  if (action === 'reopen') {
    // A post whose every seat has joined has nothing to recruit for: add seats first.
    const closedOnes: any[] = await db.select({ id: w.vacancies.id, reference: w.vacancies.reference, openings: w.vacancies.openings }).from(w.vacancies)
      .where(and(inArray(w.vacancies.id, list), inArray(w.vacancies.status, ['closed', 'filled'] as any)));
    const seats = await seatCounts(db, closedOnes.map((c) => c.id));
    const full = closedOnes.filter((c) => (seats.get(c.id)?.joined ?? 0) >= Number(c.openings ?? 0));
    for (const c of full) blocked.push({ id: c.id, reference: c.reference, needs: ['Every seat has joined. Add seats to the post first, then reopen it.'], code: 'seats' });
    // A specialisation has one live internship listing at a time: a listing
    // whose specialisation has a live one stays closed, and of several chosen
    // together the newest reopens.
    const fullIds = new Set(full.map((c) => c.id));
    const listings: any[] = (await db.select({ id: w.vacancies.id, reference: w.vacancies.reference, code: w.vacancies.specialisationCode }).from(w.vacancies)
      .where(and(inArray(w.vacancies.id, list), eq(w.vacancies.policyListing, true), inArray(w.vacancies.status, ['closed', 'filled'] as any)))
      .orderBy(desc(w.vacancies.id))).filter((l: any) => l.code && !fullIds.has(l.id));
    const liveCodes = new Set((listings.length ? await db.select({ code: w.vacancies.specialisationCode }).from(w.vacancies)
      .where(and(eq(w.vacancies.policyListing, true), inArray(w.vacancies.specialisationCode, [...new Set(listings.map((l) => l.code))]),
        notInArray(w.vacancies.status, ['withdrawn', 'closed', 'filled'] as any))) : []).map((r: any) => r.code));
    for (const l of listings) {
      if (liveCodes.has(l.code)) blocked.push({ id: l.id, reference: l.reference, needs: ['Its specialisation has a live listing, and has one at a time: close that one first.'], code: 'listing' });
      else liveCodes.add(l.code);
    }
    const kept = blocked.filter((b) => b.code !== 'checks').map((b) => b.id);
    if (kept.length) where.push(notInArray(w.vacancies.id, kept));
    Object.assign(set, { published: false, closedReason: null, closedAt: null, closedByUserId: null, closedManually: false, mergedIntoVacancyId: null });
    // The same rule in the statement itself, for a listing reopened elsewhere meanwhile.
    where.push(sql`not (${w.vacancies.policyListing} and exists (select 1 from vacancies x where x.policy_listing
      and x.specialisation_code = ${w.vacancies.specialisationCode} and x.id <> ${w.vacancies.id} and x.status not in ('withdrawn', 'closed', 'filled')))`);
  }
  let moved: any[];
  try {
    moved = await db.update(w.vacancies).set(set).where(and(...where))
      .returning({ id: w.vacancies.id, reference: w.vacancies.reference, title: w.vacancies.title });
  } catch (err) {
    // vacancies_one_listing_uk: another press reopened a listing of the same specialisation.
    if (action === 'reopen' && isUniqueViolation(err)) throw new RecruitmentError('listing', 'A listing of that specialisation was reopened a moment ago; a specialisation has one at a time. Nothing was changed.');
    throw err;
  }
  if (moved.length) {
    const ipHash = hashIp(ctx.ip);
    await db.insert(s.auditEvents).values(moved.map((v) => ({
      actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label, actorRole: ctx.principal.bindings[0]?.role ?? null,
      actorIpHash: ipHash, entityType: 'vacancy', entityId: String(v.id),
      action: (action === 'approve' || action === 'publish' ? 'approve' : 'update') as any,
      newValue: { action, status: a.to, reference: v.reference, ...(action === 'publish' ? { published: true } : {}) },
      reason: reason || ctx.reason || null, authority: ctx.authority ?? null, requestId: ctx.requestId ?? null,
    })));
    if (action === 'publish') {
      await db.insert(s.domainEvents).values(moved.map((v) => ({
        eventType: 'VACANCY_PUBLISHED', entityType: 'vacancy', entityId: String(v.id),
        payload: { reference: v.reference, title: v.title }, classification: 'official' as any,
        actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label, occurredAt: now, publishedAt: now,
      })));
      // An 8-seat internship listing takes in the older posts of its specialisation nobody applied to (H-1).
      await mergeOnPublish(db, ctx, moved.map((v) => v.id));
    }
    // The advert left the careers page: every copy of it is told (Hiring.md: "remove closed posts from distribution").
    const left = new Set(wasLive.map((x) => x.id));
    const gone = moved.filter((v) => left.has(v.id));
    if (gone.length) {
      await db.insert(s.domainEvents).values(gone.map((v) => ({
        eventType: 'VACANCY_DISTRIBUTION_CHANGED', entityType: 'vacancy', entityId: String(v.id),
        payload: { reference: v.reference, state: action === 'unpublish' || action === 'return' ? 'unpublished' : a.to }, classification: 'official' as any,
        actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label, occurredAt: now, publishedAt: now,
      })));
    }
  }
  return { moved: moved.length, skipped: list.length - moved.length, blocked };
}

/** How the accepted market evidence judges a post's figure today, with the evidence for its band. */
export async function salarySupport(db: DB, vacancyId: number, today: string = istToday()): Promise<{ support: Support; evidence: any[] } | null> {
  const [v] = await db.select({
    level: w.vacancies.level, departmentCode: departments.code, salaryCurrency: w.vacancies.salaryCurrency, salaryPeriod: w.vacancies.salaryPeriod,
    salaryMinMinor: w.vacancies.salaryMinMinor, salaryMaxMinor: w.vacancies.salaryMaxMinor, salaryStatus: w.vacancies.salaryStatus, salaryReviewBy: w.vacancies.salaryReviewBy,
  }).from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId)).where(eq(w.vacancies.id, vacancyId)).limit(1);
  if (!v) return null;
  const evidence = await bandEvidence(db, { level: levelKey(v.level) ?? String(v.level ?? ''), departmentCode: v.departmentCode });
  const support = judge({ currency: v.salaryCurrency, period: v.salaryPeriod, minMinor: v.salaryMinMinor == null ? null : Number(v.salaryMinMinor), maxMinor: v.salaryMaxMinor == null ? null : Number(v.salaryMaxMinor) },
    evidence, today, v.salaryStatus === 'approved' ? v.salaryReviewBy : null);
  return { support, evidence };
}

/**
 * Approve a vacancy's salary — a separate act from approving the vacancy. A
 * figure the accepted market evidence does not back is held: approving it
 * needs a written reason, which is kept with it. Either way the figure is
 * reviewed again in six months.
 */
export async function approveSalary(db: DB, ctx: AuditContext, vacancyId: number, reason?: unknown, today: string = istToday(), seen?: unknown) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  await db.transaction(async (tx: DB) => {
    // Locked, so the pay approved is the pay read here; the form's code says it is also the pay the approver read.
    const [v] = await tx.select().from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).for('update').limit(1);
    if (!v) throw new RecruitmentError('not_found', 'No such vacancy.');
    if ((ENDED as readonly string[]).includes(v.status)) throw new RecruitmentError('stage', 'This vacancy has ended.');
    if (v.salaryMinMinor == null && v.salaryMaxMinor == null) throw new RecruitmentError('no_salary', 'There is no salary figure to approve: until there is, the careers page says "To be confirmed".');
    const saw = clean(seen, 64);
    if (saw && saw !== payFingerprint(v)) {
      throw new RecruitmentError('changed', v.salaryStatus === 'approved'
        ? 'The pay changed after this page was opened, and it has been approved as it reads now. Read it again.'
        : 'The pay changed after this page was opened. Read it again, then approve it.');
    }
    if (v.salaryStatus === 'approved') return;
    if (v.payKind === 'milestone') {
      const total = milestoneTotal(milestonesOf(v.payComponents));
      if (!total) throw new RecruitmentError('out_of_step', 'Set out the milestones first: a post paid by milestone is paid their total.');
      if (Number(v.salaryMinMinor ?? v.salaryMaxMinor) !== total || Number(v.salaryMaxMinor ?? v.salaryMinMinor) !== total || v.salaryPeriod !== 'engagement') {
        throw new RecruitmentError('out_of_step', 'The pay is not the milestones\' total: save the milestones again, then approve it.');
      }
    }
    const { support } = (await salarySupport(tx, vacancyId, today))!;
    const why = clean(reason, 600);
    if (support.state !== 'supported' && why.length < REASON_MIN) throw new RecruitmentError('pay_held', heldText(support));
    const reviewBy = reviewDateFrom(today);
    await tx.update(w.vacancies).set({
      salaryStatus: 'approved', salaryApprovedByUserId: ctx.principal.userId ?? null, salaryApprovedAt: new Date(),
      salaryApprovalReason: why || null, salaryReviewBy: reviewBy, updatedAt: new Date(),
    }).where(eq(w.vacancies.id, vacancyId));
    await writeAudit(tx, why ? { ...ctx, reason: why } : ctx, {
      entityType: 'vacancy', entityId: vacancyId, action: 'approve',
      newValue: { salaryApproved: true, currency: v.salaryCurrency, minMinor: v.salaryMinMinor, maxMinor: v.salaryMaxMinor, period: v.salaryPeriod, backing: support.state, reviewBy },
    });
  });
}

/** Keys sorted all the way down, so the same pay always reads the same. */
const canonical = (x: unknown): unknown => (Array.isArray(x) ? x.map(canonical)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, canonical((x as any)[k])])) : x);

/**
 * A short code for a post's pay as an approver reads it: how it is paid, the
 * figure, its currency and period, and its parts, rules and milestones. The
 * approval form carries it, and approving refuses when the pay no longer matches.
 */
export function payFingerprint(v: { payKind?: string | null; salaryMinMinor?: unknown; salaryMaxMinor?: unknown; salaryCurrency?: string | null; salaryPeriod?: string | null; payComponents?: unknown }) {
  const n = (x: unknown) => (x == null ? null : Number(x));
  return sha256(JSON.stringify(canonical([v.payKind ?? null, n(v.salaryMinMinor), n(v.salaryMaxMinor), v.salaryCurrency ?? null, v.salaryPeriod ?? null, v.payComponents ?? null]))).slice(0, 24);
}

/** Whether a post's pay holds parts, rules or milestones as well as its figure. */
export function payHasTerms(v: { payComponents?: unknown }) {
  return storedParts(v) != null || rulesOf(v.payComponents) != null || milestonesOf(v.payComponents).length > 0;
}

// ─── The parts of a post's pay ──────────────────────────────────────────────

const PART_TEXT_MAX = 400;

/** A post's pay parts as stored (vacancies.pay_components), read defensively: anything malformed is left out. */
export function payPartsOf(v: { payComponents?: unknown }): PayParts {
  const p: any = v.payComponents && typeof v.payComponents === 'object' ? v.payComponents : {};
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);
  const txt = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, PART_TEXT_MAX) : null);
  return {
    variableMaxMinor: num(p.variableMaxMinor), variableBasis: txt(p.variableBasis), commission: txt(p.commission),
    benefits: txt(p.benefits), targetMinor: num(p.targetMinor), maxAttainableMinor: num(p.maxAttainableMinor),
  };
}

const partsEmpty = (p: PayParts) => Object.values(p).every((x) => x == null || x === '');

/** The pay periods a plan for variable pay can cover (src/db/pay-records.ts createPlan). */
const RULE_PERIODS = ['month', 'year'];

/** The post, locked until the transaction ends: its pay's parts, rules and milestones share one column. */
async function lockedPost(tx: DB, vacancyId: number) {
  const [v] = await tx.select().from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).for('update').limit(1);
  if (!v) throw new RecruitmentError('not_found', 'No such vacancy.');
  if ((ENDED as readonly string[]).includes(v.status)) throw new RecruitmentError('stage', 'This vacancy has ended.');
  return v;
}

/**
 * Pay approved or budgeted on a live post is changed by someone who can
 * approve it again: a change undoes the approval, and the careers page would
 * say "To be confirmed" while the post still takes applications.
 */
async function liveGuard(tx: DB, ctx: AuditContext, v: any) {
  if (!v.published || v.status !== 'open' || canAnywhere(ctx.principal, 'hiring:decide')) return;
  const budgeted = (await confirmedAspects(tx, [v.id])).get(v.id)?.has('budget') ?? false;
  if (v.salaryStatus === 'approved' || budgeted) {
    throw new RecruitmentError('approver', 'This post is live with its pay approved, so its pay is changed by someone who can approve it again, such as an HR officer.');
  }
}

/** A confirmation is of what the post said when it was given: a changed amount withdraws the budget's. */
async function withdrawBudget(tx: DB, ctx: AuditContext, vacancyId: number, note: string) {
  if (!(await confirmedAspects(tx, [vacancyId])).get(vacancyId)?.has('budget')) return false;
  await tx.insert(w.vacancyReadiness).values({
    vacancyId, aspect: 'budget', state: 'withdrawn', note, actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
  });
  return true;
}

/** The lines the post's page shows under its pay: only for a paid post whose pay is approved. */
export function publicPayParts(v: { payKind?: string | null; salaryStatus?: string | null; salaryCurrency?: string | null; salaryPeriod?: string | null; payComponents?: unknown }) {
  if (v.payKind !== 'paid' || v.salaryStatus !== 'approved') return [];
  return payPartsLines(v.salaryCurrency || 'INR', v.salaryPeriod && v.salaryPeriod in PERIOD_WORDS ? v.salaryPeriod : '', payPartsOf(v));
}

/**
 * Set the parts of a post's pay beyond its fixed range (owner's specification
 * of 25 December 2026, Compensation): variable pay from zero and what it is
 * paid for, commission, benefits, the figure at target and the most the post
 * can earn, in the post's own currency and period. They are part of the pay:
 * changing them undoes its approval, as changing the figure does, and on a
 * live post whose pay is approved only someone who can approve it changes them.
 */
export async function setPayParts(db: DB, ctx: AuditContext, vacancyId: number, input: {
  variableMax?: unknown; variableBasis?: unknown; commission?: unknown; benefits?: unknown; target?: unknown; maxAttainable?: unknown;
}) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  return db.transaction(async (tx: DB) => {
    const v = await lockedPost(tx, vacancyId);
    if (v.payKind !== 'paid') {
      throw new RecruitmentError('bad_pay_parts', v.payKind === 'milestone' ? 'A post paid by milestone is paid its milestones\' fees, so its pay has no other parts.' : 'An unpaid post has no pay to divide into parts.');
    }
    const amount = (x: unknown, what: string) => {
      const m = majorToMinor(x);
      if (m != null && Number.isNaN(m)) throw new RecruitmentError('bad_pay_parts', `The ${what} is not an amount: write digits, such as 5000.`);
      return m;
    };
    const parts: PayParts = {
      variableMaxMinor: amount(input.variableMax, 'variable pay'),
      variableBasis: cleanText(input.variableBasis, PART_TEXT_MAX) || null,
      commission: cleanText(input.commission, PART_TEXT_MAX) || null,
      benefits: cleanText(input.benefits, PART_TEXT_MAX) || null,
      targetMinor: amount(input.target, 'pay at target'),
      maxAttainableMinor: amount(input.maxAttainable, 'most the post can earn'),
    };
    const hasFigure = v.salaryMinMinor != null || v.salaryMaxMinor != null;
    const problems = payPartsProblems({ currency: v.salaryCurrency, period: v.salaryPeriod, minMinor: v.salaryMinMinor == null ? null : Number(v.salaryMinMinor), maxMinor: v.salaryMaxMinor == null ? null : Number(v.salaryMaxMinor) }, parts);
    if ((parts.targetMinor != null || parts.maxAttainableMinor != null || parts.variableMaxMinor != null) && !hasFigure) {
      problems.unshift('Enter the fixed pay first: the other parts are measured against it.');
    }
    const variable = (parts.variableMaxMinor ?? 0) > 0;
    // Variable pay is shared out one pay period at a time, under rules set out with the post.
    if (variable && hasFigure && !RULE_PERIODS.includes(String(v.salaryPeriod ?? ''))) {
      problems.push('Variable pay is earned a month or a year at a time, so it needs fixed pay given by the month or the year.');
    }
    if (!variable && variableMaxOf(v.payComponents) && rulesOf(v.payComponents)) {
      problems.push('This post sets out rules for sharing out its variable pay. Remove them first, under “How the variable pay is earned”, then take the variable pay off.');
    }
    if (problems.length) throw new RecruitmentError('bad_pay_parts', problems.join(' '));
    const next = partsEmpty(parts) ? null : parts;
    const before = storedParts(v);
    if (JSON.stringify(before) === JSON.stringify(next)) return { changed: false, approvalUndone: false };
    await liveGuard(tx, ctx, v);
    const approvalUndone = v.salaryStatus === 'approved';
    const amounts = (p: PayParts | null) => JSON.stringify([p?.variableMaxMinor ?? null, p?.targetMinor ?? null, p?.maxAttainableMinor ?? null]);
    const budgetUndone = amounts(before) !== amounts(next)
      && await withdrawBudget(tx, ctx, vacancyId, 'The variable pay, the pay at target or the most the post can earn changed: confirm the budget again.');
    await tx.update(w.vacancies).set({
      payComponents: withTerms(next, v.payComponents),
      ...(approvalUndone ? UNAPPROVED : {}),
      updatedAt: new Date(),
    }).where(eq(w.vacancies.id, vacancyId));
    await writeAudit(tx, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', oldValue: { payParts: before }, newValue: { payParts: next, salaryReset: approvalUndone, budgetUndone } });
    return { changed: true, approvalUndone };
  });
}

/** What undoing a pay approval sets: the figure stays, proposed again. */
const UNAPPROVED = { salaryStatus: 'proposed', salaryApprovedByUserId: null, salaryApprovedAt: null, salaryApprovalReason: null, salaryReviewBy: null } as const;

/** The post's stored parts, or null when it has none. */
const storedParts = (v: { payComponents?: unknown }): PayParts | null => (v.payComponents && !partsEmpty(payPartsOf(v)) ? payPartsOf(v) : null);

/**
 * vacancies.pay_components as stored: the pay parts, with the post's incentive
 * rules and milestones kept beside them. A key left out of `terms` keeps its
 * stored value, so setting one never drops the others.
 */
function withTerms(parts: PayParts | null, stored: unknown, terms: { incentive?: IncentiveRules | null; milestones?: MilestoneTerm[] } = {}) {
  const incentive = 'incentive' in terms ? terms.incentive : rulesOf(stored);
  const milestones = 'milestones' in terms ? terms.milestones : milestonesOf(stored);
  const out: Record<string, unknown> = { ...(parts ?? {}) };
  if (incentive) out.incentive = incentive;
  if (milestones?.length) out.milestones = milestones;
  return Object.keys(out).length ? out : null;
}

type FormColumn = unknown[] | undefined;
const cell = (a: FormColumn, i: number) => (Array.isArray(a) ? a[i] : undefined);
const rowsIn = (...cols: FormColumn[]) => Math.max(0, ...cols.map((a) => (Array.isArray(a) ? a.length : 0)));

/**
 * Set how a post's variable pay is earned (owner's specification of 25
 * December 2026: "Define task weights, evidence, deadlines, reviewer, partial
 * credit, quality and payout rules in advance"). The rules are part of the
 * pay: changing them undoes its approval, and the job page shows them once
 * the pay is approved. Clearing them takes them off, and the publication
 * gate asks for them again while the post has variable pay.
 */
export async function setIncentiveRules(db: DB, ctx: AuditContext, vacancyId: number, input: {
  title?: unknown[]; weight?: unknown[]; evidence?: unknown[]; deadline?: unknown[]; credit?: unknown[];
  reviewer?: unknown; partlyPercent?: unknown; latePercent?: unknown; payout?: unknown; payWithinDays?: unknown; appealDays?: unknown;
  clear?: boolean;
}) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  return db.transaction(async (tx: DB) => {
    const v = await lockedPost(tx, vacancyId);
    if (v.payKind !== 'paid') throw new RecruitmentError('bad_terms', v.payKind === 'milestone' ? 'A post paid by milestone sets out its milestones instead.' : 'An unpaid post has no variable pay.');
    let rules: IncentiveRules | null = null;
    if (!input.clear) {
      if (!variableMaxOf(v.payComponents)) throw new RecruitmentError('bad_terms', 'Set the variable pay first, under the parts of the pay: these rules share it out.');
      // Each person's plan covers one of the post's pay periods.
      if (!RULE_PERIODS.includes(String(v.salaryPeriod ?? ''))) throw new RecruitmentError('bad_terms', 'The rules share out variable pay a month or a year at a time: give the fixed pay by the month or the year first.');
      const tasks: RuleTask[] = [];
      for (let i = 0; i < rowsIn(input.title, input.weight, input.evidence, input.deadline); i++) {
        const title = cleanText(cell(input.title, i), 160);
        const weight = cleanText(cell(input.weight, i), 12);
        const evidence = cleanText(cell(input.evidence, i), TERM_TEXT_MAX);
        const deadline = cleanText(cell(input.deadline, i), 160);
        if (!title && !weight && !evidence && !deadline) continue;
        tasks.push({ title, weight: whole(weight), evidence, deadline, credit: cell(input.credit, i) === 'proportional' ? 'proportional' : 'none' });
      }
      if (tasks.length > MAX_TASKS) throw new RecruitmentError('bad_terms', `At most ${MAX_TASKS} tasks.`);
      rules = rulesOf({ incentive: {
        tasks, reviewer: cleanText(input.reviewer, 160), payout: cleanText(input.payout, TERM_TEXT_MAX),
        partlyPercent: whole(cleanText(input.partlyPercent, 12)), latePercent: whole(cleanText(input.latePercent, 12)),
        payWithinDays: whole(cleanText(input.payWithinDays, 12)), appealDays: whole(cleanText(input.appealDays, 12)),
      } })!;
      const problems = rulesProblems(rules);
      if (problems.length) throw new RecruitmentError('bad_terms', problems.join(' '));
    }
    const before = rulesOf(v.payComponents);
    if (JSON.stringify(before) === JSON.stringify(rules)) return { changed: false, approvalUndone: false };
    // Rules with no variable pay to share out are shown nowhere, so taking them off changes nothing anyone was told.
    const shown = variableMaxOf(v.payComponents) != null;
    if (shown) await liveGuard(tx, ctx, v);
    const approvalUndone = shown && v.salaryStatus === 'approved';
    await tx.update(w.vacancies).set({
      payComponents: withTerms(storedParts(v), v.payComponents, { incentive: rules }),
      ...(approvalUndone ? UNAPPROVED : {}),
      updatedAt: new Date(),
    }).where(eq(w.vacancies.id, vacancyId));
    await writeAudit(tx, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', oldValue: { incentive: before }, newValue: { incentive: rules, salaryReset: approvalUndone } });
    return { changed: true, approvalUndone };
  });
}

/**
 * Set an independent contract's milestones (owner's specification of 25
 * December 2026: "For genuine independent contracts disclose milestone fees,
 * acceptance, revisions and settlement"). Their total becomes the post's pay,
 * for the engagement and in the post's currency, proposed again for approval.
 * A contract keeps the milestones its offer was made on (job_offers.pay_terms):
 * a later change is for later hires.
 */
export async function setMilestones(db: DB, ctx: AuditContext, vacancyId: number, input: {
  title?: unknown[]; fee?: unknown[]; acceptance?: unknown[]; revisions?: unknown[]; reviewDays?: unknown[]; payWithinDays?: unknown[];
}) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  return db.transaction(async (tx: DB) => {
    const v = await lockedPost(tx, vacancyId);
    if (v.payKind !== 'milestone') throw new RecruitmentError('bad_terms', 'Only a post paid by milestone has milestones. Change how it is paid first.');
    // The fees are paid in the post's currency, and each contract's records carry it.
    if (!/^[A-Z]{3}$/.test(v.salaryCurrency || 'INR')) {
      throw new RecruitmentError('bad_terms', `The post's currency, “${v.salaryCurrency}”, is not a three-letter code such as INR or USD. Correct it on the post, then set out the milestones.`);
    }
    const rows: any[] = [];
    const problems: string[] = [];
    const badFee = new Set<string>();
    for (let i = 0; i < rowsIn(input.title, input.fee, input.acceptance); i++) {
      const title = cleanText(cell(input.title, i), 160);
      const feeText = cleanText(cell(input.fee, i), 30);
      const acceptance = cleanText(cell(input.acceptance, i), TERM_TEXT_MAX);
      if (!title && !feeText && !acceptance) continue;
      const fee = majorToMinor(feeText);
      if (fee != null && Number.isNaN(fee)) {
        problems.push(`Milestone ${rows.length + 1}: the fee is not an amount: write digits, such as 40000.`);
        badFee.add(`Milestone ${rows.length + 1}: enter its fee.`);
      }
      rows.push({ title, feeMinor: fee == null || Number.isNaN(fee) ? Number.NaN : fee, acceptance,
        revisions: whole(cleanText(cell(input.revisions, i), 12)), reviewDays: whole(cleanText(cell(input.reviewDays, i), 12)), payWithinDays: whole(cleanText(cell(input.payWithinDays, i), 12)) });
    }
    if (rows.length > MAX_MILESTONES) throw new RecruitmentError('bad_terms', `At most ${MAX_MILESTONES} milestones.`);
    const milestones = milestonesOf({ milestones: rows });
    if (milestones.length) problems.push(...milestoneProblems(milestones).filter((p) => !badFee.has(p)));
    if (problems.length) throw new RecruitmentError('bad_terms', problems.join(' '));
    const before = milestonesOf(v.payComponents);
    const total = milestoneTotal(milestones);
    // The post's pay is its milestones' total, for the engagement: saving them puts it in step, even when they are unchanged.
    const inStep = total
      ? Number(v.salaryMinMinor ?? -1) === total && Number(v.salaryMaxMinor ?? -1) === total && v.salaryPeriod === 'engagement'
      : v.salaryMinMinor == null && v.salaryMaxMinor == null;
    const termsChanged = JSON.stringify(before) !== JSON.stringify(milestones) || !inStep;
    // A post paid by milestone is paid their fees and nothing else: pay parts or rules kept from when it was paid otherwise are dropped.
    const dropped = { payParts: storedParts(v), incentive: rulesOf(v.payComponents) };
    const dropping = dropped.payParts != null || dropped.incentive != null;
    if (!termsChanged && !dropping) return { changed: false, approvalUndone: false, totalMinor: total };
    if (termsChanged) await liveGuard(tx, ctx, v);
    const approvalUndone = termsChanged && v.salaryStatus === 'approved';
    const budgetUndone = !inStep && await withdrawBudget(tx, ctx, vacancyId,
      `The pay changed to the milestones' total, ${total ? `${money(total, v.salaryCurrency || 'INR')} for the engagement` : 'nothing'}: confirm the budget again.`);
    await tx.update(w.vacancies).set({
      payComponents: withTerms(null, null, { incentive: null, milestones }),
      ...(termsChanged ? {
        salaryMinMinor: total || null, salaryMaxMinor: total || null, salaryPeriod: total ? 'engagement' : v.salaryPeriod,
        ...UNAPPROVED, salaryStatus: total ? 'proposed' : 'to_be_confirmed',
      } : {}),
      updatedAt: new Date(),
    }).where(eq(w.vacancies.id, vacancyId));
    await writeAudit(tx, ctx, {
      entityType: 'vacancy', entityId: vacancyId, action: 'update',
      oldValue: { milestones: before, ...(dropping ? { dropped } : {}) },
      newValue: { milestones, totalMinor: total, salaryReset: approvalUndone, budgetUndone },
    });
    return { changed: true, approvalUndone, totalMinor: total };
  });
}

/** The job page's lines for how the pay is earned: only for a paid post whose pay is approved. */
export function publicPayTerms(v: { payKind?: string | null; salaryStatus?: string | null; salaryCurrency?: string | null; salaryPeriod?: string | null; payComponents?: unknown }) {
  const none = { incentive: [] as Array<{ label: string; text: string }>, milestones: [] as Array<{ label: string; text: string }> };
  if (v.payKind === 'unpaid' || v.salaryStatus !== 'approved') return none;
  const currency = v.salaryCurrency || 'INR';
  const rules = rulesOf(v.payComponents);
  const max = variableMaxOf(v.payComponents);
  return {
    incentive: v.payKind === 'paid' && rules && max ? rulesLines(rules, currency, v.salaryPeriod && v.salaryPeriod in PERIOD_WORDS ? v.salaryPeriod : '', max) : [],
    milestones: v.payKind === 'milestone' ? milestoneLines(milestonesOf(v.payComponents), currency) : [],
  };
}

/** Set a vacancy's own stages (kept in the catalogue's order; the first and last stages always stay). */
export async function setStages(db: DB, ctx: AuditContext, vacancyId: number, stages: string[]) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const chosen = STAGE_ORDER.filter((st) => stages.includes(st) || FIXED_STAGES.includes(st));
  const [row] = await db.update(w.vacancies).set({ stages: chosen, updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId)).returning({ id: w.vacancies.id });
  if (!row) throw new RecruitmentError('not_found', 'No such vacancy.');
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { stages: chosen } });
  return chosen;
}

// ─── The desk's lists and dashboard ─────────────────────────────────────────

export const DESK_PAGE = 50;

export async function deskVacancies(db: DB, principal: Principal, opts: { status?: string; q?: string; importId?: number; page?: number } = {}) {
  assertCanAnywhere(principal, 'hiring:read');
  const conds: any[] = [];
  if (opts.status === 'published') conds.push(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, true));
  else if (opts.status === 'approved') conds.push(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, false));
  else if (opts.status === 'cancelled') conds.push(eq(w.vacancies.status, 'withdrawn'));
  else if (opts.status === 'pending') conds.push(inArray(w.vacancies.status, ['submitted', 'under_review'] as any));
  else if (opts.status === 'paused') conds.push(eq(w.vacancies.status, 'open'), or(isNotNull(w.vacancies.pausedAt), isNotNull(w.vacancies.holdReason)));
  else if (opts.status === 'listings') conds.push(eq(w.vacancies.policyListing, true));
  else if (opts.status && opts.status in STATUS_FILTERS && opts.status !== 'all') conds.push(eq(w.vacancies.status, opts.status as any));
  if (opts.importId) conds.push(eq(w.vacancies.importId, opts.importId));
  const q = clean(opts.q, 80);
  if (q) conds.push(or(sql`${w.vacancies.title} ilike ${likeAny(q)}`, sql`${w.vacancies.reference} ilike ${likeAny(q)}`, sql`${w.vacancies.state} ilike ${likeAny(q)}`, sql`${w.vacancies.city} ilike ${likeAny(q)}`));
  const page = Math.max(1, Math.trunc(Number(opts.page) || 1));
  const where = conds.length ? and(...conds) : undefined;
  const base = db.select({
    id: w.vacancies.id, reference: w.vacancies.reference, title: w.vacancies.title, slug: w.vacancies.slug, status: w.vacancies.status,
    published: w.vacancies.published, openings: w.vacancies.openings, closesOn: w.vacancies.closesOn, level: w.vacancies.level,
    state: w.vacancies.state, city: w.vacancies.city, country: w.vacancies.country, salaryStatus: w.vacancies.salaryStatus,
    salaryMinMinor: w.vacancies.salaryMinMinor, salaryMaxMinor: w.vacancies.salaryMaxMinor, salaryCurrency: w.vacancies.salaryCurrency,
    salaryPeriod: w.vacancies.salaryPeriod, departmentName: departments.name,
    pausedAt: w.vacancies.pausedAt, holdReason: w.vacancies.holdReason, payKind: w.vacancies.payKind, policyListing: w.vacancies.policyListing,
    applications: sql<number>`(select count(*)::int from job_applications ja where ja.vacancy_id = ${w.vacancies.id})`,
  }).from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId));
  const rows = await (where ? base.where(where) : base).orderBy(desc(w.vacancies.id)).limit(DESK_PAGE).offset((page - 1) * DESK_PAGE);
  const countQ = db.select({ n: sql<number>`count(*)::int`, openings: sql<number>`coalesce(sum(${w.vacancies.openings}), 0)::int` }).from(w.vacancies);
  const [{ n, openings }] = await (where ? countQ.where(where) : countQ);
  return { rows: rows as any[], total: Number(n), openings: Number(openings), page, pages: Math.max(1, Math.ceil(Number(n) / DESK_PAGE)) };
}

/**
 * EVERY APPLICATION, ACROSS EVERY POST (owner, 29 November 2026: "where people
 * are applying, I can't see"). Applicants were reachable only by opening the
 * right vacancy, one of 1,600. This is the list: newest first, searchable by
 * name, email, phone, reference or post, filtered by where they stand.
 */
export const APPLICATION_FILTERS = {
  open: 'In progress', new: 'New, not yet screened', offered: 'Offered', accepted: 'Hired', closed: 'Closed', all: 'All',
} as const;
export async function deskApplications(db: DB, principal: Principal, opts: { status?: string; q?: string; page?: number } = {}) {
  assertCanAnywhere(principal, 'hiring:read');
  const conds: any[] = [];
  const st = opts.status && opts.status in APPLICATION_FILTERS ? opts.status : 'open';
  if (st === 'open') conds.push(inArray(w.jobApplications.status, ['received', 'screening', 'shortlisted', 'interviewing', 'offered'] as any));
  else if (st === 'new') conds.push(eq(w.jobApplications.status, 'received' as any));
  else if (st === 'offered') conds.push(eq(w.jobApplications.status, 'offered' as any));
  else if (st === 'accepted') conds.push(eq(w.jobApplications.status, 'accepted' as any));
  else if (st === 'closed') conds.push(inArray(w.jobApplications.status, ['rejected', 'withdrawn', 'declined'] as any));
  const q = clean(opts.q, 80);
  if (q) {
    const like = likeAny(q);
    conds.push(or(
      sql`${w.jobApplications.applicantName} ilike ${like}`, sql`${w.jobApplications.applicantEmail} ilike ${like}`,
      sql`${w.jobApplications.applicantPhone} ilike ${like}`, sql`${w.jobApplications.reference} ilike ${like}`,
      sql`${w.vacancies.title} ilike ${like}`, sql`${w.vacancies.city} ilike ${like}`, sql`${w.vacancies.state} ilike ${like}`,
    ));
  }
  const page = Math.max(1, Math.trunc(Number(opts.page) || 1));
  const where = conds.length ? and(...conds) : undefined;
  const base = db.select({
    id: w.jobApplications.id, reference: w.jobApplications.reference, status: w.jobApplications.status, stage: w.jobApplications.stage,
    applicantName: w.jobApplications.applicantName, applicantEmail: w.jobApplications.applicantEmail, applicantPhone: w.jobApplications.applicantPhone,
    karateGrade: w.jobApplications.karateGrade, fitScore: w.jobApplications.fitScore, meetsRequirements: w.jobApplications.meetsRequirements,
    createdAt: w.jobApplications.createdAt,
    vacancyId: w.vacancies.id, title: w.vacancies.title, city: w.vacancies.city, state: w.vacancies.state, country: w.vacancies.country,
  }).from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId));
  const rows = await (where ? base.where(where) : base).orderBy(desc(w.jobApplications.id)).limit(DESK_PAGE).offset((page - 1) * DESK_PAGE);
  const countQ = db.select({ n: sql<number>`count(*)::int` }).from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId));
  const [{ n }] = await (where ? countQ.where(where) : countQ);
  return { rows: rows as any[], total: Number(n), page, pages: Math.max(1, Math.ceil(Number(n) / DESK_PAGE)), status: st };
}

/** The newest applications, for the overview. */
export async function latestApplications(db: DB, principal: Principal, limit = 8) {
  return (await deskApplications(db, principal, { status: 'all' })).rows.slice(0, limit);
}

/** One vacancy with everything the desk shows about it. */
export async function deskVacancy(db: DB, principal: Principal, vacancyId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  const [r] = await db.select({ v: w.vacancies, departmentName: departments.name, departmentCode: departments.code })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(eq(w.vacancies.id, vacancyId)).limit(1);
  if (!r) return null;
  // Shown as "Name, Title" — so HR sees a decision was the Chief Executive's (src/db/deciders.ts).
  const names = await describeDeciders(db, [r.v.createdByUserId, r.v.approvedByUserId, r.v.salaryApprovedByUserId]);
  const label = (id: number | null) => (id != null ? names.get(id)?.label ?? null : null);
  return {
    ...r.v, departmentName: r.departmentName, departmentCode: r.departmentCode,
    createdBy: label(r.v.createdByUserId), approvedBy: label(r.v.approvedByUserId), salaryApprovedBy: label(r.v.salaryApprovedByUserId),
  };
}

/** The applicants for a vacancy, with their stage and interviews, for the desk. */
export async function deskApplicants(db: DB, principal: Principal, vacancyId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  const apps: any[] = await db.select({
    id: w.jobApplications.id, reference: w.jobApplications.reference, applicantName: w.jobApplications.applicantName,
    applicantEmail: w.jobApplications.applicantEmail, applicantPhone: w.jobApplications.applicantPhone,
    yearsExperience: w.jobApplications.yearsExperience, currentEmployer: w.jobApplications.currentEmployer,
    city: w.jobApplications.city, state: w.jobApplications.state, education: w.jobApplications.education,
    experienceSummary: w.jobApplications.experienceSummary, coverNote: w.jobApplications.coverNote,
    status: w.jobApplications.status, stage: w.jobApplications.stage, createdAt: w.jobApplications.createdAt,
    dateOfBirth: w.jobApplications.dateOfBirth, karateGrade: w.jobApplications.karateGrade,
    fitScore: w.jobApplications.fitScore, fitNotes: w.jobApplications.fitNotes, meetsRequirements: w.jobApplications.meetsRequirements,
    waitlistedAt: w.jobApplications.waitlistedAt, termsSnapshot: w.jobApplications.termsSnapshot,
  }).from(w.jobApplications).where(eq(w.jobApplications.vacancyId, vacancyId))
    .orderBy(sql`${w.jobApplications.fitScore} desc nulls last`, desc(w.jobApplications.id)).limit(500);
  const ids = apps.map((a) => a.id);
  const interviews: any[] = ids.length ? await db.select().from(w.interviews).where(inArray(w.interviews.applicationId, ids)).orderBy(asc(w.interviews.round)) : [];
  const offers: any[] = ids.length ? await db.select().from(w.jobOffers).where(inArray(w.jobOffers.applicationId, ids)) : [];
  return apps.map((a) => ({
    ...a,
    interviews: interviews.filter((i) => i.applicationId === a.id),
    offer: offers.find((o) => o.applicationId === a.id && ['draft', 'issued', 'accepted'].includes(o.status)) ?? null,
  }));
}

export async function hiringDashboard(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'hiring:read');
  const byStatus: any[] = await db.select({ status: w.vacancies.status, published: w.vacancies.published, n: sql<number>`count(*)::int`, openings: sql<number>`coalesce(sum(${w.vacancies.openings}), 0)::int` })
    .from(w.vacancies).groupBy(w.vacancies.status, w.vacancies.published);
  const sum = (pred: (r: any) => boolean, f: 'n' | 'openings') => byStatus.filter(pred).reduce((t, r) => t + Number(r[f]), 0);
  const apps: any[] = await db.select({ status: w.jobApplications.status, stage: w.jobApplications.stage, n: sql<number>`count(*)::int` })
    .from(w.jobApplications).groupBy(w.jobApplications.status, w.jobApplications.stage);
  const byDept: any[] = await db.select({ name: departments.name, n: sql<number>`count(${w.jobApplications.id})::int` })
    .from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .groupBy(departments.name).orderBy(desc(sql`count(${w.jobApplications.id})`)).limit(8);
  const byState: any[] = await db.select({ state: w.vacancies.state, n: sql<number>`count(${w.jobApplications.id})::int` })
    .from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .groupBy(w.vacancies.state).orderBy(desc(sql`count(${w.jobApplications.id})`)).limit(8);
  const today = istToday();
  const soon = istToday(new Date(Date.now() + 14 * 86_400_000));
  const closing: any[] = await db.select({ id: w.vacancies.id, title: w.vacancies.title, reference: w.vacancies.reference, closesOn: w.vacancies.closesOn, openings: w.vacancies.openings })
    .from(w.vacancies).where(and(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, true), gte(w.vacancies.closesOn, today), lte(w.vacancies.closesOn, soon)))
    .orderBy(asc(w.vacancies.closesOn)).limit(6);
  const imports: any[] = await db.select().from(w.vacancyImports).where(inArray(w.vacancyImports.status, ['staging', 'validated', 'importing'])).orderBy(desc(w.vacancyImports.id)).limit(5);
  const count = (pred: (a: any) => boolean) => apps.filter(pred).reduce((t, a) => t + Number(a.n), 0);
  const approved = sum((r) => r.status === 'open' || r.status === 'filled', 'openings');
  const accepted = count((a) => a.status === 'accepted');
  const stages: Record<string, number> = {};
  for (const a of apps) stages[a.stage] = (stages[a.stage] ?? 0) + Number(a.n);
  const [recent] = await db.select({
    week: sql<number>`count(*) filter (where ${w.jobApplications.createdAt} >= now() - interval '7 days')::int`,
    month: sql<number>`count(*) filter (where ${w.jobApplications.createdAt} >= now() - interval '30 days')::int`,
  }).from(w.jobApplications);
  // Days from application to an accepted offer, the median across every hire.
  const [toHire] = await db.select({ days: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${w.jobApplicationEvents.createdAt} - ${w.jobApplications.createdAt})) / 86400)` })
    .from(w.jobApplicationEvents).innerJoin(w.jobApplications, eq(w.jobApplications.id, w.jobApplicationEvents.applicationId))
    .where(eq(w.jobApplicationEvents.kind, 'accepted'));
  return {
    funnel: hiringFunnel(apps),
    appliedThisWeek: Number(recent?.week ?? 0),
    appliedThisMonth: Number(recent?.month ?? 0),
    medianDaysToHire: toHire?.days == null ? null : Math.round(Number(toHire.days)),
    approvedOpenings: approved,
    publishedOpenings: sum((r) => r.status === 'open' && r.published, 'openings'),
    publishedVacancies: sum((r) => r.status === 'open' && r.published, 'n'),
    draftVacancies: sum((r) => r.status === 'draft', 'n'),
    draftOpenings: sum((r) => r.status === 'draft', 'openings'),
    pendingVacancies: sum((r) => r.status === 'submitted' || r.status === 'under_review', 'n'),
    pendingOpenings: sum((r) => r.status === 'submitted' || r.status === 'under_review', 'openings'),
    applications: count(() => true),
    openApplications: count((a) => !CLOSED_APPLICATION.includes(a.status)),
    offers: count((a) => a.status === 'offered'),
    accepted,
    stillToFill: Math.max(0, approved - accepted),
    stages, byDept, byState, closing, imports,
  };
}

// ─── The public careers portal ──────────────────────────────────────────────
//
// What is DISTRIBUTED (src/lib/hiring/policy.ts isDistributed): an MMAKF post
// that is approved, published, not paused and not on hold. The careers list,
// each job page, the sitemap and the job markup read this one condition, so a
// post leaves all of them in the same moment. A date never takes a post off:
// it recruits until its headcount joins or an approver closes it (owner,
// 25 December 2026). Karate India Network's posts are hired on the same desk
// and are never shown here.

export interface CareersFilters { q?: string; dept?: string; state?: string; level?: string; type?: string; arrangement?: string; international?: string; pay?: string; sort?: string; page?: number | string }
export const CAREERS_PAGE = 20;
/** How the careers page can order its results; the first is the default. */
export const CAREERS_SORTS = { newest: 'Newest first', openings: 'Most seats', title: 'A to Z' } as const;

/** The one condition every public reader of a post shares. */
export function distributedWhere() {
  return and(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, true), eq(w.vacancies.org, 'mmakf'),
    isNull(w.vacancies.pausedAt), isNull(w.vacancies.holdReason));
}

function publicWhere(f: CareersFilters) {
  const conds: any[] = [distributedWhere()];
  const q = clean(f.q, 80);
  // Short columns only: a search must not read every description of 100,000 posts.
  if (q) conds.push(or(sql`${w.vacancies.title} ilike ${likeAny(q)}`, sql`${w.vacancies.city} ilike ${likeAny(q)}`, sql`${w.vacancies.state} ilike ${likeAny(q)}`, sql`${departments.name} ilike ${likeAny(q)}`));
  if (f.dept) conds.push(eq(departments.code, clean(f.dept, 30).toUpperCase()));
  if (f.state) conds.push(eq(w.vacancies.state, clean(f.state, 80)));
  const level = levelKey(f.level);
  if (level) conds.push(level === 'assistant' ? inArray(w.vacancies.level, ['assistant', 'entry']) : eq(w.vacancies.level, level));
  if (f.type && f.type in EMPLOYMENT_TYPES) conds.push(eq(w.vacancies.employmentType, f.type as any));
  if (f.arrangement && f.arrangement in WORK_ARRANGEMENTS) conds.push(eq(w.vacancies.workArrangement, f.arrangement));
  if (f.international === 'yes') conds.push(eq(w.vacancies.international, true));
  // "Paid" means any post that pays, by the month or by the milestone.
  if (f.pay === 'paid') conds.push(inArray(w.vacancies.payKind, ['paid', 'milestone']));
  else if (f.pay && f.pay in PAY_KINDS) conds.push(eq(w.vacancies.payKind, f.pay));
  return and(...conds);
}

const PUBLIC_COLUMNS = {
  id: w.vacancies.id,
  reference: w.vacancies.reference, title: w.vacancies.title, slug: w.vacancies.slug, summary: w.vacancies.summary,
  openings: w.vacancies.openings, opensOn: w.vacancies.opensOn, level: w.vacancies.level,
  employmentType: w.vacancies.employmentType, location: w.vacancies.location, state: w.vacancies.state, city: w.vacancies.city,
  country: w.vacancies.country, workArrangement: w.vacancies.workArrangement, international: w.vacancies.international,
  salaryStatus: w.vacancies.salaryStatus, salaryMinMinor: w.vacancies.salaryMinMinor, salaryMaxMinor: w.vacancies.salaryMaxMinor,
  salaryCurrency: w.vacancies.salaryCurrency, salaryPeriod: w.vacancies.salaryPeriod, payKind: w.vacancies.payKind,
  durationMinMonths: w.vacancies.durationMinMonths, durationMaxMonths: w.vacancies.durationMaxMonths, hoursPerWeek: w.vacancies.hoursPerWeek,
  departmentName: departments.name, departmentCode: departments.code, publishedAt: w.vacancies.publishedAt,
};

/** What the public reads for pay: unpaid said as such, otherwise only an approved figure. */
export function payText(v: { payKind?: string | null; salaryStatus?: string | null; salaryMinMinor?: number | null; salaryMaxMinor?: number | null; salaryCurrency?: string | null; salaryPeriod?: string | null }): string {
  if (v.payKind === 'unpaid') return 'Unpaid';
  return salaryText(v);
}

/** An internship's length, as a reader needs it: "3 to 6 months". */
export function lengthText(v: { durationMinMonths?: number | null; durationMaxMonths?: number | null }): string | null {
  const lo = v.durationMinMonths;
  const hi = v.durationMaxMonths;
  if (lo == null && hi == null) return null;
  if (lo != null && hi != null && lo !== hi) return `${lo} to ${hi} months`;
  const n = lo ?? hi!;
  return `${n} ${n === 1 ? 'month' : 'months'}`;
}

/** A public row: the pay as the public may see it, never the raw figures, and the internal id kept back. */
function publicRow(r: any, seats?: { joined: number; reserved: number }) {
  const { id: _id, salaryStatus, salaryMinMinor, salaryMaxMinor, salaryCurrency, salaryPeriod, ...rest } = r;
  const c = seats ?? { joined: 0, reserved: 0 };
  const total = Math.max(0, Number(r.openings ?? 0));
  return {
    ...rest,
    level: levelKey(r.level) ?? r.level,
    salary: payText({ payKind: r.payKind, salaryStatus, salaryMinMinor, salaryMaxMinor, salaryCurrency, salaryPeriod }),
    seatsJoined: c.joined,
    seatsReserved: c.reserved,
    seatsAvailable: Math.max(0, total - c.joined - c.reserved),
    length: lengthText(r),
  };
}

/** The careers page's search: every distributed post, twenty to a page. */
export async function careersSearch(db: DB, f: CareersFilters = {}, _now: Date = new Date()) {
  const where = publicWhere(f);
  const page = Math.max(1, Math.min(5000, Math.trunc(Number(f.page) || 1)));
  const order = f.sort === 'openings' ? [desc(w.vacancies.openings), asc(w.vacancies.title), asc(w.vacancies.id)]
    : f.sort === 'title' ? [asc(w.vacancies.title), asc(w.vacancies.id)]
    : [sql`${w.vacancies.publishedAt} desc nulls last`, desc(w.vacancies.id)];
  const rows: any[] = await db.select(PUBLIC_COLUMNS).from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(where).orderBy(...order).limit(CAREERS_PAGE).offset((page - 1) * CAREERS_PAGE);
  const seats = await seatCounts(db, rows.map((r) => r.id));
  const [{ n, openings }] = await db.select({ n: sql<number>`count(*)::int`, openings: sql<number>`coalesce(sum(${w.vacancies.openings}), 0)::int` })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId)).where(where);
  // The filters offer only what is actually advertised.
  const all = publicWhere({});
  const depts = await db.select({ code: departments.code, name: departments.name, n: sql<number>`count(*)::int` })
    .from(w.vacancies).innerJoin(departments, eq(departments.id, w.vacancies.departmentId)).where(all)
    .groupBy(departments.code, departments.name).orderBy(asc(departments.name));
  const states = await db.select({ state: w.vacancies.state, n: sql<number>`count(*)::int` })
    .from(w.vacancies).where(and(all, sql`${w.vacancies.state} is not null`)).groupBy(w.vacancies.state).orderBy(asc(w.vacancies.state));
  const levelRows: any[] = await db.select({ level: w.vacancies.level, n: sql<number>`count(*)::int`, openings: sql<number>`coalesce(sum(${w.vacancies.openings}), 0)::int` })
    .from(w.vacancies).where(and(all, sql`${w.vacancies.level} is not null`)).groupBy(w.vacancies.level);
  const byLevel = new Map<string, { level: string; n: number; openings: number }>();
  for (const l of levelRows) {
    const k = levelKey(l.level);
    if (!k) continue;
    const had = byLevel.get(k) ?? { level: k, n: 0, openings: 0 };
    byLevel.set(k, { level: k, n: had.n + Number(l.n), openings: had.openings + Number(l.openings) });
  }
  const [unpaid] = await db.select({ n: sql<number>`count(*)::int` }).from(w.vacancies).where(and(all, eq(w.vacancies.payKind, 'unpaid')));
  return {
    rows: rows.map((r) => publicRow(r, seats.get(r.id))), total: Number(n), openings: Number(openings), page,
    pages: Math.max(1, Math.ceil(Number(n) / CAREERS_PAGE)), depts: depts as any[], states: states as any[],
    // In the catalogue's order, intern to C-suite, so the quick filters read as a ladder.
    levels: [...byLevel.values()].sort((a, b) => Object.keys(LEVELS).indexOf(a.level) - Object.keys(LEVELS).indexOf(b.level)),
    unpaid: Number(unpaid?.n ?? 0),
  };
}

/**
 * One advertised vacancy with everything the job page shows. The same
 * condition as the list and the sitemap (distributedWhere), so a post leaves
 * the sitemap in the query that stops its page rendering.
 */
export async function careerVacancy(db: DB, slug: string) {
  const [r] = await db.select({
    ...PUBLIC_COLUMNS,
    description: w.vacancies.description, requirements: w.vacancies.requirements, responsibilities: w.vacancies.responsibilities,
    qualifications: w.vacancies.qualifications, experience: w.vacancies.experience, skills: w.vacancies.skills, reportsTo: w.vacancies.reportsTo,
    stages: w.vacancies.stages, minAge: w.vacancies.minAge, maxAge: w.vacancies.maxAge,
    minExperienceYears: w.vacancies.minExperienceYears, requiredGrade: w.vacancies.requiredGrade,
    trainingHoursPerWeek: w.vacancies.trainingHoursPerWeek, schedule: w.vacancies.schedule,
    acceptanceCriteria: w.vacancies.acceptanceCriteria, learningGoals: w.vacancies.learningGoals,
    cohortLabel: w.vacancies.cohortLabel, cohortStartsOn: w.vacancies.cohortStartsOn, updatedAt: w.vacancies.updatedAt,
    payComponents: w.vacancies.payComponents,
  }).from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(and(eq(w.vacancies.slug, String(slug || '').toLowerCase()), distributedWhere())).limit(1);
  if (!r) return null;
  // The parts of the pay, in words, once the pay is approved; the stored parts never leave this function.
  const payParts = publicPayParts(r);
  const payTerms = publicPayTerms(r);
  delete (r as any).payComponents;
  const seats = await seatCounts(db, [r.id]);
  // The approved pay as figures, for the page's JobPosting markup (Google for
  // Jobs): the same pay the page states in words, and nothing while unapproved
  // or when the post is unpaid.
  const schemaPay = r.payKind !== 'unpaid' && r.salaryStatus === 'approved' && r.salaryMinMinor != null && r.salaryCurrency && r.salaryPeriod
    ? { currency: String(r.salaryCurrency), min: Number(r.salaryMinMinor) / 100, max: Number(r.salaryMaxMinor ?? r.salaryMinMinor) / 100, period: String(r.salaryPeriod) }
    : null;
  return { ...publicRow(r, seats.get(r.id)), schemaPay, payParts, payTerms };
}

/**
 * Every advertised post's address, for the sitemap: the same condition the
 * job page renders on, with no cap — the shared list stopped at 200, so most
 * posts never reached the sitemap. One short column, so the read stays cheap
 * however many posts there are, and the sitemap itself is cached at the edge
 * for a day. Its date is when the post last changed, never the day the
 * sitemap was read.
 */
export async function careerSlugs(db: DB): Promise<string[]> {
  return (await careerSitemap(db)).map((x) => x.slug);
}
export async function careerSitemap(db: DB): Promise<Array<{ slug: string; lastmod: string | null }>> {
  const rows = await db.select({ slug: w.vacancies.slug, updatedAt: w.vacancies.updatedAt }).from(w.vacancies)
    .where(distributedWhere())
    .orderBy(asc(w.vacancies.id)).limit(45_000);
  return (rows as any[]).filter((x) => x.slug).map((x) => ({ slug: x.slug, lastmod: x.updatedAt ? new Date(x.updatedAt).toISOString().slice(0, 10) : null }));
}

/**
 * Whether the job page takes applications today, and if not, why. A post not
 * yet open says when it opens; nothing else on the calendar stops it.
 */
export function applicationWindow(v: { opensOn?: string | null }, now: Date = new Date()): { open: boolean; reason: string | null } {
  const today = istToday(now);
  if (v.opensOn && v.opensOn > today) return { open: false, reason: `Applications open on ${v.opensOn}.` };
  return { open: true, reason: null };
}

// ─── Proposals the owner loads ──────────────────────────────────────────────
//
// Owner, 27 November 2026: "thousands of karate instructors in all regions of
// India", and 200 security staff at different levels. The owner gave the need
// and the total; the split, titles and wording below are a PROPOSAL drafted by
// Claude. Nothing here is a vacancy until someone presses "Create" on the
// desk, which creates them SUBMITTED FOR APPROVAL — never published — with a
// note saying where the wording came from. Pay is left blank: "To be
// confirmed", or the approved pay scale that covers the post.
//
// Security is protective security within the law. The minimum age is 18 (21
// and above for senior and armed posts), as the Private Security Agencies
// (Regulation) Act, 2005 and the Arms Act, 1959 require; no post is a combat
// or "warfare" role, and the intelligence posts work from open sources and
// lawful information only.

export const PROPOSAL_NOTE = 'Proposal drafted by Claude on the owner\'s instruction of 27 November 2026. Check the openings, requirements and wording before approving: approving publishes them under MMAKF\'s name.';

const SEC_EXP = 'service in the armed forces, the central armed police forces, the state police or a licensed security agency';
export const SECURITY_PROPOSAL: Array<Record<string, string>> = [
  {
    title: 'Security Officer — Events and Venues', level: LEVELS.assistant, employment_type: 'Contract', openings: '100', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '18', min_experience: '0', reports_to: 'Security Supervisor',
    description: 'Keep athletes, officials, children and spectators safe at MMAKF championships, gradings, camps and seminars across India: access control, crowd management, accreditation checks and first response.',
    responsibilities: 'Control entry and accreditation at venues; manage crowds and queues; patrol the venue and report hazards; give first aid and call the emergency services; follow the federation\'s safeguarding rules around children; write incident reports.',
    qualifications: 'Class 10 or above. Private security training as the Private Security Agencies (Regulation) Act, 2005 requires (or completed before deployment). Physically fit, passing a medical check. Police verification.',
    experience: `None required; ${SEC_EXP} is preferred.`,
    skills: 'Crowd management; first aid; clear communication in Hindi and English (a regional language is an advantage).',
  },
  {
    title: 'Senior Security Officer', level: LEVELS.executive, employment_type: 'Contract', openings: '40', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '21', min_experience: '3', reports_to: 'Security Supervisor',
    description: 'Lead a post or a gate at federation events and venues, brief the officers on it, and handle incidents until they are resolved.',
    responsibilities: 'Brief and position security officers; run accreditation and searches at entry points; handle incidents and medical emergencies; liaise with venue staff and the local police; keep the shift log.',
    qualifications: 'Class 12 or above. Private security training certificate. First aid certificate. Police verification.',
    experience: `At least 3 years of ${SEC_EXP}.`,
    skills: 'Leading a small team; incident handling; de-escalation; first aid.',
  },
  {
    title: 'Close Protection Officer', level: LEVELS.specialist, employment_type: 'Fixed term', openings: '20', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '23', min_experience: '5', reports_to: 'Head of Security',
    description: 'Protect dignitaries, guests and athletes at federation events and while they travel: route planning, advance work and close protection.',
    responsibilities: 'Plan routes and venues in advance; protect the people in your charge in public and in transit; assess and avoid threats; coordinate with event security and the local police; brief the team and write reports.',
    qualifications: 'Close protection training from a recognised institution. Advanced (trauma) first aid. A clean driving licence; advanced driving is an advantage. Where a post is armed, an arms licence under the Arms Act, 1959 (21 and over).',
    experience: 'At least 5 years in a special forces unit, an elite VIP or national protection group, the national security forces, or close protection for a licensed agency.',
    skills: 'Threat assessment; advance planning; defensive driving; de-escalation; unarmed defensive tactics.',
  },
  {
    title: 'Security Supervisor (Shift Lead)', level: LEVELS.team_lead, employment_type: 'Permanent', openings: '15', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '25', min_experience: '6', reports_to: 'Regional Security Manager',
    description: 'Run security for a shift at a federation event or venue: deployment, briefings, radio control and incident command.',
    responsibilities: 'Deploy and brief the shift; run radio control; command incidents and evacuations; check that safeguarding rules are kept; report to the security manager after each event.',
    qualifications: 'Graduate preferred. Private security supervisor training. First aid certificate.',
    experience: `At least 6 years of ${SEC_EXP}, including 2 years leading a team.`,
    skills: 'Incident command; deployment planning; radio procedure; report writing.',
  },
  {
    title: 'Intelligence and Risk Analyst', level: LEVELS.specialist, employment_type: 'Permanent', openings: '8', work_arrangement: WORK_ARRANGEMENTS.hybrid, state: 'Jharkhand',
    min_age: '23', min_experience: '4', reports_to: 'Head of Security',
    description: 'Assess risks to federation events, people and reputation from open sources and lawful information: venue and travel risk, crowd and weather risk, threats reported to the federation, and integrity risks such as match-fixing.',
    responsibilities: 'Write risk assessments for events and travel; monitor open sources for threats to federation people and events; brief the security team before each event; keep the risk register; work only within the law, with no surveillance of any person.',
    qualifications: 'Graduate. Training in intelligence analysis or risk assessment.',
    experience: 'At least 4 years as an analyst in a national intelligence service, the police, the armed forces or a corporate risk team.',
    skills: 'Open-source research; clear written assessments; discretion; data protection.',
  },
  {
    title: 'Investigations Officer (Integrity)', level: LEVELS.specialist, employment_type: 'Permanent', openings: '5', work_arrangement: WORK_ARRANGEMENTS.hybrid, state: 'Jharkhand',
    min_age: '25', min_experience: '5', reports_to: 'Head of Security',
    description: 'Investigate complaints about competition integrity, safeguarding and misconduct for the federation\'s disciplinary process, by lawful means and with fair process.',
    responsibilities: 'Take and record complaints; gather evidence lawfully; interview witnesses with due care for children; write findings for the disciplinary panel; refer crimes to the police.',
    qualifications: 'Graduate; law or criminology preferred. Training in investigation.',
    experience: 'At least 5 years of investigation in the police, a regulator, a sports body or a corporate integrity team.',
    skills: 'Interviewing; evidence handling; report writing; confidentiality.',
  },
  {
    title: 'Cyber Security Specialist', level: LEVELS.specialist, employment_type: 'Permanent', openings: '5', work_arrangement: WORK_ARRANGEMENTS.remote,
    min_age: '21', min_experience: '3', reports_to: 'Head of Security',
    description: 'Protect the federation\'s website, member records and payments: monitoring, incident response, access reviews and security testing of the federation\'s own systems.',
    responsibilities: 'Monitor systems and respond to incidents; review who has access to what; test the federation\'s own systems and fix what is found; train staff to spot phishing; keep records of incidents.',
    qualifications: 'Degree in computing or a recognised security certification.',
    experience: 'At least 3 years in information security.',
    skills: 'Incident response; web application security; cloud security; clear reporting.',
  },
  {
    title: 'Defensive Tactics Instructor (Security Team)', level: LEVELS.specialist, employment_type: 'Contract', openings: '3', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '25', min_experience: '5', required_grade: '4th Dan', reports_to: 'Head of Security',
    description: 'Train the federation\'s security staff in unarmed defensive tactics, lawful restraint and de-escalation.',
    responsibilities: 'Plan and teach defensive-tactics training; assess each officer; teach de-escalation and the legal limits on the use of force; keep training records.',
    qualifications: 'Black belt (4th Dan or above). An instructor qualification. First aid certificate.',
    experience: 'At least 5 years teaching martial arts or defensive tactics, preferably to the armed forces, police or security staff.',
    skills: 'Teaching adults; safe training practice; de-escalation.',
  },
  {
    title: 'Regional Security Manager', level: LEVELS.manager, employment_type: 'Permanent', openings: '2', work_arrangement: WORK_ARRANGEMENTS.field,
    min_age: '30', min_experience: '10', reports_to: 'Head of Security',
    description: 'Lead security for federation events across a region: planning, staffing, contractors and liaison with the police and venues.',
    responsibilities: 'Plan security for every event in the region; recruit and roster staff; manage licensed security contractors; liaise with the police and venue owners; review incidents and improve plans.',
    qualifications: 'Graduate. Security management training.',
    experience: `At least 10 years of ${SEC_EXP}, including 4 years managing operations.`,
    skills: 'Event security planning; contractor management; budgeting; liaison.',
  },
  {
    title: 'Head of Security', level: LEVELS.director, employment_type: 'Permanent', openings: '1', work_arrangement: WORK_ARRANGEMENTS.hybrid, state: 'Jharkhand',
    min_age: '35', min_experience: '15', reports_to: 'Chief Security Officer',
    description: 'Run the federation\'s security function nationally: events, protection, risk, investigations and cyber security.',
    responsibilities: 'Lead the security managers and specialists; own the security plans and the risk register; set training and conduct standards; report to the federation\'s leadership.',
    qualifications: 'Graduate; postgraduate preferred.',
    experience: 'At least 15 years in security, including senior command in the armed forces, a national protection force, the police or a national intelligence service.',
    skills: 'Leadership; security strategy; crisis management; working with government agencies.',
  },
  {
    title: 'Chief Security Officer', level: LEVELS.c_suite, employment_type: 'Permanent', openings: '1', work_arrangement: WORK_ARRANGEMENTS.hybrid, state: 'Jharkhand',
    min_age: '40', min_experience: '20', reports_to: 'Chief Executive Officer',
    description: 'The federation\'s senior officer for security, safety and integrity, accountable to the Chief Executive.',
    responsibilities: 'Set the federation\'s security policy; oversee protection, risk, investigations and cyber security; advise the leadership; represent the federation to government and law enforcement.',
    qualifications: 'Graduate; postgraduate preferred.',
    experience: 'At least 20 years, including senior command in the armed forces, a national protection or security force, a national intelligence service or the police.',
    skills: 'Executive leadership; governance; crisis leadership; integrity.',
  },
];

/** The rows for the security proposal, with any openings the owner changed on the desk. */
export function securityRows(openings: Record<number, unknown> = {}): Array<Record<string, string>> {
  return SECURITY_PROPOSAL.map((r, i) => ({
    country: 'India', state: '', city: '', international: 'No', salary_currency: 'INR',
    department: 'Security, protection and risk', ...r,
    openings: openings[i] != null && String(openings[i]).trim() !== '' ? String(openings[i]).trim() : r.openings,
  }));
}

export const INSTRUCTOR_DEFAULTS = {
  employment_type: 'Contract',
  qualifications: 'Black belt, 2nd Dan (Nidan) or 3rd Dan (Sandan), from MMAKF or another recognised national federation. A first aid certificate. Police verification, since the post teaches children.',
  experience: 'At least 2 years teaching karate.',
  reports_to: 'Cluster Head Instructor',
  required_grade: '2nd Dan',
  min_experience: '2',
};

/** Karate instructors: one row per state or union territory the owner gave openings for. */
export function instructorRows(perState: Record<string, unknown>, common: Partial<typeof INSTRUCTOR_DEFAULTS> = {}): Array<Record<string, string>> {
  const c = { ...INSTRUCTOR_DEFAULTS, ...Object.fromEntries(Object.entries(common).filter(([, v]) => String(v ?? '').trim() !== '')) } as typeof INSTRUCTOR_DEFAULTS;
  return INDIAN_STATES.filter((st) => /^\d+$/.test(String(perState[st] ?? '').trim()) && Number(perState[st]) > 0).map((state) => ({
    // 2nd and 3rd Dan teach at the Executive level, ₹9,000–25,000 a month; a
    // Specialist Karate Instructor is the 4th Dan post (owner, 28 November 2026).
    title: 'Karate Instructor', department: 'Karate instruction and coaching', level: LEVELS.executive,
    employment_type: c.employment_type, openings: String(Number(perState[state])), country: 'India', state, city: '',
    work_arrangement: WORK_ARRANGEMENTS.on_site, international: 'No',
    description: `Teach Shotokan Karate-Do to children and adults in ${state}, to the federation's syllabus, at MMAKF and affiliated classes.`,
    responsibilities: 'Teach classes to the federation syllabus; prepare students for gradings; keep attendance and fees in the MMAKF system; follow the federation safeguarding rules when teaching children; take part in federation events.',
    qualifications: c.qualifications, experience: c.experience, reports_to: c.reports_to,
    required_grade: c.required_grade, min_experience: c.min_experience, min_age: '18', salary_currency: 'INR',
  }));
}

/**
 * Create a set of vacancies from rows the owner has looked at on the desk —
 * SUBMITTED FOR APPROVAL, never published, each carrying the proposal note.
 * Rows that fail validation or duplicate a live post are reported, not created.
 */
export async function createFromProposal(db: DB, ctx: AuditContext, rows: Array<Record<string, unknown>>, note: string) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  if (rows.length > 100) throw new RecruitmentError('too_many', 'At most 100 rows at a time.');
  const onDesk = await deskDepartments(db);
  const scales = await approvedScales(db);
  const now = new Date();
  const created: Array<{ id: number; reference: string; title: string }> = [];
  const refused: Array<{ title: string; errors: string[] }> = [];
  const checked: VacancyFields[] = [];
  for (const raw of rows) {
    const { fields, errors } = validateFields(raw, onDesk, scales);
    if (!fields) { refused.push({ title: clean(raw.title, 120) || 'Untitled', errors }); continue; }
    if (await liveDuplicate(db, dedupeKey(fields))) { refused.push({ title: fields.title, errors: [`It already exists${fields.state ? ` for ${fields.state}` : ''} — change its openings instead.`] }); continue; }
    checked.push(fields);
  }
  if (checked.length) {
    const ids = await departmentIds(db, ctx, checked.map((f) => ({ code: f.departmentCode, name: f.departmentName })));
    const made: any[] = await db.insert(w.vacancies).values(checked.map((f) => vacancyValues(f, ids.get(f.departmentCode)!, ctx, {
      status: 'submitted', submittedAt: now, proposalNote: clean(note, 400) || null,
    }))).returning({ id: w.vacancies.id, reference: w.vacancies.reference, title: w.vacancies.title, openings: w.vacancies.openings });
    created.push(...made);
    const ipHash = hashIp(ctx.ip);
    await db.insert(s.auditEvents).values(made.map((v) => ({
      actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label, actorRole: ctx.principal.bindings[0]?.role ?? null,
      actorIpHash: ipHash, entityType: 'vacancy', entityId: String(v.id), action: 'create' as any,
      newValue: { reference: v.reference, title: v.title, openings: v.openings, status: 'submitted', from: 'proposal' },
      reason: clean(note, 300) || null, authority: ctx.authority ?? null, requestId: ctx.requestId ?? null,
    })));
  }
  return { created: created.length, openings: checked.reduce((t, f) => t + f.openings, 0), refused };
}

// ─── Applicants ─────────────────────────────────────────────────────────────

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sha256 = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const normCode = (c: unknown) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function applicationPath(ref: string, code?: string | null): string {
  return `/careers/application?ref=${encodeURIComponent(ref)}${code ? `&code=${encodeURIComponent(code)}` : ''}`;
}

/** Whole years between a date of birth and a day (both YYYY-MM-DD). */
export function ageOn(dob: string, day: string): number {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

const STOP = new Set(['with', 'from', 'that', 'this', 'have', 'will', 'your', 'their', 'they', 'them', 'into', 'over', 'such', 'than', 'then', 'when', 'what', 'where', 'which', 'while', 'least', 'years', 'year', 'more', 'other', 'also', 'must', 'each', 'every', 'within', 'about', 'after', 'before', 'under', 'above', 'preferred', 'advantage', 'required', 'training', 'certificate', 'federation', 'mmakf', 'post', 'posts']);
const words = (t: unknown) => new Set(String(t ?? '').toLowerCase().match(/[a-z][a-z-]{3,}/g)?.filter((x) => !STOP.has(x)) ?? []);

export interface Assessment { meets: boolean; score: number; notes: Array<{ ok: boolean; text: string }> }

/**
 * How an application measures up to its post: the requirements HR set (age,
 * years of experience, karate grade) as met or not, and a score out of 100
 * from the requirements, experience, grade, place and how much of the post's
 * own vocabulary the application uses. Every point is explained in the notes,
 * nothing is decided by it — the desk screens with it, people decide. Nothing
 * about a person other than what the post asks for is read.
 */
export function assess(v: any, a: any, today: string = istToday()): Assessment {
  const notes: Assessment['notes'] = [];
  let checks = 0;
  let met = 0;
  const check = (ok: boolean, text: string) => { checks++; if (ok) met++; notes.push({ ok, text }); };
  const minAge = v.minAge ?? 18;
  if (a.dateOfBirth) {
    const age = ageOn(String(a.dateOfBirth), today);
    check(age >= minAge && (v.maxAge == null || age <= v.maxAge), `Age ${age} (the post asks for ${minAge}${v.maxAge != null ? `–${v.maxAge}` : ' or over'})`);
  } else if (v.minAge != null || v.maxAge != null) {
    check(false, 'Date of birth not given');
  }
  if (v.minExperienceYears != null && v.minExperienceYears > 0) {
    if (a.yearsExperience == null) check(false, `Years of experience not given (the post asks for ${v.minExperienceYears})`);
    else check(a.yearsExperience >= v.minExperienceYears, `${a.yearsExperience} years of experience (the post asks for ${v.minExperienceYears})`);
  }
  // A teaching post is checked against its floor even if the post itself asks for less (src/lib/karate-grades.ts).
  const need = teachingMinimum(v.title, v.requiredGrade, v.level) ?? (v.requiredGrade ? parseGrade(v.requiredGrade) : null);
  const has = a.karateGrade ? parseGrade(a.karateGrade) : null;
  if (need) check(!!has && has.rank >= need.rank, has ? `Grade ${has.label} (the post asks for ${need.label})` : `No karate grade given (the post asks for ${need.label})`);
  const meets = met === checks;

  let score = checks ? Math.round((40 * met) / checks) : 40;
  const yrs = Number(a.yearsExperience ?? 0);
  const expPts = Math.round(20 * Math.min(1, yrs / Math.max(1, Number(v.minExperienceYears ?? 3))));
  score += expPts;
  if (need && has) score += has.rank >= need.rank ? Math.min(15, 10 + has.rank - need.rank) : 0;
  else if (!need && has && has.rank >= 11) score += 5;
  if (v.workArrangement === 'remote' || v.workArrangement === 'field') score += 10;
  else if (v.state && a.state && String(v.state).toLowerCase() === String(a.state).toLowerCase()) { score += 10; notes.push({ ok: true, text: `Lives in ${v.state}` }); }
  const asked = words(`${v.qualifications ?? ''} ${v.skills ?? ''} ${v.responsibilities ?? ''}`);
  const told = words(`${a.education ?? ''} ${a.experienceSummary ?? ''} ${a.coverNote ?? ''}`);
  const common = [...asked].filter((x) => told.has(x));
  if (asked.size) score += Math.round(20 * Math.min(1, common.length / Math.min(12, asked.size)));
  if (common.length) notes.push({ ok: true, text: `Mentions: ${common.slice(0, 6).join(', ')}` });
  return { meets, score: Math.max(0, Math.min(100, score)), notes };
}

/** Assess one application against its vacancy and keep the result. */
export async function assessApplication(db: DB, applicationId: number) {
  const [a] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) return null;
  const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, a.vacancyId)).limit(1);
  if (!v) return null;
  const r = assess(v, a);
  await db.update(w.jobApplications).set({ fitScore: r.score, fitNotes: r.notes, meetsRequirements: r.meets }).where(eq(w.jobApplications.id, applicationId));
  return r;
}

/**
 * The desk's two bulk screens, at most 200 applications a press:
 *   advance — every application still at "received" that meets the post's
 *             requirements moves to the post's next stage;
 *   decline — every application at "received" or "screening" that does not
 *             meet them is recorded as not taken forward, with the unmet
 *             requirements as the recorded reason.
 */
export async function screenInBulk(db: DB, ctx: AuditContext, vacancyId: number, action: 'advance' | 'decline') {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [v] = await db.select({ stages: w.vacancies.stages, level: w.vacancies.level }).from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).limit(1);
  if (!v) throw new RecruitmentError('not_found', 'No such vacancy.');
  const stages = ((v.stages as string[] | null) ?? defaultStages(v.level));
  const next = stages[stages.indexOf('received') + 1];
  const rows: any[] = await db.select({ id: w.jobApplications.id, fitNotes: w.jobApplications.fitNotes }).from(w.jobApplications)
    .where(and(eq(w.jobApplications.vacancyId, vacancyId),
      action === 'advance' ? eq(w.jobApplications.status, 'received') : inArray(w.jobApplications.status, ['received', 'screening']),
      eq(w.jobApplications.meetsRequirements, action === 'advance')))
    .orderBy(desc(w.jobApplications.fitScore)).limit(BULK_LIMIT);
  let moved = 0;
  const ids: number[] = [];
  for (const r of rows) {
    ids.push(r.id);
    if (action === 'advance') {
      if (!next || next === 'offer') break;
      await moveStage(db, ctx, r.id, next, 'Meets the post\'s requirements (bulk screening)');
    } else {
      const unmet = ((r.fitNotes as any[]) ?? []).filter((n) => !n.ok).map((n) => n.text).join('; ');
      await moveApplication(db, ctx, { applicationId: r.id, status: 'rejected', note: `Does not meet the post's stated requirements: ${unmet || 'see the application'}.` });
    }
    moved++;
  }
  return { moved, next: next ? STAGES[next as Stage] : null, ids: ids.slice(0, moved) };
}

/** After applyForVacancy(): the extra details, the candidate's private code, and their account if they were signed in. */
export async function completeApplication(db: DB, referenceValue: string, extra: { userId?: number | null; city?: unknown; state?: unknown; education?: unknown; experienceSummary?: unknown; dateOfBirth?: unknown; karateGrade?: unknown }) {
  let code = '';
  for (const b of crypto.randomBytes(12)) code += CODE_ALPHABET[b % 32];
  code = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
  await db.update(w.jobApplications).set({
    accessCodeHash: sha256(normCode(code)), applicantUserId: extra.userId ?? null, stage: 'received',
    city: clean(extra.city, 80) || null, state: clean(extra.state, 80) || null,
    education: cleanText(extra.education, 2000) || null, experienceSummary: cleanText(extra.experienceSummary, 4000) || null,
    dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(String(extra.dateOfBirth ?? '')) ? String(extra.dateOfBirth) : null,
    // The grade applyForVacancy() checked and kept is not wiped by a form that left it out.
    ...(parseGrade(extra.karateGrade) ? { karateGrade: parseGrade(extra.karateGrade)!.label } : {}),
  }).where(eq(w.jobApplications.reference, referenceValue));
  const [row] = await db.select({ id: w.jobApplications.id }).from(w.jobApplications).where(eq(w.jobApplications.reference, referenceValue)).limit(1);
  if (row) await assessApplication(db, row.id);
  return code;
}

export function acknowledgementEmail(a: { reference: string; applicantName: string }, vacancyTitle: string, code: string, origin = 'https://www.mmakf.in') {
  return {
    subject: `Your application to MMAKF: ${vacancyTitle} (${a.reference})`,
    text: [
      `Dear ${a.applicantName},`,
      '',
      `Thank you for applying for ${vacancyTitle}. Your application reference is ${a.reference}.`,
      '',
      'Follow your application, see any interview arranged, or withdraw it, here:',
      `${origin}${applicationPath(a.reference, code)}`,
      '',
      'Keep this email: the link carries your private access code.',
      '',
      'MMAKF, Modern Martial Arts Karate-Do Federation of India',
    ].join('\n'),
  };
}

/** The application, if the code matches — or if it is the signed-in person's own. */
async function ownApplication(db: DB, ref: unknown, who: { code?: unknown; userId?: number | null }) {
  const r = clean(ref, 40).toUpperCase();
  if (!r) return null;
  const [a] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r)).limit(1);
  if (!a) return null;
  if (who.userId != null && a.applicantUserId != null && Number(a.applicantUserId) === Number(who.userId)) return a;
  const c = normCode(who.code);
  if (c.length !== 12 || !a.accessCodeHash) return null;
  const x = Buffer.from(String(a.accessCodeHash), 'hex');
  const y = Buffer.from(sha256(c), 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y) ? a : null;
}

/** What a candidate sees about their own application. */
export async function applicationForCandidate(db: DB, ref: unknown, who: { code?: unknown; userId?: number | null }) {
  const a = await ownApplication(db, ref, who);
  if (!a) return null;
  const [v] = await db.select({ title: w.vacancies.title, slug: w.vacancies.slug, stages: w.vacancies.stages, level: w.vacancies.level, published: w.vacancies.published, status: w.vacancies.status })
    .from(w.vacancies).where(eq(w.vacancies.id, a.vacancyId)).limit(1);
  const events = await db.select({ kind: w.jobApplicationEvents.kind, createdAt: w.jobApplicationEvents.createdAt })
    .from(w.jobApplicationEvents).where(eq(w.jobApplicationEvents.applicationId, a.id)).orderBy(asc(w.jobApplicationEvents.id)).limit(100);
  const interviews = await db.select({ round: w.interviews.round, scheduledAt: w.interviews.scheduledAt, mode: w.interviews.mode, location: w.interviews.location, status: w.interviews.status })
    .from(w.interviews).where(eq(w.interviews.applicationId, a.id)).orderBy(asc(w.interviews.round));
  const KIND: Record<string, string> = {
    ...STAGES, rejected: 'Not taken forward', withdrawn: 'Withdrawn', shortlisted: 'Shortlisted', interviewing: 'Interviewing',
    offered: 'Offer made', accepted: 'Offer accepted', declined: 'Offer declined', interview_scheduled: 'Interview arranged',
  };
  const stages = ((v?.stages as string[] | null) ?? defaultStages(v?.level ?? null)).filter((st) => st in STAGES) as Stage[];
  const at = STAGE_ORDER.indexOf(a.stage as Stage);
  return {
    reference: a.reference, vacancyTitle: v?.title ?? '', vacancySlug: v?.published && v.status === 'open' ? v.slug : null,
    status: a.status, stage: a.stage, stageLabel: STAGES[a.stage as Stage] ?? a.stage,
    stages: stages.map((st) => ({ key: st, label: STAGES[st], reached: STAGE_ORDER.indexOf(st) <= at })),
    history: (events as any[]).map((e) => ({ at: e.createdAt, label: KIND[e.kind] ?? e.kind })),
    interviews: interviews as any[],
    closed: CLOSED_APPLICATION.includes(a.status),
    canWithdraw: !CLOSED_APPLICATION.includes(a.status),
  };
}

export async function withdrawApplication(db: DB, ref: unknown, who: { code?: unknown; userId?: number | null }) {
  const a = await ownApplication(db, ref, who);
  if (!a) throw new RecruitmentError('not_found', 'No application matches that link.');
  if (CLOSED_APPLICATION.includes(a.status)) throw new RecruitmentError('closed', 'This application is already closed.');
  // An offer waiting for their answer goes with it, and its seat frees.
  await withdrawOpenOffers(db, a.id, 'The applicant withdrew.');
  await db.update(w.jobApplications).set({ status: 'withdrawn', updatedAt: new Date() }).where(eq(w.jobApplications.id, a.id));
  await db.insert(w.jobApplicationEvents).values({ applicationId: a.id, kind: 'withdrawn', actorLabel: 'applicant' });
}

/** Move a candidate to another of the vacancy's stages. Offers and acceptances keep their own acts (makeOffer, acceptOffer). */
export async function moveStage(db: DB, ctx: AuditContext, applicationId: number, stage: string, note?: string | null) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [a] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) throw new RecruitmentError('not_found', 'No such application.');
  if (['rejected', 'withdrawn', 'declined'].includes(a.status)) throw new RecruitmentError('closed', 'This application is closed.');
  const [v] = await db.select({ stages: w.vacancies.stages, level: w.vacancies.level }).from(w.vacancies).where(eq(w.vacancies.id, a.vacancyId)).limit(1);
  const allowed = ((v?.stages as string[] | null) ?? defaultStages(v?.level ?? null));
  if (!(stage in STAGES) || !allowed.includes(stage)) throw new RecruitmentError('stage', `${STAGES[stage as Stage] ?? 'That'} is not one of this vacancy's stages.`);
  if (stage === 'offer' || stage === 'acceptance') throw new RecruitmentError('stage', 'An offer is issued, and an acceptance recorded, with their own buttons.');
  if (stage === 'onboarding' && a.status !== 'accepted') throw new RecruitmentError('stage', 'Onboarding follows an accepted offer.');
  if (a.status === 'accepted' && stage !== 'onboarding') throw new RecruitmentError('stage', 'This candidate has accepted an offer.');
  // Back a stage from an offer: the offer waiting for an answer is withdrawn and its seat frees.
  if (a.status === 'offered') await withdrawOpenOffers(db, applicationId, `Moved back to ${STAGES[stage as Stage]} on the desk.`);
  const status = stage === 'onboarding' ? 'accepted' : STATUS_OF_STAGE[stage as Stage];
  await db.update(w.jobApplications).set({ stage, status: status as any, updatedAt: new Date() }).where(eq(w.jobApplications.id, applicationId));
  await db.insert(w.jobApplicationEvents).values({ applicationId, kind: stage, note: clean(note, 300) || null, actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label });
  await writeAudit(db, ctx, { entityType: 'job_application', entityId: applicationId, action: 'update', oldValue: { stage: a.stage }, newValue: { stage } });
  return { stage, status };
}

/** Record the stage an offer or an acceptance reached (called after makeOffer / acceptOffer succeed). */
export async function markOfferStage(db: DB, applicationId: number, stage: 'offer' | 'acceptance') {
  await db.update(w.jobApplications).set({ stage }).where(eq(w.jobApplications.id, applicationId));
}

/** A signed-in person's own applications, for /my. */
export async function myApplications(db: DB, userId: number) {
  const rows: any[] = await db.select({ reference: w.jobApplications.reference, status: w.jobApplications.status, stage: w.jobApplications.stage, createdAt: w.jobApplications.createdAt, title: w.vacancies.title })
    .from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .where(eq(w.jobApplications.applicantUserId, userId)).orderBy(desc(w.jobApplications.id)).limit(50);
  return rows.map((r) => ({ ...r, stageLabel: r.status === 'withdrawn' ? 'Withdrawn' : r.status === 'rejected' ? 'Not taken forward' : STAGES[r.stage as Stage] ?? r.stage }));
}
