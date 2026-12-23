// POST /api/sponsorship/confirm — open the confirmation payment of a
// sponsorship application (owner, 3 December 2026: "they can submit 4,50,000
// for the confirmation, rest in the mentioned invoice").
//
// Body: { ref, k }, the reference and the applicant's own key, both from the
// page shown when they applied. The amount is never accepted from the browser:
// it is the fee sponsorship.confirmation in the register, priced by the order
// (src/db/orders.ts). The receipt is issued when the payment provider confirms
// the payment (the webhook), never on the browser's word.
import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { isConfigured, db } from '@/db';
import { beginPayment, OrderError } from '@/db/orders';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { startSponsorshipConfirmation, SponsorshipApplicationError } from '@/db/sponsorship-applications';
import { isPaymentInFlightError } from '@/db/payment-guard';

export const prerender = false;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'sponsorship-confirm', 10, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Payments are not available on this deployment.' }, 503);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }

  const provider = activeProvider();
  if (!provider) return json({ payment: 'unavailable', error: 'Online payment is not open just now. The federation office will contact you to confirm.' }, 503);

  try {
    const { order, application } = await startSponsorshipConfirmation(db(), body?.ref, body?.k);
    const idempotencyKey = crypto.randomUUID();
    const providerOrder = await provider.createOrder({
      amountPaise: order.totalPaise, currency: order.currency, reference: order.orderNo,
      customer: { name: order.buyerName ?? undefined, email: order.email ?? undefined, phone: order.phone ?? undefined },
      notes: { orderNo: order.orderNo, sponsorship: String(application.ref) },
      idempotencyKey,
    });
    await beginPayment(db(), order.id, { provider: provider.id, providerOrderId: providerOrder.providerOrderId, amountPaise: order.totalPaise, idempotencyKey });
    return json({ payment: 'open', orderNo: order.orderNo, amountPaise: order.totalPaise, checkout: providerOrder.checkout });
  } catch (err: any) {
    if (isPaymentInFlightError(err)) return json({ error: err.message, code: err.code, orderNo: err.orderNo }, 409);
    if (err instanceof SponsorshipApplicationError) return json({ error: err.message, code: err.code }, err.code === 'not_found' ? 404 : 400);
    if (err instanceof OrderError) {
      // The fee not yet on sale (the five-minute cron puts a new fee on sale after a deploy).
      return json({ error: err.code === 'fee_not_published' ? 'Online confirmation opens shortly. Please try again in a few minutes, or the office will contact you.' : err.message }, 400);
    }
    if (err instanceof PaymentProviderError) return json({ error: 'The payment provider could not be reached; nothing has been charged. Please try again.' }, 502);
    console.error('[sponsorship/confirm] failed', err);
    return json({ error: 'The payment could not be opened; nothing has been charged.' }, 500);
  }
};
