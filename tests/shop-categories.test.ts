// The four-category shop (owner's briefs of 11 November 2026): exact prices,
// exact package contents, gender-aware personalisation checked by the server,
// free delivery in India, made-to-order fulfilment, and no online order until
// a buyer can see a photograph, the contents and the dispatch time.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createOrder } from '../src/db/orders';
import { saveFederationVariant } from '../src/db/federation-shop';
import { saveShopDetails, parseBom, bomText } from '../src/db/shop-admin';
import { categoryProducts, categorySummaries, shopProduct, shopCategoryRoutes } from '../src/db/shop-categories';
import { validatePersonalisation, orderReadiness, personalisationSummary, SHOP_CATEGORIES } from '../src/lib/shop-personalisation';
import { ROLES, canAnywhere, type Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://shop-categories-test/pglite';
let db: any;
// Every role that may edit the shop may also publish it in full; a staff grade
// below 6 (src/lib/staff-ladder.ts) is what leaves someone able to edit but not
// publish, so the search tries each role at full authority and then at grade 5.
const withRole = (want: { write: boolean; publish: boolean }): Principal => {
  for (const grade of [null, 5]) for (const role of ROLES) {
    const p = { userId: null, label: `Test ${role}`, bindings: [{ role, scopeType: 'national', scopeId: null, grade }] } as any;
    if (canAnywhere(p, 'shop:write') === want.write && canAnywhere(p, 'shop:publish') === want.publish) return p;
  }
  throw new Error('no such role');
};
const product = async (sku: string) => (await db.select().from(s.products).where(eq(s.products.sku, sku)))[0];
const variant = async (sku: string) => (await db.select().from(s.productVariants).where(eq(s.productVariants.sku, sku)))[0];

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
});

describe('the catalogue as the brief sets it', () => {
  it('four categories, seven priced configurations, at exactly the brief’s prices', async () => {
    expect(SHOP_CATEGORIES.map((c) => c.key)).toEqual(['karate-gi', 'practice-kit', 'wkf-athlete-kits', 'referee-judge-kits']);
    const prices: Record<string, number> = {
      'MMAKF-GI-SINGLE': 450000, 'MMAKF-GI-DOUBLE': 800000, 'MMAKF-KIT-PRACTICE-STD': 7500000,
      'MMAKF-KIT-WKF-KATA-STD': 49999900, 'MMAKF-KIT-WKF-KUMITE-STD': 49999900,
      'MMAKF-OFFICIAL-NATIONAL-STD': 4999900, 'MMAKF-OFFICIAL-INTERNATIONAL-STD': 17500000,
    };
    for (const [sku, paise] of Object.entries(prices)) expect((await variant(sku))?.pricePaise, sku).toBe(paise);
    const summaries = await categorySummaries(db);
    expect(summaries.map((c) => [c.key, c.count, c.fromPaise])).toEqual([
      ['karate-gi', 1, 450000], ['practice-kit', 1, 7500000], ['wkf-athlete-kits', 2, 49999900], ['referee-judge-kits', 2, 4999900],
    ]);
    // No tax is added on top until the accountant sets it: ₹75,000 is ₹75,000.
    expect((await product('MMAKF-KIT-PRACTICE')).taxRateBps).toBeNull();
  });

  it('carries the itemised contents exactly, kumite mouthguard highlighted, no gym equipment', async () => {
    const counts = { 'MMAKF-KIT-PRACTICE': 36, 'MMAKF-KIT-WKF-KATA': 27, 'MMAKF-KIT-WKF-KUMITE': 37, 'MMAKF-OFFICIAL-NATIONAL': 18, 'MMAKF-OFFICIAL-INTERNATIONAL': 24 };
    for (const [sku, n] of Object.entries(counts)) expect((await product(sku)).bom, sku).toHaveLength(n);
    const practice = (await product('MMAKF-KIT-PRACTICE')).bom;
    expect(practice).toContainEqual({ section: 'A. Personal Karate Equipment', item: 'Hand wraps', qty: '2 pairs' });
    expect(practice).toContainEqual({ section: 'B. Kata, Kihon and Basic Practice Equipment', item: 'Training cones', qty: '10' });
    expect(JSON.stringify(practice)).not.toMatch(/dumbbell|kettlebell|weight plate/i);
    const kumite = (await product('MMAKF-KIT-WKF-KUMITE')).bom;
    expect(kumite.find((b: any) => b.item === 'Mouthguard')).toMatchObject({ qty: '1', highlight: true, use: 'competition' });
    expect(kumite.find((b: any) => b.item === 'Premium WKF-approved Kumite-Gi')).toMatchObject({ qty: '2 sets', wkf: 'to-verify' });
    expect((await variant('MMAKF-KIT-WKF-KUMITE-STD')).label).toMatch(/mouthguard/i);
    const kata = (await product('MMAKF-KIT-WKF-KATA')).bom;
    expect(kata.some((b: any) => /glove|shin|mouthguard/i.test(b.item))).toBe(false);
    const intl = (await product('MMAKF-OFFICIAL-INTERNATIONAL')).bom;
    expect(intl).toContainEqual({ section: 'Kit contents', item: 'Authorised national insignia', qty: 'As applicable' });
    expect((await product('MMAKF-OFFICIAL-NATIONAL')).bom).toContainEqual({ section: 'Kit contents', item: 'Dark formal socks', qty: '2 pairs' });
  });

  it('says plainly that a kit is not accreditation, and does not claim WKF approval it has not checked', async () => {
    for (const sku of ['MMAKF-OFFICIAL-NATIONAL', 'MMAKF-OFFICIAL-INTERNATIONAL']) expect(JSON.stringify((await product(sku)).notices)).toMatch(/does not grant .*accreditation/);
    for (const sku of ['MMAKF-KIT-WKF-KATA', 'MMAKF-KIT-WKF-KUMITE']) {
      const p = await product(sku);
      expect(p.wkfApproval).toEqual({ status: 'unverified' });
      expect(JSON.stringify(p.notices)).toMatch(/Not every item in the kit is, or needs to be, WKF-approved/);
    }
  });
});

describe('personalisation, checked by the server', () => {
  it('Karate-Gi: a cut and size per uniform, embroidery only when a name is given, a double set in one size', async () => {
    const cfg = (await product('MMAKF-GI')).personalisation;
    const one = { size: '150 cm', fit: "Women's cut", name: 'Asha Kumari', position: 'Left chest', colour: 'Gold', style: 'Script' };
    expect(validatePersonalisation(cfg, { uniforms: [one] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 })).toEqual({ kind: 'gi', uniforms: [one] });
    expect(validatePersonalisation(cfg, { uniforms: [{ size: '120 cm', fit: "Children's cut", name: '' }] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 }))
      .toEqual({ kind: 'gi', uniforms: [{ size: '120 cm', fit: "Children's cut", name: '', position: '', colour: '', style: '' }] });
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...one, fit: '' }] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 })).toThrow(/cut/);
    expect(() => validatePersonalisation(cfg, { uniforms: [{ ...one, name: '<script>' }] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 1 })).toThrow(/letters/);
    expect(() => validatePersonalisation(cfg, { uniforms: [one, { ...one, size: '160 cm' }] }, { variantSku: 'MMAKF-GI-DOUBLE', quantity: 1 })).toThrow(/same size/);
    expect(() => validatePersonalisation(cfg, { uniforms: [one] }, { variantSku: 'MMAKF-GI-DOUBLE', quantity: 1 })).toThrow(/both uniforms/);
    expect(() => validatePersonalisation(cfg, { uniforms: [one] }, { variantSku: 'MMAKF-GI-SINGLE', quantity: 3 })).toThrow(/one at a time/);
  });

  it('kits ask whether the athlete is female or male; officials choose tailoring; international officials give country, federation, rules and insignia', async () => {
    const kit = (await product('MMAKF-KIT-WKF-KUMITE')).personalisation;
    expect(() => validatePersonalisation(kit, { sizes: { gi: '160 cm' }, heightCm: 160, weightKg: 55 }, { variantSku: 'X', quantity: 1 })).toThrow(/female or a male/);
    const k = validatePersonalisation(kit, { sizes: { gi: '160 cm' }, gender: 'Female', heightCm: 160, weightKg: 55 }, { variantSku: 'X', quantity: 1 });
    expect(personalisationSummary(k as any)).toBe('Female athlete, gi 160 cm, 160 cm, 55 kg');
    const intl = (await product('MMAKF-OFFICIAL-INTERNATIONAL')).personalisation;
    const meas = { height: 170, chest: 96, waist: 82, hips: 98, sleeve: 62, inseam: 78, neck: 39, shoe: 8 };
    const base = { designation: 'Referee', tailoring: "Women's tailoring", country: 'Kenya', federation: 'Kenya Karate Federation', dressRules: 'Standard WKF', insignia: 'none', measurements: meas };
    expect(validatePersonalisation(intl, base, { variantSku: 'X', quantity: 1 })).toMatchObject({ tailoring: "Women's tailoring", country: 'Kenya', insignia: 'none' });
    expect(() => validatePersonalisation(intl, { ...base, insignia: '' }, { variantSku: 'X', quantity: 1 })).toThrow(/insignia/);
    expect(() => validatePersonalisation(intl, { ...base, measurements: { ...meas, chest: 400 } }, { variantSku: 'X', quantity: 1 })).toThrow(/chest/i);
  });
});

describe('ordering', () => {
  it('nothing is orderable until it has a photograph and a dispatch time', async () => {
    const v = await variant('MMAKF-KIT-PRACTICE-STD');
    const line = { kind: 'product' as const, description: 'x', variantId: v.id, personalisation: { sizes: { gi: '170 cm' }, gender: 'Male', heightCm: 172, weightKg: 70 } };
    await expect(createOrder(db, null, { email: 'buyer@example.in', lines: [line] })).rejects.toMatchObject({ code: 'not_ready' });
    expect(orderReadiness(await product('MMAKF-KIT-PRACTICE')).missing).toEqual(['a product photograph', 'the dispatch time']);
    const p = (await categoryProducts(db, 'practice-kit'))[0];
    expect(p.ready).toBe(false);
    expect(Object.keys(p)).not.toContain('costPaise');
  });

  it('once ready: ₹75,000 exactly, free delivery, personalisation kept, no shelf stock touched', async () => {
    const office = { principal: withRole({ write: true, publish: true }) };
    const p = await product('MMAKF-KIT-PRACTICE');
    await saveShopDetails(db, office, p.id, { shopCategory: 'practice-kit', slug: 'complete-practice-kit', fulfilment: 'made_to_order', leadTimeDays: '21', gallery: 'https://store.example.public.blob.vercel-storage.com/kit.jpg | The complete practice kit laid out', bom: bomText(p.bom), personalisation: JSON.stringify(p.personalisation) });
    expect((await shopProduct(db, 'practice-kit', 'complete-practice-kit'))?.ready).toBe(true);
    const v = await variant('MMAKF-KIT-PRACTICE-STD');
    const order = await createOrder(db, null, { email: 'buyer@example.in', lines: [{ kind: 'product', description: 'x', variantId: v.id, personalisation: { sizes: { gi: '170 cm' }, gender: 'Male', heightCm: 172, weightKg: 70 } }] as any });
    expect(order.totalPaise).toBe(7500000);
    expect(order.shippingPaise).toBe(0);
    const [ol] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    expect(ol.personalisation).toMatchObject({ kind: 'sizes', gender: 'Male', sizes: { gi: '170 cm' } });
    expect(ol.description).toMatch(/Male athlete/);
    expect((await variant('MMAKF-KIT-PRACTICE-STD')).reservedQty).toBe(0);
    await expect(createOrder(db, null, { email: 'buyer@example.in', lines: [{ kind: 'product', description: 'x', variantId: v.id }] as any })).rejects.toMatchObject({ code: 'personalisation' });
  });

  it('a double gi set in two sizes is refused by the server whatever the browser sent', async () => {
    const office = { principal: withRole({ write: true, publish: true }) };
    const p = await product('MMAKF-GI');
    await saveShopDetails(db, office, p.id, { shopCategory: 'karate-gi', slug: 'karate-gi', fulfilment: 'made_to_order', leadTimeDays: '14', gallery: 'https://store.example.public.blob.vercel-storage.com/gi.jpg', bom: '', personalisation: JSON.stringify(p.personalisation) });
    const dbl = await variant('MMAKF-GI-DOUBLE');
    const u = { size: '150 cm', fit: "Men's cut", name: '' };
    await expect(createOrder(db, null, { email: 'b@example.in', lines: [{ kind: 'product', description: 'x', variantId: dbl.id, personalisation: { uniforms: [u, { ...u, size: '170 cm' }] } }] as any })).rejects.toMatchObject({ code: 'personalisation' });
    const ok = await createOrder(db, null, { email: 'b@example.in', lines: [{ kind: 'product', description: 'x', variantId: dbl.id, personalisation: { uniforms: [u, u] } }] as any });
    expect(ok.totalPaise).toBe(800000);
  });
});

describe('the office’s controls', () => {
  it('changing a kit’s contents needs the publishing role; the minimum price is a floor', async () => {
    const writer = { principal: withRole({ write: true, publish: false }) };
    const p = await product('MMAKF-OFFICIAL-NATIONAL');
    const changed = bomText(p.bom).replace('Dark formal socks | 2 pairs', 'Dark formal socks | 1 pair');
    await expect(saveShopDetails(db, writer, p.id, { shopCategory: 'referee-judge-kits', slug: 'national-referee-judge-kit', fulfilment: 'made_to_order', bom: changed, personalisation: JSON.stringify(p.personalisation) })).rejects.toMatchObject({ name: 'ForbiddenError' });
    expect((await product('MMAKF-OFFICIAL-NATIONAL')).bom).toContainEqual({ section: 'Kit contents', item: 'Dark formal socks', qty: '2 pairs' });
    // Saving without touching the contents is allowed and leaves them as they were.
    await saveShopDetails(db, writer, p.id, { shopCategory: 'referee-judge-kits', slug: 'national-referee-judge-kit', fulfilment: 'made_to_order', bom: bomText(p.bom), personalisation: JSON.stringify(p.personalisation), minPriceRupees: '45000' });
    const v = await variant('MMAKF-OFFICIAL-NATIONAL-STD');
    const publisher = { principal: withRole({ write: true, publish: true }) };
    await expect(saveFederationVariant(db, publisher, { variantId: v.id, productId: p.id, sku: v.sku, label: v.label, pricePaise: 4000000, comparePricePaise: '', stockQty: 0, status: 'active' })).rejects.toMatchObject({ code: 'below_minimum' });
    expect(parseBom('Kit contents | Mouthguard | 1 | competition, highlight')).toEqual([{ section: 'Kit contents', item: 'Mouthguard', qty: '1', use: 'competition', highlight: true }]);
  });
});

describe('pages and search', () => {
  const read = (f: string) => readFileSync(f, 'utf8');
  it('category and product pages exist, say free delivery, mark products made to order, and are in the sitemap', async () => {
    const page = read('src/pages/shop/[category]/[slug].astro');
    expect(page).toContain('Free delivery anywhere in India.');
    expect(page).toContain("'https://schema.org/MadeToOrder'");
    expect(page).toContain('customs duties or taxes payable on arrival, are quoted to you before you pay');
    expect(read('src/pages/shop.astro')).toContain('isNull(s.products.shopCategory)');
    expect(read('src/pages/checkout.astro')).toContain('Free delivery anywhere in India: no delivery charge is added to the total.');
    const routes = await shopCategoryRoutes(db);
    expect(routes).toEqual(expect.arrayContaining(['/shop/karate-gi', '/shop/practice-kit', '/shop/wkf-athlete-kits', '/shop/referee-judge-kits', '/shop/wkf-athlete-kits/wkf-kumite-kit']));
    expect(read('src/pages/sitemap.xml.ts')).toContain("if (routes.includes('/shop/[category]')) paths.push(...(await shopRoutes()));");
  });
});
