// Payment provider abstraction (§17).
//
// Every gateway is reached through this interface, so switching provider — or
// running two at once — is a configuration change rather than a rewrite. A
// federation should not be locked to one supplier's pricing or terms, and the
// commerce tables deliberately store `provider` as a plain string for the same
// reason.
//
// What a provider is NOT allowed to do: decide that an order is paid. Only a
// verified `captured` signal, reconciled against the amount we asked for, marks
// an order paid. Returning from a payment page proves nothing — the customer
// controls that redirect.

export interface CreateOrderInput {
  /** Integer paise. Never a float. */
  amountPaise: number;
  currency: string;
  /** Our order number, sent so the provider's dashboard is searchable by it. */
  reference: string;
  customer?: { name?: string; email?: string; phone?: string };
  notes?: Record<string, string>;
  /** Retrying with the same key must never charge twice. */
  idempotencyKey: string;
  /** The currency's ISO 4217 exponent: 2 for INR and GBP, 0 for JPY. */
  minorUnit?: number;
  /** Where a redirect checkout (Stripe, PayPal) returns the buyer, paid or not. */
  returnUrl?: string;
  cancelUrl?: string;
}

export interface CreateOrderResult {
  providerOrderId: string;
  /** Everything the browser needs to open checkout. Never includes a secret. */
  checkout: Record<string, unknown>;
}

export interface VerifiedPayment {
  providerPaymentId: string;
  providerOrderId: string;
  amountPaise: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  method?: string;
  feePaise?: number;
  taxPaise?: number;
  failureReason?: string;
}

/** One payment against a gateway order, as the gateway reports it. */
export interface GatewayOrderPayment {
  status: VerifiedPayment['status'];
  /** When the gateway created it; null when it did not say. */
  createdAt: Date | null;
}

export interface WebhookResult {
  /** False means the signature did not verify — treat the body as hostile. */
  valid: boolean;
  eventId: string;
  eventType: string;
  payment?: VerifiedPayment;
  raw: unknown;
}

export interface RefundResult {
  providerRefundId: string;
  amountPaise: number;
  status: 'requested' | 'processing' | 'completed' | 'failed';
}

export interface PaymentProvider {
  readonly id: string;
  readonly label: string;

  /**
   * True when this provider may take money END TO END.
   *
   * Stricter than "the credentials are present", on purpose: a gateway that
   * could take a payment and never confirm it must not be selected. This is the
   * question selection and routing ask, and the only one they may act on.
   */
  isConfigured(): boolean;

  /**
   * True when the credentials themselves are present, whatever else is wrong.
   *
   * Optional, because for a provider with nothing further to satisfy the two
   * answers are the same one — providerHasCredentials() falls back to
   * isConfigured() and says so. It exists because "no keys" and "keys fine,
   * something else missing" send an operator to different places, and a surface
   * that collapses them tells somebody to re-enter credentials that are right.
   */
  hasCredentials?(): boolean;

  /**
   * Why this provider cannot be used, in one operator-facing sentence, when
   * isConfigured() is false. Null when there is nothing to add.
   *
   * Optional so that no caller has to know a particular gateway's rules in
   * order to explain a routing decision. Never returns a secret.
   */
  readinessNote?(): string | null;

  createOrder(input: CreateOrderInput): Promise<CreateOrderResult>;

  /**
   * Verify the signed handshake the browser returns from checkout. Proves the
   * client did not fabricate a success, but is NOT on its own proof of capture:
   * the payment is still confirmed against the provider's API or webhook.
   */
  verifyCheckout(fields: Record<string, string>): boolean;

  /** Verify and parse a webhook. Must never trust an unverified body. */
  verifyWebhook(rawBody: string, headers: Record<string, string>): WebhookResult;

  /**
   * For a gateway that verifies webhooks by calling back (PayPal). When present
   * it is used instead of verifyWebhook().
   */
  verifyWebhookAsync?(rawBody: string, headers: Record<string, string>): Promise<WebhookResult>;

  /**
   * For a redirect checkout: confirm with the gateway, on the buyer's return,
   * whether the payment was taken. The return proves nothing by itself; this
   * asks the gateway and answers with what it says.
   */
  confirmReturn?(params: Record<string, string>, expected: { providerOrderId: string; minorUnit: number }): Promise<VerifiedPayment | null>;

  /** Authoritative state, read from the provider rather than from the client. */
  fetchPayment(providerPaymentId: string): Promise<VerifiedPayment>;

  /**
   * Every payment made against one gateway order, read from the gateway. Asked
   * before a replacement order is opened, so a payment that may already have
   * been taken is never paid a second time (src/db/payment-guard.ts).
   * Optional: a provider without it cannot be asked.
   */
  orderPayments?(providerOrderId: string): Promise<GatewayOrderPayment[]>;

  refund(providerPaymentId: string, amountPaise: number, reason: string): Promise<RefundResult>;
}

/** Thrown for provider faults, so callers can distinguish them from bugs. */
export class PaymentProviderError extends Error {
  readonly provider: string;
  readonly detail: unknown;

  constructor(provider: string, message: string, detail?: unknown) {
    super(`[${provider}] ${message}`);
    this.name = 'PaymentProviderError';
    this.provider = provider;
    this.detail = detail;
  }
}

/** "6400" minor units at exponent 2 → "64.00", without arithmetic on the amount. */
export function minorToDecimal(minor: number, minorUnit = 2): string {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new PaymentProviderError('internal', `Not a whole amount: ${minor}`);
  if (minorUnit === 0) return String(minor);
  const digits = String(minor).padStart(minorUnit + 1, '0');
  return `${digits.slice(0, -minorUnit)}.${digits.slice(-minorUnit)}`;
}

/** "64.00" → 6400 at exponent 2; refuses more decimals than the currency has. */
export function decimalToMinor(value: unknown, minorUnit = 2): number {
  const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(value ?? '').trim());
  if (!m) return Number.NaN;
  const frac = (m[2] ?? '').replace(/0+$/, '');
  if (frac.length > minorUnit) return Number.NaN;
  return Number(m[1] + frac.padEnd(minorUnit, '0'));
}
