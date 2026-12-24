# Production verification

What runs on www.mmakf.in and www.karate.net.in, and what to check after each deploy.

## Live now

- **Production commit: 32b506d** ("CI/CD: one pipeline, checks then security then deploy, verified against the live site").
- That release includes the emailed reset link (24 hours, once) and the one pipeline.
- The commits pushed after it change only CI (7e19aeb, 2a329b4). They do not change the site.

## Built and tested, not deployed (23 December 2026)

1. The NKL 2027 flagship campaign (docs/NKL-2027-CAMPAIGN.md).
2. Registration that keeps its purpose (issues 1–7), the checkout without delivery for a course-only basket (issue 3), and fee rows with no admission (issue 4).
3. Safe password recovery (issue 12).
4. Plain-language fixes on the join and portal pages (issue 15, part).
5. Payments (24 December 2026): "Your payment is being verified. Please do not pay again." on every payment page, and no replacement payment while the first is unresolved (docs/payment-workflows.md, gap 1).
6. The Registration Centre (24 December 2026, issue 8): six entry points, a search, and the ways back.

**Checks run, local build:**

- full test suite: 6,653 tests, all passed;
- typecheck clean;
- build clean;
- browser checks on a local preview with a throwaway database:
  - NKL campaign: 94 of 94;
  - registration and recovery: 28 of 28;
  - payment wording: 20 of 20;
  - Registration Centre: 40 of 40.

Deploying needs the owner's explicit word.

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
