// Writes drizzle/0151_internship_listings.sql from the role map: one internship
// listing of 8 seats for every MMAKF specialisation that takes interns
// (src/data/hiring/role-map.ts; owner's specification of 25 December 2026,
// Hiring.md, and decision H-1 in docs/hiring/CHECKLIST.md).
//
//   node scripts/hiring/internship-listings.mjs          write the migration
//   node scripts/hiring/internship-listings.mjs --check  exit 1 if it is stale
//
// Each listing is created SUBMITTED FOR APPROVAL, unpublished and unpaid, with
// no supervisor named: an approver approves it, names the person who
// supervises it and confirms its work, supervision, budget and compliance
// before it can be published (src/lib/hiring/policy.ts). Nothing here is an
// opening until then.
//
// The output is deterministic: the same map always writes the same file, and
// each listing's reference is derived from its specialisation's code, so a
// listing keeps its reference and address however often this is run.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const OUT = path.join(root, 'drizzle', '0151_internship_listings.sql');

const map = await import(pathToFileURL(path.join(root, 'src', 'data', 'hiring', 'role-map.ts')).href);

// ─── The same small rules the desk uses (src/db/recruitment.ts) ──────────────

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32, as src/lib/refs.ts
const key = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slugify = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const SMALL = new Set(['and', 'of', 'the', 'for', 'in', 'on', 'to', 'a', 'an', 'with', 'or', 'by', 'at']);
const titleCase = (s) => s.split(' ').map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
// A capitalised word loses its capital; an acronym (HR, MMAKF, WKF) keeps it.
const lowerFirst = (s) => (/^(?:[A-Z][a-z]|A\s)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const sentence = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// A value with a line break is written as an escape string (E'…\n…'), so the
// SQL means the same whatever line endings a checkout gives the file.
const q = (v) => {
  if (v == null) return 'NULL';
  const t = String(v).replace(/'/g, "''");
  return t.includes('\n') ? `E'${t.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}'` : `'${t}'`;
};

/** A stable reference for a specialisation's listing. */
export function listingReference(code) {
  const h = createHash('sha256').update(`mmakf-internship-listing:${code}`).digest();
  let out = '';
  for (let i = 0; i < 8; i++) out += ALPHABET[h[i] % ALPHABET.length];
  return `MMAKF-VAC-2026-${out}`;
}

/** Interns in a department that works with children are background-checked too. */
const CHILD_FACING = new Set(['SECURITY', 'INSTRUCTION', 'OFFICIALS']);
export function internshipStages(departmentCode) {
  return CHILD_FACING.has(departmentCode)
    ? ['received', 'screening', 'documents', 'hr', 'background', 'final', 'offer', 'acceptance', 'onboarding']
    : ['received', 'screening', 'documents', 'hr', 'final', 'offer', 'acceptance', 'onboarding'];
}

// Each part of a listing says one thing once. The work and what it achieves
// are its responsibilities; what is taught and the task that shows it are its
// learning goals; how good work is judged points back to both. The 40 hours,
// the length, the reviews and the completion record are the policy's
// (src/lib/hiring/policy.ts INTERNSHIP_TERMS) and are shown beside them.

/** The work: beside whom, on what, and what it achieves. One per line. */
export function responsibilitiesFor(role, supervisor) {
  return [
    `Work beside the ${supervisor.includes(',') ? `${supervisor},` : supervisor} on ${lowerFirst(role.name)}.`,
    ...role.outcomes.map((o) => upperFirst(sentence(o))),
  ].join('\n');
}

/** Learning goals: what is taught, and the task that shows it was learnt. */
export function learningGoalsFor(role) {
  return [
    `Learn: ${lowerFirst(sentence(role.training))}`,
    `Show it: ${lowerFirst(sentence(role.assessment))}`,
  ].join('\n');
}

/**
 * What a listing calls each department, short: "in MMAKF's finance team". The
 * register's full names ("Programmes for corporates, government and
 * institutions") are too long for one line on a careers card.
 */
const TEAM = {
  HR: 'HR', ADMIN: 'administration', FINANCE: 'finance', LEGAL: 'legal and compliance', ANALYTICS: 'analytics',
  IT: 'technology', AI: 'AI and research', EDUCATION: 'education and training', SPORTSCI: 'sports science',
  INSTRUCTION: 'karate instruction', OFFICIALS: 'officiating', EVENTS: 'events', INTERNATIONAL: 'international relations',
  COMMS: 'communications', PARTNERSHIPS: 'partnerships', PROCUREMENT: 'procurement', FACILITIES: 'facilities',
  MEDICAL: 'athlete welfare', REGIONAL: 'regional administration', SECURITY: 'security', SALES: 'sales',
  PROGRAMMES: 'programmes', GOVT: 'government relations',
};
export function teamOf(d) {
  if (d.code === 'GLOBE') return 'with MMAKF Globe';
  if (!TEAM[d.code]) throw new Error(`No short team name for department ${d.code}: add it to TEAM in scripts/hiring/internship-listings.mjs.`);
  return `in MMAKF's ${TEAM[d.code]} team`;
}

/** How good work is judged: against the work and the task above, by the supervisor. */
export const LISTING_ACCEPTANCE = 'Your supervisor judges your part in the responsibilities above, and the “Show it” task under What you learn.';

/** When the 40 hours are worked. */
export const LISTING_SCHEDULE = 'In weekly slots you propose when you apply and agree with your supervisor before you start.';

export function listingRows() {
  return map.internshipSpecialisations().map((r) => {
    const d = r.department;
    const ref = listingReference(r.code);
    const title = `${titleCase(r.name)} Intern`;
    const place = d.city || d.state || (d.arrangement === 'remote' ? 'remote' : 'India');
    const location = [d.city, d.state, d.arrangement === 'remote' ? 'Remote' : null, 'India'].filter(Boolean).join(', ');
    // One sentence: the card and the page already say unpaid, 3 to 6 months and 40 hours.
    const description = `Learn ${lowerFirst(r.name)} ${teamOf(d)}, on real work, with a named supervisor.`;
    return {
      code: r.code,
      dept: d.code,
      deptName: d.name,
      ref,
      title,
      slug: `${slugify(title)}-${slugify(place)}-${ref.slice(-8).toLowerCase()}`,
      summary: description.slice(0, 280),
      description,
      location,
      responsibilities: responsibilitiesFor(r, d.supervisor),
      qualifications: 'None required: the internship teaches the work.',
      experience: 'No experience needed.',
      skills: r.skills.join('; '),
      state: d.state,
      city: d.city,
      arrangement: d.arrangement,
      reportsTo: d.supervisor,
      stages: internshipStages(d.code),
      dedupe: [key(title), d.code, 'india', key(d.state), key(d.city), 'internship', 'intern'].join('|'),
      learningGoals: learningGoalsFor(r),
      acceptance: LISTING_ACCEPTANCE,
    };
  });
}

const OWNER = `WITH owner AS (
  SELECT rb.user_id AS id, u.email AS email FROM role_bindings rb JOIN users u ON u.id = rb.user_id
  WHERE rb.role = 'SUPER_ADMIN' AND rb.status = 'active' AND u.status = 'active'
  ORDER BY rb.id LIMIT 1
)`;

export const PROPOSAL = 'Internship listing drafted by Claude from the federation\'s role map (src/data/hiring/role-map.ts), on the owner\'s instruction of 25 December 2026 (Hiring.md). Before it is published, an approver approves it, names the person who supervises it, and confirms its work, supervision, budget and compliance.';

export function render() {
  const rows = listingRows();
  const depts = [...new Map(rows.map((r) => [r.dept, r.deptName])).entries()];
  const values = rows.map((r) => `  (${[
    q(r.code), q(r.dept), q(r.ref), q(r.title), q(r.slug), q(r.summary), q(r.description), q(r.location),
    q(r.responsibilities), q(r.qualifications), q(r.experience), q(r.skills), q(r.state), q(r.city), q(r.arrangement),
    q(r.reportsTo), q(JSON.stringify(r.stages)), q(r.dedupe), q(r.learningGoals), q(r.acceptance),
  ].join(', ')})`).join(',\n');
  return `-- Internship listings: one of 8 seats for each MMAKF specialisation that takes
-- interns (owner's specification of 25 December 2026, Hiring.md; decision H-1).
--
-- GENERATED by scripts/hiring/internship-listings.mjs from
-- src/data/hiring/role-map.ts: edit the map and run the script, never this file
-- (tests/hiring-listings.test.ts fails when the two disagree).
--
-- ${rows.length} listings, ${rows.length * map.SEATS_PER_INTERNSHIP} seats. Each one is:
--   · SUBMITTED FOR APPROVAL, not published. Publication needs an approver's
--     four confirmations: the work, a named supervisor, the budget and
--     compliance (src/lib/hiring/policy.ts). No supervisor is named here, so
--     every listing shows that as its first blocker.
--   · UNPAID: a learning post, 3 to 6 months at 40 hours a week, training
--     included; no experience, no fee, no promise of a job.
--   · the one live listing of its specialisation (a unique index in 0149).
-- When a listing is published, the older internship posts of the same
-- specialisation that have no applicants are closed into it, with the reason
-- recorded (src/db/hiring-lifecycle.ts mergeOnPublish). Posts with applicants
-- stay open and keep their pay.
--
-- Departments the map names that the desk does not have yet are added. Like
-- 0109–0124, everything is recorded against the earliest active super
-- administrator and nothing happens on a database without one. Idempotent.

${OWNER}
INSERT INTO "departments" ("code", "name")
SELECT d.code, d.name FROM owner CROSS JOIN (VALUES
${depts.map(([c, n]) => `  (${q(c)}, ${q(n)})`).join(',\n')}
) AS d(code, name)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
${OWNER},
listing (code, dept, ref, title, slug, summary, description, location, responsibilities, qualifications, experience,
         skills, state, city, arrangement, reports_to, stages, dedupe, learning_goals, acceptance) AS (VALUES
${values}
),
made AS (
  INSERT INTO "vacancies" (
    "reference", "title", "slug", "summary", "description", "requirements", "employment_type", "location",
    "openings", "responsibilities", "qualifications", "experience", "skills", "level", "country", "state", "city",
    "work_arrangement", "international", "salary_currency", "salary_status", "reports_to", "stages",
    "min_age", "min_experience_years", "dedupe_key", "department_id", "status", "published",
    "created_by_user_id", "submitted_at", "proposal_note",
    "org", "pay_kind", "specialisation_code", "policy_listing", "duration_min_months", "duration_max_months",
    "hours_per_week", "schedule", "acceptance_criteria", "learning_goals"
  )
  SELECT
    l.ref, l.title, l.slug, l.summary, l.description, l.qualifications, 'intern'::employment_type, l.location,
    ${map.SEATS_PER_INTERNSHIP}, l.responsibilities, l.qualifications, l.experience, l.skills, 'internship', 'India', l.state, l.city,
    l.arrangement, false, 'INR', 'to_be_confirmed', l.reports_to, l.stages::jsonb,
    18, 0, l.dedupe, d.id, 'submitted'::vacancy_status, false,
    owner.id, now(), ${q(PROPOSAL)},
    'mmakf', 'unpaid', l.code, true, 3, 6,
    40, ${q(LISTING_SCHEDULE)}, l.acceptance, l.learning_goals
  FROM owner CROSS JOIN listing l
  JOIN "departments" d ON d.code = l.dept
  WHERE NOT EXISTS (SELECT 1 FROM "vacancies" x WHERE x."reference" = l.ref)
    AND NOT EXISTS (
      SELECT 1 FROM "vacancies" x WHERE x."policy_listing" AND x."specialisation_code" = l.code
        AND x."status" NOT IN ('withdrawn', 'closed', 'filled'))
  RETURNING "id", "reference", "specialisation_code"
)
INSERT INTO "audit_events" ("actor_user_id", "actor_label", "actor_role", "entity_type", "entity_id", "action", "new_value", "reason", "authority")
SELECT owner.id, owner.email, 'SUPER_ADMIN', 'vacancy', m."id"::text, 'create',
  jsonb_build_object('reference', m."reference", 'specialisation', m."specialisation_code", 'openings', ${map.SEATS_PER_INTERNSHIP}, 'payKind', 'unpaid', 'status', 'submitted'),
  'One internship listing of ${map.SEATS_PER_INTERNSHIP} seats for the specialisation, submitted for approval (owner''s specification of 25 December 2026, decision H-1)',
  'owner-specification-hiring'
FROM owner CROSS JOIN made m;
`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const sql = render();
  if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing */ }
    if (current !== sql) {
      console.error('drizzle/0151_internship_listings.sql is out of date with src/data/hiring/role-map.ts: run node scripts/hiring/internship-listings.mjs');
      process.exit(1);
    }
    console.log('0151 matches the role map.');
  } else {
    writeFileSync(OUT, sql);
    console.log(`Wrote ${path.relative(root, OUT)}: ${listingRows().length} listings.`);
  }
}
