/**
 * POST /api/campaign/event — the championship campaign's anonymous counts
 * (src/db/campaigns.ts, src/lib/nkl-track.ts).
 *
 * One action at a time: a view of the hero or the strip, a click on Register,
 * a share. Kept as a count per day with the campaign tag or the kind of site
 * the visit came from, the size of screen, and the Indian state the request
 * came from. No cookie is read or set; no address or identifier is stored.
 * Crawlers, monitors and automated browsers are not counted (countable).
 * Answers 204 whatever happens.
 */
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { rateLimit } from '@/lib/ratelimit';
import { recordMetric, countable } from '@/db/campaigns';
import { sourceOf } from '@/db/shop-analytics';

export const prerender = false;
const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!isConfigured()) return done();
  // Nobody who asked not to be counted, and no crawler, monitor or automated browser.
  if (!countable(request.headers)) return done();
  const rl = await rateLimit(request, 'campaign-event', 40, 60);
  if (!rl.ok) return done();
  try {
    const raw = await request.text();
    if (raw.length > 2048) return done();
    const body = JSON.parse(raw);
    const utm = typeof body?.utm === 'string' && /^[A-Za-z0-9_.-]{1,24}$/.test(body.utm) ? body.utm : null;
    const country = (request.headers.get('x-vercel-ip-country') || '').toUpperCase();
    const region = (request.headers.get('x-vercel-ip-country-region') || '').toUpperCase();
    await recordMetric(db(), {
      action: String(body?.action ?? ''),
      // The campaign tag says exactly where (whatsapp, qr, poster); otherwise the kind of site.
      source: utm ?? sourceOf(body?.referrer, undefined),
      ref: body?.ref,
      device: body?.device,
      region: country === 'IN' && /^[A-Z0-9]{1,3}$/.test(region) ? `in-${region}` : country && /^[A-Z]{2}$/.test(country) ? country : '',
    });
  } catch {
    // Dropped: a count is never worth an error.
  }
  return done();
};
