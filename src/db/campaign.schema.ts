// The championship campaign and its anonymous counts (drizzle/0145_site_campaigns.sql).
// Presentation only: the facts are read from the edition (competition_events).
import { pgTable, serial, text, integer, boolean, timestamp, date, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './schema';

export const siteCampaigns = pgTable('site_campaigns', {
  id: serial('id').primaryKey(),
  campaignKey: text('campaign_key').notNull().default('nkl'),
  version: integer('version').notNull(),
  eventCode: text('event_code').notNull(),
  state: text('state').notNull().default('draft'),
  headline: text('headline'),
  stripText: text('strip_text'),
  emergencyText: text('emergency_text'),
  heroImage: text('hero_image'),
  heroImageMobile: text('hero_image_mobile'),
  heroAlt: text('hero_alt'),
  heroVideo: text('hero_video'),
  countdownTo: text('countdown_to').notNull().default('start'),
  showHomeTakeover: boolean('show_home_takeover').notNull().default(true),
  showStrip: boolean('show_strip').notNull().default(true),
  showNav: boolean('show_nav').notNull().default(true),
  showMobileCta: boolean('show_mobile_cta').notNull().default(true),
  showInvites: boolean('show_invites').notNull().default(true),
  seoTitle: text('seo_title'),
  seoDescription: text('seo_description'),
  shareImage: text('share_image'),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  note: text('note'),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  publishedByUserId: integer('published_by_user_id').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  retiredAt: timestamp('retired_at', { withTimezone: true }),
}, (t) => ({
  versionUk: uniqueIndex('site_campaigns_version_uk').on(t.campaignKey, t.version),
}));

export const campaignMetrics = pgTable('campaign_metrics', {
  id: serial('id').primaryKey(),
  day: date('day').notNull(),
  campaignKey: text('campaign_key').notNull(),
  action: text('action').notNull(),
  source: text('source').notNull().default(''),
  ref: text('ref').notNull().default(''),
  device: text('device').notNull().default(''),
  region: text('region').notNull().default(''),
  n: integer('n').notNull().default(0),
}, (t) => ({
  keyUk: uniqueIndex('campaign_metrics_key_uk').on(t.day, t.campaignKey, t.action, t.source, t.ref, t.device, t.region),
}));
