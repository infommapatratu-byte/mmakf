// The staff grade a role binding is held at (migration 0068). See
// src/lib/staff-ladder.ts for the ladder and src/lib/rbac.ts for how a grade
// narrows the role. Imported directly, not re-exported from schema.ts.

import { pgTable, integer, text, timestamp, index } from 'drizzle-orm/pg-core';
import { roleBindings, users } from './schema';

export const bindingGrades = pgTable('binding_grades', {
  bindingId: integer('binding_id').primaryKey().references(() => roleBindings.id),
  /** 1 = intern … 10 = C-level. */
  grade: integer('grade').notNull(),
  /** STAFF_FUNCTIONS key: which work the role is held for. */
  functionKey: text('function_key'),
  /** The job title as the office writes it ("Accounts executive"). */
  title: text('title'),
  setByUserId: integer('set_by_user_id').references(() => users.id),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  gradeIdx: index('binding_grades_grade_idx').on(t.grade),
}));
