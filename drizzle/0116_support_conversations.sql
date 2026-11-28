-- In-house support conversations.
--
-- Owner's brief, 28 November 2026 ("In-house chat and support system —
-- mandatory"): a person starts a conversation on the website, sees earlier
-- conversations and the replies, and is told of a reply on their device; email
-- is not the primary channel.
--
-- The ticket desk (src/db/cases.ts, src/db/support.ts) already owns tickets and
-- their message threads. Two columns make it a conversation:
--   · support_tickets.raised_by_user_id — a conversation belongs to the
--     ACCOUNT that started it. Many accounts have no member record yet, so
--     raised_by_person_id alone cannot say whose it is.
--   · ticket_messages.read_at — when the other side read a message, so each
--     side can see what is new.
-- No table is added, so no data-API lockdown follows.

ALTER TABLE "support_tickets" ADD COLUMN IF NOT EXISTS "raised_by_user_id" integer REFERENCES "users"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_raised_by_user_idx" ON "support_tickets" ("raised_by_user_id");
--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "read_at" timestamp with time zone;
