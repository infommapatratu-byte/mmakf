// Courses with tiers (the owner, 10 November 2026): Batch, Premium batch and
// One-to-one live inside their course; online offers all three, in person only
// the batch and one-to-one. These tests hold the rule, the pages it produces,
// and the payment guard that keeps an existing in-person premium subscriber
// paying while refusing a new one.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { importFeeMaster } from '../src/db/fee-register';
import { startFeePayment, publicFeeList, courseOffers, individualOffers } from '../src/db/public-fees';
import { beginPayment, confirmPayment, createOrder } from '../src/db/orders';
import {
  tierOf, isOfferedTier, familyOffer, foldTiers, programmeHref, programmePaths, FAMILIES, OFFERED,
} from '../src/lib/course-tiers';
import { legacyAdminPrincipal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://course-tiers-test/pglite';
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

describe('reading a fee code as a course tier', () => {
  it('knows the course, the mode and the tier', () => {
    expect(tierOf('training.online.standard.month')).toEqual({ family: 'training', mode: 'online', tier: 'batch' });
    expect(tierOf('wkf.onsite.batch.student-month')).toEqual({ family: 'wkf', mode: 'onsite', tier: 'batch' });
    expect(tierOf('training.online.one-to-one.month')).toEqual({ family: 'training', mode: 'online', tier: 'one-to-one' });
    expect(tierOf('wkf.online.premium.month')).toEqual({ family: 'wkf', mode: 'online', tier: 'premium' });
    expect(tierOf('course.shotokan.01-taste-the-discipline')).toBeNull();
    expect(tierOf('admission.academy')).toBeNull();
  });

  it('online offers batch, premium and one-to-one; in person only batch and one-to-one', () => {
    expect(OFFERED.online).toEqual(['batch', 'premium', 'one-to-one']);
    expect(OFFERED.onsite).toEqual(['batch', 'one-to-one']);
    expect(isOfferedTier('training.onsite.premium.student-month')).toBe(false);
    expect(isOfferedTier('wkf.onsite.premium.student-month')).toBe(false);
    expect(isOfferedTier('training.online.premium.month')).toBe(true);
    expect(isOfferedTier('course.shotokan.02-the-black-belt')).toBe(true);
  });

  it('sends every tier to its course page, at the tier', () => {
    expect(programmeHref('wkf.online.premium.month')).toBe('/courses/programmes/wkf-performance#online-premium');
    expect(programmeHref('training.onsite.one-to-one.month')).toBe('/courses/programmes/karate-training#in-person-one-to-one');
    expect(programmeHref('training.onsite.premium.student-month')).toBe('/courses/programmes/karate-training');
    expect(programmeHref('course.shotokan.01-taste-the-discipline')).toBe('/courses/programmes/course.shotokan.01-taste-the-discipline');
    expect(programmePaths(['wkf.online.batch.month', 'wkf.onsite.batch.student-month', 'course.x']))
      .toEqual(['/courses/programmes/wkf-performance', '/courses/programmes/course.x']);
  });
});

describe('the course list, from the register', () => {
  it('folds each tiered course into one entry, priced from the register, without in-person premium', async () => {
    const list = await publicFeeList(null);
    const offers = courseOffers(list);
    const all = offers.flatMap((g) => g.fees);
    expect(all.map((f) => f.code)).not.toContain('training.onsite.premium.student-month');
    expect(all.map((f) => f.code)).not.toContain('wkf.onsite.premium.student-month');

    const wkf = familyOffer(FAMILIES.wkf, all);
    const shape = Object.fromEntries(wkf.modes.map((m) => [m.mode, m.options.map((o) => [o.tier, o.fee ? o.fee.code : 'on request'])]));
    expect(shape).toEqual({
      online: [['batch', 'wkf.online.batch.month'], ['premium', 'wkf.online.premium.month'], ['one-to-one', 'on request']],
      onsite: [['batch', 'wkf.onsite.batch.student-month'], ['one-to-one', 'on request']],
    });
    expect(wkf.modes[0].options[2].quoteNote).toMatch(/priced individually/);

    const training = familyOffer(FAMILIES.training, all);
    expect(training.modes.map((m) => m.options.map((o) => o.fee?.code))).toEqual([
      ['training.online.standard.month', 'training.online.premium.month', 'training.online.one-to-one.month'],
      ['training.onsite.standard.student-month', 'training.onsite.one-to-one.month'],
    ]);
    // Every price is the register's own.
    for (const o of training.modes.flatMap((m) => m.options)) expect(o.fee!.amountPaise).toBe(all.find((f) => f.code === o.fee!.code)!.amountPaise);

    for (const g of offers) {
      const items = foldTiers(g.fees, all);
      const families = items.filter((i) => i.kind === 'family');
      expect(new Set(families.map((f: any) => f.offer.family.key)).size).toBe(families.length);
      expect(items.filter((i) => i.kind === 'fee').every((i: any) => tierOf(i.fee.code) == null)).toBe(true);
    }
  });

  it('never recommends in-person premium to someone choosing their training', async () => {
    const list = await publicFeeList(null);
    const codes = individualOffers(list, { mode: 'centre' }).map((f) => f.code);
    expect(codes).not.toContain('training.onsite.premium.student-month');
  });
});

describe('paying for an in-person premium batch', () => {
  let n = 0;
  async function student(name: string) {
    const u = await createUser(db, { email: `tier${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
    const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob: '1995-05-05', phone: `98761${String(10000 + n).slice(-5)}` });
    return r.personId as number;
  }
  const payer = (personId: number) => ({ months: 1, name: 'Test Payer', email: 'payer@example.com', phone: '9876543210', personId });

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    __setTestClient(db);
    await importFeeMaster(db, sys);
  });

  it('refuses a new student, and says what to choose instead', async () => {
    const personId = await student('New Student');
    await expect(startFeePayment(db, { feeCode: 'training.onsite.premium.student-month', ...payer(personId) }))
      .rejects.toMatchObject({ code: 'not_offered', href: '/courses/programmes/karate-training' });
    // The offered tiers are untouched.
    const ok = await startFeePayment(db, { feeCode: 'training.onsite.standard.student-month', ...payer(personId) });
    expect(ok.orderId).toBeGreaterThan(0);
  });

  it('lets a student already on it pay the next month, at the register price', async () => {
    const personId = await student('Existing Premium Student');
    // A paid order for the premium batch, as the student had before this change.
    const order: any = await createOrder(db, null, {
      personId, buyerName: 'Existing Premium Student', email: 'existing@example.com',
      lines: [{ kind: 'training', feeCode: 'training.onsite.premium.student-month', description: 'Premium On-site Batch', quantity: 1 }],
    });
    const p = await beginPayment(db, order.id, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, { providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: p.providerOrderId, amountPaise: order.totalPaise, currency: 'INR', status: 'captured', method: 'upi' } as any);

    const next = await startFeePayment(db, { feeCode: 'training.onsite.premium.student-month', ...payer(personId) });
    expect(next.orderId).toBeGreaterThan(0);
  });
});
