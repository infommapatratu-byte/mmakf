// Paying a competition entry fee online.
//
// An entry in a category that carries a fee is recorded as `fee_pending`
// (enterEvent in src/db/competition.ts), and a verified payment against it
// confirms it (decideEventEntry in src/db/entitlements.ts). What was missing
// was the door between the two: nothing let an entrant or a team manager pay.
//
// The checkout is anonymous — anyone may pay a fee, as anyone may pay an
// invoice — so what it is told about an entry is checked HERE, before an order
// number is taken:
//   · the entry exists and is still waiting for its fee;
//   · the fee named is the fee its category charges (a ₹500 fee cannot settle
//     a ₹1,500 team entry);
//   · one line per entry, once.
// The amount is never the client's: createOrder() prices the line from the fee
// register, as it prices every line.

import { eq, inArray, and } from 'drizzle-orm';
import * as s from './schema';
import { feeRegister } from './fee-register';
import { parsePlan, phaseAt, feeCentsAt, periodWindows } from './registration-pricing';
import { formatMinor } from '@/lib/inr';

type DB = any;

export class EntryFeeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'EntryFeeError';
    this.code = code;
  }
}

/** Entry statuses a fee may still be paid for. */
export const FEE_PAYABLE_STATUSES: readonly string[] = ['draft', 'submitted', 'eligibility_check', 'fee_pending'];

const ENTRY_REF_TYPES = new Set(['event_entry', 'entry']);

export interface EntryFeeDue {
  entryId: number;
  entryNo: string;
  status: string;
  categoryLabel: string;
  personId: number | null;
  feeCode: string;
  feeLabel: string;
  amountPaise: number;
  /** From the edition's price list, when it has one: the period and the dollar amount. */
  periodLabel: string | null;
  usdCents: number | null;
  priceEndsOn: string | null;
}

/** A late application not yet accepted (or refused) is not payable. */
const lateBlocks = (review: any) => review?.status === 'pending' || review?.status === 'refused';

/** The approved fees in force today, by code. */
async function feesInForce(db: DB, now: Date) {
  const map = new Map<string, { code: string; label: string; amountPaise: number }>();
  for (const r of await feeRegister(db, now)) {
    if (r.state === 'approved' && r.kind === 'event_entry') map.set(r.code, { code: r.code, label: r.label, amountPaise: r.amountPaise });
  }
  return map;
}

/** What each of these entries owes, for the ones still waiting for a fee. */
export async function entryFeesDue(db: DB, entryIds: number[], now: Date = new Date()): Promise<EntryFeeDue[]> {
  if (!entryIds.length) return [];
  const rows = await db.select({
    entryId: s.eventEntries.id, entryNo: s.eventEntries.entryNo, status: s.eventEntries.status,
    orderId: s.eventEntries.orderId, personId: s.eventEntries.personId,
    categoryLabel: s.eventCategories.label, feeCode: s.eventCategories.feeCode,
    lateReview: s.eventEntries.lateReview, pricing: s.competitionEvents.registrationPricing,
  }).from(s.eventEntries)
    .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
    .innerJoin(s.competitionEvents, eq(s.competitionEvents.id, s.eventEntries.eventId))
    .where(inArray(s.eventEntries.id, entryIds));
  const fees = await feesInForce(db, now);
  const out: EntryFeeDue[] = [];
  for (const r of rows as any[]) {
    if (!r.feeCode || r.orderId != null || !FEE_PAYABLE_STATUSES.includes(r.status) || lateBlocks(r.lateReview)) continue;
    const fee = fees.get(r.feeCode);
    if (!fee) continue;
    const plan = parsePlan(r.pricing);
    const planFee = plan?.fees.find((f) => f.code === r.feeCode) ?? null;
    // After the last period (an accepted late application, an exception) the last price applies.
    const window = plan ? (phaseAt(plan, now).window ?? periodWindows(plan).at(-1) ?? null) : null;
    out.push({
      entryId: r.entryId, entryNo: r.entryNo, status: r.status, categoryLabel: r.categoryLabel,
      personId: r.personId ?? null, feeCode: fee.code, feeLabel: fee.label, amountPaise: fee.amountPaise,
      periodLabel: planFee && window ? window.label : null,
      usdCents: planFee && window ? feeCentsAt(planFee, window.index) : null,
      priceEndsOn: planFee?.tiered && window ? window.endsOn : null,
    });
  }
  return out.sort((a, b) => a.entryId - b.entryId);
}

/**
 * Refuse a checkout that names an entry wrongly. Lines that are not entry
 * fees pass through untouched; every entry line must be one live, unpaid
 * entry, charged the fee its own category names.
 */
export async function assertEntryLinesPayable(db: DB, lines: Array<{ kind?: string; feeCode?: string; refType?: string; refId?: number; quantity?: number; shownPaise?: number }>, now: Date = new Date()) {
  const entryLines = lines.filter((l) => l.kind === 'event_entry' || (l.refType != null && ENTRY_REF_TYPES.has(l.refType)));
  if (!entryLines.length) return;
  const seen = new Set<number>();
  for (const l of entryLines) {
    if (!l.refType || !ENTRY_REF_TYPES.has(l.refType) || !Number.isInteger(l.refId)) {
      throw new EntryFeeError('entry_unnamed', 'An entry fee must name the entry it pays for.');
    }
    if (l.kind !== 'event_entry') throw new EntryFeeError('wrong_kind', 'An entry is paid for with an entry fee.');
    if ((l.quantity ?? 1) !== 1) throw new EntryFeeError('bad_quantity', 'Each entry is paid for once.');
    if (seen.has(l.refId!)) throw new EntryFeeError('duplicate_entry', 'The same entry appears twice in this payment.');
    seen.add(l.refId!);
  }
  const rows = await db.select({
    id: s.eventEntries.id, entryNo: s.eventEntries.entryNo, status: s.eventEntries.status, orderId: s.eventEntries.orderId,
    feeCode: s.eventCategories.feeCode, lateReview: s.eventEntries.lateReview,
  }).from(s.eventEntries)
    .innerJoin(s.eventCategories, eq(s.eventCategories.id, s.eventEntries.categoryId))
    .where(inArray(s.eventEntries.id, [...seen]));
  const byId = new Map((rows as any[]).map((r) => [r.id, r]));
  for (const l of entryLines) {
    const e = byId.get(l.refId!);
    if (!e) throw new EntryFeeError('unknown_entry', 'That entry is not on the register.');
    if (e.orderId != null) throw new EntryFeeError('already_paid', `The fee for entry ${e.entryNo} has already been paid.`);
    if (!FEE_PAYABLE_STATUSES.includes(e.status)) {
      throw new EntryFeeError('not_payable', `Entry ${e.entryNo} is ${String(e.status).replace(/_/g, ' ')}; there is no fee to pay for it.`);
    }
    if (!e.feeCode) throw new EntryFeeError('no_fee', `Entry ${e.entryNo} is in a category that charges no fee.`);
    if (l.feeCode !== e.feeCode) {
      throw new EntryFeeError('wrong_fee', `Entry ${e.entryNo} is paid with its own category's fee (${e.feeCode}).`);
    }
    if (lateBlocks(e.lateReview)) {
      throw new EntryFeeError(
        'late_not_accepted',
        e.lateReview.status === 'pending'
          ? `Entry ${e.entryNo} is a late application awaiting the federation's decision. It is paid for once it is accepted.`
          : `Entry ${e.entryNo} is a late application the federation did not accept; there is nothing to pay.`
      );
    }
  }
  // A page left open across a price change shows the old fee. The browser says
  // what it showed; if that is no longer the fee in force, nothing is charged
  // and the payer is told the new fee — they never pay a figure they were not shown.
  const shown = entryLines.filter((l) => Number.isInteger(l.shownPaise));
  if (shown.length) {
    const fees = await feesInForce(db, now);
    for (const l of shown) {
      const e = byId.get(l.refId!);
      const fee = fees.get(e.feeCode);
      if (fee && fee.amountPaise !== l.shownPaise) {
        throw new EntryFeeError('price_changed', `The fee for entry ${e.entryNo} is now ${formatMinor(fee.amountPaise).replace(/\.00$/, '')} (${fee.label}). The page showed an earlier price; reload it to see the current fee, then pay.`);
      }
    }
  }
}

/** The entries of one delegation (a club's or state's team) still waiting for a fee. */
export async function delegationFeesDue(db: DB, delegationId: number, now: Date = new Date()) {
  const ids = (await db.select({ id: s.eventEntries.id }).from(s.eventEntries)
    .where(and(eq(s.eventEntries.delegationId, delegationId), inArray(s.eventEntries.status, FEE_PAYABLE_STATUSES as any))))
    .map((r: any) => r.id);
  return entryFeesDue(db, ids, now);
}
