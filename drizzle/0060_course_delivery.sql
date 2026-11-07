-- How a course is delivered: online, in person, or both.
--
-- A course was implicitly online: modules and lessons, watched in /my/courses.
-- The federation's own fee master prices most programmes twice — an online
-- batch and an on-site batch — and the office asked for courses that run both
-- ways. These two tables carry that without touching `courses` itself, so a
-- deployment that reaches the database before this migration does keeps
-- working (src/db/course-delivery.ts reads them defensively and treats a
-- course with no row as online).
--
--   course_delivery      one row per course: the mode, and for in-person
--                        delivery where, when, how many seats, and the
--                        in-person fee code (the course's own fee_code stays
--                        the online fee; for an in-person-only course it is
--                        the in-person fee).
--   enrolment_delivery   which way a learner chose to attend, recorded when
--                        they enrol or start paying.

CREATE TABLE IF NOT EXISTS "course_delivery" (
  "course_id" integer PRIMARY KEY NOT NULL REFERENCES "courses"("id"),
  "mode" text NOT NULL DEFAULT 'online',
  "venue" text,
  "schedule" text,
  "starts_on" date,
  "seat_limit" integer,
  "in_person_fee_code" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "course_delivery_mode_ck" CHECK ("mode" IN ('online', 'in_person', 'hybrid')),
  CONSTRAINT "course_delivery_seats_ck" CHECK ("seat_limit" IS NULL OR "seat_limit" > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "enrolment_delivery" (
  "enrolment_id" integer PRIMARY KEY NOT NULL REFERENCES "enrolments"("id"),
  "mode" text NOT NULL,
  "chosen_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "enrolment_delivery_mode_ck" CHECK ("mode" IN ('online', 'in_person'))
);
