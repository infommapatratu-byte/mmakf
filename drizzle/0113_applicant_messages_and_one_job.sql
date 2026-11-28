-- The applicant's side of recruitment, in-house (owner, 28 November 2026):
-- "instead of [a reference and access code] we can have in-house status check
-- and in-house messaging as well; no one should be able to apply to more than
-- one job".
--
-- 1. Messages between an applicant and the recruiting team, read on
--    /my/applications and on the hiring desk. Nothing leaves the platform.
-- 2. One open application per ACCOUNT, beside 0107's one per email address.
--    The mobile number and an earlier hire are checked in code
--    (src/db/applicant-desk.ts oneJobAtATime()).

CREATE TABLE IF NOT EXISTS "job_application_messages" (
  "id" serial PRIMARY KEY,
  "application_id" integer NOT NULL REFERENCES "job_applications"("id"),
  "author" text NOT NULL,
  "author_user_id" integer,
  "author_label" text,
  "body" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "read_at" timestamp with time zone,
  CONSTRAINT "job_application_messages_author_ck" CHECK ("author" IN ('applicant', 'staff')),
  CONSTRAINT "job_application_messages_body_ck" CHECK (length("body") BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_application_messages_app_idx" ON "job_application_messages" ("application_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "job_applications_one_open_per_user_uk"
  ON "job_applications" ("applicant_user_id")
  WHERE "applicant_user_id" IS NOT NULL
    AND "status" IN ('received', 'screening', 'shortlisted', 'interviewing', 'offered');
