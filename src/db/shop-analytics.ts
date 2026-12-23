// Shop statistics without tracking anybody (owner's brief, 12 November 2026,
// section 3, with its own limits: "Do not track customers across unrelated
// websites", "Do not use location more precisely than necessary", "Data
// minimisation", "Do not expose private customer behavioural data").
//
// WHAT IS RECORDED: one row per event — a product view, a search and how many
// results it had, a filter or sort used, an item saved or added, a checkout
// begun — with the product, the search words (cleaned, below), the country the
// request came from (the edge's two-letter code, never finer), where the visit
// came from (search engine, social, email, another site, direct) and the page
// it landed on.
//
// WHAT IS NOT: no cookie, no identifier, no session, no IP address, no device
// or browser details, nothing that links one event to another or to a person.
// Rows older than RETAIN_DAYS are deleted. A visitor who turns statistics off
// on /shop, or whose browser sends Global Privacy Control or Do Not Track,
// sends nothing (src/lib/shop-track.ts).
//
// Sales, revenue, refunds and payment failures are read from the orders and
// payments the federation already keeps; nothing here re-derives them.
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';

type DB = any;

export const SHOP_EVENTS = ['view', 'add', 'remove', 'wish', 'checkout', 'search', 'search_zero', 'filter', 'sort', 'compare', 'preview', 'click'] as const;
export type ShopEvent = (typeof SHOP_EVENTS)[number];
export const RETAIN_DAYS = 180;
/** A search shown publicly as "popular" must have been made at least this often, with results. */
export const POPULAR_MIN = 5;

/**
 * Search words as they may be kept: lower case, at most 60 characters, and
 * dropped altogether if they look like a person's details (an email address,
 * a phone or card number, a web address).
 */
export function cleanQuery(q: unknown): string | null {
  if (typeof q !== 'string') return null;
  const t = q.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 60);
  if (t.length < 2) return null;
  if (/@|https?:|www\.|\d{5,}|\d[\d\s-]{7,}\d/.test(t)) return null;
  return t;
}

const SEARCH_HOSTS = /(^|\.)(google|bing|duckduckgo|yahoo|yandex|baidu|ecosia|startpage|brave|perplexity|chatgpt|openai)\./;
const SOCIAL_HOSTS = /(^|\.)(facebook|fb|instagram|t\.co|twitter|x|linkedin|youtube|whatsapp|wa\.me|pinterest|reddit|telegram)\./;
/** Where a visit came from, in five words, from the referring address and campaign tags. */
export function sourceOf(referrer: unknown, utm: unknown): string {
  if (typeof utm === 'string' && /^[a-z0-9_-]{1,40}$/i.test(utm)) return /mail/i.test(utm) ? 'email' : 'campaign';
  if (typeof referrer !== 'string' || !referrer) return 'direct';
  let host = '';
  try { host = new URL(referrer).hostname.toLowerCase(); } catch { return 'direct'; }
  if (/(^|\.)mmakf\.in$/.test(host)) return 'internal';
  if (SEARCH_HOSTS.test(`${host}.`)) return 'search';
  if (SOCIAL_HOSTS.test(`${host}.`)) return 'social';
  if (/mail/.test(host)) return 'email';
  return 'referral';
}

export interface EventIn { event: string; productId?: unknown; query?: unknown; value?: unknown; landing?: unknown }

/** Record a small batch of anonymous events. Anything unrecognised is dropped, not stored. */
export async function recordEvents(db: DB, events: EventIn[], ctx: { country: string | null; source: string }) {
  const rows = events.slice(0, 20).flatMap((e) => {
    if (!(SHOP_EVENTS as readonly string[]).includes(e.event)) return [];
    const productId = Number.isInteger(Number(e.productId)) && Number(e.productId) > 0 ? Number(e.productId) : null;
    const query = e.event === 'search' || e.event === 'search_zero' ? cleanQuery(e.query) : null;
    if ((e.event === 'search' || e.event === 'search_zero') && !query) return [];
    const value = typeof e.value === 'string' ? e.value.replace(/[^\w .:/-]/g, '').slice(0, 40) || null : null;
    const landing = typeof e.landing === 'string' && /^\/[\w/.-]{0,120}$/.test(e.landing) ? e.landing : null;
    return [{ event: e.event, productId, query, value, country: ctx.country, source: ctx.source, landing }];
  });
  if (rows.length) await db.insert(s.shopEvents).values(rows);
  return rows.length;
}

/** Searches made at least POPULAR_MIN times in the last month that found something: real, never seeded. */
export async function popularSearches(db: DB, limit = 6): Promise<string[]> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db.select({ q: s.shopEvents.query, n: sql<number>`count(*)::int` }).from(s.shopEvents)
    .where(and(eq(s.shopEvents.event, 'search'), gte(s.shopEvents.createdAt, since)))
    .groupBy(s.shopEvents.query)
    .having(sql`count(*) >= ${POPULAR_MIN}`)
    .orderBy(desc(sql`count(*)`)).limit(limit);
  return rows.map((r: any) => r.q).filter(Boolean);
}

export async function purgeOldEvents(db: DB): Promise<number> {
  const cutoff = new Date(Date.now() - RETAIN_DAYS * 86_400_000);
  const gone = await db.delete(s.shopEvents).where(lt(s.shopEvents.createdAt, cutoff)).returning({ id: s.shopEvents.id });
  return gone.length;
}

const count = (rows: any[], key: string) => Object.fromEntries(rows.map((r) => [r[key] ?? '—', Number(r.n)]));

/** Everything the admin dashboard shows, for the last `days` days. */
export async function shopInsights(db: DB, principal: Principal, days = 30) {
  assertCanAnywhere(principal, 'shop:read');
  const since = new Date(Date.now() - days * 86_400_000);
  const ev = (cond: any) => and(gte(s.shopEvents.createdAt, since), cond);
  const byEvent = count(await db.select({ e: s.shopEvents.event, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(gte(s.shopEvents.createdAt, since)).groupBy(s.shopEvents.event), 'e');
  const last30 = Number((await db.select({ n: sql<number>`count(*)::int` }).from(s.shopEvents).where(gte(s.shopEvents.createdAt, new Date(Date.now() - 30 * 60_000))))[0]?.n ?? 0);
  const views = await db.select({ id: s.shopEvents.productId, name: s.products.name, n: sql<number>`count(*)::int` }).from(s.shopEvents)
    .innerJoin(s.products, eq(s.products.id, s.shopEvents.productId))
    .where(ev(eq(s.shopEvents.event, 'view'))).groupBy(s.shopEvents.productId, s.products.name).orderBy(desc(sql`count(*)`)).limit(10);
  const adds = count(await db.select({ id: s.shopEvents.productId, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(eq(s.shopEvents.event, 'add'))).groupBy(s.shopEvents.productId), 'id');
  const searches = await db.select({ q: s.shopEvents.query, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(eq(s.shopEvents.event, 'search'))).groupBy(s.shopEvents.query).orderBy(desc(sql`count(*)`)).limit(15);
  const zero = await db.select({ q: s.shopEvents.query, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(eq(s.shopEvents.event, 'search_zero'))).groupBy(s.shopEvents.query).orderBy(desc(sql`count(*)`)).limit(15);
  const filters = await db.select({ v: s.shopEvents.value, e: s.shopEvents.event, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(inArray(s.shopEvents.event, ['filter', 'sort']))).groupBy(s.shopEvents.value, s.shopEvents.event).orderBy(desc(sql`count(*)`)).limit(15);
  const countries = await db.select({ c: s.shopEvents.country, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(eq(s.shopEvents.event, 'view'))).groupBy(s.shopEvents.country).orderBy(desc(sql`count(*)`)).limit(12);
  const sources = await db.select({ src: s.shopEvents.source, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(sql`${s.shopEvents.source} <> 'internal'`)).groupBy(s.shopEvents.source).orderBy(desc(sql`count(*)`));
  const landings = await db.select({ l: s.shopEvents.landing, n: sql<number>`count(*)::int` }).from(s.shopEvents).where(ev(sql`${s.shopEvents.landing} is not null`)).groupBy(s.shopEvents.landing).orderBy(desc(sql`count(*)`)).limit(10);

  // From the federation's own records: shop orders only (lines that are products).
  const shopOrder = sql`exists (select 1 from order_lines ol where ol.order_id = ${s.orders.id} and ol.kind = 'product')`;
  // The same test for the queries below that call the table "o". PostgreSQL refuses
  // the full name once a table has a short one, so the whole report failed.
  const shopOrderO = sql`exists (select 1 from order_lines ol where ol.order_id = o.id and ol.kind = 'product')`;
  const placed = await db.select({ status: s.orders.status, n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${s.orders.totalPaise}), 0)::bigint` })
    .from(s.orders).where(and(gte(s.orders.createdAt, since), shopOrder)).groupBy(s.orders.status);
  const byStatus = Object.fromEntries(placed.map((r: any) => [r.status, { n: Number(r.n), total: Number(r.total) }]));
  const revenueByCategory = await db.execute(sql`
    SELECT coalesce(p.shop_category, 'other') AS category, count(DISTINCT o.id)::int AS orders, coalesce(sum(ol.total_paise), 0)::bigint AS paise
    FROM orders o JOIN order_lines ol ON ol.order_id = o.id
    LEFT JOIN product_variants v ON v.id = coalesce(ol.variant_id, CASE WHEN ol.ref_type = 'embroidery' THEN ol.ref_id END)
    LEFT JOIN products p ON p.id = v.product_id
    WHERE o.status IN ('paid', 'fulfilled', 'partially_refunded') AND o.paid_at >= ${since.toISOString()}::timestamptz AND ol.kind = 'product'
    GROUP BY 1 ORDER BY 3 DESC`);
  const revenueByCountry = await db.execute(sql`
    SELECT coalesce(o.presentment->>'country', 'IN') AS country, count(*)::int AS orders, coalesce(sum(o.total_paise), 0)::bigint AS paise
    FROM orders o WHERE o.status IN ('paid', 'fulfilled', 'partially_refunded') AND o.paid_at >= ${since.toISOString()}::timestamptz AND ${shopOrderO}
    GROUP BY 1 ORDER BY 3 DESC`);
  const failures = Number((await db.select({ n: sql<number>`count(*)::int` }).from(s.payments).where(and(eq(s.payments.status, 'failed'), gte(s.payments.createdAt, since))))[0]?.n ?? 0);
  const repeat = await db.execute(sql`
    SELECT count(*)::int AS n FROM (
      SELECT lower(o.email) FROM orders o WHERE o.status IN ('paid', 'fulfilled', 'partially_refunded') AND o.email IS NOT NULL AND ${shopOrderO}
      GROUP BY lower(o.email) HAVING count(*) >= 2) x`);
  const refunds = Number((await db.select({ n: sql<number>`count(*)::int` }).from(s.refunds).where(gte(s.refunds.createdAt, since)))[0]?.n ?? 0);
  const delivery = await db.execute(sql`
    SELECT o.fulfilment AS stage, count(*)::int AS n FROM orders o
    WHERE o.status IN ('paid', 'fulfilled', 'partially_refunded') AND o.paid_at >= ${since.toISOString()}::timestamptz AND ${shopOrderO} GROUP BY 1`);
  const rows = (r: any) => (Array.isArray(r) ? r : r?.rows ?? []);

  const paidN = (byStatus.paid?.n ?? 0) + (byStatus.fulfilled?.n ?? 0) + (byStatus.partially_refunded?.n ?? 0);
  const startedN = Object.values(byStatus).reduce((a: number, r: any) => a + r.n, 0);
  return {
    days, last30,
    events: byEvent,
    funnel: { views: byEvent.view ?? 0, adds: byEvent.add ?? 0, checkouts: byEvent.checkout ?? 0, ordersPlaced: startedN, ordersPaid: paidN, unpaid: startedN - paidN },
    topViewed: views.map((v: any) => ({ id: v.id, name: v.name, views: Number(v.n), adds: adds[v.id] ?? 0 })),
    searches: searches.map((r: any) => ({ q: r.q, n: Number(r.n) })),
    zeroResults: zero.map((r: any) => ({ q: r.q, n: Number(r.n) })),
    filters: filters.map((r: any) => ({ kind: r.e, value: r.v, n: Number(r.n) })),
    countries: countries.map((r: any) => ({ country: r.c, n: Number(r.n) })),
    sources: sources.map((r: any) => ({ source: r.src, n: Number(r.n) })),
    landings: landings.map((r: any) => ({ path: r.l, n: Number(r.n) })),
    revenueByCategory: rows(revenueByCategory).map((r: any) => ({ category: r.category, orders: Number(r.orders), paise: Number(r.paise) })),
    revenueByCountry: rows(revenueByCountry).map((r: any) => ({ country: r.country, orders: Number(r.orders), paise: Number(r.paise) })),
    paymentFailures: failures,
    repeatCustomers: Number(rows(repeat)[0]?.n ?? 0),
    refunds,
    delivery: rows(delivery).map((r: any) => ({ stage: r.stage, n: Number(r.n) })),
  };
}

/** "12.5%" of b that a is, or a dash when there is nothing to divide by. */
export function percentText(a: number, b: number): string {
  if (!(b > 0)) return '—';
  return `${Math.round((a * 1000) / b) / 10}%`;
}
