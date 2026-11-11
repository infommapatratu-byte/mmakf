-- 0078 — review records for the karate style profiles (src/data/karate-styles.ts).
--
-- The profiles were drafted with AI assistance. The brief of 11 November 2026:
-- "Do not automatically publish unverified AI-generated content" and "Require
-- human approval before publishing". A profile is public only while it has a
-- row here in status 'published' whose content_hash matches the profile's text
-- as it now stands: editing the text in code withdraws it until it is read and
-- approved again. The reviewer's name and qualification are shown on the page.
CREATE TABLE IF NOT EXISTS "style_reviews" (
  "slug" text PRIMARY KEY,
  "status" text NOT NULL CHECK ("status" IN ('in_review', 'published', 'archived')),
  "content_hash" text NOT NULL,
  "editor_name" text,
  "editor_user_id" integer REFERENCES "users"("id"),
  "editor_checked_at" timestamp with time zone,
  "reviewer_name" text,
  "reviewer_qualification" text,
  "reviewer_user_id" integer REFERENCES "users"("id"),
  "published_at" timestamp with time zone,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "style_reviews_published_has_reviewer" CHECK (
    "status" <> 'published' OR ("reviewer_name" IS NOT NULL AND "reviewer_qualification" IS NOT NULL AND "published_at" IS NOT NULL)
  )
);
