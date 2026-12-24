#!/usr/bin/env node
// Migration safety check (security phase 4). Production applies pending
// migrations during the deploy build (scripts/migrate-on-deploy.mjs), so a
// destructive statement would run against live data the moment it ships.
// This refuses, before anything is uploaded:
//   · a migration that DROPs a table or column, TRUNCATEs, DELETEs or UPDATEs
//     without a WHERE, ALTERs a column's type, or RENAMEs a table or column,
//     unless the file says so in a line of its own:
//       -- migration-safety: destructive approved by <name> on <date>: <reason>
//   · an EDIT to a migration that already existed at the base commit
//     (migrate.mjs refuses those at deploy time anyway; this says so sooner).
//
//   node scripts/security/migration-check.mjs [--base <commit>]
//
// With no --base it asks www.mmakf.in/api/health which commit is live, and
// checks every migration added since. Comments are ignored.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; }
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();

let base = arg('base');
if (!base) {
  try {
    const r = await fetch('https://www.mmakf.in/api/health', { headers: { 'User-Agent': 'mmakf-migration-check' }, signal: AbortSignal.timeout(15000) });
    base = (await r.json()).version;
  } catch { /* falls through */ }
}
// A redeploy started from the Vercel dashboard carries no commit (health says
// "dev"); then the last commit scripts/deploy.ps1 deployed is the base.
if ((!base || !/^[0-9a-f]{7,40}$/i.test(base)) && !arg('base')) {
  try { base = readFileSync('.vercel/last-deployed-commit', 'utf8').trim(); console.log(`Migration check: the live site reports no commit; using the last deployed commit ${base}.`); } catch { /* none recorded */ }
}
if (!base || !/^[0-9a-f]{7,40}$/i.test(base)) {
  console.error('Migration check: no base commit (pass --base <commit>, or the live site must answer /api/health).');
  process.exit(2);
}
try { git('cat-file', '-e', `${base}^{commit}`); } catch {
  console.error(`Migration check: commit ${base} is not in this repository (fetch first).`);
  process.exit(2);
}

const changed = git('diff', '--name-status', `${base}..HEAD`, '--', 'drizzle')
  .split('\n').filter(Boolean).map((l) => l.split('\t')).filter(([, f]) => f && f.endsWith('.sql'));

const RULES = [
  { name: 'DROP TABLE', re: /\bdrop\s+table\b/i },
  { name: 'DROP COLUMN', re: /\bdrop\s+column\b/i },
  // A trigger that names TRUNCATE as its event guards against it (gsec_audit, 0147); it empties nothing.
  { name: 'TRUNCATE', re: /\btruncate\b/i, unless: /^\s*create\s+(or\s+replace\s+)?(constraint\s+)?trigger\b/i },
  { name: 'DELETE without WHERE', re: /\bdelete\s+from\s+[^;]*?(;|$)/i, unless: /\bwhere\b/i },
  { name: 'UPDATE without WHERE', re: /\bupdate\s+[^;]*?\bset\b[^;]*?(;|$)/i, unless: /\bwhere\b/i },
  { name: 'ALTER COLUMN TYPE', re: /\balter\s+column\s+\S+\s+(set\s+data\s+)?type\b/i },
  { name: 'RENAME', re: /\brename\s+(to|column)\b/i },
];
const APPROVAL = /^--\s*migration-safety:\s*destructive approved by .{2,} on \d{4}-\d{2}-\d{2}:.{10,}$/im;
const stripComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');

const problems = [];
for (const [status, file] of changed) {
  if (status !== 'A') { problems.push(`${file}: ${status === 'M' ? 'changed' : 'removed or renamed'} after it was released; write a new migration instead.`); continue; }
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');
  if (APPROVAL.test(text)) continue;
  for (const statement of stripComments(text).split(';')) {
    for (const r of RULES) {
      const m = statement.match(r.re);
      if (m && !(r.unless && r.unless.test(statement))) problems.push(`${file}: ${r.name}: ${statement.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
    }
  }
}

if (problems.length) {
  console.error(`Migration check: ${problems.length} problem(s) in migrations since ${base}. Nothing should be deployed until they are resolved.`);
  for (const p of problems) console.error(`  ${p}`);
  console.error('\nA destructive change needs a backup first and an explicit approval line in the file:');
  console.error('  -- migration-safety: destructive approved by <name> on <YYYY-MM-DD>: <reason>');
  process.exit(1);
}
console.log(`Migration check: ${changed.length} migration file(s) since ${base}, none destructive.`);
