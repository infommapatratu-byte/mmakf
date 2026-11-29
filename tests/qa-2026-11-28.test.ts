// Regression tests for the defects the QA pass of 28 November 2026 found and fixed.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { scriptJson } from '../src/lib/script-json';
import { PHOTO_CREDITS } from '../src/data/photo-credits';

describe('QA 2026-11-28', () => {
  it('writes JSON that cannot end a script element, and reads back unchanged', () => {
    const value = { note: '</script><script>alert(1)</script>', amp: 'a & b', sep: 'x y', nested: ['<!--', '-->'] };
    const out = scriptJson(value);
    expect(out).not.toMatch(/<\/script/i);
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(JSON.parse(out)).toEqual(value);
  });

  it('the admin console no longer inlines the content store through define:vars', () => {
    const page = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(page).not.toMatch(/define:vars=\{\{\s*data:/);
    expect(page).toContain('<script type="application/json" id="admin-data" set:html={scriptJson(');
    expect(page).toContain("JSON.parse(document.getElementById('admin-data').textContent || 'null')");
  });

  it('gives phones a small copy of the homepage hero, and every copy exists', () => {
    const hero = PHOTO_CREDITS['jka-world-cup-2024'];
    const files = (hero.srcset ?? '').split(',').map((x) => x.trim().split(' ')[0]);
    expect(files.length).toBe(4);
    for (const f of files) expect(existsSync(`public${f}`), f).toBe(true);
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain('srcset={HERO.srcset} sizes="100vw"');
  });

  it('course pages fit a phone: the page grid cannot grow to the comparison table', () => {
    const css = readFileSync('src/components/CourseFamily.astro', 'utf8');
    expect(css).toMatch(/\.cf \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.cf-compare-wrap \{ overflow-x: auto;/);
  });

  it('the two admin pages that were wider than a phone now fit', () => {
    const auto = readFileSync('src/pages/admin/whatsapp/automations.astro', 'utf8');
    expect(auto).toContain('<div class="wu-wrap"><table class="wu-table">');
    expect(auto).toMatch(/\.wu-card \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    expect(auto).toMatch(/\.wu-wrap \{ overflow-x: auto; \}/);
    expect(readFileSync('src/pages/admin/communications.astro', 'utf8')).toMatch(/\.cm-dl dd \{ margin: 0; overflow-wrap: anywhere; \}/);
  });

  it('the crest and the arena photo send phones a small copy, and every copy exists', async () => {
    const { CREST_SRCSET } = await import('../src/lib/brand');
    const crest = CREST_SRCSET.split(',').map((x) => x.trim().split(' ')[0]);
    expect(crest).toEqual(['/logo-64.png', '/logo-128.png', '/logo-192.png', '/logo.png']);
    for (const f of crest) expect(existsSync(`public${f}`), f).toBe(true);
    expect(readFileSync('src/components/Crest.astro', 'utf8')).toContain('srcset={CREST_SRCSET}');
    const arena = (PHOTO_CREDITS['jka-budokan-2012'].srcset ?? '').split(',').map((x) => x.trim().split(' ')[0]);
    expect(arena.length).toBe(4);
    for (const f of arena) expect(existsSync(`public${f}`), f).toBe(true);
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain('srcset={ARENA.srcset} sizes="100vw"');
  });

  it('the events page reads its five content keys together, not one after another', () => {
    const page = readFileSync('src/pages/events.astro', 'utf8');
    expect(page).toContain("const contentReads = Promise.all([get('federation'), get<any[]>('events'), get<any[]>('news'), get<any[]>('results'), get<any[]>('programs')]);");
    expect(page).toContain('contentReads.catch(() => {});');
    expect(page).not.toMatch(/= await get\(/);
    expect(page).not.toMatch(/await get<any\[\]>\(/);
    // The content reads start before the first database read.
    expect(page.indexOf('const contentReads')).toBeLessThan(page.indexOf('await entryOpenCatalogue('));
  });

  it("the homepage's Women's Wing button goes straight to the women's course (owner: \"why doesn't it go directly\")", () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain("const womenHref = '/courses/programmes/womens-self-defence';");
    expect(home).not.toContain('/courses?category=self-defence');
  });

  it('public pages carry no defensive "no claim" copy (owner, 28 November 2026)', () => {
    const DEFENSIVE = /makes no claim|claims no existing|is an invitation|rather than a description|will not invent a figure|not the same as being closed|true state of the record|not a loading failure|nothing is committed|could not verify are absent|What this page does not say|What it does not mean|That is not the same as free|not a statement that/i;
    const files = ['src/data/audiences.ts', 'src/pages/training.astro', 'src/pages/start.astro', 'src/pages/training/estimate.astro',
      'src/components/AudienceEditorial.astro', 'src/pages/clubs/index.astro', 'src/pages/clubs/[slug].astro', 'src/components/OpeningHours.astro',
      'src/pages/schedule.astro', 'src/pages/dojos.astro', 'src/pages/checkout.astro', 'src/pages/pay/[token].astro', 'src/pages/shop/brand/[slug].astro',
      'src/pages/fees.astro', 'src/pages/competitions.astro', 'src/pages/rankings.astro', 'src/pages/black-belts.astro', 'src/pages/careers/[slug].astro',
      'src/pages/regulations.astro', 'src/pages/officials.astro', 'src/pages/teachers.astro', 'src/pages/shotokan/kata.astro', 'src/pages/shotokan/live.astro',
      'src/pages/styles/[slug].astro'];
    for (const f of files) {
      // Visitor-facing text only: comments may explain the history.
      const visible = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
      expect(visible, f).not.toMatch(DEFENSIVE);
    }
  });

  it('the web fonts are linked from the head, and the large heading font never swaps mid-page', () => {
    const base = readFileSync('src/layouts/Base.astro', 'utf8');
    expect(base).toContain('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />');
    expect(base).toMatch(/family=Cormorant\+Garamond[^"]*&display=optional/);
    expect(readFileSync('src/styles/global.css', 'utf8')).not.toMatch(/@import url\('https:\/\/fonts\.googleapis/);
  });

  it('runs on Astro 7 with the image transcoder off and the live-test harness fit for it', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.dependencies.astro).toMatch(/^\^?7\./);
    expect(pkg.dependencies['@astrojs/vercel']).toMatch(/^\^?11\./);
    // The critical AVIF advisory sits in server-side transcoding; nothing here uses it.
    expect(readFileSync('astro.config.mjs', 'utf8')).toContain('image: { service: passthroughImageService() }');
    // Astro 7 runs a dev server in test mode when it sees VITEST, and every page 404s.
    const helper = readFileSync('tests/helpers/astro-dev.ts', 'utf8');
    expect(helper).toContain('!/^VITEST/.test(k)');
    expect(helper).toContain("readFileSync('node_modules/astro/package.json', 'utf8')");
    // The adapter's catch-all no longer forces a 404; the routes script knows that shape.
    expect(readFileSync('scripts/vercel-surface-routes.mjs', 'utf8')).toContain("no longer forces 404");
    // …but Vercel's own /_vercel/* paths keep the old forced-404 route, or Web
    // Analytics' script is answered by the site's 404 page (seen live, 29 November 2026).
    expect(readFileSync('scripts/vercel-surface-routes.mjs', 'utf8')).toContain("{ src: '^/_vercel/(.*)$', dest: '_render', status: 404 }");
  });

  it('the premium badge has readable contrast (white on the dark gold, 5:1 and above)', () => {
    expect(readFileSync('src/pages/courses/programmes/womens-self-defence/premium.astro', 'utf8')).toMatch(/\.wp-new \{[^}]*color: #fff;/);
  });
});
