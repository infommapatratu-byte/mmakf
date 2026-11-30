-- 0129: the National Karate League 2027's first two partners, published at the
-- owner's instruction (30 November 2026): "girivon is also the partner, you may
-- name the suitable partner also, their link tutor.org.in and girivon.com, and
-- you publish itself".
--
-- The kind of partner is chosen from what each says it does on its own site:
--   · TUTOR (www.tutor.org.in): programmes "from school to frontier research"
--     → Education Partner. Its draft from drizzle/0127 is published, with its
--     website; a kind the office has already changed is left as it is.
--   · GIRIVON (www.girivon.com): advanced computing infrastructure → Technology
--     Partner. Its logo, sent on a dark background, is in
--     /media/sponsors/girivon.png with the background transparent and the
--     white lettering dark, so it reads on the page's light background.
UPDATE "event_sponsors"
SET "category" = CASE WHEN "category" = 'co_sponsor' THEN 'education' ELSE "category" END,
    "website" = COALESCE("website", 'https://www.tutor.org.in/'),
    "status" = 'published',
    "published_at" = COALESCE("published_at", now()),
    "updated_at" = now()
WHERE "name" = 'TUTOR'
  AND "event_id" IN (SELECT "id" FROM "competition_events" WHERE "code" = 'MMAKF-EVT-2026-000001');--> statement-breakpoint

INSERT INTO "event_sponsors" ("event_id", "name", "category", "logo_url", "website", "status", "sort_order", "published_at")
SELECT e."id", 'GIRIVON', 'technology', '/media/sponsors/girivon.png', 'https://www.girivon.com/', 'published', 0, now()
FROM "competition_events" e
WHERE e."code" = 'MMAKF-EVT-2026-000001'
  AND NOT EXISTS (SELECT 1 FROM "event_sponsors" x WHERE x."event_id" = e."id" AND x."name" = 'GIRIVON');
