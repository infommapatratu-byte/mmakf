// The one-time student admission: charged once per student, never twice, never
// to an existing member.
//
// WHO OWES IT. A student whose member record was created by self-registration
// (src/db/learner-profile.ts, source ref `self-registration:…`) and who has no
// paid admission yet. A member the federation already held — linked by member
// ID, or entered by the office — is an existing member and is never charged it
// automatically ("existing members are not charged admission again").
//
// WHEN. With the student's first training or course payment, as its own line
// on the same order, so the receipt shows it separately. Only while the
// admission fee is APPROVED and in force in the register: without an approved
// figure nothing is charged, rather than a figure being invented.
//
// NEVER TWICE. Paid admission is read from paid orders. While an unpaid order
// carrying the admission is open (two hours), a second one is refused, so two
// browser tabs cannot each collect it.

import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { federationToday } from '@/db/orders';

type DB = any;

export const ADMISSION_CODE = 'admission.academy';
const IN_PROGRESS_MS = 2 * 60 * 60 * 1000;

export async function admissionFeeInForce(db: DB, now: Date = new Date()): Promise<{ amountPaise: number; label: string } | null> {
  const today = federationToday(now);
  const row = (await db.select().from(s.feeSchedule)
    .where(and(
      eq(s.feeSchedule.code, ADMISSION_CODE),
      eq(s.feeSchedule.active, true),
      lte(s.feeSchedule.effectiveFrom, today),
      or(isNull(s.feeSchedule.effectiveTo), gte(s.feeSchedule.effectiveTo, today)),
    ))
    .orderBy(desc(s.feeSchedule.effectiveFrom)).limit(1))[0];
  return row ? { amountPaise: Number(row.amountPaise), label: String(row.label) } : null;
}

/** True when a paid order of this person carries the admission. */
export async function hasPaidAdmission(db: DB, personId: number): Promise<boolean> {
  const rows = await db.select({ id: s.orderLines.id }).from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(eq(s.orders.personId, personId), sql`${s.orderLines.feeCode} like 'admission.%'`, sql`${s.orders.paidAt} is not null`))
    .limit(1);
  return rows.length > 0;
}

/** The order number of an open (unpaid, recent) order that already carries the admission, or null. */
export async function admissionInProgress(db: DB, personId: number, now: Date = new Date()): Promise<string | null> {
  const since = new Date(now.getTime() - IN_PROGRESS_MS);
  const rows = await db.select({ orderNo: s.orders.orderNo }).from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(
      eq(s.orders.personId, personId),
      sql`${s.orderLines.feeCode} like 'admission.%'`,
      isNull(s.orders.paidAt),
      inArray(s.orders.status, ['draft', 'awaiting_payment']),
      gte(s.orders.createdAt, since),
    ))
    .limit(1);
  return rows[0]?.orderNo ?? null;
}

export type AdmissionStatus =
  | { owed: true; fee: { amountPaise: number; label: string } }
  | { owed: false; reason: 'paid' | 'existing_member' | 'not_in_force' | 'no_record' };

export async function admissionStatus(db: DB, personId: number | null, now: Date = new Date()): Promise<AdmissionStatus> {
  if (personId == null) return { owed: false, reason: 'no_record' };
  const person = (await db.select({ sourceRef: s.persons.sourceRef }).from(s.persons).where(eq(s.persons.id, personId)).limit(1))[0];
  if (!person) return { owed: false, reason: 'no_record' };
  if (!String(person.sourceRef ?? '').startsWith('self-registration:')) return { owed: false, reason: 'existing_member' };
  if (await hasPaidAdmission(db, personId)) return { owed: false, reason: 'paid' };
  const fee = await admissionFeeInForce(db, now);
  if (!fee) return { owed: false, reason: 'not_in_force' };
  return { owed: true, fee };
}

/** The order line that charges the admission, priced by createOrder() from the register. */
export function admissionLine(label: string) {
  return { kind: 'other' as const, description: `${label} (one-time)`, feeCode: ADMISSION_CODE, refType: 'admission' };
}
