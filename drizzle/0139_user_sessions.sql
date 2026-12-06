-- Sign-in sessions (security phase 2, 7 December 2026). The session cookie
-- stays a signed cookie; it now also names a row here, so that a person can
-- see their signed-in devices and sign one out, and the security centre can
-- list and end administrators' sessions. A session counts only while its
-- epoch matches users.session_epoch, so every existing "sign out everywhere"
-- (password change, disabling, two-step reset) retires these rows too.
CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" text PRIMARY KEY,
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "epoch" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ip" text,
  "user_agent" text,
  "revoked_at" timestamp with time zone,
  "revoked_reason" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_sessions_user_idx" ON "user_sessions" ("user_id", "last_seen_at" DESC);
