// Links on both sites (owner, 24 December 2026: "a lot of messy designs are
// there, the underlines one, instead of some good designs").
//
//   · a link inside a sentence stays underlined (WCAG 1.4.1: the site's gold
//     and its body grey are nearly the same lightness), as a fine line;
//   · a link that stands on its own ("Apply and pay →") is drawn as an action;
//   · a list of links (the programmes a fee covers, the roles a course opens)
//     is drawn as chips, not a comma-separated line of underlined words;
//   · the member page's seventeen buttons are three short lists.
// The rendered result is checked in the browser by the preview scan
// (underlined links per page, before and after).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('MMAKF', () => {
  const a11y = read('src/styles/a11y.css');

  it('links inside sentences are still underlined, as a fine line', () => {
    const rule = /p a:not\(\.btn\):not\(\[class\*="btn-"\]\):not\(\.link-cta\),\n[^{]*\{([^}]*)\}/.exec(a11y);
    expect(rule, 'the 1.4.1 rule for links in sentences').toBeTruthy();
    expect(rule![1]).toContain('text-decoration-line: underline !important');
    expect(rule![1]).toContain('text-decoration-thickness: 1px');
    expect(a11y).toContain('a.text-gold:not(.btn):not(.link-cta) {');
  });

  it('a link on its own line is an action, and a list of links is chips', () => {
    expect(a11y).toMatch(/a\.link-cta \{[^}]*text-decoration: none !important/);
    expect(a11y).toMatch(/\.chip-links a \{[^}]*text-decoration: none !important/);
    expect(a11y).toMatch(/\.chip-links a \{[^}]*min-height: 32px/);
    const fees = read('src/pages/fees.astro');
    expect(fees).toContain('<a class="text-gold fee-link link-cta" href={f.action.href}>');
    expect(fees).not.toMatch(/class="text-gold fee-link"/);
    const courses = read('src/pages/courses/index.astro');
    expect(courses).toContain('<div class="ac-opens"><span>Opens</span><ul class="chip-links">');
    expect(courses).not.toContain("{i > 0 && ' · '}<a href={`/courses/careers/");
  });

  it('the member page lists its places in three short lists, with the password page among them', () => {
    const my = read('src/pages/my/index.astro');
    expect(my).toContain('<nav class="my-links" aria-label="Your account">');
    for (const h of ['Your record', 'Account and help', 'More']) expect(my).toContain(`<h2 class="my-links-h">${h}</h2>`);
    expect(my).not.toContain('style="margin-left:10px"');
    for (const href of ['/my/passport', '/my/courses', '/my/orders', '/belt-record', '/my/security', '/my/notifications', '/my/devices', '/my/support', '/app', '/live', '/my/event-travel', '/knowledge/write', '/my/partner', '/my/consultations', '/my/specialist', '/my/teaching', '/my/family']) {
      expect(my, href).toContain(`<a href="${href}">`);
    }
  });
});

describe('Karate India Network', () => {
  const kin = read('src/styles/kin.css');

  it('underlines links only inside running text; headings and menus are links by their place', () => {
    expect(kin).toContain('.kin a { color: inherit; text-decoration: none; }');
    const prose = kin.indexOf('.kin :where(p, li, dd, td, figcaption, blockquote) a:where(:not(.k-btn)) { text-decoration: underline;');
    const headings = kin.indexOf('.kin :where(h1, h2, h3, h4) a { text-decoration: none; }');
    expect(prose, 'links in sentences are underlined').toBeGreaterThan(0);
    // Later in the file and as specific, so a heading inside a list item is not underlined.
    expect(headings).toBeGreaterThan(prose);
    expect(kin).toMatch(/\.kin :where\(h2, h3, h4\) a:hover[^{]*\{[^}]*text-decoration: underline/);
  });

  it('a link alone on its line is an action: no line until pointed at', () => {
    expect(kin).toContain('.kin a.k-more { font-weight: 700; text-decoration: none; }');
    const home = read('src/pages/kin/index.astro');
    expect(home).toContain('<a class="k-more" href="/course">All programmes →</a>');
    expect(home).toContain('<a class="k-more" href="/events">All events →</a>');
  });

  it('the programmes a fee covers are chips, not a comma-separated line', () => {
    const fees = read('src/pages/kin/fees.astro');
    expect(fees).toContain('<ul class="k-chips"');
    expect(fees).not.toContain("{i > 0 && ', '}<a href={programmePath(p)}>");
    expect(kin).toMatch(/\.k-chips a \{[^}]*text-decoration: none !important/);
    expect(kin).toMatch(/\.k-chips a \{[^}]*min-height: 32px/);
    // Nested in a fee row, a chip must not take the row's grid and border.
    expect(kin).toMatch(/\.k-chips li \{ display: block; margin: 0; padding: 0; border: 0; \}/);
    expect(kin.indexOf('.k-chips li {')).toBeGreaterThan(kin.indexOf('.k-fees li {'));
  });
});
