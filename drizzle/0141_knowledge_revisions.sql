-- Encyclopedia revision history (security phase 3, 7 December 2026). Before
-- an article's working copy changes, the version it replaces is kept here with
-- who saved over it and when, so that any earlier text can be read and
-- restored. A restore is itself an edit: it returns the article to draft, and
-- only a named reviewer's approval publishes it again (src/db/knowledge.ts).
CREATE TABLE IF NOT EXISTS "knowledge_article_revisions" (
  "id" serial PRIMARY KEY,
  "article_id" integer NOT NULL REFERENCES "knowledge_articles"("id"),
  "title" text NOT NULL,
  "summary" text,
  "category" text,
  "body_markdown" text NOT NULL,
  "author_name" text,
  "author_credentials" text,
  "status_before" text,
  "replaced_by_user_id" integer,
  "replaced_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_article_revisions_article_idx" ON "knowledge_article_revisions" ("article_id", "replaced_at" DESC);
