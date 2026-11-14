// The communication policy's settings (drizzle/0088): what the office enters,
// such as the cost of each kind of WhatsApp message. Lazy references only, so
// the re-export from schema.ts is safe.
import { pgTable, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { users } from './schema';

export const commsSettings = pgTable('comms_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
});
