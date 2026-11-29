// "Where people are applying, I can't see hiring and recruitment dashboard"
// (owner, 29 November 2026). Every application across every post, on the
// recruitment desk; recruitment as its own card on the admin home; and a
// sign-in that cannot open it is told why.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { createCatalogueVacancy, actOnVacancies, deskApplications, latestApplications, APPLICATION_FILTERS } from '../src/db/recruitment';
import { applyForVacancy, moveApplication } from '../src/db/workforce';
import { ADMIN_GROUPS, adminNavFor } from '../src/lib/surface';
import { canAnywhere, type Principal } from '../src/lib/rbac';

let db: any;
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const chief: Principal = { userId: 40, label: 'chief@example.test', bindings: bind('SUPER_ADMIN') };
const recruiter: Principal = { userId: 42, label: 'recruiter', bindings: bind('RECRUITER') };
const fedAdmin: Principal = { userId: 44, label: 'office', bindings: bind('FEDERATION_ADMIN') };
const ctx = (p: Principal = chief) => ({ principal: p, reason: null, authority: 'test' });
const fields = (over: Record<string, string> = {}) => ({
  title: 'Karate Instructor', department: 'Karate instruction and coaching', level: 'Executive (junior or senior)',
  employment_type: 'Contract', openings: '10', country: 'India', state: 'Jharkhand', city: 'Jamshedpur',
  work_arrangement: 'On site', international: 'No', description: 'Teach classes.', responsibilities: 'Teach classes',
  qualifications: 'Black belt, 2nd Dan or above', experience: 'Two years', reports_to: 'Cluster Head Instructor', ...over,
});

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) { const t = st.trim(); if (t) await pg.exec(t); }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [40, 42, 44]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  const publish = async (over: Record<string, string>) => {
    const v = await createCatalogueVacancy(db, ctx(), fields(over));
    for (const a of ['submit', 'approve', 'publish'] as const) await actOnVacancies(db, ctx(), [v.id], a);
    return v;
  };
  const jam = await publish({});
  const ranchi = await publish({ city: 'Ranchi' });
  await applyForVacancy(db, { slug: jam.slug, applicantName: 'Asha Kumari', applicantEmail: 'asha@example.test', applicantPhone: '9800011111', dateOfBirth: '1995-01-01', karateGrade: '2nd Dan' });
  const ravi = await applyForVacancy(db, { slug: ranchi.slug, applicantName: 'Ravi Singh', applicantEmail: 'ravi@example.test', dateOfBirth: '1992-01-01', karateGrade: '3rd Dan' });
  const { jobApplications } = await import('../src/db/workforce.schema');
  const { eq } = await import('drizzle-orm');
  const [row] = await db.select().from(jobApplications).where(eq(jobApplications.reference, ravi.reference));
  await moveApplication(db, ctx(), { applicationId: row.id, status: 'rejected', note: 'Not this time.' });
}, 240_000);

describe('every application, on one list', () => {
  it('lists applications across posts, newest first, open ones by default', async () => {
    const all = await deskApplications(db, chief, { status: 'all' });
    expect(all.rows.map((r: any) => r.applicantName)).toEqual(['Ravi Singh', 'Asha Kumari']);
    expect(all.rows[0]).toMatchObject({ title: 'Karate Instructor', city: 'Ranchi', karateGrade: '3rd Dan' });
    const open = await deskApplications(db, chief, {});
    expect(open.status).toBe('open');
    expect(open.rows.map((r: any) => r.applicantName)).toEqual(['Asha Kumari']);
    expect((await deskApplications(db, chief, { status: 'closed' })).rows.map((r: any) => r.applicantName)).toEqual(['Ravi Singh']);
    expect(Object.keys(APPLICATION_FILTERS)).toEqual(['open', 'new', 'offered', 'accepted', 'closed', 'all']);
  });

  it('finds an applicant by name, email, phone, post or place', async () => {
    for (const q of ['asha', 'ASHA@EXAMPLE', '98000', 'Jamshedpur']) {
      expect((await deskApplications(db, chief, { status: 'all', q })).rows.map((r: any) => r.applicantName), q).toEqual(['Asha Kumari']);
    }
    expect((await latestApplications(db, chief, 1)).map((r: any) => r.applicantName)).toEqual(['Ravi Singh']);
  });

  it('opens for the recruitment roles and the super administrator, and for nobody else', async () => {
    await expect(deskApplications(db, recruiter, {})).resolves.toBeTruthy();
    await expect(deskApplications(db, fedAdmin, {})).rejects.toThrow();
  });
});

describe('where the owner finds it', () => {
  it('recruitment is its own card, second on the home page, with the applications list in it', () => {
    expect(ADMIN_GROUPS[1].label).toBe('Hiring and recruitment');
    const hrefs = ADMIN_GROUPS[1].modules.map((m) => m.href);
    expect(hrefs.slice(0, 2)).toEqual(['/admin/hiring', '/admin/hiring?view=applications']);
    // No longer folded under "9 more" in People, and listed once.
    expect(ADMIN_GROUPS.flatMap((g) => g.modules).filter((m) => m.href === '/admin/hiring')).toHaveLength(1);
    const seen = adminNavFor((a) => canAnywhere(chief, a as any));
    expect(seen.find((g) => g.label === 'Hiring and recruitment')?.modules.length).toBeGreaterThanOrEqual(4);
  });

  it('a sign-in without recruitment is told why on the home page; the role page points to job applications', () => {
    const home = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(home).toContain("const mayHire = Boolean(principal && canAnywhere(principal, 'hiring:read' as Action));");
    expect(home).toContain('Sign in with the super administrator account to see who applied.');
    const onboarding = readFileSync('src/pages/admin/onboarding.astro', 'utf8');
    expect(onboarding).toContain('<a href="/admin/hiring?view=applications">Job applications →</a>');
    const hiring = readFileSync('src/pages/admin/hiring.astro', 'utf8');
    expect(hiring).toContain("{ label: 'Applications', href: link({ view: 'applications' }), on: view === 'applications' }");
    expect(hiring).toContain('Latest applications');
  });
});
