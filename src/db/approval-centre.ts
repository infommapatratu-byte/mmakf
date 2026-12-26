// THE APPROVAL CENTRE — everything waiting for a decision, on one page.
//
// Owner, 27 November 2026: "one button approval and all what will get approved
// in one interface ... it can't happen finding and reading each section".
//
// Each SOURCE is one kind of decision: how many are waiting, the oldest few,
// the desk where it is worked, and — where a decision needs nothing but a yes —
// an approve that calls the SAME function that desk calls. Nothing is approved
// here that its own module would refuse: every approve re-checks permission
// and state inside the module, exactly as on the desk.
//
// TWO KINDS OF SECTION, AND WHY:
//   one-click  — approving a vacancy, publishing it, a salary, a pay scale, a
//                proposed fee, a member's profile change, leave, an expense
//                claim, a timesheet, an event delegation. A yes is the whole
//                decision.
//   read first — legal pages, two-person requests, data deletion, certificate
//                claims, role grants, duplicate records, event registrations
//                (each confirmation emails the person, so a bulk confirm would
//                outrun the mailbox's daily limit), and the office registers.
//                Those need evidence read, or a choice made; the section shows
//                the count and goes straight to the place it is done.
//
// COMPUTE: one COUNT per section, the oldest five only where there is work,
// and at most 200 approvals a section per press.
//
// 28 NOVEMBER 2026 (owner: "still there is no one button approval and clean
// UI"): the legal pages are published here in one press (src/db/legal-publish.ts),
// women's premium batches and specialists' rates are approved here, and the
// specialists, event partners, two-person requests and the office queue that
// need a look are counted here too — so this is the one place to look.

import { and, asc, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import { certificateClaims } from './claims.schema';
import type { AuditContext } from './federation';
import { canAnywhere, isSuperAdmin, type Principal } from '@/lib/rbac';
import { actOnVacancies, approveSalary, approvePayScales, salaryFigure, money, LEVELS, BULK_LIMIT, levelLabel, payText, payHasTerms } from './recruitment';
import { publicationCheck } from './hiring-lifecycle';
import { decideLeave, decideClaim, approveWork } from './workforce';
import { feeRegister, approveFee } from './fee-register';
import { formatMinor } from '@/lib/inr';
import { premiumBatches, approvePremiumBatch } from './womens-premium';
import { specialists } from './extras.schema';
import { approveRate, DISCIPLINES } from './specialists';
import { serviceProviders } from './event-ops.schema';
import { newSponsorshipApplicationCount, newSponsorshipApplications } from './sponsorship-applications';
import { legalWaiting, publishLegalDraft } from './legal-publish';
import { pendingApprovals } from '@/lib/approvals';
import { QUEUES, queueSummary, type QueueName } from '@/lib/queue';

type DB = any;
type Link = (path: string) => string;

export interface CentreItem {
  id: number | string; title: string; detail: string; at: string | null; href: string;
  /** Legal pages: the decisions to type in before publishing, and the draft to read. */
  blanks?: Array<{ id: string; label: string; context: string }>;
  body?: string;
}
export interface CentreSection {
  key: string; group: string; label: string; icon: string; href: string;
  count: number; items: CentreItem[];
  /** A yes is the whole decision here, and this principal may give it. */
  approvable: boolean;
  approveLabel: string;
  /** Why this one is decided on its own desk. */
  readFirst: string | null;
  error: string | null;
}

interface Source {
  key: string; group: string; label: string; icon: string; path: string;
  visible: (p: Principal) => boolean;
  canApprove?: (p: Principal) => boolean;
  approveLabel?: string;
  readFirst?: string;
  count: (db: DB, p: Principal) => Promise<number>;
  items: (db: DB, p: Principal, limit: number, link: Link) => Promise<CentreItem[]>;
  ids?: (db: DB, p: Principal, limit: number) => Promise<Array<number | string>>;
  approve?: (db: DB, ctx: AuditContext, ids: Array<number | string>) => Promise<{ approved: number; failed: string[] }>;
}

const iso = (d: unknown) => (d ? new Date(d as any).toISOString() : null);
const n = async (q: Promise<any[]>) => Number((await q)[0]?.n ?? 0);
const COUNT = sql<number>`count(*)::int`;
const place = (v: any) => [v.city, v.state, v.country && v.country !== 'India' ? v.country : null].filter(Boolean).join(', ') || 'India';
/** A premium batch ready for its yes: proposed, with a venue, a schedule and a female instructor. */
const PREMIUM_READY = and(eq(premiumBatches.status, 'proposed'), isNotNull(premiumBatches.venue), isNotNull(premiumBatches.schedule),
  or(isNotNull(premiumBatches.instructorPersonId), isNotNull(premiumBatches.instructorName)));
/** A verified specialist's proposed consultation rate. */
const RATE_DUE = and(eq(specialists.status, 'verified'), eq(specialists.rateStatus, 'proposed'), isNotNull(specialists.rateMinor));

/** Run an approve over ids one at a time, so one refusal does not stop the rest. */
async function each(ids: Array<number | string>, fn: (id: any) => Promise<unknown>) {
  let approved = 0;
  const failed: string[] = [];
  for (const id of ids.slice(0, BULK_LIMIT)) {
    try { await fn(id); approved++; } catch (err: any) { failed.push(String(err?.message ?? err).slice(0, 200)); }
  }
  return { approved, failed };
}

const PENDING_VAC = inArray(w.vacancies.status, ['submitted', 'under_review'] as any);
const TO_PUBLISH = and(eq(w.vacancies.status, 'open'), eq(w.vacancies.published, false), isNotNull(w.vacancies.slug));
const SALARY_DUE = and(eq(w.vacancies.salaryStatus, 'proposed'), notInArray(w.vacancies.status, ['withdrawn', 'closed', 'filled'] as any),
  or(isNotNull(w.vacancies.salaryMinMinor), isNotNull(w.vacancies.salaryMaxMinor)));

async function personName(db: DB, employmentIds: number[]) {
  if (!employmentIds.length) return new Map<number, string>();
  const rows: any[] = await db.select({ id: w.employments.id, name: s.persons.fullName }).from(w.employments)
    .innerJoin(s.persons, eq(s.persons.id, w.employments.personId)).where(inArray(w.employments.id, employmentIds));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Proposed fees that could be approved: not refused, and no fee with that code already charging. */
async function feeProposals(db: DB) {
  const rows = await feeRegister(db);
  const charging = new Set(rows.filter((r: any) => r.state === 'approved' || r.state === 'scheduled').map((r: any) => r.code));
  return rows.filter((r: any) => r.state === 'proposed' && !r.refusal && !charging.has(r.code));
}

function sources(): Source[] {
  return [
    // ── Recruitment ──
    {
      key: 'vacancies', group: 'Recruitment', label: 'Vacancies to approve', icon: 'briefcase', path: '/admin/hiring?view=vacancies&status=pending',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => canAnywhere(p, 'hiring:decide'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.vacancies).where(PENDING_VAC)),
      items: async (db, _p, limit, link) => (await db.select().from(w.vacancies).where(PENDING_VAC).orderBy(asc(w.vacancies.submittedAt), asc(w.vacancies.id)).limit(limit)).map((v: any) => ({
        id: v.id, title: v.title, at: iso(v.submittedAt),
        detail: `${Number(v.openings).toLocaleString('en-IN')} ${v.openings === 1 ? 'seat' : 'seats'} · ${place(v)} · ${levelLabel(v.level)}${v.payKind === 'unpaid' ? ' · unpaid' : ''}${v.proposalNote ? ' · drafted as a proposal' : ''}`,
        href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.vacancies.id }).from(w.vacancies).where(PENDING_VAC).orderBy(asc(w.vacancies.id)).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => ({ approved: (await actOnVacancies(db, ctx, ids.map(Number), 'approve')).moved, failed: [] }),
    },
    {
      // Publication is gated (owner, 25 December 2026): a post goes out only when
      // its work, supervisor, budget and compliance are confirmed. Each item says
      // what it still needs; "Publish all" publishes the ready ones only.
      key: 'publish', group: 'Recruitment', label: 'Approved vacancies to publish', icon: 'megaphone', path: '/admin/hiring?view=vacancies&status=approved',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => canAnywhere(p, 'hiring:decide'), approveLabel: 'Publish the ready ones',
      count: (db) => n(db.select({ n: COUNT }).from(w.vacancies).where(TO_PUBLISH)),
      items: async (db, _p, limit, link) => {
        const rows: any[] = await db.select().from(w.vacancies).where(TO_PUBLISH).orderBy(asc(w.vacancies.approvedAt), asc(w.vacancies.id)).limit(limit);
        const check = await publicationCheck(db, rows.map((v) => v.id));
        return rows.map((v: any) => {
          const c = check.get(v.id);
          const needs = c?.ready ? 'ready to publish' : `needs ${c?.needs.length ?? 0} ${c?.needs.length === 1 ? 'thing' : 'things'} first: ${(c?.needs ?? []).slice(0, 2).join(' ')}`;
          return {
            id: v.id, title: v.title, at: iso(v.approvedAt),
            detail: `${Number(v.openings).toLocaleString('en-IN')} ${v.openings === 1 ? 'seat' : 'seats'} · ${place(v)} · ${payText(v) === 'Unpaid' ? 'unpaid' : `pay ${v.salaryStatus === 'approved' ? 'approved' : 'to be confirmed'}`} · ${needs}`,
            href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
          };
        });
      },
      ids: async (db, _p, limit) => {
        const rows: any[] = await db.select({ id: w.vacancies.id }).from(w.vacancies).where(TO_PUBLISH).orderBy(asc(w.vacancies.id)).limit(2000);
        const check = await publicationCheck(db, rows.map((r) => r.id));
        return rows.map((r) => r.id).filter((id) => check.get(id)?.ready).slice(0, limit);
      },
      approve: async (db, ctx, ids) => {
        const r = await actOnVacancies(db, ctx, ids.map(Number), 'publish');
        return { approved: r.moved, failed: r.blocked.map((b) => `${b.reference}: ${b.needs[0] ?? 'not ready'}`) };
      },
    },
    {
      key: 'salaries', group: 'Recruitment', label: 'Salaries to approve', icon: 'coins', path: '/admin/hiring?view=vacancies',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => canAnywhere(p, 'hiring:decide'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.vacancies).where(SALARY_DUE)),
      items: async (db, _p, limit, link) => (await db.select().from(w.vacancies).where(SALARY_DUE).orderBy(asc(w.vacancies.id)).limit(limit)).map((v: any) => ({
        id: v.id, title: v.title, at: iso(v.updatedAt),
        detail: `${salaryFigure(v)} · ${place(v)}${v.international ? ' · international' : ''}${payHasTerms(v) ? ' · with parts, rules or milestones: approve it on its page' : ''}`,
        href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
      })),
      // One press approves a figure alone: pay with parts, rules or milestones is approved on the post's page, where they are.
      ids: async (db, _p, limit) => (await db.select({ id: w.vacancies.id, payComponents: w.vacancies.payComponents }).from(w.vacancies).where(SALARY_DUE).orderBy(asc(w.vacancies.id)).limit(2000))
        .filter((r: any) => !payHasTerms(r)).map((r: any) => r.id).slice(0, limit),
      // A figure the market evidence does not back is held: approved on the post's page, with the reason (src/db/pay-evidence.ts).
      approve: (db, ctx, ids) => each(ids, async (id) => {
        // This list shows the figure only: pay with parts, rules or milestones is approved where they are shown.
        const [p] = await db.select({ reference: w.vacancies.reference, payComponents: w.vacancies.payComponents }).from(w.vacancies).where(eq(w.vacancies.id, Number(id))).limit(1);
        if (p && payHasTerms(p)) throw new Error(`${p.reference}: its pay has parts, rules or milestones, which this list does not show. Approve it on the post's page, where they are.`);
        try {
          await approveSalary(db, ctx, Number(id));
        } catch (err: any) {
          if (err?.code !== 'pay_held') throw err;
          const [v] = await db.select({ reference: w.vacancies.reference }).from(w.vacancies).where(eq(w.vacancies.id, Number(id))).limit(1);
          throw new Error(`${v?.reference ?? `Post ${id}`}: held for review, as the market evidence does not back the figure. Approve it on the post's page, with the reason.`);
        }
      }),
    },
    {
      key: 'pay-scales', group: 'Recruitment', label: 'Pay scales to approve', icon: 'globe', path: '/admin/hiring?view=pay',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => isSuperAdmin(p), approveLabel: 'Approve',
      readFirst: 'Pay scales are the Chief Executive\'s to approve.',
      count: (db) => n(db.select({ n: COUNT }).from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed'))),
      items: async (db, _p, limit, link) => (await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed')).orderBy(asc(w.recruitmentPayScales.id)).limit(limit)).map((x: any) => ({
        id: x.id, title: `${levelLabel(x.level) || x.level}${x.departmentCode ? ` · ${x.departmentCode}` : ''}`, at: iso(x.updatedAt),
        detail: `${money(Number(x.minMinor), x.currency)}${x.maxMinor != null ? ` – ${money(Number(x.maxMinor), x.currency)}` : ' and above'} a ${x.period} · ${x.appliesTo === 'all' ? 'every post at this level' : 'international posts'}`,
        href: link('/admin/hiring?view=pay'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.recruitmentPayScales.id }).from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed')).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => {
        const r = await approvePayScales(db, ctx, ids.map(Number));
        return { approved: r.approved, failed: r.held.map((h) => `Scale ${h.id}: held for review, as the market evidence does not back it. Approve it under Pay scales, with the reason.`) };
      },
    },
    // ── Money ──
    {
      key: 'fees', group: 'Fees and money', label: 'Fees to approve', icon: 'receipt', path: '/admin/fee-register',
      visible: (p) => canAnywhere(p, 'feeframework:read'), canApprove: (p) => canAnywhere(p, 'feeframework:publish'), approveLabel: 'Approve',
      count: async (db) => (await feeProposals(db)).length,
      items: async (db, _p, limit, link) => (await feeProposals(db)).slice(0, limit).map((r: any) => ({
        id: r.id, title: r.label, at: null, detail: `${formatMinor(r.amountPaise).replace(/\.00$/, '')} · from ${r.effectiveFrom}`, href: link('/admin/fee-register'),
      })),
      ids: async (db, _p, limit) => (await feeProposals(db)).slice(0, limit).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => approveFee(db, ctx, id)),
    },
    // ── People ──
    {
      key: 'profile-changes', group: 'Members and staff', label: 'Member profile changes', icon: 'user-check', path: '/admin/profile-changes',
      visible: (p) => canAnywhere(p, 'profilechange:decide'), canApprove: (p) => canAnywhere(p, 'profilechange:decide'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(s.profileChangeRequests).where(inArray(s.profileChangeRequests.status, ['submitted', 'under_review'] as any))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.profileChangeRequests.id, field: s.profileChangeRequests.field, at: s.profileChangeRequests.createdAt, name: s.persons.fullName })
        .from(s.profileChangeRequests).leftJoin(s.persons, eq(s.persons.id, s.profileChangeRequests.personId))
        .where(inArray(s.profileChangeRequests.status, ['submitted', 'under_review'] as any)).orderBy(asc(s.profileChangeRequests.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.name ?? 'A member', at: iso(r.at), detail: `Change to ${String(r.field).replace(/_/g, ' ')}`, href: link('/admin/profile-changes'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: s.profileChangeRequests.id }).from(s.profileChangeRequests).where(inArray(s.profileChangeRequests.status, ['submitted', 'under_review'] as any)).orderBy(asc(s.profileChangeRequests.id)).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => {
        const { decideProfileChange } = await import('./identity');
        return each(ids, (id) => decideProfileChange(db, ctx, { requestId: id, decision: 'approved', reason: 'Approved from the approval centre.' }));
      },
    },
    {
      key: 'leave', group: 'Members and staff', label: 'Leave requests', icon: 'calendar', path: '/admin/hr',
      visible: (p) => canAnywhere(p, 'hr:write'), canApprove: (p) => canAnywhere(p, 'hr:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.leaveRequests).where(eq(w.leaveRequests.status, 'submitted'))),
      items: async (db, _p, limit, link) => {
        const rows: any[] = await db.select().from(w.leaveRequests).where(eq(w.leaveRequests.status, 'submitted')).orderBy(asc(w.leaveRequests.id)).limit(limit);
        const names = await personName(db, rows.map((r) => r.employmentId));
        return rows.map((r) => ({ id: r.id, title: names.get(r.employmentId) ?? 'A member of staff', at: null, detail: `${r.fromDate} to ${r.toDate}`, href: link('/admin/hr') }));
      },
      ids: async (db, _p, limit) => (await db.select({ id: w.leaveRequests.id }).from(w.leaveRequests).where(eq(w.leaveRequests.status, 'submitted')).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => decideLeave(db, ctx, { requestId: id, decision: 'approved' })),
    },
    {
      key: 'expenses', group: 'Members and staff', label: 'Expense claims', icon: 'wallet', path: '/admin/hr',
      visible: (p) => canAnywhere(p, 'hr:write'), canApprove: (p) => canAnywhere(p, 'hr:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.expenseClaims).where(eq(w.expenseClaims.status, 'submitted'))),
      items: async (db, _p, limit, link) => {
        const rows: any[] = await db.select().from(w.expenseClaims).where(eq(w.expenseClaims.status, 'submitted')).orderBy(asc(w.expenseClaims.id)).limit(limit);
        const names = await personName(db, rows.map((r) => r.employmentId));
        return rows.map((r) => ({ id: r.id, title: names.get(r.employmentId) ?? 'A member of staff', at: iso(r.submittedAt), detail: `${r.title} · ${money(Number(r.totalMinor ?? 0), r.currency ?? 'INR')}`, href: link('/admin/hr') }));
      },
      ids: async (db, _p, limit) => (await db.select({ id: w.expenseClaims.id }).from(w.expenseClaims).where(eq(w.expenseClaims.status, 'submitted')).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => decideClaim(db, ctx, { claimId: id, decision: 'approved' })),
    },
    {
      key: 'timesheets', group: 'Members and staff', label: 'Timesheets', icon: 'clock', path: '/admin/hr',
      visible: (p) => canAnywhere(p, 'hr:write'), canApprove: (p) => canAnywhere(p, 'hr:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.workRecords).where(eq(w.workRecords.status, 'submitted'))),
      items: async (db, _p, limit, link) => {
        const rows: any[] = await db.select().from(w.workRecords).where(eq(w.workRecords.status, 'submitted')).orderBy(asc(w.workRecords.id)).limit(limit);
        const names = await personName(db, rows.map((r) => r.employmentId));
        return rows.map((r) => ({ id: r.id, title: names.get(r.employmentId) ?? 'A member of staff', at: iso(r.createdAt), detail: `${r.workDate} · ${Math.floor(Number(r.minutes) / 60)} h ${Number(r.minutes) % 60} min`, href: link('/admin/hr') }));
      },
      ids: async (db, _p, limit) => (await db.select({ id: w.workRecords.id }).from(w.workRecords).where(eq(w.workRecords.status, 'submitted')).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => approveWork(db, ctx, id, 'approved')),
    },
    // ── Events ──
    {
      key: 'delegations', group: 'Events', label: 'Team delegations', icon: 'flag', path: '/admin/nkl',
      visible: (p) => canAnywhere(p, 'competition:write'), canApprove: (p) => canAnywhere(p, 'competition:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(s.delegations).where(eq(s.delegations.status, 'submitted'))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.delegations.id, name: s.delegations.name, at: s.delegations.updatedAt, event: s.competitionEvents.title })
        .from(s.delegations).leftJoin(s.competitionEvents, eq(s.competitionEvents.id, s.delegations.eventId))
        .where(eq(s.delegations.status, 'submitted')).orderBy(asc(s.delegations.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.name, at: iso(r.at), detail: r.event ?? '', href: link('/admin/nkl'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: s.delegations.id }).from(s.delegations).where(eq(s.delegations.status, 'submitted')).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => {
        const { decideDelegation } = await import('./nkl');
        return each(ids, (id) => decideDelegation(db, ctx, { delegationId: id, decision: 'approve' }));
      },
    },
    // ── Programmes ──
    {
      key: 'premium-batches', group: 'Programmes', label: "Women's premium batches", icon: 'users', path: '/admin/womens-premium',
      visible: (p) => canAnywhere(p, 'program:write'), canApprove: (p) => canAnywhere(p, 'program:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(premiumBatches).where(PREMIUM_READY)),
      items: async (db, _p, limit, link) => (await db.select({ b: premiumBatches, name: s.persons.fullName }).from(premiumBatches)
        .leftJoin(s.persons, eq(s.persons.id, premiumBatches.instructorPersonId))
        .where(PREMIUM_READY).orderBy(asc(premiumBatches.id)).limit(limit)).map((r: any) => ({
        id: r.b.id, title: `${r.b.city} · ${r.b.ref}`, at: iso(r.b.createdAt),
        detail: `${r.b.venue} · ${r.b.schedule} · ${r.name ?? r.b.instructorName ?? ''}`, href: link('/admin/womens-premium'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: premiumBatches.id }).from(premiumBatches).where(PREMIUM_READY).orderBy(asc(premiumBatches.id)).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => approvePremiumBatch(db, ctx, Number(id))),
    },
    {
      key: 'specialist-rates', group: 'Fees and money', label: 'Specialist consultation rates', icon: 'receipt', path: '/admin/specialists',
      visible: (p) => canAnywhere(p, 'finance:write') || canAnywhere(p, 'marketplace:verify'), canApprove: (p) => canAnywhere(p, 'finance:write'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(specialists).where(RATE_DUE)),
      items: async (db, _p, limit, link) => (await db.select({ sp: specialists }).from(specialists)
        .where(RATE_DUE).orderBy(asc(specialists.id)).limit(limit)).map((r: any) => ({
        id: r.sp.id, title: r.sp.displayName || r.sp.ref, at: iso(r.sp.updatedAt),
        detail: `${(DISCIPLINES as any)[r.sp.discipline] ?? r.sp.discipline} · ${formatMinor(Number(r.sp.rateMinor)).replace(/\.00$/, '')} a consultation`, href: link('/admin/specialists'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: specialists.id }).from(specialists).where(RATE_DUE).orderBy(asc(specialists.id)).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => approveRate(db, ctx, Number(id))),
    },
    {
      key: 'refunds', group: 'Fees and money', label: 'Refunds to pay back', icon: 'wallet', path: '/admin/refunds',
      visible: (p) => canAnywhere(p, 'finance:write'),
      readFirst: 'Marked refunded once the money has gone back, with its reference; that posts it to the accounts.',
      count: (db) => n(db.select({ n: COUNT }).from(s.refunds).where(inArray(s.refunds.status, ['requested', 'processing'] as any))),
      items: async (db, _p, limit, link) => (await db.select({ r: s.refunds, orderNo: s.orders.orderNo }).from(s.refunds)
        .innerJoin(s.orders, eq(s.orders.id, s.refunds.orderId))
        .where(inArray(s.refunds.status, ['requested', 'processing'] as any)).orderBy(asc(s.refunds.id)).limit(limit)).map((x: any) => ({
        id: x.r.id, title: x.orderNo, at: iso(x.r.createdAt), detail: `${formatMinor(Number(x.r.amountPaise)).replace(/\.00$/, '')} · ${x.r.reason}`,
        href: link(`/admin/refunds?order=${encodeURIComponent(x.orderNo)}`),
      })),
    },
    {
      key: 'registrations', group: 'Events', label: 'Event registrations to confirm', icon: 'ticket', path: '/admin/event-registrations',
      visible: (p) => canAnywhere(p, 'competition:read'),
      readFirst: 'Confirming emails each person, so it is done on the registrations desk, where payment can be checked too.',
      count: (db) => n(db.select({ n: COUNT }).from(s.eventRegistrations).where(eq(s.eventRegistrations.status, 'submitted'))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.eventRegistrations.id, name: s.eventRegistrations.fullName, role: s.eventRegistrations.role, at: s.eventRegistrations.createdAt, event: s.competitionEvents.title })
        .from(s.eventRegistrations).leftJoin(s.competitionEvents, eq(s.competitionEvents.id, s.eventRegistrations.eventId))
        .where(eq(s.eventRegistrations.status, 'submitted')).orderBy(asc(s.eventRegistrations.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.name ?? 'A registration', at: iso(r.at), detail: `${r.event ?? ''} · ${String(r.role ?? '').replace(/_/g, ' ')}`, href: link('/admin/event-registrations'),
      })),
    },
    // ── Read first ──
    {
      key: 'legal', group: 'Governance', label: 'Legal pages to publish', icon: 'scale', path: '/admin/governance',
      visible: (p) => canAnywhere(p, 'content:write'), canApprove: (p) => canAnywhere(p, 'content:write'), approveLabel: 'Publish',
      count: async (db) => (await legalWaiting(db)).length,
      items: async (db, _p, limit, link) => (await legalWaiting(db)).slice(0, limit).map((x) => ({
        id: x.code, title: x.label, at: null, href: link(x.path),
        detail: x.blanks.length ? `${x.path} · ${x.blanks.length} detail${x.blanks.length === 1 ? '' : 's'} to fill in first` : `${x.path} · ready to publish`,
        blanks: x.blanks, body: x.bodyMarkdown,
      })),
      // "Approve all" publishes only the pages that need nothing typed in.
      ids: async (db) => (await legalWaiting(db)).filter((x) => x.blanks.length === 0).map((x) => x.code),
      approve: (db, ctx, ids) => each(ids, (code) => publishLegalDraft(db, ctx, String(code))),
    },
    {
      key: 'documents', group: 'Governance', label: 'Document versions to publish', icon: 'scale', path: '/admin/governance',
      visible: (p) => canAnywhere(p, 'content:write'),
      readFirst: 'A document version is read and published on the governance desk.',
      count: async (db) => (await documentWork(db)).length,
      items: async (db, _p, limit, link) => (await documentWork(db)).slice(0, limit).map((x) => ({ ...x, href: link('/admin/governance') })),
    },
    {
      key: 'specialists', group: 'Members and staff', label: 'Specialists to verify', icon: 'award', path: '/admin/specialists',
      visible: (p) => canAnywhere(p, 'marketplace:verify'),
      readFirst: 'Each specialist\'s credentials are checked before they are listed.',
      count: (db) => n(db.select({ n: COUNT }).from(specialists).where(eq(specialists.status, 'applied'))),
      items: async (db, _p, limit, link) => (await db.select({ sp: specialists }).from(specialists)
        .where(eq(specialists.status, 'applied')).orderBy(asc(specialists.id)).limit(limit)).map((r: any) => ({
        id: r.sp.id, title: r.sp.displayName || r.sp.ref, at: iso(r.sp.createdAt), detail: (DISCIPLINES as any)[r.sp.discipline] ?? r.sp.discipline, href: link('/admin/specialists'),
      })),
    },
    {
      key: 'providers', group: 'Events', label: 'Event partners to approve', icon: 'flag', path: '/admin/event-ops',
      visible: (p) => canAnywhere(p, 'competition:write'),
      readFirst: 'A hotel, caterer or transport partner\'s documents are checked before approval.',
      count: (db) => n(db.select({ n: COUNT }).from(serviceProviders).where(eq(serviceProviders.status, 'applied'))),
      items: async (db, _p, limit, link) => (await db.select().from(serviceProviders).where(eq(serviceProviders.status, 'applied')).orderBy(asc(serviceProviders.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.tradingName || r.legalName, at: null, detail: `${String(r.kind).replace(/_/g, ' ')} · ${r.city}`, href: link('/admin/event-ops'),
      })),
    },
    {
      key: 'sponsorship', group: 'Events', label: 'Sponsorship applications', icon: 'megaphone', path: '/admin/sponsors#applications',
      visible: (p) => canAnywhere(p, 'competition:read'),
      readFirst: 'A sponsorship is agreed in conversation: call or write to the applicant, then mark it on the sponsors desk.',
      count: (db) => newSponsorshipApplicationCount(db),
      items: async (db, _p, limit, link) => (await newSponsorshipApplications(db, limit)).map((r) => ({
        id: r.id, title: r.organisation, at: r.createdAt, detail: `${r.packageTitle} · ${r.contactName} · ${r.phone}`, href: link(`/admin/sponsors?event=${r.eventId}#a-${r.id}`),
      })),
    },
    {
      key: 'two-person', group: 'Governance', label: 'Second approvals', icon: 'shield', path: '/admin/approvals',
      visible: (p) => p?.userId != null,
      readFirst: 'Under two-person control, the second person reads the request before agreeing.',
      count: async (db, p) => (await pendingApprovals(db, p, { limit: 50 })).items.length,
      items: async (db, p, limit, link) => (await pendingApprovals(db, p, { limit })).items.map((x) => ({
        id: x.requestId, title: x.label, at: x.requestedAt ?? null, detail: x.reason ?? '', href: link(`/admin/approvals?requestId=${encodeURIComponent(x.requestId)}`),
      })),
    },
    {
      key: 'queue', group: 'Members and staff', label: 'Office queue', icon: 'id', path: '/admin/queue',
      visible: (p) => (Object.keys(QUEUES) as QueueName[]).some((q) => canAnywhere(p, QUEUES[q].action)),
      readFirst: 'Applications, entries and unit submissions are decided one by one on the office queue.',
      count: async (_db, p) => {
        let total = 0;
        for (const q of Object.keys(QUEUES) as QueueName[]) {
          if (!canAnywhere(p, QUEUES[q].action)) continue;
          const counts = await queueSummary(q);
          for (const [state, k] of Object.entries(counts)) if (!(QUEUES[q].terminal as readonly string[]).includes(state)) total += Number(k ?? 0);
        }
        return total;
      },
      items: async (_db, p, _limit, link) => {
        const out: CentreItem[] = [];
        for (const q of Object.keys(QUEUES) as QueueName[]) {
          if (!canAnywhere(p, QUEUES[q].action)) continue;
          const counts = await queueSummary(q);
          const open = Object.entries(counts).filter(([state]) => !(QUEUES[q].terminal as readonly string[]).includes(state)).reduce((t2, [, k]) => t2 + Number(k ?? 0), 0);
          if (open) out.push({ id: q, title: QUEUES[q].label, at: null, detail: `${open} open`, href: link('/admin/queue') });
        }
        return out;
      },
    },
    {
      key: 'data-requests', group: 'Governance', label: 'Data deletion and correction requests', icon: 'shield', path: '/admin/data-requests',
      visible: (p) => canAnywhere(p, 'person:read_pii'),
      readFirst: 'A deletion cannot be undone: each is verified and decided on its own page.',
      count: (db) => n(db.select({ n: COUNT }).from(s.dataRequests).where(inArray(s.dataRequests.status, ['received', 'verified', 'in_progress']))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.dataRequests.id, ref: s.dataRequests.ref, kind: s.dataRequests.kind, at: s.dataRequests.createdAt })
        .from(s.dataRequests).where(inArray(s.dataRequests.status, ['received', 'verified', 'in_progress'])).orderBy(asc(s.dataRequests.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.ref, at: iso(r.at), detail: `A ${String(r.kind).replace(/_/g, ' ')} request`, href: link(`/admin/data-requests/${r.id}`),
      })),
    },
    {
      key: 'claims', group: 'Members and staff', label: 'Certificate claims', icon: 'award', path: '/admin/legacy-certificates',
      visible: (p) => canAnywhere(p, 'certificate:issue'),
      readFirst: 'A claim becomes a federation record, so its evidence is checked first.',
      count: (db) => n(db.select({ n: COUNT }).from(certificateClaims).where(eq(certificateClaims.status, 'submitted'))),
      items: async (db, _p, limit, link) => (await db.select({ id: certificateClaims.id, name: certificateClaims.claimantName, title: certificateClaims.title, at: certificateClaims.createdAt })
        .from(certificateClaims).where(eq(certificateClaims.status, 'submitted')).orderBy(asc(certificateClaims.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.name ?? 'A member', at: iso(r.at), detail: r.title ?? '', href: link('/admin/legacy-certificates'),
      })),
    },
    {
      key: 'roles', group: 'Members and staff', label: 'Role applications', icon: 'id', path: '/admin/onboarding',
      visible: (p) => canAnywhere(p, 'role:grant'),
      readFirst: 'Granting a role gives someone authority over records; each is checked on the onboarding desk.',
      count: (db) => n(db.select({ n: COUNT }).from(s.roleApplications).where(inArray(s.roleApplications.status, ['submitted', 'under_review'] as any))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.roleApplications.id, ref: s.roleApplications.ref, role: s.roleApplications.requestedRole, at: s.roleApplications.createdAt })
        .from(s.roleApplications).where(inArray(s.roleApplications.status, ['submitted', 'under_review'] as any)).orderBy(asc(s.roleApplications.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: r.ref, at: iso(r.at), detail: `Asks for ${String(r.role).replace(/_/g, ' ').toLowerCase()}`, href: link('/admin/onboarding'),
      })),
    },
    {
      key: 'duplicates', group: 'Members and staff', label: 'Possible duplicate records', icon: 'copy', path: '/admin/duplicates',
      visible: (p) => canAnywhere(p, 'duplicate:review'),
      readFirst: 'Merging two records cannot be undone: compare them on the duplicates desk.',
      count: (db) => n(db.select({ n: COUNT }).from(s.duplicateCandidates).where(eq(s.duplicateCandidates.status, 'open'))),
      items: async (db, _p, limit, link) => (await db.select({ id: s.duplicateCandidates.id, subject: s.duplicateCandidates.subjectType, score: s.duplicateCandidates.score, at: s.duplicateCandidates.detectedAt })
        .from(s.duplicateCandidates).where(eq(s.duplicateCandidates.status, 'open')).orderBy(asc(s.duplicateCandidates.id)).limit(limit)).map((r: any) => ({
        id: r.id, title: `Two ${String(r.subject)} records may be the same`, at: iso(r.at), detail: `Match ${r.score}`, href: link('/admin/duplicates'),
      })),
    },
  ];
}

/** Document versions on the governance register waiting to be published (the legal pages have their own section). */
async function documentWork(db: DB): Promise<Array<Omit<CentreItem, 'href'>>> {
  const out: Array<Omit<CentreItem, 'href'>> = [];
  const drafts: any[] = await db.select({ id: s.documentVersions.id, version: s.documentVersions.version, status: s.documentVersions.status, title: s.officialDocuments.title })
    .from(s.documentVersions).innerJoin(s.officialDocuments, eq(s.officialDocuments.id, s.documentVersions.documentId))
    .where(inArray(s.documentVersions.status, ['draft', 'under_review', 'approved'] as any)).orderBy(asc(s.documentVersions.id)).limit(50);
  for (const d of drafts) out.push({ id: `v${d.id}`, title: d.title, at: null, detail: `Version ${d.version} — ${String(d.status).replace(/_/g, ' ')}` });
  return out;
}

/** Everything waiting that this principal may see, counted, with the oldest five of each. */
export async function approvalCentre(db: DB, principal: Principal, link: Link = (p) => p): Promise<{ sections: CentreSection[]; total: number; ready: number }> {
  const sections: CentreSection[] = [];
  for (const src of sources()) {
    if (!src.visible(principal)) continue;
    const approvable = !!src.approve && !!src.canApprove?.(principal);
    const base = {
      key: src.key, group: src.group, label: src.label, icon: src.icon, href: link(src.path),
      approvable, approveLabel: src.approveLabel ?? 'Approve',
      readFirst: approvable ? null : (src.readFirst ?? (src.approve ? 'Your account can see these but not approve them.' : null)),
    };
    try {
      const count = await src.count(db, principal);
      const items = count ? await src.items(db, principal, 5, link) : [];
      sections.push({ ...base, count, items, error: null });
    } catch (err) {
      console.error(`[approval-centre] ${src.key} failed`, err);
      sections.push({ ...base, count: 0, items: [], error: 'This list could not be read just now. Nothing here was changed.' });
    }
  }
  return {
    sections,
    total: sections.reduce((t, x) => t + x.count, 0),
    ready: sections.filter((x) => x.approvable).reduce((t, x) => t + x.count, 0),
  };
}

/** Approve in one section: the ids given, or the oldest 200 waiting. */
export async function approveInSection(db: DB, ctx: AuditContext, key: string, ids: Array<number | string> = []) {
  const src = sources().find((x) => x.key === key);
  if (!src?.approve || !src.ids || !src.canApprove?.(ctx.principal)) throw new Error('That cannot be approved from here.');
  const list = ids.length ? ids.slice(0, BULK_LIMIT) : await src.ids(db, ctx.principal, BULK_LIMIT);
  if (!list.length) return { approved: 0, failed: [] as string[] };
  return src.approve(db, ctx, list);
}

/** The one button: every chosen one-click section, in order (approving vacancies before publishing them). */
export async function approveEverything(db: DB, ctx: AuditContext, keys: string[]) {
  const order = sources().map((x) => x.key).filter((k) => keys.includes(k));
  const by: Record<string, { approved: number; failed: string[] }> = {};
  let approved = 0;
  for (const key of order) {
    try {
      const r = await approveInSection(db, ctx, key);
      by[key] = r;
      approved += r.approved;
    } catch (err: any) {
      by[key] = { approved: 0, failed: [String(err?.message ?? err).slice(0, 200)] };
    }
  }
  return { approved, by };
}

export const SECTION_LABEL = Object.fromEntries(sources().map((x) => [x.key, x.label])) as Record<string, string>;

/**
 * The admin home's banner: how many are ready for one press, and how many need
 * a look. The two sections that read an event log or the office's lists are
 * left to the centre itself, so the home page stays light.
 */
export async function approvalCounts(db: DB, principal: Principal): Promise<{ ready: number; look: number }> {
  let ready = 0;
  let look = 0;
  for (const src of sources()) {
    if (!src.visible(principal) || src.key === 'two-person' || src.key === 'queue') continue;
    try {
      // A legal page that still needs details typed in is not a plain yes, so the
      // home page counts it with "need a look", exactly as the centre's big number does.
      if (src.key === 'legal' && src.canApprove?.(principal)) {
        const pages = await legalWaiting(db);
        ready += pages.filter((x) => x.blanks.length === 0).length;
        look += pages.filter((x) => x.blanks.length > 0).length;
        continue;
      }
      const c = await src.count(db, principal);
      // A post still missing a confirmation is not a plain yes either (the publication
      // gate), nor is pay with parts, rules or milestones, approved on its own page.
      if ((src.key === 'publish' || src.key === 'salaries') && src.canApprove?.(principal) && src.ids && c) {
        const yes = (await src.ids(db, principal, BULK_LIMIT)).length;
        ready += yes;
        look += Math.max(0, c - yes);
        continue;
      }
      if (src.approve && src.canApprove?.(principal)) ready += c;
      else look += c;
    } catch { /* a section that cannot be read is left out of the banner */ }
  }
  return { ready, look };
}

/** Publish one legal page with the decisions typed beside its button (src/db/legal-publish.ts). */
export async function publishLegalFromCentre(db: DB, ctx: AuditContext, code: string, answers: Record<string, unknown>) {
  if (!canAnywhere(ctx.principal, 'content:write')) throw new Error('Your account cannot publish legal pages.');
  return publishLegalDraft(db, ctx, code, answers);
}
