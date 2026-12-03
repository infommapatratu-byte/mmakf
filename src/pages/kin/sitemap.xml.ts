// karate.net.in/sitemap.xml: every indexable KIN page (src/lib/kin-seo.ts).
// The middleware rewrites the root path here on a KIN host (src/lib/kin.ts kinRewrite).
import type { APIRoute } from 'astro';
import { renderKinSitemap } from '@/lib/kin-seo';

export const prerender = false;

export const GET: APIRoute = () => new Response(renderKinSitemap(), {
  headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
});
