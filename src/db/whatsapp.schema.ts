// WhatsApp conversations (migration 0062). Imported directly — not re-exported
// from schema.ts — so it can never take part in schema.ts's load order.
import { pgTable, serial, text, integer, timestamp, uniqueIndex, index, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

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
