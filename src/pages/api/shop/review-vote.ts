// POST /api/shop/review-vote — "helpful" or "report" on a shown review.
// Anonymous and rate-limited; reports send a review back to moderation
// (src/db/shop-reviews.ts). Nothing about the voter is stored.
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { rateLimit } from '@/lib/ratelimit';
import { voteReview, ReviewError } from '@/db/shop-reviews';

export const prerender = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!isConfigured()) return json({ error: 'Not available' }, 503);
  const rl = await rateLimit(request, 'shop-review-vote', 20, 3600);
  if (!rl.ok) return json({ error: 'Too many votes from this connection.' }, 429);
  let body: any;
  try { body = JSON.parse(await request.text()); } catch { return json({ error: 'Invalid request' }, 400); }
  const id = Number(body?.id);
  const kind = body?.kind === 'report' ? 'report' : body?.kind === 'helpful' ? 'helpful' : null;
  if (!Number.isInteger(id) || !kind) return json({ error: 'Invalid request' }, 400);
  try {
    await voteReview(db(), id, kind);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof ReviewError) return json({ error: e.message }, 404);
    return json({ error: 'Could not record it.' }, 500);
  }
};
