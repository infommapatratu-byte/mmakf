-- The recruitment catalogue (owner's brief, 27 November 2026): capacity for
-- 100,000 openings across India and abroad, entered by HR — by hand or by
-- spreadsheet — never invented; approval before publication; salary approval
-- separate from vacancy approval; applicants tracked through configurable
-- stages. Built on the recruitment tables of 0058 (vacancies, job_applications,
-- interviews, offers), which stay the one model: no second vacancy table.
--
-- Additive only: two enum values, columns with defaults, two staging tables
-- for spreadsheet imports, and indexes. 0106 locks the new tables down.

-- Draft → Submitted → Under review → Approved ('open') → Published (open and
-- published) → Closed / Filled / Cancelled ('withdrawn').
ALTER TYPE "vacancy_status" ADD VALUE IF NOT EXISTS 'submitted';
--> statement-breakpoint
ALTER TYPE "vacancy_status" ADD VALUE IF NOT EXISTS 'under_review';
--> statement-breakpoint
ALTER TABLE "vacancies"
  ADD COLUMN IF NOT EXISTS "responsibilities" text,
  ADD COLUMN IF NOT EXISTS "qualifications" text,
  ADD COLUMN IF NOT EXISTS "experience" text,
  ADD COLUMN IF NOT EXISTS "skills" text,
  ADD COLUMN IF NOT EXISTS "level" text,
  ADD COLUMN IF NOT EXISTS "country" text NOT NULL DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS "state" text,
  ADD COLUMN IF NOT EXISTS "city" text,
  ADD COLUMN IF NOT EXISTS "work_arrangement" text NOT NULL DEFAULT 'on_site',
  ADD COLUMN IF NOT EXISTS "international" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "salary_currency" text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS "salary_min_minor" bigint,
  ADD COLUMN IF NOT EXISTS "salary_max_minor" bigint,
  ADD COLUMN IF NOT EXISTS "salary_period" text,
  ADD COLUMN IF NOT EXISTS "salary_status" text NOT NULL DEFAULT 'to_be_confirmed',
  ADD COLUMN IF NOT EXISTS "salary_approved_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "salary_approved_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "reports_to" text,
  ADD COLUMN IF NOT EXISTS "authorization_ref" text,
  ADD COLUMN IF NOT EXISTS "stages" jsonb,
  ADD COLUMN IF NOT EXISTS "created_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "submitted_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "approved_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "approved_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "import_id" integer,
  ADD COLUMN IF NOT EXISTS "dedupe_key" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_catalogue_idx" ON "vacancies" ("status", "published", "state");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_department_idx" ON "vacancies" ("department_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_dedupe_idx" ON "vacancies" ("dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_import_idx" ON "vacancies" ("import_id");
--> statement-breakpoint
ALTER TABLE "job_applications"
  ADD COLUMN IF NOT EXISTS "stage" text NOT NULL DEFAULT 'received',
  ADD COLUMN IF NOT EXISTS "applicant_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "access_code_hash" text,
  ADD COLUMN IF NOT EXISTS "city" text,
  ADD COLUMN IF NOT EXISTS "state" text,
  ADD COLUMN IF NOT EXISTS "education" text,
  ADD COLUMN IF NOT EXISTS "experience_summary" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_applications_vacancy_idx" ON "job_applications" ("vacancy_id", "stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_applications_user_idx" ON "job_applications" ("applicant_user_id");
--> statement-breakpoint
-- One spreadsheet upload: who, when, how many rows, and how far the import got
-- (an import runs in small batches and can be resumed).
CREATE TABLE IF NOT EXISTS "vacancy_imports" (
  "id" serial PRIMARY KEY,
  "ref" text NOT NULL UNIQUE,
  "filename" text NOT NULL,
  "status" text NOT NULL DEFAULT 'staging',
  "total_rows" integer NOT NULL DEFAULT 0,
  "staged_rows" integer NOT NULL DEFAULT 0,
  "valid_rows" integer NOT NULL DEFAULT 0,
  "invalid_rows" integer NOT NULL DEFAULT 0,
  "imported_rows" integer NOT NULL DEFAULT 0,
  "imported_openings" integer NOT NULL DEFAULT 0,
  "submit_on_import" boolean NOT NULL DEFAULT false,
  "uploaded_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "uploaded_by_label" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz
);
--> statement-breakpoint
-- Every row of the upload as it arrived, its errors if any, and the vacancy it
-- became. Rejected rows are kept with their reasons.
CREATE TABLE IF NOT EXISTS "vacancy_import_rows" (
  "id" serial PRIMARY KEY,
  "import_id" integer NOT NULL REFERENCES "vacancy_imports"("id") ON DELETE CASCADE,
  "row_no" integer NOT NULL,
  "data" jsonb NOT NULL,
  "errors" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL,
  "dedupe_key" text,
  "openings" integer,
  "vacancy_id" integer REFERENCES "vacancies"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vacancy_import_rows_uk" ON "vacancy_import_rows" ("import_id", "row_no");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancy_import_rows_status_idx" ON "vacancy_import_rows" ("import_id", "status", "row_no");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancy_import_rows_dedupe_idx" ON "vacancy_import_rows" ("import_id", "dedupe_key");
