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
| NKL-09 | Policy acceptance on the public entry form | P1 | Missing | `src/db/competition.ts` submitPublicEntry | — |
| NKL-10 | NKL readiness checklist (brief Phase 32) | P1 | Missing | — | — |
| EVT-01 | Clone an event's configuration (never people, payments, draws or results) | P1 | Missing | — | — |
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

- **22 Nov 2026 — Phase A (NKL foundations).** NKL-01 to NKL-08 built and verified
  (11 tests, plus a browser walk-through of every form on a local build). Migrations 0093 (tables,
  columns) and 0094 (row-level security). A delegation entry that fails eligibility records no
  row, only its reasons. The competition suites still pass (21 files, 1,115 tests).
- **22 Nov 2026 — Phase C, first slice (schedule, Tatami OS, control room).** SCH-01 and TAT-02
  verified, TAT-01 partial (scoring stays in the match console). Migration 0095/0096 (tatamis).
  Walked through in a browser: register tatamis, preview and apply a schedule, call and start a
  bout. Operations pages no longer inherit the public site's 108px section gaps. The schedules
  wizard's accent buttons now carry white text (dark text on the operations blue was 3.4:1).
