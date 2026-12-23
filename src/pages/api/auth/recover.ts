/**
 * POST /api/auth/recover — every way back into an account but the office's
 * (src/db/account-recovery.ts). Actions:
 *
 *   send-code           { signIn }                          → a code is emailed
 *   send-code-whatsapp  { signIn }                          → the code on WhatsApp
 *   reset-with-code     { signIn, code, newPassword, confirm }
 *   send-new-password   { signIn }                          → a new password is emailed
 *   reset-with-answers  { signIn, dob, answers: [{key, answer}×2], newPassword, confirm }
 *
 * The date-of-birth route is /api/auth/reset-password, which already existed.
 * Every "send" answers the same whether or not the account exists or has an
 * email; every failed reset answers the same whatever was wrong.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isMemberNumber, phoneKey } from '@/db/sign-in-ids';
import { isKinHost } from '@/lib/kin';
import { sendResetCode, sendResetCodeByWhatsApp, resetWithCode, sendNewPassword, resetWithAnswers, RecoveryError } from '@/db/account-recovery';

export const prerender = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const SENT = 'If that belongs to an account with an email of its own, a message is on its way to that email. It can take a few minutes; check spam too.';
const SENT_WA = 'If that belongs to an account whose WhatsApp number has agreed to messages from MMAKF, the code is on its way on WhatsApp. If nothing arrives in a minute, have it emailed instead.';
const FAILED = 'Those details could not be verified. Check them and try again.';

export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request.' }, 400); }
  const action = String(body?.action ?? '');
  const sending = action === 'send-code' || action === 'send-code-whatsapp' || action === 'send-new-password';
  const rl = await rateLimit(request, sending ? 'recover-send' : 'recover-try', sending ? 6 : 15, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Password recovery is not available on this deployment.' }, 503);
  const signIn = String(body?.signIn ?? '').trim().slice(0, 254);
  if (!signIn.includes('@') && !isMemberNumber(signIn) && !phoneKey(signIn)) return json({ error: 'Enter your email, your member number or your phone number (staff: your name@department.mmakf.in).' }, 400);
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (!sending && (!newPassword || newPassword !== body?.confirm)) return json({ error: 'Enter the new password twice, the same both times.' }, 400);
  try {
    switch (action) {
      case 'send-code': await sendResetCode(db(), signIn, new Date(), isKinHost(request.headers.get('x-forwarded-host') ?? request.headers.get('host')) ? 'kin' : 'mmakf'); return json({ ok: true, message: SENT });
      case 'send-code-whatsapp': await sendResetCodeByWhatsApp(db(), signIn); return json({ ok: true, message: SENT_WA });
      case 'send-new-password': await sendNewPassword(db(), signIn); return json({ ok: true, message: SENT });
      case 'reset-with-code':
        return (await resetWithCode(db(), signIn, body?.code, newPassword))
          ? json({ ok: true, message: 'Password changed. Sign in with it now.' })
          : json({ error: `${FAILED} A code works for 15 minutes and five tries.` }, 401);
      case 'reset-with-answers': {
        const answers = Array.isArray(body?.answers) ? body.answers.slice(0, 2) : [];
        return (await resetWithAnswers(db(), signIn, answers, body?.dob, newPassword))
          ? json({ ok: true, message: 'Password changed. Sign in with it now.' })
          : json({ error: FAILED }, 401);
      }
      default: return json({ error: 'Unknown action.' }, 404);
    }
  } catch (err: any) {
    if (err instanceof RecoveryError) return json({ error: err.message }, 400);
    console.error('[api/auth/recover]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be done just now. Try again in a few minutes.' }, 500);
  }
};
