// KIN Global Security: its staff directory, their roles and its audit chain
// (drizzle/0147_gsec_authority.sql; docs kept privately, see src/db/gsec.ts).
// Lazy references only.
import { pgTable, serial, bigserial, text, integer, timestamp, jsonb, uniqueIndex, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './schema';

export const gsecStaff = pgTable('gsec_staff', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  displayName: text('display_name').notNull(),
  status: text('status').notNull().default('active'),
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  offboardedAt: timestamp('offboarded_at', { withTimezone: true }),
}, (t) => ({
  userUk: uniqueIndex('gsec_staff_user_uk').on(t.userId),
}));

export const gsecBindings = pgTable('gsec_bindings', {
  id: serial('id').primaryKey(),
  staffId: integer('staff_id').notNull().references(() => gsecStaff.id),
  role: text('role').notNull(),
  scopeType: text('scope_type').notNull().default('global'),
  scopeRef: text('scope_ref'),
  reason: text('reason').notNull(),
  grantedByUserId: integer('granted_by_user_id').references(() => users.id),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedByUserId: integer('revoked_by_user_id').references(() => users.id),
  revokeReason: text('revoke_reason'),
}, (t) => ({
  staffIdx: index('gsec_bindings_staff_idx').on(t.staffId),
}));

export const gsecAudit = pgTable('gsec_audit', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityRef: text('entity_ref'),
  detail: jsonb('detail').notNull().default(sql`'{}'::jsonb`),
  prevHash: text('prev_hash').notNull(),
  hash: text('hash').notNull(),
}, (t) => ({
  hashUk: uniqueIndex('gsec_audit_hash_uk').on(t.hash),
  prevUk: uniqueIndex('gsec_audit_prev_uk').on(t.prevHash),
}));
