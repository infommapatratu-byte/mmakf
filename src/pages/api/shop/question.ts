// POST /api/shop/question — a buyer's question about a product. Kept for the
// office to answer; shown only with its answer (src/db/shop-reviews.ts).
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { rateLimit } from '@/lib/ratelimit';
import { askQuestion, ReviewError } from '@/db/shop-reviews';

export const prerender = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!isConfigured()) return json({ error: 'Not available' }, 503);
  const rl = await rateLimit(request, 'shop-question', 5, 3600);
  if (!rl.ok) return json({ error: 'Too many questions from this connection. Try again later.' }, 429);
  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'Too long' }, 413);
    body = JSON.parse(raw);
  } catch { return json({ error: 'Invalid request' }, 400); }
  try {
    await askQuestion(db(), { productId: Number(body?.productId), question: body?.question, name: body?.name, email: body?.email });
    return json({ ok: true });
  } catch (e) {
    if (e instanceof ReviewError) return json({ error: e.message }, 400);
    return json({ error: 'The question could not be sent.' }, 500);
  }
};
