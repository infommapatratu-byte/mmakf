// Paying for a course, and the enrolment that payment activates.
//
// THE GAP THIS CLOSES. The academy could enrol a learner on a fee-bearing course
// (status pending_payment) and could activate that enrolment once a captured
// payment covered it — activateEnrolment() proves the payment from the order —
// but nothing connected the two. No code created an order for a course, and
// activateEnrolment() had no caller, so a paid course could never become active.
//
// THE PATH, END TO END:
//   1. startCoursePayment(): find or create the learner's own enrolment, then
//      find its open order or create one with createOrder(). The price comes
//      from the fee register (fee_schedule, via the course's fee_code) — never
//      from the page — so a PROPOSED fee is refused here exactly as at checkout.
//      The order line carries refType 'course' / refId <course id>, which is what
//      activateEnrolment() looks for.
//   2. The caller opens a Razorpay payment against that order.
//   3. The signature-verified webhook confirms the payment (confirmPayment), and
//      activatePaidCourseEnrolments() activates the enrolment. The five-minute
//      notification cron runs the same sweep, so an activation interrupted
//      between the two steps is completed within minutes, never lost.
//
// activateEnrolment() stays the only thing that activates a paid enrolment, and
// it still demands the evidence: a CAPTURED order, the same person, a line for
// this course. This module only calls it at the right moment.

import { and, desc, eq, gte, isNotNull, isNull, lte, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { AuditContext } from '@/db/federation';
import { enrol, activateEnrolment } from '@/db/academy';
import { createOrder, federationToday } from '@/db/orders';
import { legacyAdminPrincipal } from '@/lib/rbac';
import { getDelivery, offers, feeCodeFor, defaultAttend, recordAttendMode, inPersonSeatsTaken, attendModes, type AttendMode } from '@/db/course-delivery';
import { admissionStatus, admissionInProgress, admissionLine } from '@/db/admission';
import { log } from '@/lib/observability';

type DB = any;

export class CoursePaymentError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'CoursePaymentError';
  }
}

export function isCoursePaymentError(err: unknown): err is CoursePaymentError {
  return err instanceof CoursePaymentError;
}

/** The fee in force today for a code, exactly as createOrder() would price it; null if none. */
export async function feeInForce(db: DB, feeCode: string, now: Date = new Date()) {
  const today = federationToday(now);
  const row = (await db.select().from(s.feeSchedule)
    .where(and(
      eq(s.feeSchedule.code, feeCode),
      eq(s.feeSchedule.active, true),
      lte(s.feeSchedule.effectiveFrom, today),
      or(isNull(s.feeSchedule.effectiveTo), gte(s.feeSchedule.effectiveTo, today)),
    ))
    .orderBy(desc(s.feeSchedule.effectiveFrom)).limit(1))[0];
  return row ? { amountPaise: Number(row.amountPaise), label: String(row.label) } : null;
}

export interface StartedCoursePayment {
  enrolmentId: number;
  orderId: number;
  orderNo: string;
  totalPaise: number;
  currency: string;
  buyerName: string | null;
  email: string | null;
  phone: string | null;
  reused: boolean;
}

const OPEN = (o: any) => o && !o.paidAt && o.status !== 'cancelled' && o.status !== 'expired';

/**
 * Prepare a learner's payment for a course: their enrolment and an open order.
 * Idempotent per learner and course: a second call reuses the open order, so a
 * closed payment window can always be resumed and never opens a second order.
 */
export async function startCoursePayment(
  db: DB,
  ctx: AuditContext,
  input: { courseId: number; personId: number; attend?: AttendMode | null; buyerName?: string | null; email?: string | null; phone?: string | null },
): Promise<StartedCoursePayment> {
  const course = (await db.select().from(s.courses).where(eq(s.courses.id, input.courseId)).limit(1))[0];
  if (!course || course.status !== 'published') {
    throw new CoursePaymentError('course_not_available', 'This course is not open for enrolment.');
  }
  // Online, in person, or — for a course that runs both ways — the learner's
  // choice. The choice decides which approved fee is charged.
  const delivery = await getDelivery(db, course.id);
  const attend: AttendMode = input.attend ?? defaultAttend(delivery);
  if (!offers(delivery, attend)) {
    throw new CoursePaymentError('mode_not_offered', attend === 'in_person'
      ? 'This course is not taught in person.'
      : 'This course is taught in person only.');
  }
  const feeCode = feeCodeFor(course, delivery, attend);
  if (!feeCode) {
    throw new CoursePaymentError('free_course', 'This course carries no fee. Enrol directly.');
  }
  // Checked BEFORE enrolling, so a course whose fee is still proposed (or
  // archived, or never entered) leaves no orphan "awaiting payment" enrolment.
  if (!(await feeInForce(db, feeCode))) {
    throw new CoursePaymentError('fee_not_approved', 'The fee for this course has not been approved yet, so it cannot be paid online. Nothing has been charged.');
  }

  let enrolment = (await db.select().from(s.enrolments)
    .where(and(eq(s.enrolments.courseId, course.id), eq(s.enrolments.personId, input.personId)))
    .limit(1))[0];
  if (attend === 'in_person' && delivery.seatLimit != null) {
    const mine = enrolment ? (await attendModes(db, [enrolment.id])).get(enrolment.id) : undefined;
    if (mine !== 'in_person' && (await inPersonSeatsTaken(db, course.id)) >= delivery.seatLimit) {
      throw new CoursePaymentError('class_full', 'The in-person class is full. Nothing has been charged.');
    }
  }
  if (!enrolment) {
    // enrol() checks the caller may act for this person and derives the status
    // from the fee: a fee-bearing course always starts pending_payment.
    enrolment = await enrol(db, ctx, { courseId: course.id, personId: input.personId });
  }
  if (enrolment.status === 'active') {
    throw new CoursePaymentError('already_active', 'You are already enrolled on this course.');
  }
  if (enrolment.status !== 'pending_payment') {
    throw new CoursePaymentError('not_payable', `This enrolment is ${String(enrolment.status).replace(/_/g, ' ')}.`);
  }

  if (enrolment.orderId != null) {
    const existing = (await db.select().from(s.orders).where(eq(s.orders.id, enrolment.orderId)).limit(1))[0];
    if (existing?.paidAt) {
      // Paid, but the activation has not run yet (it runs within minutes).
      await activatePaidCourseEnrolments(db, { orderId: existing.id });
      throw new CoursePaymentError('already_paid', 'Your payment for this course is recorded. Your enrolment is being activated — refresh in a minute.');
    }
    // An open order is resumed only if it is for the SAME way of attending;
    // switching between online and in person raises a fresh order at the
    // other fee, and the abandoned one simply expires unpaid.
    const existingLines = existing && OPEN(existing)
      ? await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, existing.id))
      : [];
    if (OPEN(existing) && existingLines.some((l: any) => l.feeCode === feeCode)) {
      await recordAttendMode(db, enrolment.id, attend);
      return {
        enrolmentId: enrolment.id, orderId: existing.id, orderNo: existing.orderNo,
        totalPaise: Number(existing.totalPaise), currency: existing.currency,
        buyerName: existing.buyerName ?? null, email: existing.email ?? null, phone: existing.phone ?? null,
        reused: true,
      };
    }
  }

  // ── PAID IN ADVANCE, FROM THE FEE LIST ──
  // A learner who paid this programme's fee on /fees before the course page
  // existed is not charged again: that payment is attached to this enrolment,
  // and activateEnrolment() accepts it because the paid line carries the
  // course's fee code for the same person.
  const prepaid = await prepaidOrderFor(db, input.personId, feeCode);
  if (prepaid) {
    await db.update(s.enrolments).set({ orderId: prepaid })
      .where(and(eq(s.enrolments.id, enrolment.id), eq(s.enrolments.status, 'pending_payment')));
    await recordAttendMode(db, enrolment.id, attend);
    await activatePaidCourseEnrolments(db, { orderId: prepaid });
    throw new CoursePaymentError('already_paid', 'You paid for this programme earlier, so nothing more is charged: you are now enrolled. Refresh the page.');
  }

  // The one-time admission, for a new student who has not paid it — as its own
  // line, so the receipt shows it separately, and never alongside another open
  // order that already carries it (src/db/admission.ts).
  const admission = await admissionStatus(db, input.personId);
  if (admission.owed && (await admissionInProgress(db, input.personId))) {
    throw new CoursePaymentError('payment_in_progress', 'Another payment carrying your one-time admission is waiting to be completed. Finish it first, or try again in two hours, so the admission is never charged twice.');
  }

  // Priced by createOrder() from the fee register; a proposed or unpublished
  // fee throws OrderError('fee_not_published') and nothing is created.
  const order = await createOrder(db, ctx, {
    personId: input.personId,
    buyerName: input.buyerName ?? undefined,
    email: input.email ?? undefined,
    phone: input.phone ?? undefined,
    lines: [
      { kind: 'course', description: attend === 'in_person' && delivery.mode === 'hybrid' ? `${course.title} (in person)` : course.title, feeCode, refType: 'course', refId: course.id },
      ...(admission.owed ? [admissionLine(admission.fee.label)] : []),
    ],
  });
  await db.update(s.enrolments).set({ orderId: order.id })
    .where(and(eq(s.enrolments.id, enrolment.id), eq(s.enrolments.status, 'pending_payment')));
  await recordAttendMode(db, enrolment.id, attend);

  return {
    enrolmentId: enrolment.id, orderId: order.id, orderNo: order.orderNo,
    totalPaise: Number(order.totalPaise), currency: order.currency,
    buyerName: order.buyerName ?? null, email: order.email ?? null, phone: order.phone ?? null,
    reused: false,
  };
}

export interface ActivationReport {
  considered: number;
  activated: number;
  failed: number;
  errors: string[];
}

/**
 * Activate every pending enrolment whose order carries a captured payment.
 * activateEnrolment() re-proves each one; a row that fails its proof is
 * reported, never forced. Safe to run any number of times.
 */
export async function activatePaidCourseEnrolments(
  db: DB,
  opts: { orderId?: number; limit?: number } = {},
): Promise<ActivationReport> {
  const ctx: AuditContext = {
    principal: legacyAdminPrincipal(),
    reason: 'A captured payment covers this course enrolment.',
    authority: 'MMAKF payments',
  } as AuditContext;
  const conds = [
    eq(s.enrolments.status, 'pending_payment'),
    isNotNull(s.enrolments.orderId),
    isNotNull(s.orders.paidAt),
  ];
  if (opts.orderId != null) conds.push(eq(s.enrolments.orderId, opts.orderId));
  const rows = await db.select({ id: s.enrolments.id })
    .from(s.enrolments)
    .innerJoin(s.orders, eq(s.enrolments.orderId, s.orders.id))
    .where(and(...conds))
    .limit(opts.limit ?? 100);

  const report: ActivationReport = { considered: rows.length, activated: 0, failed: 0, errors: [] };
  for (const r of rows) {
    try {
      await activateEnrolment(db, ctx, r.id);
      report.activated++;
    } catch (err: any) {
      report.failed++;
      report.errors.push(`#${r.id}: ${String(err?.message ?? err).slice(0, 200)}`);
    }
  }
  return report;
}

/**
 * A PAID order of this person carrying `feeCode` on a fee-list line (a course
 * paid on /fees before its page existed) that no enrolment has used yet.
 */
async function prepaidOrderFor(db: DB, personId: number, feeCode: string): Promise<number | null> {
  const rows = await db.select({ orderId: s.orders.id }).from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(
      eq(s.orders.personId, personId),
      eq(s.orderLines.feeCode, feeCode),
      eq(s.orderLines.refType, 'fee_list'),
      isNotNull(s.orders.paidAt),
    ))
    .orderBy(desc(s.orders.paidAt)).limit(5);
  for (const r of rows) {
    const used = (await db.select({ id: s.enrolments.id }).from(s.enrolments).where(eq(s.enrolments.orderId, r.orderId)).limit(1))[0];
    if (!used) return r.orderId;
  }
  return null;
}

export interface PrepaidReport { considered: number; enrolled: number; failed: number; errors: string[] }

/**
 * Enrol everybody who paid a programme on /fees in advance, once a published
 * course charges that programme's fee. Run by the five-minute cron, so a
 * learner who paid before the office opened the course is enrolled within
 * minutes of it opening, without paying again. Safe to run any number of
 * times: a payment is used by one enrolment only.
 */
export async function enrolPrepaidLearners(db: DB, opts: { limit?: number } = {}): Promise<PrepaidReport> {
  const ctx: AuditContext = {
    principal: legacyAdminPrincipal(),
    reason: 'A programme paid in advance on the fee list; the course it pays for is now open.',
    authority: 'MMAKF payments',
  } as AuditContext;
  const report: PrepaidReport = { considered: 0, enrolled: 0, failed: 0, errors: [] };
  const courses = await db.select({ id: s.courses.id, feeCode: s.courses.feeCode }).from(s.courses)
    .where(and(eq(s.courses.status, 'published'), isNotNull(s.courses.feeCode)));
  for (const course of courses) {
    const paid = await db.select({ orderId: s.orders.id, personId: s.orders.personId }).from(s.orderLines)
      .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
      .where(and(eq(s.orderLines.feeCode, course.feeCode), eq(s.orderLines.refType, 'fee_list'), isNotNull(s.orders.paidAt), isNotNull(s.orders.personId)))
      .limit(opts.limit ?? 200);
    for (const p of paid) {
      const used = (await db.select({ id: s.enrolments.id }).from(s.enrolments).where(eq(s.enrolments.orderId, p.orderId)).limit(1))[0];
      if (used) continue;
      const already = (await db.select({ id: s.enrolments.id, status: s.enrolments.status }).from(s.enrolments)
        .where(and(eq(s.enrolments.courseId, course.id), eq(s.enrolments.personId, p.personId))).limit(1))[0];
      if (already && already.status !== 'pending_payment') continue;
      report.considered++;
      try {
        const enrolment = already ?? await enrol(db, ctx, { courseId: course.id, personId: p.personId });
        await db.update(s.enrolments).set({ orderId: p.orderId })
          .where(and(eq(s.enrolments.id, enrolment.id), eq(s.enrolments.status, 'pending_payment')));
        await activateEnrolment(db, ctx, enrolment.id);
        report.enrolled++;
      } catch (err: any) {
        report.failed++;
        report.errors.push(`order ${p.orderId}: ${String(err?.message ?? err).slice(0, 200)}`);
      }
    }
  }
  return report;
}

/** The webhook's entry point: never throws into the payment path. */
export async function activatePaidCourseEnrolmentsSafely(db: DB, orderId: number): Promise<void> {
  try {
    const r = await activatePaidCourseEnrolments(db, { orderId });
    if (r.considered) log.info('course_payments.activated', { orderId, ...r });
  } catch (err: any) {
    log.warn('course_payments.activation_failed', { orderId, error: String(err?.message ?? err).slice(0, 300) });
  }
}
