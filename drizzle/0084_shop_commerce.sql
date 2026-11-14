-- The international federation shop (owner's briefs of 12 November 2026):
-- regional and country prices, currencies, international delivery, taxes and
-- customs, payment methods per currency, verified-buyer reviews and questions,
-- privacy-safe shop statistics, merchandising, checkout reminders by consent,
-- and the review record for the buying guides.
--
-- STRUCTURE ONLY, AND NO PRICE. Every multiplier, country price, exchange rate,
-- shipping rate and tax rate is entered by the office in production; none is
-- written here, because this repository is public and because a price nobody
-- approved must not exist. The rows added are reference data: the brief's
-- region NAMES, and ISO 4217 facts for the currencies it names that 0016 did
-- not seed (inactive, as 0016 seeds them).

INSERT INTO "currencies" ("code", "numeric_code", "name", "symbol", "minor_unit", "is_active", "notes") VALUES
	('IDR', '360', 'Indonesian rupiah', 'Rp', 2, false, NULL),
	('ZAR', '710', 'South African rand', 'R', 2, false, NULL),
	('KES', '404', 'Kenyan shilling', 'KSh', 2, false, NULL),
	('NGN', '566', 'Nigerian naira', '₦', 2, false, NULL),
	('GHS', '936', 'Ghanaian cedi', 'GH₵', 2, false, NULL),
	('EGP', '818', 'Egyptian pound', 'E£', 2, false, NULL),
	('MAD', '504', 'Moroccan dirham', 'MAD ', 2, false, NULL),
	('BRL', '986', 'Brazilian real', 'R$', 2, false, NULL),
	('MXN', '484', 'Mexican peso', 'MX$', 2, false, NULL),
	('NZD', '554', 'New Zealand dollar', 'NZ$', 2, false, NULL)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_regions" (
  "code" text PRIMARY KEY,
  "name" text NOT NULL,
  "multiplier_ppm" integer CHECK ("multiplier_ppm" IS NULL OR "multiplier_ppm" > 0),
  "min_multiplier_ppm" integer,
  "max_multiplier_ppm" integer,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_regions_range" CHECK ("min_multiplier_ppm" IS NULL OR "max_multiplier_ppm" IS NULL OR "min_multiplier_ppm" <= "max_multiplier_ppm")
);
--> statement-breakpoint
INSERT INTO "shop_regions" ("code", "name") VALUES
	('india', 'India'),
	('asia', 'Other Asian countries'),
	('africa', 'African countries'),
	('europe', 'European countries'),
	('north-america', 'USA and Canada'),
	('latin-america', 'Latin America'),
	('oceania', 'Australia and New Zealand')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_countries" (
  "code" text PRIMARY KEY CHECK ("code" ~ '^[A-Z]{2}$'),
  "name" text NOT NULL,
  "region_code" text NOT NULL REFERENCES "shop_regions"("code"),
  "currency_code" text NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL CHECK ("status" IN ('draft', 'published', 'paused')),
  "multiplier_ppm" integer CHECK ("multiplier_ppm" IS NULL OR "multiplier_ppm" > 0),
  "fx_buffer_bps" integer DEFAULT 0 NOT NULL CHECK ("fx_buffer_bps" >= 0 AND "fx_buffer_bps" <= 5000),
  "price_step_minor" integer CHECK ("price_step_minor" IS NULL OR "price_step_minor" > 0),
  "incoterm" text DEFAULT 'DAP' NOT NULL CHECK ("incoterm" IN ('DAP', 'DDP')),
  "import_tax_bps" integer CHECK ("import_tax_bps" IS NULL OR ("import_tax_bps" >= 0 AND "import_tax_bps" <= 10000)),
  "tax_note" text,
  "shipping_base_paise" integer CHECK ("shipping_base_paise" IS NULL OR "shipping_base_paise" >= 0),
  "shipping_per_kg_paise" integer CHECK ("shipping_per_kg_paise" IS NULL OR "shipping_per_kg_paise" >= 0),
  "insurance_bps" integer DEFAULT 0 NOT NULL CHECK ("insurance_bps" >= 0 AND "insurance_bps" <= 2000),
  "carrier" text,
  "transit_days_min" integer,
  "transit_days_max" integer,
  "postal_pattern" text,
  "providers" text[] DEFAULT '{}' NOT NULL,
  "shipping_confirmed_at" timestamp with time zone,
  "shipping_confirmed_by_user_id" integer REFERENCES "users"("id"),
  "shipping_confirmed_note" text,
  "payment_confirmed_at" timestamp with time zone,
  "payment_confirmed_by_user_id" integer REFERENCES "users"("id"),
  "payment_confirmed_note" text,
  "published_at" timestamp with time zone,
  "published_by_user_id" integer REFERENCES "users"("id"),
  "faq" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_countries_ddp_rate" CHECK ("incoterm" <> 'DDP' OR "import_tax_bps" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_country_prices" (
  "country_code" text NOT NULL REFERENCES "shop_countries"("code"),
  "variant_id" integer NOT NULL REFERENCES "product_variants"("id"),
  "price_minor" bigint NOT NULL CHECK ("price_minor" > 0),
  "set_by_user_id" integer REFERENCES "users"("id"),
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("country_code", "variant_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_payment_methods" (
  "provider" text PRIMARY KEY,
  "enabled" boolean DEFAULT false NOT NULL,
  "currencies" text[] DEFAULT '{}' NOT NULL,
  "tested_at" timestamp with time zone,
  "tested_by_user_id" integer REFERENCES "users"("id"),
  "tested_note" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_payment_methods_tested" CHECK (NOT "enabled" OR "tested_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "shipping_weight_g" integer;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "package_cm" jsonb;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tags" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "featured" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "presentment" jsonb;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "reminder_consent" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "reminder_sent_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_reviews" (
  "id" serial PRIMARY KEY,
  "product_id" integer NOT NULL REFERENCES "products"("id"),
  "order_id" integer NOT NULL REFERENCES "orders"("id"),
  "person_id" integer REFERENCES "persons"("id"),
  "rating" integer NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
  "title" text,
  "body" text NOT NULL,
  "display_name" text NOT NULL,
  "photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "moderated_by_user_id" integer REFERENCES "users"("id"),
  "moderated_at" timestamp with time zone,
  "moderation_note" text,
  "response" text,
  "response_by" text,
  "response_at" timestamp with time zone,
  "helpful_count" integer DEFAULT 0 NOT NULL,
  "report_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_reviews_order_product_uk" ON "shop_reviews" ("order_id", "product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_reviews_product_idx" ON "shop_reviews" ("product_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_questions" (
  "id" serial PRIMARY KEY,
  "product_id" integer NOT NULL REFERENCES "products"("id"),
  "question" text NOT NULL,
  "asker_name" text,
  "asker_email" text,
  "status" text DEFAULT 'pending' NOT NULL CHECK ("status" IN ('pending', 'answered', 'rejected')),
  "answer" text,
  "answered_by_user_id" integer REFERENCES "users"("id"),
  "answered_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_questions_product_idx" ON "shop_questions" ("product_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_events" (
  "id" bigserial PRIMARY KEY,
  "event" text NOT NULL,
  "product_id" integer,
  "query" text,
  "value" text,
  "country" text,
  "source" text,
  "landing" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_events_created_idx" ON "shop_events" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_events_event_idx" ON "shop_events" ("event", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_settings" (
  "key" text PRIMARY KEY,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_campaigns" (
  "id" serial PRIMARY KEY,
  "name" text NOT NULL,
  "message" text NOT NULL,
  "coupon_code" text,
  "link_url" text,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "countries" text[] DEFAULT '{}' NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_campaigns_window" CHECK ("starts_at" < "ends_at")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_relations" (
  "id" serial PRIMARY KEY,
  "from_product_id" integer NOT NULL REFERENCES "products"("id"),
  "to_product_id" integer NOT NULL REFERENCES "products"("id"),
  "kind" text DEFAULT 'related' NOT NULL CHECK ("kind" IN ('related', 'bundle')),
  "reason" text NOT NULL,
  "rank" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "shop_relations_not_self" CHECK ("from_product_id" <> "to_product_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_relations_uk" ON "shop_relations" ("from_product_id", "to_product_id", "kind");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_synonyms" (
  "id" serial PRIMARY KEY,
  "term" text NOT NULL,
  "means" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_user_id" integer REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_synonyms_term_uk" ON "shop_synonyms" ("term");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guide_reviews" (
  "slug" text PRIMARY KEY,
  "status" text NOT NULL CHECK ("status" IN ('in_review', 'published', 'archived')),
  "content_hash" text NOT NULL,
  "editor_name" text,
  "editor_user_id" integer REFERENCES "users"("id"),
  "editor_checked_at" timestamp with time zone,
  "reviewer_name" text,
  "reviewer_qualification" text,
  "reviewer_user_id" integer REFERENCES "users"("id"),
  "published_at" timestamp with time zone,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "guide_reviews_published_has_reviewer" CHECK (
    "status" <> 'published' OR ("reviewer_name" IS NOT NULL AND "reviewer_qualification" IS NOT NULL AND "published_at" IS NOT NULL)
  )
);
