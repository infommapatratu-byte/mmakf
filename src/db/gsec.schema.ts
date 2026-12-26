// KIN Global Security: its staff directory, their roles and its audit chain
// (drizzle/0147_gsec_authority.sql; docs kept privately, see src/db/gsec.ts),
// and where each service stands and which public pages are approved
// (drizzle/0158_gsec_services_and_pages.sql, src/db/gsec-public.ts).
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

/** A history: rows are only added. The row with the highest id for a service and place is its status. */
export const gsecServiceAvailability = pgTable('gsec_service_availability', {
  id: serial('id').primaryKey(),
  serviceCode: text('service_code').notNull(),
  country: text('country').notNull().default('IN'),
  region: text('region'),
  status: text('status').notNull(),
  /** Why, for staff: never shown on a public page. */
  reason: text('reason').notNull(),
  /** For Awaiting authorisation: the authority applied to, and the application's reference (staff only). */
  authority: text('authority'),
  applicationRef: text('application_ref'),
  setByUserId: integer('set_by_user_id').references(() => users.id),
  setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  svcIdx: index('gsec_service_availability_svc_idx').on(t.serviceCode, t.country, t.region, t.id),
}));

/** A director's approval of one public page's exact words. At most one in force per page; withdrawn, never removed. */
export const gsecContentApprovals = pgTable('gsec_content_approvals', {
  id: serial('id').primaryKey(),
  unit: text('unit').notNull(),
  contentHash: text('content_hash').notNull(),
  reviewerStaffId: integer('reviewer_staff_id').notNull().references(() => gsecStaff.id),
  reviewerUserId: integer('reviewer_user_id').notNull().references(() => users.id),
  reviewerName: text('reviewer_name').notNull(),
  reviewerQualification: text('reviewer_qualification').notNull(),
  /** Who else reviewed the text, such as counsel, and their reference: kept for staff, never published. */
  legalReview: text('legal_review'),
  approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  withdrawnByUserId: integer('withdrawn_by_user_id').references(() => users.id),
  withdrawReason: text('withdraw_reason'),
}, (t) => ({
  liveUk: uniqueIndex('gsec_content_approvals_live_uk').on(t.unit).where(sql`withdrawn_at is null`),
  unitIdx: index('gsec_content_approvals_unit_idx').on(t.unit, t.id),
}));
