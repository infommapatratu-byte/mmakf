// GET /api/payments/return — where a redirect checkout (Stripe, PayPal) sends
// the buyer back.
//
// The return itself proves nothing: anybody can type this address. What it
// does is ask the GATEWAY, with the server's own credentials, whether the
// payment this order opened was taken — Stripe's session as Stripe reports it,
// PayPal's capture as PayPal reports it — and hand that answer to
// confirmPayment(), which compares the amount and currency with the frozen
// order before marking anything paid. A webhook does the same independently;
// whichever arrives first wins and the other is a replay.

import type { APIRoute } from 'astro';
import { and, desc, eq } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { confirmPayment, expectedCharge } from '@/db/orders';
import { providerById } from '@/lib/payments';
import { checkOrderToken } from '@/lib/order-token';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';

export const prerender = false;

const go = (to: string) => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ request, url }) => {
  const rl = await rateLimit(request, 'payment-return', 20, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const orderNo = url.searchParams.get('order') ?? '';
  const token = url.searchParams.get('t') ?? '';
  const providerId = url.searchParams.get('provider') ?? '';
  const page = `/shop/order/${encodeURIComponent(orderNo)}?t=${encodeURIComponent(token)}`;
  if (!isConfigured() || !orderNo || !checkOrderToken(orderNo, token)) return go('/checkout');
  const provider = providerById(providerId);
  if (!provider?.confirmReturn) return go(page);

  try {
    const [order] = await db().select().from(s.orders).where(eq(s.orders.orderNo, orderNo)).limit(1);
    if (!order) return go('/checkout');
    const [payment] = await db().select().from(s.payments)
      .where(and(eq(s.payments.orderId, order.id), eq(s.payments.provider, provider.id)))
      .orderBy(desc(s.payments.id)).limit(1);
    if (!payment?.providerOrderId) return go(page);
    const params: Record<string, string> = {};
    url.searchParams.forEach((v, k) => { params[k] = v; });
    const verified = await provider.confirmReturn(params, { providerOrderId: payment.providerOrderId, minorUnit: expectedCharge(order).minorUnit });
    if (verified) {
      await confirmPayment(db(), { principal: { userId: null, label: `return:${provider.id}`, bindings: [] }, authority: provider.id }, verified);
    }
  } catch (err: any) {
    // The order page says the payment is being confirmed; the webhook and the
    // reconcile cron finish it. Nothing is lost by not finishing it here.
    console.error('[payments/return]', String(err?.message ?? err).slice(0, 300));
  }
  return go(page);
};
