// POST /api/affiliate/register — apply for affiliation, and pay the first year then and there.
//
// The level names a fee in the register (src/db/affiliation-payments.ts). The
// application is recorded first, always. Then, when that fee is approved and
// online payment is configured, the first year's payment is opened in the same
// request and its PUBLIC checkout parameters are returned, so the page opens the
// payment window at once. A fee still to be confirmed is not charged: the office
// sends the payment once it is approved. Nothing here accepts an amount.

import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { isConfigured, db } from '@/db';
import { submitApplication, ApplicationError } from '@/db/applications';
import { beginPayment, OrderError } from '@/db/orders';
import { activeProvider, PaymentProviderError } from '@/lib/payments';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isUndeliverableEmail, UNDELIVERABLE_EMAIL_MESSAGE } from '@/lib/email-domains';
import { levelByKey, affiliationFee, startAffiliationPayment, isAffiliationPaymentError } from '@/db/affiliation-payments';
import { affiliationForm } from '@/data/affiliation-form';
import { cleanDetails } from '@/lib/detail-fields';

export const prerender = false;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'affiliate-register', 5, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Affiliate registration is not available on this deployment.' }, 503);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  if (isUndeliverableEmail(body?.email)) return json({ error: UNDELIVERABLE_EMAIL_MESSAGE, field: 'email' }, 400);
  const level = levelByKey(body?.level);
  if (!level) return json({ error: 'Choose what is affiliating.' }, 400);

  // The level's own section (a club's chief instructor, a school's board, an
  // association's office-bearers), sent as `ad.<level>.<field>`. Only the
  // chosen level's questions are read; all of them are optional.
  const form = affiliationForm(level.key);
  const own = form ? cleanDetails(form.fields, body, `ad.${level.key}.`) : { details: {}, problems: [] };
  if (own.problems.length) return json({ error: own.problems.join(' ') }, 400);

  const payload = {
    institutionName: String(body.name || '').trim(),
    institutionType: level.institutionType,
    // Kept in the stored payload, so the office (and any later payment) knows
    // which annual fee this application is for.
    affiliationLevel: level.key,
    addressLine: String(body.address || '').trim(),
    city: String(body.city || '').trim(),
    stateName: String(body.state || '').trim(),
    contactName: String(body.contactName || '').trim(),
    contactEmail: String(body.email || '').trim().toLowerCase(),
    contactPhone: String(body.phone || '').trim(),
    requirements: `Affiliation: ${level.label} (${level.feeCode}). Registration submitted online.`,
    ...(Object.keys(own.details).length ? { affiliationDetails: own.details } : {}),
  };
  if (!payload.institutionName || !payload.contactEmail || !payload.contactName || !payload.city || !payload.stateName) {
    return json({ error: 'Name, city, state, responsible person and email are all needed.' }, 400);
  }

  let result: any;
  try {
    result = await submitApplication(db(), { payload });
  } catch (err) {
    if (err instanceof ApplicationError) return json({ error: err.message }, 400);
    console.error('[affiliate/register] application failed', err);
    return json({ error: 'Registration could not be completed.' }, 500);
  }

  const base = {
    ok: true, ref: result.ref, applicationId: result.applicationId,
    // The applicant's own status page: reference + private key.
    statusHref: `/learn/applications/${encodeURIComponent(result.ref)}?k=${encodeURIComponent(result.accessToken)}`,
  };
  const fee = await affiliationFee(db(), level).catch(() => null);
  const provider = activeProvider();
  if (!fee) {
    return json({ ...base, payment: 'to_be_confirmed', message: 'Application received. The federation office will contact you to collect the affiliation fee.' });
  }
  if (!provider) {
    return json({ ...base, payment: 'unavailable', message: 'Application received. The federation office will contact you to collect the affiliation fee.' });
  }

  try {
    const order = await startAffiliationPayment(db(), { applicationId: result.applicationId, level, name: payload.contactName, email: payload.contactEmail, phone: payload.contactPhone });
    const idempotencyKey = crypto.randomUUID();
    const providerOrder = await provider.createOrder({
      amountPaise: order.totalPaise, currency: order.currency, reference: order.orderNo,
      customer: { name: order.buyerName ?? undefined, email: order.email ?? undefined, phone: order.phone ?? undefined },
      notes: { orderNo: order.orderNo, application: String(result.ref) },
      idempotencyKey,
    });
    await beginPayment(db(), order.id, { provider: provider.id, providerOrderId: providerOrder.providerOrderId, amountPaise: order.totalPaise, idempotencyKey });
    return json({ ...base, payment: 'open', orderNo: order.orderNo, amountPaise: order.totalPaise, checkout: providerOrder.checkout, message: 'Application received. Pay the first year now to complete it.' });
  } catch (err: any) {
    if (isAffiliationPaymentError(err) || err instanceof OrderError) {
      return json({ ...base, payment: 'failed', message: `Application received. The payment could not be opened: ${err.message} The office will send it.` });
    }
    if (err instanceof PaymentProviderError) {
      return json({ ...base, payment: 'failed', message: 'Application received. The payment provider could not be reached; nothing has been charged. The office will send the payment.' });
    }
    console.error('[affiliate/register] payment failed', err);
    return json({ ...base, payment: 'failed', message: 'Application received. The payment could not be opened; nothing has been charged.' });
  }
};
