#!/usr/bin/env node
// Writes two documents from the code itself, so they say what the code does:
//
//   docs/route-inventory.csv       every page and endpoint under src/pages
//   docs/role-permission-matrix.md every role and the actions it grants (src/lib/rbac.ts)
//
//   node scripts/inventory.ts
//
// Run it after adding a page, an endpoint or a role (master corrective brief,
// Phase 0, 23 December 2026). It reads files and writes the two documents; it
// touches no database and needs no secrets.
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const PAGES = join(ROOT, 'src', 'pages');
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(astro|ts)$/.test(f) && !f.startsWith('_')) files.push(p);
  }
};
walk(PAGES);

const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const rows = files.sort().map((p) => {
  const rel = p.slice(PAGES.length + 1).replace(/\\/g, '/');
  const src = readFileSync(p, 'utf8');
  let route = `/${rel.replace(/\.(astro|ts)$/, '')}`.replace(/\/index$/, '') || '/';
  if (route === '') route = '/';
  const kind = rel.endsWith('.ts') ? 'endpoint' : 'page';
  const methods = kind === 'endpoint'
    ? [...new Set([...src.matchAll(/export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE|ALL)\b/g)].map((m) => m[1]))].join(' ')
    : 'GET';
  const site = route === '/kin' || route.startsWith('/kin/') ? 'karate.net.in (served without /kin)'
    : route.startsWith('/admin') ? 'admin (mmakf.in/admin, admin.mmakf.in)'
    : route.startsWith('/api/') ? 'api (both hosts)'
    : route.startsWith('/employee') ? 'employee portal'
    : 'mmakf.in';
  const rendering = /export const prerender = true/.test(src) ? 'static' : 'server';
  const robots = /noindex/i.test(src) ? 'noindex' : '';
  return [route, rel, kind, methods, site, rendering, robots];
});
writeFileSync(join(ROOT, 'docs', 'route-inventory.csv'),
  ['route,file,kind,methods,site,rendering,robots', ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n');

const { ROLES, actionsForRole } = await import(pathToFileURL(join(ROOT, 'src', 'lib', 'rbac.ts')).href);
const lines = [
  '# Role and permission matrix',
  '',
  'Written by `node scripts/inventory.ts` from `src/lib/rbac.ts` (`ROLES`, `actionsForRole`), so it says what the code grants. Run the script again after changing a role.',
  '',
  'A role is held through a binding with a scope (national, state unit, club, event). One person can hold several roles. A role that needs two-step sign-in grants nothing until it is set up (src/db/mfa-accounts.ts).',
  '',
  '| Role | Actions | Count |',
  '|---|---|---|',
];
for (const role of ROLES as string[]) {
  const acts = (actionsForRole(role) as string[]).slice().sort();
  lines.push(`| \`${role}\` | ${acts.map((a) => `\`${a}\``).join(', ') || '—'} | ${acts.length} |`);
}
writeFileSync(join(ROOT, 'docs', 'role-permission-matrix.md'), lines.join('\n') + '\n');
console.log(`${rows.length} routes, ${(ROLES as string[]).length} roles`);
