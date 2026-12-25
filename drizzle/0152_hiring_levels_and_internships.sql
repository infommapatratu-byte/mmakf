-- Levels, experience floors and the internships, as the owner decided on
-- 25 December 2026 (Hiring.md; decisions H-1 and H-3 in docs/hiring/CHECKLIST.md;
-- the rules in src/lib/hiring/policy.ts).
--
-- 1. LEVELS. "Entry" is retired. A post at that level becomes ASSISTANT (no
--    experience minimum; 18 months preferred, not required), and the word
--    "Associate" in its title becomes "Assistant": "District Operations
--    Associate" is "District Operations Assistant". Its address (slug) and
--    reference do not change, so every link already shared still works. A
--    post at that level that already asked for 2 years or more becomes
--    ASSOCIATE instead and keeps its title. The pay scales for the level move
--    with it, unchanged.
-- 2. FLOORS. Associate and every level above it needs at least 24 months of
--    relevant experience. A live post asking for less is raised to 2 years,
--    and its wording with it ("At least 1 year in customer service." becomes
--    "At least 2 years in customer service."). Applications already made stay
--    as they are: an applicant with less is flagged for review, never refused
--    by the system.
-- 3. INTERNSHIPS are learning posts of 3 to 6 months at 40 hours a week,
--    training included. Every internship post in India that has had no
--    applicant becomes UNPAID; one that has had an applicant keeps its pay,
--    so nobody's terms change after they applied (H-1). The approved stipend
--    figures stay on the post's record, and are not offered while it is
--    unpaid. Each post takes its specialisation from the role map and, where
--    it has none of its own, the learning goals, acceptance criteria and
--    schedule of its specialisation's listing (0151). An unpaid internship
--    outside India is not made here: the law there is to be confirmed first.
--
-- Every change has an audit entry: against the earliest active super
-- administrator where there is one, otherwise against this migration. Each
-- statement is idempotent: run twice, it changes nothing the second time.
--
-- migration-safety: these UPDATEs each carry a WHERE clause; nothing is dropped,
-- renamed or truncated.

WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
moved AS (
  UPDATE "recruitment_pay_scales" SET "level" = 'assistant', "updated_at" = now()
  WHERE "level" = 'entry'
  RETURNING "id", "department_code", "applies_to"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "old_value", "new_value", "reason", "authority")
SELECT o.id, coalesce(o.email, 'migration 0152'), CASE WHEN o.id IS NOT NULL THEN 'SUPER_ADMIN' END, 'pay_scale', m."id"::text, 'update',
  jsonb_build_object('level', 'entry'), jsonb_build_object('level', 'assistant', 'departmentCode', m."department_code", 'appliesTo', m."applies_to"),
  'Level Entry becomes Assistant; the scale is unchanged (owner''s decision H-3, 25 December 2026)', 'owner-specification-hiring'
FROM moved m LEFT JOIN owner o ON true;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
before AS (
  SELECT v."id", v."title", v."experience",
    CASE WHEN coalesce(v."min_experience_years", 0) >= 2 THEN 'associate' ELSE 'assistant' END AS new_level,
    CASE WHEN coalesce(v."min_experience_years", 0) >= 2 THEN v."title"
         ELSE regexp_replace(v."title", '\mAssociate\M', 'Assistant', 'g') END AS new_title
  FROM "vacancies" v WHERE v."level" = 'entry'
),
moved AS (
  UPDATE "vacancies" v SET
    "level" = b.new_level,
    "title" = b.new_title,
    "experience" = CASE WHEN b.new_level = 'assistant' AND v."experience" = 'No experience needed.'
      THEN 'No experience needed. 18 months of relevant experience is preferred, not required.' ELSE v."experience" END,
    "dedupe_key" = CASE WHEN v."dedupe_key" IS NULL THEN NULL ELSE
      trim(regexp_replace(lower(b.new_title), '[^a-z0-9]+', ' ', 'g')) || '|' || split_part(v."dedupe_key", '|', 2) || '|'
      || split_part(v."dedupe_key", '|', 3) || '|' || split_part(v."dedupe_key", '|', 4) || '|' || split_part(v."dedupe_key", '|', 5)
      || '|' || b.new_level || '|' || split_part(v."dedupe_key", '|', 7) END,
    "updated_at" = now()
  FROM before b
  WHERE v."id" = b."id"
  RETURNING v."id", v."reference", b."title" AS old_title, v."title" AS new_title, v."level" AS new_level
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "old_value", "new_value", "reason", "authority")
SELECT o.id, coalesce(o.email, 'migration 0152'), CASE WHEN o.id IS NOT NULL THEN 'SUPER_ADMIN' END, 'vacancy', m."id"::text, 'update',
  jsonb_build_object('level', 'entry', 'title', m.old_title),
  jsonb_build_object('reference', m."reference", 'level', m.new_level, 'title', m.new_title),
  'Level Entry becomes Assistant, no experience minimum, 18 months preferred; the title says Assistant; the address is unchanged (owner''s decision H-3, 25 December 2026)',
  'owner-specification-hiring'
FROM moved m LEFT JOIN owner o ON true;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
before AS (
  SELECT v."id", v."min_experience_years", v."experience" FROM "vacancies" v
  WHERE v."level" IN ('associate', 'executive', 'specialist', 'team_lead', 'manager', 'director', 'vp', 'c_suite', 'consultant')
    AND coalesce(v."min_experience_years", 0) < 2
    AND v."status" NOT IN ('withdrawn', 'closed', 'filled')
),
raised AS (
  UPDATE "vacancies" v SET
    "min_experience_years" = 2,
    "experience" = CASE
      WHEN v."experience" ~ '^At least (1|one) year\M' THEN regexp_replace(v."experience", '^At least (1|one) year\M', 'At least 2 years')
      WHEN coalesce(trim(v."experience"), '') = '' OR v."experience" ~* '^(no experience needed|none required|none)\.?$'
        THEN 'At least 2 years of relevant experience.'
      ELSE v."experience" END,
    "updated_at" = now()
  FROM before b
  WHERE v."id" = b."id"
  RETURNING v."id", v."reference", b."min_experience_years" AS old_min, b."experience" AS old_text, v."experience" AS new_text
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "old_value", "new_value", "reason", "authority")
SELECT o.id, coalesce(o.email, 'migration 0152'), CASE WHEN o.id IS NOT NULL THEN 'SUPER_ADMIN' END, 'vacancy', r."id"::text, 'update',
  jsonb_build_object('minExperienceYears', r.old_min, 'experience', r.old_text),
  jsonb_build_object('reference', r."reference", 'minExperienceYears', 2, 'experience', r.new_text),
  'Associate and above need at least 24 months of relevant experience (owner''s specification of 25 December 2026)',
  'owner-specification-hiring'
FROM raised r LEFT JOIN owner o ON true;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
spec (title, code) AS (VALUES
  ('District Operations Intern', 'REGIONAL.district-operations'),
  ('Finance Intern', 'FINANCE.receivables'),
  ('HR Intern', 'HR.records'),
  ('Technology Intern', 'IT.web-platform'),
  ('Marketing Intern', 'COMMS.campaigns'),
  ('Legal Intern', 'LEGAL.contracts'),
  ('Sports Science Intern', 'SPORTSCI.performance-analysis'),
  ('Business Development Intern', 'SALES.business-development'),
  ('MMAKF Globe Intern', 'GLOBE.programme-development')
),
before AS (
  SELECT v."id", v."pay_kind",
    coalesce(v."specialisation_code", s.code) AS code,
    CASE
      WHEN v."pay_kind" <> 'paid' THEN v."pay_kind"
      WHEN v."policy_listing" THEN v."pay_kind"
      WHEN EXISTS (SELECT 1 FROM "job_applications" a WHERE a."vacancy_id" = v."id") THEN 'paid'
      WHEN lower(coalesce(v."country", 'India')) <> 'india' THEN 'paid'
      ELSE 'unpaid' END AS new_pay,
    EXISTS (SELECT 1 FROM "job_applications" a WHERE a."vacancy_id" = v."id") AS had_applicants
  FROM "vacancies" v LEFT JOIN spec s ON s.title = v."title"
  WHERE v."level" = 'internship'
    AND NOT v."policy_listing"
    AND v."status" NOT IN ('withdrawn', 'closed', 'filled')
    AND (v."duration_min_months" IS NULL OR v."hours_per_week" IS NULL OR (v."specialisation_code" IS NULL AND s.code IS NOT NULL)
         OR (v."pay_kind" = 'paid' AND NOT EXISTS (SELECT 1 FROM "job_applications" a WHERE a."vacancy_id" = v."id")
             AND lower(coalesce(v."country", 'India')) = 'india'))
),
changed AS (
  UPDATE "vacancies" v SET
    "pay_kind" = b.new_pay,
    "specialisation_code" = b.code,
    "duration_min_months" = coalesce(v."duration_min_months", 3),
    "duration_max_months" = coalesce(v."duration_max_months", 6),
    "hours_per_week" = coalesce(v."hours_per_week", 40),
    "learning_goals" = coalesce(v."learning_goals", l."learning_goals"),
    "acceptance_criteria" = coalesce(v."acceptance_criteria", l."acceptance_criteria"),
    "schedule" = coalesce(v."schedule", l."schedule"),
    "updated_at" = now()
  FROM before b
  LEFT JOIN "vacancies" l ON l."policy_listing" AND l."specialisation_code" = b.code
    AND l."status" NOT IN ('withdrawn', 'closed', 'filled')
  WHERE v."id" = b."id"
  RETURNING v."id", v."reference", b."pay_kind" AS old_pay, v."pay_kind" AS new_pay, b.had_applicants, b.code,
    v."salary_min_minor", v."salary_max_minor", v."salary_currency", v."salary_period", v."salary_status"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "old_value", "new_value", "reason", "authority")
SELECT o.id, coalesce(o.email, 'migration 0152'), CASE WHEN o.id IS NOT NULL THEN 'SUPER_ADMIN' END, 'vacancy', c."id"::text, 'update',
  jsonb_build_object('payKind', c.old_pay, 'salaryMinMinor', c."salary_min_minor", 'salaryMaxMinor', c."salary_max_minor",
    'salaryCurrency', c."salary_currency", 'salaryPeriod', c."salary_period", 'salaryStatus', c."salary_status"),
  jsonb_build_object('reference', c."reference", 'payKind', c.new_pay, 'specialisation', c.code,
    'durationMonths', '3 to 6', 'hoursPerWeek', 40),
  CASE
    WHEN c.new_pay = 'unpaid' AND c.old_pay = 'paid' THEN 'Internships are unpaid learning posts from 25 December 2026 and this post had no applicant; its approved stipend stays on record, not offered (owner''s decision H-1). 3 to 6 months, 40 hours a week, training included.'
    WHEN c.had_applicants THEN 'Kept paid: this internship had applicants when internships became unpaid, so their terms stand (owner''s decision H-1). 3 to 6 months, 40 hours a week, training included.'
    ELSE 'Internship terms: 3 to 6 months, 40 hours a week, training included (owner''s specification of 25 December 2026).' END,
  'owner-specification-hiring'
FROM changed c LEFT JOIN owner o ON true;
