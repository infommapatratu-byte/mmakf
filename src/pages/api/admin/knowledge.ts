// /api/admin/knowledge — write, submit, review and withdraw Knowledge Centre
// articles. Every rule (who may publish, no self-approval, the checklist,
// references before review) lives in src/db/knowledge.ts.
import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import {
  createArticle, updateArticle, submitArticle, approveArticle, returnArticle, withdrawArticle,
  loadStarterArticles, restoreArticleRevision, dismissReports, isKnowledgeError, type ArticleInput, type ReferenceInput,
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
  for (const [key, max] of [['title', 200], ['category', 40], ['summary', 400], ['bodyMarkdown', 60_000], ['authorName', 160], ['authorCredentials', 200], ['slug', 90]] as const) {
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
  const rl = await rateLimit(request, 'admin-knowledge', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Articles are written and reviewed by named people. Sign in with your own account.' }, 403);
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
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: str(body.reason, 1000) ?? null };
  const id = Number(body.id);

  try {
    switch (String(body.action ?? '')) {
      case 'create': {
        const input = articleInput(body);
        const row = await createArticle(db(), ctx, { title: input.title ?? '', category: input.category ?? '', ...input });
        return json({ ok: true, id: row.id, slug: row.slug }, 200);
      }
      case 'update': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await updateArticle(db(), ctx, id, articleInput(body));
        return json({ ok: true, status: row.status, slug: row.slug }, 200);
      }
      case 'submit': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await submitArticle(db(), ctx, id);
        if (row.status === 'published') await pingIndexNow([`/knowledge/${row.slug}`, '/knowledge', '/knowledge/feed.xml']);
        return json({ ok: true, ...outcome(row) }, 200);
      }
      case 'approve': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await approveArticle(db(), ctx, id, { checked: body.checked === true });
        // Search engines hear at once (production only; never throws).
        await pingIndexNow([`/knowledge/${row.slug}`, '/knowledge', '/knowledge/feed.xml']);
        return json({ ok: true, slug: row.slug }, 200);
      }
      case 'return': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        await returnArticle(db(), ctx, id, String(body.notes ?? ''));
        return json({ ok: true }, 200);
      }
      case 'withdraw': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        const row = await withdrawArticle(db(), ctx, id, String(body.reason ?? ''));
        await pingIndexNow([`/knowledge/${row.slug}`, '/knowledge']);
        return json({ ok: true }, 200);
      }
      case 'load-starters': {
        const r = await loadStarterArticles(db(), ctx);
        if (r.published) await pingIndexNow(['/knowledge', '/knowledge/feed.xml', '/sitemap.xml']);
        return json({ ok: true, ...r }, 200);
      }
      case 'dismiss-reports': {
        if (!Number.isInteger(id)) return json({ error: 'Which article?' }, 400);
        return json({ ok: true, ...(await dismissReports(db(), ctx, id)) }, 200);
      }
      case 'restore': {
        // Revision history (security phase 3): an earlier version back as the working copy, as a draft.
        if (!Number.isInteger(id) || !Number.isInteger(Number(body.revisionId))) return json({ error: 'Which article and which version?' }, 400);
        const row = await restoreArticleRevision(db(), ctx, id, Number(body.revisionId));
        return json({ ok: true, status: row.status }, 200);
      }
      default:
        return json({ error: 'Unknown action', actions: ['create', 'update', 'submit', 'approve', 'return', 'withdraw', 'load-starters', 'dismiss-reports'] }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'Your account does not have permission for that. Publishing needs the publish permission, held from manager level up.', code: 'forbidden' }, 403);
    if (isKnowledgeError(err)) return json({ error: err.message, code: err.code }, 409);
    console.error('[api/admin/knowledge] unhandled', err);
    return json({ error: 'The Knowledge Centre did not answer.', code: 'internal' }, 500);
  }
};
