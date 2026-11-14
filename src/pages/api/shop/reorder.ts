/**
 * POST /api/shop/reorder — put the items of one of MY orders back in my basket.
 *
 * "Buy again" for a paid order, and "finish it" for one left unpaid. The
 * answer is basket lines (item, quantity and the sizes or embroidery chosen
 * last time), which the page adds to the basket in the browser; nothing is
 * ordered or charged here, and the checkout prices everything again from the
 * catalogue as it stands today. Only the buyer's own orders: matched on the
 * signed-in person, or on the account's email for an order with no person, the
 * same rule /api/shop/pay applies. A stranger's order answers like a missing one.
 */
import type { APIRoute } from 'astro';
import { and, eq, inArray } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';

export const prerender = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'shop-reorder', 20, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Not available on this deployment.' }, 503);
  const who = await identify(request.headers.get('cookie'));
  const userId = who?.principal?.userId ?? null;
  if (userId == null) return json({ error: 'Sign in to see your orders.', code: 'signed_out' }, 401);
  let body: any;
  try { body = JSON.parse(await request.text()); } catch { return json({ error: 'Invalid request' }, 400); }
  const orderNo = typeof body?.orderNo === 'string' ? body.orderNo.slice(0, 40) : '';
  const [order] = orderNo ? await db().select().from(s.orders).where(eq(s.orders.orderNo, orderNo)).limit(1) : [];
  const [account] = await db().select({ personId: s.users.personId, email: s.users.email }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  const mine = order && ((account?.personId != null && order.personId === account.personId)
    || (order.personId == null && account?.email && order.email && account.email.trim().toLowerCase() === String(order.email).trim().toLowerCase()));
  if (!mine) return json({ error: 'No such order.', code: 'not_found' }, 404);

  const lines = await db().select().from(s.orderLines).where(and(eq(s.orderLines.orderId, order.id), eq(s.orderLines.kind, 'product')));
  const variantIds = lines.map((l: any) => l.variantId).filter((x: any) => Number.isInteger(x));
  const live = variantIds.length ? await db().select({ id: s.productVariants.id, status: s.productVariants.status, productId: s.productVariants.productId }).from(s.productVariants).where(inArray(s.productVariants.id, variantIds)) : [];
  const products = live.length ? await db().select({ id: s.products.id, status: s.products.status }).from(s.products).where(inArray(s.products.id, live.map((v: any) => v.productId))) : [];
  const out: Array<{ v: number; q: number; p?: Record<string, unknown> }> = [];
  let gone = 0;
  for (const l of lines) {
    if (!Number.isInteger(l.variantId)) continue;   // embroidery charges and import taxes are priced again, not copied
    const v = live.find((x: any) => x.id === l.variantId);
    const p = v && products.find((x: any) => x.id === v.productId);
    if (!v || v.status !== 'active' || !p || p.status !== 'active') { gone++; continue; }
    const pers = l.personalisation && typeof l.personalisation === 'object' ? { ...(l.personalisation as any) } : null;
    if (pers) delete pers.previews;   // the saved drawing is the order's record, not part of the choice
    out.push({ v: l.variantId as number, q: l.quantity, ...(pers ? { p: pers } : {}) });
  }
  return json({ ok: true, orderNo: order.orderNo, lines: out, unavailable: gone });
};
