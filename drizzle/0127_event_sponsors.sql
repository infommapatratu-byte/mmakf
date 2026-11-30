-- 0127: sponsors, co-sponsors and partners of an event, and the sponsorship it
-- offers (owner, 30 November 2026, on the National Karate League page: "here we
-- can mention sponsors and co-sponsors of this event, and we can post
-- sponsorships as well starting with 20 crores as this is of huge event ...
-- also for the seller partner food, hotel, everything ... media, fitness ...
-- we should be able [to] add from admin with different type of sponsor
-- category").
--
-- 1. event_sponsors: one row per sponsor or partner of an event. A DRAFT until
--    the office publishes it at /admin/sponsors; only published rows appear on
--    the event page.
-- 2. sponsorship_packages: what the event offers sponsors. The league's
--    editions start with the title sponsorship at the owner's figure, ₹20 crore;
--    every other package is "price on request" until the office sets a price.
-- 3. The TUTOR logo the owner sent, its background made transparent, waiting as
--    a DRAFT co-sponsor of the 2027 edition: it appears only when the office
--    presses Publish (and may change the category first).
-- 4. A fitness partner kind beside food, hotel, transport, media and the rest
--    at /partners/apply.

CREATE TABLE IF NOT EXISTS "event_sponsors" (
  "id" serial PRIMARY KEY,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "name" text NOT NULL,
  "category" text NOT NULL,
  "logo_url" text,
  "website" text,
  "tagline" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'published')),
  "created_by_user_id" integer REFERENCES "users"("id"),
  "published_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_sponsors_event_idx" ON "event_sponsors" ("event_id", "status");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sponsorship_packages" (
  "id" serial PRIMARY KEY,
  "event_id" integer NOT NULL REFERENCES "competition_events"("id"),
  "category" text NOT NULL,
  "title" text NOT NULL,
  "price_paise" bigint CHECK ("price_paise" IS NULL OR "price_paise" > 0),
  "benefits" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "slots" integer CHECK ("slots" IS NULL OR "slots" BETWEEN 1 AND 999),
  "sort_order" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'published' CHECK ("status" IN ('published', 'hidden')),
  "updated_by_user_id" integer REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sponsorship_packages_event_idx" ON "sponsorship_packages" ("event_id", "status");--> statement-breakpoint

-- The league's sponsorship, for every edition that has none yet.
INSERT INTO "sponsorship_packages" ("event_id", "category", "title", "price_paise", "benefits", "slots", "sort_order")
SELECT e."id", p."category", p."title", p."price", p."benefits"::jsonb, p."slots", p."sort_order"
FROM "competition_events" e
CROSS JOIN (VALUES
  ('title', 'Title Sponsor', 20000000000::bigint, '["Naming rights: the edition is presented in your name","Your logo first on this page, on every entry confirmation, certificate and results sheet of the edition","Your branding on the competition areas, the main backdrop and the podium","Announcements throughout the event, and the presentation of the finals'' medals","VIP hospitality and a display area at the venue"]', 1, 1),
  ('co_sponsor', 'Co-Sponsor', NULL, '["Your logo beside the title sponsor’s on this page and on the main backdrop","Your branding on the competition areas","Announcements during the event","VIP hospitality and a display area at the venue"]', NULL, 2),
  ('associate', 'Associate Sponsor', NULL, '["Your logo on this page and on the sponsors’ board at the venue","Announcements during the event","Hospitality passes and a stall at the venue"]', NULL, 3),
  ('food', 'Official Food Partner', NULL, '["The only official food partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Catering for athletes, officials and spectators, agreed with the federation office","Stall space at the venue"]', NULL, 10),
  ('hospitality', 'Official Hotel and Hospitality Partner', NULL, '["The only official hotel partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Rooms for delegations and officials, agreed with the federation office"]', NULL, 11),
  ('travel', 'Official Travel Partner', NULL, '["The only official travel partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Transfers and travel for delegations, agreed with the federation office"]', NULL, 12),
  ('media', 'Official Media Partner', NULL, '["The only official media partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Media access to the finals and the medal ceremonies, agreed with the federation office"]', NULL, 13),
  ('broadcast', 'Official Broadcast Partner', NULL, '["The only official broadcast partner of the edition","Your logo in the partners’ section of this page","Rights to broadcast or stream the competition, agreed with the federation office"]', NULL, 14),
  ('fitness', 'Official Fitness Partner', NULL, '["The only official fitness partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Warm-up, recovery or physiotherapy support for athletes, agreed with the federation office","Stall space at the venue"]', NULL, 15),
  ('nutrition', 'Official Nutrition Partner', NULL, '["The only official nutrition partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Stall space at the venue"]', NULL, 16),
  ('beverage', 'Official Beverage Partner', NULL, '["The only official beverage partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Drinks for athletes and officials, agreed with the federation office"]', NULL, 17),
  ('medical', 'Official Medical Partner', NULL, '["The only official medical partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Medical cover at the venue, agreed with the federation office"]', NULL, 18),
  ('equipment', 'Official Equipment Partner', NULL, '["The only official equipment partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Equipment supplied to the competition, agreed with the federation office"]', NULL, 19),
  ('apparel', 'Official Apparel Partner', NULL, '["The only official apparel partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue","Officials’ and volunteers’ apparel, agreed with the federation office"]', NULL, 20),
  ('technology', 'Official Technology Partner', NULL, '["The only official technology partner of the edition","Your logo in the partners’ section of this page"]', NULL, 21),
  ('banking', 'Official Banking Partner', NULL, '["The only official banking partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue"]', NULL, 22),
  ('education', 'Official Education Partner', NULL, '["The only official education partner of the edition","Your logo in the partners’ section of this page and on the partners’ board at the venue"]', NULL, 23)
) AS p("category", "title", "price", "benefits", "slots", "sort_order")
WHERE e."series_code" = 'NKL'
  AND NOT EXISTS (SELECT 1 FROM "sponsorship_packages" x WHERE x."event_id" = e."id");--> statement-breakpoint

-- The logo the owner sent, as a draft co-sponsor of the 2027 edition.
INSERT INTO "event_sponsors" ("event_id", "name", "category", "logo_url", "status", "sort_order")
SELECT e."id", 'TUTOR', 'co_sponsor', '/media/sponsors/tutor.png', 'draft', 0
FROM "competition_events" e
WHERE e."code" = 'MMAKF-EVT-2026-000001'
  AND NOT EXISTS (SELECT 1 FROM "event_sponsors" x WHERE x."event_id" = e."id" AND x."name" = 'TUTOR');--> statement-breakpoint

ALTER TABLE "service_providers" DROP CONSTRAINT IF EXISTS "service_providers_kind_check";--> statement-breakpoint
ALTER TABLE "service_providers" ADD CONSTRAINT "service_providers_kind_check" CHECK ("kind" IN ('vendor', 'hotel', 'transport', 'catering', 'medical', 'security', 'venue', 'media', 'fitness'));
