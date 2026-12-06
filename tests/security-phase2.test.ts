// Security phase 2 (7 December 2026): signed-in devices that can be signed out
// one at a time, an emergency restricted mode, rate-limit breaches on the
// record, and a fresh two-step code before every action in the security centre.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';

process.env.DATABASE_URL = 'postgresql://security-phase2-test/pglite';
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || 'security-phase2-test-secret-0123456789';

let db: any;
beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  await db.insert(s.users).values({ id: 1, email: 'admin@example.in', status: 'active', sessionEpoch: 0, mfaEnrolledAt: new Date() } as any);
  await db.insert(s.roleBindings).values({ userId: 1, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
});

describe('signed-in devices', () => {
  it('a session is valid until signed out; another account cannot sign it out', async () => {
    const { startSession, sessionValid, revokeSession } = await import('../src/db/user-sessions');
    const sid = await startSession(db, { userId: 1, epoch: 0, ip: '203.0.113.1', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130' });
    expect(await sessionValid(db, sid, 1, 0)).toBe(true);
    expect(await sessionValid(db, sid, 2, 0)).toBe(false);          // not another account's
    expect(await revokeSession(db, sid, 'test', 2)).toBe(false);    // another account cannot end it
    expect(await revokeSession(db, sid, 'test', 1)).toBe(true);
    expect(await sessionValid(db, sid, 1, 0)).toBe(false);
  });

  it('signing out every other device keeps this one, at the new epoch, and retires the rest', async () => {
    const { startSession, sessionValid, revokeOtherSessions, listSessions, deviceLabel } = await import('../src/db/user-sessions');
    const here = await startSession(db, { userId: 1, epoch: 0, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1' });
    const there = await startSession(db, { userId: 1, epoch: 0, userAgent: 'Mozilla/5.0 (Windows NT 10.0) Firefox/130' });
    expect((await listSessions(db, 1, here)).map((x) => x.current)).toContain(true);
    const epoch = await revokeOtherSessions(db, 1, here);
    expect(epoch).toBe(1);
    expect(await sessionValid(db, here, 1, 1)).toBe(true);
    // The other device's cookie is at epoch 0, which the account has left (resolvePrincipal refuses it
    // before this check), and its row was not carried to the new epoch.
    expect(await sessionValid(db, there, 1, 1)).toBe(false);
    const { resolvePrincipal } = await import('../src/db/users');
    expect(await resolvePrincipal(db, 1, 0)).toBeNull();
    const listed = await listSessions(db, 1, here);
    expect(listed.map((x) => x.id)).toEqual([here]);
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')).toBe('Safari on iPhone or iPad');
  });

  it('the cookie carries the session id, and identify() refuses a signed-out device', async () => {
    const { createUserSessionCookie, getUserSession } = await import('../src/lib/auth');
    const { startSession, revokeSession } = await import('../src/db/user-sessions');
    const { identify } = await import('../src/lib/session');
    const [u] = await db.select().from(s.users).where(eq(s.users.id, 1));
    const sid = await startSession(db, { userId: 1, epoch: u.sessionEpoch });
    const cookie = createUserSessionCookie({ userId: 1, epoch: u.sessionEpoch, sid }).split(';')[0];
    expect(getUserSession(cookie)?.sid).toBe(sid);
    expect((await identify(cookie))?.sid).toBe(sid);
    await revokeSession(db, sid, 'test');
    expect(await identify(cookie)).toBeNull();
    // A cookie from before sessions were recorded (no id) still works until it expires.
    const legacy = createUserSessionCookie({ userId: 1, epoch: u.sessionEpoch }).split(';')[0];
    expect(getUserSession(legacy)?.sid).toBeUndefined();
    expect(await identify(legacy)).toBeTruthy();
  });
});

describe('restricted mode', () => {
  it('follows the latest switch event, and keeps the way in and out open', async () => {
    const { latestRestrictedState, recordSecurityEvent } = await import('../src/db/security-events');
    const { isRestrictedExempt, restrictedResponse } = await import('../src/lib/restricted-mode');
    const deps = { push: async () => ({}), email: async () => ({ sent: true }) } as any;
    expect(await latestRestrictedState(db)).toBe(false);
    await recordSecurityEvent(db, { kind: 'restricted_mode_on', severity: 'critical', userId: 1 }, deps);
    expect(await latestRestrictedState(db)).toBe(true);
    await recordSecurityEvent(db, { kind: 'restricted_mode_off', severity: 'high', userId: 1 }, deps);
    expect(await latestRestrictedState(db)).toBe(false);
    for (const p of ['/api/auth/login', '/api/auth/logout', '/api/auth/mfa', '/admin/security']) expect(isRestrictedExempt(p), p).toBe(true);
    for (const p of ['/api/payments/checkout', '/admin/accounts', '/we/contact', '/api/auth/register']) expect(isRestrictedExempt(p), p).toBe(false);
    const r = restrictedResponse('/api/payments/checkout');
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('restricted_mode');
    expect(restrictedResponse('/admin/accounts').headers.get('content-type')).toMatch(/text\/html/);
  });

  it('the middleware checks it only for changes, after the origin checks, with webhooks let through before', () => {
    const mw = readFileSync('src/middleware.ts', 'utf8');
    const check = mw.indexOf('if (!isRestrictedExempt(path) && await restrictedModeOn()) return restrictedResponse(path);');
    expect(check).toBeGreaterThan(mw.indexOf('if (!isSameOrigin(request.headers, url.host))'));
    expect(check).toBeGreaterThan(mw.indexOf('if (SIGNATURE_AUTHENTICATED.some('));
    expect(check).toBeGreaterThan(mw.indexOf('if (!MUTATING.has(request.method)) return proceed();'));
  });
});

describe('rate-limit breaches', () => {
  it('only the first request over the limit in a window is recorded', async () => {
    const { rateLimit } = await import('../src/lib/ratelimit');
    const { securityEvents } = await import('../src/db/security-events');
    const req = () => new Request('https://www.mmakf.in/x', { headers: { 'x-forwarded-for': '198.51.100.42' } });
    const results = [];
    for (let i = 0; i < 5; i++) results.push((await rateLimit(req(), 'phase2-test', 2, 60)).ok);
    expect(results).toEqual([true, true, false, false, false]);
    const rows = (await db.select().from(securityEvents).where(eq(securityEvents.kind, 'rate_limited'))).filter((r: any) => r.detail?.bucket === 'phase2-test');
    expect(rows).toHaveLength(1);
    expect(rows[0].ip).toBeNull();                       // the limiter knows only a hash of the address
    expect(String(rows[0].detail.client)).not.toContain('198.51.100.42');
  });
});

describe('the security centre asks for a fresh code', () => {
  it('every action is confirmed with the acting administrator\'s code, and failures are recorded', () => {
    const page = readFileSync('src/pages/admin/security.astro', 'utf8');
    expect(page).toContain("verifyLoginCode(db(), principal!.userId!, String(f.get('code') ?? ''))");
    expect(page).toContain("kind: 'step_up_failed'");
    expect((page.match(/name="code"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    for (const act of ['restrict-on', 'restrict-off', 'end-session', 'revoke', 'reset-mfa']) expect(page).toContain(act);
  });
});
