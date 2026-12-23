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

### Next, in order

1. **Payment wording**: "Your payment is being verified. Please do not pay again." with the reference number and a live status link wherever money may have left the account. Also stop a new attempt while one is unresolved (docs/payment-workflows.md, gap 1).
2. **Registration Centre** (issue 8): six guided entry points instead of the dropdown.
3. **Karate India Network** direct purchase and customer accounts (issues 9–11).
4. **NKL sponsorship visibility** (issue 13), then deploy the campaign when the owner says so.
5. **The recruitment rebuild brief**, starting with the evaluation fix and the résumé.

## Working notes

- Never run `astro dev` with `.env.local`: it holds production tokens. The preview used for browser checks runs the built server against a throwaway local database, with every secret unset.
- A deploy needs the owner's explicit word, every time.
- The repository is public. Before every push, scan the history for secrets. Never commit private institutional pricing.
- Many files use CRLF line endings. Edit them with a tool that keeps them.
