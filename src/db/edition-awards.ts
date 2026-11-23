// An edition's award catalogue, its prize liability, and the payouts that
// follow from official results and jury decisions.
//
// The awards themselves live where src/db/nkl.ts keeps them
// (competition_events.awards): each one proposed → approved → published, and
// only a published one is public. This module adds what the brief of 23
// November 2026 asked for on top of that list:
//
//   - loading the approved NKL 2027 catalogue (src/data/nkl-2027-awards.ts) in
//     one act, never twice (each catalogue award carries its key);
//   - the prize liability, worked out from the categories the edition actually
//     runs: a category prize counts once per individual (or team) category,
//     and twice for the two bronzes;
//   - payouts (competition_events.award_payouts): one per winner, created from
//     the OFFICIAL results of a category (final or corrected — never
//     provisional) or recorded from a jury decision, then approved, presented
//     and paid with a reference. Bank details are never stored here.

import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, assertCanAnywhere, can } from '@/lib/rbac';
import { officialResults } from './matches';
import type { EditionAward } from './nkl';
import { NKL_2027_AWARDS, NKL_2027_AWARDS_AUTHORITY, AWARD_GROUPS, type AwardGroup } from '@/data/nkl-2027-awards';

type DB = any;

export class AwardsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AwardsError';
    this.code = code;
  }
}

const TEAM = ['team_kata', 'team_kumite'];
const eventScope = (event: any) => ({ stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId });
const who = (ctx: AuditContext) => String((ctx.principal as any)?.label ?? 'administrator');

async function loadEvent(db: DB, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new AwardsError('unknown_event', 'Unknown competition.');
  return event;
}
const awardsOf = (event: any): EditionAward[] => (Array.isArray(event?.awards) ? event.awards : []);

export interface CategoryCounts { individual: number; team: number }
export function categoryCounts(categories: Array<{ discipline: string }>): CategoryCounts {
  const team = categories.filter((c) => TEAM.includes(c.discipline)).length;
  return { individual: categories.length - team, team };
}

/** How many times an award is given at this edition. */
export function multiplicity(a: EditionAward, counts: CategoryCounts): number {
  const per = Math.max(1, a.perCategory ?? 1);
  if (a.scope === 'each_individual_category') return counts.individual * per;
  if (a.scope === 'each_team_category') return counts.team * per;
  return 1;
}

/** The prize money the edition commits to, award by award and in total, by status. */
export function prizeLiability(awards: EditionAward[], counts: CategoryCounts) {
  const rows = awards.filter((a) => a.kind === 'prize_money' && a.amountPaise).map((a) => {
    const times = multiplicity(a, counts);
    return { id: a.id, title: a.title, group: a.group ?? null, status: a.status, amountPaise: a.amountPaise as number, times, totalPaise: (a.amountPaise as number) * times };
  });
  const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((n, r) => n + r.totalPaise, 0);
  return {
    rows,
    totalPaise: sum(() => true),
    approvedPaise: sum((r) => r.status !== 'proposed'),
    publishedPaise: sum((r) => r.status === 'published'),
    proposedPaise: sum((r) => r.status === 'proposed'),
  };
}

async function saveAwards(db: DB, ctx: AuditContext, event: any, next: EditionAward[], audit: Record<string, unknown>, now: Date) {
  await db.update(s.competitionEvents).set({ awards: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: audit as any });
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Load the approved catalogue onto an edition. An award already there — by
 * catalogue key, or by the same title — is left as it is, so loading twice
 * creates nothing twice. The owner's approved awards arrive approved (or
 * published, when asked); the generated additions arrive proposed.
 */
export async function loadAwardsCatalogue(db: DB, ctx: AuditContext, eventId: number, opts: { publish?: boolean } = {}, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:sanction', eventScope(event));
  const existing = awardsOf(event);
  const keys = new Set(existing.map((a) => a.key).filter(Boolean));
  const titles = new Set(existing.map((a) => norm(a.title)));
  const created: EditionAward[] = [];
  let skipped = 0;
  for (const spec of NKL_2027_AWARDS) {
    if (keys.has(spec.key) || titles.has(norm(spec.title))) { skipped++; continue; }
    created.push({
      id: randomUUID().slice(0, 8),
      kind: spec.kind, title: spec.title, detail: null,
      amountPaise: spec.amountRupees == null ? null : spec.amountRupees * 100,
      status: spec.approved ? (opts.publish ? 'published' : 'approved') : 'proposed',
      updatedAt: now.toISOString(),
      key: spec.key, group: spec.group, scope: spec.scope, place: spec.place, perCategory: spec.perCategory ?? 1,
      items: [...spec.items], eligibility: spec.eligibility, determination: spec.determination, presentation: spec.presentation,
      approvedBy: spec.approved ? NKL_2027_AWARDS_AUTHORITY : null,
    });
  }
  if (created.length) await saveAwards(db, ctx, event, [...existing, ...created], { awardsCatalogueLoaded: created.map((a) => `${a.key}:${a.status}`) }, now);
  return { created: created.length, skipped, published: created.filter((a) => a.status === 'published').length, proposed: created.filter((a) => a.status === 'proposed').length };
}

/**
 * Change an award's amount, number per category, wording or physical items.
 * Someone without the authority to sanction sends an approved or published
 * award back to proposed: a changed prize is approved again before it shows.
 */
export async function updateAward(
  db: DB, ctx: AuditContext,
  input: { eventId: number; awardId: string; amountPaise?: number | null; perCategory?: number; title?: string; eligibility?: string; determination?: string; items?: string[] },
  now: Date = new Date(),
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const list = awardsOf(event);
  const a = list.find((x) => x.id === input.awardId);
  if (!a) throw new AwardsError('unknown_award', 'That award is not on this edition.');
  const next: EditionAward = { ...a, updatedAt: now.toISOString() };
  if (input.amountPaise !== undefined) {
    if (a.kind === 'prize_money') {
      if (input.amountPaise == null || !Number.isInteger(input.amountPaise) || input.amountPaise <= 0) throw new AwardsError('prize_amount_required', 'Prize money needs an amount.');
      next.amountPaise = input.amountPaise;
    } else if (input.amountPaise) {
      // A trophy or certificate given money becomes prize money, items kept.
      if (!Number.isInteger(input.amountPaise) || input.amountPaise < 0) throw new AwardsError('bad_amount', 'Give the amount in rupees.');
      next.kind = 'prize_money';
      next.amountPaise = input.amountPaise;
    }
  }
  if (input.perCategory !== undefined) {
    if (!Number.isInteger(input.perCategory) || input.perCategory < 1 || input.perCategory > 4) throw new AwardsError('bad_count', 'A category gives this award between one and four times.');
    next.perCategory = input.perCategory;
  }
  if (input.title !== undefined) {
    const t = String(input.title).trim();
    if (!t) throw new AwardsError('award_title_required', 'Say what the award is.');
    next.title = t.slice(0, 160);
  }
  if (input.eligibility !== undefined) next.eligibility = String(input.eligibility).trim().slice(0, 600);
  if (input.determination !== undefined) next.determination = String(input.determination).trim().slice(0, 900);
  if (input.items !== undefined) next.items = input.items.map((i) => String(i).trim()).filter(Boolean).slice(0, 6);
  const authority = can(ctx.principal, 'competition:sanction', eventScope(event));
  if (!authority && a.status !== 'proposed') next.status = 'proposed';
  await saveAwards(db, ctx, event, list.map((x) => (x.id === a.id ? next : x)), {
    awardChanged: a.id, from: { amountPaise: a.amountPaise, perCategory: a.perCategory, status: a.status }, to: { amountPaise: next.amountPaise, perCategory: next.perCategory, status: next.status },
  }, now);
  return next;
}

/** Publish every approved award in one act (the authority to sanction). */
export async function publishApprovedAwards(db: DB, ctx: AuditContext, eventId: number, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:sanction', eventScope(event));
  const list = awardsOf(event);
  const n = list.filter((a) => a.status === 'approved').length;
  if (n) await saveAwards(db, ctx, event, list.map((a) => (a.status === 'approved' ? { ...a, status: 'published' as const, updatedAt: now.toISOString() } : a)), { awardsPublished: n }, now);
  return n;
}

export interface CatalogueLine {
  id: string; title: string; kind: string; amountPaise: number | null; times: number; totalPaise: number;
  items: string[]; eligibility: string | null; determination: string | null; presentation: string | null; perCategory: number; scope: string;
}

/** Awards grouped as the public page and the admin show them, with how often each is given. */
export function awardCatalogue(awards: EditionAward[], counts: CategoryCounts) {
  const order = Object.keys(AWARD_GROUPS) as AwardGroup[];
  const groups = new Map<string, CatalogueLine[]>();
  for (const a of awards) {
    const g = a.group && a.group in AWARD_GROUPS ? a.group : 'other';
    const times = multiplicity(a, counts);
    const line: CatalogueLine = {
      id: a.id, title: a.title, kind: a.kind, amountPaise: a.amountPaise, times, totalPaise: (a.amountPaise ?? 0) * times,
      items: a.items ?? [], eligibility: a.eligibility ?? a.detail ?? null, determination: a.determination ?? null,
      presentation: a.presentation ?? null, perCategory: a.perCategory ?? 1, scope: a.scope ?? 'edition',
    };
    groups.set(g, [...(groups.get(g) ?? []), line]);
  }
  return [...order, 'other']
    .filter((g) => groups.has(g))
    .map((g) => ({ group: g, label: (AWARD_GROUPS as Record<string, string>)[g] ?? 'Other awards', lines: groups.get(g)! }));
}

/** "₹1,00,000 to the gold medallist of each of the 58 individual categories" — the line under an award. */
export function awardReach(line: CatalogueLine, counts: CategoryCounts): string | null {
  if (line.scope === 'each_individual_category') {
    return `In each of the ${counts.individual} individual categories${line.perCategory > 1 ? `, to each of the ${line.perCategory} medallists` : ''}`;
  }
  if (line.scope === 'each_team_category') {
    return `In each of the ${counts.team} team ${counts.team === 1 ? 'category' : 'categories'}${line.perCategory > 1 ? `, to each of the ${line.perCategory} teams placed` : ''}`;
  }
  return null;
}

// ─── Winners and payouts ────────────────────────────────────────────────────

export type PayoutStatus = 'due' | 'approved' | 'presented' | 'paid' | 'withheld';
export const PAYOUT_STATUS_LABEL: Record<PayoutStatus, string> = {
  due: 'Due — awaiting approval', approved: 'Approved', presented: 'Presented', paid: 'Paid', withheld: 'Withheld',
};

export interface Payout {
  id: string;
  key: string;
  awardId: string;
  awardTitle: string;
  categoryId: number | null;
  categoryLabel: string | null;
  place: number | null;
  entryId: number | null;
  personId: number | null;
  delegationId: number | null;
  recipientName: string;
  citation: string | null;
  amountPaise: number;
  status: PayoutStatus;
  source: 'results' | 'jury' | 'standings';
  createdAt: string;
  history: Array<{ status: PayoutStatus; by: string; at: string; reference?: string | null; note?: string | null }>;
}

export const payoutsOf = (event: any): Payout[] => (Array.isArray(event?.awardPayouts) ? event.awardPayouts : []);

async function savePayouts(db: DB, ctx: AuditContext, event: any, next: Payout[], audit: Record<string, unknown>, now: Date) {
  await db.update(s.competitionEvents).set({ awardPayouts: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: 'update', newValue: audit as any });
}

const PLACE_BY_MEDAL: Record<string, 1 | 2 | 3> = { gold: 1, silver: 2, bronze: 3 };

/**
 * One payout for each medallist in each category whose results are official,
 * for the category prize the edition has approved. Results still provisional
 * produce nothing, and a payout already made is never made twice.
 */
export async function payoutsFromResults(db: DB, ctx: AuditContext, eventId: number, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const awards = awardsOf(event).filter((a) => a.status !== 'proposed' && a.kind === 'prize_money' && a.amountPaise && a.place && (a.scope === 'each_individual_category' || a.scope === 'each_team_category'));
  const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id));
  const existing = payoutsOf(event);
  const keys = new Set(existing.map((p) => p.key));
  const made: Payout[] = [];
  let provisional = 0;
  for (const c of cats as any[]) {
    const team = TEAM.includes(c.discipline);
    const results = await officialResults(db, c.id);
    const official = results.filter((r: any) => r.status === 'final' || r.status === 'corrected');
    if (results.length && !official.length) provisional++;
    if (!official.length) continue;
    const entryIds = official.map((r: any) => r.entryId);
    const entries = await db.select({ id: s.eventEntries.id, entryNo: s.eventEntries.entryNo, personId: s.eventEntries.personId, delegationId: s.eventEntries.delegationId }).from(s.eventEntries).where(inArray(s.eventEntries.id, entryIds));
    const personIds = entries.map((e: any) => e.personId).filter((x: any) => x != null);
    const people = personIds.length ? await db.select({ id: s.persons.id, name: s.persons.fullName }).from(s.persons).where(inArray(s.persons.id, personIds)) : [];
    const delIds = entries.map((e: any) => e.delegationId).filter((x: any) => x != null);
    const dels = delIds.length ? await db.select({ id: s.delegations.id, name: s.delegations.name }).from(s.delegations).where(inArray(s.delegations.id, delIds)) : [];
    for (const r of official as any[]) {
      const place = PLACE_BY_MEDAL[r.medal as string];
      if (!place) continue;
      const award = awards.find((a) => a.place === place && a.scope === (team ? 'each_team_category' : 'each_individual_category'));
      if (!award) continue;
      const key = `${award.id}:${c.id}:${r.entryId}`;
      if (keys.has(key)) continue;
      const e = entries.find((x: any) => x.id === r.entryId);
      const person = people.find((p: any) => p.id === e?.personId);
      const del = dels.find((d: any) => d.id === e?.delegationId);
      made.push({
        id: randomUUID().slice(0, 8), key, awardId: award.id, awardTitle: award.title,
        categoryId: c.id, categoryLabel: c.label, place, entryId: r.entryId, personId: e?.personId ?? null, delegationId: e?.delegationId ?? null,
        recipientName: person?.name ?? (del ? `${del.name} team` : `Entry ${e?.entryNo ?? r.entryId}`),
        citation: null, amountPaise: award.amountPaise as number, status: 'due', source: 'results', createdAt: now.toISOString(),
        history: [{ status: 'due', by: who(ctx), at: now.toISOString(), note: `From the official results of ${c.label}` }],
      });
      keys.add(key);
    }
  }
  if (made.length) await savePayouts(db, ctx, event, [...existing, ...made], { payoutsFromResults: made.length }, now);
  return { created: made.length, categoriesProvisional: provisional };
}

/** The medal table by delegation, from official results: golds, then silvers, then bronzes. */
export async function overallStandings(db: DB, eventId: number) {
  const rows = await db.select({
    entryId: s.competitionResults.entryId, medal: s.competitionResults.medal, status: s.competitionResults.status,
    id: s.competitionResults.id, supersedes: s.competitionResults.supersedesResultId,
    delegationId: s.eventEntries.delegationId, stateUnitId: s.eventEntries.stateUnitId,
  }).from(s.competitionResults)
    .innerJoin(s.eventEntries, eq(s.eventEntries.id, s.competitionResults.entryId))
    .where(eq(s.competitionResults.eventId, eventId));
  const superseded = new Set((rows as any[]).filter((r) => r.supersedes != null).map((r) => r.supersedes));
  const standing = (rows as any[]).filter((r) => !superseded.has(r.id) && (r.status === 'final' || r.status === 'corrected') && PLACE_BY_MEDAL[r.medal]);
  const table = new Map<number, { delegationId: number; gold: number; silver: number; bronze: number }>();
  for (const r of standing) {
    if (r.delegationId == null) continue;
    const t = table.get(r.delegationId) ?? { delegationId: r.delegationId, gold: 0, silver: 0, bronze: 0 };
    t[r.medal as 'gold' | 'silver' | 'bronze']++;
    table.set(r.delegationId, t);
  }
  const ids = [...table.keys()];
  const names = ids.length ? await db.select({ id: s.delegations.id, name: s.delegations.name, kind: s.delegations.organisationKind }).from(s.delegations).where(inArray(s.delegations.id, ids)) : [];
  const out = [...table.values()].map((t) => ({ ...t, name: (names as any[]).find((n) => n.id === t.delegationId)?.name ?? `Delegation ${t.delegationId}`, kind: (names as any[]).find((n) => n.id === t.delegationId)?.kind ?? null }));
  out.sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.name.localeCompare(b.name));
  let rank = 0;
  return out.map((t, i) => {
    const prev = out[i - 1];
    if (!prev || prev.gold !== t.gold || prev.silver !== t.silver || prev.bronze !== t.bronze) rank = i + 1;
    return { ...t, rank };
  });
}

/** Record the winner of a jury award (MVP, Best Coach …) or a standings award. The federation's act. */
export async function recordAwardWinner(
  db: DB, ctx: AuditContext,
  input: { eventId: number; awardId: string; recipientName: string; personId?: number | null; delegationId?: number | null; citation: string },
  now: Date = new Date(),
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:sanction', eventScope(event));
  const award = awardsOf(event).find((a) => a.id === input.awardId);
  if (!award) throw new AwardsError('unknown_award', 'That award is not on this edition.');
  if (award.status === 'proposed') throw new AwardsError('award_not_approved', 'Approve the award before naming its winner.');
  if (award.scope === 'each_individual_category' || award.scope === 'each_team_category') throw new AwardsError('from_results', 'A category prize follows the official results; create it from the results.');
  const name = String(input.recipientName ?? '').trim();
  const citation = String(input.citation ?? '').trim();
  if (!name) throw new AwardsError('recipient_required', 'Name the winner.');
  if (!citation) throw new AwardsError('citation_required', 'Give the jury’s reason; it is on the record.');
  const existing = payoutsOf(event);
  const key = `${award.id}:${input.personId ?? input.delegationId ?? norm(name)}`;
  if (existing.some((p) => p.key === key && p.status !== 'withheld')) throw new AwardsError('already_recorded', `${name} is already recorded for ${award.title}.`);
  const p: Payout = {
    id: randomUUID().slice(0, 8), key, awardId: award.id, awardTitle: award.title, categoryId: null, categoryLabel: null,
    place: award.place ?? null, entryId: null, personId: input.personId ?? null, delegationId: input.delegationId ?? null,
    recipientName: name.slice(0, 160), citation: citation.slice(0, 600), amountPaise: award.amountPaise ?? 0, status: 'due',
    source: award.group === 'overall' ? 'standings' : 'jury', createdAt: now.toISOString(),
    history: [{ status: 'due', by: who(ctx), at: now.toISOString(), note: citation.slice(0, 300) }],
  };
  await savePayouts(db, ctx, event, [...existing, p], { awardWinner: { award: award.title, recipient: p.recipientName } }, now);
  return p;
}

const NEXT: Record<PayoutStatus, PayoutStatus[]> = {
  due: ['approved', 'withheld'], approved: ['presented', 'paid', 'withheld'], presented: ['paid', 'withheld'], paid: [], withheld: ['due'],
};

/**
 * Move a payout on. Approving or withholding is the authority to sanction;
 * recording a payment is finance's and needs its reference (a bank transfer
 * number) — the account it went to is never stored here.
 */
export async function setPayoutStatus(
  db: DB, ctx: AuditContext,
  input: { eventId: number; payoutId: string; status: PayoutStatus; reference?: string | null; note?: string | null },
  now: Date = new Date(),
) {
  const event = await loadEvent(db, input.eventId);
  if (input.status === 'paid') assertCanAnywhere(ctx.principal, 'finance:write');
  else if (input.status === 'presented') assertCan(ctx.principal, 'competition:write', eventScope(event));
  else assertCan(ctx.principal, 'competition:sanction', eventScope(event));
  const list = payoutsOf(event);
  const p = list.find((x) => x.id === input.payoutId);
  if (!p) throw new AwardsError('unknown_payout', 'That payout is not on this edition.');
  if (!NEXT[p.status].includes(input.status)) throw new AwardsError('bad_step', `A payout that is ${PAYOUT_STATUS_LABEL[p.status].toLowerCase()} cannot become ${PAYOUT_STATUS_LABEL[input.status].toLowerCase()}.`);
  const reference = String(input.reference ?? '').trim().slice(0, 120) || null;
  const note = String(input.note ?? '').trim().slice(0, 300) || null;
  if (input.status === 'paid' && p.amountPaise > 0 && !reference) throw new AwardsError('reference_required', 'Give the payment reference (the bank transfer number).');
  if (input.status === 'withheld' && !note) throw new AwardsError('reason_required', 'Say why the prize is withheld.');
  const next: Payout = { ...p, status: input.status, history: [...p.history, { status: input.status, by: who(ctx), at: now.toISOString(), reference, note }] };
  await savePayouts(db, ctx, event, list.map((x) => (x.id === p.id ? next : x)), { payout: p.id, from: p.status, to: input.status, reference }, now);
  return next;
}

export function payoutSummary(payouts: Payout[]) {
  const sum = (f: (p: Payout) => boolean) => payouts.filter(f).reduce((n, p) => n + p.amountPaise, 0);
  return {
    count: payouts.length,
    duePaise: sum((p) => p.status === 'due'),
    approvedPaise: sum((p) => p.status === 'approved' || p.status === 'presented'),
    paidPaise: sum((p) => p.status === 'paid'),
    withheldPaise: sum((p) => p.status === 'withheld'),
  };
}

/** Winners the public may see: decided (approved, presented or paid), without amounts paid or references. */
export function publicWinners(payouts: Payout[]) {
  return payouts
    .filter((p) => p.status === 'approved' || p.status === 'presented' || p.status === 'paid')
    .map((p) => ({ award: p.awardTitle, category: p.categoryLabel, recipient: p.recipientName, citation: p.source === 'jury' ? p.citation : null }));
}

export async function editionAwardState(db: DB, eventId: number) {
  const event = await loadEvent(db, eventId);
  const cats = await db.select({ discipline: s.eventCategories.discipline }).from(s.eventCategories).where(eq(s.eventCategories.eventId, eventId));
  const counts = categoryCounts(cats);
  const awards = awardsOf(event);
  return { event, counts, awards, liability: prizeLiability(awards, counts), catalogue: awardCatalogue(awards, counts), payouts: payoutsOf(event) };
}

