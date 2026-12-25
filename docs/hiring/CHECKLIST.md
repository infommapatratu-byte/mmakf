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
- [ ] Incentive plans fixed in advance: task weights, evidence, deadlines, reviewer, partial credit, quality and payout rules.
  - Zero delivery can mean zero incentive.
  - Earned pay is never erased.
  - External delays carry no penalty.
- [ ] Independent contracts: milestone fees, acceptance, revisions, settlement.
- [ ] Settlement records: blockers, approved time, controllable work, review, appeal, corrections.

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

## Counts (filled in from the live site after each release)

| | Roles | Seats | Published | Blocked |
|---|---|---|---|---|
| Before R1 | not recorded | not recorded | not recorded | not recorded |
| After R1 (25 Dec 2026) | 1,627 live posts; 141 internship listings | 1,70,335 openings on live posts; 1,128 listing seats (8 each) | 1,627 posts, unchanged (H-2). Of them 44 internships: 7 paid (71 openings), 37 unpaid (764 openings) | 141 listings (1,128 seats): submitted for approval, waiting for a named supervisor at the publication gate |

How the After R1 row was counted: posts and openings from www.mmakf.in/careers and its pay and level filters, read on 25 Dec 2026 after the deploy. Listings and their seats are what 0151 creates on a database with an active super administrator, as production has (0109-0124 made the live posts the same way); the deploy's build applied it. Listings are not public, so they cannot be counted from the live site: confirm the 141 on the hiring desk.
