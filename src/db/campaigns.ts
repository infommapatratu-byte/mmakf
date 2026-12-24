// The championship campaign: versions, publication, rollback, and the anonymous
// counts behind its report (owner, 23 December 2026: "Admin → National Karate
// League → Campaign Management ... preview, scheduled publishing, role-based
// permissions, approval history, audit logs and rollback").
//
// A version holds presentation only; the edition's facts are read from its own
// record each time (src/lib/nkl-campaign.ts). Drafting needs
// competition:write, publishing needs competition:sanction (the authority
// that sanctions competitions), both national. Every change is audited.

import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { can } from '@/lib/rbac';
import { NKL_SERIES, publicEdition, publicAwards, seriesEditions } from './nkl';
import { parsePlan, priceBoard, periodWindows, registrationCloses, inrPaiseFor, feeCentsAt } from './registration-pricing';
import {
  CAMPAIGN_KEY, buildFlagship, defaultCampaign, factConflicts, isMediaImage, isMediaVideo,
  type CampaignRow, type Conflict, type CountdownTo, type EditionFacts, type FlagshipView,
} from '@/lib/nkl-campaign';

type DB = any;

export class CampaignError extends Error {
  constructor(message: string, public conflicts: Conflict[] = []) {
    super(message);
    this.name = 'CampaignError';
  }
}

// ─── Reading an edition as the campaign needs it ───────────────────────────

const LIVE_EDITION = ['published', 'registration_open', 'registration_closed', 'check_in', 'live', 'results_pending', 'results_final', 'archived'];

interface EditionRaw { event: any; categories: Array<{ discipline: string }>; drawsPublished: boolean }

async function loadEdition(db: DB, code: string): Promise<EditionRaw | null> {
  const [event] = await db.select().from(s.competitionEvents)
    .where(and(eq(s.competitionEvents.code, code), eq(s.competitionEvents.seriesCode, NKL_SERIES))).limit(1);
  if (!event || !LIVE_EDITION.includes(event.status)) return null;
  const categories = await db.select({ discipline: s.eventCategories.discipline }).from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id));
  const [d] = await db.select({ id: s.draws.id }).from(s.draws)
    .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.draws.categoryId))
    .where(and(eq(s.eventCategories.eventId, event.id), isNotNull(s.draws.publishedAt))).limit(1);
  return { event, categories, drawsPublished: Boolean(d) };
}

/** The facts the campaign may state, all from the record: confirmed ones only. */
export function editionFacts(raw: EditionRaw, now: Date): EditionFacts {
  const { event, categories } = raw;
  const v = publicEdition(event);
  const ds = new Set(categories.map((c) => String(c.discipline)));
  const plan = parsePlan(event.registrationPricing);
  let board: EditionFacts['board'] = null;
  if (plan) {
    const b = priceBoard(plan, now);
    const windows = periodWindows(plan);
    const closes = registrationCloses(plan);
    const paise = new Set<number>();
    const cents = new Set<number>();
    for (const f of plan.fees.filter((x) => x.status === 'approved')) {
      windows.forEach((w) => { const c = feeCentsAt(f, w.index); cents.add(c); paise.add(inrPaiseFor(plan, c)); });
    }
    board = {
      phase: b.phase,
      current: b.current ? { key: b.current.key, label: b.current.label, endsOn: b.current.endsOn, index: b.current.index, late: b.current.late } : null,
      windowCount: windows.filter((w) => !w.late).length,
      windowEnds: windows.map((w) => w.endsOn),
      normalCloseOn: closes.normalOn,
      lateCloseOn: closes.lateOn,
      nextChangeAt: b.nextChangeAt,
      amountsPaise: [...paise],
      amountsCents: [...cents],
    };
  }
  return {
    eventId: event.id,
    code: event.code,
    title: event.title,
    editionLabel: event.editionLabel ?? null,
    status: event.status,
    start: v.confirmedStart,
    end: v.confirmedEnd,
    city: v.facts.city.confirmed ? v.facts.city.value : null,
    venue: v.facts.venue.confirmed ? v.facts.venue.value : null,
    disciplines: {
      kata: ds.has('kata') || ds.has('team_kata'),
      kumite: ds.has('kumite') || ds.has('team_kumite'),
      individual: ds.has('kata') || ds.has('kumite'),
      team: ds.has('team_kata') || ds.has('team_kumite'),
    },
    board,
    registrationClosesAt: event.registrationClosesAt ? new Date(event.registrationClosesAt).toISOString() : null,
    drawsPublished: raw.drawsPublished,
    awardPaise: publicAwards(event).filter((a) => a.kind === 'prize_money' && a.amountPaise != null).map((a) => a.amountPaise!),
  };
}

// ─── Versions ──────────────────────────────────────────────────────────────

const toRow = (r: any): CampaignRow => ({
  id: r.id, version: r.version, eventCode: r.eventCode, state: r.state,
  headline: r.headline, stripText: r.stripText, emergencyText: r.emergencyText,
  heroImage: r.heroImage, heroImageMobile: r.heroImageMobile, heroAlt: r.heroAlt, heroVideo: r.heroVideo,
  countdownTo: (r.countdownTo ?? 'start') as CountdownTo,
  showHomeTakeover: r.showHomeTakeover, showStrip: r.showStrip, showNav: r.showNav, showMobileCta: r.showMobileCta, showInvites: r.showInvites,
  seoTitle: r.seoTitle, seoDescription: r.seoDescription, shareImage: r.shareImage,
  startsAt: r.startsAt ? new Date(r.startsAt).toISOString() : null,
  endsAt: r.endsAt ? new Date(r.endsAt).toISOString() : null,
});

export interface CampaignInput {
  eventCode: string;
  headline?: string | null;
  stripText?: string | null;
  emergencyText?: string | null;
  heroImage?: string | null;
  heroImageMobile?: string | null;
  heroAlt?: string | null;
  heroVideo?: string | null;
  countdownTo?: CountdownTo;
  showHomeTakeover?: boolean;
  showStrip?: boolean;
  showNav?: boolean;
  showMobileCta?: boolean;
  showInvites?: boolean;
  seoTitle?: string | null;
  seoDescription?: string | null;
  shareImage?: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
  note?: string | null;
}

const LIMITS = { headline: 90, stripText: 120, emergencyText: 200, heroAlt: 160, seoTitle: 70, seoDescription: 170, note: 300 } as const;
const clean = (v: unknown, max: number): string | null => {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > max) throw new CampaignError(`Keep it to ${max} characters (it has ${t.length}).`);
  return t;
};

function assertNational(ctx: AuditContext, action: 'competition:write' | 'competition:sanction') {
  if (!can(ctx.principal, action)) {
    throw new CampaignError(action === 'competition:sanction'
      ? 'Publishing the campaign needs the national authority to sanction competitions.'
      : 'Changing the campaign needs national competition rights.');
  }
}

/** Save the form as a new draft version. The live version is untouched until a draft is published. */
export async function saveDraft(db: DB, ctx: AuditContext, input: CampaignInput, now = new Date()) {
  assertNational(ctx, 'competition:write');
  const code = String(input.eventCode ?? '').trim();
  const [ev] = await db.select({ id: s.competitionEvents.id }).from(s.competitionEvents)
    .where(and(eq(s.competitionEvents.code, code), eq(s.competitionEvents.seriesCode, NKL_SERIES))).limit(1);
  if (!ev) throw new CampaignError('Choose an edition of the National Karate League.');
  for (const [k, v] of [['heroImage', input.heroImage], ['heroImageMobile', input.heroImageMobile], ['shareImage', input.shareImage]] as const) {
    if (v && !isMediaImage(v)) throw new CampaignError(`${k === 'shareImage' ? 'The sharing picture' : 'A hero picture'} is a file the site serves under /media, for example /media/nkl/hero.webp.`);
  }
  if (input.heroVideo && !isMediaVideo(input.heroVideo)) throw new CampaignError('The hero video is an .mp4 or .webm file under /media.');
  const heroAlt = clean(input.heroAlt, LIMITS.heroAlt);
  if (input.heroImage && !heroAlt) throw new CampaignError('Describe the hero picture for people who cannot see it.');
  if (input.startsAt && input.endsAt && input.endsAt.getTime() <= input.startsAt.getTime()) throw new CampaignError('The campaign ends after it starts.');
  const countdownTo = (['start', 'deadline', 'none'] as const).includes(input.countdownTo as any) ? input.countdownTo! : 'start';
  const values = {
    campaignKey: CAMPAIGN_KEY,
    eventCode: code,
    state: 'draft',
    headline: clean(input.headline, LIMITS.headline),
    stripText: clean(input.stripText, LIMITS.stripText),
    emergencyText: clean(input.emergencyText, LIMITS.emergencyText),
    heroImage: input.heroImage || null,
    heroImageMobile: input.heroImageMobile || null,
    heroAlt,
    heroVideo: input.heroVideo || null,
    countdownTo,
    showHomeTakeover: input.showHomeTakeover ?? true,
    showStrip: input.showStrip ?? true,
    showNav: input.showNav ?? true,
    showMobileCta: input.showMobileCta ?? true,
    showInvites: input.showInvites ?? true,
    seoTitle: clean(input.seoTitle, LIMITS.seoTitle),
    seoDescription: clean(input.seoDescription, LIMITS.seoDescription),
    shareImage: input.shareImage || null,
    startsAt: input.startsAt ?? null,
    endsAt: input.endsAt ?? null,
    note: clean(input.note, LIMITS.note),
    createdByUserId: ctx.principal.userId ?? null,
    createdAt: now,
  };
  // The next version number, retried once if two drafts race for it.
  for (let attempt = 0; ; attempt++) {
    const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${s.siteCampaigns.version}), 0)::int` }).from(s.siteCampaigns).where(eq(s.siteCampaigns.campaignKey, CAMPAIGN_KEY));
    try {
      const [row] = await db.insert(s.siteCampaigns).values({ ...values, version: Number(n) + 1 }).returning();
      await writeAudit(db, ctx, { entityType: 'site_campaign', entityId: row.id, action: 'create', newValue: { version: row.version, eventCode: code } });
      return row;
    } catch (e) {
      if (attempt >= 1) throw e;
    }
  }
}

/** What the record says against what the version says, for the screen and for publishing. */
export async function checkCampaign(db: DB, id: number, now = new Date()): Promise<{ row: any; facts: EditionFacts | null; conflicts: Conflict[] }> {
  const [row] = await db.select().from(s.siteCampaigns).where(eq(s.siteCampaigns.id, id)).limit(1);
  if (!row) throw new CampaignError('No such campaign version.');
  const raw = await loadEdition(db, row.eventCode);
  if (!raw) return { row, facts: null, conflicts: [{ field: 'eventCode', severity: 'block', message: 'The edition is not published, so the campaign has nothing to show.' }] };
  const facts = editionFacts(raw, now);
  const conflicts = factConflicts([
    { field: 'headline', value: row.headline },
    { field: 'stripText', value: row.stripText },
    { field: 'emergencyText', value: row.emergencyText },
    { field: 'seoTitle', value: row.seoTitle },
    { field: 'seoDescription', value: row.seoDescription },
    { field: 'heroAlt', value: row.heroAlt },
  ], facts, now);
  return { row, facts, conflicts };
}

/**
 * Publish a version: it goes live (in its window) and the version that was live
 * is retired, in one transaction. Publishing a retired version again is the
 * rollback. Refused while the words disagree with the record; claims the
 * record cannot show need the publisher to say they checked them.
 */
export async function publishCampaign(db: DB, ctx: AuditContext, id: number, opts: { claimsChecked?: boolean } = {}, now = new Date()) {
  assertNational(ctx, 'competition:sanction');
  const { row, conflicts } = await checkCampaign(db, id, now);
  const blocking = conflicts.filter((c) => c.severity === 'block');
  if (blocking.length) throw new CampaignError('The campaign disagrees with the edition’s record. Correct it first.', blocking);
  const claims = conflicts.filter((c) => c.severity === 'confirm');
  if (claims.length && !opts.claimsChecked) throw new CampaignError('Confirm that the federation’s records support these words.', claims);
  if (row.state === 'published') return row;
  const published = await db.transaction(async (tx: DB) => {
    const prev = await tx.update(s.siteCampaigns).set({ state: 'retired', retiredAt: now })
      .where(and(eq(s.siteCampaigns.campaignKey, row.campaignKey), eq(s.siteCampaigns.state, 'published'))).returning({ id: s.siteCampaigns.id, version: s.siteCampaigns.version });
    const [next] = await tx.update(s.siteCampaigns)
      .set({ state: 'published', publishedAt: now, publishedByUserId: ctx.principal.userId ?? null, retiredAt: null })
      .where(eq(s.siteCampaigns.id, id)).returning();
    await writeAudit(tx, ctx, {
      entityType: 'site_campaign', entityId: id, action: 'approve',
      oldValue: prev[0] ? { liveVersion: prev[0].version } : null,
      newValue: { liveVersion: next.version, rollback: row.state === 'retired', claimsChecked: claims.length ? true : undefined },
    });
    return next;
  });
  forgetCampaign();
  return published;
}

/** Take the live version down. With nothing published, the campaign shows nowhere. */
export async function retireCampaign(db: DB, ctx: AuditContext, id: number, now = new Date()) {
  assertNational(ctx, 'competition:sanction');
  const [row] = await db.update(s.siteCampaigns).set({ state: 'retired', retiredAt: now })
    .where(and(eq(s.siteCampaigns.id, id), eq(s.siteCampaigns.state, 'published'))).returning();
  if (!row) throw new CampaignError('That version is not the live one.');
  await writeAudit(db, ctx, { entityType: 'site_campaign', entityId: id, action: 'revoke', oldValue: { liveVersion: row.version } });
  forgetCampaign();
  return row;
}

export async function campaignHistory(db: DB, limit = 50) {
  return db.select().from(s.siteCampaigns).where(eq(s.siteCampaigns.campaignKey, CAMPAIGN_KEY))
    .orderBy(desc(s.siteCampaigns.version)).limit(limit);
}

/** The audit trail of the campaign's versions, newest first. */
export async function campaignAudit(db: DB, limit = 40) {
  return db.select({
    at: s.auditEvents.at, action: s.auditEvents.action, entityId: s.auditEvents.entityId,
    actorLabel: s.auditEvents.actorLabel, reason: s.auditEvents.reason, newValue: s.auditEvents.newValue, oldValue: s.auditEvents.oldValue,
  }).from(s.auditEvents).where(eq(s.auditEvents.entityType, 'site_campaign')).orderBy(desc(s.auditEvents.at)).limit(limit);
}

// ─── What the site shows ───────────────────────────────────────────────────

/**
 * The campaign in force and its edition, kept for a minute per server: every
 * public page draws the strip, and the answer changes only when somebody
 * publishes. The view itself is worked out on each request, because the phase
 * and the countdown move with the clock.
 */
type InForce = { row: CampaignRow; raw: EditionRaw } | null;
let cache: { at: number; value: InForce; failed?: boolean } | null = null;
let pending: Promise<InForce> | null = null;
let pendingAt = 0;
const TTL_MS = 60_000;
/** After a failure or a slow answer, pages go without the campaign for this long rather than wait again. */
const FAIL_TTL_MS = 30_000;
const TIMED_OUT = Symbol('timed out');
export const forgetCampaign = () => { cache = null; pending = null; };

async function inForce(db: DB): Promise<{ row: CampaignRow; raw: EditionRaw } | null> {
  const [live] = await db.select().from(s.siteCampaigns)
    .where(and(eq(s.siteCampaigns.campaignKey, CAMPAIGN_KEY), eq(s.siteCampaigns.state, 'published'))).limit(1);
  if (live) {
    const raw = await loadEdition(db, live.eventCode);
    return raw ? { row: toRow(live), raw } : null;
  }
  // A version was published once and none is now: the office turned it off.
  // Drafts alone change nothing; the default stands until one is published.
  const [once] = await db.select({ id: s.siteCampaigns.id }).from(s.siteCampaigns)
    .where(and(eq(s.siteCampaigns.campaignKey, CAMPAIGN_KEY), isNotNull(s.siteCampaigns.publishedAt))).limit(1);
  if (once) return null;
  const editions = await seriesEditions(db);
  const current = editions.find((e: any) => !['results_final', 'archived'].includes(e.status));
  if (!current) return null;
  const raw = await loadEdition(db, current.code);
  return raw ? { row: defaultCampaign(current.code), raw } : null;
}

export async function siteFlagship(db: DB, now = new Date(), opts: { timeoutMs?: number } = {}): Promise<FlagshipView | null> {
  if (!cache || Date.now() - cache.at > (cache.failed ? FAIL_TTL_MS : TTL_MS)) {
    // One query in flight per server, however many pages ask at once.
    // A query still unanswered after 15 s is abandoned, not waited on forever.
    if (pending && Date.now() - pendingAt > 15_000) pending = null;
    if (!pending) pendingAt = Date.now();
    const mine: Promise<InForce> = pending ??= inForce(db).then(
      (value) => { cache = { at: Date.now(), value }; return value; },
      (err) => { console.error('[campaign] could not read the campaign', err?.message ?? err); cache = { at: Date.now(), value: null, failed: true }; return null; },
    ).finally(() => { if (pending === mine) pending = null; });
    if (opts.timeoutMs) {
      // A page never waits long for a promotion: a slow or unreachable database
      // means this page, and the next ones for half a minute, go without it.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<typeof TIMED_OUT>((r) => { timer = setTimeout(() => r(TIMED_OUT), opts.timeoutMs); (timer as any)?.unref?.(); });
      const got = await Promise.race([mine, late]);
      clearTimeout(timer);
      if (got === TIMED_OUT) { cache = { at: Date.now(), value: null, failed: true }; return null; }
    } else {
      await mine;
    }
  }
  const v = cache?.value ?? null;
  return v ? buildFlagship(v.row, editionFacts(v.raw, now), now) : null;
}

/** One version as it would look, for the office's preview; any state. */
export async function previewFlagship(db: DB, id: number, now = new Date()): Promise<FlagshipView | null> {
  const [row] = await db.select().from(s.siteCampaigns).where(eq(s.siteCampaigns.id, id)).limit(1);
  if (!row) return null;
  const raw = await loadEdition(db, row.eventCode);
  return raw ? buildFlagship(toRow(row), editionFacts(raw, now), now, { preview: true }) : null;
}

// ─── Anonymous counts ──────────────────────────────────────────────────────

export const CAMPAIGN_ACTIONS = [
  'hero_view', 'strip_view', 'invite_view', 'enter_view', 'compete_view', 'edition_view',
  'click_register', 'click_team', 'click_explore', 'click_sponsor', 'click_coach', 'click_strip', 'click_nav', 'click_invite', 'click_mobile_cta', 'click_other',
  // karate.net.in's band (src/components/kin/KinNklBand.astro): seen, and each of its actions.
  'kin_view', 'kin_click_register', 'kin_click_team', 'kin_click_explore', 'kin_click_sponsor', 'kin_click_coach', 'kin_click_other',
  'share_whatsapp', 'share_facebook', 'share_x', 'share_linkedin', 'share_email', 'share_copy', 'share_native', 'poster_download',
] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];

// Automated visitors: crawlers, uptime monitors, scripts and headless browsers, our own checks
// among them. "bot" only before / ; ) or at the end, so a CUBOT phone still counts.
const AUTOMATED = /bot[/;)]|bot$|crawler|spider|slurp|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|^curl\/|^wget\/|python-|node-fetch|axios\/|go-http-client|okhttp|^java\//i;

/** Whether a count is a person's who has not asked to go uncounted (Global Privacy Control, Do Not Track). */
export function countable(headers: Headers): boolean {
  if (headers.get('sec-gpc') === '1' || headers.get('dnt') === '1') return false;
  const ua = headers.get('user-agent') ?? '';
  return ua.length > 0 && !AUTOMATED.test(ua);
}

const tok = (v: unknown, max: number) => (typeof v === 'string' && new RegExp(`^[A-Za-z0-9_.-]{1,${max}}$`).test(v) ? v.toLowerCase() : '');

export async function recordMetric(db: DB, m: { action: string; source?: unknown; ref?: unknown; device?: unknown; region?: unknown }, now = new Date()) {
  if (!(CAMPAIGN_ACTIONS as readonly string[]).includes(m.action)) return false;
  const day = new Date(now.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
  const device = ['mobile', 'tablet', 'desktop'].includes(String(m.device)) ? String(m.device) : '';
  await db.insert(s.campaignMetrics).values({
    day, campaignKey: CAMPAIGN_KEY, action: m.action, source: tok(m.source, 24), ref: tok(m.ref, 32), device, region: tok(m.region, 8), n: 1,
  }).onConflictDoUpdate({
    target: [s.campaignMetrics.day, s.campaignMetrics.campaignKey, s.campaignMetrics.action, s.campaignMetrics.source, s.campaignMetrics.ref, s.campaignMetrics.device, s.campaignMetrics.region],
    set: { n: sql`${s.campaignMetrics.n} + 1` },
  });
  return true;
}

const DONE = ['confirmed', 'checked_in', 'weighed_in'];

/** The campaign's report: what the counts say, and what the entries themselves say. Never a figure that was not counted. */
export async function campaignReport(db: DB, eventId: number | null, days = 30, now = new Date()) {
  const since = new Date(now.getTime() + 5.5 * 3600000 - days * 86400000).toISOString().slice(0, 10);
  const where = and(eq(s.campaignMetrics.campaignKey, CAMPAIGN_KEY), gte(s.campaignMetrics.day, since));
  const sum = sql<number>`sum(${s.campaignMetrics.n})::int`;
  const byAction = await db.select({ action: s.campaignMetrics.action, n: sum }).from(s.campaignMetrics).where(where).groupBy(s.campaignMetrics.action);
  const bySource = await db.select({ source: s.campaignMetrics.source, action: s.campaignMetrics.action, n: sum }).from(s.campaignMetrics)
    .where(and(where, inArray(s.campaignMetrics.action, ['hero_view', 'strip_view', 'edition_view', 'click_register', 'click_team', 'enter_view', 'compete_view'])))
    .groupBy(s.campaignMetrics.source, s.campaignMetrics.action);
  const byDevice = await db.select({ device: s.campaignMetrics.device, action: s.campaignMetrics.action, n: sum }).from(s.campaignMetrics)
    .where(and(where, inArray(s.campaignMetrics.action, ['hero_view', 'strip_view', 'click_register', 'click_team', 'click_mobile_cta', 'enter_view'])))
    .groupBy(s.campaignMetrics.device, s.campaignMetrics.action);
  const byRef = await db.select({ ref: s.campaignMetrics.ref, n: sum }).from(s.campaignMetrics)
    .where(and(where, sql`${s.campaignMetrics.ref} <> ''`)).groupBy(s.campaignMetrics.ref).orderBy(desc(sum)).limit(15);
  const byRegion = await db.select({ region: s.campaignMetrics.region, n: sum }).from(s.campaignMetrics)
    .where(and(where, sql`${s.campaignMetrics.region} <> ''`)).groupBy(s.campaignMetrics.region).orderBy(desc(sum)).limit(15);
  const daily = await db.select({ day: s.campaignMetrics.day, action: s.campaignMetrics.action, n: sum }).from(s.campaignMetrics)
    .where(where).groupBy(s.campaignMetrics.day, s.campaignMetrics.action).orderBy(asc(s.campaignMetrics.day));

  let entries: { byStatus: Array<{ status: string; n: number }>; team: number; individual: number; started: number; done: number; paid: number; stale: number; byState: Array<{ state: string | null; n: number }> } | null = null;
  if (eventId) {
    const n = sql<number>`count(*)::int`;
    const byStatus = await db.select({ status: s.eventEntries.status, n }).from(s.eventEntries).where(eq(s.eventEntries.eventId, eventId)).groupBy(s.eventEntries.status);
    const kinds = await db.select({ team: sql<boolean>`${s.eventCategories.discipline} in ('team_kata','team_kumite')`, n }).from(s.eventEntries)
      .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
      .where(and(eq(s.eventEntries.eventId, eventId), inArray(s.eventEntries.status, DONE as any)))
      .groupBy(sql`${s.eventCategories.discipline} in ('team_kata','team_kumite')`);
    const dayAgo = new Date(now.getTime() - 86400000);
    const [stale] = await db.select({ n }).from(s.eventEntries)
      .where(and(eq(s.eventEntries.eventId, eventId), eq(s.eventEntries.status, 'fee_pending' as any), sql`${s.eventEntries.updatedAt} < ${dayAgo.toISOString()}`));
    const byState = await db.select({ state: s.stateUnits.state, n }).from(s.eventEntries)
      .leftJoin(s.stateUnits, eq(s.stateUnits.id, s.eventEntries.stateUnitId))
      .where(and(eq(s.eventEntries.eventId, eventId), inArray(s.eventEntries.status, DONE as any)))
      .groupBy(s.stateUnits.state).orderBy(desc(n)).limit(15);
    // Paid: an entry whose fee was taken and that the payment cleared (an active
    // entitlement, src/db/entitlements.ts). A refund revokes it; a free entry has
    // none. "Confirmed" alone is not "paid".
    const [paid] = await db.select({ n: sql<number>`count(distinct ${s.entitlements.subjectId})::int` }).from(s.entitlements)
      .innerJoin(s.eventEntries, eq(s.eventEntries.id, s.entitlements.subjectId))
      .where(and(eq(s.entitlements.subject, 'event_entry' as any), eq(s.entitlements.status, 'active' as any), eq(s.eventEntries.eventId, eventId)));
    const count = (list: string[]) => byStatus.filter((r: any) => list.includes(r.status)).reduce((t: number, r: any) => t + Number(r.n), 0);
    entries = {
      byStatus,
      team: Number(kinds.find((k: any) => k.team === true)?.n ?? 0),
      individual: Number(kinds.find((k: any) => k.team === false)?.n ?? 0),
      started: byStatus.reduce((t: number, r: any) => t + Number(r.n), 0),
      done: count(DONE),
      paid: Number(paid?.n ?? 0),
      stale: Number(stale?.n ?? 0),
      byState,
    };
  }
  return { since, days, byAction, bySource, byDevice, byRef, byRegion, daily, entries };
}

/** The public edition an address's year names (/nkl/2027): its label, else its start, else its title. */
export async function editionForYear(db: DB, year: string) {
  if (!/^20\d\d$/.test(year)) return null;
  const editions = await seriesEditions(db);
  return editions.find((e: any) => String(e.editionLabel ?? '').trim() === year)
    ?? editions.find((e: any) => String(e.startsOn ?? '').startsWith(year))
    ?? editions.find((e: any) => new RegExp(`\\b${year}\\b`).test(String(e.title ?? '')))
    ?? null;
}

/** An edition seen as the campaign would show it, whatever the campaign's state: for its poster and share block. */
export async function editionFlagship(db: DB, code: string, now = new Date()): Promise<FlagshipView | null> {
  const raw = await loadEdition(db, code);
  return raw ? buildFlagship(defaultCampaign(code), editionFacts(raw, now), now, { preview: true }) : null;
}
