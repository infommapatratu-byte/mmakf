// Upgrading from one academy course to the course that contains it, with what
// was paid for the first counted towards the second (src/data/course-upgrades.ts).
//
// THE CREDIT IS WHAT WAS ACTUALLY PAID, NOT THE LIST PRICE: the course's line on
// each paid order, never more than that order's total less its other lines (so
// a scholarship or coupon on the first course is not credited twice). It is
// worked out from the orders themselves — no balance is stored to drift — and
// consumed by the order that uses it: an upgrade order carries an
// 'upgrade_credit' reduction naming the course it came from, and a credit held
// by a paid order, or by one still waiting for payment, cannot be used again.
//
// Used by the checkout (src/db/offers.ts orderReductions: a learner paying
// Course 02 online is charged the difference) and by the office recording a
// payment (src/db/recorded-payments.ts).

import { and, eq, inArray, isNotNull, lte, gte, or, isNull, desc } from 'drizzle-orm';
import * as s from './schema';
import { COURSE_UPGRADES, type CourseUpgrade } from '@/data/course-upgrades';
import { FEE_MASTER } from '@/data/fee-master-2026';

type DB = any;

const PAID: any[] = ['paid', 'fulfilled', 'partially_refunded'];

export const feeLabelOf = (code: string) => FEE_MASTER.find((f) => f.code === code)?.label ?? code;

export const upgradeInto = (toCode: string): CourseUpgrade[] => COURSE_UPGRADES.filter((u) => u.to === toCode);

/** What a person paid for one course fee, order by order. */
export async function paidOnCourse(db: DB, personId: number, feeCode: string) {
  const rows = await db.select({
    orderId: s.orders.id, orderNo: s.orders.orderNo, paidAt: s.orders.paidAt, orderTotal: s.orders.totalPaise,
    lineId: s.orderLines.id, lineTotal: s.orderLines.totalPaise,
  }).from(s.orderLines).innerJoin(s.orders, eq(s.orders.id, s.orderLines.orderId))
    .where(and(eq(s.orders.personId, personId), eq(s.orderLines.feeCode, feeCode), isNotNull(s.orders.paidAt), inArray(s.orders.status, PAID)));
  if (!rows.length) return { paidPaise: 0, orders: [] as Array<{ orderNo: string; paidAt: Date; amountPaise: number; invoiceNo: string | null }> };
  const orderIds = [...new Set((rows as any[]).map((r) => r.orderId))];
  const allLines = await db.select({ orderId: s.orderLines.orderId, id: s.orderLines.id, total: s.orderLines.totalPaise })
    .from(s.orderLines).where(inArray(s.orderLines.orderId, orderIds));
  const invoices = await db.select({ orderId: s.invoices.orderId, invoiceNo: s.invoices.invoiceNo }).from(s.invoices).where(inArray(s.invoices.orderId, orderIds));
  const orders = (rows as any[]).map((r) => {
    const others = (allLines as any[]).filter((l) => l.orderId === r.orderId && l.id !== r.lineId).reduce((n, l) => n + Number(l.total), 0);
    const amountPaise = Math.max(0, Math.min(Number(r.lineTotal), Number(r.orderTotal) - others));
    return { orderNo: r.orderNo, paidAt: r.paidAt, amountPaise, invoiceNo: (invoices as any[]).find((i) => i.orderId === r.orderId)?.invoiceNo ?? null };
  });
  return { paidPaise: orders.reduce((n, o) => n + o.amountPaise, 0), orders };
}

/** Credit from a course already used by this person's live orders (paid, or waiting and not expired). */
export async function creditUsed(db: DB, personId: number, fromCode: string, now: Date = new Date()): Promise<number> {
  const rows = await db.select({ reductions: s.orders.reductions, status: s.orders.status, expiresAt: s.orders.expiresAt })
    .from(s.orders).where(and(eq(s.orders.personId, personId), isNotNull(s.orders.reductions)));
  let used = 0;
  for (const r of rows as any[]) {
    const live = PAID.includes(r.status) || (['draft', 'awaiting_payment'].includes(r.status) && (!r.expiresAt || new Date(r.expiresAt).getTime() > now.getTime()));
    if (!live || !Array.isArray(r.reductions)) continue;
    for (const red of r.reductions) if (red?.kind === 'upgrade_credit' && red?.fromFeeCode === fromCode) used += Number(red.amountPaise) || 0;
  }
  return used;
}

export interface UpgradeCredit {
  upgrade: CourseUpgrade;
  fromLabel: string;
  paidPaise: number;
  usedPaise: number;
  availablePaise: number;
  orders: Array<{ orderNo: string; paidAt: Date; amountPaise: number; invoiceNo: string | null }>;
}

/** The credit a person holds towards a course fee, or null when none. */
export async function upgradeCreditFor(db: DB, personId: number, toCode: string, now: Date = new Date()): Promise<UpgradeCredit | null> {
  for (const upgrade of upgradeInto(toCode)) {
    const paid = await paidOnCourse(db, personId, upgrade.from);
    if (!paid.paidPaise) continue;
    const used = await creditUsed(db, personId, upgrade.from, now);
    const available = Math.max(0, paid.paidPaise - used);
    if (available > 0) return { upgrade, fromLabel: feeLabelOf(upgrade.from), paidPaise: paid.paidPaise, usedPaise: used, availablePaise: available, orders: paid.orders };
  }
  return null;
}

/** The approved price of a fee in force today, from the fee register; null when none is. */
export async function priceInForce(db: DB, code: string, today: string): Promise<{ amountPaise: number; label: string } | null> {
  const [row] = await db.select({ amountPaise: s.feeSchedule.amountPaise, label: s.feeSchedule.label }).from(s.feeSchedule)
    .where(and(eq(s.feeSchedule.code, code), eq(s.feeSchedule.active, true), lte(s.feeSchedule.effectiveFrom, today), or(isNull(s.feeSchedule.effectiveTo), gte(s.feeSchedule.effectiveTo, today))))
    .orderBy(desc(s.feeSchedule.effectiveFrom)).limit(1);
  return row ? { amountPaise: Number(row.amountPaise), label: row.label } : null;
}

export interface UpgradeOffer {
  fromCode: string; toCode: string; fromLabel: string; toLabel: string;
  toPricePaise: number; creditPaise: number; payPaise: number; why: string;
}

/** Upgrades open to a person: a course they paid for, leading to one they have not. */
export async function upgradeOffers(db: DB, personId: number, now: Date = new Date()): Promise<UpgradeOffer[]> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const out: UpgradeOffer[] = [];
  for (const u of COURSE_UPGRADES) {
    const already = await paidOnCourse(db, personId, u.to);
    if (already.paidPaise > 0) continue;
    const credit = await upgradeCreditFor(db, personId, u.to, now);
    if (!credit) continue;
    const price = await priceInForce(db, u.to, today);
    if (!price) continue;
    const creditPaise = Math.min(credit.availablePaise, price.amountPaise);
    out.push({ fromCode: u.from, toCode: u.to, fromLabel: credit.fromLabel, toLabel: feeLabelOf(u.to), toPricePaise: price.amountPaise, creditPaise, payPaise: price.amountPaise - creditPaise, why: u.why });
  }
  return out;
}
