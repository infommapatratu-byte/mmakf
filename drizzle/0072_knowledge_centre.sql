-- The Knowledge Centre: articles, their authors, their references, and the
-- editorial review that stands between a draft and the public.
--
-- The owner's directive (P4): a Knowledge Centre with articles, editorial
-- review, authors and references.
--
-- TWO COPIES OF EVERY ARTICLE. The working copy (title, summary, body,
-- category, byline, and the knowledge_references rows) is what authors edit.
-- The published copy (the published_* columns) is what the public reads, and
-- only an approval by a second person writes it. So an edit to a live article
-- never reaches the public unreviewed, and the article stays online while it
-- is being revised.
--
-- status describes the working copy: draft (being written or revised),
-- in_review (submitted), published (identical to what the public reads),
-- withdrawn (taken down, with the reason; the published copy is kept as the
-- record of what was said).

CREATE TABLE IF NOT EXISTS "knowledge_articles" (
  "id" serial PRIMARY KEY NOT NULL,
  "slug" text NOT NULL,
  "category" text NOT NULL,
  "title" text NOT NULL,
  "summary" text,
  "body_markdown" text NOT NULL DEFAULT '',
  "author_name" text NOT NULL,
  "author_credentials" text,
  "author_user_id" integer REFERENCES "users"("id"),
  "status" text NOT NULL DEFAULT 'draft',
  "review_notes" text,
  "submitted_at" timestamp with time zone,
  "submitted_by_user_id" integer REFERENCES "users"("id"),
  "published_title" text,
  "published_summary" text,
  "published_body_markdown" text,
  "published_category" text,
  "published_author_name" text,
  "published_author_credentials" text,
  "published_references" jsonb,
  "reviewer_user_id" integer REFERENCES "users"("id"),
  "reviewer_name" text,
  "first_published_at" timestamp with time zone,
  "revised_at" timestamp with time zone,
  "withdrawn_at" timestamp with time zone,
  "withdrawn_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "knowledge_articles_status_ck" CHECK ("status" IN ('draft', 'in_review', 'published', 'withdrawn')),
  CONSTRAINT "knowledge_articles_slug_ck" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_articles_slug_uk" ON "knowledge_articles" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_articles_status_idx" ON "knowledge_articles" ("status", "revised_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "knowledge_references" (
  "id" serial PRIMARY KEY NOT NULL,
  "article_id" integer NOT NULL REFERENCES "knowledge_articles"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "url" text,
  "publisher" text,
  "note" text,
  "display_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_references_article_idx" ON "knowledge_references" ("article_id", "display_order");
