// The applicant's side of recruitment, in-house (owner, 28 November 2026).
//
//   · ONE JOB AT A TIME. applyForVacancy() (src/db/workforce.ts) refuses a
//     second open application from the same email, account or mobile number,
//     and any application from someone already hired; 0107 and 0113 back it
//     with unique indexes.
//   · STATUS AND MESSAGES ON /my/applications, behind the applicant's own
//     account. No reference and access code to keep.
//   · NOTICES BY WEB PUSH. Every change is an in-app notification tied to a
//     JOB_APPLICATION_* event, which the push fan-out (src/lib/push.ts) delivers
//     to the devices the applicant turned on. The topics are not "essential",
//     so the email fan-out never mails them: email carries one thing only, the
//     offer letter (offerLetterEmail()).
//   · WHEN AN APPLICATION IS NOT TAKEN FORWARD, the page suggests published
//     courses that build what the post asked for — read from the course
//     catalogue, never invented, and nothing when the catalogue has nothing.

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import { departments } from './team.schema';
import { queue } from '@/lib/notifications';
import { assertCanAnywhere } from '@/lib/rbac';
import { STAGES, STAGE_NEXT, STAGE_ORDER, defaultStages, parseGrade, payText, type Stage } from './recruitment';
import { publicCatalogue, CATEGORY_LABEL, type CatalogueCourse } from './course-catalogue';
import type { AuditContext } from './federation';

type DB = any;

export const APPLICATION_TOPICS = ['JOB_APPLICATION_UPDATED', 'JOB_APPLICATION_MESSAGE'] as const;
const CLOSED = ['accepted', 'declined', 'rejected', 'withdrawn'];
export const MESSAGE_MAX = 2000;

export class ApplicantDeskError extends Error {
  constructor(public code: 'not_found' | 'bad_input' | 'closed', message: string) { super(message); }
}
export const isApplicantDeskError = (e: unknown): e is ApplicantDeskError => e instanceof ApplicantDeskError;

/**
 * Push on for the application topics, email off, for an applicant's account.
 * Applying is asking to hear back; the device itself still has to be allowed
 * (/my/devices). Never overwrites a choice the person made.
 */
export async function turnOnApplicationNotices(db: DB, userId: number) {
  for (const topic of APPLICATION_TOPICS) {
    await db.insert(s.notificationPreferences)
      .values({ userId, topic, channelInApp: true, channelEmail: false, channelPush: true })
      .onConflictDoNothing();
  }
}

/**
 * Tell the applicant, in-house: an in-app notification on their account, tied to
 * an event the push fan-out delivers. Applications made before accounts were
 * required (no account) have nowhere in-house to be told, and are skipped.
 */
export async function notifyApplicant(db: DB, applicationId: number, kind: 'update' | 'message', title: string, body: string) {
  const [a] = await db.select({ id: w.jobApplications.id, userId: w.jobApplications.applicantUserId, reference: w.jobApplications.reference })
    .from(w.jobApplications).where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a?.userId) return null;
  const eventType = kind === 'message' ? 'JOB_APPLICATION_MESSAGE' : 'JOB_APPLICATION_UPDATED';
  const now = new Date();
  const [ev] = await db.insert(s.domainEvents).values({
    eventType, entityType: 'job_application', entityId: String(a.id),
    payload: { reference: a.reference }, classification: 'confidential' as any,
    actorUserId: null, actorLabel: 'recruitment', occurredAt: now, publishedAt: now,
  }).returning({ id: s.domainEvents.id });
  return queue(db, { userId: a.userId, channel: 'in_app', title: title.slice(0, 200), body: body.slice(0, 2000), linkUrl: `/my/applications#${a.reference}`, domainEventId: ev.id });
}

/** The notice for a move, worded for the candidate. */
export async function noticeForChange(db: DB, applicationId: number, change: 'stage' | 'rejected' | 'interview' | 'offer' | 'accepted' | 'declined', detail = '') {
  const [a] = await db.select({ stage: w.jobApplications.stage, title: w.vacancies.title })
    .from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) return null;
  const st = a.stage as Stage;
  const text: Record<typeof change, [string, string]> = {
    stage: [`${a.title}: ${STAGES[st] ?? 'a new stage'}`, STAGE_NEXT[st] ?? 'Your application has moved to its next stage.'],
    rejected: [`${a.title}: not taken forward`, 'Thank you for applying. Your page suggests courses that build what this post asked for.'],
    interview: [`${a.title}: interview arranged`, detail || 'An interview is arranged. The details are on your page.'],
    offer: [`${a.title}: an offer`, 'The federation is making you an offer. The offer letter is on its way to your email, and the details are on your page.'],
    accepted: [`${a.title}: offer accepted`, 'Welcome to the federation. HR will be in touch about joining.'],
    declined: [`${a.title}: offer declined`, 'The offer is recorded as declined.'],
  };
  const [title, body] = text[change];
  return notifyApplicant(db, applicationId, 'update', title, body);
}

// ─── Messages ────────────────────────────────────────────────────────────────

function cleanBody(body: unknown): string {
  const t = String(body ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) throw new ApplicantDeskError('bad_input', 'Write a message first.');
  if (t.length > MESSAGE_MAX) throw new ApplicantDeskError('bad_input', `A message can be up to ${MESSAGE_MAX.toLocaleString('en-IN')} characters.`);
  return t;
}

async function ownApplication(db: DB, userId: number, reference: string) {
  const [a] = await db.select().from(w.jobApplications)
    .where(and(eq(w.jobApplications.reference, String(reference || '').slice(0, 40)), eq(w.jobApplications.applicantUserId, userId))).limit(1);
  if (!a) throw new ApplicantDeskError('not_found', 'No application of yours matches that reference.');
  return a;
}

/** The applicant writes to the recruiting team about their own application. */
export async function sendApplicantMessage(db: DB, userId: number, reference: string, body: unknown) {
  const a = await ownApplication(db, userId, reference);
  if (a.status === 'withdrawn') throw new ApplicantDeskError('closed', 'This application is withdrawn.');
  const [m] = await db.insert(w.jobApplicationMessages).values({ applicationId: a.id, author: 'applicant', authorUserId: userId, authorLabel: a.applicantName, body: cleanBody(body) }).returning();
  return m;
}

/** The recruiting team replies; the applicant is told by push. */
export async function sendStaffMessage(db: DB, ctx: AuditContext, applicationId: number, body: unknown) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const [a] = await db.select({ id: w.jobApplications.id }).from(w.jobApplications).where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) throw new ApplicantDeskError('not_found', 'No such application.');
  const [m] = await db.insert(w.jobApplicationMessages).values({
    applicationId, author: 'staff', authorUserId: ctx.principal.userId ?? null, authorLabel: 'MMAKF recruitment', body: cleanBody(body),
  }).returning();
  await notifyApplicant(db, applicationId, 'message', 'A message about your job application', m.body.length > 140 ? `${m.body.slice(0, 137)}…` : m.body);
  return m;
}

/** The thread on the desk; reading it marks the applicant's messages read. */
export async function deskThread(db: DB, principal: any, applicationId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  const [a] = await db.select({
    id: w.jobApplications.id, reference: w.jobApplications.reference, applicantName: w.jobApplications.applicantName,
    status: w.jobApplications.status, stage: w.jobApplications.stage, vacancyId: w.jobApplications.vacancyId,
    title: w.vacancies.title, hasAccount: sql<boolean>`${w.jobApplications.applicantUserId} is not null`,
  }).from(w.jobApplications).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) throw new ApplicantDeskError('not_found', 'No such application.');
  const messages = await db.select().from(w.jobApplicationMessages).where(eq(w.jobApplicationMessages.applicationId, applicationId)).orderBy(asc(w.jobApplicationMessages.id));
  await db.update(w.jobApplicationMessages).set({ readAt: new Date() })
    .where(and(eq(w.jobApplicationMessages.applicationId, applicationId), eq(w.jobApplicationMessages.author, 'applicant'), isNull(w.jobApplicationMessages.readAt)));
  return { application: a, messages };
}

/** Unread applicant messages per application, for the desk's list. */
export async function deskUnread(db: DB, applicationIds: number[]): Promise<Map<number, number>> {
  if (!applicationIds.length) return new Map();
  const rows = await db.select({ id: w.jobApplicationMessages.applicationId, n: sql<number>`count(*)::int` }).from(w.jobApplicationMessages)
    .where(and(inArray(w.jobApplicationMessages.applicationId, applicationIds), eq(w.jobApplicationMessages.author, 'applicant'), isNull(w.jobApplicationMessages.readAt)))
    .groupBy(w.jobApplicationMessages.applicationId);
  return new Map((rows as any[]).map((r) => [r.id, Number(r.n)]));
}

// ─── The applicant's page ────────────────────────────────────────────────────

/** Everything /my/applications shows, for one account. Reading it marks the team's messages read. */
export async function myApplicationsDesk(db: DB, userId: number) {
  const apps: any[] = await db.select({
    id: w.jobApplications.id, reference: w.jobApplications.reference, status: w.jobApplications.status, stage: w.jobApplications.stage,
    createdAt: w.jobApplications.createdAt, karateGrade: w.jobApplications.karateGrade, yearsExperience: w.jobApplications.yearsExperience,
    fitNotes: w.jobApplications.fitNotes,
    vacancyId: w.vacancies.id, title: w.vacancies.title, slug: w.vacancies.slug, published: w.vacancies.published, vacancyStatus: w.vacancies.status,
    stages: w.vacancies.stages, level: w.vacancies.level, state: w.vacancies.state, city: w.vacancies.city, country: w.vacancies.country,
    requiredGrade: w.vacancies.requiredGrade, minExperienceYears: w.vacancies.minExperienceYears, qualifications: w.vacancies.qualifications,
    departmentCode: departments.code, departmentName: departments.name,
    salaryStatus: w.vacancies.salaryStatus, salaryMinMinor: w.vacancies.salaryMinMinor, salaryMaxMinor: w.vacancies.salaryMaxMinor,
    salaryCurrency: w.vacancies.salaryCurrency, salaryPeriod: w.vacancies.salaryPeriod, payKind: w.vacancies.payKind,
    pausedAt: w.vacancies.pausedAt, holdReason: w.vacancies.holdReason, termsSnapshot: w.jobApplications.termsSnapshot,
  }).from(w.jobApplications)
    .innerJoin(w.vacancies, eq(w.vacancies.id, w.jobApplications.vacancyId))
    .leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(eq(w.jobApplications.applicantUserId, userId))
    .orderBy(desc(w.jobApplications.id)).limit(20);
  if (!apps.length) return [];
  const ids = apps.map((a) => a.id);
  const [events, interviews, messages] = await Promise.all([
    db.select().from(w.jobApplicationEvents).where(inArray(w.jobApplicationEvents.applicationId, ids)).orderBy(asc(w.jobApplicationEvents.id)),
    db.select().from(w.interviews).where(inArray(w.interviews.applicationId, ids)).orderBy(asc(w.interviews.round)),
    db.select().from(w.jobApplicationMessages).where(inArray(w.jobApplicationMessages.applicationId, ids)).orderBy(asc(w.jobApplicationMessages.id)),
  ]);
  await db.update(w.jobApplicationMessages).set({ readAt: new Date() })
    .where(and(inArray(w.jobApplicationMessages.applicationId, ids), eq(w.jobApplicationMessages.author, 'staff'), isNull(w.jobApplicationMessages.readAt)));
  const catalogue = apps.some((a) => a.status === 'rejected') ? await publicCatalogue(db).catch(() => []) : [];
  const KIND: Record<string, string> = {
    ...STAGES, rejected: 'Not taken forward', withdrawn: 'Withdrawn', shortlisted: 'Shortlisted', interviewing: 'Interviewing',
    offered: 'Offer made', accepted: 'Offer accepted', declined: 'Offer declined', interview_scheduled: 'Interview arranged',
    // The seat lifecycle (25 December 2026), in the applicant's words.
    offer_lapsed: 'The offer lapsed unanswered; you are still in final selection',
    waitlisted: 'Selected: waiting for a seat to come free',
    waitlist_left: 'No longer on the waitlist',
    joined: 'Started',
  };
  return apps.map((a) => {
    const stages = (((a.stages as string[] | null) ?? defaultStages(a.level, a.departmentCode)).filter((st) => st in STAGES)) as Stage[];
    return {
      ...a,
      closed: CLOSED.includes(a.status),
      canWithdraw: !CLOSED.includes(a.status),
      canMessage: a.status !== 'withdrawn',
      stageList: stages,
      // The pay they applied on, when it was recorded; otherwise what the post says now.
      pay: payText((a.termsSnapshot as any)?.payKind ? (a.termsSnapshot as any) : a),
      postOpen: a.published && a.vacancyStatus === 'open' && !a.pausedAt && !a.holdReason,
      // Said to the applicant: their application is untouched while the post is paused.
      postPaused: a.vacancyStatus === 'open' && !!(a.pausedAt || a.holdReason),
      history: (events as any[]).filter((e) => e.applicationId === a.id).map((e) => ({ at: e.createdAt, label: KIND[e.kind] ?? e.kind })),
      interviews: (interviews as any[]).filter((i) => i.applicationId === a.id),
      messages: (messages as any[]).filter((m) => m.applicationId === a.id),
      recommendations: a.status === 'rejected' ? recommendCourses(a, catalogue) : [],
    };
  });
}

/** Unread messages from the team, for the account's menu and /my. */
export async function applicantUnread(db: DB, userId: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(w.jobApplicationMessages)
    .innerJoin(w.jobApplications, eq(w.jobApplications.id, w.jobApplicationMessages.applicationId))
    .where(and(eq(w.jobApplications.applicantUserId, userId), eq(w.jobApplicationMessages.author, 'staff'), isNull(w.jobApplicationMessages.readAt)));
  return Number(r?.n ?? 0);
}

// ─── Courses that build what the post asked for ──────────────────────────────

/** Words that tie a department's work to the catalogue's categories and titles. */
const DEPARTMENT_SKILLS: Record<string, string[]> = {
  INSTRUCTION: ['instructor-development', 'instructor', 'coaching', 'teaching', 'grading-preparation', 'kata', 'kihon', 'kumite'],
  EDUCATION: ['instructor-development', 'instructor', 'teaching', 'coaching'],
  OFFICIALS: ['referee', 'judge', 'officiating', 'wkf-performance', 'rules', 'grading-preparation'],
  EVENTS: ['competition', 'wkf-performance', 'referee', 'event'],
  SECURITY: ['self-defence', 'safety', 'first aid'],
  SPORTSCI: ['conditioning', 'sports science', 'wkf-performance', 'fitness'],
  MEDICAL: ['first aid', 'safeguarding', 'safety', 'children'],
  PROGRAMMES: ['self-defence', 'children', 'instructor-development', 'teaching'],
  GLOBE: ['instructor-development', 'teaching', 'self-defence', 'coaching'],
};

/**
 * Published courses that build what the post asked for, best first, each with
 * the reason it is suggested. Pure: the catalogue is read once by the caller.
 * The gaps come from the scoring of the application (fitNotes) — a grade below
 * the post's, experience short of it — and the department's kind of work.
 */
export function recommendCourses(app: {
  departmentCode?: string | null; title?: string | null; requiredGrade?: string | null; karateGrade?: string | null;
  minExperienceYears?: number | null; yearsExperience?: number | null; fitNotes?: any;
}, catalogue: CatalogueCourse[], limit = 3): Array<{ slug: string; title: string; category: string | null; reason: string }> {
  if (!catalogue.length) return [];
  const want = new Map<string, string>();
  const add = (word: string, reason: string) => { if (!want.has(word)) want.set(word, reason); };
  const required = app.requiredGrade ? parseGrade(app.requiredGrade) : null;
  const held = app.karateGrade ? parseGrade(app.karateGrade) : null;
  if (required && (!held || held.rank < required.rank)) {
    for (const wd of ['grading-preparation', 'grading', 'kata', 'kihon', 'dan']) add(wd, `The post asks for ${app.requiredGrade}; this prepares you for your next grading.`);
  }
  if ((app.minExperienceYears ?? 0) > (app.yearsExperience ?? 0)) {
    for (const wd of ['instructor-development', 'instructor', 'coaching', 'teaching']) add(wd, `The post asks for ${app.minExperienceYears}+ years' experience; this builds teaching experience under the federation.`);
  }
  const unmet = ((app.fitNotes as any[]) ?? []).filter((n) => n && !n.ok).map((n) => String(n.text).toLowerCase()).join(' ');
  if (/first aid/.test(unmet)) add('first aid', 'The post asks for first aid.');
  for (const wd of DEPARTMENT_SKILLS[String(app.departmentCode ?? '')] ?? []) add(wd, `Builds the skills ${app.title ? `a ${app.title}` : 'this post'} uses.`);
  const scored = catalogue.map((c) => {
    const hay = `${c.category ?? ''} ${c.title} ${c.summary ?? ''}`.toLowerCase();
    let score = 0;
    let reason = '';
    for (const [word, why] of want) {
      if (hay.includes(word)) { score += c.category === word ? 3 : 1; if (!reason) reason = why; }
    }
    return { c, score, reason };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.c.title.localeCompare(b.c.title));
  return scored.slice(0, limit).map(({ c, reason }) => ({ slug: c.slug, title: c.title, category: c.category ? (CATEGORY_LABEL[c.category] ?? c.category) : null, reason }));
}

// ─── The offer letter: the one email recruitment sends ────────────────────────

export function offerLetterEmail(input: {
  applicantName: string; reference: string; title: string; employmentType: string; proposedStartOn: string;
  expiresOn?: string | null; pay?: string | null; location?: string | null;
}): { subject: string; text: string } {
  return {
    subject: `Offer of appointment: ${input.title} (${input.reference})`,
    text: [
      `Dear ${input.applicantName},`, '',
      `The Modern Martial Arts Karate-Do Federation of India is pleased to offer you the post of ${input.title}.`, '',
      `Reference: ${input.reference}`,
      `Employment: ${input.employmentType.replace(/_/g, ' ')}`,
      input.location ? `Place: ${input.location}` : '',
      input.pay ? `Pay: ${input.pay}` : '',
      `Proposed start: ${input.proposedStartOn}`,
      input.expiresOn ? `Please accept or decline by ${input.expiresOn}.` : '',
      '',
      'The offer, its terms and your reply are on your applications page: https://www.mmakf.in/my/applications', '',
      'MMAKF Recruitment',
      'Modern Martial Arts Karate-Do Federation of India',
    ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n'),
  };
}

export { STAGE_ORDER };
