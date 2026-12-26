// The device list's form actions, shared by /my/security and
// karate.net.in/account/security (src/db/user-sessions.ts). Signing a device out only
// ever reduces access, so it needs no extra code; it does need the person's
// own signed-in session, and touches only that person's sessions.
//
// And the password form on the same pages (src/components/PasswordChange.astro):
// the current password, then a new one twice, limited like sign-in because the
// current password is typed here. The page is told only a short code
// (?pw=done), never a sentence from the address bar.
import type { AstroGlobal } from 'astro';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import * as schema from '@/db/schema';
import { readSubmission } from '@/lib/form-intake';
import { createUserSessionCookie, clearUserSessionCookie } from '@/lib/auth';
import { clientIp, type Identity } from '@/lib/session';
import { revokeSession, revokeOtherSessions, startSession } from '@/db/user-sessions';
import { recordSecurityEvent } from '@/db/security-events';
import { changePassword } from '@/db/users';
import { rateLimit } from '@/lib/ratelimit';

/** What the password form says after it was sent, by the code in ?pw=. */
export const PASSWORD_NOTICES: Record<string, { ok: boolean; text: string }> = {
  done: { ok: true, text: 'Password changed. Every other device is signed out; this one stays signed in.' },
  wrong: { ok: false, text: 'That is not your current password. Try again, or email yourself a reset link below.' },
  mismatch: { ok: false, text: 'The two new passwords do not match.' },
  short: { ok: false, text: 'The new password needs at least 12 characters.' },
  long: { ok: false, text: 'The new password must be 256 characters or fewer.' },
  blank: { ok: false, text: 'The new password cannot be only spaces.' },
  same: { ok: false, text: 'The new password must be different from the current one.' },
  missing: { ok: false, text: 'Enter your current password and a new one.' },
  busy: { ok: false, text: 'Too many tries. Wait a minute and try again.' },
  failed: { ok: false, text: 'The password could not be changed just now. Try again in a minute.' },
};

/** changePassword()'s refusal, as one of the codes above. */
function passwordCode(message: string): string {
  if (/current password is incorrect/i.test(message)) return 'wrong';
  if (/at least/i.test(message)) return 'short';
  if (/or fewer/i.test(message)) return 'long';
  if (/whitespace/i.test(message)) return 'blank';
  if (/different from the current/i.test(message)) return 'same';
  return 'failed';
}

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
  if (act === 'change-password') {
    const back = (code: string, cookie?: string) => {
      const headers = new Headers({ Location: `${selfPath}?pw=${code}#password`, 'Cache-Control': 'no-store' });
      if (cookie) headers.append('Set-Cookie', cookie);
      return new Response(null, { status: 303, headers });
    };
    // The same bucket as the JSON route: one limit on guessing the current password.
    const rl = await rateLimit(Astro.request, 'change-password', 5, 60);
    if (!rl.ok) return back('busy');
    const current = String(f.get('currentPassword') ?? '');
    const next = String(f.get('newPassword') ?? '');
    if (!current || !next) return back('missing');
    if (next !== String(f.get('confirm') ?? '')) return back('mismatch');
    let epoch: number;
    try {
      ({ epoch } = await changePassword(db(), { principal: identity.principal, ip: clientIp(Astro.request) }, userId, current, next));
    } catch (err: any) {
      const code = passwordCode(String(err?.message ?? ''));
      if (code === 'failed') console.error('[change-password] unexpected failure', err);
      return back(code);
    }
    // changePassword() signed every device out; this one carries on at the new epoch it returned.
    let sid: string | undefined;
    try { sid = await startSession(db(), { userId, epoch, ip: clientIp(Astro.request), userAgent: Astro.request.headers.get('user-agent') }); }
    catch (err) { console.error('[change-password] could not record the session', err); }
    return back('done', createUserSessionCookie({ userId, epoch, sid }));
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
