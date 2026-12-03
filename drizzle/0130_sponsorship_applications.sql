-- Applications for a sponsorship or partnership of an event (owner, 3 December
-- 2026: dedicated pages for each sponsorship, with what the sponsor gets, the
-- payment and the forms). One row per application sent from a package's page
-- (/national-karate-league/<code>/sponsorship/<package>). Additive: a new table,
-- nothing existing changes.
--
-- The office answers each one on /admin/sponsors: in discussion, agreed or
-- declined. Agreeing does not put anybody on the event page; a sponsor is shown
-- only when the office adds and publishes it there (event_sponsors, 0127).
CREATE TABLE IF NOT EXISTS "sponsorship_applications" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL UNIQUE,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "package_id" integer REFERENCES "sponsorship_packages"("id"),
  "category" text NOT NULL,
  -- In a partner category (food, hotel, travel...): the official partner, a
  -- co-sponsor or an associate of that category (owner, 3 December 2026).
  "tier" text CHECK ("tier" IS NULL OR "tier" IN ('official', 'co_sponsor', 'associate')),
  "package_title" text NOT NULL,
  "organisation" text NOT NULL,
  "contact_name" text NOT NULL,
  "designation" text,
  "email" text,
  "phone" text NOT NULL,
  "city" text,
  "website" text,
  "industry" text,
  "gstin" text,
  "contribution" text CHECK ("contribution" IS NULL OR "contribution" IN ('cash', 'in_kind', 'both')),
  "budget" text,
  "objectives" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "message" text,
  -- The applicant's own key to their application: it opens the confirmation
  -- payment (src/db/sponsorship-applications.ts). Random; never shown to anyone else.
  "access_token" text,
  "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new', 'in_discussion', 'agreed', 'declined', 'withdrawn')),
  "office_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sponsorship_applications_event_idx" ON "sponsorship_applications" ("event_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sponsorship_applications_phone_idx" ON "sponsorship_applications" ("phone", "package_id");--> statement-breakpoint
-- A published sponsor's level inside its category: the official partner (or
-- NULL, as every sponsor published before this), a co-sponsor or an associate.
-- "We can have associate and co-sponsor in each category" (owner, 3 December 2026).
ALTER TABLE "event_sponsors" ADD COLUMN IF NOT EXISTS "tier" text;--> statement-breakpoint
ALTER TABLE "event_sponsors" DROP CONSTRAINT IF EXISTS "event_sponsors_tier_check";--> statement-breakpoint
ALTER TABLE "event_sponsors" ADD CONSTRAINT "event_sponsors_tier_check" CHECK ("tier" IS NULL OR "tier" IN ('official', 'co_sponsor', 'associate'));
