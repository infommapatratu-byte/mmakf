// The fee register: the prices checkout actually charges, and the door to govern them.
//
// createOrder() prices every fee-coded line (a course, a training month, a
// grading, a membership…) from `fee_schedule`, taking the ACTIVE row whose
// effective window contains today. Before this module nothing in the
// application wrote that table, so nothing fee-coded could ever be paid for.
//
// THE GOVERNANCE THE OFFICE ASKED FOR, MAPPED ONTO THE COLUMNS:
//
//   approved  active = true,  approved_by set, effective_from <= today, no end
//   proposed  active = false, approved_by null, no end — createOrder() refuses it
//   archived  effective_to in the past (and active = false)
//
// "The payment system should never charge a proposed fee until an authorised
// administrator approves it": approval is approveFee(), gated on
// `feeframework:publish`, audited with the approver's name. Nothing else turns a
// proposed fee on.
//
// THE STUDENT RULE APPLIES HERE TOO. A fee that charges a student for standing
// (an admission, a student membership) is refused by classifyScheduledFee() —
// the same test createOrder() applies at payment time. Such a row is loaded
// inactive with the refusal in its notes, and approveFee() refuses it, so the
// office sees the conflict with its own charter rather than a price that
// appears approved and then fails at checkout.

import { and, asc, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCanAnywhere, legacyAdminPrincipal } from '@/lib/rbac';
import { classifyScheduledFee } from '@/db/student-rule';
import { federationToday } from '@/db/orders';
import { FEE_MASTER, FEE_MASTER_SOURCE, type FeeMasterRow } from '@/data/fee-master-2026';
import { FEE_ADDITIONS, FEE_ADDITIONS_SOURCE, FEE_AWAITING_FIGURE } from '@/data/fee-additions-2026-11-08';

type DB = any;

export class FeeRegisterError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'FeeRegisterError';
  }
}

export function isFeeRegisterError(err: unknown): err is FeeRegisterError {
  return err instanceof FeeRegisterError;
}

export type FeeState = 'approved' | 'scheduled' | 'proposed' | 'refused' | 'archived';

export interface FeeRegisterRow {
  id: number;
  code: string;
  label: string;
  kind: string;
  amountPaise: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  approvedBy: string | null;
  notes: string | null;
  active: boolean;
  state: FeeState;
  /** The student-rule refusal, when there is one. Such a fee can never be approved here. */
  refusal: string | null;
  group: string | null;
}

const REFUSED_PREFIX = 'REFUSED BY THE STUDENT RULE: ';

function dayBefore(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** What the student rule says about a fee row; null when it may be charged. */
export function studentRefusal(row: { code: string; label: string; kind: string }): string | null {
  const verdict = classifyScheduledFee({ code: row.code, label: row.label, kind: row.kind });
  return verdict.refusal ?? null;
}

export function stateOf(
  row: { active: boolean; effectiveFrom: string; effectiveTo: string | null; notes: string | null },
  today: string,
): FeeState {
  if (row.effectiveTo && row.effectiveTo < today) return 'archived';
  if (row.active) return row.effectiveFrom > today ? 'scheduled' : 'approved';
  if (row.notes?.startsWith(REFUSED_PREFIX)) return 'refused';
  return 'proposed';
}

const GROUP_BY_CODE = new Map<string, string>([
  ...FEE_AWAITING_FIGURE.map((r) => [r.code, r.group] as [string, string]),
  ...FEE_ADDITIONS.map((r) => [r.code, r.group] as [string, string]),
  ...FEE_MASTER.map((r) => [r.code, r.group] as [string, string]),
]);

/** The group a fee code is shown under: the office's documents first, then by kind. */
export function groupForCode(code: string): string | null {
  return GROUP_BY_CODE.get(code) ?? null;
}

/** Every row of the register, newest first within each code. */
export async function feeRegister(db: DB, now: Date = new Date()): Promise<FeeRegisterRow[]> {
  const today = federationToday(now);
  const rows = await db.select().from(s.feeSchedule).orderBy(asc(s.feeSchedule.code), asc(s.feeSchedule.effectiveFrom));
  return rows.map((r: any) => ({
    id: r.id,
    code: r.code,
    label: r.label,
    kind: r.kind,
    amountPaise: Number(r.amountPaise),
    effectiveFrom: String(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? String(r.effectiveTo) : null,
    approvedBy: r.approvedBy ?? null,
    notes: r.notes ?? null,
    active: Boolean(r.active),
    state: stateOf({ ...r, effectiveFrom: String(r.effectiveFrom), effectiveTo: r.effectiveTo ? String(r.effectiveTo) : null }, today),
    refusal: studentRefusal(r),
    group: GROUP_BY_CODE.get(r.code) ?? null,
  }));
}

export interface ImportReport {
  inserted: number;
  approved: number;
  proposed: number;
  refused: number;
  skippedExisting: number;
  refusedCodes: string[];
}

/**
 * Load the office's fee master into the register.
 *
 * IDEMPOTENT AND NON-DESTRUCTIVE: a code that already has ANY row is left
 * exactly as it is and counted as skipped. Re-running after an administrator has
 * approved or archived something must never revert their decision.
 *
 * Gated on `feeframework:write` (loading figures); turning a proposed fee on is
 * separately gated on `feeframework:publish`. The fee master's own confirmed
 * rows are loaded active because the office stated they are confirmed — the
 * approval is recorded against the person who loaded them and the source.
 */
export async function importFeeMaster(
  db: DB,
  ctx: AuditContext,
  rows: FeeMasterRow[] = FEE_MASTER,
  now: Date = new Date(),
): Promise<ImportReport> {
  assertCanAnywhere(ctx.principal, 'feeframework:write');
  const report: ImportReport = { inserted: 0, approved: 0, proposed: 0, refused: 0, skippedExisting: 0, refusedCodes: [] };
  const today = federationToday(now);
  const approver = `${(ctx.principal as any)?.label ?? 'administrator'} — ${FEE_MASTER_SOURCE}`;

  for (const row of rows) {
    if (!Number.isInteger(row.amountPaise) || row.amountPaise <= 0) {
      throw new FeeRegisterError('bad_amount', `${row.code}: an amount must be a positive number of paise.`);
    }
    const existing = (await db.select({ id: s.feeSchedule.id }).from(s.feeSchedule)
      .where(eq(s.feeSchedule.code, row.code)).limit(1))[0];
    if (existing) { report.skippedExisting++; continue; }

    const refusal = studentRefusal(row);
    const active = row.status === 'approved' && !refusal;
    const notes = refusal
      ? `${REFUSED_PREFIX}${refusal} | ${row.notes}`
      : row.status === 'proposed'
        ? `PROPOSED — not chargeable until approved. ${row.notes}`
        : row.notes;

    const [inserted] = await db.insert(s.feeSchedule).values({
      code: row.code,
      label: row.label,
      kind: row.kind,
      amountPaise: row.amountPaise,
      scopeType: 'national',
      effectiveFrom: today,
      approvedBy: active ? approver : null,
      notes,
      active,
    }).returning();
    report.inserted++;
    if (refusal) { report.refused++; report.refusedCodes.push(row.code); }
    else if (active) report.approved++;
    else report.proposed++;

    await writeAudit(db, ctx, {
      entityType: 'fee_schedule', entityId: inserted.id, action: 'create',
      newValue: { code: row.code, amountPaise: row.amountPaise, kind: row.kind, active, governance: refusal ? 'refused' : row.status, source: FEE_MASTER_SOURCE },
    });
  }
  return report;
}

/**
 * Load the 8 November catalogue's figures. ALL PROPOSED — none is charged until
 * approved here. Unlike the master import, a code that already has a row still
 * receives the catalogue's figure when it is a DIFFERENT amount: that is a
 * proposed new price, and the approved one stays in force until somebody with
 * feeframework:publish approves the new one (which then retires the old).
 * Idempotent: a row with the same code and amount is never added twice.
 */
export async function importFeeAdditions(db: DB, ctx: AuditContext, now: Date = new Date()): Promise<ImportReport> {
  assertCanAnywhere(ctx.principal, 'feeframework:write');
  const report: ImportReport = { inserted: 0, approved: 0, proposed: 0, refused: 0, skippedExisting: 0, refusedCodes: [] };
  const today = federationToday(now);
  for (const row of FEE_ADDITIONS) {
    const same = (await db.select({ id: s.feeSchedule.id }).from(s.feeSchedule)
      .where(and(eq(s.feeSchedule.code, row.code), eq(s.feeSchedule.amountPaise, row.amountPaise))).limit(1))[0];
    if (same) { report.skippedExisting++; continue; }
    const refusal = studentRefusal(row);
    const notes = refusal
      ? `${REFUSED_PREFIX}${refusal} | ${row.notes}`
      : `PROPOSED — not chargeable until approved. ${row.notes}`;
    const [inserted] = await db.insert(s.feeSchedule).values({
      code: row.code, label: row.label, kind: row.kind, amountPaise: row.amountPaise,
      scopeType: 'national', effectiveFrom: today, approvedBy: null, notes, active: false,
    }).returning();
    report.inserted++;
    if (refusal) { report.refused++; report.refusedCodes.push(row.code); } else report.proposed++;
    await writeAudit(db, ctx, {
      entityType: 'fee_schedule', entityId: inserted.id, action: 'create',
      newValue: { code: row.code, amountPaise: row.amountPaise, kind: row.kind, active: false, governance: refusal ? 'refused' : 'proposed', source: FEE_ADDITIONS_SOURCE },
    });
  }
  return report;
}

export const FEE_KINDS = ['training', 'course', 'grading', 'membership', 'affiliation', 'event_entry', 'certificate', 'other'] as const;

/**
 * Enter a fee, or a new price for an existing one. ALWAYS PROPOSED: entering a
 * figure (feeframework:write) and allowing it to be charged
 * (feeframework:publish) are two decisions, as for every other fee here.
 */
export async function proposeFee(
  db: DB,
  ctx: AuditContext,
  input: { code: unknown; label: unknown; kind: unknown; amountRupees: unknown; effectiveFrom?: unknown; notes?: unknown },
  now: Date = new Date(),
) {
  assertCanAnywhere(ctx.principal, 'feeframework:write');
  const code = String(input.code ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]{2,79}$/.test(code)) {
    throw new FeeRegisterError('bad_code', 'A fee code is lower-case letters, digits, dots and dashes, e.g. training.online.standard.month.');
  }
  const label = String(input.label ?? '').trim().replace(/\s+/g, ' ');
  if (label.length < 3 || label.length > 160) throw new FeeRegisterError('bad_label', 'Give the fee a name people will understand.');
  const kind = String(input.kind ?? '');
  if (!(FEE_KINDS as readonly string[]).includes(kind)) throw new FeeRegisterError('bad_kind', 'Choose what kind of fee this is.');
  const rupees = String(input.amountRupees ?? '').replace(/[₹,\s]/g, '');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(rupees)) throw new FeeRegisterError('bad_amount', 'Enter the amount in rupees, e.g. 1500 or 1500.50.');
  const [whole, frac = ''] = rupees.split('.');
  const amountPaise = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new FeeRegisterError('bad_amount', 'An amount must be more than zero.');
  const today = federationToday(now);
  const from = String(input.effectiveFrom ?? '').trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from < today) throw new FeeRegisterError('bad_date', 'A new price starts today or later; history is never rewritten.');
  const note = String(input.notes ?? '').trim().slice(0, 500);

  const refusal = studentRefusal({ code, label, kind });
  const [inserted] = await db.insert(s.feeSchedule).values({
    code, label, kind, amountPaise, scopeType: 'national', effectiveFrom: from, approvedBy: null, active: false,
    notes: refusal
      ? `${REFUSED_PREFIX}${refusal}${note ? ` | ${note}` : ''}`
      : `PROPOSED — not chargeable until approved.${note ? ` ${note}` : ''}`,
  }).returning();
  await writeAudit(db, ctx, {
    entityType: 'fee_schedule', entityId: inserted.id, action: 'create',
    newValue: { code, label, kind, amountPaise, effectiveFrom: from, active: false, governance: refusal ? 'refused' : 'proposed', source: 'entered at /admin/fee-register' },
  });
  return inserted;
}

async function loadRow(db: DB, id: number) {
  const row = (await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.id, id)).limit(1))[0];
  if (!row) throw new FeeRegisterError('not_found', 'No such fee.');
  return row;
}

/**
 * Approve a proposed fee: it becomes chargeable from today (or from its own
 * later start date). The approver is recorded on the row and in the audit trail.
 */
/**
 * Load the office fee master into the register when it is not there yet.
 *
 * Until it is loaded, nothing on the site can be paid: every approved fee reads
 * "online payment opening soon" and every proposed one "Fee to be confirmed".
 * Pressing "Load the fee master" in /admin/fee-register was the only way in,
 * and a fresh deployment waited on it. The five-minute cron now does it: only
 * codes the register has never held are inserted, each with the status the
 * master gives it — approved fees become payable, proposed ones still wait
 * for approval, and the student rule refuses what it always refused.
 */
export async function ensureFeeMaster(db: DB, now: Date = new Date()): Promise<{ missing: number; report: ImportReport | null }> {
  const have = new Set((await db.select({ code: s.feeSchedule.code }).from(s.feeSchedule)).map((r: any) => r.code));
  // A fee the federation has replaced is not loaded into a register that never held it.
  const { isRetiredFee } = await import('@/data/fee-additions-2026-11-08');
  const missing = FEE_MASTER.filter((m) => !have.has(m.code) && !isRetiredFee(m.code));
  if (!missing.length) return { missing: 0, report: null };
  const ctx = {
    principal: legacyAdminPrincipal(),
    reason: 'The office fee master, loaded automatically so that its approved fees can be paid.',
    authority: 'MMAKF cron',
  } as AuditContext;
  return { missing: missing.length, report: await importFeeMaster(db, ctx, missing, now) };
}

/**
 * Every fee in the office's documents on sale, with no approval step.
 *
 * The owner's decision of 9 November 2026: "there is no button needed to
 * approve — they should be able to pay directly." Run by the five-minute cron:
 * the fee master and the 8 November additions are loaded if the register lacks
 * them, then every NEW fee is approved (a code with no price being charged).
 * What still waits, on purpose:
 *   · a proposal that would CHANGE a price already being charged — one cron
 *     run must never re-price what people are paying today;
 *   · a fee the student rule refuses, which can never be charged;
 *   · a fee with no figure at all (src/data/fee-additions FEE_AWAITING_FIGURE),
 *     which has nothing to charge until the office enters one.
 */
export async function ensureFeesOnSale(db: DB, now: Date = new Date()) {
  const master = await ensureFeeMaster(db, now);
  const held = await db.select({ code: s.feeSchedule.code, amountPaise: s.feeSchedule.amountPaise }).from(s.feeSchedule);
  const pairs = new Set(held.map((r: any) => `${r.code}|${Number(r.amountPaise)}`));
  const ctx = {
    principal: legacyAdminPrincipal(),
    reason: 'Fees in the office documents put on sale automatically (owner\'s decision, 9 November 2026).',
    authority: 'MMAKF cron',
  } as AuditContext;
  const additions = FEE_ADDITIONS.some((a) => !pairs.has(`${a.code}|${a.amountPaise}`)) ? await importFeeAdditions(db, ctx, now) : null;
  const onSale = await approveAllNewProposals(db, ctx, now);
  return { masterLoaded: master.missing, additionsLoaded: additions?.inserted ?? 0, approved: onSale.approved, priceChangesWaiting: onSale.leftForReview, failed: onSale.failed };
}

/**
 * Approve, in one action, every proposed fee that would be NEW — a code with no
 * approved price in force. A proposal to CHANGE a price already being charged
 * is left for its own decision, so one click cannot silently re-price a fee
 * people are paying today. Refused fees (the student rule) are never approved.
 */
export async function approveAllNewProposals(db: DB, ctx: AuditContext, now: Date = new Date()): Promise<{ approved: number; leftForReview: number; failed: string[] }> {
  assertCanAnywhere(ctx.principal, 'feeframework:publish');
  const rows = await feeRegister(db, now);
  const charging = new Set(rows.filter((r) => r.state === 'approved' || r.state === 'scheduled').map((r) => r.code));
  const proposals = rows.filter((r) => r.state === 'proposed' && !r.refusal);
  let approved = 0;
  const failed: string[] = [];
  for (const r of proposals) {
    if (charging.has(r.code)) continue;
    try { await approveFee(db, ctx, r.id, now); approved++; charging.add(r.code); }
    catch (err: any) { failed.push(`${r.label}: ${String(err?.message ?? err).slice(0, 160)}`); }
  }
  return { approved, leftForReview: proposals.filter((r) => charging.has(r.code)).length - approved, failed };
}

export async function approveFee(db: DB, ctx: AuditContext, id: number, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'feeframework:publish');
  const today = federationToday(now);
  const row = await loadRow(db, id);
  const state = stateOf({ ...row, effectiveFrom: String(row.effectiveFrom), effectiveTo: row.effectiveTo ? String(row.effectiveTo) : null }, today);
  if (state === 'archived') throw new FeeRegisterError('archived', 'An archived fee cannot be approved. Enter a new fee instead.');
  if (row.active) throw new FeeRegisterError('already_approved', 'This fee is already approved.');
  const refusal = studentRefusal(row);
  if (refusal) {
    throw new FeeRegisterError('student_rule', `This fee cannot be charged: ${refusal}`);
  }
  const effectiveFrom = String(row.effectiveFrom) < today ? today : String(row.effectiveFrom);
  const approvedBy = `${(ctx.principal as any)?.label ?? 'administrator'} on ${today}`;
  const notes = (row.notes ?? '').replace(/^PROPOSED — not chargeable until approved\. ?/, '') || null;
  const [updated] = await db.update(s.feeSchedule)
    .set({ active: true, approvedBy, effectiveFrom, notes })
    .where(and(eq(s.feeSchedule.id, id), eq(s.feeSchedule.active, false)))
    .returning();
  if (!updated) throw new FeeRegisterError('already_approved', 'This fee was approved by someone else just now.');
  await writeAudit(db, ctx, {
    entityType: 'fee_schedule', entityId: id, action: 'approve',
    oldValue: { active: false }, newValue: { active: true, approvedBy, effectiveFrom, amountPaise: row.amountPaise },
  });

  // ── ONE PRICE IN FORCE PER CODE ──
  //
  // Approving a new price for a code that is already charged RETIRES the old
  // price the day before the new one starts. Without this both rows would be
  // active over the same dates and checkout would pick between them by
  // insertion order. The old row is kept as history, as archiveFee() keeps it.
  const others = await db.select().from(s.feeSchedule).where(and(eq(s.feeSchedule.code, row.code), eq(s.feeSchedule.active, true)));
  for (const old of others) {
    if (old.id === id) continue;
    const oldFrom = String(old.effectiveFrom);
    const oldTo = old.effectiveTo ? String(old.effectiveTo) : null;
    if (oldFrom > effectiveFrom) continue;             // a price scheduled later keeps its own start
    if (oldTo && oldTo < effectiveFrom) continue;      // already over before the new one starts
    const retireOn = dayBefore(effectiveFrom);
    await db.update(s.feeSchedule).set({ effectiveTo: retireOn, ...(retireOn < today ? { active: false } : {}) }).where(eq(s.feeSchedule.id, old.id));
    await writeAudit(db, ctx, {
      entityType: 'fee_schedule', entityId: old.id, action: 'revoke',
      oldValue: { effectiveTo: oldTo, amountPaise: Number(old.amountPaise) },
      newValue: { effectiveTo: retireOn, supersededBy: id, newAmountPaise: Number(row.amountPaise) },
    });
  }
  return updated;
}

/**
 * Archive a fee: it stops being chargeable from today and stays on record as
 * history. A new price is entered as a new row; an old one is never edited.
 */
export async function archiveFee(db: DB, ctx: AuditContext, id: number, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'feeframework:publish');
  const today = federationToday(now);
  const row = await loadRow(db, id);
  if (row.effectiveTo && String(row.effectiveTo) < today) {
    throw new FeeRegisterError('archived', 'This fee is already archived.');
  }
  const effectiveTo = dayBefore(today);
  const [updated] = await db.update(s.feeSchedule)
    .set({ active: false, effectiveTo })
    .where(eq(s.feeSchedule.id, id))
    .returning();
  await writeAudit(db, ctx, {
    // 'revoke': the audit_action enum has no 'archive', and an unknown value
    // would make the audit insert fail. Withdrawing a price is a revocation.
    entityType: 'fee_schedule', entityId: id, action: 'revoke',
    oldValue: { active: row.active, effectiveTo: row.effectiveTo }, newValue: { active: false, effectiveTo },
  });
  return updated;
}
