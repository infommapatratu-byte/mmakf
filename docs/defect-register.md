# Defect register — master corrective brief

The fifteen live issues in the owner's master corrective brief (23 December 2026), and what was found and done about each. Status words:

- **Fixed**: changed in code, with a regression test. "Preview" means it was also checked in a browser against a local build.
- **Partly fixed**: the reported failure no longer happens, but part of what the brief asks for is still open (see docs/remaining-work.md).
- **Open**: not started.

Nothing below is live until it is deployed. Production runs commit 32b506d (see docs/production-verification.md).

| # | Issue | Status | Root cause | What changed | Tests |
|---|---|---|---|---|---|
| 1 | Course 01 (Taste the Discipline, ₹8,000) chosen, then the account form shows about 28 courses again | Fixed (preview) | `/register` always asked for a training course ("nothing is free", owner, 8 November 2026) and ignored the course the person had chosen. The course page's enrol window sends `?enrol=<code>`, which nothing read. | `src/lib/registration-intent.ts` reads the purpose from `next`: a fee's own address, `/fees#<fee>` or `?enrol=<code>` is that course. The form shows it as a summary with a folded "Change programme". After sign-in the person goes back to the page they chose it on. | `tests/registration-intent.test.ts`; preview `v-reg.mjs` |
| 2 | Basket → "Register in one form" asks for a course again | Partly fixed (preview) | Same as 1: the checkout's register link carried `next=/checkout`, but the form asked for a course anyway. | A basket purpose asks no course. After the account is made, the person is signed in and returned to `/checkout`, with the basket still held in the browser. Still open: a basket kept on the server, so it survives a change of device or an emailed link opened elsewhere. | as above |
| 3 | A basket with only a course shows shipping, customs and delivery | Fixed (preview) | The delivery note, the international notice and the "Deliver to" country were static on `/checkout`. | They carry `data-ship-only` and show only when the basket holds a physical product. The heading reads "Your details" for a course-only basket. | `tests/registration-intent.test.ts` (3 checks); preview |
| 4 | Fee rows that say "no admission" lead to a page showing the ₹500 admission | Fixed (display) | The charge was always right: admission is added only with a training or course fee that is not an extra class, once per self-registered student (`src/db/public-fees.ts`, `src/db/admission.ts`). The registration page showed a generic admission line for every arrival. | An extra-class row now asks a signed-out visitor to **sign in** (extra classes are for enrolled students), not to register. The registration page names admission only for a course. Audit: 87 fees in the register, 17 say "no admission" (all extra classes), and none of the 17 carries it. 30 course and training fees carry it for a new student. | `tests/registration-intent.test.ts`; existing admission tests |
| 5 | A new NKL athlete is sent to a form that requires a training course | Fixed (preview) | As 1. | `/enter/<code>` is a competition purpose: the athlete's details only. The form says "The athlete". After the account is made, the person is signed in and lands on the entry form. | unit + preview |
| 6 | Team registration loses the competition | Fixed | Links from `/compete` and `/compete/<code>` to `/register` dropped `next`. | They carry it. `/compete…` is a team purpose: no course is asked, and the person returns to the team desk. | unit |
| 7 | The coach application loses its role | Fixed (preview) | `/join` sent "Create an account" to a bare `/register`. | The link carries `/join?role=<ROLE>#apply`. A role purpose asks no course and says "About you". The same applies to specialists, partners, careers, teachers, accreditation, affiliation and officials. | unit + preview |
| 8 | The Registration Centre is one dropdown with about 40 choices | Open | — | — | — |
| 9 | Karate India Network shows enquiries but no direct course payment | Open | — | — | — |
| 10 | Five Belt Progression prices lead to one generic enquiry | Open | — | — | — |
| 11 | Karate India Network has no customer accounts | Open | — | — | — |
| 12 | Password recovery offers unsafe ways back in | Fixed (preview) | Self-service resets with a date of birth, with an institution's registration code, with two recovery questions, and by emailing a new password in plain text. The office text also claimed a temporary password would be sent on WhatsApp. | Withdrawn, and each old endpoint answers 410 with the way that works. What remains: the emailed link (24 hours, single use, hashed token), the WhatsApp code (not for privileged accounts), and the office. Every reset signs the account out everywhere and sends a "password changed" email. A privileged reset alerts the office at once. `next` travels through the email, so the person returns to what they were doing. An emailed temporary password from before the change no longer signs in. | `tests/sign-in-and-recovery.test.ts`, `tests/form-hidden-required.test.ts`; preview |
| 13 | NKL sponsorship is thousands of pixels down | Open (NKL campaign in progress) | — | The NKL flagship campaign puts the league first on the homepage and adds an NKL link on every page (docs/NKL-2027-CAMPAIGN.md). Sponsorship placement is not done yet. | `tests/nkl-campaign.test.ts` |
| 14 | Job applications: contradictory instructions, no résumé | Open | — | Planned with the recruitment rebuild brief. | — |
| 15 | Bureaucratic language ("An account grants nothing", "Technical restriction…") | Partly fixed | Wording written for the code's authors, not for applicants. | `/join`, the portal sign-in and register pages, the portal sections, the seller sign-in and `/my/family` now speak plainly. Remaining: admin-only screens, and a site-wide sweep for "on this deployment". | `tests/registration-intent.test.ts` |

## Found while fixing

| Where | Defect | Status |
|---|---|---|
| `/portal`, `/portal/listings` | "Reset your password with your date of birth" linked to a form that no longer exists | Fixed: "Forgotten your password?" opens `/account/recover` |
| `/register` from a course page's enrol window | The chosen option was lost (`?enrol=<code>` not read) | Fixed (issue 1) |
| `/register` POST with a course | The way back was always the fee list, even when the person chose the course on its own page | Fixed: back to that page, unless another course was chosen on the form |
| Payment windows | When money may have left the account, the pages do not say "Your payment is being verified. Please do not pay again." | Words fixed 24 December 2026 on all twelve pages (`src/lib/payment-messages.ts`). Still open: no replacement payment while the first is unresolved (docs/payment-workflows.md, gap 1) |
