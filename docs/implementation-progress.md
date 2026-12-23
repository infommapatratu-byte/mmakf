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

#### Checks

- `tests/payment-guard.test.ts`, 21 tests. These include a fee paid again through `startFeePayment()` against a stand-in for Razorpay's API: refused while Razorpay reports the first payment captured, and allowed once it reports it failed.
- `tests/payment-messages.test.ts`, 10 tests. Run against the pages before the change, the same checks find all 12 old success messages and all 12 old close messages.
- Full suite: 6,638 tests in 272 files, all passed. One old test pinned "has been submitted"; it now pins the new words. One live test (`tests/live-error-disclosure.test.ts`) hit its 60-second limit while all four parts of the suite ran at once; run again on its own, all 8 of that file passed in 72 seconds.
- Typecheck and build clean.
- Browser check on the local preview: 20 of 20. A donation order was placed by manual UPI on the throwaway database; nothing was charged.

### Next, in order

1. **Registration Centre** (issue 8): six guided entry points instead of the dropdown.
2. **Karate India Network** direct purchase and customer accounts (issues 9–11).
3. **NKL sponsorship visibility** (issue 13), then deploy the campaign when the owner says so.
4. **The recruitment rebuild brief**, starting with the evaluation fix and the résumé.

## Working notes

- Never run `astro dev` with `.env.local`: it holds production tokens. The preview used for browser checks runs the built server against a throwaway local database, with every secret unset.
- A deploy needs the owner's explicit word, every time.
- The repository is public. Before every push, scan the history for secrets. Never commit private institutional pricing.
- Many files use CRLF line endings. Edit them with a tool that keeps them.
