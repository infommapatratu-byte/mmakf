# Implementation progress — master corrective brief

Owner's briefs of 23 December 2026: the master corrective implementation (MMAKF and Karate India Network) and the recruitment and hiring rebuild. This file is the running log, so the work can be picked up from it.

- Live issues: docs/defect-register.md.
- What is left: docs/remaining-work.md.
- What is deployed: docs/production-verification.md.

## Phase 0 — audit (done)

| Document | What it holds |
|---|---|
| docs/full-platform-audit.md | Method, the platform in numbers, findings |
| docs/route-inventory.csv | All 411 routes, written by `node scripts/inventory.ts` |
| docs/role-permission-matrix.md | All 37 roles and their actions, written by the same script |
| docs/user-journey-matrix.csv | Every "Create an account" entry point and where it lands |
| docs/defect-register.md | The 15 live issues: cause, change, tests |
| docs/authentication-workflows.md | Sign-in, two-step, sessions, recovery; what was withdrawn |
| docs/payment-workflows.md | The payment flows and their gaps against section 08 |
| docs/production-verification.md | What is live, and the checks after a deploy |
| docs/remaining-work.md | Everything still to do, and what needs the owner |

Run `node scripts/inventory.ts` again after adding a page, an endpoint or a role.

## Phase 1 — registration context, courses, admission, basket (in progress)

### Done, 23 December 2026 (not deployed)

- **Registration keeps its purpose** (issues 1, 2, 5, 6, 7). `src/lib/registration-intent.ts` reads why the person is here from `next`:
  - one course (a fee's address, `/fees#<fee>`, or a course page's `?enrol=<code>`);
  - an extra class;
  - a competition;
  - a team;
  - a role application;
  - a basket;
  - a payment;
  - anywhere else.

  `/register` asks only what that purpose needs. A chosen course is shown as a summary with "Change programme" folded away; a competition asks "The athlete" and no course. After the account is made, the person is signed in and sent on to where they were going. Entry links that dropped `next` now carry it: compete, courses, NKL, specialists, join (with the role).
- **Checkout** (issue 3): delivery, customs and the "Deliver to" country show only for a physical product.
- **Fees** (issue 4): extra-class rows ask a signed-out visitor to sign in. Every fee was audited against the admission rule:
  - 87 fees;
  - 17 say "no admission", and none carries it.
- **Recovery** (issue 12):
  - removed: date of birth, registration code, recovery questions, emailed plain-text passwords (each old endpoint answers 410);
  - added: a "password changed" email after every reset; an immediate office alert for a privileged reset; no WhatsApp code for privileged accounts;
  - `next` carried through the reset email.
- **Language** (issue 15, part): join, portal sign-in and register, portal sections, seller sign-in, `/my/family`.

### Checks

- `tests/registration-intent.test.ts`, 15 tests.
- `tests/sign-in-and-recovery.test.ts`, rewritten for the withdrawal, with new tests for the notice, the alert and `next`.
- `tests/form-hidden-required.test.ts`, updated.
- Full suite: 6,607 tests, all passed. Typecheck and build clean.
- Browser checks on a local preview (throwaway database, no secrets, manual UPI only so the checkout renders; no order placed):
  - registration and recovery: 28 of 28;
  - NKL campaign: 94 of 94.

### Done, 24 December 2026 (not deployed)

- **Payment wording** (brief section 08). Every page that opens a payment window now says "Your payment is being verified. Please do not pay again.", with the order number as the reference:
  - when the window reports a payment;
  - when it closes, for anyone who paid in their bank or UPI app.

  The words are in `src/lib/payment-messages.ts`. The pages:
  - checkout and the shop checkout;
  - fees and `/my/courses`;
  - `/pay/<token>`;
  - events, competition entries and team entries;
  - affiliation, its renewal, and NKL sponsorship;
  - the enrol window.

  Checkout, events and entries link to the order's status page. That page says "Shop" only for a shop order. Coming back by the gateway's cancel address shows the same words, brought into view, with a status link.

- **No replacement payment while the first is unresolved** (brief section 08: "Never create a replacement payment while the original payment outcome is ambiguous."). `src/db/payment-guard.ts` runs before every new gateway order. It finds the earlier attempts at the same purchase and asks Razorpay about each (`GET /v1/orders/:id/payments`). Money taken or held, a payment begun in the last half hour, or a gateway that cannot be asked: the new payment is refused with the words and the earlier reference. Failed or no payments: it goes ahead. Details in docs/payment-workflows.md, gap 1.

- **Registration Centre** (issue 8, brief section 04: "Replace the enormous dropdown with six clear entry points."). `/registration-centre` now has:
  - a search box: results as you type, and `?q=` without JavaScript;
  - the six entry points of the brief, each folding open on its own choices, one at a time;
  - "Already started?":
    - sign in or resume a registration;
    - continue an application;
    - pay an outstanding fee or invoice;
    - recover your account;
    - contact support.

  Every choice opens its form with the choice already made (`?role=`, `?level=`, `?kind=`, `?audience=`), so nobody is asked twice. Dan preparation and instructor development open their programme pages.

  The forty choices of the old drop-down keep their keys:
  - `?go=` and `?t=` links go straight to their form;
  - the five old group keys open the nearest entry point.

  New choices: the National Karate League (under Compete), community organisations, and affiliation for a school, college or company, each on its own form. The choices are in `src/data/registration-centre.ts`.

  The search:
  - understands plurals ("schools"), accents ("sénsei") and possessives ("dojo's");
  - ignores filler words ("I want to join as a…");
  - finds the ways back ("forgot password", "invoice", "sign in");
  - lists exact names first;
  - shows the best twelve, and says how many more there are.

  Screen readers hear the number of results once typing stops.

  An independent review, three ways and each finding checked by a second reader, confirmed 28 findings. All are fixed. They included:
  - search gaps;
  - two wrong links;
  - styles that did not reach the search results;
  - a page that jumped when an entry point was opened;
  - number badges too faint to read.

  The content now starts where the heading starts on a desktop.
- **Found on the way**:
  - `/partners/apply?kind=constructor`, and the event desk's room types, travel needs, check-in zones and accreditation categories, took `constructor` for a real choice. The checks used `in`, which also finds what every object has. They now check the list's own keys (`src/db/event-ops.ts`).
  - `/sponsorship` led to a page saying "This edition offers no sponsorship at the moment" whenever the newest edition had no package published. It now goes to the office instead, and that page links to the office too.

#### Checks

- `tests/registration-centre.test.ts`, rewritten for the six entry points, the search and the ways back. Every link is checked against the site's routes and against the form it opens.
- `tests/event-ops.test.ts`: `constructor`, `toString`, `__proto__` and `hasOwnProperty` are refused as a kind, room type, travel need or zone.
- `tests/sponsorship-pages.test.ts`: `/sponsorship` goes to the office when the newest edition offers no package.
- `tests/payment-guard.test.ts`, 21 tests. These include a fee paid again through `startFeePayment()` against a stand-in for Razorpay's API: refused while Razorpay reports the first payment captured, and allowed once it reports it failed.
- `tests/payment-messages.test.ts`, 10 tests. Run against the pages before the change, the same checks find all 12 old success messages and all 12 old close messages.
- Full suite: 6,653 tests in 272 files, all passed.
- Typecheck and build clean.
- Browser checks on the local preview:
  - payments: 20 of 20. A donation order was placed by manual UPI on the throwaway database; nothing was charged;
  - Registration Centre: 40 of 40, on a desktop, a phone and with JavaScript off. The preview's league edition was given two sponsorship packages as test data, priced "on request", so `/sponsorship` could be checked the way it runs live.

### Done, 24 December 2026 (second batch, not deployed yet)

The owner's message of 24 December 2026: the KIN sign-in details, a reset link that never arrived, KIN mail from connect@karate.net.in, no reset link in the MMAKF account, and "messy designs, the underlines".

- **KIN sign-in details.** None are held here, and none will be written down: the owner's super-administrator account signs in at karate.net.in/sign-in with its own password, and a reset link restores it once mail works.
- **Why a reset email did not go** (`src/db/account-recovery.ts`): one log line per send, `recover.email`, with the site, link or code, and the outcome: `sent`, `no-usable-account`, `no-email-on-account`, `hourly-limit` or `mail-not-sent` with the mailbox's reason. Never the address or what was typed. Every failed direct email: `email.direct_failed` (`src/lib/notifications.ts`).
- **KIN's own sender**: `kinSmtpConfig()` from KIN_SMTP_USER, KIN_SMTP_PASS, KIN_EMAIL_FROM (and KIN_SMTP_HOST / KIN_SMTP_PORT when its server differs). Reset links, reset codes and "password changed" notices asked on karate.net.in go from it. Its refusals do not pause the federation mailbox; the federation mailbox carries the email instead, and the refusal is logged. `/admin/communications` shows KIN's mailbox and "Check the mailbox" checks it too.
- **Password and security** (`src/components/PasswordChange.astro`, `src/lib/session-page.ts`): change the password with the current one, or "Email me a reset link". A plain form that works without JavaScript, limited like sign-in (5 a minute), and this device stays signed in while every other is signed out. On `/my/security` and karate.net.in `/security`; linked from `/my` and the account menu.
- **Links** (`src/styles/a11y.css`, `src/styles/kin.css`): sentences keep a fine underline; `.chip-links` / `.k-chips` for lists; `.link-cta` for "Apply and pay →"; karate.net.in headings and menus plain until pointed at. `/my`'s buttons became three lists.
- **Priority 0, the 60-second test**: see docs/defect-register.md, "Reported 24 December 2026". The causes were in the test set-up, not the site: test isolation (one database connection shared with the page), the test database's protocol handling (a second ReadyForQuery after an error), and the dev server's first compile, which outlasted the single 90 s warm-up under load and landed in the first test. The first two were fixed at the cause, and the page's request now takes milliseconds; for the third, the warm-up now waits for that compile (at most 4 minutes, inside a 9-minute start-up deadline) instead of passing it to the first test. No test was skipped and no test's own time limit was raised.
- **Vercel**: the stale repository was disconnected; the CI deploy job became a check that both domains run the pushed commit (docs/production-verification.md, "Deployment path").

Tests added: `tests/kin-mailbox.test.ts` (two loopback mail servers), `tests/pg-testserver.test.ts`, `tests/link-styles.test.ts`, and in `tests/sign-in-and-recovery.test.ts` the reset log and the password form, including its limit.

### Next, in order

1. **Karate India Network** direct purchase and customer accounts (issues 9–11).
2. **NKL visibility on both sites** (issue 13): athlete and team registration, sponsorship, coach accreditation and the championship, on the first screen.
3. **The recruitment rebuild brief**, starting with the evaluation fix and the résumé.

## Working notes

- Never run `astro dev` with `.env.local`: it holds production tokens. The preview used for browser checks runs the built server against a throwaway local database, with every secret unset.
- A deploy needs the owner's explicit word, every time.
- The repository is public. Before every push, scan the history for secrets. Never commit private institutional pricing.
- Many files use CRLF line endings. Edit them with a tool that keeps them.
