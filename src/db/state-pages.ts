// Karate in each state: the public, per-state view of the affiliated register.
//
// Somebody searching "karate classes in Jharkhand" should find the clubs that
// are actually chartered there, not a generic page. Each state with at least
// one CURRENT affiliated dojo or club gets /karate/<state>; a state with none
// has no page at all (404), because a page that only says "nothing here yet"
// is exactly the thin page search engines punish and parents distrust.
//
// Everything comes from publicDirectory() in affiliation.ts, which already
// refuses to publish an address, a telephone number or an email; this module
// adds no field of its own.

import { asc, inArray, sql } from 'drizzle-orm';
import * as s from './schema';
import { publicDirectory, type DirectoryEntry } from './affiliation';

type DB = any;

/** 'Tamil Nadu' → 'tamil-nadu'. ASCII, lower-case, hyphenated. */
export function stateSlug(name: string): string {
  return String(name ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export interface StateWithClubs {
  slug: string;
  state: string;
  stateUnitId: number;
  clubs: number;
}

/** Every state with at least one current affiliated dojo or club, by name. Two queries. */
export async function statesWithClubs(db: DB): Promise<StateWithClubs[]> {
  const counts = await db.select({ stateUnitId: s.dojos.stateUnitId, n: sql<number>`count(*)::int` })
    .from(s.dojos)
    .where(inArray(s.dojos.status, ['active', 'provisional']))
    .groupBy(s.dojos.stateUnitId);
  const ids = counts.map((c: any) => c.stateUnitId).filter((n: any) => n != null);
  if (!ids.length) return [];
  // The state is geography here, not the state association's standing: a club
  // the federation affiliated directly belongs on its state's page even while
  // that state's association is unchartered. The club's own standing is the gate.
  const units = await db.select({ id: s.stateUnits.id, state: s.stateUnits.state })
    .from(s.stateUnits)
    .where(inArray(s.stateUnits.id, ids))
    .orderBy(asc(s.stateUnits.state));
  const n = new Map<number, number>(counts.map((c: any) => [c.stateUnitId, Number(c.n)]));
  const seen = new Set<string>();
  const out: StateWithClubs[] = [];
  for (const u of units) {
    const slug = stateSlug(u.state);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, state: u.state, stateUnitId: u.id, clubs: n.get(u.id) ?? 0 });
  }
  return out.filter((x) => x.clubs > 0);
}

export interface StatePage {
  slug: string;
  state: string;
  clubs: DirectoryEntry[];
  /** Clubs grouped by district, districts by name; clubs with no district last. */
  byDistrict: Array<{ district: string | null; clubs: DirectoryEntry[] }>;
}

/** The page for one state, or null when it has no current affiliated club. */
export async function statePage(db: DB, slug: string): Promise<StatePage | null> {
  const want = stateSlug(slug);
  // Only the canonical form: /karate/Jharkhand is redirected by the page, not served twice.
  if (!want || want !== String(slug)) return null;
  const states = await statesWithClubs(db);
  const st = states.find((x) => x.slug === want);
  if (!st) return null;
  const clubs = (await publicDirectory(db, { kind: 'dojo', stateUnitId: st.stateUnitId, limit: 500 }))
    .filter((c) => c.affiliated);
  if (!clubs.length) return null;
  const groups = new Map<string, DirectoryEntry[]>();
  for (const c of clubs) {
    const k = c.district ?? '';
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const byDistrict = [...groups.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([d, list]) => ({ district: d || null, clubs: list }));
  return { slug: st.slug, state: st.state, clubs, byDistrict };
}
