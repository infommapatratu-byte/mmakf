// A post's life after approval: its seats, the four confirmations it needs
// before it is published, pausing, holds, closing and reopening, offers that
// lapse, the waitlist, and the merge of the older internship posts into their
// specialisation's 8-seat listing.
//
// Owner's specification of 25 December 2026 (Hiring.md) and decisions H-1 to
// H-4 (docs/hiring/CHECKLIST.md); the rules are in src/lib/hiring/policy.ts.
//
//   · A post recruits until its headcount JOINS, or until an authorised person
//     closes it with a reason. Time, the number of applications, a shortlist
//     or an offer never closes it.
//   · Seats: an issued offer that has not lapsed reserves one; an accepted
//     offer holds it until the employment ends. The database refuses an offer
//     when none is left (migration 0149's trigger), so two approvers pressing
//     at once cannot both have the last seat. A candidate selected when every
//     seat is taken goes on the waitlist.
//   · When everyone has joined, the post is filled automatically; when
//     somebody leaves and the post was filled automatically, it reopens. A
//     post an authorised person closed stays closed until one reopens it.
//   · A paused or held post takes no applications and leaves the careers
//     page, the sitemap and the job feeds at once; its applicants keep their
//     place.
//
// Nothing here runs on a timer: a lapsed offer is released the next time
// anybody looks at the post or makes an offer on it.

import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import { departments } from './team.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere, canAnywhere, ForbiddenError, type Principal } from '@/lib/rbac';
import { publish } from '@/lib/domain-events';
import { raisedBy } from './pgerror';
import { milestonesOf, milestoneTotal, payTermsKept } from '@/lib/hiring/terms';
import {
  READINESS_ASPECTS, ASPECT_LABEL, INTERNSHIP, readiness, seatSummary, complianceProblems, isLevel,
  type Aspect, type PostTerms, type Seats,
} from '@/lib/hiring/policy';

type DB = any;

export class HiringError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HiringError';
    this.code = code;
  }
}
export const isHiringError = (e: unknown): e is HiringError => e instanceof HiringError;

const ENDED = ['withdrawn', 'closed', 'filled'] as const;
/** An employment whose holder has started and not left. */
const JOINED_STATUSES = ['active', 'on_leave', 'suspended', 'notice'];
const clean = (v: unknown, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanText = (v: unknown, max = 4000) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim().slice(0, max);
export const istToday = (now: Date = new Date()) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** How long an offer reserves its seat when the desk gives no date: 14 days. */
export const OFFER_DAYS = 14;
export const defaultOfferExpiry = (now: Date = new Date()) => addDays(istToday(now), OFFER_DAYS);

// ─── What a post says, as the rules read it ─────────────────────────────────

export function termsOf(v: any, departmentCode?: string | null): PostTerms {
  return {
    level: v.level, employmentType: v.employmentType, payKind: v.payKind, country: v.country, title: v.title,
    description: v.description, responsibilities: v.responsibilities, qualifications: v.qualifications,
    experience: v.experience, skills: v.skills, minExperienceYears: v.minExperienceYears,
    durationMinMonths: v.durationMinMonths, durationMaxMonths: v.durationMaxMonths, hoursPerWeek: v.hoursPerWeek,
    trainingHoursPerWeek: v.trainingHoursPerWeek, learningGoals: v.learningGoals, schedule: v.schedule,
    acceptanceCriteria: v.acceptanceCriteria, supervisorName: v.supervisorName, supervisorUserId: v.supervisorUserId,
    salaryStatus: v.salaryStatus, salaryMinMinor: v.salaryMinMinor, salaryMaxMinor: v.salaryMaxMinor, salaryPeriod: v.salaryPeriod,
    minAge: v.minAge, departmentCode: departmentCode ?? v.departmentCode ?? null,
    payComponents: v.payComponents,
  };
}

// ─── Seats ──────────────────────────────────────────────────────────────────

/** Joined and reserved seats for many posts in one read. */
export async function seatCounts(db: DB, vacancyIds: number[], now: Date = new Date()): Promise<Map<number, { joined: number; reserved: number }>> {
  const out = new Map<number, { joined: number; reserved: number }>();
  const ids = [...new Set(vacancyIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return out;
  const today = istToday(now);
  const rows: any[] = await db.select({
    vacancyId: w.jobOffers.vacancyId,
    joined: sql<number>`count(*) filter (where ${w.jobOffers.status} = 'accepted' and ${w.employments.status} in ('active', 'on_leave', 'suspended', 'notice'))::int`,
    reserved: sql<number>`count(*) filter (where (${w.jobOffers.status} = 'issued' and (${w.jobOffers.expiresOn} is null or ${w.jobOffers.expiresOn} >= ${today}))
      or (${w.jobOffers.status} = 'accepted' and (${w.employments.id} is null or ${w.employments.status} in ('offered', 'onboarding'))))::int`,
  }).from(w.jobOffers).leftJoin(w.employments, eq(w.employments.id, w.jobOffers.employmentId))
    .where(inArray(w.jobOffers.vacancyId, ids)).groupBy(w.jobOffers.vacancyId);
  for (const r of rows) out.set(Number(r.vacancyId), { joined: Number(r.joined), reserved: Number(r.reserved) });
  return out;
}

export async function seatsOf(db: DB, vacancy: { id: number; openings: number }, now: Date = new Date()): Promise<Seats> {
  const c = (await seatCounts(db, [vacancy.id], now)).get(vacancy.id) ?? { joined: 0, reserved: 0 };
  return seatSummary(vacancy.openings, c.joined, c.reserved);
}

// ─── The four confirmations ─────────────────────────────────────────────────

/** The aspects confirmed now, for many posts: the latest row per aspect decides. */
export async function confirmedAspects(db: DB, vacancyIds: number[]): Promise<Map<number, Set<Aspect>>> {
  const out = new Map<number, Set<Aspect>>();
  const ids = [...new Set(vacancyIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return out;
  const rows: any[] = await db.selectDistinctOn([w.vacancyReadiness.vacancyId, w.vacancyReadiness.aspect], {
    vacancyId: w.vacancyReadiness.vacancyId, aspect: w.vacancyReadiness.aspect, state: w.vacancyReadiness.state,
  }).from(w.vacancyReadiness).where(inArray(w.vacancyReadiness.vacancyId, ids))
    .orderBy(w.vacancyReadiness.vacancyId, w.vacancyReadiness.aspect, desc(w.vacancyReadiness.id));
  for (const r of rows) {
    if (r.state !== 'confirmed') continue;
    if (!out.has(r.vacancyId)) out.set(r.vacancyId, new Set());
    out.get(r.vacancyId)!.add(r.aspect);
  }
  return out;
}

async function loadPost(db: DB, vacancyId: number) {
  const [r] = await db.select({ v: w.vacancies, departmentCode: departments.code, departmentName: departments.name })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(eq(w.vacancies.id, vacancyId)).limit(1);
  if (!r) throw new HiringError('not_found', 'No such vacancy.');
  return { ...r.v, departmentCode: r.departmentCode, departmentName: r.departmentName };
}

/** Whether each post may be published, and if not, everything it still needs. */
export async function publicationCheck(db: DB, vacancyIds: number[]): Promise<Map<number, { ready: boolean; needs: string[] }>> {
  const out = new Map<number, { ready: boolean; needs: string[] }>();
  const ids = [...new Set(vacancyIds)];
  if (!ids.length) return out;
  const rows: any[] = await db.select({ v: w.vacancies, departmentCode: departments.code })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(inArray(w.vacancies.id, ids));
  const done = await confirmedAspects(db, ids);
  for (const r of rows) {
    const check = readiness(termsOf(r.v, r.departmentCode), done.get(r.v.id) ?? []);
    out.set(r.v.id, { ready: check.ready, needs: check.needs });
  }
  return out;
}

/** The checklist for one post, with who confirmed what. */
export async function readinessFor(db: DB, principal: Principal, vacancyId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  const v = await loadPost(db, vacancyId);
  const done = (await confirmedAspects(db, [vacancyId])).get(vacancyId) ?? new Set<Aspect>();
  const check = readiness(termsOf(v), done);
  const history: any[] = await db.select().from(w.vacancyReadiness)
    .where(eq(w.vacancyReadiness.vacancyId, vacancyId)).orderBy(desc(w.vacancyReadiness.id)).limit(40);
  const latest = new Map<string, any>();
  for (const h of history) if (!latest.has(h.aspect)) latest.set(h.aspect, h);
  return {
    ...check,
    aspects: check.aspects.map((a) => ({ ...a, by: latest.get(a.aspect)?.state === 'confirmed' ? latest.get(a.aspect).actorLabel : null, at: latest.get(a.aspect)?.state === 'confirmed' ? latest.get(a.aspect).createdAt : null })),
    history,
    compliance: complianceProblems(termsOf(v)),
  };
}

/** What an aspect needs before anyone may confirm it (its own "confirm it" line aside). */
function blockersOf(v: any, aspect: Aspect): string[] {
  const check = readiness(termsOf(v), READINESS_ASPECTS);
  return check.aspects.find((a) => a.aspect === aspect)?.needs ?? [];
}

/**
 * Confirm one aspect of a post. An approver attests it, so it takes
 * hiring:decide, and it is refused while the aspect's facts are missing: a
 * supervisor cannot be confirmed before one is named.
 */
export async function confirmReadiness(db: DB, ctx: AuditContext, vacancyId: number, aspect: string, note?: string | null) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  if (!(READINESS_ASPECTS as readonly string[]).includes(aspect)) throw new HiringError('aspect', 'Unknown check.');
  const v = await loadPost(db, vacancyId);
  if ((ENDED as readonly string[]).includes(v.status)) throw new HiringError('ended', 'This post has ended.');
  const missing = blockersOf(v, aspect as Aspect);
  if (missing.length) throw new HiringError('not_ready', `${ASPECT_LABEL[aspect as Aspect]} cannot be confirmed yet: ${missing.join(' ')}`);
  await db.insert(w.vacancyReadiness).values({
    vacancyId, aspect, state: 'confirmed', note: clean(note) || null,
    actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
  });
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'approve', newValue: { confirmed: aspect, reference: v.reference } });
}

export async function withdrawReadiness(db: DB, ctx: AuditContext, vacancyId: number, aspect: string, note: string) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  if (!(READINESS_ASPECTS as readonly string[]).includes(aspect)) throw new HiringError('aspect', 'Unknown check.');
  const why = clean(note);
  if (!why) throw new HiringError('note', 'Say why the confirmation is withdrawn.');
  const v = await loadPost(db, vacancyId);
  await db.insert(w.vacancyReadiness).values({
    vacancyId, aspect, state: 'withdrawn', note: why, actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
  });
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { withdrawn: aspect, reference: v.reference } });
}

/** Confirm several aspects on several posts at once; each is checked as if alone. */
export async function confirmInBulk(db: DB, ctx: AuditContext, vacancyIds: number[], aspects: string[]) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const want = READINESS_ASPECTS.filter((a) => aspects.includes(a));
  if (!want.length) throw new HiringError('aspect', 'Tick at least one check to confirm.');
  const ids = [...new Set(vacancyIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
  let confirmed = 0;
  const refused: string[] = [];
  for (const id of ids) {
    for (const a of want) {
      try { await confirmReadiness(db, ctx, id, a); confirmed++; } catch (err: any) {
        if (isHiringError(err)) refused.push(`#${id}: ${err.message}`); else throw err;
      }
    }
  }
  return { confirmed, refused };
}

// ─── The terms the gate reads ───────────────────────────────────────────────

/**
 * Which confirmations a change to each field undoes. The compliance check
 * reads the schedule and learning goals (a fee or a job promise can hide in
 * them), the hours and length (an internship's terms) and the pay kind.
 */
const FIELD_ASPECTS: Record<string, Aspect[]> = {
  schedule: ['work', 'compliance'], acceptanceCriteria: ['work'], learningGoals: ['work', 'compliance'],
  hoursPerWeek: ['work', 'compliance'], trainingHoursPerWeek: ['work', 'compliance'],
  supervisorName: ['supervision'], payKind: ['budget', 'compliance'],
  durationMinMonths: ['compliance'], durationMaxMonths: ['compliance'],
};

/**
 * Set the details the publication gate reads: the weekly schedule, how good
 * work is judged, the learning goals, the supervisor, the length and hours,
 * whether it is paid, and the cohort. Any state but ended: a post that was
 * live before the gate (H-2) is completed here without leaving the careers
 * page. A change undoes the confirmation it touches.
 */
export async function setPostTerms(db: DB, ctx: AuditContext, vacancyId: number, raw: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  // Locked, as the pay's parts, rules and milestones are when they change
  // (src/db/recruitment.ts lockedPost): how the post is paid and what its pay
  // holds are read and written together. loadPost's join cannot take the lock.
  return db.transaction(async (tx: DB) => {
    await tx.select({ id: w.vacancies.id }).from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).for('update');
    return postTerms(tx, ctx, vacancyId, raw);
  });
}

async function postTerms(db: DB, ctx: AuditContext, vacancyId: number, raw: Record<string, unknown>) {
  const v = await loadPost(db, vacancyId);
  if ((ENDED as readonly string[]).includes(v.status)) throw new HiringError('ended', 'This post has ended; reopen it first.');
  const errors: string[] = [];
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k);
  const int = (k: string, label: string, lo: number, hi: number): number | null => {
    const t = clean(raw[k], 10);
    if (!t) return null;
    if (!/^\d+$/.test(t) || Number(t) < lo || Number(t) > hi) { errors.push(`${label} must be a whole number from ${lo} to ${hi}.`); return null; }
    return Number(t);
  };
  const next: Record<string, unknown> = {};
  if (has('schedule')) next.schedule = cleanText(raw.schedule, 1000) || null;
  if (has('acceptance_criteria')) next.acceptanceCriteria = cleanText(raw.acceptance_criteria, 2000) || null;
  if (has('learning_goals')) next.learningGoals = cleanText(raw.learning_goals, 3000) || null;
  if (has('supervisor_name')) next.supervisorName = clean(raw.supervisor_name, 160) || null;
  if (has('cohort_label')) next.cohortLabel = clean(raw.cohort_label, 80) || null;
  if (has('cohort_starts_on')) {
    const d = clean(raw.cohort_starts_on, 10);
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) errors.push('The cohort start must be a date.');
    next.cohortStartsOn = d || null;
  }
  if (has('hours_per_week')) next.hoursPerWeek = int('hours_per_week', 'Hours a week', 1, 60);
  if (has('training_hours_per_week')) next.trainingHoursPerWeek = int('training_hours_per_week', 'Training hours a week', 0, 59);
  if (has('duration_min_months')) next.durationMinMonths = int('duration_min_months', 'The shortest length', 1, 60);
  if (has('duration_max_months')) next.durationMaxMonths = int('duration_max_months', 'The longest length', 1, 60);
  if (has('pay_kind')) {
    const k = clean(raw.pay_kind, 20).toLowerCase();
    if (!['paid', 'unpaid', 'milestone'].includes(k)) errors.push('Say whether the post is paid, unpaid or paid by milestone.');
    else next.payKind = k;
  }
  const after = { ...v, ...next };
  if (after.level === 'internship') {
    if (after.hoursPerWeek != null && after.hoursPerWeek !== INTERNSHIP.hoursPerWeek) errors.push(`An internship is exactly ${INTERNSHIP.hoursPerWeek} hours a week, training included.`);
    if (after.durationMinMonths != null && (after.durationMinMonths < INTERNSHIP.minMonths || after.durationMinMonths > INTERNSHIP.maxMonths)) errors.push(`An internship lasts ${INTERNSHIP.minMonths} to ${INTERNSHIP.maxMonths} months.`);
    if (after.durationMaxMonths != null && (after.durationMaxMonths < INTERNSHIP.minMonths || after.durationMaxMonths > INTERNSHIP.maxMonths)) errors.push(`An internship lasts ${INTERNSHIP.minMonths} to ${INTERNSHIP.maxMonths} months.`);
  }
  if (after.durationMinMonths != null && after.durationMaxMonths != null && after.durationMinMonths > after.durationMaxMonths) errors.push('The shortest length cannot be longer than the longest.');
  if (after.trainingHoursPerWeek != null && after.hoursPerWeek != null && after.trainingHoursPerWeek >= after.hoursPerWeek) errors.push('Training is part of the weekly hours, so it must be fewer than them.');
  if (next.payKind === 'unpaid' && after.level !== 'internship' && after.level !== 'volunteer') errors.push('Only an internship or a volunteer post can be unpaid.');
  if (next.payKind && next.payKind !== v.payKind) {
    const kept = payTermsKept(v, { payKind: next.payKind as string });
    if (kept) errors.push(kept);
  }
  if (next.payKind === 'unpaid' && v.payKind !== 'unpaid') {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(w.jobApplications).where(eq(w.jobApplications.vacancyId, vacancyId));
    if (Number(n) > 0) errors.push('People have applied to this post on paid terms, so it stays paid. Make a new unpaid listing instead.');
  }
  // An edit never brings in a breach of the rules. A problem the post already
  // had (one live before the gate, being completed) stays listed; a new one —
  // a fee or a job promise in the schedule, say — is refused.
  if (!errors.length) {
    const had = new Set(complianceProblems(termsOf(v)).map((p) => p.code));
    for (const p of complianceProblems(termsOf(after))) if (!had.has(p.code)) errors.push(p.text);
  }
  if (errors.length) throw new HiringError('invalid', errors.join(' '));
  const changed = Object.keys(next).filter((k) => String((v as any)[k] ?? '') !== String(next[k] ?? ''));
  if (!changed.length) return { changed: [] as string[] };
  // How a post is paid is part of its pay, and an approval is of the pay as it
  // was paid then: changing it undoes the approval. A post paid by milestone is
  // paid their total, for the engagement, and has no figure until they are set
  // out (as src/db/recruitment.ts setMilestones keeps it); an unpaid post has no
  // pay at all.
  const kindChanged = changed.includes('payKind');
  const unapproved = { salaryStatus: 'proposed', salaryApprovedByUserId: null, salaryApprovedAt: null, salaryApprovalReason: null, salaryReviewBy: null };
  const hadFigure = v.salaryMinMinor != null || v.salaryMaxMinor != null;
  const total = kindChanged && next.payKind === 'milestone' ? milestoneTotal(milestonesOf(v.payComponents)) : 0;
  let pay: Record<string, unknown> | null = null;
  if (kindChanged && (next.payKind === 'unpaid' || (next.payKind === 'milestone' && !total))) {
    if (hadFigure || v.salaryStatus !== 'to_be_confirmed') pay = { salaryMinMinor: null, salaryMaxMinor: null, ...unapproved, salaryStatus: 'to_be_confirmed' };
  } else if (total && (Number(v.salaryMinMinor ?? -1) !== total || Number(v.salaryMaxMinor ?? -1) !== total || v.salaryPeriod !== 'engagement')) {
    pay = { salaryMinMinor: total, salaryMaxMinor: total, salaryPeriod: 'engagement', ...unapproved };
  } else if (kindChanged && v.salaryStatus === 'approved') {
    pay = { ...unapproved };
  }
  const payUndone = pay != null && v.salaryStatus === 'approved';
  // A confirmation is of what the post said when it was given.
  const touched = [...new Set(changed.flatMap((k) => FIELD_ASPECTS[k] ?? []))];
  const done = (await confirmedAspects(db, [vacancyId])).get(vacancyId) ?? new Set();
  const undo = touched.filter((a) => done.has(a));
  // Terms an approver confirmed on a live post are changed by an approver.
  if ((undo.length || payUndone) && v.published && v.status === 'open' && !canAnywhere(ctx.principal, 'hiring:decide')) {
    throw new HiringError('approver', 'This post is live with these terms confirmed, so they are changed by someone who can confirm them again, such as an HR officer.');
  }
  await db.update(w.vacancies).set({ ...next, ...(pay ?? {}), updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  if (undo.length) {
    await db.insert(w.vacancyReadiness).values(undo.map((aspect) => ({
      vacancyId, aspect, state: 'withdrawn', note: `The post's ${changed.join(', ')} changed: confirm again.`,
      actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
    })));
  }
  await writeAudit(db, ctx, {
    entityType: 'vacancy', entityId: vacancyId, action: 'update',
    oldValue: {
      ...Object.fromEntries(changed.map((k) => [k, (v as any)[k] ?? null])),
      ...(pay ? { salary: { minMinor: v.salaryMinMinor ?? null, maxMinor: v.salaryMaxMinor ?? null, period: v.salaryPeriod ?? null, status: v.salaryStatus } } : {}),
    },
    newValue: {
      ...Object.fromEntries(changed.map((k) => [k, next[k] ?? null])), reference: v.reference, confirmationsUndone: undo,
      ...(pay ? { payFromMilestones: total || null, salaryReset: payUndone, salaryCleared: hadFigure && pay.salaryMinMinor === null } : {}),
    },
  });
  return { changed, undone: undo };
}

/** Name the supervisor of a department's internship listings that have none, in one press. */
export async function nameListingSupervisor(db: DB, ctx: AuditContext, departmentCode: string, name: string) {
  assertCanAnywhere(ctx.principal, 'hiring:write');
  const who = clean(name, 160);
  if (who.length < 3) throw new HiringError('invalid', 'Type the supervisor\'s full name.');
  const [dept] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, clean(departmentCode, 30).toUpperCase())).limit(1);
  if (!dept) throw new HiringError('not_found', 'No such department.');
  const rows: any[] = await db.update(w.vacancies).set({ supervisorName: who, updatedAt: new Date() })
    .where(and(eq(w.vacancies.departmentId, dept.id), eq(w.vacancies.policyListing, true), isNull(w.vacancies.supervisorName),
      notInArray(w.vacancies.status, [...ENDED] as any)))
    .returning({ id: w.vacancies.id, reference: w.vacancies.reference });
  for (const r of rows) {
    await writeAudit(db, ctx, { entityType: 'vacancy', entityId: r.id, action: 'update', newValue: { supervisorName: who, reference: r.reference } });
  }
  return { named: rows.length };
}

// ─── Distribution: pause, hold, close, reopen ───────────────────────────────

async function distributionEvent(db: DB, ctx: AuditContext, v: { id: number; reference: string }, state: string) {
  await publish(db, {
    eventType: 'VACANCY_DISTRIBUTION_CHANGED', entityType: 'vacancy', entityId: v.id,
    payload: { reference: v.reference, state },
    actor: { userId: ctx.principal.userId, label: ctx.principal.label },
  });
}

function needReason(reason: unknown, what: string): string {
  const r = clean(reason);
  if (!r) throw new HiringError('note', `Say why the post is ${what}: it is recorded with the change.`);
  return r;
}

export async function pauseVacancy(db: DB, ctx: AuditContext, vacancyId: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const why = needReason(reason, 'paused');
  const v = await loadPost(db, vacancyId);
  if (v.status !== 'open') throw new HiringError('stage', 'Only an approved post can be paused.');
  if (v.pausedAt) return;
  await db.update(w.vacancies).set({ pausedAt: new Date(), pauseReason: why, updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { paused: true, reference: v.reference } });
  if (v.published) await distributionEvent(db, ctx, v, 'paused');
}

export async function resumeVacancy(db: DB, ctx: AuditContext, vacancyId: number) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const v = await loadPost(db, vacancyId);
  if (!v.pausedAt) return;
  await db.update(w.vacancies).set({ pausedAt: null, pauseReason: null, updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { paused: false, reference: v.reference } });
  if (v.published) await distributionEvent(db, ctx, v, 'resumed');
}

/** A compliance hold: off distribution and taking no applications until its terms are revised. */
export async function holdVacancy(db: DB, ctx: AuditContext, vacancyId: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const why = needReason(reason, 'held');
  const v = await loadPost(db, vacancyId);
  if ((ENDED as readonly string[]).includes(v.status)) throw new HiringError('ended', 'This post has ended.');
  await db.update(w.vacancies).set({ holdReason: why, heldAt: new Date(), updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { held: true, reference: v.reference } });
  if (v.published) await distributionEvent(db, ctx, v, 'held');
}

export async function releaseHold(db: DB, ctx: AuditContext, vacancyId: number) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const v = await loadPost(db, vacancyId);
  if (!v.holdReason) return;
  const problems = complianceProblems(termsOf(v));
  if (problems.length) throw new HiringError('not_ready', `The hold stays until the terms comply: ${problems.map((p) => p.text).join(' ')}`);
  await db.update(w.vacancies).set({ holdReason: null, heldAt: null, updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  await writeAudit(db, ctx, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { held: false, reference: v.reference } });
  if (v.published) await distributionEvent(db, ctx, v, 'released');
}

/** Change the headcount. Never below the seats already joined or reserved. */
export async function resizeVacancy(db: DB, ctx: AuditContext, vacancyId: number, openings: unknown, reason: string) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const why = needReason(reason, 'resized');
  const n = Number(clean(openings, 10).replace(/,/g, ''));
  if (!Number.isInteger(n) || n < 1 || n > 100_000) throw new HiringError('invalid', 'Seats must be a whole number from 1 to 100,000.');
  const v = await loadPost(db, vacancyId);
  // A closed or filled post can take more seats before it is reopened; a cancelled one cannot.
  if (v.status === 'withdrawn') throw new HiringError('ended', 'This post was cancelled.');
  const seats = await seatsOf(db, v);
  if (n < seats.joined + seats.reserved) {
    throw new HiringError('invalid', `${seats.joined} ${seats.joined === 1 ? 'person has' : 'people have'} joined and ${seats.reserved} ${seats.reserved === 1 ? 'seat is' : 'seats are'} reserved by offers, so the post needs at least ${seats.joined + seats.reserved} seats.`);
  }
  if (n === v.openings) return seats;
  try {
    await db.update(w.vacancies).set({ openings: n, updatedAt: new Date() }).where(eq(w.vacancies.id, vacancyId));
  } catch (err) {
    // THE HEADCOUNT GUARD (0149) refused: an offer took a seat after the count above.
    if (raisedBy(err, 'seats_taken')) throw new HiringError('invalid', 'An offer has just taken one of those seats, so the post needs more. Look again and choose the number.');
    throw err;
  }
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', oldValue: { openings: v.openings }, newValue: { openings: n, reference: v.reference } });
  await syncFill(db, ctx, vacancyId);
  return seatSummary(n, seats.joined, seats.reserved);
}

/**
 * Fill a post when its headcount has joined; reopen one that was filled that
 * way when somebody leaves. A post an authorised person closed is left alone.
 * Called after every change that moves a seat.
 */
export async function syncFill(db: DB, ctx: AuditContext | null, vacancyId: number) {
  const [v] = await db.select().from(w.vacancies).where(eq(w.vacancies.id, vacancyId)).limit(1);
  if (!v) return null;
  const seats = await seatsOf(db, v);
  const actor = ctx ?? { principal: { userId: null, label: 'hiring desk', bindings: [] } as any, authority: 'system' };
  if (v.status === 'open' && seats.total > 0 && seats.joined >= seats.total) {
    await db.update(w.vacancies).set({
      status: 'filled', published: false, closedReason: 'Every seat has joined.', closedAt: new Date(), closedByUserId: null, closedManually: false, updatedAt: new Date(),
    }).where(and(eq(w.vacancies.id, vacancyId), eq(w.vacancies.status, 'open')));
    await writeAudit(db, { ...actor, reason: 'Every seat has joined.' }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { status: 'filled', automatic: true, reference: v.reference } });
    if (v.published) await distributionEvent(db, actor, v, 'filled');
    return 'filled';
  }
  if (v.status === 'filled' && !v.closedManually && seats.joined < seats.total) {
    const check = (await publicationCheck(db, [vacancyId])).get(vacancyId);
    const republish = !!check?.ready && !v.pausedAt && !v.holdReason && !!v.slug;
    await db.update(w.vacancies).set({
      status: 'open', published: republish, ...(republish ? { publishedAt: new Date() } : {}),
      closedReason: null, closedAt: null, updatedAt: new Date(),
    }).where(and(eq(w.vacancies.id, vacancyId), eq(w.vacancies.status, 'filled')));
    await writeAudit(db, { ...actor, reason: 'A seat came free.' }, { entityType: 'vacancy', entityId: vacancyId, action: 'update', newValue: { status: 'open', reopened: true, automatic: true, published: republish, reference: v.reference } });
    if (republish) await distributionEvent(db, actor, v, 'reopened');
    return 'reopened';
  }
  return null;
}

// ─── Offers that lapse, the waitlist, joining ───────────────────────────────

/**
 * Release the seats of offers that lapsed unanswered: the offer is recorded
 * as expired and the candidate returns to final selection, still in the
 * running. For one post, or for every post when no id is given.
 */
export async function releaseLapsedOffers(db: DB, vacancyId?: number, now: Date = new Date()) {
  const today = istToday(now);
  const conds: any[] = [eq(w.jobOffers.status, 'issued'), sql`${w.jobOffers.expiresOn} < ${today}`];
  if (vacancyId) conds.push(eq(w.jobOffers.vacancyId, vacancyId));
  const lapsed: any[] = await db.update(w.jobOffers).set({ status: 'expired', releasedAt: now, releaseReason: 'The offer lapsed unanswered.', updatedAt: now })
    .where(and(...conds)).returning({ id: w.jobOffers.id, applicationId: w.jobOffers.applicationId });
  for (const o of lapsed) {
    await db.update(w.jobApplications).set({ status: 'interviewing', stage: 'final', updatedAt: now })
      .where(and(eq(w.jobApplications.id, o.applicationId), eq(w.jobApplications.status, 'offered')));
    await db.insert(w.jobApplicationEvents).values({ applicationId: o.applicationId, kind: 'offer_lapsed', note: 'The offer lapsed unanswered; its seat is free again.', actorLabel: 'hiring desk' });
  }
  return lapsed.length;
}

/** Put a selected candidate on the waitlist for a seat, or take them off it. */
export async function setWaitlisted(db: DB, ctx: AuditContext, applicationId: number, on: boolean) {
  assertCanAnywhere(ctx.principal, 'hiring:decide');
  const [a] = await db.select().from(w.jobApplications).where(eq(w.jobApplications.id, applicationId)).limit(1);
  if (!a) throw new HiringError('not_found', 'No such application.');
  if (on && !['received', 'screening', 'shortlisted', 'interviewing'].includes(a.status)) throw new HiringError('stage', 'Only a candidate still in selection can wait for a seat.');
  await db.update(w.jobApplications).set({ waitlistedAt: on ? new Date() : null, updatedAt: new Date() }).where(eq(w.jobApplications.id, applicationId));
  await db.insert(w.jobApplicationEvents).values({
    applicationId, kind: on ? 'waitlisted' : 'waitlist_left', note: on ? 'Selected; waiting for a seat to come free.' : null,
    actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
  });
  await writeAudit(db, ctx, { entityType: 'job_application', entityId: applicationId, action: 'update', newValue: { waitlisted: on } });
}

/**
 * The person has started. Their employment becomes active and the post's
 * seat counts as joined — which may fill the post. Either authority records
 * it: the hiring desk that made the offer, or HR.
 */
export async function markJoined(db: DB, ctx: AuditContext, offerId: number) {
  if (!canAnywhere(ctx.principal, 'hiring:decide') && !canAnywhere(ctx.principal, 'hr:write')) {
    throw new ForbiddenError('hiring:decide');
  }
  const [o] = await db.select().from(w.jobOffers).where(eq(w.jobOffers.id, offerId)).limit(1);
  if (!o) throw new HiringError('not_found', 'No such offer.');
  if (o.status !== 'accepted' || !o.employmentId) throw new HiringError('stage', 'Only an accepted offer can be marked joined.');
  const [e] = await db.select().from(w.employments).where(eq(w.employments.id, o.employmentId)).limit(1);
  if (!e) throw new HiringError('not_found', 'The employment behind that offer is missing.');
  if (e.status === 'ended') throw new HiringError('stage', 'That employment has ended.');
  if (JOINED_STATUSES.includes(e.status)) {
    // HR may have recorded the start first: the post's seats still have to be read.
    if (o.vacancyId) await syncFill(db, ctx, o.vacancyId);
    return { already: true };
  }
  await db.update(w.employments).set({ status: 'active', updatedAt: new Date() }).where(eq(w.employments.id, e.id));
  await db.insert(w.employmentEvents).values({
    employmentId: e.id, kind: 'confirmed', effectiveOn: istToday(), before: { status: e.status }, after: { status: 'active', joinedFromOffer: o.reference },
    reason: 'Started work: recorded on the hiring desk.', actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label,
  });
  await db.update(w.jobApplications).set({ stage: 'onboarding', updatedAt: new Date() }).where(eq(w.jobApplications.id, o.applicationId));
  await db.insert(w.jobApplicationEvents).values({ applicationId: o.applicationId, kind: 'joined', actorUserId: ctx.principal.userId ?? null, actorLabel: ctx.principal.label });
  await writeAudit(db, ctx, { entityType: 'employment', entityId: e.id, action: 'update', oldValue: { status: e.status }, newValue: { status: 'active', joinedFromOffer: o.reference } });
  if (o.vacancyId) await syncFill(db, ctx, o.vacancyId);
  return { already: false };
}

/**
 * After HR changes an employment (it starts, is suspended or ends): the post
 * it was hired through counts its seats again. A start may fill the post; an
 * ending frees the seat, and a post filled automatically reopens.
 */
export async function afterEmploymentChanged(db: DB, ctx: AuditContext | null, employmentId: number) {
  const offers: any[] = await db.select({ vacancyId: w.jobOffers.vacancyId }).from(w.jobOffers).where(eq(w.jobOffers.employmentId, employmentId));
  for (const o of offers) if (o.vacancyId) await syncFill(db, ctx, o.vacancyId);
}

/**
 * Withdraw an application's offer still waiting for an answer, because the
 * application closed (the applicant withdrew, or was not taken forward) or
 * went back a stage. Its seat frees at once; the reason is kept on the offer.
 */
export async function withdrawOpenOffers(db: DB, applicationId: number, reason: string, now: Date = new Date()) {
  const rows: any[] = await db.update(w.jobOffers)
    .set({ status: 'withdrawn', releasedAt: now, releaseReason: reason, updatedAt: now })
    .where(and(eq(w.jobOffers.applicationId, applicationId), inArray(w.jobOffers.status, ['draft', 'issued'])))
    .returning({ id: w.jobOffers.id, reference: w.jobOffers.reference, vacancyId: w.jobOffers.vacancyId });
  return rows;
}

// ─── The desk's picture of one post ─────────────────────────────────────────

export async function seatPanel(db: DB, principal: Principal, vacancyId: number) {
  assertCanAnywhere(principal, 'hiring:read');
  await releaseLapsedOffers(db, vacancyId);
  const v = await loadPost(db, vacancyId);
  const seats = await seatsOf(db, v);
  const rows: any[] = await db.select({
    id: w.jobOffers.id, reference: w.jobOffers.reference, status: w.jobOffers.status, expiresOn: w.jobOffers.expiresOn,
    proposedStartOn: w.jobOffers.proposedStartOn, cohortLabel: w.jobOffers.cohortLabel, employmentId: w.jobOffers.employmentId,
    replacementForEmploymentId: w.jobOffers.replacementForEmploymentId,
    employmentStatus: w.employments.status, endedOn: w.employments.endedOn, applicationId: w.jobOffers.applicationId, applicantName: w.jobApplications.applicantName,
  }).from(w.jobOffers).innerJoin(w.jobApplications, eq(w.jobApplications.id, w.jobOffers.applicationId))
    .leftJoin(w.employments, eq(w.employments.id, w.jobOffers.employmentId))
    .where(and(eq(w.jobOffers.vacancyId, vacancyId), inArray(w.jobOffers.status, ['issued', 'accepted'])))
    .orderBy(asc(w.jobOffers.id)).limit(500);
  const nameOf = new Map(rows.filter((o) => o.employmentId).map((o) => [o.employmentId, o.applicantName]));
  // Offers that hold a seat now; a person who has left holds none.
  const offers = rows.filter((o) => o.employmentStatus !== 'ended')
    .map((o) => ({ ...o, replaces: o.replacementForEmploymentId ? nameOf.get(o.replacementForEmploymentId) ?? 'someone who left' : null }));
  // Those who held a seat and left, newest first: the next offer can name whose seat it fills.
  const replaced = new Set(rows.map((o) => o.replacementForEmploymentId).filter(Boolean));
  const leavers = rows.filter((o) => o.status === 'accepted' && o.employmentStatus === 'ended')
    .map((o) => ({ id: o.id, reference: o.reference, employmentId: o.employmentId, employmentStatus: o.employmentStatus, applicantName: o.applicantName, endedOn: o.endedOn, replaced: replaced.has(o.employmentId) }))
    .reverse();
  const waitlist: any[] = await db.select({ id: w.jobApplications.id, reference: w.jobApplications.reference, applicantName: w.jobApplications.applicantName, waitlistedAt: w.jobApplications.waitlistedAt })
    .from(w.jobApplications).where(and(eq(w.jobApplications.vacancyId, vacancyId), sql`${w.jobApplications.waitlistedAt} is not null`,
      inArray(w.jobApplications.status, ['received', 'screening', 'shortlisted', 'interviewing'] as any)))
    .orderBy(asc(w.jobApplications.waitlistedAt)).limit(100);
  return { seats, offers, leavers, waitlist };
}

// ─── Internship listings ────────────────────────────────────────────────────

/**
 * When a specialisation's 8-seat listing is published, the older internship
 * posts of that specialisation that nobody applied to are closed into it, with
 * the reason recorded and the listing named (owner's decision H-1). One with
 * applicants stays open and keeps its terms. An approver can reopen any of
 * them.
 */
export async function mergeOnPublish(db: DB, ctx: AuditContext, publishedIds: number[]) {
  if (!publishedIds.length) return 0;
  const listings: any[] = await db.select({ id: w.vacancies.id, reference: w.vacancies.reference, code: w.vacancies.specialisationCode })
    .from(w.vacancies).where(and(inArray(w.vacancies.id, publishedIds), eq(w.vacancies.policyListing, true), eq(w.vacancies.published, true)));
  let closed = 0;
  for (const l of listings) {
    if (!l.code) continue;
    const reason = `Merged into ${l.reference}, the ${l.code} internship listing of 8 seats (owner's decision H-1, 25 December 2026). Nobody had applied to this post.`;
    // Read first: whether each was on the careers page decides if the job feeds hear that it left.
    const before: any[] = await db.select({ id: w.vacancies.id, published: w.vacancies.published }).from(w.vacancies).where(and(
      eq(w.vacancies.specialisationCode, l.code), eq(w.vacancies.policyListing, false), eq(w.vacancies.level, 'internship'),
      inArray(w.vacancies.status, ['draft', 'submitted', 'under_review', 'open'] as any),
    ));
    if (!before.length) continue;
    const wasLive = new Set(before.filter((b) => b.published).map((b) => b.id));
    const rows: any[] = await db.update(w.vacancies).set({
      status: 'closed', published: false, closedReason: reason, closedAt: new Date(), closedByUserId: ctx.principal.userId ?? null,
      closedManually: true, mergedIntoVacancyId: l.id, updatedAt: new Date(),
    }).where(and(
      inArray(w.vacancies.id, before.map((b) => b.id)),
      inArray(w.vacancies.status, ['draft', 'submitted', 'under_review', 'open'] as any),
      // Checked in the same statement that closes it, so an application arriving meanwhile keeps the post open.
      sql`not exists (select 1 from job_applications a where a.vacancy_id = ${w.vacancies.id})`,
    )).returning({ id: w.vacancies.id, reference: w.vacancies.reference });
    for (const r of rows) {
      await writeAudit(db, { ...ctx, reason }, { entityType: 'vacancy', entityId: r.id, action: 'update', newValue: { status: 'closed', mergedInto: l.reference, reference: r.reference } });
      if (wasLive.has(r.id)) await distributionEvent(db, ctx, r, 'closed');
    }
    closed += rows.length;
  }
  return closed;
}

/** Every internship listing, by department, with what each still needs: the role map's working view. */
export async function listingsBoard(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'hiring:read');
  const rows: any[] = await db.select({ v: w.vacancies, departmentCode: departments.code, departmentName: departments.name })
    .from(w.vacancies).leftJoin(departments, eq(departments.id, w.vacancies.departmentId))
    .where(eq(w.vacancies.policyListing, true)).orderBy(asc(departments.name), asc(w.vacancies.title)).limit(1000);
  const ids = rows.map((r) => r.v.id);
  const done = await confirmedAspects(db, ids);
  const seats = await seatCounts(db, ids);
  return rows.map((r) => {
    const check = readiness(termsOf(r.v, r.departmentCode), done.get(r.v.id) ?? []);
    const c = seats.get(r.v.id) ?? { joined: 0, reserved: 0 };
    return {
      id: r.v.id, reference: r.v.reference, title: r.v.title, slug: r.v.slug, status: r.v.status, published: r.v.published,
      pausedAt: r.v.pausedAt, holdReason: r.v.holdReason, specialisationCode: r.v.specialisationCode, departmentCode: r.departmentCode, departmentName: r.departmentName,
      supervisorName: r.v.supervisorName, openings: r.v.openings, seats: seatSummary(r.v.openings, c.joined, c.reserved),
      ready: check.ready, needs: check.needs, confirmed: [...(done.get(r.v.id) ?? [])],
    };
  });
}

/** The gaps the desk shows on posts that were live before the gate (H-2), counted. */
export async function liveGaps(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'hiring:read');
  const [r] = await db.select({
    live: sql<number>`count(*)::int`,
    noSchedule: sql<number>`count(*) filter (where ${w.vacancies.schedule} is null and ${w.vacancies.hoursPerWeek} is null)::int`,
    noCriteria: sql<number>`count(*) filter (where ${w.vacancies.acceptanceCriteria} is null)::int`,
    noSupervisor: sql<number>`count(*) filter (where ${w.vacancies.supervisorName} is null and ${w.vacancies.supervisorUserId} is null)::int`,
    // Written out, not interpolated: in a one-table select Drizzle leaves a column
    // unqualified, and inside the subquery "id" would be the readiness row's own.
    unconfirmed: sql<number>`count(*) filter (where not exists (select 1 from vacancy_readiness r where r.vacancy_id = vacancies.id))::int`,
    paused: sql<number>`count(*) filter (where ${w.vacancies.pausedAt} is not null)::int`,
    held: sql<number>`count(*) filter (where ${w.vacancies.holdReason} is not null)::int`,
  }).from(w.vacancies).where(and(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, true)));
  return {
    live: Number(r?.live ?? 0), noSchedule: Number(r?.noSchedule ?? 0), noCriteria: Number(r?.noCriteria ?? 0),
    noSupervisor: Number(r?.noSupervisor ?? 0), unconfirmed: Number(r?.unconfirmed ?? 0),
    paused: Number(r?.paused ?? 0), held: Number(r?.held ?? 0),
  };
}

/** Seats across every live post, for the overview: total, joined, reserved, available. */
export async function seatTotals(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'hiring:read');
  const today = istToday();
  const [t] = await db.select({ total: sql<number>`coalesce(sum(${w.vacancies.openings}), 0)::int` }).from(w.vacancies)
    .where(eq(w.vacancies.status, 'open'));
  const [o] = await db.select({
    joined: sql<number>`count(*) filter (where ${w.jobOffers.status} = 'accepted' and ${w.employments.status} in ('active', 'on_leave', 'suspended', 'notice'))::int`,
    reserved: sql<number>`count(*) filter (where (${w.jobOffers.status} = 'issued' and (${w.jobOffers.expiresOn} is null or ${w.jobOffers.expiresOn} >= ${today}))
      or (${w.jobOffers.status} = 'accepted' and (${w.employments.id} is null or ${w.employments.status} in ('offered', 'onboarding'))))::int`,
  }).from(w.jobOffers).innerJoin(w.vacancies, eq(w.vacancies.id, w.jobOffers.vacancyId))
    .leftJoin(w.employments, eq(w.employments.id, w.jobOffers.employmentId))
    .where(eq(w.vacancies.status, 'open'));
  return seatSummary(Number(t?.total ?? 0), Number(o?.joined ?? 0), Number(o?.reserved ?? 0));
}

export { isLevel };
