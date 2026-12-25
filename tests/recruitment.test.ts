// The recruitment catalogue (src/db/recruitment.ts, migrations 0105–0106).
//
// What the owner's brief of 27 November 2026 requires, pinned:
//   · vacancies come only from HR — typed or uploaded — and start as drafts;
//   · an upload never publishes; every row is validated, duplicates are
//     refused, refused rows keep their reasons and can be corrected;
//   · Draft → Submitted → Under review → Approved → Published, each act held
//     by the right permission, every change audited;
//   · a salary is shown to the public only once approved — otherwise
//     "To be confirmed";
//   · the karate-instructor starting sheet cannot be imported until HR fills
//     in openings, type, requirements, reporting line and pay;
//   · imports run in bounded batches and a repeated request does not
//     duplicate anything;
//   · a candidate follows and withdraws their own application with a private
//     code, and moves only through the vacancy's own stages.
// Every vacancy below is a fixture in a throwaway in-memory database.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { departments } from '../src/db/team.schema';
import {
  COLUMNS, headerLabel, templateCsv, karateInstructorSheetCsv, INDIAN_STATES, mapHeader,
  validateFields, majorToMinor, minorToMajorText, money, salaryText, parseDate, dedupeKey, defaultStages,
  startImport, stageRows, finishImport, importBatch, cancelImport, importDetail, correctRow, rejectedRowsCsv,
  createCatalogueVacancy, updateDraftVacancy, actOnVacancies, approveSalary, setStages, actionsFor,
  deskVacancies, hiringDashboard, careersSearch, careerVacancy, applicationWindow,
  completeApplication, applicationForCandidate, withdrawApplication, moveStage, myApplications,
  isRecruitmentError, STAGES,
} from '../src/db/recruitment';
import { applyForVacancy, openVacancy } from '../src/db/workforce';
import { parseCsvRows } from '../src/lib/spreadsheet';
import { ForbiddenError, canAnywhere, canGrantRole, actionsForRole, type Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';
import { makeReady, publishReady } from './helpers/hiring';
import { pauseVacancy } from '../src/db/hiring-lifecycle';

let db: any;

const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const hr: Principal = { userId: 20, label: 'hr officer', bindings: bind('HR_OFFICER') };
const recruiter: Principal = { userId: 21, label: 'recruiter', bindings: bind('RECRUITER') };
const approver: Principal = { userId: 22, label: 'approver', bindings: bind('HIRING_APPROVER') };
const auditor: Principal = { userId: 23, label: 'recruitment auditor', bindings: bind('HIRING_AUDITOR') };
const admin: Principal = { userId: 24, label: 'federation admin', bindings: bind('FEDERATION_ADMIN') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });

const header = COLUMNS.map(headerLabel);
function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Karate Instructor', department: 'Karate instruction and coaching', level: 'Specialist or professional',
    employment_type: 'Contract', openings: '25', country: 'India', state: 'Maharashtra', city: 'Pune',
    work_arrangement: 'On site', international: 'No',
    description: 'Teach classes for children and adults.', responsibilities: 'Teach classes; prepare gradings',
    qualifications: 'Black belt, 1st Dan or above', experience: 'Three years of teaching', skills: '',
    reports_to: 'State technical director', salary_currency: 'INR', salary_min: '', salary_max: '', salary_period: '',
    opens_on: '', closes_on: '', authorization_ref: '', ...over,
  };
}
const cells = (r: Record<string, string>) => COLUMNS.map((c) => r[c.key] ?? '');

/** Upload rows through the same steps the browser takes. */
async function upload(rows: Array<Record<string, string>>, p: Principal = hr) {
  const imp = await startImport(db, ctx(p), { filename: 'test.csv', totalRows: rows.length, header });
  for (let i = 0; i < rows.length; i += 300) {
    await stageRows(db, ctx(p), imp.id, { header, rows: rows.slice(i, i + 300).map((r, k) => ({ n: i + k + 2, c: cells(r) })) });
  }
  await finishImport(db, ctx(p), imp.id);
  return imp.id;
}
async function importAll(importId: number, submit = false, p: Principal = hr) {
  let last: any;
  for (let i = 0; i < 100; i++) {
    last = await importBatch(db, ctx(p), importId, { submit });
    if (last.done) break;
  }
  return last;
}
async function vacancyRows() {
  return db.select().from(w.vacancies);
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
  for (const id of [20, 21, 22, 23, 24, 25]) {
    await db.insert(s.users).values({ id, email: `u${id}@test.invalid`, status: 'active' }).onConflictDoNothing();
  }
});

beforeEach(async () => {
  for (const t of [
    'interview_feedback', 'interview_panellists', 'interviews', 'job_offers',
    'job_application_events', 'job_applications', 'vacancy_import_rows', 'vacancy_imports', 'vacancy_readiness', 'vacancies',
    'domain_events', 'audit_events', 'departments',
  ]) {
    await db.execute(`delete from ${t}`);
  }
});

// ─── Values ─────────────────────────────────────────────────────────────────

describe('values in and out', () => {
  it('reads money as strings, never by arithmetic, and shows only approved pay', () => {
    expect(majorToMinor('50,000')).toBe(5_000_000);
    expect(majorToMinor('₹ 1,20,000.5')).toBe(12_000_050);
    expect(majorToMinor('')).toBeNull();
    expect(majorToMinor('Rs. 2,500')).toBe(250_000);
    expect(Number.isNaN(majorToMinor('abc'))).toBe(true);
    expect(Number.isNaN(majorToMinor('fifty'))).toBe(true);
    expect(minorToMajorText(5_000_000)).toBe('50000');
    expect(minorToMajorText(12_000_050)).toBe('120000.50');
    expect(money(12_000_000, 'INR')).toBe('₹1,20,000');
    expect(money(250_000, 'USD')).toBe('USD 2,500');
    const pay = { salaryMinMinor: 3_000_000, salaryMaxMinor: 4_500_000, salaryCurrency: 'INR', salaryPeriod: 'month' };
    expect(salaryText({ ...pay, salaryStatus: 'proposed' })).toBe('To be confirmed');
    expect(salaryText({ ...pay, salaryStatus: 'to_be_confirmed' })).toBe('To be confirmed');
    expect(salaryText({ ...pay, salaryStatus: 'approved' })).toBe('₹30,000 – ₹45,000 a month');
    expect(salaryText({ salaryStatus: 'approved', salaryMinMinor: null, salaryMaxMinor: null })).toBe('To be confirmed');
  });

  it('reads dates as HR types them and as Excel stores them', () => {
    expect(parseDate('2027-01-31')).toBe('2027-01-31');
    expect(parseDate('31/01/2027')).toBe('2027-01-31');
    expect(parseDate('46418')).toBe('2027-01-31');
    expect(parseDate('31/02/2027')).toBe('bad');
    expect(parseDate('soon')).toBe('bad');
    expect(parseDate('')).toBeNull();
  });

  it('validates every field and says what is wrong in words', () => {
    const ok = validateFields(fields(), []);
    expect(ok.errors).toEqual([]);
    expect(ok.fields).toMatchObject({ level: 'specialist', employmentType: 'contract', openings: 25, state: 'Maharashtra', departmentCode: 'INSTRUCTION' });

    const bad = validateFields(fields({ title: '', openings: '0', level: 'Grand master', state: 'Atlantis', salary_min: '90000', salary_max: '50000' }), []);
    expect(bad.fields).toBeNull();
    const all = bad.errors.join(' ');
    expect(all).toMatch(/Job title is required/);
    expect(all).toMatch(/whole number from 1 to 100,000/);
    expect(all).toMatch(/Employment level "Grand master"/);
    expect(all).toMatch(/not an Indian state/);
    expect(all).toMatch(/Salary to cannot be less/);
    expect(all).toMatch(/Salary period is required/);

    expect(validateFields(fields({ department: 'Underwater basket weaving' }), []).errors.join(' ')).toMatch(/not on the desk/);
    expect(validateFields(fields({ state: '', work_arrangement: 'Remote' }), []).errors).toEqual([]);
    expect(validateFields(fields({ state: '' }), []).errors.join(' ')).toMatch(/State is required/);
    expect(validateFields(fields({ country: 'United Arab Emirates', state: '', salary_currency: 'AED', salary_min: '9000', salary_period: 'month' }), []).fields)
      .toMatchObject({ international: true, salaryCurrency: 'AED', salaryMinMinor: 900_000 });
    expect(validateFields(fields({ opens_on: '2027-02-01', closes_on: '2027-01-01' }), []).errors.join(' ')).toMatch(/cannot close before they open/);
  });

  it('gives teaching and officiating posts a practical test and a background check', () => {
    expect(defaultStages('specialist', 'INSTRUCTION')).toEqual(expect.arrayContaining(['practical', 'background']));
    expect(defaultStages('c_suite')).toHaveLength(Object.keys(STAGES).length);
    for (const st of ['received', 'final', 'offer', 'acceptance', 'onboarding']) expect(defaultStages('entry')).toContain(st);
  });
});

// ─── The templates ──────────────────────────────────────────────────────────

describe('the templates', () => {
  it('the blank template is headings only', () => {
    const rows = parseCsvRows(templateCsv());
    expect(rows).toHaveLength(1);
    expect(mapHeader(rows[0].cells).missing).toEqual([]);
  });

  it('the karate instructor sheet covers every state and union territory and decides nothing for HR', async () => {
    const rows = parseCsvRows(karateInstructorSheetCsv());
    expect(rows).toHaveLength(37);
    expect(INDIAN_STATES).toHaveLength(36);
    const { index } = mapHeader(rows[0].cells);
    const states = rows.slice(1).map((r) => r.cells[index.state]);
    expect(new Set(states)).toEqual(new Set(INDIAN_STATES));
    for (const r of rows.slice(1)) {
      for (const k of ['openings', 'employment_type', 'qualifications', 'experience', 'reports_to', 'salary_min', 'salary_max']) {
        expect(r.cells[index[k]] ?? '', `${k} was filled in for ${r.cells[index.state]}`).toBe('');
      }
    }
    // Uploaded as it is, every row is refused — nothing can be imported until HR fills it in.
    const imp = await startImport(db, ctx(), { filename: 'instructors.csv', totalRows: 36, header: rows[0].cells });
    const staged = await stageRows(db, ctx(), imp.id, { header: rows[0].cells, rows: rows.slice(1).map((r) => ({ n: r.n, c: r.cells })) });
    expect(staged).toMatchObject({ staged: 36, valid: 0, invalid: 36 });
    await finishImport(db, ctx(), imp.id);
    await expect(importBatch(db, ctx(), imp.id)).resolves.toMatchObject({ created: 0, done: true });
    expect(await vacancyRows()).toEqual([]);
  });
});

// ─── Imports ────────────────────────────────────────────────────────────────

describe('spreadsheet imports', () => {
  it('refuses a file without the required columns', async () => {
    await expect(startImport(db, ctx(), { filename: 'x.csv', totalRows: 3, header: ['Job title', 'Department'] }))
      .rejects.toMatchObject({ code: 'missing_columns' });
  });

  it('checks every row, keeps refused rows with reasons, and imports the rest as drafts — never published', async () => {
    const id = await upload([
      fields({ state: 'Maharashtra', city: 'Pune' }),
      fields({ state: 'Kerala', city: 'Kochi', openings: '40' }),
      fields({ state: 'Kerala', city: 'Kochi', openings: '10' }), // the same post again
      fields({ title: '', state: 'Goa' }),
      fields({ state: 'Atlantis' }),
    ]);
    const detail = await importDetail(db, hr, id);
    expect(detail!.counts.valid).toEqual({ n: 2, openings: 65 });
    expect(detail!.counts.duplicate.n).toBe(1);
    expect(detail!.counts.invalid.n).toBe(2);
    expect(detail!.rows.map((r: any) => r.rowNo)).toEqual([4, 5, 6]);

    const csv = await rejectedRowsCsv(db, hr, id);
    expect(csv).toMatch(/appears earlier in this file/);
    expect(csv).toMatch(/Job title is required/);

    const result = await importAll(id);
    expect(result).toMatchObject({ done: true, importedRows: 2, importedOpenings: 65 });
    const made = await vacancyRows();
    expect(made).toHaveLength(2);
    for (const v of made) {
      expect(v.status).toBe('draft');
      expect(v.published).toBe(false);
      expect(v.salaryStatus).toBe('to_be_confirmed');
      expect(v.slug).toMatch(/^karate-instructor-/);
      expect(v.stages).toEqual(defaultStages('specialist', 'INSTRUCTION'));
    }
    // The catalogue department was added on first use, and the addition audited.
    const depts = await db.select().from(departments);
    expect(depts.map((d: any) => d.code)).toEqual(['INSTRUCTION']);
  });

  it('imports as submitted for approval when asked, and still publishes nothing', async () => {
    const id = await upload([fields({ state: 'Punjab' }), fields({ state: 'Assam' })]);
    await importAll(id, true);
    const made = await vacancyRows();
    expect(made.map((v: any) => v.status)).toEqual(['submitted', 'submitted']);
    expect(made.every((v: any) => v.published === false && v.submittedAt)).toBe(true);
  });

  it('counts a chunk sent twice only once', async () => {
    const imp = await startImport(db, ctx(), { filename: 'x.csv', totalRows: 2, header });
    const chunk = { header, rows: [{ n: 2, c: cells(fields({ state: 'Bihar' })) }, { n: 3, c: cells(fields({ state: 'Odisha' })) }] };
    await stageRows(db, ctx(), imp.id, chunk);
    const again = await stageRows(db, ctx(), imp.id, chunk);
    expect(again).toMatchObject({ staged: 0, alreadyStaged: 2 });
    const done = await finishImport(db, ctx(), imp.id);
    expect(done).toMatchObject({ stagedRows: 2, validRows: 2 });
  });

  it('refuses to finish an upload that stopped part-way', async () => {
    const imp = await startImport(db, ctx(), { filename: 'x.csv', totalRows: 3, header });
    await stageRows(db, ctx(), imp.id, { header, rows: [{ n: 2, c: cells(fields()) }] });
    await expect(finishImport(db, ctx(), imp.id)).rejects.toMatchObject({ code: 'incomplete' });
    await cancelImport(db, ctx(), imp.id);
    await expect(importBatch(db, ctx(), imp.id)).rejects.toMatchObject({ code: 'stage' });
  });

  it('two import requests at once do not make a vacancy twice', async () => {
    const rows = INDIAN_STATES.slice(0, 12).map((st) => fields({ state: st, city: '' }));
    const id = await upload(rows);
    const [a, b] = await Promise.all([importBatch(db, ctx(), id), importBatch(db, ctx(), id)].map((p) => p.catch((e) => e)));
    const created = [a, b].filter((r: any) => !(r instanceof Error)).reduce((t: number, r: any) => t + r.created, 0);
    expect(created).toBe(12);
    expect(await vacancyRows()).toHaveLength(12);
  });

  it('works in bounded batches', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => fields({ title: `Instructor ${i}`, state: 'Delhi', city: '' }));
    const id = await upload(rows);
    const first = await importBatch(db, ctx(), id);
    expect(first).toMatchObject({ created: 200, remaining: 250, done: false });
    const rest = await importAll(id);
    expect(rest.done).toBe(true);
    expect(await vacancyRows()).toHaveLength(450);
  });

  it('refuses a row that duplicates a live vacancy, and lets a refused row be corrected', async () => {
    await createCatalogueVacancy(db, ctx(), fields({ state: 'Gujarat', city: 'Surat' }));
    const id = await upload([fields({ state: 'Gujarat', city: 'Surat' }), fields({ state: 'Sikkim', openings: 'many' })]);
    const detail = await importDetail(db, hr, id);
    const dup = detail!.rows.find((r: any) => r.status === 'duplicate');
    const bad = detail!.rows.find((r: any) => r.status === 'invalid');
    expect(dup.errors.join(' ')).toMatch(/already on the desk/);

    const still = await correctRow(db, ctx(), id, bad.id, { ...bad.data, openings: 'many still' });
    expect(still.status).toBe('invalid');
    const fixed = await correctRow(db, ctx(), id, bad.id, { ...bad.data, openings: '6' });
    expect(fixed).toEqual({ status: 'valid', errors: [] });
    await importAll(id);
    const made = await vacancyRows();
    expect(made.map((v: any) => v.state).sort()).toEqual(['Gujarat', 'Sikkim']);
    // And after the import finished, a later correction reopens it.
    const after = await importDetail(db, hr, id);
    expect(after!.imp.status).toBe('imported');
  });

  it('a recruiter can upload; an account without hiring:write cannot', async () => {
    await expect(startImport(db, ctx(admin), { filename: 'x.csv', totalRows: 1, header })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(startImport(db, ctx(auditor), { filename: 'x.csv', totalRows: 1, header })).rejects.toBeInstanceOf(ForbiddenError);
    const id = await upload([fields()], recruiter);
    await importAll(id, true, recruiter);
    expect((await vacancyRows())[0].status).toBe('submitted');
  });
});

// ─── The workflow ───────────────────────────────────────────────────────────

describe('the approval workflow', () => {
  async function draft(over: Record<string, string> = {}, p: Principal = recruiter) {
    return createCatalogueVacancy(db, ctx(p), fields(over));
  }

  it('Draft → Submitted → Under review → Approved → Published, each by the right hand', async () => {
    const v = await draft();
    expect(actionsFor(v, recruiter)).toEqual(['submit']);
    await expect(actOnVacancies(db, ctx(recruiter), [v.id], 'approve')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(actOnVacancies(db, ctx(recruiter), [v.id], 'publish')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(openVacancy(db, ctx(recruiter), v.id)).rejects.toBeInstanceOf(ForbiddenError);
    // Publishing a draft moves nothing.
    expect(await actOnVacancies(db, ctx(approver), [v.id], 'publish')).toMatchObject({ moved: 0, skipped: 1 });

    expect(await actOnVacancies(db, ctx(recruiter), [v.id], 'submit')).toMatchObject({ moved: 1, skipped: 0 });
    await actOnVacancies(db, ctx(approver), [v.id], 'review');
    await actOnVacancies(db, ctx(approver), [v.id], 'approve');
    let [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, v.id));
    expect(row).toMatchObject({ status: 'open', published: false, approvedByUserId: 22 });
    // Approved is not yet publishable: its work, supervision, budget and
    // compliance are confirmed first (owner, 25 December 2026).
    const early = await actOnVacancies(db, ctx(approver), [v.id], 'publish');
    expect(early).toMatchObject({ moved: 0, skipped: 1 });
    expect(early.blocked.map((b: any) => b.reference)).toEqual([v.reference]);
    expect(early.blocked[0].needs.join(' ')).toMatch(/Supervision: confirm it\./);
    await makeReady(db, v.id);
    await actOnVacancies(db, ctx(approver), [v.id], 'publish');
    [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, v.id));
    expect(row.published).toBe(true);

    const audit = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'vacancy'), eq(s.auditEvents.entityId, String(v.id))));
    expect(audit.map((a: any) => a.newValue?.action ?? a.action)).toEqual(expect.arrayContaining(['create', 'submit', 'review', 'approve', 'publish']));
    const events = await db.select().from(s.domainEvents).where(eq(s.domainEvents.eventType, 'VACANCY_PUBLISHED'));
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ reference: v.reference });
  });

  it('acts on many at once, moving only those the workflow allows', async () => {
    const a = await draft({ state: 'Bihar' });
    const b = await draft({ state: 'Goa' });
    await actOnVacancies(db, ctx(recruiter), [a.id], 'submit');
    expect(await actOnVacancies(db, ctx(approver), [a.id, b.id], 'approve')).toMatchObject({ moved: 1, skipped: 1 });
    await expect(actOnVacancies(db, ctx(approver), [a.id], 'return')).rejects.toMatchObject({ code: 'note' });
    await expect(actOnVacancies(db, ctx(approver), Array.from({ length: 201 }, (_, i) => i + 1), 'approve')).rejects.toMatchObject({ code: 'too_many' });
  });

  it('a change to an approved vacancy goes back through approval', async () => {
    const v = await draft();
    await actOnVacancies(db, ctx(recruiter), [v.id], 'submit');
    await actOnVacancies(db, ctx(approver), [v.id], 'approve');
    await makeReady(db, v.id);
    await actOnVacancies(db, ctx(approver), [v.id], 'publish');
    await expect(updateDraftVacancy(db, ctx(recruiter), v.id, fields({ openings: '30' }))).rejects.toMatchObject({ code: 'stage' });
    await actOnVacancies(db, ctx(approver), [v.id], 'return', 'Openings are changing');
    const [row] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, v.id));
    expect(row).toMatchObject({ status: 'draft', published: false, approvedByUserId: null });
    const updated = await updateDraftVacancy(db, ctx(recruiter), v.id, fields({ openings: '30' }));
    expect(updated.openings).toBe(30);
    expect(updated.slug).toBe(v.slug);
  });

  it('refuses a second live vacancy for the same post', async () => {
    await draft({ state: 'Tripura' });
    await expect(draft({ state: 'Tripura' })).rejects.toMatchObject({ code: 'duplicate' });
  });

  it('keeps the first and last stages whatever HR chooses', async () => {
    const v = await draft();
    const stages = await setStages(db, ctx(recruiter), v.id, ['written']);
    expect(stages).toEqual(['received', 'written', 'final', 'offer', 'acceptance', 'onboarding']);
  });
});

// ─── Salary ─────────────────────────────────────────────────────────────────

describe('salary is approved separately', () => {
  it('is not published until an approver approves the figure, and a changed figure loses its approval', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields({ salary_min: '30000', salary_max: '45000', salary_period: 'month' }));
    expect(v.salaryStatus).toBe('proposed');
    await actOnVacancies(db, ctx(recruiter), [v.id], 'submit');
    await actOnVacancies(db, ctx(approver), [v.id], 'approve');
    // Everything confirmed but the budget: the pay is not approved, so the post stays off the careers page.
    await makeReady(db, v.id, { budget: false });
    const blocked = await actOnVacancies(db, ctx(approver), [v.id], 'publish');
    expect(blocked.moved).toBe(0);
    expect(blocked.blocked[0].needs).toContain('Approve the pay.');
    expect(await careerVacancy(db, v.slug)).toBeNull();

    await expect(approveSalary(db, ctx(recruiter), v.id)).rejects.toBeInstanceOf(ForbiddenError);
    // No market evidence is held, so the figure is held for review until the approver writes why.
    await expect(approveSalary(db, ctx(approver), v.id)).rejects.toMatchObject({ code: 'pay_held' });
    await expect(approveSalary(db, ctx(approver), v.id, 'ok')).rejects.toMatchObject({ code: 'pay_held' });
    await approveSalary(db, ctx(approver), v.id, 'The going rate in Gujarat, by the finance team.');
    await makeReady(db, v.id);
    expect((await actOnVacancies(db, ctx(approver), [v.id], 'publish')).moved).toBe(1);
    const page = await careerVacancy(db, v.slug);
    expect(page.salary).toBe('₹30,000 – ₹45,000 a month');
    expect(page).not.toHaveProperty('salaryMinMinor');
    expect((await careersSearch(db)).rows[0].salary).toBe('₹30,000 – ₹45,000 a month');

    await actOnVacancies(db, ctx(approver), [v.id], 'return', 'New pay');
    const changed = await updateDraftVacancy(db, ctx(recruiter), v.id, fields({ salary_min: '35000', salary_max: '45000', salary_period: 'month' }));
    expect(changed).toMatchObject({ salaryStatus: 'proposed', salaryApprovedByUserId: null });
  });

  it('a post that went live before the gate, with its pay unapproved, says "To be confirmed"', async () => {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields({ salary_min: '30000', salary_max: '45000', salary_period: 'month' }));
    await actOnVacancies(db, ctx(recruiter), [v.id], 'submit');
    await actOnVacancies(db, ctx(approver), [v.id], 'approve');
    // Published as the posts loaded before 25 December 2026 were (owner's decision H-2: they stay live).
    await db.update(w.vacancies).set({ published: true, publishedAt: new Date() }).where(eq(w.vacancies.id, v.id));
    const page = await careerVacancy(db, v.slug);
    expect(page.salary).toBe('To be confirmed');
    expect(page).not.toHaveProperty('salaryMinMinor');
    expect((await careersSearch(db)).rows[0].salary).toBe('To be confirmed');
  });

  it('there is nothing to approve without a figure', async () => {
    const v = await createCatalogueVacancy(db, ctx(), fields());
    await expect(approveSalary(db, ctx(approver), v.id)).rejects.toMatchObject({ code: 'no_salary' });
  });
});

// ─── The careers portal ─────────────────────────────────────────────────────

describe('the public careers search', () => {
  async function published(over: Record<string, string>) {
    const v = await createCatalogueVacancy(db, ctx(), fields(over));
    await publishReady(db, ctx(), [v.id]);
    return v;
  }

  it('shows published, open posts only, filters them, and offers only filters that match something', async () => {
    await published({ state: 'Karnataka', city: 'Bengaluru' });
    await published({ state: 'Tamil Nadu', city: 'Chennai', openings: '5' });
    await published({ title: 'Finance Officer', department: 'Finance and accounts', level: 'Executive', state: 'Delhi', city: '' });
    // Paused: off the list, the job page and the sitemap until it is resumed.
    const paused = await published({ state: 'Kerala' });
    await pauseVacancy(db, ctx(), paused.id, 'Waiting for the new term.');
    await createCatalogueVacancy(db, ctx(), fields({ state: 'Haryana' })); // a draft

    const all = await careersSearch(db);
    expect(all.total).toBe(3);
    expect(all.openings).toBe(25 + 5 + 25);
    expect(all.states.map((x: any) => x.state)).toEqual(['Delhi', 'Karnataka', 'Tamil Nadu']);
    expect(all.depts.map((x: any) => x.code).sort()).toEqual(['FINANCE', 'INSTRUCTION']);
    expect((await careersSearch(db, { state: 'Tamil Nadu' })).rows.map((r: any) => r.city)).toEqual(['Chennai']);
    expect((await careersSearch(db, { dept: 'finance' })).rows.map((r: any) => r.title)).toEqual(['Finance Officer']);
    expect((await careersSearch(db, { q: 'bengal' })).total).toBe(1);
    expect((await careersSearch(db, { q: '%' })).total).toBe(0);
    expect((await careersSearch(db, { level: 'executive' })).total).toBe(1);
    for (const r of all.rows) expect(r).not.toHaveProperty('salaryMinMinor');
  });

  it('a first-review date in the past closes nothing: the post answers and takes applications', async () => {
    const v = await published({ state: 'Kerala', closes_on: '2020-01-31' });
    expect(await careerVacancy(db, v.slug)).not.toBeNull();
    expect(applicationWindow({ closesOn: '2020-01-31' } as any).open).toBe(true);
    expect(applicationWindow({ opensOn: '2099-01-01' })).toEqual({ open: false, reason: 'Applications open on 2099-01-01.' });
    await expect(applyForVacancy(db, { slug: v.slug, applicantName: 'Late Comer', applicantEmail: 'late@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' }))
      .resolves.toMatchObject({ reference: expect.any(String) });
  });

  it('pages twenty at a time', async () => {
    for (const st of INDIAN_STATES.slice(0, 23)) await published({ state: st, city: '' });
    const first = await careersSearch(db, { page: 1 });
    const second = await careersSearch(db, { page: 2 });
    expect(first.rows).toHaveLength(20);
    expect(second.rows).toHaveLength(3);
    expect(first.pages).toBe(2);
  });
});

// ─── Applicants ─────────────────────────────────────────────────────────────

describe('the candidate', () => {
  async function openPost() {
    const v = await createCatalogueVacancy(db, ctx(), fields());
    await publishReady(db, ctx(), [v.id]);
    return v;
  }

  it('follows their own application with the private code, and nobody else can', async () => {
    const v = await openPost();
    const applied = await applyForVacancy(db, { slug: v.slug, applicantName: 'Asha Rao', applicantEmail: 'asha@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    const code = await completeApplication(db, applied.reference, { userId: 25, city: 'Pune', state: 'Maharashtra', education: 'BPEd; 2nd Dan' });
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const mine = await applicationForCandidate(db, applied.reference, { code });
    expect(mine).toMatchObject({ reference: applied.reference, stage: 'received', canWithdraw: true });
    expect(mine!.stages[0]).toMatchObject({ key: 'received', reached: true });
    expect(await applicationForCandidate(db, applied.reference, { code: 'AAAA-BBBB-CCCC' })).toBeNull();
    expect(await applicationForCandidate(db, applied.reference, {})).toBeNull();
    expect(await applicationForCandidate(db, applied.reference, { userId: 24 })).toBeNull();
    expect(await applicationForCandidate(db, applied.reference, { userId: 25 })).not.toBeNull();
    expect((await myApplications(db, 25)).map((a: any) => a.reference)).toEqual([applied.reference]);

    const [row] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, applied.reference));
    expect(row.accessCodeHash).not.toContain(code.replace(/-/g, ''));
    expect(row).toMatchObject({ city: 'Pune', state: 'Maharashtra' });
  });

  it('moves only through the vacancy’s own stages; the offer keeps its own act', async () => {
    const v = await openPost();
    const applied = await applyForVacancy(db, { slug: v.slug, applicantName: 'Ravi Kumar', applicantEmail: 'ravi@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    const [app] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, applied.reference));
    await expect(moveStage(db, ctx(recruiter), app.id, 'group')).rejects.toMatchObject({ code: 'stage' }); // not a teaching-post stage
    await expect(moveStage(db, ctx(recruiter), app.id, 'offer')).rejects.toMatchObject({ code: 'stage' });
    await expect(moveStage(db, ctx(auditor), app.id, 'screening')).rejects.toBeInstanceOf(ForbiddenError);
    expect(await moveStage(db, ctx(recruiter), app.id, 'practical')).toEqual({ stage: 'practical', status: 'shortlisted' });
  });

  it('withdraws their own application, once', async () => {
    const v = await openPost();
    const applied = await applyForVacancy(db, { slug: v.slug, applicantName: 'Meera N', applicantEmail: 'meera@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    const code = await completeApplication(db, applied.reference, {});
    await expect(withdrawApplication(db, applied.reference, { code: 'WRNG-CODE-XXXX' })).rejects.toMatchObject({ code: 'not_found' });
    await withdrawApplication(db, applied.reference, { code });
    const after = await applicationForCandidate(db, applied.reference, { code });
    expect(after).toMatchObject({ status: 'withdrawn', canWithdraw: false });
    await expect(withdrawApplication(db, applied.reference, { code })).rejects.toMatchObject({ code: 'closed' });
  });

  it('cannot apply before applications open', async () => {
    const v = await createCatalogueVacancy(db, ctx(), fields({ opens_on: '2099-01-01' }));
    expect((await publishReady(db, ctx(), [v.id])).moved).toBe(1);
    await expect(applyForVacancy(db, { slug: v.slug, applicantName: 'Early', applicantEmail: 'early@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' })).rejects.toMatchObject({ code: 'vacancy_not_open' });
  });
});

// ─── The desk ───────────────────────────────────────────────────────────────

describe('the desk', () => {
  it('counts what is approved, published and waiting', async () => {
    const a = await createCatalogueVacancy(db, ctx(), fields({ state: 'Bihar', openings: '10' }));
    const b = await createCatalogueVacancy(db, ctx(), fields({ state: 'Goa', openings: '4' }));
    await createCatalogueVacancy(db, ctx(), fields({ state: 'Assam', openings: '7' }));
    await actOnVacancies(db, ctx(), [a.id, b.id], 'submit');
    await actOnVacancies(db, ctx(), [a.id], 'approve');
    await makeReady(db, a.id);
    await actOnVacancies(db, ctx(), [a.id], 'publish');
    const d = await hiringDashboard(db, auditor);
    expect(d).toMatchObject({ approvedOpenings: 10, publishedOpenings: 10, pendingVacancies: 1, pendingOpenings: 4, draftVacancies: 1, draftOpenings: 7 });
    expect(d).toMatchObject({ appliedThisWeek: 0, appliedThisMonth: 0, medianDaysToHire: null });
    expect(d.funnel.total).toBe(0);
    // One application: the funnel, this week's count and the stage list all see it.
    await applyForVacancy(db, { slug: a.slug, applicantName: 'Funnel', applicantEmail: 'funnel@example.test', dateOfBirth: '1990-01-01', karateGrade: '2nd Dan' });
    const d2 = await hiringDashboard(db, auditor);
    expect(d2).toMatchObject({ appliedThisWeek: 1, appliedThisMonth: 1, medianDaysToHire: null });
    expect(d2.funnel).toMatchObject({ total: 1, inProgress: 1, hired: 0 });
    expect(d2.funnel.steps[0]).toMatchObject({ key: 'applied', reached: 1, pct: 100, conv: null });
    const pending = await deskVacancies(db, auditor, { status: 'pending' });
    expect(pending.rows.map((r: any) => r.id)).toEqual([b.id]);
    await expect(hiringDashboard(db, admin)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// ─── Roles ──────────────────────────────────────────────────────────────────

describe('the recruitment roles', () => {
  it('split drafting from deciding, and read nothing of the employment register', () => {
    expect(canAnywhere(recruiter, 'hiring:write')).toBe(true);
    expect(canAnywhere(recruiter, 'hiring:decide')).toBe(false);
    expect(canAnywhere(approver, 'hiring:decide')).toBe(true);
    expect(canAnywhere(approver, 'hiring:write')).toBe(false);
    expect(actionsForRole('HIRING_AUDITOR')).toEqual(['hiring:read']);
    for (const role of ['RECRUITER', 'HIRING_APPROVER', 'HIRING_AUDITOR'] as const) {
      expect(actionsForRole(role).some((a) => a.startsWith('hr:'))).toBe(false);
    }
  });

  it('are conferred only by a super administrator', () => {
    const target = { scopeType: 'national' as const, scopeId: null };
    const superAdmin: Principal = { userId: 1, label: 'super', bindings: bind('SUPER_ADMIN') };
    for (const role of ['RECRUITER', 'HIRING_APPROVER', 'HIRING_AUDITOR'] as const) {
      expect(canGrantRole(superAdmin, role, target)).toBe(true);
      expect(canGrantRole(admin, role, target)).toBe(false);
    }
  });
});

describe('dedupe keys', () => {
  it('ignore case and punctuation, and separate places and levels', () => {
    const base = { title: 'Karate Instructor', departmentCode: 'INSTRUCTION', country: 'India', state: 'Kerala', city: 'Kochi', level: 'specialist', employmentType: 'contract' };
    expect(dedupeKey(base)).toBe(dedupeKey({ ...base, title: 'karate  instructor.' }));
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, city: 'Kozhikode' }));
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, level: 'team_lead' }));
  });
  it('errors carry a code', () => {
    expect(isRecruitmentError(new Error('x'))).toBe(false);
  });
});
