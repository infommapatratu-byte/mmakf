import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import {
  createCourse, addModule, addLesson, addQuiz, addQuizQuestion, enrol,
  scheduleLiveClass, askQuestion, joinLiveClass, hideQuestion,
} from '../src/db/academy';
import { courseQuizzes, courseEnrolments, liveClassesOverview, askerNames, courseChoices } from '../src/db/academy-office';
import type { Principal } from '../src/lib/rbac';

let db: any;
let JH: number, DOJO: number, STUDENT: number, STUDENT_USER: number;
const NOW = new Date('2026-11-10T06:00:00Z');
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const admin = { principal: national };
let student: Principal;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  const [jh] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  JH = jh.id;
  const [d] = await db.insert(s.dojos).values({ code: 'DJ-1', name: 'Hombu', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  DOJO = d.id;
  STUDENT = (await createPerson(db, admin, { fullName: 'Asha Kumari', stateUnitId: JH, dojoId: DOJO } as any)).id;
  const [u] = await db.insert(s.users).values({ personId: STUDENT, email: 'asha@example.test' }).returning({ id: s.users.id });
  STUDENT_USER = u.id;
  student = { userId: STUDENT_USER, label: 'student', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
});

describe('academy office reads', () => {
  it('counts each quiz\'s questions and marks, and never lists the answer key', async () => {
    const course = await createCourse(db, admin, { slug: 'office-quiz', title: 'Stances' });
    const mod = await addModule(db, admin, { courseId: course.id, title: 'Module 1' });
    const lesson = await addLesson(db, admin, { moduleId: mod.id, kind: 'reading', title: 'Zenkutsu-dachi', body: 'Front stance.' });
    const quiz = await addQuiz(db, admin, { courseId: course.id, lessonId: lesson.id, title: 'Check 1', passMarkPercent: 70, attemptsAllowed: 3 });
    await addQuiz(db, admin, { courseId: course.id, title: 'Final', passMarkPercent: null });
    await addQuizQuestion(db, admin, { quizId: quiz.id, prompt: 'Which is the front stance?', kind: 'single', options: ['Zenkutsu-dachi', 'Kiba-dachi'], correctAnswer: '1', marks: 2 });
    await addQuizQuestion(db, admin, { quizId: quiz.id, prompt: 'The back leg is straight.', kind: 'true_false', correctAnswer: 'true' });

    const rows = await courseQuizzes(db, course.id);
    expect(rows).toHaveLength(2);
    const first = rows.find((r) => r.id === quiz.id)!;
    expect(first).toMatchObject({ title: 'Check 1', lessonTitle: 'Zenkutsu-dachi', passMarkPercent: 70, attemptsAllowed: 3, questions: 2, marks: 3 });
    expect(rows.find((r) => r.title === 'Final')).toMatchObject({ questions: 0, marks: 0, passMarkPercent: null });
    expect(JSON.stringify(rows)).not.toMatch(/correct/i);
  });

  it('lists enrolments with the learner\'s name and counts them by status', async () => {
    const course = await createCourse(db, admin, { slug: 'office-enrol', title: 'Kihon' });
    const mod = await addModule(db, admin, { courseId: course.id, title: 'M' });
    await addLesson(db, admin, { moduleId: mod.id, kind: 'reading', title: 'L', body: 'x' });
    const { publishCourse } = await import('../src/db/academy');
    await publishCourse(db, admin, course.id, NOW);
    await enrol(db, admin, { courseId: course.id, personId: STUDENT }, NOW);

    const out = await courseEnrolments(db, course.id);
    expect(out.total).toBe(1);
    expect(out.rows[0]).toMatchObject({ personId: STUDENT, fullName: 'Asha Kumari' });
    expect(out.rows[0].federationId).toBeTruthy();
    expect(Object.values(out.byStatus).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('summarises live classes: who joined, questions by status, links', async () => {
    const cls = await scheduleLiveClass(db, admin, { title: 'Saturday kata', scheduledStartAt: new Date('2026-11-14T12:30:00Z'), published: true }, NOW);
    await joinLiveClass(db, { principal: student }, { liveClassId: cls.id, personId: STUDENT, watchedSeconds: 600 }, {}, NOW);
    const q1 = await askQuestion(db, { principal: student }, { liveClassId: cls.id, personId: STUDENT, question: 'How low is kiba-dachi?' }, NOW);
    const q2 = await askQuestion(db, { principal: student }, { liveClassId: cls.id, personId: STUDENT, question: 'Off topic' }, NOW);
    await hideQuestion(db, admin, { questionId: q2.id, reason: 'off topic' });

    const list = await liveClassesOverview(db);
    const row = list.find((r) => r.id === cls.id)!;
    expect(row).toMatchObject({ title: 'Saturday kata', published: true, joined: 1, resources: 0, hasBroadcast: false });
    expect(row.questions).toMatchObject({ open: 1, hidden: 1 });
    expect(q1.id).toBeGreaterThan(0);

    const names = await askerNames(db, [STUDENT, STUDENT, 999999]);
    expect(names.get(STUDENT)).toBe('Asha Kumari');
    expect(names.size).toBe(1);
  });

  it('offers draft and published courses, not withdrawn ones, for a live class', async () => {
    const choices = await courseChoices(db);
    expect(choices.map((c) => c.title)).toEqual(expect.arrayContaining(['Stances', 'Kihon']));
    expect(choices.every((c) => ['draft', 'review', 'published'].includes(c.status))).toBe(true);
  });
});
