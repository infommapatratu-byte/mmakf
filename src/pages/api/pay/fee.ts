// Pay one fee from the public fee list (/fees).
//
// The client names WHICH fee and, for a monthly fee, how many months (for an
// extra-class fee, how many classes). It never
// sends an amount: startFeePayment() prices the order from the fee register
// through createOrder(), exactly as every other checkout does, and refuses a fee
// still to be confirmed, a fee paid on its own page, and a second admission.
//
// EVERY PAYMENT IS A REGISTERED STUDENT'S. The order is filed against the
// signed-in account's own member record — never one the request names — so the
// receipt, the admission rule and the student's account all agree. A visitor
// is answered with the link to the one-form registration, which brings them
// back to this fee.
//
// Nothing is marked paid here. Razorpay's signed webhook confirms the capture,
// emails the receipt and posts the ledger, as for every other order.

import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { beginPayment, formatINR, OrderError } from '@/db/orders';
import { startFeePayment, isFeePaymentError } from '@/db/public-fees';
import { isPaymentInFlightError } from '@/db/payment-guard';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { identify, clientIp } from '@/lib/session';
import { mayPayFor } from '@/db/family';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ request, locals }) => {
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

  // The payer is the signed-in account's own member record.
  let personId: number | null = null;
  let payerUserId: number | null = null;
  let defaults: { name: string; email: string; phone: string } = { name: '', email: '', phone: '' };
  let signedIn = false;
  try {
    const identity = await identify(request.headers.get('cookie'));
    if (identity?.userId != null) {
      signedIn = true;
      payerUserId = identity.userId;
      const [u] = await db().select({ personId: s.users.personId, email: s.users.email }).from(s.users).where(eq(s.users.id, identity.userId)).limit(1);
      personId = u?.personId ?? null;
      if (personId != null) {
        const [p] = await db().select({ fullName: s.persons.fullName, phone: s.persons.phone }).from(s.persons).where(eq(s.persons.id, personId)).limit(1);
        defaults = { name: p?.fullName ?? '', email: u?.email ?? '', phone: p?.phone ?? '' };
      }
    }
  } catch { personId = null; }
  if (signedIn && personId == null) {
    // karate.net.in has no /my: its payment window takes the record itself.
    return (locals as any)?.brand === 'kin'
      ? json({ error: 'Your account has no member record yet. Add your details first (one short form), then pay.', code: 'no_record' }, 403)
      : json({ error: 'Your account has no member record yet. Finish it on My MMAKF (one short form), then pay.', code: 'no_record', href: '/my' }, 403);
  }

  // PAYING FOR SOMEONE ELSE — a parent for a child. The order, the ledger and
  // the one-time admission belong to the STUDENT; the receipt goes to the payer.
  // Only a child this account added, or one the office verified with the "pay"
  // grant (src/db/family.ts mayPayFor). Anything else is refused outright.
  let studentId = personId;
  if (body.studentId != null && body.studentId !== '' && Number(body.studentId) !== personId) {
    const wanted = Number(body.studentId);
    const allowed = Number.isInteger(wanted) && wanted > 0 && personId != null && payerUserId != null
      && await mayPayFor(db(), { payerUserId, payerPersonId: personId, studentPersonId: wanted }).catch(() => false);
    if (!allowed) return json({ error: 'You can pay only for yourself and for the children linked to your account.', code: 'not_your_student' }, 403);
    studentId = wanted;
  }

  try {
    const started = await startFeePayment(db(), {
      feeCode: body.feeCode,
      months: body.months,
      classes: body.classes,
      // The receipt goes where the student says; their own record fills the gaps.
      name: typeof body.name === 'string' && body.name.trim() ? body.name : defaults.name,
      email: typeof body.email === 'string' && body.email.trim() ? body.email : defaults.email,
      phone: typeof body.phone === 'string' && body.phone.trim() ? body.phone : defaults.phone,
      personId: studentId,
      coupon: body.coupon,
      // The host asked for, as the middleware read it: never the body.
      site: (locals as any)?.brand === 'kin' ? 'kin' : 'mmakf',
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
      description: (started.quantity > 1 ? `${started.label} × ${started.quantity} ${started.per}` : started.label)
        + (started.admissionPaise > 0 ? ' + one-time admission' : '')
        + (started.reductions?.length ? ` (${started.reductions.map((r) => `${r.label} −${formatINR(r.amountPaise)}`).join(', ')})` : ''),
      reductions: started.reductions ?? [],
      admissionPaise: started.admissionPaise,
      prepay: started.prepay,
      // Public checkout parameters only — never a secret.
      checkout: providerOrder.checkout,
    }, 200);
  } catch (err: any) {
    if (isPaymentInFlightError(err)) {
      return json({ error: err.message, code: err.code, orderNo: err.orderNo }, 409);
    }
    if (isFeePaymentError(err)) {
      const status = err.code === 'sign_in_required' ? 401
        : ['not_payable', 'pay_on_course_page', 'pay_elsewhere', 'admission_not_due', 'payment_in_progress', 'already_paid'].includes(err.code) ? 409 : 400;
      return json({ error: err.message, code: err.code, href: err.href }, status);
    }
    if (err instanceof OrderError) {
      return json({ error: `${err.message.replace(/\.$/, '')}. Nothing has been charged.`, code: err.code }, err.code === 'fully_covered' ? 409 : 400);
    }
    if (err instanceof PaymentProviderError) {
      console.error('[pay/fee] provider failure', err.message, clientIp(request));
      return json({ error: 'The payment provider could not be reached. Nothing has been charged — please try again.', code: 'provider_error' }, 502);
    }
    console.error('[pay/fee] unexpected', err);
    return json({ error: 'The payment could not be started. Nothing has been charged.' }, 500);
  }
};
