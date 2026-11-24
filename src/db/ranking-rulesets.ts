// Ranking rulesets and tables, as the federation runs them (/admin/rankings).
//
// The ranking engine (src/db/rankings.ts) was complete and had no door: no
// screen created a ruleset, approved one, computed a table or published it, so
// /rankings could never show anything. This module is the door. It adds no
// arithmetic — computeRanking(), publishRanking() and explainRanking() do all
// of that, under their own rules — only the acts around them:
//
//   draft      the technical commission writes the formula: points for each
//              placing at each kind of ranked event, the window, the best-N
//              cut, the tie-break. NOTHING IS PRE-FILLED: the federation's
//              points are its own decision, and an empty cell is "not set";
//   approve    the federation's act (the authority to sanction competitions),
//              naming the person who approved it; only then can a table be
//              computed under it;
//   compute    one category, as at a date, from FINAL results only;
//   publish    the results authority publishes the table; /rankings shows it
//              with the working behind every position;
//   retire     a ruleset stops applying from a date; tables already published
//              keep the points they were computed with.
//
// Also: the public medal standings, counted from official results alone — not
// a points ranking, so it needs no approved formula and invents nothing.

import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan } from '@/lib/rbac';
import { categoryKeyFor } from './rankings';

type DB = any;

export class RulesetError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RulesetError';
    this.code = code;
  }
}

/** Competition event kinds a ranking can count (the rest are courses, camps and gradings). */
export const RANKED_EVENT_KINDS = ['national_championship', 'open_national', 'state_championship', 'district_championship', 'selection_trial'] as const;
export const EVENT_KIND_LABEL: Record<string, string> = {
  national_championship: 'National championship', open_national: 'National open', state_championship: 'State championship',
  district_championship: 'District championship', selection_trial: 'Selection trial',
};
/** The placings a karate bracket produces: 1, 2, the two 3rds, then 5th, 7th, 9th. */
export const PLACINGS = [1, 2, 3, 5, 7, 9] as const;
export const TIE_BREAKS: Record<string, string> = {
  goldCount: 'Most gold medals', silverCount: 'Most silver medals', bronzeCount: 'Most bronze medals',
  bestPlacing: 'Best single placing', countedResults: 'Most counted results', mostRecentEventDate: 'Most recent event',
};
export const RULESET_STATUS_LABEL: Record<string, string> = { draft: 'Draft — not approved', approved: 'Approved', active: 'Approved', retired: 'Retired' };

export interface RulesetInput {
  code: string;
  title: string;
  discipline?: string | null;
  effectiveFrom: string;
  /** event kind → placing → points. Only what the commission set; nothing else. */
  points: Record<string, Record<string, number>>;
  windowMonths?: number | null;
  bestNResults?: number | null;
  tieBreak?: Array<{ key: string; direction: 'asc' | 'desc' }>;
  description?: string | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const who = (ctx: AuditContext) => String((ctx.principal as any)?.label ?? 'administrator');

function validate(input: RulesetInput) {
  const code = String(input.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code)) throw new RulesetError('bad_code', 'Give the ruleset a code of letters, digits and dashes, for example NKL-RANK-2027.');
  const title = String(input.title ?? '').trim();
  if (title.length < 3) throw new RulesetError('title_required', 'Give the ruleset a title.');
  if (!ISO.test(String(input.effectiveFrom ?? ''))) throw new RulesetError('bad_date', 'Give the date the ruleset takes effect.');
  const discipline = input.discipline ? String(input.discipline) : null;
  if (discipline && !['kata', 'kumite', 'team_kata', 'team_kumite'].includes(discipline)) throw new RulesetError('bad_discipline', 'Choose a discipline, or all.');
  const points: Record<string, Record<string, number>> = {};
  let cells = 0;
  for (const [kind, row] of Object.entries(input.points ?? {})) {
    if (!(RANKED_EVENT_KINDS as readonly string[]).includes(kind)) throw new RulesetError('bad_event_kind', `"${kind}" is not a ranked competition kind.`);
    const clean: Record<string, number> = {};
    for (const [placing, value] of Object.entries(row ?? {})) {
      if (!/^[1-9]\d*$/.test(placing)) throw new RulesetError('bad_placing', `"${placing}" is not a placing.`);
      if (!Number.isInteger(value) || value < 0 || value > 100000) throw new RulesetError('bad_points', `Points must be whole numbers from 0 (${EVENT_KIND_LABEL[kind]}, placing ${placing}).`);
      clean[placing] = value;
      cells++;
    }
    if (Object.keys(clean).length) points[kind] = clean;
  }
  if (!cells) throw new RulesetError('no_points', 'Set the points for at least one placing at one kind of event. Nothing is assumed for a cell left empty.');
  const windowMonths = input.windowMonths == null ? null : Number(input.windowMonths);
  if (windowMonths != null && (!Number.isInteger(windowMonths) || windowMonths < 1 || windowMonths > 120)) throw new RulesetError('bad_window', 'The window is a whole number of months, 1 to 120, or not set.');
  const bestN = input.bestNResults == null ? null : Number(input.bestNResults);
  if (bestN != null && (!Number.isInteger(bestN) || bestN < 1 || bestN > 50)) throw new RulesetError('bad_best_n', 'Best results counted is a whole number from 1, or not set.');
  const tieBreak = (input.tieBreak ?? []).filter((t) => t && t.key);
  for (const t of tieBreak) {
    if (!(t.key in TIE_BREAKS)) throw new RulesetError('bad_tie_break', `"${t.key}" is not a tie-break the engine can apply.`);
    if (t.direction !== 'asc' && t.direction !== 'desc') throw new RulesetError('bad_tie_break', 'A tie-break is ascending or descending.');
  }
  if (new Set(tieBreak.map((t) => t.key)).size !== tieBreak.length) throw new RulesetError('bad_tie_break', 'A tie-break step is named twice.');
  return { code, title, discipline, points, windowMonths, bestN, tieBreak, description: String(input.description ?? '').trim().slice(0, 1000) || null };
}

export async function listRulesets(db: DB) {
  return db.select().from(s.rankingRulesets).orderBy(desc(s.rankingRulesets.id));
}

export async function createRuleset(db: DB, ctx: AuditContext, input: RulesetInput) {
  assertCan(ctx.principal, 'competition:write', {});
  const v = validate(input);
  const [twin] = await db.select({ id: s.rankingRulesets.id }).from(s.rankingRulesets)
    .where(and(eq(s.rankingRulesets.code, v.code), eq(s.rankingRulesets.status, 'draft'))).limit(1);
  if (twin) throw new RulesetError('draft_exists', `A draft of ${v.code} already exists; change that one.`);
  const [row] = await db.insert(s.rankingRulesets).values({
    code: v.code, title: v.title, discipline: v.discipline as any,
    rules: { points: v.points, ...(v.description ? { description: v.description } : {}) },
    windowMonths: v.windowMonths, bestNResults: v.bestN, tieBreak: v.tieBreak.length ? v.tieBreak : null,
    effectiveFrom: input.effectiveFrom, status: 'draft',
  }).returning();
  await writeAudit(db, ctx, { entityType: 'ranking_ruleset', entityId: row.id, action: 'create', newValue: { code: v.code, points: v.points, windowMonths: v.windowMonths, bestN: v.bestN, tieBreak: v.tieBreak } });
  return row;
}

/** Change a draft. An approved ruleset is never edited: a change is a new ruleset, approved again. */
export async function updateRuleset(db: DB, ctx: AuditContext, id: number, input: RulesetInput) {
  assertCan(ctx.principal, 'competition:write', {});
  const [row] = await db.select().from(s.rankingRulesets).where(eq(s.rankingRulesets.id, id)).limit(1);
  if (!row) throw new RulesetError('unknown_ruleset', 'That ruleset does not exist.');
  if (row.status !== 'draft') throw new RulesetError('not_draft', 'An approved ruleset is not edited: tables were computed under it. Write a new one.');
  const v = validate({ ...input, code: row.code });
  await db.update(s.rankingRulesets).set({
    title: v.title, discipline: v.discipline as any,
    rules: { points: v.points, ...(v.description ? { description: v.description } : {}) },
    windowMonths: v.windowMonths, bestNResults: v.bestN, tieBreak: v.tieBreak.length ? v.tieBreak : null, effectiveFrom: input.effectiveFrom,
  }).where(eq(s.rankingRulesets.id, id));
  await writeAudit(db, ctx, { entityType: 'ranking_ruleset', entityId: id, action: 'update', oldValue: { rules: row.rules }, newValue: { points: v.points } });
}

/** Approve a draft: the federation's act, in the name of the person who approved it. */
export async function approveRuleset(db: DB, ctx: AuditContext, input: { id: number; approverPersonId: number; note?: string | null }) {
  assertCan(ctx.principal, 'competition:sanction', {});
  const [row] = await db.select().from(s.rankingRulesets).where(eq(s.rankingRulesets.id, input.id)).limit(1);
  if (!row) throw new RulesetError('unknown_ruleset', 'That ruleset does not exist.');
  if (row.status !== 'draft') throw new RulesetError('not_draft', 'Only a draft is approved.');
  const [person] = await db.select({ id: s.persons.id }).from(s.persons).where(eq(s.persons.id, input.approverPersonId)).limit(1);
  if (!person) throw new RulesetError('unknown_person', 'Name the person who approved it, by member ID.');
  await db.update(s.rankingRulesets).set({ status: 'approved', approvedByPersonId: person.id }).where(eq(s.rankingRulesets.id, row.id));
  await writeAudit(db, { ...ctx, reason: String(input.note ?? '').trim() || ctx.reason || null } as any, { entityType: 'ranking_ruleset', entityId: row.id, action: 'approve', newValue: { status: 'approved', approvedByPersonId: person.id } });
}

/** Stop a ruleset applying after a day. Published tables keep the points they were computed with. */
export async function retireRuleset(db: DB, ctx: AuditContext, input: { id: number; lastDay: string }) {
  assertCan(ctx.principal, 'competition:sanction', {});
  if (!ISO.test(String(input.lastDay ?? ''))) throw new RulesetError('bad_date', 'Give the last day the ruleset applies.');
  const [row] = await db.select().from(s.rankingRulesets).where(eq(s.rankingRulesets.id, input.id)).limit(1);
  if (!row) throw new RulesetError('unknown_ruleset', 'That ruleset does not exist.');
  if (row.status === 'draft') throw new RulesetError('draft', 'A draft is never in force; there is nothing to retire.');
  await db.update(s.rankingRulesets).set({ status: 'retired', effectiveTo: input.lastDay }).where(eq(s.rankingRulesets.id, row.id));
  await writeAudit(db, ctx, { entityType: 'ranking_ruleset', entityId: row.id, action: 'update', newValue: { status: 'retired', effectiveTo: input.lastDay } });
}

/** Categories that have final results, as the engine keys them, with how many results each holds. */
export async function rankableCategories(db: DB) {
  const rows = await db.select({
    discipline: s.eventCategories.discipline, gender: s.eventCategories.gender, ageGroup: s.eventCategories.ageGroup,
    minWeightGrams: s.eventCategories.minWeightGrams, maxWeightGrams: s.eventCategories.maxWeightGrams, label: s.eventCategories.label,
    results: sql<number>`count(${s.competitionResults.id})::int`,
  }).from(s.eventCategories)
    .innerJoin(s.competitionResults, eq(s.competitionResults.categoryId, s.eventCategories.id))
    .where(inArray(s.competitionResults.status, ['final', 'corrected'] as any))
    .groupBy(s.eventCategories.discipline, s.eventCategories.gender, s.eventCategories.ageGroup, s.eventCategories.minWeightGrams, s.eventCategories.maxWeightGrams, s.eventCategories.label);
  const byKey = new Map<string, { key: string; label: string; results: number }>();
  for (const r of rows as any[]) {
    const key = categoryKeyFor(r);
    const cur = byKey.get(key);
    byKey.set(key, { key, label: cur?.label ?? String(r.label ?? key), results: (cur?.results ?? 0) + Number(r.results) });
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Every computed table, newest first, with whether it is published. */
export async function rankingTables(db: DB) {
  return db.select({
    id: s.rankingPeriods.id, label: s.rankingPeriods.label, categoryKey: s.rankingPeriods.categoryKey, computedAt: s.rankingPeriods.computedAt,
    publishedAt: s.rankingPeriods.publishedAt, athleteCount: s.rankingPeriods.athleteCount, eventCount: s.rankingPeriods.eventCount,
    rulesetCode: s.rankingRulesets.code, rulesetTitle: s.rankingRulesets.title,
  }).from(s.rankingPeriods).innerJoin(s.rankingRulesets, eq(s.rankingRulesets.id, s.rankingPeriods.rulesetId))
    .orderBy(desc(s.rankingPeriods.computedAt)).limit(200);
}

export async function tableEntries(db: DB, periodId: number) {
  return db.select({ rank: s.rankingEntries.rank, points: s.rankingEntries.points, personId: s.rankingEntries.personId, fullName: s.persons.fullName, federationId: s.persons.federationId })
    .from(s.rankingEntries).innerJoin(s.persons, eq(s.persons.id, s.rankingEntries.personId))
    .where(eq(s.rankingEntries.periodId, periodId)).orderBy(asc(s.rankingEntries.rank), asc(s.persons.fullName)).limit(500);
}

/** The approved rulesets in force, for the public page's "how rankings are worked out". */
export async function publicRulesets(db: DB) {
  return (await db.select().from(s.rankingRulesets).where(inArray(s.rankingRulesets.status, ['approved', 'active'])).orderBy(desc(s.rankingRulesets.effectiveFrom)))
    .map((r: any) => ({
      code: r.code, title: r.title, discipline: r.discipline, effectiveFrom: String(r.effectiveFrom), effectiveTo: r.effectiveTo ? String(r.effectiveTo) : null,
      points: (r.rules?.points ?? {}) as Record<string, Record<string, number>>, description: r.rules?.description ?? null,
      windowMonths: r.windowMonths ?? r.rules?.windowMonths ?? null, bestNResults: r.bestNResults ?? r.rules?.bestNResults ?? null,
      tieBreak: (r.tieBreak ?? r.rules?.tieBreak ?? []) as Array<{ key: string; direction: string }>,
    }));
}

/** A person's positions in published tables, for their public profile. */
export async function publishedPositions(db: DB, personId: number) {
  return db.select({ periodId: s.rankingPeriods.id, label: s.rankingPeriods.label, categoryKey: s.rankingPeriods.categoryKey, rank: s.rankingEntries.rank, points: s.rankingEntries.points, publishedAt: s.rankingPeriods.publishedAt })
    .from(s.rankingEntries).innerJoin(s.rankingPeriods, eq(s.rankingPeriods.id, s.rankingEntries.periodId))
    .where(and(eq(s.rankingEntries.personId, personId), isNotNull(s.rankingPeriods.publishedAt)))
    .orderBy(desc(s.rankingPeriods.publishedAt)).limit(50);
}

// ─── Medal standings ────────────────────────────────────────────────────────

const PUBLIC_EVENT = ['results_pending', 'results_final', 'archived', 'live'];

/**
 * Medals from official results — the head of every correction chain, final or
 * corrected, at events the public can see — counted by athlete, academy or
 * state. Ordered golds, then silvers, then bronzes. Optionally one season
 * (a calendar year of the event's first day).
 */
export async function medalStandings(db: DB, by: 'athlete' | 'academy' | 'state', opts: { year?: number | null; limit?: number } = {}) {
  const rows = await db.select({
    id: s.competitionResults.id, supersedes: s.competitionResults.supersedesResultId, status: s.competitionResults.status, medal: s.competitionResults.medal,
    personId: s.eventEntries.personId, dojoId: s.eventEntries.dojoId, stateUnitId: s.eventEntries.stateUnitId, startsOn: s.competitionEvents.startsOn,
  }).from(s.competitionResults)
    .innerJoin(s.eventEntries, eq(s.eventEntries.id, s.competitionResults.entryId))
    .innerJoin(s.competitionEvents, eq(s.competitionEvents.id, s.competitionResults.eventId))
    .where(inArray(s.competitionEvents.status, PUBLIC_EVENT as any));
  const superseded = new Set((rows as any[]).filter((r) => r.supersedes != null).map((r) => r.supersedes));
  const table = new Map<number, { id: number; gold: number; silver: number; bronze: number }>();
  for (const r of rows as any[]) {
    if (superseded.has(r.id) || !['final', 'corrected'].includes(r.status) || !['gold', 'silver', 'bronze'].includes(r.medal)) continue;
    if (opts.year && String(r.startsOn ?? '').slice(0, 4) !== String(opts.year)) continue;
    const id = by === 'athlete' ? r.personId : by === 'academy' ? r.dojoId : r.stateUnitId;
    if (id == null) continue;
    const t = table.get(id) ?? { id, gold: 0, silver: 0, bronze: 0 };
    t[r.medal as 'gold' | 'silver' | 'bronze']++;
    table.set(id, t);
  }
  const ids = [...table.keys()];
  let names = new Map<number, { name: string; ref: string | null }>();
  if (ids.length) {
    if (by === 'athlete') {
      const p = await db.select({ id: s.persons.id, n: s.persons.fullName, f: s.persons.federationId, st: s.persons.status }).from(s.persons).where(inArray(s.persons.id, ids));
      names = new Map((p as any[]).filter((x) => x.st === 'active').map((x) => [x.id, { name: x.n, ref: x.f }]));
    } else if (by === 'academy') {
      const d = await db.select({ id: s.dojos.id, n: s.dojos.name, c: s.dojos.code }).from(s.dojos).where(inArray(s.dojos.id, ids));
      names = new Map((d as any[]).map((x) => [x.id, { name: x.n, ref: x.c }]));
    } else {
      const u = await db.select({ id: s.stateUnits.id, n: s.stateUnits.state }).from(s.stateUnits).where(inArray(s.stateUnits.id, ids));
      names = new Map((u as any[]).map((x) => [x.id, { name: x.n, ref: null }]));
    }
  }
  const out = [...table.values()].filter((t) => names.has(t.id)).map((t) => ({ ...t, ...names.get(t.id)! }));
  out.sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.name.localeCompare(b.name));
  let rank = 0;
  return out.slice(0, opts.limit ?? 100).map((t, i, arr) => {
    const prev = arr[i - 1];
    if (!prev || prev.gold !== t.gold || prev.silver !== t.silver || prev.bronze !== t.bronze) rank = i + 1;
    return { ...t, rank };
  });
}
