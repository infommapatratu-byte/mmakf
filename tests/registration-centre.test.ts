// The Registration Centre (src/data/registration-centre.ts, /registration-centre).
//
// Owner's master corrective brief, 23 December 2026, section 04: "Replace the
// enormous dropdown with six clear entry points. 1. Learn Karate 2. Compete
// 3. Teach and Officiate 4. Join the Network 5. Partner With Us 6. Work With
// Us. Each opens relevant choices only. Include search for users who already
// know the service they need. Provide: Already registered? Sign in / Continue
// an application / Resume registration / Pay an outstanding invoice / Recover
// your account / Contact support. Direct programme, competition and
// commercial links must bypass the general Registration Centre. Do not make
// people repeat decisions they have already made."
//
// And from the first brief (28 November 2026): every choice leads to the
// workflow the federation already runs, never a second registration system.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REGISTRATION_PATHS, REGISTRATION_HELP, SEARCH_LIMIT, registrationPath, registrationType, pathOfType, searchRegistrations,
} from '../src/data/registration-centre';
import { APPLICABLE_ROLES } from '../src/db/onboarding';
import { AFFILIATION_LEVELS } from '../src/db/affiliation-payments';
import { WIZARD_STEPS } from '../src/db/applications';
import { isProviderKind } from '../src/db/event-ops';
import { PUBLIC_NAV, PUBLIC_ACTIONS } from '../src/lib/surface';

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
// A page on disk: a fixed route, or one with a [parameter] in it (never a [...catch-all]).
const resolves = (href: string) => {
  const path = href.split('?')[0].split('#')[0].replace(/\/$/, '') || '/';
  if (ROUTES.includes(path)) return true;
  return ROUTES.filter((r) => /\[[^.\]]+\]/.test(r) && !r.includes('[...'))
    .some((r) => new RegExp(`^${r.replace(/\[[^\]]+\]/g, '[^/]+')}$`).test(path));
};
const ALL = REGISTRATION_PATHS.flatMap((p) => p.types);
const page = readFileSync('src/pages/registration-centre.astro', 'utf8');
const script = page.slice(page.indexOf('<script>'));
const param = (href: string, name: string) => new URL(href, 'https://x.test').searchParams.get(name);

// The forty choices of the drop-down this replaces (30 November 2026). Links
// were made with these keys (?go=, ?t=), so every one must still work.
const DROP_DOWN_KEYS = [
  'student', 'account', 'compete', 'athlete', 'coach', 'referee', 'judge', 'examiner', 'specialist',
  'club', 'academy', 'training-centre', 'district', 'state', 'team', 'renew',
  'course', 'event', 'instructor-course', 'grading-course', 'job', 'volunteer',
  'sponsor', 'vendor', 'hotel', 'transport', 'catering', 'fitness', 'medical', 'security', 'venue', 'seller',
  'school', 'university', 'company', 'government', 'ngo', 'globe', 'institution', 'media',
];

describe('the Registration Centre: six entry points', () => {
  it('has the six entry points of the brief, in its order, each with its own choices', () => {
    expect(REGISTRATION_PATHS.map((p) => p.title)).toEqual([
      'Learn Karate', 'Compete', 'Teach and Officiate', 'Join the Network', 'Partner With Us', 'Work With Us',
    ]);
    for (const p of REGISTRATION_PATHS) expect(p.types.length, p.title).toBeGreaterThan(0);
    expect(pathOfType('student')?.key).toBe('learn');
    expect(pathOfType('nkl')?.key).toBe('compete');
    expect(pathOfType('referee')?.key).toBe('teach');
    expect(pathOfType('club')?.key).toBe('network');
    expect(pathOfType('hotel')?.key).toBe('partner');
    expect(pathOfType('job')?.key).toBe('work');
  });

  it('keeps every choice the drop-down had, each under one entry point, found by its key', () => {
    for (const k of DROP_DOWN_KEYS) expect(registrationType(k), k).not.toBeNull();
    const keys = ALL.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(registrationType('compete')?.href).toBe('/enter');
    expect(registrationType('sponsor')?.href).toBe('/sponsorship');
    expect(registrationType('fitness')?.href).toBe('/partners/apply?kind=fitness');
    expect(registrationType('nkl')?.href).toBe('/national-karate-league');
    for (const k of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', null, undefined]) {
      expect(registrationType(k), String(k)).toBeNull();
      expect(registrationPath(k), String(k)).toBeNull();
      expect(pathOfType(k), String(k)).toBeNull();
    }
  });

  it('opens the nearest entry point for the five group keys of old links', () => {
    expect(registrationPath('people')?.key).toBe('learn');
    expect(registrationPath('teams')?.key).toBe('network');
    expect(registrationPath('events')?.key).toBe('learn');
    expect(registrationPath('partners')?.key).toBe('partner');
    expect(registrationPath('institutions')?.key).toBe('learn');
    expect(registrationPath('work')?.title).toBe('Work With Us');
  });

  it('sends every choice to a page that exists', () => {
    for (const p of REGISTRATION_PATHS) {
      for (const t of p.types) expect(resolves(t.href), `${p.title} → ${t.label}: ${t.href}`).toBe(true);
    }
  });

  it('carries the choice into the form, so nobody is asked it twice', () => {
    const institutionTypes = (WIZARD_STEPS.find((s) => s.step === 1)?.fields.find((f) => f.name === 'institutionType')?.options ?? [])
      .map((o) => o.value);
    const catalogue = readFileSync('src/data/academy-catalogue.ts', 'utf8');
    for (const t of ALL) {
      if (t.href.startsWith('/join')) expect(APPLICABLE_ROLES as readonly string[], t.key).toContain(param(t.href, 'role'));
      if (t.href.startsWith('/affiliate-register')) expect(AFFILIATION_LEVELS.map((l) => l.key), t.key).toContain(param(t.href, 'level'));
      if (t.href.startsWith('/partners/apply')) expect(isProviderKind(param(t.href, 'kind')), t.key).toBe(true);
      if (t.href.startsWith('/learn/apply')) expect(institutionTypes, t.key).toContain(param(t.href, 'audience'));
      // A programme opens its own page, not the whole list of courses.
      if (t.href.startsWith('/courses/programmes/')) expect(catalogue, t.key).toContain(`'${t.href.split('/').pop()}'`);
      expect(t.href, `${t.key} must not open the whole course list filtered by a category it does not filter`).not.toMatch(/\/courses\?category=/);
    }
    // Each form reads what it is given.
    const join = readFileSync('src/pages/join.astro', 'utf8');
    expect(join).toContain("Astro.url.searchParams.get('role')");
    expect(join).toContain('<section id="apply">');
    expect(readFileSync('src/pages/affiliate-register.astro', 'utf8')).toContain("Astro.url.searchParams.get('level')");
    expect(readFileSync('src/pages/partners/apply.astro', 'utf8')).toContain("Astro.url.searchParams.get('kind')");
    expect(readFileSync('src/pages/learn/apply.astro', 'utf8')).toContain("url.searchParams.get('audience')");
    // A kind is one of the list's own: 'constructor' is on every object, not a kind of provider.
    for (const k of ['constructor', 'toString', '__proto__']) expect(isProviderKind(k), k).toBe(false);
  });

  it('names what each form does: membership is a membership application, not the course registration', () => {
    expect(registrationType('account')).toMatchObject({ label: 'Membership', href: '/join?role=MEMBER#apply' });
    expect(registrationType('ngo')?.href).toBe('/learn/apply?audience=ngo');
    expect(registrationType('community')?.href).toBe('/learn/apply?audience=community');
    expect(registrationType('affiliate-company')?.href).toBe('/affiliate-register?level=corporate');
  });
});

describe('the Registration Centre page', () => {
  it('shows the six as folding entry points, one open at a time, and no drop-down', () => {
    expect(page).not.toContain('<select');
    expect(page).not.toContain('<optgroup');
    expect(page).toContain('{REGISTRATION_PATHS.map((p, i) => (');
    expect(page).toContain('<details class="rc-path" name="rc-path" id={`rc-${p.key}`} open={opened?.key === p.key}>');
    expect(page).toContain('{p.types.map((t) => (');
    // Opening one closes the one above; the page brings the opened one back into view.
    expect(script).toContain("d.addEventListener('toggle'");
    expect(script).toContain("d.scrollIntoView({ block: 'start' })");
  });

  it('keeps links made for the drop-down working: ?go= and ?t= go straight to the form, ?c= opens its entry point', () => {
    expect(page).toContain("const go = registrationType(params.get('go')) ?? registrationType(params.get('t'));");
    expect(page).toContain('if (go) return Astro.redirect(go.href, 302);');
    expect(page).toContain("const opened = registrationPath(params.get('c'));");
    expect(script).toContain("if (/[?&]c=/.test(location.search)) document.querySelector('details.rc-path[open]')?.scrollIntoView({ block: 'start' });");
  });

  it('searches without JavaScript (?q=) and, with it, as you type, from the same list, and shows a query only as text', () => {
    expect(page).toContain('<form class="rc-search" method="get" action="/registration-centre#rcSearch" role="search" id="rcSearch">');
    expect(page).toContain('name="q"');
    expect(page).toContain("const q = (params.get('q') ?? '').trim().slice(0, 80);");
    expect(page).toContain('const { hits, more } = searchRegistrations(q);');
    expect(page).toContain('{hits.map((t) => <li><a href={t.href}><strong>{t.label}</strong><span>{t.pathTitle} · {t.detail}</span></a></li>)}');
    expect(page).toContain('Nothing matches “{q}”.');
    // The only raw HTML on the page is the structured data.
    expect(page.match(/set:html/g)).toHaveLength(1);
    expect(script).toContain("import { searchRegistrations } from '@/data/registration-centre';");
    expect(script).toContain("input?.addEventListener('input', draw);");
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment/);
  });

  it('styles the results the script draws, tells screen readers the count only, and keeps focus on the page', () => {
    // Astro scopes a page's styles to what the server drew; the script's results need :global().
    expect(page).toContain('.rc-found :global(.rc-list a) {');
    expect(page).toContain('.rc-found :global(.rc-none), .rc-found :global(.rc-more) {');
    expect(page).toContain('overflow-wrap: anywhere;');
    // No live region around the list: a short status, after a pause, when it changes.
    expect(page).not.toContain('aria-live');
    expect(page).toContain('<p class="sr-only" id="rc-count" role="status">');
    expect(script).toContain('}, 500);');
    // Enter moves focus to the results rather than dropping it on the page.
    expect(page).toContain('<div class="rc-found" id="rc-found" tabindex="-1">');
    expect(script).not.toContain('.blur()');
    // The open/closed sign is not read out as part of each entry point's name.
    expect(page).toContain('<span class="rc-sign" aria-hidden="true"></span>');
    expect(page).not.toMatch(/summary::after/);
  });

  it('gives people who have started already the ways back of the brief', () => {
    expect(REGISTRATION_HELP.map((h) => h.label)).toEqual([
      'Already registered? Sign in or resume a registration', 'Continue an application',
      'Pay an outstanding fee or invoice', 'Recover your account', 'Contact support',
    ]);
    for (const h of REGISTRATION_HELP) expect(resolves(h.href), `${h.label}: ${h.href}`).toBe(true);
    expect(page).toContain('{REGISTRATION_HELP.map((h) => <li><a href={h.href}>{h.label}</a></li>)}');
    // Signed out, the fees link signs the person in and brings them back to their fees.
    expect(REGISTRATION_HELP.find((h) => h.key === 'pay')?.href).toBe('/my?next=%2Fmy%23fd-h#fd-h');
    // The anchors they open exist.
    expect(readFileSync('src/pages/start.astro', 'utf8')).toContain('<section class="st-resume" id="resume">');
    expect(readFileSync('src/pages/my/index.astro', 'utf8')).toMatch(/id="fd-h"/);
  });
});

describe('searching the Registration Centre', () => {
  const keysFor = (q: string) => searchRegistrations(q).hits.map((t) => t.key);
  const first = (q: string) => keysFor(q)[0];

  it('finds a service by its name, by other words people use, and by the start of a word', () => {
    expect(first('referee')).toBe('referee');
    expect(keysFor('ref')).toContain('referee');
    expect(first('Hotel')).toBe('hotel');
    expect(first('press')).toBe('media');
    expect(first('dojo')).toBe('club');
    expect(first('nkl')).toBe('nkl');
    expect(first('internship')).toBe('job');
    expect(keysFor('school')).toEqual(expect.arrayContaining(['school', 'affiliate-school']));
    expect(first('state association')).toBe('state');
  });

  it('understands ordinary phrasing: plurals, filler words, longer forms, accents and possessives', () => {
    expect(first('referees')).toBe('referee');
    expect(first('schools')).toBe('school');
    expect(first('clubs')).toBe('club');
    expect(first('jobs')).toBe('job');
    expect(first('careers')).toBe('job');
    expect(keysFor('karate classes for my son')).toEqual(['student']);
    expect(first('nkl registration')).toBe('nkl');
    expect(first('referee registration')).toBe('referee');
    expect(first('how to become a referee')).toBe('referee');
    expect(first('volunteering')).toBe('volunteer');
    expect(keysFor('enroll')).toContain('course');
    expect(keysFor('admission')).toContain('course');
    expect(keysFor('company affiliation')).toEqual(['affiliate-company']);
    expect(first('sénsei')).toBe('coach');
    expect(first("dojo's")).toBe('club');
    expect(first('dojo’s')).toBe('club');
  });

  it('finds the ways back too: sign in leads to signing in, never to making a second account', () => {
    expect(first('sign in')).toBe('signin');
    expect(first('log in')).toBe('signin');
    expect(first('forgot password')).toBe('recover');
    expect(first('invoice')).toBe('pay');
    expect(first('pay')).toBe('pay');
    expect(first('support')).toBe('support');
    expect(first('help')).toBe('support');
    expect(first('continue')).toBe('continue');
    for (const q of ['sign in', 'login', 'member', 'member id']) expect(searchRegistrations(q).hits.map((t) => t.href), q).not.toContain('/register');
    const hit = searchRegistrations('sign in').hits[0];
    expect(hit).toMatchObject({ path: 'help', pathTitle: 'Already started?', href: '/my' });
  });

  it('puts the choice named by the words first', () => {
    expect(first('club')).toBe('club');
    expect(first('academy')).toBe('academy');
    expect(first('coach')).toBe('coach');
    expect(first('team')).toBe('team');
    expect(first('member')).toBe('account');
  });

  it('says which entry point each result belongs to', () => {
    const hit = searchRegistrations('referee').hits.find((t) => t.key === 'referee');
    expect(hit?.path).toBe('teach');
    expect(hit?.pathTitle).toBe('Teach and Officiate');
  });

  it('returns nothing for nothing, for nonsense and for markup, and says how many more there were', () => {
    expect(searchRegistrations('')).toEqual({ hits: [], more: 0 });
    expect(searchRegistrations('   ')).toEqual({ hits: [], more: 0 });
    expect(searchRegistrations(null)).toEqual({ hits: [], more: 0 });
    expect(searchRegistrations('zzqx').hits).toEqual([]);
    expect(searchRegistrations('<script>alert(1)</script>').hits).toEqual([]);
    expect(() => searchRegistrations('a'.repeat(5000))).not.toThrow();
    const broad = searchRegistrations('karate');
    expect(broad.hits).toHaveLength(SEARCH_LIMIT);
    expect(broad.more).toBeGreaterThan(0);
  });
});

describe('links into the Registration Centre', () => {
  it('is in the menu, on the header Register button and on the homepage banner', () => {
    expect(PUBLIC_NAV.flatMap((n) => [n, ...(n.children ?? [])]).some((c) => c.href === '/registration-centre')).toBe(true);
    expect(PUBLIC_ACTIONS.some((a) => a.href === '/registration-centre')).toBe(true);
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain('<a href="/registration-centre" class="btn btn-primary">Register</a>');
  });

  it('is never the way to one particular programme, competition or service: those links go straight there', () => {
    // The general places that may send people to the centre: the menu and header, the homepage, and
    // the providers' page's "another kind of provider" line. Anything else links straight to its form.
    const GENERAL = new Set([join('src', 'lib', 'surface.ts'), join('src', 'pages', 'index.astro'), join('src', 'pages', 'partners', 'apply.astro')]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.(astro|ts|tsx|js|mjs|md)$/.test(entry.name)) continue;
        const text = readFileSync(full, 'utf8');
        if (/\/registration-centre\?(go|t|c|q)=/.test(text)) offenders.push(`${full}: a preset link`);
        else if (/href(=|:\s*)["'`]\/registration-centre/.test(text) && !GENERAL.has(full)) offenders.push(`${full}: a link`);
      }
    };
    walk('src');
    expect(offenders).toEqual([]);
  });
});
