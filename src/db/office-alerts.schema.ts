// The office's activity alerts (drizzle/0135_office_alerts.sql). Imported
// directly where used; not re-exported from schema.ts.
import { pgTable, serial, text, integer, timestamp, unique, index } from 'drizzle-orm/pg-core';

export const officeAlerts = pgTable('office_alerts', {
  id: serial('id').primaryKey(),
  source: text('source').notNull(),
  entityId: integer('entity_id').notNull(),
  scope: text('scope').notNull().default('mmakf'),
  title: text('title').notNull(),
  url: text('url'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  sourceEntity: unique('office_alerts_source_entity').on(t.source, t.entityId),
  createdIdx: index('office_alerts_created_idx').on(t.createdAt),
}));
