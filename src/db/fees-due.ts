// What a student owes next: monthly fees, paid ahead month by month.
//
// A monthly fee (training batches, children's karate, WKF performance…) is paid
// on /fees for one to twelve months. Nothing recorded "paid until", so nobody
// was told when the next month fell due. It is derived here from the payments
// themselves — no new table, nothing to keep in step:
//
//   each paid order line for a monthly fee covers `quantity` months, starting
//   on the day it was paid or the day the previous payment ran out, whichever
//   is later. The day the last one runs out is when the next fee is due.
//
// Shown on the student's own page (/my) with a Pay button, and reminded
// REMIND_DAYS_BEFORE days ahead — in the app and by email (and on WhatsApp
// through the automations, src/db/whatsapp-automations.ts). A student who
// stopped paying is shown as overdue for KEEP_OVERDUE_DAYS, then left alone.

import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import { publicFeeList, findFee, priceText, payLink, type PublicFee, type PublicFeeList } from '@/db/public-fees';
import { federationToday } from '@/db/orders';
import { queue, wantsRoutineEmail } from '@/lib/notifications';

type DB = any;

export const REMIND_DAYS_BEFORE = 3;
const DUE_SOON_DAYS = 7;
const KEEP_OVERDUE_DAYS = 60;

export interface FeeDue {
  personId: number;
  feeCode: string;
  label: string;
  /** The day the paid months run out, and the next month is due. */
  dueOn: string;
  /** Negative once it is overdue. */
  daysLeft: number;
  status: 'paid' | 'due_soon' | 'overdue';
  /** The fee as it is charged today, or null when it can no longer be paid. */
  fee: PublicFee | null;
}

/** An ISO date plus whole months, keeping the day of the month where it exists (31 Jan + 1 → 28/29 Feb). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Paid months, one line at a time, in the order they were paid → the day the cover runs out. */
export function coverEnds(payments: Array<{ paidOn: string; months: number }>): string | null {
  let end: string | null = null;
  for (const p of [...payments].sort((a, b) => a.paidOn.localeCompare(b.paidOn))) {
    const start = end && end > p.paidOn ? end : p.paidOn;
    end = addMonths(start, Math.max(1, Math.trunc(p.months || 1)));
  }
  return end;
}

/** Every paid monthly-fee line, for one person or for everyone. */
async function paidMonthly(db: DB, monthlyCodes: string[], personId?: number) {
  if (!monthlyCodes.length) return [];
  const conds = [
    isNotNull(s.orders.personId), isNotNull(s.orders.paidAt),
    inArray(s.orders.status, ['paid', 'fulfilled']),
    inArray(s.orderLines.feeCode, monthlyCodes),
  ];
  if (personId != null) conds.push(eq(s.orders.personId, personId));
  return db.select({
    personId: s.orders.personId, feeCode: s.orderLines.feeCode, months: s.orderLines.quantity, paidAt: s.orders.paidAt,
  }).from(s.orderLines).innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id)).where(and(...conds)).limit(20000);
}

function monthlyCodesOf(list: PublicFeeList): string[] {
  return list.groups.flatMap((g) => g.fees).filter((f) => f.perMonth).map((f) => f.code);
}

function dues(rows: any[], list: PublicFeeList, now: Date): FeeDue[] {
  const today = federationToday(now);
  const byKey = new Map<string, { personId: number; feeCode: string; payments: Array<{ paidOn: string; months: number }> }>();
  for (const r of rows) {
    const key = `${r.personId}|${r.feeCode}`;
    const entry = byKey.get(key) ?? { personId: Number(r.personId), feeCode: String(r.feeCode), payments: [] };
    entry.payments.push({ paidOn: federationToday(new Date(r.paidAt)), months: Number(r.months) || 1 });
    byKey.set(key, entry);
  }
  const out: FeeDue[] = [];
  for (const e of byKey.values()) {
    const dueOn = coverEnds(e.payments);
    if (!dueOn) continue;
    const daysLeft = daysBetween(today, dueOn);
    if (daysLeft < -KEEP_OVERDUE_DAYS) continue;
    const fee = findFee(list, e.feeCode);
    out.push({
      personId: e.personId, feeCode: e.feeCode, label: fee?.label ?? e.feeCode, dueOn, daysLeft,
      status: daysLeft < 0 ? 'overdue' : daysLeft <= DUE_SOON_DAYS ? 'due_soon' : 'paid',
      fee: fee && fee.state === 'payable' && fee.amountPaise != null ? fee : null,
    });
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** One student's monthly fees: paid until when, and what is due next. */
export async function feesDueFor(db: DB, personId: number, now: Date = new Date()): Promise<FeeDue[]> {
  const list = await publicFeeList(db, now);
  return dues(await paidMonthly(db, monthlyCodesOf(list), personId), list, now);
}

/** Where the student pays the next month of this fee (the payment opens at once). */
export function payNextHref(d: FeeDue): string | null {
  return d.fee ? payLink(d.fee, true).href : null;
}

const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Remind everyone whose monthly fee falls due within REMIND_DAYS_BEFORE days —
 * once per fee per due date, in the app (and on WhatsApp through the
 * fee_due_soon automation; by email only to those who asked). Run daily.
 */
/** Every student's monthly fee that falls due within REMIND_DAYS_BEFORE days and can be paid. */
export async function upcomingFeesDue(db: DB, now: Date = new Date()): Promise<FeeDue[]> {
  const list = await publicFeeList(db, now);
  return dues(await paidMonthly(db, monthlyCodesOf(list)), list, now)
    .filter((d) => d.daysLeft >= 0 && d.daysLeft <= REMIND_DAYS_BEFORE && d.fee);
}

export const dueDateText = (iso: string) => fmt(iso);

export async function remindFeesDue(db: DB, now: Date = new Date()): Promise<{ considered: number; reminded: number }> {
  const due = await upcomingFeesDue(db, now);
  let reminded = 0;
  for (const d of due) {
    const linkUrl = `/my?due=${encodeURIComponent(d.feeCode)}&on=${d.dueOn}`;
    const already = await db.select({ id: s.notifications.id }).from(s.notifications)
      .where(and(eq(s.notifications.personId, d.personId), eq(s.notifications.linkUrl, linkUrl))).limit(1);
    if (already.length) continue;
    const user = (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, d.personId)).limit(1))[0];
    const title = d.daysLeft === 0 ? `Your ${d.label} fee is due today` : `Your ${d.label} fee is due on ${fmt(d.dueOn)}`;
    const body = `The next month of ${d.label} is ${priceText(d.fee!)}, due on ${fmt(d.dueOn)}. Pay online from your MMAKF page to keep training without a break.`;
    // A ROUTINE reminder (communication policy, 14 November 2026): in the app
    // and on WhatsApp (the fee_due_soon automation). Email only to someone who
    // asked for routine email, as low priority, so the day's email quota stays
    // with receipts and other formal mail.
    await queue(db, { personId: d.personId, userId: user?.id ?? null, channel: 'in_app', title, body, linkUrl });
    if (await wantsRoutineEmail(db, { userId: user?.id ?? null })) {
      await queue(db, { personId: d.personId, userId: user?.id ?? null, channel: 'email', title, body, linkUrl, priority: 'low' });
    }
    // A child's fee is also the parent's to pay: tell each parent who pays for them.
    const { payingGuardians } = await import('@/db/family');
    const guardians = await payingGuardians(db, d.personId, now).catch(() => []);
    if (guardians.length) {
      const child = (await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, d.personId)).limit(1))[0];
      const first = String(child?.n ?? 'Your child').split(' ')[0];
      for (const g of guardians) {
        const gLink = `/my/family?due=${encodeURIComponent(d.feeCode)}&student=${d.personId}&on=${d.dueOn}`;
        const seen = await db.select({ id: s.notifications.id }).from(s.notifications)
          .where(and(eq(s.notifications.personId, g.personId), eq(s.notifications.linkUrl, gLink))).limit(1);
        if (seen.length) continue;
        const gTitle = `${first}'s ${d.label} fee is due on ${fmt(d.dueOn)}`;
        const gBody = `The next month of ${d.label} for ${child?.n ?? 'your child'} is ${priceText(d.fee!)}, due on ${fmt(d.dueOn)}. Pay from your Family page.`;
        await queue(db, { personId: g.personId, userId: g.userId, channel: 'in_app', title: gTitle, body: gBody, linkUrl: gLink });
        if (await wantsRoutineEmail(db, { userId: g.userId })) {
          await queue(db, { personId: g.personId, userId: g.userId, channel: 'email', title: gTitle, body: gBody, linkUrl: gLink, priority: 'low' });
        }
      }
    }
    reminded++;
  }
  return { considered: due.length, reminded };
}
