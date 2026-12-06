// Staff access by grade — giving an employee the access their function and
// level call for, for a workforce of thousands.
//
// gradeStaff() is the one door: it picks the role from the function
// (src/lib/staff-ladder.ts), grants it through grantRole() in src/db/users.ts —
// the same call the Accounts page makes, audited the same way — and records the
// grade beside it in binding_grades, in ONE transaction, so a role can never be
// left held in full because its grade failed to save. src/lib/rbac.ts then
// narrows the role to the grade on every check.
//
// The granter's own authority bounds every grant (canGrantRole: no one confers
// more than they hold), and restricted roles still need a super administrator.

import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { bindingGrades } from '@/db/staff-grades.schema';
import type { AuditContext } from '@/db/federation';
import { writeAudit } from '@/db/federation';
import { grantRole, revokeRole } from '@/db/users';
import { userBySignIn } from '@/db/sign-in-ids';
import { assertCanAnywhere, canGrantRole, ForbiddenError, type Principal, type ScopeType } from '@/lib/rbac';
import { STAFF_FUNCTIONS, functionOf, gradeOf, roleFor } from '@/lib/staff-ladder';

type DB = any;

export class StaffAccessError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'StaffAccessError'; }
}
export const isStaffAccessError = (e: unknown): e is StaffAccessError => e instanceof StaffAccessError;

export interface GradeInput {
  email?: string | null;
  userId?: number | null;
  functionKey: string;
  grade: number;
  scopeType: ScopeType;
  scopeId?: number | null;
  title?: string | null;
  /** Fixed-term access (interns, contracts): it lapses on this date. */
  expiresOn?: string | null;
}

/** Give, change or promote one person's staff access. */
export async function gradeStaff(db: DB, ctx: AuditContext, input: GradeInput, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'role:grant');
  const fn = functionOf(String(input.functionKey ?? ''));
  if (!fn) throw new StaffAccessError('bad_function', 'Choose the work this person does.');
  const grade = gradeOf(Number(input.grade));
  if (!grade) throw new StaffAccessError('bad_grade', 'Choose the grade, from intern to C-level.');
  const scopeType = input.scopeType;
  if (!fn.scopes.includes(scopeType as any)) throw new StaffAccessError('bad_scope', `${fn.label} is held at ${fn.scopes.join(' or ')} level.`);
  const scopeId = scopeType === 'national' ? null : Number(input.scopeId);
  if (scopeType !== 'national' && !(scopeId! > 0)) throw new StaffAccessError('scope_required', `Choose the ${scopeType}.`);
  let expiresAt: Date | null = null;
  if (input.expiresOn) {
    const t = Date.parse(`${String(input.expiresOn).slice(0, 10)}T23:59:59+05:30`);
    if (Number.isNaN(t) || t <= now.getTime()) throw new StaffAccessError('bad_expiry', 'The end date must be in the future.');
    expiresAt = new Date(t);
  }

  const email = String(input.email ?? '').trim().toLowerCase();
  const [user] = input.userId
    ? await db.select().from(s.users).where(eq(s.users.id, Number(input.userId))).limit(1)
    // The account's own email, its staff sign-in name (or one it used to carry),
    // its member number or its phone (src/db/sign-in-ids.ts).
    : email ? [await userBySignIn(db, email)].filter(Boolean) : [];
  if (!user) throw new StaffAccessError('no_account', 'No account has that email, sign-in name or member number. Create the account first on the Accounts page (the sign-in is sent by WhatsApp and email), then give the access here.');
  if (user.status === 'disabled') throw new StaffAccessError('disabled', 'That account is disabled.');

  const role = roleFor(fn, grade.rank);
  if (!canGrantRole(ctx.principal, role, { scopeType, scopeId }, grade.rank)) throw new ForbiddenError('role:grant');

  const title = input.title ? String(input.title).trim().slice(0, 120) || null : null;
  const result = await db.transaction(async (tx: DB) => {
    const binding = await grantRole(tx, { ...ctx, reason: `Staff access: ${fn.label}, ${grade.label}` }, { userId: user.id, role, scopeType, scopeId, expiresAt });
    await tx.insert(bindingGrades).values({ bindingId: binding.id, grade: grade.rank, functionKey: fn.key, title, setByUserId: ctx.principal.userId ?? null, setAt: now })
      .onConflictDoUpdate({ target: bindingGrades.bindingId, set: { grade: grade.rank, functionKey: fn.key, title, setByUserId: ctx.principal.userId ?? null, setAt: now } });
    // Promoted across a role boundary (operations → director): the old role for
    // the same work is withdrawn, so a promotion never leaves two of them.
    const older = await tx.select({ id: s.roleBindings.id }).from(s.roleBindings)
      .innerJoin(bindingGrades, eq(bindingGrades.bindingId, s.roleBindings.id))
      .where(and(eq(s.roleBindings.userId, user.id), eq(s.roleBindings.status, 'active'), eq(bindingGrades.functionKey, fn.key), sql`${s.roleBindings.id} <> ${binding.id}`));
    for (const o of older) await revokeRole(tx, ctx, o.id, `Replaced by ${fn.label} at ${grade.label}`);
    await writeAudit(tx, { ...ctx, reason: `Staff grade set: ${grade.label}` }, {
      entityType: 'role_binding', entityId: binding.id, action: 'update',
      newValue: { grade: grade.rank, function: fn.key, role, scopeType, scopeId, title, expiresAt: expiresAt?.toISOString() ?? null },
    });
    return { bindingId: binding.id as number, replaced: older.length };
  });
  return { ...result, userId: user.id as number, email: user.email as string, role, grade: grade.rank, gradeLabel: grade.label, function: fn.label };
}

/** Withdraw one staff role (the binding is revoked, never deleted). */
export async function removeStaffAccess(db: DB, ctx: AuditContext, bindingId: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'role:grant');
  if (!String(reason ?? '').trim()) throw new StaffAccessError('reason_required', 'Say why the access is withdrawn.');
  const [b] = await db.select().from(s.roleBindings).where(eq(s.roleBindings.id, Number(bindingId))).limit(1);
  if (!b) throw new StaffAccessError('not_found', 'No such access.');
  if (!canGrantRole(ctx.principal, b.role, { scopeType: b.scopeType, scopeId: b.scopeId ?? null })) throw new ForbiddenError('role:grant');
  await revokeRole(db, ctx, b.id, reason);
}

export interface StaffRow {
  bindingId: number; userId: number; email: string; name: string | null; federationId: string | null;
  role: string; scopeType: string; scopeId: number | null; grade: number; functionKey: string | null;
  title: string | null; expiresAt: Date | null; setAt: Date;
}

/** The graded staff, searchable and paged — built for thousands, not dozens. */
export async function staffDirectory(
  db: DB, principal: Principal,
  opts: { q?: string; grade?: number | null; functionKey?: string | null; limit?: number; offset?: number } = {},
): Promise<{ rows: StaffRow[]; total: number; byGrade: Record<number, number> }> {
  assertCanAnywhere(principal, 'user:read');
  const conds: any[] = [eq(s.roleBindings.status, 'active')];
  const q = String(opts.q ?? '').trim().slice(0, 80);
  if (q) conds.push(or(ilike(s.users.email, `%${q}%`), ilike(s.users.username, `%${q}%`), ilike(s.persons.fullName, `%${q}%`), ilike(bindingGrades.title, `%${q}%`)));
  if (opts.grade) conds.push(eq(bindingGrades.grade, Number(opts.grade)));
  if (opts.functionKey) conds.push(eq(bindingGrades.functionKey, String(opts.functionKey)));
  const where = and(...conds);
  const base = () => db.select({
    bindingId: s.roleBindings.id, userId: s.users.id, email: s.users.email, name: s.persons.fullName, federationId: s.persons.federationId,
    role: s.roleBindings.role, scopeType: s.roleBindings.scopeType, scopeId: s.roleBindings.scopeId, grade: bindingGrades.grade,
    functionKey: bindingGrades.functionKey, title: bindingGrades.title, expiresAt: s.roleBindings.expiresAt, setAt: bindingGrades.setAt,
  }).from(bindingGrades)
    .innerJoin(s.roleBindings, eq(s.roleBindings.id, bindingGrades.bindingId))
    .innerJoin(s.users, eq(s.users.id, s.roleBindings.userId))
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId));
  const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
  const rows = await base().where(where).orderBy(desc(bindingGrades.grade), asc(s.users.email)).limit(limit).offset(Math.max(0, opts.offset ?? 0));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(bindingGrades)
    .innerJoin(s.roleBindings, eq(s.roleBindings.id, bindingGrades.bindingId))
    .innerJoin(s.users, eq(s.users.id, s.roleBindings.userId))
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(where);
  const counts = await db.select({ grade: bindingGrades.grade, n: sql<number>`count(*)::int` }).from(bindingGrades)
    .innerJoin(s.roleBindings, eq(s.roleBindings.id, bindingGrades.bindingId))
    .where(eq(s.roleBindings.status, 'active')).groupBy(bindingGrades.grade);
  const byGrade: Record<number, number> = {};
  for (const c of counts) byGrade[Number(c.grade)] = Number(c.n);
  return { rows, total: Number(n ?? 0), byGrade };
}

export { STAFF_FUNCTIONS };
