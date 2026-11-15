// The bell in the operations bar (owner, 15 November 2026: "the notification
// should come as web push or pop up in admin panel along with appropriate
// control"). What it shows is the signed-in person's own in-app notices —
// those addressed to their member record and those addressed to their account
// alone (an office role's notices, an approval waiting) — newest first, with
// how many are unread. Nothing here creates a notice: the bell only reads and
// marks read what src/lib/notifications.ts already decided to send.

import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { safeLink } from './notifications-inbox';

type DB = any;

export interface BellItem { id: number; title: string; body: string; href: string | null; createdAt: string; read: boolean }
export interface Bell { unread: number; items: BellItem[]; newest: number }

/** Which rows are this account's own: its member record's, or addressed to the account itself. */
async function ownRows(db: DB, userId: number) {
  const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  const mine = u?.personId
    ? or(eq(s.notifications.personId, u.personId), and(isNull(s.notifications.personId), eq(s.notifications.userId, userId)))
    : and(isNull(s.notifications.personId), eq(s.notifications.userId, userId));
  return and(eq(s.notifications.channel, 'in_app'), mine);
}

export async function bellFor(db: DB, userId: number, limit = 8): Promise<Bell> {
  const where = await ownRows(db, userId);
  const rows = await db.select({
    id: s.notifications.id, title: s.notifications.title, body: s.notifications.body,
    linkUrl: s.notifications.linkUrl, createdAt: s.notifications.createdAt, readAt: s.notifications.readAt,
  }).from(s.notifications).where(where).orderBy(desc(s.notifications.id)).limit(Math.min(Math.max(1, limit), 30));
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(s.notifications).where(and(where, isNull(s.notifications.readAt)));
  return {
    unread: Number(c?.n ?? 0),
    newest: rows[0]?.id ?? 0,
    items: rows.map((r: any) => ({
      id: r.id, title: String(r.title).slice(0, 200), body: String(r.body).slice(0, 400),
      href: safeLink(r.linkUrl), createdAt: new Date(r.createdAt).toISOString(), read: !!r.readAt,
    })),
  };
}

/** Mark the caller's own notices read: some, or all. The predicate names only their rows. */
export async function bellMarkRead(db: DB, userId: number, ids: number[] | 'all'): Promise<number> {
  const where = await ownRows(db, userId);
  const which = ids === 'all' ? undefined : inArray(s.notifications.id, ids.filter((x) => Number.isInteger(x)).slice(0, 200));
  if (ids !== 'all' && !ids.length) return 0;
  const rows = await db.update(s.notifications).set({ readAt: new Date() })
    .where(and(where, isNull(s.notifications.readAt), ...(which ? [which] : []))).returning({ id: s.notifications.id });
  return rows.length;
}
