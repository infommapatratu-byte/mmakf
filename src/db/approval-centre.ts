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

import { and, asc, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import * as s from './schema';
import * as w from './workforce.schema';
import { certificateClaims } from './claims.schema';
import type { AuditContext } from './federation';
import { canAnywhere, isSuperAdmin, type Principal } from '@/lib/rbac';
import { actOnVacancies, approveSalary, approvePayScales, salaryFigure, money, LEVELS, BULK_LIMIT } from './recruitment';
import { decideLeave, decideClaim, approveWork } from './workforce';
import { feeRegister, approveFee } from './fee-register';
import { formatMinor } from '@/lib/inr';

type DB = any;
type Link = (path: string) => string;

export interface CentreItem { id: number | string; title: string; detail: string; at: string | null; href: string }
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
  ids?: (db: DB, p: Principal, limit: number) => Promise<number[]>;
  approve?: (db: DB, ctx: AuditContext, ids: number[]) => Promise<{ approved: number; failed: string[] }>;
}

const iso = (d: unknown) => (d ? new Date(d as any).toISOString() : null);
const n = async (q: Promise<any[]>) => Number((await q)[0]?.n ?? 0);
const COUNT = sql<number>`count(*)::int`;
const place = (v: any) => [v.city, v.state, v.country && v.country !== 'India' ? v.country : null].filter(Boolean).join(', ') || 'India';

/** Run an approve over ids one at a time, so one refusal does not stop the rest. */
async function each(ids: number[], fn: (id: number) => Promise<unknown>) {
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
        detail: `${Number(v.openings).toLocaleString('en-IN')} ${v.openings === 1 ? 'opening' : 'openings'} · ${place(v)} · ${LEVELS[v.level as keyof typeof LEVELS] ?? ''}${v.proposalNote ? ' · drafted as a proposal' : ''}`,
        href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.vacancies.id }).from(w.vacancies).where(PENDING_VAC).orderBy(asc(w.vacancies.id)).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => ({ approved: (await actOnVacancies(db, ctx, ids, 'approve')).moved, failed: [] }),
    },
    {
      key: 'publish', group: 'Recruitment', label: 'Approved vacancies to publish', icon: 'megaphone', path: '/admin/hiring?view=vacancies&status=approved',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => canAnywhere(p, 'hiring:decide'), approveLabel: 'Publish',
      count: (db) => n(db.select({ n: COUNT }).from(w.vacancies).where(TO_PUBLISH)),
      items: async (db, _p, limit, link) => (await db.select().from(w.vacancies).where(TO_PUBLISH).orderBy(asc(w.vacancies.approvedAt), asc(w.vacancies.id)).limit(limit)).map((v: any) => ({
        id: v.id, title: v.title, at: iso(v.approvedAt),
        detail: `${Number(v.openings).toLocaleString('en-IN')} openings · ${place(v)} · pay ${v.salaryStatus === 'approved' ? 'approved' : 'to be confirmed'}`,
        href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.vacancies.id }).from(w.vacancies).where(TO_PUBLISH).orderBy(asc(w.vacancies.id)).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => ({ approved: (await actOnVacancies(db, ctx, ids, 'publish')).moved, failed: [] }),
    },
    {
      key: 'salaries', group: 'Recruitment', label: 'Salaries to approve', icon: 'coins', path: '/admin/hiring?view=vacancies',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => canAnywhere(p, 'hiring:decide'), approveLabel: 'Approve',
      count: (db) => n(db.select({ n: COUNT }).from(w.vacancies).where(SALARY_DUE)),
      items: async (db, _p, limit, link) => (await db.select().from(w.vacancies).where(SALARY_DUE).orderBy(asc(w.vacancies.id)).limit(limit)).map((v: any) => ({
        id: v.id, title: v.title, at: iso(v.updatedAt), detail: `${salaryFigure(v)} · ${place(v)}${v.international ? ' · international' : ''}`,
        href: link(`/admin/hiring?view=vacancy&id=${v.id}`),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.vacancies.id }).from(w.vacancies).where(SALARY_DUE).orderBy(asc(w.vacancies.id)).limit(limit)).map((r: any) => r.id),
      approve: (db, ctx, ids) => each(ids, (id) => approveSalary(db, ctx, id)),
    },
    {
      key: 'pay-scales', group: 'Recruitment', label: 'Pay scales to approve', icon: 'globe', path: '/admin/hiring?view=pay',
      visible: (p) => canAnywhere(p, 'hiring:read'), canApprove: (p) => isSuperAdmin(p), approveLabel: 'Approve',
      readFirst: 'Pay scales are the Chief Executive\'s to approve.',
      count: (db) => n(db.select({ n: COUNT }).from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed'))),
      items: async (db, _p, limit, link) => (await db.select().from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed')).orderBy(asc(w.recruitmentPayScales.id)).limit(limit)).map((x: any) => ({
        id: x.id, title: `${LEVELS[x.level as keyof typeof LEVELS] ?? x.level}${x.departmentCode ? ` · ${x.departmentCode}` : ''}`, at: iso(x.updatedAt),
        detail: `${money(Number(x.minMinor), x.currency)}${x.maxMinor != null ? ` – ${money(Number(x.maxMinor), x.currency)}` : ' and above'} a ${x.period} · ${x.appliesTo === 'all' ? 'every post at this level' : 'international posts'}`,
        href: link('/admin/hiring?view=pay'),
      })),
      ids: async (db, _p, limit) => (await db.select({ id: w.recruitmentPayScales.id }).from(w.recruitmentPayScales).where(eq(w.recruitmentPayScales.status, 'proposed')).limit(limit)).map((r: any) => r.id),
      approve: async (db, ctx, ids) => ({ approved: (await approvePayScales(db, ctx, ids)).approved, failed: [] }),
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
      key: 'legal', group: 'Governance', label: 'Legal pages and documents to publish', icon: 'scale', path: '/admin/governance',
      visible: (p) => canAnywhere(p, 'content:write'),
      readFirst: 'A legal page goes out under the federation\'s name: read it, then publish it on the governance desk.',
      count: async (db) => (await legalWork(db)).length,
      items: async (db, _p, limit, link) => (await legalWork(db)).slice(0, limit).map((x) => ({ ...x, href: link('/admin/governance') })),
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

/** Legal pages with nothing published, and document versions waiting to be published. */
async function legalWork(db: DB): Promise<Array<Omit<CentreItem, 'href'>>> {
  const { LEGAL_PAGES, publishedDocument } = await import('./public-documents');
  const out: Array<Omit<CentreItem, 'href'>> = [];
  for (const page of LEGAL_PAGES) {
    if (!(await publishedDocument(db, page.code))) out.push({ id: page.code, title: page.label, at: null, detail: `${page.path} is not published yet — a draft is waiting on the governance desk` });
  }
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
export async function approveInSection(db: DB, ctx: AuditContext, key: string, ids: number[] = []) {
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
