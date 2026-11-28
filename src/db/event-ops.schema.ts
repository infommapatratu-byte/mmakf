// Event operations tables (migration 0117). Imported directly by the modules
// that use them — not re-exported from schema.ts — so nothing here can take
// part in schema.ts's eager-enum ordering (see src/db/team.schema.ts).
import { pgTable, serial, text, integer, timestamp, date, jsonb } from 'drizzle-orm/pg-core';
import { users, persons } from './schema';
import { competitionEvents } from './competition.schema';
import { delegations } from './nkl.schema';

export const serviceProviders = pgTable('service_providers', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  kind: text('kind').notNull(),
  subtype: text('subtype'),
  legalName: text('legal_name').notNull(),
  tradingName: text('trading_name'),
  representativeName: text('representative_name').notNull(),
  contactEmail: text('contact_email'),
  contactPhone: text('contact_phone').notNull(),
  address: text('address'),
  city: text('city').notNull(),
  state: text('state'),
  registrationNo: text('registration_no'),
  gstin: text('gstin'),
  details: jsonb('details').notNull().default({}),
  documents: jsonb('documents').notNull().default([]),
  documentsExpireOn: date('documents_expire_on'),
  status: text('status').notNull().default('applied'),
  decisionNote: text('decision_note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  applicantUserId: integer('applicant_user_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const eventProviderAssignments = pgTable('event_provider_assignments', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  providerId: integer('provider_id').notNull().references(() => serviceProviders.id),
  scope: text('scope').notNull(),
  status: text('status').notNull().default('requested'),
  decisionNote: text('decision_note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const hotelRoomBlocks = pgTable('hotel_room_blocks', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  providerId: integer('provider_id').notNull().references(() => serviceProviders.id),
  roomType: text('room_type').notNull(),
  bedsPerRoom: integer('beds_per_room').notNull(),
  roomsTotal: integer('rooms_total').notNull(),
  roomsHeld: integer('rooms_held').notNull().default(0),
  rateText: text('rate_text'),
  /** The hotel's own rate per room per night, in paise, for itemised statements (0119). */
  rateMinor: integer('rate_minor'),
  meals: text('meals'),
  policies: text('policies'),
  status: text('status').notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accommodationReservations = pgTable('accommodation_reservations', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  blockId: integer('block_id').notNull().references(() => hotelRoomBlocks.id),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  delegationId: integer('delegation_id').references(() => delegations.id),
  requestedByUserId: integer('requested_by_user_id').notNull().references(() => users.id),
  rooms: integer('rooms').notNull(),
  guests: integer('guests').notNull(),
  checkIn: date('check_in').notNull(),
  checkOut: date('check_out').notNull(),
  note: text('note'),
  status: text('status').notNull().default('requested'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const eventTravelRequests = pgTable('event_travel_requests', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  delegationId: integer('delegation_id').references(() => delegations.id),
  requestedByUserId: integer('requested_by_user_id').notNull().references(() => users.id),
  kind: text('kind').notNull(),
  travelDate: date('travel_date').notNull(),
  travelTime: text('travel_time'),
  fromPlace: text('from_place').notNull(),
  toPlace: text('to_place').notNull(),
  headcount: integer('headcount').notNull(),
  note: text('note'),
  status: text('status').notNull().default('requested'),
  providerId: integer('provider_id').references(() => serviceProviders.id),
  arrangedNote: text('arranged_note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const eventAccreditations = pgTable('event_accreditations', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  token: text('token').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  category: text('category').notNull(),
  holderName: text('holder_name').notNull(),
  personId: integer('person_id').references(() => persons.id),
  providerId: integer('provider_id').references(() => serviceProviders.id),
  delegationId: integer('delegation_id').references(() => delegations.id),
  zones: jsonb('zones').notNull(),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
  validTo: timestamp('valid_to', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('active'),
  revokedReason: text('revoked_reason'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  issuedByUserId: integer('issued_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accreditationCheckins = pgTable('accreditation_checkins', {
  id: serial('id').primaryKey(),
  accreditationId: integer('accreditation_id').notNull().references(() => eventAccreditations.id),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  zone: text('zone').notNull(),
  gate: text('gate'),
  result: text('result').notNull(),
  reason: text('reason'),
  byUserId: integer('by_user_id').references(() => users.id),
});

export const eventIncidents = pgTable('event_incidents', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  summary: text('summary').notNull(),
  location: text('location'),
  status: text('status').notNull().default('open'),
  reportedByUserId: integer('reported_by_user_id').references(() => users.id),
  closedNote: text('closed_note'),
  closedByUserId: integer('closed_by_user_id').references(() => users.id),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
