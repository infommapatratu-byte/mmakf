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
    // Two-step sign-in set up: privileged roles hold nothing without it (src/db/mfa-accounts.ts).
    await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, userId));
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

  it('someone new: a name makes their member record with the account, placed where the role applies', async () => {
    const ctx = await ctxOf(superId);
    const r = await createAccount(db, ctx, {
      email: 'Rahul.Instructor@Example.com', typeKey: 'instructor', scopeType: 'dojo', scopeId: dojoId,
      fullName: '  Rahul   Kumar ', phone: '+91 98765 43210', dob: '1990-05-14',
    });
    expect(r.federationId).toMatch(/^MMAKF-MEM-\d{4}-\d{6}$/);
    expect(r.fullName).toBe('Rahul Kumar');
    const [u] = await db.select().from(s.users).where(eq(s.users.id, r.userId));
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, u.personId));
    expect(p).toMatchObject({ fullName: 'Rahul Kumar', federationId: r.federationId, phone: '+919876543210', dojoId });
    expect(String(p.dob)).toContain('1990-05-14');
    // A name is not required when a member ID links an existing record, and an account without either has no record.
    const bare = await createAccount(db, ctx, { email: 'no-record@example.com', typeKey: 'member' });
    expect(bare.federationId).toBeNull();
  });

  it('the sign-in message: where to sign in, the temporary password, the ID — and nothing else private', async () => {
    const { credentialMessage } = await import('../src/db/accounts');
    const staff = credentialMessage({ fullName: 'Rahul Kumar', email: 'rahul@example.com', password: 'Abc234-Def567-Ghj892', federationId: 'MMAKF-MEM-2026-000123', role: 'INSTRUCTOR' });
    expect(staff.subject).toBe('Your MMAKF account');
    expect(staff.text).toContain('https://www.mmakf.in/admin');
    expect(staff.text).toContain('Temporary password: Abc234-Def567-Ghj892');
    expect(staff.text).toContain('choose your own password');
    expect(staff.text).toContain('MMAKF-MEM-2026-000123');
    const member = credentialMessage({ email: 'asha@example.com', password: 'x', role: null });
    expect(member.text).toContain('https://www.mmakf.in/my');
    expect(member.text).not.toMatch(/dob|date of birth|\+91/i);
  });

  it('a reset says who it is for, so the new password can be sent to them', async () => {
    const ctx = await ctxOf(superId);
    const made = await createAccount(db, ctx, { email: 'priya@example.com', typeKey: 'member', fullName: 'Priya Singh', phone: '9123456789' });
    const r = await resetPassword(db, ctx, made.userId);
    expect(r).toMatchObject({ email: 'priya@example.com', fullName: 'Priya Singh', phone: '9123456789', federationId: made.federationId });
  });

  it('an email that cannot go out is reported, not queued', async () => {
    const { sendEmailNow } = await import('../src/lib/notifications');
    const saved = { from: process.env.EMAIL_FROM, host: process.env.SMTP_HOST, url: process.env.EMAIL_PROVIDER_URL };
    delete process.env.EMAIL_FROM; delete process.env.SMTP_HOST; delete process.env.EMAIL_PROVIDER_URL;
    try {
      const r = await sendEmailNow('rahul@example.com', 'Your MMAKF account', 'text');
      expect(r.sent).toBe(false);
      expect(r.reason).toMatch(/not connected/i);
      expect((await sendEmailNow('not-an-address', 's', 't')).sent).toBe(false);
    } finally {
      if (saved.from) process.env.EMAIL_FROM = saved.from;
      if (saved.host) process.env.SMTP_HOST = saved.host;
      if (saved.url) process.env.EMAIL_PROVIDER_URL = saved.url;
    }
  });

  it('wired: several at once, and every result carries WhatsApp and email links', () => {
    const api = readFileSync('src/pages/api/admin/accounts.ts', 'utf8');
    expect(api).toContain("case 'create-many':");
    expect(api).toContain('https://wa.me/');
    expect(api).toContain('mailto:');
    expect(api).toContain('sendEmailNow(');
    const page = readFileSync('src/pages/admin/accounts.astro', 'utf8');
    for (const name of ['fullName', 'phone', 'dob', 'bulk', 'sendEmail']) expect(page).toContain(`name="${name}"`);
    expect(page).toContain('Send on WhatsApp');
  });

  // Owner, 24 December 2026: "all name@karate.net.in for employee of kin" (src/lib/kin-staff-email.ts).
  it('Karate India Network roles go only to accounts with their own name@karate.net.in address', async () => {
    const ctx = await ctxOf(superId);
    await expect(createAccount(db, ctx, { email: 'desk.person@example.com', typeKey: 'kin_admin' })).rejects.toMatchObject({ code: 'kin_email' });
    await expect(createAccount(db, ctx, { fullName: 'Desk Person', typeKey: 'kin_staff' })).rejects.toMatchObject({ code: 'kin_email' });
    await expect(createAccount(db, ctx, { email: 'desk@karate.net.in.example.com', typeKey: 'kin_staff' })).rejects.toMatchObject({ code: 'kin_email' });
    const made = await createAccount(db, ctx, { email: 'Meera.Iyer@Karate.Net.In', typeKey: 'kin_admin', fullName: 'Meera Iyer' });
    expect(made).toMatchObject({ email: 'meera.iyer@karate.net.in', signInId: null, role: 'KIN_ADMIN', federationId: null, fullName: 'Meera Iyer' });
    // KIN's people are not put on the federation's register: the name only greets them.
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Meera Iyer'))).toHaveLength(0);
    // An existing account: the role is refused without the address, given with it.
    const own = (await createUser(db, { email: 'someone@example.com', password: 'correct horse battery staple 8' } as any)).id;
    await expect(addRole(db, ctx, { userId: own, typeKey: 'kin_staff' })).rejects.toMatchObject({ code: 'kin_email' });
    const kin = (await createUser(db, { email: 'ravi.das@karate.net.in', password: 'correct horse battery staple 8' } as any)).id;
    await expect(addRole(db, ctx, { userId: kin, typeKey: 'kin_staff' })).resolves.toBeTruthy();
    // Other roles are unchanged: any email will do.
    await expect(addRole(db, ctx, { userId: own, typeKey: 'support', scopeType: 'national' })).resolves.toBeTruthy();
    // A new password for a KIN account holding another role too goes in KIN's words.
    await addRole(db, ctx, { userId: kin, typeKey: 'support', scopeType: 'national' });
    expect((await resetPassword(db, ctx, kin)).role).toBe('KIN_STAFF');
  });

  it('a KIN employee account: KIN address only, no role, no register entry, made only by whoever may give KIN roles', async () => {
    const ctx = await ctxOf(superId);
    await expect(createAccount(db, ctx, { email: 'analyst@example.com', typeKey: 'kin_employee' })).rejects.toMatchObject({ code: 'kin_email' });
    const made = await createAccount(db, ctx, { email: 'Anil.Kapoor@karate.net.in', typeKey: 'kin_employee', fullName: 'Anil Kapoor' });
    expect(made).toMatchObject({ email: 'anil.kapoor@karate.net.in', role: null, bindingId: null, federationId: null, signInId: null });
    expect(await db.select().from(s.roleBindings).where(eq(s.roleBindings.userId, made.userId))).toHaveLength(0);
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Anil Kapoor'))).toHaveLength(0);
    // Not linked to a member record either.
    await expect(createAccount(db, ctx, { email: 'b.rao@karate.net.in', typeKey: 'kin_employee', memberId: 'MMAKF-MEM-2026-000001' })).rejects.toMatchObject({ code: 'kin_member' });
    // And a learner's account cannot take a KIN address: with no role, it would read as a KIN employee's.
    await expect(createAccount(db, ctx, { email: 'c.rao@karate.net.in', typeKey: 'member', fullName: 'Chitra Rao' })).rejects.toMatchObject({ code: 'kin_email' });
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Chitra Rao'))).toHaveLength(0);
    // A federation administrator may make accounts, but not KIN's: that is for whoever may give KIN roles.
    const [fa] = await listAccounts(db, { q: 'admin2@example.com' });
    await expect(createAccount(db, await ctxOf(fa.id), { email: 'other@karate.net.in', typeKey: 'kin_employee' })).rejects.toMatchObject({ code: 'cannot_grant' });
    expect((await db.select().from(s.users).where(eq(s.users.email, 'other@karate.net.in'))).length).toBe(0);
    const page = readFileSync('src/pages/admin/accounts.astro', 'utf8');
    expect(page).toContain('const offerable = ACCOUNT_TYPES.filter((t) => (t.role ? mayConfer(t.role) : !t.authority || mayConfer(t.authority)));');
    // The form drops the member ID and date of birth for a KIN kind, and says why the name is asked.
    expect(page).toContain("data-kin={isKinType(t) ? '1' : undefined}");
    expect(page).toContain("memberId: kin() ? '' : f.get('memberId')");
    expect(page).toContain('(for their sign-in message)');
  });

  it('KIN staff get their sign-in details in KIN’s words, from KIN’s mailbox', async () => {
    const { credentialMessage } = await import('../src/db/accounts');
    const m = credentialMessage({ fullName: 'Meera Iyer', email: 'meera.iyer@karate.net.in', password: 'Abc234-Def567-Ghj892', federationId: 'MMAKF-MEM-2026-000999', role: 'KIN_ADMIN' });
    expect(m.subject).toBe('Your Karate India Network account');
    expect(m.text).toContain('https://www.karate.net.in/sign-in');
    expect(m.text).toContain('https://www.karate.net.in/recover');
    expect(m.text).toContain('Sign in with your email: meera.iyer@karate.net.in');
    expect(m.text).toContain('Temporary password: Abc234-Def567-Ghj892');
    expect(m.text).not.toMatch(/MMAKF|mmakf/);
    // A KIN employee with no role yet starts at their password and two-step sign-in page.
    const e = credentialMessage({ fullName: 'Anil Kapoor', email: 'anil.kapoor@karate.net.in', password: 'x', role: null });
    expect(e.subject).toBe('Your Karate India Network account');
    expect(e.text).toContain('Sign in at https://www.karate.net.in/account/security');
    expect(e.text).not.toMatch(/MMAKF|mmakf/);
    // Anyone else keeps the federation's words.
    expect(credentialMessage({ email: 'asha@example.com', password: 'x', role: null }).subject).toBe('Your MMAKF account');
    const api = readFileSync('src/pages/api/admin/accounts.ts', 'utf8');
    expect(api).toContain("brand: isKinAccount(r.role, r.email) ? 'kin' : 'mmakf'");
  });
});
