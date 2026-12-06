// Staff sign-in names and staff mailboxes (drizzle/0143_staff_sign_in_and_mail.sql).
// Imported directly where used; not re-exported from schema.ts. Foreign keys
// are declared in the migration; here only the columns the code reads.
import { pgTable, serial, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';

/**
 * A sign-in name an account no longer carries: a learner's name@mmakf.in from
 * before 6 December 2026 ('retired'), or a staff member's plain name from before
 * it was given its department ('renamed'). It still signs that account in, and
 * it is never given to anybody else (src/db/sign-in-ids.ts).
 */
export const signInAliases = pgTable('sign_in_aliases', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull(),
  address: text('address').notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A staff member's real mailbox at their sign-in name, connected to the portal (src/db/staff-mail.ts). */
export const staffMailboxes = pgTable('staff_mailboxes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull(),
  address: text('address').notNull(),
  /** A key of MAIL_PROVIDERS: the server is always the provider's own, never typed in. */
  provider: text('provider').notNull(),
  /** The mailbox password, sealed (src/db/integration-settings.ts). Never shown again; null once disconnected. */
  secretSealed: text('secret_sealed'),
  /** connected | failing (the server refused it since) | disconnected */
  status: text('status').notNull().default('connected'),
  lastError: text('last_error'),
  connectedByUserId: integer('connected_by_user_id'),
  connectedAt: timestamp('connected_at', { withTimezone: true }),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Every message written in the portal and sent through a staff mailbox, kept for the super administrator. */
export const staffMailMessages = pgTable('staff_mail_messages', {
  id: serial('id').primaryKey(),
  senderUserId: integer('sender_user_id').notNull(),
  fromAddress: text('from_address').notNull(),
  toAddresses: jsonb('to_addresses').notNull(),
  ccAddresses: jsonb('cc_addresses').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  /** sent | failed */
  status: text('status').notNull(),
  error: text('error'),
  providerMessageId: text('provider_message_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
