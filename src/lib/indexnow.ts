// Tell search engines a page changed, the moment it changes.
//
// IndexNow (Bing, Yandex, Seznam, Naver, and the engines that read Bing's
// index) recrawls a page within minutes of being told, instead of waiting for
// its next visit. Used when a Knowledge Centre article is published or
// withdrawn. Google takes no part in IndexNow; it reads the sitemap.
//
// PRODUCTION ONLY. A preview, a local run or a test never sends anything:
// telling a search engine about a page that only exists on a laptop is noise,
// and tests must not reach the network.

import { INDEXNOW_KEY } from '../pages/indexnow-key.txt';

const HOST = 'www.mmakf.in';
const ENDPOINT = 'https://api.indexnow.org/indexnow';

export function indexNowEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === 'production' && env.INDEXNOW_DISABLED !== 'true';
}

/** Submit changed URLs. Never throws and never waits more than four seconds. */
export async function pingIndexNow(paths: string[], fetchImpl: typeof fetch = fetch): Promise<'sent' | 'skipped' | 'failed'> {
  if (!indexNowEnabled()) return 'skipped';
  const urlList = [...new Set(paths.filter((p) => typeof p === 'string' && p.startsWith('/')).map((p) => `https://${HOST}${p}`))].slice(0, 100);
  if (!urlList.length) return 'skipped';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: HOST, key: INDEXNOW_KEY, keyLocation: `https://${HOST}/indexnow-key.txt`, urlList }),
      signal: ctl.signal,
    });
    return res.ok || res.status === 202 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}
