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
    expect(base).toContain("class:list={[adminUi && 'admin-ui']}");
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

  it('the shell folds its menu on a phone and keeps it whole without JavaScript', () => {
    const shell = read('src/components/AdminShell.astro');
    expect(shell).toContain('<details class="ad-menu" open>');
    expect(shell).toContain("window.matchMedia('(max-width: 900px)').matches) d.open = false");
    expect(shell).toContain('<span class="ad-menu-lbl">All modules</span>');
  });

  it('the operations home opens on every area the account can reach', () => {
    const home = read('src/pages/admin/index.astro');
    expect(home).toContain('const launch = principal ? adminNavFor(');
    expect(home).toContain('<h1 id="home-h" class="home-title">Operations</h1>');
    // A greeting never uses an email address as a name.
    expect(home).toContain("/@/.test(String(viewer?.name ?? '')) ? ''");
  });
});
