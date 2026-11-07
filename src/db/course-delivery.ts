// How a course is delivered — online, in person, or both — and which way each
// learner chose to attend.
//
// THE MODEL.
//   online     modules and lessons in /my/courses; fee = courses.fee_code.
//   in_person  classes at a venue on a schedule; fee = courses.fee_code.
//   hybrid     both. The learner picks one when enrolling:
//                online    → courses.fee_code
//                in person → course_delivery.in_person_fee_code
//
// Every fee is still priced by the fee register at order time (createOrder),
// so a PROPOSED in-person fee is refused exactly like any other.
//
// READ DEFENSIVELY. course_delivery arrives in migration 0060. If the code is
// deployed before the migration runs, every read here falls back to "online",
// which is exactly how every course behaved before — nothing breaks.

import { eq, inArray, and, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCanAnywhere } from '@/lib/rbac';

type DB = any;

export const DELIVERY_MODES = ['online', 'in_person', 'hybrid'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
export type AttendMode = 'online' | 'in_person';

export const DELIVERY_LABEL: Record<DeliveryMode, string> = {
  online: 'Online',
  in_person: 'In person',
  hybrid: 'Online and in person',
};

export interface CourseDelivery {
  courseId: number;
  mode: DeliveryMode;
  venue: string | null;
  schedule: string | null;
  startsOn: string | null;
  seatLimit: number | null;
  inPersonFeeCode: string | null;
  /** False when the table is missing (migration 0060 not applied yet). */
  stored: boolean;
}

export class CourseDeliveryError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'CourseDeliveryError';
  }
}
export const isCourseDeliveryError = (e: unknown): e is CourseDeliveryError => e instanceof CourseDeliveryError;

const online = (courseId: number, stored = false): CourseDelivery => ({
  courseId, mode: 'online', venue: null, schedule: null, startsOn: null, seatLimit: null, inPersonFeeCode: null, stored,
});

function fromRow(r: any): CourseDelivery {
  const mode = (DELIVERY_MODES as readonly string[]).includes(r.mode) ? r.mode as DeliveryMode : 'online';
  return {
    courseId: r.courseId, mode,
    venue: r.venue ?? null, schedule: r.schedule ?? null,
    startsOn: r.startsOn == null ? null : String(r.startsOn).slice(0, 10),
    seatLimit: r.seatLimit ?? null, inPersonFeeCode: r.inPersonFeeCode ?? null, stored: true,
  };
}

/** Delivery for many courses at once; any course without a row is online. */
export async function deliveryMap(db: DB, courseIds: number[]): Promise<Map<number, CourseDelivery>> {
  const out = new Map<number, CourseDelivery>(courseIds.map((id) => [id, online(id)]));
  if (!courseIds.length) return out;
  try {
    const rows = await db.select().from(s.courseDelivery).where(inArray(s.courseDelivery.courseId, courseIds));
    for (const r of rows) out.set(r.courseId, fromRow(r));
  } catch {
    // Table not there yet (migration 0060): everything stays online.
  }
  return out;
}

export async function getDelivery(db: DB, courseId: number): Promise<CourseDelivery> {
  return (await deliveryMap(db, [courseId])).get(courseId)!;
}

/** Can this course be attended this way? */
export function offers(d: CourseDelivery, attend: AttendMode): boolean {
  return d.mode === 'hybrid' || d.mode === attend;
}

/** The fee code a learner attending this way pays, or null for free. */
export function feeCodeFor(course: { feeCode: string | null }, d: CourseDelivery, attend: AttendMode): string | null {
  // A hybrid course with no separate in-person fee charges the same fee both ways.
  if (attend === 'in_person' && d.mode === 'hybrid') return d.inPersonFeeCode ?? course.feeCode ?? null;
  return course.feeCode ?? null;
}

/** The default way to attend: online wherever online is offered. */
export function defaultAttend(d: CourseDelivery): AttendMode {
  return d.mode === 'in_person' ? 'in_person' : 'online';
}

export interface SetDeliveryInput {
  courseId: number;
  mode: string;
  venue?: string | null;
  schedule?: string | null;
  startsOn?: string | null;
  seatLimit?: number | null;
  inPersonFeeCode?: string | null;
}

/**
 * Set how a course is delivered. Venue and schedule are logistics and may be
 * corrected at any time; the mode itself changes only while the course is a
 * draft, because enrolled learners chose it.
 */
export async function setDelivery(db: DB, ctx: AuditContext, input: SetDeliveryInput): Promise<CourseDelivery> {
  assertCanAnywhere(ctx.principal, 'content:write');
  const mode = String(input.mode ?? '') as DeliveryMode;
  if (!(DELIVERY_MODES as readonly string[]).includes(mode)) {
    throw new CourseDeliveryError('bad_mode', 'Choose online, in person, or both.');
  }
  const course = (await db.select().from(s.courses).where(eq(s.courses.id, input.courseId)).limit(1))[0];
  if (!course) throw new CourseDeliveryError('no_course', 'No such course.');

  const clean = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const venue = clean(input.venue, 300);
  const schedule = clean(input.schedule, 300);
  const startsOn = clean(input.startsOn, 10);
  if (startsOn && !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw new CourseDeliveryError('bad_date', 'The start date is not a date.');
  const seatLimit = input.seatLimit == null || (input.seatLimit as any) === '' ? null : Number(input.seatLimit);
  if (seatLimit != null && (!Number.isInteger(seatLimit) || seatLimit < 1 || seatLimit > 10000)) {
    throw new CourseDeliveryError('bad_seats', 'Seats is a whole number of at least 1.');
  }
  const inPersonFeeCode = mode === 'hybrid' ? clean(input.inPersonFeeCode, 120) : null;

  if (mode !== 'online' && (!venue || !schedule)) {
    throw new CourseDeliveryError('in_person_needs_venue', 'In-person delivery needs a venue and a schedule, so learners know where and when to come.');
  }
  if (mode === 'hybrid' && inPersonFeeCode && !course.feeCode) {
    throw new CourseDeliveryError(
      'free_online_paid_in_person',
      'An in-person fee needs an online fee too. Make the in-person class its own course, or give the online part a fee.',
    );
  }

  let before: CourseDelivery;
  try {
    before = await getDelivery(db, input.courseId);
  } catch {
    before = online(input.courseId);
  }
  if (course.status === 'published' && before.mode !== mode) {
    throw new CourseDeliveryError('mode_locked', 'This course is published, so learners have already chosen how to attend. Withdraw it to change how it is delivered.');
  }

  const values = { mode, venue, schedule, startsOn, seatLimit, inPersonFeeCode, updatedAt: new Date() };
  try {
    await db.insert(s.courseDelivery).values({ courseId: input.courseId, ...values })
      .onConflictDoUpdate({ target: s.courseDelivery.courseId, set: values });
  } catch (err: any) {
    const text = `${err?.message ?? ''} ${err?.cause?.message ?? ''}`;
    if (/course_delivery/.test(text) && /does not exist/.test(text)) {
      throw new CourseDeliveryError('not_migrated', 'In-person delivery needs the latest database update (migration 0060). Ask the office to run it, then try again.');
    }
    throw err;
  }
  await writeAudit(db, ctx, {
    entityType: 'course', entityId: input.courseId, action: 'update',
    oldValue: { delivery: before.stored ? before : null },
    newValue: { delivery: values },
  });
  return getDelivery(db, input.courseId);
}

/** Record which way a learner attends. Best effort before migration 0060. */
export async function recordAttendMode(db: DB, enrolmentId: number, mode: AttendMode): Promise<void> {
  try {
    await db.insert(s.enrolmentDelivery).values({ enrolmentId, mode, chosenAt: new Date() })
      .onConflictDoUpdate({ target: s.enrolmentDelivery.enrolmentId, set: { mode, chosenAt: new Date() } });
  } catch {
    // Not migrated yet: the choice is still carried by the order's fee line.
  }
}

/** Each enrolment's chosen way of attending, where one was recorded. */
export async function attendModes(db: DB, enrolmentIds: number[]): Promise<Map<number, AttendMode>> {
  const out = new Map<number, AttendMode>();
  if (!enrolmentIds.length) return out;
  try {
    const rows = await db.select().from(s.enrolmentDelivery).where(inArray(s.enrolmentDelivery.enrolmentId, enrolmentIds));
    for (const r of rows) out.set(r.enrolmentId, r.mode === 'in_person' ? 'in_person' : 'online');
  } catch { /* not migrated */ }
  return out;
}

/** In-person seats taken: live enrolments (awaiting payment, active, completed) that chose in person. */
export async function inPersonSeatsTaken(db: DB, courseId: number): Promise<number> {
  try {
    const [row] = await db.select({ n: sql<number>`count(*)::int` })
      .from(s.enrolmentDelivery)
      .innerJoin(s.enrolments, eq(s.enrolmentDelivery.enrolmentId, s.enrolments.id))
      .where(and(eq(s.enrolments.courseId, courseId), eq(s.enrolmentDelivery.mode, 'in_person'), inArray(s.enrolments.status, ['pending_payment', 'active', 'completed'])));
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}
