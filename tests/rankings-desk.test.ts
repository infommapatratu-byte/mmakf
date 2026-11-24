// The rankings desk (src/db/ranking-rulesets.ts, /admin/rankings): the ranking
// engine (src/db/rankings.ts) was complete and unreachable — nothing created a
// ruleset, approved it, computed or published a table. And the public medal
// standings, counted from official results alone.
//
// Brief (24 November 2026): "Never invent official ranking points. The
// technical committee must approve the formula before rankings become
// official. Every ranking must be traceable to actual competition results."

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { computeRanking, publishRanking, categoryKeyFor } from '../src/db/rankings';
import {
  createRuleset, updateRuleset, approveRuleset, retireRuleset, rankableCategories, rankingTables, tableEntries,
  publicRulesets, medalStandings, publishedPositions, RulesetError,
} from '../src/db/ranking-rulesets';
import type { Principal } from '../src/lib/rbac';

let db: any;
const admin: Principal = { userId: 1, label: 'admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;
let JH: number, DOJO: number, approver: number;
const people: Record<string, number> = {};
let kumiteKey = '';

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  [{ id: DOJO }] = await db.insert(s.dojos).values({ code: 'DJ-A', name: 'Patratu Academy', stateUnitId: JH, status: 'active' }).returning({ id: s.dojos.id });
  approver = (await createPerson(db, ctx(), { fullName: 'Technical Commission Chair', stateUnitId: JH } as any)).id;
  for (const n of ['Asha', 'Bina', 'Chitra', 'Dipti']) {
    const p = await createPerson(db, ctx(), { fullName: `${n} Test`, stateUnitId: JH, dojoId: DOJO } as any);
    await db.update(s.persons).set({ status: 'active' }).where((await import('drizzle-orm')).eq(s.persons.id, p.id));
    people[n] = p.id;
  }
  // One finished national championship, one kumite category, official results.
  const [ev] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2026-000077', title: 'Test Nationals', kind: 'national_championship', startsOn: '2026-10-10', endsOn: '2026-10-11', status: 'results_final' } as any).returning();
  const [cat] = await db.insert(s.eventCategories).values({ eventId: ev.id, code: 'SEN-F-KUM-55', label: 'Senior Female Kumite −55 kg', discipline: 'kumite', gender: 'female', ageGroup: 'Senior', maxWeightGrams: 55000 } as any).returning();
  kumiteKey = categoryKeyFor(cat);
  const place = async (n: string, placing: number, medal: string | null) => {
    const [e] = await db.insert(s.eventEntries).values({ entryNo: `MMAKF-ENT-T-${crypto.randomInt(1e6)}`, eventId: ev.id, categoryId: cat.id, personId: people[n], dojoId: DOJO, stateUnitId: JH, status: 'confirmed' } as any).returning();
    await db.insert(s.competitionResults).values({ eventId: ev.id, categoryId: cat.id, entryId: e.id, personId: people[n], placing, medal: medal as any, status: 'final', finalisedAt: new Date('2026-10-11T12:00:00Z') } as any);
  };
  await place('Asha', 1, 'gold');
  await place('Bina', 2, 'silver');
  await place('Chitra', 3, 'bronze');
  await place('Dipti', 3, 'bronze');
}, 120_000);

describe('a ruleset is the commission’s, and official only once approved', () => {
  let id: number;
  it('refuses a formula with no points, a bad placing or a fractional value; nothing is pre-filled', async () => {
    const base = { code: 'NKL-RANK-2027', title: 'MMAKF national ranking', effectiveFrom: '2026-01-01' };
    await expect(createRuleset(db, ctx(), { ...base, points: {} })).rejects.toThrow(/at least one placing/);
    await expect(createRuleset(db, ctx(), { ...base, points: { national_championship: { first: 100 } as any } })).rejects.toThrow(RulesetError);
    await expect(createRuleset(db, ctx(), { ...base, points: { national_championship: { '1': 2.5 } } })).rejects.toThrow(/whole numbers/);
    await expect(createRuleset(db, ctx(), { ...base, points: { seminar: { '1': 10 } } as any })).rejects.toThrow(/not a ranked competition kind/);
    const r = await createRuleset(db, ctx(), { ...base, points: { national_championship: { '1': 100, '2': 70, '3': 50 } }, bestNResults: 4, tieBreak: [{ key: 'goldCount', direction: 'desc' }] });
    id = r.id;
    expect(r).toMatchObject({ status: 'draft', code: 'NKL-RANK-2027' });
  });

  it('a draft cannot be computed; approving needs the sanction authority and a named person', async () => {
    await expect(computeRanking(db, ctx(), { rulesetId: id, categoryKey: kumiteKey, asOf: '2026-11-24' })).rejects.toThrow(/approved/);
    await updateRuleset(db, ctx(), id, { code: 'ignored', title: 'MMAKF national ranking 2027', effectiveFrom: '2026-01-01', points: { national_championship: { '1': 100, '2': 70, '3': 50, '5': 20 } }, bestNResults: 4 });
    await expect(approveRuleset(db, ctx(compAdmin), { id, approverPersonId: approver })).rejects.toThrow();
    await approveRuleset(db, ctx(), { id, approverPersonId: approver, note: 'Technical commission, 24 Nov 2026' });
    await expect(updateRuleset(db, ctx(), id, { code: 'x', title: 'x y z', effectiveFrom: '2026-01-01', points: { national_championship: { '1': 1 } } })).rejects.toThrow(/not edited/);
    const pub = await publicRulesets(db);
    expect(pub).toMatchObject([{ code: 'NKL-RANK-2027', points: { national_championship: { '1': 100, '2': 70, '3': 50, '5': 20 } }, bestNResults: 4 }]);
  });

  it('computes a table from final results only, traceable to them, and publishes it', async () => {
    expect((await rankableCategories(db)).map((c) => c.key)).toContain(kumiteKey);
    const r = await computeRanking(db, ctx(), { rulesetId: id, categoryKey: kumiteKey, asOf: '2026-11-24', label: '2026 season' });
    const entries = await tableEntries(db, r.periodId);
    expect(entries.map((e: any) => [e.fullName, e.points, e.rank])).toEqual([
      ['Asha Test', 100, 1], ['Bina Test', 70, 2], ['Chitra Test', 50, 3], ['Dipti Test', 50, 3],
    ]);
    expect((await rankingTables(db))[0]).toMatchObject({ label: '2026 season', publishedAt: null });
    await publishRanking(db, ctx(), r.periodId);
    expect(await publishedPositions(db, people.Asha)).toMatchObject([{ rank: 1, points: 100, label: '2026 season' }]);
    await retireRuleset(db, ctx(), { id, lastDay: '2027-12-31' });
    expect(await publicRulesets(db)).toEqual([]);
  });
});

describe('medal standings from official results', () => {
  it('count golds, then silvers, then bronzes by athlete, academy and state, and by season', async () => {
    const byAthlete = await medalStandings(db, 'athlete');
    expect(byAthlete.map((r) => [r.name, r.gold, r.silver, r.bronze, r.rank])).toEqual([
      ['Asha Test', 1, 0, 0, 1], ['Bina Test', 0, 1, 0, 2], ['Chitra Test', 0, 0, 1, 3], ['Dipti Test', 0, 0, 1, 3],
    ]);
    expect(await medalStandings(db, 'academy')).toMatchObject([{ name: 'Patratu Academy', gold: 1, silver: 1, bronze: 2, rank: 1 }]);
    expect(await medalStandings(db, 'state')).toMatchObject([{ name: 'Jharkhand', gold: 1 }]);
    expect(await medalStandings(db, 'athlete', { year: 2025 })).toEqual([]);
  });
});

describe('the doors', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('the desk, the menu, the public page and the athlete profile are wired', () => {
    const desk = read('src/pages/admin/rankings.astro');
    for (const call of ['createRuleset(db(), ctx,', 'approveRuleset(db(), ctx,', 'computeRanking(db(), ctx,', 'publishRanking(db(), ctx,']) expect(desk).toContain(call);
    expect(read('src/lib/surface.ts')).toContain("href: '/admin/rankings'");
    expect(read('src/pages/rankings.astro')).toContain('medalStandings(database, standingsBy');
    expect(read('src/pages/rankings.astro')).toContain('publicRulesets(database)');
    expect(read('src/pages/athlete/[id].astro')).toContain('publishedPositions(database, pp.id)');
  });
});
