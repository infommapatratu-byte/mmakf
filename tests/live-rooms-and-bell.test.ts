// Live classes on Zoom, Google Meet or an instructor's YouTube channel, and the
// notification bell in the operations bar, against every migration.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { scheduleLiveClass } from '../src/db/academy';
import { openAndCloseLiveRooms } from '../src/db/live-room-schedule';
import { liveNow } from '../src/lib/youtube';
import { parseRoom, embedFor, roomOpen, LiveRoomError } from '../src/lib/live-rooms';
import { notifyForEvent } from '../src/lib/notifications';
import { bellFor, bellMarkRead } from '../src/db/notification-bell';

process.env.DATABASE_URL = 'postgresql://live-rooms-test/pglite';
let db: any;
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const MIN = 60_000;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
}, 120_000);

describe('where a live class happens', () => {
  it('checks meeting links against their platform, and reads a YouTube channel', () => {
    expect(parseRoom({ platform: 'zoom', joinUrl: 'https://us06web.zoom.us/j/123456789?pwd=abc' })).toMatchObject({ platform: 'zoom', joinUrl: 'https://us06web.zoom.us/j/123456789?pwd=abc' });
    expect(parseRoom({ platform: 'meet', joinUrl: 'https://meet.google.com/abc-defg-hij' }).joinUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(() => parseRoom({ platform: 'zoom', joinUrl: 'https://zoom.example.com/j/1' })).toThrow(LiveRoomError);
    expect(() => parseRoom({ platform: 'meet', joinUrl: 'http://meet.google.com/abc' })).toThrow(/https/);
    expect(() => parseRoom({ platform: 'zoom' })).toThrow(/needs its meeting link/);
    const ch = 'UCGb5ET3JdoCUdNNCqekYJ1g';
    expect(parseRoom({ platform: 'youtube', youtubeChannel: `https://www.youtube.com/channel/${ch}` }).youtubeChannelId).toBe(ch);
    expect(() => parseRoom({ platform: 'youtube', youtubeChannel: '@SomeHandle' })).toThrow(/Channel ID/);
    expect(embedFor({ youtubeChannelId: ch })).toBe(`https://www.youtube.com/embed/live_stream?channel=${ch}&autoplay=1`);
    expect(embedFor({ videoId: 'abc123', youtubeChannelId: ch })).toContain('youtube-nocookie.com/embed/abc123');
    const start = new Date('2026-11-20T12:00:00Z');
    expect(roomOpen({ scheduledStartAt: start }, new Date(start.getTime() - 11 * MIN))).toBe(false);
    expect(roomOpen({ scheduledStartAt: start }, new Date(start.getTime() - 9 * MIN))).toBe(true);
    expect(roomOpen({ scheduledStartAt: start, durationMinutes: 60 }, new Date(start.getTime() + 61 * MIN))).toBe(false);
  });

  it('a Zoom class opens at its start, tells its learners, plays on /live, and closes when its time is over', async () => {
    const now = new Date();
    const [course] = await db.insert(s.courses).values({ slug: 'kumite-live', title: 'Kumite Live', status: 'published' }).returning();
    const [learner] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-880001', fullName: 'Live Learner' }).returning();
    await db.insert(s.enrolments).values({ courseId: course.id, personId: learner.id, status: 'active' });
    const room = parseRoom({ platform: 'zoom', joinUrl: 'https://us06web.zoom.us/j/987654321', durationMinutes: 60 });
    const cls = await scheduleLiveClass(db, ctx, { title: 'Kumite drills', courseId: course.id, visibility: 'course', published: true, scheduledStartAt: new Date(now.getTime() + 5 * MIN), ...room });
    // A class whose time is already over is never opened late.
    await scheduleLiveClass(db, ctx, { title: 'Yesterday', published: true, scheduledStartAt: new Date(now.getTime() - 26 * 60 * MIN), ...room });

    expect(await openAndCloseLiveRooms(db, now)).toEqual({ opened: 1, closed: 0 });
    const [row] = await db.select().from(s.liveClasses).where(eq(s.liveClasses.id, cls.id));
    expect(row.status).toBe('live');
    // On /live, with its meeting link.
    const live = await liveNow(db);
    expect(live.find((l: any) => l.code === cls.code)).toMatchObject({ platform: 'zoom', joinUrl: 'https://us06web.zoom.us/j/987654321' });
    // Its learners are told it has started (LIVE_STARTED, published at last).
    const [ev] = await db.select().from(s.domainEvents).where(eq(s.domainEvents.eventType, 'LIVE_STARTED'));
    expect(ev.payload).toMatchObject({ courseId: course.id });
    await notifyForEvent(db, ctx, ev);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.personId, learner.id));
    expect(notes.map((n: any) => n.title)).toContain('A live class has started');
    // Once its hour is over, it closes.
    expect(await openAndCloseLiveRooms(db, new Date(now.getTime() + 70 * MIN))).toEqual({ opened: 0, closed: 1 });
    const [after] = await db.select().from(s.liveClasses).where(eq(s.liveClasses.id, cls.id));
    expect(after.status).toBe('ended');
  });

  it('the office form and the live page carry the room', () => {
    const form = readFileSync('src/pages/admin/live-classes.astro', 'utf8');
    for (const name of ['platform', 'joinUrl', 'youtubeChannel', 'durationMinutes']) expect(form).toContain(`name="${name}"`);
    const page = readFileSync('src/pages/live.astro', 'utf8');
    expect(page).toContain('join-room');
    expect(page).toContain('data-embed={c.embed}');
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain('openAndCloseLiveRooms(db())');
  });
});

describe('the notification bell', () => {
  it("shows only the account's own notices, those to its member record and those to the account itself", async () => {
    const [p] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-880002', fullName: 'Office Person' }).returning();
    const [other] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-880003', fullName: 'Someone Else' }).returning();
    const [u] = await db.insert(s.users).values({ email: 'bell@example.com', passwordHash: 'x', personId: p.id }).returning();
    const [staff] = await db.insert(s.users).values({ email: 'staff-only@example.com', passwordHash: 'x' }).returning();
    const note = (o: any) => ({ channel: 'in_app', body: 'b', status: 'queued', ...o });
    const [n1] = await db.insert(s.notifications).values(note({ personId: p.id, title: 'For the member record', linkUrl: '/my' })).returning();
    const [n2] = await db.insert(s.notifications).values(note({ userId: u.id, title: 'For the account', linkUrl: 'https://evil.example/' })).returning();
    const [n3] = await db.insert(s.notifications).values(note({ personId: other.id, userId: u.id, title: 'Somebody else’s' })).returning();
    await db.insert(s.notifications).values(note({ personId: p.id, channel: 'email', title: 'The email copy' }));
    await db.insert(s.notifications).values(note({ userId: staff.id, title: 'For a staff account with no member record' }));

    const bell = await bellFor(db, u.id);
    expect(bell.items.map((i) => i.title).sort()).toEqual(['For the account', 'For the member record']);
    expect(bell.unread).toBe(2);
    // Only a link on this site is offered.
    expect(bell.items.find((i) => i.id === n2.id)!.href).toBeNull();
    expect(bell.items.find((i) => i.id === n1.id)!.href).toBe('/my');
    // Marking read reaches only their own rows.
    expect(await bellMarkRead(db, u.id, [n3.id])).toBe(0);
    expect(await bellMarkRead(db, u.id, [n1.id])).toBe(1);
    expect((await bellFor(db, u.id)).unread).toBe(1);
    expect(await bellMarkRead(db, u.id, 'all')).toBe(1);
    expect((await bellFor(db, u.id)).unread).toBe(0);
    // An account with no member record still has a bell.
    expect((await bellFor(db, staff.id)).items.map((i) => i.title)).toEqual(['For a staff account with no member record']);
  });

  it('is in the operations bar for a personal account, with pop-ups, browser notifications and their controls', () => {
    const bar = readFileSync('src/components/OperationsBar.astro', 'utf8');
    expect(bar).toContain('<NotificationBell />');
    const bell = readFileSync('src/components/NotificationBell.astro', 'utf8');
    for (const marker of ['data-bell-popups', 'data-push-on', 'data-push-all', '/api/my/bell', 'aria-live="polite"', 'prefers-reduced-motion']) expect(bell).toContain(marker);
  });
});
