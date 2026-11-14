// Password recovery (drizzle/0090): one-time codes and recovery questions.
// Lazy references only, so the re-export from schema.ts is safe.
import { pgTable, serial, text, integer, timestamp, index, primaryKey } from 'drizzle-orm/pg-core';
import { users } from './schema';

export const authCodes = pgTable('auth_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  purpose: text('purpose').notNull(),                 // password_reset
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ userIdx: index('auth_codes_user_idx').on(t.userId, t.createdAt) }));

export const securityAnswers = pgTable('security_answers', {
  userId: integer('user_id').notNull().references(() => users.id),
  questionKey: text('question_key').notNull(),
  answerHash: text('answer_hash').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.questionKey] }) }));
