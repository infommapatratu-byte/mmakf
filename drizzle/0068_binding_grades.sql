-- The staff grade a role is held at: intern (1) to C-level (10).
--
-- The owner, 9 November 2026: more than 5,000 full-time employees, from intern
-- and assistant to C-level, each with the access their level calls for.
--
-- A role says WHICH WORK someone does (finance, help desk, competitions…); the
-- grade says HOW MUCH of that work's authority they hold. src/lib/rbac.ts reads
-- the grade beside the role: an intern or assistant reads, an executive does
-- the work, and approving, publishing, issuing or paying out starts at manager.
--
-- A separate table rather than a column on role_bindings, so a deployment that
-- runs before this migration is applied cannot break sign-in: the binding query
-- is unchanged, and the grade is read separately. A binding with no row here
-- is held exactly as the role defines it, as every binding was before.

CREATE TABLE IF NOT EXISTS "binding_grades" (
  "binding_id" integer PRIMARY KEY NOT NULL REFERENCES "role_bindings"("id"),
  "grade" integer NOT NULL,
  "function_key" text,
  "title" text,
  "set_by_user_id" integer REFERENCES "users"("id"),
  "set_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "binding_grades_grade_ck" CHECK ("grade" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "binding_grades_grade_idx" ON "binding_grades" ("grade");
