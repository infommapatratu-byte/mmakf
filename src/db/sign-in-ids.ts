// Sign-in IDs: every account signs in as name@mmakf.in (owner, 15 November
// 2026), learners, instructors and staff alike. The ID is made from the
// person's name — "Riya Das" signs in as riya.das@mmakf.in, the next Riya Das
// as riya.das2@mmakf.in — and an account may still sign in with its own email.
//
// A SIGN-IN NAME, NOT A MAILBOX. Nothing is ever sent to it: notices go to the
// person's own email and phone (src/lib/notifications.ts reads the member
// record), and password codes to the account's real email. An account made
// for someone without an email keeps the sign-in ID in users.email as well,
// because that column is required; contactEmail() below never returns it.

import crypto from 'node:crypto';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import * as s from './schema';

type DB = any;

export const SIGN_IN_DOMAIN = 'mmakf.in';

/** Courtesy titles that are not part of a name. */
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'shri', 'sri', 'smt', 'kumari', 'km', 'master', 'sensei', 'shihan', 'prof']);

/** "Dr. Riya  Das-Gupta" → "riya.dasgupta"; nothing usable → the fallback. */
export function signInBase(fullName: string | null | undefined, fallback = 'member'): string {
  const words = String(fullName ?? '')
    .normalize('NFKD').replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z\s.'-]/g, ' ')
    .split(/[\s.]+/)
    .map((w) => w.replace(/[^a-z]/g, ''))
    .filter((w) => w && !TITLES.has(w));
  const base = words.length > 1 ? `${words[0]}.${words[words.length - 1]}` : words[0] ?? '';
  const clean = base.slice(0, 30).replace(/\.$/, '');
  if (clean.length >= 2) return clean;
  const fb = String(fallback).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 30);
  return fb.length >= 2 ? fb : 'member';
}

/** Whether this is a sign-in ID of the federation's own domain. */
export const isSignInId = (v: unknown) => new RegExp(`^[a-z0-9.]+@${SIGN_IN_DOMAIN.replace('.', '\\.')}$`).test(String(v ?? '').trim().toLowerCase());

async function taken(db: DB, id: string): Promise<boolean> {
  const [row] = await db.select({ id: s.users.id }).from(s.users)
    .where(or(eq(s.users.email, id), sql`lower(${s.users.username}) = ${id}`)).limit(1);
  return !!row;
}

/** A free name@mmakf.in for this person: never another account's sign-in ID or email. */
export async function allocateSignInId(db: DB, fullName: string | null | undefined, fallback?: string): Promise<string> {
  const base = signInBase(fullName, fallback);
  for (let n = 1; n <= 200; n++) {
    const id = `${base}${n === 1 ? '' : n}@${SIGN_IN_DOMAIN}`;
    if (!(await taken(db, id))) return id;
  }
  return `${base}.${crypto.randomBytes(3).toString('hex')}@${SIGN_IN_DOMAIN}`;
}

/** The account that signs in as this: its sign-in ID or its email, either way. */
export async function userBySignIn(db: DB, signIn: unknown): Promise<any | null> {
  const id = String(signIn ?? '').trim().toLowerCase().slice(0, 254);
  if (!id || !id.includes('@')) return null;
  const rows = await db.select().from(s.users)
    .where(or(eq(s.users.email, id), sql`lower(${s.users.username}) = ${id}`)).limit(2);
  // The sign-in ID wins over an email that happens to read the same; the
  // allocator never lets the two collide, so this is belt and braces.
  return rows.find((r: any) => String(r.username ?? '').toLowerCase() === id) ?? rows[0] ?? null;
}

/**
 * The address a person's own mail may go to: their member record's email, or
 * the account's email when that is a real one. Never the sign-in ID.
 */
export async function contactEmail(db: DB, user: { email?: string | null; username?: string | null; personId?: number | null }): Promise<string | null> {
  const signInId = String(user.username ?? '').trim().toLowerCase();
  if (user.personId) {
    const [p] = await db.select({ email: s.persons.email }).from(s.persons).where(eq(s.persons.id, user.personId)).limit(1);
    const e = String(p?.email ?? '').trim().toLowerCase();
    if (e.includes('@') && e !== signInId) return e;
  }
  // An account made without an email holds its sign-in ID in users.email too:
  // that one is not a mailbox. Any other address there is the person's own
  // (a real federation mailbox such as an office address included).
  const own = String(user.email ?? '').trim().toLowerCase();
  if (own.includes('@') && own !== signInId) return own;
  return null;
}

/** Every account without a sign-in ID gets one (the cron runs this; the oldest accounts first). */
export async function ensureSignInIds(db: DB, limit = 200): Promise<{ assigned: number }> {
  const rows = await db.select({ id: s.users.id, email: s.users.email, fullName: s.persons.fullName })
    .from(s.users).leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(isNull(s.users.username)).orderBy(s.users.id).limit(limit);
  let assigned = 0;
  for (const r of rows) {
    // Always a name-based ID, never the account's email reused: an existing
    // email (an office mailbox on the federation's domain included) stays a
    // real address that codes can be sent to.
    const local = String(r.email ?? '').split('@')[0];
    const id = await allocateSignInId(db, r.fullName, local.replace(/[^a-z0-9]/gi, '').toLowerCase() || `member${r.id}`);
    try {
      const done = await db.update(s.users).set({ username: id, updatedAt: new Date() })
        .where(and(eq(s.users.id, r.id), isNull(s.users.username))).returning({ id: s.users.id });
      if (done.length) assigned++;
    } catch { /* taken at the same moment by another account: next run picks another */ }
  }
  return { assigned };
}
