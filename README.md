# MMAKF digital platform

The official website and operating platform for the Modern Martial Arts
Karate-Do Federation of India. It includes public federation and training
surfaces, member and unit portals, competition and course workflows, the shop,
and staff administration.

## Stack

- Astro 7, server rendered on Vercel
- Node.js 22
- PostgreSQL for federation records (`DATABASE_URL`)
- Redis for editable public content and rate limits (optional locally)
- Drizzle ORM and SQL migrations in `drizzle/`

The app is split between public pages in `src/pages/`, server endpoints in
`src/pages/api/`, shared domain logic in `src/lib/` and `src/db/`, and the shared
visual system in `src/styles/`. `src/middleware.ts` routes requests to the
appropriate federation, learning, administration, and Karate India Network
surface.

## Local development

Use Node 22 (`nvm use` when nvm is installed). Copy `.env.example` to
`.env.local` and add only the local credentials you need. Do not put production
credentials in a local environment.

```powershell
npm ci
npm run dev
```

The public site starts at `http://localhost:4321`. Without a local Postgres
database, database-backed pages report that the register is not configured;
they do not invent records. Without Redis, editable editorial data falls back
to seed data and in-memory storage, which resets when the server restarts.

To use a local database, set `DATABASE_URL` to that database, set
`DATABASE_CA_CERT` only when its TLS certificate requires it, then inspect the
migration plan before applying it:

```powershell
npm run db:status
npm run db:migrate
```

Never point local development or preview environments at the production
database.

## Useful commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the local Astro server |
| `npm run build` | Build the Vercel deployment; production builds apply pending migrations |
| `npm test` | Run the Vitest suite |
| `npm run db:status` | Show pending database migrations |
| `npm run db:verify` | Verify migration state |
| `npm run backup` | Create a database backup for the configured database |
| `npm run links:check` | Check repository links |

## Configuration

`.env.example` lists common local variables without configured values. Production
credentials belong in the Vercel project environment.
Provider setup, migration, backup, and recovery details are documented in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and
[`docs/BACKUP-RESTORE.md`](docs/BACKUP-RESTORE.md); check the current source
before applying older operational notes.

## Project notes

- [`docs/CURRENT-STATE.md`](docs/CURRENT-STATE.md) describes the checked-in
  architecture and the limits of what can be inferred from source.
- [`docs/QA-AUDIT-2026-11-30.md`](docs/QA-AUDIT-2026-11-30.md) records the most
  recent broad public-site audit in this repository.
- `docs/` contains domain specifications and historical implementation notes.
  Production configuration and external records must be verified in their
  respective systems; repository documentation alone does not establish live
  state.

MMAKF · Patratu, Jharkhand, India
