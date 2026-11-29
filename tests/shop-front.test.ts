// The federation shop front (owner's correction of 12 November 2026): the seven
// purchasable configurations first, a search that knows buyers' words, honest
// suggestions, an item-by-item comparison, and no empty marketplace on top.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { allShopProducts } from '../src/db/shop-categories';
import { configurations, searchDocs, searchConfigurations, relatedTo, compareContents, normaliseQuery, keyItems, thumbUrl } from '../src/lib/shop-front';

process.env.DATABASE_URL = 'postgresql://shop-front-test/pglite';
let products: any[] = [];

beforeAll(async () => {
  const client = new PGlite();
  const db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  products = await allShopProducts(db);
});

describe('the shop front', () => {
  it('lists the seven purchasable configurations at exactly the approved prices', () => {
    const all = configurations(products);
    // The brief's four categories first; clothing, kobudo and gym equipment
    // follow since 29 November 2026 (drizzle/0126, tests/shop-kobudo-gym.test.ts).
    const BRIEF = ['karate-gi', 'practice-kit', 'wkf-athlete-kits', 'referee-judge-kits'];
    const c = all.filter((x) => BRIEF.includes(x.category));
    expect(all.slice(0, c.length)).toEqual(c);
    expect(c.map((x) => [x.name, x.pricePaise])).toEqual([
      ['Single Karate-Gi', 450000], ['Double Karate-Gi Set', 800000],
      ['Normal Complete Karate Practice Kit', 7500000],
      ['Professional WKF Kata Kit', 49999900], ['Professional WKF Kumite Kit', 49999900],
      ['National Karate Referee & Judge Kit', 4999900], ['International WKF / Continental Referee & Judge Kit', 17500000],
    ]);
    expect(c.every((x) => x.ready)).toBe(true);
    expect(c.find((x) => x.name === 'Double Karate-Gi Set')!.href).toMatch(/\?set=double$/);
    // The kumite card leads with the mouthguard.
    expect(c.find((x) => /Kumite/.test(x.name))!.keyItems[0]).toBe('Mouthguard');
    expect(keyItems(products.find((p) => p.category === 'karate-gi'))).toContain('Jacket and trousers');
  });

  it('finds products by the words buyers use, with typos, and names the item that matched', () => {
    const docs = searchDocs(configurations(products), products);
    const top = (q: string) => searchConfigurations(docs, q);
    expect(normaliseQuery('Karate mouth guard')).toEqual(['mouthguard']);
    const mg = top('Karate mouth guard');
    expect(mg[0].key).toBe('MMAKF-KIT-WKF-KUMITE');
    expect(mg[0].matched).toContain('Mouthguard');
    expect(top('refree dress').map((r) => r.key)).toEqual(expect.arrayContaining(['MMAKF-OFFICIAL-NATIONAL', 'MMAKF-OFFICIAL-INTERNATIONAL']));
    expect(top('embroidered karate uniform')[0].key).toMatch(/^MMAKF-GI-/);
    expect(top('kumite gloves').map((r) => r.key)).toContain('MMAKF-KIT-WKF-KUMITE');
    expect(top('balance board').map((r) => r.key)).toContain('MMAKF-KIT-WKF-KATA');
    expect(top('female').length).toBeGreaterThan(0);
    // Gym equipment is sold since 29 November 2026 (owner: "whole gym equipment"),
    // never inside a karate kit.
    expect(top('dumbbell').map((r) => r.key)).toEqual(expect.arrayContaining(['MMAKF-EQ-STRENGTH', 'MMAKF-EQ-HOME-GYM']));
    expect(top('dumbbell').map((r) => r.key)).not.toContain('MMAKF-KIT-PRACTICE');
  });

  it('suggests only karate products that go together, and compares two kits item by item', () => {
    const kata = products.find((p) => /KATA/.test(p.sku));
    const kumite = products.find((p) => /KUMITE/.test(p.sku));
    expect(relatedTo(kata, products).map((r) => r.product.sku)).toEqual(['MMAKF-KIT-WKF-KUMITE', 'MMAKF-GI']);
    expect(relatedTo(products.find((p) => p.sku === 'MMAKF-OFFICIAL-NATIONAL'), products).map((r) => r.product.sku)).toEqual(['MMAKF-OFFICIAL-INTERNATIONAL']);
    const cmp = compareContents(kata, kumite);
    expect(cmp.onlyB.map((x) => x.item)).toEqual(expect.arrayContaining(['Mouthguard', 'Red competition gloves', 'Body protector']));
    expect(cmp.onlyA.map((x) => x.item)).toEqual(expect.arrayContaining(['Balance board']));
    expect(cmp.both.length + cmp.onlyA.length).toBe(kata.bom.length);
    expect(thumbUrl('/media/shop/karate-gi.webp')).toBe('/media/shop/karate-gi-600.webp');
    expect(thumbUrl('https://store.example/x.webp')).toBe('https://store.example/x.webp');
  });

  it('puts the federation catalogue first and keeps an empty marketplace off the page', () => {
    const page = readFileSync('src/pages/shop.astro', 'utf8');
    expect(page.indexOf('class="sh-grid"')).toBeLessThan(page.indexOf('From MMAKF-approved sellers'));
    expect(page).not.toContain('No seller has an item on public sale yet');
    expect(page).toContain('{marketTotal > 0 ? (');
    // The old published catalogue is not shown as a fallback shop any more.
    expect(page).not.toContain("get<any[]>('products')");
    expect(page).toContain('href="/my/orders"');
  });
});
