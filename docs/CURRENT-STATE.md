# Repository state

Reviewed 4 December 2026. This is a reading of the checked-in source and
configuration, not a live production audit. It makes no claim about the current
deployment, database contents, credentials, payment providers, or domain setup.

## Application

- `package.json` targets Node 22 and uses Astro 7 with the Vercel adapter.
- `astro.config.mjs` configures server rendering and the Vercel deployment.
- `src/pages/` contains public pages and account, learning, shop, competition,
  and administration surfaces. `src/pages/api/` contains the server endpoints.
- `src/middleware.ts` and `src/lib/surface.ts` handle host and path routing.
- `src/db/` and `src/db/schema.ts` implement federation records with Drizzle;
  `drizzle/` contains their migrations. `DATABASE_URL` is the explicit database
  target. Database-backed features report when it is unavailable.
- `src/lib/storage.ts` stores editable editorial content in Redis when it is
  configured and uses seed data plus process memory during local development.
- Authentication supports named accounts and a legacy shared-password bootstrap
  path. Production requires configured signing credentials; no production
  credential can be inferred from this repository.
- `tests/` contains Vitest suites. They have not been run as part of this
  repository-state note.

## Visual system

The public site uses a warm paper background, federation crimson, antique gold,
condensed headings, and editorial serif accents. The shared token system lives
in `src/styles/global.css`; page-specific design remains beside its Astro page.
Body copy now uses `1rem` so it respects the visitor's browser font size, with a
16px default at the standard root size.

The design and accessibility documents under `docs/` are dated design records.
Use the source CSS and current page components as the final authority when a
record conflicts with the code.

## Local commands and operational boundary

- `npm run dev` starts Astro locally.
- `npm test` runs the Vitest suite.
- `npm run db:status` inspects pending migrations for the selected database.
- `npm run db:migrate` applies migrations to the selected database.
- `npm run build` runs the build lifecycle. `scripts/migrate-on-deploy.mjs`
  applies migrations only when `VERCEL_ENV=production` and refuses a production
  build unless `DATABASE_URL` or `POSTGRES_URL` is configured. The application
  database itself uses `DATABASE_URL` only.
- `scripts/deploy.ps1` deploys committed `HEAD` through Vercel and can submit the
  sitemap to IndexNow. It is an external production action.

Production health is checked from the deployed `/api/health` endpoint and the
provider dashboards. Neither a successful local build nor a source comment
proves that production data or credentials are current.

For this pass, `npm run build` completed under Node 22 with
`VERCEL_ENV=preview`; the migration hook reported that it skipped migrations,
and the generated Vercel function declares `nodejs22.x`. The Vitest suite and
browser interaction checks were not run.

## Dated records

Several long-form documents in `docs/` preserve earlier implementation and
incident snapshots. Their counts, branch names, framework versions, database
state, and remaining-work lists may no longer describe this checkout. In
particular, read `IMPLEMENTATION-STATUS.md`, `IMPLEMENTATION-QUEUE.md`,
`PROJECT-CONTEXT.md`, `RUNBOOK.md`, and `DEPLOYMENT.md` as historical material
unless a claim is rechecked against the current source or service.
