-- Belt and certificate records submitted for approval, and coaches' answers to
-- teaching assignments.
--
-- certificate_claims: a member (or someone not yet registered) submits the
-- grades and certificates they already hold; the office approves or rejects
-- each one. Approval writes the certificate into the same register as every
-- other (marked as a legacy record) and the grade into the member's record, so
-- the profile builds itself. Nothing is written on submission.
--
-- teaching_responses: a class is offered to a coach; the coach accepts or
-- declines (on the website, the app or WhatsApp). A separate table rather than
-- columns on dojo_classes, so an unapplied migration can never break the
-- timetable pages that read that table.

CREATE TABLE IF NOT EXISTS "certificate_claims" (
  "id" serial PRIMARY KEY NOT NULL,
  "ref" text NOT NULL,
  "person_id" integer REFERENCES "persons"("id"),
  "submitted_by_user_id" integer REFERENCES "users"("id"),
  "claimant_name" text NOT NULL,
  "claimant_dob" date,
  "claimant_email" text,
  "claimant_phone" text,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "grade_ordinal" integer,
  "certificate_no" text,
  "issued_on" date NOT NULL,
  "issuing_authority" text,
  "examiner" text,
  "dojo" text,
  "notes" text,
  "evidence_url" text,
  "status" text NOT NULL DEFAULT 'submitted',
  "decided_by_user_id" integer REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "decision_reason" text,
  "certificate_id" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "certificate_claims_status_ck" CHECK ("status" IN ('submitted', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_claims_ref_uk" ON "certificate_claims" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_claims_status_idx" ON "certificate_claims" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_claims_person_idx" ON "certificate_claims" ("person_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "teaching_responses" (
  "id" serial PRIMARY KEY NOT NULL,
  "class_id" integer NOT NULL REFERENCES "dojo_classes"("id"),
  "coach_person_id" integer NOT NULL REFERENCES "persons"("id"),
  "status" text NOT NULL DEFAULT 'invited',
  "invited_by_user_id" integer REFERENCES "users"("id"),
  "invited_at" timestamp with time zone NOT NULL DEFAULT now(),
  "responded_at" timestamp with time zone,
  "channel" text,
  "note" text,
  CONSTRAINT "teaching_responses_status_ck" CHECK ("status" IN ('invited', 'accepted', 'declined', 'withdrawn'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "teaching_responses_class_coach_uk" ON "teaching_responses" ("class_id", "coach_person_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "teaching_responses_coach_idx" ON "teaching_responses" ("coach_person_id", "status");
