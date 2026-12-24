# Remaining work

What is still to do under the owner's two briefs of 23 December 2026: the master corrective brief (MMAKF and Karate India Network) and the recruitment and hiring rebuild. Items are in the brief's order of priority. Done work is in docs/implementation-progress.md; the live issues are in docs/defect-register.md.

## Phase 1 — registration, courses, admission, basket, payments

- **Payment engine** (docs/payment-workflows.md, "Gaps"):
  - Stripe and PayPal: an `orderPayments()` for each, so the replacement-payment guard covers orders from abroad too (Razorpay done, 24 December 2026);
  - written order states and transitions;
  - a server-side basket with price snapshots and quote expiry;
  - outbox ordering for receipt emails;
  - settlement and refund reconciliation.
- **Issue 2, the rest**: the basket and the intended purchase must also survive a change of device and an emailed link opened elsewhere (needs the server-side basket).

## Karate India Network (issues 9–11)

- Recheck every programme page (65 were counted earlier). Give each offering a direct way to buy it.
- Five Belt Progression prices must each keep their own variant, fee and mode (issue 10).
- Customer accounts on karate.net.in: register, sign in, forgotten password, dashboard, payment history. No MMAKF branding except "Organised by MMAKF".

## Authentication (brief section 09; docs/authentication-workflows.md)

- Email verification and resend.
- Change of email or mobile, with verification.
- Passkeys where supported.
- A cross-domain handoff, so one identity works on both domains without sharing cookies.
- Confirm that every privileged administrator role requires two-step sign-in.
- Owner decision: delete the unused recovery-question answers kept in `security_answers`?

## Deployment (master continuation brief, priority 1)

- Owner of the GitHub account infommapatratu-byte: install Vercel's GitHub app for the mmakf repository; then connect it to the Vercel project and add Deployment Checks `checks` and `security` (docs/production-verification.md, "Deployment path").

## SMTP and communications (brief section 10)

- Confirm delivery from admin@mmakf.in in production (needs the owner: a real inbox test).
- KIN's own sender: built (24 December 2026). Needs KIN_SMTP_USER, KIN_SMTP_PASS and KIN_EMAIL_FROM in Vercel (owner).
- Find out why the owner's reset links of 24 December did not arrive: read the `recover.email` log line after the next attempt.
- Bounce tracking and a delivery-failure dashboard.
- SPF, DKIM and DMARC check, where authorised.

## NKL and sponsorship (issue 13)

- Finish and deploy the NKL flagship campaign (docs/NKL-2027-CAMPAIGN.md).
- Put championship registration, coaching and sponsorship opportunities near the top. The brief measured title sponsorship 8,108 px down at 1363 × 936.
- Confirm the dates (9–11 or 9–14 April 2027) with management before any change to the record.

## Language (issue 15, the rest)

- Sweep the remaining customer-facing "on this deployment" and rule-speak on public pages.
- Admin-only screens can follow.

## Recruitment and hiring rebuild (second brief, 17 sections; issue 14)

Not started. In brief:

- audit;
- the recruitment workspace and its dashboard;
- a 9-step public application with a résumé (upload or link);
- questionnaire templates per job family, and a builder for them;
- candidate profile tabs;
- **fix the wrong evaluation** ("14 years experience" shown as not provided, 20/100) and remove automated suitability percentages;
- configurable pipeline stages;
- interviews, offers and onboarding without duplicate employees;
- a secure "request missing information" link;
- privacy;
- tests at 1920 / 1440 / 1366 / 1024 / 768 / 390 / 360;
- a delivery report.

## Needs the owner

- **Deploy**: nothing in this round is live until the owner says so.
- **Payment gateway**: live Razorpay keys and the webhook secret, when the owner chooses to go live.
- **GitHub**: install Vercel's GitHub app on infommapatratu-byte for the mmakf repository, so Vercel deploys from it (docs/production-verification.md, "Deployment path"). No Vercel token goes into GitHub.
- **Vercel** two-step sign-in on the owner's account.
- **Email**: send one test message to an outside inbox and confirm it arrives. Clean up the old Titan MX records. Optionally rotate the admin@mmakf.in password.
- **Legal**: approve the /privacy and /terms texts.
- **QR codes**: permission to add a QR library (a new npm dependency).
