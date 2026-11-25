// Migrations 0101 and 0103: encrypted API credentials entered from the admin portal, and
// requests to delete, correct or restrict personal data (src/db/
// integration-settings.ts, src/db/data-requests.ts).
//
// No enum from schema.ts is used here and no reference is evaluated eagerly,
// so this file can be re-exported from schema.ts safely. The foreign keys to
// users and persons are declared in the SQL.

import { pgTable, serial, text, integer, timestamp, jsonb, boolean, date } from 'drizzle-orm/pg-core';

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

// ─── Migration 0103: open event registration, and activations ───────────────


/** The office's settings for one event's registration (src/db/event-registrations.ts). */
export const eventRegistrationSettings = pgTable('event_registration_settings', {
  eventId: integer('event_id').primaryKey(),
  open: boolean('open').notNull().default(true),
  roles: jsonb('roles').notNull().default([]),
  capacity: integer('capacity'),
  feeCode: text('fee_code'),
  minAge: integer('min_age'),
  maxAge: integer('max_age'),
  membersOnly: boolean('members_only').notNull().default(false),
  note: text('note'),
  updatedByUserId: integer('updated_by_user_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One person's registration for one event, in one role. Members and non-members alike. */
export const eventRegistrations = pgTable('event_registrations', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull().unique(),
  eventId: integer('event_id').notNull(),
  role: text('role').notNull(),
  status: text('status').notNull().default('submitted'),
  personId: integer('person_id'),
  memberRef: text('member_ref'),
  fullName: text('full_name').notNull(),
  dob: date('dob'),
  gender: text('gender'),
  phone: text('phone'),
  email: text('email'),
  academy: text('academy'),
  city: text('city'),
  state: text('state'),
  country: text('country'),
  grade: text('grade'),
  qualification: text('qualification'),
  guardianName: text('guardian_name'),
  guardianPhone: text('guardian_phone'),
  guardianConsent: boolean('guardian_consent').notNull().default(false),
  notes: text('notes'),
  ipHash: text('ip_hash'),
  submittedUserId: integer('submitted_user_id'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A feature or offer switched on for everyone, one state, or one account (src/db/activations.ts). */
export const activations = pgTable('activations', {
  id: serial('id').primaryKey(),
  feature: text('feature').notNull(),
  scope: text('scope').notNull(),
  stateUnitId: integer('state_unit_id'),
  userId: integer('user_id'),
  active: boolean('active').notNull().default(true),
  note: text('note'),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  endedByUserId: integer('ended_by_user_id'),
});
