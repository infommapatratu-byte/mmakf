// After signing in, the site knows who you are and shows every area your
// account reaches — in the masthead, in the operations bar and on /my.
//
// THE COMPLAINT. "Even signed in there is no change in the header", and no
// section linked to any other according to access: a member who was also an
// officer, staff, an institution contact or a seller had to know each area's
// address. One function (accountAreas) now feeds all three places.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { accountAreas, initialsOf, shortNameOf, type ViewerFacts } from '../src/lib/account-areas';
import { hasSessionCookie } from '../src/lib/session-cookie';
import { describeViewer } from '../src/lib/viewer';
import { legacyAdminPrincipal } from '../src/lib/rbac';

const base: ViewerFacts = {
  attributable: true, hasPerson: true, employee: false, institution: false,
  sellerStatus: null, adminModules: 0, adminHome: null,
};
const hrefs = (f: ViewerFacts) => accountAreas(f).flatMap((g) => g.links.map((l) => l.href));

describe('what an account is offered', () => {
  it('a plain member sees their own areas and no work areas', () => {
    const groups = accountAreas(base);
    expect(groups.map((g) => g.id)).toEqual(['yours']);
    expect(hrefs(base)).toEqual(expect.arrayContaining(['/my', '/my/courses', '/my/passport', '/my/orders', '/portal/applications', '/my/security']));
  });

  it('an account with no member record is sent to finish it, and offered nothing that needs one', () => {
    const f = { ...base, hasPerson: false };
    expect(accountAreas(f)[0].links[0]).toMatchObject({ href: '/my', label: 'Finish your member record' });
    expect(hrefs(f)).not.toContain('/my/courses');
  });

  it('an officer who is also staff and a seller sees every area, operations landing on their first module', () => {
    const f = { ...base, adminModules: 12, adminHome: '/admin/command', employee: true, sellerStatus: 'approved', institution: true };
    const work = accountAreas(f).find((g) => g.id === 'work')!;
    expect(work.links.map((l) => l.href)).toEqual(['/admin/command', '/employee', '/learn/portal', '/portal/seller']);
    expect(work.links[0].what).toMatch(/12 modules/);
  });

  it('a seller who has only applied is shown their application, not the shop', () => {
    expect(hrefs({ ...base, sellerStatus: 'applied' })).toContain('/portal/listings');
    expect(hrefs({ ...base, sellerStatus: 'applied' })).not.toContain('/portal/seller');
  });

  it('a shared office credential reaches operations and nothing "of its own"', () => {
    const f = { ...base, attributable: false, hasPerson: false, employee: true, adminModules: 30, adminHome: '/admin/command' };
    const groups = accountAreas(f);
    expect(groups.map((g) => g.id)).toEqual(['work']);
    expect(hrefs(f)).toEqual(['/admin/command']);
  });

  it('names and initials', () => {
    expect(initialsOf('Siddharth Prasad')).toBe('SP');
    expect(initialsOf('SP')).toBe('S');
    expect(initialsOf('asha.devi@example.com')).toBe('AD');
    expect(shortNameOf('Siddharth Prasad')).toBe('Siddharth');
    expect(shortNameOf(null)).toBe('Account');
  });

  it('only a request carrying a session cookie is resolved at all', () => {
    expect(hasSessionCookie('mmakf_user=abc.def')).toBe(true);
    expect(hasSessionCookie('theme=dark; mmakf_admin=x.y')).toBe(true);
    expect(hasSessionCookie('mmakf_user=')).toBe(false);
    expect(hasSessionCookie('not_mmakf_user=abc')).toBe(false);
    expect(hasSessionCookie(null)).toBe(false);
  });
});

describe('the facts, read from a real schema', () => {
  let db: any;
  let userId: number;

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    const [p] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-000050', fullName: 'Siddharth Prasad', status: 'active' }).returning();
    const [u] = await db.insert(s.users).values({ email: 'sp@example.com', personId: p.id }).returning();
    userId = u.id;
    await db.insert(w.employments).values({ personId: p.id, employeeNo: 'EMP-1', employmentType: 'permanent', status: 'active', startedOn: '2026-01-01' });
    await db.insert(s.sellers).values({ ref: 'MMAKF-SEL-2026-000001', userId: u.id, tradingName: 'Dojo Supplies', status: 'approved' });
  }, 120_000);

  it('a linked member who is staff and an approved seller', async () => {
    const v = await describeViewer({ principal: { userId, label: 'sp@example.com', bindings: [] }, via: 'user', shared: false, userId }, db);
    expect(v.name).toBe('Siddharth Prasad');
    expect(v.subtitle).toBe('MMAKF-MEM-2026-000050');
    expect(v.facts).toMatchObject({ attributable: true, hasPerson: true, employee: true, institution: false, sellerStatus: 'approved', adminModules: 0 });
    const work = v.areas.find((g) => g.id === 'work')!;
    expect(work.links.map((l) => l.href)).toEqual(['/employee', '/portal/seller']);
  });

  it('an ended employment is no longer offered', async () => {
    await db.update(w.employments).set({ status: 'ended', endedOn: '2026-10-31' });
    const v = await describeViewer({ principal: { userId, label: 'sp@example.com', bindings: [] }, via: 'user', shared: false, userId }, db);
    expect(v.facts.employee).toBe(false);
  });

  it('a national officer is offered operations, landing on a module they can open', async () => {
    const v = await describeViewer({ principal: legacyAdminPrincipal(), via: 'shared-admin-password', shared: true, userId: null }, db);
    expect(v.name).toBe('Federation office');
    expect(v.facts.adminModules).toBeGreaterThan(5);
    expect(v.facts.adminHome).toMatch(/^\/admin\//);
    expect(v.areas.map((g) => g.id)).toEqual(['work']);
  });
});

describe('wired into the pages', () => {
  it('the masthead resolves the viewer and swaps Sign in / Register for the account menu', () => {
    const src = readFileSync('src/layouts/Base.astro', 'utf8');
    expect(src).toContain('viewer = await viewerFor(Astro)');
    expect(src).toContain('data-nav-account');
    expect(src).toMatch(/surface !== 'admin' && !viewer &&/);
    expect(src).toContain("import '@/scripts/signout'");
  });

  it('the operations frame shares the same viewer, shows one header, and lists the areas', () => {
    const shell = readFileSync('src/components/AdminShell.astro', 'utf8');
    expect(shell).toContain('await viewerFor(Astro)');
    expect(shell).toContain('showNav={!identity}');
    expect(shell).toContain('areas={viewer?.areas ?? []}');
    const bar = readFileSync('src/components/OperationsBar.astro', 'utf8');
    expect(bar).toContain('areas.map((g)');
  });

  it('/my shows everything the account reaches', () => {
    const my = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(my).toContain('await viewerFor(Astro)');
    expect((my.match(/<AccountAreas /g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('a page rendered for a signed-in person is never cached for others', () => {
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain("res.headers.set('Cache-Control', 'private, no-store')");
  });

  it('every area offered is a page that exists', () => {
    const all = accountAreas({ ...base, adminModules: 1, adminHome: '/admin/command', employee: true, institution: true, sellerStatus: 'approved' })
      .concat(accountAreas({ ...base, hasPerson: false, sellerStatus: 'applied' }))
      .flatMap((g) => g.links.map((l) => l.href));
    for (const href of new Set(all)) {
      const page = href === '/my' || href === '/employee' || href === '/portal/seller'
        ? `src/pages${href}/index.astro`
        : `src/pages${href}.astro`;
      expect(() => readFileSync(page), `${href} → ${page}`).not.toThrow();
    }
  });
});
