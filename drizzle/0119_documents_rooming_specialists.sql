-- Filling the open spaces (owner, 28 November 2026: "build whole all these …
-- understanding the best existing algorithm, and also in open spaces in each
-- logic").
--
--   private_files            documents and attachments, kept in the database
--                            and served only to their owner and the desk. The
--                            public media store refuses confidential files by
--                            design (src/lib/blob-store.ts), so they live here.
--   rooming_assignments      who sleeps in which room of a confirmed booking
--                            (best-fit decreasing, src/lib/algorithms.ts).
--   event_vehicles,
--   trip_assignments         a transport provider's vehicles and the seats
--                            given to each travel request (first-fit decreasing).
--   hotel_room_blocks.rate_minor, provider_statements
--                            the hotel's own rate as a number, and an itemised
--                            statement per confirmed booking with its payment
--                            recorded — kept apart from every athlete fee.
--   delegation_meal_choices  what a delegation actually eats, for the meal count.
--   specialists, consultation_requests
--                            verified specialists, consultations billed only at
--                            a rate the federation approved, rated only by the
--                            person who had the consultation.
--   support_tickets.guest_token_hash
--                            support for people without an account, reached
--                            only through the secret link they were given.

CREATE TABLE IF NOT EXISTS "private_files" (
  "id" serial PRIMARY KEY,
  "owner_kind" text NOT NULL CHECK ("owner_kind" IN ('service_provider', 'support_ticket', 'specialist')),
  "owner_id" integer NOT NULL,
  "purpose" text NOT NULL,
  "filename" text NOT NULL,
  "content_type" text NOT NULL,
  "size" integer NOT NULL CHECK ("size" BETWEEN 1 AND 2097152),
  "sha256" text NOT NULL,
  "bytes" bytea NOT NULL,
  "uploaded_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "private_files_owner_idx" ON "private_files" ("owner_kind", "owner_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rooming_assignments" (
  "id" serial PRIMARY KEY,
  "reservation_id" integer NOT NULL REFERENCES "accommodation_reservations"("id"),
  "room_no" integer NOT NULL CHECK ("room_no" >= 1),
  "person_id" integer NOT NULL REFERENCES "persons"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rooming_assignments_person_uk" ON "rooming_assignments" ("reservation_id", "person_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_vehicles" (
  "id" serial PRIMARY KEY,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "provider_id" integer NOT NULL REFERENCES "service_providers"("id"),
  "label" text NOT NULL,
  "seats" integer NOT NULL CHECK ("seats" BETWEEN 1 AND 100),
  "driver_name" text,
  "driver_phone" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_vehicles_event_idx" ON "event_vehicles" ("event_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trip_assignments" (
  "id" serial PRIMARY KEY,
  "travel_request_id" integer NOT NULL REFERENCES "event_travel_requests"("id"),
  "vehicle_id" integer NOT NULL REFERENCES "event_vehicles"("id"),
  "seats" integer NOT NULL CHECK ("seats" >= 1),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_assignments_vehicle_idx" ON "trip_assignments" ("vehicle_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_assignments_request_idx" ON "trip_assignments" ("travel_request_id");
--> statement-breakpoint
ALTER TABLE "hotel_room_blocks" ADD COLUMN IF NOT EXISTS "rate_minor" integer CHECK ("rate_minor" >= 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_statements" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "provider_id" integer NOT NULL REFERENCES "service_providers"("id"),
  "reservation_id" integer REFERENCES "accommodation_reservations"("id"),
  "description" text NOT NULL,
  "quantity" integer NOT NULL CHECK ("quantity" >= 1),
  "unit_minor" integer NOT NULL CHECK ("unit_minor" >= 0),
  "amount_minor" integer NOT NULL CHECK ("amount_minor" >= 0),
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL DEFAULT 'issued' CHECK ("status" IN ('issued', 'paid', 'void')),
  "paid_reference" text,
  "paid_at" timestamp with time zone,
  "recorded_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_statements_ref_uk" ON "provider_statements" ("ref");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_statements_reservation_uk" ON "provider_statements" ("reservation_id") WHERE "reservation_id" IS NOT NULL AND "status" <> 'void';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delegation_meal_choices" (
  "id" serial PRIMARY KEY,
  "delegation_id" integer NOT NULL REFERENCES "delegations"("id"),
  "vegetarian" integer NOT NULL DEFAULT 0 CHECK ("vegetarian" >= 0),
  "non_vegetarian" integer NOT NULL DEFAULT 0 CHECK ("non_vegetarian" >= 0),
  "jain" integer NOT NULL DEFAULT 0 CHECK ("jain" >= 0),
  "vegan" integer NOT NULL DEFAULT 0 CHECK ("vegan" >= 0),
  "notes" text,
  "updated_by_user_id" integer REFERENCES "users"("id"),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delegation_meal_choices_uk" ON "delegation_meal_choices" ("delegation_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "specialists" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "display_name" text NOT NULL,
  "discipline" text NOT NULL CHECK ("discipline" IN ('coaching', 'kata', 'kumite', 'refereeing', 'sports_science', 'strength_conditioning', 'physiotherapy', 'nutrition', 'sport_psychology', 'first_aid')),
  "credentials" text NOT NULL,
  "bio" text,
  "languages" text,
  "city" text,
  "state" text,
  "modes" text NOT NULL CHECK ("modes" IN ('online', 'in_person', 'both')),
  "rate_minor" integer CHECK ("rate_minor" >= 0),
  "rate_status" text NOT NULL DEFAULT 'proposed' CHECK ("rate_status" IN ('proposed', 'approved')),
  "rate_approved_by_user_id" integer REFERENCES "users"("id"),
  "rate_approved_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied', 'verified', 'rejected', 'suspended')),
  "decision_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "specialists_ref_uk" ON "specialists" ("ref");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "specialists_one_per_user_uk" ON "specialists" ("user_id") WHERE "status" <> 'rejected';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "specialists_status_idx" ON "specialists" ("status", "discipline");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consultation_requests" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "specialist_id" integer NOT NULL REFERENCES "specialists"("id"),
  "requester_user_id" integer NOT NULL REFERENCES "users"("id"),
  "topic" text NOT NULL,
  "details" text,
  "mode" text NOT NULL CHECK ("mode" IN ('online', 'in_person')),
  "preferred_times" text,
  "status" text NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'accepted', 'declined', 'completed', 'cancelled')),
  "scheduled_at" timestamp with time zone,
  "meeting_note" text,
  "amount_minor" integer CHECK ("amount_minor" >= 0),
  "billing_status" text NOT NULL DEFAULT 'not_billed' CHECK ("billing_status" IN ('not_billed', 'invoiced', 'paid', 'waived')),
  "invoice_ref" text,
  "paid_reference" text,
  "paid_at" timestamp with time zone,
  "rating" integer CHECK ("rating" BETWEEN 1 AND 5),
  "review" text,
  "rated_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consultation_requests_ref_uk" ON "consultation_requests" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultation_requests_specialist_idx" ON "consultation_requests" ("specialist_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultation_requests_requester_idx" ON "consultation_requests" ("requester_user_id");
--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN IF NOT EXISTS "guest_token_hash" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "support_tickets_guest_token_uk" ON "support_tickets" ("guest_token_hash") WHERE "guest_token_hash" IS NOT NULL;
