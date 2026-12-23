// No replacement payment while the first one's outcome is unclear.
//
// Master corrective brief, section 08 (owner, 23 December 2026): "Never create
// a replacement payment while the original payment outcome is ambiguous." and
// "If the user's bank account is debited but confirmation is delayed, display:
// 'Your payment is being verified. Please do not pay again.'"
//
// THE HOLE THIS CLOSES. Every press of Pay opened a new gateway order: a new
// internal order for a fee, an entry, a renewal or a basket, or a new gateway
// order on the same internal order for a course or a marketplace order. A payer
// who finished a UPI payment in the bank's app, saw the window close before it
// heard, and pressed Pay again could pay twice, once on each gateway order.
// Razorpay refunds a second payment made on an order that is already paid, but
// two gateway orders are two orders to Razorpay, and confirmPayment() would
// mark the one purchase paid twice.
//
// So before a new gateway order is opened, the earlier attempts at the same
// purchase are found here, and the gateway is asked about each one
// (GET /v1/orders/:id/payments, through the provider's orderPayments()):
//   - a payment taken or held (captured, authorized): refused, with the
//     brief's words and the earlier reference;
//   - a payment started less than half an hour ago and not finished (created):
//     refused, since it may still be approved in the bank's app;
//   - only failed or refunded payments, or none: a new attempt may start;
//   - the gateway could not be asked (an error, no answer in eight seconds):
//     refused, because "could not check" is not "nothing was taken".
//
// "The same purchase" is an open order (awaiting payment, expired or failed)
// from the last seven days that holds:
//   - the same thing by reference: an entry, a charter renewal, a sponsorship
//     application (refType and refId); for references the browser supplied,
//     only the same buyer's orders count, so nobody learns another person's
//     order number;
//   - the same fee for the same member record;
//   - the same product for the same buyer: the signed-in member, the same
//     email, or the same mobile number.
//
// NOT COVERED, on purpose:
//   - Manual UPI. There is no gateway to ask: the office confirms against the
//     bank statement.
//   - Stripe and PayPal (orders from abroad). Their redirect flows confirm with
//     the gateway on return (src/pages/api/payments/return.ts), and they have
//     no orderPayments() yet.
//   - Payment links (/pay/<token>). One gateway order serves the link for its
//     whole life (src/db/quote-to-order.ts), and Razorpay refunds a second
//     payment on an order that is already paid.
//   - A new institution application (src/pages/api/affiliate/register.ts): a
//     second application is a second application.
//   - A deployment without gateway credentials cannot ask, so it does not.

import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { providerById, providerHasCredentials, type GatewayOrderPayment } from '@/lib/payments';
import { paymentInFlight, paymentPending, paymentUnchecked } from '@/lib/payment-messages';

type DB = any;

/** How far back an earlier attempt at the same purchase still counts. */
export const LOOKBACK_DAYS = 7;
/**
 * A gateway payment still "created" after this long is taken as abandoned: an
 * unapproved UPI request or a bank page left open. Before it, it may still be
 * approved, so a new payment waits.
 */
export const PENDING_MINUTES = 30;
/** Orders whose attempts are looked at. A paid order is refused elsewhere, as paid. */
export const OPEN_ORDER_STATUSES = ['awaiting_payment', 'expired', 'failed'] as const;
/** The most attempts asked about for one new payment. */
const MAX_ATTEMPTS = 10;

export interface PurchaseKeys {
  /** The thing bought, by reference (an entry, a renewal, an application). */
  refs?: Array<{ refType: string; refId: number }>;
  /** Fees, for `personId`. */
  feeCodes?: string[];
  /** Products, for `buyer`. */
  variantIds?: number[];
  /** The member record a fee is charged to. */
  personId?: number | null;
  /**
   * Who is paying. When given, a reference counts only on this buyer's own
   * orders: a reference the browser supplied must not reveal another buyer's
   * order. Leave it out for a reference the server resolved itself.
   */
  buyer?: { personId?: number | null; email?: string | null; phone?: string | null } | null;
}

/** Asks the gateway about one gateway order; null when this provider cannot be asked. */
export type OrderPaymentsLookup = (provider: string, providerOrderId: string) => Promise<GatewayOrderPayment[] | null>;

export class PaymentInFlightError extends Error {
  readonly code = 'payment_being_verified';
  constructor(
    /** The earlier order: the reference the payer is given. */
    readonly orderNo: string,
    readonly reason: 'taken' | 'pending' | 'unchecked',
    message: string,
  ) {
    super(message);
    this.name = 'PaymentInFlightError';
  }
}

export function isPaymentInFlightError(err: unknown): err is PaymentInFlightError {
  return err instanceof PaymentInFlightError || (err as any)?.name === 'PaymentInFlightError';
}

/** The provider's own answer, or null when it has nothing to ask (manual UPI) or no credentials here. */
export const gatewayLookup: OrderPaymentsLookup = async (provider, providerOrderId) => {
  const p = providerById(provider);
  if (!p?.orderPayments || !providerHasCredentials(p)) return null;
  return p.orderPayments(providerOrderId);
};

const digits10 = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '').slice(-10) : '');

/** Open orders from the last week that are the same purchase as `keys`. */
export async function earlierOrdersFor(db: DB, keys: PurchaseKeys, now: Date = new Date()): Promise<number[]> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
  const refs = (keys.refs ?? []).filter((r) => typeof r?.refType === 'string' && r.refType && Number.isInteger(r.refId));
  const feeCodes = [...new Set((keys.feeCodes ?? []).filter((c) => typeof c === 'string' && c))];
  const variantIds = [...new Set((keys.variantIds ?? []).filter((v) => Number.isInteger(v)))];
  const personId = Number.isInteger(keys.personId) ? (keys.personId as number) : null;

  // The buyer, by whatever they gave: the signed-in member, an email, a mobile number.
  const b = keys.buyer ?? null;
  const buyerPerson = b && Number.isInteger(b.personId) ? (b.personId as number) : null;
  const buyerEmail = b && typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const buyerPhone = b ? digits10(b.phone) : '';
  const buyerIs: any[] = [];
  if (buyerPerson != null) buyerIs.push(eq(s.orders.personId, buyerPerson));
  if (buyerEmail.includes('@')) buyerIs.push(sql`lower(${s.orders.email}) = ${buyerEmail}`);
  if (buyerPhone.length === 10) buyerIs.push(sql`right(regexp_replace(coalesce(${s.orders.phone}, ''), '[^0-9]', '', 'g'), 10) = ${buyerPhone}`);
  const sameBuyer = buyerIs.length ? or(...buyerIs) : null;

  const same: any[] = [];
  for (const r of refs) {
    const thing = and(eq(s.orderLines.refType, r.refType), eq(s.orderLines.refId, r.refId));
    if (!b) same.push(thing);
    else if (sameBuyer) same.push(and(thing, sameBuyer));
  }
  if (personId != null && feeCodes.length) same.push(and(eq(s.orders.personId, personId), inArray(s.orderLines.feeCode, feeCodes)));
  if (variantIds.length && sameBuyer) same.push(and(inArray(s.orderLines.variantId, variantIds), sameBuyer));
  if (!same.length) return [];

  const rows = await db.selectDistinct({ id: s.orders.id }).from(s.orders)
    .innerJoin(s.orderLines, eq(s.orderLines.orderId, s.orders.id))
    .where(and(inArray(s.orders.status, [...OPEN_ORDER_STATUSES]), gte(s.orders.createdAt, since), or(...same)))
    .limit(50);
  return rows.map((r: any) => Number(r.id));
}

/**
 * Refuses a new gateway order while an earlier attempt at the same purchase
 * may have taken money. Throws PaymentInFlightError; returns when a new
 * payment may start.
 *
 * `orderIds`: orders paid again on the same order (a course, a marketplace
 * order), whose own earlier attempts count. `keys`: the purchase, for a flow
 * that opens a new order every time.
 */
export async function assertNoPaymentInFlight(
  db: DB,
  target: { orderIds?: number[]; keys?: PurchaseKeys },
  opts: { lookup?: OrderPaymentsLookup; now?: Date } = {},
): Promise<void> {
  const now = opts.now ?? new Date();
  const lookup = opts.lookup ?? gatewayLookup;
  const ids = new Set<number>((target.orderIds ?? []).filter((n) => Number.isInteger(n)));
  if (target.keys) for (const id of await earlierOrdersFor(db, target.keys, now)) ids.add(id);
  if (!ids.size) return;

  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
  const attempts = await db.select({
    provider: s.payments.provider,
    providerOrderId: s.payments.providerOrderId,
    orderNo: s.orders.orderNo,
  })
    .from(s.payments)
    .innerJoin(s.orders, eq(s.orders.id, s.payments.orderId))
    .where(and(
      inArray(s.payments.orderId, [...ids]),
      inArray(s.orders.status, [...OPEN_ORDER_STATUSES]),
      // A payment the webhook already reported failed, captured or refunded is
      // settled one way or the other: only the open ones are asked about.
      inArray(s.payments.status, ['created', 'authorized']),
      gte(s.payments.createdAt, since),
    ))
    .orderBy(desc(s.payments.id))
    .limit(MAX_ATTEMPTS);

  const asked = new Set<string>();
  for (const a of attempts) {
    const ref = String(a.providerOrderId ?? '');
    if (!ref || asked.has(`${a.provider}:${ref}`)) continue;
    asked.add(`${a.provider}:${ref}`);

    let found: GatewayOrderPayment[] | null;
    try {
      found = await lookup(String(a.provider), ref);
    } catch {
      throw new PaymentInFlightError(a.orderNo, 'unchecked', paymentUnchecked(a.orderNo));
    }
    if (found == null) continue;

    if (found.some((p) => p.status === 'captured' || p.status === 'authorized')) {
      throw new PaymentInFlightError(a.orderNo, 'taken', paymentInFlight(a.orderNo));
    }
    const pending = found.some((p) => p.status === 'created'
      && (!p.createdAt || now.getTime() - p.createdAt.getTime() < PENDING_MINUTES * 60_000));
    if (pending) throw new PaymentInFlightError(a.orderNo, 'pending', paymentPending(a.orderNo));
  }
}
