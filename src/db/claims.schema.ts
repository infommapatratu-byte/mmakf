// Belt and certificate claims, and coaches' teaching responses (migration 0066).
// Text statuses with CHECK constraints in the migration, so this file uses no
// enum from schema.ts and is safe to re-export from it.

import { pgTable, serial, integer, text, date, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { persons, users } from './schema';
import { dojoClasses } from './scheduling.schema';

export const certificateClaims = pgTable('certificate_claims', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  /** The member's own record, when a registered member submits it. */
  personId: integer('person_id').references(() => persons.id),
  submittedByUserId: integer('submitted_by_user_id').references(() => users.id),
  claimantName: text('claimant_name').notNull(),
  claimantDob: date('claimant_dob'),
  claimantEmail: text('claimant_email'),
  claimantPhone: text('claimant_phone'),
  /** kyu | dan | instructor | referee | course | event */
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  gradeOrdinal: integer('grade_ordinal'),
  certificateNo: text('certificate_no'),
  issuedOn: date('issued_on').notNull(),
  issuingAuthority: text('issuing_authority'),
  examiner: text('examiner'),
  dojo: text('dojo'),
  notes: text('notes'),
  evidenceUrl: text('evidence_url'),
  // A photo of the certificate, held only until the record is decided (migration 0074).
  evidenceImage: text('evidence_image'),
  evidenceImageType: text('evidence_image_type'),
  evidenceImageSha256: text('evidence_image_sha256'),
  evidenceImagePurgedAt: timestamp('evidence_image_purged_at', { withTimezone: true }),
  /** submitted | approved | rejected */
  status: text('status').notNull().default('submitted'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionReason: text('decision_reason'),
  certificateId: integer('certificate_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refUk: uniqueIndex('certificate_claims_ref_uk').on(t.ref),
  statusIdx: index('certificate_claims_status_idx').on(t.status, t.createdAt),
  personIdx: index('certificate_claims_person_idx').on(t.personId),
}));

export const teachingResponses = pgTable('teaching_responses', {
  id: serial('id').primaryKey(),
  classId: integer('class_id').notNull().references(() => dojoClasses.id),
  coachPersonId: integer('coach_person_id').notNull().references(() => persons.id),
  /** invited | accepted | declined | withdrawn */
  status: text('status').notNull().default('invited'),
  invitedByUserId: integer('invited_by_user_id').references(() => users.id),
  invitedAt: timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
  /** web | whatsapp */
  channel: text('channel'),
  note: text('note'),
}, (t) => ({
  classCoachUk: uniqueIndex('teaching_responses_class_coach_uk').on(t.classId, t.coachPersonId),
  coachIdx: index('teaching_responses_coach_idx').on(t.coachPersonId, t.status),
}));
