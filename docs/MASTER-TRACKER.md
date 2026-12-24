# MMAKF platform — master implementation tracker

The persistent tracker the owner's brief "Complete implementation, integration and
production readiness" (22 November 2026) asks for. It is kept in the repository and
updated at the end of every phase. The NKL-specific design is in
[NKL-IMPLEMENTATION-PLAN.md](NKL-IMPLEMENTATION-PLAN.md).

**Statuses.**
- **Verified**: built, with automated tests that exercise it.
- **Partial**: built, with gaps named under "Next".
- **Missing**: not built.
- **External**: needs credentials or an account only the federation can provide.
- **Governance**: needs a federation decision or approval before it can go live.

Priorities follow the brief: P0 critical, P1 event-critical, P2 federation operations,
P3 advanced infrastructure.

Last updated: 22 November 2026.

---

## 1. Audit summary (verified in the code, not the documentation)

| Area | Classification | Evidence |
|---|---|---|
| Stack, build, deploy | Verified | Astro 5 SSR on Vercel; `scripts/deploy.ps1`; migrations applied by the production build (`scripts/migrate-on-deploy.mjs`); 221 test files, 5,909 tests passing on 21 Nov 2026 |
| Database | Verified | 94 migrations; row-level security on every table (`tests/data-api-lockdown.test.ts`); integers for money (paise), weights (grams) and scores |
| Authentication | Verified | Personal accounts, sign-in IDs, five recovery routes, rate limits (`tests/sign-in-and-recovery.test.ts`, `auth*.test.ts`) |
| Authorisation | Verified | Scoped roles (national/state/district/dojo/institution) checked on every write (`src/lib/rbac.ts`, `tests/rbac*.test.ts`) |
| Payments | Verified | Razorpay; paid only on a signature-verified webhook; idempotent; refunds bounded by capture under a row lock; reconciliation (`tests/payments*.test.ts`, `orders*.test.ts`) |
| Notifications | Verified | In-app, email (GoDaddy SMTP, live) and web push; WhatsApp built but **External** (Meta account and templates not yet approved) |
| Competition events, categories, entries, eligibility | Verified | `src/db/competition.ts`, `tests/competition.test.ts` |
| Draws (single elimination, round robin, pools) | Verified | `src/db/draws.ts`, `tests/draws.test.ts` |
| Scoring, results, protests | Verified | Append-only log, rule sets as data, locked results (`src/db/matches.ts`, `tests/matches*.test.ts`) |
| Rankings | Verified | Versioned rule sets, explainable rows (`src/db/rankings.ts`) |
| Officials' licences | Verified | `src/db/officials.ts` |
| Athlete identity and duplicates | Verified | Federation member IDs, duplicate detection and review (`src/db/identity.ts`, /admin/duplicates) |
| Public live scoreboard | Partial | /scoreboard; no per-tatami operator screen yet |
| Google / Microsoft integrations | Missing, **External** | Needs OAuth clients owned by the federation |
| Hardware, broadcast | Missing | P3 |

---

## 2. Tracker

### Competition and NKL (P1)

| ID | Task | Pri | Status | Evidence / files | Next |
|---|---|---|---|---|---|
| NKL-01 | NKL series on competition events: edition, deadlines, tolerance, policy, confirmed/proposed facts | P1 | Verified | `drizzle/0093`, `src/db/nkl.ts`, `tests/nkl-foundations.test.ts` | — |
| NKL-02 | Participation policy: versions, approval (competition:sanction), recorded acceptance | P1 | Verified | `src/db/nkl.ts` | Owner approves the wording (**Governance**) |
| NKL-03 | Withdrawal and substitution workflow with deadlines, after-draw rule and refund exceptions | P1 | Verified | `src/db/withdrawals.ts` | — |
| NKL-04 | Weigh-in log: scales, calibration, tolerance, corrections, exceptions | P1 | Verified | `src/db/weigh-in.ts` | QR scan at the weigh-in (ACC-01) |
| NKL-05 | Delegations: create, members, submit, approve, enter athletes | P1 | Verified | `src/db/nkl.ts` | Manager screen (NKL-07) |
| NKL-06 | API for NKL-01..05 (public editions; signed-in actions) | P1 | Verified | `src/pages/api/nkl/[...action].ts` | — |
| NKL-07 | Operations screen: settings, policy, delegations, withdrawals, weigh-in (with check-in) | P1 | Verified | `src/pages/admin/nkl.astro`; walked through in a browser on a local build | — |
| NKL-08 | Public hub and edition pages from confirmed facts only; SportsEvent data only when dates are confirmed; sitemap | P1 | Verified | `src/pages/national-karate-league/` | — |
| NKL-09 | Policy acceptance on the public entry form | P1 | Verified | `submitPublicEntry` refuses without the approved version's acceptance and records it; /events form rebuilt on `entryOpenCatalogue` (it used to post fields the API never took); entered a member through it on a local build | — |
| NKL-10 | NKL readiness checklist (brief Phase 32) | P1 | Verified | `editionReadiness()` in `src/db/nkl.ts`; /admin/nkl Readiness tab; office work and federation decisions kept apart | — |
| NKL-11 | NKL 2027 flagship campaign: homepage first screen, strip, masthead link, phone register button, audience invitations, /nkl short addresses, share links and A4 poster; versions, preview, schedule, publish (competition:sanction), rollback, audit; words checked against the edition's record; anonymous counts and report | P1 | Verified | `drizzle/0145`, `src/db/campaigns.ts`, `src/lib/nkl-campaign.ts`, `/admin/nkl-campaign`, `tests/nkl-campaign.test.ts`; [NKL-2027-CAMPAIGN.md](NKL-2027-CAMPAIGN.md) | QR codes (needs a library the owner approves); Hindi and Assamese (reviewed translations); licensed video |
| EVT-01 | Clone an event's configuration (never people, payments, draws or results) | P1 | Verified | `src/db/event-clone.ts`; /admin/nkl settings tab; birth-year limits move with the start year | — |
| DRW-01 | Draw formats: repechage, bronze bouts, kata rounds, team draws | P1 | Missing | `src/db/draws.ts` (refuses them by name today) | — |
| DRW-02 | Academy/federation separation in seeding | P1 | Missing | — | — |
| SCH-01 | Schedule engine across tatamis: preview, conflicts (same athlete twice, short rest), apply to bouts not yet started | P1 | Verified | `src/db/tatami.ts`, /admin/control-room, `tests/tatami.test.ts` | Officials' availability in the plan (OFF-01) |
| TAT-01 | Tatami registry and Tatami OS operator screen: on the mat, next two, queue, delay, call/start/pause/resume, elapsed clock; paused tatami calls no bout | P1 | Partial | /admin/tatami, `drizzle/0095` | Score buttons live in the match console today; move them onto this screen |
| TAT-02 | Control room: every tatami, progress, delays, open protests, pause/resume a tatami with a reason | P1 | Verified | /admin/control-room | Reassign bouts between tatamis from here |
| TAT-03 | Bout statuses: video review, kiken, medical stop; result approval step | P1 | Partial | `match_status` enum | — |
| TKM-01 | Team kumite: team match of individual bouts, line-ups per round | P1 | Missing | — | — |
| OFF-01 | Officials' availability, conflict-of-interest, double-booking checks | P1 | Partial | `event_officials` | — |
| ACC-01 | Accreditation with signed QR tokens; scan for check-in, weigh-in, tatami | P1 | Missing | — | — |
| CALL-01 | Athlete call states and bout-call notifications | P1 | Missing | notifications pipeline exists | — |

### Federation operations (P2)

| ID | Task | Pri | Status | Evidence / files | Next |
|---|---|---|---|---|---|
| MED-01 | Medal tables by state, academy, delegation | P2 | Missing | results exist | — |
| RNK-01 | NKL season ranking rule set (points as data) | P2 | Partial | `src/db/rankings.ts` | **Governance**: points table |
| REP-01 | Draw sheets, bout sheets, score sheets, certificates (print/PDF), CSV/Excel exports | P2 | Partial | `/api/export/<kind>` | — |
| IMP-01 | Universal import: preview, mapping, duplicates, approval, report | P2 | Partial | pattern in `src/db/product-import.ts` | — |
| IMP-02 | Import from a published Google Sheet / CSV URL (no OAuth) | P2 | Missing | — | — |
| INT-01 | Google Forms/Sheets/Docs/Drive with OAuth | P2 | **External** | — | Federation creates a Google Cloud OAuth client |
| INT-02 | Microsoft Forms/Excel/Word/SharePoint/OneDrive with OAuth | P2 | **External** | — | Federation registers an Entra ID app |
| INT-03 | External sports-system connector registry | P2 | Missing | — | — |
| PRO-01 | Protest evidence, hearing and appeal stage | P2 | Partial | `protests` | — |
| INC-01 | Competition incidents and return-to-competition clearance | P2 | Partial | medical records (restricted) | — |

### Public site: home page and the UI/UX audit (November 2026)

The meeting notes "MMAKF Website – UI/UX & Product Audit" (14 points) and the owner's brief of
22 November ("the home page design is too poor, its images are not related").

| ID | Task | Status | Evidence / files |
|---|---|---|---|
| WEB-01 | Home page redesigned phone first: real photographs only, one heading system, sideways rails, no marquee or slideshow | Verified | `src/pages/index.astro`; phone page 18,852px → 12,910px tall |
| WEB-02 | Stock photographs (boxing, gym, yoga, grappling) removed from every page hero; the selfie "The dojo" and the stock rows removed from the gallery | Verified | `PageHero` `dark` variant; `src/data/seed.ts` gallery |
| WEB-03 | A large search box in the hero (audit 1) | Verified | `index.astro` `.hp-search` |
| WEB-04 | Review before payment: course summary, duration, payment terms, inclusions and total, then "Confirm and pay" (audit 2, 3, 4) | Verified | `src/pages/fees.astro` dialog; `payLink` no longer sends `go=1` |
| WEB-05 | Duration and payment terms on every course, only from records (audit 6) | Verified | `src/lib/course-facts.ts`, `tests/course-facts.test.ts` |
| WEB-06 | Course options compared side by side; tier inclusions on the fee list (audit 7) | Verified | `CourseFamily.astro` compare table |
| WEB-07 | Fee groups as distinct cards, aligned action column, visible "enrolled automatically" (audit 5, 8) | Verified | `fees.astro`, `CourseCards.astro`, `programs.astro` |
| WEB-08 | "The Shotokan path" header (audit 9); White Belt programme lists its grade's syllabus and examination (audit 10) | Verified | `BeltPath.astro`, `courses/programmes/[code].astro` |
| WEB-09 | Academy page: stage cards with grouped "How you pay" (audit 11, 12), schools carousel with View all (13), centred FAQ accordion (14) | Verified | `src/pages/courses/index.astro` |
| WEB-10 | More of the federation's own photographs | **Governance** | Upload in Admin → Gallery with "own" set to Yes |

### Advanced (P3)

| ID | Task | Pri | Status | Next |
|---|---|---|---|---|
| HW-01 | Hardware integration framework (scoreboards, timers, scales, scanners) | P3 | Missing | Needs devices to test against |
| BC-01 | Broadcast data feed and OBS overlay | P3 | Missing | — |
| OFF-02 | Offline tatami mode with safe sync | P3 | Missing | — |
| MS-01 | Multi-sport expansion | P3 | Missing | — |

---

## 3. Decisions waiting on the federation (Governance / External)

1. NKL 2027 dates, venue and city, each confirmed or proposed.
2. Who may enter (MMAKF members only, or others).
3. Categories, age reference date, weight classes, team sizes.
4. Entry fees per category type, approved in the fee register.
5. Withdrawal and substitution deadlines; substitutions after the draw or not.
6. Kata scoring method and rule version.
7. Medal rule (two bronzes or a bronze bout), repechage.
8. NKL ranking points.
9. Approval of the participation policy text.
10. Google and Microsoft OAuth clients, if those integrations are wanted.
11. Meta WhatsApp account and template approval.

---

## 4. Phase log

- **24 Dec 2026 — Mail, the member's password, links, and the deploy path.** Karate India Network's
  email can go from connect@karate.net.in (its own Vercel settings, still to be added). Each reset
  email now logs why it did or did not go. "Password and security" on both sites. Finer underlines,
  chips for lists of links. The stale Vercel Git connection (Sid0190guw/MMAKF) was removed; CI now
  checks that both domains run the pushed commit instead of deploying. Not deployed yet.

- **24 Dec 2026 — Registration Centre, brief section 04 (issue 8).** The drop-down of forty choices
  became six entry points (Learn Karate, Compete, Teach and Officiate, Join the Network, Partner With
  Us, Work With Us), each opening only its own choices, with a search and five ways back for people
  who have started. Every choice opens its form with the choice already made. An independent review
  confirmed 28 findings; all are fixed.

- **24 Dec 2026 — Payments, brief section 08.** Every page that opens a payment window says "Your
  payment is being verified. Please do not pay again." with the reference, never "Payment received"
  on the window's word (`src/lib/payment-messages.ts`). No replacement payment while the first is
  unresolved: Razorpay is asked about the earlier attempt first (`src/db/payment-guard.ts`). Not
  deployed. The running log is [implementation-progress.md](implementation-progress.md).

- **23 Dec 2026 — Master corrective brief, Phase 0 and the first of Phase 1.** The audit documents
  (docs/full-platform-audit.md and the nine beside it). Registration keeps its purpose (issues 1–7):
  a chosen course is shown, not offered again; a competition, team, application or basket asks no
  course. A checkout of courses only says nothing about delivery. Unsafe password recovery was
  withdrawn (issue 12). The running log is [implementation-progress.md](implementation-progress.md).

- **22 Nov 2026 — Phase A (NKL foundations).** NKL-01 to NKL-08 built and verified
  (11 tests, plus a browser walk-through of every form on a local build). Migrations 0093 (tables,
  columns) and 0094 (row-level security). A delegation entry that fails eligibility records no
  row, only its reasons. The competition suites still pass (21 files, 1,115 tests).
- **22 Nov 2026 — Phase C, first slice (schedule, Tatami OS, control room).** SCH-01 and TAT-02
  verified, TAT-01 partial (scoring stays in the match console). Migration 0095/0096 (tatamis).
  Walked through in a browser: register tatamis, preview and apply a schedule, call and start a
  bout. Operations pages no longer inherit the public site's 108px section gaps. The schedules
  wizard's accent buttons now carry white text (dark text on the operations blue was 3.4:1).
- **22 Nov 2026 — Public site: home page and the UI/UX audit.** WEB-01 to WEB-09 verified on a
  local build: 14 pages at 360, 390, 768, 1024 and 1366px with no sideways scroll, axe clean
  (serious and critical) at phone and desktop width, the review dialog opened from a course link
  and read before payment, the schools carousel and the FAQ driven in a browser. Payment links no
  longer jump straight to the gateway (`go=1` retired); the tests that pinned the old rule now pin
  the review. A scrolling list keeps its list role (`src/scripts/scroll-regions.ts`). WCAG 2.2.2
  item O1 closed: nothing on the home page moves by itself.
- **22 Nov 2026 — NKL-09, NKL-10, EVT-01.** The public entry form on /events had never worked: it
  posted a name, a phone and a calendar title to an endpoint that takes an event code, a category
  code, a membership number and a date of birth. It now lists what the engine says is open and
  asks for the event's participation policy, which the engine also enforces (refused without an
  approved version, refused without acceptance, refused when the version changed while the form
  was open; the acceptance is recorded with the entry). `entryOpenCatalogue` bound a Date inside
  raw SQL, which breaks on the production driver; fixed, and the driver-date guard now covers every
  `*At` column. Readiness tab and edition cloning added. Walked through on a local build against
  the postgres.js driver: a member entered, a wrong number refused with the engine's message.
- **22 Nov 2026 — Online team registration (/compete).** The owner: "no competition is listed and all
  registration things like sportsdata". /compete lists every competition the register says is open,
  with its deadline and categories, and the announced ones; /compete/<code> is the team workspace
  a club administrator (dojo:write) or a state team manager uses: register the team, add athletes
  and coaches from the member register, accept the participation policy, submit; once the office
  approves the team in /admin/nkl, enter athletes into individual or team categories, with the
  register's eligibility checks and reasons. The events page now lists the register's
  competitions beside the office's calendar. Walked through on a local build as a club
  administrator, with the office approving. Production lists nothing yet because no competition
  has been created and published there: that is the office's step (Admin → Competition).
- **22 Nov 2026 — Registration made live-able: edition setup, WKF categories, entry-fee payment.** The
  owner: "make it live for registration". Production had no competition at all, and three things stood
  between the office and an open NKL 2027: (1) setting an edition up by hand meant ~60 category forms and a
  sanction form asking for an internal person id; (2) there was no category data to start from; (3) an entry
  in a category with a fee became `fee_pending` and nothing let anyone pay it (an engine with no door).
  Built: `src/db/edition-setup.ts` (one transaction: event, categories, series facts and their status,
  policy approval, technical and sanction review, sanction, publication, registration; any refusal
  writes nothing; a second edition with the same label is refused); `src/data/wkf-categories.ts`
  (WKF Kumite Competition Rules 2024.00, Appendix 3 and Article 16.1, verified against the PDF: U14,
  Cadet, Junior, U21, Senior, every weight division; team kata 3; team kumite 5 men / 3 women);
  `/admin/nkl` "Set up an edition" form prefilled with the brief's proposed facts (Guwahati, Assam;
  9–11 April 2027, both marked proposed); `src/db/entry-fees.ts` + checkout guard (an entry fee line
  must name a live unpaid entry and its own category's fee) + a fee-code check when the money arrives
  (`decideEventEntry`); pay buttons on the team workspace (/compete/<code>) and the individual entry
  form (/events); missing gender/date of birth requested from the office through the governed-field
  change requests; proposed facts published with a "Proposed" label everywhere (NKL pages, home,
  /compete, /events, /competitions), never in structured data. Approved entry fees used: event.kata
  ₹500, event.kumite ₹500, event.tournament.team-entry ₹1,500. Walked through on a local build: setup
  form → edition open with 60 categories → club team → office approval → entry `fee_pending` → ₹500
  checkout opened (manual UPI on the preview); individual entry → fee offered → checkout opened.
  Production still needs the owner's step: sign in, Admin → National Karate League → Set up an edition,
  give the sanction reference, Create.
- **22 Nov 2026 — Awards and prize money; the edition page answers its questions.** The owner asked
  whether all awards were mentioned, and for SEO visibility "with the highest rewards and the best
  karate championship in the world". No award existed anywhere: none had been decided or given. Built:
  an awards list per edition (drizzle/0097 `competition_events.awards`; `proposeAward`,
  `setAwardStatus`, `removeAward`, `publicAwards` in src/db/nkl.ts): prize money, medals, trophies,
  certificates, each proposed → approved → published (approving and publishing need the sanction
  authority; only a published award is ever public), an "Awards and prize money" tab in /admin/nkl,
  the edition page's awards section, and a questions section answered from the record
  (src/lib/nkl-faq.ts) with FAQPage structured data. Search titles and descriptions name the edition
  once ("National Karate League 2027", no "2027 2027") and describe it factually. Not done, on
  purpose: no "best in the world" or "highest rewards" wording. Neither is a fact the federation can
  show, and the brief itself forbids publishing unverified claims; a "highest prize fund" statement
  becomes possible only when the approved prize money can be compared with published figures.
- **23 Nov 2026 — NKL 2027 fees by deadline, the approved awards catalogue, and the personnel plan.**
  The owner's brief: a US$50 minimum for every participant, rising progressively to US$100; normal
  registration closing 1 February 2027; late applications to 20 February 2027 with approval; the
  approved prize structure; the compensation, qualification and appointment framework. Built:
  - Deadline pricing (drizzle/0098 `competition_events.registration_pricing`,
    src/db/registration-pricing.ts, src/data/nkl-2027-pricing.ts). Price periods in IST: early bird
    US$50 to 15 Dec 2026, US$65 to 10 Jan 2027, US$80 to 1 Feb 2027, late US$100 to 20 Feb 2027;
    teams the same per athlete (3 → US$150…300, 5 → US$250…500). In force on the owner's
    instruction; written to fee_schedule as one dated row per period, so the existing checkout charges
    the row in force that day and nothing has to run at midnight. Charged in rupees at the edition's
    rate (default ₹93.765/US$, FBIL reference rate of 12 Nov 2026), rounded to ₹10. The last price
    stays payable after the late period for accepted applications and exceptions. An order expires
    when its price does; a page left open across a price change cannot pay the old figure (the browser
    says what it showed; the checkout refuses a mismatch and states the new fee). Receipts carry the
    period and the dollar amount. Late applications (drizzle/0098 `event_entries.late_review`) wait for
    the federation and are payable only once accepted; after the late period only an exception granted
    for a delegation or a person lets an entry in. Every other registration type the brief listed —
    delegations, coaches, managers, medical staff, referees, judges, technical officials, media, VIPs,
    volunteers, amendments, substitutions, extra accreditation, certificate copies — is in the fee
    matrix with amount, coverage, eligibility, refund (from the NKL participation policy), taxes and
    status; all PROPOSED (three as proposed exemptions) for one-click approval, none charged until
    then. Projected revenue at today's prices and its range. /admin/nkl-fees edits periods, amounts,
    rate, rounding, notices, capacity, late decisions and exceptions; discounts stay with Offers.
    Public: src/components/RegistrationFees.astro (fee now, next increase, deadlines, live
    countdowns, whole schedule, what each fee covers, refunds) on the edition page and the team
    workspace; the fee now on /compete; the FAQ answers from it.
  - Awards (src/data/nkl-2027-awards.ts, src/db/edition-awards.ts, /admin/nkl-awards): the owner's
    prize schedule — per individual category ₹1,00,000 / ₹50,000 / ₹25,000 for each of two bronzes;
    per team category ₹3,00,000 / ₹1,50,000 / ₹75,000 each; overall ₹5,00,000 / ₹3,00,000 /
    ₹2,00,000; League MVP ₹2,00,000; eight ₹1,00,000 and eight ₹50,000 special awards; six
    recognition awards (trophies, money configurable) — approved; five generated additions (judges,
    technical officials, medical team, volunteers, innovation) proposed. Each with items, eligibility,
    winner determination and presentation. Loaded once (by key or title), liability computed from the
    categories the edition runs (60-category default ≈ ₹1.52 crore), publish-all, edits that send a
    prize back to proposed unless made by the sanction authority. Payouts from OFFICIAL results only
    (final/corrected), never twice; medal table by delegation for the overall titles; jury winners with
    a recorded reason; approve → presented → paid with a bank reference (finance), or withheld with a
    reason. Public edition page: awards grouped with how often each is given, the prize fund, winners.
  - Personnel (src/data/nkl-personnel.ts, src/db/personnel-plan.ts, /admin/nkl-personnel): 41 role
    templates in 13 departments, headcounts from tatamis and days; qualification, documents,
    verification, appointment, validity, suspension and duties per role; eight compensation bands
    (daily, per diem, local transport, room, travel class). Every amount PROPOSED until finance
    approves it; changes by others return it to proposed. Budget = staff + prize money + medals,
    trophies, certificates, cards + 10% contingency. The officials engine (licences, appointments,
    evaluations in src/db/officials.ts) had no door: it now has one on this desk, and an appointed
    person's entitlement and payments (with reference, never bank details) are tracked there.
  - Edition setup offers the price list (rate confirmed on the form) and the awards catalogue
    (published) in the same transaction. Readiness shows fees, awards and personnel.
  - Careers audited, not rebuilt: /careers, vacancy pages with applications, /admin/hiring (vacancies,
    applications, interviews, offers) and the employee portal exist. Gaps against the careers brief —
    candidate dashboard and status tracking, assessments, talent community, campaigns, requisition
    approvals, role taxonomy for jobs, analytics — remain a separate phase. No vacancy was invented.
- **23 Nov 2026 — Member records desk, offline learners' fees and receipts, course upgrade credit.**
  The owner: many learners are offline; the office must add and correct their records, take their
  fees and get the receipt to their email; named learners have already paid (admission ₹500 and two
  months; ₹8,000 for Course 01 "Taste the Discipline"); a learner on Course 01 can be upgraded to
  Course 02 with that fee subtracted; team registration fees in force too. Built:
  - /admin/records (src/db/member-records.ts): every person in one desk — search by name, member ID,
    email or mobile; filters for applicants, admitted, offline, office-added, staff. "Add a learner
    from a membership form" (duplicate by name + date of birth refused; a child linked to a parent
    already on the register, asserted for the guardianship desk). One record: status, club, sign-in,
    admission, monthly cover (paid until), courses paid, upgrade offer; take a payment (recorded
    payments: receipt in the one series, ledger, email); every payment with its receipt link and an
    "Email the receipt" button (src/lib/receipts.ts resendPaymentReceipt); details editable — contact
    details at once, name/date of birth/gender as change requests for a second officer (the four-eyes
    rule is kept); the form's other answers in person_office_details (drizzle/0099, locked down by
    0100); give a sign-in with a one-time password. Income and scholarship answers are not stored
    there — concessions stay at Admin → Offers.
  - Course upgrade (src/data/course-upgrades.ts, src/db/course-upgrades.ts): Course 01 → Course 02,
    credit = what was actually paid, used once (an 'upgrade_credit' reduction on the order, held while
    an order waits). Online: the checkout's reductions (src/db/offers.ts) charge the difference;
    office: "Record the upgrade" pre-fills ₹1,35,800 and the receipt shows ₹1,43,800, the credit and
    the total. The learner's own page shows the upgrade with a Pay button.
  - Team (delegation) registration fees in force: club US$100, state US$200.
  - Bug found and fixed: src/scripts/form-upgrade.ts read `form.method`, which a control named
    "method" replaces (both payment desks' "How it was paid"); the script threw, the browser sent a
    plain form POST, and the edge refuses those — recording a payment could not work in production.
    It now reads the attribute. Also: one transfer reference may now cover several recorded payments
    (admission + months; parent + child); the same payment twice is still refused.
- **23 Nov 2026 — Monthly fees in calendar months (the 23rd rule), WhatsApp receipts from the desk.**
  The owner: no concessions for now; monthly fees are the fee of the month of admission, and someone
  admitted after the 23rd pays from the next month ("admission on 24 Nov … the fees of Dec month as
  well"). Built: src/db/fees-due.ts now counts calendar months — a payment pays for the month it is
  received in (the next month after the 23rd, the rest of the current month included), a later payment
  continues from the first month not paid for, a lapse restarts in the month paid, and the next fee
  falls due on the 1st. Receipts recorded by the office name the months ("Standard Online Batch,
  December 2026 and January 2027"); /my, /my/family and /admin/records show "Paid for January 2027 —
  next month due 1 February 2027". WhatsApp: the automation for a monthly fee falling due named a
  template (mmakf_fee_due) the standard set did not carry, so it could never have sent — added in
  English and Hindi, with a test that every automation's template exists; the records desk can send
  a receipt on WhatsApp (mmakf_receipt, the same number and link as the email) once WhatsApp is
  connected. Production has no WHATSAPP_* variables yet: connecting the federation's number in Meta
  and entering the six values in Vercel is the owner's step (the checklist is on /admin/whatsapp).
  Also: a learner can be added with name and mobile only (no date of birth), duplicates then checked
  by name + mobile, and an empty date of birth, gender or name is filled in from the form directly;
  changing one already set still needs a second officer. Not done: the "executive" extra fee — its
  amount and to whom it applies were not stated.
- **24 Nov 2026 — The federation ecosystem audit (WKF/Sportdata benchmark); the ranking engine gets
  its door.** NKL 2027 is live in production (MMAKF-EVT-2026-000001, created by the owner). The owner
  pasted a brief to build a full federation ecosystem on the WKF/Sportdata model. Audit: athlete
  identity and public profiles (/athlete/<id>, /athletes, one member ID, duplicates and merging at
  /admin/duplicates, governed corrections at /admin/profile-changes), competition calendar and
  results (/events, /competitions, /compete, draws, Tatami OS, scoreboard, protests), grading,
  certificates with QR verification (/verify), black-belt register, officials' licences and public
  directory (/officials), coaches, affiliation and the unit hierarchy already exist. The ranking engine
  (src/db/rankings.ts) was complete and unreachable. Built: /admin/rankings (src/db/ranking-rulesets.ts)
  — write a ruleset (points per placing per ranked event kind, window, best-N, tie-break; nothing
  pre-filled), approve it (sanction authority, named person), compute a category table from final
  results, publish; /rankings adds medal standings (official results only; athlete, academy, state;
  all time or season) and the approved ranking rules; athlete profiles list published positions.
  Waiting on the federation: the ranking points formula itself (technical commission).
- **24 Nov 2026 — Meta app readiness: API keys from the portal, the three legal addresses, and data
  requests.** The owner pasted a brief for the existing Meta app "MMAKF Services" (privacy policy,
  terms, data deletion, app icon, WhatsApp Cloud API readiness) and asked for "a section of api and
  all to put from the portal". Built: /admin/integrations (src/db/integration-settings.ts) — the
  WhatsApp keys entered on the site, sealed with AES-256-GCM under a key derived from
  INTEGRATION_SECRETS_KEY or ADMIN_SESSION_SECRET (never in the database), secrets write-only, portal
  values over Vercel's, a read-only connection check with Meta, "connect webhooks"
  (subscribed_apps), and live sending switched on only after a passing check and a named
  confirmation; every WhatsApp reader (webhook, cron, desk, receipts, recovery codes, the "message us"
  number) now reads portal-over-Vercel. /privacy-policy (canonical; /privacy redirects), /terms and
  /data-deletion show register documents MMAKF-DOC-PRIVACY, -TERMS and -DATA-RIGHTS; the drafts are
  offered at /admin/governance and keep their blanks (grievance officer, retention periods, refund
  rule, approver). The privacy draft was corrected from an audit: GoDaddy mail (not Titan), Vercel Web
  Analytics is on, Google Fonts/Maps, YouTube and Unsplash load third-party content. /data-deletion
  takes requests (src/db/data-requests.ts, migration 0101 + lockdown 0102): an emailed private link
  confirms the address, the office verifies, decides, records records kept and why, logs steps and
  completes at /admin/data-requests, emailing at each stage; nothing is deleted automatically. Footer
  and sign-in, registration and payment pages link the policies. The Meta app icon is the crest at
  1024 × 1024 (public/brand/mmakf-app-icon-1024.png). Waiting on the owner: deploy, publish the three
  documents, enter the keys, and the Meta dashboard steps.
- **25 Nov 2026 — Open event registration, Under-12 categories, offers by region or account, the
  Executive programme's extra classes, the super admin's direct changes, one short list of shop
  suggestions.** Owner's requests of 24–25 Nov. /events/<code> (src/db/event-registrations.ts,
  migration 0103 + lockdown 0104): every event kind registers its own people — participants and
  coaches at seminars, camps, training sessions, Dan training (new kinds training_session and
  dan_training), gradings and courses; referees and judges at referee courses; coaches, referees,
  judges, technical officials, team managers and medical officers at competitions (athletes still
  enter through the entry register). Non-competition events now open registration without categories
  (transitionEvent refused them all before). Members are linked by MMAKF ID and date of birth; non-members
  register with their own details and are never charged a membership to take part. Under-18s need a
  guardian's name, number and consent; officials give their qualification. Share (phone share sheet,
  WhatsApp, copy link). Office desk /admin/event-registrations: places, ages, roles, fee, members-only,
  confirm/waitlist/cancel with an email, CSV. /admin/activations (src/db/activations.ts): switch an
  offer or feature on or off for everyone, a state or one account (membership invitation, affiliation
  offer, Executive programme offer on /my, event registration). Under 12 (ages 10–11, national, not
  WKF) in the category planner; its kumite divisions are typed by the office; "Add categories to this
  edition" for a live edition. Executive programme: four classes a month; executive.extra-class
  (proposed, the monthly fee over four) for a fifth week or any extra session; the records desk counts
  each month's classes from the member's class days and records extra classes by the class; the desk
  now names the 8 November catalogue additions. SUPER_ADMIN changes name, date of birth and gender
  directly (audited with old and new values) and may decide a change request they filed. The shop
  shows one ranked list of at most four suggestions, re-ranked in the browser by its own history.
  Declined: publishing 100,000 vacancies that are not real, approved posts; recreating another
  institution's homepage design.

