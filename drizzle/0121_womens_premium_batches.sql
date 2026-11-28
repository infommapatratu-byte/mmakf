-- Women's Self-Defence: the Premium Small-Batch option (owner, 28 November 2026).
--
-- A NEW offering, administratively controlled: at most six participants,
-- women-only, with a female instructor. An enquiry records where and when a
-- woman wants to train and how many would join; the office forms a batch only
-- where a female instructor from the register and a venue are available,
-- approves it, and only then confirms places. Nothing enrols automatically,
-- and the premium fee is payable only by someone with a confirmed place in an
-- approved batch (src/db/public-fees.ts). Standard and one-to-one are unchanged.

CREATE TABLE IF NOT EXISTS "premium_batches" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "programme" text NOT NULL DEFAULT 'womens-self-defence' CHECK ("programme" IN ('womens-self-defence')),
  "city" text NOT NULL,
  "venue" text,
  "schedule" text,
  "starts_on" date,
  "instructor_person_id" integer REFERENCES "persons"("id"),
  "capacity" integer NOT NULL DEFAULT 6 CHECK ("capacity" BETWEEN 1 AND 6),
  "status" text NOT NULL DEFAULT 'proposed' CHECK ("status" IN ('proposed', 'approved', 'closed', 'cancelled')),
  "notes" text,
  "approved_by_user_id" integer REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "created_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "premium_batches_ref_uk" ON "premium_batches" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_batches_status_idx" ON "premium_batches" ("programme", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "premium_enquiries" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "programme" text NOT NULL DEFAULT 'womens-self-defence' CHECK ("programme" IN ('womens-self-defence')),
  "name" text NOT NULL,
  "phone" text NOT NULL,
  "email" text,
  "user_id" integer REFERENCES "users"("id"),
  "city" text NOT NULL,
  "area" text,
  "preferred_days" text,
  "preferred_times" text,
  "participants" integer NOT NULL CHECK ("participants" BETWEEN 1 AND 6),
  "notes" text,
  "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new', 'placed', 'confirmed', 'declined', 'withdrawn')),
  "batch_id" integer REFERENCES "premium_batches"("id"),
  "decision_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "premium_enquiries_ref_uk" ON "premium_enquiries" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_enquiries_status_idx" ON "premium_enquiries" ("programme", "status", "city");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_enquiries_batch_idx" ON "premium_enquiries" ("batch_id");
