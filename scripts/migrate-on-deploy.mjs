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
//   · MMAKF_SKIP_MIGRATIONS=1 in the build environment skips it, for an
//     emergency redeploy of old code.
import { spawnSync } from 'node:child_process';

const tag = '[migrate-on-deploy]';
const env = process.env.VERCEL_ENV;

if (env !== 'production') {
  console.log(`${tag} skipped: not a production build (VERCEL_ENV=${env ?? 'unset'}).`);
  process.exit(0);
}
if (process.env.MMAKF_SKIP_MIGRATIONS === '1') {
  console.log(`${tag} skipped: MMAKF_SKIP_MIGRATIONS=1.`);
  process.exit(0);
}
if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  console.error(`${tag} production build without DATABASE_URL: refusing to deploy code onto a database it cannot check.`);
  process.exit(1);
}

console.log(`${tag} applying pending migrations to the production database.`);
const run = spawnSync(process.execPath, ['scripts/migrate.mjs'], { stdio: 'inherit', env: process.env });
if (run.status !== 0) {
  console.error(`${tag} migrations failed (exit ${run.status ?? 'signal'}). The deploy is stopped; the live version is unchanged.`);
  process.exit(run.status || 1);
}
console.log(`${tag} database up to date.`);
