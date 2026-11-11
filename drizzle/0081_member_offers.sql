-- Coupons and scholarships at a member's own checkout (src/db/offers.ts).
--
-- Coupons reuse the discount tables of 0018 (a policy, a rule, a code); until
-- now a redemption could only belong to an institutional quotation. A coupon
-- used on a member's order is recorded against that order, once per code.
-- Scholarships reuse the concession tables of 0018: an award is an approved
-- concession application for one person.
--
-- Each order keeps what reduced it, frozen with the order, so the receipt can
-- say so without reading the offer again.
ALTER TABLE "discount_redemptions" ADD COLUMN IF NOT EXISTS "order_id" integer REFERENCES "orders"("id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discount_redemptions_order_uk" ON "discount_redemptions" ("code_id", "order_id") WHERE "order_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "reductions" jsonb;
