import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import {
  addSupplier, listSuppliers, createPurchaseOrder, receivePurchaseOrder, cancelPurchaseOrder,
  purchaseOrders, itemChoices, PurchasingError,
} from '../src/db/shop-purchasing';
import { ForbiddenError, type Principal } from '../src/lib/rbac';

let db: any;
let GI: number, BELT: number;
let admin: Principal;
const member: Principal = { userId: 2, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
let ctx: { principal: Principal };
const stockOf = async (id: number) => (await db.select().from(s.productVariants).where(eq(s.productVariants.id, id)))[0].stockQty;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  // The office account placing orders is a real user: orders record who placed them.
  const [u] = await db.insert(s.users).values({ email: 'shop.officer@example.test' }).returning({ id: s.users.id });
  admin = { userId: u.id, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
  ctx = { principal: admin };
  const [gi] = await db.insert(s.products).values({ sku: 'GI-PREM', name: 'Karate-Gi Premium', status: 'active' }).returning();
  const [belt] = await db.insert(s.products).values({ sku: 'BELT', name: 'Belt', status: 'active' }).returning();
  GI = (await db.insert(s.productVariants).values({ productId: gi.id, sku: 'GI-PREM-160', label: '160 cm', pricePaise: 180000, stockQty: 0, status: 'active' }).returning())[0].id;
  BELT = (await db.insert(s.productVariants).values({ productId: belt.id, sku: 'BELT-STD', label: 'Standard', pricePaise: 30000, stockQty: 5, status: 'active' }).returning())[0].id;
});

describe('suppliers', () => {
  it('adds a supplier and refuses a duplicate name, a bad GSTIN or a bad email', async () => {
    const sup = await addSupplier(db, ctx, { name: 'Ranchi Sports Mart', phone: '98765 43210', gstin: '20abcde1234f1z5', email: 'sales@example.test' });
    expect(sup.gstin).toBe('20ABCDE1234F1Z5');
    await expect(addSupplier(db, ctx, { name: 'ranchi sports mart' })).rejects.toMatchObject({ code: 'duplicate_supplier' });
    await expect(addSupplier(db, ctx, { name: 'X', gstin: '123' })).rejects.toMatchObject({ code: 'bad_gstin' });
    await expect(addSupplier(db, ctx, { name: 'Y', email: 'not-an-email' })).rejects.toMatchObject({ code: 'bad_email' });
    expect((await listSuppliers(db, admin)).map((x: any) => x.name)).toContain('Ranchi Sports Mart');
  });

  it('is closed to an account without the shop permissions', async () => {
    await expect(addSupplier(db, { principal: member }, { name: 'Z' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listSuppliers(db, member)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('purchase orders and goods received', () => {
  let supplierId: number;
  beforeAll(async () => {
    supplierId = (await addSupplier(db, ctx, { name: 'Patratu Uniforms' })).id;
  });

  it('refuses an order with no lines, a bad quantity, an unknown item or the same item twice', async () => {
    await expect(createPurchaseOrder(db, ctx, { supplierId, lines: [] })).rejects.toMatchObject({ code: 'no_lines' });
    await expect(createPurchaseOrder(db, ctx, { supplierId, lines: [{ variantId: GI, qty: 0 }] })).rejects.toMatchObject({ code: 'bad_qty' });
    await expect(createPurchaseOrder(db, ctx, { supplierId, lines: [{ variantId: 999999, qty: 1 }] })).rejects.toMatchObject({ code: 'unknown_item' });
    await expect(createPurchaseOrder(db, ctx, { supplierId, lines: [{ variantId: GI, qty: 1 }, { variantId: GI, qty: 2 }] })).rejects.toMatchObject({ code: 'duplicate_item' });
    await expect(createPurchaseOrder(db, ctx, { supplierId: 999999, lines: [{ variantId: GI, qty: 1 }] })).rejects.toMatchObject({ code: 'unknown_supplier' });
  });

  it('places an order, receives part of it, then the rest; stock rises by exactly what arrived', async () => {
    const { order, lines } = await createPurchaseOrder(db, ctx, {
      supplierId, expectedOn: '2026-11-20',
      lines: [{ variantId: GI, qty: 40, unitCostPaise: 95000 }, { variantId: BELT, qty: 10 }],
    });
    expect(order.ref).toMatch(/^PO-\d{4}-[0-9A-F]{8}$/);
    expect(await stockOf(GI)).toBe(0);

    const giLine = lines.find((l: any) => l.variantId === GI);
    const part = await receivePurchaseOrder(db, ctx, { orderId: order.id, quantities: { [giLine.id]: 25 } });
    expect(part.status).toBe('part_received');
    expect(await stockOf(GI)).toBe(25);
    expect(await stockOf(BELT)).toBe(5);

    await expect(receivePurchaseOrder(db, ctx, { orderId: order.id, quantities: { [giLine.id]: 16 } })).rejects.toMatchObject({ code: 'over_receipt' });
    await expect(receivePurchaseOrder(db, ctx, { orderId: order.id, quantities: {} })).rejects.toMatchObject({ code: 'nothing_received' });
    await expect(cancelPurchaseOrder(db, ctx, { orderId: order.id, reason: 'changed mind' })).rejects.toMatchObject({ code: 'not_cancellable' });

    const rest = await receivePurchaseOrder(db, ctx, { orderId: order.id, quantities: 'all' });
    expect(rest.status).toBe('received');
    expect(await stockOf(GI)).toBe(40);
    expect(await stockOf(BELT)).toBe(15);
    await expect(receivePurchaseOrder(db, ctx, { orderId: order.id, quantities: 'all' })).rejects.toMatchObject({ code: 'not_open' });

    const view = (await purchaseOrders(db, admin)).find((o) => o.id === order.id)!;
    expect(view.status).toBe('received');
    expect(view.supplier).toBe('Patratu Uniforms');
    expect(view.lines.map((l) => [l.item, l.qtyReceived, l.qtyOrdered])).toEqual([['Karate-Gi Premium – 160 cm', 40, 40], ['Belt', 10, 10]]);
    // One line has no cost, so no total is claimed.
    expect(view.totalCostPaise).toBeNull();
  });

  it('cancels an order nothing has arrived on, with a reason, and stock is untouched', async () => {
    const before = await stockOf(GI);
    const { order } = await createPurchaseOrder(db, ctx, { supplierId, lines: [{ variantId: GI, qty: 5, unitCostPaise: 90000 }] });
    await expect(cancelPurchaseOrder(db, ctx, { orderId: order.id, reason: '' })).rejects.toBeInstanceOf(PurchasingError);
    const row = await cancelPurchaseOrder(db, ctx, { orderId: order.id, reason: 'Supplier out of stock' });
    expect(row.status).toBe('cancelled');
    expect(await stockOf(GI)).toBe(before);
    const view = (await purchaseOrders(db, admin)).find((o) => o.id === order.id)!;
    expect(view.totalCostPaise).toBe(450000);
  });

  it('lists catalogue items with their stock for the order form', async () => {
    const items = await itemChoices(db, admin);
    expect(items.find((i: { id: number }) => i.id === BELT)).toMatchObject({ name: 'Belt', stockQty: 15 });
  });
});
