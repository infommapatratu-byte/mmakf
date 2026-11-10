// The federation shop's purchasing: suppliers, purchase orders, goods received.
//
// Stock used to arrive by somebody typing a new number over the old one in
// "Shop: products and stock". That works, and it leaves no answer to "where did
// these forty gis come from, and what did they cost?". Here an order is placed
// with a supplier, and RECEIVING it adds what actually arrived to each item's
// stock in the same transaction that records the receipt. A part delivery is
// recorded as part received; the rest can arrive later.
//
// Receiving changes the quantity only. Whether an item is on sale is still the
// office's decision in "Shop: products and stock" (shop:publish).
//
// Permissions: shop:read to see, shop:write to add suppliers and to order,
// receive or cancel. Cost prices are the office's own figures and may be blank.

import crypto from 'node:crypto';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import * as s from './schema';
import * as p from './purchasing.schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { writeAudit, type AuditContext } from './federation';
import { isUniqueViolation } from './pgerror';

type DB = any;

export class PurchasingError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PurchasingError';
    this.code = code;
  }
}
export const isPurchasingError = (e: unknown): e is PurchasingError =>
  e instanceof PurchasingError || (e as any)?.name === 'PurchasingError';

const clean = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

// ── Suppliers ────────────────────────────────────────────────────────────────

export interface SupplierInput {
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  notes?: string | null;
}

export async function addSupplier(db: DB, ctx: AuditContext, input: SupplierInput) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const name = clean(input.name, 160);
  if (!name) throw new PurchasingError('name_required', 'A supplier needs a name.');
  const email = clean(input.email, 200);
  if (email && !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) throw new PurchasingError('bad_email', 'That email address does not look right.');
  const phone = clean(input.phone, 20);
  if (phone && phone.replace(/\D/g, '').length < 10) throw new PurchasingError('bad_phone', 'A phone number needs at least ten digits.');
  const gstin = clean(input.gstin, 20)?.toUpperCase().replace(/\s+/g, '') ?? null;
  if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) {
    throw new PurchasingError('bad_gstin', 'A GSTIN is 15 characters: two digits, then thirteen letters or digits.');
  }
  try {
    const [row] = await db.insert(p.shopSuppliers).values({
      name, contactName: clean(input.contactName, 160), phone, email, gstin,
      notes: clean(input.notes, 1000), createdByUserId: ctx.principal?.userId ?? null,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'shop_supplier', entityId: row.id, action: 'create', newValue: { name, gstin } });
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new PurchasingError('duplicate_supplier', 'A supplier with that name is already on the list.');
    throw err;
  }
}

export async function listSuppliers(db: DB, principal: Principal | null) {
  assertCanAnywhere(principal, 'shop:read');
  return db.select().from(p.shopSuppliers).orderBy(desc(p.shopSuppliers.active), asc(p.shopSuppliers.name)).limit(500);
}

// ── Purchase orders ──────────────────────────────────────────────────────────

export interface OrderLineInput { variantId: number; qty: number; unitCostPaise?: number | null }

export async function createPurchaseOrder(
  db: DB,
  ctx: AuditContext,
  input: { supplierId: number; lines: OrderLineInput[]; expectedOn?: string | null; notes?: string | null },
  now: Date = new Date(),
) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const supplier = (await db.select().from(p.shopSuppliers).where(eq(p.shopSuppliers.id, Number(input.supplierId))).limit(1))[0];
  if (!supplier || !supplier.active) throw new PurchasingError('unknown_supplier', 'Choose a supplier from the list.');

  const lines = (input.lines ?? []).filter((l) => l && (l.variantId || l.qty));
  if (!lines.length) throw new PurchasingError('no_lines', 'Add at least one item to the order.');
  if (lines.length > 50) throw new PurchasingError('too_many_lines', 'An order holds at most 50 items.');
  const seen = new Set<number>();
  for (const l of lines) {
    if (!Number.isInteger(l.variantId) || l.variantId <= 0) throw new PurchasingError('bad_item', 'Choose an item for every line.');
    if (seen.has(l.variantId)) throw new PurchasingError('duplicate_item', 'The same item is on the order twice; put the whole quantity on one line.');
    seen.add(l.variantId);
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 100_000) throw new PurchasingError('bad_qty', 'Each quantity is a whole number from 1 to 100,000.');
    if (l.unitCostPaise != null && (!Number.isInteger(l.unitCostPaise) || l.unitCostPaise < 0)) {
      throw new PurchasingError('bad_cost', 'A unit cost is a positive amount in rupees, or blank.');
    }
  }
  const variants = await db.select({ id: s.productVariants.id }).from(s.productVariants).where(inArray(s.productVariants.id, [...seen]));
  if (variants.length !== seen.size) throw new PurchasingError('unknown_item', 'One of the items is not in the shop catalogue.');

  const expectedOn = clean(input.expectedOn, 10);
  if (expectedOn && !/^\d{4}-\d{2}-\d{2}$/.test(expectedOn)) throw new PurchasingError('bad_date', 'Give the expected date as a date.');

  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = `PO-${now.getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    try {
      return await db.transaction(async (tx: DB) => {
        const [order] = await tx.insert(p.shopPurchaseOrders).values({
          ref, supplierId: supplier.id, status: 'ordered', expectedOn: expectedOn ?? null,
          notes: clean(input.notes, 1000), orderedAt: now, createdByUserId: ctx.principal?.userId ?? null,
        }).returning();
        const rows = await tx.insert(p.shopPurchaseOrderLines).values(lines.map((l) => ({
          orderId: order.id, variantId: l.variantId, qtyOrdered: l.qty, unitCostPaise: l.unitCostPaise ?? null,
        }))).returning();
        await writeAudit(tx, ctx, {
          entityType: 'shop_purchase_order', entityId: order.id, action: 'create',
          newValue: { ref, supplierId: supplier.id, lines: rows.map((r: any) => ({ variantId: r.variantId, qty: r.qtyOrdered })) },
        });
        return { order, lines: rows };
      });
    } catch (err) {
      if (isUniqueViolation(err) && attempt < 2) continue;
      throw err;
    }
  }
  throw new PurchasingError('ref_exhausted', 'An order reference could not be allocated. Try again.');
}

/**
 * Record goods received. `quantities` maps each line id to how many arrived
 * now; 'all' receives everything still outstanding. Stock rises by exactly
 * what is received, in the same transaction.
 */
export async function receivePurchaseOrder(
  db: DB,
  ctx: AuditContext,
  input: { orderId: number; quantities: Record<string, number> | 'all' },
  now: Date = new Date(),
) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  return db.transaction(async (tx: DB) => {
    const order = (await tx.select().from(p.shopPurchaseOrders).where(eq(p.shopPurchaseOrders.id, Number(input.orderId))).for('update').limit(1))[0];
    if (!order) throw new PurchasingError('unknown_order', 'No such purchase order.');
    if (order.status !== 'ordered' && order.status !== 'part_received') {
      throw new PurchasingError('not_open', `This order is ${order.status.replace('_', ' ')}; nothing more can be received on it.`);
    }
    const lines = await tx.select().from(p.shopPurchaseOrderLines).where(eq(p.shopPurchaseOrderLines.orderId, order.id)).orderBy(asc(p.shopPurchaseOrderLines.id));
    const received: Array<{ lineId: number; variantId: number; qty: number }> = [];
    for (const line of lines) {
      const remaining = line.qtyOrdered - line.qtyReceived;
      const raw = input.quantities === 'all' ? remaining : Number((input.quantities as Record<string, number>)[String(line.id)] ?? 0);
      if (!Number.isInteger(raw) || raw < 0) throw new PurchasingError('bad_qty', 'A received quantity is a whole number, 0 or more.');
      if (raw > remaining) throw new PurchasingError('over_receipt', `Only ${remaining} of that item are still due on this order.`);
      if (raw > 0) received.push({ lineId: line.id, variantId: line.variantId, qty: raw });
    }
    if (!received.length) throw new PurchasingError('nothing_received', 'Enter how many of at least one item arrived.');

    for (const r of received) {
      await tx.update(p.shopPurchaseOrderLines)
        .set({ qtyReceived: sql`${p.shopPurchaseOrderLines.qtyReceived} + ${r.qty}` })
        .where(eq(p.shopPurchaseOrderLines.id, r.lineId));
      await tx.update(s.productVariants)
        .set({ stockQty: sql`${s.productVariants.stockQty} + ${r.qty}` })
        .where(eq(s.productVariants.id, r.variantId));
    }
    const after = await tx.select().from(p.shopPurchaseOrderLines).where(eq(p.shopPurchaseOrderLines.orderId, order.id));
    const complete = after.every((l: any) => l.qtyReceived >= l.qtyOrdered);
    const status = complete ? 'received' : 'part_received';
    await tx.update(p.shopPurchaseOrders)
      .set({ status, receivedAt: complete ? now : order.receivedAt })
      .where(eq(p.shopPurchaseOrders.id, order.id));
    await writeAudit(tx, ctx, {
      entityType: 'shop_purchase_order', entityId: order.id, action: 'update',
      newValue: { event: 'received', ref: order.ref, status, received: received.map((r) => ({ variantId: r.variantId, qty: r.qty })) },
    });
    return { ref: order.ref, status, received };
  });
}

export async function cancelPurchaseOrder(db: DB, ctx: AuditContext, input: { orderId: number; reason: string }, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const reason = clean(input.reason, 500);
  if (!reason) throw new PurchasingError('reason_required', 'Give a reason for cancelling.');
  const order = (await db.select().from(p.shopPurchaseOrders).where(eq(p.shopPurchaseOrders.id, Number(input.orderId))).limit(1))[0];
  if (!order) throw new PurchasingError('unknown_order', 'No such purchase order.');
  if (order.status !== 'ordered') {
    throw new PurchasingError('not_cancellable', order.status === 'part_received'
      ? 'Part of this order has been received, so it cannot be cancelled; what arrived is already in stock.'
      : `This order is ${order.status}.`);
  }
  const [row] = await db.update(p.shopPurchaseOrders)
    .set({ status: 'cancelled', cancelledAt: now, cancelledReason: reason })
    .where(eq(p.shopPurchaseOrders.id, order.id)).returning();
  await writeAudit(db, ctx, { entityType: 'shop_purchase_order', entityId: order.id, action: 'update', newValue: { event: 'cancelled', ref: order.ref, status: 'cancelled', reason } });
  return row;
}

export interface OrderView {
  id: number; ref: string; status: string; supplier: string; expectedOn: string | null;
  orderedAt: Date; receivedAt: Date | null; cancelledReason: string | null; notes: string | null;
  lines: Array<{ id: number; variantId: number; item: string; sku: string; qtyOrdered: number; qtyReceived: number; unitCostPaise: number | null }>;
  totalCostPaise: number | null;
}

/** Orders, newest first, with their supplier and lines. Three queries. */
export async function purchaseOrders(db: DB, principal: Principal | null, limit = 100): Promise<OrderView[]> {
  assertCanAnywhere(principal, 'shop:read');
  const orders = await db.select({
    id: p.shopPurchaseOrders.id, ref: p.shopPurchaseOrders.ref, status: p.shopPurchaseOrders.status,
    expectedOn: p.shopPurchaseOrders.expectedOn, orderedAt: p.shopPurchaseOrders.orderedAt,
    receivedAt: p.shopPurchaseOrders.receivedAt, cancelledReason: p.shopPurchaseOrders.cancelledReason,
    notes: p.shopPurchaseOrders.notes, supplier: p.shopSuppliers.name,
  })
    .from(p.shopPurchaseOrders)
    .innerJoin(p.shopSuppliers, eq(p.shopPurchaseOrders.supplierId, p.shopSuppliers.id))
    .orderBy(desc(p.shopPurchaseOrders.orderedAt), desc(p.shopPurchaseOrders.id))
    .limit(Math.min(Math.max(1, limit), 300));
  if (!orders.length) return [];
  const lines = await db.select({
    id: p.shopPurchaseOrderLines.id, orderId: p.shopPurchaseOrderLines.orderId, variantId: p.shopPurchaseOrderLines.variantId,
    qtyOrdered: p.shopPurchaseOrderLines.qtyOrdered, qtyReceived: p.shopPurchaseOrderLines.qtyReceived,
    unitCostPaise: p.shopPurchaseOrderLines.unitCostPaise, sku: s.productVariants.sku, label: s.productVariants.label,
    product: s.products.name,
  })
    .from(p.shopPurchaseOrderLines)
    .innerJoin(s.productVariants, eq(p.shopPurchaseOrderLines.variantId, s.productVariants.id))
    .innerJoin(s.products, eq(s.productVariants.productId, s.products.id))
    .where(inArray(p.shopPurchaseOrderLines.orderId, orders.map((o: any) => o.id)))
    .orderBy(asc(p.shopPurchaseOrderLines.id));
  return orders.map((o: any) => {
    const mine = lines.filter((l: any) => l.orderId === o.id).map((l: any) => ({
      id: l.id, variantId: l.variantId, item: l.label && l.label !== 'Standard' ? `${l.product} – ${l.label}` : l.product,
      sku: l.sku, qtyOrdered: l.qtyOrdered, qtyReceived: l.qtyReceived, unitCostPaise: l.unitCostPaise ?? null,
    }));
    const costed = mine.every((l: any) => l.unitCostPaise != null);
    return {
      ...o, receivedAt: o.receivedAt ?? null, expectedOn: o.expectedOn ?? null,
      lines: mine,
      totalCostPaise: costed && mine.length ? mine.reduce((n: number, l: any) => n + l.unitCostPaise * l.qtyOrdered, 0) : null,
    };
  });
}

/** Every catalogue item, for choosing what to order. */
export async function itemChoices(db: DB, principal: Principal | null) {
  assertCanAnywhere(principal, 'shop:read');
  const rows = await db.select({
    id: s.productVariants.id, sku: s.productVariants.sku, label: s.productVariants.label,
    stockQty: s.productVariants.stockQty, status: s.productVariants.status, product: s.products.name,
  })
    .from(s.productVariants)
    .innerJoin(s.products, eq(s.productVariants.productId, s.products.id))
    .orderBy(asc(s.products.name), asc(s.productVariants.label))
    .limit(1000);
  return rows.map((r: any) => ({
    id: r.id, sku: r.sku, stockQty: r.stockQty, status: r.status,
    name: r.label && r.label !== 'Standard' ? `${r.product} – ${r.label}` : r.product,
  }));
}
