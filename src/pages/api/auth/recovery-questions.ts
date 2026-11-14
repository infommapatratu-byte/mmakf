/**
 * POST /api/auth/recovery-questions — the signed-in person sets their two
 * recovery questions (src/db/account-recovery.ts). Answers are stored hashed
 * and never shown again; setting them again replaces both.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { setRecoveryAnswers, RecoveryError } from '@/db/account-recovery';

export const prerender = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'recovery-questions', 10, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Not available on this deployment.' }, 503);
  const who = await identify(request.headers.get('cookie'));
  const userId = who && !who.shared ? who.principal.userId : null;
  if (userId == null) return json({ error: 'Sign in first.' }, 401);
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request.' }, 400); }
  try {
    await setRecoveryAnswers(db(), userId, Array.isArray(body?.answers) ? body.answers.slice(0, 2) : []);
    return json({ ok: true, message: 'Recovery questions saved. If you forget your password, you can answer them to choose a new one.' });
  } catch (err: any) {
    if (err instanceof RecoveryError) return json({ error: err.message }, 400);
    console.error('[api/auth/recovery-questions]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'They could not be saved just now.' }, 500);
  }
};
