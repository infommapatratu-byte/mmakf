// The device list's form actions, shared by /my/security and
// karate.net.in/security (src/db/user-sessions.ts). Signing a device out only
// ever reduces access, so it needs no extra code; it does need the person's
// own signed-in session, and touches only that person's sessions.
import type { AstroGlobal } from 'astro';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import * as schema from '@/db/schema';
import { readSubmission } from '@/lib/form-intake';
import { createUserSessionCookie, clearUserSessionCookie } from '@/lib/auth';
import { clientIp, type Identity } from '@/lib/session';
import { revokeSession, revokeOtherSessions, startSession } from '@/db/user-sessions';
import { recordSecurityEvent } from '@/db/security-events';

/** Handle a device-list POST; a Response to return, or null when the request was not one. */
export async function handleSessionPost(Astro: AstroGlobal, identity: Identity, selfPath: string): Promise<Response | null> {
  if (Astro.request.method !== 'POST' || identity.via !== 'user' || identity.userId == null) return null;
  const f = await readSubmission(Astro.request);
  const act = String(f.get('act') ?? '');
  const userId = identity.userId;
  const go = (msg: string, cookie?: string) => {
    const headers = new Headers({ Location: `${selfPath}?done=${encodeURIComponent(msg)}#devices`, 'Cache-Control': 'no-store' });
    if (cookie) headers.append('Set-Cookie', cookie);
    return new Response(null, { status: 303, headers });
  };
  if (act === 'sign-out-device') {
    const sid = String(f.get('sid') ?? '');
    const done = sid ? await revokeSession(db(), sid, 'signed out from the device list', userId) : false;
    if (sid && sid === identity.sid) return go('This device is signed out.', clearUserSessionCookie());
    return go(done ? 'That device is signed out.' : 'That device was already signed out.');
  }
  if (act === 'sign-out-others') {
    // A cookie from before sessions were recorded has no id: give this device one first.
    const [u] = await db().select({ epoch: schema.users.sessionEpoch }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    const keep = identity.sid ?? await startSession(db(), { userId, epoch: Number(u?.epoch ?? 0), ip: clientIp(Astro.request), userAgent: Astro.request.headers.get('user-agent') });
    const epoch = await revokeOtherSessions(db(), userId, keep);
    await recordSecurityEvent(db(), { kind: 'sessions_revoked', severity: 'info', userId, ip: clientIp(Astro.request), detail: { by: 'the account holder', keptThisDevice: true } });
    return go('Every other device is signed out.', createUserSessionCookie({ userId, epoch, sid: keep }));
  }
  return null;
}
