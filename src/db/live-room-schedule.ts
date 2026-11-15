// Opening and closing live classes that have a room of their own — a Zoom or
// Google Meet link, or an instructor's YouTube channel (src/lib/live-rooms.ts).
// Run by the 5-minute notify cron:
//
//   OPEN  a published class still "upcoming" whose start is within ten minutes
//         (and whose time is not already over) becomes "live": /live shows it
//         with its player or join button, attendance can be recorded, and its
//         learners are told it has started (LIVE_STARTED, the notice that was
//         in the catalogue with nothing ever publishing it).
//   CLOSE a live class with no YouTube broadcast of the federation's own (those
//         are closed by the YouTube sync) ends when its time is over.
//
// Nothing happens to a class with neither a meeting link nor a channel: it
// waits for the YouTube sync to find its broadcast, as before.

import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import * as s from './schema';
import { publish } from '@/lib/domain-events';
import { DEFAULT_DURATION_MINUTES, OPEN_EARLY_MINUTES } from '@/lib/live-rooms';

type DB = any;

export async function openAndCloseLiveRooms(db: DB, now: Date = new Date()): Promise<{ opened: number; closed: number }> {
  const soon = new Date(now.getTime() + OPEN_EARLY_MINUTES * 60_000);
  const candidates = await db.select().from(s.liveClasses).where(and(
    eq(s.liveClasses.published, true), eq(s.liveClasses.status, 'upcoming'),
    isNotNull(s.liveClasses.scheduledStartAt), lte(s.liveClasses.scheduledStartAt, soon),
    or(isNotNull(s.liveClasses.joinUrl), isNotNull(s.liveClasses.youtubeChannelId)),
  )).limit(50);
  let opened = 0;
  for (const c of candidates) {
    const end = new Date(c.scheduledStartAt).getTime() + (c.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000;
    if (end <= now.getTime()) continue;   // its time is over: never opened late
    const done = await db.update(s.liveClasses).set({ status: 'live', startedAt: now })
      .where(and(eq(s.liveClasses.id, c.id), eq(s.liveClasses.status, 'upcoming'))).returning({ id: s.liveClasses.id });
    if (!done.length) continue;
    opened++;
    if (c.courseId != null) {
      await publish(db, {
        eventType: 'LIVE_STARTED', entityType: 'live_class', entityId: c.id,
        payload: { courseId: c.courseId, liveClassId: c.id, title: c.title, platform: c.platform },
        correlationId: `live-started:${c.id}`,
      }).catch(() => null);
    }
  }
  const live = await db.select().from(s.liveClasses).where(and(
    eq(s.liveClasses.status, 'live'), isNull(s.liveClasses.broadcastId),
    or(isNotNull(s.liveClasses.joinUrl), isNotNull(s.liveClasses.youtubeChannelId)),
  )).limit(100);
  let closed = 0;
  for (const c of live) {
    const start = c.scheduledStartAt ? new Date(c.scheduledStartAt).getTime() : new Date(c.startedAt ?? now).getTime();
    const end = start + (c.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000;
    if (end > now.getTime()) continue;
    const done = await db.update(s.liveClasses).set({ status: 'ended', endedAt: now })
      .where(and(eq(s.liveClasses.id, c.id), eq(s.liveClasses.status, 'live'))).returning({ id: s.liveClasses.id });
    if (done.length) closed++;
  }
  return { opened, closed };
}

