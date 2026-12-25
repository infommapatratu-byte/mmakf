// The recruitment pipeline, pay scales, proposals and the approval centre
// (migrations 0107–0108; owner's instructions of 27 November 2026).
//
//   · one open application per person, across every post;
//   · a post's age limit is checked, never trusted to the form; security never
//     below 18, and only internships or volunteer posts below 18 at all;
//   · applications are scored against the post with every point explained, and
//     screened in bulk by people, never decided by the score;
//   · pay scales are proposed by HR and approved only by the Chief Executive;
//     an approved scale fills blank pay and refuses pay below its floor;
//   · proposals become vacancies only when someone presses Create, and then
//     only as submitted for approval;
//   · the approval centre approves through the same functions as each desk.
// Every record below is a fixture in a throwaway in-memory database.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { departments } from '../src/db/team.schema';
import {
  COLUMNS, validateFields, parseGrade, assess, ageOn, scaleFor,
  createCatalogueVacancy, actOnVacancies, approveSalary, completeApplication, screenInBulk,
  savePayScale, approvePayScales, payScales, applyScalesToOpenPosts,
  createFromProposal, securityRows, instructorRows, SECURITY_PROPOSAL, INDIAN_STATES, PROPOSAL_NOTE,
  careerVacancy, careersSearch, hiringFunnel, careerSlugs,
} from '../src/db/recruitment';
import { applyForVacancy } from '../src/db/workforce';
import { approvalCentre, approveInSection, approveEverything } from '../src/db/approval-centre';
import { addEvidence, reviewEvidence } from '../src/db/pay-evidence';
import { describeDeciders, setMyTitle } from '../src/db/deciders';
import { ForbiddenError, type Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';
import { makeReady, publishReady } from './helpers/hiring';

let db: any;
const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const chief: Principal = { userId: 40, label: 'chief@example.test', bindings: bind('SUPER_ADMIN') };
const hr: Principal = { userId: 41, label: 'hr officer', bindings: bind('HR_OFFICER') };
const recruiter: Principal = { userId: 42, label: 'recruiter', bindings: bind('RECRUITER') };
const approver: Principal = { userId: 43, label: 'approver', bindings: bind('HIRING_APPROVER') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });

function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Karate Instructor', department: 'Karate instruction and coaching', level: 'Specialist or professional',
    employment_type: 'Contract', openings: '10', country: 'India', state: 'Maharashtra', city: 'Pune',
    work_arrangement: 'On site', international: 'No',
    description: 'Teach classes for children and adults.', responsibilities: 'Teach classes; prepare students for gradings; first aid',
    qualifications: 'Black belt, 1st Dan or above; first aid certificate', experience: 'Two years of teaching', skills: 'teaching children',
    reports_to: 'State technical director', ...over,
  };
}
async function publishedPost(over: Record<string, string> = {}) {
  const v = await createCatalogueVacancy(db, ctx(), fields(over));
  await publishReady(db, ctx(), [v.id]);
  return v;
}

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of MIGRATIONS) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      const t = stmt.trim();
      if (t) await pg.exec(t);
    }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [40, 41, 42, 43]) {
    await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  }
});

beforeEach(async () => {
  for (const t of ['binding_grades', 'role_bindings', 'job_application_events', 'job_applications', 'vacancy_import_rows', 'vacancy_imports',
    'vacancy_readiness', 'vacancies', 'recruitment_pay_scales', 'pay_evidence', 'domain_events', 'audit_events', 'departments']) {
    await db.execute(`delete from ${t}`);
  }
});

describe('eligibility', () => {
  it('reads karate grades in order', () => {
    expect(parseGrade('1st Dan')!.rank).toBeGreaterThan(parseGrade('1st Kyu')!.rank);
    expect(parseGrade('Shodan')!.label).toBe('1st Dan');
    expect(parseGrade('dan 3')!.label).toBe('3rd Dan');
    expect(parseGrade('2nd kyu')!.label).toBe('2nd Kyu');
    expect(parseGrade('purple')).toBeNull();
  });

  it('is an adult post unless it is an internship or volunteer post, and never under 18 in security', () => {
    expect(validateFields(fields(), []).fields!.minAge).toBe(18);
    expect(validateFields(fields({ min_age: '16' }), []).errors.join(' ')).toMatch(/cannot be below 18/);
    // An internship is engaged as one, not on a contract (owner's specification, 25 December 2026).
    expect(validateFields(fields({ level: 'Internship', employment_type: 'intern', experience: '', min_age: '16' }), []).fields!.minAge).toBe(16);
    expect(validateFields(fields({ level: 'Internship', min_age: '16' }), []).errors.join(' ')).toMatch(/engaged as an internship/);
    const security = validateFields(fields({ department: 'Security, protection and risk', level: 'Volunteer', min_age: '16', state: '', work_arrangement: 'Field-based (travelling)' }), []);
    expect(security.fields).toBeNull();
    expect(security.errors.join(' ')).toMatch(/Private Security Agencies \(Regulation\) Act, 2005/);
    expect(validateFields(fields({ max_age: '17' }), []).errors.join(' ')).toMatch(/maximum age cannot be below/);
    expect(validateFields(fields({ required_grade: 'purple belt' }), []).errors.join(' ')).toMatch(/is not a grade/);
    // Field-based work needs no single state.
    expect(validateFields(fields({ state: '', work_arrangement: 'Field-based (travelling)' }), []).errors).toEqual([]);
    expect(COLUMNS.map((c) => c.key)).toEqual(expect.arrayContaining(['min_age', 'max_age', 'min_experience', 'required_grade']));
  });

  it('refuses an application outside the age limit, and asks for the date of birth', async () => {
    const v = await publishedPost({ min_age: '21', max_age: '45' });
    await expect(applyForVacancy(db, { slug: v.slug, applicantName: 'No Date', applicantEmail: 'nodate@example.test' })).rejects.toMatchObject({ code: 'bad_input' });
    await expect(applyForVacancy(db, { slug: v.slug, applicantName: 'Too Young', applicantEmail: 'young@example.test', dateOfBirth: '2010-01-01', karateGrade: '2nd Dan' })).rejects.toMatchObject({ code: 'not_eligible' });
    await expect(applyForVacancy(db, { slug: v.slug, applicantName: 'Just Right', applicantEmail: 'right@example.test', dateOfBirth: '1995-06-01', karateGrade: '2nd Dan' })).resolves.toMatchObject({ reference: expect.any(String) });
    expect((await careerVacancy(db, v.slug))).toMatchObject({ minAge: 21, maxAge: 45 });
  });
});

describe('one application at a time', () => {
  it('refuses a second open application to another post, and allows it after withdrawal', async () => {
    const a = await publishedPost({ state: 'Kerala', city: 'Kochi' });
    const b = await publishedPost({ state: 'Goa', city: '' });
    const first = await applyForVacancy(db, { slug: a.slug, applicantName: 'Asha', applicantEmail: 'Asha@Example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    await expect(applyForVacancy(db, { slug: b.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' }))
      .rejects.toMatchObject({ code: 'one_application' });
    await db.update(w.jobApplications).set({ status: 'withdrawn' }).where(eq(w.jobApplications.reference, first.reference));
    await expect(applyForVacancy(db, { slug: b.slug, applicantName: 'Asha', applicantEmail: 'asha@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' })).resolves.toBeTruthy();
  });

  it('is enforced by the database too, so a race cannot slip past', async () => {
    const a = await publishedPost({ state: 'Assam', city: '' });
    const b = await publishedPost({ state: 'Bihar', city: '' });
    const [va] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, a.id));
    const [vb] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, b.id));
    await db.insert(w.jobApplications).values({ vacancyId: va.id, reference: 'MMAKF-JOB-2026-AAAAAAAA', applicantName: 'X', applicantEmail: 'x@example.test', status: 'received' });
    await expect(db.insert(w.jobApplications).values({ vacancyId: vb.id, reference: 'MMAKF-JOB-2026-BBBBBBBB', applicantName: 'X', applicantEmail: 'X@example.test', status: 'screening' })).rejects.toThrow();
  });
});

describe('scoring and screening', () => {
  it('explains every point and decides nothing', () => {
    const v = { minAge: 21, maxAge: null, minExperienceYears: 3, requiredGrade: '1st Dan', state: 'Maharashtra', workArrangement: 'on_site', qualifications: 'Black belt and first aid certificate', skills: 'teaching children', responsibilities: 'Teach classes' };
    const strong = assess(v, { dateOfBirth: '1990-01-01', yearsExperience: 6, karateGrade: '2nd Dan', state: 'Maharashtra', education: 'Black belt 2nd Dan; first aid certificate', experienceSummary: 'Teaching children for six years' }, '2026-11-27');
    const weak = assess(v, { dateOfBirth: '2008-01-01', yearsExperience: 1, karateGrade: '3rd Kyu', state: 'Goa', education: '', experienceSummary: '' }, '2026-11-27');
    expect(strong.meets).toBe(true);
    expect(weak.meets).toBe(false);
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.score).toBeLessThanOrEqual(100);
    expect(weak.notes.filter((n) => !n.ok).map((n) => n.text).join(' ')).toMatch(/Age 18 .*21.*1 years of experience.*3rd Kyu/s);
    expect(strong.notes.map((n) => n.text).join(' ')).toMatch(/Mentions: .*first/);
    expect(ageOn('2000-11-28', '2026-11-27')).toBe(25);
    expect(ageOn('2000-11-27', '2026-11-27')).toBe(26);
  });

  it('moves those who meet the requirements forward, and records the reason for those who do not', async () => {
    const v = await publishedPost({ min_experience: '3', state: 'Delhi', city: '' });
    const good = await applyForVacancy(db, { slug: v.slug, applicantName: 'Good', applicantEmail: 'good@example.test', yearsExperience: 5, dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    await completeApplication(db, good.reference, { dateOfBirth: '1990-01-01', education: 'Black belt; first aid certificate' });
    const short = await applyForVacancy(db, { slug: v.slug, applicantName: 'Short', applicantEmail: 'short@example.test', yearsExperience: 1, dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    await completeApplication(db, short.reference, { dateOfBirth: '1990-01-01' });
    const rows = await db.select().from(w.jobApplications);
    expect(rows.find((r: any) => r.reference === good.reference)).toMatchObject({ meetsRequirements: true });
    expect(rows.find((r: any) => r.reference === short.reference)).toMatchObject({ meetsRequirements: false });

    await expect(screenInBulk(db, ctx(approver), v.id, 'advance')).rejects.toBeInstanceOf(ForbiddenError);
    expect(await screenInBulk(db, ctx(recruiter), v.id, 'advance')).toMatchObject({ moved: 1 });
    expect(await screenInBulk(db, ctx(recruiter), v.id, 'decline')).toMatchObject({ moved: 1 });
    const after = await db.select().from(w.jobApplications);
    expect(after.find((r: any) => r.reference === good.reference)).toMatchObject({ stage: 'screening', status: 'screening' });
    const declined = after.find((r: any) => r.reference === short.reference);
    expect(declined.status).toBe('rejected');
    expect(declined.rejectedReason).toMatch(/Does not meet the post's stated requirements: 1 years of experience/);
  });
});

describe('pay scales', () => {
  it('are proposed by HR and approved only by the Chief Executive', async () => {
    const x = await savePayScale(db, ctx(hr), { level: 'director', appliesTo: 'international', currency: 'USD', min: '120,000', max: '180000', period: 'year' });
    expect(x.status).toBe('proposed');
    await expect(approvePayScales(db, ctx(hr), [x.id])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approvePayScales(db, ctx(approver), [x.id])).rejects.toBeInstanceOf(ForbiddenError);
    // No market evidence is held for directors abroad, so the scale is held until the Chief Executive writes why.
    const held = await approvePayScales(db, ctx(chief), [x.id]);
    expect(held).toMatchObject({ approved: 0, held: [{ id: x.id, text: expect.stringMatching(/^Held for review: No accepted market evidence/) }] });
    expect(await approvePayScales(db, ctx(chief), [x.id], { [x.id]: 'Set by the board for the first international directors.' })).toEqual({ approved: 1, held: [] });
    const [kept] = await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.id, x.id));
    expect(kept).toMatchObject({ status: 'approved', approvalReason: 'Set by the board for the first international directors.' });
    expect(kept.reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(savePayScale(db, ctx(recruiter), { level: 'manager', min: '1' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(savePayScale(db, ctx(hr), { level: 'director', appliesTo: 'international', currency: 'USD', min: '1', period: 'year' })).rejects.toMatchObject({ code: 'scale_exists' });
  });

  it('give blank international pay the scale, refuse pay below it, and leave Indian posts alone', async () => {
    const x = await savePayScale(db, ctx(hr), { level: 'director', appliesTo: 'international', currency: 'USD', min: '120000', max: '180000', period: 'year' });
    await approvePayScales(db, ctx(chief), [x.id], { [x.id]: 'Set by the board for the first international directors.' });
    const scales = await payScales(db);
    expect(scaleFor({ level: 'director', departmentCode: 'ADMIN', international: true }, scales)).toBeTruthy();
    expect(scaleFor({ level: 'director', departmentCode: 'ADMIN', international: false }, scales)).toBeNull();

    const abroad = { level: 'Director', department: 'International relations', country: 'United Arab Emirates', state: '', city: 'Dubai', title: 'Director, International Relations' };
    const filled = await createCatalogueVacancy(db, ctx(), fields(abroad));
    // The scale was approved by the Chief Executive, so pay taken from it is approved with it.
    expect(filled).toMatchObject({ salaryCurrency: 'USD', salaryMinMinor: 12_000_000, salaryMaxMinor: 18_000_000, salaryPeriod: 'year', salaryStatus: 'approved', salaryApprovedByUserId: 40 });
    await expect(createCatalogueVacancy(db, ctx(), fields({ ...abroad, city: 'Doha', salary_currency: 'USD', salary_min: '90000', salary_period: 'year' })))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/below the approved pay scale/) });
    const home = await createCatalogueVacancy(db, ctx(), fields({ level: 'Director', title: 'Director of Operations', department: 'Administration and operations' }));
    expect(home.salaryStatus).toBe('to_be_confirmed');
  });

  it('can be given to posts already on the desk with no pay', async () => {
    const v = await createCatalogueVacancy(db, ctx(), fields({ level: 'Manager', title: 'Regional Manager', department: 'International relations', country: 'Nepal', state: '', city: 'Kathmandu' }));
    expect(v.salaryMinMinor).toBeNull();
    const x = await savePayScale(db, ctx(hr), { level: 'manager', appliesTo: 'international', currency: 'USD', min: '60000', period: 'year' });
    await approvePayScales(db, ctx(chief), [x.id], { [x.id]: 'Set by the board for the first international managers.' });
    expect(await applyScalesToOpenPosts(db, ctx(hr))).toEqual({ updated: 1 });
    const [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, v.id));
    expect(row).toMatchObject({ salaryMinMinor: 6_000_000, salaryStatus: 'approved', salaryApprovedByUserId: 40 });
  });
});

describe('proposals', () => {
  it('the security proposal is 200 openings of lawful protective security, 18 and over, with no pay invented', () => {
    const rows = securityRows();
    expect(rows.reduce((t, r) => t + Number(r.openings), 0)).toBe(200);
    for (const r of rows) {
      expect(Number(r.min_age)).toBeGreaterThanOrEqual(18);
      expect(r.salary_min ?? '').toBe('');
      expect(`${r.title} ${r.description} ${r.responsibilities} ${r.experience}`).not.toMatch(/(warfare|combat|CIA|MSS|KGB|Mossad|SEALs?|SPG)/i);
    }
    expect(SECURITY_PROPOSAL.length).toBe(11);
  });

  it('becomes vacancies only when created, submitted for approval and never published', async () => {
    const r = await createFromProposal(db, ctx(recruiter), securityRows(), PROPOSAL_NOTE);
    expect(r).toMatchObject({ created: 11, openings: 200, refused: [] });
    const rows = await db.select().from(w.vacancies);
    expect(rows.every((v: any) => v.status === 'submitted' && v.published === false && v.proposalNote === PROPOSAL_NOTE)).toBe(true);
    expect(rows.every((v: any) => v.minAge >= 18)).toBe(true);
    const again = await createFromProposal(db, ctx(recruiter), securityRows(), PROPOSAL_NOTE);
    expect(again.created).toBe(0);
    expect(again.refused).toHaveLength(11);
  });

  it('karate instructors: one post per state the owner gave a number for', async () => {
    const rows = instructorRows({ Kerala: '40', Goa: '5', Bihar: '', Delhi: '0' });
    expect(rows.map((r) => r.state)).toEqual(['Goa', 'Kerala']);
    // Owner, 28 November 2026: 1st Dan does not teach; Karate Instructors are 2nd Dan and above.
    expect(rows.every((r) => r.required_grade === '2nd Dan')).toBe(true);
    const every = instructorRows(Object.fromEntries(INDIAN_STATES.map((s) => [s, '30'])));
    expect(every).toHaveLength(36);
    const r = await createFromProposal(db, ctx(hr), every, 'test');
    expect(r).toMatchObject({ created: 36, openings: 1080 });
  });
});

describe('the approval centre', () => {
  it('shows each person only what they hold, and approves through the desk functions', async () => {
    await createFromProposal(db, ctx(recruiter), securityRows().slice(0, 3), PROPOSAL_NOTE);
    const forRecruiter = await approvalCentre(db, recruiter);
    const vac = forRecruiter.sections.find((x) => x.key === 'vacancies')!;
    expect(vac.count).toBe(3);
    expect(vac.approvable).toBe(false);
    expect(forRecruiter.sections.some((x) => x.key === 'fees')).toBe(false);
    await expect(approveInSection(db, ctx(recruiter), 'vacancies')).rejects.toThrow();

    const forChief = await approvalCentre(db, chief);
    expect(forChief.sections.find((x) => x.key === 'vacancies')).toMatchObject({ count: 3, approvable: true });
    expect(forChief.sections.find((x) => x.key === 'legal')!.count).toBeGreaterThanOrEqual(3);
    expect(forChief.ready).toBeGreaterThanOrEqual(3);

    const one = await approveInSection(db, ctx(chief), 'vacancies', [forChief.sections.find((x) => x.key === 'vacancies')!.items[0].id as number]);
    expect(one.approved).toBe(1);
    const approved = await approveEverything(db, ctx(chief), ['vacancies', 'publish']);
    expect(approved.by.vacancies.approved).toBe(2);
    // Approved is not yet publishable: each post's four checks come first (owner, 25 December 2026).
    expect(approved.by.publish?.approved ?? 0).toBe(0);
    const waiting = (await approvalCentre(db, chief)).sections.find((x) => x.key === 'publish')!;
    expect(waiting.count).toBe(3);
    for (const v of await db.select().from(w.vacancies)) await makeReady(db, v.id);
    const all = await approveEverything(db, ctx(chief), ['publish']);
    expect(all.by.publish.approved).toBe(3);
    const rows = await db.select().from(w.vacancies);
    expect(rows.every((v: any) => v.status === 'open' && v.published)).toBe(true);
  });

  it('a salary approved from the centre lets the post be published, and shows on the careers page', async () => {
    const v = await createCatalogueVacancy(db, ctx(), fields({ salary_min: '30000', salary_max: '45000', salary_period: 'month', state: 'Punjab', city: '' }));
    await actOnVacancies(db, ctx(), [v.id], 'submit');
    await actOnVacancies(db, ctx(), [v.id], 'approve');
    await makeReady(db, v.id, { budget: false });
    expect((await actOnVacancies(db, ctx(chief), [v.id], 'publish')).moved).toBe(0);
    // With no market evidence the figure is held: one press approves nothing and says where to give the reason.
    const first = await approveInSection(db, ctx(chief), 'salaries');
    expect(first.approved).toBe(0);
    expect(first.failed[0]).toMatch(/held for review, as the market evidence does not back the figure\. Approve it on the post's page, with the reason\./);
    // Two current sources for the level, accepted after their links were opened: the same press approves it.
    for (const [src, lo, hi] of [['Source A', '28000', '50000'], ['Source B', '25000', '46000']]) {
      const e = await addEvidence(db, ctx(hr), {
        level: 'specialist', roleCompared: 'Karate instructor', location: 'Pune', sourceName: src, url: `https://example.test/${src.replace(' ', '-')}`,
        sourceDate: new Date().toISOString().slice(0, 7), currency: 'INR', period: 'month', low: lo, high: hi, confidence: 'medium',
      });
      await reviewEvidence(db, ctx(chief), [e.id], 'accepted');
    }
    expect(await approveInSection(db, ctx(chief), 'salaries')).toEqual({ approved: 1, failed: [] });
    await makeReady(db, v.id);
    expect((await actOnVacancies(db, ctx(chief), [v.id], 'publish')).moved).toBe(1);
    expect((await careerVacancy(db, v.slug)).salary).toBe('₹30,000 – ₹45,000 a month');
    await expect(approveSalary(db, ctx(chief), v.id)).resolves.toBeUndefined();
  });
});

describe('who decided', () => {
  it('shows the Chief Executive by name and title, set from the centre', async () => {
    const [b] = await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' }).returning();
    expect((await describeDeciders(db, [40])).get(40)).toMatchObject({ title: 'Super administrator' });
    await setMyTitle(db, ctx(chief), 'Chief Executive Officer');
    expect((await describeDeciders(db, [40])).get(40)).toMatchObject({ label: 'u40@example.test, Chief Executive Officer' });
    await expect(setMyTitle(db, ctx(hr), 'CEO')).rejects.toThrow();
    expect(b.id).toBeTruthy();
  });
});

describe("the owner's pay scales and security posts (migration 0109)", () => {
  const STATEMENTS = readFileSync('drizzle/0109_owner_pay_scales_and_security_posts.sql', 'utf8')
    .split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
  const run = async () => { for (const st of STATEMENTS) await db.execute(st); };

  it('loads nothing where no super administrator exists to record the approval against', async () => {
    await run();
    expect(await db.select().from(w.vacancies)).toEqual([]);
    expect(await payScales(db)).toEqual([]);
  });

  it("publishes the eleven posts with India's best pay approved, approves the scales, and does it once", async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    await run();
    await run();
    const rows = await db.select().from(w.vacancies);
    expect(rows).toHaveLength(11);
    expect(rows.reduce((t: number, r: any) => t + r.openings, 0)).toBe(200);
    for (const r of rows) {
      expect(r).toMatchObject({ status: 'open', published: true, salaryStatus: 'approved', approvedByUserId: 40, salaryApprovedByUserId: 40, salaryCurrency: 'INR' });
      expect(r.minAge).toBeGreaterThanOrEqual(18);
      expect(r.stages).toEqual(expect.arrayContaining(['practical', 'background']));
    }
    expect(rows.find((r: any) => r.title === 'Chief Security Officer')).toMatchObject({ salaryMinMinor: 800_000_000, salaryMaxMinor: 1_200_000_000, salaryPeriod: 'year' });
    const scales = await payScales(db);
    expect(scales).toHaveLength(18);
    expect(scales.every((x: any) => x.status === 'approved' && x.approvedByUserId === 40)).toBe(true);
    const search = await careersSearch(db, { dept: 'SECURITY' });
    expect(search.total).toBe(11);
    expect(search.rows.every((r: any) => r.salary !== 'To be confirmed')).toBe(true);
    expect(search.rows.find((r: any) => r.title === 'Close Protection Officer').salary).toBe('₹90,000 – ₹1,40,000 a month');
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.authority, 'owner-instruction'));
    expect(audit).toHaveLength(11);
    const feed = await db.select().from(s.domainEvents).where(eq(s.domainEvents.eventType, 'VACANCY_PUBLISHED'));
    expect(feed).toHaveLength(11);
  });

  it("then a new international post takes the world's best scale and a karate instructor India's, both approved", async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    await run();
    const abroad = await createCatalogueVacancy(db, ctx(), fields({ level: 'Director', title: 'Director, International Relations', department: 'International relations', country: 'United Arab Emirates', state: '', city: 'Dubai' }));
    expect(abroad).toMatchObject({ salaryCurrency: 'USD', salaryMinMinor: 19_000_000, salaryMaxMinor: 28_000_000, salaryStatus: 'approved' });
    const coach = await createCatalogueVacancy(db, ctx(), fields({ state: 'Odisha', city: '' }));
    expect(coach).toMatchObject({ salaryCurrency: 'INR', salaryMinMinor: 4_000_000, salaryMaxMinor: 7_000_000, salaryPeriod: 'month', salaryStatus: 'approved' });
    // A security post abroad is paid on the international scale, not India's.
    const guard = await createCatalogueVacancy(db, ctx(), fields({ title: 'Security Officer — Dubai Open', department: 'Security, protection and risk', level: 'Entry level', country: 'United Arab Emirates', state: '', city: 'Dubai', min_age: '21' }));
    expect(guard).toMatchObject({ salaryCurrency: 'USD', salaryMinMinor: 5_500_000 });
  });
});

describe('karate instructors in every district (migration 0110)', () => {
  const statements = (f: string) => readFileSync(f, 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
  const S0109 = statements('drizzle/0109_owner_pay_scales_and_security_posts.sql');
  const S0110 = statements('drizzle/0110_karate_instructors_by_district.sql');
  const run = async (list: string[]) => { for (const st of list) await db.execute(st); };

  it('loads nothing without a super administrator', async () => {
    await run(S0110);
    expect(await db.select().from(w.vacancies)).toEqual([]);
  });

  it('publishes one post per district, about 200 openings on average, paid on the approved scale, once', async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    await run(S0109);
    await run(S0110);
    await run(S0110);
    const rows = (await db.select().from(w.vacancies)).filter((r: any) => r.title === 'Karate Instructor');
    expect(rows.length).toBeGreaterThan(700);
    const total = rows.reduce((t: number, r: any) => t + r.openings, 0);
    expect(Math.round(total / rows.length)).toBe(200);
    expect(Math.min(...rows.map((r: any) => r.openings))).toBeGreaterThanOrEqual(25);
    for (const r of rows) {
      expect(r).toMatchObject({ status: 'open', published: true, salaryStatus: 'approved', salaryMinMinor: 4_000_000, salaryMaxMinor: 7_000_000, salaryPeriod: 'month', minAge: 18, requiredGrade: '1st Dan' });
      expect(r.city).toMatch(/ district$/);
    }
    expect(new Set(rows.map((r: any) => r.state)).size).toBe(36);
    // Larger, denser districts get more than small ones.
    const pick = (city: string) => rows.find((r: any) => r.city === city)?.openings ?? 0;
    expect(pick('Mumbai Suburban district')).toBeGreaterThan(pick('Ramgarh district'));
    expect(pick('Ramgarh district')).toBeGreaterThan(pick('Lakshadweep district'));
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.authority, 'owner-instruction-districts'));
    expect(audit).toHaveLength(rows.length);
    const search = await careersSearch(db, { state: 'Jharkhand', q: 'Ramgarh' });
    expect(search.rows[0]).toMatchObject({ title: 'Karate Instructor', salary: '₹40,000 – ₹70,000 a month' });
  });
});

describe('the recruitment funnel', () => {
  it('counts how far applications got, how many moved on, and where the rest stopped', () => {
    const f = hiringFunnel([
      { stage: 'received', status: 'received', n: 10 },
      { stage: 'received', status: 'withdrawn', n: 2 },
      { stage: 'screening', status: 'rejected', n: 3 },
      { stage: 'practical', status: 'interviewing', n: 4 },
      { stage: 'offer', status: 'declined', n: 1 },
      { stage: 'offer', status: 'accepted', n: 2 },
    ]);
    expect(f).toMatchObject({ total: 22, hired: 2, inProgress: 14, notTakenForward: 3, withdrawn: 2, declined: 1, hireRate: 9.1 });
    const at = (k: string) => f.steps.find((s) => s.key === k);
    expect(at('applied')).toMatchObject({ reached: 22, lost: 2, pct: 100, conv: null });
    expect(at('screening')).toMatchObject({ reached: 10, lost: 3, pct: 45, conv: 45 });
    expect(at('documents')).toMatchObject({ reached: 7, lost: 0, conv: 70 });
    expect(at('interview')).toMatchObject({ reached: 3, conv: 43 });
    expect(at('offer')).toMatchObject({ reached: 3, lost: 1 });
    // An accepted offer is a hire even if the record stayed at "offer".
    expect(at('hired')).toMatchObject({ reached: 2, pct: 9, conv: 67 });
  });

  it("shows only the milestones a post's own stages use, and nothing divides by zero", () => {
    const f = hiringFunnel([], ['received', 'screening', 'final', 'offer', 'acceptance', 'onboarding']);
    expect(f.steps.map((s) => s.key)).toEqual(['applied', 'screening', 'selected', 'offer', 'hired']);
    expect(f.steps.every((s) => s.reached === 0 && s.pct === 0)).toBe(true);
    expect(f.hireRate).toBe(0);
  });
});

describe('the management structure, intern to C-suite (migration 0111)', () => {
  const statements = (f: string) => readFileSync(f, 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
  const S0109 = statements('drizzle/0109_owner_pay_scales_and_security_posts.sql');
  const S0110 = statements('drizzle/0110_karate_instructors_by_district.sql');
  const S0111 = statements('drizzle/0111_management_structure.sql');
  const run = async (list: string[]) => { for (const st of list) await db.execute(st); };
  const STRUCTURE = "Owner's instruction, 27 November 2026 (management structure)";

  it('loads nothing without a super administrator', async () => {
    await run(S0111);
    expect(await db.select().from(w.vacancies)).toEqual([]);
    expect(await payScales(db)).toEqual([]);
  });

  it('publishes every level from intern to C-suite, sized to the instructors, on approved pay, once', async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    await run(S0109);
    await run(S0110);
    await run(S0111);
    await run(S0111);
    const all = await db.select().from(w.vacancies);
    const rows = all.filter((r: any) => r.authorizationRef === STRUCTURE);
    const instructors = all.filter((r: any) => r.title === 'Karate Instructor');
    expect(rows).toHaveLength(536);
    expect(rows.reduce((t: number, r: any) => t + r.openings, 0)).toBe(11_144);
    expect(new Set(rows.map((r: any) => r.level))).toEqual(new Set(['internship', 'entry', 'executive', 'specialist', 'team_lead', 'manager', 'director', 'vp', 'c_suite']));
    for (const r of rows) {
      expect(r).toMatchObject({ status: 'open', published: true, salaryStatus: 'approved', approvedByUserId: 40, salaryApprovedByUserId: 40, salaryCurrency: 'INR', international: false });
      expect(r.salaryMinMinor).toBeGreaterThan(0);
      expect(r.minAge).toBeGreaterThanOrEqual(18);
      expect(r.departmentId).toBeTruthy();
    }
    const sum = (title: string, state?: string) => rows.filter((r: any) => r.title === title && (!state || r.state === state)).reduce((t: number, r: any) => t + r.openings, 0);
    // A district manager for every district; a cluster head for every 25 instructors in each district.
    expect(sum('District Manager')).toBe(instructors.length);
    const clusters = new Map<string, number>();
    for (const i of instructors) clusters.set(i.state, (clusters.get(i.state) ?? 0) + Math.ceil(i.openings / 25));
    for (const [state, n] of clusters) expect(sum('Cluster Head Instructor', state)).toBe(n);
    expect(instructors.every((i: any) => i.reportsTo === 'Cluster Head Instructor')).toBe(true);
    // 28 state offices, six zones, seven chiefs; the Chief Executive's post is the owner's and is not advertised.
    expect(sum('State Director') + sum('State Manager')).toBe(28);
    expect(rows.find((r: any) => r.title === 'District Manager' && r.state === 'Lakshadweep').reportsTo).toBe('State Director, Kerala');
    expect(rows.filter((r: any) => r.title.startsWith('Zonal Vice President, '))).toHaveLength(6);
    expect(rows.filter((r: any) => r.level === 'c_suite').map((r: any) => r.title).sort()).toEqual([
      'Chief Financial Officer', 'Chief Human Resources Officer', 'Chief Legal and Compliance Officer', 'Chief Marketing Officer',
      'Chief Operating Officer', 'Chief Sports and Technical Officer', 'Chief Technology Officer',
    ]);
    expect(all.some((r: any) => /Chief Executive/.test(r.title))).toBe(false);
    // Five headquarters, each with its director and whole national functions.
    const hqDirectors = rows.filter((r: any) => r.title.startsWith('Headquarters Director, '));
    expect(hqDirectors.map((r: any) => r.state).sort()).toEqual(['Gujarat', 'Jammu and Kashmir', 'Jharkhand', 'Kerala', 'Punjab']);
    const at = (title: string) => rows.find((r: any) => r.title === title);
    expect(at('Chief Financial Officer')).toMatchObject({ state: 'Gujarat', city: 'Ahmedabad' });
    expect(at('Chief Technology Officer')).toMatchObject({ state: 'Kerala' });
    expect(at('Chief Human Resources Officer')).toMatchObject({ state: 'Jammu and Kashmir' });
    expect(at('Vice President, Competitions and Events')).toMatchObject({ state: 'Punjab' });
    expect(at('Chief Operating Officer')).toMatchObject({ state: 'Jharkhand' });
    const pay = async (title: string) => (await careersSearch(db, { q: title })).rows.find((r: any) => r.title === title)?.salary;
    expect(await pay('Chief Operating Officer')).toBe('₹1,00,00,000 – ₹2,00,00,000 a year');
    expect(await pay('Cluster Head Instructor')).toBe('₹70,000 – ₹1,10,000 a month');
    expect(await pay('District Operations Intern')).toBe('₹25,000 – ₹40,000 a month');
    expect(await payScales(db)).toHaveLength(28);
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.authority, 'owner-instruction-structure'));
    expect(audit.filter((a: any) => a.entityType === 'vacancy' && a.action === 'approve')).toHaveLength(rows.length);
    expect(audit.filter((a: any) => a.action === 'update')).toHaveLength(instructors.length);
    expect(audit.filter((a: any) => a.entityType === 'pay_scale')).toHaveLength(10);
    // The careers page: the level chips run intern to C-suite; the sorts order what they say.
    const page = await careersSearch(db, { sort: 'openings' });
    // A post saved as "entry" before the level was renamed is counted as Assistant (owner's decision H-3).
    expect(page.levels.map((l: any) => l.level)).toEqual(['internship', 'assistant', 'executive', 'specialist', 'team_lead', 'manager', 'director', 'vp', 'c_suite']);
    expect(page.levels.reduce((t: number, l: any) => t + l.openings, 0)).toBe(page.openings);
    expect(page.rows.every((r: any, i: number) => i === 0 || page.rows[i - 1].openings >= r.openings)).toBe(true);
    const newest = await careersSearch(db, { sort: 'newest', level: 'c_suite' });
    // The seven new chiefs and the Chief Security Officer of 0109.
    expect(newest.total).toBe(8);
  });

  it('then a new post on the desk is paid on the same approved scale for its level', async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    await run(S0109);
    await run(S0111);
    const v = await createCatalogueVacancy(db, ctx(), fields({ title: 'Treasury Manager', department: 'Finance and accounts', level: 'Manager', employment_type: 'Permanent', state: 'Jharkhand', city: 'Ranchi', qualifications: 'CA', experience: 'Seven years' }));
    expect(v).toMatchObject({ salaryCurrency: 'INR', salaryMinMinor: 240_000_000, salaryMaxMinor: 410_000_000, salaryPeriod: 'year', salaryStatus: 'approved' });
  });
});

describe('programmes for corporates, government and institutions, and MMAKF Globe (migration 0112)', () => {
  const statements = (f: string) => readFileSync(f, 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
  const S0109 = statements('drizzle/0109_owner_pay_scales_and_security_posts.sql');
  const S0110 = statements('drizzle/0110_karate_instructors_by_district.sql');
  const S0111 = statements('drizzle/0111_management_structure.sql');
  const S0112 = statements('drizzle/0112_programmes_and_mmakf_globe.sql');
  const run = async (list: string[]) => { for (const st of list) await db.execute(st); };
  const PROGRAMMES = "Owner's instruction, 28 November 2026 (programmes and MMAKF Globe)";

  it('loads nothing without a super administrator', async () => {
    await run(S0112);
    expect(await db.select().from(w.vacancies)).toEqual([]);
  });

  it('publishes the programme teams in India and MMAKF Globe abroad, each on the approved scale for where it is, once', async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    for (const list of [S0109, S0110, S0111, S0112, S0112]) await run(list);
    const all = await db.select().from(w.vacancies);
    const rows = all.filter((r: any) => r.authorizationRef === PROGRAMMES);
    expect(rows).toHaveLength(259);
    expect(rows.reduce((t: number, r: any) => t + r.openings, 0)).toBe(1_142);
    for (const r of rows) expect(r).toMatchObject({ status: 'open', published: true, salaryStatus: 'approved', approvedByUserId: 40 });
    // Abroad: contracts, in US dollars, from the international scale of 0109.
    const abroad = rows.filter((r: any) => r.country !== 'India');
    expect(abroad.reduce((t: number, r: any) => t + r.openings, 0)).toBe(101);
    for (const r of abroad) {
      expect(r).toMatchObject({ international: true, salaryCurrency: 'USD', employmentType: 'contract' });
      expect(r.state).toBeNull();
    }
    for (const r of rows.filter((x: any) => x.country === 'India')) expect(r).toMatchObject({ international: false, salaryCurrency: 'INR' });
    const find = (title: string) => rows.find((r: any) => r.title === title);
    expect(find('Regional Director, MMAKF Globe — North America')).toMatchObject({ city: 'New York', country: 'United States', salaryMinMinor: 19_000_000, salaryMaxMinor: 28_000_000, salaryPeriod: 'year' });
    expect(find('Regional Director, MMAKF Globe — United Kingdom and Ireland')).toMatchObject({ city: 'London', country: 'United Kingdom' });
    expect(rows.filter((r: any) => r.title.startsWith('Regional Director, MMAKF Globe'))).toHaveLength(7);
    expect(rows.filter((r: any) => r.title === 'MMAKF Globe Instructor').reduce((t: number, r: any) => t + r.openings, 0)).toBe(35);
    // The Globe's own team and its chief are in Ahmedabad, on India's scale.
    expect(find('Chief Global Officer, MMAKF Globe')).toMatchObject({ state: 'Gujarat', city: 'Ahmedabad', salaryCurrency: 'INR', salaryMinMinor: 1_000_000_000 });
    expect(find('Chief Business Officer')).toMatchObject({ state: 'Gujarat', level: 'c_suite' });
    // Corporate trainers teach karate, so they are paid on the instructors' scale.
    expect(rows.filter((r: any) => r.title === 'Corporate Wellbeing and Team-Building Trainer').every((r: any) => r.salaryMinMinor === 4_000_000 && r.salaryPeriod === 'month')).toBe(true);
    // An institutional partnerships executive for every district, a liaison officer for every state office.
    const instructors = all.filter((r: any) => r.title === 'Karate Instructor');
    const sum = (title: string) => rows.filter((r: any) => r.title === title).reduce((t: number, r: any) => t + r.openings, 0);
    expect(sum('Institutional Partnerships Executive')).toBe(instructors.length);
    expect(sum('State Government Liaison Officer')).toBe(28);
    expect(find('Vice President, Government Programmes')).toMatchObject({ state: 'Jammu and Kashmir' });
    expect(find('Vice President, Education Programmes')).toMatchObject({ state: 'Kerala' });
    const depts = await db.select().from(departments);
    expect(depts.map((d: any) => d.code)).toEqual(expect.arrayContaining(['GLOBE', 'SALES', 'PROGRAMMES', 'GOVT']));
    const globeId = depts.find((d: any) => d.code === 'GLOBE').id;
    expect((await careersSearch(db, { dept: 'GLOBE' })).total).toBe(rows.filter((r: any) => r.departmentId === globeId).length);
    const intl = await careersSearch(db, { international: 'yes' });
    expect(intl.rows.length).toBeGreaterThan(0);
    expect(intl.rows.every((r: any) => /\$|USD/.test(r.salary))).toBe(true);
    // Search: every open post is in the sitemap, and a post carries its approved pay as figures for its JobPosting markup.
    expect(await careerSlugs(db)).toHaveLength(all.length);
    const rd = await careerVacancy(db, find('Regional Director, MMAKF Globe — North America').slug);
    expect(rd!.schemaPay).toEqual({ currency: 'USD', min: 190_000, max: 280_000, period: 'year' });
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.authority, 'owner-instruction-programmes'));
    expect(audit).toHaveLength(rows.length);
  });
});

describe('university collaboration roles abroad (migration 0115)', () => {
  const statements = (f: string) => readFileSync(f, 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
  const S0109 = statements('drizzle/0109_owner_pay_scales_and_security_posts.sql');
  const S0115 = statements('drizzle/0115_university_collaboration_roles.sql');
  const run = async (list: string[]) => { for (const st of list) await db.execute(st); };
  const AUTH = "Owner's instruction, 28 November 2026 (university collaboration roles)";

  it('loads nothing without a super administrator', async () => {
    await run(S0115);
    expect(await db.select().from(w.vacancies)).toEqual([]);
  });

  it('publishes four regional chiefs on the approved scale and a lead in each Globe city with pay to be confirmed, once', async () => {
    await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
    for (const list of [S0109, S0115, S0115]) await run(list);
    const rows = (await db.select().from(w.vacancies)).filter((r: any) => r.authorizationRef === AUTH);
    expect(rows).toHaveLength(28);
    const globe = (await db.select().from(departments)).find((d: any) => d.code === 'GLOBE');
    for (const r of rows) expect(r).toMatchObject({ status: 'open', published: true, international: true, departmentId: globe.id, approvedByUserId: 40 });

    // A few C-level posts, on the owner's approved international scale (0109).
    const chiefs = rows.filter((r: any) => r.title.startsWith('Chief Collaboration Officer, MMAKF Globe'));
    expect(chiefs.map((r: any) => r.city).sort()).toEqual(['Dubai', 'London', 'New York', 'Singapore']);
    for (const r of chiefs) {
      expect(r).toMatchObject({
        level: 'c_suite', employmentType: 'contract', salaryStatus: 'approved', salaryCurrency: 'USD',
        salaryMinMinor: 35_000_000, salaryMaxMinor: 60_000_000, salaryPeriod: 'year', reportsTo: 'Chief Global Officer, MMAKF Globe',
      });
      expect(r.qualifications).toMatch(/keep a current university post, with your institution's written approval/);
    }

    // Mid level, for people already employed by a university: they keep their
    // post, start only with their institution's written approval and stay
    // bound by its rules, so no pay figure is invented.
    const leads = rows.filter((r: any) => r.title === 'University Collaboration Lead, MMAKF Globe');
    expect(leads).toHaveLength(24);
    for (const r of leads) {
      expect(r).toMatchObject({
        level: 'specialist', employmentType: 'consultant', workArrangement: 'remote',
        salaryStatus: 'to_be_confirmed', salaryMinMinor: null, salaryMaxMinor: null, salaryApprovedByUserId: null,
      });
      expect(r.description).toMatch(/already employed by a university/);
      expect(r.description).toMatch(/written approval/);
      expect(r.description).toMatch(/bound by its rules/);
      expect(r.qualifications).toMatch(/^Currently employed by a university/);
      expect(r.reportsTo).toMatch(/^Regional Director, MMAKF Globe — /);
    }
    expect(new Set(leads.map((r: any) => r.slug)).size).toBe(24);

    const page = await careerVacancy(db, leads[0].slug);
    expect(page!.salary).toMatch(/to be confirmed/i);
    expect(page!.schemaPay).toBeNull();
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.authority, 'owner-instruction-university-collaboration'));
    expect(audit).toHaveLength(28);
  });
});
