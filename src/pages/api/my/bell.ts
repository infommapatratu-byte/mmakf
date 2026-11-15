/**
 * /api/my/bell — the operations bar's notification bell (src/db/notification-bell.ts).
 *
 *   GET                              → { unread, newest, items[] } for the signed-in account
 *   POST { action: 'read', id }      → marks one of their own notices read
 *   POST { action: 'read-all' }      → marks all of their own notices read
 *
 * A shared office credential has no notices of its own and is told so.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { bellFor, bellMarkRead } from '@/db/notification-bell';

export const prerender = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, private' } });

async function who(request: Request): Promise<number | null> {
  const identity = await identify(request.headers.get('cookie'));
  return identity && !identity.shared && identity.principal.userId != null ? Number(identity.principal.userId) : null;
}

export const GET: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'bell-read', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ unread: 0, newest: 0, items: [] });
  const userId = await who(request);
  if (userId == null) return json({ unread: 0, newest: 0, items: [], signedIn: false });
  try {
    return json(await bellFor(db(), userId));
  } catch {
    return json({ error: 'Your notifications could not be read just now.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'bell-write', 60, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Not available on this deployment.' }, 503);
  const userId = await who(request);
  if (userId == null) return json({ error: 'Sign in first.' }, 401);
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request.' }, 400); }
  const marked = body?.action === 'read-all'
    ? await bellMarkRead(db(), userId, 'all')
    : body?.action === 'read' ? await bellMarkRead(db(), userId, [Number(body.id)]) : -1;
  if (marked < 0) return json({ error: 'Unknown action.' }, 400);
  return json({ ok: true, marked });
};
