// Reminders that keep members on track: the routine notices of the
// communication policy (src/lib/comms-policy.ts), in the app and on WhatsApp,
// never by email unless the member asked for routine email.
//
//   LIVE_CLASS_SOON         a live class on a course starts within the hour —
//                           every learner enrolled on the course;
//   CLASS_SESSION_REMINDER  a class someone holds a place on starts within a
//                           day — with what to bring;
//   EVENT_ENTRY_SOON        a competition, camp, grading or course someone has
//                           entered starts within three days — with what to
//                           bring (src/lib/class-essentials.ts);
//   COURSE_NUDGE            an active course left unopened for a week: where to
//                           pick it up ("continue where you left off"), at most
//                           once every three weeks per course, and not after
//                           two months away.
//
// Each is a domain event, published once (a correlation id per occurrence),
// and the ordinary feed turns it into notifications (src/lib/notifications.ts),
// so preferences, push, the WhatsApp automations and the policy all apply as
// they do to every other notice. Nothing here sends anything itself. Run by the
// 5-minute notify cron (src/pages/api/cron/notify.ts), before the feed.

import { and, eq, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import * as s from './schema';
// Imported directly, like every module that uses it: schema.ts does not re-export it.
import * as sch from './scheduling.schema';
import { publish } from '@/lib/domain-events';
import { bringText, contextFor } from '@/lib/class-essentials';

type DB = any;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A course left this long is nudged… */
export const NUDGE_AFTER_DAYS = 7;
/** …no more often than this… */
export const NUDGE_EVERY_DAYS = 21;
/** …and not once the learner has been away this long. */
export const NUDGE_UNTIL_DAYS = 60;

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);
const when = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(d);
const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export interface ReminderReport { liveClasses: number; classSessions: number; eventEntries: number; courseNudges: number }

export async function runEngagementReminders(db: DB, now: Date = new Date()): Promise<ReminderReport> {
  return {
    liveClasses: await liveClassesSoon(db, now),
    classSessions: await classSessionsSoon(db, now),
    eventEntries: await eventEntriesSoon(db, now),
    courseNudges: await courseNudges(db, now),
  };
}

/** Published live classes on a course, starting within the next hour. */
export async function liveClassesSoon(db: DB, now: Date = new Date()): Promise<number> {
  const rows = await db.select({ id: s.liveClasses.id, title: s.liveClasses.title, courseId: s.liveClasses.courseId, at: s.liveClasses.scheduledStartAt })
    .from(s.liveClasses)
    .where(and(
      eq(s.liveClasses.published, true), eq(s.liveClasses.status, 'upcoming'), isNotNull(s.liveClasses.courseId),
      gt(s.liveClasses.scheduledStartAt, now), lte(s.liveClasses.scheduledStartAt, new Date(now.getTime() + HOUR)),
    ))
    .limit(100);
  let n = 0;
  for (const r of rows) {
    const at = new Date(r.at);
    const res = await publish(db, {
      eventType: 'LIVE_CLASS_SOON', entityType: 'live_class', entityId: r.id,
      payload: { courseId: r.courseId, liveClassId: r.id, title: r.title, startsAt: at.toISOString(), when: when(at) },
      correlationId: `live-soon:${r.id}:${at.toISOString()}`,
    });
    if (!res.duplicate) n++;
  }
  return n;
}

/** Classes starting in two to twenty-four hours that somebody still holds a place on. */
export async function classSessionsSoon(db: DB, now: Date = new Date()): Promise<number> {
  const rows = await db.select({ id: sch.classSessions.id, at: sch.classSessions.startsAt, name: sch.dojoClasses.name })
    .from(sch.classSessions)
    .innerJoin(sch.dojoClasses, eq(sch.dojoClasses.id, sch.classSessions.classId))
    .where(and(
      eq(sch.classSessions.status, 'scheduled'),
      gt(sch.classSessions.startsAt, new Date(now.getTime() + 2 * HOUR)),
      lte(sch.classSessions.startsAt, new Date(now.getTime() + DAY)),
      sql`exists (select 1 from bookings b where b.class_session_id = ${sch.classSessions.id} and b.status in ('requested', 'proposed', 'confirmed', 'rescheduled'))`,
    ))
    .limit(300);
  let n = 0;
  for (const r of rows) {
    const at = new Date(r.at);
    const res = await publish(db, {
      eventType: 'CLASS_SESSION_REMINDER', entityType: 'class_session', entityId: r.id,
      payload: { sessionId: r.id, className: r.name, startsAt: at.toISOString(), when: when(at), bring: bringText(contextFor({ title: r.name })) },
      correlationId: `class-soon:${r.id}:${at.toISOString()}`,
    });
    if (!res.duplicate) n++;
  }
  return n;
}

/** Competitions, camps, gradings and courses starting in the next three days (India dates). */
export async function eventEntriesSoon(db: DB, now: Date = new Date()): Promise<number> {
  const today = istDay(now);
  const until = istDay(new Date(now.getTime() + 3 * DAY));
  const rows = await db.select({ id: s.competitionEvents.id, title: s.competitionEvents.title, kind: s.competitionEvents.kind, startsOn: s.competitionEvents.startsOn, venue: s.competitionEvents.venue })
    .from(s.competitionEvents)
    .where(and(
      inArray(s.competitionEvents.status, ['published', 'registration_open', 'registration_closed', 'check_in']),
      gt(s.competitionEvents.startsOn, today), lte(s.competitionEvents.startsOn, until),
    ))
    .limit(50);
  let n = 0;
  for (const r of rows) {
    const startsOn = String(r.startsOn);
    const res = await publish(db, {
      eventType: 'EVENT_ENTRY_SOON', entityType: 'competition_event', entityId: r.id,
      payload: {
        eventId: r.id, title: r.title, kind: r.kind, startsOn: dayText(startsOn), venue: r.venue ?? null,
        bring: bringText(contextFor({ title: r.title, kind: r.kind })),
      },
      correlationId: `event-soon:${r.id}:${startsOn}`,
    });
    if (!res.duplicate) n++;
  }
  return n;
}

/**
 * Active enrolments on a published course, not finished, whose learner last
 * opened it (or enrolled) between a week and two months ago, and who has not
 * been nudged about it in three weeks.
 */
export async function courseNudges(db: DB, now: Date = new Date(), limit = 200): Promise<number> {
  const after = new Date(now.getTime() - NUDGE_AFTER_DAYS * DAY).toISOString();
  const until = new Date(now.getTime() - NUDGE_UNTIL_DAYS * DAY).toISOString();
  const recent = new Date(now.getTime() - NUDGE_EVERY_DAYS * DAY).toISOString();
  const rows = rowsOf(await db.execute(sql`
    select e.id as "enrolmentId", e.person_id as "personId", e.course_id as "courseId", c.title as "courseTitle"
    from enrolments e
    join courses c on c.id = e.course_id and c.status = 'published'
    left join lesson_progress lp on lp.enrolment_id = e.id
    where e.status = 'active' and e.progress_percent < 100
      and (e.expires_at is null or e.expires_at > ${now.toISOString()}::timestamptz)
      and not exists (
        select 1 from domain_events d
        where d.event_type = 'COURSE_NUDGE' and d.entity_type = 'enrolment' and d.entity_id = e.id::text
          and d.occurred_at > ${recent}::timestamptz)
    group by e.id, c.title
    having greatest(e.enrolled_at, coalesce(max(lp.last_accessed_at), e.enrolled_at)) < ${after}::timestamptz
       and greatest(e.enrolled_at, coalesce(max(lp.last_accessed_at), e.enrolled_at)) > ${until}::timestamptz
    order by e.id
    limit ${limit}`));
  let n = 0;
  for (const r of rows) {
    const [next] = rowsOf(await db.execute(sql`
      select l.title from lessons l join course_modules m on m.id = l.module_id
      where l.course_id = ${r.courseId}
        and not exists (select 1 from lesson_progress lp where lp.enrolment_id = ${r.enrolmentId} and lp.lesson_id = l.id and lp.status = 'completed')
      order by m.display_order, l.display_order, l.id
      limit 1`));
    const res = await publish(db, {
      eventType: 'COURSE_NUDGE', entityType: 'enrolment', entityId: r.enrolmentId,
      payload: { personId: Number(r.personId), courseId: Number(r.courseId), enrolmentId: Number(r.enrolmentId), courseTitle: r.courseTitle, nextLesson: next?.title ?? null },
      correlationId: `course-nudge:${r.enrolmentId}:${istDay(now)}`,
    });
    if (!res.duplicate) n++;
  }
  return n;
}
