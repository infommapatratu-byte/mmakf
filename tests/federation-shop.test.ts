import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, inArray } from 'drizzle-orm';
import * as s from '../src/db/schema';
import type { Principal } from '../src/lib/rbac';
import { actionsForRole, canGrantRole } from '../src/lib/rbac';
import {
  createFederationProduct, updateFederationProduct, saveFederationVariant,
  setFederationProductStatus, federationShopCatalogue,
  paiseFromRupees, rupeesFromPaise, bpsFromPercent, percentFromBps,
} from '../src/db/federation-shop';

let db: any;
const federationAdmin: Principal = { userId: 1, label: 'federation admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const stateAdmin: Principal = { userId: 2, label: 'state admin', bindings: [{ role: 'STATE_ADMIN', scopeType: 'state', scopeId: 1 }] };
const financeOfficer: Principal = { userId: 3, label: 'finance officer', bindings: [{ role: 'FINANCE_OFFICER', scopeType: 'national', scopeId: null }] };
const ctx = { principal: federationAdmin };
const productInput = { sku: 'FED-TEST-ONE', name: 'Test uniform', category: 'Uniform' };

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
});

describe('federation shop catalogue', () => {
  it('grants shop actions to federation administrators only, outside self-service role applications', () => {
    expect(actionsForRole('FEDERATION_ADMIN')).toEqual(expect.arrayContaining(['shop:read', 'shop:write', 'shop:publish']));
    expect(actionsForRole('SUPER_ADMIN')).toEqual(expect.arrayContaining(['shop:read', 'shop:write', 'shop:publish']));
    for (const action of ['shop:read', 'shop:write', 'shop:publish'] as const) {
      expect(actionsForRole('FINANCE_OFFICER')).not.toContain(action);
    }
    expect(canGrantRole(stateAdmin, 'FEDERATION_ADMIN', { scopeType: 'national', scopeId: null })).toBe(false);
  });

  it('requires national write authority and keeps created products as drafts', async () => {
    await expect(createFederationProduct(db, { principal: stateAdmin }, productInput)).rejects.toThrow();
    await expect(createFederationProduct(db, { principal: financeOfficer }, productInput)).rejects.toThrow();
    await expect(federationShopCatalogue(db, financeOfficer)).rejects.toThrow();
    const p = await createFederationProduct(db, ctx, productInput);
    expect(p.status).toBe('draft');
  });

  it('validates required fields, money and compare price', async () => {
    await expect(createFederationProduct(db, ctx, { sku: ' ', name: 'x' })).rejects.toThrow(/SKU/);
    const p = await createFederationProduct(db, ctx, { ...productInput, sku: 'FED-TEST-TWO' });
    await expect(saveFederationVariant(db, ctx, { productId: p.id, sku: 'V1', label: 'Small', pricePaise: 0, stockQty: 2 })).rejects.toThrow(/positive whole number/);
    await expect(saveFederationVariant(db, ctx, { productId: p.id, sku: 'V1', label: 'Small', pricePaise: 2000, comparePricePaise: 1000, stockQty: 2 })).rejects.toThrow(/at least/);
    await expect(saveFederationVariant(db, ctx, { productId: p.id, sku: 'V1', label: 'Small', pricePaise: 2000, stockQty: 2, status: 'published' })).rejects.toThrow(/status/i);
    await expect(createFederationProduct(db, ctx, { ...productInput, sku: 'FED-TEST-BAD-URL', imageUrl: 'javascript:alert(1)' })).rejects.toThrow(/HTTPS/);
    await expect(createFederationProduct(db, ctx, { ...productInput, sku: 'FED-TEST-BAD-TAX', taxRateBps: 10001 })).rejects.toThrow(/basis points/);
  });

  it('publishes only a complete product and requires publish permission', async () => {
    const p = await createFederationProduct(db, ctx, { ...productInput, sku: 'FED-TEST-THREE' });
    await expect(setFederationProductStatus(db, ctx, p.id, 'active')).rejects.toThrow(/at least one variant/);
    const v = await saveFederationVariant(db, ctx, { productId: p.id, sku: 'FED-TEST-THREE-S', label: 'Small', pricePaise: 250000, stockQty: 4, status: 'active' });
    await expect(setFederationProductStatus(db, { principal: stateAdmin }, p.id, 'active')).rejects.toThrow();
    const live = await setFederationProductStatus(db, ctx, p.id, 'active');
    expect(live.status).toBe('active');
    const result = await federationShopCatalogue(db, federationAdmin);
    expect(result.find((row: any) => row.id === p.id).variants[0].id).toBe(v.id);

    // Match the public /shop query: active products, then only active variants.
    let shopRows = await db.select().from(s.products).where(eq(s.products.status, 'active'));
    expect(shopRows.some((row: any) => row.id === p.id)).toBe(true);
    let shopVariants = await db.select().from(s.productVariants).where(inArray(s.productVariants.productId, [p.id]));
    expect(shopVariants.filter((row: any) => row.status === 'active').map((row: any) => row.id)).toContain(v.id);

    await setFederationProductStatus(db, ctx, p.id, 'draft');
    shopRows = await db.select().from(s.products).where(eq(s.products.status, 'active'));
    expect(shopRows.some((row: any) => row.id === p.id)).toBe(false);
    await setFederationProductStatus(db, ctx, p.id, 'active');
    await saveFederationVariant(db, ctx, { productId: p.id, variantId: v.id, sku: v.sku, label: v.label, pricePaise: v.pricePaise, stockQty: v.stockQty, status: 'out_of_stock' });
    shopVariants = await db.select().from(s.productVariants).where(inArray(s.productVariants.productId, [p.id]));
    expect(shopVariants.filter((row: any) => row.status === 'active')).toHaveLength(0);
  });

  it('does not permit stock edits below quantities reserved by open orders', async () => {
    const p = await createFederationProduct(db, ctx, { ...productInput, sku: 'FED-TEST-FOUR' });
    const v = await saveFederationVariant(db, ctx, { productId: p.id, sku: 'FED-TEST-FOUR-S', label: 'Small', pricePaise: 250000, stockQty: 4 });
    await db.update(s.productVariants).set({ reservedQty: 3 }).where(eq(s.productVariants.id, v.id));
    await expect(saveFederationVariant(db, ctx, { productId: p.id, variantId: v.id, sku: v.sku, label: v.label, pricePaise: v.pricePaise, stockQty: 2 })).rejects.toThrow(/reserved/);
  });
});

describe('the office types rupees and percentages, never paise', () => {
  it('reads rupees as typed and stores paise', () => {
    expect(paiseFromRupees('1500', 'Price')).toBe(150000);
    expect(paiseFromRupees('₹1,500.5', 'Price')).toBe(150050);
    expect(paiseFromRupees(' 2,250.75 ', 'Price')).toBe(225075);
    expect(paiseFromRupees('', 'Was price', false)).toBeNull();
    expect(() => paiseFromRupees('', 'Price')).toThrow(/required/);
    expect(() => paiseFromRupees('0', 'Price')).toThrow(/more than zero/);
    expect(() => paiseFromRupees('12.345', 'Price')).toThrow(/rupees/);
    expect(() => paiseFromRupees('abc', 'Price')).toThrow(/rupees/);
  });
  it('shows paise back as the rupees that were typed', () => {
    expect(rupeesFromPaise(150000)).toBe('1500');
    expect(rupeesFromPaise(150050)).toBe('1500.50');
    expect(rupeesFromPaise(5)).toBe('0.05');
    expect(rupeesFromPaise(null)).toBe('');
  });
  it('reads GST as a percentage and stores basis points', () => {
    expect(bpsFromPercent('18')).toBe(1800);
    expect(bpsFromPercent('2.5%')).toBe(250);
    expect(bpsFromPercent('')).toBeNull();
    expect(() => bpsFromPercent('101')).toThrow(/100%/);
    expect(() => bpsFromPercent('eighteen')).toThrow(/percentage/);
    expect(percentFromBps(1800)).toBe('18');
    expect(percentFromBps(250)).toBe('2.5');
    expect(percentFromBps(null)).toBe('');
  });
  it('wired: the page sits in the admin layout and menu, and its forms send rupees and percentages', () => {
    const page = readFileSync('src/pages/admin/shop-catalogue.astro', 'utf8');
    expect(page).toContain('<AdminShell');
    expect(page).toContain('requires="shop:read"');
    expect(page).toContain("paiseFromRupees(get('priceRupees')");
    expect(page).toContain("bpsFromPercent(get('taxPercent'))");
    expect(readFileSync('src/components/admin/VariantForm.astro', 'utf8')).toContain('name="priceRupees"');
    expect(readFileSync('src/components/admin/ProductFields.astro', 'utf8')).toContain('name="taxPercent"');
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/admin/shop-catalogue'");
  });
});
