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
const toPattern = (r: string) => new RegExp('^' + r
  .replace(/[.+^$()|]/g, '\\$&')
  .replace(/\/\[\.\.\.[^\]]+\]/g, '(?:/.*)?')
  .replace(/\[[^\]]+\]/g, '[^/]+') + '/?$');
const patterns = routes.map(toPattern);
const publicFile = (path: string) => existsSync(join('public', path)) && statSync(join('public', path)).isFile();
const resolves = (path: string) => patterns.some((re) => re.test(path)) || publicFile(path);
// Karate India Network (karate.net.in): its pages live under src/pages/kin and
// are served at the root of their own host, so "/course" there is /kin/course.
// Its catch-all 404 is left out, or it would make every KIN link "resolve".
const kinPatterns = routes.filter((r) => (r === '/kin' || r.startsWith('/kin/')) && !r.includes('[...')).map(toPattern);
const resolvesKin = (path: string) => kinPatterns.some((re) => re.test(path === '/' ? '/kin' : `/kin${path}`)) || publicFile(path);
const isKinSource = (f: string) => {
  const p = f.replace(/\\/g, '/');
  return p.startsWith('src/pages/kin/') || p.startsWith('src/components/kin/') || p === 'src/layouts/KinLayout.astro';
};

describe('internal links lead somewhere', () => {
  it('every literal href in pages, components and layouts names a route or a public file', () => {
    const sources = [...files('src/pages', /\.astro$/), ...files('src/components', /\.astro$/), ...files('src/layouts', /\.astro$/)];
    const broken: string[] = [];
    for (const f of sources) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/href="(\/[^"#?{}\s]*)/g)) {
        const path = m[1].replace(/\/$/, '') || '/';
        if (path.startsWith('/api/') || path.startsWith('/_') || path.startsWith('//')) continue;
        if (!(isKinSource(f) ? resolvesKin(path) : resolves(path))) broken.push(`${f.replace(/\\/g, '/')}: ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('every Karate India Network menu entry, data link and related programme names a KIN route', () => {
    const broken: string[] = [];
    for (const f of files('src/data/kin', /\.ts$/)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/(?:href|path): '(\/[^'#?{}\s]*)/g)) {
        const path = m[1].replace(/\/$/, '') || '/';
        if (!resolvesKin(path)) broken.push(`${f.replace(/\\/g, '/')}: ${m[1]}`);
      }
      for (const m of text.matchAll(/related: \[([^\]]*)\]/g)) {
        for (const r of m[1].matchAll(/'(\/[^']+)'/g)) if (!resolvesKin(r[1])) broken.push(`${f.replace(/\\/g, '/')}: related ${r[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('the KIN check is not vacuous: a made-up KIN path does not resolve', () => {
    expect(resolvesKin('/course')).toBe(true);
    expect(resolvesKin('/no-such-kin-page')).toBe(false);
  });

  it('every menu entry names a route', () => {
    const surface = readFileSync('src/lib/surface.ts', 'utf8');
    const broken = [...surface.matchAll(/href: '(\/[^'#?]*)/g)].map((m) => m[1].replace(/\/$/, '') || '/')
      .filter((p) => !p.startsWith('/api/') && !resolves(p));
    expect(broken).toEqual([]);
  });
});
