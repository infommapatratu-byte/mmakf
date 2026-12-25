// The National Karate League, phase A (docs/NKL-IMPLEMENTATION-PLAN.md).
//
// The NKL is a SERIES of competition events: every edition is a row of
// competition_events with series_code 'NKL', and every athlete, entry, draw,
// bout, result and ranking stays in the one competition domain
// (src/db/competition.ts, draws.ts, matches.ts, rankings.ts). This module adds
// what the brief asks for and the domain did not hold:
//
//   · the series settings of an edition: edition label, withdrawal and
//     substitution deadlines, the rule after the draw, weight tolerance, the
//     participation policy in force, and which public facts are confirmed;
//   · versioned participation policies, approved before anyone can accept
//     them, and the record of every acceptance (version, time, account);
//   · delegations — one organisation's party at one edition — and their members;
//   · the public view of an edition, which shows a fact only once it is
//     confirmed (brief, Part 2: never show unconfirmed venue, dates or guests as
//     confirmed).
//
// Withdrawals and substitutions are in src/db/withdrawals.ts, the weigh-in in
// src/db/weigh-in.ts.

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { assertCan, can, type Principal } from '@/lib/rbac';
import { enterEvent, checkEntryEligibility, CompetitionError, approvedPolicy, recordPolicyAcceptance, ENTRY_AWAITING_DECISION } from './competition';
import { isUniqueViolation } from './pgerror';
import { parsePlan } from './registration-pricing';
import { randomUUID } from 'node:crypto';

type DB = any;

export const NKL_SERIES = 'NKL';
export const NKL_POLICY_CODE = 'NKL-PARTICIPATION';

export class NklError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'NklError';
    this.code = code;
  }
}

async function loadEvent(db: DB, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new NklError('unknown_event', 'Unknown event.');
  return event;
}

const eventScope = (event: any) => ({ stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId });

// ─── Series settings ────────────────────────────────────────────────────────

/** The public facts whose status is tracked, and their labels. */
export const FACT_FIELDS = {
  dates: 'Dates',
  venue: 'Venue',
  city: 'City',
} as const;
export type FactField = keyof typeof FACT_FIELDS;
export type FactStatus = 'confirmed' | 'proposed';

export interface SeriesSettings {
  seriesCode?: string | null;
  editionLabel?: string | null;
  withdrawalDeadlineAt?: Date | string | null;
  substitutionDeadlineAt?: Date | string | null;
  substitutionAfterDraw?: 'directorate' | 'never';
  policyCode?: string | null;
  weightToleranceGrams?: number | null;
  factStatus?: Partial<Record<FactField, FactStatus>>;
}

function asDate(v: Date | string | null | undefined, label: string): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) throw new NklError('bad_date', `${label} is not a date.`);
  return d;
}

/** Set an edition's series settings. Configuration, so it needs the authority to sanction. */
export async function setSeriesSettings(db: DB, ctx: AuditContext, eventId: number, input: SeriesSettings, now = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const patch: Record<string, unknown> = { updatedAt: now };
  if (input.seriesCode !== undefined) patch.seriesCode = input.seriesCode ? String(input.seriesCode).trim().toUpperCase() : null;
  if (input.editionLabel !== undefined) patch.editionLabel = input.editionLabel ? String(input.editionLabel).trim().slice(0, 40) : null;
  if (input.withdrawalDeadlineAt !== undefined) patch.withdrawalDeadlineAt = asDate(input.withdrawalDeadlineAt, 'The withdrawal deadline');
  if (input.substitutionDeadlineAt !== undefined) patch.substitutionDeadlineAt = asDate(input.substitutionDeadlineAt, 'The substitution deadline');
  if (input.substitutionAfterDraw !== undefined) {
    if (!['directorate', 'never'].includes(input.substitutionAfterDraw)) {
      throw new NklError('bad_setting', 'After the draw, substitutions are either allowed with the directorate’s approval or not allowed.');
    }
    patch.substitutionAfterDraw = input.substitutionAfterDraw;
  }
  if (input.policyCode !== undefined) patch.policyCode = input.policyCode ? String(input.policyCode).trim().toUpperCase() : null;
  if (input.weightToleranceGrams !== undefined) {
    const t = input.weightToleranceGrams;
    if (t != null && (!Number.isInteger(t) || t < 0 || t > 5000)) {
      throw new NklError('bad_setting', 'The weight tolerance is a whole number of grams between 0 and 5,000.');
    }
    patch.weightToleranceGrams = t ?? null;
  }
  if (input.factStatus !== undefined) {
    const out: Record<string, FactStatus> = {};
    for (const [k, v] of Object.entries(input.factStatus ?? {})) {
      if (!(k in FACT_FIELDS)) throw new NklError('bad_setting', `Unknown fact "${k}".`);
      if (v !== 'confirmed' && v !== 'proposed') throw new NklError('bad_setting', `A fact is confirmed or proposed; "${v}" is neither.`);
      out[k] = v;
    }
    patch.factStatus = out;
  }
  const [row] = await db.update(s.competitionEvents).set(patch).where(eq(s.competitionEvents.id, eventId)).returning();
  await writeAudit(db, ctx, {
    entityType: 'competition_event', entityId: eventId, action: 'update',
    oldValue: {
      seriesCode: event.seriesCode, editionLabel: event.editionLabel, withdrawalDeadlineAt: event.withdrawalDeadlineAt,
      substitutionDeadlineAt: event.substitutionDeadlineAt, substitutionAfterDraw: event.substitutionAfterDraw,
      policyCode: event.policyCode, weightToleranceGrams: event.weightToleranceGrams, factStatus: event.factStatus,
    },
    newValue: patch,
  });
  return row;
}

// ─── The public view of an edition ──────────────────────────────────────────

export interface PublicFact {
  label: string;
  /** The value, only when the federation has marked it confirmed. */
  value: string | null;
  confirmed: boolean;
  /** The value the federation has PROPOSED, shown with the word "Proposed" and never as fact. */
  proposed: string | null;
}

/**
 * An edition as the public may see it. A fact is shown as a fact only when it
 * is marked confirmed. A proposed one is shown as proposed — the brief asks for
 * the proposed dates and city to be published "with appropriate status
 * indicators" — and an unmarked one reads "To be confirmed".
 */
export function publicEdition(event: any) {
  const status: Record<string, string> = (event.factStatus as any) ?? {};
  const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null);
  const dates = event.startsOn
    ? (event.endsOn && event.endsOn !== event.startsOn ? `${fmt(event.startsOn)} – ${fmt(event.endsOn)}` : fmt(event.startsOn))
    : null;
  const fact = (field: FactField, value: string | null): PublicFact => {
    const confirmed = status[field] === 'confirmed' && Boolean(value);
    const proposed = !confirmed && status[field] === 'proposed' && value ? value : null;
    return { label: FACT_FIELDS[field], value: confirmed ? value : null, confirmed, proposed };
  };
  return {
    code: event.code as string,
    title: event.title as string,
    editionLabel: (event.editionLabel as string | null) ?? null,
    status: event.status as string,
    facts: {
      dates: fact('dates', dates),
      venue: fact('venue', event.venue ?? null),
      city: fact('city', event.city ?? null),
    },
    /** ISO dates for structured data — present only when the dates are confirmed. */
    confirmedStart: status.dates === 'confirmed' ? (event.startsOn as string | null) : null,
    confirmedEnd: status.dates === 'confirmed' ? (event.endsOn as string | null) : null,
    registrationOpen: event.status === 'registration_open',
  };
}

const PUBLIC_STATUSES = ['published', 'registration_open', 'registration_closed', 'check_in', 'live', 'results_pending', 'results_final', 'archived'];

/** Every public edition of a series, newest first. */
export async function seriesEditions(db: DB, seriesCode = NKL_SERIES) {
  return db.select().from(s.competitionEvents)
    .where(and(eq(s.competitionEvents.seriesCode, seriesCode), inArray(s.competitionEvents.status, PUBLIC_STATUSES as any)))
    .orderBy(desc(s.competitionEvents.startsOn), desc(s.competitionEvents.id));
}

/** One public edition by its event code, with its categories. Null when not public. */
export async function publicEditionByCode(db: DB, code: string, seriesCode = NKL_SERIES) {
  const [event] = await db.select().from(s.competitionEvents)
    .where(and(eq(s.competitionEvents.code, code), eq(s.competitionEvents.seriesCode, seriesCode))).limit(1);
  if (!event || !PUBLIC_STATUSES.includes(event.status)) return null;
  const categories = await db.select().from(s.eventCategories)
    .where(eq(s.eventCategories.eventId, event.id))
    .orderBy(asc(s.eventCategories.displayOrder), asc(s.eventCategories.code));
  return { event, view: publicEdition(event), categories };
}

// ─── Awards and prize money ─────────────────────────────────────────────────
//
// The brief (22 Nov 2026): "Prize money: Proposed → Approved → Published"; "Do
// not invent prize money"; "The website must never automatically treat a
// proposed fact as confirmed." Every award the federation offers — a medal, a
// trophy, prize money, a certificate — is an item with its own status. Anyone
// who may configure the edition records one as PROPOSED; approving and
// publishing it is the act of the authority that sanctions competitions; the
// public sees a published item and nothing else.

export const AWARD_KINDS = {
  prize_money: 'Prize money',
  medal: 'Medals',
  trophy: 'Trophy',
  certificate: 'Certificate',
  other: 'Other award',
} as const;
export type AwardKind = keyof typeof AWARD_KINDS;
export type AwardStatus = 'proposed' | 'approved' | 'published';
export const AWARD_STATUSES: readonly AwardStatus[] = ['proposed', 'approved', 'published'];

export interface EditionAward {
  id: string;
  kind: AwardKind;
  title: string;
  detail: string | null;
  /** Prize money only: the amount, in paise. */
  amountPaise: number | null;
  status: AwardStatus;
  updatedAt: string;
  // ── A catalogue award (src/db/edition-awards.ts, src/data/nkl-2027-awards.ts) ──
  /** The catalogue key, so the catalogue is never loaded twice. */
  key?: string;
  group?: string;
  /** Paid once per individual category, once per team category, or once for the edition. */
  scope?: 'each_individual_category' | 'each_team_category' | 'edition';
  /** 1, 2 or 3: drawn from the official results. */
  place?: number;
  /** How many each category gives (two bronzes). */
  perCategory?: number;
  items?: string[];
  eligibility?: string;
  determination?: string;
  presentation?: string;
  approvedBy?: string | null;
}

function awardsOf(event: any): EditionAward[] {
  return Array.isArray(event?.awards) ? (event.awards as EditionAward[]) : [];
}

async function saveAwards(db: DB, ctx: AuditContext, event: any, next: EditionAward[], audit: { action: 'create' | 'update' | 'delete'; oldValue?: unknown; newValue?: unknown }, now: Date) {
  await db.update(s.competitionEvents).set({ awards: next as any, updatedAt: now }).where(eq(s.competitionEvents.id, event.id));
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: event.id, action: audit.action, oldValue: audit.oldValue as any, newValue: audit.newValue as any });
  return next;
}

/** Record an award as PROPOSED. Configuring the edition is enough to propose one. */
export async function proposeAward(
  db: DB, ctx: AuditContext,
  input: { eventId: number; kind: AwardKind; title: string; detail?: string | null; amountPaise?: number | null },
  now = new Date()
) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  if (!(input.kind in AWARD_KINDS)) throw new NklError('bad_award_kind', 'An award is prize money, medals, a trophy, a certificate or another award.');
  const title = String(input.title ?? '').trim();
  if (!title) throw new NklError('award_title_required', 'Say what the award is.');
  let amountPaise: number | null = null;
  if (input.kind === 'prize_money') {
    if (input.amountPaise == null || !Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new NklError('prize_amount_required', 'Prize money needs an amount.');
    }
    amountPaise = input.amountPaise;
  } else if (input.amountPaise != null) {
    throw new NklError('amount_not_applicable', 'Only prize money carries an amount.');
  }
  const award: EditionAward = {
    id: randomUUID().slice(0, 8),
    kind: input.kind, title: title.slice(0, 160), detail: String(input.detail ?? '').trim().slice(0, 600) || null,
    amountPaise, status: 'proposed', updatedAt: now.toISOString(),
  };
  return saveAwards(db, ctx, event, [...awardsOf(event), award], { action: 'create', newValue: { award } }, now);
}

/**
 * Move an award on: proposed → approved → published, or back to proposed. The
 * federation's act — approving or publishing needs the authority to sanction.
 */
export async function setAwardStatus(db: DB, ctx: AuditContext, input: { eventId: number; awardId: string; status: AwardStatus }, now = new Date()) {
  const event = await loadEvent(db, input.eventId);
  if (!AWARD_STATUSES.includes(input.status)) throw new NklError('bad_award_status', 'An award is proposed, approved or published.');
  assertCan(ctx.principal, input.status === 'proposed' ? 'competition:write' : 'competition:sanction', eventScope(event));
  const list = awardsOf(event);
  const award = list.find((a) => a.id === input.awardId);
  if (!award) throw new NklError('unknown_award', 'That award is not on this edition.');
  if (input.status === 'published' && award.status === 'proposed') {
    throw new NklError('award_not_approved', 'Approve the award before publishing it.');
  }
  const next = list.map((a) => (a.id === award.id ? { ...a, status: input.status, updatedAt: now.toISOString() } : a));
  return saveAwards(db, ctx, event, next, { action: 'update', oldValue: { awardId: award.id, status: award.status }, newValue: { awardId: award.id, status: input.status } }, now);
}

/** Remove an award that is not published. A published one is first moved back to proposed. */
export async function removeAward(db: DB, ctx: AuditContext, input: { eventId: number; awardId: string }, now = new Date()) {
  const event = await loadEvent(db, input.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  const list = awardsOf(event);
  const award = list.find((a) => a.id === input.awardId);
  if (!award) throw new NklError('unknown_award', 'That award is not on this edition.');
  if (award.status === 'published') throw new NklError('award_published', 'A published award is taken back to proposed before it is removed, so the change is on record.');
  return saveAwards(db, ctx, event, list.filter((a) => a.id !== award.id), { action: 'delete', oldValue: { award } }, now);
}

/** What the public may see: published awards only, prize money first. */
export function publicAwards(event: any): EditionAward[] {
  const order: AwardKind[] = ['prize_money', 'medal', 'trophy', 'certificate', 'other'];
  return awardsOf(event)
    .filter((a) => a.status === 'published')
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Every award with its status, for the admin screen. */
export function editionAwards(event: any): EditionAward[] {
  return awardsOf(event);
}

// ─── Participation policies ─────────────────────────────────────────────────

/** Store a new DRAFT version. It cannot be accepted until it is approved. */
export async function draftPolicy(db: DB, ctx: AuditContext, input: { code: string; version: string; title: string; body: string }) {
  if (!can(ctx.principal, 'competition:write', {})) {
    assertCan(ctx.principal, 'competition:sanction', {});
  }
  const code = String(input.code ?? '').trim().toUpperCase();
  const version = String(input.version ?? '').trim();
  if (!code || !version || !input.title?.trim() || !input.body?.trim()) {
    throw new NklError('policy_incomplete', 'A policy needs a code, a version, a title and its text.');
  }
  const [exists] = await db.select({ id: s.competitionPolicies.id }).from(s.competitionPolicies)
    .where(and(eq(s.competitionPolicies.code, code), eq(s.competitionPolicies.version, version))).limit(1);
  if (exists) throw new NklError('policy_version_exists', `${code} version ${version} already exists; a published text is never edited — make a new version.`);
  const [row] = await db.insert(s.competitionPolicies).values({
    code, version, title: input.title.trim(), body: input.body.trim(), status: 'draft',
    createdByUserId: ctx.principal.userId ?? null,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'competition_policy', entityId: row.id, action: 'create', newValue: { code, version, title: row.title } });
  return row;
}

/**
 * Approve a draft. The Competition Directorate's act (competition:sanction):
 * the previous approved version of the same code is retired, and from now on
 * entrants accept THIS text.
 */
export async function approvePolicy(db: DB, ctx: AuditContext, input: { policyId: number; note: string }, now = new Date()) {
  assertCan(ctx.principal, 'competition:sanction', {});
  if (!input.note?.trim()) throw new NklError('note_required', 'Say who approved the text and under what authority.');
  const [policy] = await db.select().from(s.competitionPolicies).where(eq(s.competitionPolicies.id, input.policyId)).limit(1);
  if (!policy) throw new NklError('unknown_policy', 'Unknown policy.');
  if (policy.status !== 'draft') throw new NklError('not_draft', `This version is ${policy.status}; only a draft can be approved.`);
  await db.update(s.competitionPolicies).set({ status: 'retired' })
    .where(and(eq(s.competitionPolicies.code, policy.code), eq(s.competitionPolicies.status, 'approved')));
  const [row] = await db.update(s.competitionPolicies).set({
    status: 'approved', approvedAt: now, approvedByUserId: ctx.principal.userId ?? null, approvalNote: input.note.trim(),
  }).where(eq(s.competitionPolicies.id, policy.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.note.trim() }, {
    entityType: 'competition_policy', entityId: policy.id, action: 'approve',
    oldValue: { status: 'draft' }, newValue: { status: 'approved', code: policy.code, version: policy.version },
  });
  return row;
}

/** The approved version of a policy, or null while none is approved. */
export async function activePolicy(db: DB, code: string) {
  return approvedPolicy(db, code);
}

export async function policyVersions(db: DB, code: string) {
  return db.select().from(s.competitionPolicies)
    .where(eq(s.competitionPolicies.code, String(code).toUpperCase()))
    .orderBy(desc(s.competitionPolicies.createdAt));
}


/**
 * Record that someone accepted the event's policy in force. Required before an
 * entry is paid for (brief, Part 12): the version, the time and the account are
 * stored, and a person or delegation is named.
 */
export async function acceptPolicy(
  db: DB,
  ctx: AuditContext,
  input: { eventId: number; acceptedName: string; personId?: number | null; delegationId?: number | null; actingAs?: 'self' | 'guardian' | 'delegation' },
  now = new Date()
) {
  const event = await loadEvent(db, input.eventId);
  if (!event.policyCode) throw new NklError('no_policy', 'This event has no participation policy to accept.');
  const policy = await activePolicy(db, event.policyCode);
  if (!policy) throw new NklError('policy_not_approved', 'The participation policy for this event has not been approved yet, so entries cannot be paid for.');
  const name = String(input.acceptedName ?? '').trim();
  if (name.length < 2) throw new NklError('name_required', 'Type your full name to accept the policy.');
  if (input.personId == null && input.delegationId == null) {
    throw new NklError('who_required', 'Say whom the acceptance is for: the athlete or the delegation.');
  }
  const actingAs = input.actingAs ?? (input.delegationId != null ? 'delegation' : 'self');
  if (!['self', 'guardian', 'delegation'].includes(actingAs)) throw new NklError('bad_role', 'Accepting as self, guardian or delegation.');
  const row = await recordPolicyAcceptance(db, ctx, {
    policy, eventId: event.id, acceptedName: name,
    personId: input.personId ?? null, delegationId: input.delegationId ?? null, actingAs: actingAs as 'self' | 'guardian' | 'delegation',
  }, now);
  return { acceptance: row, policy };
}

/** Whether the person or delegation has accepted the policy version now in force. */
export async function hasAcceptedPolicy(db: DB, input: { eventId: number; personId?: number | null; delegationId?: number | null }) {
  const event = await loadEvent(db, input.eventId);
  if (!event.policyCode) return { required: false, accepted: true, policy: null };
  const policy = await activePolicy(db, event.policyCode);
  if (!policy) return { required: true, accepted: false, policy: null };
  const who = input.delegationId != null
    ? eq(s.policyAcceptances.delegationId, input.delegationId)
    : eq(s.policyAcceptances.personId, input.personId ?? -1);
  const [hit] = await db.select({ id: s.policyAcceptances.id }).from(s.policyAcceptances)
    .where(and(eq(s.policyAcceptances.policyId, policy.id), eq(s.policyAcceptances.eventId, event.id), who)).limit(1);
  return { required: true, accepted: Boolean(hit), policy };
}

// ─── Readiness (brief, Phase 32) ────────────────────────────────────────────

export type ReadinessState = 'done' | 'todo' | 'decision';
export interface ReadinessCheck {
  key: string;
  label: string;
  /** done; todo — work for the office; decision — waits on the federation. */
  state: ReadinessState;
  detail: string;
  /** Where it is done. */
  href: string;
}

/**
 * Is the edition ready to run? Every check reads the event's own records —
 * nothing here is entered by hand, so the list cannot say "done" about work
 * that was not done. A fact, a policy or a fee the federation has not decided
 * is a DECISION, kept apart from the office's own work.
 */
export async function editionReadiness(db: DB, principal: Principal, eventId: number, now: Date = new Date()) {
  const event = await loadEvent(db, eventId);
  assertCan(principal, 'competition:read', eventScope(event));
  const today = now.toISOString().slice(0, 10);
  const admin = (tab: string) => `/admin/nkl?event=${event.id}&tab=${tab}`;
  const console_ = `/admin/competition?event=${event.id}`;
  const checks: ReadinessCheck[] = [];
  const add = (key: string, label: string, state: ReadinessState, detail: string, href: string) => checks.push({ key, label, state, detail, href });

  add('sanction', 'Sanctioned', event.sanctionedAt ? 'done' : 'todo',
    event.sanctionedAt ? `Sanction reference ${event.sanctionReference ?? 'recorded'}.` : 'The event has not been sanctioned.', console_);

  const view = publicEdition(event);
  for (const [field, label] of Object.entries(FACT_FIELDS)) {
    const f = (view.facts as any)[field];
    add(`fact-${field}`, `${label} confirmed`, f?.confirmed ? 'done' : 'decision',
      f?.confirmed ? String(f.value) : `${label} is not confirmed, so it is shown as "To be confirmed".`, admin('settings'));
  }

  const policy = event.policyCode ? await approvedPolicy(db, event.policyCode) : null;
  add('policy', 'Participation policy approved',
    !event.policyCode ? 'todo' : policy ? 'done' : 'decision',
    !event.policyCode ? 'No policy is set for the edition.' : policy ? `${policy.title}, version ${policy.version}.` : 'A version waits for approval; entries open once it is approved.',
    admin('policy'));

  const categories = await db.select().from(s.eventCategories).where(eq(s.eventCategories.eventId, event.id));
  add('categories', 'Categories set', categories.length ? 'done' : 'decision',
    categories.length ? `${categories.length} categories.` : 'No categories yet: they come from the federation\'s decision on age groups, divisions and weights.', console_);

  const kumite = categories.filter((c: any) => c.discipline === 'kumite');
  const unweighed = kumite.filter((c: any) => c.minWeightGrams == null && c.maxWeightGrams == null && !/open/i.test(String(c.label)));
  if (kumite.length) {
    add('weights', 'Kumite weight limits', unweighed.length ? 'todo' : 'done',
      unweighed.length ? `${unweighed.length} kumite categories have no weight limit and are not marked open.` : 'Every kumite category has its limits.', console_);
  }

  const feeCodes = [...new Set(categories.map((c: any) => c.feeCode).filter(Boolean) as string[])];
  const noFee = categories.filter((c: any) => !c.feeCode).length;
  const approvedFees = feeCodes.length
    ? (await db.select({ code: s.feeSchedule.code }).from(s.feeSchedule)
        .where(and(inArray(s.feeSchedule.code, feeCodes), eq(s.feeSchedule.active, true), sql`${s.feeSchedule.effectiveFrom} <= ${today}`, sql`(${s.feeSchedule.effectiveTo} IS NULL OR ${s.feeSchedule.effectiveTo} >= ${today})`)))
        .map((r: any) => r.code)
    : [];
  const unpriced = feeCodes.filter((c) => !approvedFees.includes(c));
  if (categories.length) {
    add('fees', 'Entry fees approved', noFee || unpriced.length ? 'decision' : 'done',
      noFee ? `${noFee} categories have no entry fee set.` : unpriced.length ? `No approved fee in the register for ${unpriced.join(', ')}.` : 'Every category has an approved entry fee.', '/admin/fee-register');
  }

  add('window', 'Registration window set', event.registrationOpensAt && event.registrationClosesAt ? 'done' : 'todo',
    event.registrationOpensAt && event.registrationClosesAt ? 'Opening and closing times are set.' : 'Set when entries open and close.', admin('settings'));
  add('deadlines', 'Withdrawal and substitution deadlines', event.withdrawalDeadlineAt && event.substitutionDeadlineAt ? 'done' : 'decision',
    event.withdrawalDeadlineAt && event.substitutionDeadlineAt ? 'Both deadlines are set.' : 'Deadlines wait for the federation\'s decision.', admin('settings'));
  add('tolerance', 'Weigh-in tolerance', event.weightToleranceGrams != null ? 'done' : 'todo',
    event.weightToleranceGrams != null ? `${event.weightToleranceGrams} g.` : 'Set the weigh-in tolerance.', admin('settings'));

  const tatamis = await db.select({ status: s.tatamis.status }).from(s.tatamis).where(eq(s.tatamis.eventId, event.id));
  add('tatamis', 'Tatamis registered', tatamis.length ? 'done' : 'todo',
    tatamis.length ? `${tatamis.length} tatamis.` : 'Register the competition areas.', `/admin/control-room?event=${event.id}`);

  const scales = await db.select({ calibratedOn: s.weighInScales.calibratedOn }).from(s.weighInScales).where(eq(s.weighInScales.eventId, event.id));
  const calibrated = scales.filter((x: any) => x.calibratedOn).length;
  add('scales', 'Weigh-in scales calibrated', calibrated ? 'done' : 'todo',
    calibrated ? `${calibrated} calibrated of ${scales.length}.` : scales.length ? 'Scales are registered but none is calibrated.' : 'Register and calibrate the scales.', admin('weigh-in'));

  const officials = await db.select({ id: s.eventOfficials.id }).from(s.eventOfficials).where(eq(s.eventOfficials.eventId, event.id));
  add('officials', 'Officials appointed', officials.length ? 'done' : 'todo',
    officials.length ? `${officials.length} appointments.` : 'No officials are appointed, so no point can be recorded.', `${console_}#officials`);

  const entries = await db.select({ status: s.eventEntries.status, categoryId: s.eventEntries.categoryId }).from(s.eventEntries).where(eq(s.eventEntries.eventId, event.id));
  const live = entries.filter((e: any) => e.status !== 'withdrawn');
  const waiting = live.filter((e: any) => (ENTRY_AWAITING_DECISION as readonly string[]).includes(String(e.status))).length;
  add('entries', 'Entries reviewed', waiting ? 'todo' : 'done',
    `${live.length} entries${waiting ? `, ${waiting} waiting for review` : ''}.`, console_);

  const withEntries = [...new Set(live.map((e: any) => e.categoryId))];
  const drawn = withEntries.length
    ? new Set((await db.select({ categoryId: s.draws.categoryId }).from(s.draws)
        .where(and(inArray(s.draws.categoryId, withEntries as number[]), sql`${s.draws.publishedAt} IS NOT NULL`))).map((r: any) => r.categoryId))
    : new Set<number>();
  if (withEntries.length) {
    const undrawn = withEntries.filter((c) => !drawn.has(c)).length;
    add('draws', 'Draws published', undrawn ? 'todo' : 'done',
      undrawn ? `${undrawn} categories with entries have no published draw.` : 'Every category with entries has a published draw.', console_);
    const unscheduled = (await db.select({ id: s.matches.id }).from(s.matches)
      .where(and(eq(s.matches.eventId, event.id), eq(s.matches.status, 'scheduled' as any), isNull(s.matches.scheduledAt)))).length;
    add('schedule', 'Bouts scheduled', unscheduled ? 'todo' : 'done',
      unscheduled ? `${unscheduled} bouts have no time or tatami.` : 'Every bout waiting to start has a time.', `/admin/control-room?event=${event.id}`);
  }

  // The price list, the awards and the personnel plan (drizzle/0098).
  const priceList = parsePlan(event.registrationPricing);
  const pendingFees = priceList ? priceList.fees.filter((f) => f.status === 'proposed' || f.status === 'proposed_exempt').length : 0;
  add('pricing', 'Registration fees and deadlines', !priceList ? 'todo' : pendingFees ? 'decision' : 'done',
    !priceList ? 'No price list yet: load the edition’s price periods and fees.' : pendingFees ? `${pendingFees} proposed fees wait for approval; entry fees are in force.` : 'Every fee is decided; periods and deadlines are set.',
    `/admin/nkl-fees?event=${event.id}`);
  const awardList: any[] = Array.isArray(event.awards) ? event.awards : [];
  const unpublished = awardList.filter((a) => a.status !== 'published').length;
  add('awards', 'Awards and prize money published', !awardList.length ? 'todo' : unpublished ? 'decision' : 'done',
    !awardList.length ? 'No awards recorded: load the approved catalogue.' : unpublished ? `${unpublished} awards are not published yet.` : 'Every award is published.',
    `/admin/nkl-awards?event=${event.id}`);
  const people = event.personnelPlan as any;
  const unapproved = people ? [...(people.roles ?? []), ...(people.bands ?? [])].filter((r: any) => r.status !== 'approved').length : 0;
  add('personnel', 'Officials, staff and compensation', !people ? 'todo' : unapproved ? 'decision' : 'done',
    !people ? 'No personnel plan: generate the roles, qualifications and compensation bands.' : unapproved ? `${unapproved} roles or bands await finance approval.` : 'Roles and compensation are approved.',
    `/admin/nkl-personnel?event=${event.id}`);

  const count = (st: ReadinessState) => checks.filter((c) => c.state === st).length;
  return { event: { id: event.id, title: event.title, code: event.code }, checks, done: count('done'), todo: count('todo'), decisions: count('decision') };
}

// ─── Delegations ────────────────────────────────────────────────────────────

export const DELEGATION_ROLES = ['athlete', 'coach', 'team_manager', 'official', 'medical', 'other'] as const;
export type DelegationRole = (typeof DELEGATION_ROLES)[number];

async function loadDelegation(db: DB, id: number) {
  const [d] = await db.select().from(s.delegations).where(eq(s.delegations.id, id)).limit(1);
  if (!d) throw new NklError('unknown_delegation', 'Unknown delegation.');
  return d;
}

const delegationScope = (d: any) => ({ stateUnitId: d.stateUnitId, districtUnitId: d.districtUnitId, dojoId: d.dojoId });

/**
 * Who may run a delegation: its manager; an academy's own administrators
 * (dojo:write over that dojo) for an academy delegation; or the competition
 * office (competition:write over its organisation).
 */
function mayRunDelegation(principal: Principal, d: { managerUserId?: number | null; organisationKind: string; dojoId?: number | null; stateUnitId?: number | null; districtUnitId?: number | null }) {
  if (principal.userId != null && d.managerUserId === principal.userId) return true;
  if (d.organisationKind === 'dojo' && d.dojoId != null && can(principal, 'dojo:write', { dojoId: d.dojoId, stateUnitId: d.stateUnitId ?? null })) return true;
  return can(principal, 'competition:write', delegationScope(d));
}

function assertDelegationWritable(principal: Principal, d: any) {
  if (!mayRunDelegation(principal, d)) assertCan(principal, 'competition:write', delegationScope(d));
}

/**
 * Who the federation acts as when an approved delegation's manager enters its
 * athletes. Writing to the entry register needs competition:write, which an
 * academy's manager does not hold; the authority here is the office's approval
 * of the delegation, and every competitor must be one of its athletes. Built
 * here, never from a request, and named in every audit row.
 */
function delegationIntakeContext(ctx: AuditContext, d: any): AuditContext {
  return {
    principal: {
      userId: ctx.principal.userId ?? null,
      label: `delegation-intake:${d.code} (by ${ctx.principal.label})`,
      bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }],
    } as Principal,
    ip: (ctx as any).ip ?? null,
    reason: `Entered by the manager of approved delegation ${d.code}.`,
    authority: `Approved delegation ${d.code}`,
  } as AuditContext;
}

export async function createDelegation(
  db: DB,
  ctx: AuditContext,
  input: {
    eventId: number; name: string; organisationKind: 'dojo' | 'state' | 'district' | 'institution' | 'other';
    dojoId?: number | null; stateUnitId?: number | null; districtUnitId?: number | null;
    managerUserId?: number | null; managerPersonId?: number | null; contactPhone?: string | null; contactEmail?: string | null;
  },
  now = new Date()
) {
  const event = await loadEvent(db, input.eventId);
  if (['results_final', 'archived', 'cancelled'].includes(event.status)) {
    throw new NklError('event_closed', `This event is ${event.status.replace(/_/g, ' ')}; it takes no delegations.`);
  }
  if (!['dojo', 'state', 'district', 'institution', 'other'].includes(input.organisationKind)) {
    throw new NklError('bad_kind', 'A delegation is from a dojo, a state, a district, an institution or another body.');
  }
  if (input.organisationKind === 'dojo' && input.dojoId == null) throw new NklError('dojo_required', 'Name the dojo this delegation represents.');
  if (input.organisationKind === 'state' && input.stateUnitId == null) throw new NklError('state_required', 'Name the state association.');
  if (!input.name?.trim()) throw new NklError('name_required', 'A delegation needs a name.');
  let stateUnitId = input.stateUnitId ?? null;
  let districtUnitId = input.districtUnitId ?? null;
  if (input.dojoId != null) {
    const [dojo] = await db.select().from(s.dojos).where(eq(s.dojos.id, input.dojoId)).limit(1);
    if (!dojo) throw new NklError('unknown_dojo', 'That dojo is not on the register.');
    stateUnitId = stateUnitId ?? dojo.stateUnitId ?? null;
    districtUnitId = districtUnitId ?? (dojo as any).districtUnitId ?? null;
  }
  if (!mayRunDelegation(ctx.principal, { organisationKind: input.organisationKind, dojoId: input.dojoId ?? null, stateUnitId, districtUnitId })) {
    assertCan(ctx.principal, 'competition:write', { stateUnitId, districtUnitId, dojoId: input.dojoId ?? null });
  }
  const code = await allocateFederationId(db, 'DEL', now.getFullYear());
  const [row] = await db.insert(s.delegations).values({
    code, eventId: event.id, name: input.name.trim().slice(0, 160), organisationKind: input.organisationKind,
    dojoId: input.dojoId ?? null, stateUnitId, districtUnitId,
    managerUserId: input.managerUserId ?? ctx.principal.userId ?? null, managerPersonId: input.managerPersonId ?? null,
    contactPhone: input.contactPhone?.trim() || null, contactEmail: input.contactEmail?.trim() || null,
    status: 'draft', createdAt: now, updatedAt: now,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'delegation', entityId: row.id, action: 'create', newValue: { code, eventId: event.id, name: row.name } });
  return row;
}

export async function addDelegationMember(db: DB, ctx: AuditContext, input: { delegationId: number; personId: number; role: DelegationRole }, now = new Date()) {
  const d = await loadDelegation(db, input.delegationId);
  assertDelegationWritable(ctx.principal, d);
  if (!DELEGATION_ROLES.includes(input.role)) throw new NklError('bad_role', `A member is one of: ${DELEGATION_ROLES.join(', ')}.`);
  if (['withdrawn', 'rejected'].includes(d.status)) throw new NklError('delegation_closed', `This delegation is ${d.status}.`);
  const [person] = await db.select().from(s.persons).where(eq(s.persons.id, input.personId)).limit(1);
  if (!person) throw new NklError('unknown_person', 'That person is not on the federation register.');
  // An athlete represents the organisation they belong to.
  if (input.role === 'athlete') {
    if (d.organisationKind === 'dojo' && person.dojoId !== d.dojoId) {
      throw new NklError('not_in_organisation', `${person.fullName} is not registered with this delegation’s dojo.`);
    }
    if (d.organisationKind === 'state' && person.stateUnitId !== d.stateUnitId) {
      throw new NklError('not_in_organisation', `${person.fullName} is not registered in this delegation’s state.`);
    }
  }
  // An athlete is in one delegation per event.
  if (input.role === 'athlete') {
    const [other] = await db.select({ code: s.delegations.code, name: s.delegations.name })
      .from(s.delegationMembers)
      .innerJoin(s.delegations, eq(s.delegations.id, s.delegationMembers.delegationId))
      .where(and(eq(s.delegations.eventId, d.eventId), eq(s.delegationMembers.personId, input.personId),
        eq(s.delegationMembers.role, 'athlete'), isNull(s.delegationMembers.removedAt))).limit(1);
    if (other) throw new NklError('already_in_delegation', `${person.fullName} is already an athlete of ${other.name} (${other.code}) at this event.`);
  }
  try {
    const [row] = await db.insert(s.delegationMembers).values({
      delegationId: d.id, personId: input.personId, role: input.role, addedByUserId: ctx.principal.userId ?? null, addedAt: now,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'delegation', entityId: d.id, action: 'update', newValue: { added: { personId: input.personId, role: input.role } } });
    return row;
  } catch (err: any) {
    if (isUniqueViolation(err)) {
      throw new NklError('already_member', `${person.fullName} is already in this delegation as ${input.role.replace(/_/g, ' ')}.`);
    }
    throw err;
  }
}

export async function removeDelegationMember(db: DB, ctx: AuditContext, input: { memberId: number; reason: string }, now = new Date()) {
  const [m] = await db.select().from(s.delegationMembers).where(eq(s.delegationMembers.id, input.memberId)).limit(1);
  if (!m || m.removedAt) throw new NklError('unknown_member', 'That member is not in the delegation.');
  const d = await loadDelegation(db, m.delegationId);
  assertDelegationWritable(ctx.principal, d);
  if (!input.reason?.trim()) throw new NklError('reason_required', 'Say why the member is removed.');
  const [row] = await db.update(s.delegationMembers).set({ removedAt: now, removedReason: input.reason.trim() })
    .where(eq(s.delegationMembers.id, m.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.reason.trim() }, { entityType: 'delegation', entityId: d.id, action: 'update', newValue: { removed: { personId: m.personId, role: m.role } } });
  return row;
}

/** The manager submits the delegation for the office to approve. */
export async function submitDelegation(db: DB, ctx: AuditContext, delegationId: number, now = new Date()) {
  const d = await loadDelegation(db, delegationId);
  assertDelegationWritable(ctx.principal, d);
  if (d.status !== 'draft' && d.status !== 'rejected') throw new NklError('not_draft', `This delegation is ${d.status}.`);
  const members = await db.select().from(s.delegationMembers).where(and(eq(s.delegationMembers.delegationId, d.id), isNull(s.delegationMembers.removedAt)));
  if (!members.some((m: any) => m.role === 'athlete')) throw new NklError('no_athletes', 'Add at least one athlete before submitting.');
  if (!members.some((m: any) => m.role === 'coach' || m.role === 'team_manager')) {
    throw new NklError('no_staff', 'Add a coach or a team manager before submitting.');
  }
  const [row] = await db.update(s.delegations).set({ status: 'submitted', updatedAt: now }).where(eq(s.delegations.id, d.id)).returning();
  await writeAudit(db, ctx, { entityType: 'delegation', entityId: d.id, action: 'update', oldValue: { status: d.status }, newValue: { status: 'submitted' } });
  return row;
}

/** The office approves or rejects a submitted delegation, with a note. */
export async function decideDelegation(db: DB, ctx: AuditContext, input: { delegationId: number; decision: 'approve' | 'reject'; note?: string }, now = new Date()) {
  const d = await loadDelegation(db, input.delegationId);
  const event = await loadEvent(db, d.eventId);
  assertCan(ctx.principal, 'competition:write', eventScope(event));
  if (d.status !== 'submitted') throw new NklError('not_submitted', `Only a submitted delegation can be decided; this one is ${d.status}.`);
  if (input.decision === 'reject' && !input.note?.trim()) throw new NklError('note_required', 'Say why the delegation is not approved, so its manager can put it right.');
  const status = input.decision === 'approve' ? 'approved' : 'rejected';
  const [row] = await db.update(s.delegations).set({
    status, decidedAt: now, decidedByUserId: ctx.principal.userId ?? null, decisionNote: input.note?.trim() || null, updatedAt: now,
  }).where(eq(s.delegations.id, d.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.note?.trim() || null }, {
    entityType: 'delegation', entityId: d.id, action: input.decision === 'approve' ? 'approve' : 'reject',
    oldValue: { status: d.status }, newValue: { status },
  });
  return row;
}

/**
 * Enter a delegation's athletes, each into one category. Every entry goes
 * through the competition engine's own eligibility check; nothing invalid is
 * entered, and each refusal says exactly why (brief, Part 9).
 */
export async function enterForDelegation(
  db: DB,
  ctx: AuditContext,
  input: { delegationId: number; entries: Array<{ categoryId: number; personId?: number; members?: Array<{ personId: number; role?: string | null; position?: number | null }> }> },
  now = new Date()
) {
  const d = await loadDelegation(db, input.delegationId);
  assertDelegationWritable(ctx.principal, d);
  if (d.status !== 'approved') throw new NklError('delegation_not_approved', 'The delegation must be approved before its athletes are entered.');
  const policy = await hasAcceptedPolicy(db, { eventId: d.eventId, delegationId: d.id });
  if (policy.required && !policy.accepted) {
    throw new NklError('policy_not_accepted', policy.policy
      ? `Accept the participation policy (${policy.policy.title}, version ${policy.policy.version}) for this delegation first.`
      : 'The participation policy for this event has not been approved yet, so entries cannot be made.');
  }
  const athletes = new Set((await db.select({ personId: s.delegationMembers.personId }).from(s.delegationMembers)
    .where(and(eq(s.delegationMembers.delegationId, d.id), eq(s.delegationMembers.role, 'athlete'), isNull(s.delegationMembers.removedAt))))
    .map((r: any) => r.personId));
  const results: Array<{ categoryId: number; personIds: number[]; ok: boolean; entryNo?: string; status?: string; reason?: string }> = [];
  const intake = can(ctx.principal, 'competition:write', delegationScope(d)) ? ctx : delegationIntakeContext(ctx, d);
  for (const e of input.entries ?? []) {
    const personIds = e.members?.length ? e.members.map((m) => m.personId) : e.personId != null ? [e.personId] : [];
    const notOurs = personIds.filter((p) => !athletes.has(p));
    if (!personIds.length || notOurs.length) {
      results.push({ categoryId: e.categoryId, personIds, ok: false, reason: personIds.length ? 'Every competitor must be an athlete of this delegation.' : 'Name a competitor.' });
      continue;
    }
    const [category] = await db.select().from(s.eventCategories).where(eq(s.eventCategories.id, e.categoryId)).limit(1);
    if (!category || category.eventId !== d.eventId) {
      results.push({ categoryId: e.categoryId, personIds, ok: false, reason: 'That category is not part of this event.' });
      continue;
    }
    try {
      // Nothing invalid is entered (brief, Part 9): each competitor is checked
      // first, and a refusal records no entry at all, only its reasons.
      const refusals: string[] = [];
      for (const personId of personIds) {
        const check = await checkEntryEligibility(db, intake.principal, personId, e.categoryId, now);
        if (!check.eligible) refusals.push(...check.reasons);
      }
      if (refusals.length) {
        results.push({ categoryId: e.categoryId, personIds, ok: false, reason: [...new Set(refusals)].join(' ') });
        continue;
      }
      const row: any = await enterEvent(db, intake, {
        categoryId: e.categoryId, personId: e.members?.length ? null : e.personId ?? null, members: e.members,
        dojoId: d.dojoId ?? null, delegationId: d.id,
      }, now);
      const entry = row?.entry ?? row;
      const ok = entry?.status !== 'ineligible';
      // A late application waits for the federation before it can be paid for.
      const status = entry?.lateReview?.status === 'pending' ? 'late application — awaiting the federation’s decision' : entry?.status;
      results.push({ categoryId: e.categoryId, personIds, ok, entryNo: entry?.entryNo, status, reason: ok ? undefined : entry?.ineligibleReason ?? 'Not eligible.' });
    } catch (err: any) {
      results.push({ categoryId: e.categoryId, personIds, ok: false, reason: err instanceof CompetitionError || err instanceof NklError ? err.message : String(err?.message ?? err).slice(0, 200) });
    }
  }
  return results;
}

/** Everything a delegation manager needs on one screen. */
export async function delegationDashboard(db: DB, principal: Principal, delegationId: number) {
  const d = await loadDelegation(db, delegationId);
  if (!mayRunDelegation(principal, d)) assertCan(principal, 'competition:read', delegationScope(d));
  const members = await db.select({
    id: s.delegationMembers.id, personId: s.delegationMembers.personId, role: s.delegationMembers.role,
    name: s.persons.fullName, federationId: s.persons.federationId, addedAt: s.delegationMembers.addedAt,
  }).from(s.delegationMembers).innerJoin(s.persons, eq(s.persons.id, s.delegationMembers.personId))
    .where(and(eq(s.delegationMembers.delegationId, d.id), isNull(s.delegationMembers.removedAt)))
    .orderBy(asc(s.delegationMembers.role), asc(s.persons.fullName));
  const entries = await db.select({
    id: s.eventEntries.id, entryNo: s.eventEntries.entryNo, status: s.eventEntries.status,
    category: s.eventCategories.label, discipline: s.eventCategories.discipline, personId: s.eventEntries.personId,
    ineligibleReason: s.eventEntries.ineligibleReason, lateReview: s.eventEntries.lateReview,
  }).from(s.eventEntries).innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
    .where(eq(s.eventEntries.delegationId, d.id)).orderBy(asc(s.eventEntries.id));
  const withdrawals = await db.select().from(s.entryWithdrawals)
    .where(inArray(s.entryWithdrawals.entryId, entries.length ? entries.map((e: any) => e.id) : [-1]))
    .orderBy(desc(s.entryWithdrawals.requestedAt));
  const counts = entries.reduce((acc: Record<string, number>, e: any) => {
    acc[e.discipline] = (acc[e.discipline] ?? 0) + (e.status === 'withdrawn' ? 0 : 1);
    return acc;
  }, {});
  return { delegation: d, members, entries, withdrawals, counts };
}

export async function eventDelegations(db: DB, principal: Principal, eventId: number) {
  const event = await loadEvent(db, eventId);
  assertCan(principal, 'competition:read', eventScope(event));
  return db.select({
    id: s.delegations.id, code: s.delegations.code, name: s.delegations.name, status: s.delegations.status,
    organisationKind: s.delegations.organisationKind,
    // The outer column written out: in a one-table select Drizzle leaves an
    // interpolated column unqualified, so "id" bound to the subquery's own table
    // and every count read 0.
    athletes: sql<number>`(select count(*)::int from delegation_members m where m.delegation_id = delegations.id and m.role = 'athlete' and m.removed_at is null)`,
    entries: sql<number>`(select count(*)::int from event_entries e where e.delegation_id = delegations.id and e.status <> 'withdrawn')`,
  }).from(s.delegations).where(eq(s.delegations.eventId, eventId)).orderBy(asc(s.delegations.name));
}
