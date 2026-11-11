-- 0077 — shop stock is offered only once the office has counted it.
--
-- The institutional audit brief (11 November 2026): "Do not display unverified
-- stock availability." Every product imported from the published catalogue
-- started with a placeholder quantity of 20 (OPENING_STOCK in
-- src/db/federation-shop.ts); the shop offered all of it for sale as if it were
-- on the shelf.
--
-- stock_counted_at is when the office last confirmed the quantity. Every row
-- that exists today is left NULL — not counted — because nothing records which
-- quantities were ever counted. A variant the office adds from now on carries
-- the time it was entered (the default); the catalogue import sets NULL
-- explicitly. The public shop and the order code offer only counted variants.
ALTER TABLE "product_variants" ADD COLUMN "stock_counted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_variants" ALTER COLUMN "stock_counted_at" SET DEFAULT now();
