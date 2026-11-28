-- Karate teaching posts: who may teach, what 2nd and 3rd Dan are paid, and Jamshedpur (owner, 28 November 2026).
--
-- "All karate instructors ... complete 3rd Dan and achieve 4th Dan or above for
-- specialist instructor, or other, keep more senior. Those who are 1st Dan, they
-- are not even allowed, and those who are 2nd or 3rd, their compensation is
-- 9–25k. Make sure of it, and put some positions of Jamshedpur also."
--
-- 1. A pay scale for 2nd and 3rd Dan Karate Instructors: ₹9,000–25,000 a month,
--    the owner's own figure, approved with this instruction.
-- 2. Every Karate Instructor post (one per district, 0110) takes 2nd Dan and
--    above and pays that scale. Its level becomes Executive, because
--    "specialist" is now the 4th Dan post.
-- 3. Every other karate teaching post needs 4th Dan or above: specialist,
--    trainer, head instructor, master trainer, examiner, technical director,
--    defensive tactics and MMAKF Globe instructors. A post that already asks for
--    more keeps its grade, and its pay is unchanged.
-- 4. Jamshedpur, published:
--      25 Karate Instructors
--       3 Specialist Karate Instructors
--       4 Women's Self-Defence Instructors
--       1 Cluster Head Instructor
--    The openings are Claude's starting figures for the owner's "some positions",
--    and the hiring desk can change them.
-- 5. A 1st Dan application to any teaching post is refused at the door
--    (src/db/workforce.ts applyForVacancy; src/lib/karate-grades.ts).
--
-- Like 0109–0112, this records each approval against the earliest active super
-- administrator, and does nothing on a database without one. Every statement is
-- idempotent.

WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
added AS (
  INSERT INTO "recruitment_pay_scales" ("level", "department_code", "applies_to", "currency", "min_minor", "max_minor", "period", "status", "proposed_by_user_id", "approved_by_user_id", "approved_at")
  SELECT 'executive', 'INSTRUCTION', 'all', 'INR', 900000, 2500000, 'month', 'approved', owner.id, owner.id, now()
  FROM owner
  WHERE NOT EXISTS (
    SELECT 1 FROM "recruitment_pay_scales" s
    WHERE s."level" = 'executive' AND s."department_code" = 'INSTRUCTION' AND s."applies_to" = 'all' AND s."status" = 'approved'
  )
  RETURNING "id"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'pay_scale', a."id"::text, 'approve',
  jsonb_build_object('status', 'approved', 'level', 'executive', 'department', 'INSTRUCTION', 'currency', 'INR', 'min_minor', 900000, 'max_minor', 2500000, 'period', 'month'),
  'Karate Instructors at 2nd and 3rd Dan: ₹9,000–25,000 a month, the owner''s instruction of 28 November 2026', 'owner-instruction-instructor-grades'
FROM owner CROSS JOIN added a;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
moved AS (
  UPDATE "vacancies" v SET
    "level" = 'executive',
    "required_grade" = '2nd Dan',
    "requirements" = 'Black belt, 2nd Dan (Nidan) or 3rd Dan (Sandan), from MMAKF or another recognised national federation. A first aid certificate. Police verification, since the post teaches children.',
    "qualifications" = 'Black belt, 2nd Dan (Nidan) or 3rd Dan (Sandan), from MMAKF or another recognised national federation. A first aid certificate. Police verification, since the post teaches children.',
    "salary_currency" = 'INR', "salary_min_minor" = 900000, "salary_max_minor" = 2500000, "salary_period" = 'month',
    "salary_status" = 'approved', "salary_approved_by_user_id" = owner.id, "salary_approved_at" = now(),
    "dedupe_key" = replace(v."dedupe_key", '|specialist|', '|executive|'),
    "updated_at" = now()
  FROM owner
  WHERE v."title" = 'Karate Instructor'
    AND v."status" NOT IN ('withdrawn', 'closed', 'filled')
    AND (v."required_grade" IS DISTINCT FROM '2nd Dan' OR v."salary_min_minor" IS DISTINCT FROM 900000
      OR v."salary_max_minor" IS DISTINCT FROM 2500000 OR v."level" IS DISTINCT FROM 'executive')
  RETURNING v."id", v."reference"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'vacancy', m."id"::text, 'update',
  jsonb_build_object('reference', m."reference", 'required_grade', '2nd Dan', 'level', 'executive', 'salary', 'INR 9,000–25,000 a month', 'salary_status', 'approved'),
  'Karate Instructors: 2nd Dan and above, ₹9,000–25,000 a month for 2nd and 3rd Dan; 1st Dan not accepted (owner, 28 November 2026)', 'owner-instruction-instructor-grades'
FROM owner CROSS JOIN moved m;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
raised AS (
  UPDATE "vacancies" v SET
    "required_grade" = '4th Dan',
    "qualifications" = regexp_replace(v."qualifications", 'Black belt,? \(?(1st|2nd|3rd) Dan( or above)?\)?', 'Black belt, 4th Dan or above', 'g'),
    "requirements" = regexp_replace(v."requirements", 'Black belt,? \(?(1st|2nd|3rd) Dan( or above)?\)?', 'Black belt, 4th Dan or above', 'g'),
    "updated_at" = now()
  FROM owner
  WHERE v."title" NOT IN ('Karate Instructor', 'Women''s Self-Defence Instructor')
    AND v."title" ~* '\m(instructors?|trainers?|coach(es)?|technical director|examiners?|sensei)\M'
    AND v."status" NOT IN ('withdrawn', 'closed', 'filled')
    AND (v."required_grade" IS NULL OR v."required_grade" ~* 'kyu$' OR v."required_grade" IN ('1st Dan', '2nd Dan', '3rd Dan'))
  RETURNING v."id", v."reference", v."title"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'vacancy', r."id"::text, 'update',
  jsonb_build_object('reference', r."reference", 'title', r."title", 'required_grade', '4th Dan'),
  'Specialist and more senior teaching posts: 4th Dan and above (owner, 28 November 2026)', 'owner-instruction-instructor-grades'
FROM owner CROSS JOIN raised r;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
posts (ref, slug, title, level, arrangement, openings, description, responsibilities, qualifications, experience, reports_to, min_age, min_exp, grade, dedupe) AS (VALUES
  ('MMAKF-VAC-2026-R9NPV3X6', 'karate-instructor-jamshedpur-r9npv3x6', 'Karate Instructor', 'executive', 'on_site', 25,
   'Teach Shotokan Karate-Do to children and adults in Jamshedpur, Jharkhand, to the federation''s syllabus, at MMAKF and affiliated classes.',
   'Teach classes to the federation syllabus; prepare students for gradings; keep attendance and fees in the MMAKF system; follow the federation safeguarding rules when teaching children; take part in federation events.',
   'Black belt, 2nd Dan (Nidan) or 3rd Dan (Sandan), from MMAKF or another recognised national federation. A first aid certificate. Police verification, since the post teaches children.',
   'At least 2 years teaching karate.', 'Cluster Head Instructor', 18, 2, '2nd Dan',
   'karate instructor|INSTRUCTION|india|jharkhand|jamshedpur|executive|contract'),
  ('MMAKF-VAC-2026-FLRUP4VY', 'specialist-karate-instructor-jamshedpur-flrup4vy', 'Specialist Karate Instructor', 'specialist', 'on_site', 3,
   'Teach advanced Shotokan Karate-Do in Jamshedpur, Jharkhand: senior grades, kata and kumite specialists, competition squads and black belt preparation.',
   'Teach senior grades and competition squads; prepare students for Dan gradings; coach kata and kumite to WKF rules; support the instructors of the city; take part in federation events and gradings.',
   'Black belt, 4th Dan (Yondan) or above, from MMAKF or another recognised national federation. A first aid certificate. Police verification, since the post teaches children.',
   'At least 10 years teaching karate.', 'State Technical Director', 25, 10, '4th Dan',
   'specialist karate instructor|INSTRUCTION|india|jharkhand|jamshedpur|specialist|contract'),
  ('MMAKF-VAC-2026-XCUEJRP2', 'womens-self-defence-instructor-jamshedpur-xcuejrp2', 'Women''s Self-Defence Instructor', 'executive', 'on_site', 4,
   'Teach the Women''s Wing self-defence programmes in Jamshedpur, Jharkhand: women-only batches, premium small batches of at most six, and the 12-week curriculum in schools and colleges.',
   'Teach women-only batches to the federation''s self-defence curriculum; run premium small batches; teach in partner schools and colleges; keep attendance in the MMAKF system; follow the federation safeguarding rules.',
   'A woman instructor, for women-only batches. Black belt, 2nd Dan (Nidan) or 3rd Dan (Sandan), from MMAKF or another recognised national federation. A first aid certificate. Police verification.',
   'At least 2 years teaching karate or self-defence.', 'Cluster Head Instructor', 18, 2, '2nd Dan',
   'women''s self-defence instructor|INSTRUCTION|india|jharkhand|jamshedpur|executive|contract'),
  ('MMAKF-VAC-2026-EST5S48S', 'cluster-head-instructor-jamshedpur-est5s48s', 'Cluster Head Instructor', 'team_lead', 'field', 1,
   'Lead Jamshedpur''s karate instructors: their teaching, their timetables and their students'' progress.',
   'Observe and coach the city''s instructors; keep teaching to the federation syllabus; prepare students for gradings; cover classes when needed; report on every class to the district manager.',
   'Black belt, 4th Dan or above; an instructor qualification; a first aid certificate; police verification, since the post works with children.',
   'At least 5 years teaching karate.', 'District Manager', 23, 5, '4th Dan',
   'cluster head instructor|INSTRUCTION|india|jharkhand|jamshedpur|team_lead|contract')
)
INSERT INTO "vacancies" (
  "reference", "title", "slug", "summary", "description", "requirements", "employment_type", "location",
  "openings", "responsibilities", "qualifications", "experience", "level", "country", "state", "city",
  "work_arrangement", "international", "salary_currency", "salary_min_minor", "salary_max_minor", "salary_period", "reports_to",
  "stages", "min_age", "min_experience_years", "required_grade", "dedupe_key",
  "department_id", "status", "published", "published_at", "salary_status", "salary_approved_by_user_id", "salary_approved_at",
  "created_by_user_id", "submitted_at", "approved_by_user_id", "approved_at", "authorization_ref", "proposal_note"
)
SELECT
  p.ref, p.title, p.slug, left(p.description, 280), p.description, p.qualifications, 'contract'::employment_type, 'Jamshedpur, Jharkhand, India',
  p.openings, p.responsibilities, p.qualifications, p.experience, p.level, 'India', 'Jharkhand', 'Jamshedpur',
  p.arrangement, false, coalesce(pay.currency, 'INR'), pay.min_minor, pay.max_minor, pay.period, p.reports_to,
  '["received","screening","documents","practical","technical","background","final","offer","acceptance","onboarding"]'::jsonb, p.min_age, p.min_exp, p.grade, p.dedupe,
  (SELECT d.id FROM "departments" d WHERE d."code" = 'INSTRUCTION'), 'open'::vacancy_status, true, now(),
  CASE WHEN pay.min_minor IS NOT NULL THEN 'approved' ELSE 'to_be_confirmed' END,
  CASE WHEN pay.min_minor IS NOT NULL THEN coalesce(pay.approved_by_user_id, owner.id) END,
  CASE WHEN pay.min_minor IS NOT NULL THEN coalesce(pay.approved_at, now()) END,
  owner.id, now(), owner.id, now(), 'Owner''s instruction, 28 November 2026 (Jamshedpur)',
  'Jamshedpur posts on the owner''s instruction of 28 November 2026 ("put some positions of Jamshedpur also"). Openings are Claude''s starting figures; the desk can change them.'
FROM owner CROSS JOIN posts p
LEFT JOIN LATERAL (
  SELECT s.min_minor, s.max_minor, s.currency, s.period, s.approved_by_user_id, s.approved_at
  FROM "recruitment_pay_scales" s
  WHERE s.level = p.level AND s.status = 'approved' AND s.applies_to = 'all'
    AND (s.department_code = 'INSTRUCTION' OR s.department_code IS NULL)
  ORDER BY (s.department_code IS NULL), s.id
  LIMIT 1
) pay ON true
WHERE (SELECT d.id FROM "departments" d WHERE d."code" = 'INSTRUCTION') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "vacancies" x WHERE x."dedupe_key" = p.dedupe AND x."status" NOT IN ('withdrawn', 'closed', 'filled')
  );
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'vacancy', v."id"::text, 'approve',
  jsonb_build_object('action', 'publish', 'status', 'open', 'reference', v."reference", 'openings', v."openings", 'published', true),
  'Jamshedpur posts published on the owner''s instruction of 28 November 2026', 'owner-instruction-jamshedpur'
FROM owner CROSS JOIN "vacancies" v
WHERE v."authorization_ref" = 'Owner''s instruction, 28 November 2026 (Jamshedpur)'
  AND NOT EXISTS (SELECT 1 FROM "audit_events" a WHERE a."entity_type" = 'vacancy' AND a."entity_id" = v."id"::text AND a."authority" = 'owner-instruction-jamshedpur');
