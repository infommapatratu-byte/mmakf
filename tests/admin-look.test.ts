// The operations look (owner, 21 November 2026: "the admin panel is so messy,
// it should be like the Apple website"): one header, one sidebar, one type,
// sentence case, white cards on grey — on every operations page and on no
// public page — with the contrast the accessibility work measured kept.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');
const css = read('src/styles/admin.css');

/** WCAG relative luminance of #RRGGBB, optionally blended over a background. */
function lum(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** rgba(r,g,b,a) over an opaque #RRGGBB, as #RRGGBB. */
function over(rgb: [number, number, number], alpha: number, bg: string): string {
  const base = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return '#' + rgb.map((c, i) => Math.round(alpha * c + (1 - alpha) * base[i]).toString(16).padStart(2, '0')).join('');
}
const token = (name: string) => new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(css)![1];

describe('scoped to the operations pages', () => {
  it('Base sets html.admin-ui on /admin and admin.mmakf.in, and loads the sheet', () => {
    const base = read('src/layouts/Base.astro');
    expect(base).toContain("import '@/styles/admin.css';");
    expect(base).toContain("const adminUi = surface === 'admin' || currentPath === '/admin' || currentPath.startsWith('/admin/');");
    // The html element also carries the NKL phone button's padding class (src/components/NklMobileCta.astro).
    expect(base).toContain("class:list={[adminUi && 'admin-ui'");
  });

  it('every rule in the sheet is scoped, so the public site is untouched', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...body.matchAll(/(^|})\s*([^{}@]+?)\s*\{/g)].map((m) => m[2].trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(40);
    // Commas inside :is(…) and :not(…) do not separate selectors.
    const topLevel = (sel: string) => {
      const parts: string[] = [];
      let depth = 0, cur = '';
      for (const ch of sel) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
      }
      return [...parts, cur];
    };
    for (const sel of selectors) {
      for (const part of topLevel(sel)) expect(part.trim(), sel).toMatch(/^html\.admin-ui\b/);
    }
  });
});

describe('contrast kept', () => {
  const white = '#FFFFFF';
  const grey = token('--bg');
  it('text and links', () => {
    expect(ratio(token('--white'), grey)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--muted'), white)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--muted'), grey)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--gold'), white)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--gold'), grey)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--red'), white)).toBeGreaterThanOrEqual(4.5);
  });
  it('buttons, the selected menu item and field edges', () => {
    expect(ratio(white, token('--blue'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(white, token('--blue-2'))).toBeGreaterThanOrEqual(4.5);
    // The selected item: --gold-3 on a 10% blue wash over the grey ground.
    expect(ratio(token('--gold-3'), over([0, 113, 227], 0.1, grey))).toBeGreaterThanOrEqual(4.5);
    // A field's edge identifies it (WCAG 1.4.11).
    expect(ratio(token('--control-border'), white)).toBeGreaterThanOrEqual(3);
  });
});

describe('one header, one menu', () => {
  it('the older operations pages ask the layout for the operations header', () => {
    const own = readdirSync('src/pages/admin').filter((f) => f.endsWith('.astro'))
      .map((f) => `src/pages/admin/${f}`)
      .filter((f) => read(f).includes('class="admin-wrap') && !read(f).includes('<AdminShell'));
    expect(own.length).toBeGreaterThanOrEqual(8);
    for (const f of own) {
      const src = read(f);
      // The content editor draws the header itself, beside its home cards.
      if (f.endsWith('/index.astro')) expect(src).toContain('<OperationsBar');
      else expect(src, f).toMatch(/<Base [^>]*opsBar>/);
    }
  });

  it('the menu folds on a phone and keeps it whole without JavaScript', () => {
    const menu = read('src/components/AdminMenu.astro');
    expect(menu).toContain('<details class="ad-menu" open>');
    expect(menu).toContain("var phone = window.matchMedia('(max-width: 900px)');");
    // …and opens again when the window grows to desktop width, where its button is hidden.
    expect(menu).toContain('var fit = function () { d.open = !phone.matches; };');
    expect(menu).toContain("phone.addEventListener('change', fit)");
    // A printed page is the page: the menu does not print.
    expect(menu).toContain('@media print { .ad-side { display: none !important; } }');
    expect(menu).toContain('<span class="ad-menu-lbl">All modules</span>');
    // Home is always first, so every page is one click from the operations home.
    expect(menu).toContain("<a href={h('/admin')} class:list={['ad-home', { active: atHome }]}");
  });

  // Owner, 6 December 2026: "complete everything, all redesign of admin panel".
  // Twelve pages drew a sidebar of their own (or none at all); now every
  // operations page shows the one module menu.
  it('every operations page shows the same module menu', () => {
    expect(read('src/components/AdminShell.astro')).toContain('<AdminMenu principal={principal} />');
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.astro')) pages.push(p);
      }
    };
    walk('src/pages/admin');
    expect(pages.length).toBeGreaterThan(90);
    const own = pages.filter((f) => !read(f).includes('<AdminShell'));
    expect(own.map((f) => f.replace('src/pages/admin/', '')).sort()).toEqual([
      'approvals.astro', 'cases.astro', 'competition.astro', 'governance.astro', 'grading.astro', 'index.astro',
      'listings.astro', 'membership.astro', 'onboarding.astro', 'password.astro', 'queue.astro', 'report.astro',
    ]);
    for (const f of own) {
      const src = read(f);
      expect(src, f).toContain('<AdminMenu principal=');
      expect(src, f).not.toContain('<aside class="admin-side"');
      // No page-level "Logout" button: the header's menu signs out, through the one handler.
      expect(src, f).not.toMatch(/<button[^>]*id="logoutBtn"/);
      if (f.endsWith('/index.astro')) expect(src).toContain('<OperationsBar');
      else expect(src, f).toMatch(/<Base [^>]*opsBar>/);
    }
  });

  it('an operations page is a workspace: no public footer once signed in', () => {
    const shell = read('src/components/AdminShell.astro');
    expect(shell).toContain('showNav={!identity} showFooter={!identity}');
  });

  it('the header is the brand, the search, the bell and one menu', () => {
    const bar = read('src/components/OperationsBar.astro');
    const markup = bar.slice(bar.indexOf('<header class="ob"'), bar.indexOf('</header>'));
    // Nothing else stands in the bar…
    for (const gone of ['class="ob-org', 'ob-products', 'class="ob-help"', 'aria-label="Switch product"']) expect(markup).not.toContain(gone);
    // …and nothing that was reachable from it is lost: it is in the menu.
    const menu = markup.slice(markup.indexOf('<details class="ob-menu ob-account">'));
    for (const kept of ['data-command-open', "h('/faq')", "h('/admin/password')", 'moreProducts.map((p)', 'orgList.length > 1', 'data-signout', 'areas.map((g)']) expect(menu).toContain(kept);
  });

  it('the search opened from the account menu gives focus back to the menu\'s button', () => {
    expect(read('src/components/OperationsBar.astro')).toContain("t.closest('details.ob-menu')?.querySelector(':scope > summary')");
  });

  it('the registrations queue is called what the menu calls it', () => {
    expect(read('src/pages/admin/queue.astro')).not.toContain('Approval Queue');
  });

  it('no two entries in the module menu share a name', () => {
    const src = read('src/lib/surface.ts');
    const block = src.slice(src.indexOf('export const ADMIN_GROUPS'), src.indexOf('export function adminNavFor'));
    const labels = [...block.matchAll(/\{ href: '[^']+', label: '([^']+)'/g)].map((m) => m[1]);
    expect(labels.length).toBeGreaterThan(60);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('Registrations and submissions');
    expect(labels).toContain('Two-person control');
    expect(labels).not.toContain('Approval queue');
  });

  it('the operations home opens on every area the account can reach', () => {
    const home = read('src/pages/admin/index.astro');
    expect(home).toContain('const launch = principal ? adminNavFor(');
    expect(home).toContain('<h1 id="home-h" class="home-title">Operations</h1>');
    // A greeting never uses an email address as a name.
    expect(home).toContain("/@/.test(String(viewer?.name ?? '')) ? ''");
  });
});
