-- Sign-in IDs and password recovery (owner, 15 November 2026): every account
-- signs in as name@mmakf.in, and a forgotten password can be recovered with an
-- emailed code, an emailed new password, the date of birth, or two recovery
-- questions — as well as by the office.
--
-- users.username   the sign-in ID, name@mmakf.in, unique ignoring case. An
--                  account may still sign in with its own email as well. It is
--                  a sign-in name, not a mailbox: nothing is ever sent to it.
-- users.temp_password_*  an emailed new password: it works alongside the old
--                  one for a day, and using it means choosing a new password,
--                  so a stranger asking for one locks nobody out.
-- auth_codes       one-time codes for a password reset: stored hashed, short-
--                  lived, a few attempts each.
-- security_answers two recovery questions per account, answers stored hashed.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_uk" ON "users" (lower("username")) WHERE "username" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "temp_password_hash" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "temp_password_expires_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_codes" (
  "id" serial PRIMARY KEY,
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "purpose" text NOT NULL,
  "code_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_codes_user_idx" ON "auth_codes" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_answers" (
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "question_key" text NOT NULL,
  "answer_hash" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "question_key")
);
