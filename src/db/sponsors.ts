// Event sponsors and sponsorship packages: the office's desk (/admin/sponsors)
// and the public event page read and write them here (drizzle/0127).
//
// A sponsor is a DRAFT until somebody with competition:write publishes it, with
// one press: a name and a logo on an event page say that this organisation
// backs the event, so nothing appears there by itself. A package is the offer
// the event makes to sponsors; its price is the office's, or "on request".
import { and, asc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import { eventSponsors, sponsorshipPackages } from './sponsors.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '../lib/rbac';
import { isSponsorCategory, categoryOrder, safeLogoUrl, safeWebsite, parseBigRupees, isPartnerCategory, isPartnerTier, tierOrder } from '../lib/sponsors';

type DB = any;

export class SponsorError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'SponsorError';
  }
}

export interface SponsorView { id: number; name: string; category: string; tier: string | null; logoUrl: string | null; website: string | null; tagline: string | null; sortOrder: number; status: string }
export interface PackageView { id: number; category: string; title: string; pricePaise: number | null; benefits: string[]; slots: number | null; sortOrder: number; status: string }

const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const sponsorView = (r: any): SponsorView => ({
  id: r.id, name: r.name, category: r.category, tier: r.tier ?? null, logoUrl: r.logoUrl ?? null, website: r.website ?? null, tagline: r.tagline ?? null,
  sortOrder: Number(r.sortOrder) || 0, status: r.status,
});
const packageView = (r: any): PackageView => ({
  id: r.id, category: r.category, title: r.title, pricePaise: r.pricePaise == null ? null : Number(r.pricePaise),
  benefits: Array.isArray(r.benefits) ? r.benefits.filter((b: unknown) => typeof b === 'string') : [],
  slots: r.slots ?? null, sortOrder: Number(r.sortOrder) || 0, status: r.status,
});
const bySponsorOrder = (a: SponsorView, b: SponsorView) => categoryOrder(a.category) - categoryOrder(b.category) || tierOrder(a.tier) - tierOrder(b.tier) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
const byPackageOrder = (a: PackageView, b: PackageView) => a.sortOrder - b.sortOrder || categoryOrder(a.category) - categoryOrder(b.category);

// ─── Public ──────────────────────────────────────────────────────────────────

/** The published sponsors and packages of one event, in the page's order. One read each. */
export async function publicSponsorship(db: DB, eventId: number): Promise<{ sponsors: SponsorView[]; packages: PackageView[] }> {
  const [sponsors, packages] = await Promise.all([
    db.select().from(eventSponsors).where(and(eq(eventSponsors.eventId, eventId), eq(eventSponsors.status, 'published'))),
    db.select().from(sponsorshipPackages).where(and(eq(sponsorshipPackages.eventId, eventId), eq(sponsorshipPackages.status, 'published'))),
  ]);
  return { sponsors: sponsors.map(sponsorView).sort(bySponsorOrder), packages: packages.map(packageView).sort(byPackageOrder) };
}

/** Published sponsors grouped by category and level, title sponsor first; a category's official partner before its co-sponsors and associates. */
export function groupSponsors(sponsors: SponsorView[]): Array<{ category: string; tier: string | null; sponsors: SponsorView[] }> {
  const out: Array<{ category: string; tier: string | null; sponsors: SponsorView[] }> = [];
  const levelOf = (sp: SponsorView) => (isPartnerCategory(sp.category) && sp.tier && sp.tier !== 'official' ? sp.tier : null);
  for (const sp of [...sponsors].sort(bySponsorOrder)) {
    const last = out[out.length - 1];
    if (last && last.category === sp.category && last.tier === levelOf(sp)) last.sponsors.push(sp);
    else out.push({ category: sp.category, tier: levelOf(sp), sponsors: [sp] });
  }
  return out;
}

// ─── The office's desk ───────────────────────────────────────────────────────

/** Events the desk can attach sponsors to: every event that is not a draft, the league first. */
export async function sponsorableEvents(db: DB): Promise<Array<{ id: number; code: string; title: string; seriesCode: string | null; startsOn: string | null }>> {
  const rows = await db.select({ id: s.competitionEvents.id, code: s.competitionEvents.code, title: s.competitionEvents.title, seriesCode: s.competitionEvents.seriesCode, startsOn: s.competitionEvents.startsOn, status: s.competitionEvents.status })
    .from(s.competitionEvents).orderBy(asc(s.competitionEvents.startsOn));
  return rows
    .filter((r: any) => r.status !== 'draft' && r.status !== 'archived')
    .sort((a: any, b: any) => Number(b.seriesCode === 'NKL') - Number(a.seriesCode === 'NKL'))
    .map((r: any) => ({ id: r.id, code: r.code, title: r.title, seriesCode: r.seriesCode ?? null, startsOn: r.startsOn ? String(r.startsOn) : null }));
}

export async function deskSponsorship(db: DB, ctx: AuditContext, eventId: number): Promise<{ sponsors: SponsorView[]; packages: PackageView[] }> {
  assertCanAnywhere(ctx.principal, 'competition:read');
  const [sponsors, packages] = await Promise.all([
    db.select().from(eventSponsors).where(eq(eventSponsors.eventId, eventId)),
    db.select().from(sponsorshipPackages).where(eq(sponsorshipPackages.eventId, eventId)),
  ]);
  return { sponsors: sponsors.map(sponsorView).sort(bySponsorOrder), packages: packages.map(packageView).sort(byPackageOrder) };
}

async function eventExists(db: DB, eventId: number) {
  if (!Number.isInteger(eventId) || eventId <= 0) throw new SponsorError('unknown_event', 'Choose the event first.');
  const [e] = await db.select({ id: s.competitionEvents.id }).from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!e) throw new SponsorError('unknown_event', 'That event does not exist.');
}

/** Add a sponsor (as a draft), or change one. */
export async function saveSponsor(db: DB, ctx: AuditContext, input: Record<string, unknown>): Promise<SponsorView> {
  assertCanAnywhere(ctx.principal, 'competition:write');
  const eventId = Number(input.eventId);
  await eventExists(db, eventId);
  const name = text(input.name, 120);
  if (name.length < 2) throw new SponsorError('invalid', 'Give the sponsor’s name.');
  const category = text(input.category, 40);
  if (!isSponsorCategory(category)) throw new SponsorError('invalid', 'Choose the kind of sponsor or partner.');
  const logoRaw = text(input.logoUrl, 600);
  const logoUrl = safeLogoUrl(logoRaw);
  if (logoRaw && !logoUrl) throw new SponsorError('invalid', 'The logo must be uploaded here, or be an https address.');
  const siteRaw = text(input.website, 300);
  const website = safeWebsite(siteRaw);
  if (siteRaw && !website) throw new SponsorError('invalid', 'The website must be an https address, for example https://example.com.');
  const tagline = text(input.tagline, 140) || null;
  const sortOrder = Math.max(0, Math.min(999, Math.round(Number(input.sortOrder) || 0)));
  // A level inside a partner category: official (stored as null), co-sponsor or associate.
  const tierRaw = text(input.tier, 20);
  if (tierRaw && !isPartnerTier(tierRaw)) throw new SponsorError('invalid', 'Choose the official partner, co-sponsor or associate.');
  const tier = isPartnerCategory(category) && tierRaw && tierRaw !== 'official' ? tierRaw : null;
  const values = { eventId, name, category, tier, logoUrl, website, tagline, sortOrder, updatedAt: new Date() };

  const id = Number(input.id);
  if (Number.isInteger(id) && id > 0) {
    const [old] = await db.select().from(eventSponsors).where(eq(eventSponsors.id, id)).limit(1);
    if (!old) throw new SponsorError('not_found', 'That sponsor is no longer listed.');
    const [row] = await db.update(eventSponsors).set(values).where(eq(eventSponsors.id, id)).returning();
    await writeAudit(db, ctx, { entityType: 'event_sponsor', entityId: id, action: 'update', oldValue: sponsorView(old), newValue: sponsorView(row) });
    return sponsorView(row);
  }
  const [row] = await db.insert(eventSponsors).values({ ...values, status: 'draft', createdByUserId: ctx.principal.userId ?? null }).returning();
  await writeAudit(db, ctx, { entityType: 'event_sponsor', entityId: row.id, action: 'create', newValue: sponsorView(row) });
  return sponsorView(row);
}

/** Publish or take down a sponsor: one press. */
export async function setSponsorStatus(db: DB, ctx: AuditContext, id: number, status: 'published' | 'draft'): Promise<SponsorView> {
  assertCanAnywhere(ctx.principal, 'competition:write');
  const [old] = await db.select().from(eventSponsors).where(eq(eventSponsors.id, id)).limit(1);
  if (!old) throw new SponsorError('not_found', 'That sponsor is no longer listed.');
  const [row] = await db.update(eventSponsors)
    .set({ status, publishedAt: status === 'published' ? new Date() : null, updatedAt: new Date() })
    .where(eq(eventSponsors.id, id)).returning();
  await writeAudit(db, ctx, { entityType: 'event_sponsor', entityId: id, action: status === 'published' ? 'approve' : 'revoke', oldValue: { status: old.status }, newValue: { status } });
  return sponsorView(row);
}

/** Remove a sponsor that was never published; a published one is taken down first. */
export async function deleteSponsor(db: DB, ctx: AuditContext, id: number): Promise<void> {
  assertCanAnywhere(ctx.principal, 'competition:write');
  const [old] = await db.select().from(eventSponsors).where(eq(eventSponsors.id, id)).limit(1);
  if (!old) return;
  if (old.status === 'published') throw new SponsorError('published', 'Take the sponsor down first; then it can be removed.');
  await db.delete(eventSponsors).where(eq(eventSponsors.id, id));
  await writeAudit(db, ctx, { entityType: 'event_sponsor', entityId: id, action: 'delete', oldValue: sponsorView(old) });
}

/** Add or change a sponsorship package. A price typed as "20 crore", "75 lakh" or in rupees; empty = on request. */
export async function savePackage(db: DB, ctx: AuditContext, input: Record<string, unknown>): Promise<PackageView> {
  assertCanAnywhere(ctx.principal, 'competition:write');
  const eventId = Number(input.eventId);
  await eventExists(db, eventId);
  const category = text(input.category, 40);
  if (!isSponsorCategory(category)) throw new SponsorError('invalid', 'Choose the kind of sponsorship.');
  const title = text(input.title, 120);
  if (title.length < 2) throw new SponsorError('invalid', 'Give the package a name.');
  const priceRaw = text(input.price, 40);
  const pricePaise = priceRaw ? parseBigRupees(priceRaw) : null;
  if (priceRaw && pricePaise == null) throw new SponsorError('invalid', 'Give the price as “20 crore”, “75 lakh” or a sum in rupees, or leave it empty for “on request”.');
  const benefits = String(input.benefits ?? '').split(/\r?\n/).map((b) => text(b, 200)).filter(Boolean).slice(0, 20);
  const slotsRaw = text(input.slots, 6);
  const slots = slotsRaw ? Math.round(Number(slotsRaw)) : null;
  if (slots != null && (!Number.isInteger(slots) || slots < 1 || slots > 999)) throw new SponsorError('invalid', 'Slots must be a whole number from 1 to 999, or empty.');
  const status = input.status === 'hidden' ? 'hidden' : 'published';
  const sortOrder = Math.max(0, Math.min(999, Math.round(Number(input.sortOrder) || 0)));
  const values = { eventId, category, title, pricePaise, benefits, slots, status, sortOrder, updatedByUserId: ctx.principal.userId ?? null, updatedAt: new Date() };

  const id = Number(input.id);
  if (Number.isInteger(id) && id > 0) {
    const [old] = await db.select().from(sponsorshipPackages).where(eq(sponsorshipPackages.id, id)).limit(1);
    if (!old) throw new SponsorError('not_found', 'That package is no longer listed.');
    const [row] = await db.update(sponsorshipPackages).set(values).where(eq(sponsorshipPackages.id, id)).returning();
    await writeAudit(db, ctx, { entityType: 'sponsorship_package', entityId: id, action: 'update', oldValue: packageView(old), newValue: packageView(row) });
    return packageView(row);
  }
  const [row] = await db.insert(sponsorshipPackages).values(values).returning();
  await writeAudit(db, ctx, { entityType: 'sponsorship_package', entityId: row.id, action: 'create', newValue: packageView(row) });
  return packageView(row);
}

/** How many draft sponsors are waiting to be published, for the approval centre. */
export async function draftSponsorCount(db: DB): Promise<number> {
  const rows = await db.select({ id: eventSponsors.id }).from(eventSponsors).where(inArray(eventSponsors.status, ['draft']));
  return rows.length;
}
