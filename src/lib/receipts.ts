// Payment receipts: one email (and one inbox entry for a known person) per paid order.
//
// WHY NOT THROUGH THE DOMAIN-EVENT FEED. ORDER_PAID is catalogued with a
// 'confidential' floor, and the notifications consumer drains only up to
// 'member', so a receipt routed through the feed would be stepped over and never
// sent. A receipt is the buyer's own record of their own payment; it is queued
// directly, addressed to the order's own email (and the person, when there is
// one), and deduplicated on notifications.dedupe_key — a unique column — so a
// redelivered webhook, a replayed event or a retried cron can never send two.
//
// IT NEVER THROWS INTO THE PAYMENT PATH. The money is already recorded when this
// runs; failing to queue a receipt must not turn a captured payment into a 500
// that Razorpay retries. Failures are logged and reported to the caller.

import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { isUniqueViolation } from '@/db/pgerror';
import { render } from '@/lib/email-templates';
import { formatINR } from '@/db/fees';
import { formatMoney } from '@/db/currency';
import { log } from '@/lib/observability';

type DB = any;

export interface ReceiptResult {
  queued: number;
  deduplicated: number;
  skipped?: string;
}

function paidOnIST(d: Date | string | null | undefined): string {
  const date = d ? new Date(d) : new Date();
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) + ' IST';
}

/** The amount as charged: rupees, or the currency an order abroad was paid in. */
export function receiptAmount(order: any): string {
  const p = order?.presentment;
  if (p && Number.isSafeInteger(p.totalMinor) && typeof p.currency === 'string') {
    return formatMoney(p.totalMinor, { code: p.currency, minorUnit: Number.isInteger(p.minorUnit) ? p.minorUnit : 2, symbol: p.symbol ?? null });
  }
  return formatINR(Number(order?.totalPaise ?? 0));
}

/** The secure link to a receipt: its number and the token issued with it. */
export function receiptLink(invoice: { invoiceNo?: string | null; verifyToken?: string | null } | null | undefined): string {
  if (!invoice?.invoiceNo || !invoice.verifyToken) return 'https://www.mmakf.in/my/orders';
  return `https://www.mmakf.in/receipt/${encodeURIComponent(invoice.invoiceNo)}?t=${encodeURIComponent(invoice.verifyToken)}`;
}

/** Queue the receipt for one order. Safe to call any number of times. */
export async function queuePaymentReceipt(db: DB, orderId: number): Promise<ReceiptResult> {
  const order = (await db.select().from(s.orders).where(eq(s.orders.id, orderId)).limit(1))[0];
  if (!order) return { queued: 0, deduplicated: 0, skipped: 'no such order' };
  if (!order.paidAt) return { queued: 0, deduplicated: 0, skipped: 'order is not paid' };

  const invoice = (await db.select().from(s.invoices).where(eq(s.invoices.orderId, orderId)).limit(1))[0] ?? null;
  const person = order.personId
    ? (await db.select().from(s.persons).where(eq(s.persons.id, order.personId)).limit(1))[0] ?? null
    : null;

  const recipientEmail: string | null = order.email || person?.email || null;
  const fullName = person?.fullName || order.buyerName || 'Member';
  const values = {
    fullName,
    orderNo: order.orderNo,
    amount: receiptAmount(order),
    paidOn: paidOnIST(order.paidAt),
    invoiceNo: invoice?.invoiceNo ?? 'issued with your order',
    // THE SAME RECEIPT, BOTH WAYS (communication policy, 14 November 2026):
    // the email and the WhatsApp message carry this number and this link, to
    // the one receipt issued from the verified payment.
    receiptUrl: receiptLink(invoice),
  };
  const rendered = render('payment_receipt', values);
  const linkUrl = invoice?.invoiceNo ? `/my/invoice/${encodeURIComponent(invoice.invoiceNo)}` : '/my/orders';

  const result: ReceiptResult = { queued: 0, deduplicated: 0 };
  const channels: Array<'email' | 'in_app'> = [];
  if (recipientEmail || order.personId) channels.push('email');
  if (order.personId) channels.push('in_app');
  if (!channels.length) return { ...result, skipped: 'order has no email and no person' };

  for (const channel of channels) {
    try {
      await db.insert(s.notifications).values({
        personId: order.personId ?? null,
        userId: null,
        channel,
        title: rendered.subject,
        body: rendered.text,
        linkUrl,
        recipientEmail: channel === 'email' ? recipientEmail : null,
        recipientName: fullName,
        template: 'payment_receipt',
        payload: values as any,
        topic: rendered.topic,
        priority: 'high',
        dedupeKey: `receipt:order:${orderId}:${channel}`,
        status: 'queued',
      });
      result.queued++;
    } catch (err) {
      if (isUniqueViolation(err)) { result.deduplicated++; continue; }
      throw err;
    }
  }
  return result;
}

/** The webhook's entry point: never throws, always logs. */
export async function queuePaymentReceiptSafely(db: DB, orderId: number): Promise<void> {
  try {
    const r = await queuePaymentReceipt(db, orderId);
    log.info('receipts.queued', { orderId, ...r });
  } catch (err: any) {
    log.warn('receipts.failed', { orderId, error: String(err?.message ?? err).slice(0, 300) });
  }
}

/**
 * Email a paid order's receipt again — the office's button, for a learner who
 * lost it or whose email was added after they paid. A new message each time
 * (its own dedupe key), to the address given or the one on the record; the
 * original automatic receipt is untouched.
 */
export async function resendPaymentReceipt(db: DB, orderId: number, toEmail?: string | null): Promise<{ sentTo: string }> {
  const order = (await db.select().from(s.orders).where(eq(s.orders.id, orderId)).limit(1))[0];
  if (!order?.paidAt) throw new Error('That order is not paid, so it has no receipt.');
  const invoice = (await db.select().from(s.invoices).where(eq(s.invoices.orderId, orderId)).limit(1))[0] ?? null;
  const person = order.personId ? (await db.select().from(s.persons).where(eq(s.persons.id, order.personId)).limit(1))[0] ?? null : null;
  const email = String(toEmail ?? '').trim().toLowerCase() || person?.email || order.email || '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('There is no email address to send the receipt to. Add one to the record first.');
  const fullName = person?.fullName || order.buyerName || 'Member';
  const values = {
    fullName, orderNo: order.orderNo, amount: receiptAmount(order), paidOn: paidOnIST(order.paidAt),
    invoiceNo: invoice?.invoiceNo ?? 'issued with your order', receiptUrl: receiptLink(invoice),
  };
  const rendered = render('payment_receipt', values);
  await db.insert(s.notifications).values({
    personId: order.personId ?? null, userId: null, channel: 'email',
    title: rendered.subject, body: rendered.text,
    linkUrl: invoice?.invoiceNo ? `/my/invoice/${encodeURIComponent(invoice.invoiceNo)}` : '/my/orders',
    recipientEmail: email, recipientName: fullName, template: 'payment_receipt', payload: values as any,
    topic: rendered.topic, priority: 'high',
    dedupeKey: `receipt:order:${orderId}:email:resent:${Date.now()}`,
    status: 'queued',
  });
  return { sentTo: email };
}
