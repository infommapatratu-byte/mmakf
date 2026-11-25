// The Executive programme's four classes a month (owner, 25 November 2026):
// "they have 4 classes per month; for any extra classes they have to [pay],
// even for the 5th week in a month, like per class cost."
//
// A month's fee covers four classes. A month whose class day falls five times
// has a fifth class, charged as one extra class; any other extra session is
// charged the same way. This module counts them from the member's class days
// (kept on the member record by the office) and the months paid for, so the
// office sees what is owed and records it at the desk with the
// executive.extra-class fee. Nothing is charged automatically.

import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import * as s from './schema';
import * as idn from './identity.schema';
import { federationToday } from './orders';
import { monthsPaid, addCalendarMonths, monthLabel, firstMonthFor } from './fees-due';

type DB = any;

export const EXECUTIVE = { monthlyFee: 'executive.online.month', extraClassFee: 'executive.extra-class', classesIncluded: 4 } as const;

const DAY_NAMES: Array<[RegExp, number]> = [
  [/^sun/i, 0], [/^mon/i, 1], [/^tue/i, 2], [/^wed/i, 3], [/^thu/i, 4], [/^fri/i, 5], [/^sat/i, 6],
];

/** "Sat", "Saturday", "Tue and Thu", "Mon, Wed" → weekday numbers (Sunday 0). */
export function parseClassDays(text: string | null | undefined): number[] {
  const out = new Set<number>();
  for (const part of String(text ?? '').split(/[\s,;/&+]+|\band\b/i)) {
    const t = part.trim();
    if (!t) continue;
    const hit = DAY_NAMES.find(([re]) => re.test(t));
    if (hit) out.add(hit[1]);
  }
  return [...out].sort();
}

/** How many classes a month holds: each class day counted every time it falls in the month. */
export function classesIn(ym: string, days: number[]): number {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let d = 1; d <= last; d++) if (days.includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) n++;
  return n;
}

/** Classes beyond the four the month's fee covers. */
export const extraClassesIn = (ym: string, days: number[]) => Math.max(0, classesIn(ym, days) - EXECUTIVE.classesIncluded);

export interface ExecutiveMonth { month: string; label: string; classes: number; extra: number; paid: boolean }

/**
 * One member's Executive months: those paid for and the next one, each with
 * its classes and extra classes, and the extra classes paid so far. Null for
 * someone who has never paid the Executive monthly fee.
 */
export async function executiveSummary(db: DB, personId: number, now: Date = new Date()) {
  const lines = await db.select({ feeCode: s.orderLines.feeCode, quantity: s.orderLines.quantity, paidAt: s.orders.paidAt })
    .from(s.orderLines).innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(eq(s.orders.personId, personId), isNotNull(s.orders.paidAt), inArray(s.orders.status, ['paid', 'fulfilled']),
      inArray(s.orderLines.feeCode, [EXECUTIVE.monthlyFee, EXECUTIVE.extraClassFee])));
  const monthly = (lines as any[]).filter((l) => l.feeCode === EXECUTIVE.monthlyFee);
  if (!monthly.length) return null;
  const [office] = await db.select().from(idn.personOfficeDetails).where(eq(idn.personOfficeDetails.personId, personId)).limit(1);
  const daysText = String((office?.details as any)?.classDays ?? '');
  const days = parseClassDays(daysText);
  const paidMonths = monthsPaid(monthly.map((l) => ({ paidOn: federationToday(new Date(l.paidAt)), months: Number(l.quantity) || 1 }))).flatMap((p) => p.paidMonths);
  const next = paidMonths.length ? addCalendarMonths(paidMonths[paidMonths.length - 1], 1) : firstMonthFor(federationToday(now));
  const months: ExecutiveMonth[] = [...paidMonths.map((m) => ({ month: m, paid: true })), { month: next, paid: false }].map(({ month, paid }) => ({
    month, label: monthLabel(month), classes: days.length ? classesIn(month, days) : 0, extra: days.length ? extraClassesIn(month, days) : 0, paid,
  }));
  const extraOwed = months.filter((m) => m.paid).reduce((n, m) => n + m.extra, 0);
  const extraPaid = (lines as any[]).filter((l) => l.feeCode === EXECUTIVE.extraClassFee).reduce((n, l) => n + (Number(l.quantity) || 1), 0);
  return { daysText, days, months, extraOwed, extraPaid, extraDue: Math.max(0, extraOwed - extraPaid) };
}
