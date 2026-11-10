// /api/knowledge — a member writing for the Knowledge Centre.
//
// Any member with a member record may start an article, edit their own, and
// send it for review. The byline is always their own member name, and nothing
// is published here: a second person with publishing rights reviews it at
// /admin/knowledge. The rules live in src/db/knowledge.ts.
import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import type { AuditContext } from '@/db/federation';
import {
  memberCreateArticle, memberUpdateArticle, memberSubmitArticle, isKnowledgeError,
  type ArticleInput, type ReferenceInput,
} from '@/db/knowledge';
import { pingIndexNow } from '@/lib/indexnow';

export const prerender = false;

/** What the moderation engine did with a submission, in words for the person who sent it. */
function outcome(row: any) {
  if (row.status === 'published') return { status: 'published', slug: row.slug, message: 'Published: it passed every automatic check and is live on the site now.' };
  if (row.status === 'in_review') return { status: 'in_review', slug: row.slug, message: 'Sent to the office: the automatic check asked a person to look at part of it. You will see the decision here.' };
  return { status: 'draft', slug: row.slug, message: 'Returned: the automatic check found something to change. The reasons are shown above the article.' };
}


function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

function articleInput(body: any): Partial<ArticleInput> {
  const out: Partial<ArticleInput> = {};
  for (const [key, max] of [['title', 200], ['category', 40], ['summary', 400], ['bodyMarkdown', 60_000], ['authorCredentials', 200], ['slug', 90]] as const) {
    const v = str(body[key], max);
    if (v !== undefined) (out as any)[key] = v;
  }
  if (Array.isArray(body.references)) {
    out.references = body.references.slice(0, 40).map((r: any): ReferenceInput => ({
      title: String(r?.title ?? '').slice(0, 300), url: str(r?.url, 1000) ?? null,
      publisher: str(r?.publisher, 200) ?? null, note: str(r?.note, 500) ?? null,
    }));
  }
  return out;
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'knowledge-write', 60, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in to write for the Knowledge Centre.' }, 401);
  if (identity.shared) return json({ error: 'Articles are written under a person’s own name. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The Knowledge Centre is not available on this deployment.' }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 200_000) return json({ error: 'The article is too long to save in one go.' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid request' }, 400);
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: null };
  const id = Number(body.id);

  try {
    switch (String(body.action ?? '')) {
      case 'create': {
        const input = articleInput(body);
        const row = await memberCreateArticle(db(), ctx, { title: input.title ?? '', category: input.category ?? '', ...input });
        return json({ ok: true, id: row.id }, 200);
      }
      case 'update': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await memberUpdateArticle(db(), ctx, id, articleInput(body));
        return json({ ok: true, status: row.status }, 200);
      }
      case 'submit': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await memberSubmitArticle(db(), ctx, id);
        if (row.status === 'published') await pingIndexNow([`/knowledge/${row.slug}`, '/knowledge', '/knowledge/feed.xml']);
        return json({ ok: true, ...outcome(row) }, 200);
      }
      default:
        return json({ error: 'Unknown action', actions: ['create', 'update', 'submit'] }, 404);
    }
  } catch (err: any) {
    if (isKnowledgeError(err)) return json({ error: err.message, code: err.code }, 409);
    console.error('[api/knowledge] unhandled', err);
    return json({ error: 'The Knowledge Centre did not answer.', code: 'internal' }, 500);
  }
};
