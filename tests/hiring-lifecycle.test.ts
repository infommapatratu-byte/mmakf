// A post's life after approval (src/db/hiring-lifecycle.ts, migration 0149):
// the publication gate, seats, offers that lapse, the waitlist, filling and
// reopening, pausing and holds, unpaid internships, and the merge of older
// internship posts into their specialisation's 8-seat listing.
//
// Owner's specification of 25 December 2026 (Hiring.md) and decisions H-1 to
// H-4 (docs/hiring/CHECKLIST.md):
//   · nothing is published until an approver confirms the work, a named
//     supervisor, the budget and compliance; the facts come first;
//   · a post recruits until its headcount JOINS, or until an authorised
//     person closes it with a reason — never because of a date;
//   · seats are reserved by offers, never overbooked, released when an offer
//     lapses or is declined; a candidate selected when none is left waits;
//   · a paused or held post leaves every public list at once;
//   · an unpaid internship says so, and is applied for only with that
//     understood, and with the applicant's proposed weekly hours;
//   · a post people applied to on paid terms stays paid (H-1).
// Every post below is a fixture in a throwaway in-memory database.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import {
  createCatalogueVacancy, actOnVacancies, approveSalary, careersSearch, careerVacancy, careerSlugs, validateFields,
  withdrawApplication, moveStage,
} from '../src/db/recruitment';
import {
  applyForVacancy, makeOffer, acceptOffer, declineOffer, endEmployment, activateEmployment, moveApplication,
} from '../src/db/workforce';
import {
  confirmReadiness, withdrawReadiness, confirmInBulk, readinessFor, publicationCheck, setPostTerms, nameListingSupervisor,
  pauseVacancy, resumeVacancy, holdVacancy, releaseHold, resizeVacancy, releaseLapsedOffers, setWaitlisted, markJoined,
  seatPanel, listingsBoard, liveGaps, seatTotals,
} from '../src/db/hiring-lifecycle';
import { acknowledgement } from '../src/lib/hiring/policy';
import { ForbiddenError, type Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';
import { publishReady } from './helpers/hiring';

let db: any;

const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const hr: Principal = { userId: 30, label: 'hr officer', bindings: bind('HR_OFFICER') };
const recruiter: Principal = { userId: 31, label: 'recruiter', bindings: bind('RECRUITER') };
const approver: Principal = { userId: 32, label: 'approver', bindings: bind('HIRING_APPROVER') };
const admin: Principal = { userId: 33, label: 'federation admin', bindings: bind('FEDERATION_ADMIN') };
const ctx = (p: Principal = hr): AuditContext => ({ principal: p, reason: null, authority: 'test' });

/** A paid executive post in Finance, as HR would type it. */
function fields(over: Record<string, string> = {}): Record<string, string> {
  return {
    title: 'Accounts Executive', department: 'Finance and accounts', level: 'Executive',
    employment_type: 'Permanent', openings: '2', country: 'India', state: 'Gujarat', city: 'Ahmedabad',
    work_arrangement: 'On site', international: 'No',
    description: 'Keep the federation\'s books.', responsibilities: 'Record receipts; reconcile the bank every week',
    qualifications: 'A degree in commerce', experience: 'Two years in an accounts office', skills: '',
    reports_to: 'Accounts Manager', salary_currency: 'INR', salary_min: '30000', salary_max: '40000', salary_period: 'month',
    opens_on: '', closes_on: '', authorization_ref: '', ...over,
  };
}
/** An unpaid internship: no pay, no experience, the length and hours the policy fixes. */
function internFields(over: Record<string, string> = {}) {
  return fields({
    title: 'Accounts Receivable Intern', level: 'Internship or trainee', employment_type: 'Internship', openings: '8',
    experience: '', salary_min: '', salary_max: '', salary_period: '', qualifications: 'None required: the internship teaches the work.',
    learning_goals: 'Learn: receipts and reconciliation.', schedule: '40 hours a week, in slots agreed with your supervisor.',
    acceptance_criteria: 'Reviewed halfway through and at the end.', ...over,
  });
}

async function reload(id: number) {
  const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, id));
  return v;
}
/** Created, approved, completed, confirmed and published. */
async function post(over: Record<string, string> = {}) {
  const v = await createCatalogueVacancy(db, ctx(), fields(over));
  await publishReady(db, ctx(), [v.id]);
  return reload(v.id);
}
async function internship(over: Record<string, string> = {}) {
  const v = await createCatalogueVacancy(db, ctx(), internFields(over));
  await publishReady(db, ctx(), [v.id]);
  return reload(v.id);
}

let n = 0;
async function applicant(slug: string, extra: Record<string, unknown> = {}) {
  n += 1;
  const r = await applyForVacancy(db, {
    slug, applicantName: `Applicant ${n}`, applicantEmail: `applicant${n}@test.invalid`, dateOfBirth: '1998-04-01', ...extra,
  } as any);
  const [row] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.reference, r.reference));
  return row;
}
/** An offer starting on a day already past, so the person can leave today. */
const offer = (applicationId: number, over: Record<string, unknown> = {}) =>
  makeOffer(db, ctx(), { applicationId, employmentType: 'permanent', proposedStartOn: '2026-12-01', ...over } as any);
/** Applied, offered, accepted and started. */
async function hire(slug: string) {
  const a = await applicant(slug);
  const o = await offer(a.id);
  const { employment } = await acceptOffer(db, ctx(), o.id);
  await markJoined(db, ctx(), o.id);
  return { a, o, employment };
}
async function distributionStates(vacancyId?: number) {
  const rows: any[] = await db.select().from(s.domainEvents).where(eq(s.domainEvents.eventType, 'VACANCY_DISTRIBUTION_CHANGED'));
  return rows.filter((r) => vacancyId == null || r.entityId === String(vacancyId)).sort((a, b) => a.id - b.id).map((r) => r.payload.state);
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
  for (const id of [30, 31, 32, 33, 40]) {
    await db.insert(s.users).values({ id, email: `u${id}@test.invalid`, status: 'active' }).onConflictDoNothing();
  }
});

beforeEach(async () => {
  for (const t of [
    'interview_feedback', 'interview_panellists', 'interviews', 'job_offers', 'employment_events', 'employments',
    'job_application_events', 'job_applications', 'vacancy_import_rows', 'vacancy_imports', 'vacancy_readiness', 'vacancies',
    'domain_events', 'audit_events', 'departments',
  ]) {
    await db.execute(`delete from ${t}`);
  }
  await db.execute('update users set person_id = null');
  await db.execute('delete from persons');
});

// ─── The publication gate ───────────────────────────────────────────────────

describe('the publication gate', () => {
  async function approved(over: Record<string, string> = {}) {
    const v = await createCatalogueVacancy(db, ctx(recruiter), fields(over));
    await actOnVacancies(db, ctx(recruiter), [v.id], 'submit');
    await actOnVacancies(db, ctx(approver), [v.id], 'approve');
    return v;
  }

  it('publishes nothing until the facts exist and an approver confirms all four checks', async () => {
    const v = await approved();
    const first = await actOnVacancies(db, ctx(approver), [v.id], 'publish');
    expect(first).toMatchObject({ moved: 0, skipped: 1 });
    expect(first.blocked[0].needs).toEqual([
      'Say how good work is judged (acceptance criteria).', 'Give the weekly schedule or hours.', 'The work: confirm it.',
      'Name the supervisor.', 'Supervision: confirm it.',
      'Approve the pay.', 'Budget: confirm it.',
      'Compliance: confirm it.',
    ]);
    expect(await careerVacancy(db, v.slug)).toBeNull();

    // Nobody attests a supervisor before one is named.
    await expect(confirmReadiness(db, ctx(approver), v.id, 'supervision')).rejects.toMatchObject({ code: 'not_ready' });
    // A recruiter writes the terms; only an approver attests them.
    await setPostTerms(db, ctx(recruiter), v.id, {
      supervisor_name: 'Meera Shah', acceptance_criteria: 'The books reconcile every month.', schedule: 'Monday to Friday, 09:30 to 17:30.',
    });
    await expect(confirmReadiness(db, ctx(recruiter), v.id, 'supervision')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(confirmReadiness(db, ctx(approver), v.id, 'budget')).rejects.toMatchObject({ code: 'not_ready', message: expect.stringMatching(/Approve the pay/) });
    await approveSalary(db, ctx(approver), v.id, 'Approved before market evidence was gathered for Finance.');
    for (const a of ['work', 'supervision', 'budget', 'compliance']) await confirmReadiness(db, ctx(approver), v.id, a);

    const r = await readinessFor(db, approver, v.id);
    expect(r.ready).toBe(true);
    expect(r.aspects.map((a: any) => a.by)).toEqual(['approver', 'approver', 'approver', 'approver']);
    expect(await actOnVacancies(db, ctx(approver), [v.id], 'publish')).toMatchObject({ moved: 1, blocked: [] });
    expect(await careerVacancy(db, v.slug)).not.toBeNull();
  });

  it('undoes the confirmation a change touches, and a withdrawal needs a reason', async () => {
    const v = await post();
    // Confirmed terms of a live post are not a recruiter's to change alone.
    await expect(setPostTerms(db, ctx(recruiter), v.id, { supervisor_name: 'Arjun Rao' })).rejects.toMatchObject({ code: 'approver' });
    expect((await reload(v.id)).supervisorName).not.toBe('Arjun Rao');
    const changed = await setPostTerms(db, ctx(hr), v.id, { supervisor_name: 'Arjun Rao' });
    expect(changed).toMatchObject({ changed: ['supervisorName'], undone: ['supervision'] });
    expect((await publicationCheck(db, [v.id])).get(v.id)).toEqual({ ready: false, needs: ['Supervision: confirm it.'] });
    // The same value again changes nothing and undoes nothing, whoever sends it.
    expect((await setPostTerms(db, ctx(recruiter), v.id, { supervisor_name: 'Arjun Rao' })).changed).toEqual([]);
    await expect(withdrawReadiness(db, ctx(approver), v.id, 'work', '  ')).rejects.toMatchObject({ code: 'note' });
    await withdrawReadiness(db, ctx(approver), v.id, 'work', 'The schedule is being rewritten.');
    const r = await readinessFor(db, approver, v.id);
    expect(r.needs).toEqual(['The work: confirm it.', 'Supervision: confirm it.']);
    expect(r.history[0]).toMatchObject({ aspect: 'work', state: 'withdrawn', note: 'The schedule is being rewritten.' });
  });

  it('refuses terms an internship cannot have, and an unpaid job', async () => {
    const v = await internship();
    await expect(setPostTerms(db, ctx(), v.id, { hours_per_week: '30' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/exactly 40 hours/) });
    await expect(setPostTerms(db, ctx(), v.id, { duration_max_months: '9' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/3 to 6 months/) });
    await expect(setPostTerms(db, ctx(), v.id, { training_hours_per_week: '40', hours_per_week: '40' })).rejects.toMatchObject({ code: 'invalid' });
    const job = await post({ state: 'Bihar' });
    await expect(setPostTerms(db, ctx(), job.id, { pay_kind: 'unpaid' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Only an internship or a volunteer post/) });
  });

  it('lets no edit bring in a breach of the rules, and a change to the schedule is checked again for compliance', async () => {
    const v = await internship();
    await expect(setPostTerms(db, ctx(), v.id, { schedule: 'Weekdays. A refundable security deposit is taken on joining.' }))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/fee, charge or deposit/) });
    await expect(setPostTerms(db, ctx(), v.id, { learning_goals: 'Learn: receipts. A guaranteed job at the end.' }))
      .rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/never guarantees employment/) });
    expect((await reload(v.id)).schedule).toBe('40 hours a week, in slots agreed with your supervisor.');
    const r = await setPostTerms(db, ctx(), v.id, { schedule: 'Weekdays, 10:00 to 18:00, agreed with your supervisor.' });
    expect(r.undone).toEqual(['work', 'compliance']);
    // A problem the post already had does not stop the edit that completes it.
    const old = await internship({ state: 'Bihar' });
    await db.update(w.vacancies).set({ learningGoals: null }).where(eq(w.vacancies.id, old.id));
    expect((await setPostTerms(db, ctx(), old.id, { schedule: 'Mornings, Monday to Friday.' })).changed).toEqual(['schedule']);
    expect((await setPostTerms(db, ctx(), old.id, { learning_goals: 'Learn: receipts and reconciliation.' })).changed).toEqual(['learningGoals']);
  });

  it('confirms in bulk what can be confirmed and says why the rest cannot', async () => {
    const a = await createCatalogueVacancy(db, ctx(), fields({ state: 'Kerala' }));
    const b = await createCatalogueVacancy(db, ctx(), fields({ state: 'Bihar' }));
    await setPostTerms(db, ctx(), a.id, { supervisor_name: 'Meera Shah' });
    const r = await confirmInBulk(db, ctx(approver), [a.id, b.id], ['supervision']);
    expect(r.confirmed).toBe(1);
    expect(r.refused).toEqual([`#${b.id}: Supervision cannot be confirmed yet: Name the supervisor.`]);
    await expect(confirmInBulk(db, ctx(approver), [a.id], [])).rejects.toMatchObject({ code: 'aspect' });
  });

  it('names a department\'s listing supervisor in one press, and only where none is named', async () => {
    const one = await createCatalogueVacancy(db, ctx(), internFields());
    const two = await createCatalogueVacancy(db, ctx(), internFields({ title: 'Accounts Payable Intern' }));
    const named = await createCatalogueVacancy(db, ctx(), internFields({ title: 'Internal Audit Intern' }));
    await db.update(w.vacancies).set({ policyListing: true, specialisationCode: 'FINANCE.receivables' }).where(eq(w.vacancies.id, one.id));
    await db.update(w.vacancies).set({ policyListing: true, specialisationCode: 'FINANCE.payables' }).where(eq(w.vacancies.id, two.id));
    await db.update(w.vacancies).set({ policyListing: true, specialisationCode: 'FINANCE.controls', supervisorName: 'Already Named' }).where(eq(w.vacancies.id, named.id));
    await expect(nameListingSupervisor(db, ctx(recruiter), 'finance', 'Al')).rejects.toMatchObject({ code: 'invalid' });
    expect(await nameListingSupervisor(db, ctx(recruiter), 'finance', 'Meera Shah')).toEqual({ named: 2 });
    expect((await reload(named.id)).supervisorName).toBe('Already Named');
    const board = await listingsBoard(db, hr);
    expect(board.map((b: any) => b.supervisorName).sort()).toEqual(['Already Named', 'Meera Shah', 'Meera Shah']);
    expect(board.every((b: any) => !b.needs.includes('Name the supervisor.'))).toBe(true);
  });

  it('keeps the desk\'s pictures for the desk', async () => {
    const v = await post();
    await expect(seatPanel(db, admin, v.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(readinessFor(db, admin, v.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listingsBoard(db, admin)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(pauseVacancy(db, ctx(recruiter), v.id, 'Not mine to pause.')).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// ─── Seats ──────────────────────────────────────────────────────────────────

describe('seats', () => {
  it('never overbooks: two seats, three offers at once, one waits', async () => {
    const v = await post({ openings: '2' });
    const apps = [await applicant(v.slug), await applicant(v.slug), await applicant(v.slug)];
    const results = await Promise.allSettled(apps.map((a) => offer(a.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const refused = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ code: 'seats_full' });

    const panel = await seatPanel(db, hr, v.id);
    expect(panel.seats).toEqual({ total: 2, joined: 0, reserved: 2, available: 0, toFill: 2 });
    expect(panel.waitlist).toHaveLength(1);
    expect((await careerVacancy(db, v.slug))).toMatchObject({ seatsReserved: 2, seatsAvailable: 0 });

    // A declined offer frees its seat for the one waiting.
    const made = results.filter((r) => r.status === 'fulfilled').map((r: any) => r.value);
    await declineOffer(db, ctx(), made[0].id, 'Took another job.');
    const waiting = panel.waitlist[0].id;
    await offer(waiting);
    const [moved] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, waiting));
    expect(moved).toMatchObject({ status: 'offered', waitlistedAt: null });
    expect((await seatPanel(db, hr, v.id)).waitlist).toHaveLength(0);
  });

  it('releases the seat of an offer that lapsed unanswered, and the candidate stays in final selection', async () => {
    const v = await post({ openings: '1' });
    const a = await applicant(v.slug);
    const first = await offer(a.id);
    expect(first.expiresOn).toBeTruthy();
    await db.update(w.jobOffers).set({ expiresOn: '2020-01-01' }).where(eq(w.jobOffers.id, first.id));
    const b = await applicant(v.slug);
    await offer(b.id); // the seat is free again: the lapsed offer is released first
    const [lapsed] = await db.select().from(w.jobOffers).where(eq(w.jobOffers.id, first.id));
    expect(lapsed).toMatchObject({ status: 'expired', releaseReason: 'The offer lapsed unanswered.' });
    const [back] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, a.id));
    expect(back).toMatchObject({ status: 'interviewing', stage: 'final' });
    const kinds = (await db.select().from(w.jobApplicationEvents).where(eq(w.jobApplicationEvents.applicationId, a.id))).map((e: any) => e.kind);
    expect(kinds).toContain('offer_lapsed');
    expect(await releaseLapsedOffers(db, v.id)).toBe(0);
    await expect(acceptOffer(db, ctx(), first.id)).rejects.toMatchObject({ code: 'bad_state' });
  });

  it('refuses an answer-by date in the past, and a waitlist place for someone out of selection', async () => {
    const v = await post();
    const a = await applicant(v.slug);
    await expect(offer(a.id, { expiresOn: '2020-01-01' })).rejects.toMatchObject({ code: 'bad_period' });
    await setWaitlisted(db, ctx(), a.id, true);
    expect((await seatPanel(db, hr, v.id)).waitlist.map((x: any) => x.id)).toEqual([a.id]);
    await setWaitlisted(db, ctx(), a.id, false);
    const o = await offer(a.id);
    await declineOffer(db, ctx(), o.id);
    await expect(setWaitlisted(db, ctx(), a.id, true)).rejects.toMatchObject({ code: 'stage' });
  });

  it('fills the post when every seat has joined, and reopens it when somebody leaves', async () => {
    const v = await post({ openings: '2' });
    const first = await hire(v.slug);
    expect(await reload(v.id)).toMatchObject({ status: 'open', published: true });
    expect((await careerVacancy(db, v.slug))).toMatchObject({ seatsJoined: 1, seatsAvailable: 1 });
    const second = await hire(v.slug);
    // Recording the same start twice changes nothing.
    expect(await markJoined(db, ctx(), second.o.id)).toEqual({ already: true });
    expect(await reload(v.id)).toMatchObject({ status: 'filled', published: false, closedManually: false, closedReason: 'Every seat has joined.' });
    expect(await careerVacancy(db, v.slug)).toBeNull();
    expect(await careerSlugs(db)).not.toContain(v.slug);

    await endEmployment(db, ctx(), first.employment.id, { exitReason: 'resigned' });
    expect(await reload(v.id)).toMatchObject({ status: 'open', published: true, closedReason: null });
    expect((await careerVacancy(db, v.slug))).toMatchObject({ seatsJoined: 1, seatsAvailable: 1 });
    expect(await distributionStates(v.id)).toEqual(['filled', 'reopened']);
    // Someone who has left cannot be recorded as starting again.
    await expect(markJoined(db, ctx(), first.o.id)).rejects.toMatchObject({ code: 'stage' });
  });

  it('names whose seat a replacement fills, and only someone who left this post', async () => {
    const v = await post({ openings: '2' });
    const other = await post({ openings: '1', state: 'Bihar' });
    const first = await hire(v.slug);
    const stayer = await hire(v.slug);
    const elsewhere = await hire(other.slug);
    await endEmployment(db, ctx(), first.employment.id, { exitReason: 'resigned' });
    await endEmployment(db, ctx(), elsewhere.employment.id, { exitReason: 'resigned' });

    let panel = await seatPanel(db, hr, v.id);
    expect(panel.leavers).toEqual([expect.objectContaining({ employmentId: first.employment.id, applicantName: first.a.applicantName, replaced: false })]);
    expect(panel.offers.map((o: any) => o.id)).toEqual([stayer.o.id]);

    const next = await applicant(v.slug);
    // Someone still in their seat, or who left another post, is not replaced here.
    for (const id of [stayer.employment.id, elsewhere.employment.id]) {
      await expect(offer(next.id, { replacementForEmploymentId: id })).rejects.toMatchObject({ code: 'bad_input', message: expect.stringMatching(/held a seat on this post and has left/) });
    }
    const o = await offer(next.id, { replacementForEmploymentId: first.employment.id });
    expect(o.replacementForEmploymentId).toBe(first.employment.id);
    panel = await seatPanel(db, hr, v.id);
    expect(panel.leavers[0]).toMatchObject({ replaced: true });
    expect(panel.offers.find((x: any) => x.id === o.id)).toMatchObject({ replaces: first.a.applicantName });
    // A declined replacement frees the leaver to be replaced again.
    await declineOffer(db, ctx(), o.id);
    expect((await seatPanel(db, hr, v.id)).leavers[0]).toMatchObject({ replaced: false });
  });

  it('leaves a post closed by an authorised person closed when somebody leaves', async () => {
    const v = await post({ openings: '2' });
    const first = await hire(v.slug);
    const waiting = await applicant(v.slug);
    await expect(actOnVacancies(db, ctx(), [v.id], 'close')).rejects.toMatchObject({ code: 'note' });
    await actOnVacancies(db, ctx(), [v.id], 'close', 'The budget for the second seat was withdrawn.');
    await endEmployment(db, ctx(), first.employment.id, { exitReason: 'resigned' });
    expect(await reload(v.id)).toMatchObject({ status: 'closed', closedManually: true, closedReason: 'The budget for the second seat was withdrawn.' });
    // A closed post makes no new offer.
    await expect(offer(waiting.id)).rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/not recruiting/) });
  });

  it('never shrinks below the seats joined or reserved, and always records why', async () => {
    const v = await post({ openings: '3' });
    await offer((await applicant(v.slug)).id);
    await offer((await applicant(v.slug)).id);
    await expect(resizeVacancy(db, ctx(), v.id, '1', 'Fewer seats funded.')).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/at least 2 seats/) });
    await expect(resizeVacancy(db, ctx(), v.id, '2', '')).rejects.toMatchObject({ code: 'note' });
    expect(await resizeVacancy(db, ctx(), v.id, '2', 'Fewer seats funded.')).toMatchObject({ total: 2, reserved: 2, available: 0 });
    expect((await reload(v.id)).openings).toBe(2);
  });

  it('reopens a filled post only once it has a seat to fill, and makes no offer on it before then', async () => {
    const v = await post({ openings: '1' });
    const late = await applicant(v.slug);
    await hire(v.slug);
    expect((await reload(v.id)).status).toBe('filled');
    await expect(offer(late.id)).rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/Every seat on this post has joined/) });
    const r = await actOnVacancies(db, ctx(), [v.id], 'reopen', 'More work this term.');
    expect(r.moved).toBe(0);
    expect(r.blocked[0].needs[0]).toMatch(/Every seat has joined/);
    // Adding a seat reopens a post that filled by itself, back on the careers page.
    await resizeVacancy(db, ctx(), v.id, '2', 'A second seat is funded.');
    expect(await reload(v.id)).toMatchObject({ status: 'open', published: true });
    await offer(late.id);
  });

  it('counts seats across the live posts for the overview', async () => {
    const a = await post({ openings: '3' });
    await post({ openings: '2', state: 'Bihar' });
    await hire(a.slug);
    await offer((await applicant(a.slug)).id);
    expect(await seatTotals(db, hr)).toEqual({ total: 5, joined: 1, reserved: 1, available: 3, toFill: 4 });
  });
});

describe('offers that can no longer be answered', () => {
  it('fills the post when HR records the start, and the desk\'s "joined" afterwards finds it done', async () => {
    const v = await post({ openings: '1' });
    const a = await applicant(v.slug);
    const o = await offer(a.id);
    const { employment } = await acceptOffer(db, ctx(), o.id);
    await activateEmployment(db, ctx(), employment.id);
    expect(await reload(v.id)).toMatchObject({ status: 'filled', published: false, closedManually: false });
    expect(await markJoined(db, ctx(), o.id)).toEqual({ already: true });
    expect((await reload(v.id)).status).toBe('filled');
  });

  it('reads the seats again when a start was recorded before the desk could see it', async () => {
    const v = await post({ openings: '1' });
    const a = await applicant(v.slug);
    const o = await offer(a.id);
    const { employment } = await acceptOffer(db, ctx(), o.id);
    // As an employment activated before this release: active, and the post still open.
    await db.update(w.employments).set({ status: 'active' }).where(eq(w.employments.id, employment.id));
    expect((await reload(v.id)).status).toBe('open');
    expect(await markJoined(db, ctx(), o.id)).toEqual({ already: true });
    expect((await reload(v.id)).status).toBe('filled');
  });

  it('withdraws a waiting offer when the candidate is not taken forward, and frees its seat', async () => {
    const v = await post({ openings: '1' });
    const a = await applicant(v.slug);
    const o = await offer(a.id);
    await moveApplication(db, ctx(), { applicationId: a.id, status: 'rejected', note: 'Did not come to the final interview.' });
    const [gone] = await db.select().from(w.jobOffers).where(eq(w.jobOffers.id, o.id));
    expect(gone).toMatchObject({ status: 'withdrawn', releaseReason: 'The candidate was not taken forward.' });
    expect(gone.releasedAt).not.toBeNull();
    await expect(acceptOffer(db, ctx(), o.id)).rejects.toMatchObject({ code: 'bad_state' });
    expect((await seatPanel(db, hr, v.id)).seats).toMatchObject({ reserved: 0, available: 1 });
    expect((await offer((await applicant(v.slug)).id)).status).toBe('issued');
  });

  it('withdraws the offer of an applicant who withdraws, and of one moved back a stage', async () => {
    const v = await post({ openings: '2' });
    const mine = await applicant(v.slug, { applicantUserId: 40 });
    const o = await offer(mine.id);
    await withdrawApplication(db, mine.reference, { userId: 40 });
    expect((await db.select().from(w.jobOffers).where(eq(w.jobOffers.id, o.id)))[0]).toMatchObject({ status: 'withdrawn', releaseReason: 'The applicant withdrew.' });

    const back = await applicant(v.slug);
    const o2 = await offer(back.id);
    await moveStage(db, ctx(), back.id, 'final', 'The references are not in yet.');
    expect((await db.select().from(w.jobOffers).where(eq(w.jobOffers.id, o2.id)))[0]).toMatchObject({ status: 'withdrawn' });
    expect((await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, back.id)))[0]).toMatchObject({ status: 'interviewing', stage: 'final' });
    // Back in selection, they can be offered again.
    expect((await offer(back.id)).status).toBe('issued');
  });

  it('refuses to accept an offer whose application closed before this release withdrew it', async () => {
    const v = await post();
    const a = await applicant(v.slug);
    const o = await offer(a.id);
    await db.update(w.jobApplications).set({ status: 'withdrawn' }).where(eq(w.jobApplications.id, a.id));
    await expect(acceptOffer(db, ctx(), o.id)).rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/'withdrawn'/) });
    expect(await db.select().from(w.employments)).toHaveLength(0);
  });

  it('makes one offer per candidate: a second press is told about the first, and nobody waits for a seat they hold', async () => {
    const v = await post({ openings: '1' });
    const a = await applicant(v.slug);
    const o = await offer(a.id);
    await expect(offer(a.id)).rejects.toMatchObject({ code: 'bad_state', message: new RegExp(o.reference) });
    // Two presses at once, on the last seat and with seats to spare.
    for (const seats of ['1', '3']) {
      const p = await post({ openings: seats, state: seats === '1' ? 'Bihar' : 'Kerala' });
      const c = await applicant(p.slug);
      const both = await Promise.allSettled([offer(c.id), offer(c.id)]);
      expect(both.filter((r) => r.status === 'fulfilled'), seats).toHaveLength(1);
      expect((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason, seats).toMatchObject({ code: 'bad_state' });
      const [row] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, c.id));
      expect(row, seats).toMatchObject({ status: 'offered', waitlistedAt: null });
    }
  });

  it('lets one offer only fill a leaver\'s seat', async () => {
    const v = await post({ openings: '2' });
    const left = await hire(v.slug);
    await endEmployment(db, ctx(), left.employment.id, { exitReason: 'resigned' });
    const first = await offer((await applicant(v.slug)).id, { replacementForEmploymentId: left.employment.id });
    await expect(offer((await applicant(v.slug)).id, { replacementForEmploymentId: left.employment.id }))
      .rejects.toMatchObject({ code: 'bad_input', message: new RegExp(`${first.reference} already fills`) });
  });

  it('never lets the headcount drop below the seats taken, even past the desk\'s own count', async () => {
    const v = await post({ openings: '3' });
    await offer((await applicant(v.slug)).id);
    await offer((await applicant(v.slug)).id);
    // As if an offer was made between the desk's count and its update.
    await expect(db.update(w.vacancies).set({ openings: 1 }).where(eq(w.vacancies.id, v.id))).rejects.toThrow();
    expect((await reload(v.id)).openings).toBe(3);
    await db.update(w.vacancies).set({ openings: 2 }).where(eq(w.vacancies.id, v.id));
    expect((await reload(v.id)).openings).toBe(2);
  });
});

// ─── Distribution: pause and hold ───────────────────────────────────────────

describe('pausing and holding', () => {
  it('takes a paused post off every public list at once, and back when it resumes', async () => {
    const v = await post();
    const before = await applicant(v.slug);
    await expect(pauseVacancy(db, ctx(), v.id, ' ')).rejects.toMatchObject({ code: 'note' });
    await pauseVacancy(db, ctx(), v.id, 'Waiting for the new term.');
    expect(await careerVacancy(db, v.slug)).toBeNull();
    expect((await careersSearch(db)).total).toBe(0);
    expect(await careerSlugs(db)).not.toContain(v.slug);
    await expect(applicant(v.slug)).rejects.toMatchObject({ code: 'vacancy_paused' });
    // The people who applied keep their place: selection goes on.
    await offer(before.id);
    await resumeVacancy(db, ctx(), v.id);
    expect(await careerVacancy(db, v.slug)).not.toBeNull();
    expect(await careerSlugs(db)).toContain(v.slug);
    expect(await distributionStates(v.id)).toEqual(['paused', 'resumed']);
  });

  it('holds a post until its terms comply, and makes no offer on them meanwhile', async () => {
    const v = await post();
    const a = await applicant(v.slug);
    await holdVacancy(db, ctx(), v.id, 'The experience asked is below the floor.');
    expect(await careerVacancy(db, v.slug)).toBeNull();
    await expect(offer(a.id)).rejects.toMatchObject({ code: 'bad_state', message: expect.stringMatching(/compliance hold/) });
    // An older post asking for one year at a level that needs two.
    await db.update(w.vacancies).set({ minExperienceYears: 1 }).where(eq(w.vacancies.id, v.id));
    await expect(releaseHold(db, ctx(), v.id)).rejects.toMatchObject({ code: 'not_ready', message: expect.stringMatching(/at least 24 months/) });
    await db.update(w.vacancies).set({ minExperienceYears: 2 }).where(eq(w.vacancies.id, v.id));
    await releaseHold(db, ctx(), v.id);
    expect(await careerVacancy(db, v.slug)).not.toBeNull();
    expect(await distributionStates(v.id)).toEqual(['held', 'released']);
  });

  it('lists what live posts still lack, and how many are paused or held', async () => {
    const a = await post();
    await post({ state: 'Bihar' });
    await db.update(w.vacancies).set({ acceptanceCriteria: null }).where(eq(w.vacancies.id, a.id));
    await pauseVacancy(db, ctx(), a.id, 'Waiting for the new term.');
    expect(await liveGaps(db, hr)).toMatchObject({ live: 2, noCriteria: 1, noSupervisor: 0, paused: 1, held: 0, unconfirmed: 0 });
  });
});

// ─── Unpaid internships ─────────────────────────────────────────────────────

describe('unpaid internships', () => {
  it('says unpaid wherever pay is shown, and gives the job feeds no figure', async () => {
    const v = await internship();
    expect(v).toMatchObject({ payKind: 'unpaid', durationMinMonths: 3, durationMaxMonths: 6, hoursPerWeek: 40, experience: 'No experience needed.' });
    const row = (await careersSearch(db)).rows.find((r: any) => r.slug === v.slug);
    expect(row).toMatchObject({ salary: 'Unpaid', length: '3 to 6 months', hoursPerWeek: 40 });
    expect((await careersSearch(db, { pay: 'unpaid' })).total).toBe(1);
    expect((await careersSearch(db, { pay: 'paid' })).total).toBe(0);
    expect((await careersSearch(db)).unpaid).toBe(1);
    expect((await careerVacancy(db, v.slug))!.schemaPay).toBeNull();
  });

  it('takes an application only with unpaid understood and the weekly hours proposed, and keeps both', async () => {
    const v = await internship();
    await expect(applicant(v.slug)).rejects.toMatchObject({ code: 'bad_input', message: expect.stringMatching(/this internship is unpaid/) });
    const ack = { unpaid: acknowledgement('unpaid', new Date('2026-12-25T09:00:00Z')) };
    await expect(applicant(v.slug, { acknowledgements: ack })).rejects.toMatchObject({ code: 'bad_input', message: expect.stringMatching(/when in the week/) });
    const a = await applicant(v.slug, { acknowledgements: ack, proposedSchedule: 'Weekdays, 10:00 to 18:00.' });
    expect(a.termsSnapshot).toMatchObject({
      level: 'internship', payKind: 'unpaid', hoursPerWeek: 40, durationMinMonths: 3, durationMaxMonths: 6,
      acknowledgements: { unpaid: 'unpaid-2026-12-25 at 2026-12-25T09:00:00.000Z' }, proposedSchedule: 'Weekdays, 10:00 to 18:00.',
    });
  });

  it('asks no karate grade of an internship, whatever its title names', async () => {
    const v = await internship({ title: 'Instructor Training Coordination Intern' });
    expect(v.requiredGrade).toBeNull();
    expect((await careerVacancy(db, v.slug))!.requiredGrade).toBeNull();
    const ack = { unpaid: acknowledgement('unpaid') };
    const a = await applicant(v.slug, { acknowledgements: ack, proposedSchedule: 'Weekdays, 10:00 to 18:00.' });
    expect(a.status).toBe('received');
  });

  it('keeps a post paid once people applied on paid terms', async () => {
    const v = await internship({ pay_kind: 'Paid', salary_min: '10000', salary_period: 'month' });
    expect((await careerVacancy(db, v.slug))!.salary).toMatch(/10,000/);
    await applicant(v.slug, { proposedSchedule: 'Weekday mornings.' });
    await expect(setPostTerms(db, ctx(), v.id, { pay_kind: 'unpaid' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/stays paid/) });
  });

  it('refuses at entry what the policy forbids', () => {
    const desk = [{ id: 1, code: 'FINANCE', name: 'Finance and accounts', active: true }];
    const errs = (over: Record<string, string>) => validateFields(fields(over), desk as any).errors.join(' ');
    expect(errs({ pay_kind: 'Unpaid', salary_min: '', salary_max: '', salary_period: '' })).toMatch(/Only an internship or a volunteer post can be unpaid/);
    expect(validateFields(internFields({ country: 'Nepal', state: '' }), desk as any).errors.join(' ')).toMatch(/unpaid internship outside India/);
    expect(validateFields(internFields({ description: 'An application fee of 500 applies.' }), desk as any).errors.join(' ')).toMatch(/fee, charge or deposit/);
    expect(validateFields(internFields({ description: 'A guaranteed job at the end.' }), desk as any).errors.join(' ')).toMatch(/never guarantees employment/);
    expect(validateFields(internFields({ experience: 'One year in accounts.' }), desk as any).errors.join(' ')).toMatch(/cannot ask for experience/);
    expect(validateFields(internFields({ hours_per_week: '30' }), desk as any).errors.join(' ')).toMatch(/exactly 40 hours/);
    expect(validateFields(internFields({ duration_months: '2' }), desk as any).errors.join(' ')).toMatch(/3 to 6 months/);
    expect(errs({ level: 'Assistant', min_experience: '1' })).toMatch(/Assistant post has no experience minimum/);
    expect(errs({ level: 'Associate', min_experience: '1' })).toMatch(/at least 2 years \(24 months\)/);
    expect(validateFields(fields({ level: 'Associate' }), desk as any).fields!.minExperienceYears).toBe(2);
    expect(validateFields(fields({ level: 'Assistant', experience: 'None required' }), desk as any).fields!.minExperienceYears).toBeNull();
  });
});

// ─── The 8-seat listings and the older posts (H-1) ──────────────────────────

describe('merging older internship posts into their listing', () => {
  async function asListing(id: number, code: string) {
    await db.update(w.vacancies).set({ policyListing: true, specialisationCode: code }).where(eq(w.vacancies.id, id));
  }

  it('closes the older posts nobody applied to into the listing, keeps the rest, and can reopen them', async () => {
    const empty = await internship({ title: 'Finance Intern', state: 'Kerala', pay_kind: 'Paid', salary_min: '8000', salary_period: 'month' });
    const applied = await internship({ title: 'Finance Intern', state: 'Bihar', pay_kind: 'Paid', salary_min: '8000', salary_period: 'month' });
    const draft = await createCatalogueVacancy(db, ctx(), internFields({ title: 'Finance Intern', state: 'Punjab' }));
    for (const v of [empty, applied, draft]) await db.update(w.vacancies).set({ specialisationCode: 'FINANCE.receivables' }).where(eq(w.vacancies.id, v.id));
    await applicant(applied.slug, { proposedSchedule: 'Weekday mornings.' });

    const listing = await createCatalogueVacancy(db, ctx(), internFields());
    await asListing(listing.id, 'FINANCE.receivables');
    await publishReady(db, ctx(), [listing.id]);

    expect(await reload(empty.id)).toMatchObject({ status: 'closed', published: false, closedManually: true, mergedIntoVacancyId: listing.id });
    expect((await reload(empty.id)).closedReason).toMatch(new RegExp(`^Merged into ${listing.reference}, the FINANCE.receivables internship listing of 8 seats`));
    expect(await reload(draft.id)).toMatchObject({ status: 'closed', mergedIntoVacancyId: listing.id });
    // People applied on paid terms: it stays open and paid.
    expect(await reload(applied.id)).toMatchObject({ status: 'open', published: true, payKind: 'paid', mergedIntoVacancyId: null });
    // Only the post that was on the careers page is announced as gone.
    expect(await distributionStates(empty.id)).toEqual(['closed']);
    expect(await distributionStates(draft.id)).toEqual([]);

    await expect(actOnVacancies(db, ctx(), [empty.id], 'reopen')).rejects.toMatchObject({ code: 'note' });
    expect(await actOnVacancies(db, ctx(), [empty.id], 'reopen', 'The listing has no supervisor yet.')).toMatchObject({ moved: 1 });
    expect(await reload(empty.id)).toMatchObject({ status: 'open', published: false, mergedIntoVacancyId: null, closedManually: false });
  });

  it('allows one live listing per specialisation', async () => {
    const one = await createCatalogueVacancy(db, ctx(), internFields());
    const two = await createCatalogueVacancy(db, ctx(), internFields({ state: 'Bihar' }));
    await asListing(one.id, 'FINANCE.receivables');
    await expect(asListing(two.id, 'FINANCE.receivables')).rejects.toThrow();
    // Once the first has ended, a second can be made; the first then cannot be reopened beside it.
    await actOnVacancies(db, ctx(), [one.id], 'cancel', 'Replaced by a listing in Bihar.');
    await asListing(two.id, 'FINANCE.receivables');
    await db.update(w.vacancies).set({ status: 'closed' }).where(eq(w.vacancies.id, one.id));
    const r = await actOnVacancies(db, ctx(), [one.id], 'reopen', 'Try to bring it back.');
    expect(r).toMatchObject({ moved: 0, blocked: [expect.objectContaining({ id: one.id, code: 'listing' })] });
  });

  it('reopens one of two closed listings of a specialisation chosen together: the newest', async () => {
    const one = await createCatalogueVacancy(db, ctx(), internFields());
    const two = await createCatalogueVacancy(db, ctx(), internFields({ state: 'Bihar' }));
    await asListing(one.id, 'FINANCE.receivables');
    await db.update(w.vacancies).set({ status: 'closed', closedManually: true }).where(eq(w.vacancies.id, one.id));
    await asListing(two.id, 'FINANCE.receivables');
    await db.update(w.vacancies).set({ status: 'closed', closedManually: true }).where(eq(w.vacancies.id, two.id));
    const r = await actOnVacancies(db, ctx(), [one.id, two.id], 'reopen', 'A new cohort.');
    expect(r).toMatchObject({ moved: 1, blocked: [expect.objectContaining({ id: one.id, code: 'listing' })] });
    expect((await reload(two.id)).status).toBe('open');
    expect((await reload(one.id)).status).toBe('closed');
  });
});
