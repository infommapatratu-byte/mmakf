// The office's view of the academy.
//
// academy.ts records quizzes, enrolments, live classes, attendance, questions
// and resources, and enforces every rule about them. Its writers had no
// control on any page: a course could not be given a quiz, a live class could
// not be scheduled, a paid enrolment could not be activated or completed, and
// a question asked in class could not be answered. This module only READS what
// the office needs to see beside those controls; every write still goes
// through academy.ts and its permission checks.
//
// No answer key leaves this module: quizzes are counted, never listed with
// their correct answers.

import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import * as s from './schema';

type DB = any;

export interface OfficeQuiz {
  id: number;
  title: string;
  lessonId: number | null;
  lessonTitle: string | null;
  passMarkPercent: number | null;
  attemptsAllowed: number | null;
  timeLimitMinutes: number | null;
  questions: number;
  marks: number;
}

/** A course's quizzes with how many questions and marks each carries. */
export async function courseQuizzes(db: DB, courseId: number): Promise<OfficeQuiz[]> {
  const rows = await db.select({
    id: s.quizzes.id, title: s.quizzes.title, lessonId: s.quizzes.lessonId,
    passMarkPercent: s.quizzes.passMarkPercent, attemptsAllowed: s.quizzes.attemptsAllowed,
    timeLimitMinutes: s.quizzes.timeLimitMinutes, lessonTitle: s.lessons.title,
  })
    .from(s.quizzes)
    .leftJoin(s.lessons, eq(s.quizzes.lessonId, s.lessons.id))
    .where(eq(s.quizzes.courseId, courseId))
    .orderBy(asc(s.quizzes.id));
  if (!rows.length) return [];
  const counts = await db.select({
    quizId: s.quizQuestions.quizId,
    n: sql<number>`count(*)::int`,
    marks: sql<number>`coalesce(sum(${s.quizQuestions.marks}), 0)::int`,
  }).from(s.quizQuestions)
    .where(inArray(s.quizQuestions.quizId, rows.map((r: any) => r.id)))
    .groupBy(s.quizQuestions.quizId);
  const by = new Map<number, { n: number; marks: number }>(counts.map((c: any) => [c.quizId, { n: Number(c.n), marks: Number(c.marks) }]));
  return rows.map((r: any) => ({
    id: r.id, title: r.title, lessonId: r.lessonId ?? null, lessonTitle: r.lessonTitle ?? null,
    passMarkPercent: r.passMarkPercent ?? null, attemptsAllowed: r.attemptsAllowed ?? null,
    timeLimitMinutes: r.timeLimitMinutes ?? null,
    questions: by.get(r.id)?.n ?? 0, marks: by.get(r.id)?.marks ?? 0,
  }));
}

export interface OfficeEnrolment {
  id: number;
  personId: number;
  fullName: string;
  federationId: string | null;
  status: string;
  enrolledAt: Date | null;
  completedAt: Date | null;
  progressPercent: number | null;
  certificateId: number | null;
  orderId: number | null;
}

/** A course's enrolments, newest first, with the learner's name and member ID. */
export async function courseEnrolments(db: DB, courseId: number, limit = 200): Promise<{ rows: OfficeEnrolment[]; total: number; byStatus: Record<string, number> }> {
  const cap = Math.min(Math.max(1, limit), 500);
  const rows = await db.select({
    id: s.enrolments.id, personId: s.enrolments.personId, status: s.enrolments.status,
    enrolledAt: s.enrolments.enrolledAt, completedAt: s.enrolments.completedAt,
    progressPercent: s.enrolments.progressPercent, certificateId: s.enrolments.certificateId,
    orderId: s.enrolments.orderId, fullName: s.persons.fullName, federationId: s.persons.federationId,
  })
    .from(s.enrolments)
    .innerJoin(s.persons, eq(s.enrolments.personId, s.persons.id))
    .where(eq(s.enrolments.courseId, courseId))
    .orderBy(desc(s.enrolments.enrolledAt), desc(s.enrolments.id))
    .limit(cap);
  const grouped = await db.select({ status: s.enrolments.status, n: sql<number>`count(*)::int` })
    .from(s.enrolments).where(eq(s.enrolments.courseId, courseId)).groupBy(s.enrolments.status);
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const g of grouped) { byStatus[String(g.status)] = Number(g.n); total += Number(g.n); }
  return {
    rows: rows.map((r: any) => ({
      id: r.id, personId: r.personId, fullName: r.fullName, federationId: r.federationId ?? null,
      status: String(r.status), enrolledAt: r.enrolledAt ?? null, completedAt: r.completedAt ?? null,
      progressPercent: r.progressPercent == null ? null : Number(r.progressPercent),
      certificateId: r.certificateId ?? null, orderId: r.orderId ?? null,
    })),
    total,
    byStatus,
  };
}

export interface OfficeLiveClass {
  id: number;
  code: string;
  title: string;
  summary: string | null;
  topic: string | null;
  courseId: number | null;
  courseTitle: string | null;
  scheduledStartAt: Date | null;
  status: string;
  visibility: string;
  published: boolean;
  hasBroadcast: boolean;
  /** Where it happens (drizzle/0092): youtube | zoom | meet | other. */
  platform: string;
  hasJoinUrl: boolean;
  youtubeChannelId: string | null;
  joined: number;
  questions: Record<string, number>;
  resources: number;
}

/** Live classes, the next and most recent first, with joins, questions and resources counted. */
export async function liveClassesOverview(db: DB, limit = 60): Promise<OfficeLiveClass[]> {
  const cap = Math.min(Math.max(1, limit), 200);
  const rows = await db.select({
    id: s.liveClasses.id, code: s.liveClasses.code, title: s.liveClasses.title, summary: s.liveClasses.summary,
    topic: s.liveClasses.topic, courseId: s.liveClasses.courseId, scheduledStartAt: s.liveClasses.scheduledStartAt,
    status: s.liveClasses.status, visibility: s.liveClasses.visibility, published: s.liveClasses.published,
    broadcastId: s.liveClasses.broadcastId, courseTitle: s.courses.title,
    platform: s.liveClasses.platform, joinUrl: s.liveClasses.joinUrl, youtubeChannelId: s.liveClasses.youtubeChannelId,
  })
    .from(s.liveClasses)
    .leftJoin(s.courses, eq(s.liveClasses.courseId, s.courses.id))
    .orderBy(sql`${s.liveClasses.scheduledStartAt} desc nulls first`, desc(s.liveClasses.id))
    .limit(cap);
  if (!rows.length) return [];
  const ids = rows.map((r: any) => r.id);
  const [joins, questions, resources] = await Promise.all([
    db.select({ id: s.liveClassAttendance.liveClassId, n: sql<number>`count(*)::int` })
      .from(s.liveClassAttendance).where(inArray(s.liveClassAttendance.liveClassId, ids)).groupBy(s.liveClassAttendance.liveClassId),
    db.select({ id: s.liveClassQuestions.liveClassId, status: s.liveClassQuestions.status, n: sql<number>`count(*)::int` })
      .from(s.liveClassQuestions).where(inArray(s.liveClassQuestions.liveClassId, ids)).groupBy(s.liveClassQuestions.liveClassId, s.liveClassQuestions.status),
    db.select({ id: s.liveClassResources.liveClassId, n: sql<number>`count(*)::int` })
      .from(s.liveClassResources).where(inArray(s.liveClassResources.liveClassId, ids)).groupBy(s.liveClassResources.liveClassId),
  ]);
  const joined = new Map<number, number>(joins.map((j: any) => [j.id, Number(j.n)]));
  const res = new Map<number, number>(resources.map((r: any) => [r.id, Number(r.n)]));
  const qs = new Map<number, Record<string, number>>();
  for (const q of questions) {
    const m = qs.get(q.id) ?? {};
    m[String(q.status)] = Number(q.n);
    qs.set(q.id, m);
  }
  return rows.map((r: any) => ({
    id: r.id, code: r.code, title: r.title, summary: r.summary ?? null, topic: r.topic ?? null,
    courseId: r.courseId ?? null, courseTitle: r.courseTitle ?? null,
    scheduledStartAt: r.scheduledStartAt ?? null, status: String(r.status), visibility: String(r.visibility),
    published: Boolean(r.published), hasBroadcast: r.broadcastId != null,
    platform: String(r.platform ?? 'youtube'), hasJoinUrl: !!r.joinUrl, youtubeChannelId: r.youtubeChannelId ?? null,
    joined: joined.get(r.id) ?? 0, questions: qs.get(r.id) ?? {}, resources: res.get(r.id) ?? 0,
  }));
}

/** Names for the people who asked questions, for the moderation list. */
export async function askerNames(db: DB, personIds: number[]): Promise<Map<number, string>> {
  const ids = [...new Set(personIds.filter((n) => Number.isInteger(n)))];
  if (!ids.length) return new Map();
  const rows = await db.select({ id: s.persons.id, fullName: s.persons.fullName }).from(s.persons).where(inArray(s.persons.id, ids));
  return new Map(rows.map((r: any) => [r.id, r.fullName]));
}

/** Draft and published courses, for choosing which course a live class belongs to. */
export async function courseChoices(db: DB): Promise<Array<{ id: number; title: string; status: string }>> {
  return db.select({ id: s.courses.id, title: s.courses.title, status: s.courses.status })
    .from(s.courses)
    .where(inArray(s.courses.status, ['draft', 'review', 'published']))
    .orderBy(asc(s.courses.title))
    .limit(300);
}
