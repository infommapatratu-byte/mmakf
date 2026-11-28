-- Event operations: service providers, accommodation, travel, accreditation
-- and incidents, all on the event master record (competition_events).
--
-- Owner's brief, 28 November 2026 ("National event operations, vendor and
-- logistics management system"): vendors, hotels, transport, caterers, medical,
-- security, venues and media register and are verified; a hotel publishes room
-- inventory and receives booking requests without overbooking; a delegation
-- manager manages accommodation and transport; one dashboard per event; role-
-- specific QR accreditation with validity, revocation and check-in history.
--
-- One provider table for every kind (kind-specific details in `details`), so a
-- provider is one record however many events it serves — no second
-- registration system. No money moves here: rates are the provider's own
-- statement, and charges stay out of the athlete fee system.

CREATE TABLE IF NOT EXISTS "service_providers" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('vendor', 'hotel', 'transport', 'catering', 'medical', 'security', 'venue', 'media')),
  "subtype" text,
  "legal_name" text NOT NULL,
  "trading_name" text,
  "representative_name" text NOT NULL,
  "contact_email" text,
  "contact_phone" text NOT NULL,
  "address" text,
  "city" text NOT NULL,
  "state" text,
  "registration_no" text,
  "gstin" text,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "documents" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "documents_expire_on" date,
  "status" text NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied', 'approved', 'rejected', 'suspended')),
  "decision_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "applicant_user_id" integer NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_providers_ref_uk" ON "service_providers" ("ref");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_providers_one_per_kind_uk" ON "service_providers" ("applicant_user_id", "kind") WHERE "status" <> 'rejected';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_providers_kind_status_idx" ON "service_providers" ("kind", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_provider_assignments" (
  "id" serial PRIMARY KEY,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "provider_id" integer NOT NULL REFERENCES "service_providers"("id"),
  "scope" text NOT NULL,
  "status" text NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'approved', 'declined', 'withdrawn')),
  "decision_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_provider_assignments_uk" ON "event_provider_assignments" ("event_id", "provider_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hotel_room_blocks" (
  "id" serial PRIMARY KEY,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "provider_id" integer NOT NULL REFERENCES "service_providers"("id"),
  "room_type" text NOT NULL CHECK ("room_type" IN ('single', 'double', 'triple', 'shared')),
  "beds_per_room" integer NOT NULL CHECK ("beds_per_room" BETWEEN 1 AND 12),
  "rooms_total" integer NOT NULL CHECK ("rooms_total" BETWEEN 1 AND 5000),
  "rooms_held" integer NOT NULL DEFAULT 0,
  "rate_text" text,
  "meals" text,
  "policies" text,
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'closed')),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "hotel_room_blocks_held_ck" CHECK ("rooms_held" >= 0 AND "rooms_held" <= "rooms_total")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hotel_room_blocks_event_idx" ON "hotel_room_blocks" ("event_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "accommodation_reservations" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "block_id" integer NOT NULL REFERENCES "hotel_room_blocks"("id"),
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "delegation_id" integer REFERENCES "delegations"("id"),
  "requested_by_user_id" integer NOT NULL REFERENCES "users"("id"),
  "rooms" integer NOT NULL CHECK ("rooms" BETWEEN 1 AND 500),
  "guests" integer NOT NULL CHECK ("guests" BETWEEN 1 AND 5000),
  "check_in" date NOT NULL,
  "check_out" date NOT NULL,
  "note" text,
  "status" text NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'confirmed', 'declined', 'cancelled')),
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "accommodation_reservations_dates_ck" CHECK ("check_out" > "check_in")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "accommodation_reservations_ref_uk" ON "accommodation_reservations" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accommodation_reservations_event_idx" ON "accommodation_reservations" ("event_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accommodation_reservations_block_idx" ON "accommodation_reservations" ("block_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_travel_requests" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "delegation_id" integer REFERENCES "delegations"("id"),
  "requested_by_user_id" integer NOT NULL REFERENCES "users"("id"),
  "kind" text NOT NULL CHECK ("kind" IN ('arrival', 'departure', 'airport_transfer', 'rail_transfer', 'local_transport')),
  "travel_date" date NOT NULL,
  "travel_time" text,
  "from_place" text NOT NULL,
  "to_place" text NOT NULL,
  "headcount" integer NOT NULL CHECK ("headcount" BETWEEN 1 AND 5000),
  "note" text,
  "status" text NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'arranged', 'cancelled')),
  "provider_id" integer REFERENCES "service_providers"("id"),
  "arranged_note" text,
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_travel_requests_ref_uk" ON "event_travel_requests" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_travel_requests_event_idx" ON "event_travel_requests" ("event_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_accreditations" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "token" text NOT NULL,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "category" text NOT NULL CHECK ("category" IN ('athlete', 'coach', 'referee', 'judge', 'delegation_manager', 'vendor', 'hotel', 'transport', 'volunteer', 'medical', 'security', 'media', 'guest', 'staff')),
  "holder_name" text NOT NULL,
  "person_id" integer REFERENCES "persons"("id"),
  "provider_id" integer REFERENCES "service_providers"("id"),
  "delegation_id" integer REFERENCES "delegations"("id"),
  "zones" jsonb NOT NULL,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_to" timestamp with time zone NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'revoked')),
  "revoked_reason" text,
  "revoked_at" timestamp with time zone,
  "issued_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "event_accreditations_window_ck" CHECK ("valid_to" > "valid_from")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_accreditations_token_uk" ON "event_accreditations" ("token");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_accreditations_ref_uk" ON "event_accreditations" ("ref");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_accreditations_one_per_person_uk" ON "event_accreditations" ("event_id", "person_id") WHERE "person_id" IS NOT NULL AND "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_accreditations_event_idx" ON "event_accreditations" ("event_id", "category");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "accreditation_checkins" (
  "id" serial PRIMARY KEY,
  "accreditation_id" integer NOT NULL REFERENCES "event_accreditations"("id"),
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "zone" text NOT NULL,
  "gate" text,
  "result" text NOT NULL CHECK ("result" IN ('admitted', 'refused')),
  "reason" text,
  "by_user_id" integer REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accreditation_checkins_idx" ON "accreditation_checkins" ("accreditation_id", "at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_incidents" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "kind" text NOT NULL CHECK ("kind" IN ('medical', 'security', 'venue', 'transport', 'accommodation', 'catering', 'other')),
  "severity" text NOT NULL CHECK ("severity" IN ('low', 'medium', 'high', 'critical')),
  "summary" text NOT NULL,
  "location" text,
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'closed')),
  "reported_by_user_id" integer REFERENCES "users"("id"),
  "closed_note" text,
  "closed_by_user_id" integer REFERENCES "users"("id"),
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_incidents_ref_uk" ON "event_incidents" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_incidents_event_idx" ON "event_incidents" ("event_id", "status");
