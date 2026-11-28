// Demand intelligence: where people are asking for karate, how fast, and where
// there are too few clubs to meet it.
//
// Signals are records the federation already keeps — enquiries (leads) and
// institutions' applications (schools, colleges, companies, with the number of
// participants they state) — counted by state and by week. Supply is the
// number of active affiliated clubs in each state.
//
//   · Each state's weekly series is forecast four weeks ahead with Holt's
//     linear exponential smoothing (src/lib/algorithms.ts); its typical error
//     is shown beside it, and a short history is forecast flat and says so.
//   · "Demand per club" = requests in the last twelve weeks ÷ active clubs
//     (a state with no club counts as one, so it ranks first rather than
//     dividing by zero). The highest are the underserved states.
//
// Counted from the database; no figure is invented, and an empty table shows
// empty rather than zero-filled guesses.

import { and, eq, gte, sql } from 'drizzle-orm';
import * as s from './schema';
import * as o from './operations.schema';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { holtForecast } from '@/lib/algorithms';

type DB = any;
const WEEKS = 26;

function weekStart(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (x.getUTCDay() + 6) % 7; // Monday = 0
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

export async function demandIntelligence(db: DB, principal: Principal, now = new Date()) {
  assertCanAnywhere(principal, 'report:read');
  const since = new Date(now.getTime() - WEEKS * 7 * 86_400_000);
  const weeks: string[] = [];
  for (let i = WEEKS - 1; i >= 0; i--) weeks.push(weekStart(new Date(now.getTime() - i * 7 * 86_400_000)));

  const leadRows = await db.select({ state: s.leads.stateUnitId, audience: s.leads.audience, week: sql<string>`to_char(date_trunc('week', ${s.leads.createdAt}), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
    .from(s.leads).where(gte(s.leads.createdAt, since)).groupBy(s.leads.stateUnitId, s.leads.audience, sql`date_trunc('week', ${s.leads.createdAt})`);
  const appRows = await db.select({ state: o.institutionApplications.stateUnitId, audience: o.institutionApplications.audience, week: sql<string>`to_char(date_trunc('week', ${o.institutionApplications.createdAt}), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int`, people: sql<number>`coalesce(sum(${o.institutionApplications.participantCount}), 0)::int` })
    .from(o.institutionApplications).where(gte(o.institutionApplications.createdAt, since)).groupBy(o.institutionApplications.stateUnitId, o.institutionApplications.audience, sql`date_trunc('week', ${o.institutionApplications.createdAt})`);
  const clubs = await db.select({ state: s.dojos.stateUnitId, n: sql<number>`count(*)::int` }).from(s.dojos).where(eq(s.dojos.status, 'active')).groupBy(s.dojos.stateUnitId);
  const states = await db.select({ id: s.stateUnits.id, name: s.stateUnits.name, state: s.stateUnits.state }).from(s.stateUnits);
  const stateName = (id: number | null) => (id == null ? 'State not given' : (states.find((x: any) => x.id === id)?.state ?? states.find((x: any) => x.id === id)?.name ?? `State ${id}`));

  const recent = weeks.slice(-12)[0];
  const byState = new Map<string, { id: number | null; series: Map<string, number>; enquiries: number; applications: number; participants: number }>();
  const touch = (id: number | null) => {
    const k = String(id);
    if (!byState.has(k)) byState.set(k, { id, series: new Map(), enquiries: 0, applications: 0, participants: 0 });
    return byState.get(k)!;
  };
  const audiences = new Map<string, number>();
  for (const r of leadRows as any[]) {
    const st = touch(r.state);
    st.series.set(r.week, (st.series.get(r.week) ?? 0) + Number(r.n));
    if (r.week >= recent) st.enquiries += Number(r.n);
    if (r.audience) audiences.set(r.audience, (audiences.get(r.audience) ?? 0) + Number(r.n));
  }
  for (const r of appRows as any[]) {
    const st = touch(r.state);
    st.series.set(r.week, (st.series.get(r.week) ?? 0) + Number(r.n));
    if (r.week >= recent) { st.applications += Number(r.n); st.participants += Number(r.people); }
    if (r.audience) audiences.set(r.audience, (audiences.get(r.audience) ?? 0) + Number(r.n));
  }

  const national = weeks.map((w) => [...byState.values()].reduce((t, st) => t + (st.series.get(w) ?? 0), 0));
  const rows = [...byState.values()].map((st) => {
    const series = weeks.map((w) => st.series.get(w) ?? 0);
    const f = holtForecast(series, 4);
    const clubCount = Number(clubs.find((c: any) => c.state === st.id)?.n ?? 0);
    const demand = st.enquiries + st.applications;
    return {
      state: stateName(st.id), stateId: st.id, enquiries: st.enquiries, applications: st.applications, participants: st.participants,
      clubs: clubCount, demandPerClub: demand / Math.max(1, clubCount),
      forecastNext4: Math.round(f.next.reduce((a, b) => a + b, 0)), forecastError: f.mae, series,
    };
  }).sort((a, b) => b.demandPerClub - a.demandPerClub || b.enquiries - a.enquiries);

  const nf = holtForecast(national, 4);
  return {
    weeks, national, nationalForecast: nf.next.map((x) => Math.round(x * 10) / 10), nationalError: nf.mae,
    states: rows,
    audiences: [...audiences.entries()].map(([audience, n]) => ({ audience, n })).sort((a, b) => b.n - a.n),
    totals: { enquiries: rows.reduce((t, r) => t + r.enquiries, 0), applications: rows.reduce((t, r) => t + r.applications, 0), participants: rows.reduce((t, r) => t + r.participants, 0) },
  };
}
