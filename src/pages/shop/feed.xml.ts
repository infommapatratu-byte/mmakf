// /shop/feed.xml — the Google Merchant Center product feed (src/db/shop-feed.ts).
// Lists only products with a photograph of the product itself; an empty feed
// is the honest answer while every picture is a representative one.
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { feedProducts, renderFeed } from '@/db/shop-feed';

export const prerender = false;

export const GET: APIRoute = async () => {
  let items: Awaited<ReturnType<typeof feedProducts>> = [];
  try { if (isConfigured()) items = await feedProducts(db()); } catch { items = []; }
  return new Response(renderFeed(items), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=900', 'X-Robots-Tag': 'noindex' },
  });
};
