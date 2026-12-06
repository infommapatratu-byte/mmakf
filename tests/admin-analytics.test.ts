// /admin/analytics (owner, 7 December 2026: "there is no analytics"): every
// count it shows reads a table and column that exist, the menu offers it, and
// the admin front door sends an administrator who must set up two-step
// sign-in to the set-up page instead of showing the sign-in form again.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await pg.exec(st.trim());
  }
}, 180_000);

describe('the analytics page', () => {
  it('counts only tables and columns that exist', async () => {
    const page = readFileSync('src/pages/admin/analytics.astro', 'utf8');
    const lines = [...page.matchAll(/\{ label: '[^']+', table: '([a-z_]+)'(?:, column: '([a-z_]+)')?/g)].map((m) => [m[1], m[2] ?? 'created_at']);
    expect(lines.length).toBeGreaterThanOrEqual(12);
    for (const [table, column] of lines) {
      await expect(pg.query(`SELECT count(*) FROM ${table} WHERE ${column} > now() - interval '30 days'`), `${table}.${column}`).resolves.toBeTruthy();
    }
  });

  it('is in the admin menu with Activity and Security, and links to Vercel Analytics', () => {
    const surface = readFileSync('src/lib/surface.ts', 'utf8');
    for (const href of ['/admin/analytics', '/admin/activity', '/admin/security']) expect(surface).toContain(`href: '${href}'`);
    expect(readFileSync('src/pages/admin/analytics.astro', 'utf8')).toContain('https://vercel.com/edurankai/mmakf/analytics');
  });

  it('the admin front door sends an administrator who must set up two-step sign-in to the set-up page', () => {
    const page = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(page).toContain("if (!authed && identity?.principal?.mfaSetupRequired) return Astro.redirect('/my/security?from=admin', 303);");
  });
});
