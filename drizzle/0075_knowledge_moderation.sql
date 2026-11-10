-- The Knowledge Centre's moderation engine and readers' reports.
--
-- The owner, 10 November 2026: articles need not all be checked by hand; an
-- engine moderates them (src/lib/moderation.ts). Each submission's result is
-- kept on the article (moderation), an article the engine published says so
-- (auto_published), and readers can report a live article: enough reports
-- from different readers take it down until the office looks at it.

ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "moderation" jsonb;
--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "auto_published" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "knowledge_reports" (
  "id" serial PRIMARY KEY NOT NULL,
  "article_id" integer NOT NULL REFERENCES "knowledge_articles"("id") ON DELETE CASCADE,
  "reason" text NOT NULL,
  "note" text,
  "reporter_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" integer REFERENCES "users"("id"),
  CONSTRAINT "knowledge_reports_reason_ck" CHECK ("reason" IN ('wrong', 'copied', 'offensive', 'personal', 'unsafe', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_reports_once_uk" ON "knowledge_reports" ("article_id", "reporter_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_reports_open_idx" ON "knowledge_reports" ("article_id", "resolved_at");
