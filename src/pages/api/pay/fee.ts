// Pay one fee from the public fee list (/fees).
//
// The client names WHICH fee and, for a monthly fee, how many months. It never
// sends an amount: startFeePayment() prices the order from the fee register
// through createOrder(), exactly as every other checkout does, and refuses a
// proposed fee, a fee not yet in the register, and a fee that is paid on its own
// page (a course is paid when the learner enrols on it).
//
// Nothing is marked paid here. Razorpay's signed webhook confirms the capture,
// emails the receipt and posts the ledger, as for every other order.

import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { beginPayment, OrderError } from '@/db/orders';
import { startFeePayment, isFeePaymentError } from '@/db/public-fees';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { identify, clientIp } from '@/lib/session';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'fee-pay', 10, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  if (!isConfigured()) {
    return json({ error: 'Online payment is not available on this deployment yet. Nothing has been charged.', code: 'no_database' }, 503);
  }
  const provider = activeProvider();
  if (!provider) {
    return json({ error: 'Online payment is not available yet. Nothing has been charged — please contact the federation office.', code: 'no_provider' }, 503);
  }

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 8 * 1024) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid request' }, 400);

  // A signed-in payer's order is filed against their OWN member record, so it
  // appears in their account. Never a record the request names.
  let personId: number | null = null;
  try {
    const identity = await identify(request.headers.get('cookie'));
    if (identity?.userId != null) {
      const [u] = await db().select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, identity.userId)).limit(1);
      personId = u?.personId ?? null;
    }
  } catch { personId = null; }

  try {
    const started = await startFeePayment(db(), {
      feeCode: body.feeCode,
      months: body.months,
      name: body.name,
      email: body.email,
      phone: body.phone,
      forName: body.forName,
      memberId: body.memberId,
      personId,
    });

    const idempotencyKey = crypto.randomUUID();
    const providerOrder = await provider.createOrder({
      amountPaise: started.totalPaise,
      currency: started.currency,
      reference: started.orderNo,
      customer: { name: started.buyerName, email: started.email, phone: started.phone },
      notes: { orderNo: started.orderNo, fee: String(body.feeCode).slice(0, 80) },
      idempotencyKey,
    });
    await beginPayment(db(), started.orderId, {
      provider: provider.id,
      providerOrderId: providerOrder.providerOrderId,
      amountPaise: started.totalPaise,
      idempotencyKey,
    });

    return json({
      ok: true,
      orderNo: started.orderNo,
      amountPaise: started.totalPaise,
      description: started.quantity > 1 ? `${started.label} × ${started.quantity} months` : started.label,
      // Public checkout parameters only — never a secret.
      checkout: providerOrder.checkout,
    }, 200);
  } catch (err: any) {
    if (isFeePaymentError(err)) {
      const status = err.code === 'not_payable' || err.code === 'pay_on_course_page' || err.code === 'pay_elsewhere' ? 409 : 400;
      return json({ error: err.message, code: err.code, href: err.href }, status);
    }
    if (err instanceof OrderError) {
      return json({ error: `${err.message}. Nothing has been charged.`, code: err.code }, 400);
    }
    if (err instanceof PaymentProviderError) {
      console.error('[pay/fee] provider failure', err.message, clientIp(request));
      return json({ error: 'The payment provider could not be reached. Nothing has been charged — please try again.', code: 'provider_error' }, 502);
    }
    console.error('[pay/fee] unexpected', err);
    return json({ error: 'The payment could not be started. Nothing has been charged.' }, 500);
  }
};
