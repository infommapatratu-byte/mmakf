// POST /api/my/teaching — a coach answers a request to teach a class.
//
//   { responseId, decision: 'accepted' | 'declined', note? }
//
// The coach is the caller's own person, read from their session — never from
// the request — so nobody can answer for someone else.

import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { respondToInvite, isTeachingError } from '@/db/teaching';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'my-teaching', 30, 600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity || identity.userId == null || identity.shared) return json({ error: 'Sign in with your own account first.' }, 401);
  if (!isConfigured()) return json({ error: 'The timetable is not available on this deployment.' }, 503);
  let b: any;
  try { b = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  const [u] = await db().select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, identity.userId)).limit(1);
  if (!u?.personId) return json({ error: 'Your account has no member record yet.' }, 403);
  const decision = b?.decision === 'accepted' ? 'accepted' : b?.decision === 'declined' ? 'declined' : null;
  if (!decision) return json({ error: 'Choose accept or decline.' }, 400);
  try {
    const r = await respondToInvite(db(), { responseId: Number(b.responseId), coachPersonIds: [Number(u.personId)], decision, channel: 'web', note: b.note });
    return json({ ok: true, ...r, message: decision === 'accepted' ? `You teach ${r.className}. It is on the timetable under your name.` : `You declined ${r.className}. The office is told.` }, 200);
  } catch (err: any) {
    if (isTeachingError(err)) return json({ error: err.message, code: err.code }, err.code === 'not_found' ? 404 : 400);
    console.error('[api/my/teaching]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be saved. Please try again.' }, 500);
  }
};
