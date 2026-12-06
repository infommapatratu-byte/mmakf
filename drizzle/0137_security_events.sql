-- Security events (owner's security directive, 6 December 2026): failed and
-- locked sign-ins, two-step sign-in failures, set-ups, resets and recovery
-- codes used, sign-ins to privileged accounts from a new network, and the
-- incidents the five-minute watch raises from them. Read at /admin/security;
-- critical ones alert the office at once (src/db/security-events.ts).
-- Nothing secret is stored: no password, code or token; an email typed at a
-- failed sign-in is kept masked, with a hash to group attempts.
CREATE TABLE IF NOT EXISTS "security_events" (
  "id" serial PRIMARY KEY,
  "kind" text NOT NULL,
  "severity" text NOT NULL,
  "user_id" integer,
  "subject" text,
  "subject_hash" text,
  "ip" text,
  "detail" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "security_events_severity_check" CHECK ("severity" IN ('info', 'low', 'medium', 'high', 'critical'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_events_created_idx" ON "security_events" ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_events_kind_created_idx" ON "security_events" ("kind", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_events_user_idx" ON "security_events" ("user_id", "created_at" DESC);
