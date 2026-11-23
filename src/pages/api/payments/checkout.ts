// Open a checkout: create the order, then ask the provider for a payment.
//
// The client names WHAT it is buying. It never sends a price — every amount is
// looked up server-side from the catalogue or the published fee schedule.
//
// Delivery outside India (drizzle/0084): the client may name a country and,
// where the office has switched on more than one, the payment method. The
// order is priced in that country's currency by src/db/shop-international.ts
// and the gateway is asked for exactly the frozen figure.

import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { isConfigured, db } from '@/db';
import { createOrder, beginPayment, OrderError, expectedCharge } from '@/db/orders';
import { activeProvider, providerById, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { clientIp } from '@/lib/session';
import { orderToken } from '@/lib/order-token';
import { formatMoney } from '@/db/currency';
import { assertEntryLinesPayable, EntryFeeError } from '@/db/entry-fees';
import { assertDelegationFeeLinesPayable } from '@/db/delegation-fees';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const ALLOWED_KINDS = new Set([
  'product', 'membership', 'affiliation', 'event_entry',
  'grading', 'course', 'certificate', 'donation',
]);

export const POST: APIRoute = async ({ request, url }) => {
  const rl = await rateLimit(request, 'checkout', 10, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  // §70: report the real state rather than rendering a checkout that cannot work.
  if (!isConfigured()) {
    return json({ error: 'Online payment is not available on this deployment yet.', code: 'no_database' }, 503);
  }

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 32 * 1024) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.lines)) {
    return json({ error: 'Invalid request' }, 400);
  }

  const country = typeof body.country === 'string' && /^[A-Za-z]{2}$/.test(body.country) ? body.country.toUpperCase() : 'IN';
  const abroad = country !== 'IN';

  // Rupee orders: the configured provider, as always. Abroad: chosen below,
  // from the methods the office switched on for that country's currency.
  const domesticProvider = activeProvider();
  if (!abroad && !domesticProvider) {
    return json({ error: 'No payment method is configured. Contact the federation office.', code: 'no_provider' }, 503);
  }

  // Whitelist what a client may say about a line. Anything else — a price, a
  // tax rate, a discount — is dropped before it reaches the pricing code.
  const lines = body.lines.slice(0, 50).map((l: any) => ({
    kind: ALLOWED_KINDS.has(l?.kind) ? l.kind : 'other',
    description: typeof l?.description === 'string' ? l.description.slice(0, 300) : '',
    quantity: Number.isInteger(l?.quantity) ? l.quantity : 1,
    variantId: Number.isInteger(l?.variantId) ? l.variantId : undefined,
    feeCode: typeof l?.feeCode === 'string' ? l.feeCode.slice(0, 80) : undefined,
    refType: typeof l?.refType === 'string' ? l.refType.slice(0, 40) : undefined,
    refId: Number.isInteger(l?.refId) ? l.refId : undefined,
    // What the page showed for an entry fee. Never a price: only compared with
    // the fee in force, so a page left open across a price change cannot pay
    // the old figure (src/db/entry-fees.ts).
    shownPaise: Number.isInteger(l?.shownPaise) ? l.shownPaise : undefined,
    // A donation is the one case where the payer chooses the amount; the
    // pricing code accepts this field only for that kind.
    unitPricePaise: l?.kind === 'donation' && Number.isInteger(l?.amountPaise) ? l.amountPaise : undefined,
    // Sizes, embroidery or measurements: passed through as data, checked by
    // createOrder() against the product's own options, never trusted here.
    personalisation: l?.personalisation && typeof l.personalisation === 'object' && !Array.isArray(l.personalisation) && JSON.stringify(l.personalisation).length <= 8000 ? l.personalisation : undefined,
  }));

  try {
    // Abroad, check the method BEFORE an order number is taken.
    let provider = domesticProvider;
    if (abroad) {
      const intl = await import('@/db/shop-international');
      const c = await intl.getCountry(db(), country);
      const offered = c && c.status === 'published' ? await intl.providersFor(db(), c) : [];
      const wanted = typeof body.provider === 'string' ? body.provider : offered[0];
      if (!offered.length || !offered.includes(wanted)) {
        return json({ error: c?.status === 'published' ? 'That payment method is not available for this country.' : 'Online orders for delivery to that country are not open. Contact the office for a quotation.', code: 'no_provider' }, 400);
      }
      provider = providerById(wanted);
    }
    if (!provider) return json({ error: 'No payment method is configured.', code: 'no_provider' }, 503);

    // A competition entry fee names the entry it pays for; that it is a live,
    // unpaid entry charged its own category's fee is checked before an order
    // number is taken (src/db/entry-fees.ts).
    await assertEntryLinesPayable(db(), lines);
    // A delegation's registration and staff accreditation, when the price list has them approved.
    await assertDelegationFeeLinesPayable(db(), lines);

    const order = await createOrder(db(), null, {
      buyerName: typeof body.name === 'string' ? body.name : undefined,
      email: typeof body.email === 'string' ? body.email : undefined,
      phone: typeof body.phone === 'string' ? body.phone : undefined,
      shipTo: body.shipTo && typeof body.shipTo === 'object' && !Array.isArray(body.shipTo) ? { ...body.shipTo, country } : null,
      lines,
      // A coupon CODE only; src/db/offers.ts computes what it takes off.
      discountCodes: typeof body.coupon === 'string' && body.coupon.trim() ? [body.coupon.trim().slice(0, 40)] : [],
      country,
      reminderConsent: body.reminderConsent === true,
    });

    const charge = expectedCharge(order);
    const idempotencyKey = crypto.randomUUID();
    const token = orderToken(order.orderNo);
    const providerOrder = await provider.createOrder({
      amountPaise: charge.amountMinor,
      currency: charge.currency,
      minorUnit: charge.minorUnit,
      reference: order.orderNo,
      customer: {
        name: order.buyerName ?? undefined,
        email: order.email ?? undefined,
        phone: order.phone ?? undefined,
      },
      notes: { orderNo: order.orderNo },
      idempotencyKey,
      returnUrl: `${url.origin}/api/payments/return?provider=${provider.id}&order=${encodeURIComponent(order.orderNo)}&t=${token}`,
      cancelUrl: `${url.origin}/checkout?unpaid=${encodeURIComponent(order.orderNo)}`,
    });

    await beginPayment(db(), order.id, {
      provider: provider.id,
      providerOrderId: providerOrder.providerOrderId,
      amountPaise: charge.amountMinor,
      idempotencyKey,
    });

    const p: any = order.presentment;
    return json({
      ok: true,
      orderNo: order.orderNo,
      amountPaise: charge.amountMinor,
      currency: charge.currency,
      amountText: p ? formatMoney(charge.amountMinor, { code: charge.currency, minorUnit: charge.minorUnit, symbol: p.symbol }) : null,
      provider: provider.id,
      // Public checkout parameters only — never a secret.
      checkout: providerOrder.checkout,
      orderUrl: `/shop/order/${encodeURIComponent(order.orderNo)}?t=${token}`,
    }, 200);
  } catch (err: any) {
    if (err instanceof EntryFeeError) {
      return json({ error: err.message, code: err.code }, 400);
    }
    if (err instanceof OrderError) {
      // Out of stock and unpublished fees are the customer's business; the rest
      // are reported plainly without leaking internals.
      const status = err.code === 'out_of_stock' ? 409 : 400;
      return json({ error: err.message, code: err.code }, status);
    }
    if (err instanceof PaymentProviderError) {
      console.error('[checkout] provider failure', err.message, clientIp(request));
      return json({ error: 'The payment provider could not be reached. Please try again.', code: 'provider_error' }, 502);
    }
    console.error('[checkout] unexpected', err);
    return json({ error: 'Could not start checkout' }, 500);
  }
};
