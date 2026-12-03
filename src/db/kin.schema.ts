// Karate India Network tables (migration 0132). Imported directly by the
// modules that use them, not re-exported from schema.ts (see
// src/db/sponsors.schema.ts for why).
import { pgTable, serial, text, integer, boolean, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { users } from './schema';

/** An enquiry or application sent from a karate.net.in page. */
export const kinEnquiries = pgTable('kin_enquiries', {
  id: serial('id').primaryKey(),
  /** KIN-ENQ-<year>-<n>, quoted to the sender. */
  ref: text('ref').notNull(),
  /** corporate | institutional | education | launch | partnership | sponsorship | csr | affiliation | programme | network | opportunity | contact */
  kind: text('kind').notNull(),
  /** What it is about: a programme path, an affiliation category, a partnership type. */
  topic: text('topic'),
  organisation: text('organisation'),
  contactName: text('contact_name').notNull(),
  designation: text('designation'),
  email: text('email'),
  phone: text('phone'),
  city: text('city'),
  state: text('state'),
  /** The kind's own answers, whitelisted (src/db/kin-enquiries.ts KIN_DETAIL_FIELDS). */
  details: jsonb('details').notNull().default({}),
  message: text('message'),
  consent: boolean('consent').notNull().default(false),
  /** new | in_progress | proposal_sent | won | closed | spam */
  status: text('status').notNull().default('new'),
  assignedUserId: integer('assigned_user_id').references(() => users.id),
  officeNote: text('office_note'),
  sourcePath: text('source_path'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
