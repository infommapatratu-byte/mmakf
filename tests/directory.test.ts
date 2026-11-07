// Governance is who governs; instructors, coaches, officials, staff and athletes
// each have their own register; and one search reaches all of them.
//
// THE COMPLAINT: /governance listed the chief instructor, a kata specialist, a
// lady instructor and the academy's web assistant as "office bearers".

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { leadershipTier } from '../src/lib/people';
import { matchesQuery, directorySearch } from '../src/lib/directory';

describe('who belongs in governance', () => {
  it('the roles from the live register land where they belong', () => {
    const tier = (role: string) => leadershipTier({ role });
    expect(tier('Founder & Head of the System')).toBe('governance');
    expect(tier('Co-CEO')).toBe('governance');
    expect(tier('President')).toBe('governance');
    expect(tier('General Secretary')).toBe('governance');
    expect(tier('Chief Instructor')).toBe('faculty');
    expect(tier('Kata Specialist')).toBe('faculty');
    expect(tier('Lady Instructor · Tournament Secretary')).toBe('faculty');
    expect(tier('Athletes Commission · Competition Coach')).toBe('faculty');
    expect(tier('Academy Web & Digital Assistant')).toBe('staff');
    // An explicit tier on the entry always wins.
    expect(leadershipTier({ role: 'Chief Instructor', tier: 'governance' })).toBe('governance');
  });

  it('/governance lists only the governing tier as office bearers, and sends people to their own registers', () => {
    const page = readFileSync('src/pages/governance.astro', 'utf8');
    expect(page).toContain("leadershipTier(p) === 'governance'");
    expect(page).toContain('{governing.map((p: any, i: number) => (');
    expect(page).not.toContain('{leadership.map((p: any, i: number) => (');
    for (const href of ['href="/teachers"', 'href="/team"', 'href="/directory"']) expect(page).toContain(href);
  });

  it('/teachers carries the senior faculty and a real search', () => {
    const page = readFileSync('src/pages/teachers.astro', 'utf8');
    expect(page).toContain("leadershipTier(p) === 'faculty'");
    expect(page).toContain('name="q"');
    expect(page).toContain('matchesQuery(q,');
    expect(page).toMatch(/id=\{m\.federationId \? `t-\$\{m\.federationId\}`/);
  });

  it('the directory is in the masthead, and rankings can be narrowed by weight', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/directory'");
    const rk = readFileSync('src/pages/rankings.astro', 'utf8');
    expect(rk).toContain('data-rk-narrow');
    expect(rk).toContain("'discipline', 'gender', 'age', 'weight'");
  });
});

describe('one search across the registers', () => {
  it('matches every word, ignoring case and accents', () => {
    expect(matchesQuery('meena ranchi', ['Coach Meena', 'Ranchi Hombu'])).toBe(true);
    expect(matchesQuery('meena patna', ['Coach Meena', 'Ranchi Hombu'])).toBe(false);
    expect(matchesQuery('', ['anything'])).toBe(true);
    expect(matchesQuery('jose', ['José'])).toBe(true);
  });

  let db: any;
  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    const [st] = await db.insert(s.stateUnits).values({ code: 'JH', name: 'Jharkhand', state: 'Jharkhand' } as any).returning();
    await db.insert(s.dojos).values({ code: 'RNC', name: 'Ranchi Hombu', slug: 'ranchi-hombu', city: 'Ranchi', status: 'active', stateUnitId: st.id } as any);
    const [p] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-000301', fullName: 'Meena Oraon', status: 'active', stateUnitId: st.id }).returning();
    const ops = await import('../src/db/operations.schema');
    await db.insert(ops.coachProfiles).values({ personId: p.id, status: 'active', headline: 'Kumite coach', stateUnitId: st.id } as any);
    await db.insert(s.rankRecords).values({ personId: p.id, kind: 'dan', gradeLabel: 'Nidan (2nd Dan)', gradeOrdinal: 2, awardedOn: '2019-01-01', status: 'active' } as any);
  }, 120_000);

  it('finds an instructor, her black belt and a club from one query', async () => {
    const res = await directorySearch(db, 'meena');
    const keys = res.map((r) => r.key);
    expect(keys).toContain('faculty');
    expect(keys).toContain('blackbelts');
    const faculty = res.find((r) => r.key === 'faculty')!;
    expect(faculty.hits[0]).toMatchObject({ name: 'Meena Oraon' });
    expect(faculty.hits[0].href).toContain('#t-MMAKF-MEM-2026-000301');
    const belt = res.find((r) => r.key === 'blackbelts')!;
    expect(belt.hits[0].href).toBe('/athlete/MMAKF-MEM-2026-000301');
    const clubs = await directorySearch(db, 'ranchi');
    expect(clubs.find((r) => r.key === 'clubs')!.hits[0]).toMatchObject({ name: 'Ranchi Hombu', href: '/clubs/ranchi-hombu' });
  });

  it('a one-letter query searches nothing', async () => {
    expect(await directorySearch(db, 'm')).toEqual([]);
  });
});
