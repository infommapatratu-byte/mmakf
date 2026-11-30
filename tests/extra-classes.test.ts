// Owner, 29 November 2026, on the Executive extra-class page: "it should be
// into the executive only and also in all other as well in the ratio of the
// respective course fees, for each additional classes even in per hour they
// have to pay". An extra class is part of its course, never a course page of
// its own; every monthly course has one, in the ratio of its fee; and it is paid
// by a student enrolled on the course, with no admission.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { FEE_ADDITIONS } from '../src/data/fee-additions-2026-11-08';
import { EXTRA_CLASS_PLANS, STANDARD_CLASSES_A_MONTH, extraClassPaise, extraParentOf, isExtraClassFee, planPaise, includedText } from '../src/lib/extra-classes';
import { FAMILIES, familyOffer, programmeHref, isOfferedTier } from '../src/lib/course-tiers';
import { ensureFeesOnSale } from '../src/db/fee-register';
import { publicFeeList, findFee, courseOffers, priceText, startFeePayment, isPerMonth } from '../src/db/public-fees';
import { createPerson } from '../src/db/federation';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { legacyAdminPrincipal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://extra-classes-test/pglite';
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

// The price in force: the office's approved figure, else the catalogue's.
const inForce = (code: string) =>
  FEE_MASTER.find((m) => m.code === code && m.status === 'approved') ?? FEE_MASTER.find((m) => m.code === code) ?? FEE_ADDITIONS.find((m) => m.code === code);

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
  await ensureFeesOnSale(db);
}, 240_000);

describe('every monthly course has an extra class, in the ratio of its fee', () => {
  it('each extra class is the month over the classes it includes, to the rupee, in the same group', () => {
    for (const p of EXTRA_CLASS_PLANS) {
      const month = inForce(p.parent);
      const extra = inForce(p.extra);
      expect(month, p.parent).toBeTruthy();
      expect(extra, p.extra).toBeTruthy();
      expect(extra!.amountPaise, p.extra).toBe(planPaise(p, month!.amountPaise));
      if (p.months) expect(p.classesIncluded, p.extra).toBe(12 * p.months);
      expect(extra!.group, p.extra).toBe(month!.group);
      expect(extra!.kind).toBe('training');
      // Never read as a monthly fee.
      expect(isPerMonth(extra!.code, extra!.label), p.extra).toBe(false);
    }
    // The owner's counts, and the standard month for the rest.
    expect(EXTRA_CLASS_PLANS.find((p) => p.parent === 'executive.online.month')).toMatchObject({ extra: 'executive.extra-class', classesIncluded: 4, basis: 'owner' });
    expect(inForce('executive.extra-class')!.amountPaise).toBe(500000);
    expect(STANDARD_CLASSES_A_MONTH).toBe(12);
    expect(extraClassPaise(150000, 12)).toBe(12500);
    expect(inForce('training.online.standard.extra-class')!.amountPaise).toBe(12500);
    expect(inForce('training.online.one-to-one.extra-class')!.amountPaise).toBe(58300);
    expect(inForce('wkf.online.batch.extra-class')!.amountPaise).toBe(125000);
    // Women's Self-Defence: the owner's per-session fees already stand in the ratio.
    expect(inForce('womens-self-defence.onsite.batch.session')!.amountPaise).toBe(extraClassPaise(inForce('womens-self-defence.onsite.batch.month')!.amountPaise, 12));
  });

  it('a course paid once is priced over its whole length, twelve classes a month (owner, 29 November 2026)', () => {
    const plan = (code: string) => EXTRA_CLASS_PLANS.find((p) => p.parent === code)!;
    // The Black Belt: 54 months; the ₹45,000 kit is not classes.
    expect(plan('course.shotokan.02-the-black-belt')).toMatchObject({ months: 54, classesIncluded: 648, excludes: { paise: 4_500_000 } });
    expect(inForce('course.shotokan.02-the-black-belt.extra-class')!.amountPaise).toBe(15200);
    // The Dan courses: the federation's published minimum time (src/data/seed.ts beltGrading).
    const seed = readFileSync('src/data/seed.ts', 'utf8');
    expect(seed).toContain("note: 'Minimum 2 years after Shodan'");
    expect(seed).toContain("note: 'Minimum 3 years after Nidan'");
    expect(plan('course.shotokan.03a-shodan-to-nidan')).toMatchObject({ months: 24, basis: 'published' });
    expect(plan('course.shotokan.03b-nidan-to-sandan')).toMatchObject({ months: 36, basis: 'published' });
    expect(plan('course.shotokan.advanced-black-belt')).toMatchObject({ months: 60, basis: 'published' });
    for (const c of ['course.shotokan.03a-shodan-to-nidan', 'course.shotokan.03b-nidan-to-sandan', 'course.shotokan.advanced-black-belt']) {
      expect(inForce(`${c}.extra-class`)!.amountPaise, c).toBe(16000);
    }
    expect(inForce('programme.yellow-belt.3-months.extra-class')!.amountPaise).toBe(12500);
    expect(includedText(plan('course.shotokan.02-the-black-belt'))).toBe('The course includes 648 classes: 12 a month over 54 months');
    expect(includedText(plan('course.shotokan.03a-shodan-to-nidan'))).toBe('The course includes 288 classes: 12 a month over the minimum 24 months');
    expect(includedText(plan('executive.online.month'))).toBe('The month includes 4 classes');
  });

  it('no monthly course on sale is left without one', () => {
    const monthly = [...FEE_MASTER, ...FEE_ADDITIONS]
      .filter((m) => m.kind === 'training' && /\.(student-)?month$/.test(m.code) && isOfferedTier(m.code));
    const planned = new Set(EXTRA_CLASS_PLANS.map((p) => p.parent));
    expect(monthly.map((m) => m.code).filter((c) => !planned.has(c))).toEqual([]);
  });
});

describe('an extra class is part of its course', () => {
  it('sits straight after its month on the fee list, and is never offered as a course', async () => {
    const list = await publicFeeList(db);
    const exec = list.groups.find((g) => g.key === 'executive')!.fees.map((f) => f.code);
    expect(exec.indexOf('executive.extra-class')).toBe(exec.indexOf('executive.online.month') + 1);
    const training = list.groups.find((g) => g.key === 'training')!.fees.map((f) => f.code);
    expect(training.indexOf('training.online.standard.extra-class')).toBe(training.indexOf('training.online.standard.month') + 1);
    expect(courseOffers(list).flatMap((g) => g.fees).filter((f) => isExtraClassFee(f.code))).toEqual([]);
    const f = findFee(list, 'training.online.standard.extra-class')!;
    expect(f).toMatchObject({ state: 'payable', amountPaise: 12500, perMonth: false });
    expect(priceText(f)).toBe('₹125 a class');
    expect(f.note).toMatch(/beyond the 12 a month includes, or each extra hour/);
  });

  it('its address is its course page, never a page of its own', () => {
    expect(extraParentOf('executive.extra-class')).toBe('executive.online.month');
    expect(programmeHref('executive.extra-class')).toBe('/courses/programmes/executive.online.month#extra-classes');
    expect(programmeHref('training.online.standard.extra-class')).toBe('/courses/programmes/karate-training#online-batch');
    const page = readFileSync('src/pages/courses/programmes/[code].astro', 'utf8');
    expect(page).toContain("if (isExtraClassFee(code)) return Astro.redirect(extraParentOf(code) ? programmeHref(code) : '/courses', 301);");
    expect(page).toContain('id="extra-classes"');
    expect(readFileSync('src/pages/register.astro', 'utf8')).toContain('!isExtraClassFee(f.code)');
  });

  it('each option of a course carries its extra class, and the course is not given a tier for it', async () => {
    const all = (await publicFeeList(db)).groups.flatMap((g) => g.fees);
    const training = familyOffer(FAMILIES.training, all);
    expect(training.fees.some((f) => isExtraClassFee(f.code))).toBe(false);
    const online = training.modes.find((m) => m.mode === 'online')!;
    const batch = online.options.find((o) => o.tier === 'batch')!;
    expect(batch.fee?.code).toBe('training.online.standard.month');
    expect(batch.extra?.fee).toMatchObject({ code: 'training.online.standard.extra-class', amountPaise: 12500 });
    expect(batch.more).toEqual([]);
    const women = familyOffer(FAMILIES['womens-self-defence'], all);
    const wBatch = women.modes.find((m) => m.mode === 'onsite')!.options.find((o) => o.tier === 'batch')!;
    expect(wBatch.extra?.fee.code).toBe('womens-self-defence.onsite.batch.session');
    expect(wBatch.extra?.plan.unit).toBe('session');
  });
});

describe('paying for extra classes', () => {
  const pay = async (started: { orderId: number; totalPaise: number }) => {
    const payment = await beginPayment(db, started.orderId, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID() });
    await confirmPayment(db, null, { providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: payment.providerOrderId, amountPaise: started.totalPaise, currency: 'INR', status: 'captured', method: 'upi' } as any);
  };

  it('only a student enrolled on the course, for as many classes as they say, with no admission', async () => {
    const person = await createPerson(db, ctx, { fullName: 'Exec Participant', phone: '9876500077', email: 'exec@example.com' } as any);
    const who = { name: 'Exec Participant', email: 'exec@example.com', phone: '9876500077', personId: person.id };

    // Not enrolled: refused before any order exists, and sent to the course.
    await expect(startFeePayment(db, { feeCode: 'executive.extra-class', classes: 1, ...who }))
      .rejects.toMatchObject({ code: 'extra_needs_course', href: '/courses/programmes/executive.online.month#extra-classes' });

    // The month first.
    await pay(await startFeePayment(db, { feeCode: 'executive.online.month', months: 1, ...who }));

    const extra = await startFeePayment(db, { feeCode: 'executive.extra-class', classes: 3, ...who });
    expect(extra).toMatchObject({ quantity: 3, per: 'classes', admissionPaise: 0, totalPaise: 3 * 500000 });

    await expect(startFeePayment(db, { feeCode: 'executive.extra-class', classes: 0, ...who })).rejects.toMatchObject({ code: 'bad_classes' });
    await expect(startFeePayment(db, { feeCode: 'executive.extra-class', classes: 32, ...who })).rejects.toMatchObject({ code: 'bad_classes' });

    // Enrolled on one course is not enrolled on another.
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.extra-class', classes: 1, ...who }))
      .rejects.toMatchObject({ code: 'extra_needs_course', href: '/courses/programmes/karate-training#online-batch' });
  });

  it('the fee list asks how many classes, and the receipt says classes', () => {
    const fees = readFileSync('src/pages/fees.astro', 'utf8');
    expect(fees).toContain('<input class="input" id="pay-classes" name="classes" type="number" min="1" max="31"');
    expect(fees).toContain("!isExtraClassFee(f.code) && (f.kind === 'training' || f.kind === 'course')");
    expect(readFileSync('src/pages/api/pay/fee.ts', 'utf8')).toContain('classes: body.classes,');
  });
});

describe('an extra class without its course', () => {
  it('is not offered when its course is not on the list (site audit, 30 November 2026)', async () => {
    // The Yellow Belt course refused in the register: its extra class went on
    // being listed, and its "Part of the course" link led to a 404.
    const { eq } = await import('drizzle-orm');
    await db.update(s.feeSchedule)
      .set({ active: false, notes: 'REFUSED BY THE STUDENT RULE: test of an orphaned extra class' })
      .where(eq(s.feeSchedule.code, 'programme.yellow-belt.3-months'));
    const list = await publicFeeList(db);
    expect(findFee(list, 'programme.yellow-belt.3-months')).toBeNull();
    expect(findFee(list, 'programme.yellow-belt.3-months.extra-class')).toBeNull();
    // Every other extra class is still beside its course.
    expect(findFee(list, 'executive.extra-class')).not.toBeNull();
  });
});
