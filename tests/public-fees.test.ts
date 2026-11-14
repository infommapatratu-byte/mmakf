// The public fee list, paying from it, and the search/AI surfaces built on it.
//
// The office's rule still governs: "The payment system should never charge a
// proposed fee until an authorised administrator approves it." And the
// catalogue of 8 November adds: unapproved fees show "Fee to be confirmed";
// every payment belongs to a registered student; the admission is charged once
// per student. These tests drive the real createOrder() and confirmPayment(),
// so a pass means the money path works or refuses where it matters.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { importFeeMaster, importFeeAdditions, proposeFee, approveFee, studentRefusal } from '../src/db/fee-register';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { FEE_ADDITIONS, FEE_AWAITING_FIGURE, FEE_HOLDS, FEE_RECONCILIATION, RENEWAL_FEES, isRetiredFee } from '../src/data/fee-additions-2026-11-08';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { enrolPrepaidLearners, startCoursePayment } from '../src/db/course-payments';
import { legacyAdminPrincipal, ForbiddenError } from '../src/lib/rbac';
import {
  publicFeeList, startFeePayment, payerDetails, rupees, priceText, isPerMonth, isPayableNow, findFee,
  programmeFees, programmeKey, type PublicFee,
} from '../src/db/public-fees';
import {
  renderRobots, classifyRoute, AI_CRAWLERS, PRIVATE_PREFIXES,
  feeCatalogGraph, courseGraph, websiteGraph, itemListGraph, schemaPrice,
} from '../src/lib/seo';
import { INDEXNOW_KEY, GET as indexNowKey } from '../src/pages/indexnow-key.txt';
import type { VerifiedPayment } from '../src/lib/payments';

process.env.DATABASE_URL = 'postgresql://public-fees-test/pglite';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const nobody = { principal: null, reason: 'test', authority: 'test' } as any;
const fees = (l: { groups: { fees: PublicFee[] }[] }) => l.groups.flatMap((g) => g.fees);
const payer = { name: 'Asha Devi', email: 'Asha@Example.com', phone: '+91 98765 43210' };
const captured = (over: Partial<VerifiedPayment> = {}): VerifiedPayment => ({
  providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`,
  providerOrderId: '', amountPaise: 0, currency: 'INR', status: 'captured', method: 'upi', ...over,
});

describe('formatting a price', () => {
  it('prints whole rupees with Indian grouping, and paise only when there are some', () => {
    expect(rupees(150000)).toBe('₹1,500');
    expect(rupees(14380000)).toBe('₹1,43,800');
    expect(rupees(15050)).toBe('₹150.50');
  });
  it('refuses to print a missing fee as a price; a fee to be confirmed reads as such', () => {
    expect(() => rupees(0)).toThrow(RangeError);
    expect(() => rupees(-100)).toThrow(RangeError);
    expect(() => rupees(1.5)).toThrow(RangeError);
    expect(priceText({ amountPaise: null, perMonth: true })).toBe('Fee to be confirmed');
    expect(priceText({ amountPaise: 150000, perMonth: true })).toBe('₹1,500 a month');
  });
  it('knows a monthly fee by its code or its label', () => {
    expect(isPerMonth('training.online.standard.month', 'x')).toBe(true);
    expect(isPerMonth('wkf.onsite.batch.student-month', 'x')).toBe(true);
    expect(isPerMonth('grading.kyu.yellow', 'Kyu grading – Yellow')).toBe(false);
  });
  it('a payer\'s details are checked the way a receipt needs them', () => {
    expect(payerDetails(payer)).toMatchObject({ name: 'Asha Devi', email: 'asha@example.com', phone: '+919876543210' });
    const codeOf = (fn: () => unknown) => { try { fn(); return null; } catch (e: any) { return e.code; } };
    expect(codeOf(() => payerDetails({ ...payer, name: 'A' }))).toBe('name_required');
    expect(codeOf(() => payerDetails({ ...payer, email: 'asha@' }))).toBe('email_invalid');
    expect(codeOf(() => payerDetails({ ...payer, phone: '12345' }))).toBe('phone_invalid');
  });
});

describe('the list before the register is loaded: the office\'s documents, and nothing unapproved printed', () => {
  it('approved master fees show their figure (opening soon); everything unapproved is "Fee to be confirmed" with no figure', async () => {
    const list = await publicFeeList(null);
    const shown = new Map(fees(list).map((f) => [f.code, f]));
    for (const m of FEE_MASTER) {
      if (studentRefusal(m)) { expect(shown.has(m.code), `${m.code} is refused and must not be advertised`).toBe(false); continue; }
      // A fee the federation replaced (the 12-week Women's Self-Defence) is not listed at all.
      if (isRetiredFee(m.code)) { expect(shown.has(m.code), `${m.code} is retired`).toBe(false); continue; }
      const f = shown.get(m.code)!;
      expect(f, m.code).toBeTruthy();
      const held = FEE_HOLDS.some((h) => h.code === m.code && h.label === m.label);
      if (m.status === 'approved' && !held) {
        expect(f).toMatchObject({ state: 'opening', amountPaise: m.amountPaise });
      } else {
        expect(f, m.code).toMatchObject({ state: 'to_be_confirmed', amountPaise: null });
      }
    }
    for (const a of FEE_ADDITIONS) expect(shown.get(a.code)!.state).toBe(a.code === 'training.online.one-to-one.month' ? 'opening' : 'to_be_confirmed');
    for (const a of FEE_AWAITING_FIGURE) expect(shown.get(a.code)).toMatchObject({ state: 'to_be_confirmed', tbc: 'no_figure', amountPaise: null });
    expect(list.payableCount).toBe(0);
    expect(list.registerLoaded).toBe(false);
  });
  it('keeps the office\'s group order and never states a zero', async () => {
    const list = await publicFeeList(null);
    expect(list.groups[0].key).toBe('training');
    expect(list.groups.map((g) => g.key)).toEqual(expect.arrayContaining(['grading', 'executive', 'affiliation']));
    for (const f of fees(list)) if (f.amountPaise != null) expect(f.amountPaise).toBeGreaterThan(0);
  });
  it('every catalogue line is accounted for, and no code in it is unknown', () => {
    const known = new Set([...FEE_MASTER.map((m) => m.code), ...FEE_ADDITIONS.map((a) => a.code), ...FEE_AWAITING_FIGURE.map((a) => a.code), ...RENEWAL_FEES.map((r) => r.code)]);
    for (const line of FEE_RECONCILIATION) for (const c of line.codes) expect(known.has(c), `${line.item}: ${c}`).toBe(true);
    expect(FEE_RECONCILIATION.length).toBeGreaterThan(30);
  });
});

describe('paying against the real register', () => {
  let db: any;
  let courseSlug = '';
  let existingId = 0;
  const pay = async (started: { orderId: number; totalPaise: number }) => {
    const payment = await beginPayment(db, started.orderId, {
      provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`,
      amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID(),
    });
    await confirmPayment(db, null, captured({ providerOrderId: payment.providerOrderId, amountPaise: started.totalPaise }));
  };
  let n = 0;
  /** A new student, made through the one-form registration's own record path. */
  const newStudent = async (name: string) => {
    const u = await createUser(db, { email: `student${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
    const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob: `199${n % 10}-0${(n % 9) + 1}-1${n % 9}`, phone: `98765${String(10000 + n).slice(-5)}` });
    return r.personId;
  };
  const lines = async (orderId: number) => db.select().from(s.orderLines).where(eq(s.orderLines.orderId, orderId));

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    __setTestClient(db);
    await importFeeMaster(db, ctx);
    courseSlug = 'taste-the-discipline';
    await db.insert(s.courses).values({ slug: courseSlug, title: 'Taste the Discipline', status: 'published', feeCode: 'course.shotokan.01-taste-the-discipline' } as any);
    // An existing member: entered by the office, not self-registered.
    [{ id: existingId }] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2019-000777', fullName: 'Old Member', status: 'active' }).returning();
  }, 120_000);

  it('an approved fee is payable; unapproved ones carry no figure at all', async () => {
    const list = await publicFeeList(db);
    const by = new Map(fees(list).map((f) => [f.code, f]));
    expect(by.get('training.online.standard.month')).toMatchObject({ state: 'payable', perMonth: true, action: { kind: 'pay', perMonth: true, prepay: false }, amountPaise: 150000 });
    expect(by.get('grading.dan.shodan')).toMatchObject({ state: 'payable', action: { kind: 'pay' } });
    expect(by.get('programme.dan-preparation')).toMatchObject({ state: 'to_be_confirmed', tbc: 'proposed', amountPaise: null });
    // The owner replaced the 12-week fee on 14 November 2026 with monthly and per-session fees.
    expect(by.has('programme.womens-self-defence.12-week')).toBe(false);
    expect(by.get('womens-self-defence.onsite.batch.month')).toMatchObject({ code: 'womens-self-defence.onsite.batch.month', perMonth: true });
    expect(by.get('womens-self-defence.onsite.batch.session')).toMatchObject({ perMonth: false });
    expect(by.get('membership.judge-registration.annual')).toMatchObject({ state: 'to_be_confirmed', tbc: 'no_figure', amountPaise: null });
    for (const f of fees(list)) if (f.state === 'to_be_confirmed') expect(f.amountPaise, f.code).toBeNull();
    expect(list.registerLoaded).toBe(true);
    expect(list.payableCount).toBeGreaterThan(20);
  });

  it('a course fee goes to its open course page; with no course page it is paid in advance', async () => {
    const by = new Map(fees(await publicFeeList(db)).map((f) => [f.code, f]));
    expect(by.get('course.shotokan.01-taste-the-discipline')!.action).toEqual({ kind: 'course', href: `/courses/${courseSlug}`, title: 'Taste the Discipline' });
    expect(by.get('course.shotokan.03a-shodan-to-nidan')!.action).toEqual({ kind: 'pay', perMonth: false, prepay: true });
    expect(by.get('delivery.online-belt')!.action).toEqual({ kind: 'none' });
    expect(by.get('affiliation.club-dojo.annual')!.action).toMatchObject({ kind: 'link', href: '/affiliate-register?fee=affiliation.club-dojo.annual', label: 'Apply and pay' });
    // Coaches and referees pay their own annual registration on /fees.
    expect(by.get('membership.coach-affiliation.annual')!.action).toMatchObject({ kind: 'pay' });
  });

  it('a visitor is sent to the one-form registration and back to the same fee', async () => {
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.month', ...payer, personId: null }))
      .rejects.toMatchObject({ code: 'sign_in_required', href: '/register?next=%2Ffees%23fee-training-online-standard-month' });
  });

  it('a new student\'s first training payment carries the ₹500 admission as its own line — and only the first', async () => {
    const student = await newStudent('Riya Kumari');
    const first = await startFeePayment(db, { feeCode: 'training.online.standard.month', months: 3, ...payer, personId: student });
    expect(first).toMatchObject({ quantity: 3, admissionPaise: 50000, totalPaise: 3 * 150000 + 50000 });
    const l1 = await lines(first.orderId);
    expect(l1.map((l: any) => [l.kind, l.feeCode, l.quantity]).sort()).toEqual([['other', 'admission.academy', 1], ['training', 'training.online.standard.month', 3]]);
    await pay(first);
    const blocked = await db.select().from(s.entitlements).where(and(eq(s.entitlements.orderId, first.orderId), eq(s.entitlements.status, 'blocked')));
    expect(blocked).toEqual([]);

    const second = await startFeePayment(db, { feeCode: 'training.online.standard.month', ...payer, personId: student });
    expect(second).toMatchObject({ admissionPaise: 0, totalPaise: 150000 });
    await expect(startFeePayment(db, { feeCode: 'admission.academy', ...payer, personId: student }))
      .rejects.toMatchObject({ code: 'admission_not_due' });
  });

  it('two open payments can never both carry the admission', async () => {
    const student = await newStudent('Kabir Das');
    const open = await startFeePayment(db, { feeCode: 'training.online.standard.month', ...payer, personId: student });
    expect(open.admissionPaise).toBe(50000);
    await expect(startFeePayment(db, { feeCode: 'programme.childrens-karate.month', ...payer, personId: student }))
      .rejects.toMatchObject({ code: 'payment_in_progress' });
  });

  it('an existing member is never charged the admission', async () => {
    const started = await startFeePayment(db, { feeCode: 'training.online.standard.month', ...payer, personId: existingId });
    expect(started).toMatchObject({ admissionPaise: 0, totalPaise: 150000 });
    expect(await lines(started.orderId)).toHaveLength(1);
    await expect(startFeePayment(db, { feeCode: 'admission.academy', ...payer, personId: existingId }))
      .rejects.toMatchObject({ code: 'admission_not_due' });
  });

  it('months apply to monthly fees only, and only between 1 and 12', async () => {
    const one = await startFeePayment(db, { feeCode: 'grading.kyu.yellow', months: 5, ...payer, personId: existingId });
    expect(one).toMatchObject({ quantity: 1, totalPaise: 100000 });
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.month', months: 13, ...payer, personId: existingId })).rejects.toMatchObject({ code: 'bad_months' });
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.month', months: 0, ...payer, personId: existingId })).rejects.toMatchObject({ code: 'bad_months' });
  });

  it('refuses before any order exists: to be confirmed, held, paid elsewhere, unknown, or a bad payer', async () => {
    const before = (await db.select().from(s.orders)).length;
    const as = { ...payer, personId: existingId };
    await expect(startFeePayment(db, { feeCode: 'registration.black-belt', ...as })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'programme.dan-preparation', ...as })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'programme.womens-self-defence.12-week', ...as })).rejects.toMatchObject({ name: 'FeePaymentError' });
    await expect(startFeePayment(db, { feeCode: 'membership.judge-registration.annual', ...as })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'course.shotokan.01-taste-the-discipline', ...as }))
      .rejects.toMatchObject({ code: 'pay_on_course_page', href: `/courses/${courseSlug}` });
    await expect(startFeePayment(db, { feeCode: 'delivery.online-belt', ...as })).rejects.toMatchObject({ code: 'pay_elsewhere' });
    await expect(startFeePayment(db, { feeCode: 'affiliation.club-dojo.annual', ...as })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'no.such.fee', ...as })).rejects.toMatchObject({ code: 'unknown_fee' });
    await expect(startFeePayment(db, { feeCode: 'grading.kyu.yellow', ...as, email: 'nope' })).rejects.toMatchObject({ code: 'email_invalid' });
    expect((await db.select().from(s.orders)).length).toBe(before);
  });

  it('a captured payment confirms cleanly and is booked as grading or training income', async () => {
    for (const [feeCode, kind] of [['grading.dan.shodan', 'grading'], ['training.online.premium.month', 'training']] as const) {
      const started = await startFeePayment(db, { feeCode, months: 2, ...payer, personId: existingId });
      await pay(started);
      const [order] = await db.select().from(s.orders).where(eq(s.orders.id, started.orderId));
      expect(order.status, feeCode).toBe('paid');
      const ledger = await db.select().from(s.ledgerEntries).where(and(eq(s.ledgerEntries.orderId, started.orderId), eq(s.ledgerEntries.direction, 'credit')));
      expect(ledger.map((l: any) => l.account), feeCode).toContain(`income.${kind}`);
    }
  });

  it('a programme paid before its course opens is enrolled automatically when it opens, without paying again', async () => {
    const started = await startFeePayment(db, { feeCode: 'course.shotokan.03a-shodan-to-nidan', ...payer, personId: existingId });
    expect(started).toMatchObject({ prepay: true, totalPaise: 4600000 });
    const [line] = await lines(started.orderId);
    expect(line).toMatchObject({ kind: 'course', refType: 'fee_list', feeCode: 'course.shotokan.03a-shodan-to-nidan' });
    await pay(started);
    await expect(startFeePayment(db, { feeCode: 'course.shotokan.03a-shodan-to-nidan', ...payer, personId: existingId }))
      .rejects.toMatchObject({ code: 'already_paid' });

    const [course] = await db.insert(s.courses).values({ slug: 'shodan-to-nidan', title: 'Shodan to Nidan', status: 'published', feeCode: 'course.shotokan.03a-shodan-to-nidan' } as any).returning();
    expect(await enrolPrepaidLearners(db)).toMatchObject({ enrolled: 1, failed: 0 });
    const [enrolment] = await db.select().from(s.enrolments).where(and(eq(s.enrolments.courseId, course.id), eq(s.enrolments.personId, existingId)));
    expect(enrolment).toMatchObject({ status: 'active', orderId: started.orderId });
    expect(await enrolPrepaidLearners(db)).toMatchObject({ considered: 0, enrolled: 0 });
  });

  it('enrolling on the course page honours a payment made in advance', async () => {
    const student = await newStudent('Meera Joshi');
    const started = await startFeePayment(db, { feeCode: 'course.shotokan.03b-nidan-to-sandan', ...payer, personId: student });
    expect(started.admissionPaise).toBe(50000);   // a new student's first programme payment
    await pay(started);
    const [course] = await db.insert(s.courses).values({ slug: 'nidan-to-sandan', title: 'Nidan to Sandan', status: 'published', feeCode: 'course.shotokan.03b-nidan-to-sandan' } as any).returning();
    await expect(startCoursePayment(db, ctx, { courseId: course.id, personId: student })).rejects.toMatchObject({ code: 'already_paid' });
    const [enrolment] = await db.select().from(s.enrolments).where(and(eq(s.enrolments.courseId, course.id), eq(s.enrolments.personId, student)));
    expect(enrolment.status).toBe('active');
  });

  it('a new price, once approved, retires the old one: two prices are never in force together', async () => {
    const before = findFee(await publicFeeList(db), 'training.online.one-to-one.month')!;
    expect(before.amountPaise).toBe(700000);
    const report = await importFeeAdditions(db, ctx);
    expect(report.proposed).toBe(FEE_ADDITIONS.length);
    expect((await importFeeAdditions(db, ctx)).inserted).toBe(0);   // idempotent
    // Still the approved price to the public while the new one waits.
    expect(findFee(await publicFeeList(db), 'training.online.one-to-one.month')!.amountPaise).toBe(700000);
    const [proposed] = await db.select().from(s.feeSchedule).where(and(eq(s.feeSchedule.code, 'training.online.one-to-one.month'), eq(s.feeSchedule.amountPaise, 1500000)));
    await approveFee(db, ctx, proposed.id);
    const rows = await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, 'training.online.one-to-one.month'));
    const old = rows.find((r: any) => Number(r.amountPaise) === 700000);
    expect(old.effectiveTo).not.toBeNull();
    const started = await startFeePayment(db, { feeCode: 'training.online.one-to-one.month', ...payer, personId: existingId });
    expect(started.totalPaise).toBe(1500000);
  });

  it('a fee entered by the office is always proposed first, and needs the rights to enter', async () => {
    await expect(proposeFee(db, nobody, { code: 'event.workshop', label: 'Workshop', kind: 'event_entry', amountRupees: '1000' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(proposeFee(db, ctx, { code: 'event.workshop', label: 'Workshop', kind: 'event_entry', amountRupees: '0' })).rejects.toMatchObject({ code: 'bad_amount' });
    await expect(proposeFee(db, ctx, { code: 'Bad Code', label: 'Workshop', kind: 'event_entry', amountRupees: '100' })).rejects.toMatchObject({ code: 'bad_code' });
    const row = await proposeFee(db, ctx, { code: 'grading.re-examination', label: 'Grading re-examination', kind: 'grading', amountRupees: '₹1,200' });
    expect(row).toMatchObject({ active: false, amountPaise: 120000 });
    expect(findFee(await publicFeeList(db), 'grading.re-examination')).toMatchObject({ state: 'to_be_confirmed', tbc: 'proposed', amountPaise: null });
    await approveFee(db, ctx, row.id);
    expect(findFee(await publicFeeList(db), 'grading.re-examination')).toMatchObject({ state: 'payable', amountPaise: 120000 });
  });

  it('programmes map to their fees by code, never by figure', async () => {
    const list = await publicFeeList(db);
    expect(programmeKey("Women's training")).toBe('womens training');
    expect(programmeKey('Self-Defense')).toBe('self defence');
    expect(programmeFees(list, 'Shotokan Karate').fees.map((f) => f.code)).toEqual(['training.online.standard.month', 'training.onsite.standard.student-month']);
    expect(programmeFees(list, 'Kata').note).toMatch(/not a separate fee/);
    expect(programmeFees(list, "Women's training").fees[0]).toMatchObject({ state: 'to_be_confirmed', amountPaise: null });
    expect(programmeFees(list, 'Unknown thing').fees).toEqual([]);
  });

  it('/llms.txt quotes approved figures only; everything else is "fee to be confirmed"', async () => {
    const { GET } = await import('../src/pages/llms.txt');
    const res = await GET({ site: new URL('https://www.mmakf.in') } as any);
    const body = await (res as Response).text();
    expect((res as Response).headers.get('content-type')).toContain('text/plain');
    expect(body).toMatch(/^# MMAKF — Modern Martial Arts Karate-Do Federation of India/);
    expect(body).toContain('Standard Online Batch (per month): ₹1,500 a month (payable online by registered students at https://www.mmakf.in/fees#training)');
    expect(body).toContain('Dan Preparation: fee to be confirmed by the federation office.');
    expect(body).not.toContain("Women's Self-Defence (12-week programme)");
    expect(body).not.toContain('₹15,000 (proposed');
    expect(body).toContain('https://www.mmakf.in/verify');
    for (const m of FEE_MASTER) if (studentRefusal(m)) expect(body).not.toContain(m.label);
  });
});

describe('robots.txt names the AI crawlers without opening anything private', () => {
  const txt = renderRobots('https://www.mmakf.in');
  const groups = txt.split(/\n\s*\n/).filter((g) => /^User-agent:/m.test(g));

  it('has a group for every AI crawler, each with the full private disallow list', () => {
    for (const bot of ['*', ...AI_CRAWLERS]) {
      const g = groups.find((x) => new RegExp(`^User-agent: ${bot.replace('*', '\\*')}$`, 'm').test(x));
      expect(g, bot).toBeTruthy();
      expect(g).toMatch(/^Allow: \/$/m);
      for (const p of PRIVATE_PREFIXES) expect(g, `${bot} ${p}`).toMatch(new RegExp(`^Disallow: ${p}/$`, 'm'));
      expect(g).not.toMatch(/^Disallow:\s*\/\s*$/m);
    }
  });
  it('points answer engines at /llms.txt and crawlers at the sitemap', () => {
    expect(txt).toContain('# A plain-text summary for language models: https://www.mmakf.in/llms.txt');
    expect(txt).toMatch(/^Sitemap: https:\/\/www\.mmakf\.in\/sitemap\.xml$/m);
  });
  it('/fees is advertised; /llms.txt and the IndexNow key are served but not listed', () => {
    expect(classifyRoute('/fees').kind).toBe('public');
    expect(classifyRoute('/llms.txt').kind).toBe('excluded');
    expect(classifyRoute('/indexnow-key.txt').kind).toBe('excluded');
  });
});

describe('structured data for prices and courses', () => {
  it('an offer catalogue states payable prices only, as decimal rupees, monthly ones per month', () => {
    const g = feeCatalogGraph([
      { name: 'Standard Online Batch', pricePaise: 150000, url: '/fees#x', perMonth: true },
      { name: 'Nothing', pricePaise: 0, url: '/fees#y' },
    ])!;
    const items = g.itemListElement as any[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ '@type': 'Offer', price: '1500.00', priceCurrency: 'INR', url: 'https://www.mmakf.in/fees#x' });
    expect(items[0].priceSpecification).toMatchObject({ unitCode: 'MON' });
    expect(items[0].seller).toEqual({ '@id': 'https://www.mmakf.in/#organization' });
    expect(feeCatalogGraph([])).toBeNull();
    expect(schemaPrice(14380000)).toBe('143800.00');
  });
  it('a course states a price only where a fee is in force, and an instance per way of attending', () => {
    const g = courseGraph({
      name: 'Women\'s Self-Defence', description: 'Twelve weeks.', url: '/courses/wsd', hours: 24,
      ways: [{ attend: 'online', free: false, pricePaise: 2000000 }, { attend: 'in_person', free: false, pricePaise: null }],
      venue: 'Patratu Hombu Dojo', startsOn: '2026-12-01',
    })!;
    expect(g['@type']).toBe('Course');
    expect(g.offers).toEqual([expect.objectContaining({ category: 'Paid', price: '20000.00', priceCurrency: 'INR' })]);
    expect((g.hasCourseInstance as any[]).map((i) => i.courseMode)).toEqual(['Online', 'Onsite']);
    expect((g.hasCourseInstance as any[])[1].location).toEqual({ '@type': 'Place', name: 'Patratu Hombu Dojo' });
    expect((g.provider as any)['@id']).toBe('https://www.mmakf.in/#organization');
    const free = courseGraph({ name: 'Intro', url: '/courses/intro', ways: [{ attend: 'online', free: true, pricePaise: null }] })!;
    expect(free.offers).toEqual([{ '@type': 'Offer', category: 'Free', url: 'https://www.mmakf.in/courses/intro' }]);
  });
  it('the website graph offers the site search; a list graph numbers its items', () => {
    expect((websiteGraph().potentialAction as any).target.urlTemplate).toBe('https://www.mmakf.in/search?q={search_term_string}');
    const l = itemListGraph([{ name: 'A', url: '/courses/a' }, { name: 'B', url: '/courses/b' }])!;
    expect((l.itemListElement as any[]).map((i) => i.position)).toEqual([1, 2]);
    expect(itemListGraph([])).toBeNull();
  });
});

describe('wired: the page, the payment route, the menu and the sync to search engines', () => {
  it('/fees posts the fee code to /api/pay/fee and sends no amount', () => {
    const page = readFileSync('src/pages/fees.astro', 'utf8');
    expect(page).toContain("fetch('/api/pay/fee'");
    expect(page).not.toMatch(/name="(amount|price|paise|total)/i);
    expect(page).toContain('publicFeeList(');
    expect(page).toContain('feeCatalogGraph(');
  });
  it('the route prices through startFeePayment and opens the payment with beginPayment', () => {
    const route = readFileSync('src/pages/api/pay/fee.ts', 'utf8');
    expect(route).toContain('startFeePayment(');
    expect(route).toContain('beginPayment(');
    expect(route).toContain("rateLimit(request, 'fee-pay'");
    expect(route).not.toMatch(/body\.(amount|price|total)/);
  });
  it('the menu, the footer, the course list, the belt page, the programmes and the directory lead to the fee list', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/fees'");
    const programmes = readFileSync('src/pages/programs.astro', 'utf8');
    expect(programmes).toContain('programmeFees(');
    expect(programmes).toContain('priceText(');
    expect(programmes).not.toMatch(/₹\s*\d/);   // no figure typed into the page
    expect(readFileSync('src/layouts/Base.astro', 'utf8')).toContain("h('/fees')");
    expect(readFileSync('src/pages/courses/index.astro', 'utf8')).toContain('href="/fees"');
    expect(readFileSync('src/pages/belt-system.astro', 'utf8')).toContain('/fees#grading');
    expect(readFileSync('src/pages/belt-system.astro', 'utf8')).not.toContain('k.fee');
    expect(readFileSync('src/lib/directory.ts', 'utf8')).toContain("section('fees'");
  });
  it('the office can load the new figures, enter a price, and read the reconciliation; the cron enrols pre-paid learners', () => {
    const api = readFileSync('src/pages/api/admin/fee-register.ts', 'utf8');
    expect(api).toContain("case 'import_additions':");
    expect(api).toContain("case 'propose':");
    const page = readFileSync('src/pages/admin/fee-register.astro', 'utf8');
    expect(page).toContain('FEE_RECONCILIATION.map(');
    expect(page).toContain('id="fr-propose"');
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain("'coursePrepaid', () => enrolPrepaidLearners(db())");
  });
  it('the organisation has one node id, and the home page states the website', () => {
    const base = readFileSync('src/layouts/Base.astro', 'utf8');
    expect(base).toContain("'@id': `${SITE}/#organization`");
    expect(base).toContain('websiteGraph(SITE)');
    expect(base).toContain('max-snippet:-1');
  });
  it('the IndexNow key is served from the site, and the deploy submits the sitemap', async () => {
    expect(INDEXNOW_KEY).toMatch(/^[A-Za-z0-9-]{8,128}$/);
    expect(await (indexNowKey({} as any) as Response).text()).toBe(INDEXNOW_KEY);
    const script = readFileSync('scripts/indexnow.mjs', 'utf8');
    expect(script).toContain('/indexnow-key.txt');
    expect(script).toContain('/sitemap.xml');
    expect(script).toContain('https://api.indexnow.org/indexnow');
    expect(readFileSync('scripts/deploy.ps1', 'utf8')).toContain('indexnow.mjs');
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts['seo:indexnow']).toBe('node scripts/indexnow.mjs');
  });
});
