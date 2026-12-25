// What migrations 0151 and 0152 do to a database like production's: built
// with an active super administrator from the start, so the data migrations
// 0109–0124 load the posts they loaded in production, then the hiring
// changes of 25 December 2026 run on top (Hiring.md; decisions H-1 to H-3).
//
//   · 0151 adds one 8-seat internship listing per MMAKF specialisation,
//     submitted for approval, unpublished, unpaid, with no supervisor named.
//   · 0152 retires the Entry level (Assistant, the title saying so, the
//     address unchanged), raises Associate-and-above posts to 24 months, and
//     makes every internship in India that nobody applied to unpaid — one with
//     an applicant keeps its pay, and one abroad is not made unpaid here.
//   · Both are idempotent and audited.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { defaultStages } from '../src/db/recruitment';
import { publicationCheck, liveGaps } from '../src/db/hiring-lifecycle';
import { internshipSpecialisations, SEATS_PER_INTERNSHIP } from '../src/data/hiring/role-map';
import type { Principal } from '../src/lib/rbac';

let pg: PGlite;
let db: any;
const FILES = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
const hr: Principal = { userId: 1, label: 'owner', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] as any };

async function apply(f: string) {
  for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
    const t = stmt.trim();
    if (t) await pg.exec(t);
  }
}
const rows = async (q: string) => (await pg.query(q)).rows as any[];
const one = async (q: string) => (await rows(q))[0];

/** What the database looked like just before 0152 ran, for comparison. */
let before: { entryTitles: Array<{ id: number; title: string; slug: string }>; published: number; internships: any[] };
let auditsAfterFirstRun = 0;

beforeAll(async () => {
  pg = new PGlite();
  for (const f of FILES) {
    if (f.startsWith('0152')) {
      // Someone applied to the HR internship before internships became unpaid,
      // and one internship is abroad: neither may be made unpaid.
      await pg.exec(`
        INSERT INTO job_applications (vacancy_id, reference, applicant_name, applicant_email, status)
        SELECT id, 'MMAKF-JOB-2026-TESTHR01', 'An Applicant', 'applicant@test.invalid', 'received'
        FROM vacancies WHERE title = 'HR Intern' AND NOT policy_listing ORDER BY id LIMIT 1;
        INSERT INTO vacancies (reference, title, slug, employment_type, level, country, status, published, pay_kind, openings)
        VALUES ('MMAKF-VAC-2026-TESTABRD', 'Programme Development Intern', 'programme-development-intern-nepal-testabrd',
                'intern', 'internship', 'Nepal', 'open', true, 'paid', 2);`);
      before = {
        entryTitles: await rows(`SELECT id, title, slug FROM vacancies WHERE level = 'entry' ORDER BY id`),
        published: Number((await one(`SELECT count(*)::int AS n FROM vacancies WHERE status = 'open' AND published`)).n),
        internships: await rows(`SELECT v.id, v.title, v.country, v.pay_kind,
          EXISTS (SELECT 1 FROM job_applications a WHERE a.vacancy_id = v.id) AS applied
          FROM vacancies v WHERE v.level = 'internship' AND NOT v.policy_listing AND v.status NOT IN ('withdrawn', 'closed', 'filled')`),
      };
    }
    await apply(f);
    if (f.startsWith('0000')) {
      await pg.exec(`INSERT INTO users (id, email, status) VALUES (1, 'owner@test.invalid', 'active');
        INSERT INTO role_bindings (user_id, role, scope_type, status) VALUES (1, 'SUPER_ADMIN', 'national', 'active');
        SELECT setval(pg_get_serial_sequence('users', 'id'), 100);`);
    }
  }
  db = drizzle(pg, { schema: s });
  auditsAfterFirstRun = Number((await one(`SELECT count(*)::int AS n FROM audit_events WHERE authority = 'owner-specification-hiring'`)).n);
});

describe('0151: one 8-seat listing per specialisation', () => {
  it('makes every listing, submitted and unpublished, unpaid, with no supervisor', async () => {
    const specs = internshipSpecialisations();
    const l = await one(`SELECT count(*)::int AS n, sum(openings)::int AS seats,
      count(*) FILTER (WHERE status = 'submitted' AND NOT published)::int AS waiting,
      count(*) FILTER (WHERE pay_kind = 'unpaid' AND duration_min_months = 3 AND duration_max_months = 6 AND hours_per_week = 40)::int AS terms,
      count(*) FILTER (WHERE supervisor_name IS NULL)::int AS unsupervised,
      count(DISTINCT specialisation_code)::int AS codes
      FROM vacancies WHERE policy_listing`);
    expect(l).toEqual({ n: specs.length, seats: specs.length * SEATS_PER_INTERNSHIP, waiting: specs.length, terms: specs.length, unsupervised: specs.length, codes: specs.length });
  });

  it('gives each listing its department\'s internship stages and the terms the gate reads', async () => {
    const list = await rows(`SELECT v.id, v.stages, v.learning_goals, v.acceptance_criteria, v.schedule, v.min_age, v.experience, d.code AS dept
      FROM vacancies v JOIN departments d ON d.id = v.department_id WHERE v.policy_listing`);
    for (const v of list) {
      expect(v.stages, String(v.id)).toEqual(defaultStages('internship', v.dept));
      expect(v.learning_goals && v.acceptance_criteria && v.schedule).toBeTruthy();
      expect(v.experience).toBe('No experience needed.');
      expect(v.min_age).toBe(18);
    }
    // The first thing each one needs is a named supervisor, then the four confirmations.
    const check = await publicationCheck(db, list.slice(0, 5).map((v) => v.id));
    for (const c of check.values()) {
      expect(c.ready).toBe(false);
      expect(c.needs).toEqual(['The work: confirm it.', 'Name the supervisor.', 'Supervision: confirm it.', 'Budget: confirm it.', 'Compliance: confirm it.']);
    }
  });
});

describe('0152: levels, floors and internships', () => {
  it('leaves no post or pay scale at the Entry level, and keeps every address', async () => {
    expect(before.entryTitles.length).toBeGreaterThan(0);
    expect(await one(`SELECT count(*)::int AS n FROM vacancies WHERE level = 'entry'`)).toEqual({ n: 0 });
    expect(await one(`SELECT count(*)::int AS n FROM recruitment_pay_scales WHERE level = 'entry'`)).toEqual({ n: 0 });
    const now = new Map((await rows(`SELECT id, title, slug, level FROM vacancies`)).map((v) => [v.id, v]));
    for (const b of before.entryTitles) {
      const a = now.get(b.id);
      expect(a.slug, b.title).toBe(b.slug);
      expect(['assistant', 'associate']).toContain(a.level);
      if (a.level === 'assistant') expect(a.title).toBe(b.title.replace(/\bAssociate\b/g, 'Assistant'));
    }
    expect(await one(`SELECT count(*)::int AS n FROM vacancies WHERE level = 'assistant' AND title ~ '\\mAssociate\\M'`)).toEqual({ n: 0 });
  });

  it('asks at least two years of every live post from Associate up', async () => {
    expect(await one(`SELECT count(*)::int AS n FROM vacancies
      WHERE level IN ('associate', 'executive', 'specialist', 'team_lead', 'manager', 'director', 'vp', 'c_suite', 'consultant')
        AND coalesce(min_experience_years, 0) < 2 AND status NOT IN ('withdrawn', 'closed', 'filled')`)).toEqual({ n: 0 });
    expect(await one(`SELECT count(*)::int AS n FROM vacancies WHERE level <> 'internship' AND experience ~ '^At least (1|one) year\\M'
      AND status NOT IN ('withdrawn', 'closed', 'filled')`)).toEqual({ n: 0 });
  });

  it('makes internships nobody applied to unpaid, and keeps the pay of one with an applicant and one abroad', async () => {
    const now = new Map((await rows(`SELECT id, pay_kind, specialisation_code, duration_min_months, duration_max_months, hours_per_week,
      learning_goals, salary_min_minor FROM vacancies`)).map((v) => [v.id, v]));
    const applied = before.internships.filter((v) => v.applied);
    const abroad = before.internships.filter((v) => v.country && v.country.toLowerCase() !== 'india');
    expect(applied.length).toBe(1);
    expect(abroad.length).toBe(1);
    for (const v of before.internships) {
      const a = now.get(v.id);
      expect([a.duration_min_months, a.duration_max_months, a.hours_per_week], v.title).toEqual([3, 6, 40]);
      const expected = v.applied || abroad.includes(v) ? v.pay_kind : 'unpaid';
      expect(a.pay_kind, v.title).toBe(expected);
    }
    // The older titles take their specialisation and its listing's learning goals.
    const hrIntern = now.get(applied[0].id);
    expect(hrIntern).toMatchObject({ pay_kind: 'paid', specialisation_code: 'HR.records' });
    expect(hrIntern.learning_goals).toMatch(/^Learn: /);
    expect(now.get(abroad[0].id).specialisation_code).toBeNull();
  });

  it('keeps every post that was live on the careers page live (H-2)', async () => {
    const after = Number((await one(`SELECT count(*)::int AS n FROM vacancies WHERE status = 'open' AND published`)).n);
    expect(after).toBe(before.published);
    const gaps = await liveGaps(db, hr);
    expect(gaps.live).toBe(after);
    // None of them has been confirmed under the new gate yet: the desk lists them.
    expect(gaps.unconfirmed).toBe(after);
  });

  it('records every change against the owner, and changes nothing when run again', async () => {
    const audited = await rows(`SELECT entity_type, count(*)::int AS n, count(*) FILTER (WHERE actor_user_id = 1)::int AS by_owner
      FROM audit_events WHERE authority = 'owner-specification-hiring' GROUP BY entity_type ORDER BY entity_type`);
    expect(audited.every((a) => a.n === a.by_owner)).toBe(true);
    expect(audited.find((a) => a.entity_type === 'vacancy')!.n).toBeGreaterThan(internshipSpecialisations().length);
    const snapshot = await rows(`SELECT id, level, title, slug, pay_kind, min_experience_years, experience, specialisation_code, status FROM vacancies ORDER BY id`);
    await apply(FILES.find((f) => f.startsWith('0151'))!);
    await apply(FILES.find((f) => f.startsWith('0152'))!);
    expect(await rows(`SELECT id, level, title, slug, pay_kind, min_experience_years, experience, specialisation_code, status FROM vacancies ORDER BY id`)).toEqual(snapshot);
    expect(Number((await one(`SELECT count(*)::int AS n FROM audit_events WHERE authority = 'owner-specification-hiring'`)).n)).toBe(auditsAfterFirstRun);
  });
});
