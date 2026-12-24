# DEPLOYMENT

> **Historical deployment notes.** Environment names, provider setup, framework
> versions, branch state, and production status below have not been reconciled
> with the current deployment. Verify them against `package.json`,
> `astro.config.mjs`, `scripts/deploy.ps1`, and the Vercel project before using
> these instructions. The source-level snapshot is in
> [CURRENT-STATE.md](CURRENT-STATE.md).

How MMAKF is deployed, every environment variable it reads, and the exact sequence for taking the
federation system live.

---

## 1. Where it runs

| | |
|---|---|
| Host | Vercel, `mmakf` project |
| Framework | Astro 5, `output: 'server'` (SSR) |
| Adapter | `@astrojs/vercel` v8 |
| Runtime | **Node 22** |
| Repository | `github.com/infommapatratu-byte/mmakf` |
| Production branch | `main` — every push deploys |
| Current work | `wave-2b-federation` — pushes create preview deployments only |

> **Node 22 is not optional.** Adapter v7 emitted a Node 18 runtime that Vercel discontinued, and
> **every deployment failed in 11–16 seconds** with an error that did not name the cause. The fix was
> Astro 4→5 and adapter 7→8; only the import path changed. If deployments start failing fast and
> silently again, check the runtime first.

---

## 2. Environment variables

### Required in production today

| Variable | Purpose | If missing |
|---|---|---|
| `ADMIN_PASSWORD` | Shared office password | **Production refuses all logins.** Deliberate — the dev default `mmakf2025` must never be live |
| `ADMIN_SESSION_SECRET` | Signs session cookies | Same |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Upstash Redis (CMS + rate limiting) | Content falls back to seed; rate limiting stops silently |

### Required to activate the federation system

| Variable | Purpose | If missing |
|---|---|---|
| `DATABASE_URL` | Postgres | **All 87 tables are inert.** `/api/health` reports `database: "not_configured"`. This is the single highest-value variable in the project |

### Payments — until set, the shop takes UPI and says so

| Variable | Purpose |
|---|---|
| `RAZORPAY_KEY_ID` | Public; safe in the browser |
| `RAZORPAY_KEY_SECRET` | **Secret.** Signs API calls |
| `RAZORPAY_WEBHOOK_SECRET` | **Secret, and a DIFFERENT value.** Using the API secret to verify webhooks silently rejects every callback — a common integration bug |
| `MMAKF_UPI_ID` | Manual-UPI fallback |
| `PAYMENT_PROVIDER` | Pins a provider; otherwise the first configured one wins |

### Email

| Variable | Purpose |
|---|---|
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | The federation mailbox (admin@mmakf.in). Receipts, reset links and notices |
| `EMAIL_DAILY_QUOTA` | Stops short of the mail provider's daily limit; formal mail keeps a reserve |
| `KIN_SMTP_USER` / `KIN_SMTP_PASS` / `KIN_EMAIL_FROM` | Karate India Network's own mailbox (connect@karate.net.in). Its reset links and notices go from it. Unset: they go from the federation mailbox |
| `KIN_SMTP_HOST` / `KIN_SMTP_PORT` | Only when KIN's mailbox is on another server than the federation's |

### YouTube live classes

| Variable | Purpose |
|---|---|
| `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REDIRECT_URI` | OAuth |
| `MEDIA_TOKEN_KEY` | Encrypts refresh tokens. **Without it, storing a token is refused** rather than written in plaintext |

### Operational

| Variable | Purpose |
|---|---|
| `CRON_SECRET` | Authorises `/api/cron/reconcile`. **Unset means the job cannot run at all** — an unset variable must never mean "allow" |
| `LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error`. Default `info` |
| `DATABASE_SCHEMA` | Defaults to `public` |
| `ALLOW_SHARED_ADMIN_PASSWORD` | **Break-glass only.** Keeps the shared password working after real accounts exist |
| `UPLOAD_STORAGE_URL` / `MALWARE_SCAN_URL` | Uploads. Unset is reported honestly, never as "clean" |

**No secret is in the repository.** Verified — four working portal access codes were committed once
and have been removed.

---

## 3. Going live: the sequence

Ordered so each step is verifiable before the next depends on it.

### Step 1 — Provision Postgres

Any provider. **Supabase recommended**, Mumbai (`ap-south-1`). Nothing in the codebase names a
vendor; `DATABASE_URL` is the only input.

> **Never reintroduce Neon or Vercel Postgres.** The federation rejected it.

The federation has supplied a Supabase project, ref `srmlqtdntkizxwnkttvz`. **No database password
has been supplied with it**, so no command in this section has been run against that project. What
follows is DNS lookups and local reproductions, which are labelled as such; anything that needs the
credential is marked **verify at cutover** rather than stated as fact.

Supabase publishes **three** endpoints. Two are used; the third cannot be used here.

| Endpoint | Host and port | Used for |
|---|---|---|
| **Transaction pooler** | `aws-N-ap-south-1.pooler.supabase.com:6543` | The app — `DATABASE_URL` in Vercel. Serverless opens a connection per invocation, which a direct connection limit cannot absorb. `prepare: false` in `src/db/index.ts` exists for this pooler |
| **Session pooler** | the **same host**, port `5432` | Everything an operator runs from a workstation: `db:migrate`, `backup`, `user:create`. Session mode holds one backend for the life of the connection, so DDL and out-of-transaction statements behave as on a direct connection |
| **Direct** | `db.<project-ref>.supabase.co:5432` | **Not usable on this project — no A record.** See below |

> **The two pooler strings differ only in the port.** `6543` is the app, `5432` is the operator. That
> one digit is the mistake to expect. Copy both out of the project's **Connect** dialog rather than
> composing them: the pooler username is project-qualified (`postgres.<project-ref>`), a shape no
> other provider uses, and the host prefix is `aws-0` on some projects and `aws-1` on others.

**Why the direct connection is not an option here.** Measured on this workstation, 2026-08-12, DNS
only — nothing was connected to, because no password exists:

```
$ nslookup db.srmlqtdntkizxwnkttvz.supabase.co
Address:  2406:da1a:314:7102:cb52:44a4:70e5:bc13     # AAAA. `-type=A` returns no address at all

$ nslookup aws-0-ap-south-1.pooler.supabase.com
Addresses:  3.111.105.85, 65.0.195.55                # IPv4, reachable
```

Supabase publishes AAAA only for `db.<ref>.supabase.co` **by design**, unless the paid **IPv4
add-on** is enabled. Buying that add-on restores the direct host and is a legitimate route — a choice
to make deliberately, not something to discover at 9pm. Until it is bought, an IPv4-only workstation
and a Vercel function both fail to reach that host, before authentication and before any statement
runs: `getaddrinfo ENOTFOUND` where the machine has no IPv6 at all, `ENETUNREACH` where it has an
address but no route. Reproduced here with `net.connect` to an unreachable IPv6 address: the OS
rejected it immediately, so the runner's `connect_timeout: 15` (`scripts/migrate.mjs:46`) never
engages — an instant failure is the normal shape of this fault, not a sign of a different one.

> **Do not paste the IPv6 address in as a workaround.** postgres.js 3.4.9 mis-parses a bracketed
> literal: `postgresql://u:p@[2001:db8::1]:5432/postgres` parses to host `[2001` with port `NaN`, and
> the process dies at connect with `RangeError [ERR_SOCKET_BAD_PORT]: Port should be >= 0 and <
> 65536. Received type number (NaN)`. Reproduced locally; `tests/deployment-runbook.test.ts` pins the
> parse so this warning cannot quietly go stale. Use the session pooler instead.

### Step 2 — Migrate, from a workstation, using the SESSION pooler string

Run from the **repository root**: `scripts/migrate.mjs:81` reads `drizzle/` relative to the working
directory, so from anywhere else the runner reports no migrations rather than a bad path.

```bash
DATABASE_URL="postgresql://postgres.<project-ref>:<password>@aws-N-ap-south-1.pooler.supabase.com:5432/postgres" npm run db:status    # what would run
DATABASE_URL="postgresql://postgres.<project-ref>:<password>@aws-N-ap-south-1.pooler.supabase.com:5432/postgres" npm run db:migrate   # applies, then lists tables
```

**Verify at cutover, with `db:status` first.** That Supabase serves *session* mode on port 5432 of
the pooler host is its documented architecture, not something measured for this project — nobody here
has held the password. `db:status` connects, prints the target and the pending list, and writes
nothing. It is a ten-second check that turns the assumption into a fact, run before the command that
matters rather than after it.

**If only the transaction pooler (`6543`) can be reached**, know exactly what is being traded. Every
migration file is applied inside one explicit transaction (`scripts/migrate.mjs:112`) with
`prepare: false` (`:45`), and a transaction pooler pins one backend for the length of a transaction —
so the migration bodies themselves are safe, and the runner's own comment says as much. What is not
safe is the two statements the runner executes **outside** any transaction, `CREATE SCHEMA IF NOT
EXISTS` and `SET search_path` (`:66-67`): transaction-mode pooling is free to hand the next
transaction a different backend, and that `SET` need not survive. At the default
`DATABASE_SCHEMA=public` losing it changes nothing — `public` is already on the default `search_path`
and the runner's verification query is hardcoded to `public` (`:135`). With **any other schema, do
not migrate over 6543**: the pin that keeps DDL out of the wrong schema is the thing being lost.

**Never reconstruct the schema by hand in a provider's dashboard.** The migration chain is the only
sanctioned path; a manually-created schema cannot be reasoned about afterwards.

### Step 3 — Back it up before it matters

```bash
npm run backup
npm run backup -- --verify backups/<file>
```

An untested backup is a file, not a backup.

`scripts/backup.mjs` opens the database with the same driver and the same pooler-safe options as the
application (`:40-41`), so it runs over whatever `DATABASE_URL` holds — the session string still in
the shell from step 2 needs no change.

### Step 4 — Set `DATABASE_URL` **and `DATABASE_CA_CERT`** in Vercel

The **transaction pooler** string (`6543`), and the provider's CA. Redeploy so functions pick both
up — a variable added after a deployment is not visible to it.

> **First, confirm which account you are in: `vercel whoami` must print the identity that owns the
> project.** A second Vercel login with no MMAKF project reports an empty environment that looks
> exactly like an unset variable, and `vercel projects ls` then shows the project missing rather than
> saying anything about permissions. This cost five rounds of "redeploy to pick up the variable"
> against a project that never had it.

**`DATABASE_CA_CERT` is not optional against Supabase, and omitting it fails in a way that reads
like a credentials problem.** The pooler serves `*.pooler.supabase.com` under `Supabase Intermediate
2021 CA` and `Supabase Root 2021 CA`, and that root is in no trust store Node ships. `src/db/index.ts`
requires a verified certificate, so without the CA the handshake dies with
`SELF_SIGNED_CERT_IN_CHAIN` *before authentication* and `/api/health` reports `"database": "error"`
with `DATABASE_URL` perfectly correct.

Take the PEM from **Settings → Database → Download certificate**. It is a public certificate, not a
secret. Do not "fix" this with `sslmode=require` or `rejectUnauthorized: false`: those encrypt and
authenticate nobody, which hands the whole register to anyone able to answer in the pooler's place.

> `scripts/migrate.mjs` reads `DATABASE_CA_CERT` too, and applies the same three TLS rules as the
> application. Export it alongside `DATABASE_URL` for steps 2, 3 and 6 — otherwise those commands
> fail closed as well. They used to connect in **plaintext**, which is how the whole schema was once
> shipped across the open internet without anybody noticing.

### Step 5 — Verify

```bash
curl https://www.mmakf.in/api/health     # database must read "ok"
```

`"not_configured"` means step 4 has not taken effect — or that the variable was set on a different
project. `"error"` means the URL is set but the connection fails: check `DATABASE_CA_CERT` first
(see above), then the pooler string and that the password is URL-encoded.

**`ENOTFOUND` or `ENETUNREACH` from any command in this section is a different fault**, and not a
credentials one: the host did not resolve, or there is no route to it, and the failure happens before
authentication is even attempted. Re-checking the password will find nothing. On a
`db.<project-ref>.supabase.co` target it means the direct, IPv6-only host — switch to the session
pooler on port `5432` of `aws-N-ap-south-1.pooler.supabase.com`.

### Step 6 — Create the first account

The same session string as step 2. (This one is plain DML and would also run over the app's `6543`
string; keeping every operator command on one string is what stops the port from being guessed.)

```bash
DATABASE_URL="postgresql://postgres.<project-ref>:<password>@aws-N-ap-south-1.pooler.supabase.com:5432/postgres" npm run user:create -- --email you@mmakf.in --role SUPER_ADMIN
```

The password is generated and shown **once**. The account is flagged must-change-on-first-use.

> The moment this succeeds, `sharedPasswordAllowed()` returns false and **the shared office password
> stops working**. That is the point: the federation must not end up with per-person accountability
> on paper while a shared password quietly remains a way around it. Have the new credential in hand
> before running this.

### Step 7 — Set `CRON_SECRET`

Without it the hourly reconciliation cannot run, and a captured payment that failed to fulfil stays
invisible.

---

## 4. Releasing

**One automatic path (24 December 2026; docs/production-verification.md, "Deployment path"):**

1. Push to `main` on infommapatratu-byte/mmakf. Any other branch or pull request gets a Vercel preview, with no production variables and no migrations.
2. GitHub Actions, workflow CI/CD: `checks` (typecheck, the whole test suite, a production build) and `security` (audit, secret scan, migration safety, SBOM).
3. Vercel builds the push and, through the project's Deployment Checks, puts it on www.mmakf.in and www.karate.net.in only once `checks` and `security` pass. The checks hold back the promotion, not the build: such a build never changes the database, and stops if a migration is pending (with `MMAKF_SKIP_MIGRATIONS=1` set as well). A release with a migration goes through `scripts/deploy.ps1`.
4. The workflow's last job, `production runs this commit`, waits for both domains to report the commit at `/api/health`, and fails if they do not. It deploys nothing.

Until the owner of infommapatratu-byte installs Vercel's GitHub app (steps in docs/production-verification.md), the project has no Git connection and step 3 is `.\scripts\deploy.ps1`, run once `checks` and `security` have passed. It stays the controlled fallback afterwards: it runs the secret scan and the migration check, uploads exactly the committed tree, and only its production build applies migrations. It then waits about a minute for www.mmakf.in to report the commit and prints a WARNING if it does not; it does not fail on that, and it does not look at www.karate.net.in, so check both.

**Verify against production, not against intent:** `curl https://www.mmakf.in/api/health` and `curl https://www.karate.net.in/api/health` report your commit; then smoke-test the routes the change touched.

**Never claim a production success without checking production.**

### Migrations in a release

A migration is applied by the production build that `scripts/deploy.ps1` starts (`scripts/migrate-on-deploy.mjs`), after deploy.ps1's migration check (`scripts/security/migration-check.mjs`); a build Vercel starts from a push never applies one (see "Migrations run themselves on a deploy.ps1 production deploy" below). Order matters:

- **Additive** (new table or nullable column): migrate first, then deploy.
- **Destructive** (drop or rename): deploy code that tolerates both shapes, migrate, then deploy the
  cleanup. Postgres DDL is transactional, so a failed migration rolls back cleanly — but a
  deploy/migrate ordering mistake does not.

Back up before every migration.

---

## 5. Rollback

**Code:** revert the commit and push. Vercel also allows promoting a previous deployment instantly —
faster during an incident.

**Schema:** migrations are forward-only. There is no automatic down-migration, deliberately: a
generated rollback that has never been tested is a liability during an outage. To reverse, write a
new forward migration that undoes the change, and restore from backup if data was lost.

**A migration edited after being applied is a hard error.** The runner checksums every file. Editing
applied history is how environments silently diverge.

---

## 6. Post-deploy verification

| Check | Command | Expected |
|---|---|---|
| Deployed commit | `curl …/api/health` | your SHA |
| Redis | same | `"redis": true` |
| Database | same | `"database": "ok"` |
| Routes | `curl -o /dev/null -w '%{http_code}' …` | 200 |
| Security headers | `curl -I …` | HSTS, X-Frame-Options, CSP |
| External links | `npm run links:check` | all healthy |

---

## 7. Traps that have actually cost time

| | |
|---|---|
| **`postcss.config.cjs` at the project root is load-bearing.** A stray `postcss.config.js` in `C:\Users\user\Downloads` breaks Vite for every project beneath it. Do not delete it |
| **`astro preview` crashes** with the Vercel adapter. Use `npx astro dev --port <n>` to render-check |
| **`https://mmakf.in` redirects to `http://` www** — a protocol downgrade. HSTS preload mitigates it; the redirect target still needs fixing in the Vercel dashboard |
| **A status code does not prove a link works.** `wkf.net` serves a superseded PDF as HTTP 200 with `image/png` and 1.6KB. `npm run links:check` verifies content type and size |
| **Local Node 25 vs Vercel Node 22** produces a build warning. Harmless — the deploy uses 22 |
| **Supabase's direct host is IPv6-only.** `db.<project-ref>.supabase.co` publishes AAAA and no A record, so a migration aimed at it fails `ENOTFOUND`/`ENETUNREACH` before one statement runs — from a workstation and from a Vercel function alike. Operator commands go through the **session** pooler, `aws-N-ap-south-1.pooler.supabase.com:5432`; the app uses the same host on `6543`. §3 step 1 has the measurements, and why pasting the IPv6 literal makes it worse |
| **The shared office password stops working the moment the first account exists**, and the console cannot name a replacement. It answers `403 The shared password has been retired` — true, and useless to an office that no longer remembers which address was created in §3 step 6. `npm run user:list` is the answer: read-only, prints every account with its roles and whatever is blocking it, and no credential. Production crossed this line at its own step 6 |

---

## 8. Not yet in place

| Gap | Consequence |
|---|---|
| **No staging environment** | Preview deployments share production Redis. A destructive CMS write from a preview would hit live content |
| **No Git connection on Vercel yet** | Production is deployed with `scripts/deploy.ps1` until the owner installs Vercel's GitHub app on infommapatratu-byte (docs/production-verification.md) |
| **No error tracking** | Failures reach the Vercel function log and nowhere else. `src/lib/observability.ts` emits structured JSON ready for an aggregator; none is configured |
| **No uptime monitoring** | `/api/health` is built to be polled and nothing polls it |
| **Backups are manual** | See `BACKUP-RESTORE.md` |

## Migrations run themselves on a deploy.ps1 production deploy (since 11 November 2026; gated 24 December 2026)

`npm run build` runs `scripts/migrate-on-deploy.mjs` first (the `prebuild`
script), using the project's own `DATABASE_URL`, which Vercel gives to builds
but never back to the CLI. Only the database host is printed. What it does:

- **Preview and local builds** (`VERCEL_ENV` is not `production`): nothing.
- **A production build started by `scripts/deploy.ps1`** (it passes `MMAKF_COMMIT`, after its own migration check, `scripts/security/migration-check.mjs`): applies any pending migrations with `scripts/migrate.mjs`. A failed migration fails the build, so the deploy stops and the live version keeps running.
- **Any other production build** (a push through Vercel's Git connection; a dashboard redeploy, unless Vercel keeps the original deployment's build variables, which is not recorded): reads the ledger with `scripts/migrate.mjs --fail-if-pending` and applies nothing. Nothing pending: the build goes on. A migration pending, or the ledger unreadable: the build stops, the live version keeps running, and the release goes through `scripts/deploy.ps1`.
- **`MMAKF_SKIP_MIGRATIONS=1`**: applies nothing, for an emergency deploy while the database cannot be reached. It still reads the ledger and stops the build if the commit needs a migration the database lacks, so a variable left set can never put new code on an old schema. Set it for that one deployment only, never as a project variable: `npx vercel deploy --prod --build-env MMAKF_SKIP_MIGRATIONS=1`.

So a release is one command: `.\scripts\deploy.ps1`. Running
`npm run db:migrate` by hand is no longer needed (it still works).
