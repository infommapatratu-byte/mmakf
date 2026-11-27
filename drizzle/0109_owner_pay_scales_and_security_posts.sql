-- The owner's pay scales and the 200 security posts, published.
--
-- Owner, 27 November 2026: "put the Indian best salary and global best salary,
-- publish that and deploy — I approve the pay scale beforehand."
--
-- WHAT THIS LOADS, ONCE, AND ONLY WHERE A SUPER ADMINISTRATOR EXISTS to
-- record the approval against (the earliest active one — the owner's own
-- account). A fresh database (tests, a new deployment) gets nothing.
--   · Pay scales, approved: India's best for karate instructors (specialist)
--     and for security posts by level (INR); the world's best for
--     international posts at every level (USD a year). Ranges sit at the top
--     of published market data, November 2026: AmbitionBox and Payscale
--     (India: personal security officer up to ~INR 10-16 lakh a year; cyber
--     security specialist up to ~INR 28-42 lakh at top payers; head of
--     security up to ~INR 42-49 lakh; chief security officer up to ~INR 90
--     lakh; karate instructor postings INR 20,000-30,000 a month), the US
--     Bureau of Labor Statistics (chief executives' median USD 206,420, May
--     2024), Glassdoor and AIJobs.net (US directors USD 117,000-205,000; median
--     USD 196,500), and Gulf close-protection postings (AED 25,000-32,000 a
--     month). Changeable at Admin -> Recruitment -> Pay scales.
--   · The eleven security posts (200 openings), approved and published, each
--     with its own India's-best pay, approved. Wording drafted by Claude;
--     proposal_note says so to the office (never on the public page).
--   · An audit row and a feed event for each publication.
-- Idempotent: a post already live with the same title and place is skipped,
-- and a scale that exists is left alone.

WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "departments" ("code", "name")
SELECT 'SECURITY', 'Security, protection and risk' FROM owner
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "recruitment_pay_scales" ("level", "department_code", "applies_to", "currency", "min_minor", "max_minor", "period", "status", "proposed_by_user_id", "approved_by_user_id", "approved_at")
SELECT v.level, v.dept, v.applies, v.cur, v.lo, v.hi, v.per, 'approved', owner.id, owner.id, now()
FROM owner CROSS JOIN (VALUES
  ('specialist', 'INSTRUCTION', 'all', 'INR', 4000000, 7000000, 'month'),
  ('entry', 'SECURITY', 'all', 'INR', 3000000, 4000000, 'month'),
  ('executive', 'SECURITY', 'all', 'INR', 4500000, 6500000, 'month'),
  ('specialist', 'SECURITY', 'all', 'INR', 120000000, 420000000, 'year'),
  ('team_lead', 'SECURITY', 'all', 'INR', 6000000, 9000000, 'month'),
  ('manager', 'SECURITY', 'all', 'INR', 280000000, 450000000, 'year'),
  ('director', 'SECURITY', 'all', 'INR', 500000000, 750000000, 'year'),
  ('c_suite', 'SECURITY', 'all', 'INR', 800000000, 1200000000, 'year'),
  ('internship', NULL, 'international', 'USD', 300000, 450000, 'month'),
  ('entry', NULL, 'international', 'USD', 5500000, 8000000, 'year'),
  ('executive', NULL, 'international', 'USD', 7000000, 10000000, 'year'),
  ('specialist', NULL, 'international', 'USD', 10000000, 16000000, 'year'),
  ('team_lead', NULL, 'international', 'USD', 11000000, 17000000, 'year'),
  ('manager', NULL, 'international', 'USD', 14000000, 20000000, 'year'),
  ('director', NULL, 'international', 'USD', 19000000, 28000000, 'year'),
  ('vp', NULL, 'international', 'USD', 25000000, 38000000, 'year'),
  ('c_suite', NULL, 'international', 'USD', 35000000, 60000000, 'year'),
  ('consultant', NULL, 'international', 'USD', 12000000, 20000000, 'year')
) AS v(level, dept, applies, cur, lo, hi, per)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "vacancies" (
  "reference", "title", "slug", "summary", "description", "requirements", "employment_type", "location",
  "openings", "responsibilities", "qualifications", "experience", "skills", "level", "country", "state", "city",
  "work_arrangement", "international", "salary_currency", "salary_min_minor", "salary_max_minor", "salary_period", "reports_to",
  "stages", "min_age", "min_experience_years", "required_grade", "dedupe_key",
  "department_id", "status", "published", "published_at", "salary_status", "salary_approved_by_user_id", "salary_approved_at",
  "created_by_user_id", "submitted_at", "approved_by_user_id", "approved_at", "authorization_ref", "proposal_note"
)
SELECT
  v.ref, v.title, v.slug, v.summary, v.description, v.requirements, v.etype::employment_type, v.location,
  v.openings, v.responsibilities, v.qualifications, v.experience, v.skills, v.level, v.country, v.state, v.city,
  v.arrangement, v.international, v.cur, v.lo, v.hi, v.per, v.reports_to,
  v.stages::jsonb, v.min_age, v.min_exp, v.grade, v.dedupe,
  (SELECT id FROM "departments" WHERE "code" = 'SECURITY'), 'open'::vacancy_status, true, now(), 'approved', owner.id, now(),
  owner.id, now(), owner.id, now(), 'Owner''s instruction, 27 November 2026', 'Wording drafted by Claude; pay set at the top of India''s market from published salary data; published on the owner''s instruction of 27 November 2026, which approved the pay in advance.'
FROM owner CROSS JOIN (VALUES
  ('MMAKF-VAC-2026-CFGPBKP3', 'Security Officer — Events and Venues', 'security-officer-events-and-venues-india-cfgpbkp3', 'Keep athletes, officials, children and spectators safe at MMAKF championships, gradings, camps and seminars across India: access control, crowd management, accreditation checks and first response.', 'Keep athletes, officials, children and spectators safe at MMAKF championships, gradings, camps and seminars across India: access control, crowd management, accreditation checks and first response.', 'Class 10 or above. Private security training as the Private Security Agencies (Regulation) Act, 2005 requires (or completed before deployment). Physically fit, passing a medical check. Police verification.', 'contract', 'India', 100, 'Control entry and accreditation at venues; manage crowds and queues; patrol the venue and report hazards; give first aid and call the emergency services; follow the federation''s safeguarding rules around children; write incident reports.', 'Class 10 or above. Private security training as the Private Security Agencies (Regulation) Act, 2005 requires (or completed before deployment). Physically fit, passing a medical check. Police verification.', 'None required; service in the armed forces, the central armed police forces, the state police or a licensed security agency is preferred.', 'Crowd management; first aid; clear communication in Hindi and English (a regional language is an advantage).', 'entry', 'India', NULL, NULL, 'field', false, 'INR', 3000000, 4000000, 'month', 'Security Supervisor', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 18, 0, NULL, 'security officer events and venues|SECURITY|india|||entry|contract'),
  ('MMAKF-VAC-2026-CMCC7BRC', 'Senior Security Officer', 'senior-security-officer-india-cmcc7brc', 'Lead a post or a gate at federation events and venues, brief the officers on it, and handle incidents until they are resolved.', 'Lead a post or a gate at federation events and venues, brief the officers on it, and handle incidents until they are resolved.', 'Class 12 or above. Private security training certificate. First aid certificate. Police verification.', 'contract', 'India', 40, 'Brief and position security officers; run accreditation and searches at entry points; handle incidents and medical emergencies; liaise with venue staff and the local police; keep the shift log.', 'Class 12 or above. Private security training certificate. First aid certificate. Police verification.', 'At least 3 years of service in the armed forces, the central armed police forces, the state police or a licensed security agency.', 'Leading a small team; incident handling; de-escalation; first aid.', 'executive', 'India', NULL, NULL, 'field', false, 'INR', 4500000, 6500000, 'month', 'Security Supervisor', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 21, 3, NULL, 'senior security officer|SECURITY|india|||executive|contract'),
  ('MMAKF-VAC-2026-KXQXJ2FH', 'Close Protection Officer', 'close-protection-officer-india-kxqxj2fh', 'Protect dignitaries, guests and athletes at federation events and while they travel: route planning, advance work and close protection.', 'Protect dignitaries, guests and athletes at federation events and while they travel: route planning, advance work and close protection.', 'Close protection training from a recognised institution. Advanced (trauma) first aid. A clean driving licence; advanced driving is an advantage. Where a post is armed, an arms licence under the Arms Act, 1959 (21 and over).', 'fixed_term', 'India', 20, 'Plan routes and venues in advance; protect the people in your charge in public and in transit; assess and avoid threats; coordinate with event security and the local police; brief the team and write reports.', 'Close protection training from a recognised institution. Advanced (trauma) first aid. A clean driving licence; advanced driving is an advantage. Where a post is armed, an arms licence under the Arms Act, 1959 (21 and over).', 'At least 5 years in a special forces unit, an elite VIP or national protection group, the national security forces, or close protection for a licensed agency.', 'Threat assessment; advance planning; defensive driving; de-escalation; unarmed defensive tactics.', 'specialist', 'India', NULL, NULL, 'field', false, 'INR', 9000000, 14000000, 'month', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 23, 5, NULL, 'close protection officer|SECURITY|india|||specialist|fixed_term'),
  ('MMAKF-VAC-2026-F8ZTXG97', 'Security Supervisor (Shift Lead)', 'security-supervisor-shift-lead-india-f8ztxg97', 'Run security for a shift at a federation event or venue: deployment, briefings, radio control and incident command.', 'Run security for a shift at a federation event or venue: deployment, briefings, radio control and incident command.', 'Graduate preferred. Private security supervisor training. First aid certificate.', 'permanent', 'India', 15, 'Deploy and brief the shift; run radio control; command incidents and evacuations; check that safeguarding rules are kept; report to the security manager after each event.', 'Graduate preferred. Private security supervisor training. First aid certificate.', 'At least 6 years of service in the armed forces, the central armed police forces, the state police or a licensed security agency, including 2 years leading a team.', 'Incident command; deployment planning; radio procedure; report writing.', 'team_lead', 'India', NULL, NULL, 'field', false, 'INR', 6000000, 9000000, 'month', 'Regional Security Manager', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 25, 6, NULL, 'security supervisor shift lead|SECURITY|india|||team_lead|permanent'),
  ('MMAKF-VAC-2026-N99SQY8A', 'Intelligence and Risk Analyst', 'intelligence-and-risk-analyst-jharkhand-n99sqy8a', 'Assess risks to federation events, people and reputation from open sources and lawful information: venue and travel risk, crowd and weather risk, threats reported to the federation, and integrity risks such as match-fixing.', 'Assess risks to federation events, people and reputation from open sources and lawful information: venue and travel risk, crowd and weather risk, threats reported to the federation, and integrity risks such as match-fixing.', 'Graduate. Training in intelligence analysis or risk assessment.', 'permanent', 'Jharkhand, India', 8, 'Write risk assessments for events and travel; monitor open sources for threats to federation people and events; brief the security team before each event; keep the risk register; work only within the law, with no surveillance of any person.', 'Graduate. Training in intelligence analysis or risk assessment.', 'At least 4 years as an analyst in a national intelligence service, the police, the armed forces or a corporate risk team.', 'Open-source research; clear written assessments; discretion; data protection.', 'specialist', 'India', 'Jharkhand', NULL, 'hybrid', false, 'INR', 150000000, 280000000, 'year', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 23, 4, NULL, 'intelligence and risk analyst|SECURITY|india|jharkhand||specialist|permanent'),
  ('MMAKF-VAC-2026-TM2ET8AN', 'Investigations Officer (Integrity)', 'investigations-officer-integrity-jharkhand-tm2et8an', 'Investigate complaints about competition integrity, safeguarding and misconduct for the federation''s disciplinary process, by lawful means and with fair process.', 'Investigate complaints about competition integrity, safeguarding and misconduct for the federation''s disciplinary process, by lawful means and with fair process.', 'Graduate; law or criminology preferred. Training in investigation.', 'permanent', 'Jharkhand, India', 5, 'Take and record complaints; gather evidence lawfully; interview witnesses with due care for children; write findings for the disciplinary panel; refer crimes to the police.', 'Graduate; law or criminology preferred. Training in investigation.', 'At least 5 years of investigation in the police, a regulator, a sports body or a corporate integrity team.', 'Interviewing; evidence handling; report writing; confidentiality.', 'specialist', 'India', 'Jharkhand', NULL, 'hybrid', false, 'INR', 120000000, 240000000, 'year', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 25, 5, NULL, 'investigations officer integrity|SECURITY|india|jharkhand||specialist|permanent'),
  ('MMAKF-VAC-2026-QZTWA3VD', 'Cyber Security Specialist', 'cyber-security-specialist-remote-qztwa3vd', 'Protect the federation''s website, member records and payments: monitoring, incident response, access reviews and security testing of the federation''s own systems.', 'Protect the federation''s website, member records and payments: monitoring, incident response, access reviews and security testing of the federation''s own systems.', 'Degree in computing or a recognised security certification.', 'permanent', 'Remote, India', 5, 'Monitor systems and respond to incidents; review who has access to what; test the federation''s own systems and fix what is found; train staff to spot phishing; keep records of incidents.', 'Degree in computing or a recognised security certification.', 'At least 3 years in information security.', 'Incident response; web application security; cloud security; clear reporting.', 'specialist', 'India', NULL, NULL, 'remote', false, 'INR', 220000000, 420000000, 'year', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 21, 3, NULL, 'cyber security specialist|SECURITY|india|||specialist|permanent'),
  ('MMAKF-VAC-2026-SA0YKC84', 'Defensive Tactics Instructor (Security Team)', 'defensive-tactics-instructor-security-team-india-sa0ykc84', 'Train the federation''s security staff in unarmed defensive tactics, lawful restraint and de-escalation.', 'Train the federation''s security staff in unarmed defensive tactics, lawful restraint and de-escalation.', 'Black belt (1st Dan or above). An instructor qualification. First aid certificate.', 'contract', 'India', 3, 'Plan and teach defensive-tactics training; assess each officer; teach de-escalation and the legal limits on the use of force; keep training records.', 'Black belt (1st Dan or above). An instructor qualification. First aid certificate.', 'At least 5 years teaching martial arts or defensive tactics, preferably to the armed forces, police or security staff.', 'Teaching adults; safe training practice; de-escalation.', 'specialist', 'India', NULL, NULL, 'field', false, 'INR', 7000000, 11000000, 'month', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 25, 5, '1st Dan', 'defensive tactics instructor security team|SECURITY|india|||specialist|contract'),
  ('MMAKF-VAC-2026-8WB2CP92', 'Regional Security Manager', 'regional-security-manager-india-8wb2cp92', 'Lead security for federation events across a region: planning, staffing, contractors and liaison with the police and venues.', 'Lead security for federation events across a region: planning, staffing, contractors and liaison with the police and venues.', 'Graduate. Security management training.', 'permanent', 'India', 2, 'Plan security for every event in the region; recruit and roster staff; manage licensed security contractors; liaise with the police and venue owners; review incidents and improve plans.', 'Graduate. Security management training.', 'At least 10 years of service in the armed forces, the central armed police forces, the state police or a licensed security agency, including 4 years managing operations.', 'Event security planning; contractor management; budgeting; liaison.', 'manager', 'India', NULL, NULL, 'field', false, 'INR', 280000000, 450000000, 'year', 'Head of Security', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 30, 10, NULL, 'regional security manager|SECURITY|india|||manager|permanent'),
  ('MMAKF-VAC-2026-76FH3FFF', 'Head of Security', 'head-of-security-jharkhand-76fh3fff', 'Run the federation''s security function nationally: events, protection, risk, investigations and cyber security.', 'Run the federation''s security function nationally: events, protection, risk, investigations and cyber security.', 'Graduate; postgraduate preferred.', 'permanent', 'Jharkhand, India', 1, 'Lead the security managers and specialists; own the security plans and the risk register; set training and conduct standards; report to the federation''s leadership.', 'Graduate; postgraduate preferred.', 'At least 15 years in security, including senior command in the armed forces, a national protection force, the police or a national intelligence service.', 'Leadership; security strategy; crisis management; working with government agencies.', 'director', 'India', 'Jharkhand', NULL, 'hybrid', false, 'INR', 500000000, 750000000, 'year', 'Chief Security Officer', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 35, 15, NULL, 'head of security|SECURITY|india|jharkhand||director|permanent'),
  ('MMAKF-VAC-2026-55JZB18C', 'Chief Security Officer', 'chief-security-officer-jharkhand-55jzb18c', 'The federation''s senior officer for security, safety and integrity, accountable to the Chief Executive.', 'The federation''s senior officer for security, safety and integrity, accountable to the Chief Executive.', 'Graduate; postgraduate preferred.', 'permanent', 'Jharkhand, India', 1, 'Set the federation''s security policy; oversee protection, risk, investigations and cyber security; advise the leadership; represent the federation to government and law enforcement.', 'Graduate; postgraduate preferred.', 'At least 20 years, including senior command in the armed forces, a national protection or security force, a national intelligence service or the police.', 'Executive leadership; governance; crisis leadership; integrity.', 'c_suite', 'India', 'Jharkhand', NULL, 'hybrid', false, 'INR', 800000000, 1200000000, 'year', 'Chief Executive Officer', '["received","screening","documents","practical","technical","background","hr","final","offer","acceptance","onboarding"]', 40, 20, NULL, 'chief security officer|SECURITY|india|jharkhand||c_suite|permanent')
) AS v(ref, title, slug, summary, description, requirements, etype, location,
       openings, responsibilities, qualifications, experience, skills, level, country, state, city,
       arrangement, international, cur, lo, hi, per, reports_to,
       stages, min_age, min_exp, grade, dedupe)
WHERE NOT EXISTS (
  SELECT 1 FROM "vacancies" x WHERE x."dedupe_key" = v.dedupe AND x."status" NOT IN ('withdrawn', 'closed', 'filled')
);
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'vacancy', v."id"::text, 'approve',
  jsonb_build_object('action', 'publish', 'status', 'open', 'reference', v."reference", 'published', true, 'salaryApproved', true),
  'Approved and published on the owner''s instruction of 27 November 2026, which approved the pay in advance', 'owner-instruction'
FROM owner CROSS JOIN "vacancies" v
WHERE v."reference" IN ('MMAKF-VAC-2026-CFGPBKP3', 'MMAKF-VAC-2026-CMCC7BRC', 'MMAKF-VAC-2026-KXQXJ2FH', 'MMAKF-VAC-2026-F8ZTXG97', 'MMAKF-VAC-2026-N99SQY8A', 'MMAKF-VAC-2026-TM2ET8AN', 'MMAKF-VAC-2026-QZTWA3VD', 'MMAKF-VAC-2026-SA0YKC84', 'MMAKF-VAC-2026-8WB2CP92', 'MMAKF-VAC-2026-76FH3FFF', 'MMAKF-VAC-2026-55JZB18C')
  AND NOT EXISTS (SELECT 1 FROM "audit_events" a WHERE a."entity_type" = 'vacancy' AND a."entity_id" = v."id"::text AND a."authority" = 'owner-instruction');
--> statement-breakpoint
WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)
INSERT INTO "domain_events" ("event_type", "entity_type", "entity_id", "payload", "classification", "actor_user_id", "actor_label", "occurred_at", "published_at")
SELECT 'VACANCY_PUBLISHED', 'vacancy', v."id"::text, jsonb_build_object('reference', v."reference", 'title', v."title"), 'official', owner.id, owner.email, now(), now()
FROM owner CROSS JOIN "vacancies" v
WHERE v."reference" IN ('MMAKF-VAC-2026-CFGPBKP3', 'MMAKF-VAC-2026-CMCC7BRC', 'MMAKF-VAC-2026-KXQXJ2FH', 'MMAKF-VAC-2026-F8ZTXG97', 'MMAKF-VAC-2026-N99SQY8A', 'MMAKF-VAC-2026-TM2ET8AN', 'MMAKF-VAC-2026-QZTWA3VD', 'MMAKF-VAC-2026-SA0YKC84', 'MMAKF-VAC-2026-8WB2CP92', 'MMAKF-VAC-2026-76FH3FFF', 'MMAKF-VAC-2026-55JZB18C')
  AND NOT EXISTS (SELECT 1 FROM "domain_events" d WHERE d."event_type" = 'VACANCY_PUBLISHED' AND d."entity_id" = v."id"::text);
