// National Karate League, phase A (drizzle/0093_nkl_foundations.sql;
// docs/NKL-IMPLEMENTATION-PLAN.md). The NKL is a series of competition events
// on the existing competition tables. These are the records the brief asks for
// that the competition domain did not yet hold: participation policies and
// their acceptance, the withdrawal and substitution workflow, the weigh-in log,
// and delegations.
//
// Lazy references only, so the re-export from schema.ts is safe.
import { pgTable, serial, text, integer, timestamp, date, boolean, jsonb } from 'drizzle-orm/pg-core';
import { persons, dojos, stateUnits, districtUnits } from './schema';
import { competitionEvents, eventEntries } from './competition.schema';

/** A versioned policy document, e.g. the NKL withdrawal, refund and substitution policy. */
export const competitionPolicies = pgTable('competition_policies', {
  id: serial('id').primaryKey(),
  code: text('code').notNull(),
  version: text('version').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  /** draft | approved | retired. Only an approved version can be accepted. */
  status: text('status').notNull().default('draft'),
  approvedByUserId: integer('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  approvalNote: text('approval_note'),
  createdByUserId: integer('created_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A delegation: one organisation's party at one event, run by a manager. */
export const delegations = pgTable('delegations', {
  id: serial('id').primaryKey(),
  code: text('code').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  name: text('name').notNull(),
  /** dojo | state | district | institution | other */
  organisationKind: text('organisation_kind').notNull(),
  dojoId: integer('dojo_id').references(() => dojos.id),
  stateUnitId: integer('state_unit_id').references(() => stateUnits.id),
  districtUnitId: integer('district_unit_id').references(() => districtUnits.id),
  managerUserId: integer('manager_user_id'),
  managerPersonId: integer('manager_person_id').references(() => persons.id),
  /** draft | submitted | approved | rejected | withdrawn */
  status: text('status').notNull().default('draft'),
  contactPhone: text('contact_phone'),
  contactEmail: text('contact_email'),
  travel: jsonb('travel'),
  notes: text('notes'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const delegationMembers = pgTable('delegation_members', {
  id: serial('id').primaryKey(),
  delegationId: integer('delegation_id').notNull().references(() => delegations.id),
  personId: integer('person_id').notNull().references(() => persons.id),
  /** athlete | coach | team_manager | official | medical | other */
  role: text('role').notNull(),
  addedByUserId: integer('added_by_user_id'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  removedReason: text('removed_reason'),
});

/** Who accepted which policy version, when, and on whose behalf. */
export const policyAcceptances = pgTable('policy_acceptances', {
  id: serial('id').primaryKey(),
  policyId: integer('policy_id').notNull().references(() => competitionPolicies.id),
  eventId: integer('event_id').references(() => competitionEvents.id),
  userId: integer('user_id'),
  personId: integer('person_id').references(() => persons.id),
  delegationId: integer('delegation_id').references(() => delegations.id),
  acceptedName: text('accepted_name').notNull(),
  /** self | guardian | delegation */
  actingAs: text('acting_as').notNull().default('self'),
  ipHash: text('ip_hash'),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A withdrawal, with or without a replacement athlete, and its decision. */
export const entryWithdrawals = pgTable('entry_withdrawals', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  entryId: integer('entry_id').notNull().references(() => eventEntries.id),
  /** For a team entry: the member who withdraws. Null for an individual entry. */
  memberPersonId: integer('member_person_id').references(() => persons.id),
  status: text('status').notNull(),
  reason: text('reason').notNull(),
  evidence: jsonb('evidence'),
  requestedByUserId: integer('requested_by_user_id'),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  /** Whether the request beat the event's withdrawal deadline; null when none is set. */
  withdrawalDeadlineMet: boolean('withdrawal_deadline_met'),
  /** before_draw | after_draw | after_start, as at the request. */
  phase: text('phase').notNull(),
  replacementPersonId: integer('replacement_person_id').references(() => persons.id),
  replacementEligibility: jsonb('replacement_eligibility'),
  replacementEntryId: integer('replacement_entry_id').references(() => eventEntries.id),
  feeDifferencePaise: integer('fee_difference_paise').notNull().default(0),
  refundBasis: text('refund_basis'),
  refundAmountPaise: integer('refund_amount_paise'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A scale used at the weigh-in, with its calibration evidence. */
export const weighInScales = pgTable('weigh_in_scales', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  code: text('code').notNull(),
  label: text('label').notNull(),
  calibratedOn: date('calibrated_on'),
  certificateRef: text('certificate_ref'),
  checkWeightGrams: integer('check_weight_grams'),
  checkReadingGrams: integer('check_reading_grams'),
  checkedByPersonId: integer('checked_by_person_id').references(() => persons.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Every weighing, append-only. A correction is a new row naming the one it
 * corrects, who made it and why; the original is never altered.
 */
export const weighInRecords = pgTable('weigh_in_records', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  entryId: integer('entry_id').notNull().references(() => eventEntries.id),
  /** unofficial | official */
  kind: text('kind').notNull(),
  grams: integer('grams').notNull(),
  scaleCode: text('scale_code'),
  toleranceGrams: integer('tolerance_grams').notNull().default(0),
  /** passed | failed | no_limit */
  outcome: text('outcome').notNull(),
  attempt: integer('attempt').notNull().default(1),
  operatorPersonId: integer('operator_person_id').references(() => persons.id),
  operatorUserId: integer('operator_user_id'),
  correctsRecordId: integer('corrects_record_id'),
  correctionReason: text('correction_reason'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const weighInExceptions = pgTable('weigh_in_exceptions', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  entryId: integer('entry_id').notNull().references(() => eventEntries.id),
  reason: text('reason').notNull(),
  requestedByUserId: integer('requested_by_user_id'),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  /** pending | approved | rejected */
  status: text('status').notNull().default('pending'),
  decidedByUserId: integer('decided_by_user_id'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
});

/**
 * A tatami (competition area) of an event (drizzle/0095). `matches.mat` holds
 * its code. active | paused | closed; a paused tatami calls no new bout.
 */
export const tatamis = pgTable('tatamis', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  code: text('code').notNull(),
  name: text('name').notNull(),
  location: text('location'),
  status: text('status').notNull().default('active'),
  statusReason: text('status_reason'),
  operatorUserId: integer('operator_user_id'),
  equipment: text('equipment'),
  medicalContact: text('medical_contact'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
