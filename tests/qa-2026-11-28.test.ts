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

  it('the premium badge has readable contrast (white on the dark gold, 5:1 and above)', () => {
    expect(readFileSync('src/pages/courses/programmes/womens-self-defence/premium.astro', 'utf8')).toMatch(/\.wp-new \{[^}]*color: #fff;/);
  });
});
