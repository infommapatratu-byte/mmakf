-- Shop purchasing: the federation shop's suppliers, its purchase orders, and
-- stock received against them.
--
-- The owner's directive (P7): the shop needs suppliers and purchase orders.
-- Stock arrives against an order: receiving adds the quantity received to the
-- item's stock in the same transaction that records the receipt, so every unit
-- on the shelf can be traced to the order it came in on. Cost prices are the
-- federation's own figures, typed by the office, and may be left blank;
-- nothing here invents one.

CREATE TABLE IF NOT EXISTS "shop_suppliers" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "contact_name" text,
  "phone" text,
  "email" text,
  "gstin" text,
  "notes" text,
  "active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_suppliers_name_uk" ON "shop_suppliers" (lower("name"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_purchase_orders" (
  "id" serial PRIMARY KEY NOT NULL,
  "ref" text NOT NULL,
  "supplier_id" integer NOT NULL REFERENCES "shop_suppliers"("id"),
  "status" text NOT NULL DEFAULT 'ordered',
  "expected_on" date,
  "notes" text,
  "ordered_at" timestamp with time zone NOT NULL DEFAULT now(),
  "received_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "cancelled_reason" text,
  "created_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_purchase_orders_status_ck" CHECK ("status" IN ('ordered', 'part_received', 'received', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_purchase_orders_ref_uk" ON "shop_purchase_orders" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_purchase_orders_status_idx" ON "shop_purchase_orders" ("status", "ordered_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_purchase_order_lines" (
  "id" serial PRIMARY KEY NOT NULL,
  "order_id" integer NOT NULL REFERENCES "shop_purchase_orders"("id") ON DELETE CASCADE,
  "variant_id" integer NOT NULL REFERENCES "product_variants"("id"),
  "qty_ordered" integer NOT NULL,
  "qty_received" integer NOT NULL DEFAULT 0,
  "unit_cost_paise" integer,
  CONSTRAINT "shop_po_lines_qty_ck" CHECK ("qty_ordered" > 0 AND "qty_received" >= 0 AND "qty_received" <= "qty_ordered"),
  CONSTRAINT "shop_po_lines_cost_ck" CHECK ("unit_cost_paise" IS NULL OR "unit_cost_paise" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_po_lines_order_idx" ON "shop_purchase_order_lines" ("order_id");
