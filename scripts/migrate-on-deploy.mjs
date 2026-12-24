#!/usr/bin/env node
// Apply pending database migrations during a PRODUCTION build on Vercel.
//
// WHY. Running `npm run db:migrate` by hand needs the production connection
// string, which Vercel never gives back once saved (it is a sensitive
// variable) and which nobody should have to paste into a terminal. Vercel does
// give it to its own builds. So a production deploy now brings the database up
// to date itself, before the new code goes live (owner's request, 11 November
// 2026: "you itself do").
//
// RULES.
//   · Only when VERCEL_ENV is "production". Preview deploys and local builds
//     skip it, so a test build can never change the live database.
//   · It runs scripts/migrate.mjs unchanged: files in order, each recorded,
//     stopping at the first failure. Only the host is printed, never the
//     password.
//   · A failure fails the build. The deploy then does not happen and the
//     current live version keeps running.
//   · MMAKF_SKIP_MIGRATIONS=1 in the build environment applies nothing, for an
//     emergency redeploy while the database cannot be reached. It still reads
//     which migrations are applied, and stops the build if this commit needs
//     one the database lacks (review, 24 December 2026): a variable left set
//     must never let new code go live against an old schema.
//   · Only a build scripts/deploy.ps1 started (it passes MMAKF_COMMIT) applies
//     migrations. Any other production build changes nothing in the database,
//     and stops if a migration is pending (below).
import { spawnSync } from 'node:child_process';

const tag = '[migrate-on-deploy]';
const env = process.env.VERCEL_ENV;

if (env !== 'production') {
  console.log(`${tag} skipped: not a production build (VERCEL_ENV=${env ?? 'unset'}).`);
  process.exit(0);
}
const pendingCheck = () => spawnSync(process.execPath, ['scripts/migrate.mjs', '--fail-if-pending'], { stdio: 'inherit', env: process.env });

if (process.env.MMAKF_SKIP_MIGRATIONS === '1') {
  const check = pendingCheck();
  if (check.status === 3) {
    console.error(`${tag} MMAKF_SKIP_MIGRATIONS=1, but this commit needs database migrations that are not applied. Nothing was applied and the build is stopped; the live version is unchanged. Remove MMAKF_SKIP_MIGRATIONS and deploy with scripts/deploy.ps1.`);
    process.exit(1);
  }
  console.log(check.status === 0
    ? `${tag} skipped: MMAKF_SKIP_MIGRATIONS=1, and no migration is pending.`
    : `${tag} skipped: MMAKF_SKIP_MIGRATIONS=1. Which migrations are applied could not be read (exit ${check.status ?? 'signal'}); deploying without that check, as the variable asks.`);
  process.exit(0);
}
if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  console.error(`${tag} production build without DATABASE_URL: refusing to deploy code onto a database it cannot check.`);
  process.exit(1);
}

// ONLY scripts/deploy.ps1 MIGRATES (review, 24 December 2026). deploy.ps1 runs
// the migration safety check (scripts/security/migration-check.mjs) and the
// release checks before it uploads, and passes MMAKF_COMMIT to this build. A
// build Vercel starts from a push through its Git connection has passed
// neither when it builds: Vercel's Deployment Checks hold back only its
// promotion to the domains, not this build, so a destructive migration would
// reach the live database before the checks refused it. Such a build leaves
// the database as it is: with nothing pending it goes on; with a migration
// pending it stops, the live version keeps running, and the release goes
// through scripts/deploy.ps1. (A redeploy from Vercel's dashboard takes this
// path unless Vercel keeps the original deployment's build variables; whether
// it does is not recorded. If it does, it rebuilds source deploy.ps1 already
// checked, whose migrations are applied.)
if (!process.env.MMAKF_COMMIT) {
  const check = pendingCheck();
  if (check.status === 0) {
    console.log(`${tag} not started by scripts/deploy.ps1, and no migration is pending: the database is left as it is.`);
    process.exit(0);
  }
  if (check.status === 3) {
    console.error(`${tag} this commit adds database migrations, and this build was not started by scripts/deploy.ps1, which checks them first. Nothing was applied and the build is stopped; the live version is unchanged. Deploy it with scripts/deploy.ps1.`);
    process.exit(1);
  }
  console.error(`${tag} could not read which migrations are applied (exit ${check.status ?? 'signal'}). The build is stopped; the live version is unchanged.`);
  process.exit(check.status || 1);
}

console.log(`${tag} applying pending migrations to the production database.`);
const run = spawnSync(process.execPath, ['scripts/migrate.mjs'], { stdio: 'inherit', env: process.env });
if (run.status !== 0) {
  console.error(`${tag} migrations failed (exit ${run.status ?? 'signal'}). The deploy is stopped; the live version is unchanged.`);
  process.exit(run.status || 1);
}
console.log(`${tag} database up to date.`);

// KIN Global Security's first director, named by the owner at deploy time:
//   .\scripts\deploy.ps1 -GsecFirstDirector <account email> -GsecFirstDirectorName "Full Name" [-GsecCreateAccount]
// The build is the one place that holds the production database, so the owner
// names the account without ever handling the connection string. The same
// script an operator would run does the work (scripts/gsec-bootstrap.ts), and
// it is refused once any director is in force, so a later deploy carrying the
// same setting changes nothing. It never stops the build: the code deployed is
// the same either way, and the outcome is written to the build log.
// GSEC_FIRST_DIRECTOR_CREATE=yes (-GsecCreateAccount) also makes the account
// when the address has none: with no password, chosen later by its holder.
const director = (process.env.GSEC_FIRST_DIRECTOR || '').trim();
if (director) {
  const name = (process.env.GSEC_FIRST_DIRECTOR_NAME || '').trim();
  const create = (process.env.GSEC_FIRST_DIRECTOR_CREATE || '').trim() === 'yes' ? ['--create-account'] : [];
  // Node runs the script with its types stripped; older Node 22 needs the flag.
  const node = process.features?.typescript ? [] : ['--experimental-strip-types'];
  console.log(`${tag} naming the first KIN Global Security director.`);
  const b = spawnSync(process.execPath, [...node, 'scripts/gsec-bootstrap.ts', '--email', director, '--name', name, '--operator', `deploy-${String(process.env.MMAKF_COMMIT).slice(0, 12)}`, ...create], { stdio: 'inherit', env: process.env });
  console.log(b.status === 0
    ? `${tag} first director named.`
    : `${tag} first director NOT named (the reason is above); the deploy goes on unchanged.`);
}
