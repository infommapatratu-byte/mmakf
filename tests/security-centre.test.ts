// Owner's security directive, 6 December 2026: two-step sign-in enforced for
// privileged accounts on the server, a security event log with an attack
// watch, immediate alerts for critical events, and a security centre.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { resolvePrincipal } from '../src/db/users';
import { canAnywhere } from '../src/lib/rbac';
import { roleNeedsMfa, resetMfa, MFA_FLOOR_ROLES } from '../src/db/mfa-accounts';
import { recordSecurityEvent, watchSecurityEvents, notePrivilegedSignIn, securityEvents, maskEmail } from '../src/db/security-events';

process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || 'security-centre-test-secret-0123456789';
let db: any;
const pushes: any[] = [];
const emails: any[] = [];
const deps = {
  push: async (_db: any, i: any) => { pushes.push(i); return {}; },
  email: async (to: string, subject: string, text: string) => { emails.push({ to, subject, text }); return { sent: true }; },
};

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  const seed: Array<[number, string, boolean]> = [[1, 'SUPER_ADMIN', false], [2, 'SUPER_ADMIN', true], [3, 'KIN_STAFF', false], [4, 'FEDERATION_ADMIN', false]];
  for (const [id, role, enrolled] of seed) {
    await db.insert(s.users).values({ id, email: `sec${id}@example.in`, status: 'active', sessionEpoch: 0, ...(enrolled ? { mfaEnrolledAt: new Date() } : {}) } as any);
    await db.insert(s.roleBindings).values({ userId: id, role, scopeType: 'national', scopeId: null });
  }
});

describe('two-step sign-in is enforced on the server', () => {
  it('a super administrator without it holds nothing; with it, everything', async () => {
    const without = await resolvePrincipal(db, 1, 0);
    expect(without!.mfaSetupRequired).toBe(true);
    expect(canAnywhere(without!, 'role:grant')).toBe(false);
    const withIt = await resolvePrincipal(db, 2, 0);
    expect(withIt!.mfaSetupRequired).toBeFalsy();
    expect(canAnywhere(withIt!, 'role:grant')).toBe(true);
  });

  it('read-only KIN staff are not forced; the most powerful roles always are', async () => {
    const staff = await resolvePrincipal(db, 3, 0);
    expect(staff!.mfaSetupRequired).toBeFalsy();
    expect(canAnywhere(staff!, 'kin:read')).toBe(true);
    for (const r of ['SUPER_ADMIN', 'FEDERATION_ADMIN', 'FINANCE_OFFICER', 'SAFEGUARDING_OFFICER', 'KIN_ADMIN']) expect(roleNeedsMfa(r), r).toBe(true);
    expect(roleNeedsMfa('INSTRUCTOR')).toBe(false);
    expect(MFA_FLOOR_ROLES).toContain('SUPER_ADMIN');
  });

  it('only another super administrator can reset two-step sign-in, never on their own account', async () => {
    const fed = { userId: 4, label: 'fed', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] } as any;
    const sup = { userId: 2, label: 'sup', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] } as any;
    await expect(resetMfa(db, fed, 1)).rejects.toThrow(/super administrator/);
    await expect(resetMfa(db, sup, 2)).rejects.toThrow(/Another super administrator/);
    await resetMfa(db, sup, 1);
    const [row] = await db.select().from(s.users).where(eq(s.users.id, 1));
    expect(row.mfaEnrolledAt).toBeNull();
    expect(row.sessionEpoch).toBe(1);
  });
});

describe('the security event log', () => {
  it('keeps a typed email masked, never a secret, and alerts at once only for the serious kinds', async () => {
    expect(maskEmail('Asha.Verma@Example.in')).toBe('a******@example.in');
    await recordSecurityEvent(db, { kind: 'login_failed', severity: 'low', email: 'asha@example.in', ip: '203.0.113.9' }, deps);
    expect(pushes).toHaveLength(0);
    const [row] = await db.select().from(securityEvents).where(eq(securityEvents.kind, 'login_failed'));
    expect(row.subject).toBe('a***@example.in');
    expect(JSON.stringify(row)).not.toMatch(/asha@example\.in/);
    const sent = await recordSecurityEvent(db, { kind: 'mfa_reset', severity: 'high', userId: 1, ip: '203.0.113.9' }, deps);
    expect(sent).toBe(true);
    // Every active super administrator hears, including one still to set up two-step sign-in.
    expect(pushes.map((p) => p.userId).sort()).toEqual([1, 2]);
    expect(pushes.every((p) => p.url === '/admin/security' && p.topic === 'OFFICE_ACTIVITY')).toBe(true);
    expect(emails.at(-1).subject).toMatch(/^MMAKF security HIGH: Two-step sign-in reset/);
  });

  it('many failed sign-ins from one network become one incident an hour', async () => {
    for (let i = 0; i < 20; i++) await db.insert(securityEvents).values({ kind: 'login_failed', severity: 'low', ip: '198.51.100.77', subject: `x${i}@example.in`, subjectHash: `h${i}` });
    expect(await watchSecurityEvents(db, deps)).toBe(1);
    expect(await watchSecurityEvents(db, deps)).toBe(0);
    const [inc] = await db.select().from(securityEvents).where(eq(securityEvents.kind, 'incident_bruteforce_ip'));
    expect(inc.ip).toBe('198.51.100.77');
  });

  it('many failed sign-ins against one account become an incident too', async () => {
    for (let i = 0; i < 10; i++) await db.insert(securityEvents).values({ kind: 'login_failed', severity: 'low', ip: `192.0.2.${i}`, subject: 'v***@example.in', subjectHash: 'victim-hash' });
    expect(await watchSecurityEvents(db, deps)).toBe(1);
    const [inc] = await db.select().from(securityEvents).where(eq(securityEvents.kind, 'incident_account_targeted'));
    expect(inc.subjectHash).toBe('victim-hash');
  });

  it('a privileged account signing in from a new network alerts; the first ever sign-in does not', async () => {
    const before = pushes.length;
    await notePrivilegedSignIn(db, 2, '203.0.113.50', deps);
    expect(pushes.length).toBe(before);
    await notePrivilegedSignIn(db, 2, '203.0.113.50', deps);
    expect(pushes.length).toBe(before);
    await notePrivilegedSignIn(db, 2, '198.51.100.200', deps);
    expect(pushes.length).toBeGreaterThan(before);
    const kinds = (await db.select().from(securityEvents).where(eq(securityEvents.userId, 2))).map((r: any) => r.kind);
    expect(kinds).toContain('new_sign_in_location');
  });
});

describe('wiring', () => {
  it('sign-in, the cron, the pages and the break-glass script are connected', () => {
    const login = readFileSync('src/pages/api/auth/login.ts', 'utf8');
    expect(login).toContain('mfaEnrolled(db(), result.user.id)');
    expect(login).toContain("kind: result.reason === 'locked' ? 'account_locked' : 'login_failed'");
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain("step(report, 'securityWatch'");
    expect(readFileSync('src/layouts/Base.astro', 'utf8')).toContain('<MfaPrompt />');
    expect(readFileSync('src/layouts/KinLayout.astro', 'utf8')).toContain('<MfaPrompt />');
    expect(readFileSync('src/pages/admin/security.astro', 'utf8')).toContain('requires="audit:read"');
    expect(readFileSync('package.json', 'utf8')).toContain('"user:mfa-reset"');
    expect(readFileSync('src/pages/api/affiliate/renew.ts', 'utf8')).toContain('isUndeliverableEmail(body?.email)');
  });
});
