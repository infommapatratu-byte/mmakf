// Stripe, for payments in currencies other than the rupee — adapter-ready.
//
// The owner's brief (12 November 2026): "Stripe: Keep integration
// adapter-ready but activate only after account approval and eligibility."
// So this adapter is complete and is never offered to a buyer until three
// things are true: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are set, the
// office has recorded a real test payment on /admin/shop-international, and it
// has switched Stripe on for named currencies in named countries. Rupee orders
// never use it (src/lib/payments/index.ts keeps it out of activeProvider()).
//
// Stripe Checkout is a redirect: the server opens a Checkout Session for the
// order's exact amount and currency; the buyer pays on Stripe's page; the
// order is marked paid only from a signed webhook or from the session as read
// back from Stripe's API on return — never from the return itself.
import crypto from 'node:crypto';
import {
  PaymentProviderError, minorToDecimal,
  type CreateOrderInput, type CreateOrderResult, type PaymentProvider, type RefundResult, type VerifiedPayment, type WebhookResult,
} from './provider';

const API = 'https://api.stripe.com/v1';
const secretKey = () => (process.env.STRIPE_SECRET_KEY || '').trim();
const webhookSecret = () => (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
const fail = (msg: string, detail?: unknown): never => { throw new PaymentProviderError('stripe', msg, detail); };

/** application/x-www-form-urlencoded with Stripe's bracket notation for nesting. */
export function stripeForm(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => out.push(...(typeof item === 'object' && item ? stripeForm(item as any, `${key}[${i}]`) : [`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`])));
    else if (typeof v === 'object') out.push(...stripeForm(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

async function call(path: string, init: { method?: string; form?: Record<string, unknown>; idempotencyKey?: string } = {}): Promise<any> {
  if (!secretKey()) fail('Not configured: STRIPE_SECRET_KEY is unset');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init.method ?? (init.form ? 'POST' : 'GET'),
      headers: {
        Authorization: `Bearer ${secretKey()}`,
        ...(init.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
      },
      body: init.form ? stripeForm(init.form).join('&') : undefined,
    });
  } catch (err: any) {
    return fail(`Network failure calling ${path}: ${err?.message}`);
  }
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) fail(`Stripe answered ${res.status}: ${body?.error?.message || text.slice(0, 200)}`, body?.error?.code);
  return body;
}

/** A Checkout Session as this system's verified-payment record. */
export function sessionToPayment(session: any): VerifiedPayment {
  const paid = session?.payment_status === 'paid' || session?.payment_status === 'no_payment_required';
  return {
    providerPaymentId: typeof session?.payment_intent === 'string' ? session.payment_intent : String(session?.payment_intent?.id ?? session?.id ?? ''),
    providerOrderId: String(session?.id ?? ''),
    amountPaise: Number(session?.amount_total),
    currency: String(session?.currency ?? '').toUpperCase(),
    status: paid ? 'captured' : session?.status === 'expired' ? 'failed' : 'created',
    method: 'card',
    failureReason: session?.status === 'expired' ? 'Checkout session expired' : undefined,
  };
}

/** Verify Stripe's signature header: HMAC-SHA256 of `${t}.${body}` with the endpoint secret, within five minutes. */
export function verifyStripeSignature(rawBody: string, header: string, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((x) => x.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(nowSeconds - Number(t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return sigs.some((sig) => sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}

export const stripe: PaymentProvider = {
  id: 'stripe',
  label: 'Stripe (cards, Apple Pay, Google Pay and local methods)',

  isConfigured() {
    return Boolean(secretKey() && webhookSecret());
  },
  hasCredentials() {
    return Boolean(secretKey());
  },
  readinessNote() {
    if (!secretKey()) return 'STRIPE_SECRET_KEY is not set.';
    if (!webhookSecret()) return 'STRIPE_WEBHOOK_SECRET is not set, so no Stripe payment could be confirmed.';
    return null;
  },

  async createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) fail(`Amount must be a positive whole number of minor units, got ${input.amountPaise}`);
    const currency = String(input.currency || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) fail(`Currency must be a three-letter code, got ${input.currency}`);
    if (!input.returnUrl || !input.cancelUrl) fail('A redirect checkout needs the return and cancel addresses.');
    if (!webhookSecret()) fail('STRIPE_WEBHOOK_SECRET is not set: refusing to take a payment this deployment could not confirm.');
    const session = await call('/checkout/sessions', {
      idempotencyKey: input.idempotencyKey,
      form: {
        mode: 'payment',
        success_url: `${input.returnUrl}${input.returnUrl!.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: input.cancelUrl,
        client_reference_id: input.reference.slice(0, 200),
        customer_email: input.customer?.email || undefined,
        line_items: [{
          quantity: 1,
          price_data: {
            currency: currency.toLowerCase(),
            unit_amount: input.amountPaise,
            product_data: { name: `MMAKF order ${input.reference}` },
          },
        }],
        metadata: { mmakf_reference: input.reference },
        payment_intent_data: { metadata: { mmakf_reference: input.reference }, description: `MMAKF order ${input.reference}` },
      },
    });
    if (Number(session?.amount_total) !== input.amountPaise || String(session?.currency ?? '').toUpperCase() !== currency) {
      fail(`Stripe created a session for ${session?.amount_total} ${session?.currency}, not ${input.amountPaise} ${currency}. Refusing to open checkout.`);
    }
    if (!session?.id || !session?.url) fail('Stripe returned a session with no address.');
    return { providerOrderId: String(session.id), checkout: { redirectUrl: String(session.url) } };
  },

  // A redirect checkout returns nothing signed to the browser.
  verifyCheckout() {
    return false;
  },

  verifyWebhook(rawBody: string, headers: Record<string, string>): WebhookResult {
    const valid = verifyStripeSignature(rawBody, headers['stripe-signature'] ?? '', webhookSecret());
    if (!valid) return { valid: false, eventId: '', eventType: '', raw: null };
    let event: any;
    try { event = JSON.parse(rawBody); } catch { return { valid: false, eventId: '', eventType: '', raw: null }; }
    const type = String(event?.type ?? '');
    const object = event?.data?.object;
    const result: WebhookResult = { valid: true, eventId: String(event?.id ?? ''), eventType: type, raw: event };
    if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded' || type === 'checkout.session.async_payment_failed' || type === 'checkout.session.expired') {
      const p = sessionToPayment(object);
      if (type === 'checkout.session.async_payment_failed') p.status = 'failed';
      result.payment = p;
    }
    return result;
  },

  async confirmReturn(params: Record<string, string>, expected: { providerOrderId: string }): Promise<VerifiedPayment | null> {
    const id = String(params.session_id ?? '');
    // The session in the address must be the one this order opened.
    if (!/^cs_[A-Za-z0-9_]+$/.test(id) || id !== expected.providerOrderId) return null;
    return sessionToPayment(await call(`/checkout/sessions/${encodeURIComponent(id)}`));
  },

  async fetchPayment(providerPaymentId: string): Promise<VerifiedPayment> {
    const pi = await call(`/payment_intents/${encodeURIComponent(providerPaymentId)}`);
    return {
      providerPaymentId: String(pi?.id ?? providerPaymentId),
      providerOrderId: '',
      amountPaise: Number(pi?.amount_received ?? 0),
      currency: String(pi?.currency ?? '').toUpperCase(),
      status: pi?.status === 'succeeded' ? 'captured' : pi?.status === 'canceled' ? 'failed' : 'created',
      method: 'card',
    };
  },

  async refund(providerPaymentId: string, amountPaise: number, reason: string): Promise<RefundResult> {
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) fail('A refund is a positive whole amount.');
    const r = await call('/refunds', { form: { payment_intent: providerPaymentId, amount: amountPaise, metadata: { reason: String(reason ?? '').slice(0, 250) } } });
    return { providerRefundId: String(r?.id ?? ''), amountPaise: Number(r?.amount ?? amountPaise), status: r?.status === 'succeeded' ? 'completed' : r?.status === 'failed' ? 'failed' : 'processing' };
  },
};

export { minorToDecimal };
