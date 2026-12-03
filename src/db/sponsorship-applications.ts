// Applications for an event's sponsorships and partnerships (drizzle/0130),
// sent from each package's own page and answered by the office on
// /admin/sponsors (owner, 3 December 2026).
//
// An application commits nobody to anything. It is the start of a
// conversation: the office replies, sends the proposal and the agreement, and
// invoices once it is signed. Agreeing here does not put the sponsor on the
// event page; the office adds and publishes the sponsor there (src/db/sponsors.ts).
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import * as s from './schema';
import { sponsorshipApplications, sponsorshipPackages } from './sponsors.schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '../lib/rbac';
import { safeWebsite, CONTRIBUTION_OPTIONS, BUDGET_OPTIONS, OBJECTIVE_OPTIONS } from '../lib/sponsors';

type DB = any;

export class SponsorshipApplicationError extends Error {
  constructor(public code: string, message: string, public field?: string) {
    super(message);
    this.name = 'SponsorshipApplicationError';
  }
}

export const APPLICATION_STATUSES = ['new', 'in_discussion', 'agreed', 'declined', 'withdrawn'] as const;
export type ApplicationStatus = typeof APPLICATION_STATUSES[number];
export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  new: 'New', in_discussion: 'In discussion', agreed: 'Agreed', declined: 'Declined', withdrawn: 'Withdrawn',
};

/** The events whose packages may be applied for: announced, open, or running. */
const APPLY_STATUSES = ['published', 'registration_open', 'registration_closed', 'check_in', 'live'];

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);

/** "+91 98765 43210", "098765-43210" → "+919876543210"; null when it is not a telephone number. */
export function normalisePhone(input: unknown): string | null {
  const raw = clean(input, 40);
  if (!raw) return null;
  const plus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (plus) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  // An Indian number written the way it is said: 10 digits, or with a leading 0 or 91.
  const local = digits.replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(local)) return `+91${local}`;
  if (/^91[6-9]\d{9}$/.test(local)) return `+${local}`;
  return local.length >= 8 && local.length <= 15 ? `+${local}` : null;
}

const EMAIL = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;
const GSTIN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]Z[0-9A-Z]$/;

export interface SponsorshipApplicationInput {
  eventId: number;
  packageId: number;
  organisation: unknown;
  contactName: unknown;
  designation?: unknown;
  email?: unknown;
  phone: unknown;
  city?: unknown;
  website?: unknown;
  industry?: unknown;
  gstin?: unknown;
  contribution?: unknown;
  budget?: unknown;
  objectives?: unknown;
  message?: unknown;
}

/**
 * Record an application for one published package of a public event.
 * The same telephone number applying for the same package again within a day
 * gets its first reference back, so a double press makes one application.
 */
export async function submitSponsorshipApplication(db: DB, input: SponsorshipApplicationInput, now = new Date()): Promise<{ ref: string; created: boolean }> {
  const eventId = Number(input.eventId);
  const packageId = Number(input.packageId);
  if (!Number.isInteger(eventId) || !Number.isInteger(packageId)) throw new SponsorshipApplicationError('unknown_package', 'That sponsorship is not offered.');
  const [pkg] = await db.select({ p: sponsorshipPackages, status: s.competitionEvents.status })
    .from(sponsorshipPackages)
    .innerJoin(s.competitionEvents, eq(s.competitionEvents.id, sponsorshipPackages.eventId))
    .where(and(eq(sponsorshipPackages.id, packageId), eq(sponsorshipPackages.eventId, eventId)))
    .limit(1);
  if (!pkg || pkg.p.status !== 'published' || !APPLY_STATUSES.includes(pkg.status)) {
    throw new SponsorshipApplicationError('unknown_package', 'That sponsorship is not open for applications.');
  }

  const organisation = clean(input.organisation, 160);
  if (organisation.length < 2) throw new SponsorshipApplicationError('invalid', 'Give the name of your company or organisation.', 'organisation');
  const contactName = clean(input.contactName, 120);
  if (contactName.length < 2) throw new SponsorshipApplicationError('invalid', 'Give the name of the person the office should speak to.', 'contactName');
  const phone = normalisePhone(input.phone);
  if (!phone) throw new SponsorshipApplicationError('invalid', 'Give a mobile number the office can call, for example 98765 43210.', 'phone');
  const emailRaw = clean(input.email, 254).toLowerCase();
  if (emailRaw && !EMAIL.test(emailRaw)) throw new SponsorshipApplicationError('invalid', 'That email address does not look right.', 'email');
  const siteRaw = clean(input.website, 300);
  const website = siteRaw ? safeWebsite(siteRaw) : null;
  if (siteRaw && !website) throw new SponsorshipApplicationError('invalid', 'Give the website as an address, for example example.com.', 'website');
  const gstinRaw = clean(input.gstin, 20).toUpperCase().replace(/\s/g, '');
  if (gstinRaw && !GSTIN.test(gstinRaw)) throw new SponsorshipApplicationError('invalid', 'A GSTIN has 15 characters, for example 20ABCDE1234F1Z5. Leave it empty if you do not have it to hand.', 'gstin');
  const contribution = clean(input.contribution, 20);
  if (contribution && !CONTRIBUTION_OPTIONS.some((o) => o.value === contribution)) throw new SponsorshipApplicationError('invalid', 'Choose how you would sponsor.', 'contribution');
  const budget = clean(input.budget, 20);
  if (budget && !BUDGET_OPTIONS.some((o) => o.value === budget)) throw new SponsorshipApplicationError('invalid', 'Choose a budget from the list, or leave it empty.', 'budget');
  const objectivesIn = Array.isArray(input.objectives) ? input.objectives : input.objectives == null || input.objectives === '' ? [] : [input.objectives];
  const objectives = [...new Set(objectivesIn.map((o) => clean(o, 30)))].filter((o) => OBJECTIVE_OPTIONS.some((x) => x.value === o));

  // One application per number and package a day: a double press, a refresh.
  const since = new Date(now.getTime() - 24 * 3600 * 1000);
  const [dup] = await db.select({ ref: sponsorshipApplications.ref }).from(sponsorshipApplications)
    .where(and(eq(sponsorshipApplications.phone, phone), eq(sponsorshipApplications.packageId, packageId), gt(sponsorshipApplications.createdAt, since)))
    .limit(1);
  if (dup) return { ref: dup.ref, created: false };

  const ref = await allocateFederationId(db, 'SPN', now.getFullYear());
  await db.insert(sponsorshipApplications).values({
    ref, eventId, packageId, category: pkg.p.category, packageTitle: pkg.p.title,
    organisation, contactName, designation: clean(input.designation, 120) || null,
    email: emailRaw || null, phone, city: clean(input.city, 100) || null, website,
    industry: clean(input.industry, 120) || null, gstin: gstinRaw || null,
    contribution: contribution || null, budget: budget || null, objectives,
    message: cleanBlock(input.message, 2000) || null,
    createdAt: now, updatedAt: now,
  });
  return { ref, created: true };
}

export interface ApplicationView {
  id: number; ref: string; eventId: number; packageId: number | null; category: string; packageTitle: string;
  organisation: string; contactName: string; designation: string | null; email: string | null; phone: string;
  city: string | null; website: string | null; industry: string | null; gstin: string | null;
  contribution: string | null; budget: string | null; objectives: string[]; message: string | null;
  status: ApplicationStatus; officeNote: string | null; createdAt: string; decidedAt: string | null;
}

const view = (r: any): ApplicationView => ({
  id: r.id, ref: r.ref, eventId: r.eventId, packageId: r.packageId ?? null, category: r.category, packageTitle: r.packageTitle,
  organisation: r.organisation, contactName: r.contactName, designation: r.designation ?? null, email: r.email ?? null, phone: r.phone,
  city: r.city ?? null, website: r.website ?? null, industry: r.industry ?? null, gstin: r.gstin ?? null,
  contribution: r.contribution ?? null, budget: r.budget ?? null,
  objectives: Array.isArray(r.objectives) ? r.objectives.filter((o: unknown) => typeof o === 'string') : [],
  message: r.message ?? null, status: r.status, officeNote: r.officeNote ?? null,
  createdAt: new Date(r.createdAt).toISOString(), decidedAt: r.decidedAt ? new Date(r.decidedAt).toISOString() : null,
});

/** The office's list for one event, newest first; open ones first. */
export async function deskSponsorshipApplications(db: DB, ctx: AuditContext, eventId: number): Promise<ApplicationView[]> {
  assertCanAnywhere(ctx.principal, 'competition:read');
  const rows = await db.select().from(sponsorshipApplications)
    .where(eq(sponsorshipApplications.eventId, eventId))
    .orderBy(desc(sponsorshipApplications.createdAt))
    .limit(300);
  const open = (st: string) => (st === 'new' ? 0 : st === 'in_discussion' ? 1 : 2);
  return rows.map(view).sort((a: ApplicationView, b: ApplicationView) => open(a.status) - open(b.status));
}

/** Move an application on: in discussion, agreed, declined or withdrawn, with an optional note. */
export async function setSponsorshipApplicationStatus(db: DB, ctx: AuditContext, id: number, status: unknown, note?: unknown): Promise<ApplicationView> {
  assertCanAnywhere(ctx.principal, 'competition:write');
  if (!APPLICATION_STATUSES.includes(status as ApplicationStatus) || status === 'new') {
    throw new SponsorshipApplicationError('invalid', 'Choose in discussion, agreed, declined or withdrawn.');
  }
  const [old] = await db.select().from(sponsorshipApplications).where(eq(sponsorshipApplications.id, id)).limit(1);
  if (!old) throw new SponsorshipApplicationError('not_found', 'That application is no longer listed.');
  const officeNote = note === undefined ? old.officeNote : (cleanBlock(note, 1000) || null);
  const now = new Date();
  const [row] = await db.update(sponsorshipApplications)
    .set({ status: status as string, officeNote, decidedByUserId: ctx.principal.userId ?? null, decidedAt: now, updatedAt: now })
    .where(eq(sponsorshipApplications.id, id)).returning();
  await writeAudit(db, ctx, {
    entityType: 'sponsorship_application', entityId: id, action: 'update',
    oldValue: { status: old.status, officeNote: old.officeNote ?? null }, newValue: { status, officeNote },
  });
  return view(row);
}

/** How many applications are waiting for a first reply, across events. */
export async function newSponsorshipApplicationCount(db: DB): Promise<number> {
  const rows = await db.select({ id: sponsorshipApplications.id }).from(sponsorshipApplications)
    .where(inArray(sponsorshipApplications.status, ['new']));
  return rows.length;
}

/** The newest applications waiting for a first reply, for the approval centre. */
export async function newSponsorshipApplications(db: DB, limit: number): Promise<ApplicationView[]> {
  const rows = await db.select().from(sponsorshipApplications)
    .where(eq(sponsorshipApplications.status, 'new'))
    .orderBy(desc(sponsorshipApplications.createdAt)).limit(limit);
  return rows.map(view);
}
