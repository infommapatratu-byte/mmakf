// The federation shop's suppliers and purchase orders (drizzle/0070_shop_purchasing.sql).
// Imported directly by src/db/shop-purchasing.ts; not re-exported from schema.ts.
import { pgTable, serial, text, boolean, integer, timestamp, date } from 'drizzle-orm/pg-core';

export const shopSuppliers = pgTable('shop_suppliers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  gstin: text('gstin'),
  notes: text('notes'),
  active: boolean('active').notNull().default(true),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shopPurchaseOrders = pgTable('shop_purchase_orders', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  supplierId: integer('supplier_id').notNull(),
  status: text('status').notNull().default('ordered'), // ordered | part_received | received | cancelled
  expectedOn: date('expected_on'),
  notes: text('notes'),
  orderedAt: timestamp('ordered_at', { withTimezone: true }).notNull().defaultNow(),
  receivedAt: timestamp('received_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelledReason: text('cancelled_reason'),
  createdByUserId: integer('created_by_user_id'),
});

export const shopPurchaseOrderLines = pgTable('shop_purchase_order_lines', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id').notNull(),
  variantId: integer('variant_id').notNull(),
  qtyOrdered: integer('qty_ordered').notNull(),
  qtyReceived: integer('qty_received').notNull().default(0),
  unitCostPaise: integer('unit_cost_paise'),
});
