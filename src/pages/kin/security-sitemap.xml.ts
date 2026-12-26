// karate.net.in/security-sitemap.xml: KIN Global Security's own sitemap (P8),
// named in KIN's robots.txt (src/lib/kin-seo.ts). It lists only the security
// pages that are public now and indexable, each with the date its words were
// approved (src/lib/gsec/views.ts sitemapEntries): never a page awaiting
// review, a sensitive one, or one at Research only. KIN's own sitemap never
// lists a security page. The middleware rewrites the root path here on a KIN
// host (src/lib/kin.ts kinRewrite).
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { publicSecurityState } from '@/db/gsec-public';
import { renderSecuritySitemap, sitemapEntries } from '@/lib/gsec/views';
import { gsecConfig } from '@/lib/gsec/config';
import { gsecLogError } from '@/lib/gsec/log';

export const prerender = false;

export const GET: APIRoute = async () => {
  let entries: Array<{ loc: string; lastmod: Date | null }> = [];
  if (isConfigured()) {
    try {
      entries = sitemapEntries(await publicSecurityState(db(), gsecConfig()));
    } catch (err) {
      gsecLogError('sitemap', err);
      return new Response('The security sitemap cannot be read just now.\n', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '300' } });
    }
  }
  // Kept five minutes at most: a page taken down leaves the list soon after, and answers 404 at once.
  return new Response(renderSecuritySitemap(entries), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300, s-maxage=300' },
  });
};
