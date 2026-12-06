// The staff ladder — intern to C-level — for a workforce of thousands (the
// owner, 9 November 2026). A role says which work; the grade says how much of
// its authority. Drives the real RBAC, the real grant path and resolvePrincipal.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { bindingGrades } from '../src/db/staff-grades.schema';
import { __setTestClient } from '../src/db';
import { createUser, resolvePrincipal, grantRole } from '../src/db/users';
import { gradeStaff, removeStaffAccess, staffDirectory } from '../src/db/staff-access';
import { STAFF_GRADES, STAFF_FUNCTIONS, gradeAllows, roleFor, functionOf } from '../src/lib/staff-ladder';
import { can, canAnywhere, canGrantRole, ForbiddenError, legacyAdminPrincipal, type Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://staff-access-test/pglite';
let db: any;
let superP: Principal;
let n = 0;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const ctx = (p: Principal) => ({ principal: p, reason: 'test', authority: 'test' }) as any;
async function account() {
  const u = await createUser(db, { email: `staff${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
  // Two-step sign-in set up: privileged roles hold nothing without it (src/db/mfa-accounts.ts).
  await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, u.id));
  return u;
}
const principalOf = async (userId: number) => (await resolvePrincipal(db, userId, 0))!;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
  const su = await account();
  await grantRole(db, sys, { userId: su.id, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
  superP = await principalOf(su.id);
}, 120_000);

describe('the ladder', () => {
  it('has ten grades, intern to C-level, and every function names a real role', () => {
    expect(STAFF_GRADES.map((g) => g.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(STAFF_GRADES[0].label).toBe('Intern');
    expect(STAFF_GRADES[9].label).toBe('C-level');
    for (const f of STAFF_FUNCTIONS) expect(typeof roleFor(f, 1)).toBe('string');
    expect(roleFor(functionOf('executive_office')!, 10)).toBe('FEDERATION_ADMIN');
    expect(roleFor(functionOf('training_operations')!, 8)).toBe('TRAINING_DIRECTOR');
  });

  it('an intern reads; an assistant also answers tickets; executives work; managers decide', () => {
    expect(gradeAllows(1, 'finance:read')).toBe(true);
    expect(gradeAllows(1, 'finance:write')).toBe(false);
    expect(gradeAllows(1, 'support:write')).toBe(false);
    expect(gradeAllows(1, 'task:write')).toBe(true);
    expect(gradeAllows(1, 'person:read_pii')).toBe(false);
    expect(gradeAllows(2, 'support:write')).toBe(true);
    expect(gradeAllows(2, 'program:write')).toBe(false);
    expect(gradeAllows(3, 'program:write')).toBe(true);
    expect(gradeAllows(3, 'person:read_pii')).toBe(true);
    expect(gradeAllows(5, 'program:approve')).toBe(false);
    expect(gradeAllows(5, 'certificate:issue')).toBe(false);
    expect(gradeAllows(5, 'export:run')).toBe(false);
    expect(gradeAllows(6, 'program:approve')).toBe(true);
    expect(gradeAllows(null, 'program:approve')).toBe(true); // no grade: the role in full, as before
  });
});

describe('giving access by grade', () => {
  it('a finance intern can read the accounts and change nothing', async () => {
    const u = await account();
    const r = await gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'finance', grade: 1, scopeType: 'national', title: 'Accounts intern', expiresOn: '2099-06-30' });
    expect(r).toMatchObject({ role: 'FINANCE_OFFICER', grade: 1 });
    const p = await principalOf(u.id);
    expect(p.bindings[0]).toMatchObject({ role: 'FINANCE_OFFICER', grade: 1 });
    expect(canAnywhere(p, 'finance:read')).toBe(true);
    expect(canAnywhere(p, 'finance:write')).toBe(false);
    expect(can(p, 'finance:write', { stateUnitId: 1 })).toBe(false);
    expect(canAnywhere(p, 'export:run')).toBe(false);
  });

  it('promotion to manager gives the decisions; a promotion across roles withdraws the old one', async () => {
    const u = await account();
    await gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'training_operations', grade: 3, scopeType: 'national' });
    let p = await principalOf(u.id);
    expect(canAnywhere(p, 'program:write')).toBe(true);
    expect(canAnywhere(p, 'program:approve')).toBe(false);
    const up = await gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'training_operations', grade: 8, scopeType: 'national' });
    expect(up).toMatchObject({ role: 'TRAINING_DIRECTOR', replaced: 1 });
    p = await principalOf(u.id);
    expect(p.bindings.map((b) => [b.role, b.grade])).toEqual([['TRAINING_DIRECTOR', 8]]);
    expect(canAnywhere(p, 'program:approve')).toBe(true);
  });

  it('nobody gives more than they hold, and a graded granter is bounded by their grade', async () => {
    // A state HR executive (grade 3) cannot grant anything: role:grant is a decision.
    const hr = await account();
    await gradeStaff(db, ctx(superP), { email: hr.email, functionKey: 'hr', grade: 3, scopeType: 'national' });
    const hrP = await principalOf(hr.id);
    const target = await account();
    await expect(gradeStaff(db, ctx(hrP), { email: target.email, functionKey: 'member_services', grade: 1, scopeType: 'national' })).rejects.toBeInstanceOf(ForbiddenError);
    // canGrantRole compares against the grade being given.
    const finManagerOnly: Principal = { userId: null, label: 'x', bindings: [{ role: 'FINANCE_OFFICER', scopeType: 'national', scopeId: null }] };
    expect(canGrantRole(finManagerOnly, 'FINANCE_OFFICER', { scopeType: 'national', scopeId: null }, 1)).toBe(false); // no role:grant at all
  });

  it('a state-scoped role must name its state; a national-only function refuses a state', async () => {
    const u = await account();
    await expect(gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'state_office', grade: 6, scopeType: 'state' })).rejects.toMatchObject({ code: 'scope_required' });
    await expect(gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'executive_office', grade: 10, scopeType: 'state', scopeId: 1 })).rejects.toMatchObject({ code: 'bad_scope' });
    await expect(gradeStaff(db, ctx(superP), { email: 'nobody@example.com', functionKey: 'finance', grade: 3, scopeType: 'national' })).rejects.toMatchObject({ code: 'no_account' });
  });

  it('a C-level executive office holder is a federation administrator', async () => {
    const u = await account();
    const r = await gradeStaff(db, ctx(superP), { email: u.email, functionKey: 'executive_office', grade: 10, scopeType: 'national', title: 'Chief Executive Officer' });
    expect(r.role).toBe('FEDERATION_ADMIN');
    const p = await principalOf(u.id);
    expect(canAnywhere(p, 'program:approve')).toBe(true);
  });

  it('the directory pages and counts by grade, and access can be withdrawn', async () => {
    const d = await staffDirectory(db, superP, { limit: 2 });
    expect(d.total).toBeGreaterThanOrEqual(4);
    expect(d.rows).toHaveLength(2);
    expect(d.rows[0].grade).toBeGreaterThanOrEqual(d.rows[1].grade);
    expect(d.byGrade[10]).toBe(1);
    const intern = (await staffDirectory(db, superP, { q: 'Accounts intern' })).rows[0];
    await expect(removeStaffAccess(db, ctx(superP), intern.bindingId, '')).rejects.toMatchObject({ code: 'reason_required' });
    await removeStaffAccess(db, ctx(superP), intern.bindingId, 'Internship ended');
    const p = await principalOf(intern.userId);
    expect(canAnywhere(p, 'finance:read')).toBe(false);
  });

  it('an ungraded role is held in full, exactly as before the ladder', async () => {
    const u = await account();
    await grantRole(db, sys, { userId: u.id, role: 'FINANCE_OFFICER', scopeType: 'national', scopeId: null });
    const p = await principalOf(u.id);
    expect(p.bindings[0].grade ?? null).toBeNull();
    expect(canAnywhere(p, 'finance:write')).toBe(true);
    expect(await db.select().from(bindingGrades).where(eq(bindingGrades.bindingId, -1))).toEqual([]);
  });
});
