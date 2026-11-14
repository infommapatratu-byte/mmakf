// The reminders of src/db/engagement-reminders.ts, against every migration:
// each is published once, reaches exactly the people it is for, carries what
// to bring, and is routine under the communication policy (no email).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as sch from '../src/db/scheduling.schema';
import { __setTestClient } from '../src/db';
import { notifyForEvent, NOTIFIABLE } from '../src/lib/notifications';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { commsRule } from '../src/lib/comms-policy';
import { runEngagementReminders, courseNudges } from '../src/db/engagement-reminders';

process.env.DATABASE_URL = 'postgresql://engagement-reminders-test/pglite';
let db: any;
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let n = 0;
const person = async (name: string) => (await db.insert(s.persons).values({ federationId: `MMAKF-MEM-2026-9${String(++n).padStart(5, '0')}`, fullName: name }).returning())[0];

/** Run the feed by hand for the reminder events: what the cron does next. */
async function deliver(type: string) {
  for (const ev of await db.select().from(s.domainEvents).where(eq(s.domainEvents.eventType, type))) await notifyForEvent(db, ctx, ev);
}
const notesFor = (personId: number, title: string) => db.select().from(s.notifications)
  .where(and(eq(s.notifications.personId, personId), eq(s.notifications.title, title)));

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
}, 120_000);

describe('the reminders', () => {
  it('are routine notices: in the app and on WhatsApp, never email by default', () => {
    for (const key of ['LIVE_CLASS_SOON', 'CLASS_SESSION_REMINDER', 'EVENT_ENTRY_SOON', 'COURSE_NUDGE']) {
      expect(commsRule(key)).toMatchObject({ cls: 'routine', whatsapp: true, email: false });
      expect((NOTIFIABLE as any)[key].essential).toBe(false);   // a member may switch each off
    }
  });

  it('a live class within the hour reminds the learners on its course, once', async () => {
    const now = new Date();
    const [course] = await db.insert(s.courses).values({ slug: 'kata-basics', title: 'Kata Basics', status: 'published' }).returning();
    const learner = await person('Meera Rao');
    const outsider = await person('Not Enrolled');
    await db.insert(s.enrolments).values({ courseId: course.id, personId: learner.id, status: 'active' });
    await db.insert(s.liveClasses).values({ code: 'MMAKF-LIVE-T-1', title: 'Heian Shodan, live', courseId: course.id, status: 'upcoming', published: true, scheduledStartAt: new Date(now.getTime() + 30 * 60_000) });
    // Later than the hour, unpublished, or on no course: not yet, or never.
    await db.insert(s.liveClasses).values({ code: 'MMAKF-LIVE-T-2', title: 'Tomorrow', courseId: course.id, status: 'upcoming', published: true, scheduledStartAt: new Date(now.getTime() + 5 * HOUR) });
    await db.insert(s.liveClasses).values({ code: 'MMAKF-LIVE-T-3', title: 'Draft', courseId: course.id, status: 'upcoming', published: false, scheduledStartAt: new Date(now.getTime() + 20 * 60_000) });

    expect((await runEngagementReminders(db, now)).liveClasses).toBe(1);
    expect((await runEngagementReminders(db, now)).liveClasses).toBe(0);   // once
    await deliver('LIVE_CLASS_SOON');
    const [note] = await notesFor(learner.id, 'Your live class starts soon');
    expect(note.body).toContain('Heian Shodan, live starts at');
    expect(note.linkUrl).toBe('/live');
    expect(await notesFor(outsider.id, 'Your live class starts soon')).toHaveLength(0);
  });

  it('a booked class within a day reminds the places still held, with what to bring', async () => {
    const now = new Date();
    // Online, so the fixture needs no venue (a class at a dojo must name one).
    const [klass] = await db.insert(sch.dojoClasses).values({ code: 'MMAKF-CLS-T-1', slug: 'kumite-evening', name: 'Kumite evening', ownerScope: 'national', mode: 'online' }).returning();
    const at = new Date(now.getTime() + 20 * HOUR);
    const [session] = await db.insert(sch.classSessions).values({
      ref: 'MMAKF-SES-T-1', classId: klass.id, mode: 'online', startsAt: at, endsAt: new Date(at.getTime() + HOUR),
      localDate: '2026-11-16', localStart: '18:00', localEnd: '19:00', timezone: 'Asia/Kolkata', status: 'scheduled',
    }).returning();
    const booked = await person('Arjun Singh');
    const cancelled = await person('Cancelled Place');
    const booking = (p: any, status: string, ref: string) => ({ ref, kind: 'class', status, personId: p.id, classSessionId: session.id, startsAt: at, endsAt: new Date(at.getTime() + HOUR) });
    await db.insert(s.bookings).values([booking(booked, 'confirmed', 'MMAKF-BKG-T-1'), booking(cancelled, 'cancelled', 'MMAKF-BKG-T-2')]);

    expect((await runEngagementReminders(db, now)).classSessions).toBe(1);
    expect((await runEngagementReminders(db, now)).classSessions).toBe(0);
    await deliver('CLASS_SESSION_REMINDER');
    const [note] = await notesFor(booked.id, 'Your class is coming up');
    expect(note.body).toContain('Kumite evening is on');
    // Kumite: the protection the WKF rules make compulsory.
    expect(note.body).toMatch(/What to bring: .*gum shield/);
    expect(note.linkUrl).toBe('/my/schedule');
    expect(await notesFor(cancelled.id, 'Your class is coming up')).toHaveLength(0);
  });

  it('an entered competition within three days reminds every standing entrant, team members too', async () => {
    const now = new Date();
    const inTwoDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now.getTime() + 2 * DAY));
    const [event] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-T-1', title: 'Jharkhand State Championship', kind: 'state_championship', status: 'registration_closed', startsOn: inTwoDays, venue: 'Ranchi' }).returning();
    const [cat] = await db.insert(s.eventCategories).values({ eventId: event.id, code: 'SEN-M-KUM-75', label: 'Senior Male Kumite -75kg', discipline: 'kumite' }).returning();
    const [teamCat] = await db.insert(s.eventCategories).values({ eventId: event.id, code: 'SEN-M-TKA', label: 'Senior Male Team Kata', discipline: 'team_kata' }).returning();
    const athlete = await person('Ravi Kumar');
    const withdrawn = await person('Withdrawn Entry');
    const teammate = await person('Team Member');
    await db.insert(s.eventEntries).values([
      { entryNo: 'MMAKF-ENT-T-1', eventId: event.id, categoryId: cat.id, personId: athlete.id, status: 'confirmed' },
      { entryNo: 'MMAKF-ENT-T-2', eventId: event.id, categoryId: cat.id, personId: withdrawn.id, status: 'withdrawn' },
    ]);
    const [team] = await db.insert(s.eventEntries).values({ entryNo: 'MMAKF-ENT-T-3', eventId: event.id, categoryId: teamCat.id, status: 'confirmed' }).returning();
    await db.insert(s.entryMembers).values({ entryId: team.id, personId: teammate.id, role: 'competitor' });

    expect((await runEngagementReminders(db, now)).eventEntries).toBe(1);
    expect((await runEngagementReminders(db, now)).eventEntries).toBe(0);
    await deliver('EVENT_ENTRY_SOON');
    const [note] = await notesFor(athlete.id, 'An event you entered is coming up');
    expect(note.body).toContain('Jharkhand State Championship is on');
    expect(note.body).toContain('at Ranchi');
    expect(note.body).toMatch(/What to bring: A white karategi/);
    expect(note.linkUrl).toBe('/competitions');
    expect(await notesFor(teammate.id, 'An event you entered is coming up')).toHaveLength(1);
    expect(await notesFor(withdrawn.id, 'An event you entered is coming up')).toHaveLength(0);
  });

  it('a course left for a week is picked up where it stopped, at most once in three weeks', async () => {
    const now = new Date();
    const [course] = await db.insert(s.courses).values({ slug: 'referee-foundations', title: 'Referee Foundations', status: 'published' }).returning();
    const [m1] = await db.insert(s.courseModules).values({ courseId: course.id, title: 'Rules', displayOrder: 1 }).returning();
    const [l1] = await db.insert(s.lessons).values({ moduleId: m1.id, courseId: course.id, title: 'The scoring area', kind: 'reading', displayOrder: 1 }).returning();
    await db.insert(s.lessons).values({ moduleId: m1.id, courseId: course.id, title: 'Penalties', kind: 'reading', displayOrder: 2 });
    const away = await person('Away Learner');
    const active = await person('Active Learner');
    const gone = await person('Long Gone');
    const [e1] = await db.insert(s.enrolments).values({ courseId: course.id, personId: away.id, status: 'active', enrolledAt: new Date(now.getTime() - 20 * DAY), progressPercent: 50 }).returning();
    await db.insert(s.lessonProgress).values({ enrolmentId: e1.id, lessonId: l1.id, status: 'completed', lastAccessedAt: new Date(now.getTime() - 10 * DAY) });
    const [e2] = await db.insert(s.enrolments).values({ courseId: course.id, personId: active.id, status: 'active', enrolledAt: new Date(now.getTime() - 20 * DAY) }).returning();
    await db.insert(s.lessonProgress).values({ enrolmentId: e2.id, lessonId: l1.id, status: 'in_progress', lastAccessedAt: new Date(now.getTime() - 2 * DAY) });
    await db.insert(s.enrolments).values({ courseId: course.id, personId: gone.id, status: 'active', enrolledAt: new Date(now.getTime() - 120 * DAY) });

    expect(await courseNudges(db, now)).toBe(1);   // only the learner away for a week
    await deliver('COURSE_NUDGE');
    const [note] = await notesFor(away.id, 'Pick up your course where you left off');
    expect(note.body).toBe('Continue Referee Foundations: next up, Penalties.');
    expect(note.linkUrl).toBe(`/my/courses#course-${course.id}`);
    expect(await notesFor(active.id, 'Pick up your course where you left off')).toHaveLength(0);
    expect(await notesFor(gone.id, 'Pick up your course where you left off')).toHaveLength(0);
    // Still away: not again within three weeks; after them, once more.
    const nudgesOf = async (enrolmentId: number) => (await db.select().from(s.domainEvents)
      .where(and(eq(s.domainEvents.eventType, 'COURSE_NUDGE'), eq(s.domainEvents.entityId, String(enrolmentId))))).length;
    await courseNudges(db, new Date(now.getTime() + 7 * DAY));
    expect(await nudgesOf(e1.id)).toBe(1);
    await courseNudges(db, new Date(now.getTime() + 22 * DAY));
    expect(await nudgesOf(e1.id)).toBe(2);
    // Never by email: only the in-app notice exists.
    expect((await db.select().from(s.notifications).where(and(eq(s.notifications.personId, away.id), eq(s.notifications.channel, 'email'))))).toHaveLength(0);
  });

  it('the notify cron publishes them before the feed delivers', () => {
    const cron = readFileSync('src/pages/api/cron/notify.ts', 'utf8');
    expect(cron).toContain("runEngagementReminders(db())");
    expect(cron.indexOf("'reminders'")).toBeLessThan(cron.indexOf("'feed'"));
  });
});
