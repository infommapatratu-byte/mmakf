-- Hiring: seats, the publication gate, pausing and holds, internship terms.
--
-- Owner's specification of 25 December 2026 (Hiring.md) and decisions H-1 to
-- H-4 (docs/hiring/CHECKLIST.md). The rules themselves are in
-- src/lib/hiring/policy.ts; this migration gives them somewhere to live:
--
--   · vacancies.org — which product hires (mmakf or kin); one desk, two tenants.
--   · vacancies.pay_kind — paid, unpaid or paid by milestone. Unpaid is said
--     on the post's page in the first lines, never in small print.
--   · internship terms — length in months, hours a week (40 for an
--     internship, training included), learning goals; and for every post the
--     schedule, the acceptance criteria and the named supervisor that the
--     publication gate asks for.
--   · vacancy_readiness — the four confirmations (work, supervision, budget,
--     compliance), append-only: the latest row per aspect is the state.
--   · pause, compliance hold and closure, each with its reason and who did it.
--     A post recruits until its headcount joins or an authorised person closes
--     it; time alone never closes it.
--   · seats — job_offers.vacancy_id, so a seat is counted where it is held. An
--     issued offer reserves a seat until it is answered or lapses; an accepted
--     offer holds it until the employment ends. A trigger refuses an offer
--     that would take more seats than the post has, inside the transaction
--     that makes it, with the post's row locked: two approvers pressing at
--     once cannot both have the last seat.
--   · job_applications.waitlisted_at — selected, waiting for a seat to free.
--   · job_applications.terms_snapshot — what the post said when they applied,
--     so a later change of terms never changes the terms someone applied on.
--
-- Additive only: new columns with defaults, new tables, two triggers, and one
-- backfill (posts closed before this release were closed by a person). Nothing
-- is dropped or rewritten; the data changes are in 0151 and 0152. Every
-- statement can run twice.

ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "org" text NOT NULL DEFAULT 'mmakf';
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "pay_kind" text NOT NULL DEFAULT 'paid';
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "specialisation_code" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "policy_listing" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "duration_min_months" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "duration_max_months" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "hours_per_week" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "training_hours_per_week" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "schedule" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "acceptance_criteria" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "learning_goals" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "supervisor_name" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "supervisor_user_id" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "paused_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "pause_reason" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "hold_reason" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "held_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "closed_reason" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "closed_by_user_id" integer;
--> statement-breakpoint
-- An authorised person's closure stays closed: an automatic reopening never undoes it.
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "closed_manually" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Until this release only a person closed a post or marked it filled ("Close",
-- "Mark filled"), so every post already closed or filled was closed by hand
-- and nothing reopens it by itself. closed_at is new here too, so a post the
-- desk fills automatically later (closed_at set) is never caught by this.
-- migration-safety: one UPDATE with a WHERE clause; nothing is dropped.
UPDATE "vacancies" SET "closed_manually" = true
WHERE "status" IN ('closed', 'filled') AND NOT "closed_manually" AND "closed_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "merged_into_vacancy_id" integer;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "cohort_label" text;
--> statement-breakpoint
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "cohort_starts_on" date;
--> statement-breakpoint
-- R2: fixed, variable (from zero), commission, benefits, target, attainable maximum.
ALTER TABLE "vacancies" ADD COLUMN IF NOT EXISTS "pay_components" jsonb;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_org_ck" CHECK ("org" IN ('mmakf', 'kin'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_pay_kind_ck" CHECK ("pay_kind" IN ('paid', 'unpaid', 'milestone'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
-- An internship is exactly 40 hours a week and 3 to 6 months long, whenever those are set.
-- Each constraint is added once: run again, it is left as it is.
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_internship_hours_ck"
    CHECK ("level" IS DISTINCT FROM 'internship' OR "hours_per_week" IS NULL OR "hours_per_week" = 40);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_internship_length_ck"
    CHECK ("level" IS DISTINCT FROM 'internship' OR (
      ("duration_min_months" IS NULL OR "duration_min_months" BETWEEN 3 AND 6)
      AND ("duration_max_months" IS NULL OR "duration_max_months" BETWEEN 3 AND 6)
      AND ("duration_min_months" IS NULL OR "duration_max_months" IS NULL OR "duration_min_months" <= "duration_max_months")));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_hours_ck" CHECK ("hours_per_week" IS NULL OR "hours_per_week" BETWEEN 1 AND 60);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_training_hours_ck"
    CHECK ("training_hours_per_week" IS NULL OR ("training_hours_per_week" >= 0 AND ("hours_per_week" IS NULL OR "training_hours_per_week" < "hours_per_week")));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_specialisation_idx" ON "vacancies" ("specialisation_code") WHERE "specialisation_code" IS NOT NULL;
--> statement-breakpoint
-- One live internship listing per specialisation (8 seats; a new cohort is a new listing once this one ends).
CREATE UNIQUE INDEX IF NOT EXISTS "vacancies_one_listing_uk" ON "vacancies" ("specialisation_code")
  WHERE "policy_listing" AND "status" NOT IN ('withdrawn', 'closed', 'filled');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_org_public_idx" ON "vacancies" ("org", "published", "status");
--> statement-breakpoint
ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "vacancy_id" integer REFERENCES "vacancies"("id");
--> statement-breakpoint
ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "cohort_label" text;
--> statement-breakpoint
ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "replacement_for_employment_id" integer;
--> statement-breakpoint
ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "released_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "job_offers" ADD COLUMN IF NOT EXISTS "release_reason" text;
--> statement-breakpoint
UPDATE "job_offers" o SET "vacancy_id" = a."vacancy_id"
FROM "job_applications" a
WHERE a."id" = o."application_id" AND o."vacancy_id" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_offers_vacancy_idx" ON "job_offers" ("vacancy_id", "status");
--> statement-breakpoint
ALTER TABLE "job_applications" ADD COLUMN IF NOT EXISTS "waitlisted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "job_applications" ADD COLUMN IF NOT EXISTS "terms_snapshot" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vacancy_readiness" (
  "id" serial PRIMARY KEY,
  "vacancy_id" integer NOT NULL REFERENCES "vacancies"("id"),
  "aspect" text NOT NULL CHECK ("aspect" IN ('work', 'supervision', 'budget', 'compliance')),
  "state" text NOT NULL CHECK ("state" IN ('confirmed', 'withdrawn')),
  "note" text,
  "actor_user_id" integer,
  "actor_label" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancy_readiness_vacancy_idx" ON "vacancy_readiness" ("vacancy_id", "aspect", "id");
--> statement-breakpoint
-- THE SEAT GUARD. Runs inside the statement that issues an offer: it locks the
-- post's row, counts the seats already taken (offers waiting for an answer
-- that have not lapsed, and accepted offers whose employment has not ended),
-- and refuses the offer if none is left. India's date decides a lapse, as it
-- does everywhere else on the desk.
CREATE OR REPLACE FUNCTION "job_offers_seat_guard"() RETURNS trigger AS $$
DECLARE
  seats integer;
  taken integer;
  today date := ((now() AT TIME ZONE 'UTC') + interval '5 hours 30 minutes')::date;
BEGIN
  IF NEW."status" IS DISTINCT FROM 'issued' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'issued' THEN
    RETURN NEW;
  END IF;
  IF NEW."vacancy_id" IS NULL THEN
    SELECT a."vacancy_id" INTO NEW."vacancy_id" FROM "job_applications" a WHERE a."id" = NEW."application_id";
  END IF;
  SELECT v."openings" INTO seats FROM "vacancies" v WHERE v."id" = NEW."vacancy_id" FOR UPDATE;
  IF seats IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO taken
  FROM "job_offers" o
  LEFT JOIN "employments" e ON e."id" = o."employment_id"
  WHERE o."vacancy_id" = NEW."vacancy_id"
    AND o."id" IS DISTINCT FROM NEW."id"
    AND (
      (o."status" = 'issued' AND (o."expires_on" IS NULL OR o."expires_on" >= today))
      OR (o."status" = 'accepted' AND (e."id" IS NULL OR e."status" <> 'ended'))
    );
  IF taken >= seats THEN
    RAISE EXCEPTION 'seats_full: post % has % of % seats taken or reserved', NEW."vacancy_id", taken, seats
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "job_offers_seat_guard" ON "job_offers";
--> statement-breakpoint
CREATE TRIGGER "job_offers_seat_guard"
  BEFORE INSERT OR UPDATE OF "status" ON "job_offers"
  FOR EACH ROW EXECUTE FUNCTION "job_offers_seat_guard"();
--> statement-breakpoint
-- THE HEADCOUNT GUARD. A post's seats never drop below those already taken,
-- counted as the seat guard counts them. The update itself locks the post's
-- row, and an offer being made holds that lock until it commits, so a resize
-- racing an offer cannot leave more offers than seats.
CREATE OR REPLACE FUNCTION "vacancies_openings_guard"() RETURNS trigger AS $$
DECLARE
  taken integer;
  today date := ((now() AT TIME ZONE 'UTC') + interval '5 hours 30 minutes')::date;
BEGIN
  IF NEW."openings" IS NULL OR OLD."openings" IS NULL OR NEW."openings" >= OLD."openings" THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO taken
  FROM "job_offers" o
  LEFT JOIN "employments" e ON e."id" = o."employment_id"
  WHERE o."vacancy_id" = NEW."id"
    AND (
      (o."status" = 'issued' AND (o."expires_on" IS NULL OR o."expires_on" >= today))
      OR (o."status" = 'accepted' AND (e."id" IS NULL OR e."status" <> 'ended'))
    );
  IF NEW."openings" < taken THEN
    RAISE EXCEPTION 'seats_taken: post % has % seats taken or reserved, more than %', NEW."id", taken, NEW."openings"
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "vacancies_openings_guard" ON "vacancies";
--> statement-breakpoint
CREATE TRIGGER "vacancies_openings_guard"
  BEFORE UPDATE OF "openings" ON "vacancies"
  FOR EACH ROW EXECUTE FUNCTION "vacancies_openings_guard"();
