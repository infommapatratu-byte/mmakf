// Creating every kind of account from the office, under the existing grant rules.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createUser, grantRole, resolvePrincipal, signIn } from '../src/db/users';
import { createAccount, addRole, removeRole, resetPassword, setStatus, listAccounts, ACCOUNT_TYPES, oneTimePassword } from '../src/db/accounts';
import { legacyAdminPrincipal, ROLES } from '../src/lib/rbac';

const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;

describe('account types', () => {
  it('every role in the model can be created, members need none, and every key is unique', () => {
    const roles = new Set(ACCOUNT_TYPES.map((t) => t.role).filter(Boolean));
    for (const r of ROLES) if (!['ATHLETE', 'MEMBER', 'PARENT'].includes(r)) expect(roles.has(r as any), r).toBe(true);
    expect(ACCOUNT_TYPES.find((t) => t.key === 'member')!.role).toBeNull();
    expect(new Set(ACCOUNT_TYPES.map((t) => t.key)).size).toBe(ACCOUNT_TYPES.length);
  });
  it('one-time passwords are long and unambiguous', () => {
    const p = oneTimePassword();
    expect(p).toMatch(/^[A-Za-z2-9]{6}-[A-Za-z2-9]{6}-[A-Za-z2-9]{6}$/);
    expect(p).not.toMatch(/[O0Il1]/);
  });
});

describe('the office creates and manages accounts', () => {
  let db: any;
  let superId: number, stateAdminId: number, stateId: number, otherStateId: number, dojoId: number;
  const ctxOf = async (userId: number) => {
    const [u] = await db.select().from(s.users).where(eq(s.users.id, userId));
    return { principal: await resolvePrincipal(db, userId, u.sessionEpoch ?? 0), reason: 'test', authority: 'user' } as any;
  };

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    [{ id: stateId }] = await db.insert(s.stateUnits).values({ code: 'JH', name: 'Jharkhand', state: 'Jharkhand' } as any).returning();
    [{ id: otherStateId }] = await db.insert(s.stateUnits).values({ code: 'BR', name: 'Bihar', state: 'Bihar' } as any).returning();
    [{ id: dojoId }] = await db.insert(s.dojos).values({ code: 'RNC', name: 'Ranchi Hombu', stateUnitId: stateId } as any).returning();
    superId = (await createUser(db, { email: 'super@example.com', password: 'correct horse battery staple 8' } as any)).id;
    await grantRole(db, sys, { userId: superId, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
    stateAdminId = (await createUser(db, { email: 'state@example.com', password: 'correct horse battery staple 8' } as any)).id;
    await grantRole(db, sys, { userId: stateAdminId, role: 'STATE_ADMIN', scopeType: 'state', scopeId: stateId });
    await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-000401', fullName: 'Asha Devi', status: 'active' });
  }, 120_000);

  it('a super administrator creates a national administrator; the one-time password works once and must be changed', async () => {
    const ctx = await ctxOf(superId);
    const r = await createAccount(db, ctx, { email: 'Admin2@Example.com', typeKey: 'federation_admin' });
    expect(r.email).toBe('admin2@example.com');
    const login = await signIn(db, 'admin2@example.com', r.oneTimePassword);
    expect(login).toMatchObject({ ok: true });
    expect((login as any).user?.mustChangePassword ?? (login as any).mustChangePassword).toBeTruthy();
    const [b] = await db.select().from(s.roleBindings).where(eq(s.roleBindings.userId, r.userId));
    expect(b).toMatchObject({ role: 'FEDERATION_ADMIN', scopeType: 'national', status: 'active' });
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityType, 'user'));
    expect(JSON.stringify(audit)).not.toContain(r.oneTimePassword);
  });

  it('a member account links the member record, and the record can be linked only once', async () => {
    const ctx = await ctxOf(superId);
    const r = await createAccount(db, ctx, { email: 'asha@example.com', typeKey: 'member', memberId: 'mmakf-mem-2026-000401' });
    const [u] = await db.select().from(s.users).where(eq(s.users.id, r.userId));
    expect(u.personId).not.toBeNull();
    await expect(createAccount(db, ctx, { email: 'asha2@example.com', typeKey: 'member', memberId: 'MMAKF-MEM-2026-000401' })).rejects.toMatchObject({ code: 'member_linked' });
    await expect(createAccount(db, ctx, { email: 'asha@example.com', typeKey: 'member' })).rejects.toMatchObject({ code: 'email_taken' });
  });

  it('a federation administrator creates unit and staff accounts, but never a super administrator or an HR officer', async () => {
    const [fa] = await listAccounts(db, { q: 'admin2@example.com' });
    const ctx = await ctxOf(fa.id);
    const ok = await createAccount(db, ctx, { email: 'club@example.com', typeKey: 'dojo_admin', scopeType: 'dojo', scopeId: dojoId });
    expect(ok.bindingId).toBeTruthy();
    expect((await createAccount(db, ctx, { email: 'bihar@example.com', typeKey: 'state_admin', scopeType: 'state', scopeId: otherStateId })).bindingId).toBeTruthy();
    await expect(createAccount(db, ctx, { email: 'x2@example.com', typeKey: 'super_admin' })).rejects.toMatchObject({ code: 'cannot_grant' });
    await expect(createAccount(db, ctx, { email: 'x4@example.com', typeKey: 'hr' })).rejects.toMatchObject({ code: 'cannot_grant' });
    // A refused create leaves no account behind.
    expect((await db.select().from(s.users).where(eq(s.users.email, 'x2@example.com'))).length).toBe(0);
  });

  it('who may manage accounts is the role matrix\'s decision: a state administrator, without user:write today, is refused', async () => {
    await expect(createAccount(db, await ctxOf(stateAdminId), { email: 'x1@example.com', typeKey: 'member' })).rejects.toBeInstanceOf(Error);
    expect((await db.select().from(s.users).where(eq(s.users.email, 'x1@example.com'))).length).toBe(0);
  });

  it('a role needs a place when it is not national', async () => {
    await expect(createAccount(db, await ctxOf(superId), { email: 'x3@example.com', typeKey: 'dojo_admin', scopeType: 'dojo' })).rejects.toMatchObject({ code: 'scope_required' });
  });

  it('roles can be added and removed (with a reason); nobody strips their own', async () => {
    const ctx = await ctxOf(superId);
    const [acct] = await listAccounts(db, { q: 'club@example.com' });
    const b = await addRole(db, ctx, { userId: acct.id, typeKey: 'instructor', scopeType: 'dojo', scopeId: dojoId });
    await expect(removeRole(db, ctx, b.id, '')).rejects.toMatchObject({ code: 'reason_required' });
    await removeRole(db, ctx, b.id, 'Moved clubs');
    const [superBinding] = await db.select().from(s.roleBindings).where(eq(s.roleBindings.userId, superId));
    await expect(removeRole(db, ctx, superBinding.id, 'test')).rejects.toMatchObject({ code: 'own_role' });
  });

  it('a password reset ends every session; disabling and re-enabling are audited', async () => {
    const ctx = await ctxOf(superId);
    const [acct] = await listAccounts(db, { q: 'club@example.com' });
    const [before] = await db.select().from(s.users).where(eq(s.users.id, acct.id));
    const { oneTimePassword: pw } = await resetPassword(db, ctx, acct.id);
    const [after] = await db.select().from(s.users).where(eq(s.users.id, acct.id));
    expect(after.sessionEpoch).toBe((before.sessionEpoch ?? 0) + 1);
    expect(after.mustChangePassword).toBe('yes');
    expect((await signIn(db, 'club@example.com', pw) as any).ok).toBe(true);
    await setStatus(db, ctx, acct.id, 'disabled', 'Left the club');
    expect((await signIn(db, 'club@example.com', pw) as any).ok).toBe(false);
    await setStatus(db, ctx, acct.id, 'active', 'Returned');
    expect((await signIn(db, 'club@example.com', pw) as any).ok).toBe(true);
    await expect(setStatus(db, ctx, superId, 'disabled', 'x')).rejects.toMatchObject({ code: 'own_account' });
  });

  it('a federation administrator cannot reset a super administrator\'s password', async () => {
    const [fa] = await listAccounts(db, { q: 'admin2@example.com' });
    await expect(resetPassword(db, await ctxOf(fa.id), superId)).rejects.toMatchObject({ code: 'cannot_reset' });
  });

  it('the list filters by role and by "no role"', async () => {
    const members = await listAccounts(db, { role: 'none' });
    expect(members.map((a: any) => a.email)).toContain('asha@example.com');
    const admins = await listAccounts(db, { role: 'FEDERATION_ADMIN' });
    expect(admins.map((a: any) => a.email)).toEqual(['admin2@example.com']);
  });

  it('wired: the page, the API and the menu', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/admin/accounts'");
    expect(readFileSync('src/pages/api/admin/accounts.ts', 'utf8')).toContain("case 'create':");
    const page = readFileSync('src/pages/admin/accounts.astro', 'utf8');
    expect(page).toContain('requires="user:read"');
    expect(page).not.toMatch(/\bprompt\(['"`]/);
  });
});
