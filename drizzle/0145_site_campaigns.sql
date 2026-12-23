-- The championship campaign (owner, 23 December 2026: "establish NATIONAL
-- KARATE LEAGUE 2027 as the federation's flagship sporting event ... a
-- centrally controlled championship promotion system", Admin → National
-- Karate League → Campaign Management). src/db/campaigns.ts,
-- src/lib/nkl-campaign.ts. Adds tables and indexes only.
--
-- A campaign row holds presentation only: the headline, the strip, the
-- pictures, where it shows and when. Every fact — the dates, the city, the
-- venue, the registration status, the fees — is read from the edition's own
-- record (competition_events) when the page is drawn, so the two can never
-- disagree. Each change is a new version; publishing one retires the one that
-- was live, and publishing an older version again is the rollback.
CREATE TABLE IF NOT EXISTS site_campaigns (
  id serial PRIMARY KEY,
  campaign_key text NOT NULL DEFAULT 'nkl',
  version integer NOT NULL,
  event_code text NOT NULL,
  state text NOT NULL DEFAULT 'draft',
  headline text,
  strip_text text,
  emergency_text text,
  hero_image text,
  hero_image_mobile text,
  hero_alt text,
  hero_video text,
  countdown_to text NOT NULL DEFAULT 'start',
  show_home_takeover boolean NOT NULL DEFAULT true,
  show_strip boolean NOT NULL DEFAULT true,
  show_nav boolean NOT NULL DEFAULT true,
  show_mobile_cta boolean NOT NULL DEFAULT true,
  show_invites boolean NOT NULL DEFAULT true,
  seo_title text,
  seo_description text,
  share_image text,
  starts_at timestamptz,
  ends_at timestamptz,
  note text,
  created_by_user_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_by_user_id integer REFERENCES users(id),
  published_at timestamptz,
  retired_at timestamptz,
  CONSTRAINT site_campaigns_state_ck CHECK (state IN ('draft', 'published', 'retired')),
  CONSTRAINT site_campaigns_countdown_ck CHECK (countdown_to IN ('start', 'deadline', 'none')),
  CONSTRAINT site_campaigns_window_ck CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS site_campaigns_version_uk ON site_campaigns (campaign_key, version);
--> statement-breakpoint
-- One live version per campaign, at the database rather than in a handler.
CREATE UNIQUE INDEX IF NOT EXISTS site_campaigns_one_live_uk ON site_campaigns (campaign_key) WHERE state = 'published';
--> statement-breakpoint
-- Anonymous counts for the campaign's report: how often the flagship was shown,
-- what was clicked and shared, and where the visit came from. No cookie, no
-- address, no identifier; one row per day and combination, counted up.
CREATE TABLE IF NOT EXISTS campaign_metrics (
  id serial PRIMARY KEY,
  day date NOT NULL,
  campaign_key text NOT NULL,
  action text NOT NULL,
  source text NOT NULL DEFAULT '',
  ref text NOT NULL DEFAULT '',
  device text NOT NULL DEFAULT '',
  region text NOT NULL DEFAULT '',
  n integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS campaign_metrics_key_uk ON campaign_metrics (day, campaign_key, action, source, ref, device, region);
