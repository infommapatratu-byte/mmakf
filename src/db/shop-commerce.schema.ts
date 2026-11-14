// The international federation shop (drizzle/0084). See that migration for
// what each table is for; prices, rates and charges are all entered by the
// office in production and none is written in code.
//
// Every reference is lazy (`() => products.id`), so this module is safe to
// re-export from schema.ts.
import {
  pgTable, serial, bigserial, text, integer, bigint, boolean, timestamp, jsonb, primaryKey, index, uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users, persons } from './schema';
import { products, productVariants, orders } from './commerce.schema';

export const shopRegions = pgTable('shop_regions', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  /** Parts per million: 1.25× is 1_250_000. Null until the office sets it. */
  multiplierPpm: integer('multiplier_ppm'),
  /** The planning range the office approved; a multiplier outside it is refused. */
  minMultiplierPpm: integer('min_multiplier_ppm'),
  maxMultiplierPpm: integer('max_multiplier_ppm'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
});

export const shopCountries = pgTable('shop_countries', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  regionCode: text('region_code').notNull().references(() => shopRegions.code),
  currencyCode: text('currency_code').notNull(),
  /** draft: nothing sold; published: prices shown and orders taken; paused: hidden again. */
  status: text('status').notNull().default('draft'),
  multiplierPpm: integer('multiplier_ppm'),
  fxBufferBps: integer('fx_buffer_bps').notNull().default(0),
  priceStepMinor: integer('price_step_minor'),
  /** DAP: import taxes paid by the buyer on delivery. DDP: collected at checkout. */
  incoterm: text('incoterm').notNull().default('DAP'),
  importTaxBps: integer('import_tax_bps'),
  taxNote: text('tax_note'),
  shippingBasePaise: integer('shipping_base_paise'),
  shippingPerKgPaise: integer('shipping_per_kg_paise'),
  insuranceBps: integer('insurance_bps').notNull().default(0),
  carrier: text('carrier'),
  transitDaysMin: integer('transit_days_min'),
  transitDaysMax: integer('transit_days_max'),
  postalPattern: text('postal_pattern'),
  providers: text('providers').array().notNull().default([]),
  shippingConfirmedAt: timestamp('shipping_confirmed_at', { withTimezone: true }),
  shippingConfirmedByUserId: integer('shipping_confirmed_by_user_id').references(() => users.id),
  shippingConfirmedNote: text('shipping_confirmed_note'),
  paymentConfirmedAt: timestamp('payment_confirmed_at', { withTimezone: true }),
  paymentConfirmedByUserId: integer('payment_confirmed_by_user_id').references(() => users.id),
  paymentConfirmedNote: text('payment_confirmed_note'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  publishedByUserId: integer('published_by_user_id').references(() => users.id),
  /** [{ q, a }], written by the office for this country. */
  faq: jsonb('faq').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
});

export const shopCountryPrices = pgTable('shop_country_prices', {
  countryCode: text('country_code').notNull().references(() => shopCountries.code),
  variantId: integer('variant_id').notNull().references(() => productVariants.id),
  /** In the country's own minor units (yen, pence, cents). */
  priceMinor: bigint('price_minor', { mode: 'number' }).notNull(),
  setByUserId: integer('set_by_user_id').references(() => users.id),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.countryCode, t.variantId] }) }));

export const shopPaymentMethods = pgTable('shop_payment_methods', {
  provider: text('provider').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  currencies: text('currencies').array().notNull().default([]),
  testedAt: timestamp('tested_at', { withTimezone: true }),
  testedByUserId: integer('tested_by_user_id').references(() => users.id),
  testedNote: text('tested_note'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
});

export const shopReviews = pgTable('shop_reviews', {
  id: serial('id').primaryKey(),
  productId: integer('product_id').notNull().references(() => products.id),
  orderId: integer('order_id').notNull().references(() => orders.id),
  personId: integer('person_id').references(() => persons.id),
  rating: integer('rating').notNull(),
  title: text('title'),
  body: text('body').notNull(),
  displayName: text('display_name').notNull(),
  photos: jsonb('photos').notNull().default([]),
  status: text('status').notNull().default('pending'),
  moderatedByUserId: integer('moderated_by_user_id').references(() => users.id),
  moderatedAt: timestamp('moderated_at', { withTimezone: true }),
  moderationNote: text('moderation_note'),
  response: text('response'),
  responseBy: text('response_by'),
  responseAt: timestamp('response_at', { withTimezone: true }),
  helpfulCount: integer('helpful_count').notNull().default(0),
  reportCount: integer('report_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  orderProductUk: uniqueIndex('shop_reviews_order_product_uk').on(t.orderId, t.productId),
  productIdx: index('shop_reviews_product_idx').on(t.productId, t.status),
}));

export const shopQuestions = pgTable('shop_questions', {
  id: serial('id').primaryKey(),
  productId: integer('product_id').notNull().references(() => products.id),
  question: text('question').notNull(),
  askerName: text('asker_name'),
  askerEmail: text('asker_email'),
  status: text('status').notNull().default('pending'),
  answer: text('answer'),
  answeredByUserId: integer('answered_by_user_id').references(() => users.id),
  answeredAt: timestamp('answered_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ productIdx: index('shop_questions_product_idx').on(t.productId, t.status) }));

/** One anonymous shop event: no person, no session, no address, no device. */
export const shopEvents = pgTable('shop_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  event: text('event').notNull(),
  productId: integer('product_id'),
  query: text('query'),
  value: text('value'),
  country: text('country'),
  source: text('source'),
  landing: text('landing'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  createdIdx: index('shop_events_created_idx').on(t.createdAt),
  eventIdx: index('shop_events_event_idx').on(t.event, t.createdAt),
}));

export const shopSettings = pgTable('shop_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
});

export const shopCampaigns = pgTable('shop_campaigns', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  message: text('message').notNull(),
  couponCode: text('coupon_code'),
  linkUrl: text('link_url'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  countries: text('countries').array().notNull().default([]),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
});

export const shopRelations = pgTable('shop_relations', {
  id: serial('id').primaryKey(),
  fromProductId: integer('from_product_id').notNull().references(() => products.id),
  toProductId: integer('to_product_id').notNull().references(() => products.id),
  kind: text('kind').notNull().default('related'),
  reason: text('reason').notNull(),
  rank: integer('rank').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
}, (t) => ({ uk: uniqueIndex('shop_relations_uk').on(t.fromProductId, t.toProductId, t.kind) }));

export const shopSynonyms = pgTable('shop_synonyms', {
  id: serial('id').primaryKey(),
  term: text('term').notNull(),
  means: text('means').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
}, (t) => ({ termUk: uniqueIndex('shop_synonyms_term_uk').on(t.term) }));

export const guideReviews = pgTable('guide_reviews', {
  slug: text('slug').primaryKey(),
  status: text('status').notNull(),
  contentHash: text('content_hash').notNull(),
  editorName: text('editor_name'),
  editorUserId: integer('editor_user_id').references(() => users.id),
  editorCheckedAt: timestamp('editor_checked_at', { withTimezone: true }),
  reviewerName: text('reviewer_name'),
  reviewerQualification: text('reviewer_qualification'),
  reviewerUserId: integer('reviewer_user_id').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  notes: text('notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
