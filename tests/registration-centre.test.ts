// The Registration Centre (src/data/registration-centre.ts, /registration-centre).
//
// The brief: one centre, five categories shown first, the specific types only
// after a category is chosen, and every entry point leading to the workflow the
// federation already runs — never a second registration system.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REGISTRATION_CATEGORIES, registrationCategory, registrationType } from '../src/data/registration-centre';
import { APPLICABLE_ROLES } from '../src/db/onboarding';
import { AFFILIATION_LEVELS } from '../src/db/affiliation-payments';

function routesOnDisk(dir = 'src/pages', prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { out.push(...routesOnDisk(full, `${prefix}/${entry.name}`)); continue; }
    if (entry.name.startsWith('_')) continue;
    const base = entry.name.replace(/\.(astro|ts|js)$/, '');
    if (base === entry.name) continue;
    out.push(base === 'index' ? (prefix || '/') : `${prefix}/${base}`);
  }
  return out;
}
const ROUTES = routesOnDisk();
const resolves = (href: string) => ROUTES.includes(href.split('?')[0].split('#')[0].replace(/\/$/, '') || '/');

describe('the Registration Centre', () => {
  it('has exactly the five categories of the brief, in its order', () => {
    expect(REGISTRATION_CATEGORIES.map((c) => c.title)).toEqual([
      'People & Membership', 'Teams & Organisations', 'Events & Education', 'Partners & Services', 'Institutions & Media',
    ]);
    expect(registrationCategory('teams')?.title).toBe('Teams & Organisations');
    expect(registrationCategory('__proto__')).toBeNull();
  });

  it('sends every type to a page that exists', () => {
    for (const c of REGISTRATION_CATEGORIES) {
      expect(c.types.length, c.title).toBeGreaterThan(0);
      for (const t of c.types) expect(resolves(t.href), `${c.title} → ${t.label}: ${t.href}`).toBe(true);
    }
  });

  it('opens the existing workflows with their own parameters, so nothing is duplicated', () => {
    const hrefs = REGISTRATION_CATEGORIES.flatMap((c) => c.types.map((t) => t.href));
    for (const h of hrefs.filter((x) => x.startsWith('/join?role='))) {
      expect(APPLICABLE_ROLES as readonly string[]).toContain(new URL(h, 'https://x.test').searchParams.get('role'));
    }
    for (const h of hrefs.filter((x) => x.startsWith('/affiliate-register?level='))) {
      expect(AFFILIATION_LEVELS.map((l) => l.key)).toContain(new URL(h, 'https://x.test').searchParams.get('level'));
    }
    // /join honours ?role= and has the form's anchor; /affiliate-register honours ?level=.
    const join = readFileSync('src/pages/join.astro', 'utf8');
    expect(join).toContain("Astro.url.searchParams.get('role')");
    expect(join).toContain('<section id="apply">');
    expect(readFileSync('src/pages/affiliate-register.astro', 'utf8')).toContain("Astro.url.searchParams.get('level')");
  });

  it('is ONE drop-down and ONE Register button (owner, 30 November 2026: "one register option with roll off")', () => {
    const page = readFileSync('src/pages/registration-centre.astro', 'utf8');
    expect(page).not.toContain('<details');
    expect(page.split('<select ').length - 1).toBe(1);
    expect(page).toContain('<optgroup label={c.title}>');
    expect(page).toContain('<button class="btn btn-primary rc-go" type="submit">Register</button>');
    // Without JavaScript the form sends ?go=<key> and the page redirects to that type's own form.
    expect(page).toContain("const go = registrationType(Astro.url.searchParams.get('go'));");
    expect(page).toContain('if (go) return Astro.redirect(go.href, 302);');
  });

  it('gives every type a unique key, and the keys find their types', () => {
    const keys = REGISTRATION_CATEGORIES.flatMap((c) => c.types.map((t) => t.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(registrationType('compete')?.href).toBe('/enter');
    expect(registrationType('sponsor')?.href).toBe('/sponsorship');
    expect(registrationType('fitness')?.href).toBe('/partners/apply?kind=fitness');
    expect(registrationType('__proto__')).toBeNull();
  });

  it('is reachable from the menu and from the homepage banner', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/registration-centre'");
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain('<a href="/registration-centre" class="btn btn-primary">Register</a>');
  });
});
