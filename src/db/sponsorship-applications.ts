// Applications for an event's sponsorships and partnerships (drizzle/0130),
// sent from each package's own page and answered by the office on
// /admin/sponsors (owner, 3 December 2026).
//
// An application commits nobody to anything. It is the start of a
// conversation: the office replies, sends the proposal and the agreement, and
// invoices once it is signed. Agreeing here does not put the sponsor on the
// event page; the office adds and publishes the sponsor there (src/db/sponsors.ts).
import crypto from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import * as s from './schema';
import { sponsorshipApplications, sponsorshipPackages, eventSponsors } from './sponsors.schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { createOrder, federationToday } from './orders';
import { assertNoPaymentInFlight } from './payment-guard';
import { assertCanAnywhere } from '../lib/rbac';
import {
  safeWebsite, CONTRIBUTION_OPTIONS, BUDGET_OPTIONS, OBJECTIVE_OPTIONS,
  isPartnerCategory, isPartnerTier, packageAvailability, confirmationApplies, sponsorLabel,
} from '../lib/sponsors';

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
  /** In a partner category: official, co_sponsor or associate. */
  tier?: unknown;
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
export async function submitSponsorshipApplication(db: DB, input: SponsorshipApplicationInput, now = new Date()): Promise<{ ref: string; created: boolean; accessToken: string | null }> {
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

  // The level, in a partner category: the official place while it is open, or
  // a co-sponsor or associate of the category beside it.
  let tier: string | null = null;
  if (isPartnerCategory(pkg.p.category)) {
    const tierRaw = clean(input.tier, 20) || 'official';
    if (!isPartnerTier(tierRaw)) throw new SponsorshipApplicationError('invalid', 'Choose the official partner, co-sponsor or associate.', 'tier');
    const holders = await db.select({ name: eventSponsors.name, category: eventSponsors.category, tier: eventSponsors.tier }).from(eventSponsors)
      .where(and(eq(eventSponsors.eventId, eventId), eq(eventSponsors.category, pkg.p.category), eq(eventSponsors.status, 'published')));
    const avail = packageAvailability({ category: pkg.p.category, slots: pkg.p.slots ?? null, benefits: Array.isArray(pkg.p.benefits) ? pkg.p.benefits : [] }, holders);
    if (!avail.tiersOpen.includes(tierRaw)) {
      throw new SponsorshipApplicationError('invalid', `The official place is taken; apply as ${sponsorLabel(pkg.p.category, 'co_sponsor')} or ${sponsorLabel(pkg.p.category, 'associate')}.`, 'tier');
    }
    tier = tierRaw;
  }

  // One application per number and package a day: a double press, a refresh.
  const since = new Date(now.getTime() - 24 * 3600 * 1000);
  const [dup] = await db.select({ ref: sponsorshipApplications.ref, accessToken: sponsorshipApplications.accessToken }).from(sponsorshipApplications)
    .where(and(eq(sponsorshipApplications.phone, phone), eq(sponsorshipApplications.packageId, packageId), gt(sponsorshipApplications.createdAt, since)))
    .limit(1);
  if (dup) return { ref: dup.ref, created: false, accessToken: dup.accessToken ?? null };

  const ref = await allocateFederationId(db, 'SPN', now.getFullYear());
  const accessToken = crypto.randomBytes(24).toString('base64url');
  await db.insert(sponsorshipApplications).values({
    ref, eventId, packageId, category: pkg.p.category, tier, packageTitle: pkg.p.title, accessToken,
    organisation, contactName, designation: clean(input.designation, 120) || null,
    email: emailRaw || null, phone, city: clean(input.city, 100) || null, website,
    industry: clean(input.industry, 120) || null, gstin: gstinRaw || null,
    contribution: contribution || null, budget: budget || null, objectives,
    message: cleanBlock(input.message, 2000) || null,
    createdAt: now, updatedAt: now,
  });
  return { ref, created: true, accessToken };
}

// ─── The confirmation payment (owner, 3 December 2026) ──────────────────────
//
// "They can submit 4,50,000 for the confirmation, rest in the mentioned
// invoice." The amount is a fee in the register (sponsorship.confirmation,
// src/data/fee-additions-2026-11-08.ts), so the order is priced by the server
// like every other fee and the receipt comes from the payment provider's
// confirmation, never from the browser. It is adjusted against the invoice.

export const CONFIRMATION_FEE_CODE = 'sponsorship.confirmation';

/** The confirmation amount in force today, in paise; null while the office has not put it on sale. */
export async function confirmationFee(db: DB, now = new Date()): Promise<number | null> {
  const today = federationToday(now);
  const [fee] = await db.select({ amountPaise: s.feeSchedule.amountPaise }).from(s.feeSchedule)
    .where(and(
      eq(s.feeSchedule.code, CONFIRMATION_FEE_CODE),
      eq(s.feeSchedule.active, true),
      lte(s.feeSchedule.effectiveFrom, today),
      or(isNull(s.feeSchedule.effectiveTo), gte(s.feeSchedule.effectiveTo, today)),
    ))
    .orderBy(desc(s.feeSchedule.effectiveFrom)).limit(1);
  return fee ? Number(fee.amountPaise) : null;
}

/** Confirmation payments that went through, by application: the order and when it was paid. */
export async function confirmationPayments(db: DB, applicationIds: number[]): Promise<Map<number, { orderNo: string; paidAt: string; amountPaise: number }>> {
  const out = new Map<number, { orderNo: string; paidAt: string; amountPaise: number }>();
  if (!applicationIds.length) return out;
  const rows: any[] = await db.select({ refId: s.orderLines.refId, orderNo: s.orders.orderNo, paidAt: s.orders.paidAt, amountPaise: s.orders.totalPaise })
    .from(s.orderLines).innerJoin(s.orders, eq(s.orders.id, s.orderLines.orderId))
    .where(and(
      eq(s.orderLines.refType, 'sponsorship_application'),
      inArray(s.orderLines.refId, applicationIds),
      inArray(s.orders.status, ['paid', 'fulfilled'] as any),
    ));
  for (const r of rows) if (r.paidAt && !out.has(r.refId)) out.set(r.refId, { orderNo: r.orderNo, paidAt: new Date(r.paidAt).toISOString(), amountPaise: Number(r.amountPaise) });
  return out;
}

const sameKey = (a: string, b: string) => {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * The order for an application's confirmation payment, for the applicant who
 * holds its key. Refused once paid, once declined or withdrawn, and when the
 * package's own stated price is no more than the confirmation.
 */
export async function startSponsorshipConfirmation(db: DB, ref: unknown, key: unknown) {
  const r = clean(ref, 40);
  const k = clean(key, 80);
  const [app] = r ? await db.select().from(sponsorshipApplications).where(eq(sponsorshipApplications.ref, r)).limit(1) : [];
  if (!app || !app.accessToken || !k || !sameKey(app.accessToken, k)) {
    throw new SponsorshipApplicationError('not_found', 'That application could not be found. Use the link shown when you applied, or write to admin@mmakf.in.');
  }
  if (app.status === 'declined' || app.status === 'withdrawn') {
    throw new SponsorshipApplicationError('closed', 'This application is closed, so nothing can be paid against it. Write to admin@mmakf.in.');
  }
  if ((await confirmationPayments(db, [app.id])).has(app.id)) {
    throw new SponsorshipApplicationError('already_paid', 'The confirmation for this application is already paid.');
  }
  const amount = await confirmationFee(db);
  const [pkg] = app.packageId ? await db.select().from(sponsorshipPackages).where(eq(sponsorshipPackages.id, app.packageId)).limit(1) : [];
  if (!confirmationApplies(pkg?.pricePaise == null ? null : Number(pkg.pricePaise), amount)) {
    throw new SponsorshipApplicationError('not_offered', 'Online confirmation is not open for this package; the federation office invoices it.');
  }
  // Never a second confirmation payment while an earlier one may have taken money (brief, section 08).
  await assertNoPaymentInFlight(db, { keys: { refs: [{ refType: 'sponsorship_application', refId: app.id }] } });
  const order = await createOrder(db, null, {
    buyerName: `${app.contactName} (${app.organisation})`.slice(0, 160),
    email: app.email ?? undefined,
    phone: app.phone,
    lines: [{
      kind: 'other',
      description: `Sponsorship confirmation — ${sponsorLabel(app.category, app.tier) === app.packageTitle || !app.tier ? app.packageTitle : sponsorLabel(app.category, app.tier)}, ${app.ref} (adjusted against the invoice)`.slice(0, 300),
      feeCode: CONFIRMATION_FEE_CODE,
      refType: 'sponsorship_application',
      refId: app.id,
    }],
  });
  return { order, application: app };
}

export interface ApplicationView {
  id: number; ref: string; eventId: number; packageId: number | null; category: string; tier: string | null; packageTitle: string;
  organisation: string; contactName: string; designation: string | null; email: string | null; phone: string;
  city: string | null; website: string | null; industry: string | null; gstin: string | null;
  contribution: string | null; budget: string | null; objectives: string[]; message: string | null;
  status: ApplicationStatus; officeNote: string | null; createdAt: string; decidedAt: string | null;
  /** The confirmation payment, once it has gone through. */
  confirmation?: { orderNo: string; paidAt: string; amountPaise: number } | null;
}

const view = (r: any): ApplicationView => ({
  id: r.id, ref: r.ref, eventId: r.eventId, packageId: r.packageId ?? null, category: r.category, tier: r.tier ?? null, packageTitle: r.packageTitle,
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
  const paid = await confirmationPayments(db, rows.map((r: any) => r.id));
  return rows.map((r: any) => ({ ...view(r), confirmation: paid.get(r.id) ?? null }))
    .sort((a: ApplicationView, b: ApplicationView) => open(a.status) - open(b.status));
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
