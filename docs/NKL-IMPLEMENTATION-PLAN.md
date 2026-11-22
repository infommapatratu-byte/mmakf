# National Karate League (NKL) — audit and implementation plan

Owner's brief: "MASTER DEVELOPMENT PROMPT — MMAKF National Karate League", received
22 November 2026 (41 parts). The brief asks for an audit of the existing system
and a complete plan **before** the existing system is modified. This is that plan.

**The conclusion of the audit:** MMAKF already runs a competition engine. The
NKL is built as an extension of it, not as a second system. It is a *series* of
competition events under its own public route,
`www.mmakf.in/national-karate-league`. Every athlete, entry, draw, bout, score,
result, medal and ranking stays in the one set of tables that /competitions,
/scoreboard, /rankings and the athlete profiles already read.

---

## 1. Audit of the existing system (brief, Part 1)

| Area | What exists | Where |
|---|---|---|
| Stack | Astro 5 server-rendered on Vercel (team edurankai), Postgres (Supabase, ap-south-1) through drizzle + postgres.js, Upstash Redis for editable site content, Vercel Blob for uploads | `astro.config.mjs`, `src/db`, `src/lib/storage.ts` |
| Data | Normalised relational schema, 92 migrations applied on every production deploy, row-level security on every table, PGlite test database per suite | `drizzle/`, `src/db/*.schema.ts` |
| Accounts | Personal accounts (sign-in ID `name@mmakf.in`), role bindings scoped national/state/district/dojo/institution, five recovery routes | `src/lib/rbac.ts`, `src/db/users.ts` |
| People | One person register with federation member IDs (`MMAKF-MEM-YYYY-NNNNNN`), duplicate detection, guardianships for minors, memberships with validity | `src/db/federation.ts`, `identity.ts`, `family.ts` |
| Organisations | Dojos/clubs, district and state units, institutions, affiliation with charters and renewals | `src/db/affiliation.ts`, `institutions` |
| Payments | Razorpay (live), orders, receipts, refunds, reconciliation, recorded offline payments; an order is paid only on a verified webhook | `src/lib/payments`, `src/db/orders.ts`, `reconciliation.ts` |
| Fees | Approved fee register (a fee is "to be confirmed" until approved), fee codes | `src/db/fee-register.ts` |
| Competition events | 14-state lifecycle enforced as a state machine, sanctioning, rule-set version | `src/db/competition.ts` |
| Categories | Per-event, configurable: discipline (kata, kumite, team kata, team kumite), gender, age by years or birth dates, weight in grams, minimum grade, team size, capacity, per-dojo quota, fee code, draw format | `event_categories` |
| Entries | Eligibility decided and **stored with its evidence**; duplicate entry blocked in the database; team members; `fee_pending` until a verified payment confirms it; check-in; one weigh-in figure; withdrawal with reason | `event_entries`, `entry_members` |
| Draws | Reproducible seeded draws (seed + input digest), seeding, byes, publication, superseding with a reason. Formats built: single elimination, round robin, pools → elimination | `src/db/draws.ts` |
| Bouts and scoring | Append-only scoring log (the log is the record; totals are a cache), reversing corrections, scoring rules supplied as a rule set (no point value in code), kata panel scores with discards, completion and advancement through the bracket | `src/db/matches.ts` |
| Results | Results lock; a correction is a new version with who authorised it; medals; protests with decisions | `competition_results`, `protests` |
| Officials | Licences, validity, CPD, appointment with the licence frozen at appointment, evaluation, public directory | `src/db/officials.ts` |
| Rankings | Versioned rule sets (points are data), published snapshots, per-athlete explanation of every contributing result | `src/db/rankings.ts`, /rankings |
| Live | Public scoreboard with live updates | /scoreboard, `src/lib/realtime.ts` |
| Operations UI | Competition console: events, sanction, rule set, categories, entries, draws, mats and matches, officials, event log | /admin/competition |
| Communications | In-app, email and WhatsApp notifications from domain events, with consent and quotas | `src/lib/notifications.ts`, WhatsApp system |
| Medical / safeguarding | Restricted medical records and safeguarding cases (MEDICAL_OFFICER role) | `governance.schema.ts` |
| Exports | CSV/JSON export route | `/api/export/<kind>` |

### Gaps against the brief

| Brief part | Status | What is missing |
|---|---|---|
| 2 Event management | Partial | NKL series and editions; withdrawal and substitution deadlines; per-field "confirmed / proposed" status for public facts |
| 3 Organisations | Built | Organisation dashboards per event (delegation view) |
| 4 Athletes | Built | Competition-specific fields (competition name, experience) are profile extras, not blockers |
| 5 Delegations | **Missing** | Delegation per event: manager, coaches, athletes, teams, status, travel, documents |
| 6–7 Disciplines, categories | Built | Duplicate / import categories; age reference date; weight tolerance |
| 8–9 Registration, validation | Partial | Delegation manager enters athletes in bulk from the register; team composition rules; medical/consent checks per category |
| 10–11 Fees, payment | Partial | A transparent basket: every category entry priced from its approved fee, one payment for a delegation |
| 12 Withdrawal, refund, substitution | **Missing** | The whole workflow: request, deadlines, replacement eligibility, Competition Directorate decision, fee difference, refund exceptions, policy acceptance (version, time, user) before payment |
| 13–14 Team kata, team kumite | Partial | Team kumite as a team match made of individual bouts, with line-ups per round |
| 15 Weigh-in | Partial | Official and unofficial weighings, scale and calibration records, tolerance, re-weigh, exceptions, corrections that keep the original |
| 16–17 Draw, bracket | Partial | Repechage, bronze bouts, kata rounds, team draws |
| 18–21 Bouts, scoring, tatami | Partial | Per-tatami operator screen, video review, kiken, medical stop, result approval step |
| 22–23 Officials | Partial | Availability, conflict-of-interest declarations, double-booking prevention, tatami/category assignment |
| 24 Schedule engine | **Missing** | Automatic schedule across tatamis from bout counts and durations, conflicts shown before saving |
| 25–27 Live, results, rankings | Partial | Medal tables by state, academy and delegation; NKL season ranking rule set |
| 28 Accreditation and QR | **Missing** | Accreditation cards with signed QR tokens, scan to check in / weigh in / enter tatami area |
| 29 Protest and appeal | Partial | Evidence, hearing, appeal stage |
| 30 Medical and safeguarding | Partial | Competition incident reports and return-to-competition clearance |
| 31 Admin dashboard | Partial | NKL control panel with the brief's metrics |
| 34–35 Public site, SEO | Partial | The NKL route and its pages; SportsEvent structured data from confirmed facts only |
| 36 Reports | Partial | Draw sheets, bout sheets, score sheets, medal tables, certificates (PDF via print pages; CSV) |
| 40 Testing | Partial | One simulated tournament, registration to medal table, as an automated test |

---

## 2. Architecture decisions

1. **One competition domain, extended.** NKL tables reference `competition_events`,
   `event_categories` and `event_entries`. No parallel athlete, entry or result table.
2. **An NKL edition is a competition event** with `series_code = 'NKL'`. Future editions and
   other MMAKF championships reuse everything by setting a different series.
3. **Organisations are the existing register** (dojos, units, institutions). A
   *delegation* is the per-event grouping that a manager runs.
4. **The athlete ID is the federation member ID**, so a returning athlete is the
   same person and duplicates are caught by the existing identity checks.
5. **Nothing competition-specific is hard-coded.** Categories, fees, deadlines,
   tolerances, rule sets, draw formats and ranking points are data.
6. **Paid means paid on a verified webhook**, as today.
7. **Public facts carry their status.** A field that is proposed is never shown as
   confirmed. Venue, dates, guests, sanctioning and prizes appear only when confirmed.
8. **Append-only records** for scoring, weigh-ins, withdrawals and decisions. A
   correction is a new row that names what it corrects, who made it, and why.

---

## 3. Phases

Each phase ends with its own tests, a local build, a browser check at desktop and
phone width, and a commit. Deploys follow the owner's "deploy".

### Phase A — Foundations (started 22 November 2026)
- NKL series and editions on `competition_events`: series code, edition, withdrawal
  and substitution deadlines, the participation policy in force, per-field fact status.
- Participation policy (withdrawal, refund and substitution; the owner's text in Part 12)
  stored as versioned documents; **acceptance recorded** with policy version, time and
  account before payment.
- Withdrawal and substitution workflow (Part 12): request → review → decision;
  replacement athlete checked by the same eligibility engine as any entry; deadlines
  and the draw-published rule enforced; fee difference; refund only on a listed exception.
- Weigh-in log (Part 15): unofficial and official weighings, scale and calibration
  reference, tolerance, outcome, re-weigh, exception request and decision,
  corrections that keep the original.
- Delegations (Part 5): delegation per event and organisation, manager, members by role.
- The public hub `/national-karate-league` showing editions and only confirmed facts.

### Phase B — Registration
Delegation manager dashboard; bulk entry from the register; team rosters and
composition rules; the fee basket (every entry priced from its approved fee, one
payment); accreditation records.

### Phase C — Competition preparation
Officials' availability, conflict-of-interest declarations and double-booking checks;
draw formats repechage, bronze bouts, kata rounds and team draws; the schedule engine
across tatamis; tatami assignment.

### Phase D — Live competition
Per-tatami operator screen; team kumite matches made of individual bouts with
line-ups; video review, kiken and medical stop; result approval before a result is
official; automatic advancement (already built) wired to the new statuses.

### Phase E — Results
Medal tables by state, academy and delegation; NKL season ranking rule set
(participation, win and medal points as data); certificates; athlete history pages.

### Phase F — Public platform
NKL pages: overview, categories, rules, schedule, draws and brackets, live results,
medal table, archive and FAQ; SportsEvent and BreadcrumbList structured data built
only from confirmed, visible facts.

### Phase G — Simulated tournament and hardening
An automated test that runs a whole tournament: organisations, delegations, athletes,
teams, entries, payment, a withdrawal with a replacement, weigh-in, draw, schedule,
kumite and kata scoring, a team match, a protest, result approval, advancement,
medals, rankings, accreditation scan, a refund exception and the reports. Security
review of roles and of minors' and medical data.

---

## 4. Decisions the federation must make

1. **NKL 2026–27 edition:** dates, venue, host city — each confirmed or proposed.
2. **Who may enter:** MMAKF members only, or athletes of other federations too (decides
   whether an active MMAKF membership is an eligibility rule).
3. **Categories:** age divisions with the age reference date, weight classes, team sizes.
4. **Entry fees** per category type (individual kata, individual kumite, team kata,
   team kumite, additional category), approved in the fee register.
5. **Deadlines:** registration close, withdrawal (brief recommends 48 hours before day 1),
   substitution, and whether substitutions are allowed after the draw.
6. **Rule version** for kumite and kata scoring (the WKF 2026.01 kumite rules are on the
   site; the kata scoring method must be confirmed).
7. **Medal rule:** two bronzes or a bronze bout; repechage or not.
8. **NKL ranking points** (participation, win, medal, event weighting).
9. **Approval of the participation policy wording** before it goes live (the text in Part 12
   of the brief is used as version 1, marked for approval).

## 5. Limits kept

- NKL rankings are never described as WKF rankings.
- No point value, fee, category or deadline is invented in code.
- Medical, weigh-in and minors' data are visible only to the roles that need them.
- Unconfirmed event facts are never shown as confirmed.
