-- The federation messaging system on WhatsApp: consent, verified account links,
-- the staff inbox, approved templates, announcement campaigns, one outbox for
-- every business-initiated message, and event automations.
--
-- WHY ONE OUTBOX. A campaign recipient, an automated "certificate issued" and a
-- fee reminder are the same act — a template message to one number — with the
-- same consent check, the same rate limit, the same retry and the same delivery
-- statuses. One queue means one place for each of those rules to be right.
-- dedupe_key is unique, so the same event, campaign recipient or reminder can
-- never be queued twice however often its producer runs.

CREATE TABLE IF NOT EXISTS "whatsapp_contacts" (
  "wa_id" text PRIMARY KEY NOT NULL,
  "user_id" integer REFERENCES "users"("id"),
  "linked_at" timestamp with time zone,
  "opted_in_at" timestamp with time zone,
  "opt_in_source" text,
  "opted_out_at" timestamp with time zone,
  "language" text NOT NULL DEFAULT 'en',
  "last_inbound_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_contacts_language_ck" CHECK ("language" IN ('en', 'hi'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_contacts_user_idx" ON "whatsapp_contacts" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_link_codes" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "code_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_link_codes_user_idx" ON "whatsapp_link_codes" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_conversations" (
  "wa_id" text PRIMARY KEY NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "assigned_user_id" integer REFERENCES "users"("id"),
  "priority" text NOT NULL DEFAULT 'normal',
  "tags" text[] NOT NULL DEFAULT '{}',
  "unread" integer NOT NULL DEFAULT 0,
  "last_message_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_conversations_status_ck" CHECK ("status" IN ('open', 'pending', 'closed')),
  CONSTRAINT "whatsapp_conversations_priority_ck" CHECK ("priority" IN ('normal', 'high'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_notes" (
  "id" serial PRIMARY KEY NOT NULL,
  "wa_id" text NOT NULL,
  "author_user_id" integer REFERENCES "users"("id"),
  "body" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_notes_wa_idx" ON "whatsapp_notes" ("wa_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_templates" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "language" text NOT NULL,
  "category" text NOT NULL,
  "body" text NOT NULL,
  "variables" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'LOCAL',
  "meta_id" text,
  "rejected_reason" text,
  "synced_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_templates_category_ck" CHECK ("category" IN ('UTILITY', 'MARKETING', 'AUTHENTICATION'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_templates_name_lang_uk" ON "whatsapp_templates" ("name", "language");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_campaigns" (
  "id" serial PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "template_name" text NOT NULL,
  "language" text NOT NULL DEFAULT 'en',
  "variables" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "segment" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "audience_count" integer NOT NULL DEFAULT 0,
  "eligible_count" integer NOT NULL DEFAULT 0,
  "excluded" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "scheduled_at" timestamp with time zone,
  "approval_request_id" text,
  "created_by_user_id" integer REFERENCES "users"("id"),
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "cancel_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_campaigns_status_ck" CHECK ("status" IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_outbox" (
  "id" serial PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "campaign_id" integer REFERENCES "whatsapp_campaigns"("id"),
  "notification_id" integer,
  "person_ids" integer[],
  "wa_id" text NOT NULL,
  "template_name" text NOT NULL,
  "language" text NOT NULL DEFAULT 'en',
  "variables" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'queued',
  "reason" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamp with time zone NOT NULL DEFAULT now(),
  "wa_message_id" text,
  "dedupe_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "sent_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_outbox_kind_ck" CHECK ("kind" IN ('campaign', 'automation', 'reminder')),
  -- dry_run: composed and recorded while WHATSAPP_SEND_ENABLED is off. Kept
  -- apart from sent so a test run can never be reported as delivery.
  CONSTRAINT "whatsapp_outbox_status_ck" CHECK ("status" IN ('queued', 'sent', 'delivered', 'read', 'failed', 'excluded', 'cancelled', 'dry_run'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_outbox_dedupe_uk" ON "whatsapp_outbox" ("dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_outbox_due_idx" ON "whatsapp_outbox" ("status", "next_attempt_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_outbox_campaign_idx" ON "whatsapp_outbox" ("campaign_id", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_outbox_wamid_uk" ON "whatsapp_outbox" ("wa_message_id") WHERE "wa_message_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_automations" (
  "event_key" text PRIMARY KEY NOT NULL,
  "template_name" text NOT NULL,
  "language" text NOT NULL DEFAULT 'en',
  "enabled" boolean NOT NULL DEFAULT false,
  "delay_minutes" integer NOT NULL DEFAULT 0,
  "updated_by_user_id" integer REFERENCES "users"("id"),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_automations_delay_ck" CHECK ("delay_minutes" >= 0 AND "delay_minutes" <= 10080)
);
