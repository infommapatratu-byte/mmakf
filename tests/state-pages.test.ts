import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { stateSlug, statesWithClubs, statePage } from '../src/db/state-pages';

let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  const [jh] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'Jharkhand State Karate Association', status: 'active', charteredOn: '2025-01-01' }).returning();
  const [tn] = await db.insert(s.stateUnits).values({ code: 'ST-TN', state: 'Tamil Nadu', name: 'TN', status: 'active', charteredOn: '2025-01-01' }).returning();
  const [mh] = await db.insert(s.stateUnits).values({ code: 'ST-MH', state: 'Maharashtra', name: 'MH', status: 'active', charteredOn: '2025-01-01' }).returning();
  // A state whose association is still a draft, with a club the federation affiliated directly.
  const [od] = await db.insert(s.stateUnits).values({ code: 'ST-OD', state: 'Odisha', name: 'OD', status: 'draft' }).returning();
  const [ram] = await db.insert(s.districtUnits).values({ code: 'DU-RAM', stateUnitId: jh.id, district: 'Ramgarh', name: 'Ramgarh District', status: 'active', charteredOn: '2025-02-01' }).returning();
  await db.insert(s.dojos).values([
    { code: 'DJ-1', name: 'Patratu Hombu', stateUnitId: jh.id, districtUnitId: ram.id, city: 'Patratu', status: 'active', affiliatedOn: '2025-03-01', slug: 'patratu-hombu' },
    { code: 'DJ-2', name: 'Ranchi Club', stateUnitId: jh.id, city: 'Ranchi', status: 'provisional' },
    { code: 'DJ-3', name: 'Applicant Only', stateUnitId: jh.id, city: 'Bokaro', status: 'draft' },
    { code: 'DJ-4', name: 'Chennai Dojo', stateUnitId: tn.id, city: 'Chennai', status: 'active', affiliatedOn: '2025-04-01' },
    { code: 'DJ-5', name: 'Pune Applicant', stateUnitId: mh.id, city: 'Pune', status: 'draft' },
    { code: 'DJ-6', name: 'Cuttack Dojo', stateUnitId: od.id, city: 'Cuttack', status: 'active', affiliatedOn: '2025-05-01' },
  ]);
});

describe('state pages', () => {
  it('makes plain slugs from state names', () => {
    expect(stateSlug('Jharkhand')).toBe('jharkhand');
    expect(stateSlug('Tamil Nadu')).toBe('tamil-nadu');
    expect(stateSlug('Jammu & Kashmir')).toBe('jammu-and-kashmir');
  });

  it('lists only states with a current affiliated club, and counts them', async () => {
    const list = await statesWithClubs(db);
    expect(list.map((x) => [x.slug, x.clubs])).toEqual([['jharkhand', 2], ['odisha', 1], ['tamil-nadu', 1]]);
    // The state is geography: an unchartered state association does not hide its affiliated club.
    expect((await statePage(db, 'odisha'))?.clubs.map((c) => c.name)).toEqual(['Cuttack Dojo']);
  });

  it('builds a state page from the public register, grouped by district, without applicants', async () => {
    const page = await statePage(db, 'jharkhand');
    expect(page?.state).toBe('Jharkhand');
    const names = page!.clubs.map((c) => c.name).sort();
    expect(names).toEqual(['Patratu Hombu', 'Ranchi Club']);
    expect(page!.byDistrict[0].district).toBe('Ramgarh');
    expect(page!.byDistrict[0].clubs[0].slug).toBe('patratu-hombu');
    expect(page!.byDistrict.at(-1)!.district).toBeNull();
    // The public directory never carries an address line, phone or email.
    expect(JSON.stringify(page)).not.toMatch(/addressLine|phone|email/i);
  });

  it('has no page for a state with no current club, an unknown state, or a non-canonical slug', async () => {
    expect(await statePage(db, 'maharashtra')).toBeNull();
    expect(await statePage(db, 'atlantis')).toBeNull();
    expect(await statePage(db, 'Jharkhand')).toBeNull();
    expect(await statePage(db, 'tamil nadu')).toBeNull();
  });
});
