// A delegation's own fees: its registration, and the accreditation of its
// coaches, team managers, medical and support staff — from the edition's price
// list (src/db/registration-pricing.ts), once the federation has approved them.
//
// What is due is worked out, never stored: the approved fees that apply to the
// delegation (by the kind of organisation it is, and the roles of its active
// members), less what PAID orders already settled for it. A payment line names
// the delegation (refType 'nkl_delegation_fee') and the fee code, with a
// quantity; the checkout refuses one that is not due, or more than is due.
// Paying records the fee; it activates nothing (src/db/entitlements.ts treats
// the line as record-only), and accreditation is issued by the office as before.

import { and, eq, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { feeRegister } from './fee-register';
import { parsePlan } from './registration-pricing';
import { EntryFeeError } from './entry-fees';
import { formatMinor } from '@/lib/inr';

type DB = any;
export const DELEGATION_FEE_REF = 'nkl_delegation_fee';

export interface DelegationFeeDue {
  delegationId: number;
  code: string;
  label: string;
  unit: string;
  qty: number;
  unitPaise: number;
  totalPaise: number;
  usdCents: number;
}

export async function delegationServiceFeesDue(db: DB, delegationId: number, now: Date = new Date()): Promise<DelegationFeeDue[]> {
  const [d] = await db.select().from(s.delegations).where(eq(s.delegations.id, delegationId)).limit(1);
  if (!d || d.status === 'withdrawn' || d.status === 'rejected') return [];
  const [ev] = await db.select({ p: s.competitionEvents.registrationPricing }).from(s.competitionEvents).where(eq(s.competitionEvents.id, d.eventId)).limit(1);
  const plan = parsePlan(ev?.p);
  if (!plan) return [];
  const inForce = new Map<string, { label: string; amountPaise: number }>();
  for (const r of await feeRegister(db, now)) if (r.state === 'approved') inForce.set(r.code, { label: r.label, amountPaise: r.amountPaise });
  const members = await db.select({ role: s.delegationMembers.role }).from(s.delegationMembers)
    .where(and(eq(s.delegationMembers.delegationId, d.id), isNull(s.delegationMembers.removedAt)));
  const paidRows = await db.select({ code: s.orderLines.feeCode, qty: sql<number>`coalesce(sum(${s.orderLines.quantity}), 0)::int` })
    .from(s.orderLines).innerJoin(s.orders, eq(s.orders.id, s.orderLines.orderId))
    .where(and(eq(s.orderLines.refType, DELEGATION_FEE_REF), eq(s.orderLines.refId, d.id), eq(s.orders.status, 'paid' as any)))
    .groupBy(s.orderLines.feeCode);
  const paid = new Map<string, number>((paidRows as any[]).map((r) => [r.code, Number(r.qty)]));
  const out: DelegationFeeDue[] = [];
  for (const f of plan.fees) {
    if (f.status !== 'approved' || (f.basis !== 'delegation' && f.basis !== 'member')) continue;
    const row = inForce.get(f.code);
    if (!row) continue;
    const wanted = f.basis === 'delegation'
      ? ((f.organisationKinds ?? []).includes(d.organisationKind) ? 1 : 0)
      : (members as any[]).filter((m) => (f.roles ?? []).includes(m.role)).length;
    const qty = wanted - (paid.get(f.code) ?? 0);
    if (qty <= 0) continue;
    out.push({ delegationId: d.id, code: f.code, label: row.label, unit: f.unit, qty, unitPaise: row.amountPaise, totalPaise: row.amountPaise * qty, usdCents: f.usdCents[0] ?? 0 });
  }
  return out;
}

/** The checkout's guard for delegation fee lines: due, not more than due, at the price the page showed. */
export async function assertDelegationFeeLinesPayable(db: DB, lines: Array<{ kind?: string; feeCode?: string; refType?: string; refId?: number; quantity?: number; shownPaise?: number }>, now: Date = new Date()) {
  const mine = lines.filter((l) => l.refType === DELEGATION_FEE_REF);
  if (!mine.length) return;
  const seen = new Set<string>();
  const dueBy = new Map<number, DelegationFeeDue[]>();
  for (const l of mine) {
    if (!Number.isInteger(l.refId) || !l.feeCode) throw new EntryFeeError('fee_unnamed', 'A delegation fee must name the delegation and the fee.');
    const key = `${l.refId}|${l.feeCode}`;
    if (seen.has(key)) throw new EntryFeeError('duplicate_fee', 'The same delegation fee appears twice in this payment.');
    seen.add(key);
    if (!dueBy.has(l.refId!)) dueBy.set(l.refId!, await delegationServiceFeesDue(db, l.refId!, now));
    const due = dueBy.get(l.refId!)!.find((x) => x.code === l.feeCode);
    if (!due) throw new EntryFeeError('not_due', 'That fee is not due for this delegation.');
    const q = l.quantity ?? 1;
    if (!Number.isInteger(q) || q < 1 || q > due.qty) throw new EntryFeeError('bad_quantity', `${due.label}: ${due.qty} due, not ${q}.`);
    if (Number.isInteger(l.shownPaise) && l.shownPaise !== due.unitPaise) {
      throw new EntryFeeError('price_changed', `${due.label} is now ${formatMinor(due.unitPaise).replace(/\.00$/, '')}. Reload the page to see the current fee, then pay.`);
    }
  }
}
