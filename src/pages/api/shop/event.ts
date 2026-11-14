/**
 * POST /api/shop/event — anonymous shop statistics (src/db/shop-analytics.ts).
 *
 * Takes a few events from a page (a product viewed, a search and its result
 * count, a filter used) and keeps them with the country the request came from
 * and where the visit came from. No cookie is read or set; no address, device
 * or identifier is stored. Answers 204 whatever happens: a statistic that
 * failed to record is never the visitor's problem.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { rateLimit } from '@/lib/ratelimit';
import { recordEvents, sourceOf } from '@/db/shop-analytics';

export const prerender = false;
const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!isConfigured()) return done();
  // Browsers that ask not to be tracked are not, even if a page sent the beacon.
  if (request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1') return done();
  const rl = await rateLimit(request, 'shop-event', 120, 60);
  if (!rl.ok) return done();
  try {
    const raw = await request.text();
    if (raw.length > 8192) return done();
    const body = JSON.parse(raw);
    const events = Array.isArray(body?.events) ? body.events : [];
    const country = (request.headers.get('x-vercel-ip-country') || '').toUpperCase();
    await recordEvents(db(), events, {
      country: /^[A-Z]{2}$/.test(country) ? country : null,
      source: sourceOf(body?.ref, body?.utm),
    });
  } catch {
    // Dropped: statistics are never worth an error.
  }
  return done();
};
