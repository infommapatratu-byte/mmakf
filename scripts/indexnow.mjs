// Tell IndexNow search engines (Bing, Yandex, Seznam, Naver — and ChatGPT search
// and Copilot, which read Bing's index) that every page in the live sitemap may
// have changed, so they recrawl now instead of eventually.
//
//   npm run seo:indexnow                      → https://www.mmakf.in
//   node scripts/indexnow.mjs https://staging.example.com
//
// Run by scripts/deploy.ps1 after a successful production deploy.
//
// EVERYTHING IS READ FROM THE LIVE SITE: the key from /indexnow-key.txt and the
// URLs from /sitemap.xml. So the script submits exactly what the deployed site
// says, a private path can never be submitted (the sitemap never lists one), and
// there is no key to keep in step with the code. Google does not take part in
// IndexNow; it reads the sitemap, which robots.txt names.

const origin = (process.argv[2] || 'https://www.mmakf.in').replace(/\/$/, '');
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const UA = 'mmakf-indexnow/1.0';

async function text(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

function fail(message) {
  console.error(`IndexNow: ${message}`);
  process.exit(1);
}

let host;
try { host = new URL(origin).host; } catch { fail(`not a URL: ${origin}`); }

const key = (await text(`${origin}/indexnow-key.txt`).catch((e) => fail(e.message))).trim();
if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) fail('the key file does not hold a valid key.');

const sitemap = await text(`${origin}/sitemap.xml`).catch((e) => fail(e.message));
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map((m) => m[1].replace(/&amp;/g, '&').trim())
  .filter((u) => { try { return new URL(u).host === host; } catch { return false; } });
if (!urls.length) fail('the sitemap lists no URLs on this host.');

const MEANING = {
  200: 'accepted',
  202: 'accepted; the key is being checked',
  400: 'bad request',
  403: 'the key was not found at the key location',
  422: 'some URLs do not belong to this host',
  429: 'too many requests; try again later',
};

let failed = false;
for (let i = 0; i < urls.length; i += 10000) {
  const urlList = urls.slice(i, i + 10000);
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': UA },
    body: JSON.stringify({ host, key, keyLocation: `${origin}/indexnow-key.txt`, urlList }),
  });
  console.log(`IndexNow: ${urlList.length} URLs on ${host}: ${res.status} ${MEANING[res.status] ?? ''}`.trim());
  if (res.status !== 200 && res.status !== 202) failed = true;
}
process.exit(failed ? 1 : 0);
