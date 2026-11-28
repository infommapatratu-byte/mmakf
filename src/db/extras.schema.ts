// Tables of migration 0119. Imported directly by the modules that use them —
// not re-exported from schema.ts (see src/db/event-ops.schema.ts for why).
import { pgTable, serial, text, integer, timestamp, customType } from 'drizzle-orm/pg-core';
import { users, persons } from './schema';
import { competitionEvents } from './competition.schema';
import { delegations } from './nkl.schema';
import { serviceProviders, accommodationReservations, eventTravelRequests } from './event-ops.schema';

/** bytea, as bytes in and out on both drivers (postgres.js gives a Buffer, PGlite a Uint8Array). */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() { return 'bytea'; },
  toDriver(v) { return Buffer.from(v); },
  fromDriver(v) { return v instanceof Uint8Array ? v : new Uint8Array(v as any); },
});

export const privateFiles = pgTable('private_files', {
  id: serial('id').primaryKey(),
  ownerKind: text('owner_kind').notNull(),
  ownerId: integer('owner_id').notNull(),
  purpose: text('purpose').notNull(),
  filename: text('filename').notNull(),
  contentType: text('content_type').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  bytes: bytea('bytes').notNull(),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const roomingAssignments = pgTable('rooming_assignments', {
  id: serial('id').primaryKey(),
  reservationId: integer('reservation_id').notNull().references(() => accommodationReservations.id),
  roomNo: integer('room_no').notNull(),
  personId: integer('person_id').notNull().references(() => persons.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const eventVehicles = pgTable('event_vehicles', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  providerId: integer('provider_id').notNull().references(() => serviceProviders.id),
  label: text('label').notNull(),
  seats: integer('seats').notNull(),
  driverName: text('driver_name'),
  driverPhone: text('driver_phone'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tripAssignments = pgTable('trip_assignments', {
  id: serial('id').primaryKey(),
  travelRequestId: integer('travel_request_id').notNull().references(() => eventTravelRequests.id),
  vehicleId: integer('vehicle_id').notNull().references(() => eventVehicles.id),
  seats: integer('seats').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const providerStatements = pgTable('provider_statements', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  providerId: integer('provider_id').notNull().references(() => serviceProviders.id),
  reservationId: integer('reservation_id').references(() => accommodationReservations.id),
  description: text('description').notNull(),
  quantity: integer('quantity').notNull(),
  unitMinor: integer('unit_minor').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull().default('INR'),
  status: text('status').notNull().default('issued'),
  paidReference: text('paid_reference'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const delegationMealChoices = pgTable('delegation_meal_choices', {
  id: serial('id').primaryKey(),
  delegationId: integer('delegation_id').notNull().references(() => delegations.id),
  vegetarian: integer('vegetarian').notNull().default(0),
  nonVegetarian: integer('non_vegetarian').notNull().default(0),
  jain: integer('jain').notNull().default(0),
  vegan: integer('vegan').notNull().default(0),
  notes: text('notes'),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const specialists = pgTable('specialists', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  userId: integer('user_id').notNull().references(() => users.id),
  displayName: text('display_name').notNull(),
  discipline: text('discipline').notNull(),
  credentials: text('credentials').notNull(),
  bio: text('bio'),
  languages: text('languages'),
  city: text('city'),
  state: text('state'),
  modes: text('modes').notNull(),
  rateMinor: integer('rate_minor'),
  rateStatus: text('rate_status').notNull().default('proposed'),
  rateApprovedByUserId: integer('rate_approved_by_user_id').references(() => users.id),
  rateApprovedAt: timestamp('rate_approved_at', { withTimezone: true }),
  status: text('status').notNull().default('applied'),
  decisionNote: text('decision_note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const consultationRequests = pgTable('consultation_requests', {
  id: serial('id').primaryKey(),
  ref: text('ref').notNull(),
  specialistId: integer('specialist_id').notNull().references(() => specialists.id),
  requesterUserId: integer('requester_user_id').notNull().references(() => users.id),
  topic: text('topic').notNull(),
  details: text('details'),
  mode: text('mode').notNull(),
  preferredTimes: text('preferred_times'),
  status: text('status').notNull().default('requested'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  meetingNote: text('meeting_note'),
  amountMinor: integer('amount_minor'),
  billingStatus: text('billing_status').notNull().default('not_billed'),
  invoiceRef: text('invoice_ref'),
  paidReference: text('paid_reference'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  rating: integer('rating'),
  review: text('review'),
  ratedAt: timestamp('rated_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
