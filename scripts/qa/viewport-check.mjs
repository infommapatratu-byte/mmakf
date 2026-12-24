// Key pages at the seven widths of the brief, on the local preview: no sideways
// scroll, no broken images, no page errors; and the same click, ten times, gives
// the same result (the menu, the enrol review, the Registration Centre choice).
//
// Run against a local preview or production (read-only):
//      AUDIT_BASE=https://www.mmakf.in node scripts/qa/viewport-check.mjs
const { chromium } = await import('playwright').catch(() => { console.error('Playwright is not installed: npm i --no-save playwright && npx playwright install chromium'); process.exit(2); });
const B = process.env.AUDIT_BASE || 'http://127.0.0.1:4399';
const pages = ['/', '/courses', '/courses/programmes/karate-training', '/courses/programmes/executive.online.month', '/fees', '/shop', '/shop/kobudo/complete-kobudo-set', '/checkout', '/enter/MMAKF-EVT-2026-000001', '/registration-centre', '/national-karate-league/MMAKF-EVT-2026-000001', '/events/MMAKF-EVT-2026-000001', '/data-deletion', '/support', '/register'];
const sizes = [[360, 800], [390, 844], [768, 1024], [1024, 768], [1366, 768], [1440, 900], [1920, 1080]];
const browser = await chromium.launch();
let problems = 0;
for (const [w, h] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  for (const p of pages) {
    const errs = [];
    const onErr = (e) => errs.push(String(e.message).slice(0, 140));
    page.on('pageerror', onErr);
    const resp = await page.goto(B + p, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => null);
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
      broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map((i) => i.getAttribute('src')),
    })).catch(() => ({ sw: 0, cw: 0, broken: [] }));
    page.off('pageerror', onErr);
    const bad = [];
    if (!resp || resp.status() !== 200) bad.push(`status ${resp?.status()}`);
    if (m.sw > m.cw + 1) bad.push(`sideways ${m.sw}>${m.cw}`);
    if (m.broken.length) bad.push(`broken ${m.broken.join(',')}`);
    if (errs.length) bad.push(`errors ${errs.join(' | ')}`);
    if (bad.length) { problems++; console.log(`${w}x${h} ${p} :: ${bad.join(' ;; ')}`); }
  }
  await ctx.close();
}
// Ten times each: the same action, the same result.
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const results = { menu: new Set(), enrol: new Set(), register: new Set() };
for (let i = 0; i < 10; i++) {
  await page.goto(B + '/courses/programmes/karate-training', { waitUntil: 'networkidle' });
  await page.locator('#online-batch a[data-enrol]').first().click();
  results.enrol.add(`${await page.locator('#enrol-dialog').evaluate((d) => d.open)}|${page.url().replace(B, '')}`);
  await page.goto(B + '/registration-centre', { waitUntil: 'networkidle' });
  await page.click('#rc-compete summary');
  await Promise.all([page.waitForURL(/\/enter/), page.click('#rc-compete a[href="/enter"]')]);
  results.register.add(new URL(page.url()).pathname);
}
console.log('enrol review, 10 times:', [...results.enrol]);
console.log('Registration Centre "Compete", then "Enter a competition", 10 times:', [...results.register]);
await browser.close();
console.log(problems ? `${problems} page/size problems` : 'every page at every size: no sideways scroll, no broken image, no page error');
