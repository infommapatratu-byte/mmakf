-- The communication policy (owner's brief, 14 November 2026: WhatsApp first,
-- email reserved): the office's own settings for it — what each kind of
-- WhatsApp message costs MMAKF, entered from Meta's rate card for India — so
-- the daily consumption report can show cost. No rate is written here.
CREATE TABLE IF NOT EXISTS "comms_settings" (
  "key" text PRIMARY KEY,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "users"("id")
);
