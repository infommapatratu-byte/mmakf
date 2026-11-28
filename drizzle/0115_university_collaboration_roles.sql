-- University collaboration roles for MMAKF Globe.
--
-- Owner, 28 November 2026: "post a few C-level international roles as well
-- for universities overseas; the person can be pre-employed with that
-- organisation and foster collaboration or invitation (might be obliged to the
-- rules and regulations of the parent forum); he has to commit with
-- institutional approval (this is mid level)."
--
-- 28 posts, 28 openings, all abroad:
--   Chief Collaboration Officer, MMAKF Globe, for four regions (Americas from
--     New York, Europe from London, Middle East and Africa from Dubai,
--     Asia-Pacific from Singapore). C-suite contracts on the approved
--     international scale (0109, USD), reporting to the Chief Global Officer.
--     The holder may keep a university post with the institution's written
--     approval.
--   University Collaboration Lead, MMAKF Globe, in each of the 24 cities the
--     Globe teams target (0112): mid level, for staff ALREADY employed by a
--     university, who keep their post, start only with their institution's
--     written approval and stay bound by its rules. Pay to be confirmed: any
--     fee has to fit the employer's rules, so no figure is published.
--   No partnership with any institution is claimed.
--
-- Loads only where a super administrator exists (the earliest active one);
-- skips any post already live; every post has an audit entry.

WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "departments" ("code", "name")
SELECT v.code, v.name FROM owner CROSS JOIN (VALUES
  ('GLOBE', 'MMAKF Globe: institutions worldwide')
) AS v(code, name)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
),
roles ("key", dept, level, etype, arrangement, pay_rule, description, responsibilities, qualifications, experience, reports_to, stages, min_age, min_exp) AS (VALUES
  ('globe-chief-collaboration', 'GLOBE', 'c_suite', 'contract', 'hybrid', 'scale', 'Lead MMAKF Globe''s collaborations with the universities of a whole region at the level of their leadership: presidents, vice-chancellors, provosts and deans.

MMAKF Globe brings Karate-Do, self-defence, wellbeing and team-building programmes to universities, schools and institutes outside India, working in collaboration with each institution. This post opens those collaborations at the top of each university and sees that every agreement goes through the institution''s own approval process.', 'Open and keep relationships with university leaders across the region; agree the collaborations and invitations that the regional directors then run; bring in and support the region''s University Collaboration Leads, who work from inside their own universities; make sure every agreement follows each institution''s rules and the federation''s terms; report to the Chief Global Officer, MMAKF Globe', 'A postgraduate degree. You may keep a current university post, with your institution''s written approval; you then remain bound by its rules on outside work and on representing it.', 'At least 18 years, including 8 in senior roles in higher education, international partnerships or education services.', 'Chief Global Officer, MMAKF Globe', '["received","screening","documents","written","domain","group","technical","hr","leadership","background","final","offer","acceptance","onboarding"]', 40, 18),
  ('globe-university-collaboration-lead', 'GLOBE', 'specialist', 'consultant', 'remote', 'tbc', 'For academic or professional staff already employed by a university: help your university and MMAKF Globe build a collaboration, or invite MMAKF to teach there, alongside your current post.

You keep your job and your employer. The engagement starts only with your university''s written approval, and you stay bound by its rules on outside work, conflicts of interest and speaking for the institution. Any fee is agreed within those rules, which is why the pay is to be confirmed.', 'Introduce MMAKF Globe to the right offices at your university: sport, wellbeing, student affairs, or a department or college; help shape a proposal that fits your institution; see an invitation or collaboration through your institution''s own approval process; be MMAKF Globe''s contact at your university once a programme runs; report to the Regional Director, MMAKF Globe', 'Currently employed by a university in an academic or professional post. Written approval from your institution for this engagement, before you start.', 'At least 5 years working in higher education.', NULL, '["received","screening","documents","technical","hr","background","final","offer","acceptance","onboarding"]', 25, 5)
),
posts (ref, slug, "role", title, country, state, city, location, international, openings, covers, reports_to, dedupe) AS (VALUES
  ('MMAKF-VAC-2026-K2JX7E9Y', 'chief-collaboration-officer-mmakf-globe-americas-new-york-k2jx7e9y', 'globe-chief-collaboration', 'Chief Collaboration Officer, MMAKF Globe — Americas', 'United States', NULL, 'New York', 'New York, United States', true, 1, 'Covers North and Latin America, from New York.', NULL, 'chief collaboration officer mmakf globe americas|GLOBE|united states||new york|c_suite|contract'),
  ('MMAKF-VAC-2026-USLYFBIH', 'chief-collaboration-officer-mmakf-globe-europe-london-uslyfbih', 'globe-chief-collaboration', 'Chief Collaboration Officer, MMAKF Globe — Europe', 'United Kingdom', NULL, 'London', 'London, United Kingdom', true, 1, 'Covers the United Kingdom, Ireland and continental Europe, from London.', NULL, 'chief collaboration officer mmakf globe europe|GLOBE|united kingdom||london|c_suite|contract'),
  ('MMAKF-VAC-2026-0ZHX85HO', 'chief-collaboration-officer-mmakf-globe-middle-east-and-africa-dubai-0zhx85ho', 'globe-chief-collaboration', 'Chief Collaboration Officer, MMAKF Globe — Middle East and Africa', 'United Arab Emirates', NULL, 'Dubai', 'Dubai, United Arab Emirates', true, 1, 'Covers the Middle East and Africa, from Dubai.', NULL, 'chief collaboration officer mmakf globe middle east and africa|GLOBE|united arab emirates||dubai|c_suite|contract'),
  ('MMAKF-VAC-2026-HX5HDR9S', 'chief-collaboration-officer-mmakf-globe-asia-pacific-singapore-hx5hdr9s', 'globe-chief-collaboration', 'Chief Collaboration Officer, MMAKF Globe — Asia-Pacific', 'Singapore', NULL, 'Singapore', 'Singapore, Singapore', true, 1, 'Covers Asia and Oceania, from Singapore.', NULL, 'chief collaboration officer mmakf globe asia pacific|GLOBE|singapore||singapore|c_suite|contract'),
  ('MMAKF-VAC-2026-834C4YA6', 'university-collaboration-lead-mmakf-globe-boston-834c4ya6', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United States', NULL, 'Boston', 'Boston, United States', true, 1, 'Open to staff of a university in or near Boston.', 'Regional Director, MMAKF Globe — North America', 'university collaboration lead mmakf globe|GLOBE|united states||boston|specialist|consultant'),
  ('MMAKF-VAC-2026-N2XXEPPR', 'university-collaboration-lead-mmakf-globe-new-york-n2xxeppr', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United States', NULL, 'New York', 'New York, United States', true, 1, 'Open to staff of a university in or near New York.', 'Regional Director, MMAKF Globe — North America', 'university collaboration lead mmakf globe|GLOBE|united states||new york|specialist|consultant'),
  ('MMAKF-VAC-2026-Q1T4SKVF', 'university-collaboration-lead-mmakf-globe-san-francisco-q1t4skvf', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United States', NULL, 'San Francisco', 'San Francisco, United States', true, 1, 'Open to staff of a university in or near San Francisco.', 'Regional Director, MMAKF Globe — North America', 'university collaboration lead mmakf globe|GLOBE|united states||san francisco|specialist|consultant'),
  ('MMAKF-VAC-2026-IWA9JTAI', 'university-collaboration-lead-mmakf-globe-toronto-iwa9jtai', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Canada', NULL, 'Toronto', 'Toronto, Canada', true, 1, 'Open to staff of a university in or near Toronto.', 'Regional Director, MMAKF Globe — North America', 'university collaboration lead mmakf globe|GLOBE|canada||toronto|specialist|consultant'),
  ('MMAKF-VAC-2026-4FY173Z3', 'university-collaboration-lead-mmakf-globe-london-4fy173z3', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United Kingdom', NULL, 'London', 'London, United Kingdom', true, 1, 'Open to staff of a university in or near London.', 'Regional Director, MMAKF Globe — United Kingdom and Ireland', 'university collaboration lead mmakf globe|GLOBE|united kingdom||london|specialist|consultant'),
  ('MMAKF-VAC-2026-06PFW6SF', 'university-collaboration-lead-mmakf-globe-manchester-06pfw6sf', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United Kingdom', NULL, 'Manchester', 'Manchester, United Kingdom', true, 1, 'Open to staff of a university in or near Manchester.', 'Regional Director, MMAKF Globe — United Kingdom and Ireland', 'university collaboration lead mmakf globe|GLOBE|united kingdom||manchester|specialist|consultant'),
  ('MMAKF-VAC-2026-VZHL6FLX', 'university-collaboration-lead-mmakf-globe-edinburgh-vzhl6flx', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United Kingdom', NULL, 'Edinburgh', 'Edinburgh, United Kingdom', true, 1, 'Open to staff of a university in or near Edinburgh.', 'Regional Director, MMAKF Globe — United Kingdom and Ireland', 'university collaboration lead mmakf globe|GLOBE|united kingdom||edinburgh|specialist|consultant'),
  ('MMAKF-VAC-2026-3CH81GN1', 'university-collaboration-lead-mmakf-globe-dublin-3ch81gn1', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Ireland', NULL, 'Dublin', 'Dublin, Ireland', true, 1, 'Open to staff of a university in or near Dublin.', 'Regional Director, MMAKF Globe — United Kingdom and Ireland', 'university collaboration lead mmakf globe|GLOBE|ireland||dublin|specialist|consultant'),
  ('MMAKF-VAC-2026-RWGM0J60', 'university-collaboration-lead-mmakf-globe-paris-rwgm0j60', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'France', NULL, 'Paris', 'Paris, France', true, 1, 'Open to staff of a university in or near Paris.', 'Regional Director, MMAKF Globe — Europe', 'university collaboration lead mmakf globe|GLOBE|france||paris|specialist|consultant'),
  ('MMAKF-VAC-2026-I9DGK2Z8', 'university-collaboration-lead-mmakf-globe-munich-i9dgk2z8', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Germany', NULL, 'Munich', 'Munich, Germany', true, 1, 'Open to staff of a university in or near Munich.', 'Regional Director, MMAKF Globe — Europe', 'university collaboration lead mmakf globe|GLOBE|germany||munich|specialist|consultant'),
  ('MMAKF-VAC-2026-09J2DSEN', 'university-collaboration-lead-mmakf-globe-zurich-09j2dsen', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Switzerland', NULL, 'Zurich', 'Zurich, Switzerland', true, 1, 'Open to staff of a university in or near Zurich.', 'Regional Director, MMAKF Globe — Europe', 'university collaboration lead mmakf globe|GLOBE|switzerland||zurich|specialist|consultant'),
  ('MMAKF-VAC-2026-AENOTCKG', 'university-collaboration-lead-mmakf-globe-amsterdam-aenotckg', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Netherlands', NULL, 'Amsterdam', 'Amsterdam, Netherlands', true, 1, 'Open to staff of a university in or near Amsterdam.', 'Regional Director, MMAKF Globe — Europe', 'university collaboration lead mmakf globe|GLOBE|netherlands||amsterdam|specialist|consultant'),
  ('MMAKF-VAC-2026-VCLQSQVM', 'university-collaboration-lead-mmakf-globe-dubai-vclqsqvm', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'United Arab Emirates', NULL, 'Dubai', 'Dubai, United Arab Emirates', true, 1, 'Open to staff of a university in or near Dubai.', 'Regional Director, MMAKF Globe — Middle East and Africa', 'university collaboration lead mmakf globe|GLOBE|united arab emirates||dubai|specialist|consultant'),
  ('MMAKF-VAC-2026-F4XXXVO0', 'university-collaboration-lead-mmakf-globe-riyadh-f4xxxvo0', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Saudi Arabia', NULL, 'Riyadh', 'Riyadh, Saudi Arabia', true, 1, 'Open to staff of a university in or near Riyadh.', 'Regional Director, MMAKF Globe — Middle East and Africa', 'university collaboration lead mmakf globe|GLOBE|saudi arabia||riyadh|specialist|consultant'),
  ('MMAKF-VAC-2026-UPQJRX6R', 'university-collaboration-lead-mmakf-globe-johannesburg-upqjrx6r', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'South Africa', NULL, 'Johannesburg', 'Johannesburg, South Africa', true, 1, 'Open to staff of a university in or near Johannesburg.', 'Regional Director, MMAKF Globe — Middle East and Africa', 'university collaboration lead mmakf globe|GLOBE|south africa||johannesburg|specialist|consultant'),
  ('MMAKF-VAC-2026-UQY22PHO', 'university-collaboration-lead-mmakf-globe-singapore-uqy22pho', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Singapore', NULL, 'Singapore', 'Singapore, Singapore', true, 1, 'Open to staff of a university in or near Singapore.', 'Regional Director, MMAKF Globe — Asia', 'university collaboration lead mmakf globe|GLOBE|singapore||singapore|specialist|consultant'),
  ('MMAKF-VAC-2026-C8PDIJ9S', 'university-collaboration-lead-mmakf-globe-seoul-c8pdij9s', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'South Korea', NULL, 'Seoul', 'Seoul, South Korea', true, 1, 'Open to staff of a university in or near Seoul.', 'Regional Director, MMAKF Globe — Asia', 'university collaboration lead mmakf globe|GLOBE|south korea||seoul|specialist|consultant'),
  ('MMAKF-VAC-2026-HVE3M4C7', 'university-collaboration-lead-mmakf-globe-kuala-lumpur-hve3m4c7', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Malaysia', NULL, 'Kuala Lumpur', 'Kuala Lumpur, Malaysia', true, 1, 'Open to staff of a university in or near Kuala Lumpur.', 'Regional Director, MMAKF Globe — Asia', 'university collaboration lead mmakf globe|GLOBE|malaysia||kuala lumpur|specialist|consultant'),
  ('MMAKF-VAC-2026-7V5FN81S', 'university-collaboration-lead-mmakf-globe-bangkok-7v5fn81s', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Thailand', NULL, 'Bangkok', 'Bangkok, Thailand', true, 1, 'Open to staff of a university in or near Bangkok.', 'Regional Director, MMAKF Globe — Asia', 'university collaboration lead mmakf globe|GLOBE|thailand||bangkok|specialist|consultant'),
  ('MMAKF-VAC-2026-I63BZMUV', 'university-collaboration-lead-mmakf-globe-sydney-i63bzmuv', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Australia', NULL, 'Sydney', 'Sydney, Australia', true, 1, 'Open to staff of a university in or near Sydney.', 'Regional Director, MMAKF Globe — Oceania', 'university collaboration lead mmakf globe|GLOBE|australia||sydney|specialist|consultant'),
  ('MMAKF-VAC-2026-PI5GN1LF', 'university-collaboration-lead-mmakf-globe-melbourne-pi5gn1lf', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Australia', NULL, 'Melbourne', 'Melbourne, Australia', true, 1, 'Open to staff of a university in or near Melbourne.', 'Regional Director, MMAKF Globe — Oceania', 'university collaboration lead mmakf globe|GLOBE|australia||melbourne|specialist|consultant'),
  ('MMAKF-VAC-2026-B8HBIZ3D', 'university-collaboration-lead-mmakf-globe-auckland-b8hbiz3d', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'New Zealand', NULL, 'Auckland', 'Auckland, New Zealand', true, 1, 'Open to staff of a university in or near Auckland.', 'Regional Director, MMAKF Globe — Oceania', 'university collaboration lead mmakf globe|GLOBE|new zealand||auckland|specialist|consultant'),
  ('MMAKF-VAC-2026-6HY0BO3X', 'university-collaboration-lead-mmakf-globe-sao-paulo-6hy0bo3x', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Brazil', NULL, 'São Paulo', 'São Paulo, Brazil', true, 1, 'Open to staff of a university in or near São Paulo.', 'Regional Director, MMAKF Globe — Latin America', 'university collaboration lead mmakf globe|GLOBE|brazil||sao paulo|specialist|consultant'),
  ('MMAKF-VAC-2026-QU7PDA8M', 'university-collaboration-lead-mmakf-globe-mexico-city-qu7pda8m', 'globe-university-collaboration-lead', 'University Collaboration Lead, MMAKF Globe', 'Mexico', NULL, 'Mexico City', 'Mexico City, Mexico', true, 1, 'Open to staff of a university in or near Mexico City.', 'Regional Director, MMAKF Globe — Latin America', 'university collaboration lead mmakf globe|GLOBE|mexico||mexico city|specialist|consultant')
)
INSERT INTO "vacancies" (
  "reference", "title", "slug", "summary", "description", "requirements", "employment_type", "location", "openings",
  "responsibilities", "qualifications", "experience", "level", "country", "state", "city", "work_arrangement", "international",
  "salary_currency", "salary_min_minor", "salary_max_minor", "salary_period", "reports_to",
  "stages", "min_age", "min_experience_years", "required_grade", "dedupe_key",
  "department_id", "status", "published", "published_at", "salary_status", "salary_approved_by_user_id", "salary_approved_at",
  "created_by_user_id", "submitted_at", "approved_by_user_id", "approved_at", "authorization_ref", "proposal_note"
)
SELECT
  p.ref, p.title, p.slug, left(split_part(r.description, E'\n', 1) || ' ' || p.covers, 280), r.description || E'\n\n' || p.covers, r.qualifications, r.etype::employment_type, p.location, p.openings,
  r.responsibilities, r.qualifications, r.experience, r.level, p.country, p.state, p.city, r.arrangement, p.international,
  coalesce(pay.currency, 'USD'), pay.min_minor, pay.max_minor, pay.period, coalesce(p.reports_to, r.reports_to),
  r.stages::jsonb, r.min_age, r.min_exp, NULL, p.dedupe,
  (SELECT d.id FROM "departments" d WHERE d."code" = r.dept), 'open'::vacancy_status, true, now(),
  CASE WHEN pay.min_minor IS NOT NULL THEN 'approved' ELSE 'to_be_confirmed' END,
  CASE WHEN pay.min_minor IS NOT NULL THEN coalesce(pay.approved_by_user_id, owner.id) END,
  CASE WHEN pay.min_minor IS NOT NULL THEN coalesce(pay.approved_at, now()) END,
  owner.id, now(), owner.id, now(), 'Owner''s instruction, 28 November 2026 (university collaboration roles)', 'University collaboration roles drafted by Claude on the owner''s instruction of 28 November 2026: four regional chief collaboration officers on the approved international scale (USD), and a University Collaboration Lead in each MMAKF Globe city for staff already employed by a university, who keep their post, need their institution''s written approval and stay bound by its rules; their pay is to be confirmed within those rules.'
FROM owner CROSS JOIN posts p JOIN roles r ON r."key" = p."role"
LEFT JOIN LATERAL (
  SELECT s.min_minor, s.max_minor, s.currency, s.period, s.approved_by_user_id, s.approved_at
  FROM "recruitment_pay_scales" s
  WHERE r.pay_rule = 'scale' AND s.level = r.level AND s.status = 'approved'
    AND (s.department_code = r.dept OR s.department_code IS NULL)
    AND (s.applies_to = 'all' OR (p.international AND s.applies_to = 'international'))
  ORDER BY (p.international AND s.applies_to = 'international') DESC, (s.department_code IS NULL), s.id
  LIMIT 1
) pay ON true
WHERE NOT EXISTS (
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
  'University collaboration roles published on the owner''s instruction of 28 November 2026', 'owner-instruction-university-collaboration'
FROM owner CROSS JOIN "vacancies" v
WHERE v."authorization_ref" = 'Owner''s instruction, 28 November 2026 (university collaboration roles)'
  AND NOT EXISTS (SELECT 1 FROM "audit_events" a WHERE a."entity_type" = 'vacancy' AND a."entity_id" = v."id"::text AND a."authority" = 'owner-instruction-university-collaboration');
