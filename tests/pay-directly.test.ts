// "They should be able to pay directly." — the owner, 8 November 2026.
//
// On the live site nothing could be paid: the fee register had never been
// loaded, so every approved fee read "online payment opening soon". And a new
// student had to register, type the password again to sign in, then confirm a
// dialog. These tests pin the fixes: the register loads itself, the owner can
// put every new proposed fee on sale in one action (never re-pricing a fee
// already charged), and every payment path opens the payment window directly.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { ensureFeeMaster, approveAllNewProposals, proposeFee, feeRegister } from '../src/db/fee-register';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { publicFeeList, findFee, payLink } from '../src/db/public-fees';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import crypto from 'node:crypto';
import { createPerson } from '../src/db/federation';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { startFeePayment } from '../src/db/public-fees';
import { addMonths, coverEnds, feesDueFor, remindFeesDue, upcomingFeesDue } from '../src/db/fees-due';
import { ensureFeesOnSale } from '../src/db/fee-register';
import { ensureShopCatalogue, OPENING_STOCK } from '../src/db/federation-shop';

process.env.DATABASE_URL = 'postgresql://pay-directly-test/pglite';
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
});

describe('the fee register loads itself', () => {
  it('an empty register makes nothing payable; loading it makes the approved fees payable', async () => {
    const before = await publicFeeList(db);
    expect(before.payableCount).toBe(0);
    expect(findFee(before, 'training.online.standard.month')).toMatchObject({ state: 'opening' });

    const first = await ensureFeeMaster(db);
    // Every master fee but the ones the federation has retired (the 12-week
    // Women's Self-Defence fee, replaced on 14 November 2026).
    const { RETIRED_FEES } = await import('../src/data/fee-additions-2026-11-08');
    expect(first.missing).toBe(FEE_MASTER.filter((m) => !RETIRED_FEES.some((r) => r.code === m.code)).length);
    expect(first.report!.inserted).toBeGreaterThan(0);

    const after = await publicFeeList(db);
    expect(after.payableCount).toBeGreaterThan(20);
    expect(findFee(after, 'training.online.standard.month')).toMatchObject({ state: 'payable', amountPaise: 150000 });
    // Proposed in the master: still waiting for approval.
    expect(findFee(after, 'affiliation.club-dojo.annual')).toMatchObject({ state: 'to_be_confirmed' });
  });

  it('runs again harmlessly, and never overwrites what the office has done', async () => {
    const again = await ensureFeeMaster(db);
    expect(again).toEqual({ missing: 0, report: null });
  });

  it('the five-minute cron runs it before anything else', () => {
    const cron = readFileSync('src/pages/api/cron/notify.ts', 'utf8');
    expect(cron).toContain("step(report, 'feeMaster', () => ensureFeesOnSale(db()))");
    expect(cron.indexOf("'feeMaster'")).toBeLessThan(cron.indexOf("'feed'"));
  });
});

describe('the owner puts every new proposed fee on sale in one action', () => {
  it('approves new fees, but leaves a change to a price already charged for its own decision', async () => {
    // A proposed new price for a fee people are paying today.
    await proposeFee(db, ctx, { code: 'training.online.standard.month', label: 'Standard Online Batch (per month)', kind: 'training', amountRupees: '1800' });
    const r = await approveAllNewProposals(db, ctx);
    expect(r.approved).toBeGreaterThan(5);
    expect(r.leftForReview).toBe(1);
    expect(r.failed).toEqual([]);

    const list = await publicFeeList(db);
    expect(findFee(list, 'affiliation.club-dojo.annual')).toMatchObject({ state: 'payable', amountPaise: 500000 });
    expect(findFee(list, 'membership.coach-affiliation.annual')).toMatchObject({ state: 'payable', amountPaise: 300000 });
    // The price being charged did not move.
    expect(findFee(list, 'training.online.standard.month')).toMatchObject({ state: 'payable', amountPaise: 150000 });
    const rows = await feeRegister(db);
    expect(rows.some((x) => x.code === 'training.online.standard.month' && x.state === 'proposed' && x.amountPaise === 180000)).toBe(true);
    // Nothing the student rule refused was approved.
    const refused = await db.select().from(s.feeSchedule).where(and(eq(s.feeSchedule.active, true)));
    for (const row of rows.filter((x) => x.refusal)) expect(row.state).not.toBe('approved');
    expect(refused.length).toBeGreaterThan(0);
  });

  it('needs the authority to publish fees', async () => {
    const nobody = { principal: { userId: 9, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] }, reason: 't', authority: 't' } as any;
    await expect(approveAllNewProposals(db, nobody)).rejects.toThrow();
  });

  it('needs no button: the page says new fees go on sale by themselves (the API action stays for scripts)', () => {
    const page = readFileSync('src/pages/admin/fee-register.astro', 'utf8');
    expect(page).toContain('Fees go on sale by themselves');
    expect(readFileSync('src/pages/api/admin/fee-register.ts', 'utf8')).toContain("case 'approve_all':");
  });
});

// UI/UX audit, November 2026: "Enrol now" went straight to the payment
// gateway. Every path now lands on the fee's review (what the course is, how
// long it runs, how it is paid, the total), one tap from a card, and the
// payment window opens only when the learner confirms.
describe('every payment path opens the review, and payment follows a confirmation', () => {
  it('a signed-in "Pay now" and a visitor\'s "Register and pay" both arrive at the open review', async () => {
    const fee = findFee(await publicFeeList(db), 'training.online.standard.month')!;
    expect(payLink(fee, true).href).toBe('/fees?pay=1#fee-training-online-standard-month');
    expect(decodeURIComponent(payLink(fee, false).href)).toBe('/register?next=/fees?pay=1#fee-training-online-standard-month');
  });
  it('/fees opens the review on arrival and never submits the payment by itself', () => {
    const page = readFileSync('src/pages/fees.astro', 'utf8');
    const script = page.slice(page.lastIndexOf('<script>'));
    expect(script).toContain("arrival.get('pay') === '1'");
    expect(script).not.toContain('form.requestSubmit()');
    expect(page).toContain('Review and pay');
    expect(page).toContain('Confirm and pay');
    expect(page).toContain('data-review=');
  });
  it('registration signs the new account in with the password just chosen, and keeps it no longer than that', () => {
    const page = readFileSync('src/pages/register.astro', 'utf8');
    expect(page).toContain("sessionStorage.setItem(KEY, pw)");
    expect(page).toContain('sessionStorage.removeItem(KEY)');
    expect(page).toContain('qs.requestSubmit()');
  });
});

describe('no approval step: every new fee goes on sale by itself', () => {
  it('the cron loads the 8 November additions and puts every new fee on sale, leaving price changes alone', async () => {
    const r = await ensureFeesOnSale(db);
    expect(r.failed).toEqual([]);
    const list = await publicFeeList(db);
    expect(findFee(list, 'programme.white-belt')).toMatchObject({ state: 'payable', amountPaise: 650000 });
    // A change to a price being charged still waits.
    expect(findFee(list, 'training.online.one-to-one.month')).toMatchObject({ amountPaise: 700000 });
    expect(r.priceChangesWaiting).toBeGreaterThan(0);
    const again = await ensureFeesOnSale(db);
    expect(again.approved).toBe(0);
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain('ensureFeesOnSale(db())');
    expect(readFileSync('src/pages/admin/fee-register.astro', 'utf8')).not.toContain('data-action="approve_all"');
  });
});

describe('the published shop catalogue becomes orderable, once', () => {
  it('imports each published item as a product with its price, only while there are no products', async () => {
    const catalogue = [
      { id: 1, n: 'Karate-Gi Premium — MMAKF', cat: 'uniform', p: 1800, m: 2600 },
      { id: 4, n: 'MMAKF Belt Set (White–Brown)', cat: 'accessories', p: 650, m: 1000 },
      { id: 99, n: '', p: 100 },
    ];
    expect(await ensureShopCatalogue(db, catalogue)).toEqual({ imported: 2 });
    const [gi] = await db.select().from(s.products).where(eq(s.products.sku, 'MMAKF-SHOP-001'));
    expect(gi).toMatchObject({ name: 'Karate-Gi Premium — MMAKF', status: 'active', category: 'uniform' });
    const [v] = await db.select().from(s.productVariants).where(eq(s.productVariants.productId, gi.id));
    expect(v).toMatchObject({ label: 'Standard', pricePaise: 180000, comparePricePaise: 260000, stockQty: OPENING_STOCK, status: 'active' });
    // Never a second time, never over what the office entered.
    expect(await ensureShopCatalogue(db, catalogue)).toEqual({ imported: 0 });
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain("ensureShopCatalogue(db(), (await get<any[]>('products')) ?? [])");
  });
});

describe('the student sees what is due, and is reminded before', () => {
  it('months add up the way a calendar does', () => {
    expect(addMonths('2026-11-09', 1)).toBe('2026-12-09');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
    // Calendar months (owner, 23 November 2026): a payment pays for the month it
    // is made in, and the next fee falls due on the 1st. Paying early extends
    // from the first month not yet paid for.
    expect(coverEnds([{ paidOn: '2026-11-09', months: 1 }, { paidOn: '2026-11-20', months: 2 }])).toBe('2027-02-01');
    // A lapse restarts from the month of the next payment.
    expect(coverEnds([{ paidOn: '2026-01-05', months: 1 }, { paidOn: '2026-04-10', months: 1 }])).toBe('2026-05-01');
    // Joining after the 23rd: the first fee is next month's, and the rest of this month comes with it.
    expect(coverEnds([{ paidOn: '2026-11-24', months: 1 }])).toBe('2027-01-01');
    expect(coverEnds([{ paidOn: '2026-11-23', months: 1 }])).toBe('2026-12-01');
    expect(coverEnds([{ paidOn: '2026-12-31', months: 2 }])).toBe('2027-03-01');
  });

  it('a paid month shows "paid until", turns due, is reminded once, and links straight to paying', async () => {
    const person = await createPerson(db, ctx, { fullName: 'Monthly Student', phone: '9876500001', email: 'monthly@example.com' } as any);
    const started = await startFeePayment(db, { feeCode: 'training.onsite.standard.student-month', months: 2, name: 'Monthly Student', email: 'monthly@example.com', phone: '9876500001', personId: person.id });
    const payment = await beginPayment(db, started.orderId, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, { providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: payment.providerOrderId, amountPaise: started.totalPaise, currency: 'INR', status: 'captured', method: 'upi' } as any);

    const [now] = await feesDueFor(db, person.id);
    expect(now).toMatchObject({ feeCode: 'training.onsite.standard.student-month', status: 'paid' });
    expect(now.fee).toMatchObject({ amountPaise: 150000 });

    const twoDaysBefore = new Date(`${addMonths(now.dueOn, 0)}T06:00:00Z`);
    twoDaysBefore.setUTCDate(twoDaysBefore.getUTCDate() - 2);
    const [soon] = await feesDueFor(db, person.id, twoDaysBefore);
    expect(soon).toMatchObject({ status: 'due_soon', daysLeft: 2 });
    expect((await upcomingFeesDue(db, twoDaysBefore)).some((d) => d.personId === person.id)).toBe(true);

    const first = await remindFeesDue(db, twoDaysBefore);
    expect(first.reminded).toBeGreaterThanOrEqual(1);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.personId, person.id));
    // A routine reminder: in the app (and on WhatsApp), not email — the
    // communication policy keeps the day's email quota for formal mail.
    expect(notes.map((n: any) => n.channel).sort()).toEqual(['in_app']);
    expect(notes[0].title).toContain('due');
    expect((await remindFeesDue(db, twoDaysBefore)).reminded).toBe(0);

    const after = new Date(twoDaysBefore); after.setUTCDate(after.getUTCDate() + 5);
    expect((await feesDueFor(db, person.id, after))[0]).toMatchObject({ status: 'overdue' });
  });

  it('the student page shows the panel, and the daily scheduler sends the reminders', () => {
    const page = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(page).toContain('feesDueFor(db(), person.id)');
    expect(page).toContain('payNextHref(d)');
    expect(readFileSync('src/pages/api/cron/reconcile.ts', 'utf8')).toContain('report.feesDue = await remindFeesDue(db())');
    expect(readFileSync('src/db/whatsapp-automations.ts', 'utf8')).toContain("key: 'fee_due_soon'");
  });
});
