// KIN Global Security, foundation (owner's directive, 24 December 2026):
// its configuration, its separate directory and gate, the fresh code for
// sensitive changes, and the tamper-evident audit — on a throwaway PGlite with
// every migration. Section 38's first required test is here: an ordinary KIN
// or MMAKF administrator, the super administrator included, gets nothing.
// KIN staff use their own name@karate.net.in (owner, 24 December 2026), so the
// people here have such addresses, and an account without one is turned away.
process.env.ADMIN_SESSION_SECRET = 'gsec-foundation-secret-0123456789abcdef';
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { totp } from '../src/lib/mfa';
import { startMfaEnrolment, confirmMfaEnrolment } from '../src/db/mfa-accounts';
import { gsecConfig, gsecPath, gsecHref, GsecPathError, gsecSeparate } from '../src/lib/gsec/config';
import { GSEC_ROLES, GSEC_ROLE_ACTIONS } from '../src/lib/gsec/roles';
import {
  gsecAccess, gsecCan, enrolGsecStaff, grantGsecRole, revokeGsecRole, offboardGsecStaff, bootstrapFirstDirector,
  appendGsecAudit, verifyGsecAudit, listGsecStaff, listGsecAudit, gsecOverview, GsecError,
} from '../src/db/gsec';
import { renderKinRobots } from '../src/lib/kin-seo';
import { signIn } from '../src/db/users';
import { userBySignIn, contactEmail } from '../src/db/sign-in-ids';

const read = (f: string) => readFileSync(f, 'utf8');
let db: any; let client: PGlite;
const T0 = new Date('2026-12-24T06:00:00Z');
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
const secrets = new Map<number, string>();
const me = (userId: number) => ({ via: 'user', principal: { userId } });

async function account(email: string, roles: string[] = [], mfa = true) {
  const [u] = await db.insert(s.users).values({ email }).returning({ id: s.users.id });
  for (const role of roles) await db.insert(s.roleBindings).values({ userId: u.id, role, scopeType: 'national', scopeId: null, status: 'active' } as any);
  if (mfa) {
    const e = await startMfaEnrolment(db, u.id);
    await confirmMfaEnrolment(db, u.id, totp(e.secret, T0), T0);
    secrets.set(u.id, e.secret);
  }
  return u.id as number;
}
const code = (userId: number, when: Date) => totp(secrets.get(userId)!, when);
// The owner-run script's own statements, on this database, in one transaction.
const bootstrapOn = (c: PGlite, input: { email: string; displayName: string; operator: string; createAccount?: boolean }, now: Date) =>
  c.transaction((tx) => bootstrapFirstDirector((text, params) => tx.query(text, params as any[]).then((r) => r.rows as any[]), input, now));
const bootstrap = (input: { email: string; displayName: string; operator: string; createAccount?: boolean }, now: Date) => bootstrapOn(client, input, now);
async function migrated(c: PGlite) {
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of read(`drizzle/${f}`).split('--> statement-breakpoint')) if (st.trim()) await c.exec(st.trim());
  }
}

let SUPER: number, KINADM: number, FEDADM: number, DIR: number, DIR2: number, ANALYST: number, NOMFA: number, OUTSIDE: number;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s });
  await migrated(client);
  SUPER = await account('root@karate.net.in', ['SUPER_ADMIN']);
  KINADM = await account('desk@karate.net.in', ['KIN_ADMIN']);
  FEDADM = await account('fed@karate.net.in', ['FEDERATION_ADMIN']);
  DIR = await account('director@karate.net.in');
  DIR2 = await account('director2@karate.net.in');
  ANALYST = await account('analyst@karate.net.in');
  NOMFA = await account('nomfa@karate.net.in', [], false);
  OUTSIDE = await account('personal@example.test', ['SUPER_ADMIN']);
});

describe('configuration: no domain is written into the code', () => {
  it('defaults to karate.net.in/security and moves by settings alone', () => {
    const d = gsecConfig({});
    expect(d).toMatchObject({ origin: 'https://www.karate.net.in', basePath: '/security', brand: 'KIN Global Security', legalEntity: null, emailFrom: null });
    expect(gsecPath('/admin', d)).toBe('/security/admin');
    expect(gsecPath('/', d)).toBe('/security');
    expect(gsecHref('/admin', d)).toBe('https://www.karate.net.in/security/admin');
    const own = gsecConfig({ GSEC_ORIGIN: 'https://security.example.org', GSEC_BASE_PATH: '/' });
    expect(gsecHref('/admin', own)).toBe('https://security.example.org/admin');
    expect(gsecPath('/', own)).toBe('/');
  });

  it('refuses bad settings and paths that would leave the site', () => {
    expect(gsecConfig({ GSEC_ORIGIN: 'http://evil.example' }).origin).toBe('https://www.karate.net.in');
    expect(gsecConfig({ GSEC_ORIGIN: 'https://x.example/path' }).origin).toBe('https://www.karate.net.in');
    expect(gsecConfig({ GSEC_BASE_PATH: '/Security/../x' }).basePath).toBe('/security');
    expect(gsecConfig({ GSEC_EMAIL_FROM: 'not an address' }).emailFrom).toBeNull();
    for (const p of ['//evil.example', 'https://evil.example', 'admin', '/../x', '/a/../b', '/a\\b']) expect(() => gsecPath(p), p).toThrow(GsecPathError);
  });
});

describe('the separate directory', () => {
  it('ATTACK: the super administrator, a KIN administrator and a federation administrator get nothing', async () => {
    // All three sign in with karate.net.in addresses: what stops them is the directory, not the address.
    for (const u of [SUPER, KINADM, FEDADM]) {
      const a = await gsecAccess(db, me(u), T0);
      expect(a, String(u)).toEqual({ ok: false, reason: 'not_staff' });
      expect(gsecCan(a, 'gsec.overview:read')).toBe(false);
    }
    expect(await gsecAccess(db, null, T0)).toEqual({ ok: false, reason: 'signed_out' });
    expect(await gsecAccess(db, { via: 'shared-admin-password', principal: { userId: SUPER } }, T0)).toEqual({ ok: false, reason: 'signed_out' });
    // No role in the shared RBAC names a security action, and no security role is a shared role.
    const rbac = read('src/lib/rbac.ts');
    expect(rbac).not.toMatch(/GSEC_|gsec:/);
    for (const r of GSEC_ROLES) expect(r.startsWith('GSEC_')).toBe(true);
  });

  it('the first director is enrolled from the command line, once', async () => {
    // An address with no account: refused, saying how it is made, unless that is asked for (below).
    await expect(bootstrap({ email: 'nobody@karate.net.in', displayName: 'Nobody', operator: 'owner' }, T0)).rejects.toMatchObject({ code: 'no_account', message: expect.stringContaining('-GsecCreateAccount') });
    expect(await db.select().from(s.users).where(eq(s.users.email, 'nobody@karate.net.in'))).toHaveLength(0);
    // An account that exists, but not on KIN's domain: refused before it is looked up.
    await expect(bootstrap({ email: 'personal@example.test', displayName: 'Personal', operator: 'owner' }, T0)).rejects.toMatchObject({ code: 'not_kin_email' });
    const r = await bootstrap({ email: 'Director@Karate.Net.In', displayName: 'First Director', operator: 'owner' }, T0);
    expect(r.userId).toBe(DIR);
    const [b] = await db.select().from(s.gsecBindings).where(eq(s.gsecBindings.id, r.bindingId));
    expect(b.role).toBe('GSEC_DIRECTOR');
    await expect(bootstrap({ email: 'director2@karate.net.in', displayName: 'Second', operator: 'owner' }, T0)).rejects.toMatchObject({ code: 'already_bootstrapped' });
    // A refused attempt leaves nothing behind.
    expect(await db.select().from(s.gsecStaff)).toHaveLength(1);
    const a = await gsecAccess(db, me(DIR), T0);
    expect(a.ok && a.roles).toEqual(['GSEC_DIRECTOR']);
    expect(gsecCan(a, 'gsec.access:grant')).toBe(true);
  });

  it('a member with a role but no two-step sign-in is held at the gate', async () => {
    const dir = await gsecAccess(db, me(DIR), T0);
    const st = await enrolGsecStaff(db, dir, { email: 'nomfa@karate.net.in', displayName: 'No Code Yet' }, T0);
    expect(await gsecAccess(db, me(NOMFA), T0)).toEqual({ ok: false, reason: 'no_role' });
    await grantGsecRole(db, dir, { staffId: st.id, role: 'GSEC_ANALYST', reason: 'Analyst for the pilot', code: code(DIR, at(60)) }, at(60));
    expect(await gsecAccess(db, me(NOMFA), at(61))).toEqual({ ok: false, reason: 'mfa_required' });
  });

  it('grants need a fresh code, a reason and another person; the code is single-use', async () => {
    const dir = await gsecAccess(db, me(DIR), at(120));
    const st = await enrolGsecStaff(db, dir, { email: 'analyst@karate.net.in', displayName: 'Analyst One' }, at(120));
    await expect(grantGsecRole(db, dir, { staffId: st.id, role: 'GSEC_ANALYST', reason: 'Pilot analyst', code: '000000' }, at(120))).rejects.toMatchObject({ code: 'bad_code' });
    await expect(grantGsecRole(db, dir, { staffId: st.id, role: 'NOT_A_ROLE', reason: 'Pilot analyst', code: code(DIR, at(120)) }, at(120))).rejects.toMatchObject({ code: 'bad_role' });
    await expect(grantGsecRole(db, dir, { staffId: st.id, role: 'GSEC_ANALYST', reason: 'x', code: code(DIR, at(120)) }, at(120))).rejects.toMatchObject({ code: 'reason_required' });
    const dirStaff = dir.ok ? dir.staffId : 0;
    await expect(grantGsecRole(db, dir, { staffId: dirStaff, role: 'GSEC_AUDITOR', reason: 'Myself as auditor', code: code(DIR, at(120)) }, at(120))).rejects.toMatchObject({ code: 'self_grant' });
    await grantGsecRole(db, dir, { staffId: st.id, role: 'GSEC_ANALYST', reason: 'Pilot analyst', code: code(DIR, at(180)) }, at(180));
    // The same code again, within its window: refused.
    await expect(grantGsecRole(db, dir, { staffId: st.id, role: 'GSEC_AUDITOR', reason: 'Audit cover', code: code(DIR, at(180)) }, at(185))).rejects.toMatchObject({ code: 'bad_code' });
    const an = await gsecAccess(db, me(ANALYST), at(190));
    expect(an.ok && an.roles).toEqual(['GSEC_ANALYST']);
    // An analyst sees the overview, not the directory, the audit or the grant form.
    expect(gsecCan(an, 'gsec.overview:read')).toBe(true);
    for (const x of ['gsec.staff:read', 'gsec.staff:write', 'gsec.access:grant', 'gsec.audit:read', 'gsec.copy:publish', 'gsec.services:write'] as const) expect(gsecCan(an, x)).toBe(false);
    await expect(listGsecStaff(db, an, at(190))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listGsecAudit(db, an)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(enrolGsecStaff(db, an, { email: 'desk@karate.net.in', displayName: 'Sneaky' }, at(190))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('an expired or revoked role closes the gate; the last director cannot be removed', async () => {
    const dir = await gsecAccess(db, me(DIR), at(240));
    const st2 = await enrolGsecStaff(db, dir, { email: 'director2@karate.net.in', displayName: 'Second Director' }, at(240));
    const b = await grantGsecRole(db, dir, { staffId: st2.id, role: 'GSEC_AUDITOR', reason: 'Audit for a week', expiresAt: at(3600).toISOString(), code: code(DIR, at(240)) }, at(240));
    expect((await gsecAccess(db, me(DIR2), at(300))).ok).toBe(true);
    expect(await gsecAccess(db, me(DIR2), at(3601))).toEqual({ ok: false, reason: 'no_role' });
    const dirB = (await db.select().from(s.gsecBindings).where(eq(s.gsecBindings.role, 'GSEC_DIRECTOR')))[0];
    await expect(revokeGsecRole(db, dir, { bindingId: dirB.id, reason: 'Stepping down', code: code(DIR, at(300)) }, at(300))).rejects.toMatchObject({ code: 'last_director' });
    await revokeGsecRole(db, dir, { bindingId: b.id, reason: 'Audit finished early', code: code(DIR, at(330)) }, at(330));
    expect(await gsecAccess(db, me(DIR2), at(340))).toEqual({ ok: false, reason: 'no_role' });
  });

  it('offboarding revokes every role and ends every session; never yourself', async () => {
    const dir = await gsecAccess(db, me(DIR), at(400));
    const an = (await db.select().from(s.gsecStaff).where(eq(s.gsecStaff.userId, ANALYST)))[0];
    const [before] = await db.select({ e: s.users.sessionEpoch }).from(s.users).where(eq(s.users.id, ANALYST));
    await expect(offboardGsecStaff(db, dir, { staffId: dir.ok ? dir.staffId : 0, reason: 'Leaving', code: code(DIR, at(400)) }, at(400))).rejects.toMatchObject({ code: 'self_offboard' });
    await offboardGsecStaff(db, dir, { staffId: an.id, reason: 'Contract ended', code: code(DIR, at(420)) }, at(420));
    const [after] = await db.select({ e: s.users.sessionEpoch }).from(s.users).where(eq(s.users.id, ANALYST));
    expect(Number(after.e)).toBe(Number(before.e ?? 0) + 1);
    expect(await gsecAccess(db, me(ANALYST), at(430))).toEqual({ ok: false, reason: 'not_staff' });
    const open = await db.select().from(s.gsecBindings).where(sql`${s.gsecBindings.staffId} = ${an.id} AND ${s.gsecBindings.revokedAt} IS NULL`);
    expect(open).toHaveLength(0);
  });

  it('the overview counts the tables as they are', async () => {
    const dir = await gsecAccess(db, me(DIR), at(500));
    const o = await gsecOverview(db, dir, at(500));
    expect(o.directors).toBe(1);
    expect(o.activeStaff).toBe(3); // the director, the second director (no role now), the member without a code
    expect(o.auditRows).toBeGreaterThan(5);
    const staff = await listGsecStaff(db, dir, at(500));
    expect(staff.map((x) => x.displayName)).toContain('First Director');
    expect(staff.find((x) => x.displayName === 'No Code Yet')?.mfa).toBe(false);
  });
});

describe('KIN’s own addresses only (owner: "all name@karate.net.in for employee of kin")', () => {
  it('an account without a karate.net.in address is turned away before the directory is read, super administrator or not', async () => {
    // The answer depends only on the person's own address: it says nothing about who is in the directory.
    expect(await gsecAccess(db, me(OUTSIDE), at(600))).toEqual({ ok: false, reason: 'not_kin_email' });
    const frame = read('src/components/kin/GsecFrame.astro');
    expect(frame).toContain("access.reason === 'not_kin_email'");
    expect(frame).toContain('signed in with their own {kinStaffAddress()} account');
  });

  it('only karate.net.in accounts can be added, and no look-alike gets through', async () => {
    const dir = await gsecAccess(db, me(DIR), at(600));
    for (const email of ['personal@example.test', 'someone@karate.net.in.evil.example', 'someone@evilkarate.net.in', 'someone@mail.karate.net.in']) {
      await expect(enrolGsecStaff(db, dir, { email, displayName: 'Not KIN' }, at(600)), email).rejects.toMatchObject({ code: 'not_kin_email' });
    }
    // Nothing was added by the refusals.
    expect((await gsecOverview(db, dir, at(600))).activeStaff).toBe(3);
  });

  it('the gate asks again each time, so a changed rule (KIN_STAFF_EMAIL_DOMAIN) takes effect at once', async () => {
    const before = process.env.KIN_STAFF_EMAIL_DOMAIN;
    try {
      process.env.KIN_STAFF_EMAIL_DOMAIN = 'kin-elsewhere.example';
      expect(await gsecAccess(db, me(DIR), at(610))).toEqual({ ok: false, reason: 'not_kin_email' });
      // A value that is not a domain never switches the rule off: karate.net.in again.
      process.env.KIN_STAFF_EMAIL_DOMAIN = 'not a domain';
      expect((await gsecAccess(db, me(DIR), at(611))).ok).toBe(true);
      expect(await gsecAccess(db, me(OUTSIDE), at(611))).toEqual({ ok: false, reason: 'not_kin_email' });
    } finally {
      if (before === undefined) delete process.env.KIN_STAFF_EMAIL_DOMAIN; else process.env.KIN_STAFF_EMAIL_DOMAIN = before;
    }
    expect((await gsecAccess(db, me(DIR), at(612))).ok).toBe(true);
  });
});

describe('asked to, the first director’s account is made with them, with no password', () => {
  it('only when asked; nobody can sign in until the mailbox’s holder chooses a password; recorded in both audits', async () => {
    const c = new PGlite();
    const d = drizzle(c, { schema: s });
    await migrated(c);
    const who = 'new.director@karate.net.in';
    // A refusal for another reason makes nothing.
    await expect(bootstrapOn(c, { email: who, displayName: 'x', operator: 'owner', createAccount: true }, T0)).rejects.toMatchObject({ code: 'name_required' });
    await expect(bootstrapOn(c, { email: 'someone@gmail.com', displayName: 'Someone', operator: 'owner', createAccount: true }, T0)).rejects.toMatchObject({ code: 'not_kin_email' });
    // An address that is another account's sign-in name, old or current, is not taken over.
    const [other] = await d.insert(s.users).values({ email: 'other@example.com' }).returning({ id: s.users.id });
    await c.query('INSERT INTO sign_in_aliases (user_id, address, reason) VALUES ($1, $2, $3)', [other.id, 'old.name@karate.net.in', 'renamed']);
    await expect(bootstrapOn(c, { email: 'Old.Name@karate.net.in', displayName: 'Old Name', operator: 'owner', createAccount: true }, T0)).rejects.toMatchObject({ code: 'address_taken' });
    expect((await d.select().from(s.users)).map((u: any) => u.email)).toEqual(['other@example.com']);

    const r = await bootstrapOn(c, { email: 'New.Director@Karate.Net.In', displayName: 'New Director', operator: 'deploy-abc1234', createAccount: true }, T0);
    expect(r.accountMade).toBe(true);
    const [u] = await d.select().from(s.users).where(eq(s.users.id, r.userId));
    expect(u).toMatchObject({ email: who, passwordHash: null, status: 'active', mustChangePassword: 'no', personId: null, username: null });
    expect(await d.select().from(s.roleBindings).where(eq(s.roleBindings.userId, r.userId))).toHaveLength(0);
    // No password works, so nobody (the operator included) is in until its holder sets one...
    expect((await signIn(d, who, 'any password at all 123')).ok).toBe(false);
    // ...with a link sent to the account's own address, the mailbox KIN controls.
    const found = await userBySignIn(d, who);
    expect(found?.id).toBe(r.userId);
    expect(await contactEmail(d, found)).toBe(who);
    // The office's audit records the account like any other; the security audit, that it was made here.
    const [made] = await d.select().from(s.auditEvents).where(eq(s.auditEvents.entityId, String(r.userId)));
    expect(made).toMatchObject({ entityType: 'user', action: 'create', actorLabel: 'operator:deploy-abc1234', newValue: { email: who, type: 'kin_employee', passwordSet: false, via: 'gsec-bootstrap' } });
    const [row] = await d.select().from(s.gsecAudit);
    expect(row.detail).toEqual({ staffId: r.staffId, userId: r.userId, accountMade: true });
    expect(await verifyGsecAudit(d)).toMatchObject({ ok: true });
    // And it is the director: the gate holds it only for its two-step sign-in.
    expect(await gsecAccess(d, me(r.userId), T0)).toEqual({ ok: false, reason: 'mfa_required' });
    // Once named, never again: not even for an account it would make.
    await expect(bootstrapOn(c, { email: 'second@karate.net.in', displayName: 'Second', operator: 'owner', createAccount: true }, T0)).rejects.toMatchObject({ code: 'already_bootstrapped' });
    expect(await d.select().from(s.users).where(eq(s.users.email, 'second@karate.net.in'))).toHaveLength(0);
    await c.close();
  });
});

describe('the audit chain', () => {
  it('links every row to the one before, and verifies', async () => {
    const v = await verifyGsecAudit(db);
    expect(v).toMatchObject({ ok: true, brokenAtId: null });
    expect(v.checked).toBeGreaterThan(5);
    const rows = await db.select().from(s.gsecAudit).orderBy(s.gsecAudit.id);
    for (let i = 1; i < rows.length; i++) expect(rows[i].prevHash).toBe(rows[i - 1].hash);
    expect(rows.map((r: any) => r.action)).toEqual(expect.arrayContaining(['director.bootstrap', 'staff.enrol', 'role.grant', 'role.revoke', 'staff.offboard']));
    // No email address or free text from a form in the audit: references only.
    expect(JSON.stringify(rows)).not.toMatch(/@karate\.net\.in|@example\.test|Contract ended|Pilot analyst/);
  });

  it('ATTACK: rows cannot be edited or deleted, and a forged row breaks the chain', async () => {
    for (const q of ["UPDATE gsec_audit SET action = 'nothing' WHERE id = 1", 'DELETE FROM gsec_audit WHERE id = 1', 'TRUNCATE gsec_audit']) {
      await expect(client.exec(q), q).rejects.toThrow(/append-only/);
    }
    const [last] = await db.select().from(s.gsecAudit).orderBy(sql`id desc`).limit(1);
    await db.insert(s.gsecAudit).values({ actorUserId: null, actorLabel: 'forger', action: 'role.grant', entity: 'gsec_bindings', entityRef: '999', detail: {}, prevHash: last.hash, hash: 'f'.repeat(64) });
    const v = await verifyGsecAudit(db);
    expect(v.ok).toBe(false);
    expect(v.brokenAtId).toBeGreaterThan(Number(last.id));
    await expect(appendGsecAudit(db, { actorUserId: null, actorLabel: 'x', action: 'a', entity: 'e' }, at(900))).resolves.toBeTruthy();
  });
});

describe('wired into karate.net.in, and private', () => {
  const pages = ['src/pages/kin/security/admin/index.astro', 'src/pages/kin/security/admin/people.astro', 'src/pages/kin/security/admin/audit.astro'];

  it('every admin page asks the security gate first, is not indexed, and is not stored by a cache', () => {
    for (const f of pages) {
      expect(existsSync(f), f).toBe(true);
      const t = read(f);
      expect(t, f).toContain('gsecAccess(db(), identity');
      expect(t, f).toContain("'Cache-Control', 'no-store");
      expect(t, f).toContain('noindex');
      expect(t, f).not.toMatch(/canAnywhere|role_bindings|SUPER_ADMIN/);
    }
  });

  it('signing in with no desk role takes a security member to the administration, or says what it waits for', () => {
    const page = read('src/pages/kin/admin/index.astro');
    // Only when signing in asked for no page: the desk opened itself says why its enquiries are not shown.
    expect(page).toContain("if (!canRead && Astro.request.method === 'GET' && gsec?.ok && Astro.url.searchParams.get('from') === 'sign-in') return Astro.redirect('/security/admin', 303);");
    expect(page).toContain('The enquiries sent to Karate India Network are kept on this desk, which opens only to an account with a KIN role.');
    expect(read('src/pages/kin/sign-in.astro')).toContain("const LANDING = '/admin?from=sign-in';");
    expect(read('src/pages/kin/security/admin/index.astro')).toContain('<a href="https://www.karate.net.in/admin">enquiries desk</a>');
    // Where the role is given, with this account looked up (owner, 26 December 2026: "where is this admin account").
    expect(page).toContain("const accountsFor = `${accountsAt}?q=${encodeURIComponent(principal.label ?? '')}`;");
    expect(page).toContain('<a href={accountsFor}>www.mmakf.in/admin/accounts</a>');
    expect(page).toContain('<a href={accountsAt}>www.mmakf.in/admin/accounts</a>');
    expect(read('src/pages/kin/security/admin/index.astro')).toContain('<a href="https://www.mmakf.in/admin/accounts">www.mmakf.in/admin/accounts</a>');
    expect(page).toContain("const gsecNeedsMfa = !!gsec && !gsec.ok && gsec.reason === 'mfa_required';");
    expect(page).toContain('Your account is in KIN Global Security, not on this desk.');
    // One sign-in for now (owner, 26 December 2026): a director who passed the security gate also answers
    // KIN's enquiries on this desk, as a KIN administrator would, until GSEC_SEPARATE=yes keeps them apart.
    expect(page).toContain("const viaDirector = !!gsec?.ok && gsec.roles.includes('GSEC_DIRECTOR') && !gsecSeparate();");
    expect(page).toContain("if (!canAnywhere(signedIn, 'kin:read')) gsec = await gsecAccess(db(), identity, new Date()).catch(() => null);");
  });

  it('one sign-in for now: only GSEC_SEPARATE=yes keeps the security director off the KIN desk', () => {
    expect(gsecSeparate({})).toBe(false);
    expect(gsecSeparate({ GSEC_SEPARATE: 'yes' })).toBe(true);
    expect(gsecSeparate({ GSEC_SEPARATE: '1' })).toBe(true);
    expect(gsecSeparate({ GSEC_SEPARATE: 'no' })).toBe(false);
    // The director's extra access is this desk's alone: no other page or API grants a KIN role from the security directory.
    const grants = readdirSync('src/pages', { recursive: true } as any).map(String).filter((f) => /\.(astro|ts)$/.test(f)).filter((f) => read(join('src/pages', f)).includes('gsecSeparate'));
    expect(grants.map((f) => f.replace(/\\/g, '/'))).toEqual(['kin/admin/index.astro']);
  });

  it('the audit page counts its entries in words that fit one entry too', () => {
    const page = read('src/pages/kin/security/admin/audit.astro');
    expect(page).toContain("chain.checked === 1 ? 'Its one entry checked; it has not been changed or removed.'");
    expect(page).toContain('All ${chain.checked} entries checked from the first');
  });

  it('robots keep crawlers out of the security administration', () => {
    expect(renderKinRobots()).toContain('Disallow: /security/admin\n');
  });

  it('the first director is made by an owner-run script that prints no secret', () => {
    const t = read('scripts/gsec-bootstrap.ts');
    expect(t).toContain("from '../src/lib/gsec/audit-chain.ts'");
    expect(t).toContain('bootstrapFirstDirector(');
    expect(t).toContain('sql.begin(');
    expect(t).not.toMatch(/console\.log\([^)]*(DATABASE_URL|password|secret)/i);
  });

  it('or the owner names it at deploy time, so nobody handles the database password; never failing the build', () => {
    // scripts/deploy.ps1 -GsecFirstDirector <email> -GsecFirstDirectorName "<name>" passes both to the
    // production build, which already holds the database, and the same script does the work there.
    const ps = read('scripts/deploy.ps1');
    expect(ps).toMatch(/param\(\[switch\]\$SkipIndexNow, \[string\]\$GsecFirstDirector = '', \[string\]\$GsecFirstDirectorName = '', \[switch\]\$GsecCreateAccount\)/);
    // Making the account is asked for in words, and only beside a director's address.
    expect(ps).toContain("if ($GsecCreateAccount) { $gsecArgs += @('--build-env', 'GSEC_FIRST_DIRECTOR_CREATE=yes') }");
    expect(ps).toContain("elseif ($GsecCreateAccount) { throw 'GsecCreateAccount goes with -GsecFirstDirector");
    expect(ps).toContain('"GSEC_FIRST_DIRECTOR=$GsecFirstDirector"');
    expect(ps).toContain('@gsecArgs @configArgs');
    // A bad value stops before the gates run or anything is uploaded.
    expect(ps.indexOf("throw 'GsecFirstDirector must be")).toBeLessThan(ps.indexOf('secret-scan.mjs'));
    const m = read('scripts/migrate-on-deploy.mjs');
    const step = m.slice(m.indexOf("process.env.GSEC_FIRST_DIRECTOR || ''"));
    expect(step.length).toBeLessThan(m.length);
    // Only after the migrations, in a build deploy.ps1 started, and it never ends the build.
    expect(m.indexOf("process.env.GSEC_FIRST_DIRECTOR || ''")).toBeGreaterThan(m.indexOf("console.log(`${tag} database up to date.`)"));
    expect(step).toContain("'scripts/gsec-bootstrap.ts', '--email', director");
    expect(step).toContain("(process.env.GSEC_FIRST_DIRECTOR_CREATE || '').trim() === 'yes' ? ['--create-account'] : []");
    expect(step).toContain('...create], { stdio');
    expect(read('scripts/gsec-bootstrap.ts')).toContain("const createAccount = process.argv.includes('--create-account');");
    expect(step).not.toMatch(/process\.exit\(/);
  });

  it('every role named has its actions written down', () => {
    for (const r of GSEC_ROLES) expect(GSEC_ROLE_ACTIONS[r].length, r).toBeGreaterThan(0);
  });
});
