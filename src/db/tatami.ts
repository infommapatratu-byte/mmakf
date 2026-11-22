// Tatamis, the schedule engine and the control room (docs/MASTER-TRACKER.md:
// SCH-01, TAT-01, TAT-02).
//
// THE SCHEDULE ENGINE PLANS, PREVIEWS, THEN APPLIES. planSchedule() is a pure
// function: given the bouts still to be fought, the tatamis, the start time and
// the durations the office sets, it lays every category onto one tatami (a
// category stays on its tatami, in round order), balances the load, and reports
// conflicts BEFORE anything is saved — an athlete due on two tatamis at once,
// or with less rest than the office asked for. applySchedule() writes the plan
// to the bouts that have not started, and refuses to touch a bout that has.
//
// No duration is assumed: the office states the bout and kata durations, the
// changeover and the break between categories each time it plans.
//
// The Tatami OS board and the control room are reads over the same bouts the
// scoring console (src/db/matches.ts) writes, so what a tatami shows is what
// the record says.

import { and, asc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, type Principal } from '@/lib/rbac';
import { isUniqueViolation } from './pgerror';

type DB = any;

export class TatamiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'TatamiError';
    this.code = code;
  }
}

const OPEN = ['scheduled', 'called', 'in_progress', 'paused'];
const ON_MAT = ['called', 'in_progress', 'paused'];
const DONE = ['completed', 'walkover', 'disqualification', 'cancelled', 'under_protest'];

async function loadEvent(db: DB, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new TatamiError('unknown_event', 'Unknown event.');
  return event;
}
const scope = (e: any) => ({ stateUnitId: e.stateUnitId, districtUnitId: e.districtUnitId, dojoId: e.organiserDojoId ?? null });

// ─── Tatami registry ────────────────────────────────────────────────────────

export async function registerTatami(
  db: DB, ctx: AuditContext,
  input: { eventId: number; code: string; name: string; location?: string | null; equipment?: string | null; medicalContact?: string | null; operatorUserId?: number | null }
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', scope(event));
  const code = String(input.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{1,12}$/.test(code)) throw new TatamiError('bad_code', 'A tatami code is up to 12 letters, digits or hyphens, e.g. T1.');
  if (!input.name?.trim()) throw new TatamiError('name_required', 'Give the tatami a name, e.g. “Tatami 1”.');
  try {
    const [row] = await db.insert(s.tatamis).values({
      eventId: event.id, code, name: input.name.trim().slice(0, 60), location: input.location?.trim() || null,
      equipment: input.equipment?.trim() || null, medicalContact: input.medicalContact?.trim() || null,
      operatorUserId: input.operatorUserId ?? null,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'tatami', entityId: row.id, action: 'create', newValue: { eventId: event.id, code } });
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new TatamiError('already_registered', `Tatami ${code} is already registered for this event.`);
    throw err;
  }
}

/** Pause, resume or close a tatami from the control room. A reason is required to pause or close. */
export async function setTatamiStatus(db: DB, ctx: AuditContext, input: { tatamiId: number; status: 'active' | 'paused' | 'closed'; reason?: string }, now = new Date()) {
  const [t] = await db.select().from(s.tatamis).where(eq(s.tatamis.id, input.tatamiId)).limit(1);
  if (!t) throw new TatamiError('unknown_tatami', 'Unknown tatami.');
  const event = await loadEvent(db, t.eventId);
  assertCan(ctx.principal, 'competition:write', scope(event));
  if (!['active', 'paused', 'closed'].includes(input.status)) throw new TatamiError('bad_status', 'A tatami is active, paused or closed.');
  if (input.status !== 'active' && !input.reason?.trim()) throw new TatamiError('reason_required', 'Say why the tatami stops; it is shown on its screen.');
  const [row] = await db.update(s.tatamis).set({ status: input.status, statusReason: input.status === 'active' ? null : input.reason!.trim(), updatedAt: now })
    .where(eq(s.tatamis.id, t.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.reason ?? null }, { entityType: 'tatami', entityId: t.id, action: 'update', oldValue: { status: t.status }, newValue: { status: input.status } });
  return row;
}

export async function eventTatamis(db: DB, eventId: number) {
  return db.select().from(s.tatamis).where(eq(s.tatamis.eventId, eventId)).orderBy(asc(s.tatamis.code));
}

// ─── The schedule engine ────────────────────────────────────────────────────

export interface PlanBout {
  id: number; matchNo: string; categoryId: number; categoryLabel?: string; discipline: string;
  roundOrder: number; status: string; redEntryId: number | null; blueEntryId: number | null;
}
export interface PlanSettings {
  startAt: Date;
  /** Minutes one bout or performance takes, by discipline. */
  minutes: Partial<Record<'kumite' | 'kata' | 'team_kumite' | 'team_kata', number>>;
  changeoverMinutes: number;
  categoryBreakMinutes: number;
  /** Least rest one athlete should have between two bouts. */
  restMinutes: number;
}
export interface PlannedBout { matchId: number; matchNo: string; tatami: string; startAt: Date; endAt: Date; categoryId: number }
export interface ScheduleConflict { kind: 'athlete_overlap' | 'short_rest'; personId: number; matchNos: string[]; detail: string }

const naturalNo = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/**
 * Lay the bouts out across the tatamis. Pure: nothing is read or written.
 * Categories are placed longest first, each on the tatami that is free
 * earliest, and stay there; within a category the bouts run in round order.
 */
export function planSchedule(
  bouts: PlanBout[],
  tatamiCodes: string[],
  settings: PlanSettings,
  peopleOfEntry: Map<number, number[]>
): { plan: PlannedBout[]; conflicts: ScheduleConflict[]; endsAt: Date | null } {
  if (!tatamiCodes.length) throw new TatamiError('no_tatamis', 'Register at least one tatami before scheduling.');
  for (const [k, v] of Object.entries(settings.minutes)) {
    if (v != null && (!Number.isFinite(v) || v <= 0 || v > 120)) throw new TatamiError('bad_duration', `The ${k.replace('_', ' ')} duration must be between 1 and 120 minutes.`);
  }
  for (const [label, v] of [['changeover', settings.changeoverMinutes], ['break', settings.categoryBreakMinutes], ['rest', settings.restMinutes]] as const) {
    if (!Number.isFinite(v) || v < 0 || v > 240) throw new TatamiError('bad_duration', `The ${label} must be between 0 and 240 minutes.`);
  }
  const todo = bouts.filter((b) => b.status === 'scheduled');
  const byCategory = new Map<number, PlanBout[]>();
  for (const b of todo) byCategory.set(b.categoryId, [...(byCategory.get(b.categoryId) ?? []), b]);
  const minutesOf = (b: PlanBout) => {
    const m = settings.minutes[b.discipline as keyof PlanSettings['minutes']];
    if (m == null) throw new TatamiError('duration_missing', `Set how long a ${b.discipline.replace('_', ' ')} bout takes.`);
    return m;
  };
  const categories = [...byCategory.entries()].map(([categoryId, list]) => {
    const sorted = [...list].sort((a, b) => a.roundOrder - b.roundOrder || naturalNo(a.matchNo, b.matchNo));
    const total = sorted.reduce((t, b) => t + minutesOf(b) + settings.changeoverMinutes, 0);
    return { categoryId, bouts: sorted, total };
  }).sort((a, b) => b.total - a.total || a.categoryId - b.categoryId);

  const clock = new Map(tatamiCodes.map((c) => [c, settings.startAt.getTime()]));
  const plan: PlannedBout[] = [];
  for (const cat of categories) {
    const tatami = [...clock.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0][0];
    let t = clock.get(tatami)!;
    for (const b of cat.bouts) {
      const end = t + minutesOf(b) * 60_000;
      plan.push({ matchId: b.id, matchNo: b.matchNo, tatami, startAt: new Date(t), endAt: new Date(end), categoryId: b.categoryId });
      t = end + settings.changeoverMinutes * 60_000;
    }
    clock.set(tatami, t + settings.categoryBreakMinutes * 60_000);
  }

  // Conflicts: one athlete in two places, or without the rest asked for.
  const boutById = new Map(todo.map((b) => [b.id, b]));
  const slots = new Map<number, Array<{ p: PlannedBout }>>();
  for (const p of plan) {
    const b = boutById.get(p.matchId)!;
    for (const entryId of [b.redEntryId, b.blueEntryId]) {
      if (entryId == null) continue;
      for (const personId of peopleOfEntry.get(entryId) ?? []) slots.set(personId, [...(slots.get(personId) ?? []), { p }]);
    }
  }
  const conflicts: ScheduleConflict[] = [];
  for (const [personId, list] of slots) {
    const sorted = [...list].sort((a, b) => a.p.startAt.getTime() - b.p.startAt.getTime());
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].p;
      const cur = sorted[i].p;
      if (cur.startAt < prev.endAt) {
        conflicts.push({ kind: 'athlete_overlap', personId, matchNos: [prev.matchNo, cur.matchNo], detail: `Due on ${prev.tatami} and ${cur.tatami} at the same time.` });
      } else if ((cur.startAt.getTime() - prev.endAt.getTime()) / 60_000 < settings.restMinutes) {
        conflicts.push({ kind: 'short_rest', personId, matchNos: [prev.matchNo, cur.matchNo], detail: `Only ${Math.round((cur.startAt.getTime() - prev.endAt.getTime()) / 60_000)} minutes of rest.` });
      }
    }
  }
  const endsAt = plan.length ? new Date(Math.max(...plan.map((p) => p.endAt.getTime()))) : null;
  return { plan, conflicts, endsAt };
}

/** Read the bouts and people of an event and plan them (nothing is saved). */
export async function previewSchedule(db: DB, principal: Principal, eventId: number, settings: PlanSettings) {
  const event = await loadEvent(db, eventId);
  assertCan(principal, 'competition:write', scope(event));
  const tatamiRows = (await eventTatamis(db, eventId)).filter((t: any) => t.status !== 'closed');
  const bouts = await db.select({
    id: s.matches.id, matchNo: s.matches.matchNo, categoryId: s.matches.categoryId, roundOrder: s.matches.roundOrder,
    status: s.matches.status, redEntryId: s.matches.redEntryId, blueEntryId: s.matches.blueEntryId,
    discipline: s.eventCategories.discipline, categoryLabel: s.eventCategories.label,
  }).from(s.matches).innerJoin(s.eventCategories, eq(s.eventCategories.id, s.matches.categoryId))
    .where(and(eq(s.matches.eventId, eventId), inArray(s.matches.status, OPEN as any)));
  const entryIds = [...new Set(bouts.flatMap((b: any) => [b.redEntryId, b.blueEntryId]).filter((x: any) => x != null))] as number[];
  const people = new Map<number, number[]>();
  if (entryIds.length) {
    const entries = await db.select({ id: s.eventEntries.id, personId: s.eventEntries.personId }).from(s.eventEntries).where(inArray(s.eventEntries.id, entryIds));
    for (const e of entries) if (e.personId) people.set(e.id, [e.personId]);
    const members = await db.select({ entryId: s.entryMembers.entryId, personId: s.entryMembers.personId }).from(s.entryMembers).where(inArray(s.entryMembers.entryId, entryIds));
    for (const m of members) people.set(m.entryId, [...(people.get(m.entryId) ?? []), m.personId]);
  }
  const result = planSchedule(bouts, tatamiRows.map((t: any) => t.code), settings, people);
  const label = new Map(bouts.map((b: any) => [b.id, b.categoryLabel]));
  return { event, tatamis: tatamiRows, ...result, labelOf: label };
}

/**
 * Save a plan to the bouts that have not started. A bout that has been called
 * or begun keeps its tatami and time. Conflicts must be acknowledged.
 */
export async function applySchedule(db: DB, ctx: AuditContext, input: { eventId: number; settings: PlanSettings; acknowledgeConflicts?: boolean }, now = new Date()) {
  const preview = await previewSchedule(db, ctx.principal, input.eventId, input.settings);
  if (preview.event.resultsFinalisedAt) throw new TatamiError('results_final', 'This event’s results are final; its schedule cannot be rewritten.');
  if (preview.conflicts.some((c) => c.kind === 'athlete_overlap') && !input.acknowledgeConflicts) {
    throw new TatamiError('conflicts', `${preview.conflicts.length} conflict(s) need attention first; review them, or confirm you accept them.`);
  }
  let changed = 0;
  for (const p of preview.plan) {
    const rows = await db.update(s.matches).set({ mat: p.tatami, scheduledAt: p.startAt, updatedAt: now })
      .where(and(eq(s.matches.id, p.matchId), eq(s.matches.status, 'scheduled'))).returning({ id: s.matches.id });
    changed += rows.length;
  }
  await writeAudit(db, ctx, {
    entityType: 'competition_event', entityId: input.eventId, action: 'update',
    newValue: { schedule: { bouts: changed, tatamis: preview.tatamis.map((t: any) => t.code), startAt: input.settings.startAt, conflicts: preview.conflicts.length, settings: input.settings } },
  });
  return { changed, conflicts: preview.conflicts, endsAt: preview.endsAt };
}

// ─── Tatami OS and the control room ─────────────────────────────────────────

async function boutRows(db: DB, eventId: number, mat?: string) {
  const rows = await db.select({
    id: s.matches.id, matchNo: s.matches.matchNo, round: s.matches.round, poolLabel: s.matches.poolLabel, mat: s.matches.mat,
    status: s.matches.status, scheduledAt: s.matches.scheduledAt, startedAt: s.matches.startedAt, endedAt: s.matches.endedAt,
    redScore: s.matches.redScore, blueScore: s.matches.blueScore, redEntryId: s.matches.redEntryId, blueEntryId: s.matches.blueEntryId,
    winnerEntryId: s.matches.winnerEntryId, winMethod: s.matches.winMethod, categoryLabel: s.eventCategories.label, discipline: s.eventCategories.discipline,
  }).from(s.matches).innerJoin(s.eventCategories, eq(s.eventCategories.id, s.matches.categoryId))
    .where(mat ? and(eq(s.matches.eventId, eventId), eq(s.matches.mat, mat)) : eq(s.matches.eventId, eventId));
  const entryIds = [...new Set(rows.flatMap((r: any) => [r.redEntryId, r.blueEntryId]).filter((x: any) => x != null))] as number[];
  const names = new Map<number, { name: string; club: string | null }>();
  if (entryIds.length) {
    const es = await db.select({ id: s.eventEntries.id, entryNo: s.eventEntries.entryNo, name: s.persons.fullName, club: s.dojos.name })
      .from(s.eventEntries).leftJoin(s.persons, eq(s.persons.id, s.eventEntries.personId)).leftJoin(s.dojos, eq(s.dojos.id, s.eventEntries.dojoId))
      .where(inArray(s.eventEntries.id, entryIds));
    for (const e of es) names.set(e.id, { name: e.name ?? e.entryNo, club: e.club ?? null });
  }
  const order = (a: any, b: any) => (a.scheduledAt ? new Date(a.scheduledAt).getTime() : Infinity) - (b.scheduledAt ? new Date(b.scheduledAt).getTime() : Infinity) || naturalNo(a.matchNo, b.matchNo);
  return rows.map((r: any) => ({ ...r, red: r.redEntryId ? names.get(r.redEntryId) ?? null : null, blue: r.blueEntryId ? names.get(r.blueEntryId) ?? null : null })).sort(order);
}

/** One tatami: the bout on the mat, the next two, the queue, and how late it runs. */
export function boardFrom(bouts: any[], now = new Date()) {
  const current = bouts.find((b) => ON_MAT.includes(b.status)) ?? null;
  const waiting = bouts.filter((b) => b.status === 'scheduled');
  const next = waiting[0] ?? null;
  // How late the tatami runs: a bout not yet under way, measured against its slot.
  const reference = current && current.status !== 'called' ? null : current ?? next;
  const lateMinutes = reference?.scheduledAt
    ? Math.max(0, Math.round((now.getTime() - new Date(reference.scheduledAt).getTime()) / 60_000))
    : 0;
  return {
    current, next, following: waiting[1] ?? null, queue: waiting.slice(2),
    done: bouts.filter((b) => DONE.includes(b.status)).length, remaining: bouts.filter((b) => OPEN.includes(b.status)).length,
    lateMinutes,
  };
}

export async function tatamiBoard(db: DB, principal: Principal, eventId: number, code: string, now = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(principal, 'competition:read', scope(event));
  const [tatami] = await db.select().from(s.tatamis).where(and(eq(s.tatamis.eventId, eventId), eq(s.tatamis.code, code.toUpperCase()))).limit(1);
  const bouts = await boutRows(db, eventId, code.toUpperCase());
  return { event, tatami: tatami ?? null, code: code.toUpperCase(), ...boardFrom(bouts, now) };
}

/** Every tatami at once, with the event's progress, delays and open cases. */
export async function controlRoom(db: DB, principal: Principal, eventId: number, now = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(principal, 'competition:read', scope(event));
  const registered = await eventTatamis(db, eventId);
  const bouts = await boutRows(db, eventId);
  const codes = [...new Set([...registered.map((t: any) => t.code), ...bouts.map((b: any) => b.mat).filter(Boolean)])].sort();
  const tatamis = codes.map((code) => {
    const t = registered.find((r: any) => r.code === code) ?? null;
    return { code, name: t?.name ?? code, status: t?.status ?? 'unregistered', statusReason: t?.statusReason ?? null, id: t?.id ?? null, ...boardFrom(bouts.filter((b: any) => b.mat === code), now) };
  });
  const protests = await db.select({ id: s.protests.id }).from(s.protests).where(and(eq(s.protests.eventId, eventId), inArray(s.protests.status, ['lodged', 'fee_pending', 'under_review'] as any)));
  return {
    event,
    tatamis,
    totals: {
      bouts: bouts.length,
      completed: bouts.filter((b: any) => DONE.includes(b.status)).length,
      remaining: bouts.filter((b: any) => OPEN.includes(b.status)).length,
      unscheduled: bouts.filter((b: any) => b.status === 'scheduled' && !b.mat).length,
      activeTatamis: tatamis.filter((t) => t.current).length,
      delayedTatamis: tatamis.filter((t) => t.lateMinutes >= 10).length,
      openProtests: protests.length,
    },
  };
}
