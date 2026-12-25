// Who may teach, what 2nd and 3rd Dan are paid, and Jamshedpur (owner, 28 November 2026):
// "those who are 1st Dan, they are not even allowed, and those who are 2nd or
// 3rd, their compensation is 9–25k"; specialist and more senior teaching posts
// need 4th Dan or above; "put some positions of Jamshedpur also".
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { isTeachingPost, teachingMinimum, INSTRUCTOR_MIN_GRADE, SENIOR_INSTRUCTOR_MIN_GRADE, INSTRUCTOR_PAY_MINOR } from '../src/lib/karate-grades';
import { validateFields, instructorRows, INSTRUCTOR_DEFAULTS, careersSearch, careerVacancy } from '../src/db/recruitment';
import { applyForVacancy } from '../src/db/workforce';

let db: any;
const statements = (f: string) => readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
const file = (prefix: string) => readdirSync('drizzle').find((f) => f.startsWith(prefix))!;
const run = async (prefix: string) => { for (const st of statements(file(prefix))) await db.execute(st); };

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) { const t = st.trim(); if (t) await pg.exec(t); }
  }
  db = drizzle(pg, { schema: s });
  // Without a super administrator the data migrations loaded nothing; with one, they load as in production.
  await db.insert(s.users).values({ id: 40, email: 'owner@example.test', status: 'active' }).onConflictDoNothing();
  await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
  for (const p of ['0109_', '0110_', '0111_', '0112_', '0124_']) await run(p);
}, 240_000);

describe('the teaching floors', () => {
  it('knows a teaching post, and never lets one ask for less than 2nd Dan', () => {
    expect(INSTRUCTOR_MIN_GRADE).toBe('2nd Dan');
    expect(SENIOR_INSTRUCTOR_MIN_GRADE).toBe('4th Dan');
    expect(INSTRUCTOR_PAY_MINOR).toMatchObject({ min: 900_000, max: 2_500_000, currency: 'INR', period: 'month' });
    for (const t of ['Karate Instructor', 'Specialist Karate Instructor', 'Master Trainer', 'Cluster Head Instructor', 'Grading Examiner', 'State Technical Director', 'National Team Coach'])
      expect(isTeachingPost(t), t).toBe(true);
    for (const t of ['District Manager', 'Payroll Specialist', 'Chief Security Officer']) expect(isTeachingPost(t), t).toBe(false);
    expect(teachingMinimum('Karate Instructor', '1st Dan')!.label).toBe('2nd Dan');
    expect(teachingMinimum('Karate Instructor', null)!.label).toBe('2nd Dan');
    expect(teachingMinimum('Specialist Karate Instructor', '4th Dan')!.label).toBe('4th Dan');
    expect(teachingMinimum('District Manager', '1st Dan')).toBeNull();
    // An intern teaches nobody, whatever the title names (owner's specification, 25 December 2026).
    for (const t of ['Instructor Training Coordination Intern', 'Instructor Workforce Management Intern', 'Coach Education Internship'])
      expect(isTeachingPost(t), t).toBe(false);
    expect(teachingMinimum('Karate Instructor', null, 'internship')).toBeNull();
    expect(teachingMinimum('Karate Instructor', null, 'executive')!.label).toBe('2nd Dan');
  });

  it('refuses a teaching post asking for 1st Dan, and fills a blank grade with 2nd Dan', () => {
    const base = {
      title: 'Karate Instructor', department: 'Karate instruction and coaching', level: 'Executive (junior or senior)',
      employment_type: 'Contract', openings: '5', country: 'India', state: 'Jharkhand', city: 'Ranchi',
      work_arrangement: 'On site', international: 'No', description: 'Teach classes.', responsibilities: 'Teach classes',
      qualifications: 'Black belt', experience: 'Two years', reports_to: 'Cluster Head Instructor',
    };
    const dept = [{ id: 1, code: 'INSTRUCTION', name: 'Karate instruction and coaching', active: true }];
    expect(validateFields({ ...base, required_grade: '1st Dan' }, dept).errors.join(' ')).toMatch(/2nd Dan or above; 1st Dan is not accepted/);
    expect(validateFields(base, dept).fields!.requiredGrade).toBe('2nd Dan');
    expect(validateFields({ ...base, required_grade: '3rd Dan' }, dept).fields!.requiredGrade).toBe('3rd Dan');
    // The proposal sheet for instructors per state starts from the owner's rule.
    expect(INSTRUCTOR_DEFAULTS.required_grade).toBe('2nd Dan');
    expect(instructorRows({ Goa: '3' })[0]).toMatchObject({ level: 'Executive (junior or senior)', required_grade: '2nd Dan' });
  });
});

describe('migration 0124 on the live posts', () => {
  it('approves the ₹9,000–25,000 scale for 2nd and 3rd Dan Karate Instructors, once', async () => {
    const scales = await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.level, 'executive'));
    const mine = scales.filter((x: any) => x.departmentCode === 'INSTRUCTION');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ minMinor: 900_000, maxMinor: 2_500_000, currency: 'INR', period: 'month', status: 'approved', approvedByUserId: 40 });
  });

  it('every Karate Instructor post takes 2nd Dan and above and pays ₹9,000–25,000 a month, approved', async () => {
    const rows = (await db.select().from(w.vacancies)).filter((r: any) => r.title === 'Karate Instructor');
    expect(rows.length).toBeGreaterThan(780);
    for (const r of rows) {
      expect(r).toMatchObject({ requiredGrade: '2nd Dan', level: 'executive', salaryMinMinor: 900_000, salaryMaxMinor: 2_500_000, salaryPeriod: 'month', salaryCurrency: 'INR', salaryStatus: 'approved', published: true });
      expect(r.qualifications).toMatch(/2nd Dan \(Nidan\) or 3rd Dan \(Sandan\)/);
      expect(r.qualifications).not.toMatch(/1st Dan/);
      expect(r.dedupeKey).toMatch(/\|executive\|/);
    }
  });

  it('every other teaching post needs 4th Dan or above, and a post asking for more keeps its grade', async () => {
    const rows = await db.select().from(w.vacancies);
    const grade = (title: string) => [...new Set(rows.filter((r: any) => r.title === title).map((r: any) => r.requiredGrade))];
    expect(grade('Cluster Head Instructor')).toEqual(['4th Dan']);
    expect(grade('Master Trainer')).toEqual(['4th Dan']);
    expect(grade('Corporate Wellbeing and Team-Building Trainer')).toEqual(['4th Dan']);
    expect(grade('MMAKF Globe Instructor')).toEqual(['4th Dan']);
    expect(grade('Defensive Tactics Instructor (Security Team)')).toEqual(['4th Dan']);
    expect(grade('State Technical Director')).toEqual(['5th Dan']);
    const ch = rows.find((r: any) => r.title === 'Cluster Head Instructor' && r.city !== 'Jamshedpur');
    expect(ch.qualifications).toMatch(/^Black belt, 4th Dan or above;/);
    // No teaching post anywhere still takes a 1st Dan.
    const teaching = rows.filter((r: any) => isTeachingPost(r.title) && !['withdrawn', 'closed', 'filled'].includes(r.status));
    expect(teaching.filter((r: any) => !r.requiredGrade || ['1st Dan'].includes(r.requiredGrade) || /kyu/i.test(r.requiredGrade))).toEqual([]);
  });

  it('publishes four posts in Jamshedpur, paid on approved scales', async () => {
    const jam = (await db.select().from(w.vacancies)).filter((r: any) => r.city === 'Jamshedpur');
    const by = Object.fromEntries(jam.map((r: any) => [r.title, r]));
    expect(Object.keys(by).sort()).toEqual(['Cluster Head Instructor', 'Karate Instructor', 'Specialist Karate Instructor', "Women's Self-Defence Instructor"]);
    expect(by['Karate Instructor']).toMatchObject({ openings: 25, requiredGrade: '2nd Dan', salaryMinMinor: 900_000, salaryMaxMinor: 2_500_000, state: 'Jharkhand' });
    expect(by['Specialist Karate Instructor']).toMatchObject({ openings: 3, requiredGrade: '4th Dan', level: 'specialist', salaryMinMinor: 4_000_000, salaryMaxMinor: 7_000_000 });
    expect(by["Women's Self-Defence Instructor"]).toMatchObject({ openings: 4, requiredGrade: '2nd Dan', salaryMinMinor: 900_000 });
    expect(by['Cluster Head Instructor']).toMatchObject({ openings: 1, requiredGrade: '4th Dan' });
    for (const r of jam) expect(r).toMatchObject({ status: 'open', published: true, salaryStatus: 'approved' });
    const search = await careersSearch(db, { q: 'Jamshedpur' });
    expect(search.total).toBe(4);
    expect((await careerVacancy(db, by['Karate Instructor'].slug)).salary).toBe('₹9,000 – ₹25,000 a month');
  });

  it('runs again without changing anything', async () => {
    const before = await db.select().from(s.auditEvents);
    const vacancies = (await db.select().from(w.vacancies)).length;
    await run('0124_');
    expect((await db.select().from(s.auditEvents)).length).toBe(before.length);
    expect((await db.select().from(w.vacancies)).length).toBe(vacancies);
  });
});

describe('applying to teach', () => {
  const jam = async (title: string) => (await db.select().from(w.vacancies)).find((r: any) => r.city === 'Jamshedpur' && r.title === title);
  const who = (n: number, grade?: string) => ({ applicantName: `Applicant ${n}`, applicantEmail: `a${n}@example.test`, dateOfBirth: '1990-01-01', ...(grade ? { karateGrade: grade } : {}) });

  it('refuses a 1st Dan and asks for a grade; takes a 2nd Dan', async () => {
    const v = await jam('Karate Instructor');
    await expect(applyForVacancy(db, { slug: v.slug, ...who(1) })).rejects.toMatchObject({ code: 'bad_input' });
    await expect(applyForVacancy(db, { slug: v.slug, ...who(2, '1st Dan') })).rejects.toMatchObject({ code: 'not_eligible' });
    await expect(applyForVacancy(db, { slug: v.slug, ...who(3, '1st Kyu') })).rejects.toThrow(/needs 2nd Dan or above/);
    await expect(applyForVacancy(db, { slug: v.slug, ...who(4, '2nd Dan') })).resolves.toMatchObject({ reference: expect.any(String) });
  });

  it('a specialist post takes 4th Dan and above, never 3rd', async () => {
    const v = await jam('Specialist Karate Instructor');
    await expect(applyForVacancy(db, { slug: v.slug, ...who(5, '3rd Dan') })).rejects.toThrow(/needs 4th Dan or above/);
    await expect(applyForVacancy(db, { slug: v.slug, ...who(6, '4th Dan') })).resolves.toMatchObject({ reference: expect.any(String) });
  });
});
