-- The recruitment pipeline and the pay scales (owner, 27 November 2026):
--   · "one should not be able to apply to more than one job";
--   · eligibility on each vacancy (minimum and maximum age, minimum years of
--     experience, a required karate grade), with every application checked and
--     scored against it so the desk can screen in bulk;
--   · international and senior posts "into global standard, highly paid" —
--     pay scales the Chief Executive sets and approves, applied to the posts
--     they cover. The figures live only in this table, never in the code
--     (the repository is public).
--
-- Additive only. 0108 locks the new table out of the Data API.

ALTER TABLE "vacancies"
  ADD COLUMN IF NOT EXISTS "min_age" integer,
  ADD COLUMN IF NOT EXISTS "max_age" integer,
  ADD COLUMN IF NOT EXISTS "min_experience_years" integer,
  ADD COLUMN IF NOT EXISTS "required_grade" text,
  -- Who or what the wording came from, when it was not typed by HR (a proposal
  -- loaded from the desk). Shown to the approver; never on the public page.
  ADD COLUMN IF NOT EXISTS "proposal_note" text;
--> statement-breakpoint
ALTER TABLE "job_applications"
  ADD COLUMN IF NOT EXISTS "date_of_birth" date,
  ADD COLUMN IF NOT EXISTS "karate_grade" text,
  ADD COLUMN IF NOT EXISTS "fit_score" integer,
  ADD COLUMN IF NOT EXISTS "fit_notes" jsonb,
  ADD COLUMN IF NOT EXISTS "meets_requirements" boolean;
--> statement-breakpoint
-- ONE OPEN APPLICATION PER PERSON, across every vacancy. A person can apply
-- again once their application is withdrawn, not taken forward, declined or
-- accepted. The per-vacancy index of 0058 stays.
CREATE UNIQUE INDEX IF NOT EXISTS "job_applications_one_open_uk"
  ON "job_applications" (lower("applicant_email"))
  WHERE "status" IN ('received', 'screening', 'shortlisted', 'interviewing', 'offered');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_applications_fit_idx" ON "job_applications" ("vacancy_id", "fit_score");
--> statement-breakpoint
-- A pay scale: for one employment level, optionally one department, the range
-- a post covered by it is paid. `applies_to` = 'international' covers posts
-- marked international; 'all' covers every post at that level (in that
-- department, if one is named). Proposed until approved, and only an approved
-- scale is ever applied.
CREATE TABLE IF NOT EXISTS "recruitment_pay_scales" (
  "id" serial PRIMARY KEY,
  "level" text NOT NULL,
  "department_code" text,
  "applies_to" text NOT NULL DEFAULT 'international',
  "currency" text NOT NULL DEFAULT 'USD',
  "min_minor" bigint NOT NULL,
  "max_minor" bigint,
  "period" text NOT NULL DEFAULT 'year',
  "status" text NOT NULL DEFAULT 'proposed',
  "proposed_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "recruitment_pay_scales_range_ck" CHECK ("max_minor" IS NULL OR "max_minor" >= "min_minor"),
  CONSTRAINT "recruitment_pay_scales_applies_ck" CHECK ("applies_to" IN ('international', 'all')),
  CONSTRAINT "recruitment_pay_scales_status_ck" CHECK ("status" IN ('proposed', 'approved'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "recruitment_pay_scales_uk"
  ON "recruitment_pay_scales" ("level", coalesce("department_code", ''), "applies_to");
