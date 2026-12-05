-- Office activity alerts (owner, 5 December 2026: "no notification comes when
-- there is any activity"). One row for each thing the office should hear
-- about: a new order, a payment, an application, an enquiry, a support ticket.
-- The unique key makes the five-minute scan (src/db/office-alerts.ts)
-- idempotent, so each activity is announced exactly once.
CREATE TABLE IF NOT EXISTS "office_alerts" (
  "id" serial PRIMARY KEY,
  "source" text NOT NULL,
  "entity_id" integer NOT NULL,
  "scope" text NOT NULL DEFAULT 'mmakf',
  "title" text NOT NULL,
  "url" text,
  "occurred_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "office_alerts_scope_check" CHECK ("scope" IN ('mmakf', 'kin')),
  CONSTRAINT "office_alerts_source_entity" UNIQUE ("source", "entity_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "office_alerts_created_idx" ON "office_alerts" ("created_at" DESC);
