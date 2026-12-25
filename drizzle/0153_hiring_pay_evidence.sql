-- Pay held against the market, and the parts of a post's pay (owner's
-- specification of 25 December 2026, Hiring.md, Compensation;
-- docs/hiring/CHECKLIST.md R2). The rules are in src/lib/hiring/pay.ts.
--
--   · pay_evidence: one source's range for a comparable role, with its link,
--     the date the source gives, currency, period and confidence. Gathered
--     evidence is 'proposed' and backs nothing until a person with
--     hiring:decide accepts it.
--   · A figure the accepted evidence does not back (none, a single source, out
--     of date, above or below the market) is held: approving it needs a
--     written reason, kept with the figure, and every approval sets the date
--     the figure is next reviewed. Past that date the band shows as stale.
--   · vacancies.pay_components (0149) carries variable pay from zero, its
--     basis, commission, benefits, target and attainable maximum.
--
-- Additive: one new table and four nullable columns. Every statement can run
-- twice.

CREATE TABLE IF NOT EXISTS "pay_evidence" (
  "id" serial PRIMARY KEY,
  "level" text NOT NULL,
  "department_code" text,
  "market" text NOT NULL DEFAULT 'india',
  "role_compared" text NOT NULL,
  "location" text NOT NULL,
  "engagement" text NOT NULL DEFAULT 'full-time',
  "source_name" text NOT NULL,
  "url" text NOT NULL,
  "source_date" text,
  "currency" text NOT NULL,
  "period" text NOT NULL,
  "low_minor" bigint,
  "high_minor" bigint,
  "median_minor" bigint,
  "confidence" text NOT NULL,
  "seen_on" text,
  "note" text,
  "status" text NOT NULL DEFAULT 'proposed',
  "gathered_by" text NOT NULL,
  "gathered_by_user_id" integer,
  "reviewed_by_user_id" integer,
  "reviewed_by_label" text,
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "pay_evidence_status_ck" CHECK ("status" IN ('proposed', 'accepted', 'rejected')),
  CONSTRAINT "pay_evidence_confidence_ck" CHECK ("confidence" IN ('high', 'medium', 'low')),
  CONSTRAINT "pay_evidence_market_ck" CHECK ("market" IN ('india', 'international')),
  CONSTRAINT "pay_evidence_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "pay_evidence_url_ck" CHECK ("url" ~ '^https?://'),
  CONSTRAINT "pay_evidence_amount_ck" CHECK ("low_minor" IS NOT NULL OR "high_minor" IS NOT NULL),
  CONSTRAINT "pay_evidence_range_ck" CHECK ("low_minor" IS NULL OR "high_minor" IS NULL OR "low_minor" <= "high_minor"),
  CONSTRAINT "pay_evidence_positive_ck" CHECK (coalesce("low_minor", 0) >= 0 AND coalesce("high_minor", 0) >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_evidence_band_idx" ON "pay_evidence" ("level", "department_code", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pay_evidence_source_uk" ON "pay_evidence" ("level", (coalesce("department_code", '')), "url", "role_compared", "location");
--> statement-breakpoint
ALTER TABLE "recruitment_pay_scales" ADD COLUMN IF NOT EXISTS "review_by" date;
--> statement-breakpoint
ALTER TABLE "recruitment_pay_scales" ADD COLUMN IF NOT EXISTS "approval_reason" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "salary_review_by" date;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "salary_approval_reason" text;
