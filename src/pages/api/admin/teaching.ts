// /api/admin/teaching — the live teaching timetable, from the office's side.
//
//   POST { action: 'add_class', dojoId, name, days[], startsAt, endsAt, mode, venueId?, level?, audience?, onlineUrl? }
//   POST { action: 'invite', classId, coachPersonId, note? }        ask a coach to teach it
//   POST { action: 'cancel_session', sessionId, reason }            cancel one dated class (members are told why)
//
// The rules live in src/db/teaching.ts and the scheduling engine; this only
// identifies the caller. A shared sign-in is refused: these are named decisions.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import { isSchedulingError } from '@/db/scheduling';
import { addWeeklyClass, inviteCoach, cancelClassSession, isTeachingError } from '@/db/teaching';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-teaching', 60, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Sign in with your own account: the timetable records who changed it.' }, 403);
  if (!isConfigured()) return json({ error: 'The timetable is not available on this deployment.' }, 503);
  let b: any;
  try { b = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: 'Teaching timetable', authority: 'user' };
  try {
    if (b?.action === 'add_class') {
      const r = await addWeeklyClass(db(), ctx, {
        dojoId: Number(b.dojoId), name: b.name, days: Array.isArray(b.days) ? b.days : [], startsAt: b.startsAt, endsAt: b.endsAt,
        mode: b.mode === 'online' ? 'online' : 'at_dojo', venueId: b.venueId ? Number(b.venueId) : null,
        level: b.level || null, audience: b.audience || null, discipline: b.discipline || null, onlineUrl: b.onlineUrl || null,
      });
      const refused = r.generated.refused.length;
      return json({ ok: true, ...r, message: `Added ${r.code}: ${r.generated.created} dated classes over the next four weeks${refused ? `; ${refused} not created (${r.generated.refused[0].reason})` : ''}. Now ask a coach to teach it.` }, 200);
    }
    if (b?.action === 'invite') {
      const r = await inviteCoach(db(), ctx, { classRef: Number(b.classId), coachPersonId: Number(b.coachPersonId), note: b.note });
      return json({ ok: true, ...r, message: `Asked. The coach is told in the app, by email and on WhatsApp, and answers there (request ${r.responseId}).` }, 200);
    }
    if (b?.action === 'cancel_session') {
      const r = await cancelClassSession(db(), ctx, Number(b.sessionId), String(b.reason ?? ''));
      return json({ ok: true, ...r, message: `Cancelled. ${r.bookingsCancelled} booking(s) released; the reason is shown on the timetable.` }, 200);
    }
    return json({ error: 'Unknown action', actions: ['add_class', 'invite', 'cancel_session'] }, 404);
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: `This account may not do that (it needs ${err.action ?? 'more access'}).` }, 403);
    if (isTeachingError(err) || isSchedulingError(err)) return json({ error: err.message, code: (err as any).code }, 400);
    console.error('[api/admin/teaching]', String(err?.message ?? err).slice(0, 300));
    return json({ error: 'The timetable did not answer. Nothing was changed.' }, 500);
  }
};
