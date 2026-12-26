// /api/auth/mfa — set up two-step sign-in for the signed-in account
// (src/db/mfa-accounts.ts). Used by /my/security and karate.net.in/account/security.
//   GET                          → { status }
//   POST { action: 'start' }     → { secret, otpauthUri, qrSvg }   (the app's set-up code)
//   POST { action: 'confirm', code } → { recoveryCodes }   (shown once; every session ends)
// Only a personal account may set it up (not the retired shared office
// password). The secret travels only to the account holder, once, over this
// response; it is stored sealed.
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { clearUserSessionCookie } from '@/lib/auth';
import { qrSvg } from '@/lib/qr';
import { MfaError } from '@/lib/mfa';
import { mfaStatus, startMfaEnrolment, confirmMfaEnrolment, holdsMfaRole } from '@/db/mfa-accounts';
import { recordSecurityEvent } from '@/db/security-events';

export const prerender = false;

function json(body: unknown, status = 200, cookie?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  if (cookie) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

async function account(request: Request) {
  if (!isConfigured()) return null;
  const identity = await identify(request.headers.get('cookie'));
  if (!identity || identity.via !== 'user' || !identity.principal?.userId) return null;
  return identity.principal.userId;
}

export const GET: APIRoute = async ({ request }) => {
  const userId = await account(request);
  if (!userId) return json({ error: 'Sign in first.' }, 401);
  return json({ ok: true, status: await mfaStatus(db(), userId) });
};

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'mfa-setup', 20, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const userId = await account(request);
  if (!userId) return json({ error: 'Sign in with your own account first.' }, 401);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  try {
    if (body?.action === 'start') {
      const e = await startMfaEnrolment(db(), userId);
      return json({ ok: true, secret: e.secret, otpauthUri: e.otpauthUri, qrSvg: qrSvg(e.otpauthUri, 'Two-step sign-in set-up code', 220) });
    }
    if (body?.action === 'confirm') {
      const r = await confirmMfaEnrolment(db(), userId, body?.code);
      const privileged = await holdsMfaRole(db(), userId).catch(() => true);
      await recordSecurityEvent(db(), { kind: 'mfa_enrolled', severity: privileged ? 'high' : 'info', userId, ip: clientIp(request) });
      return json({ ok: true, recoveryCodes: r.recoveryCodes, signedOut: true }, 200, clearUserSessionCookie());
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (err) {
    if (err instanceof MfaError) return json({ error: err.message, code: err.code }, 400);
    console.error('[auth/mfa]', err);
    return json({ error: 'Two-step sign-in could not be set up just now. Nothing was changed.' }, 500);
  }
};
