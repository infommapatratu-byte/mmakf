# Hiring checklist

This checklist tracks the owner's Hiring.md specification ("Universal recruitment implementation", 25 December 2026).
Resume from the first unticked line. Pay figures never go in this file; they live in the database.

## Scope here

- Products in this repo: MMAKF (www.mmakf.in) and Karate India Network (www.karate.net.in). One codebase.
- Mode: each product hires for itself. MMAKF's super admin oversees both. Each vacancy carries `org` (`mmakf` or `kin`).
- EduRankAI, GIRIVON, AquinTutor, Sancharan, Sambandh, Vrittih and Everything.support are other repositories. This file does not cover them.

## Owner's decisions (25 December 2026)

- **H-1 Internships.** Internships that already have applicants stay open and keep their pay. All other internships are unpaid.
  - Each internship specialisation gets one listing with 8 seats.
  - When that listing is published, the older posts for the same specialisation that have no applicants are closed. The reason is logged, and they can be reopened.
- **H-2 Live posts.** Posts already live keep taking applications. The desk lists what each still needs.
  - Nothing new is published until its work, supervision, budget and compliance are confirmed.
- **H-3 Levels.** "Associate" posts that need no experience become "Assistant" posts. Their web addresses do not change.
  - Associate level and above need at least 24 months of verified relevant experience.
- **H-4 CV reading.** pdf.js and Tesseract.js may be added. Both run in the applicant's browser, so the file never reaches the server.

## Releases

### R1: levels, internships, seats, publication gate
- [x] Level ladder: internship, assistant, associate, executive and up. Experience floor by level, not by title.
- [x] Internship policy:
  - 3 to 6 months, exactly 40 h a week including training;
  - no experience requirement, no fees or deposits, no guaranteed job;
  - mentorship, learning goals, reviews, completion record, withdrawal, grievances.
  - Incompatible terms are held.
- [x] Unpaid shown prominently. Unpaid outside India is held for legal review.
- [x] Publication gate: confirm work, supervision, budget and compliance; blockers shown on the desk.
- [x] Role map:
  - departments, subdomains and specialisations;
  - owner, collaborators, outcomes, skills, tools, licences, assessment, training, supervisor, access, progression;
  - a coverage-gap report.
- [x] One 8-seat internship listing per specialisation, submitted for approval and never published by a migration.
- [x] Seats:
  - total, joined, reserved and available;
  - offers reserve a seat inside a transaction, with a database guard against overbooking;
  - expired and declined offers release their seat;
  - waitlist when every seat is reserved.
- [x] Lifecycle:
  - pause, resume, resize, cohorts, replacement, manual reopen;
  - automatic reopening for approved shortfalls only;
  - closing needs a logged reason;
  - time, volume, shortlists and offers never close a post.
- [x] Sync across careers pages, the desk, JobPosting markup and the sitemap. Paused, held and closed posts are removed from distribution. Real dates only.
- [x] Tests (boundaries, concurrent offers, close and reopen, migration on seeded data), build, deploy, live check. Deployed 25 Dec 2026 (6e3318e): 0149-0152 applied in production.

### R2: pay and accountability
- [x] Pay components: fixed, variable range including zero, commission, benefits, target, attainable maximum.
  - Set on the post's page on the desk; changing them undoes the pay's approval; the job page shows them once the pay is approved.
- [x] Market evidence per pay band:
  - each source with its link, date, currency, period and confidence;
  - a review date, with stale bands flagged;
  - unsupported figures held.
  - 178 researched sources wait for a person's review under Recruitment, Pay scales. Until two current sources are accepted for a band, every approval in it needs a written reason.
- [x] Incentive plans fixed in advance: task weights, evidence, deadlines, reviewer, partial credit, quality and payout rules.
  - Zero delivery can mean zero incentive.
  - Earned pay is never erased.
  - External delays carry no penalty.
  - The rules are set on the post on the desk and checked (the weights add up to 100). The job page shows them once the pay is approved. A post with variable pay is held at the publication gate until they are set.
  - An offer keeps the pay terms it was made on, and no offer is made on pay still waiting for approval. A later change to the post is for later hires.
  - No offer is made on terms no plan or milestone could be kept by: variable pay without complete rules, pay that is not by the month or the year, or a milestone post without its milestones. Correcting a draft, or changing how a post is paid, cannot leave parts, rules or milestones that no longer fit it, nor change the currency of their amounts or the period they are for.
  - An approved pay scale approves a figure alone. A post with parts, rules or milestones takes the scale's figure as proposed, and its pay is approved on its own page. A scale is given only to paid posts: never to an unpaid post or one paid by milestone. The one-press salary list in the Approval centre leaves out pay with parts, rules or milestones.
  - Changing how a post is paid undoes its pay approval. A post paid by milestone has no figure until its milestones are set out.
  - On a live post, approved pay is changed only by someone who can approve it again. A changed amount withdraws the budget confirmation, and the approval form refuses pay that changed after the page was opened.
  - Each person's plan is copied from the terms kept with their offer (for an offer made before offers kept them, from the post), dated, and fixed on or before the first day of its period, by someone with hr:write who is not the person it pays. The database refuses any change to a fixed plan's terms.
  - A plan covers one pay period at most, a month or a year from its first day, and only days of the person's employment. A shorter plan's ceiling is shared by its days, and full delivery pays exactly the ceiling.
  - A shortfall outside the person's control earns full credit, and days lost to a blocker move the deadline: the review waits until a moved deadline has passed, unless the task is delivered in full. A reply outside approved hours never counts against anyone.
- [x] Independent contracts: milestone fees, acceptance, revisions, settlement.
  - Set on the post, where their total becomes its pay, and shown on the job page. The publication gate checks that the approved pay is their total. Copied from the offer's terms when the contract starts, and never changed after.
  - The contractor records a delivery. The office accepts it, asks for one of the included revisions, or, once those are used, declines it with reasons. Accepted is earned, and is paid within the disclosed days.
- [x] Settlement records: blockers, approved time, controllable work, review, appeal, corrections.
  - The review is by someone other than the person it pays. It settles every task at once, records the approved time from the timesheet and the work queue's warnings, and says why when it pays less than the maximum.
  - One appeal per decision, decided by someone other than the person appealing and the person who decided. The person's page names who reviewed it, and only someone who may decide it sees the decision form. While an appeal on a milestone is open, nothing else is recorded on it, and a delivery and an appeal sent together settle one way.
  - Corrections only add pay, and each keeps the day it was made. A payment records which corrections it included. Any other, and any made after the payment day, waits on the office's list until it is paid.
  - Results are recorded once a plan's period has started. The database refuses to withdraw a plan with results recorded, counts each delivery and revision exactly once, and keeps withdrawn plans and cancelled milestones as they were. A restore can still load the tasks of plans already fixed.
  - The office uses Pay records (hr:read to read, hr:write to act). Each person sees Pay terms in the employee area.
- [x] Tests, build, deploy, live check.
  - Part A (pay components, market evidence) deployed 26 Dec 2026 (c9d7249): 0153-0155 applied in production.
  - Part B (rules, milestones, plans, settlement) deployed 26 Dec 2026 (4c5af5d): 0156-0157 applied in production. Before release: full suite 280 files, 6,628 tests; live-server tests 274; the pay records walked in a browser on a throwaway database. Live: both sites report 4c5af5d; the careers pages answer; signed out, Pay records and Pay terms ask for sign-in and are not indexed.

### R3: adaptive application
- [ ] Versioned forms: common profile + engagement + department + role + seniority + conditional questions.
- [ ] Drafts that save themselves, reuse of confirmed answers, accessible on a phone.
- [ ] Experience entries:
  - every kind counts (paid, unpaid, projects, research, freelance, business);
  - overlapping dates are merged; hours are shown separately;
  - uncertain entries go to review.
- [ ] Schedule: joining date, timezone, weekly slots, breaks, commitments, contribution in the applicant's words. Totals are validated.
- [ ] Separate acknowledgements, never ticked in advance, each versioned and timestamped: schedule, duties, pay, possible zero incentive, evidence, data use.

### R4: CVs and the two resumes
- [ ] Reading in the browser:
  - PDF via pdf.js, DOCX, text, and scans via Tesseract;
  - sections, tables, links, dates, achievements and anything uncategorised are kept;
  - unreadable or uncertain parts are flagged.
- [ ] Only confirmed facts are stored. The file never reaches the server.
- [ ] Resume A comes from the extracted facts, with corrections tracked. Resume B comes from the capability answers.
- [ ] Recruiters can switch between A and B, compare them side by side, and see answers, differences and versions. Verified evidence is kept separate.

### R5: evidence, competencies, alternatives
- [ ] Competencies are matched against evidence. A missing keyword produces a targeted question.
- [ ] Scenarios, rubrics and follow-ups for each role. Procurement example: compare quotes, verify suppliers, plan for a failed delivery.
- [ ] Alternative vacancies, explained, only with the candidate's opt-in. The original application is kept.
- [ ] Safe portfolio checks:
  - read-only, redaction or a private demonstration;
  - passwords are never requested.
- [ ] Evidence requests carry a reason, a deadline, reminders and a resubmission history.
  - Rejection is by a person only, after a chance to correct.
  - A technical failure never rejects anyone.

### R6: operations and platform
- [ ] Appeals. Every adverse decision has a named reviewer and a reason.
- [ ] Question banks with approval, analytics, audits.
- [ ] From onboarding to the approved schedule: tasks, response windows, handovers, quality review, reporting, payroll inputs.
- [ ] Scoped API and signed webhooks. KIN and MMAKF kept apart. Least privilege.
- [ ] Retention:
  - drafts expire;
  - unsuccessful candidates' data is purged on schedule;
  - bulk changes run a dry run first.
- [ ] Reversible migrations: a down script for every migration in this work, tested up, down and up again.
- [ ] Restore: scripts/backup.mjs restoring into a migrated database stops on the tables migrations seed, and on the pay records' guards (0156). Make it load past both, and test a restore end to end.

## Counts (filled in from the live site after each release)

| | Roles | Seats | Published | Blocked |
|---|---|---|---|---|
| Before R1 | not recorded | not recorded | not recorded | not recorded |
| After R1 (25 Dec 2026) | 1,627 live posts; 141 internship listings | 1,70,335 openings on live posts; 1,128 listing seats (8 each) | 1,627 posts, unchanged (H-2). Of them 44 internships: 7 paid (71 openings), 37 unpaid (764 openings) | 141 listings (1,128 seats): submitted for approval, waiting for a named supervisor at the publication gate |

How the After R1 row was counted: posts and openings from www.mmakf.in/careers and its pay and level filters, read on 25 Dec 2026 after the deploy. Listings and their seats are what 0151 creates on a database with an active super administrator, as production has (0109-0124 made the live posts the same way); the deploy's build applied it. Listings are not public, so they cannot be counted from the live site: confirm the 141 on the hiring desk.
