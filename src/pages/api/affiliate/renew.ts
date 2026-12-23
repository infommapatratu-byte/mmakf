// POST /api/affiliate/renew — renew a chartered unit's affiliation for a year.
//
//   { action: 'lookup', code }                         → the unit, its expiry and the renewal fee
//   { action: 'pay', code, name, email, phone }        → opens the payment; returns checkout parameters
//
// The fee is the register's annual affiliation fee for the unit's kind; the
// request names only the unit's code. A paid renewal is applied by the cron
// (applyPaidRenewals): the charter is extended by one year.

import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { isConfigured, db } from '@/db';
import { beginPayment, OrderError } from '@/db/orders';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isUndeliverableEmail, UNDELIVERABLE_EMAIL_MESSAGE } from '@/lib/email-domains';
import { findUnitByCode, startRenewalPayment, isAffiliationPaymentError, renewalRefusal, renewalTerm } from '@/db/affiliation-payments';
import { publicFeeList, findFee, priceText } from '@/db/public-fees';
import { isPaymentInFlightError } from '@/db/payment-guard';

export const prerender = false;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'affiliate-renew', 20, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Renewal is not available on this deployment.' }, 503);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }

  if (body?.action === 'lookup') {
    const unit = await findUnitByCode(db(), body.code);
    if (!unit) return json({ error: 'No affiliated club, district or state unit has that code. Check the code on your charter.', code: 'unknown_unit' }, 404);
    const fee = findFee(await publicFeeList(db()), unit.feeCode);
    const refusal = renewalRefusal(unit);
    return json({
      ok: true,
      unit: { code: unit.code, name: unit.name, kind: unit.kind, validUntil: unit.validUntil, stage: unit.stage },
      renewable: !refusal,
      refusal,
      renewsTo: refusal ? null : renewalTerm(unit.validUntil).to,
      paymentOpen: Boolean(activeProvider()),
      fee: fee ? { label: fee.label, price: priceText(fee), payable: fee.state === 'payable' && fee.amountPaise != null } : null,
    });
  }

  if (body?.action !== 'pay') return json({ error: 'Unknown action', actions: ['lookup', 'pay'] }, 400);
  // A test-domain address (probe@example.com) never gets an order number.
  if (isUndeliverableEmail(body?.email)) return json({ error: UNDELIVERABLE_EMAIL_MESSAGE, field: 'email' }, 400);
  const provider = activeProvider();
  if (!provider) return json({ error: 'Online payment is not switched on yet. Nothing has been charged.', code: 'no_provider' }, 503);
  try {
    const { order, unit } = await startRenewalPayment(db(), { code: body.code, name: body.name, email: body.email, phone: body.phone });
    const idempotencyKey = crypto.randomUUID();
    const providerOrder = await provider.createOrder({
      amountPaise: order.totalPaise, currency: order.currency, reference: order.orderNo,
      customer: { name: order.buyerName ?? undefined, email: order.email ?? undefined, phone: order.phone ?? undefined },
      notes: { orderNo: order.orderNo, unit: unit.code },
      idempotencyKey,
    });
    await beginPayment(db(), order.id, { provider: provider.id, providerOrderId: providerOrder.providerOrderId, amountPaise: order.totalPaise, idempotencyKey });
    return json({ ok: true, orderNo: order.orderNo, amountPaise: order.totalPaise, checkout: providerOrder.checkout, unit: { name: unit.name, code: unit.code } });
  } catch (err: any) {
    if (isPaymentInFlightError(err)) return json({ error: err.message, code: err.code, orderNo: err.orderNo }, 409);
    if (isAffiliationPaymentError(err)) return json({ error: `${err.message} Nothing has been charged.`, code: err.code }, 409);
    if (err instanceof OrderError) return json({ error: `${err.message}. Nothing has been charged.`, code: err.code }, 400);
    if (err instanceof PaymentProviderError) return json({ error: 'The payment provider could not be reached. Nothing has been charged — please try again.', code: 'provider_error' }, 502);
    console.error('[affiliate/renew] unexpected', err);
    return json({ error: 'The renewal could not be started. Nothing has been charged.' }, 500);
  }
};
