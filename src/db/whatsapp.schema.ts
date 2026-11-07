// WhatsApp messaging (migrations 0062, 0064). Imported directly — not
// re-exported from schema.ts — so it can never take part in schema.ts's load
// order. Foreign keys to users are declared in SQL only, for the same reason.
import {
  pgTable, serial, text, integer, timestamp, boolean, jsonb, uniqueIndex, index, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** Every message, both ways (0062). */
export const whatsappMessages = pgTable('whatsapp_messages', {
  id: serial('id').primaryKey(),
  direction: text('direction').notNull(),                 // in | out
  waMessageId: text('wa_message_id'),                     // Meta's id (wamid.…)
  waId: text('wa_id').notNull(),                          // the other party: digits, with country code
  kind: text('kind').notNull().default('text'),
  body: text('body'),
  // in:  received | replied | needs_office | ignored
  // out: sent | dry_run | failed | delivered | read
  status: text('status').notNull().default('received'),
  error: text('error'),
  personIds: integer('person_ids').array(),
  inReplyTo: integer('in_reply_to').references((): AnyPgColumn => whatsappMessages.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  wamidUk: uniqueIndex('whatsapp_messages_wamid_uk').on(t.waMessageId).where(sql`${t.waMessageId} IS NOT NULL`),
  waIdIdx: index('whatsapp_messages_wa_id_idx').on(t.waId, t.createdAt),
}));

/**
 * One row per WhatsApp number: consent, the verified link to an account, the
 * preferred language, and when the member last wrote (which opens the 24-hour
 * window for free-form replies).
 */
export const whatsappContacts = pgTable('whatsapp_contacts', {
  waId: text('wa_id').primaryKey(),
  userId: integer('user_id'),
  linkedAt: timestamp('linked_at', { withTimezone: true }),
  optedInAt: timestamp('opted_in_at', { withTimezone: true }),
  optInSource: text('opt_in_source'),                     // link | keyword | member_settings | office
  optedOutAt: timestamp('opted_out_at', { withTimezone: true }),
  language: text('language').notNull().default('en'),     // en | hi
  lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One-time codes that prove a WhatsApp number belongs to a signed-in account. */
export const whatsappLinkCodes = pgTable('whatsapp_link_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The staff inbox's view of a conversation. */
export const whatsappConversations = pgTable('whatsapp_conversations', {
  waId: text('wa_id').primaryKey(),
  status: text('status').notNull().default('open'),        // open | pending | closed
  assignedUserId: integer('assigned_user_id'),
  priority: text('priority').notNull().default('normal'),  // normal | high
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  unread: integer('unread').notNull().default(0),
  lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Internal notes on a conversation — never sent to the member. */
export const whatsappNotes = pgTable('whatsapp_notes', {
  id: serial('id').primaryKey(),
  waId: text('wa_id').notNull(),
  authorUserId: integer('author_user_id'),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Message templates: what MMAKF submitted to Meta, and what Meta decided. */
export const whatsappTemplates = pgTable('whatsapp_templates', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  language: text('language').notNull(),                    // en | hi (Meta codes)
  category: text('category').notNull(),                    // UTILITY | MARKETING | AUTHENTICATION
  body: text('body').notNull(),                            // with {{1}}, {{2}} …
  variables: jsonb('variables').notNull().default(sql`'[]'::jsonb`),  // [{ label, example }]
  status: text('status').notNull().default('LOCAL'),       // LOCAL | PENDING | APPROVED | REJECTED | PAUSED | DISABLED
  metaId: text('meta_id'),
  rejectedReason: text('rejected_reason'),
  syncedAt: timestamp('synced_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nameLangUk: uniqueIndex('whatsapp_templates_name_lang_uk').on(t.name, t.language),
}));

/** An announcement to a segment of the federation. */
export const whatsappCampaigns = pgTable('whatsapp_campaigns', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  templateName: text('template_name').notNull(),
  language: text('language').notNull().default('en'),
  variables: jsonb('variables').notNull().default(sql`'[]'::jsonb`),
  segment: jsonb('segment').notNull(),
  // draft | awaiting_approval | scheduled | sending | completed | cancelled
  status: text('status').notNull().default('draft'),
  audienceCount: integer('audience_count').notNull().default(0),
  eligibleCount: integer('eligible_count').notNull().default(0),
  excluded: jsonb('excluded').notNull().default(sql`'{}'::jsonb`),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  approvalRequestId: text('approval_request_id'),
  createdByUserId: integer('created_by_user_id'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: text('cancel_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Every business-initiated message, whatever produced it. */
export const whatsappOutbox = pgTable('whatsapp_outbox', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),                            // campaign | automation | reminder
  campaignId: integer('campaign_id'),
  notificationId: integer('notification_id'),
  personIds: integer('person_ids').array(),
  waId: text('wa_id').notNull(),
  templateName: text('template_name').notNull(),
  language: text('language').notNull().default('en'),
  variables: jsonb('variables').notNull().default(sql`'[]'::jsonb`),
  // queued | sent | delivered | read | failed | excluded | cancelled
  status: text('status').notNull().default('queued'),
  reason: text('reason'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  waMessageId: text('wa_message_id'),
  dedupeKey: text('dedupe_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  dedupeUk: uniqueIndex('whatsapp_outbox_dedupe_uk').on(t.dedupeKey),
  dueIdx: index('whatsapp_outbox_due_idx').on(t.status, t.nextAttemptAt),
  campaignIdx: index('whatsapp_outbox_campaign_idx').on(t.campaignId, t.status),
  wamidUk: uniqueIndex('whatsapp_outbox_wamid_uk').on(t.waMessageId).where(sql`${t.waMessageId} IS NOT NULL`),
}));

/** Which platform events send a WhatsApp template, and which template. */
export const whatsappAutomations = pgTable('whatsapp_automations', {
  eventKey: text('event_key').primaryKey(),
  templateName: text('template_name').notNull(),
  language: text('language').notNull().default('en'),
  enabled: boolean('enabled').notNull().default(false),
  delayMinutes: integer('delay_minutes').notNull().default(0),
  updatedByUserId: integer('updated_by_user_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
