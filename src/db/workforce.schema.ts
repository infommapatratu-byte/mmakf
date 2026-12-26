// THE WORKFORCE — employment, leave, time, expenses and recruitment.
//
// Migration 0058 carries the full reasoning. The four sentences worth repeating
// where the columns are:
//
//   1. `employments.personId` REFERENCES `persons`. There is no `employees`
//      table carrying a name. The federation's Technical Director is very often
//      also a 5th Dan, an examiner and a club owner, and a second identity
//      record for one human being is a second date of birth.
//
//   2. NO FOREIGN KEY REACHES `team_appointments`, in either direction.
//      `team_appointments` is what somebody does IN PUBLIC; this is that the
//      federation EMPLOYS them, and it is private. A volunteer coordinator is
//      the first and not the second; a payroll clerk is the second and not the
//      first. They meet at `persons.id` and nowhere else.
//
//   3. THERE IS NO SALARY COLUMN AND NO BANK DETAIL. `payBandCode` is a
//      reference to a band MMAKF defines elsewhere. Payroll carries statutory
//      obligations this repository cannot discharge, and a half-built one that
//      computes a figure somebody pays a real person is worse than none.
//
//   4. A CANDIDATE IS NOT YET A PERSON. `jobApplications.personId` is nullable
//      and set on ACCEPTANCE, mirroring `provisionFromRegistration()` on the
//      institutional intake path. Filing every unsuccessful applicant into the
//      federation's people register would make the national member count a
//      number nobody could defend.
//
// NOT RE-EXPORTED FROM schema.ts, for the mechanical reason recorded at the
// bottom of that file: this module uses `scopeType` and `orgLevel` EAGERLY, and
// `export * from` evaluates the target before schema.ts's own body runs. Import
// it directly:  import * as w from '@/db/workforce.schema';

import {
  pgTable, pgEnum, serial, text, integer, boolean, date, jsonb,
  timestamp, index, uniqueIndex, bigint,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { persons, stateUnits, scopeType } from './schema';
import { departments, orgLevel } from './team.schema';
import { tasks as workTasks } from './operations.schema';

export const employmentType = pgEnum('employment_type', [
  'permanent', 'fixed_term', 'contract', 'consultant',
  'intern', 'apprentice', 'volunteer', 'secondment',
]);

/**
 * The EMPLOYMENT's lifecycle — not the person's and not the login's.
 *
 * Ending an employment does not disable a `users` row, because a departing
 * employee is routinely still a member and still holds a rank. Removing access
 * is a `role_bindings` act under `role:grant`.
 */
export const employmentStatus = pgEnum('employment_status', [
  'offered', 'onboarding', 'active', 'on_leave',
  'suspended', 'notice', 'ended',
]);

export const positionStatus = pgEnum('position_status', [
  'draft', 'open', 'filled', 'frozen', 'closed',
]);

export const leaveRequestStatus = pgEnum('leave_request_status', [
  'draft', 'submitted', 'approved', 'rejected', 'cancelled', 'withdrawn',
]);

export const expenseClaimStatus = pgEnum('expense_claim_status', [
  'draft', 'submitted', 'approved', 'rejected', 'paid', 'cancelled',
]);

export const vacancyStatus = pgEnum('vacancy_status', [
  'draft', 'open', 'closed', 'filled', 'withdrawn',
  // 0105: the approval workflow — Draft → Submitted → Under review → Approved
  // ('open') → Published ('open' and published) → Closed / Filled / Cancelled
  // ('withdrawn'). See src/db/recruitment.ts.
  'submitted', 'under_review',
]);

export const jobApplicationStatus = pgEnum('job_application_status', [
  'received', 'screening', 'shortlisted', 'interviewing',
  'offered', 'accepted', 'declined', 'rejected', 'withdrawn',
]);

export const workRecordStatus = pgEnum('work_record_status', [
  'draft', 'submitted', 'approved', 'rejected',
]);

/**
 * A POSITION IS A SLOT, NOT A PERSON.
 *
 * "Competition Operations Manager" exists whether or not anybody holds it, which
 * is what lets the federation carry a vacancy, a reporting line and a headcount
 * without inventing a placeholder employee to hang them from.
 *
 * It reuses `departments` from migration 0056 rather than minting a second
 * organisational tree: the team register and the establishment describe the same
 * organisation and must not disagree about what its departments are.
 */
export const positions = pgTable('positions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull(),
  title: text('title').notNull(),
  departmentId: integer('department_id').references(() => departments.id),
  orgLevel: orgLevel('org_level').notNull(),
  reportsToPositionId: integer('reports_to_position_id'),
  /** How many people may hold this position at once. Usually 1. */
  headcount: integer('headcount').notNull().default(1),
  status: positionStatus('status').notNull().default('draft'),
  /** A REFERENCE, NOT AN AMOUNT. See rule 3 in the header. */
  payBandCode: text('pay_band_code'),
  scopeType: scopeType('scope_type').notNull().default('national'),
  scopeStateUnitId: integer('scope_state_unit_id').references(() => stateUnits.id),
  description: text('description'),
  responsibilities: text('responsibilities'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  codeIdx: uniqueIndex('positions_code_uk').on(t.code),
  deptIdx: index('positions_dept_idx').on(t.departmentId),
  reportsIdx: index('positions_reports_idx').on(t.reportsToPositionId),
}));

export const employments = pgTable('employments', {
  id: serial('id').primaryKey(),
  /** The canonical person. Never a name. See rule 1. */
  personId: integer('person_id').notNull().references(() => persons.id),
  positionId: integer('position_id').references(() => positions.id),
  employeeNo: text('employee_no').notNull(),
  employmentType: employmentType('employment_type').notNull(),
  status: employmentStatus('status').notNull().default('offered'),
  /**
   * THE LINE MANAGER, as a PERSON not a position.
   *
   * `positions.reportsToPositionId` is the establishment's shape; this is who
   * actually approves this employee's leave today — which during a vacancy is
   * somebody else entirely. Both are needed and they are not the same fact.
   */
  managerPersonId: integer('manager_person_id').references(() => persons.id),
  startedOn: date('started_on').notNull(),
  endedOn: date('ended_on'),
  probationEndsOn: date('probation_ends_on'),
  noticeEndsOn: date('notice_ends_on'),
  workLocation: text('work_location'),
  weeklyHours: integer('weekly_hours'),
  payBandCode: text('pay_band_code'),
  /** A controlled vocabulary — see EXIT_REASONS in src/db/workforce.ts. */
  exitReason: text('exit_reason'),
  exitNote: text('exit_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  employeeNoIdx: uniqueIndex('employments_employee_no_uk').on(t.employeeNo),
  personIdx: index('employments_person_idx').on(t.personId),
  managerIdx: index('employments_manager_idx').on(t.managerPersonId),
  positionIdx: index('employments_position_idx').on(t.positionId),
  statusIdx: index('employments_status_idx').on(t.status),
  /**
   * ONE LIVE EMPLOYMENT PER PERSON, partial so re-employment after leaving is
   * possible and the closed rows survive as history. Without it a retried
   * onboarding creates a second live employment and every leave balance,
   * approval route and headcount doubles silently.
   */
  oneLive: uniqueIndex('employments_one_live_uk').on(t.personId).where(sql`status <> 'ended'`),
}));

/** Append-only. `src/db/workforce.ts` issues no UPDATE and no DELETE here. */
export const employmentEvents = pgTable('employment_events', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  kind: text('kind').notNull(),
  effectiveOn: date('effective_on').notNull(),
  before: jsonb('before'),
  after: jsonb('after').notNull(),
  reason: text('reason'),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  empIdx: index('employment_events_emp_idx').on(t.employmentId, t.id),
}));

/** SHIPS EMPTY. Leave policy is MMAKF's, not a developer's guess. */
export const leaveTypes = pgTable('leave_types', {
  id: serial('id').primaryKey(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  paid: boolean('paid').notNull().default(true),
  allowsNegative: boolean('allows_negative').notNull().default(false),
  requiresHrApproval: boolean('requires_hr_approval').notNull().default(false),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  codeIdx: uniqueIndex('leave_types_code_uk').on(t.code),
}));

export const leaveEntitlements = pgTable('leave_entitlements', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  leaveTypeId: integer('leave_type_id').notNull().references(() => leaveTypes.id),
  leaveYear: integer('leave_year').notNull(),
  /** HALF-DAYS as an integer, never a float — 0.5 in binary floating point is
   *  what makes a balance eventually read 4.499999999. */
  entitledHalfDays: integer('entitled_half_days').notNull().default(0),
  carriedHalfDays: integer('carried_half_days').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uk: uniqueIndex('leave_entitlements_uk').on(t.employmentId, t.leaveTypeId, t.leaveYear),
}));

export const leaveRequests = pgTable('leave_requests', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  leaveTypeId: integer('leave_type_id').notNull().references(() => leaveTypes.id),
  reference: text('reference').notNull(),
  fromDate: date('from_date').notNull(),
  toDate: date('to_date').notNull(),
  /** Computed by the domain module from the dates — never supplied by a client.
   *  A request that names its own duration can be 0.5 days long and 30 wide. */
  halfDays: integer('half_days').notNull(),
  firstDayHalf: boolean('first_day_half').notNull().default(false),
  lastDayHalf: boolean('last_day_half').notNull().default(false),
  status: leaveRequestStatus('status').notNull().default('draft'),
  reason: text('reason'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  hrDecidedByUserId: integer('hr_decided_by_user_id'),
  hrDecidedAt: timestamp('hr_decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refIdx: uniqueIndex('leave_requests_reference_uk').on(t.reference),
  empIdx: index('leave_requests_emp_idx').on(t.employmentId, t.fromDate),
  statusIdx: index('leave_requests_status_idx').on(t.status),
}));

/**
 * AN EMPLOYEE'S WORKING TIME — deliberately NOT `session_attendance`, which is a
 * CLASS REGISTER recording which student turned up to which training session.
 * Conflating them would put a payroll question and a safeguarding question in
 * one table.
 */
export const workRecords = pgTable('work_records', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  workDate: date('work_date').notNull(),
  /** MINUTES, integer — for the reason leave is half-days. */
  minutes: integer('minutes').notNull(),
  status: workRecordStatus('status').notNull().default('draft'),
  note: text('note'),
  approvedByUserId: integer('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uk: uniqueIndex('work_records_uk').on(t.employmentId, t.workDate),
  statusIdx: index('work_records_status_idx').on(t.status),
}));

export const expenseClaims = pgTable('expense_claims', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  reference: text('reference').notNull(),
  title: text('title').notNull(),
  /** INTEGER PAISE, as every other money column in this repository. */
  totalMinor: integer('total_minor').notNull().default(0),
  currency: text('currency').notNull().default('INR'),
  status: expenseClaimStatus('status').notNull().default('draft'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  /** Recorded by finance. NOT a payment integration — the federation pays an
   *  employee expense through its own banking, and inventing a gateway path for
   *  it would be fake automation. */
  paidOn: date('paid_on'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refIdx: uniqueIndex('expense_claims_reference_uk').on(t.reference),
  empIdx: index('expense_claims_emp_idx').on(t.employmentId),
  statusIdx: index('expense_claims_status_idx').on(t.status),
}));

export const expenseClaimLines = pgTable('expense_claim_lines', {
  id: serial('id').primaryKey(),
  claimId: integer('claim_id').notNull().references(() => expenseClaims.id),
  spentOn: date('spent_on').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  /** A pointer into the existing upload store, never a file in the database. */
  receiptRef: text('receipt_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  claimIdx: index('expense_claim_lines_claim_idx').on(t.claimId),
}));

export const vacancies = pgTable('vacancies', {
  id: serial('id').primaryKey(),
  positionId: integer('position_id').references(() => positions.id),
  reference: text('reference').notNull(),
  title: text('title').notNull(),
  departmentId: integer('department_id').references(() => departments.id),
  slug: text('slug'),
  summary: text('summary'),
  description: text('description'),
  requirements: text('requirements'),
  employmentType: employmentType('employment_type').notNull(),
  location: text('location'),
  scopeType: scopeType('scope_type').notNull().default('national'),
  scopeStateUnitId: integer('scope_state_unit_id').references(() => stateUnits.id),
  openings: integer('openings').notNull().default(1),
  status: vacancyStatus('status').notNull().default('draft'),
  /** PUBLICATION IS AN ACT, as for a team appointment. Creating a vacancy does
   *  not advertise it. A CHECK refuses to publish anything not `open`. */
  published: boolean('published').notNull().default(false),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  opensOn: date('opens_on'),
  closesOn: date('closes_on'),
  // ── 0105: the recruitment catalogue (src/db/recruitment.ts) ──
  responsibilities: text('responsibilities'),
  qualifications: text('qualifications'),
  experience: text('experience'),
  skills: text('skills'),
  level: text('level'),
  country: text('country').notNull().default('India'),
  state: text('state'),
  city: text('city'),
  workArrangement: text('work_arrangement').notNull().default('on_site'),
  international: boolean('international').notNull().default(false),
  salaryCurrency: text('salary_currency').notNull().default('INR'),
  salaryMinMinor: bigint('salary_min_minor', { mode: 'number' }),
  salaryMaxMinor: bigint('salary_max_minor', { mode: 'number' }),
  salaryPeriod: text('salary_period'),
  /** 'to_be_confirmed' | 'proposed' | 'approved' — only 'approved' is ever shown to the public. */
  salaryStatus: text('salary_status').notNull().default('to_be_confirmed'),
  salaryApprovedByUserId: integer('salary_approved_by_user_id'),
  salaryApprovedAt: timestamp('salary_approved_at', { withTimezone: true }),
  reportsTo: text('reports_to'),
  authorizationRef: text('authorization_ref'),
  stages: jsonb('stages'),
  createdByUserId: integer('created_by_user_id'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  approvedByUserId: integer('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  importId: integer('import_id'),
  dedupeKey: text('dedupe_key'),
  // ── 0107: eligibility, and where the wording came from ──
  minAge: integer('min_age'),
  maxAge: integer('max_age'),
  minExperienceYears: integer('min_experience_years'),
  requiredGrade: text('required_grade'),
  proposalNote: text('proposal_note'),
  // ── 0149: seats, the publication gate, holds and internship terms (src/lib/hiring/policy.ts) ──
  /** Which product hires: 'mmakf' | 'kin'. */
  org: text('org').notNull().default('mmakf'),
  /** 'paid' | 'unpaid' | 'milestone'. */
  payKind: text('pay_kind').notNull().default('paid'),
  /** The role-map specialisation (src/data/hiring/role-map.ts). */
  specialisationCode: text('specialisation_code'),
  /** The one 8-seat internship listing of its specialisation. */
  policyListing: boolean('policy_listing').notNull().default(false),
  durationMinMonths: integer('duration_min_months'),
  durationMaxMonths: integer('duration_max_months'),
  hoursPerWeek: integer('hours_per_week'),
  trainingHoursPerWeek: integer('training_hours_per_week'),
  schedule: text('schedule'),
  acceptanceCriteria: text('acceptance_criteria'),
  learningGoals: text('learning_goals'),
  supervisorName: text('supervisor_name'),
  supervisorUserId: integer('supervisor_user_id'),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  pauseReason: text('pause_reason'),
  /** Set while the post is on compliance hold: off distribution, taking no applications. */
  holdReason: text('hold_reason'),
  heldAt: timestamp('held_at', { withTimezone: true }),
  closedReason: text('closed_reason'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedByUserId: integer('closed_by_user_id'),
  /** An authorised person closed it: automatic reopening never undoes that. */
  closedManually: boolean('closed_manually').notNull().default(false),
  mergedIntoVacancyId: integer('merged_into_vacancy_id'),
  cohortLabel: text('cohort_label'),
  cohortStartsOn: date('cohort_starts_on'),
  /** Variable pay from zero, its basis, commission, benefits, target and attainable maximum (src/lib/hiring/pay.ts PayParts). */
  payComponents: jsonb('pay_components'),
  // ── 0153: pay held against the market (src/db/pay-evidence.ts) ──
  /** When the approved figure is next looked at against the market. */
  salaryReviewBy: date('salary_review_by'),
  /** Why a figure the evidence did not back was approved all the same. */
  salaryApprovalReason: text('salary_approval_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refIdx: uniqueIndex('vacancies_reference_uk').on(t.reference),
  slugIdx: uniqueIndex('vacancies_slug_uk').on(t.slug).where(sql`slug is not null`),
  publicIdx: index('vacancies_public_idx').on(t.published, t.status),
}));

/** An APPLICANT, who is not yet a person in the federation register. Rule 4. */
export const jobApplications = pgTable('job_applications', {
  id: serial('id').primaryKey(),
  vacancyId: integer('vacancy_id').notNull().references(() => vacancies.id),
  reference: text('reference').notNull(),
  applicantName: text('applicant_name').notNull(),      // PRIVATE
  applicantEmail: text('applicant_email').notNull(),    // PRIVATE
  applicantPhone: text('applicant_phone'),              // PRIVATE
  coverNote: text('cover_note'),
  cvRef: text('cv_ref'),
  currentEmployer: text('current_employer'),
  yearsExperience: integer('years_experience'),
  /** Null until hired. The join to the ONE canonical person. */
  personId: integer('person_id').references(() => persons.id),
  status: jobApplicationStatus('status').notNull().default('received'),
  rejectedReason: text('rejected_reason'),
  // ── 0105 ──
  /** Where the candidate is in the vacancy's own stages (src/db/recruitment.ts STAGES). */
  stage: text('stage').notNull().default('received'),
  applicantUserId: integer('applicant_user_id'),
  /** Hash of the code in the candidate's emailed link to their application. */
  accessCodeHash: text('access_code_hash'),
  city: text('city'),
  state: text('state'),
  education: text('education'),
  experienceSummary: text('experience_summary'),
  // ── 0107: what the candidate told us that eligibility is checked against, and the result ──
  dateOfBirth: date('date_of_birth'),
  karateGrade: text('karate_grade'),
  fitScore: integer('fit_score'),
  fitNotes: jsonb('fit_notes'),
  meetsRequirements: boolean('meets_requirements'),
  // ── 0149 ──
  /** Selected, waiting for a seat: every seat is joined or held by an offer. */
  waitlistedAt: timestamp('waitlisted_at', { withTimezone: true }),
  /** What the post said when they applied: pay kind, level, floor, hours. */
  termsSnapshot: jsonb('terms_snapshot'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refIdx: uniqueIndex('job_applications_reference_uk').on(t.reference),
  statusIdx: index('job_applications_status_idx').on(t.status),
  // The one-per-email-per-vacancy index is expressed in SQL with lower(), which
  // Drizzle cannot describe here. It exists in migration 0058 and is what the
  // duplicate-submission test exercises.
}));

export const jobApplicationEvents = pgTable('job_application_events', {
  id: serial('id').primaryKey(),
  applicationId: integer('application_id').notNull().references(() => jobApplications.id),
  kind: text('kind').notNull(),
  note: text('note'),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  appIdx: index('job_application_events_app_idx').on(t.applicationId, t.id),
}));

/** Messages between an applicant and the recruiting team, in-house (0113). */
export const jobApplicationMessages = pgTable('job_application_messages', {
  id: serial('id').primaryKey(),
  applicationId: integer('application_id').notNull().references(() => jobApplications.id),
  /** 'applicant' | 'staff' */
  author: text('author').notNull(),
  authorUserId: integer('author_user_id'),
  authorLabel: text('author_label'),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the other side read it. */
  readAt: timestamp('read_at', { withTimezone: true }),
}, (t) => ({
  appIdx: index('job_application_messages_app_idx').on(t.applicationId, t.id),
}));

export const interviews = pgTable('interviews', {
  id: serial('id').primaryKey(),
  applicationId: integer('application_id').notNull().references(() => jobApplications.id),
  round: integer('round').notNull().default(1),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  durationMinutes: integer('duration_minutes'),
  mode: text('mode'),
  location: text('location'),
  status: text('status').notNull().default('scheduled'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  roundIdx: uniqueIndex('interviews_round_uk').on(t.applicationId, t.round),
}));

export const interviewPanellists = pgTable('interview_panellists', {
  id: serial('id').primaryKey(),
  interviewId: integer('interview_id').notNull().references(() => interviews.id),
  personId: integer('person_id').notNull().references(() => persons.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uk: uniqueIndex('interview_panellists_uk').on(t.interviewId, t.personId),
}));

/**
 * ONE PANELLIST, ONE OPINION, RECORDED BEFORE THEY SEE THE OTHERS.
 *
 * The domain module refuses a second write from the same panellist. That is not
 * bureaucracy: a panel whose members revise their scores after reading each
 * other's is a panel with one opinion, and the point of a panel is that it has
 * several.
 */
export const interviewFeedback = pgTable('interview_feedback', {
  id: serial('id').primaryKey(),
  interviewId: integer('interview_id').notNull().references(() => interviews.id),
  panellistPersonId: integer('panellist_person_id').notNull().references(() => persons.id),
  /** 1..5. Coarse deliberately — a 1-100 scale invites precision no interviewer
   *  actually has. */
  score: integer('score'),
  recommendation: text('recommendation').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uk: uniqueIndex('interview_feedback_one_per_panellist_uk').on(t.interviewId, t.panellistPersonId),
}));

export const jobOffers = pgTable('job_offers', {
  id: serial('id').primaryKey(),
  applicationId: integer('application_id').notNull().references(() => jobApplications.id),
  positionId: integer('position_id').references(() => positions.id),
  reference: text('reference').notNull(),
  employmentType: employmentType('employment_type').notNull(),
  payBandCode: text('pay_band_code'),
  proposedStartOn: date('proposed_start_on').notNull(),
  status: text('status').notNull().default('draft'),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
  expiresOn: date('expires_on'),
  note: text('note'),
  /** Set when acceptance creates the employment — the join that closes the loop
   *  from vacancy to employee. */
  employmentId: integer('employment_id').references(() => employments.id),
  // ── 0149: the seat this offer holds (a trigger refuses one too many) ──
  vacancyId: integer('vacancy_id').references(() => vacancies.id),
  cohortLabel: text('cohort_label'),
  replacementForEmploymentId: integer('replacement_for_employment_id'),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  releaseReason: text('release_reason'),
  // ── 0156: the pay this offer was made on, kept as issued (a trigger refuses a change) ──
  payTerms: jsonb('pay_terms'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refIdx: uniqueIndex('job_offers_reference_uk').on(t.reference),
  oneLive: uniqueIndex('job_offers_one_live_uk').on(t.applicationId)
    .where(sql`status in ('draft', 'issued', 'accepted')`),
}));

// ─── 0105: spreadsheet imports of vacancies ─────────────────────────────────

/** One upload by HR: rows staged and validated, then imported in small batches. */
export const vacancyImports = pgTable('vacancy_imports', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull().unique(),
  filename: text('filename').notNull(),
  /** staging → validated → importing → imported | cancelled */
  status: text('status').notNull().default('staging'),
  totalRows: integer('total_rows').notNull().default(0),
  stagedRows: integer('staged_rows').notNull().default(0),
  validRows: integer('valid_rows').notNull().default(0),
  invalidRows: integer('invalid_rows').notNull().default(0),
  importedRows: integer('imported_rows').notNull().default(0),
  importedOpenings: integer('imported_openings').notNull().default(0),
  submitOnImport: boolean('submit_on_import').notNull().default(false),
  uploadedByUserId: integer('uploaded_by_user_id'),
  uploadedByLabel: text('uploaded_by_label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

/** 0107: a pay scale the Chief Executive sets and approves (src/db/recruitment.ts). */
export const recruitmentPayScales = pgTable('recruitment_pay_scales', {
  id: serial('id').primaryKey(),
  level: text('level').notNull(),
  departmentCode: text('department_code'),
  /** 'international' | 'all' */
  appliesTo: text('applies_to').notNull().default('international'),
  currency: text('currency').notNull().default('USD'),
  minMinor: bigint('min_minor', { mode: 'number' }).notNull(),
  maxMinor: bigint('max_minor', { mode: 'number' }),
  period: text('period').notNull().default('year'),
  /** 'proposed' | 'approved' */
  status: text('status').notNull().default('proposed'),
  proposedByUserId: integer('proposed_by_user_id'),
  approvedByUserId: integer('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** 0153: when the scale is next looked at against the market. */
  reviewBy: date('review_by'),
  /** 0153: why a scale the evidence did not back was approved all the same. */
  approvalReason: text('approval_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 0153: one source's pay range for a comparable role (src/db/pay-evidence.ts).
 * Gathered evidence is 'proposed' and backs no figure until a person with
 * hiring:decide accepts it; a rejected row stays, with the reason.
 */
export const payEvidence = pgTable('pay_evidence', {
  id: serial('id').primaryKey(),
  level: text('level').notNull(),
  /** Null: evidence for the level in any department. */
  departmentCode: text('department_code'),
  /** 'india' | 'international' */
  market: text('market').notNull().default('india'),
  roleCompared: text('role_compared').notNull(),
  location: text('location').notNull(),
  /** 'full-time' | 'contract' | 'freelance' | 'internship' */
  engagement: text('engagement').notNull().default('full-time'),
  sourceName: text('source_name').notNull(),
  url: text('url').notNull(),
  /** As the source dates itself: YYYY, YYYY-MM or YYYY-MM-DD; null when it gives none. */
  sourceDate: text('source_date'),
  currency: text('currency').notNull(),
  period: text('period').notNull(),
  lowMinor: bigint('low_minor', { mode: 'number' }),
  highMinor: bigint('high_minor', { mode: 'number' }),
  medianMinor: bigint('median_minor', { mode: 'number' }),
  /** 'high' | 'medium' | 'low' */
  confidence: text('confidence').notNull(),
  /** 'page' (read on the page) | 'snippet' (from a search result) */
  seenOn: text('seen_on'),
  note: text('note'),
  /** 'proposed' | 'accepted' | 'rejected' */
  status: text('status').notNull().default('proposed'),
  gatheredBy: text('gathered_by').notNull(),
  gatheredByUserId: integer('gathered_by_user_id'),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedByLabel: text('reviewed_by_label'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  bandIdx: index('pay_evidence_band_idx').on(t.level, t.departmentCode, t.status),
}));

/** Each row as it arrived, with its errors, and the vacancy it became. */
export const vacancyImportRows = pgTable('vacancy_import_rows', {
  id: serial('id').primaryKey(),
  importId: integer('import_id').notNull(),
  rowNo: integer('row_no').notNull(),
  data: jsonb('data').notNull(),
  errors: jsonb('errors').notNull().default([]),
  /** valid | invalid | duplicate | imported */
  status: text('status').notNull(),
  dedupeKey: text('dedupe_key'),
  openings: integer('openings'),
  vacancyId: integer('vacancy_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 0149: the four confirmations a post needs before it is published (work,
 * supervision, budget, compliance — src/lib/hiring/policy.ts). Append-only:
 * the latest row for an aspect is its state, so a withdrawn confirmation is a
 * row too, and the history says who confirmed what and when.
 */
export const vacancyReadiness = pgTable('vacancy_readiness', {
  id: serial('id').primaryKey(),
  vacancyId: integer('vacancy_id').notNull().references(() => vacancies.id),
  /** 'work' | 'supervision' | 'budget' | 'compliance' */
  aspect: text('aspect').notNull(),
  /** 'confirmed' | 'withdrawn' */
  state: text('state').notNull(),
  note: text('note'),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  vacIdx: index('vacancy_readiness_vacancy_idx').on(t.vacancyId, t.aspect, t.id),
}));

// ── 0156: one person's pay under the terms their post disclosed (src/db/pay-records.ts) ──
//
// The database holds these to their rules as well as the code does: a fixed
// plan's terms and a review's findings never change, an accepted milestone
// stays earned, appeals are kept as raised and decided, and corrections and
// events are only ever added. See drizzle/0156_hiring_pay_records.sql.

/** One person's incentive plan for one period, copied from their post's rules and fixed before it starts. */
export const incentivePlans = pgTable('incentive_plans', {
  id: serial('id').primaryKey(),
  reference: text('reference').notNull(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  vacancyId: integer('vacancy_id').references(() => vacancies.id),
  title: text('title').notNull(),
  periodStart: date('period_start').notNull(),
  periodEnd: date('period_end').notNull(),
  currency: text('currency').notNull(),
  variableMaxMinor: bigint('variable_max_minor', { mode: 'number' }).notNull(),
  reviewerLabel: text('reviewer_label').notNull(),
  partlyPercent: integer('partly_percent').notNull(),
  latePercent: integer('late_percent').notNull(),
  payoutRule: text('payout_rule').notNull(),
  payWithinDays: integer('pay_within_days').notNull(),
  appealDays: integer('appeal_days').notNull(),
  /** 'draft' | 'fixed' | 'reviewed' | 'paid' | 'withdrawn' */
  status: text('status').notNull().default('draft'),
  fixedAt: timestamp('fixed_at', { withTimezone: true }),
  fixedByUserId: integer('fixed_by_user_id'),
  fixedByLabel: text('fixed_by_label'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedByLabel: text('reviewed_by_label'),
  reviewNote: text('review_note'),
  /** The variable pay the review settled: never above the plan's maximum, never changed after. */
  earnedMinor: bigint('earned_minor', { mode: 'number' }),
  /** Approved working time in the period, from the timesheet, when the review was made. */
  approvedMinutes: integer('approved_minutes'),
  /** The work queue's warnings the reviewer was shown. */
  warnings: jsonb('warnings'),
  appealBy: date('appeal_by'),
  payBy: date('pay_by'),
  paidOn: date('paid_on'),
  paidReference: text('paid_reference'),
  paidByUserId: integer('paid_by_user_id'),
  withdrawnReason: text('withdrawn_reason'),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refUk: uniqueIndex('incentive_plans_reference_uk').on(t.reference),
  empIdx: index('incentive_plans_employment_idx').on(t.employmentId, t.periodStart),
  statusIdx: index('incentive_plans_status_idx').on(t.status, t.periodEnd),
}));

/** A plan's task: its terms, then what happened and what it earned. */
export const incentiveTasks = pgTable('incentive_tasks', {
  id: serial('id').primaryKey(),
  planId: integer('plan_id').notNull().references(() => incentivePlans.id),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  weight: integer('weight').notNull(),
  evidence: text('evidence').notNull(),
  /** 'none' | 'proportional' (src/lib/hiring/terms.ts CREDIT_RULES) */
  creditRule: text('credit_rule').notNull(),
  deadline: date('deadline').notNull(),
  /** The post's deadline in words, which the date was set from. */
  deadlineWords: text('deadline_words'),
  /** A task in the work queue (operations: tasks) whose warnings the reviewer reads. */
  taskId: integer('task_id').references(() => workTasks.id),
  deliveredPercent: integer('delivered_percent'),
  deliveredOn: date('delivered_on'),
  /** 'meets' | 'partly' | 'fails' */
  quality: text('quality'),
  blockedDays: integer('blocked_days').notNull().default(0),
  blockerNote: text('blocker_note'),
  controllable: boolean('controllable'),
  evidenceNote: text('evidence_note'),
  resultNote: text('result_note'),
  recordedByUserId: integer('recorded_by_user_id'),
  recordedByLabel: text('recorded_by_label'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }),
  creditBp: integer('credit_bp'),
  earnedMinor: bigint('earned_minor', { mode: 'number' }),
  creditReason: text('credit_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  planIdx: index('incentive_tasks_plan_idx').on(t.planId, t.position),
}));

/** An independent contractor's milestone, on the terms the post disclosed. */
export const milestoneRecords = pgTable('milestone_records', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  vacancyId: integer('vacancy_id').references(() => vacancies.id),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  feeMinor: bigint('fee_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  acceptance: text('acceptance').notNull(),
  revisionsIncluded: integer('revisions_included').notNull(),
  reviewDays: integer('review_days').notNull(),
  payWithinDays: integer('pay_within_days').notNull(),
  /** 'open' | 'submitted' | 'revision' | 'declined' | 'accepted' | 'settled' | 'cancelled' */
  status: text('status').notNull().default('open'),
  submissions: integer('submissions').notNull().default(0),
  revisionsUsed: integer('revisions_used').notNull().default(0),
  submittedOn: date('submitted_on'),
  reviewBy: date('review_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedByUserId: integer('decided_by_user_id'),
  decidedByLabel: text('decided_by_label'),
  decisionNote: text('decision_note'),
  acceptedOn: date('accepted_on'),
  payBy: date('pay_by'),
  settledOn: date('settled_on'),
  settledReference: text('settled_reference'),
  settledByUserId: integer('settled_by_user_id'),
  cancelledReason: text('cancelled_reason'),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  empUk: uniqueIndex('milestone_records_employment_position_uk').on(t.employmentId, t.position),
  statusIdx: index('milestone_records_status_idx').on(t.status),
}));

/** An appeal against a review or a milestone decision, decided by someone else. */
export const payAppeals = pgTable('pay_appeals', {
  id: serial('id').primaryKey(),
  /** 'incentive_plan' | 'milestone' */
  subject: text('subject').notNull(),
  subjectId: integer('subject_id').notNull(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  grounds: text('grounds').notNull(),
  raisedOn: date('raised_on').notNull(),
  raisedByUserId: integer('raised_by_user_id'),
  raisedByLabel: text('raised_by_label').notNull(),
  /** Which decision is appealed: 1 for a plan's review; a milestone's delivery number for its decision. One appeal each. */
  decisionRound: integer('decision_round').notNull().default(1),
  /** Who made the decision appealed, as it stood when the appeal was raised. */
  againstUserId: integer('against_user_id'),
  againstLabel: text('against_label'),
  /** 'open' | 'upheld' | 'dismissed' */
  status: text('status').notNull().default('open'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedByUserId: integer('decided_by_user_id'),
  decidedByLabel: text('decided_by_label'),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  openUk: uniqueIndex('pay_appeals_open_uk').on(t.subject, t.subjectId).where(sql`status = 'open'`),
  decisionUk: uniqueIndex('pay_appeals_decision_uk').on(t.subject, t.subjectId, t.decisionRound),
  empIdx: index('pay_appeals_employment_idx').on(t.employmentId, t.status),
}));

/** Pay added to a settled record. Never negative, never edited, never removed; its payment is recorded on it once. */
export const payCorrections = pgTable('pay_corrections', {
  id: serial('id').primaryKey(),
  subject: text('subject').notNull(),
  subjectId: integer('subject_id').notNull(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  reason: text('reason').notNull(),
  appealId: integer('appeal_id').references(() => payAppeals.id),
  madeByUserId: integer('made_by_user_id'),
  madeByLabel: text('made_by_label').notNull(),
  /** The day it was made, in India: a payment on an earlier day cannot have included it. */
  madeOn: date('made_on').notNull().default(sql`((now() AT TIME ZONE 'UTC') + interval '5 hours 30 minutes')::date`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  paidOn: date('paid_on'),
  paidReference: text('paid_reference'),
  paidByUserId: integer('paid_by_user_id'),
}, (t) => ({
  subjectIdx: index('pay_corrections_subject_idx').on(t.subject, t.subjectId),
  appealUk: uniqueIndex('pay_corrections_appeal_uk').on(t.appealId).where(sql`appeal_id is not null`),
}));

/** What happened to a pay record, in order. Append-only. */
export const payRecordEvents = pgTable('pay_record_events', {
  id: serial('id').primaryKey(),
  employmentId: integer('employment_id').notNull().references(() => employments.id),
  subject: text('subject').notNull(),
  subjectId: integer('subject_id').notNull(),
  kind: text('kind').notNull(),
  note: text('note'),
  amountMinor: bigint('amount_minor', { mode: 'number' }),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  subjectIdx: index('pay_record_events_subject_idx').on(t.subject, t.subjectId, t.id),
  empIdx: index('pay_record_events_employment_idx').on(t.employmentId, t.id),
}));
