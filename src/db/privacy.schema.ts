// Migration 0101: encrypted API credentials entered from the admin portal, and
// requests to delete, correct or restrict personal data (src/db/
// integration-settings.ts, src/db/data-requests.ts).
//
// No enum from schema.ts is used here and no reference is evaluated eagerly,
// so this file can be re-exported from schema.ts safely. The foreign keys to
// users and persons are declared in the SQL.

import { pgTable, serial, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';

/** One credential per row, the value sealed with AES-256-GCM; the key is never in the database. */
export const integrationSettings = pgTable('integration_settings', {
  key: text('key').primaryKey(),
  valueEncrypted: text('value_encrypted').notNull(),
  updatedByUserId: integer('updated_by_user_id'),
  updatedByLabel: text('updated_by_label'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A request about one person's data, and every step the office took on it. */
export const dataRequests = pgTable('data_requests', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull().unique(),
  kind: text('kind').notNull(),
  status: text('status').notNull().default('received'),
  requesterName: text('requester_name').notNull(),
  requesterEmail: text('requester_email').notNull(),
  requesterPhone: text('requester_phone'),
  memberRef: text('member_ref'),
  actingFor: text('acting_for').notNull().default('self'),
  subjectName: text('subject_name'),
  details: text('details'),
  accessCodeHash: text('access_code_hash').notNull(),
  ipHash: text('ip_hash'),
  submittedUserId: integer('submitted_user_id'),
  userId: integer('user_id'),
  personId: integer('person_id'),
  emailConfirmedAt: timestamp('email_confirmed_at', { withTimezone: true }),
  verificationMethod: text('verification_method'),
  verificationNote: text('verification_note'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifiedByUserId: integer('verified_by_user_id'),
  decision: text('decision'),
  decisionReason: text('decision_reason'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedByUserId: integer('decided_by_user_id'),
  retention: jsonb('retention').notNull().default([]),
  history: jsonb('history').notNull().default([]),
  completionNote: text('completion_note'),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  completedByUserId: integer('completed_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
