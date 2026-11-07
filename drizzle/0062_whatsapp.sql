-- WhatsApp conversations, through Meta's official WhatsApp Business Cloud API.
--
-- One row per message, in either direction. Inbound rows are written by the
-- signature-verified webhook (/api/whatsapp/webhook); outbound rows by the
-- replies it sends and by an administrator's test message. Meta re-delivers a
-- webhook it did not see acknowledged, so its message id is unique: a retry
-- finds the row it already wrote and does not answer twice.
--
-- person_ids holds the member records the sender's number matched at the time
-- (a family often shares one number), so the office can see whose question it
-- was without re-deriving it.

CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
  "id" serial PRIMARY KEY NOT NULL,
  "direction" text NOT NULL,
  "wa_message_id" text,
  "wa_id" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'text',
  "body" text,
  "status" text NOT NULL DEFAULT 'received',
  "error" text,
  "person_ids" integer[],
  "in_reply_to" integer REFERENCES "whatsapp_messages"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_messages_direction_ck" CHECK ("direction" IN ('in', 'out'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_messages_wamid_uk" ON "whatsapp_messages" ("wa_message_id") WHERE "wa_message_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_messages_wa_id_idx" ON "whatsapp_messages" ("wa_id", "created_at");
