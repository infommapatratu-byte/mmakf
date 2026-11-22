// Withdrawal, refund and athlete substitution (NKL brief, Part 12).
//
// THE POLICY, AS THE FEDERATION WROTE IT: entry fees are generally
// non-refundable and non-transferable; an athlete who withdraws is not
// ordinarily refunded; a delegation may ask to replace a withdrawn athlete with
// another eligible athlete, subject to the Competition Directorate's approval.
// This module is that policy as a workflow:
//
//   withdrawal_requested ─► under_review ─► approved | rejected ─► closed
//   replacement_requested ─► replacement_pending_verification
//       ─► replacement_approved | replacement_rejected | rejected ─► closed
//
// What it enforces, from the event's own settings (src/db/nkl.ts):
//   · a replacement must be eligible by the SAME engine that decides every
//     entry (checkEntryEligibility); an ineligible one is refused at once, with
//     the exact reasons, and nothing is recorded;
//   · the substitution deadline; after it, no replacement is accepted;
//   · once the category's draw is published, a replacement needs the stricter
//     approval (competition:sanction), or none is allowed at all if the event
//     says so; once the category has begun, none is allowed;
//   · the withdrawal deadline is recorded as met or missed, never silently;
//   · a refund is never granted for withdrawing. It is recorded only under one
//     of the listed exceptions, with its basis and amount, for the finance
//     office to pay through the verified refund flow.
//
// An approved replacement takes the withdrawn athlete's draw position and the
// bouts not yet started, so the published draw is not silently redrawn.

import { and, desc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import * as s from './schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { assertCan, can, type Principal } from '@/lib/rbac';
import { checkEntryEligibility, enterEvent, entriesAreLocked } from './competition';
import { isUniqueViolation } from './pgerror';

type DB = any;

export class WithdrawalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'WithdrawalError';
    this.code = code;
  }
}

export const OPEN_STATUSES = ['withdrawal_requested', 'under_review', 'replacement_requested', 'replacement_pending_verification'] as const;
export const DECIDED_STATUSES = ['approved', 'rejected', 'replacement_approved', 'replacement_rejected'] as const;

/** The only grounds on which a refund is recorded (brief, Part 12). */
export const REFUND_BASES: Record<string, string> = {
  event_cancelled: 'The organiser cancelled the event',
  category_cancelled: 'The organiser cancelled the category',
  duplicate_payment: 'A verified duplicate payment',
  payment_error: 'A payment system error',
  organiser_error: 'An administrative error by the organiser',
  approved_exception: 'Another circumstance approved under the published policy',
};

export const STATUS_LABEL: Record<string, string> = {
  withdrawal_requested: 'Withdrawal requested',
  under_review: 'Under review',
  approved: 'Approved',
  rejected: 'Rejected',
  replacement_requested: 'Replacement requested',
  replacement_pending_verification: 'Replacement pending verification',
  replacement_approved: 'Replacement approved',
  replacement_rejected: 'Replacement rejected',
  closed: 'Closed',
};

const PAID_STATUSES = ['confirmed', 'checked_in', 'weighed_in'];
const STARTED_MATCH = ['in_progress', 'paused', 'completed', 'walkover', 'disqualification', 'under_protest'];

async function load(db: DB, entryId: number) {
  const [entry] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, entryId)).limit(1);
  if (!entry) throw new WithdrawalError('unknown_entry', 'Unknown entry.');
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, entry.eventId)).limit(1);
  const [category] = await db.select().from(s.eventCategories).where(eq(s.eventCategories.id, entry.categoryId)).limit(1);
  return { entry, event, category };
}

const isTeam = (category: any) => category.discipline === 'team_kata' || category.discipline === 'team_kumite';

/** Who may ask: the entry's administrators, or the manager of the delegation that entered it. */
async function assertMayRequest(db: DB, principal: Principal, entry: any, event: any) {
  if (entry.delegationId != null && principal.userId != null) {
    const [d] = await db.select({ managerUserId: s.delegations.managerUserId }).from(s.delegations)
      .where(eq(s.delegations.id, entry.delegationId)).limit(1);
    if (d?.managerUserId === principal.userId) return;
  }
  assertCan(principal, 'competition:write', {
    stateUnitId: entry.stateUnitId ?? event.stateUnitId, districtUnitId: event.districtUnitId, dojoId: entry.dojoId,
  });
}

/**
 * Where the category stands: before its draw is published, after it, or
 * already begun (a bout of the category has started or finished).
 */
export async function competitionPhase(db: DB, categoryId: number): Promise<'before_draw' | 'after_draw' | 'after_start'> {
  const [started] = await db.select({ id: s.matches.id }).from(s.matches)
    .where(and(eq(s.matches.categoryId, categoryId), inArray(s.matches.status, STARTED_MATCH as any))).limit(1);
  if (started) return 'after_start';
  const [published] = await db.select({ id: s.draws.id }).from(s.draws)
    .where(and(eq(s.draws.categoryId, categoryId), isNotNull(s.draws.publishedAt))).limit(1);
  return published ? 'after_draw' : 'before_draw';
}

export interface WithdrawalRequest {
  entryId: number;
  reason: string;
  /** A team entry: the member who withdraws. */
  memberPersonId?: number | null;
  /** The replacement athlete, if one is proposed. */
  replacementPersonId?: number | null;
  /** Supporting documents, by label and link (stored uploads). */
  evidence?: Array<{ label: string; url?: string | null }>;
}

/** Ask to withdraw an athlete, optionally proposing a replacement. */
export async function requestWithdrawal(db: DB, ctx: AuditContext, input: WithdrawalRequest, now = new Date()) {
  const { entry, event, category } = await load(db, input.entryId);
  await assertMayRequest(db, ctx.principal, entry, event);
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) throw new WithdrawalError('reason_required', 'Say why the athlete is withdrawing.');
  if (['withdrawn', 'disqualified', 'no_show', 'ineligible'].includes(entry.status)) {
    throw new WithdrawalError('entry_closed', `This entry is ${entry.status.replace(/_/g, ' ')}; there is nothing to withdraw.`);
  }
  if (entriesAreLocked(event) || event.status === 'cancelled') {
    throw new WithdrawalError('event_closed', 'This event’s results are final, so its entries can no longer change.');
  }

  const team = isTeam(category);
  let memberPersonId: number | null = null;
  if (team) {
    if (input.memberPersonId == null) {
      if (input.replacementPersonId != null) throw new WithdrawalError('member_required', 'Name the team member who is being replaced.');
    } else {
      const [m] = await db.select().from(s.entryMembers)
        .where(and(eq(s.entryMembers.entryId, entry.id), eq(s.entryMembers.personId, input.memberPersonId))).limit(1);
      if (!m) throw new WithdrawalError('not_a_member', 'That person is not a member of this team.');
      memberPersonId = input.memberPersonId;
    }
  } else if (input.memberPersonId != null && input.memberPersonId !== entry.personId) {
    throw new WithdrawalError('not_the_athlete', 'That person is not the athlete on this entry.');
  }

  const phase = await competitionPhase(db, category.id);
  const deadlineMet = event.withdrawalDeadlineAt ? now.getTime() <= new Date(event.withdrawalDeadlineAt).getTime() : null;

  let status = 'withdrawal_requested';
  let eligibility: any = null;
  const replacementPersonId = input.replacementPersonId ?? null;
  if (replacementPersonId != null) {
    if (event.substitutionDeadlineAt && now.getTime() > new Date(event.substitutionDeadlineAt).getTime()) {
      throw new WithdrawalError('substitution_deadline_passed',
        `The substitution deadline passed on ${new Date(event.substitutionDeadlineAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}. A withdrawal can still be requested, without a replacement.`);
    }
    if (phase === 'after_start') {
      throw new WithdrawalError('category_started', 'This category has already begun, so no replacement can be made.');
    }
    if (phase === 'after_draw' && event.substitutionAfterDraw === 'never') {
      throw new WithdrawalError('draw_published', 'The draw for this category is published, and this event allows no substitutions after the draw.');
    }
    const outgoing = memberPersonId ?? entry.personId;
    if (replacementPersonId === outgoing) throw new WithdrawalError('same_athlete', 'The replacement must be a different athlete.');
    // Already entered in this category, or already in this team?
    const [clash] = await db.select({ entryNo: s.eventEntries.entryNo }).from(s.eventEntries)
      .where(and(eq(s.eventEntries.categoryId, category.id), eq(s.eventEntries.personId, replacementPersonId))).limit(1);
    if (clash) throw new WithdrawalError('already_entered', `The replacement is already entered in this category (${clash.entryNo}).`);
    if (team) {
      const [inTeam] = await db.select({ id: s.entryMembers.id }).from(s.entryMembers)
        .where(and(eq(s.entryMembers.entryId, entry.id), eq(s.entryMembers.personId, replacementPersonId))).limit(1);
      if (inTeam) throw new WithdrawalError('already_in_team', 'The replacement is already in this team.');
    }
    eligibility = await checkEntryEligibility(db, ctx.principal, replacementPersonId, category.id, now);
    if (!eligibility.eligible) {
      throw new WithdrawalError('replacement_ineligible', `The replacement is not eligible for ${category.label}: ${eligibility.reasons.join(' ')}`);
    }
    status = 'replacement_requested';
  }

  const ref = await allocateFederationId(db, 'WDR', now.getFullYear());
  const evidence = (input.evidence ?? []).filter((e) => e && String(e.label ?? '').trim())
    .slice(0, 10).map((e) => ({ label: String(e.label).trim().slice(0, 120), url: e.url ? String(e.url).slice(0, 500) : null }));
  try {
    const [row] = await db.insert(s.entryWithdrawals).values({
      ref, eventId: event.id, entryId: entry.id, memberPersonId, status, reason: reason.slice(0, 2000),
      evidence: evidence.length ? evidence : null, requestedByUserId: ctx.principal.userId ?? null, requestedAt: now,
      withdrawalDeadlineMet: deadlineMet, phase, replacementPersonId, replacementEligibility: eligibility, updatedAt: now,
    }).returning();
    await writeAudit(db, { ...ctx, reason }, {
      entityType: 'entry_withdrawal', entityId: row.id, action: 'create',
      newValue: { ref, entryNo: entry.entryNo, status, phase, deadlineMet, replacementPersonId, memberPersonId },
    });
    return row;
  } catch (err: any) {
    if (isUniqueViolation(err)) {
      throw new WithdrawalError('already_open', 'There is already an open withdrawal request for this entry.');
    }
    throw err;
  }
}

async function loadWithdrawal(db: DB, id: number) {
  const [w] = await db.select().from(s.entryWithdrawals).where(eq(s.entryWithdrawals.id, id)).limit(1);
  if (!w) throw new WithdrawalError('unknown_withdrawal', 'Unknown withdrawal request.');
  const loaded = await load(db, w.entryId);
  return { w, ...loaded };
}

function assertDirectorate(principal: Principal, event: any, strict: boolean) {
  assertCan(principal, strict ? 'competition:sanction' : 'competition:write', strict ? {} : {
    stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId,
  });
}

/** The Competition Directorate picks a request up. */
export async function reviewWithdrawal(db: DB, ctx: AuditContext, withdrawalId: number, now = new Date()) {
  const { w, event } = await loadWithdrawal(db, withdrawalId);
  assertDirectorate(ctx.principal, event, false);
  const to = w.status === 'withdrawal_requested' ? 'under_review' : w.status === 'replacement_requested' ? 'replacement_pending_verification' : null;
  if (!to) throw new WithdrawalError('not_new', `This request is ${STATUS_LABEL[w.status] ?? w.status}.`);
  const [row] = await db.update(s.entryWithdrawals).set({ status: to, updatedAt: now }).where(eq(s.entryWithdrawals.id, w.id)).returning();
  await writeAudit(db, ctx, { entityType: 'entry_withdrawal', entityId: w.id, action: 'update', oldValue: { status: w.status }, newValue: { status: to } });
  return row;
}

export interface WithdrawalDecision {
  withdrawalId: number;
  /**
   * approve: the withdrawal (and the replacement, if one was proposed);
   * approve_withdrawal_only: the withdrawal, refusing the replacement;
   * reject: neither — the athlete stays entered.
   */
  decision: 'approve' | 'approve_withdrawal_only' | 'reject';
  note?: string;
  /** Only under a listed exception; recorded for the finance office to pay. */
  refund?: { basis: string; amountPaise: number } | null;
}

/** The Competition Directorate decides. */
export async function decideWithdrawal(db: DB, ctx: AuditContext, input: WithdrawalDecision, now = new Date()) {
  const { w, entry, event, category } = await loadWithdrawal(db, input.withdrawalId);
  if (!(OPEN_STATUSES as readonly string[]).includes(w.status)) {
    throw new WithdrawalError('already_decided', `This request is already ${STATUS_LABEL[w.status] ?? w.status}.`);
  }
  const replacing = w.replacementPersonId != null && input.decision === 'approve';
  // A replacement after the draw is the stricter approval the policy names.
  const phase = await competitionPhase(db, category.id);
  assertDirectorate(ctx.principal, event, replacing && phase !== 'before_draw');
  if (replacing && phase === 'after_start') {
    throw new WithdrawalError('category_started', 'This category has begun since the request, so the replacement can no longer be made.');
  }
  const note = input.note?.trim() || null;
  if (input.decision !== 'approve' && !note) throw new WithdrawalError('note_required', 'Give the reason for the decision; it is sent to the delegation.');
  if (input.decision === 'approve_withdrawal_only' && w.replacementPersonId == null) {
    throw new WithdrawalError('no_replacement', 'There is no replacement to refuse; approve or reject the withdrawal.');
  }
  if (isTeam(category) && w.memberPersonId != null && input.decision !== 'reject' && !replacing) {
    throw new WithdrawalError('team_needs_replacement', 'A team member’s withdrawal needs an approved replacement; otherwise withdraw the whole team.');
  }
  let refundBasis: string | null = null;
  let refundAmountPaise: number | null = null;
  if (input.refund) {
    if (!(input.refund.basis in REFUND_BASES)) {
      throw new WithdrawalError('no_refund_basis', `A refund is recorded only for: ${Object.values(REFUND_BASES).join('; ')}. Withdrawing is not one of them.`);
    }
    if (!Number.isSafeInteger(input.refund.amountPaise) || input.refund.amountPaise <= 0) {
      throw new WithdrawalError('bad_amount', 'A refund amount is a positive whole number of paise.');
    }
    if (!note) throw new WithdrawalError('note_required', 'Record why the refund exception applies.');
    refundBasis = input.refund.basis;
    refundAmountPaise = input.refund.amountPaise;
  }

  return db.transaction(async (tx: DB) => {
    let replacementEntryId: number | null = null;
    let status: string;
    if (input.decision === 'reject') {
      status = 'rejected';
    } else {
      if (replacing) {
        // Eligibility is checked again at the moment of the decision: a
        // membership can lapse between the request and the approval.
        const fresh = await checkEntryEligibility(tx, ctx.principal, w.replacementPersonId, category.id, now);
        if (!fresh.eligible) {
          throw new WithdrawalError('replacement_ineligible', `The replacement is no longer eligible: ${fresh.reasons.join(' ')}`);
        }
        if (isTeam(category)) {
          await tx.update(s.entryMembers).set({ personId: w.replacementPersonId })
            .where(and(eq(s.entryMembers.entryId, entry.id), eq(s.entryMembers.personId, w.memberPersonId)));
        } else {
          const [person] = await tx.select().from(s.persons).where(eq(s.persons.id, w.replacementPersonId)).limit(1);
          const created: any = await enterEvent(tx, ctx, {
            categoryId: category.id, personId: w.replacementPersonId, dojoId: person?.dojoId ?? entry.dojoId ?? null,
            delegationId: entry.delegationId ?? null, orderId: entry.orderId ?? null,
            substitution: { replacesEntryId: entry.id, feeCarriedOver: PAID_STATUSES.includes(entry.status) || entry.orderId != null },
          }, now);
          replacementEntryId = created.id;
          // The replacement takes the withdrawn athlete's place in the draw and
          // in every bout that has not started.
          await tx.update(s.eventEntries).set({ seed: entry.seed, drawPosition: entry.drawPosition, updatedAt: now })
            .where(eq(s.eventEntries.id, created.id));
          const waiting = ['scheduled', 'called'];
          await tx.update(s.matches).set({ redEntryId: created.id, updatedAt: now })
            .where(and(eq(s.matches.redEntryId, entry.id), inArray(s.matches.status, waiting as any)));
          await tx.update(s.matches).set({ blueEntryId: created.id, updatedAt: now })
            .where(and(eq(s.matches.blueEntryId, entry.id), inArray(s.matches.status, waiting as any)));
          await tx.update(s.eventEntries).set({
            status: 'withdrawn', withdrawnReason: `Replaced by ${created.entryNo} (${w.ref}): ${w.reason}`.slice(0, 500), updatedAt: now,
          }).where(eq(s.eventEntries.id, entry.id));
        }
        status = 'replacement_approved';
      } else {
        if (!isTeam(category) || w.memberPersonId == null) {
          await tx.update(s.eventEntries).set({ status: 'withdrawn', withdrawnReason: `${w.reason} (${w.ref})`.slice(0, 500), updatedAt: now })
            .where(eq(s.eventEntries.id, entry.id));
        }
        status = w.replacementPersonId != null ? 'replacement_rejected' : 'approved';
      }
    }
    const [row] = await tx.update(s.entryWithdrawals).set({
      status, decidedAt: now, decidedByUserId: ctx.principal.userId ?? null, decisionNote: note,
      replacementEntryId, refundBasis, refundAmountPaise, updatedAt: now,
    }).where(eq(s.entryWithdrawals.id, w.id)).returning();
    await writeAudit(tx, { ...ctx, reason: note }, {
      entityType: 'entry_withdrawal', entityId: w.id, action: input.decision === 'reject' ? 'reject' : 'approve',
      oldValue: { status: w.status }, newValue: { status, replacementEntryId, refundBasis, refundAmountPaise, phase },
    });
    return row;
  });
}

/** Close a decided request once it has been communicated and any refund paid. */
export async function closeWithdrawal(db: DB, ctx: AuditContext, input: { withdrawalId: number; note?: string }, now = new Date()) {
  const { w, event } = await loadWithdrawal(db, input.withdrawalId);
  assertDirectorate(ctx.principal, event, false);
  if (!(DECIDED_STATUSES as readonly string[]).includes(w.status)) {
    throw new WithdrawalError('not_decided', 'Only a decided request can be closed.');
  }
  const [row] = await db.update(s.entryWithdrawals).set({ status: 'closed', closedAt: now, updatedAt: now })
    .where(eq(s.entryWithdrawals.id, w.id)).returning();
  await writeAudit(db, { ...ctx, reason: input.note?.trim() || null }, {
    entityType: 'entry_withdrawal', entityId: w.id, action: 'update', oldValue: { status: w.status }, newValue: { status: 'closed' },
  });
  return row;
}

/** Every request for an event, with the names the office needs. */
export async function eventWithdrawals(db: DB, principal: Principal, eventId: number) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new WithdrawalError('unknown_event', 'Unknown event.');
  if (!can(principal, 'competition:read', { stateUnitId: event.stateUnitId, districtUnitId: event.districtUnitId })) {
    assertCan(principal, 'competition:read', { stateUnitId: event.stateUnitId });
  }
  const rows = await db.select({
    w: s.entryWithdrawals, entryNo: s.eventEntries.entryNo, category: s.eventCategories.label,
    entryPersonId: s.eventEntries.personId,
  }).from(s.entryWithdrawals)
    .innerJoin(s.eventEntries, eq(s.eventEntries.id, s.entryWithdrawals.entryId))
    .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
    .where(eq(s.entryWithdrawals.eventId, eventId)).orderBy(desc(s.entryWithdrawals.requestedAt));
  const ids = [...new Set(rows.flatMap((r: any) => [r.entryPersonId, r.w.memberPersonId, r.w.replacementPersonId]).filter((x: any) => x != null))] as number[];
  const people = ids.length ? await db.select({ id: s.persons.id, name: s.persons.fullName }).from(s.persons).where(inArray(s.persons.id, ids)) : [];
  const nameOf = new Map(people.map((p: any) => [p.id, p.name]));
  return rows.map((r: any) => ({
    ...r.w, entryNo: r.entryNo, category: r.category,
    athlete: nameOf.get(r.w.memberPersonId ?? r.entryPersonId) ?? null,
    replacement: r.w.replacementPersonId ? nameOf.get(r.w.replacementPersonId) ?? null : null,
    statusLabel: STATUS_LABEL[r.w.status] ?? r.w.status,
  }));
}

/** Requests the office still has to act on, across events (for the dashboard). */
export async function openWithdrawalCount(db: DB, eventId: number) {
  const rows = await db.select({ id: s.entryWithdrawals.id }).from(s.entryWithdrawals)
    .where(and(eq(s.entryWithdrawals.eventId, eventId), or(...OPEN_STATUSES.map((st) => eq(s.entryWithdrawals.status, st)))));
  return rows.length;
}
