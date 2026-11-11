// Review records for the karate style profiles (drizzle/0078_style_reviews.sql).
// Imported directly where needed, not re-exported from schema.ts.
import { pgTable, text, integer, timestamp } from 'drizzle-orm/pg-core';
import { users } from './schema';

export const styleReviews = pgTable('style_reviews', {
  slug: text('slug').primaryKey(),
  /** in_review | published | archived */
  status: text('status').notNull(),
  /** SHA-256 of the profile text that was last checked or approved. */
  contentHash: text('content_hash').notNull(),
  editorName: text('editor_name'),
  editorUserId: integer('editor_user_id').references(() => users.id),
  editorCheckedAt: timestamp('editor_checked_at', { withTimezone: true }),
  reviewerName: text('reviewer_name'),
  reviewerQualification: text('reviewer_qualification'),
  reviewerUserId: integer('reviewer_user_id').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  notes: text('notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
