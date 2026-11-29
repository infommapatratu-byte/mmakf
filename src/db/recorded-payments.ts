// Payments received before online payment existed, or outside it (cash, UPI to
// the federation's account, bank transfer, cheque), recorded by the office so
// the student gets a numbered receipt and the register knows what was paid.
//
// The owner's request of 11 November 2026: students who trained with MMAKF
// before this system are joining it at their current belts, have already paid,
// and must be given receipts. Their belts are recorded on
// /admin/legacy-certificates; their payments are recorded here.
//
// WHAT A RECORDED PAYMENT IS. An order marked paid on the date the money was
// received, one line saying what it was for, a payment row with provider
// 'recorded' and the method and reference the office gives, and a receipt
// (invoice) numbered in the same unbroken series as every other. A line with
// an admission fee code counts as the admission paid, so the student is never
// asked for it again.
//
// WHAT IT IS NOT. It does not start a training period, enrol in a course or
// issue a grade: that is done where those things are done, and the activation
// backlog does not list these lines as waiting. Its ledger entries are office
// receipts, never gateway money, so settlement reconciliation (which matches
// the gateway's own payments) never looks for them. It cannot be used to mark
// an online order paid; it always creates its own order.
import { and, desc, eq, sql } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { writeAudit } from './federation';
import { issueInvoice, nextOrderNo } from './orders';
import { personByRef } from './offers';
import { FEE_MASTER } from '../data/fee-master-2026';
import { FEE_ADDITIONS, isRetiredFee } from '../data/fee-additions-2026-11-08';

// The whole catalogue the fee register loads: the master and the additions of
// 8 November 2026 (the Executive programme, Women's Self-Defence and the rest),
// which the desk could not name before.
const CATALOGUE = [...FEE_MASTER, ...FEE_ADDITIONS.filter((r) => !isRetiredFee(r.code) && !FEE_MASTER.some((m) => m.code === r.code))];
import { isPerMonth } from './public-fees';
import { formatMinor } from '../lib/inr';
import { isExtraClassFee } from '../lib/extra-classes';

type DB = any;
interface Ctx { principal: Principal }

export class RecordedPaymentError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'RecordedPaymentError';
  }
}

// Labels for how money arrived. Not payment addresses: no UPI handle is ever
// written in the source (tests/seed.test.ts).
export const PAYMENT_METHODS = {
  cash: 'Cash',
  'upi': 'UPI to the federation',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  other: 'Other',
} as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;
/** "Cash" → "cash", "UPI to the federation" stays as it is: for use mid-sentence. */
export const methodPhrase = (label: string) => label.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());

/** The register's fees an office may name on a recorded payment. */
export const RECORDABLE_FEES = CATALOGUE
  .filter((f) => ['training', 'course', 'membership', 'grading', 'certificate', 'admission'].includes(String(f.kind)) || f.code.startsWith('admission.'))
  .map((f) => ({ code: f.code, label: f.label, group: f.group, monthly: isPerMonth(f.code, f.label) }));

const LINE_KIND: Record<string, string> = { training: 'training', course: 'course', membership: 'membership', grading: 'grading', certificate: 'certificate' };

export async function recordEarlierPayment(db: DB, ctx: Ctx, input: Record<string, unknown>, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const person = await personByRef(db, input.member).catch((e: any) => { throw new RecordedPaymentError(e.code ?? 'not_found', e.message); });

  const feeCode = String(input.feeCode ?? '').trim();
  const fee = feeCode ? CATALOGUE.find((f) => f.code === feeCode) : null;
  if (feeCode && !fee) throw new RecordedPaymentError('invalid', 'Choose the fee from the list, or leave it empty and describe the payment.');
  // A monthly fee says how many months the money paid for. The student's
  // "paid until" date, and every fee reminder, is counted from these months
  // (src/db/fees-due.ts reads the line quantity), so a quarter recorded as one
  // month would have them reminded, wrongly, two months early.
  const monthly = !!fee && isPerMonth(fee.code, fee.label);
  const monthsText = String(input.months ?? '').trim();
  const months = monthly && monthsText ? Number(monthsText) : 1;
  if (monthly && !(Number.isInteger(months) && months >= 1 && months <= 36)) throw new RecordedPaymentError('invalid', 'Months paid for must be a whole number from 1 to 36.');
  // A per-class fee (any course's extra classes, src/lib/extra-classes.ts) says how many classes.
  const perClass = !!fee && (isExtraClassFee(fee.code) || /per class/i.test(fee.label));
  const classesText = String(input.classes ?? '').trim();
  const classes = perClass && classesText ? Number(classesText) : 1;
  if (perClass && !(Number.isInteger(classes) && classes >= 1 && classes <= 31)) throw new RecordedPaymentError('invalid', 'Classes paid for must be a whole number from 1 to 31.');
  const qty = monthly ? months : perClass ? classes : 1;
  const plainLabel = fee ? fee.label.replace(/ \((per (student|participant), )?per month\)$/i, '') : '';
  let description = (String(input.description ?? '').trim()
    || (monthly ? `${plainLabel}, ${months} month${months === 1 ? '' : 's'}` : perClass ? `${fee!.label.replace(/ \(per class.*\)$/i, '')}, ${classes} class${classes === 1 ? '' : 'es'}` : fee?.label) || '').slice(0, 200);
  if (description.length < 3) throw new RecordedPaymentError('invalid', 'Say what the payment was for.');

  const amountText = String(input.amountRupees ?? '').trim().replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(amountText)) throw new RecordedPaymentError('invalid', 'The amount must be in rupees, for example 1500.');
  const amountPaise = Math.round(Number(amountText) * 100);
  if (amountPaise <= 0 || amountPaise > 50_00_000_00) throw new RecordedPaymentError('invalid', 'The amount must be more than zero and at most ₹50,00,000.');

  const paidOn = String(input.paidOn ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn))) throw new RecordedPaymentError('invalid', 'Give the date the money was received.');
  const todayIst = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (paidOn > todayIst) throw new RecordedPaymentError('invalid', 'The date cannot be in the future.');
  if (paidOn < '1983-01-01') throw new RecordedPaymentError('invalid', 'That date is before the federation was founded.');
  // A monthly fee names the calendar months it pays for on the receipt —
  // "Standard Online Batch, December 2026 and January 2027" — counted from what
  // was paid before and the day received (after the 23rd: from next month).
  if (monthly && !String(input.description ?? '').trim()) {
    const { monthsForNewPayment, monthsLabel } = await import('./fees-due');
    const covered = await monthsForNewPayment(db, person.id, fee!.code, paidOn, months);
    if (covered.length) description = `${plainLabel}, ${monthsLabel(covered)}`.slice(0, 200);
  }

  const method = String(input.method ?? '') as PaymentMethod;
  if (!(method in PAYMENT_METHODS)) throw new RecordedPaymentError('invalid', 'Choose how the money was paid.');
  const reference = String(input.reference ?? '').trim().slice(0, 80);
  if (method !== 'cash' && reference.length < 3) throw new RecordedPaymentError('invalid', 'Give the UPI, bank or cheque reference, or the receipt-book number.');
  const note = String(input.note ?? '').trim().slice(0, 500);
  // An upgrade (src/db/course-upgrades.ts): the course the learner already paid
  // for is counted towards this one, and the receipt shows the full price, the
  // credit and what was paid. Paid as one payment of the difference.
  let credit: { amountPaise: number; label: string; fromFeeCode: string } | null = null;
  if (String(input.applyUpgradeCredit ?? '') === 'yes') {
    const { upgradeCreditFor, priceInForce, upgradeInto } = await import('./course-upgrades');
    if (!fee || !upgradeInto(fee.code).length) throw new RecordedPaymentError('invalid', 'That fee is not a course another course is credited towards.');
    const held = await upgradeCreditFor(db, person.id, fee.code, now);
    if (!held) throw new RecordedPaymentError('invalid', `${person.fullName} has no unused payment for the course credited towards ${fee.label}.`);
    const todayDay = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const price = (await priceInForce(db, fee.code, todayDay))?.amountPaise ?? Number(fee.amountPaise);
    const creditPaise = Math.min(held.availablePaise, price);
    if (amountPaise !== price - creditPaise) {
      const r = (p: number) => formatMinor(p).replace(/\.00$/, '');
      throw new RecordedPaymentError('invalid', `The upgrade is one payment of ${r(price - creditPaise)}: ${r(price)} for ${fee.label}, less ${r(creditPaise)} already paid for ${held.fromLabel}.`);
    }
    credit = { amountPaise: creditPaise, label: `Already paid for ${held.fromLabel}`, fromFeeCode: held.upgrade.from };
  }
  const grossPaise = amountPaise + (credit?.amountPaise ?? 0);

  // The same money recorded twice is the mistake this screen invites: the same
  // student, amount, date and reference is refused.
  const dupe = await db.select({ orderNo: s.orders.orderNo }).from(s.payments)
    .innerJoin(s.orders, eq(s.orders.id, s.payments.orderId))
    .where(and(
      eq(s.payments.provider, 'recorded'), eq(s.orders.personId, person.id), eq(s.payments.amountPaise, amountPaise),
      sql`${s.orders.paidAt}::date = ${paidOn}::date`,
      // One transfer can pay for several things (an admission and two months; a
      // parent and a child), so the payment row is keyed per order; the same
      // reference on the same student, amount and day is still refused.
      reference ? sql`(${s.payments.providerPaymentId} = ${`${method}:${reference}`} or ${s.payments.providerPaymentId} like ${`${method}:${reference}#%`})` : sql`true`,
    )).limit(1);
  if (dupe.length) throw new RecordedPaymentError('duplicate', `This payment is already recorded (order ${dupe[0].orderNo}).`);

  // Noon in India on the day received: the receipt shows the right date in every time zone a reader is likely to be in.
  const paidAt = new Date(`${paidOn}T12:00:00+05:30`);
  const isAdmissionFee = feeCode.startsWith('admission.');
  // Admission is billed as an 'other' line, exactly as createOrder() adds it (admissionLine()).
  const kind = isAdmissionFee ? 'other' : LINE_KIND[String(fee?.kind ?? '')] ?? 'other';

  const result = await db.transaction(async (tx: DB) => {
    const orderNo = await nextOrderNo(tx);
    const [order] = await tx.insert(s.orders).values({
      orderNo, personId: person.id, buyerName: person.fullName, email: person.email ?? null,
      status: 'paid', subtotalPaise: grossPaise, taxPaise: 0, shippingPaise: 0, totalPaise: amountPaise,
      discountPaise: credit?.amountPaise ?? 0,
      reductions: credit ? [{ kind: 'upgrade_credit', label: credit.label, amountPaise: credit.amountPaise, fromFeeCode: credit.fromFeeCode }] as any : null,
      fulfilment: 'not_required', paidAt, expiresAt: null,
      notes: `Recorded payment: received by ${methodPhrase(PAYMENT_METHODS[method])} on ${paidOn}${reference ? ` (ref. ${reference})` : ''}, recorded by ${ctx.principal.label}.${note ? ` ${note}` : ''}`,
    }).returning();
    // The total is exactly what was received. Per month it is whole paise,
    // rounded down by integer arithmetic where the months do not divide it.
    const unit = (grossPaise - (grossPaise % qty)) / qty;
    const [line] = await tx.insert(s.orderLines).values({
      orderId: order.id, kind, feeCode: fee?.code ?? null, refType: 'recorded_payment',
      description, quantity: qty, unitPricePaise: unit, taxRateBps: 0, taxPaise: 0, totalPaise: grossPaise,
    }).returning();
    const [payment] = await tx.insert(s.payments).values({
      orderId: order.id, provider: 'recorded', providerOrderId: orderNo,
      providerPaymentId: reference ? `${method}:${reference}#${orderNo}` : `${method}:${orderNo}`,
      amountPaise, status: 'captured', method, capturedAt: paidAt,
      idempotencyKey: `recorded:${orderNo}`,
    }).returning();
    // The books: income on the day the money came in, held as office receipts
    // (cash or the federation's bank), never as gateway money to be settled.
    await tx.insert(s.ledgerEntries).values([
      { account: `income.${kind}`, direction: 'credit', amountPaise, orderId: order.id, orderLineId: line.id, paymentId: payment.id, description, occurredOn: paidOn },
      { account: 'assets.office_receipts', direction: 'debit', amountPaise, orderId: order.id, paymentId: payment.id, description: `Received by ${methodPhrase(PAYMENT_METHODS[method])} — ${orderNo}`, occurredOn: paidOn },
    ]);
    // The receipt says how and when the money came in, frozen with the rest.
    const invoice = await issueInvoice(tx, order.id, { recorded: { paidOn, method: PAYMENT_METHODS[method], reference: reference || null, ...(monthly ? { months } : {}) } });
    await writeAudit(tx, ctx as any, {
      entityType: 'order', entityId: order.id, action: 'create',
      newValue: { event: 'recorded_payment', orderNo, personId: person.id, amountPaise, paidOn, method, reference: reference || null, feeCode: fee?.code ?? null, months, paymentId: payment.id, invoiceNo: invoice.invoiceNo },
    });
    return { order, invoiceNo: invoice.invoiceNo as string, person };
  });
  // The receipt email and the entry in the student's account, exactly as for a
  // payment made online; never throws.
  const { queuePaymentReceiptSafely } = await import('../lib/receipts');
  await queuePaymentReceiptSafely(db, result.order.id);
  return result;
}

/** The latest recorded payments, for the office's list. */
export async function recentRecordedPayments(db: DB, principal: Principal, limit = 50) {
  assertCanAnywhere(principal, 'finance:read');
  return db.select({
    orderNo: s.orders.orderNo, paidAt: s.orders.paidAt, totalPaise: s.orders.totalPaise,
    fullName: s.persons.fullName, federationId: s.persons.federationId,
    method: s.payments.method, invoiceNo: s.invoices.invoiceNo,
    description: sql<string>`(select description from order_lines where order_id = ${s.orders.id} order by id limit 1)`,
  }).from(s.payments)
    .innerJoin(s.orders, eq(s.orders.id, s.payments.orderId))
    .leftJoin(s.persons, eq(s.persons.id, s.orders.personId))
    .leftJoin(s.invoices, eq(s.invoices.orderId, s.orders.id))
    .where(eq(s.payments.provider, 'recorded'))
    .orderBy(desc(s.payments.id)).limit(limit);
}
