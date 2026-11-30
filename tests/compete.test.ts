// Online competition registration (/compete), the way clubs know it from
// Sportdata: the owner, 22 November 2026, "no competition is listed and all
// registration things like sportsdata". The pages are thin: every step is the
// competition register's own, tested in tests/nkl-foundations.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const list = readFileSync('src/pages/compete/index.astro', 'utf8');
const team = readFileSync('src/pages/compete/[code].astro', 'utf8');

describe('online registration', () => {
  it('lists only what the register says is open or announced', () => {
    expect(list).toContain('entryOpenCatalogue(db())');
    expect(list).toContain('publicEvents(120)');
    expect(list).toContain('No competition is open for registration yet.');
  });

  it('a team is registered, filled, submitted and entered through the register\'s own steps', () => {
    for (const fn of ['createDelegation(', 'addDelegationMember(', 'removeDelegationMember(', 'acceptPolicy(', 'submitDelegation(', 'enterForDelegation(', 'delegationDashboard(']) {
      expect(team).toContain(fn);
    }
    // A cross-site POST is refused, the workspace is never indexed, and a
    // person may register only the clubs and states they manage.
    expect(team).toContain("new URL(origin).origin !== Astro.url.origin");
    expect(team).toMatch(/<Base [^>]*noindex>/);
    expect(team).toContain("can(principal, 'dojo:write'");
  });

  it('is reachable: the menu, the home page and the events page lead to it', () => {
    // Since 30 November 2026 "Online registration" is the athlete's one page
    // (/enter, tests/sponsors-and-entry.test.ts); the team desk is beside it.
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("{ href: '/compete', label: 'Team registration' }");
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain("{ href: '/enter', t: 'Online registration' }");
    expect(readFileSync('src/pages/events.astro', 'utf8')).toContain('href="/compete"');
  });
});
