// The institutional audit brief, 11 November 2026: "Do not display unverified
// stock availability." The catalogue import gave every product a placeholder
// quantity of 20; the shop offered it as stock. A quantity is offered for sale
// only once the office has counted it (drizzle/0077).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { ensureShopCatalogue, saveFederationVariant, isStockCounted, OPENING_STOCK } from '../src/db/federation-shop';
import { createOrder } from '../src/db/orders';
import type { Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://shop-stock-counted-test/pglite';
let db: any;
const office = { principal: { userId: null, label: 'Shop office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] } as unknown as Principal };
const migrations = () => readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort();
async function apply(client: PGlite, file: string) {
  for (const st of readFileSync(`drizzle/${file}`, 'utf8').split('--> statement-breakpoint')) {
    if (st.trim()) await client.exec(st.trim());
  }
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of migrations()) await apply(client, f);
  __setTestClient(db);
});

describe('the migration', () => {
  it('leaves every existing quantity uncounted, and dates what the office enters from then on', async () => {
    const client = new PGlite();
    for (const f of migrations().filter((x) => x < '0077')) await apply(client, f);
    const p = await client.query<{ id: number }>(`INSERT INTO products (sku, name) VALUES ('OLD-1', 'Gi') RETURNING id`);
    await client.query(`INSERT INTO product_variants (product_id, sku, label, price_paise, stock_qty) VALUES (${p.rows[0].id}, 'OLD-1-STD', 'Standard', 180000, 20)`);
    await apply(client, migrations().find((x) => x.startsWith('0077'))!);
    await client.query(`INSERT INTO product_variants (product_id, sku, label, price_paise, stock_qty) VALUES (${p.rows[0].id}, 'NEW-1-150', '150 cm', 180000, 4)`);
    const rows = await client.query<{ sku: string; counted: boolean }>(`SELECT sku, stock_counted_at IS NOT NULL AS counted FROM product_variants ORDER BY sku`);
    expect(rows.rows).toEqual([{ sku: 'NEW-1-150', counted: true }, { sku: 'OLD-1-STD', counted: false }]);
  });
});

describe('placeholder stock is not stock', () => {
  it('is not sold until counted; a price change is not a count; a new quantity or the Counted box is', async () => {
    expect(await ensureShopCatalogue(db, [
      { id: 1, n: 'Karate-Gi Premium — MMAKF', cat: 'uniform', p: 1800, m: 2600 },
      { id: 4, n: 'MMAKF Belt Set (White–Brown)', cat: 'accessories', p: 650, m: 1000 },
    ])).toEqual({ imported: 2 });
    const [gi] = await db.select().from(s.products).where(eq(s.products.sku, 'MMAKF-SHOP-001'));
    const [belt] = await db.select().from(s.products).where(eq(s.products.sku, 'MMAKF-SHOP-004'));
    const [giV] = await db.select().from(s.productVariants).where(eq(s.productVariants.productId, gi.id));
    const [beltV] = await db.select().from(s.productVariants).where(eq(s.productVariants.productId, belt.id));
    expect(giV).toMatchObject({ stockQty: OPENING_STOCK, stockCountedAt: null, status: 'active' });
    expect(isStockCounted(giV)).toBe(false);

    const order = (variantId: number) => createOrder(db, null, { email: 'buyer@example.in', lines: [{ kind: 'product', description: 'x', variantId }] } as any);
    await expect(order(giV.id)).rejects.toMatchObject({ code: 'stock_not_counted' });

    // Saving a new price with the same quantity and no tick leaves it uncounted.
    const save = (v: any, extra: Record<string, unknown>) => saveFederationVariant(db, office, {
      variantId: v.id, productId: v.productId, sku: v.sku, label: v.label, pricePaise: v.pricePaise, comparePricePaise: '', stockQty: v.stockQty, status: 'active', ...extra,
    });
    const repriced = await save(giV, { pricePaise: 190000 });
    expect(repriced.stockCountedAt).toBeNull();
    await expect(order(giV.id)).rejects.toMatchObject({ code: 'stock_not_counted' });

    // A count that found the same 20: the box.
    const ticked = await save({ ...giV, pricePaise: 190000 }, { stockCounted: '1' });
    expect(isStockCounted(ticked)).toBe(true);
    const placed = await order(giV.id);
    expect(placed.lines[0].unitPricePaise).toBe(190000);

    // A count that found a different number: the new quantity is the count.
    const recounted = await save(beltV, { stockQty: 7 });
    expect(recounted).toMatchObject({ stockQty: 7 });
    expect(isStockCounted(recounted)).toBe(true);

    // A size the office adds is entered from the shelf, so it is counted.
    const added = await saveFederationVariant(db, office, { productId: gi.id, sku: 'MMAKF-SHOP-001-160', label: '160 cm', pricePaise: 190000, stockQty: 3, status: 'active' });
    expect(isStockCounted(added)).toBe(true);
  });
});

describe('the pages', () => {
  it('the shop offers only counted variants and says availability is being confirmed otherwise', () => {
    const shop = readFileSync('src/pages/shop.astro', 'utf8');
    expect(shop).toContain('available: v.stockCountedAt != null ? Math.max(0, (v.stockQty ?? 0) - (v.reservedQty ?? 0)) : 0');
    // Only an item with counted stock to sell is listed (owner's correction of
    // 12 November 2026: no placeholder listings); its options are the counted ones.
    expect(shop).toContain('const items = live.filter((i) => i.available > 0);');
    expect(shop).toContain('{i.offered.map((v) => (');
    expect(shop).not.toContain('{i.variants.map((v) => (');
    const form = readFileSync('src/components/admin/VariantForm.astro', 'utf8');
    expect(form).toContain('name="stockCounted"');
  });

  it('the sitemap lists the programme pages from the same fee list the page reads', () => {
    const sitemap = readFileSync('src/pages/sitemap.xml.ts', 'utf8');
    expect(sitemap).toContain('publicFeeList(isConfigured() ? db() : null)');
    expect(sitemap).not.toContain('courseOffers(await publicFeeList(null))');
  });
});
