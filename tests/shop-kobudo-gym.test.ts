// Owner, 29 November 2026: "add more clothes and accessories like full loose
// clothes for self defence, put any open source picture, put appropriate price
// as others have similarly; all kobudo equipment like tonfa and whole set of
// equipment so weapon training, agility training set, strength and
// conditioning set, whole gym equipment etc all such" (drizzle/0126).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { categorySummaries, categoryProducts, shopProduct } from '../src/db/shop-categories';
import { SHOP_CATEGORIES, illustrationFor, validatePersonalisation } from '../src/lib/shop-personalisation';
import { configurations, relatedTo, normaliseQuery, thumbUrl } from '../src/lib/shop-front';
import { recommendFor } from '../src/lib/class-essentials';

let db: any;
const PRICES: Record<string, number> = {
  'MMAKF-WEAR-SELF-DEFENCE-STD': 399900, 'MMAKF-ACC-PROTECT-SD-STD': 599900, 'MMAKF-ACC-TRAINING-STD': 349900,
  'MMAKF-KOBUDO-SET-STD': 2199900, 'MMAKF-KOBUDO-TONFA-STD': 399900, 'MMAKF-KOBUDO-BO-STD': 349900, 'MMAKF-KOBUDO-SAI-STD': 599900,
  'MMAKF-KOBUDO-NUNCHAKU-STD': 199900, 'MMAKF-KOBUDO-KAMA-STD': 449900, 'MMAKF-KOBUDO-FOAM-SET-STD': 499900,
  'MMAKF-EQ-AGILITY-STD': 799900, 'MMAKF-EQ-STRENGTH-STD': 2999900, 'MMAKF-EQ-STRIKING-STD': 1999900,
  'MMAKF-EQ-HOME-GYM-STD': 14999900, 'MMAKF-EQ-DOJO-GYM-PACKAGE-STD': 49999900,
};

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
}, 240_000);

describe('three more collections in the shop', () => {
  it('clothing, kobudo and gym equipment follow the four of the brief, each priced and orderable', async () => {
    expect(SHOP_CATEGORIES.map((c) => [c.key, c.no])).toEqual([
      ['karate-gi', '01'], ['practice-kit', '02'], ['wkf-athlete-kits', '03'], ['referee-judge-kits', '04'],
      ['clothing', '05'], ['kobudo', '06'], ['training-equipment', '07'],
    ]);
    for (const [sku, paise] of Object.entries(PRICES)) {
      const [v] = await db.select().from(s.productVariants).where(eq(s.productVariants.sku, sku));
      expect(v?.pricePaise, sku).toBe(paise);
    }
    const summaries = await categorySummaries(db);
    expect(summaries.slice(4).map((c) => [c.key, c.count, c.fromPaise])).toEqual([
      ['clothing', 3, 349900], ['kobudo', 7, 199900], ['training-equipment', 5, 799900],
    ]);
    for (const key of ['clothing', 'kobudo', 'training-equipment'] as const) {
      for (const p of await categoryProducts(db, key)) {
        // Contents, a dispatch time and a price: online ordering is open for each.
        expect(p.ready, p.sku).toBe(true);
        expect(p.bom.length, p.sku).toBeGreaterThan(0);
        expect(p.leadTimeDays, p.sku).toBeGreaterThan(0);
        expect(p.variants, p.sku).toHaveLength(1);
      }
    }
  });

  it('the whole kobudo set and the whole dojo gym are there, item by item', async () => {
    const set = await shopProduct(db, 'kobudo', 'complete-kobudo-set');
    expect(set!.bom.map((b) => b.item)).toEqual([
      'Bo, hardwood, 6 ft (182 cm)', 'Jo, hardwood, 4 ft (128 cm)', 'Tonfa, hardwood', 'Sai, steel', 'Nunchaku, hardwood, cord-linked', 'Kama, training, wooden blades', 'Padded weapons bag',
    ]);
    const gym = await shopProduct(db, 'training-equipment', 'dojo-gym-package');
    expect(gym!.bom.some((b) => /Power rack/.test(b.item))).toBe(true);
    expect(gym!.bom.some((b) => b.item === 'Agility training set')).toBe(true);
    const strength = await shopProduct(db, 'training-equipment', 'strength-conditioning-set');
    expect(strength!.bom.some((b) => /Kettlebell/.test(b.item))).toBe(true);
    // The practice kit itself still holds karate equipment only.
    const [practice] = await db.select().from(s.products).where(eq(s.products.sku, 'MMAKF-KIT-PRACTICE'));
    expect(JSON.stringify(practice.bom)).not.toMatch(/dumbbell|kettlebell/i);
  });

  it('loose self-defence wear is sized by cut and size, protection by sex', async () => {
    const wear = await shopProduct(db, 'clothing', 'self-defence-training-wear');
    expect(validatePersonalisation(wear!.personalisation, { kind: 'sizes', sizes: { cut: "Women's cut", size: 'M' } }, { variantSku: 'MMAKF-WEAR-SELF-DEFENCE-STD', quantity: 1 }))
      .toMatchObject({ kind: 'sizes', sizes: { cut: "Women's cut", size: 'M' } });
    expect(() => validatePersonalisation(wear!.personalisation, { kind: 'sizes', sizes: { cut: "Women's cut", size: '5XL' } }, { variantSku: 'x', quantity: 1 })).toThrow();
    const protect = await shopProduct(db, 'clothing', 'self-defence-protective-set');
    expect(() => validatePersonalisation(protect!.personalisation, { kind: 'sizes', sizes: { size: 'M' } }, { variantSku: 'x', quantity: 1 })).toThrow(/female or a male/);
  });
});

describe('the pictures', () => {
  it('each is an openly licensed photograph, representative, credited where its licence asks, on disk with its phone copy', async () => {
    const all = [...await categoryProducts(db, 'clothing'), ...await categoryProducts(db, 'kobudo'), ...await categoryProducts(db, 'training-equipment')];
    const photos = all.flatMap((p) => p.photos);
    expect(photos.length).toBeGreaterThanOrEqual(12);
    for (const ph of photos) {
      expect(ph.representative, ph.url).toBe(true);
      expect(existsSync(`public${ph.url}`), ph.url).toBe(true);
      expect(existsSync(`public${thumbUrl(ph.url)}`), thumbUrl(ph.url)).toBe(true);
      if (ph.credit) {
        expect(ph.credit, ph.url).toMatch(/^Photo: .+, CC BY(-SA)? \d\.\d$/);
        expect(ph.source, ph.url).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      }
    }
    // The CC BY and CC BY-SA photographs all carry their credit; the public-domain and CC0 ones need none.
    expect(photos.filter((ph) => ph.credit).map((ph) => ph.url.replace('/media/shop/', ''))).toEqual(expect.arrayContaining([
      'kobudo-tonfa.webp', 'kobudo-bo.webp', 'kobudo-sai.webp', 'striking-set.webp', 'dumbbells-rack.webp', 'medicine-ball.webp', 'strength-band.webp', 'weight-bench.webp', 'dojo-gym.webp',
    ]));
    for (const free of ['kobudo-nunchaku.webp', 'kobudo-kama.webp', 'training-trousers.webp']) {
      expect(photos.filter((ph) => ph.url.endsWith(free)).every((ph) => !ph.credit), free).toBe(true);
    }
    // The product page prints the credit, linked to the file it came from.
    const page = readFileSync('src/pages/shop/[category]/[slug].astro', 'utf8');
    expect(page).toContain('{ph.credit && <span class="pd-credit">{ph.source ? <a href={ph.source} target="_blank" rel="noopener">{ph.credit}</a> : ph.credit}</span>}');
  });

  it('a product with no fitting photograph gets a drawing of its own kind, never another product’s photograph', async () => {
    expect(illustrationFor('training-equipment', 'MMAKF-EQ-AGILITY')).toBe('agility');
    expect(illustrationFor('clothing', 'MMAKF-ACC-TRAINING')).toBe('gear');
    expect(illustrationFor('clothing', 'MMAKF-ACC-PROTECT-SD')).toBe('kumite');
    expect(illustrationFor('kobudo', 'MMAKF-KOBUDO-BO')).toBe('kobudo');
    const svg = readFileSync('src/components/ShopIllustration.astro', 'utf8');
    for (const k of ['gear', 'kobudo', 'agility']) expect(svg).toContain(`{kind === '${k}' && (`);
    expect((await shopProduct(db, 'training-equipment', 'agility-training-set'))!.photos).toEqual([]);
  });
});

describe('finding them', () => {
  it('search knows the words buyers use, the shop front filters them, and each item points to the whole set', async () => {
    expect(normaliseQuery('nunchucks')).toEqual(['nunchaku']);
    expect(normaliseQuery('dumbells')).toEqual(['dumbbells']);
    expect(normaliseQuery('self defence clothes')).toEqual(['self', 'defence', 'wear']);
    const all = [...await categoryProducts(db, 'kobudo'), ...await categoryProducts(db, 'training-equipment')];
    const tonfa = all.find((p) => p.slug === 'tonfa')!;
    expect(relatedTo(tonfa as any, all as any)[0]).toMatchObject({ why: 'Every kobudo weapon in one set' });
    expect(relatedTo(tonfa as any, all as any)[0].product.slug).toBe('complete-kobudo-set');
    expect(configurations(all as any).map((c) => c.categoryTitle)).toContain('Kobudo Weapons');
    const shop = readFileSync('src/pages/shop.astro', 'utf8');
    expect(shop).toContain("case 'kobudo': return c.category === 'kobudo';");
    expect(shop).toContain("{ label: 'Gym equipment', href: '/shop/training-equipment' }");
  });

  it('a self-defence class is pointed to the loose training wear', async () => {
    const wear = await categoryProducts(db, 'clothing');
    const [first] = recommendFor('self-defence', wear as any);
    expect(first.product).toMatchObject({ href: '/shop/clothing/self-defence-training-wear' });
  });
});
