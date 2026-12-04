-- Provenance for sourced encyclopedia entries, and a hard human-review gate
-- for bulk research imports. The public copy receives a snapshot only when a
-- named reviewer approves the article.
ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "editorial_review_required" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "source_provenance" jsonb;
--> statement-breakpoint
ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "published_source_provenance" jsonb;
