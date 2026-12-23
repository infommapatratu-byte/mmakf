// The international federation shop and the rest of the owner's briefs of
// 12 November 2026, end to end against every migration:
//
//   · Karate-Gi option A (training, personalised) and option B (competition
//     format: no name, flag on the left breast only), embroidery charges on
//     their own order line, the approved drawing saved with the order;
//   · country prices from the India price × multiplier → recorded rate →
//     buffer → price step, or a fixed country price never below India's;
//   · publishing refused until delivery and payment are confirmed and a tested
//     method takes the currency; quotes, delivery by weight, DAP and DDP;
//   · an order paid in another currency: the gateway is asked for the frozen
//     figure, a capture must match it, and the books balance in rupees;
//   · coupons stop at a product's minimum price;
//   · reviews only from dispatched orders, averages only from three; questions;
//   · anonymous statistics that drop personal details; the Merchant feed;
//     the Stripe signature and PayPal amounts.
//
// The multipliers, rates and charges below are TEST FIGURES chosen to make the
// arithmetic visible. They are not MMAKF's: those are entered in production.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createOrder, beginPayment, confirmPayment, expectedCharge } from '../src/db/orders';
import { validatePersonalisation } from '../src/lib/shop-personalisation';
import { embroideryCharges, previewSvg, embroideryParts } from '../src/lib/gi-embroidery';
import { saveGiSettings } from '../src/db/shop-merch';
import {
  addSuggestedCountries, saveRegion, recordInrRate, saveCountry, sellingGaps, publishCountry, confirmFeasibility,
  savePaymentMethod, quoteInternational, setCountryPrice, saveShippingProfile, inversePpm, roundUpTo, localPrices,
} from '../src/db/shop-international';
import { upsertCurrency, rateAsOf } from '../src/db/currency';
import { applyFactor, taxOnMinor } from '../src/db/fees';
import { createCoupon } from '../src/db/offers';
import { submitReview, moderateReview, approvedReviews, ratingSummary, voteReview, reviewToken, askQuestion, answerQuestion, answeredQuestions } from '../src/db/shop-reviews';
import { cleanQuery, recordEvents, popularSearches, sourceOf, shopInsights } from '../src/db/shop-analytics';
import { feedProducts, renderFeed } from '../src/db/shop-feed';
import { verifyStripeSignature, stripeForm } from '../src/lib/payments/stripe';
import { captureToPayment } from '../src/lib/payments/paypal';
import { minorToDecimal, decimalToMinor } from '../src/lib/payments/provider';
import { WKF_UNIFORM_RULES } from '../src/lib/wkf-rules';

process.env.DATABASE_URL = 'postgresql://shop-international-test/pglite';
process.env.SESSION_SECRET = 'test-session-secret-for-signed-links';
let db: any;
const as = (role: string, userId: number | null = null) => ({ principal: { userId, label: `Test ${role}`, bindings: [{ role, scopeType: 'national', scopeId: null }] } }) as any;
const office = as('SUPER_ADMIN');
const product = async (sku: string) => (await db.select().from(s.products).where(eq(s.products.sku, sku)))[0];
const variant = async (sku: string) => (await db.select().from(s.productVariants).where(eq(s.productVariants.sku, sku)))[0];
const named = { size: '150 cm', fit: "Women's cut", name: 'Asha Kumari', firstName: 'Asha', surname: 'Kumari', position: 'Left chest', colour: 'Gold', style: 'Block capitals', confirmed: true };

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
});

describe('Karate-Gi: option A and option B, as the WKF rules require', () => {
  it('migration 0086 offers both uniforms, asks first name and surname, and sets no charge', async () => {
    const cfg = (await product('MMAKF-GI')).personalisation;
    expect(cfg.uses).toEqual(['training', 'competition']);
    expect(cfg.askNames).toBe(true);
    expect(cfg.positions).toContain('Other approved placement');
    expect(cfg.charges).toBeUndefined();
    expect(WKF_UNIFORM_RULES.quotes.flag).toMatch(/left breast .* 12cm by 8cm/);
    expect(WKF_UNIFORM_RULES.checkedOn).toBe('2026-11-14');
  });

  it('the competition format takes no name and puts the flag on the left breast only', async () => {
    const cfg = (await product('MMAKF-GI')).personalisation;
    const ctx = { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 };
    expect(() => validatePersonalisation(cfg, { uniforms: [{ use: 'competition', size: '170 cm', fit: "Men's cut", name: 'Rahul' }] }, ctx)).toThrow(/no personal name/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ use: 'competition', size: '170 cm', fit: "Men's cut", flag: { country: 'IN', position: 'Upper back' } }] }, ctx)).toThrow(/Confirm the flag/);
    const ok: any = validatePersonalisation(cfg, { uniforms: [{ use: 'competition', size: '170 cm', fit: "Men's cut", flag: { country: 'IN', position: 'Upper back' }, confirmed: true }] }, ctx);
    // Wherever the browser said, the flag goes on the left breast.
    expect(ok.uniforms[0]).toMatchObject({ use: 'competition', name: '', flag: { country: 'IN', position: 'Left chest' } });
    const svg = previewSvg(ok.uniforms[0]);
    expect(svg).toContain('#FF9933');
    expect(svg).toBe(previewSvg(ok.uniforms[0]));
  });

  it('the training uniform: the buyer’s spelling, one embroidery until a further position is priced, scripts the embroiderer can stitch', async () => {
    const cfg = (await product('MMAKF-GI')).personalisation;
    const ctx = { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 };
    expect(validatePersonalisation(cfg, { uniforms: [named] }, ctx)).toEqual({ kind: 'gi', uniforms: [named] });
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, firstName: '' }] }, ctx)).toThrow(/first name/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, club: { name: 'Patratu Dojo', position: 'Upper back', authorised: true } }] }, ctx)).toThrow(/one embroidery/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, large: true }] }, ctx)).toThrow(/Large lettering is not offered/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, name: 'アシャ', script: 'Japanese' }] }, ctx)).toThrow(/Latin letters only/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, name: 'アシャ' }] }, ctx)).toThrow(/letters/);
  });

  it('charges set by the office go on their own line, the drawing is kept with the order', async () => {
    const gi = await product('MMAKF-GI');
    await saveGiSettings(db, office, gi.id, { name: '250', extraPosition: '150', large: '100', useCompetition: 'on', flags: 'on', scriptJapanese: 'on', federations: 'MMAKF' });
    const cfg = (await product('MMAKF-GI')).personalisation;
    expect(cfg.charges).toEqual({ name: 25000, extraPosition: 15000, large: 10000 });
    const u = { ...named, large: true, club: { name: 'Patratu Dojo', position: 'Upper back', authorised: true } };
    const v: any = validatePersonalisation(cfg, { uniforms: [u] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 });
    const ch = embroideryCharges(cfg, v.uniforms);
    expect(ch.items.map((i) => i.paise)).toEqual([25000, 15000, 10000]);
    expect(ch.totalPaise).toBe(50000);
    expect(embroideryParts(v.uniforms[0]).map((p) => p.kind)).toEqual(['name', 'club']);
    // A Japanese name, once the office says the embroiderer can stitch it.
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...named, name: 'アシャ', script: 'Japanese' }] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 })).not.toThrow();

    const single = await variant('MMAKF-GI-SINGLE');
    const order = await createOrder(db, null, { email: 'gi@example.in', lines: [{ kind: 'product', description: 'x', variantId: single.id, personalisation: { uniforms: [u] } }] as any });
    expect(order.totalPaise).toBe(450000 + 50000);
    const lines = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    const emb = lines.find((l: any) => l.refType === 'embroidery');
    expect(emb).toMatchObject({ unitPricePaise: 50000, quantity: 1, variantId: null });
    expect(lines.find((l: any) => l.variantId === single.id).unitPricePaise).toBe(450000);
    expect(lines.find((l: any) => l.variantId === single.id).personalisation.previews[0]).toContain('ASHA KUMARI');
    // Back to "included", so the rest of the suite prices the Gi as the catalogue does.
    await saveGiSettings(db, office, gi.id, { useCompetition: 'on', flags: 'on', federations: 'MMAKF' });
  });
});

describe('selling abroad', () => {
  let gbRate: any;
  it('country prices: India price × multiplier → rate → buffer → step; never below India', async () => {
    expect(await addSuggestedCountries(db, office)).toBe(24);
    await expect(saveRegion(db, office, 'europe', { min: '1.10', max: '1.90', multiplier: '2.50' })).rejects.toMatchObject({ code: 'out_of_range' });
    await saveRegion(db, office, 'europe', { min: '1.10', max: '1.90', multiplier: '1.50' });
    await upsertCurrency(db, office, { code: 'GBP', name: 'Pound sterling', minorUnit: 2, isActive: true });
    await recordInrRate(db, office, { currency: 'GBP', inrPerUnit: '106.20', source: 'manual_entry' });
    gbRate = await rateAsOf(db, 'INR', 'GBP', new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    expect(gbRate.ratePpm).toBe(9416);
    await saveCountry(db, office, 'GB', {
      fxBufferPercent: '2', incoterm: 'DAP', taxNote: 'UK VAT and any duty are collected by the carrier before delivery.',
      shippingBaseRupees: '2000', shippingPerKgRupees: '800', insurancePercent: '1', carrier: 'Test Carrier', transitDaysMin: '5', transitDaysMax: '9', providers: ['stripe'],
    });
    const gaps = await sellingGaps(db, 'GB');
    expect(gaps.join(' ')).toMatch(/confirmed that delivery/);
    expect(gaps.join(' ')).toMatch(/No tested payment method/);
    await expect(publishCountry(db, office, 'GB')).rejects.toMatchObject({ code: 'not_ready' });

    // ₹4,500 × 1.5 = ₹6,750 → £63.56 at 9416 ppm → +2% = £64.83 → step £1 → £65.00.
    expect(applyFactor(applyFactor(applyFactor(450000, 1_500_000), 9416), 1_020_000)).toBe(6483);
    expect(roundUpTo(6483, 100)).toBe(6500);
  });

  it('publishing needs confirmed delivery and payment and a tested method for the currency', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_example';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_example';
    await expect(savePaymentMethod(db, office, 'stripe', { enabled: 'on', currencies: 'GBP' })).rejects.toMatchObject({ code: 'untested' });
    await savePaymentMethod(db, office, 'stripe', { enabled: 'on', currencies: 'GBP, EUR', testedNote: 'Test card payment of £1.00, pi_test_123' });
    await confirmFeasibility(db, office, 'GB', 'shipping', 'Test Carrier rate card of 14 Nov 2026');
    await confirmFeasibility(db, office, 'GB', 'payment', 'Stripe GBP test payment pi_test_123');
    expect(await sellingGaps(db, 'GB')).toEqual([]);
    await publishCountry(db, office, 'GB');
    const single = await variant('MMAKF-GI-SINGLE');
    const lp = await localPrices(db, 'GB', [{ id: single.id, pricePaise: single.pricePaise }]);
    expect(lp!.prices.get(single.id)!.unitMinor).toBe(6500);
  });

  it('a fixed country price wins, and can never be below the India price', async () => {
    const single = await variant('MMAKF-GI-SINGLE');
    await expect(setCountryPrice(db, office, 'GB', single.id, '10')).rejects.toMatchObject({ code: 'below_base' });
    await setCountryPrice(db, office, 'GB', single.id, '70');
    expect((await localPrices(db, 'GB', [{ id: single.id, pricePaise: single.pricePaise }]))!.prices.get(single.id)!.unitMinor).toBe(7000);
    await setCountryPrice(db, office, 'GB', single.id, '');
  });

  it('delivery by weight, a quote that adds up, and nothing sent without a weight', async () => {
    const gi = await product('MMAKF-GI');
    const single = await variant('MMAKF-GI-SINGLE');
    const line = { description: 'Karate-Gi', qty: 1, inrPaise: 450000, variantId: single.id, productId: gi.id };
    await expect(quoteInternational(db, 'GB', [line])).rejects.toMatchObject({ code: 'no_weight' });
    await saveShippingProfile(db, office, gi.id, { weightKg: '1.2', l: '', w: '', h: '' });
    const q = await quoteInternational(db, 'GB', [line]);
    expect(q.lines[0].unitMinor).toBe(6500);
    // 1.2 kg is three half-kilograms: ₹2,000 + 1.5 × ₹800 + 1% insurance on the goods.
    const goodsBook = applyFactor(6500, inversePpm(gbRate));
    const shipInr = 200000 + 120000 + applyFactor(goodsBook, 10_000);
    expect(q.shippingMinor).toBe(applyFactor(applyFactor(shipInr, 9416), 1_020_000));
    expect(q.taxMinor).toBe(0);
    expect(q.totalMinor).toBe(q.subtotalMinor + q.shippingMinor);
    expect(q.book.totalPaise).toBe(q.book.subtotalPaise + q.book.shippingPaise + q.book.taxPaise);
    // DDP: import taxes collected at checkout, and said so.
    await saveCountry(db, office, 'GB', { fxBufferPercent: '2', incoterm: 'DDP', importTaxPercent: '20', taxNote: 'Includes UK VAT.', shippingBaseRupees: '2000', shippingPerKgRupees: '800', insurancePercent: '1', carrier: 'Test Carrier', transitDaysMin: '5', transitDaysMax: '9', providers: ['stripe'] });
    const d = await quoteInternational(db, 'GB', [line]);
    expect(d.taxMinor).toBe(taxOnMinor(d.subtotalMinor + d.shippingMinor, 2000));
    await saveCountry(db, office, 'GB', { fxBufferPercent: '2', incoterm: 'DAP', taxNote: 'UK VAT and any duty are collected by the carrier before delivery.', shippingBaseRupees: '2000', shippingPerKgRupees: '800', insurancePercent: '1', carrier: 'Test Carrier', transitDaysMin: '5', transitDaysMax: '9', providers: ['stripe'] });
  });

  it('an order paid in pounds: the frozen figure is charged, a capture must match it, the books balance in rupees', async () => {
    const single = await variant('MMAKF-GI-SINGLE');
    const lines = [{ kind: 'product', description: 'x', variantId: single.id, personalisation: { uniforms: [named] } }] as any;
    await expect(createOrder(db, null, { email: 'uk@example.com', lines, country: 'GB', discountCodes: ['WELCOME10'] })).rejects.toMatchObject({ code: 'coupon' });
    await expect(createOrder(db, null, { email: 'fr@example.com', lines, country: 'FR' })).rejects.toMatchObject({ code: 'country_unavailable' });
    const order = await createOrder(db, null, { email: 'uk@example.com', lines, country: 'GB' });
    const p: any = order.presentment;
    expect(p).toMatchObject({ country: 'GB', currency: 'GBP', minorUnit: 2, incoterm: 'DAP' });
    expect(p.lines[0].unitMinor).toBe(6500);
    expect(p.fx.ratePpm).toBe(9416);
    expect(p.disclosure).toMatch(/not included/);
    expect(expectedCharge(order)).toEqual({ amountMinor: p.totalMinor, currency: 'GBP', minorUnit: 2 });
    const stored = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    expect(stored.reduce((a: number, l: any) => a + l.totalPaise, 0) + order.shippingPaise).toBe(order.totalPaise);

    await expect(beginPayment(db, order.id, { provider: 'stripe', providerOrderId: 'cs_test_1', amountPaise: order.totalPaise, idempotencyKey: 'k-inr' })).rejects.toMatchObject({ code: 'amount_mismatch' });
    const pay = await beginPayment(db, order.id, { provider: 'stripe', providerOrderId: 'cs_test_1', amountPaise: p.totalMinor, idempotencyKey: 'k-gbp' });
    expect(pay.currency).toBe('GBP');
    const ctx = { principal: { userId: null, label: 'webhook:stripe', bindings: [] }, authority: 'stripe' } as any;
    await expect(confirmPayment(db, ctx, { providerPaymentId: 'pi_wrong', providerOrderId: 'cs_test_1', amountPaise: p.totalMinor, currency: 'INR', status: 'captured' })).rejects.toMatchObject({ code: 'amount_mismatch' });
    const pay2 = await beginPayment(db, order.id, { provider: 'stripe', providerOrderId: 'cs_test_2', amountPaise: p.totalMinor, idempotencyKey: 'k-gbp-2' });
    await confirmPayment(db, ctx, { providerPaymentId: 'pi_test_ok', providerOrderId: 'cs_test_2', amountPaise: p.totalMinor, currency: 'GBP', status: 'captured' });
    expect((await db.select().from(s.orders).where(eq(s.orders.id, order.id)))[0].status).toBe('paid');
    expect((await db.select().from(s.payments).where(eq(s.payments.id, pay2.id)))[0].status).toBe('captured');
    const ledger = await db.select().from(s.ledgerEntries).where(eq(s.ledgerEntries.orderId, order.id));
    const credit = ledger.filter((e: any) => e.direction === 'credit').reduce((a: number, e: any) => a + e.amountPaise, 0);
    const debit = ledger.filter((e: any) => e.direction === 'debit').reduce((a: number, e: any) => a + e.amountPaise, 0);
    expect(credit).toBe(debit);
    expect(ledger.some((e: any) => e.account === 'income.shipping')).toBe(true);
    const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.orderId, order.id));
    expect(inv.snapshot.presentment.totalMinor).toBe(p.totalMinor);
  });
});

describe('coupons stop at the minimum price', () => {
  it('a coupon larger than the margin above the minimum is cut to it', async () => {
    const kit = await product('MMAKF-KIT-PRACTICE');
    await db.update(s.products).set({ minPricePaise: 7_000_000 }).where(eq(s.products.id, kit.id));
    await createCoupon(db, office, { code: 'BIGOFF', amountRupees: '20000', scope: 'shop' });
    const v = await variant('MMAKF-KIT-PRACTICE-STD');
    const p: any = (await product('MMAKF-KIT-PRACTICE')).personalisation;
    const sizes = Object.fromEntries(p.items.map((it: any) => [it.key, it.options[it.options.length - 1]]));
    const pers = { kind: 'sizes', gender: 'Male', ageGroup: p.ageGroups?.[0], sizes, idName: undefined, heightCm: 175, weightKg: 70, measurements: {} };
    const order = await createOrder(db, null, { email: 'floor@example.in', lines: [{ kind: 'product', description: 'x', variantId: v.id, personalisation: pers }] as any, discountCodes: ['BIGOFF'] });
    // ₹75,000 with a ₹70,000 minimum: at most ₹5,000 off, not ₹20,000.
    expect(order.discountPaise).toBe(500_000);
    expect(order.totalPaise).toBe(7_000_000);
  });
});

describe('reviews from buyers, and questions', () => {
  it('only a dispatched order can be reviewed, once; an average only from three', async () => {
    const single = await variant('MMAKF-GI-SINGLE');
    const gi = await product('MMAKF-GI');
    const orders: any[] = [];
    for (let i = 0; i < 3; i++) {
      const o = await createOrder(db, null, { email: `r${i}@example.in`, lines: [{ kind: 'product', description: 'x', variantId: single.id, personalisation: { uniforms: [{ size: '150 cm', fit: "Men's cut", name: '' }] } }] as any });
      orders.push(o);
    }
    const t = (o: any) => reviewToken(o.orderNo, gi.id);
    await expect(submitReview(db, { orderNo: orders[0].orderNo, productId: gi.id, token: t(orders[0]), rating: 5, title: 'Good', body: 'Well made and fits as the size guide says.', displayName: 'Ravi' })).rejects.toMatchObject({ code: 'not_paid' });
    for (const o of orders) await db.update(s.orders).set({ status: 'paid', fulfilment: 'dispatched' }).where(eq(s.orders.id, o.id));
    await expect(submitReview(db, { orderNo: orders[0].orderNo, productId: gi.id, token: 'forged-token-xxxxxxxxxxx', rating: 5, title: '', body: 'Well made and fits as the size guide says.', displayName: 'Ravi' })).rejects.toMatchObject({ code: 'not_yours' });
    const ids: number[] = [];
    for (const [i, o] of orders.entries()) {
      const r = await submitReview(db, { orderNo: o.orderNo, productId: gi.id, token: t(o), rating: [5, 4, 4][i], title: '', body: 'Well made and fits as the size guide says.', displayName: `Buyer ${i}` });
      ids.push(r.id);
    }
    await expect(submitReview(db, { orderNo: orders[0].orderNo, productId: gi.id, token: t(orders[0]), rating: 1, title: '', body: 'A second review of the same thing.', displayName: 'Ravi' })).rejects.toMatchObject({ code: 'duplicate' });
    expect(await approvedReviews(db, gi.id)).toEqual([]);
    await moderateReview(db, office, ids[0], { decision: 'approve' });
    await moderateReview(db, office, ids[1], { decision: 'approve' });
    expect((await ratingSummary(db, [gi.id])).get(gi.id)).toEqual({ count: 2, average: null });
    await moderateReview(db, office, ids[2], { decision: 'approve', response: 'Thank you.' });
    expect((await ratingSummary(db, [gi.id])).get(gi.id)).toEqual({ count: 3, average: 4.3 });
    for (let i = 0; i < 3; i++) await voteReview(db, ids[2], 'report');
    expect((await approvedReviews(db, gi.id)).map((r) => r.id)).not.toContain(ids[2]);
  });

  it('a question is shown only with its answer; the asker’s address is not kept', async () => {
    const gi = await product('MMAKF-GI');
    const q = await askQuestion(db, { productId: gi.id, question: 'Is the trouser drawstring or elastic?', name: 'Meera' });
    expect(await answeredQuestions(db, gi.id)).toEqual([]);
    await answerQuestion(db, office, q.id, { answer: 'Drawstring, as listed in the specifications.' });
    expect((await answeredQuestions(db, gi.id)).map((x: any) => x.answer)).toEqual(['Drawstring, as listed in the specifications.']);
  });
});

describe('statistics without tracking, and the product feed', () => {
  it('drops personal details from search words, and shows no "popular" search below five', async () => {
    expect(cleanQuery('Karate MOUTH guard ')).toBe('karate mouth guard');
    expect(cleanQuery('asha@example.com')).toBeNull();
    expect(cleanQuery('call 9876543210')).toBeNull();
    expect(sourceOf('https://www.google.com/search?q=x', null)).toBe('search');
    expect(sourceOf('https://www.mmakf.in/shop', null)).toBe('internal');
    expect(await recordEvents(db, [{ event: 'hack' }, { event: 'search', query: 'gloves' }], { country: 'IN', source: 'direct' })).toBe(1);
    expect(await popularSearches(db)).toEqual([]);
    for (let i = 0; i < 4; i++) await recordEvents(db, [{ event: 'search', query: 'gloves' }], { country: 'IN', source: 'direct' });
    expect(await popularSearches(db)).toEqual(['gloves']);
    const [row] = await db.select().from(s.shopEvents).limit(1);
    expect(Object.keys(row).sort()).toEqual(['country', 'createdAt', 'event', 'id', 'landing', 'productId', 'query', 'source', 'value']);
  });

  it('the feed lists no product whose only pictures are representative', async () => {
    expect((await feedProducts(db)).map((f) => f.groupId)).not.toContain('MMAKF-GI');
    const gi = await product('MMAKF-GI');
    await db.update(s.products).set({ gallery: [...gi.gallery, { url: '/media/shop/karate-gi.webp', alt: 'The MMAKF Karate-Gi, front' }] }).where(eq(s.products.id, gi.id));
    const feed = await feedProducts(db);
    expect(feed.find((f) => f.id === 'MMAKF-GI-SINGLE')).toMatchObject({ price: '4500.00 INR', image: 'https://www.mmakf.in/media/shop/karate-gi.webp' });
    expect(renderFeed(feed)).toContain('<g:id>MMAKF-GI-SINGLE</g:id>');
    await db.update(s.products).set({ gallery: gi.gallery }).where(eq(s.products.id, gi.id));
  });
});

describe('the gateways abroad', () => {
  it('Stripe: a signature over the exact body, within five minutes', () => {
    const body = '{"id":"evt_1","type":"checkout.session.completed"}';
    const t = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'whsec_x').update(`${t}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_x')).toBe(true);
    expect(verifyStripeSignature(body + ' ', `t=${t},v1=${sig}`, 'whsec_x')).toBe(false);
    expect(verifyStripeSignature(body, `t=${t - 600},v1=${sig}`, 'whsec_x', t)).toBe(false);
    expect(stripeForm({ line_items: [{ price_data: { currency: 'gbp', unit_amount: 6500 } }] }).join('&')).toBe('line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=gbp&line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=6500');
  });

  it('PayPal: amounts read as digits, never as floats; yen has no decimals', () => {
    expect(minorToDecimal(6500, 2)).toBe('65.00');
    expect(minorToDecimal(5, 2)).toBe('0.05');
    expect(minorToDecimal(1200, 0)).toBe('1200');
    expect(decimalToMinor('65.00', 2)).toBe(6500);
    expect(decimalToMinor('65.001', 2)).toBeNaN();
    expect(captureToPayment({ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'GBP', value: '96.40' } }, 'ORD1', 2)).toMatchObject({ amountPaise: 9640, currency: 'GBP', status: 'captured', providerOrderId: 'ORD1' });
    expect(captureToPayment({ id: 'CAP2', status: 'COMPLETED', amount: { currency_code: 'JPY', value: '12000' } }, 'ORD2', 2).amountPaise).toBe(12000);
  });
});

describe('the shop report at /admin/shop-insights', () => {
  // It failed for everybody and said only "could not be read just now": three of
  // its queries named the orders table in full after giving it a short name.
  it('reads sales by country, repeat buyers and delivery from paid shop orders', async () => {
    const staff: any = { userId: null, label: 'shop desk', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' }] };
    const at = (rows: any[], key: string, v: string, n: string) => Number(rows.find((r) => r[key] === v)?.[n] ?? 0);
    const before = await shopInsights(db, staff, 30);
    let seq = 0;
    const paid = async (email: string, paise: number, extra: any = {}, kind: any = 'product') => {
      const [o] = await db.insert(s.orders).values({ orderNo: `T-INSIGHT-${++seq}`, email, status: 'paid', paidAt: new Date(), totalPaise: paise, subtotalPaise: paise, ...extra }).returning();
      await db.insert(s.orderLines).values({ orderId: o.id, kind, description: 'test line', unitPricePaise: paise, totalPaise: paise });
    };
    await paid('asha@example.test', 120_000, { fulfilment: 'pending' });
    await paid('Asha@example.test', 80_000, { fulfilment: 'pending' });
    await paid('kenji@example.test', 500_000, { fulfilment: 'pending', presentment: { country: 'JP', currency: 'JPY' } });
    await paid('fee-only@example.test', 900_000, {}, 'membership');
    const now = await shopInsights(db, staff, 30);
    expect(at(now.revenueByCountry, 'country', 'IN', 'paise') - at(before.revenueByCountry, 'country', 'IN', 'paise')).toBe(200_000);
    expect(at(now.revenueByCountry, 'country', 'JP', 'orders') - at(before.revenueByCountry, 'country', 'JP', 'orders')).toBe(1);
    expect(now.repeatCustomers - before.repeatCustomers).toBe(1);
    expect(at(now.delivery, 'stage', 'pending', 'n') - at(before.delivery, 'stage', 'pending', 'n')).toBe(3);
  });
});
