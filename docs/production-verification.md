# Production verification

What runs on www.mmakf.in and www.karate.net.in, and what to check after each deploy.

## Live now

- **Production commit: af1b0ad** ("Registration Centre: six entry points, a search, and five ways back").
  - Deployed 24 December 2026 at about 04:27 UTC with `scripts/deploy.ps1`: deployment `dpl_4zKZeE34vdFjtybsSPh8toudWD2P`.
  - Migrations 0145 and 0146 applied on the deploy. Both add or are idempotent; neither removes data.
  - Rollback target: the previous production deployment, `mmakf-39wqbhjcp-edurankai.vercel.app` (`scripts/rollback.ps1`).
- Verified on both domains: `/api/health` reports af1b0ad on www.mmakf.in and www.karate.net.in. On the live site, `/`, `/registration-centre`, `/account/recover`, and karate.net.in `/`, `/recover` and `/sign-in` answer 200. `?go=club` and `?t=hotel` go to their forms, and `/sponsorship` goes to the league's sponsorship page.
- That release includes everything in the 23 December list: the NKL 2027 campaign, registration that keeps its purpose (issues 1–7), safe password recovery (issue 12), the payment wording, and the Registration Centre (issue 8).

## Built and tested, not deployed yet (24 December 2026, second batch)

1. Karate India Network's email can go from its own mailbox, connect@karate.net.in, once its settings are added in Vercel (see "Owner actions" below). Until then it goes from the federation mailbox, as before.
2. Every reset email that does not go now leaves a line in the server log saying why: no such account, no email on the account, the hourly limit, or the mailbox refusing. The line never holds the address or what was typed. Every failed direct email is logged the same way.
3. `/my/security` is now "Password and security": change the password, or email yourself a reset link. Karate India Network's `/security` has the same. `/my` and the account menu link to it.
4. Links: inside sentences they stay underlined (WCAG 1.4.1), as a finer line. A list of links is chips: the programmes on karate.net.in `/fees`, the roles on `/courses`. "Apply and pay →" and similar are actions without the underline. On karate.net.in, headings and menus are no longer underlined.
5. `/my`: the seventeen buttons are three short lists.

**Checks run, local build:** see docs/implementation-progress.md, "Done, 24 December 2026 (second batch)".

## Deployment path (24 December 2026)

**What was wrong.** The Vercel project (team edurankai, project mmakf, `prj_KWKiRRmBIkf8J8viqVtusbeUVHRy`) was connected to the GitHub repository Sid0190guw/MMAKF. That repository holds two commits from May 2026 ("Initial: MMAKF site + admin", "Update README.md"). The site's code is in infommapatratu-byte/mmakf. A push to the old repository would have deployed seven-month-old code over production.

**Done.** The old repository was disconnected on 24 December 2026 (`vercel git disconnect`). The old repository itself was not touched or deleted. `vercel project inspect` now shows "Git Repository: Not connected", so nothing pushed anywhere deploys by itself. Production is deployed only with `scripts/deploy.ps1` until the step below is done.

**Rollback of that change**, if ever needed: `npx vercel git connect https://github.com/Sid0190guw/MMAKF.git --scope edurankai`. Do not: that repository is stale.

**Connecting the right repository needs the owner of the GitHub account infommapatratu-byte.** `vercel git connect https://github.com/infommapatratu-byte/mmakf.git` answered "Failed to connect … make sure … you have access to the repository": Vercel's GitHub app is not installed on that account. The steps:

1. Signed in to GitHub as infommapatratu-byte, install the Vercel app: github.com/apps/vercel → Install → the infommapatratu-byte account → "Only select repositories" → mmakf.
2. In Vercel, project mmakf → Settings → Git → connect infommapatratu-byte/mmakf, production branch `main`. (Or ask Claude to run `vercel git connect` once step 1 is done.)
3. Project mmakf → Settings → Deployment Checks → add the GitHub Actions checks `checks` and `security` from the CI/CD workflow. Vercel then builds each push to `main` at once, but puts it on www.mmakf.in and www.karate.net.in only after both checks pass. Deployment Checks hold back the promotion, not the build, so a build Vercel starts from a push never changes the database: with a migration pending it stops (`scripts/migrate-on-deploy.mjs`), and that release goes through `scripts/deploy.ps1`, which checks the migration first (`scripts/security/migration-check.mjs`). A redeploy from Vercel's dashboard behaves the same unless Vercel keeps the original deployment's build variables (not recorded); if it does, it rebuilds source deploy.ps1 already checked.
4. Optional, GitHub → infommapatratu-byte/mmakf → Settings → Branches: protect `main` from force-pushes and deletion.

**Then there is one automatic path:** a push to `main` → the CI/CD checks → Vercel promotes the build it made. A push that adds a database migration is the exception: its Vercel build stops before changing anything, the CI/CD job reports "not live", and `scripts/deploy.ps1` releases it. Any other branch or pull request gets a preview deployment, behind Vercel's sign-in. Previews get none of the production variables (all of them are set for Production only), and `scripts/migrate-on-deploy.mjs` runs only when `VERCEL_ENV` is `production`, so a preview can never touch the live database, payments or mail.

**The CI/CD workflow no longer deploys.** Its last job, "production runs this commit", deploys nothing. It waits up to 30 minutes for www.mmakf.in and www.karate.net.in to report the pushed commit at `/api/health`, and fails, in red, if they do not. Before, a deploy step skipped itself in green when the repository had no Vercel token. Now no Vercel token is needed in GitHub at all, and there is nothing to deploy twice. `scripts/deploy.ps1` stays the controlled fallback.

**Recorded configuration, without any secret.**

| | |
|---|---|
| Vercel team / project | edurankai / mmakf (`prj_KWKiRRmBIkf8J8viqVtusbeUVHRy`), created 6 November 2026 |
| Function region | `bom1` (vercel.json) |
| Domains | www.mmakf.in and www.karate.net.in, both on this project |
| Production variables (names only) | DATABASE_URL, DATABASE_CA_CERT, KV_REST_API_URL, KV_REST_API_TOKEN, BLOB_READ_WRITE_TOKEN, ADMIN_SESSION_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, PAYMENT_MODE, CRON_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, EMAIL_DAILY_QUOTA. All Production only |
| Not yet set | KIN_SMTP_USER, KIN_SMTP_PASS, KIN_EMAIL_FROM (Karate India Network's own mailbox) |
| GitHub | infommapatratu-byte/mmakf, public, `main`; no Actions secrets or variables |

## Owner actions

- **Karate India Network's mailbox.** In Vercel, project mmakf → Settings → Environment Variables → Production, add:
  - `KIN_EMAIL_FROM` = `Karate India Network <connect@karate.net.in>`;
  - `KIN_SMTP_USER` = `connect@karate.net.in`;
  - `KIN_SMTP_PASS` = that mailbox's password (type it in Vercel only, never in a chat or a file);
  - `KIN_SMTP_HOST` and `KIN_SMTP_PORT` only if connect@karate.net.in is not on the same mail server as admin@mmakf.in.
  Then redeploy, and press "Check the mailbox" on `/admin/communications`: it now checks both mailboxes.
- **The Vercel Git connection**: steps 1–3 above.

## After the next deploy, check on the live site

Use a private window. Make no real payment.

| # | Page | Expect |
|---|---|---|
| 1 | `/` | National Karate League 2027 first: dates, city and Register, above the fold on a phone |
| 2 | `/courses/programmes/course.shotokan.01-taste-the-discipline` → choose an option → Register with MMAKF | The account form shows Course 01 as a summary, not the course list |
| 3 | `/register?next=%2Fenter%2F<NKL code>` | No course question; "The athlete" |
| 4 | `/register?next=%2Fjoin%3Frole%3DCOACH%23apply` | No course question; "About you" |
| 5 | `/checkout` with only a course in the basket | No delivery, customs or shipping text; "Your details" |
| 6 | `/fees`, an extra-class row, signed out | "Sign in to pay", not "Register to pay" |
| 7 | `/account/recover` | Three ways only: email link, WhatsApp code, office. No date of birth, no questions, no emailed password |
| 8 | `/my` and `/admin` sign-in | "Forgotten your password?", and no date-of-birth form |
| 9 | `POST /api/auth/reset-password` (any body) | 410, naming "Email me a link" |
| 10 | Email link reset of a test account | Link arrives; after the reset, a "password was changed" email arrives |
| 11 | karate.net.in `/recover` | Email link in Karate India Network's own name |
| 12 | `/checkout?unpaid=MMAKF-ORD-2026-000001` | "Order MMAKF-ORD-2026-000001: the payment was not finished", with "Your payment is being verified. Please do not pay again.", in view without scrolling |
| 13 | Optional, with a test account (it leaves an unpaid order, which expires): `/fees`, Pay online, close the window without choosing a way to pay, then Pay online again | First "The payment window was closed. If you paid in your bank or UPI app, your payment is being verified. Please do not pay again. Reference: …"; then the window opens again, because no payment was started |
| 14 | `/registration-centre` on a phone | A search box, then six entry points (Learn Karate to Work With Us), each opening only its own choices, then "Already started?" with five links. Type "referee": the referee role appears at once |
| 15 | `/registration-centre?go=club` and `/registration-centre?t=hotel` | Straight to the club affiliation form, and to the hotel form |
| 16 | `/sponsorship` | The newest league edition's sponsorship page, with its packages |
| 17 | `/my/security`, signed in | "Password and security": the password form, and "Email me a reset link". `/my` lists "Password and security" under "Account and help" |
| 18 | karate.net.in `/security`, signed in | The same password form, with no MMAKF wording; the reset link goes to karate.net.in `/recover` |
| 19 | `/admin/communications` | Under "The mailbox", a line for Karate India Network's mailbox |
| 20 | karate.net.in `/fees`, `/courses` and `/fees` on mmakf.in | Programmes and roles as chips; "Apply and pay →" without an underline; links inside sentences still underlined |
| 21 | Vercel function log after a reset is asked for | One `recover.email` line with the outcome, and no address |
