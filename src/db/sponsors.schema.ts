// Event sponsors and sponsorship packages (migration 0127). Imported directly by
// the modules that use them, not re-exported from schema.ts, so nothing here can
// take part in schema.ts's eager-enum ordering (see src/db/team.schema.ts).
import { pgTable, serial, text, integer, bigint, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { users } from './schema';
import { competitionEvents } from './competition.schema';

/** A sponsor or partner of one event, shown on its page once published. */
export const eventSponsors = pgTable('event_sponsors', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  name: text('name').notNull(),
  /** src/lib/sponsors.ts SPONSOR_CATEGORIES. */
  category: text('category').notNull(),
  /** In a partner category: official (or null), co_sponsor or associate (migration 0130). */
  tier: text('tier'),
  /** /media/... or https; a transparent-background image (the admin desk removes a plain background on upload). */
  logoUrl: text('logo_url'),
  website: text('website'),
  /** One line under the logo, optional. */
  tagline: text('tagline'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** draft | published */
  status: text('status').notNull().default('draft'),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A sponsorship an event offers: what it is, what it costs, what it includes. */
export const sponsorshipPackages = pgTable('sponsorship_packages', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  /** src/lib/sponsors.ts SPONSOR_CATEGORIES. */
  category: text('category').notNull(),
  title: text('title').notNull(),
  /** Paise; null = price on request. bigint: ₹20 crore is 20,00,00,00,000 paise. */
  pricePaise: bigint('price_paise', { mode: 'number' }),
  /** ["Naming rights: …", …] */
  benefits: jsonb('benefits').notNull().default([]),
  /** How many of this package the event sells; null = no stated limit. */
  slots: integer('slots'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** published | hidden */
  status: text('status').notNull().default('published'),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** An application for one of an event's sponsorships or partnerships (migration 0130). */
export const sponsorshipApplications = pgTable('sponsorship_applications', {
  id: serial('id').primaryKey(),
  /** MMAKF-SPN-<year>-<n>, quoted to the applicant. */
  ref: text('ref').notNull(),
  eventId: integer('event_id').notNull().references(() => competitionEvents.id),
  packageId: integer('package_id').references(() => sponsorshipPackages.id),
  category: text('category').notNull(),
  /** In a partner category: official, co_sponsor or associate; null for the title, co-sponsor and associate packages. */
  tier: text('tier'),
  /** The package's name when the application was sent. */
  packageTitle: text('package_title').notNull(),
  organisation: text('organisation').notNull(),
  contactName: text('contact_name').notNull(),
  designation: text('designation'),
  email: text('email'),
  phone: text('phone').notNull(),
  city: text('city'),
  website: text('website'),
  industry: text('industry'),
  gstin: text('gstin'),
  /** cash | in_kind | both */
  contribution: text('contribution'),
  /** src/lib/sponsors.ts BUDGET_OPTIONS key */
  budget: text('budget'),
  objectives: jsonb('objectives').notNull().default([]),
  message: text('message'),
  /** The applicant's own key: it opens the confirmation payment. */
  accessToken: text('access_token'),
  /** new | in_discussion | agreed | declined | withdrawn */
  status: text('status').notNull().default('new'),
  officeNote: text('office_note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
