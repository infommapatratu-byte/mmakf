// The Knowledge Centre (drizzle/0072_knowledge_centre.sql).
// Imported directly by src/db/knowledge.ts; not re-exported from schema.ts.
import { pgTable, serial, text, integer, timestamp, jsonb, boolean } from 'drizzle-orm/pg-core';

export const knowledgeArticles = pgTable('knowledge_articles', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull(),
  // The working copy.
  category: text('category').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  bodyMarkdown: text('body_markdown').notNull().default(''),
  authorName: text('author_name').notNull(),
  authorCredentials: text('author_credentials'),
  authorUserId: integer('author_user_id'),
  status: text('status').notNull().default('draft'), // draft | in_review | published | withdrawn
  reviewNotes: text('review_notes'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  submittedByUserId: integer('submitted_by_user_id'),
  // The published copy: written only by an approval.
  publishedTitle: text('published_title'),
  publishedSummary: text('published_summary'),
  publishedBodyMarkdown: text('published_body_markdown'),
  publishedCategory: text('published_category'),
  publishedAuthorName: text('published_author_name'),
  publishedAuthorCredentials: text('published_author_credentials'),
  publishedReferences: jsonb('published_references'),
  reviewerUserId: integer('reviewer_user_id'),
  reviewerName: text('reviewer_name'),
  firstPublishedAt: timestamp('first_published_at', { withTimezone: true }),
  revisedAt: timestamp('revised_at', { withTimezone: true }),
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  withdrawnReason: text('withdrawn_reason'),
  // The moderation engine's last result, and whether it published this copy (migration 0075).
  moderation: jsonb('moderation'),
  autoPublished: boolean('auto_published').notNull().default(false),
  // Bulk web research must always wait for a named editor, even when the
  // automatic check would otherwise publish ordinary member submissions.
  editorialReviewRequired: boolean('editorial_review_required').notNull().default(false),
  sourceProvenance: jsonb('source_provenance'),
  publishedSourceProvenance: jsonb('published_source_provenance'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const knowledgeReferences = pgTable('knowledge_references', {
  id: serial('id').primaryKey(),
  articleId: integer('article_id').notNull(),
  title: text('title').notNull(),
  url: text('url'),
  publisher: text('publisher'),
  note: text('note'),
  displayOrder: integer('display_order').notNull().default(0),
});

/** Readers' reports on a live article (migration 0075). */
export const knowledgeReports = pgTable('knowledge_reports', {
  id: serial('id').primaryKey(),
  articleId: integer('article_id').notNull(),
  reason: text('reason').notNull(),
  note: text('note'),
  reporterKey: text('reporter_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedByUserId: integer('resolved_by_user_id'),
});

// The versions an article's working copy replaced (drizzle/0141), newest first
// when read. Written by updateArticleUnchecked() in src/db/knowledge.ts.
export const knowledgeArticleRevisions = pgTable('knowledge_article_revisions', {
  id: serial('id').primaryKey(),
  articleId: integer('article_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  category: text('category'),
  bodyMarkdown: text('body_markdown').notNull(),
  authorName: text('author_name'),
  authorCredentials: text('author_credentials'),
  statusBefore: text('status_before'),
  replacedByUserId: integer('replaced_by_user_id'),
  replacedAt: timestamp('replaced_at', { withTimezone: true }).notNull().defaultNow(),
});
