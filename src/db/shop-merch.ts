// Merchandising for the federation shop (owner's brief, 12 November 2026,
// section 9): featured products, product tags and order, curated "goes with"
// and "bought together" pairs, search words, campaigns, the return policy,
// and checkout reminders by consent.
//
// Every figure a buyer is shown about other buyers ("bought together", "best
// selling") comes from paid orders and is shown only above a threshold; below
// it nothing is shown, never an invented number. A campaign carries a message
// and, at most, a coupon code: what a coupon takes off is the coupon's own
// rule (src/db/offers.ts), which now stops at each product's minimum price.
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '@/lib/rbac';

type DB = any;

export class MerchError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'MerchError';
  }
}
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

// ─── Settings ───────────────────────────────────────────────────────────────

export async function getSetting<T = any>(db: DB, key: string): Promise<T | null> {
  const [row] = await db.select().from(s.shopSettings).where(eq(s.shopSettings.key, key)).limit(1);
  return (row?.value as T) ?? null;
}
async function setSetting(db: DB, ctx: AuditContext, key: string, value: unknown) {
  await db.insert(s.shopSettings).values({ key, value, updatedByUserId: ctx.principal.userId ?? null })
    .onConflictDoUpdate({ target: s.shopSettings.key, set: { value, updatedAt: new Date(), updatedByUserId: ctx.principal.userId ?? null } });
  await writeAudit(db, ctx, { entityType: 'shop_setting', entityId: key, action: 'update', newValue: value as any });
}

/** The federation shop's own return policy, as the office writes it. Null until it does. */
export interface ReturnPolicy { days: number; text: string; personalisedExcluded: boolean; buyerPaysReturn: boolean }
export const returnPolicy = (db: DB) => getSetting<ReturnPolicy>(db, 'returnPolicy');
export async function saveReturnPolicy(db: DB, ctx: AuditContext, input: { days: unknown; text: unknown; personalisedExcluded: unknown; buyerPaysReturn: unknown; clear?: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:publish');
  if (input.clear === 'on' || input.clear === true) {
    await db.delete(s.shopSettings).where(eq(s.shopSettings.key, 'returnPolicy'));
    await writeAudit(db, ctx, { entityType: 'shop_setting', entityId: 'returnPolicy', action: 'delete' });
    return;
  }
  const days = Number(String(input.days ?? '').trim());
  if (!Number.isInteger(days) || days < 0 || days > 365) throw new MerchError('invalid', 'The return window is a number of days, 0 to 365.');
  const text = clean(input.text, 800);
  if (text.length < 20) throw new MerchError('invalid', 'Write the policy in a sentence or two: what can be returned, in what condition, and how.');
  const on = (v: unknown) => v === 'on' || v === true || v === '1';
  await setSetting(db, ctx, 'returnPolicy', { days, text, personalisedExcluded: on(input.personalisedExcluded), buyerPaysReturn: on(input.buyerPaysReturn) });
}

/** The order the four categories appear in on /shop, as the office sets it. */
export const categoryOrder = async (db: DB) => (await getSetting<string[]>(db, 'categoryOrder')) ?? null;
export async function saveCategoryOrder(db: DB, ctx: AuditContext, order: string[]) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  await setSetting(db, ctx, 'categoryOrder', order.slice(0, 10));
}

// ─── Products: featured, tags, order ────────────────────────────────────────

export async function saveMerch(db: DB, ctx: AuditContext, productId: number, input: { featured: unknown; tags: unknown; sortOrder: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const tags = [...new Set(String(input.tags ?? '').toLowerCase().split(/[,\n]/).map((t) => t.trim().replace(/\s+/g, ' ')).filter((t) => t.length >= 2 && t.length <= 40))].slice(0, 20);
  const sortOrder = Number(String(input.sortOrder ?? '0').trim());
  if (!Number.isInteger(sortOrder) || sortOrder < -1000 || sortOrder > 1000) throw new MerchError('invalid', 'The order is a whole number from -1000 to 1000; lower comes first.');
  const featured = input.featured === 'on' || input.featured === true;
  await db.update(s.products).set({ featured, tags, sortOrder, updatedAt: new Date() }).where(eq(s.products.id, productId));
  await writeAudit(db, ctx, { entityType: 'product', entityId: productId, action: 'update', newValue: { featured, tags, sortOrder } });
}

// ─── Curated relations ──────────────────────────────────────────────────────

export async function relationsFrom(db: DB, productIds: number[]) {
  if (!productIds.length) return [];
  return db.select().from(s.shopRelations).where(inArray(s.shopRelations.fromProductId, productIds)).orderBy(s.shopRelations.rank);
}
export async function addRelation(db: DB, ctx: AuditContext, input: { from: unknown; to: unknown; kind: unknown; reason: unknown; rank?: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const from = Number(input.from), to = Number(input.to);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) throw new MerchError('invalid', 'Choose two different products.');
  const kind = input.kind === 'bundle' ? 'bundle' : 'related';
  const reason = clean(input.reason, 160);
  if (reason.length < 5) throw new MerchError('invalid', 'Say why they go together, in a few words the buyer will read.');
  const rank = Number.isInteger(Number(input.rank)) ? Number(input.rank) : 0;
  await db.insert(s.shopRelations).values({ fromProductId: from, toProductId: to, kind, reason, rank, createdByUserId: ctx.principal.userId ?? null })
    .onConflictDoUpdate({ target: [s.shopRelations.fromProductId, s.shopRelations.toProductId, s.shopRelations.kind], set: { reason, rank } });
  await writeAudit(db, ctx, { entityType: 'shop_relation', entityId: `${from}:${to}`, action: 'create', newValue: { kind, reason } });
}
export async function removeRelation(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  await db.delete(s.shopRelations).where(eq(s.shopRelations.id, id));
  await writeAudit(db, ctx, { entityType: 'shop_relation', entityId: id, action: 'delete' });
}

// ─── Search words ───────────────────────────────────────────────────────────

/** The office's own search words: "dobok" means "karate gi", and so on. */
export async function synonymRows(db: DB) {
  return db.select().from(s.shopSynonyms).orderBy(s.shopSynonyms.term);
}
export async function addSynonym(db: DB, ctx: AuditContext, input: { term: unknown; means: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const term = clean(input.term, 40).toLowerCase();
  const means = clean(input.means, 120).toLowerCase();
  if (!/^[a-z0-9][a-z0-9 '-]{1,39}$/.test(term) || means.length < 2) throw new MerchError('invalid', 'Give the word buyers type and what it means in the shop’s words.');
  await db.insert(s.shopSynonyms).values({ term, means, createdByUserId: ctx.principal.userId ?? null })
    .onConflictDoUpdate({ target: s.shopSynonyms.term, set: { means } });
  await writeAudit(db, ctx, { entityType: 'shop_synonym', entityId: term, action: 'create', newValue: { means } });
}
export async function removeSynonym(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  await db.delete(s.shopSynonyms).where(eq(s.shopSynonyms.id, id));
  await writeAudit(db, ctx, { entityType: 'shop_synonym', entityId: id, action: 'delete' });
}

// ─── Campaigns ──────────────────────────────────────────────────────────────

export async function listCampaigns(db: DB) {
  return db.select().from(s.shopCampaigns).orderBy(desc(s.shopCampaigns.startsAt)).limit(50);
}
/** The campaign running now for this buyer's country (or for everyone), if any. */
export async function activeCampaign(db: DB, country: string | null, now = new Date()) {
  const rows = await db.select().from(s.shopCampaigns)
    .where(and(eq(s.shopCampaigns.active, true), lte(s.shopCampaigns.startsAt, now), gte(s.shopCampaigns.endsAt, now)))
    .orderBy(desc(s.shopCampaigns.startsAt));
  return rows.find((c: any) => !c.countries?.length || (country && c.countries.includes(country))) ?? null;
}
export async function saveCampaign(db: DB, ctx: AuditContext, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const name = clean(input.name, 80);
  const message = clean(input.message, 200);
  if (name.length < 3 || message.length < 5) throw new MerchError('invalid', 'Give the campaign a name and the message buyers will see.');
  const startsAt = new Date(String(input.startsAt ?? ''));
  const endsAt = new Date(String(input.endsAt ?? ''));
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || startsAt >= endsAt) throw new MerchError('invalid', 'Give a start and an end, the end after the start.');
  const coupon = clean(input.couponCode, 30).toUpperCase();
  if (coupon) {
    const [c] = await db.select({ id: s.discountCodes.id, status: s.discountCodes.status }).from(s.discountCodes).where(eq(s.discountCodes.code, coupon)).limit(1);
    if (!c) throw new MerchError('invalid', `There is no coupon ${coupon}. Create it under Offers first.`);
  }
  const link = clean(input.linkUrl, 200);
  if (link && !/^\/[a-z0-9/_?=&#.-]*$/i.test(link)) throw new MerchError('invalid', 'The link is an address on this site, starting with /.');
  const countries = String(input.countries ?? '').toUpperCase().split(/[^A-Z]+/).filter((c) => /^[A-Z]{2}$/.test(c));
  const [row] = await db.insert(s.shopCampaigns).values({ name, message, couponCode: coupon || null, linkUrl: link || null, startsAt, endsAt, countries, active: true, createdByUserId: ctx.principal.userId ?? null }).returning();
  await writeAudit(db, ctx, { entityType: 'shop_campaign', entityId: row.id, action: 'create', newValue: { name, startsAt, endsAt, coupon: coupon || null, countries } });
  return row;
}
export async function endCampaign(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  await db.update(s.shopCampaigns).set({ active: false }).where(eq(s.shopCampaigns.id, id));
  await writeAudit(db, ctx, { entityType: 'shop_campaign', entityId: id, action: 'revoke' });
}

// ─── What paid orders say (never invented) ──────────────────────────────────

/** Below this many paid orders of a product in the window, no "best selling" order is offered. */
export const SALES_MIN = 5;
/** Below this many orders containing both, no "bought together" pair is shown. */
export const TOGETHER_MIN = 3;

const PAID_STATUSES: Array<'paid' | 'fulfilled' | 'partially_refunded'> = ['paid', 'fulfilled', 'partially_refunded'];

/** Paid orders per product over the last `days`, from order lines. */
export async function salesCounts(db: DB, days = 90): Promise<Map<number, number>> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db.select({ productId: s.productVariants.productId, n: sql<number>`count(distinct ${s.orders.id})::int` })
    .from(s.orderLines)
    .innerJoin(s.orders, eq(s.orders.id, s.orderLines.orderId))
    .innerJoin(s.productVariants, eq(s.productVariants.id, s.orderLines.variantId))
    .where(and(inArray(s.orders.status, PAID_STATUSES), gte(s.orders.paidAt, since)))
    .groupBy(s.productVariants.productId);
  return new Map(rows.map((r: any) => [r.productId, Number(r.n)]));
}

/** Products bought in the same paid orders as this one, at least TOGETHER_MIN times. */
export async function boughtTogether(db: DB, productId: number): Promise<Array<{ productId: number; n: number }>> {
  const rows = await db.execute(sql`
    SELECT b.product_id AS "productId", count(DISTINCT o.id)::int AS n
    FROM orders o
    JOIN order_lines la ON la.order_id = o.id JOIN product_variants a ON a.id = la.variant_id
    JOIN order_lines lb ON lb.order_id = o.id JOIN product_variants b ON b.id = lb.variant_id
    WHERE o.status IN ('paid', 'fulfilled', 'partially_refunded') AND a.product_id = ${productId} AND b.product_id <> ${productId}
    GROUP BY b.product_id HAVING count(DISTINCT o.id) >= ${TOGETHER_MIN}
    ORDER BY n DESC LIMIT 4`);
  const list = Array.isArray(rows) ? rows : (rows as any).rows ?? [];
  return list.map((r: any) => ({ productId: Number(r.productId), n: Number(r.n) }));
}

// ─── Checkout reminders, by consent ─────────────────────────────────────────

export interface ReminderSettings { auto: boolean }
export const reminderSettings = async (db: DB): Promise<ReminderSettings> => (await getSetting<ReminderSettings>(db, 'reminders')) ?? { auto: false };
export async function saveReminderSettings(db: DB, ctx: AuditContext, auto: boolean) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  await setSetting(db, ctx, 'reminders', { auto });
}

/**
 * Unpaid orders whose buyer asked for one reminder, between an hour and three
 * days old, not reminded yet, and not since paid for by another order from the
 * same address.
 */
export async function remindable(db: DB, now = new Date()) {
  const from = new Date(now.getTime() - 72 * 3_600_000);
  const to = new Date(now.getTime() - 3_600_000);
  const rows = await db.select().from(s.orders).where(and(
    eq(s.orders.reminderConsent, true), isNull(s.orders.reminderSentAt),
    inArray(s.orders.status, ['awaiting_payment', 'expired', 'cancelled']),
    gte(s.orders.createdAt, from), lte(s.orders.createdAt, to),
  )).orderBy(desc(s.orders.createdAt)).limit(200);
  const out: any[] = [];
  for (const o of rows) {
    if (!o.email) continue;
    const [later] = await db.select({ id: s.orders.id }).from(s.orders)
      .where(and(sql`lower(${s.orders.email}) = ${String(o.email).toLowerCase()}`, inArray(s.orders.status, PAID_STATUSES), gte(s.orders.createdAt, o.createdAt))).limit(1);
    if (!later) out.push(o);
  }
  return out;
}

/**
 * Queue the one reminder an order's buyer asked for. Marks it sent either way,
 * so it is never sent twice. It is a ROUTINE email (communication policy): it
 * waits in the email queue as low priority, so it goes out only while the
 * day's allowance has room beyond what is kept for receipts and formal mail.
 */
export async function sendReminder(db: DB, order: any): Promise<boolean> {
  const lines = await db.select({ d: s.orderLines.description, slug: s.products.slug, cat: s.products.shopCategory })
    .from(s.orderLines)
    .leftJoin(s.productVariants, eq(s.productVariants.id, s.orderLines.variantId))
    .leftJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .where(eq(s.orderLines.orderId, order.id));
  const items = lines.filter((l: any) => l.slug && l.cat).map((l: any) => `- ${l.d.split(' (')[0]}: https://www.mmakf.in/shop/${l.cat}/${l.slug}`);
  // Claim it first, so two runs cannot both send.
  const claimed = await db.update(s.orders).set({ reminderSentAt: new Date() }).where(and(eq(s.orders.id, order.id), isNull(s.orders.reminderSentAt))).returning({ id: s.orders.id });
  if (!claimed.length || !items.length) return false;
  const { transportStatus } = await import('@/lib/notifications');
  if (!transportStatus().find((t) => t.channel === 'email')?.configured) return false;
  try {
    await db.insert(s.notifications).values({
      // To the address the buyer gave with the consent, not a member record's.
      personId: null, channel: 'email',
      title: `Your MMAKF shop order ${order.orderNo} was not paid`,
      body: `Hello${order.buyerName ? ` ${String(order.buyerName).split(' ')[0]}` : ''},\n\n` +
        `Your order ${order.orderNo} was not paid, so nothing has been charged and the order was not placed.\n\n` +
        `What you chose:\n${items.join('\n')}\n\n` +
        `To order, open the shop again: https://www.mmakf.in/checkout (the basket is kept in the browser you used).\n\n` +
        `You asked for one reminder when you placed the order. This is it: you will not get another about this order. — MMAKF Shop`,
      linkUrl: '/checkout', recipientEmail: order.email, recipientName: order.buyerName ?? null,
      template: 'shop_order_unpaid', topic: 'shop', priority: 'low',
      dedupeKey: `shop-reminder:${order.id}`, status: 'queued',
    });
    return true;
  } catch {
    return false;
  }
}

/** The cron step: only when the office has switched automatic reminders on. */
export async function runReminders(db: DB): Promise<{ considered: number; queued: number } | { off: true }> {
  if (!(await reminderSettings(db)).auto) return { off: true };
  const due = await remindable(db);
  let queued = 0;
  for (const o of due.slice(0, 50)) if (await sendReminder(db, o)) queued++;
  return { considered: due.length, queued };
}


// ─── Karate-Gi embroidery settings ──────────────────────────────────────────

/** "250" or "250.50" rupees to paise; empty is "not set" (null). Digits only. */
function rupeesOrNull(v: unknown, what: string): number | null {
  const t = String(v ?? '').trim().replace(/,/g, '');
  if (!t) return null;
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new MerchError('invalid', `${what} is an amount in rupees, like 250 or 250.50.`);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

/**
 * The Gi's embroidery options and charges, as the office sets them. A charge
 * left empty is "not set": the first embroidery stays included in the uniform
 * price and the options that would cost extra are not offered.
 */
export async function saveGiSettings(db: DB, ctx: AuditContext, productId: number, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'shop:publish');
  const [p] = await db.select().from(s.products).where(eq(s.products.id, productId)).limit(1);
  const cfg: any = p?.personalisation;
  if (!p || cfg?.kind !== 'gi') throw new MerchError('invalid', 'That product is not a Karate-Gi.');
  const charges: Record<string, number> = {};
  const set = (key: string, label: string) => { const v = rupeesOrNull(input[key], label); if (v != null) charges[key] = v; };
  set('name', 'The basic name embroidery charge');
  set('large', 'The large lettering charge');
  set('extraPosition', 'The further position charge');
  set('logo', 'The club logo charge');
  set('digitisation', 'The digitisation charge');
  set('flag', 'The competition flag charge');
  set('bulkName', 'The bulk name charge');
  const bulkFrom = String(input.bulkFrom ?? '').trim();
  if (bulkFrom) {
    const n = Number(bulkFrom);
    if (!Number.isInteger(n) || n < 2 || n > 500) throw new MerchError('invalid', 'The bulk rate starts from 2 to 500 uniforms.');
    charges.bulkFrom = n;
  }
  if ((charges.bulkFrom == null) !== (charges.bulkName == null)) throw new MerchError('invalid', 'Give both the number of uniforms the bulk rate starts from and the bulk charge, or neither.');
  const on = (v: unknown) => v === 'on' || v === true || v === '1';
  const scripts = ['Latin', ...['Japanese', 'Devanagari'].filter((x) => on(input[`script${x}`]))];
  const uses = ['training', ...(on(input.useCompetition) ? ['competition'] : [])];
  const federations = String(input.federations ?? '').split(/\r?\n/).map((x) => x.trim().replace(/\s+/g, ' ')).filter((x) => x.length >= 2 && x.length <= 60).slice(0, 10);
  const next = { ...cfg, charges, scripts, uses, federations, flags: on(input.flags) };
  await db.update(s.products).set({ personalisation: next, updatedAt: new Date() }).where(eq(s.products.id, productId));
  await writeAudit(db, ctx, { entityType: 'product', entityId: productId, action: 'update', oldValue: { charges: cfg.charges ?? {}, scripts: cfg.scripts, uses: cfg.uses }, newValue: { charges, scripts, uses, federations, flags: next.flags } });
}

/** Paise as a rupee figure for an edit box: 25000 → "250"; empty when not set. */
export function rupeesText(paise: number | null | undefined): string {
  if (paise == null) return '';
  const whole = Math.floor(paise / 100);
  const part = paise % 100;
  return part ? `${whole}.${String(part).padStart(2, '0')}` : String(whole);
}
