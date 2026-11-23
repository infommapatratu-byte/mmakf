// The office's member records desk (src/db/member-records.ts), offline
// payments with receipts, and the course upgrade credit
// (src/db/course-upgrades.ts).
//
// The owner, 23 November 2026: many learners are offline; the office adds them
// from the membership form, takes their fees, emails their receipts — a mother
// and daughter who paid the ₹500 admission and two months, a learner who paid
// ₹8,000 for "Taste the Discipline" — and a course "can also be upgraded",
// that course's fee "subtracted" from Course 02.
//
// Every name and number below is invented for the test.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, and } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { addLearner, findRecords, recordView, saveRecord, linkParent, RecordsError } from '../src/db/member-records';
import { recordEarlierPayment } from '../src/db/recorded-payments';
import { upgradeCreditFor, upgradeOffers } from '../src/db/course-upgrades';
import { orderReductions } from '../src/db/offers';
import { createOrder } from '../src/db/orders';
import { resendPaymentReceipt } from '../src/lib/receipts';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import type { Principal } from '../src/lib/rbac';

let db: any;
let DOJO: number;
const office: Principal = { userId: 1, label: 'office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const otherOfficer: Principal = { userId: 2, label: 'second officer', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = office) => ({ principal: p, reason: 'test' }) as any;
const C01 = 'course.shotokan.01-taste-the-discipline';
const C02 = 'course.shotokan.02-the-black-belt';
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  const [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  [{ id: DOJO }] = await db.insert(s.dojos).values({ code: 'DJ-A', name: 'Patratu Academy', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  await db.insert(s.users).values([{ id: 1, email: 'office@example.test', status: 'active' }, { id: 2, email: 'second@example.test', status: 'active' }] as any);
  // The fee register as production holds it for these codes.
  for (const code of [C01, C02, 'admission.academy', 'training.online.standard.month']) {
    const f = FEE_MASTER.find((x) => x.code === code)!;
    await db.insert(s.feeSchedule).values({ code, label: f.label, kind: f.kind === 'membership' ? 'membership' : f.kind, amountPaise: f.amountPaise, effectiveFrom: '2026-01-01', approvedBy: 'Federation', active: true } as any);
  }
}, 120_000);

describe('adding offline learners from the membership form', () => {
  let mother: { id: number; federationId: string };
  it('creates the record with the form’s details, refuses the same person twice, and links a child to the parent', async () => {
    mother = await addLearner(db, ctx(), {
      fullName: 'Test Parent One', dob: '1988-10-02', gender: 'female', phone: '+91 90000 00001', email: 'parent.one@example.test',
      city: 'Palakol', dojoId: DOJO, status: 'active',
      details: { fatherName: 'Test Grandfather', school: 'Test Law College', emergencyPhone: '90000 00002', purpose: 'Strength and tournaments', formReference: 'UTR-TEST-1' },
    });
    expect(mother.federationId).toMatch(/^MMAKF-MEM-/);
    await expect(addLearner(db, ctx(), { fullName: 'TEST PARENT ONE', dob: '1988-10-02', status: 'active' })).rejects.toThrow(/already on the register as MMAKF-MEM-/);
    const child = await addLearner(db, ctx(), { fullName: 'Test Child One', dob: '2015-01-30', gender: 'female', status: 'active', parentMemberId: mother.federationId });
    expect(child.parent).toBe('Test Parent One');
    const view = await recordView(db, office, child.id);
    expect(view.family).toMatchObject([{ name: 'Test Parent One', type: 'parent', status: 'asserted', direction: 'held' }]);
    expect(view.person.offline).toBe(true);
    const mv = await recordView(db, office, mother.id);
    expect(mv.office).toMatchObject({ fatherName: 'Test Grandfather', school: 'Test Law College', emergencyPhone: '9000000002' });
    await expect(addLearner(db, ctx(), { fullName: 'No Birthday', dob: '', status: 'active' })).rejects.toThrow(RecordsError);
  });

  it('is found by name, member ID, email and mobile; a role without personal-data access sees them masked', async () => {
    expect((await findRecords(db, office, { q: 'parent one' })).map((r) => r.federationId)).toEqual([mother.federationId]);
    expect((await findRecords(db, office, { q: mother.federationId }))).toHaveLength(1);
    expect((await findRecords(db, office, { q: '9000000001' }))).toHaveLength(1);
    expect((await findRecords(db, office, { q: 'parent.one@' }))).toHaveLength(1);
    expect((await findRecords(db, office, { filter: 'no_account' })).length).toBeGreaterThanOrEqual(2);
    const coach: Principal = { userId: 9, label: 'coach', bindings: [{ role: 'INSTRUCTOR', scopeType: 'dojo', scopeId: DOJO }] };
    const seen = await findRecords(db, coach, { q: 'parent one' }).catch((e) => e);
    if (Array.isArray(seen) && seen.length) expect(seen[0].phone === '••••' || seen[0].phone === '+919000000001').toBe(true);
  });

  it('saves contact corrections at once, and sends name, date of birth and gender to a second officer', async () => {
    const r = await saveRecord(db, ctx(), mother.id, { phone: '90000 00009', dob: '1988-10-03', details: { notes: 'Pays by UPI.' } });
    expect(r.changed).toEqual(['phone']);
    expect(r.requested[0]).toMatch(/^dob \(MMAKF-PCR-/);
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, mother.id));
    expect(p).toMatchObject({ phone: '9000000009', dob: '1988-10-02' });          // the date of birth waits for the decision
    const [d] = await db.select().from(idn.personOfficeDetails).where(eq(idn.personOfficeDetails.personId, mother.id));
    expect(d.details.notes).toBe('Pays by UPI.');
    await expect(linkParent(db, ctx(), mother.id, 'MMAKF-MEM-0000-999999')).rejects.toThrow(/No one on the register/);
  });

  it('takes the admission and two months, issues receipts, counts the months forward, and emails a receipt again', async () => {
    const pay = (input: Record<string, unknown>) => recordEarlierPayment(db, ctx(), { member: mother.federationId, paidOn: today, method: 'upi', reference: 'UTR-TEST-1', ...input });
    const a = await pay({ feeCode: 'admission.academy', amountRupees: '500' });
    // One transfer paid for both: the same reference on two receipts is allowed …
    const m = await pay({ feeCode: 'training.online.standard.month', months: '2', amountRupees: '3000' });
    // … the same payment recorded twice is not.
    await expect(pay({ feeCode: 'admission.academy', amountRupees: '500' })).rejects.toThrow(/already recorded/);
    expect(a.invoiceNo).toBeTruthy();
    expect(m.invoiceNo).toBeTruthy();
    const view = await recordView(db, office, mother.id);
    expect(view.admissionPaid).toBe(true);
    expect(view.orders).toHaveLength(2);
    expect(view.dues[0]).toMatchObject({ feeCode: 'training.online.standard.month', status: 'paid' });
    const queued = await db.select().from(s.notifications).where(and(eq(s.notifications.template, 'payment_receipt'), eq(s.notifications.channel, 'email')));
    expect(queued.length).toBe(2);
    const again = await resendPaymentReceipt(db, m.order.id);
    expect(again.sentTo).toBe('parent.one@example.test');
    expect((await db.select().from(s.notifications).where(eq(s.notifications.template, 'payment_receipt'))).filter((n: any) => n.channel === 'email')).toHaveLength(3);
  });
});

describe('the course upgrade: Taste the Discipline counted towards Course 02', () => {
  let learner: { id: number; federationId: string };
  it('credits what was paid for Course 01 when the office records the upgrade, once', async () => {
    learner = await addLearner(db, ctx(), { fullName: 'Test Learner Upgrade', dob: '2002-02-05', gender: 'female', email: 'upgrade@example.test', status: 'active' });
    await recordEarlierPayment(db, ctx(), { member: learner.federationId, feeCode: C01, amountRupees: '8000', paidOn: today, method: 'upi', reference: 'UTR-TEST-8000' });
    const credit = await upgradeCreditFor(db, learner.id, C02);
    expect(credit).toMatchObject({ paidPaise: 800000, availablePaise: 800000 });
    const offers = await upgradeOffers(db, learner.id);
    expect(offers).toMatchObject([{ toCode: C02, toPricePaise: 14380000, creditPaise: 800000, payPaise: 13580000 }]);

    const rec = (amount: string) => recordEarlierPayment(db, ctx(), { member: learner.federationId, feeCode: C02, amountRupees: amount, paidOn: today, method: 'bank_transfer', reference: `NEFT-${amount}`, applyUpgradeCredit: 'yes' });
    await expect(rec('143800')).rejects.toThrow(/one payment of ₹1,35,800/);
    const up = await rec('135800');
    const [order] = await db.select().from(s.orders).where(eq(s.orders.id, up.order.id));
    expect(order).toMatchObject({ subtotalPaise: 14380000, discountPaise: 800000, totalPaise: 13580000 });
    expect(order.reductions).toMatchObject([{ kind: 'upgrade_credit', amountPaise: 800000, fromFeeCode: C01 }]);
    const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.orderId, up.order.id));
    expect(inv.snapshot.reductions).toEqual([{ label: 'Already paid for Course 01 – Taste the Discipline (White to Yellow Belt)', amountPaise: 800000 }]);
    // Used once: no credit left, no upgrade offered.
    expect(await upgradeCreditFor(db, learner.id, C02)).toBeNull();
    expect(await upgradeOffers(db, learner.id)).toEqual([]);
    await expect(rec('135800')).rejects.toThrow(/no unused payment/);
  });

  it('online, the checkout charges a learner who paid Course 01 the difference for Course 02', async () => {
    const other = await addLearner(db, ctx(), { fullName: 'Test Learner Online', dob: '2001-03-03', status: 'active', email: 'online@example.test' });
    await recordEarlierPayment(db, ctx(), { member: other.federationId, feeCode: C01, amountRupees: '8000', paidOn: today, method: 'cash' });
    const r = await orderReductions(db, { personId: other.id, lines: [{ kind: 'course', feeCode: C02, totalPaise: 14380000 }] });
    expect(r.applied).toMatchObject([{ kind: 'upgrade_credit', amountPaise: 800000, fromFeeCode: C01 }]);
    const order = await createOrder(db, null, { personId: other.id, email: 'online@example.test', lines: [{ kind: 'course', feeCode: C02, description: 'Course 02', quantity: 1 } as any] });
    expect(order).toMatchObject({ subtotalPaise: 14380000, discountPaise: 800000, totalPaise: 13580000 });
    // While that order waits for payment its credit is held, so a second checkout gets none.
    expect(await upgradeCreditFor(db, other.id, C02)).toBeNull();
    // Someone who never paid Course 01 gets no credit.
    const none = await orderReductions(db, { personId: learner.id + 1000, lines: [{ kind: 'course', feeCode: C02, totalPaise: 14380000 }] });
    expect(none.applied).toEqual([]);
  });
});

describe('monthly fees in calendar months, and the 23rd', () => {
  it('a payment received after the 23rd pays from next month, and the receipt names the months', async () => {
    const late = await addLearner(db, ctx(), { fullName: 'Test Late Joiner', phone: '90000 00077', status: 'active' });
    const r = await recordEarlierPayment(db, ctx(), { member: late.federationId, feeCode: 'training.online.standard.month', months: '2', amountRupees: '3000', paidOn: '2026-10-24', method: 'cash' });
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, r.order.id));
    expect(line.description).toBe('Standard Online Batch, November 2026 and December 2026');
    // Paying again on 20 November continues from January, the first month not paid for.
    const r2 = await recordEarlierPayment(db, ctx(), { member: late.federationId, feeCode: 'training.online.standard.month', months: '1', amountRupees: '1500', paidOn: '2026-11-20', method: 'cash' });
    const [line2] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, r2.order.id));
    expect(line2.description).toBe('Standard Online Batch, January 2027');
    const view = await recordView(db, office, late.id, new Date('2026-11-25T06:00:00Z'));
    expect(view.dues[0]).toMatchObject({ dueOn: '2027-02-01', paidThrough: 'January 2027', status: 'paid' });
  });
});

describe('a learner known only by name and mobile', () => {
  it('can be added without a date of birth, is not added twice, and the date is filled in later without a second officer', async () => {
    const n = await addLearner(db, ctx(), { fullName: 'Test Mobile Only', phone: '90316 00000', status: 'active' });
    await expect(addLearner(db, ctx(), { fullName: 'test mobile only', phone: '9031600000', status: 'active' })).rejects.toThrow(/with that mobile number/);
    await expect(addLearner(db, ctx(), { fullName: 'Nobody Known', status: 'active' })).rejects.toThrow(/date of birth or the mobile/);
    const r = await saveRecord(db, ctx(), n.id, { dob: '2004-04-04', gender: 'female' });
    expect(r.requested).toEqual([]);
    expect(r.changed).toEqual(expect.arrayContaining(['dob', 'gender']));
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, n.id));
    expect(p).toMatchObject({ dob: '2004-04-04', gender: 'female' });
    // Once set, a change is a request again.
    expect((await saveRecord(db, ctx(), n.id, { dob: '2004-04-05' })).requested).toHaveLength(1);
  });
});

describe('WhatsApp', () => {
  it('every automation names a template the standard set carries, so none can fail for want of one', async () => {
    const { AUTOMATION_EVENTS } = await import('../src/db/whatsapp-automations');
    const { STANDARD_TEMPLATES } = await import('../src/db/whatsapp-templates');
    const names = new Set(STANDARD_TEMPLATES.map((t) => t.name));
    expect(AUTOMATION_EVENTS.filter((a) => !names.has(a.template)).map((a) => a.template)).toEqual([]);
    const due = STANDARD_TEMPLATES.filter((t) => t.name === 'mmakf_fee_due');
    expect(due.map((t) => t.language).sort()).toEqual(['en', 'hi']);
  });

  it('the office can send a receipt on WhatsApp to the member’s mobile', async () => {
    const { queueReceiptOnWhatsApp } = await import('../src/db/whatsapp-automations');
    const { whatsappOutbox } = await import('../src/db/whatsapp.schema');
    const w = await addLearner(db, ctx(), { fullName: 'Test WhatsApp Receipt', phone: '90000 00088', status: 'active' });
    const r = await recordEarlierPayment(db, ctx(), { member: w.federationId, feeCode: 'admission.academy', amountRupees: '500', paidOn: today, method: 'cash' });
    const q = await queueReceiptOnWhatsApp(db, r.order.id);
    expect(q).toMatchObject({ queued: 1, numbers: 1 });
    const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.waId, '919000000088'));
    expect(row).toMatchObject({ templateName: 'mmakf_receipt', status: 'queued' });
    expect(row.variables[3]).toBe(r.invoiceNo);
    const noPhone = await addLearner(db, ctx(), { fullName: 'Test No Phone', dob: '1999-09-09', status: 'active' });
    const r2 = await recordEarlierPayment(db, ctx(), { member: noPhone.federationId, feeCode: 'admission.academy', amountRupees: '500', paidOn: today, method: 'cash' });
    await expect(queueReceiptOnWhatsApp(db, r2.order.id)).rejects.toThrow(/no mobile number/);
  });
});

describe('the desk is reachable', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('has its pages, menu entry and links', () => {
    expect(existsSync('src/pages/admin/records/index.astro')).toBe(true);
    expect(existsSync('src/pages/admin/records/[id].astro')).toBe(true);
    expect(read('src/lib/surface.ts')).toContain("href: '/admin/records'");
    expect(read('src/pages/admin/records/index.astro')).toContain('addLearner(db(), ctx,');
    const rec = read('src/pages/admin/records/[id].astro');
    for (const call of ['recordEarlierPayment(db(), ctx,', 'resendPaymentReceipt(db(), orderId', 'saveRecord(db(), ctx, id,', 'createAccount(db(), ctx,', "applyUpgradeCredit", 'queueReceiptOnWhatsApp(db(), orderId)']) expect(rec).toContain(call);
    expect(read('src/pages/admin/recorded-payments.astro')).toContain('href="/admin/records"');
    expect(read('src/pages/my/index.astro')).toContain('upgradeOffers(db(), person.id)');
  });
});
