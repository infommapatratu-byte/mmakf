// The official weigh-in (NKL brief, Part 15).
//
// Every weighing is a row of weigh_in_records, append-only: unofficial checks
// and official weighings, the scale used, the tolerance applied, the outcome,
// the attempt number and the operator. A correction is a NEW row naming the one
// it corrects, who made it and why — the original is never altered.
//
// An official weighing needs a scale registered for the event with its
// calibration evidence. The weight limits are the category's own; the
// tolerance is the event's setting. A failed weight leaves the competitor off
// the mat until an official decides: a re-weigh, an approved exception (the
// Competition Directorate's act), or disqualification.
//
// Weigh-in information is for the officials who hold competition:write; it is
// never part of any public page.

import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, type Principal } from '@/lib/rbac';
import { entriesAreLocked } from './competition';
import { isUniqueViolation } from './pgerror';

type DB = any;

export class WeighInError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'WeighInError';
    this.code = code;
  }
}

export type WeighInStatus =
  | 'not_scheduled' | 'not_checked_in' | 'unofficial_check' | 'official_pending'
  | 'passed' | 'failed_weight' | 'absent' | 'exception_pending' | 'approved_exception' | 'disqualified';

export const WEIGH_IN_LABEL: Record<WeighInStatus, string> = {
  not_scheduled: 'Not scheduled',
  not_checked_in: 'Not checked in',
  unofficial_check: 'Unofficial check',
  official_pending: 'Official weigh-in pending',
  passed: 'Passed',
  failed_weight: 'Failed weight',
  absent: 'Absent',
  exception_pending: 'Exception pending',
  approved_exception: 'Approved exception',
  disqualified: 'Disqualified',
};

async function load(db: DB, entryId: number) {
  const [entry] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entryId)).limit(1);
  if (!entry) throw new WeighInError('unknown_entry', 'Unknown entry.');
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, entry.eventId)).limit(1);
  const [category] = await db.select().from(s.eventCategories).where(eq(s.eventCategories.id, entry.categoryId)).limit(1);
  return { entry, event, category };
}

const scopeOf = (event: any, entry?: any) => ({
  stateUnitId: entry?.stateUnitId ?? event.stateUnitId, districtUnitId: event.districtUnitId, dojoId: entry?.dojoId ?? null,
});

/** Register a scale with its calibration evidence. */
export async function registerScale(
  db: DB,
  ctx: AuditContext,
  input: { eventId: number; code: string; label: string; calibratedOn?: string | null; certificateRef?: string | null; checkWeightGrams?: number | null; checkReadingGrams?: number | null; checkedByPersonId?: number | null }
) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, input.eventId)).limit(1);
  if (!event) throw new WeighInError('unknown_event', 'Unknown event.');
  assertCan(ctx.principal, 'competition:write', scopeOf(event));
  const code = String(input.code ?? '').trim().toUpperCase();
  if (!code || !input.label?.trim()) throw new WeighInError('scale_incomplete', 'A scale needs a code and a description.');
  for (const v of [input.checkWeightGrams, input.checkReadingGrams]) {
    if (v != null && (!Number.isInteger(v) || v <= 0)) throw new WeighInError('bad_weight', 'Check weights are whole grams above zero.');
  }
  try {
    const [row] = await db.insert(s.weighInScales).values({
      eventId: event.id, code, label: input.label.trim().slice(0, 120),
      calibratedOn: input.calibratedOn || null, certificateRef: input.certificateRef?.trim() || null,
      checkWeightGrams: input.checkWeightGrams ?? null, checkReadingGrams: input.checkReadingGrams ?? null,
      checkedByPersonId: input.checkedByPersonId ?? null,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'weigh_in_scale', entityId: row.id, action: 'create', newValue: { eventId: event.id, code, calibratedOn: row.calibratedOn, certificateRef: row.certificateRef } });
    return row;
  } catch (err: any) {
    if (isUniqueViolation(err)) throw new WeighInError('scale_exists', `Scale ${code} is already registered for this event.`);
    throw err;
  }
}

/** Whether a weight meets the category's limits, allowing the event's tolerance. */
export function weightOutcome(grams: number, category: { minWeightGrams?: number | null; maxWeightGrams?: number | null }, toleranceGrams = 0) {
  const min = category.minWeightGrams ?? null;
  const max = category.maxWeightGrams ?? null;
  if (min == null && max == null) return 'no_limit' as const;
  const ok = (min == null || grams >= min - toleranceGrams) && (max == null || grams <= max + toleranceGrams);
  return ok ? 'passed' as const : 'failed' as const;
}

/** Record a weighing. Official weighings move the entry; unofficial checks never do. */
export async function recordWeighing(
  db: DB,
  ctx: AuditContext,
  input: { entryId: number; kind: 'unofficial' | 'official'; grams: number; scaleCode?: string | null; operatorPersonId: number },
  now = new Date()
) {
  const { entry, event, category } = await load(db, input.entryId);
  assertCan(ctx.principal, 'competition:write', scopeOf(event, entry));
  if (entriesAreLocked(event)) throw new WeighInError('results_final', 'This event’s results are final; its weigh-in is closed.');
  if (input.kind !== 'unofficial' && input.kind !== 'official') throw new WeighInError('bad_kind', 'A weighing is unofficial or official.');
  if (!Number.isInteger(input.grams) || input.grams <= 0 || input.grams > 300_000) {
    throw new WeighInError('bad_weight', 'Record the weight in whole grams, for example 61250 for 61.25 kg.');
  }
  const [operator] = await db.select({ id: s.persons.id }).from(s.persons).where(eq(s.persons.id, input.operatorPersonId)).limit(1);
  if (!operator) throw new WeighInError('unknown_official', 'The weigh-in official is not on the federation register.');
  if (input.kind === 'official') {
    if (!['checked_in', 'weighed_in'].includes(entry.status)) {
      throw new WeighInError('not_checked_in', `Check the competitor in before the official weigh-in; this entry is ${entry.status.replace(/_/g, ' ')}.`);
    }
    const code = String(input.scaleCode ?? '').trim().toUpperCase();
    if (!code) throw new WeighInError('scale_required', 'An official weighing names the scale used.');
    const [scale] = await db.select().from(s.weighInScales).where(and(eq(s.weighInScales.eventId, event.id), eq(s.weighInScales.code, code))).limit(1);
    if (!scale) throw new WeighInError('unknown_scale', `Scale ${code} is not registered for this event.`);
    if (!scale.calibratedOn && !scale.certificateRef) {
      throw new WeighInError('scale_not_calibrated', `Scale ${code} has no calibration record; an official weight cannot be taken on it.`);
    }
  } else if (!['confirmed', 'checked_in', 'weighed_in'].includes(entry.status)) {
    throw new WeighInError('entry_not_active', `This entry is ${entry.status.replace(/_/g, ' ')}.`);
  }
  const tolerance = event.weightToleranceGrams ?? 0;
  const outcome = weightOutcome(input.grams, category, tolerance);
  const prior = await db.select({ id: s.weighInRecords.id }).from(s.weighInRecords)
    .where(and(eq(s.weighInRecords.entryId, entry.id), eq(s.weighInRecords.kind, input.kind)));
  const [row] = await db.insert(s.weighInRecords).values({
    eventId: event.id, entryId: entry.id, kind: input.kind, grams: input.grams,
    scaleCode: input.scaleCode ? String(input.scaleCode).trim().toUpperCase() : null,
    toleranceGrams: tolerance, outcome, attempt: prior.length + 1,
    operatorPersonId: input.operatorPersonId, operatorUserId: ctx.principal.userId ?? null, recordedAt: now,
  }).returning();
  let entryRow = entry;
  if (input.kind === 'official') {
    [entryRow] = await db.update(s.eventEntries).set({
      weighInGrams: input.grams, weighInAt: now, weighInByPersonId: input.operatorPersonId,
      status: outcome === 'failed' ? 'checked_in' : 'weighed_in', updatedAt: now,
    }).where(eq(s.eventEntries.id, entry.id)).returning();
  }
  await writeAudit(db, ctx, {
    entityType: 'event_entry', entityId: entry.id, action: 'update',
    newValue: { weighIn: { recordId: row.id, kind: input.kind, grams: input.grams, outcome, attempt: row.attempt, tolerance, scale: row.scaleCode } },
  });
  return { record: row, entry: entryRow, outcome };
}

/** Correct a weighing: a new record that names the original and the reason. */
export async function correctWeighing(db: DB, ctx: AuditContext, input: { recordId: number; grams: number; reason: string }, now = new Date()) {
  const [orig] = await db.select().from(s.weighInRecords).where(eq(s.weighInRecords.id, input.recordId)).limit(1);
  if (!orig) throw new WeighInError('unknown_record', 'Unknown weigh-in record.');
  const { entry, event, category } = await load(db, orig.entryId);
  assertCan(ctx.principal, 'competition:write', scopeOf(event, entry));
  if (entriesAreLocked(event)) throw new WeighInError('results_final', 'This event’s results are final; its weigh-in is closed.');
  if (!input.reason?.trim()) throw new WeighInError('reason_required', 'A correction must say why the recorded weight was wrong.');
  if (!Number.isInteger(input.grams) || input.grams <= 0 || input.grams > 300_000) throw new WeighInError('bad_weight', 'Whole grams above zero.');
  const outcome = weightOutcome(input.grams, category, orig.toleranceGrams);
  const [row] = await db.insert(s.weighInRecords).values({
    eventId: orig.eventId, entryId: orig.entryId, kind: orig.kind, grams: input.grams, scaleCode: orig.scaleCode,
    toleranceGrams: orig.toleranceGrams, outcome, attempt: orig.attempt, operatorPersonId: orig.operatorPersonId,
    operatorUserId: ctx.principal.userId ?? null, correctsRecordId: orig.id, correctionReason: input.reason.trim(), recordedAt: now,
  }).returning();
  if (orig.kind === 'official') {
    await db.update(s.eventEntries).set({
      weighInGrams: input.grams, status: outcome === 'failed' ? 'checked_in' : 'weighed_in', updatedAt: now,
    }).where(and(eq(s.eventEntries.id, entry.id), inArray(s.eventEntries.status, ['checked_in', 'weighed_in'] as any)));
  }
  await writeAudit(db, { ...ctx, reason: input.reason.trim() }, {
    entityType: 'event_entry', entityId: entry.id, action: 'update',
    oldValue: { weighIn: { recordId: orig.id, grams: orig.grams, outcome: orig.outcome } },
    newValue: { weighIn: { recordId: row.id, grams: input.grams, outcome, corrects: orig.id } },
  });
  return { record: row, outcome };
}

/** A delegation or official asks for an exception after a failed weight. */
export async function requestException(db: DB, ctx: AuditContext, input: { entryId: number; reason: string }, now = new Date()) {
  const { entry, event } = await load(db, input.entryId);
  assertCan(ctx.principal, 'competition:write', scopeOf(event, entry));
  if (!input.reason?.trim()) throw new WeighInError('reason_required', 'Say why an exception should be made.');
  const [open] = await db.select({ id: s.weighInExceptions.id }).from(s.weighInExceptions)
    .where(and(eq(s.weighInExceptions.entryId, entry.id), eq(s.weighInExceptions.status, 'pending'))).limit(1);
  if (open) throw new WeighInError('already_pending', 'An exception request is already waiting for a decision.');
  const [row] = await db.insert(s.weighInExceptions).values({
    eventId: event.id, entryId: entry.id, reason: input.reason.trim().slice(0, 1000), requestedByUserId: ctx.principal.userId ?? null, requestedAt: now,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'event_entry', entityId: entry.id, action: 'create', newValue: { weighInException: row.id } });
  return row;
}

/** The Competition Directorate decides an exception (competition:sanction). */
export async function decideException(db: DB, ctx: AuditContext, input: { exceptionId: number; decision: 'approve' | 'reject'; note: string }, now = new Date()) {
  assertCan(ctx.principal, 'competition:sanction', {});
  const [ex] = await db.select().from(s.weighInExceptions).where(eq(s.weighInExceptions.id, input.exceptionId)).limit(1);
  if (!ex) throw new WeighInError('unknown_exception', 'Unknown exception request.');
  if (ex.status !== 'pending') throw new WeighInError('already_decided', `This request is already ${ex.status}.`);
  if (!input.note?.trim()) throw new WeighInError('note_required', 'Record the reason for the decision.');
  const status = input.decision === 'approve' ? 'approved' : 'rejected';
  const [row] = await db.update(s.weighInExceptions).set({
    status, decidedAt: now, decidedByUserId: ctx.principal.userId ?? null, decisionNote: input.note.trim(),
  }).where(eq(s.weighInExceptions.id, ex.id)).returning();
  if (status === 'approved') {
    await db.update(s.eventEntries).set({ status: 'weighed_in', updatedAt: now })
      .where(and(eq(s.eventEntries.id, ex.entryId), eq(s.eventEntries.status, 'checked_in')));
  }
  await writeAudit(db, { ...ctx, reason: input.note.trim() }, {
    entityType: 'event_entry', entityId: ex.entryId, action: status === 'approved' ? 'approve' : 'reject',
    newValue: { weighInException: ex.id, status },
  });
  return row;
}

/** Disqualify for weight, or mark absent from the weigh-in. */
export async function closeWeighIn(db: DB, ctx: AuditContext, input: { entryId: number; outcome: 'disqualified' | 'absent'; reason: string }, now = new Date()) {
  const { entry, event } = await load(db, input.entryId);
  assertCan(ctx.principal, 'competition:write', scopeOf(event, entry));
  if (!input.reason?.trim()) throw new WeighInError('reason_required', 'Record the reason.');
  const status = input.outcome === 'disqualified' ? 'disqualified' : 'no_show';
  const [row] = await db.update(s.eventEntries).set({ status, withdrawnReason: input.reason.trim().slice(0, 500), updatedAt: now })
    .where(eq(s.eventEntries.id, entry.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.reason.trim() }, {
    entityType: 'event_entry', entityId: entry.id, action: 'update', oldValue: { status: entry.status }, newValue: { status, weighIn: input.outcome },
  });
  return row;
}

/** An entry's weigh-in status, from its record (brief, Part 15). */
export function weighInStatus(
  entry: { status: string },
  records: Array<{ kind: string; outcome: string; correctsRecordId?: number | null; recordedAt?: any; id: number }>,
  exceptions: Array<{ status: string }>,
  category: { minWeightGrams?: number | null; maxWeightGrams?: number | null }
): WeighInStatus {
  if (entry.status === 'disqualified') return 'disqualified';
  if (entry.status === 'no_show') return 'absent';
  if (exceptions.some((e) => e.status === 'approved')) return 'approved_exception';
  if (exceptions.some((e) => e.status === 'pending')) return 'exception_pending';
  const needsWeight = category.minWeightGrams != null || category.maxWeightGrams != null;
  if (!needsWeight) return 'not_scheduled';
  // The latest effective official record: a correction supersedes what it corrects.
  const corrected = new Set(records.map((r) => r.correctsRecordId).filter(Boolean));
  const official = records.filter((r) => r.kind === 'official' && !corrected.has(r.id)).sort((a, b) => b.id - a.id)[0];
  if (official) return official.outcome === 'failed' ? 'failed_weight' : 'passed';
  if (!['checked_in', 'weighed_in'].includes(entry.status)) return 'not_checked_in';
  if (records.some((r) => r.kind === 'unofficial')) return 'unofficial_check';
  return 'official_pending';
}

/** The weigh-in board for one event (and optionally one category). Officials only. */
export async function weighInBoard(db: DB, principal: Principal, eventId: number, categoryId?: number | null) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new WeighInError('unknown_event', 'Unknown event.');
  assertCan(principal, 'competition:write', scopeOf(event));
  const cats = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, eventId));
  const weighed = cats.filter((c: any) => (c.minWeightGrams != null || c.maxWeightGrams != null) && (categoryId == null || c.id === categoryId));
  if (!weighed.length) return { event, scales: await db.select().from(s.weighInScales).where(eq(s.weighInScales.eventId, eventId)), rows: [] };
  const catById = new Map(weighed.map((c: any) => [c.id, c]));
  const entries = await db.select({ e: s.eventEntries, name: s.persons.fullName, federationId: s.persons.federationId })
    .from(s.eventEntries).leftJoin(s.persons, eq(s.persons.id, s.eventEntries.personId))
    .where(and(eq(s.eventEntries.eventId, eventId), inArray(s.eventEntries.categoryId, [...catById.keys()] as number[])))
    .orderBy(asc(s.eventEntries.categoryId), asc(s.persons.fullName));
  const ids = entries.map((r: any) => r.e.id);
  const records = ids.length ? await db.select().from(s.weighInRecords).where(inArray(s.weighInRecords.entryId, ids)).orderBy(desc(s.weighInRecords.id)) : [];
  const exceptions = ids.length ? await db.select().from(s.weighInExceptions).where(inArray(s.weighInExceptions.entryId, ids)) : [];
  const rows = entries.filter((r: any) => r.e.status !== 'withdrawn').map((r: any) => {
    const cat: any = catById.get(r.e.categoryId);
    const rec = records.filter((x: any) => x.entryId === r.e.id);
    const exc = exceptions.filter((x: any) => x.entryId === r.e.id);
    const status = weighInStatus(r.e, rec, exc, cat);
    return {
      entryId: r.e.id, entryNo: r.e.entryNo, name: r.name, federationId: r.federationId, category: cat.label,
      minGrams: cat.minWeightGrams, maxGrams: cat.maxWeightGrams, status, statusLabel: WEIGH_IN_LABEL[status],
      lastGrams: rec.find((x: any) => x.kind === 'official')?.grams ?? rec[0]?.grams ?? null,
      attempts: rec.filter((x: any) => x.kind === 'official' && !x.correctsRecordId).length,
      records: rec, exceptions: exc,
    };
  });
  return { event, scales: await db.select().from(s.weighInScales).where(eq(s.weighInScales.eventId, eventId)), rows };
}
