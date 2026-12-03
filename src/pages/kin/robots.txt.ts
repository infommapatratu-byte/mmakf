// karate.net.in/robots.txt: KIN's own, naming KIN's sitemap (src/lib/kin-seo.ts).
// The middleware rewrites the root path here on a KIN host (src/lib/kin.ts kinRewrite).
import type { APIRoute } from 'astro';
import { renderKinRobots } from '@/lib/kin-seo';

export const prerender = false;

export const GET: APIRoute = () => new Response(renderKinRobots(), {
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
});
