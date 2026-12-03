-- Karate India Network (karate.net.in): enquiries and applications sent from
-- its public pages (owner, 3 December 2026: "Every application and enquiry
-- must have a real backend workflow"). One table for every kind (corporate,
-- education, Launch & Growth, partnership, sponsorship, CSR, affiliation,
-- programme, network listing, opportunity, contact), each with its own
-- whitelisted answers in "details". Additive: a new table, nothing existing
-- changes. KIN's own administrators answer them (src/db/kin-enquiries.ts).
CREATE TABLE IF NOT EXISTS "kin_enquiries" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL UNIQUE,
  "kind" text NOT NULL CHECK ("kind" IN ('corporate', 'institutional', 'education', 'launch', 'partnership', 'sponsorship', 'csr', 'affiliation', 'programme', 'network', 'opportunity', 'contact')),
  "topic" text,
  "organisation" text,
  "contact_name" text NOT NULL,
  "designation" text,
  "email" text,
  "phone" text,
  "city" text,
  "state" text,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "message" text,
  "consent" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new', 'in_progress', 'proposal_sent', 'won', 'closed', 'spam')),
  "assigned_user_id" integer REFERENCES "users"("id"),
  "office_note" text,
  "source_path" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "kin_enquiries_reachable" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kin_enquiries_status_idx" ON "kin_enquiries" ("status", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kin_enquiries_kind_idx" ON "kin_enquiries" ("kind", "created_at" DESC);
