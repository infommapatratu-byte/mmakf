// PayPal, for international payments — the brief's secondary method.
//
// Never offered to a buyer until PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET,
// PAYPAL_WEBHOOK_ID and PAYPAL_ENV ('live' or 'sandbox') are set, the office
// has recorded a real test payment, and it has switched PayPal on for named
// currencies in named countries (src/db/shop-international.ts). Rupee orders
// never use it.
//
// PayPal Orders v2 is a redirect: the server creates an order for the exact
// amount and currency, the buyer approves it on PayPal, and on return the
// server CAPTURES it and reads the capture's status and amount from PayPal.
// Webhooks are verified by asking PayPal to verify them, which is why this
// adapter implements verifyWebhookAsync().
import {
  PaymentProviderError, minorToDecimal, decimalToMinor,
  type CreateOrderInput, type CreateOrderResult, type PaymentProvider, type RefundResult, type VerifiedPayment, type WebhookResult,
} from './provider';

const env = () => (process.env.PAYPAL_ENV || '').trim();
const base = () => (env() === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
const clientId = () => (process.env.PAYPAL_CLIENT_ID || '').trim();
const clientSecret = () => (process.env.PAYPAL_CLIENT_SECRET || '').trim();
const webhookId = () => (process.env.PAYPAL_WEBHOOK_ID || '').trim();
const fail = (msg: string, detail?: unknown): never => { throw new PaymentProviderError('paypal', msg, detail); };

/** Currencies PayPal takes without decimals. */
const ZERO_DECIMAL = new Set(['JPY', 'HUF', 'TWD']);

let token: { value: string; expires: number } | null = null;
async function accessToken(): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  if (!clientId() || !clientSecret()) fail('Not configured: PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET are unset');
  const res = await fetch(`${base()}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  }).catch((e) => fail(`Network failure getting a PayPal token: ${e?.message}`));
  const body: any = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) fail(`PayPal refused the credentials (${res.status}).`);
  token = { value: body.access_token, expires: Date.now() + Number(body.expires_in ?? 300) * 1000 };
  return token.value;
}

async function call(path: string, init: { method?: string; json?: unknown; requestId?: string } = {}): Promise<any> {
  const res = await fetch(`${base()}${path}`, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      ...(init.requestId ? { 'PayPal-Request-Id': init.requestId } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  }).catch((e) => fail(`Network failure calling ${path}: ${e?.message}`));
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) fail(`PayPal answered ${res.status}: ${body?.message || body?.name || text.slice(0, 200)}`, body?.details?.[0]?.issue ?? body?.name);
  return body;
}

/** A PayPal capture as this system's verified-payment record. */
export function captureToPayment(capture: any, orderId: string, minorUnit: number): VerifiedPayment {
  const currency = String(capture?.amount?.currency_code ?? '').toUpperCase();
  const mu = ZERO_DECIMAL.has(currency) ? 0 : minorUnit;
  const status = String(capture?.status ?? '');
  return {
    providerPaymentId: String(capture?.id ?? ''),
    providerOrderId: orderId || String(capture?.supplementary_data?.related_ids?.order_id ?? ''),
    amountPaise: decimalToMinor(capture?.amount?.value, mu),
    currency,
    status: status === 'COMPLETED' ? 'captured' : status === 'DECLINED' || status === 'FAILED' ? 'failed' : status === 'REFUNDED' ? 'refunded' : 'created',
    method: 'paypal',
  };
}

export const paypal: PaymentProvider = {
  id: 'paypal',
  label: 'PayPal',

  isConfigured() {
    return Boolean(clientId() && clientSecret() && webhookId() && (env() === 'live' || env() === 'sandbox'));
  },
  hasCredentials() {
    return Boolean(clientId() && clientSecret());
  },
  readinessNote() {
    if (!clientId() || !clientSecret()) return 'PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET are not set.';
    if (!webhookId()) return 'PAYPAL_WEBHOOK_ID is not set, so PayPal events could not be verified.';
    if (env() !== 'live' && env() !== 'sandbox') return "PAYPAL_ENV must say 'live' or 'sandbox'.";
    return null;
  },

  async createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) fail(`Amount must be a positive whole number of minor units, got ${input.amountPaise}`);
    const currency = String(input.currency || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) fail(`Currency must be a three-letter code, got ${input.currency}`);
    if (!input.returnUrl || !input.cancelUrl) fail('A redirect checkout needs the return and cancel addresses.');
    const mu = Number.isInteger(input.minorUnit) ? input.minorUnit! : 2;
    if (ZERO_DECIMAL.has(currency) && mu !== 0) fail(`${currency} is taken without decimals by PayPal.`);
    const value = minorToDecimal(input.amountPaise, mu);
    const order = await call('/v2/checkout/orders', {
      requestId: input.idempotencyKey,
      json: {
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: input.reference.slice(0, 256),
          custom_id: input.reference.slice(0, 127),
          invoice_id: input.reference.slice(0, 127),
          description: `MMAKF order ${input.reference}`.slice(0, 127),
          amount: { currency_code: currency, value },
        }],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: 'MMAKF', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING',
              return_url: input.returnUrl, cancel_url: input.cancelUrl,
            },
          },
        },
      },
    });
    const pu = order?.purchase_units?.[0]?.amount;
    if (pu && (String(pu.currency_code).toUpperCase() !== currency || decimalToMinor(pu.value, mu) !== input.amountPaise)) {
      fail(`PayPal created an order for ${pu.value} ${pu.currency_code}, not ${value} ${currency}. Refusing to open checkout.`);
    }
    const approve = (order?.links ?? []).find((l: any) => l?.rel === 'payer-action' || l?.rel === 'approve')?.href;
    if (!order?.id || !approve) fail('PayPal returned an order with no approval address.');
    return { providerOrderId: String(order.id), checkout: { redirectUrl: String(approve) } };
  },

  verifyCheckout() {
    return false;
  },

  // PayPal webhooks can only be verified by asking PayPal: see verifyWebhookAsync().
  verifyWebhook(): WebhookResult {
    return { valid: false, eventId: '', eventType: '', raw: null };
  },

  async verifyWebhookAsync(rawBody: string, headers: Record<string, string>): Promise<WebhookResult> {
    let event: any;
    try { event = JSON.parse(rawBody); } catch { return { valid: false, eventId: '', eventType: '', raw: null }; }
    if (!webhookId()) return { valid: false, eventId: '', eventType: '', raw: null };
    const check = await call('/v1/notifications/verify-webhook-signature', {
      json: {
        auth_algo: headers['paypal-auth-algo'], cert_url: headers['paypal-cert-url'],
        transmission_id: headers['paypal-transmission-id'], transmission_sig: headers['paypal-transmission-sig'],
        transmission_time: headers['paypal-transmission-time'], webhook_id: webhookId(), webhook_event: event,
      },
    }).catch(() => null);
    if (check?.verification_status !== 'SUCCESS') return { valid: false, eventId: '', eventType: '', raw: null };
    const type = String(event?.event_type ?? '');
    const out: WebhookResult = { valid: true, eventId: String(event?.id ?? ''), eventType: type, raw: event };
    if (type === 'PAYMENT.CAPTURE.COMPLETED' || type === 'PAYMENT.CAPTURE.DENIED') {
      const r = event?.resource;
      const currency = String(r?.amount?.currency_code ?? '').toUpperCase();
      out.payment = captureToPayment(r, '', ZERO_DECIMAL.has(currency) ? 0 : 2);
    }
    return out;
  },

  async confirmReturn(params: Record<string, string>, expected: { providerOrderId: string; minorUnit: number }): Promise<VerifiedPayment | null> {
    const id = String(params.token ?? '');
    if (!id || id !== expected.providerOrderId) return null;
    let order: any;
    try {
      order = await call(`/v2/checkout/orders/${encodeURIComponent(id)}/capture`, { json: {}, requestId: `capture-${id}` });
    } catch (e: any) {
      // Captured already (a reload of the return page): read the order instead.
      if (String(e?.detail ?? '') !== 'ORDER_ALREADY_CAPTURED') throw e;
      order = await call(`/v2/checkout/orders/${encodeURIComponent(id)}`);
    }
    const capture = order?.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture) return null;
    return captureToPayment(capture, id, expected.minorUnit);
  },

  async fetchPayment(providerPaymentId: string): Promise<VerifiedPayment> {
    const c = await call(`/v2/payments/captures/${encodeURIComponent(providerPaymentId)}`);
    const currency = String(c?.amount?.currency_code ?? '').toUpperCase();
    return captureToPayment(c, '', ZERO_DECIMAL.has(currency) ? 0 : 2);
  },

  async refund(providerPaymentId: string, amountPaise: number, reason: string): Promise<RefundResult> {
    const c = await call(`/v2/payments/captures/${encodeURIComponent(providerPaymentId)}`);
    const currency = String(c?.amount?.currency_code ?? '').toUpperCase();
    const mu = ZERO_DECIMAL.has(currency) ? 0 : 2;
    const r = await call(`/v2/payments/captures/${encodeURIComponent(providerPaymentId)}/refund`, {
      json: { amount: { currency_code: currency, value: minorToDecimal(amountPaise, mu) }, note_to_payer: String(reason ?? '').slice(0, 255) },
    });
    return { providerRefundId: String(r?.id ?? ''), amountPaise, status: r?.status === 'COMPLETED' ? 'completed' : r?.status === 'CANCELLED' || r?.status === 'FAILED' ? 'failed' : 'processing' };
  },
};
