// Coupons, scholarships and recorded payments (the owner's request of 11
// November 2026): a coupon is a code the office creates and the server prices;
// a scholarship is a private award to one student, applied without a code; a
// payment received at the desk or before online payment gets a numbered
// receipt and counts (admission is never charged twice).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createOrder, beginPayment, confirmPayment, invoiceForBuyer } from '../src/db/orders';
import { ensureFeeMaster } from '../src/db/fee-register';
import { createPerson } from '../src/db/federation';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { hasPaidAdmission } from '../src/db/admission';
import { activationBacklog } from '../src/db/entitlements';
import { createCoupon, setCouponStatus, awardScholarship, endScholarship, orderReductions, listCoupons, listScholarships } from '../src/db/offers';
import { recordEarlierPayment } from '../src/db/recorded-payments';
import { testAccountSigns } from '../src/db/accounts';
import { feesDueFor, addMonths } from '../src/db/fees-due';
import { federationToday } from '../src/db/orders';

process.env.DATABASE_URL = 'postgresql://member-offers-test/pglite';
let db: any;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const as = (role: string, userId: number | null = null) => ({ principal: { userId, label: `Test ${role}`, bindings: [{ role, scopeType: 'national', scopeId: null }] } }) as any;
let office: any;
let finance: any;
const TRAINING = 'training.online.standard.month'; // ₹1,500 in the register
let n = 0;
const person = async (fullName: string) => {
  n++;
  return createPerson(db, sys, { fullName, email: `student${n}@example.in`, phone: `98760${String(10000 + n).slice(-5)}` } as any);
};
// One parent's email for every child, as a family pays: the per-student limit
// must still count each child separately.
const trainingOrder = (personId: number, extra: Record<string, unknown> = {}) => createOrder(db, null, {
  personId, buyerName: 'Parent', email: 'parent@example.in',
  lines: [{ kind: 'training', feeCode: TRAINING, description: 'Standard Online Batch', quantity: 1 }], ...extra,
} as any);
const pay = async (order: any) => {
  const p = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
  await confirmPayment(db, null, { providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: p.providerOrderId, amountPaise: order.totalPaise, currency: 'INR', status: 'captured', method: 'upi' } as any);
};
const ledgerOf = async (orderId: number) => db.select().from(s.ledgerEntries).where(eq(s.ledgerEntries.orderId, orderId));

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  await ensureFeeMaster(db);
  const [o] = await db.insert(s.users).values({ email: 'office@mmakf.example' }).returning();
  const [f] = await db.insert(s.users).values({ email: 'finance@mmakf.example' }).returning();
  office = as('SUPER_ADMIN', o.id);
  finance = as('FINANCE_OFFICER', f.id);
});

describe('coupons', () => {
  it('are created by the office only, with a percentage or an amount, never both, and never twice', async () => {
    await expect(createCoupon(db, as('REFEREE'), { code: 'NOPE10', percent: '10' })).rejects.toMatchObject({ name: 'ForbiddenError' });
    await expect(createCoupon(db, office, { code: 'BOTH', percent: '10', amountRupees: '100' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(createCoupon(db, office, { code: 'x', percent: '10' })).rejects.toMatchObject({ code: 'invalid' });
    const c = await createCoupon(db, office, { code: 'welcome10', label: 'Welcome offer', scope: 'fees', percent: '10', perPerson: '1' });
    expect(c).toMatchObject({ code: 'WELCOME10', status: 'active', maxPerSubject: 1 });
    await expect(createCoupon(db, office, { code: 'WELCOME10', percent: '5' })).rejects.toMatchObject({ code: 'duplicate' });
    expect((await listCoupons(db, office.principal)).map((x: any) => x.code)).toContain('WELCOME10');
  });

  it('take off only what they apply to: never admission, never the shop under "fees"', async () => {
    const lines = [
      { kind: 'training', feeCode: TRAINING, totalPaise: 150000 },
      { kind: 'other', feeCode: 'admission.academy', totalPaise: 50000 },
      { kind: 'product', feeCode: null, totalPaise: 450000 },
    ];
    const r = await orderReductions(db, { personId: null, email: 'a@example.in', lines, codes: [' welcome10 '] });
    expect(r.refused).toEqual([]);
    expect(r.applied).toEqual([expect.objectContaining({ kind: 'coupon', label: 'Coupon WELCOME10', amountPaise: 15000 })]);
    const bad = await orderReductions(db, { personId: null, lines, codes: ['NOSUCH1'] });
    expect(bad.applied).toEqual([]);
    expect(bad.refused[0]).toMatch(/not a coupon the federation has issued/);
  });

  it('reduce the order the server prices, are recorded on it, used once per student, and the books balance', async () => {
    const p = await person('Coupon Student');
    const order: any = await trainingOrder(p.id, { discountCodes: ['WELCOME10'] });
    expect(order).toMatchObject({ subtotalPaise: 150000, discountPaise: 15000, totalPaise: 135000 });
    expect(order.reductions).toEqual([expect.objectContaining({ kind: 'coupon', code: 'WELCOME10', amountPaise: 15000 })]);
    const [red] = await db.select().from(s.discountRedemptions).where(eq(s.discountRedemptions.orderId, order.id));
    expect(red).toMatchObject({ personId: p.id, amountMinor: 15000 });
    // The same student again, while the first order is open: refused, and said.
    await expect(trainingOrder(p.id, { discountCodes: ['WELCOME10'] })).rejects.toMatchObject({ code: 'coupon', message: expect.stringMatching(/already used/) });

    await pay(order);
    const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.orderId, order.id));
    expect(inv.snapshot).toMatchObject({ discountPaise: 15000, totalPaise: 135000, reductions: [{ label: 'Coupon WELCOME10', amountPaise: 15000 }] });
    const ledger = await ledgerOf(order.id);
    const sum = (d: string) => ledger.filter((l: any) => l.direction === d).reduce((a: number, l: any) => a + Number(l.amountPaise), 0);
    expect(sum('credit')).toBe(150000);
    expect(sum('debit')).toBe(150000);
    expect(ledger).toContainEqual(expect.objectContaining({ account: 'expense.discounts', direction: 'debit', amountPaise: 15000 }));
  });

  it('a paused or ended coupon is refused, and the buyer is told rather than charged more', async () => {
    const paused = await createCoupon(db, office, { code: 'PAUSEME', scope: 'all', amountRupees: '200' });
    await setCouponStatus(db, office, paused.id, 'suspended');
    const p = await person('Paused Coupon Student');
    await expect(trainingOrder(p.id, { discountCodes: ['PAUSEME'] })).rejects.toMatchObject({ code: 'coupon', message: expect.stringMatching(/not active/) });
    await createCoupon(db, office, { code: 'JANONLY', scope: 'all', percent: '5', validFrom: '2026-01-01', validTo: '2026-01-31' });
    const r = await orderReductions(db, { personId: p.id, lines: [{ kind: 'training', feeCode: TRAINING, totalPaise: 150000 }], codes: ['JANONLY'], now: new Date('2026-11-11T10:00:00Z') });
    expect(r.refused[0]).toMatch(/has ended/);
  });

  it('a shop coupon applies to shop goods at the shop checkout', async () => {
    const [prod] = await db.insert(s.products).values({ sku: 'TEST-BELT', name: 'Test belt', status: 'active' }).returning();
    const [v] = await db.insert(s.productVariants).values({ productId: prod.id, sku: 'TEST-BELT-STD', label: 'Standard', pricePaise: 100000, stockQty: 5, stockCountedAt: new Date(), status: 'active' }).returning();
    await createCoupon(db, office, { code: 'SHOP200', scope: 'shop', amountRupees: '200' });
    const order: any = await createOrder(db, null, { email: 'buyer@example.in', lines: [{ kind: 'product', variantId: v.id, description: 'Belt', quantity: 1 }], discountCodes: ['SHOP200'] } as any);
    expect(order).toMatchObject({ discountPaise: 20000, totalPaise: 80000 });
    await expect(createOrder(db, null, { email: 'buyer@example.in', lines: [{ kind: 'training', feeCode: TRAINING, description: 'x', quantity: 1 }], discountCodes: ['SHOP200'] } as any))
      .rejects.toMatchObject({ code: 'coupon', message: expect.stringMatching(/does not apply/) });
  });
});

describe('scholarships', () => {
  it('are awarded by a named officer who may decide concessions', async () => {
    const p = await person('Unnamed Award');
    await expect(awardScholarship(db, { principal: legacyAdminPrincipal() } as any, { member: p.federationId, type: 'merit', percent: '50', validTo: '2027-12-31', reason: 'State gold 2026' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(awardScholarship(db, as('REFEREE', 1), { member: p.federationId, type: 'merit', percent: '50', validTo: '2027-12-31', reason: 'State gold 2026' })).rejects.toMatchObject({ name: 'ForbiddenError' });
    await expect(awardScholarship(db, office, { member: p.federationId, type: 'merit', percent: '50', validTo: '2027-12-31', reason: '' })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('apply to the student’s training without a code, only to them, never to admission, and never say why', async () => {
    const a = await person('Merit Student');
    const b = await person('Other Student');
    const award = await awardScholarship(db, office, { member: a.federationId, type: 'merit', percent: '50', validTo: '2027-12-31', reason: 'State championship gold, 2026' });
    expect(award.status).toBe('approved');

    const mine: any = await trainingOrder(a.id);
    expect(mine).toMatchObject({ discountPaise: 75000, totalPaise: 75000 });
    expect(mine.reductions).toEqual([expect.objectContaining({ kind: 'scholarship', label: 'Scholarship', amountPaise: 75000 })]);
    expect(JSON.stringify(mine.reductions)).not.toMatch(/championship/i);
    expect((await trainingOrder(b.id)).totalPaise).toBe(150000);

    // With admission on the same payment, only the training is reduced.
    const r = await orderReductions(db, { personId: a.id, lines: [{ kind: 'training', feeCode: TRAINING, totalPaise: 150000 }, { kind: 'other', feeCode: 'admission.academy', totalPaise: 50000 }] });
    expect(r.totalPaise).toBe(75000);

    // A coupon that does not combine: the larger of the two, without an error.
    const both: any = await trainingOrder(a.id, { discountCodes: ['WELCOME10'] });
    expect(both.totalPaise).toBe(75000);
    expect(await db.select().from(s.discountRedemptions).where(eq(s.discountRedemptions.orderId, both.id))).toEqual([]);

    // The office sees the reason; ending the award ends the reduction.
    const list = await listScholarships(db, office.principal);
    expect(list.find((x: any) => x.id === award.id)).toMatchObject({ type: 'merit', statedCircumstance: 'State championship gold, 2026' });
    await endScholarship(db, office, award.id, 'Season over');
    expect((await trainingOrder(a.id)).totalPaise).toBe(150000);
  });

  it('a payment fully covered is not sent to the gateway', async () => {
    const c = await person('Full Scholarship');
    await awardScholarship(db, office, { member: c.federationId, type: 'need', percent: '100', validTo: '2027-03-31', reason: 'Family circumstances' });
    await expect(trainingOrder(c.id)).rejects.toMatchObject({ code: 'fully_covered' });
  });
});

describe('payments recorded by the office', () => {
  it('need the finance role, a past date, and a reference unless it was cash', async () => {
    const d = await person('Desk Student');
    const base = { member: d.federationId, feeCode: 'admission.academy', amountRupees: '500', paidOn: '2025-06-01', method: 'cash' };
    await expect(recordEarlierPayment(db, as('REFEREE', 1), base)).rejects.toMatchObject({ name: 'ForbiddenError' });
    await expect(recordEarlierPayment(db, finance, { ...base, paidOn: '2099-01-01' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(recordEarlierPayment(db, finance, { ...base, method: 'upi' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/reference/) });
    await expect(recordEarlierPayment(db, finance, { ...base, member: 'MMAKF-MEM-1999-999999' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('give a numbered receipt dated the day the money came in, count admission as paid, and are not recorded twice', async () => {
    const d = await person('Earlier Student');
    expect(await hasPaidAdmission(db, d.id)).toBe(false);
    const r = await recordEarlierPayment(db, finance, { member: `student${n}@example.in`, feeCode: 'admission.academy', amountRupees: '500', paidOn: '2025-06-01', method: 'cash', note: 'Old receipt book 14' });
    expect(r.invoiceNo).toMatch(/^MMAKF\/\d{4}\/\d{5}$/);
    expect(await hasPaidAdmission(db, d.id)).toBe(true);

    const [order] = await db.select().from(s.orders).where(eq(s.orders.id, r.order.id));
    expect(order).toMatchObject({ status: 'paid', totalPaise: 50000, personId: d.id });
    expect(new Date(order.paidAt).toISOString().slice(0, 10)).toBe('2025-06-01');
    const [payment] = await db.select().from(s.payments).where(eq(s.payments.orderId, order.id));
    expect(payment).toMatchObject({ provider: 'recorded', status: 'captured', method: 'cash', amountPaise: 50000 });
    const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.orderId, order.id));
    expect(inv.snapshot).toMatchObject({ totalPaise: 50000, recorded: { paidOn: '2025-06-01', method: 'Cash', reference: null } });
    const ledger = await ledgerOf(order.id);
    expect(ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ account: 'income.other', direction: 'credit', amountPaise: 50000, occurredOn: '2025-06-01' }),
      expect.objectContaining({ account: 'assets.office_receipts', direction: 'debit', amountPaise: 50000, occurredOn: '2025-06-01' }),
    ]));
    // The receipt is sent like any other: email and the student's own inbox.
    const notes = await db.select().from(s.notifications).where(sql`${s.notifications.dedupeKey} like ${`receipt:order:${order.id}:%`}`);
    expect(notes.map((x: any) => x.channel).sort()).toEqual(['email', 'in_app']);

    await expect(recordEarlierPayment(db, finance, { member: d.federationId, feeCode: 'admission.academy', amountRupees: '500', paidOn: '2025-06-01', method: 'cash' })).rejects.toMatchObject({ code: 'duplicate' });
  });

  it('are receipts, not activations waiting: training recorded here is not listed as stuck', async () => {
    const e = await person('Monthly Desk Student');
    const r = await recordEarlierPayment(db, finance, { member: e.federationId, feeCode: TRAINING, months: '3', description: 'Training, April to June 2026', amountRupees: '4500', paidOn: '2026-04-02', method: 'upi', reference: 'UPI 4410 2231' });
    const backlog = await activationBacklog(db, finance.principal, 500);
    expect(backlog.map((x: any) => x.orderId)).not.toContain(r.order.id);
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, r.order.id));
    expect(line).toMatchObject({ kind: 'training', description: 'Training, April to June 2026', refType: 'recorded_payment', quantity: 3, unitPricePaise: 150000, totalPaise: 450000 });
  });

  it('a monthly fee counts the months it paid for, so the paid-until date and reminders are right', async () => {
    const h = await person('Quarter Paid Student');
    const paidOn = addMonths(federationToday(), -1);
    await expect(recordEarlierPayment(db, finance, { member: h.federationId, feeCode: TRAINING, months: '0', amountRupees: '4500', paidOn, method: 'cash' })).rejects.toMatchObject({ code: 'invalid' });
    const r = await recordEarlierPayment(db, finance, { member: h.federationId, feeCode: TRAINING, months: '3', amountRupees: '4500', paidOn, method: 'cash' });
    const [due] = await feesDueFor(db, h.id);
    // Calendar months: from the month received (the next one after the 23rd), due on the 1st after the third.
    const [py, pm, pd] = paidOn.split('-').map(Number);
    const dueOn = new Date(Date.UTC(py, pm - 1 + (pd > 23 ? 1 : 0) + 3, 1)).toISOString().slice(0, 10);
    expect(due).toMatchObject({ feeCode: TRAINING, dueOn, status: 'paid' });
    const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.orderId, r.order.id));
    expect(inv.snapshot).toMatchObject({ recorded: { months: 3 }, lines: [{ quantity: 3, totalPaise: 450000 }] });
    // An amount the months do not divide is kept exactly; the per-month figure is whole paise.
    const k = await person('Odd Amount Student');
    const odd = await recordEarlierPayment(db, finance, { member: k.federationId, feeCode: TRAINING, months: '3', amountRupees: '4000', paidOn, method: 'cash' });
    const [oddLine] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, odd.order.id));
    expect(oddLine).toMatchObject({ quantity: 3, unitPricePaise: 133333, totalPaise: 400000 });
  });

  it('the office can open the receipt to print; another member cannot', async () => {
    const f = await person('Receipt Owner');
    const g = await person('Someone Else');
    const r = await recordEarlierPayment(db, finance, { member: f.federationId, feeCode: 'admission.academy', amountRupees: '500', paidOn: '2024-01-15', method: 'cheque', reference: 'Cheque 000123' });
    const officeView = await invoiceForBuyer(db, finance.principal, r.invoiceNo);
    expect(officeView).toMatchObject({ office: true });
    const [gu] = await db.insert(s.users).values({ email: 'someone.else@example.in', personId: g.id }).returning();
    expect(await invoiceForBuyer(db, { userId: gu.id, label: 'member', bindings: [] } as any, r.invoiceNo)).toBeNull();
    const [fu] = await db.insert(s.users).values({ email: 'receipt.owner@example.in', personId: f.id }).returning();
    expect(await invoiceForBuyer(db, { userId: fu.id, label: 'member', bindings: [] } as any, r.invoiceNo)).toMatchObject({ office: false });
  });
});

describe('test-looking accounts', () => {
  it('are pointed out for the office to review, and real names are not', () => {
    expect(testAccountSigns({ email: 'e2e.office@example.com', fullName: null })).toEqual(expect.arrayContaining(['test email address', 'test word in the email']));
    expect(testAccountSigns({ email: 'test123@gmail.com', fullName: 'Test User' })).toEqual(['test word in the email', 'test word in the name']);
    expect(testAccountSigns({ email: 'x@gmail.com', fullName: 'X' })).toEqual(['no real name']);
    for (const [email, fullName] of [['rahul.kumar@gmail.com', 'Rahul Kumar'], ['om.prakash@gmail.com', 'Om'], ['contest.winner@gmail.com', 'Anita Devi'], ['amit@gmail.com', 'অমিত রায়'], ['admin@mmakf.in', null]]) {
      expect(testAccountSigns({ email, fullName }), `${email} ${fullName}`).toEqual([]);
    }
  });
});
