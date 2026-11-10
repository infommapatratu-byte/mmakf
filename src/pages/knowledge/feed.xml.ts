// /knowledge/feed.xml — the Knowledge Centre as an RSS feed.
//
// Feed readers, news aggregators and search engines that read feeds pick up a
// new article as soon as it is published. Only reviewed, live articles appear:
// the same rule as the pages themselves (src/db/knowledge.ts).
import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { publicArticles, categoryLabel } from '@/db/knowledge';
import { escapeHtml } from '@/lib/markdown-lite';
import { SITE_ORIGIN } from '@/lib/seo';

export const prerender = false;

export const GET: APIRoute = async () => {
  const origin = SITE_ORIGIN.replace(/\/$/, '');
  let items: Awaited<ReturnType<typeof publicArticles>> = [];
  try {
    items = isConfigured() ? await publicArticles(db(), { limit: 50 }) : [];
  } catch {
    items = [];
  }
  const latest = items[0]?.revisedAt ?? null;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '<channel>',
    '<title>MMAKF Knowledge Centre</title>',
    `<link>${origin}/knowledge</link>`,
    `<atom:link href="${origin}/knowledge/feed.xml" rel="self" type="application/rss+xml" />`,
    '<description>Articles on karate by federation instructors, each reviewed by a second person and published with its references.</description>',
    '<language>en-IN</language>',
    latest ? `<lastBuildDate>${new Date(latest).toUTCString()}</lastBuildDate>` : '',
    ...items.map((a) => [
      '<item>',
      `<title>${escapeHtml(a.title)}</title>`,
      `<link>${origin}/knowledge/${a.slug}</link>`,
      `<guid isPermaLink="true">${origin}/knowledge/${a.slug}</guid>`,
      a.firstPublishedAt ? `<pubDate>${new Date(a.firstPublishedAt).toUTCString()}</pubDate>` : '',
      `<dc:creator>${escapeHtml(a.authorName)}</dc:creator>`,
      `<category>${escapeHtml(categoryLabel(a.category))}</category>`,
      a.summary ? `<description>${escapeHtml(a.summary)}</description>` : '',
      '</item>',
    ].filter(Boolean).join('')),
    '</channel>',
    '</rss>',
  ].filter(Boolean).join('\n');
  return new Response(xml, {
    status: 200,
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=600, s-maxage=600' },
  });
};
