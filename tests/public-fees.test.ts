// The public fee list, paying from it, and the search/AI surfaces built on it.
//
// The office's rule still governs: "The payment system should never charge a
// proposed fee until an authorised administrator approves it." These tests drive
// the real createOrder() and confirmPayment(), so a pass means the money path
// works or refuses where it matters.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { importFeeMaster, studentRefusal } from '../src/db/fee-register';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import {
  publicFeeList, startFeePayment, payerDetails, rupees, isPerMonth, isPayableNow, type PublicFee,
} from '../src/db/public-fees';
import {
  renderRobots, classifyRoute, AI_CRAWLERS, PRIVATE_PREFIXES,
  feeCatalogGraph, courseGraph, websiteGraph, itemListGraph, schemaPrice,
} from '../src/lib/seo';
import { INDEXNOW_KEY, GET as indexNowKey } from '../src/pages/indexnow-key.txt';
import type { VerifiedPayment } from '../src/lib/payments';

process.env.DATABASE_URL = 'postgresql://public-fees-test/pglite';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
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
  it('refuses to print a missing fee as a price', () => {
    expect(() => rupees(0)).toThrow(RangeError);
    expect(() => rupees(-100)).toThrow(RangeError);
    expect(() => rupees(1.5)).toThrow(RangeError);
  });
  it('knows a monthly fee by its code or its label', () => {
    expect(isPerMonth('training.online.standard.month', 'x')).toBe(true);
    expect(isPerMonth('wkf.onsite.batch.student-month', 'x')).toBe(true);
    expect(isPerMonth('grading.kyu.yellow', 'Kyu grading – Yellow')).toBe(false);
  });
});

describe('the list before the register is loaded: the office\'s own figures', () => {
  it('shows every master fee the student rule allows, approved ones as opening soon, and nothing payable', async () => {
    const list = await publicFeeList(null);
    const shown = new Map(fees(list).map((f) => [f.code, f]));
    for (const m of FEE_MASTER) {
      if (studentRefusal(m)) { expect(shown.has(m.code), `${m.code} is refused and must not be advertised`).toBe(false); continue; }
      const f = shown.get(m.code)!;
      expect(f, m.code).toBeTruthy();
      expect(f.amountPaise).toBe(m.amountPaise);
      expect(f.state).toBe(m.status === 'approved' ? 'opening' : 'proposed');
    }
    expect(list.payableCount).toBe(0);
    expect(list.registerLoaded).toBe(false);
  });
  it('keeps the office\'s group order and never states a zero', async () => {
    const list = await publicFeeList(null);
    expect(list.groups[0].key).toBe('training');
    expect(list.groups.map((g) => g.key)).toContain('grading');
    for (const f of fees(list)) expect(f.amountPaise).toBeGreaterThan(0);
  });
  it('a payer\'s details are checked the way a receipt needs them', () => {
    expect(payerDetails(payer)).toMatchObject({ name: 'Asha Devi', email: 'asha@example.com', phone: '+919876543210' });
    const codeOf = (fn: () => unknown) => { try { fn(); return null; } catch (e: any) { return e.code; } };
    expect(codeOf(() => payerDetails({ ...payer, name: 'A' }))).toBe('name_required');
    expect(codeOf(() => payerDetails({ ...payer, email: 'asha@' }))).toBe('email_invalid');
    expect(codeOf(() => payerDetails({ ...payer, phone: '12345' }))).toBe('phone_invalid');
    expect(payerDetails({ ...payer, memberId: ' mmakf-mem-2026-000401<script>' }).memberId).toBe('MMAKF-MEM-2026-000401SCRIPT');
  });
});

describe('the list and payment against the real register', () => {
  let db: any;
  let courseSlug = '';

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
  }, 120_000);

  it('an approved fee is payable; a proposed one is shown and labelled, never payable', async () => {
    const list = await publicFeeList(db);
    const by = new Map(fees(list).map((f) => [f.code, f]));
    expect(by.get('training.online.standard.month')).toMatchObject({ state: 'payable', perMonth: true, action: { kind: 'pay', perMonth: true }, amountPaise: 150000 });
    expect(by.get('grading.dan.shodan')).toMatchObject({ state: 'payable', action: { kind: 'pay' } });
    expect(by.get('programme.dan-preparation')).toMatchObject({ state: 'proposed' });
    expect(isPayableNow(by.get('programme.dan-preparation')!)).toBe(false);
    expect(list.registerLoaded).toBe(true);
    expect(list.payableCount).toBeGreaterThan(20);
  });

  it('a course fee leads to its published course; one with no course is not paid here', async () => {
    const by = new Map(fees(await publicFeeList(db)).map((f) => [f.code, f]));
    expect(by.get('course.shotokan.01-taste-the-discipline')!.action).toEqual({ kind: 'course', href: `/courses/${courseSlug}`, title: 'Taste the Discipline' });
    expect(by.get('course.shotokan.03a-shodan-to-nidan')!.action).toEqual({ kind: 'none' });
    expect(by.get('delivery.online-belt')!.action).toEqual({ kind: 'none' });
    expect(by.get('affiliation.club-dojo.annual')!.action).toMatchObject({ kind: 'link', href: '/affiliation' });
  });

  it('three months of training: priced by the register, billed as training, the student and member ID noted', async () => {
    const started = await startFeePayment(db, { feeCode: 'training.online.standard.month', months: 3, ...payer, forName: 'Riya Devi', memberId: 'MMAKF-MEM-2026-000401' });
    expect(started.totalPaise).toBe(3 * 150000);
    expect(started.quantity).toBe(3);
    const [order] = await db.select().from(s.orders).where(eq(s.orders.id, started.orderId));
    expect(order).toMatchObject({ email: 'asha@example.com', buyerName: 'Asha Devi', phone: '+919876543210' });
    expect(order.notes).toContain('Paid from the public fee list');
    expect(order.notes).toContain('For: Riya Devi.');
    expect(order.notes).toContain('Member ID: MMAKF-MEM-2026-000401.');
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, started.orderId));
    expect(line).toMatchObject({ kind: 'training', quantity: 3, feeCode: 'training.online.standard.month', unitPricePaise: 150000 });
  });

  it('months apply to monthly fees only, and only between 1 and 12', async () => {
    const one = await startFeePayment(db, { feeCode: 'grading.kyu.yellow', months: 5, ...payer });
    expect(one.quantity).toBe(1);
    expect(one.totalPaise).toBe(100000);
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.month', months: 13, ...payer })).rejects.toMatchObject({ code: 'bad_months' });
    await expect(startFeePayment(db, { feeCode: 'training.online.standard.month', months: 0, ...payer })).rejects.toMatchObject({ code: 'bad_months' });
  });

  it('refuses before any order exists: proposed, paid elsewhere, unknown, or a bad payer', async () => {
    const before = (await db.select().from(s.orders)).length;
    await expect(startFeePayment(db, { feeCode: 'registration.black-belt', ...payer })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'course.shotokan.01-taste-the-discipline', ...payer }))
      .rejects.toMatchObject({ code: 'pay_on_course_page', href: `/courses/${courseSlug}` });
    await expect(startFeePayment(db, { feeCode: 'course.shotokan.03a-shodan-to-nidan', ...payer })).rejects.toMatchObject({ code: 'pay_elsewhere' });
    await expect(startFeePayment(db, { feeCode: 'delivery.online-belt', ...payer })).rejects.toMatchObject({ code: 'pay_elsewhere' });
    await expect(startFeePayment(db, { feeCode: 'affiliation.club-dojo.annual', ...payer })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'programme.dan-preparation', ...payer })).rejects.toMatchObject({ code: 'not_payable' });
    await expect(startFeePayment(db, { feeCode: 'no.such.fee', ...payer })).rejects.toMatchObject({ code: 'unknown_fee' });
    await expect(startFeePayment(db, { feeCode: 'grading.kyu.yellow', ...payer, email: 'nope' })).rejects.toMatchObject({ code: 'email_invalid' });
    expect((await db.select().from(s.orders)).length).toBe(before);
  });

  it('a captured payment confirms cleanly and is booked as grading or training income', async () => {
    for (const [feeCode, kind] of [['grading.dan.shodan', 'grading'], ['training.online.premium.month', 'training']] as const) {
      const started = await startFeePayment(db, { feeCode, months: 2, ...payer });
      const payment = await beginPayment(db, started.orderId, {
        provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`,
        amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID(),
      });
      await confirmPayment(db, null, captured({ providerOrderId: payment.providerOrderId, amountPaise: started.totalPaise }));
      const [order] = await db.select().from(s.orders).where(eq(s.orders.id, started.orderId));
      expect(order.status, feeCode).toBe('paid');
      const ledger = await db.select().from(s.ledgerEntries).where(and(eq(s.ledgerEntries.orderId, started.orderId), eq(s.ledgerEntries.direction, 'credit')));
      expect(ledger.map((l: any) => l.account), feeCode).toContain(`income.${kind}`);
    }
  });

  it('an admission is paid here, billed as a plain fee: it admits, it issues no membership to block', async () => {
    const f = fees(await publicFeeList(db)).find((x) => x.code === 'admission.academy');
    if (studentRefusal(FEE_MASTER.find((m) => m.code === 'admission.academy')!)) {
      expect(f, 'a refused admission is neither advertised nor payable').toBeUndefined();
      return;
    }
    expect(f!.action).toEqual({ kind: 'pay', perMonth: false });
    const started = await startFeePayment(db, { feeCode: 'admission.academy', ...payer });
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, started.orderId));
    expect(line).toMatchObject({ kind: 'other', feeCode: 'admission.academy', unitPricePaise: f!.amountPaise });
    const payment = await beginPayment(db, started.orderId, {
      provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`,
      amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID(),
    });
    await confirmPayment(db, null, captured({ providerOrderId: payment.providerOrderId, amountPaise: started.totalPaise }));
    const [order] = await db.select().from(s.orders).where(eq(s.orders.id, started.orderId));
    expect(order.status).toBe('paid');
    const blocked = await db.select().from(s.entitlements).where(and(eq(s.entitlements.orderId, started.orderId), eq(s.entitlements.status, 'blocked')));
    expect(blocked).toEqual([]);
  });

  it('/llms.txt quotes the register: payable fees with their page, proposed ones as proposed', async () => {
    const { GET } = await import('../src/pages/llms.txt');
    const res = await GET({ site: new URL('https://www.mmakf.in') } as any);
    const body = await (res as Response).text();
    expect((res as Response).headers.get('content-type')).toContain('text/plain');
    expect(body).toMatch(/^# MMAKF — Modern Martial Arts Karate-Do Federation of India/);
    expect(body).toContain('Standard Online Batch (per month): ₹1,500 per month (payable online at https://www.mmakf.in/fees#training)');
    expect(body).toContain('Dan Preparation: ₹15,000 (proposed, not yet approved or payable)');
    expect(body).toContain(`payable online at https://www.mmakf.in/courses/${courseSlug}`);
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
  it('the menu, the footer, the course list, the belt page and the directory lead to the fee list', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/fees'");
    expect(readFileSync('src/layouts/Base.astro', 'utf8')).toContain("h('/fees')");
    expect(readFileSync('src/pages/courses/index.astro', 'utf8')).toContain('href="/fees"');
    expect(readFileSync('src/pages/belt-system.astro', 'utf8')).toContain('/fees#grading');
    expect(readFileSync('src/pages/belt-system.astro', 'utf8')).not.toContain('k.fee');
    expect(readFileSync('src/lib/directory.ts', 'utf8')).toContain("section('fees'");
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
