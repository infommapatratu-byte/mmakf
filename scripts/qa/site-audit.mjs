// Production audit (read-only): every sitemap URL answers; one page per route
// template is opened in a real browser at phone, tablet and desktop widths for
// console errors, failed requests, broken images, sideways scrolling,
// duplicate ids and controls whose click lands on something else (an invisible
// layer over them); every internal link found on those pages is followed and its
// status recorded. Nothing is submitted, bought or registered.
//
// Run: npm i --no-save playwright && npx playwright install chromium
//      node scripts/qa/site-audit.mjs                 (production)
//      AUDIT_BASE=http://127.0.0.1:4399 node scripts/qa/site-audit.mjs
// Read-only: GET requests and page views; nothing is submitted.
import { writeFileSync } from 'node:fs';
const { chromium } = await import('playwright').catch(() => { console.error('Playwright is not installed: npm i --no-save playwright && npx playwright install chromium'); process.exit(2); });
const OUT = process.env.AUDIT_OUT || './';
const B = process.env.AUDIT_BASE || 'https://www.mmakf.in';
const UA = 'Mozilla/5.0 (compatible; mmakf-site-audit/1.0)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Every URL in the sitemap answers.
const xml = await (await fetch(`${B}/sitemap.xml`, { headers: { 'user-agent': UA } })).text();
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace('https://www.mmakf.in', B));
const statusOf = async (u) => {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(u, { headers: { 'user-agent': UA }, redirect: 'manual' }); return { status: r.status, location: r.headers.get('location') }; }
    catch { await sleep(500); }
  }
  return { status: 0, location: null };
};
const bad = [];
let done = 0;
const queue = [...urls];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const u = queue.shift();
    const r = await statusOf(u);
    done++;
    if (r.status !== 200) bad.push({ url: u, ...r });
  }
}));
console.log(`sitemap: ${urls.length} URLs, ${bad.length} not 200`);
for (const b of bad.slice(0, 40)) console.log('  ', b.status, b.url, b.location ?? '');

// 2. One page per template, in the browser.
const templateOf = (u) => {
  const p = new URL(u).pathname.split('/').filter(Boolean);
  return p.length === 0 ? '/' : p.length === 1 ? `/${p[0]}` : `/${p[0]}/*${p.length > 2 ? '/*' : ''}`;
};
const pick = new Map();
for (const u of urls) { const t = templateOf(u); if (!pick.has(t)) pick.set(t, u); }
const pages = [...pick.values(), `${B}/checkout`, `${B}/my`, `${B}/register`, `${B}/support`, `${B}/enter`, `${B}/fees`, `${B}/registration-centre`];
console.log(`browser pages: ${pages.length}`);
const browser = await chromium.launch();
const viewports = [{ w: 360, h: 800 }, { w: 768, h: 1024 }, { w: 1366, h: 768 }];
const findings = [];
const links = new Map();
for (const vp of viewports) {
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, userAgent: UA });
  const page = await ctx.newPage();
  for (const u of pages) {
    const errors = [];
    const failed = [];
    const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); };
    const onPageError = (e) => errors.push(`pageerror: ${String(e.message).slice(0, 200)}`);
    const onFailed = (r) => { const url = r.url(); if (!/google-analytics|googletagmanager|_vercel\/insights|razorpay/.test(url)) failed.push(`${r.failure()?.errorText ?? 'failed'} ${url.slice(0, 160)}`); };
    const onResponse = (r) => { const url = r.url(); if (r.status() >= 400 && url.startsWith(B) && !/_vercel\/insights/.test(url)) failed.push(`${r.status()} ${url.slice(0, 160)}`); };
    page.on('console', onConsole); page.on('pageerror', onPageError); page.on('requestfailed', onFailed); page.on('response', onResponse);
    let status = 0;
    try {
      const resp = await page.goto(u, { waitUntil: 'networkidle', timeout: 45000 });
      status = resp?.status() ?? 0;
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
      await sleep(400);
      const m = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((e) => e.id).filter(Boolean);
        const dup = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
        const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map((i) => i.getAttribute('src'));
        const nested = [...document.querySelectorAll('a a, a button, button a, button button')].length;
        const anchors = [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.getAttribute('href'), text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) }));
        return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, dup, broken, nested, anchors };
      });
      // Does a click land on what it says? Playwright's own hit test (a
      // trial click never clicks) for every visible control in the page body.
      // Owner, 3 December 2026: "Start a school application" opened MMAKF
      // Globe, because the closed menu's links lay invisible over the page.
      const covered = [];
      const controls = page.locator('main a[href]:visible, main button:visible, main summary:visible');
      const nControls = Math.min(await controls.count(), 150);
      for (let i = 0; i < nControls; i++) {
        const el = controls.nth(i);
        try { await el.click({ trial: true, timeout: 1200 }); }
        catch (e) {
          const hit = String(e.message).match(/<[^>]+>[^\n]*?intercepts pointer events/);
          if (!hit) continue;
          const label = ((await el.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
          covered.push(`"${label}" <- ${hit[0].slice(0, 100)}`);
        }
      }
      m.covered = [...new Set(covered)];
      if (vp.w === 1366) for (const a of m.anchors) {
        if (!a.href || /^(mailto:|tel:|javascript:|#)/.test(a.href)) continue;
        let abs; try { abs = new URL(a.href, u); } catch { continue; }
        if (abs.origin !== new URL(B).origin) continue;
        abs.hash = '';
        if (!links.has(abs.href)) links.set(abs.href, { text: a.text, from: u });
      }
      const issues = [];
      if (status !== 200) issues.push(`status ${status}`);
      if (m.sw > m.cw + 1) issues.push(`sideways ${m.sw}>${m.cw}`);
      if (m.dup.length) issues.push(`duplicate ids: ${m.dup.slice(0, 5).join(', ')}`);
      if (m.broken.length) issues.push(`broken images: ${m.broken.slice(0, 3).join(', ')}`);
      if (m.nested) issues.push(`nested clickable elements: ${m.nested}`);
      if (m.covered.length) issues.push(`clicks land elsewhere: ${m.covered.slice(0, 4).join(', ')}`);
      if (errors.length) issues.push(`console: ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
      if (failed.length) issues.push(`requests: ${[...new Set(failed)].slice(0, 3).join(' | ')}`);
      if (issues.length) findings.push({ vp: `${vp.w}x${vp.h}`, url: u, issues });
    } catch (e) {
      findings.push({ vp: `${vp.w}x${vp.h}`, url: u, issues: [`load failed: ${String(e.message).slice(0, 120)}`] });
    }
    page.off('console', onConsole); page.off('pageerror', onPageError); page.off('requestfailed', onFailed); page.off('response', onResponse);
  }
  await ctx.close();
}
await browser.close();
console.log(`findings: ${findings.length}`);
for (const f of findings) console.log(' ', f.vp, f.url.replace(B, ''), '::', f.issues.join(' ;; '));

// 3. Every internal link found, followed.
const linkList = [...links.entries()];
const linkBad = [];
const lq = [...linkList];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (lq.length) {
    const [href, info] = lq.shift();
    const r = await statusOf(href);
    if (r.status >= 400 || r.status === 0) linkBad.push({ href, ...info, ...r });
    else if (r.status >= 300 && r.location) {
      const to = new URL(r.location, href);
      linkBad.push({ href, ...info, ...r, redirect: to.pathname + to.search });
    }
  }
}));
console.log(`links: ${linkList.length} internal, ${linkBad.filter((l) => !l.redirect).length} broken, ${linkBad.filter((l) => l.redirect).length} redirecting`);
for (const l of linkBad) console.log('  ', l.status, l.href.replace(B, ''), l.redirect ? `-> ${l.redirect}` : '', `| "${l.text}" on ${l.from.replace(B, '')}`);
writeFileSync(OUT + 'site-audit.json', JSON.stringify({ bad, findings, linkBad }, null, 1));
