// /api/knowledge/report — a reader reports a Knowledge Centre article.
//
// Anyone may report, signed in or not. One report per reader per article: the
// reader is identified by a one-way hash of their account or address, never
// stored as such. Reports from enough different readers take the article down
// until the office looks at it (src/db/knowledge.ts reportArticle).
import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { reportArticle, isKnowledgeError } from '@/db/knowledge';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'knowledge-report', 10, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'Reports cannot be taken on this deployment.' }, 503);
  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 4000) return json({ error: 'That report is too long.' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  const identity = await identify(request.headers.get('cookie')).catch(() => null);
  const who = identity?.userId != null ? `user:${identity.userId}` : `ip:${clientIp(request) ?? 'unknown'}`;
  const salt = process.env.ADMIN_SESSION_SECRET || 'mmakf-knowledge-reports';
  const reporterKey = crypto.createHmac('sha256', salt).update(who).digest('hex');
  try {
    const r = await reportArticle(db(), { slug: String(body?.slug ?? ''), reason: String(body?.reason ?? ''), note: typeof body?.note === 'string' ? body.note : null, reporterKey });
    return json({ ok: true, message: r.hidden ? 'Thank you. Enough readers have reported this article that it is now off the site until the office looks at it.' : 'Thank you. The office will look at your report.' }, 200);
  } catch (err: any) {
    if (isKnowledgeError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/knowledge/report]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'The report could not be sent. Please try again.' }, 500);
  }
};
