// For tests about something other than the publication gate: complete a
// post's terms and confirm its four checks the way an approver does on the
// desk (src/db/hiring-lifecycle.ts), so the test can publish it.
//
// Since 25 December 2026 a post reaches the careers page only once its work,
// supervision, budget and compliance are confirmed (owner's specification,
// Hiring.md). Tests of the gate itself live in tests/hiring-lifecycle.test.ts
// and do not use this helper.

import { eq } from 'drizzle-orm';
import * as w from '../../src/db/workforce.schema';
import { setPostTerms, confirmReadiness, confirmedAspects } from '../../src/db/hiring-lifecycle';
import { approveSalary, actOnVacancies } from '../../src/db/recruitment';
import type { AuditContext } from '../../src/db/federation';
import type { Principal } from '../../src/lib/rbac';

/** The approver who completes and confirms posts in other tests. Not a user row: audit takes a label. */
export const GATE_KEEPER: Principal = {
  userId: null as any, label: 'test approver', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] as any,
};
const keeper = (): AuditContext => ({ principal: GATE_KEEPER, reason: null, authority: 'test' });

export interface ReadyOptions {
  /** Confirm the budget too (default). Leave it out to test a post whose pay is not yet approved. */
  budget?: boolean;
  /** The pay to enter when the post has none, in rupees a month. */
  monthlyPay?: number;
}

/** Complete what the gate reads and confirm every check that can be confirmed. */
export async function makeReady(db: any, vacancyId: number, opts: ReadyOptions = {}) {
  const budget = opts.budget !== false;
  const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, vacancyId));
  // The older createVacancy() (src/db/workforce.ts) takes no responsibilities; the gate reads them.
  if (!String(v.responsibilities ?? '').trim()) {
    await db.update(w.vacancies).set({ responsibilities: 'The work of the post, as its summary describes.' }).where(eq(w.vacancies.id, vacancyId));
  }
  const terms: Record<string, string> = {};
  if (!v.schedule && v.hoursPerWeek == null) terms.schedule = 'Monday to Friday, 09:30 to 17:30, India time.';
  if (!v.acceptanceCriteria) terms.acceptance_criteria = 'The work is reviewed every week against the responsibilities above.';
  if (!v.supervisorName && !v.supervisorUserId) terms.supervisor_name = 'Test Supervisor';
  if (v.level === 'internship' && !v.learningGoals) terms.learning_goals = 'Learn: the work.\nShow it: a piece of the work.';
  if (Object.keys(terms).length) await setPostTerms(db, keeper(), vacancyId, terms);
  // A post paid by milestone has its pay from its milestones (src/db/recruitment.ts setMilestones), never a monthly figure.
  if (budget && v.payKind !== 'unpaid' && v.salaryStatus !== 'approved' && (v.payKind !== 'milestone' || v.salaryMinMinor != null)) {
    if (v.payKind !== 'milestone' && v.salaryMinMinor == null && v.salaryMaxMinor == null) {
      await db.update(w.vacancies).set({
        salaryMinMinor: (opts.monthlyPay ?? 25_000) * 100, salaryCurrency: 'INR', salaryPeriod: 'month', salaryStatus: 'proposed',
      }).where(eq(w.vacancies.id, vacancyId));
    }
    // A test database holds no accepted market evidence, so the figure is held: approved with the reason, as an approver would.
    await approveSalary(db, keeper(), vacancyId, 'Test: no market evidence is held in a test database.');
  }
  const done = (await confirmedAspects(db, [vacancyId])).get(vacancyId) ?? new Set();
  for (const aspect of ['work', 'supervision', 'compliance', ...(budget ? ['budget'] : [])]) {
    if (!done.has(aspect as any)) await confirmReadiness(db, keeper(), vacancyId, aspect);
  }
}

/** Submit, approve, complete and publish, as a test that needs a live post wants. */
export async function publishReady(db: any, ctx: AuditContext, ids: number[], opts: ReadyOptions = {}) {
  await actOnVacancies(db, ctx, ids, 'submit');
  await actOnVacancies(db, ctx, ids, 'approve');
  for (const id of ids) await makeReady(db, id, opts);
  return actOnVacancies(db, ctx, ids, 'publish');
}
