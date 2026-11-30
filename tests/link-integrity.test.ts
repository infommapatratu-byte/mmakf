// Every internal link written in a page, a component or the layout leads to a
// route that exists (owner, 30 November 2026: "clicking buttons sometimes opens
// unexpected pages"). A static check, so a link to nowhere fails here before
// it reaches the site; the live crawl (scripts/qa/site-audit.mjs) follows the
// links the pages actually render.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, ext, out);
    else if (ext.test(e.name)) out.push(p);
  }
  return out;
}

// Route patterns from src/pages: "/courses/programmes/[code]" → /^\/courses\/programmes\/[^/]+$/
const routes = files('src/pages', /\.(astro|ts|js)$/).map((f) => {
  let r = f.replace(/\\/g, '/').replace(/^src\/pages/, '').replace(/\.(astro|ts|js)$/, '');
  r = r.replace(/\/index$/, '') || '/';
  return r;
}).filter((r) => !r.split('/').some((s) => s.startsWith('_')));
const patterns = routes.map((r) => new RegExp('^' + r
  .replace(/[.+^$()|]/g, '\\$&')
  .replace(/\/\[\.\.\.[^\]]+\]/g, '(?:/.*)?')
  .replace(/\[[^\]]+\]/g, '[^/]+') + '/?$'));
const resolves = (path: string) => patterns.some((re) => re.test(path)) || (existsSync(join('public', path)) && statSync(join('public', path)).isFile());

describe('internal links lead somewhere', () => {
  it('every literal href in pages, components and layouts names a route or a public file', () => {
    const sources = [...files('src/pages', /\.astro$/), ...files('src/components', /\.astro$/), ...files('src/layouts', /\.astro$/)];
    const broken: string[] = [];
    for (const f of sources) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/href="(\/[^"#?{}\s]*)/g)) {
        const path = m[1].replace(/\/$/, '') || '/';
        if (path.startsWith('/api/') || path.startsWith('/_') || path.startsWith('//')) continue;
        if (!resolves(path)) broken.push(`${f.replace(/\\/g, '/')}: ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('every menu entry names a route', () => {
    const surface = readFileSync('src/lib/surface.ts', 'utf8');
    const broken = [...surface.matchAll(/href: '(\/[^'#?]*)/g)].map((m) => m[1].replace(/\/$/, '') || '/')
      .filter((p) => !p.startsWith('/api/') && !resolves(p));
    expect(broken).toEqual([]);
  });
});
