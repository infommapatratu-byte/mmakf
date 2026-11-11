/** Federation-owned shop catalogue authoring. Marketplace seller listings use
 * their own tables and are deliberately outside this module. */
import { and, asc, eq, isNull } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';

type DB = any;
type Context = { principal: Principal | null };
export class FederationShopError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'FederationShopError'; }
}
function authorize(ctx: Context, publishing = false) {
  if (!ctx.principal) throw new FederationShopError('forbidden', 'Sign in with federation catalogue authority.');
  assertCanAnywhere(ctx.principal, publishing ? 'shop:publish' : 'shop:write');
}
function required(value: unknown, field: string, max = 240): string {
  if (typeof value !== 'string') throw new FederationShopError('invalid', `${field} is required.`);
  const out = value.trim();
  if (!out || out.length > max) throw new FederationShopError('invalid', `${field} must contain 1 to ${max} characters.`);
  return out;
}
function optional(value: unknown, field: string, max = 2000): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > max) throw new FederationShopError('invalid', `${field} must be at most ${max} characters.`);
  return value.trim() || null;
}
function safeImageUrl(value: unknown): string | null {
  const imageUrl = optional(value, 'Image URL', 2000);
  if (!imageUrl) return null;
  let parsed: URL;
  try { parsed = new URL(imageUrl); } catch { throw new FederationShopError('invalid', 'Image URL must be an absolute HTTPS URL.'); }
  if (parsed.protocol !== 'https:') throw new FederationShopError('invalid', 'Image URL must use HTTPS.');
  return parsed.toString();
}
function nonnegative(value: unknown, field: string, positive = false): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(n) || n < (positive ? 1 : 0)) throw new FederationShopError('invalid', `${field} must be a ${positive ? 'positive' : 'non-negative'} whole number.`);
  return n;
}

/**
 * Rupees as the office types them ("1500", "1,500.50", "₹1,500") → paise.
 * The catalogue stores paise; nobody should have to type them.
 */
export function paiseFromRupees(value: unknown, field: string, required = true): number | null {
  const raw = String(value ?? '').replace(/[₹,\s]/g, '');
  if (!raw) {
    if (required) throw new FederationShopError('invalid', `${field} is required.`);
    return null;
  }
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw)) throw new FederationShopError('invalid', `${field}: enter rupees, for example 1500 or 1500.50.`);
  const [whole, frac = ''] = raw.split('.');
  const paise = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (paise <= 0) throw new FederationShopError('invalid', `${field} must be more than zero.`);
  return paise;
}

/** Paise → the rupees an editor types, by string, without arithmetic on money. */
export function rupeesFromPaise(paise: number | null | undefined): string {
  if (paise == null) return '';
  const d = String(Math.trunc(paise)).padStart(3, '0');
  const tail = d.slice(-2);
  return tail === '00' ? d.slice(0, -2) : `${d.slice(0, -2)}.${tail}`;
}

/** A GST percentage as typed ("18", "2.5", "18%") → basis points; blank is none. */
export function bpsFromPercent(value: unknown): number | null {
  const raw = String(value ?? '').replace(/[%\s]/g, '');
  if (!raw) return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(raw)) throw new FederationShopError('invalid', 'GST: enter a percentage, for example 18 or 2.5.');
  const [whole, frac = ''] = raw.split('.');
  const bps = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (bps > 10000) throw new FederationShopError('invalid', 'GST cannot be more than 100%.');
  return bps;
}

/** Basis points → the percentage an editor types. */
export function percentFromBps(bps: number | null | undefined): string {
  if (bps == null) return '';
  const d = String(Math.trunc(bps)).padStart(3, '0');
  const tail = d.slice(-2);
  return tail === '00' ? d.slice(0, -2) : `${d.slice(0, -2)}.${tail.replace(/0$/, '')}`;
}

/** The opening stock given to each imported item; the office corrects it in Shop: products and stock. */
export const OPENING_STOCK = 20;

/** Whether the office has counted this variant's stock (drizzle/0077). Only a counted variant is offered for sale. */
export function isStockCounted(v: { stockCountedAt?: Date | string | null }): boolean {
  return v.stockCountedAt != null;
}
function isTicked(value: unknown): boolean {
  return value === true || value === 'on' || value === '1' || value === 'true';
}

/**
 * The federation's published catalogue, put on sale — once.
 *
 * /shop showed the catalogue the federation publishes (Karate-Gi Premium at
 * ₹1,800 and the rest) and said it could not be ordered, because the orderable
 * catalogue was empty. When the products table holds NO product at all, each
 * published item becomes a published product with one "Standard" variant at
 * its published price (and its published "was" price), with OPENING_STOCK in
 * stock. Once any product exists this does nothing, so it can never overwrite
 * or duplicate what the office has entered. Run by the five-minute cron.
 */
export async function ensureShopCatalogue(
  db: DB,
  catalogue: Array<{ id?: unknown; n?: unknown; cat?: unknown; p?: unknown; m?: unknown; img?: unknown }>,
): Promise<{ imported: number }> {
  if (!Array.isArray(catalogue) || catalogue.length === 0) return { imported: 0 };
  // The four-category kits (drizzle/0080) are seeded by migration and do not
  // count: the guard is about what the office itself has entered.
  const existing = await db.select({ id: s.products.id }).from(s.products).where(isNull(s.products.shopCategory)).limit(1);
  if (existing.length) return { imported: 0 };
  return db.transaction(async (tx: DB) => {
    let imported = 0;
    for (const item of catalogue) {
      const name = String(item?.n ?? '').trim();
      const pricePaise = (() => { try { return paiseFromRupees(String(item?.p ?? ''), 'Price'); } catch { return null; } })();
      if (!name || !pricePaise) continue;
      const wasPaise = (() => { try { return paiseFromRupees(String(item?.m ?? ''), 'Was price', false); } catch { return null; } })();
      const sku = `MMAKF-SHOP-${String(item?.id ?? imported + 1).replace(/[^A-Za-z0-9]/g, '').padStart(3, '0')}`;
      let imageUrl: string | null = null;
      try { imageUrl = safeImageUrl(item?.img); } catch { imageUrl = null; }
      const [product] = await tx.insert(s.products).values({
        sku, name: name.slice(0, 240), category: item?.cat ? String(item.cat).slice(0, 120) : null,
        imageUrl, status: 'active' as const, updatedAt: new Date(),
      }).returning();
      await tx.insert(s.productVariants).values({
        productId: product.id, sku: `${sku}-STD`, label: 'Standard', pricePaise,
        comparePricePaise: wasPaise && wasPaise > pricePaise ? wasPaise : null,
        // A placeholder, not a count: never offered until the office counts it.
        stockQty: OPENING_STOCK, stockCountedAt: null, status: 'active' as const,
      });
      imported++;
    }
    return { imported };
  });
}

export async function federationShopCatalogue(db: DB, principal: Principal | null) {
  if (!principal) throw new FederationShopError('forbidden', 'Sign in with federation catalogue authority.');
  assertCanAnywhere(principal, 'shop:read');
  const products = await db.select().from(s.products).orderBy(asc(s.products.name));
  const allVariants = products.length ? await db.select().from(s.productVariants) : [];
  return products.map((product: any) => ({ ...product, variants: allVariants.filter((v: any) => v.productId === product.id) }));
}

export async function createFederationProduct(db: DB, ctx: Context, input: Record<string, unknown>) {
  authorize(ctx);
  const values = {
    sku: required(input.sku, 'Product SKU', 80), name: required(input.name, 'Product name'),
    summary: optional(input.summary, 'Summary', 500), description: optional(input.description, 'Description', 10000),
    category: optional(input.category, 'Category', 120), hsnCode: optional(input.hsnCode, 'HSN code', 32),
    taxRateBps: input.taxRateBps === '' || input.taxRateBps == null ? null : nonnegative(input.taxRateBps, 'Tax rate'),
    imageUrl: safeImageUrl(input.imageUrl), status: 'draft' as const, updatedAt: new Date(),
  };
  if (values.taxRateBps != null && values.taxRateBps > 10000) throw new FederationShopError('invalid', 'Tax rate cannot exceed 10000 basis points.');
  try { return (await db.insert(s.products).values(values).returning())[0]; }
  catch (e: any) { if (String(e?.constraint ?? e?.cause?.constraint).includes('products_sku_uk')) throw new FederationShopError('duplicate_sku', 'That product SKU is already in use.'); throw e; }
}

export async function updateFederationProduct(db: DB, ctx: Context, productId: number, input: Record<string, unknown>) {
  authorize(ctx);
  const product = (await db.select().from(s.products).where(eq(s.products.id, productId)).limit(1))[0];
  if (!product) throw new FederationShopError('not_found', 'Product not found.');
  const values = {
    sku: required(input.sku, 'Product SKU', 80), name: required(input.name, 'Product name'),
    summary: optional(input.summary, 'Summary', 500), description: optional(input.description, 'Description', 10000),
    category: optional(input.category, 'Category', 120), hsnCode: optional(input.hsnCode, 'HSN code', 32),
    taxRateBps: input.taxRateBps === '' || input.taxRateBps == null ? null : nonnegative(input.taxRateBps, 'Tax rate'),
    imageUrl: safeImageUrl(input.imageUrl), updatedAt: new Date(),
  };
  if (values.taxRateBps != null && values.taxRateBps > 10000) throw new FederationShopError('invalid', 'Tax rate cannot exceed 10000 basis points.');
  return (await db.update(s.products).set(values).where(eq(s.products.id, productId)).returning())[0];
}

export async function saveFederationVariant(db: DB, ctx: Context, input: Record<string, unknown>) {
  authorize(ctx);
  const productId = nonnegative(input.productId, 'Product id', true);
  const product = (await db.select().from(s.products).where(eq(s.products.id, productId)).limit(1))[0];
  if (!product) throw new FederationShopError('not_found', 'Product not found.');
  const sku = required(input.sku, 'Variant SKU', 80);
  const label = required(input.label, 'Variant label', 160);
  const pricePaise = nonnegative(input.pricePaise, 'Price', true);
  const comparePricePaise = input.comparePricePaise === '' || input.comparePricePaise == null ? null : nonnegative(input.comparePricePaise, 'Compare price', true);
  if (comparePricePaise != null && comparePricePaise < pricePaise) throw new FederationShopError('invalid', 'Compare price must be at least the selling price.');
  const stockQty = nonnegative(input.stockQty, 'Stock quantity');
  const allowedStatuses = ['draft', 'active', 'out_of_stock', 'discontinued'] as const;
  if (input.status != null && input.status !== '' && !allowedStatuses.includes(input.status as typeof allowedStatuses[number])) {
    throw new FederationShopError('invalid', 'Unsupported variant status.');
  }
  const status = input.status === 'active' ? 'active' : input.status === 'out_of_stock' || input.status === 'discontinued' ? input.status : 'draft';
  if (status === 'active') authorize(ctx, true);
  // The office's floor (drizzle/0080): nothing is sold below the minimum selling price.
  if (product.minPricePaise != null && pricePaise < product.minPricePaise) {
    throw new FederationShopError('below_minimum', `That price is below this product's minimum selling price of ₹${rupeesFromPaise(product.minPricePaise)}.`);
  }
  const variantId = input.variantId == null || input.variantId === '' ? null : nonnegative(input.variantId, 'Variant id', true);
  try {
    if (!variantId) return (await db.insert(s.productVariants).values({ productId, sku, label, pricePaise, comparePricePaise, stockQty, status }).returning())[0];
    const existing = (await db.select().from(s.productVariants).where(and(eq(s.productVariants.id, variantId), eq(s.productVariants.productId, productId))).limit(1))[0];
    if (!existing) throw new FederationShopError('not_found', 'Variant not found for this product.');
    if (stockQty < existing.reservedQty) throw new FederationShopError('reserved_stock', 'Stock cannot be lower than stock already reserved for customer orders.');
    // A new quantity, or the "Counted" box, is the office confirming the
    // shelf. Saving a price alone leaves an uncounted placeholder uncounted.
    const counted = stockQty !== existing.stockQty || isTicked(input.stockCounted);
    return (await db.update(s.productVariants).set({ sku, label, pricePaise, comparePricePaise, stockQty, status, ...(counted ? { stockCountedAt: new Date() } : {}) }).where(eq(s.productVariants.id, variantId)).returning())[0];
  } catch (e: any) { if (String(e?.constraint ?? e?.cause?.constraint).includes('product_variants_sku_uk')) throw new FederationShopError('duplicate_sku', 'That variant SKU is already in use.'); throw e; }
}

export async function setFederationProductStatus(db: DB, ctx: Context, productId: number, status: 'active' | 'draft' | 'out_of_stock' | 'discontinued') {
  authorize(ctx, status === 'active');
  if (!['active', 'draft', 'out_of_stock', 'discontinued'].includes(status)) throw new FederationShopError('invalid', 'Unsupported product status.');
  return db.transaction(async (tx: DB) => {
    const product = (await tx.select().from(s.products).where(eq(s.products.id, productId)).limit(1))[0];
    if (!product) throw new FederationShopError('not_found', 'Product not found.');
    if (status === 'active') {
      const variants = await tx.select().from(s.productVariants).where(eq(s.productVariants.productId, productId));
      if (!product.sku?.trim() || !product.name?.trim() || variants.length === 0) throw new FederationShopError('cannot_publish', 'Add product details and at least one variant before publishing.');
      if (!variants.some((v: any) => v.status === 'active' && v.pricePaise > 0)) throw new FederationShopError('cannot_publish', 'At least one active, priced variant is required before publishing.');
    }
    return (await tx.update(s.products).set({ status, updatedAt: new Date() }).where(eq(s.products.id, productId)).returning())[0];
  });
}
