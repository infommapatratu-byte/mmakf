// Reviews and questions for the federation shop (owner's brief, 12 November
// 2026: "Implement a genuine review platform").
//
// GENUINE BY CONSTRUCTION. A review can only be written against a paid order
// that contains the product and has been dispatched, by the buyer: either
// signed in as the person on the order, or holding the signed review link the
// office sends (src/lib/order-token.ts). One review per product per order.
// Every review waits for moderation before it is shown, and every review shown
// is therefore a verified purchase. Nothing here writes a review for anyone.
//
// "Do not display an average rating when insufficient verified reviews exist":
// ratingSummary() returns no average below REVIEW_MIN_FOR_AVERAGE approved
// reviews, and the structured data follows it.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '@/lib/rbac';
import { checkOrderToken, orderToken } from '@/lib/order-token';

type DB = any;

export const REVIEW_MIN_FOR_AVERAGE = 3;
/** Reports that send a shown review back to moderation. */
export const REPORTS_TO_RECHECK = 3;

export class ReviewError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'ReviewError';
  }
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, max) : '');
const DISPATCHED = new Set(['dispatched', 'delivered']);
const PAID = new Set(['paid', 'fulfilled']);

/** The signed link the office sends a buyer to review one product of one order. */
export const reviewToken = (orderNo: string, productId: number) => orderToken(orderNo, `review:${productId}`);

/** The order and product a review would be for, or a refusal saying why not. */
export async function reviewEligibility(db: DB, input: { orderNo: string; productId: number; personId?: number | null; token?: string | null }) {
  const [order] = await db.select().from(s.orders).where(eq(s.orders.orderNo, String(input.orderNo || ''))).limit(1);
  const tokenOk = order && input.token ? checkOrderToken(order.orderNo, input.token, `review:${input.productId}`) : false;
  const personOk = order && input.personId != null && order.personId === input.personId;
  if (!order || (!tokenOk && !personOk)) throw new ReviewError('not_yours', 'This review link is not valid. Use the link in your order email, or sign in and open My orders.');
  if (!PAID.has(order.status)) throw new ReviewError('not_paid', 'Reviews are written for paid orders.');
  if (!DISPATCHED.has(order.fulfilment)) throw new ReviewError('not_dispatched', 'You can review this once your order has been dispatched to you.');
  const rows = await db.select({ productId: s.productVariants.productId, name: s.products.name, slug: s.products.slug, category: s.products.shopCategory })
    .from(s.orderLines)
    .innerJoin(s.productVariants, eq(s.productVariants.id, s.orderLines.variantId))
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .where(eq(s.orderLines.orderId, order.id));
  const product = rows.find((r: any) => r.productId === input.productId);
  if (!product) throw new ReviewError('not_in_order', 'That product is not in this order.');
  const [existing] = await db.select({ id: s.shopReviews.id }).from(s.shopReviews)
    .where(and(eq(s.shopReviews.orderId, order.id), eq(s.shopReviews.productId, input.productId))).limit(1);
  return { order, product, alreadyReviewed: Boolean(existing) };
}

export async function submitReview(db: DB, input: { orderNo: string; productId: number; personId?: number | null; token?: string | null; rating: unknown; title: unknown; body: unknown; displayName: unknown }) {
  const { order, alreadyReviewed } = await reviewEligibility(db, input);
  if (alreadyReviewed) throw new ReviewError('duplicate', 'You have already reviewed this product for this order. Thank you.');
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ReviewError('invalid', 'Choose a rating from 1 to 5 stars.');
  const body = clean(input.body, 2000);
  if (body.length < 20) throw new ReviewError('invalid', 'Write at least a sentence or two about the product (20 characters or more).');
  const displayName = clean(input.displayName, 40);
  if (displayName.length < 2) throw new ReviewError('invalid', 'Give the name to show with your review (a first name is enough).');
  const title = clean(input.title, 100) || null;
  const [row] = await db.insert(s.shopReviews).values({
    productId: input.productId, orderId: order.id, personId: order.personId ?? null,
    rating, title, body, displayName, status: 'pending',
  }).returning();
  return row;
}

export interface ShownReview { id: number; rating: number; title: string | null; body: string; displayName: string; createdAt: Date; response: string | null; responseBy: string | null; helpfulCount: number }

export async function approvedReviews(db: DB, productId: number, limit = 20): Promise<ShownReview[]> {
  return db.select({
    id: s.shopReviews.id, rating: s.shopReviews.rating, title: s.shopReviews.title, body: s.shopReviews.body,
    displayName: s.shopReviews.displayName, createdAt: s.shopReviews.createdAt, response: s.shopReviews.response,
    responseBy: s.shopReviews.responseBy, helpfulCount: s.shopReviews.helpfulCount,
  }).from(s.shopReviews)
    .where(and(eq(s.shopReviews.productId, productId), eq(s.shopReviews.status, 'approved')))
    .orderBy(desc(s.shopReviews.helpfulCount), desc(s.shopReviews.createdAt))
    .limit(limit);
}

/** How many approved reviews, and their average only when there are enough to mean something. */
export async function ratingSummary(db: DB, productIds: number[]): Promise<Map<number, { count: number; average: number | null }>> {
  const out = new Map<number, { count: number; average: number | null }>();
  if (!productIds.length) return out;
  const rows = await db.select({ productId: s.shopReviews.productId, n: sql<number>`count(*)::int`, sum: sql<number>`coalesce(sum(${s.shopReviews.rating}), 0)::int` })
    .from(s.shopReviews)
    .where(and(inArray(s.shopReviews.productId, productIds), eq(s.shopReviews.status, 'approved')))
    .groupBy(s.shopReviews.productId);
  for (const r of rows) {
    const n = Number(r.n);
    out.set(r.productId, { count: n, average: n >= REVIEW_MIN_FOR_AVERAGE ? Math.round((Number(r.sum) / n) * 10) / 10 : null });
  }
  return out;
}

/** A buyer found a review helpful, or reported it. Reports send it back to moderation. */
export async function voteReview(db: DB, id: number, kind: 'helpful' | 'report') {
  const [r] = await db.select().from(s.shopReviews).where(eq(s.shopReviews.id, id)).limit(1);
  if (!r || r.status !== 'approved') throw new ReviewError('not_found', 'That review is not shown.');
  if (kind === 'helpful') {
    await db.update(s.shopReviews).set({ helpfulCount: sql`${s.shopReviews.helpfulCount} + 1` }).where(eq(s.shopReviews.id, id));
    return;
  }
  const reports = Number(r.reportCount) + 1;
  await db.update(s.shopReviews).set({ reportCount: reports, ...(reports >= REPORTS_TO_RECHECK ? { status: 'pending', moderationNote: `Sent back for checking after ${reports} reports.` } : {}) }).where(eq(s.shopReviews.id, id));
}

/** The moderation queue: waiting reviews and shown reviews that have been reported. */
export async function reviewQueue(db: DB) {
  return db.select({ r: s.shopReviews, product: s.products.name, orderNo: s.orders.orderNo })
    .from(s.shopReviews)
    .innerJoin(s.products, eq(s.products.id, s.shopReviews.productId))
    .innerJoin(s.orders, eq(s.orders.id, s.shopReviews.orderId))
    .where(sql`${s.shopReviews.status} = 'pending' OR (${s.shopReviews.status} = 'approved' AND ${s.shopReviews.reportCount} > 0)`)
    .orderBy(desc(s.shopReviews.createdAt))
    .limit(100);
}

export async function moderateReview(db: DB, ctx: AuditContext, id: number, input: { decision: unknown; note?: unknown; response?: unknown; responseBy?: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const [r] = await db.select().from(s.shopReviews).where(eq(s.shopReviews.id, id)).limit(1);
  if (!r) throw new ReviewError('not_found', 'Unknown review.');
  const decision = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : null;
  const response = clean(input.response, 1000);
  if (!decision && !response) throw new ReviewError('invalid', 'Approve or reject the review, or write a response.');
  await db.update(s.shopReviews).set({
    ...(decision ? { status: decision, moderatedByUserId: ctx.principal.userId ?? null, moderatedAt: new Date(), moderationNote: clean(input.note, 300) || null, reportCount: decision === 'approved' ? 0 : r.reportCount } : {}),
    ...(response ? { response, responseBy: clean(input.responseBy, 80) || 'MMAKF shop', responseAt: new Date() } : {}),
  }).where(eq(s.shopReviews.id, id));
  await writeAudit(db, ctx, { entityType: 'shop_review', entityId: id, action: decision === 'approved' ? 'approve' : decision === 'rejected' ? 'reject' : 'update', newValue: { decision, responded: Boolean(response) } });
}

/** For a signed-in buyer: the products of their dispatched orders they can review, by order. */
export async function reviewableForPerson(db: DB, personId: number): Promise<Map<string, Array<{ productId: number; name: string; reviewed: boolean }>>> {
  const rows = await db.select({ orderNo: s.orders.orderNo, orderId: s.orders.id, status: s.orders.status, fulfilment: s.orders.fulfilment, productId: s.products.id, name: s.products.name, category: s.products.shopCategory })
    .from(s.orders)
    .innerJoin(s.orderLines, eq(s.orderLines.orderId, s.orders.id))
    .innerJoin(s.productVariants, eq(s.productVariants.id, s.orderLines.variantId))
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .where(eq(s.orders.personId, personId));
  const done = await db.select({ orderId: s.shopReviews.orderId, productId: s.shopReviews.productId }).from(s.shopReviews).where(eq(s.shopReviews.personId, personId));
  const out = new Map<string, Array<{ productId: number; name: string; reviewed: boolean }>>();
  for (const r of rows) {
    if (!PAID.has(r.status) || !DISPATCHED.has(r.fulfilment) || !r.category) continue;
    const list = out.get(r.orderNo) ?? [];
    if (!list.some((x) => x.productId === r.productId)) list.push({ productId: r.productId, name: r.name, reviewed: done.some((d: any) => d.orderId === r.orderId && d.productId === r.productId) });
    out.set(r.orderNo, list);
  }
  return out;
}

// ─── Questions and answers ──────────────────────────────────────────────────

export async function askQuestion(db: DB, input: { productId: number; question: unknown; name?: unknown; email?: unknown }) {
  const question = clean(input.question, 500);
  if (question.length < 10) throw new ReviewError('invalid', 'Write your question in a sentence (10 characters or more).');
  const [p] = await db.select({ id: s.products.id, status: s.products.status }).from(s.products).where(eq(s.products.id, input.productId)).limit(1);
  if (!p || p.status !== 'active') throw new ReviewError('not_found', 'That product is not in the shop.');
  const email = clean(input.email, 254).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ReviewError('invalid', 'That email address does not look right. Leave it empty if you do not want the answer emailed.');
  const [row] = await db.insert(s.shopQuestions).values({ productId: input.productId, question, askerName: clean(input.name, 40) || null, askerEmail: email || null }).returning();
  return row;
}

export async function answeredQuestions(db: DB, productId: number, limit = 20) {
  return db.select({ id: s.shopQuestions.id, question: s.shopQuestions.question, answer: s.shopQuestions.answer, askerName: s.shopQuestions.askerName, answeredAt: s.shopQuestions.answeredAt })
    .from(s.shopQuestions)
    .where(and(eq(s.shopQuestions.productId, productId), eq(s.shopQuestions.status, 'answered')))
    .orderBy(desc(s.shopQuestions.answeredAt)).limit(limit);
}

export async function questionQueue(db: DB) {
  return db.select({ q: s.shopQuestions, product: s.products.name })
    .from(s.shopQuestions).innerJoin(s.products, eq(s.products.id, s.shopQuestions.productId))
    .where(eq(s.shopQuestions.status, 'pending')).orderBy(desc(s.shopQuestions.createdAt)).limit(100);
}

/** Answer (published with the question) or decline a question; the asker is emailed the answer if they gave an address. */
export async function answerQuestion(db: DB, ctx: AuditContext, id: number, input: { answer?: unknown; reject?: boolean }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const [q] = await db.select().from(s.shopQuestions).where(eq(s.shopQuestions.id, id)).limit(1);
  if (!q) throw new ReviewError('not_found', 'Unknown question.');
  if (input.reject) {
    await db.update(s.shopQuestions).set({ status: 'rejected', answeredByUserId: ctx.principal.userId ?? null, answeredAt: new Date() }).where(eq(s.shopQuestions.id, id));
    await writeAudit(db, ctx, { entityType: 'shop_question', entityId: id, action: 'reject' });
    return { emailed: false };
  }
  const answer = clean(input.answer, 2000);
  if (answer.length < 5) throw new ReviewError('invalid', 'Write the answer.');
  await db.update(s.shopQuestions).set({ status: 'answered', answer, answeredByUserId: ctx.principal.userId ?? null, answeredAt: new Date() }).where(eq(s.shopQuestions.id, id));
  await writeAudit(db, ctx, { entityType: 'shop_question', entityId: id, action: 'approve', newValue: { answered: true } });
  let emailed = false;
  if (q.askerEmail) {
    const [p] = await db.select({ name: s.products.name, slug: s.products.slug, category: s.products.shopCategory }).from(s.products).where(eq(s.products.id, q.productId)).limit(1);
    const { sendEmailNow } = await import('@/lib/notifications');
    const r = await sendEmailNow(q.askerEmail, `Your question about the ${p?.name ?? 'product'} — MMAKF Shop`,
      `You asked: ${q.question}\n\nOur answer: ${answer}\n\nThe product: https://www.mmakf.in/shop/${p?.category}/${p?.slug}\n\nYou are receiving this one email because you asked us to send the answer. — MMAKF Shop`,
      // Counted in the day's email quota, never from the part kept for formal mail; the address is not kept.
      { db, priority: 'normal', label: 'Shop: the answer to a question' }).catch(() => ({ sent: false }));
    emailed = Boolean((r as any).sent);
    // The address was given for this one answer, and is not kept after it.
    await db.update(s.shopQuestions).set({ askerEmail: null }).where(eq(s.shopQuestions.id, id));
  }
  return { emailed };
}
