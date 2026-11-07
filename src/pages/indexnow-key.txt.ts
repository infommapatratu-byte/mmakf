/**
 * /indexnow-key.txt — the IndexNow ownership key.
 *
 * IndexNow is how a site tells Bing, Yandex, Seznam, Naver and the engines that
 * share their index (ChatGPT search and Copilot read Bing's) that pages changed,
 * instead of waiting to be recrawled. A submission names this file as its
 * `keyLocation`; the engine fetches it and accepts the URLs only when the file's
 * text equals the submitted key. scripts/indexnow.mjs reads the key from here,
 * so the site and the script cannot disagree.
 *
 * NOT A SECRET, BY DESIGN. The protocol publishes the key on the site it
 * proves. Knowing it lets somebody ask a search engine to recrawl mmakf.in
 * pages, and nothing else. It is therefore a constant, not an environment
 * variable. Google does not take part in IndexNow; it reads the sitemap.
 */
import type { APIRoute } from 'astro';

export const prerender = false;

export const INDEXNOW_KEY = '8d297dffb2eb9d67981519a6cd486abe';

export const GET: APIRoute = () =>
  new Response(INDEXNOW_KEY, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' },
  });
