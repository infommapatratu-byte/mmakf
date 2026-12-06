// Sign-in sessions and devices (security phase 2; drizzle/0139_user_sessions.sql).
//
// Each password sign-in starts a session row and the signed cookie carries its
// id (`s`). identify() refuses a cookie whose session was signed out, so one
// device can be signed out without the others. A row counts only while its
// epoch matches the account's session_epoch: every "sign out everywhere"
// (password change or reset, disabling, two-step set-up or reset) retires all
// rows without touching them. Cookies issued before this existed carry no
// session id and keep working until they expire (seven days at most).
//
// last_seen_at is refreshed at most every ten minutes, so a busy page view
// does not become a database write.
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import { pgTable, text, integer, timestamp } from 'drizzle-orm/pg-core';
import type { DB } from '@/db';
import * as s from '@/db/schema';

export const userSessions = pgTable('user_sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull(),
  epoch: integer('epoch').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedReason: text('revoked_reason'),
});

const TOUCH_MS = 10 * 60_000;
const LIFETIME_MS = 7 * 86_400_000;   // the cookie's own maximum age (src/lib/auth.ts)

/** A short, readable device description from the browser's user agent. Never the whole string. */
export function deviceLabel(ua: string | null | undefined): string {
  const u = String(ua ?? '');
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const os = /Android/.test(u) ? 'Android' : /iPhone|iPad|iOS/.test(u) ? 'iPhone or iPad' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'device';
  return `${browser} on ${os}`;
}

/** Start a session for a sign-in; returns its id, to be put in the cookie. */
export async function startSession(db: DB, input: { userId: number; epoch: number; ip?: string | null; userAgent?: string | null }): Promise<string> {
  const id = crypto.randomBytes(24).toString('base64url');
  await db.insert(userSessions).values({
    id, userId: input.userId, epoch: input.epoch,
    ip: input.ip ? String(input.ip).slice(0, 64) : null,
    userAgent: input.userAgent ? String(input.userAgent).slice(0, 300) : null,
  });
  return id;
}

/** Is this session still signed in for this account and epoch? Refreshes last_seen_at now and then. */
export async function sessionValid(db: DB, sid: string, userId: number, epoch: number, now = new Date()): Promise<boolean> {
  const [row] = await db.select().from(userSessions).where(eq(userSessions.id, sid)).limit(1);
  if (!row || row.userId !== userId || row.epoch !== epoch || row.revokedAt) return false;
  if (now.getTime() - new Date(row.lastSeenAt).getTime() > TOUCH_MS) {
    try { await db.update(userSessions).set({ lastSeenAt: now }).where(eq(userSessions.id, sid)); } catch { /* best effort */ }
  }
  return true;
}

export interface SessionView { id: string; device: string; ip: string | null; createdAt: string; lastSeenAt: string; current: boolean }

/** An account's signed-in sessions, newest first. */
export async function listSessions(db: DB, userId: number, currentSid: string | null = null, now = new Date()): Promise<SessionView[]> {
  const [u] = await db.select({ epoch: s.users.sessionEpoch }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u) return [];
  const rows = await db.select().from(userSessions)
    .where(and(eq(userSessions.userId, userId), eq(userSessions.epoch, u.epoch ?? 0), isNull(userSessions.revokedAt), gte(userSessions.createdAt, new Date(now.getTime() - LIFETIME_MS))))
    .orderBy(desc(userSessions.lastSeenAt));
  return rows.map((r: any) => ({
    id: r.id, device: deviceLabel(r.userAgent), ip: r.ip ?? null,
    createdAt: new Date(r.createdAt).toISOString(), lastSeenAt: new Date(r.lastSeenAt).toISOString(), current: r.id === currentSid,
  }));
}

/** Sign one session out. With userId given, only that account's own session. */
export async function revokeSession(db: DB, sid: string, reason: string, userId?: number): Promise<boolean> {
  const where = userId != null ? and(eq(userSessions.id, sid), eq(userSessions.userId, userId), isNull(userSessions.revokedAt)) : and(eq(userSessions.id, sid), isNull(userSessions.revokedAt));
  const done = await db.update(userSessions).set({ revokedAt: new Date(), revokedReason: reason.slice(0, 200) }).where(where).returning({ id: userSessions.id });
  return done.length > 0;
}

/**
 * Sign every other device out: the account's epoch moves on (so cookies with
 * no session id die too) and this session is carried to the new epoch.
 * Returns the new epoch, for the caller to re-issue this device's cookie.
 */
export async function revokeOtherSessions(db: DB, userId: number, keepSid: string): Promise<number> {
  const [u] = await db.update(s.users).set({ sessionEpoch: sql`${s.users.sessionEpoch} + 1`, updatedAt: new Date() } as any)
    .where(eq(s.users.id, userId)).returning({ epoch: s.users.sessionEpoch });
  await db.update(userSessions).set({ epoch: u.epoch }).where(and(eq(userSessions.id, keepSid), eq(userSessions.userId, userId)));
  return Number(u.epoch);
}

/** Sessions of the given accounts seen in the last seven days, for the security centre. */
export async function activeSessionsOf(db: DB, userIds: number[], now = new Date()) {
  if (!userIds.length) return [];
  const rows = await db.select({ id: userSessions.id, userId: userSessions.userId, epoch: userSessions.epoch, ip: userSessions.ip, userAgent: userSessions.userAgent, createdAt: userSessions.createdAt, lastSeenAt: userSessions.lastSeenAt, email: s.users.email, userEpoch: s.users.sessionEpoch })
    .from(userSessions).innerJoin(s.users, eq(s.users.id, userSessions.userId))
    .where(and(inArray(userSessions.userId, userIds), isNull(userSessions.revokedAt), gte(userSessions.lastSeenAt, new Date(now.getTime() - LIFETIME_MS))))
    .orderBy(desc(userSessions.lastSeenAt));
  return rows.filter((r: any) => r.epoch === (r.userEpoch ?? 0)).map((r: any) => ({ ...r, device: deviceLabel(r.userAgent) }));
}
