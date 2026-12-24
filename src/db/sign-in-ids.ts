// Sign-in names (owner, 6 December 2026, replacing 15 November's "every account
// signs in as name@mmakf.in"): "all users are getting the mmakf user name, there
// is no difference between a normal user who can be a learner and an applicant".
//
//   · STAFF, OFFICIALS, INSTRUCTORS AND COACHES (an account holding one of the
//     roles in STAFF_DEPARTMENTS) sign in with a name on their department's
//     domain: ravi.kumar@coach.mmakf.in, sunita.rao@finance.mmakf.in ("the coach
//     or the other roles, any staff roles, can also have the domain-like
//     username @role/department.mmakf.in"). Each is meant to be a real mailbox,
//     made by the office at the mail provider and connected in
//     src/db/staff-mail.ts.
//   · EVERYONE ELSE (learners, parents, athletes, applicants, client
//     institutions, the Karate India Network) signs in with their own email,
//     their member number (MMAKF-MEM-2026-000123) or their phone number. An
//     account made for someone with no email keeps its member number in the
//     required users.email; it has no '@', so nothing mistakes it for a mailbox.
//     Karate India Network staff's own email is their name@karate.net.in
//     (owner, 24 December 2026; src/lib/kin-staff-email.ts).
//
// NOBODY IS LOCKED OUT. A name an account stops carrying (a learner's old
// name@mmakf.in, a staff member's plain name before it was given a department)
// moves to sign_in_aliases: it still signs that account in, and it is never
// given to anybody else. ensureSignInIds() (the five-minute cron) makes both
// moves, a batch at a time.
//
// Until its mailbox is connected, a staff name is only a sign-in name: notices
// go to the person's own email and phone, and contactEmail() returns the name
// only once its mailbox has signed in.

import crypto from 'node:crypto';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { signInAliases, staffMailboxes } from './staff-mail.schema';
import type { Role } from '@/lib/rbac';

type DB = any;

export const SIGN_IN_DOMAIN = 'mmakf.in';

/**
 * The department each staff role signs in under, most senior first: someone who
 * holds two takes the first. A role not listed here (a learner's, a parent's, a
 * client institution's, the Karate India Network's) carries no @mmakf.in name.
 */
export const STAFF_DEPARTMENTS: ReadonlyArray<{ label: string; name: string; roles: readonly Role[] }> = [
  { label: 'admin', name: 'Administration', roles: ['SUPER_ADMIN', 'FEDERATION_ADMIN'] },
  { label: 'office', name: 'National office', roles: ['PRESIDENT', 'GENERAL_SECRETARY', 'TECHNICAL_DIRECTOR'] },
  { label: 'finance', name: 'Finance', roles: ['FINANCE_OFFICER'] },
  { label: 'audit', name: 'Audit', roles: ['AUDITOR'] },
  { label: 'hr', name: 'HR and recruitment', roles: ['HR_OFFICER', 'RECRUITER', 'HIRING_APPROVER', 'HIRING_AUDITOR'] },
  { label: 'safeguarding', name: 'Safeguarding', roles: ['SAFEGUARDING_OFFICER'] },
  { label: 'medical', name: 'Medical', roles: ['MEDICAL_OFFICER'] },
  { label: 'training', name: 'Training', roles: ['TRAINING_DIRECTOR', 'TRAINING_OPERATIONS', 'COACH_MANAGER'] },
  { label: 'programmes', name: 'Programmes', roles: ['SCHOOL_PROGRAM_MANAGER', 'CORPORATE_PROGRAM_MANAGER', 'UNIVERSITY_PROGRAM_MANAGER'] },
  { label: 'competition', name: 'Competitions', roles: ['COMPETITION_ADMIN'] },
  { label: 'education', name: 'Education', roles: ['EDUCATION_OFFICER'] },
  { label: 'media', name: 'Media', roles: ['MEDIA_OFFICER'] },
  { label: 'support', name: 'Support', roles: ['SUPPORT_AGENT'] },
  { label: 'state', name: 'State units', roles: ['STATE_ADMIN'] },
  { label: 'district', name: 'District units', roles: ['DISTRICT_ADMIN'] },
  { label: 'dojo', name: 'Clubs', roles: ['DOJO_ADMIN'] },
  { label: 'examiner', name: 'Examiners', roles: ['EXAMINER'] },
  { label: 'referee', name: 'Referees', roles: ['REFEREE'] },
  { label: 'judge', name: 'Judges', roles: ['JUDGE'] },
  { label: 'coach', name: 'Instructors and coaches', roles: ['INSTRUCTOR'] },
];

/** Every role that carries an @mmakf.in name. */
export const STAFF_ROLES: string[] = STAFF_DEPARTMENTS.flatMap((d) => [...d.roles]);
export const isStaffRole = (role: unknown) => STAFF_ROLES.includes(String(role ?? ''));

/** The department of an account holding these roles, or null when none of them is a staff role. */
export function staffDepartment(roles: Iterable<unknown>): { label: string; name: string } | null {
  const held = new Set([...roles].map(String));
  const d = STAFF_DEPARTMENTS.find((x) => x.roles.some((r) => held.has(r)));
  return d ? { label: d.label, name: d.name } : null;
}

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

const NAME_RE = new RegExp(`^[a-z0-9.]+@(?:([a-z0-9-]+)\\.)?${SIGN_IN_DOMAIN.replace('.', '\\.')}$`);

/** Whether this reads as a name on the federation's domain: name@mmakf.in or name@department.mmakf.in. */
export const isSignInId = (v: unknown) => NAME_RE.test(String(v ?? '').trim().toLowerCase());

/** The department of a department name ("coach" for ravi@coach.mmakf.in); null for anything else. */
export function departmentOf(v: unknown): string | null {
  return NAME_RE.exec(String(v ?? '').trim().toLowerCase())?.[1] ?? null;
}

/** A member number as typed: MMAKF-MEM-2026-000123, in any case. */
export const isMemberNumber = (v: unknown) => /^mmakf(-[a-z0-9]{2,10}){2,4}$/i.test(String(v ?? '').trim());

/** The last ten digits of something typed as a phone number (+91 98765 43210), or null. */
export function phoneKey(v: unknown): string | null {
  const t = String(v ?? '').trim();
  if (!/^\+?[\d\s()-]{10,20}$/.test(t)) return null;
  const d = t.replace(/\D/g, '');
  return d.length >= 10 && d.length <= 13 ? d.slice(-10) : null;
}

/** Whether any account signs in as this already: an email, a sign-in name, or a name one used to carry. */
export async function signInTaken(db: DB, id: string): Promise<boolean> {
  const v = String(id ?? '').trim().toLowerCase();
  const [row] = await db.select({ id: s.users.id }).from(s.users)
    .where(or(eq(s.users.email, v), sql`lower(${s.users.username}) = ${v}`)).limit(1);
  if (row) return true;
  const [old] = await db.select({ id: signInAliases.id }).from(signInAliases).where(sql`lower(${signInAliases.address}) = ${v}`).limit(1);
  return !!old;
}

/**
 * A free name for this person: name@department.mmakf.in, or name@mmakf.in with
 * no department. Never another account's sign-in name, old name or email.
 */
export async function allocateSignInId(db: DB, fullName: string | null | undefined, fallback?: string, department?: string | null): Promise<string> {
  const base = signInBase(fullName, fallback);
  const domain = department ? `${department}.${SIGN_IN_DOMAIN}` : SIGN_IN_DOMAIN;
  for (let n = 1; n <= 200; n++) {
    const id = `${base}${n === 1 ? '' : n}@${domain}`;
    if (!(await signInTaken(db, id))) return id;
  }
  return `${base}.${crypto.randomBytes(3).toString('hex')}@${domain}`;
}

/**
 * The account that signs in as this: its email, its staff sign-in name, a name
 * it used to carry, its member number, or its phone number when exactly one
 * account has that phone (a family sharing a phone signs in with member numbers).
 */
export async function userBySignIn(db: DB, signIn: unknown): Promise<any | null> {
  const id = String(signIn ?? '').trim().toLowerCase().slice(0, 254);
  if (!id) return null;
  if (id.includes('@')) {
    const rows = await db.select().from(s.users)
      .where(or(eq(s.users.email, id), sql`lower(${s.users.username}) = ${id}`)).limit(2);
    // The sign-in name wins over an email that happens to read the same; the
    // allocator never lets the two collide, so this is belt and braces.
    const hit = rows.find((r: any) => String(r.username ?? '').toLowerCase() === id) ?? rows[0];
    if (hit) return hit;
    const [old] = await db.select({ userId: signInAliases.userId }).from(signInAliases).where(sql`lower(${signInAliases.address}) = ${id}`).limit(1);
    if (!old) return null;
    const [u] = await db.select().from(s.users).where(eq(s.users.id, old.userId)).limit(1);
    return u ?? null;
  }
  if (isMemberNumber(id)) {
    // An account made without an email holds its member number as its key.
    const [own] = await db.select().from(s.users).where(eq(s.users.email, id)).limit(1);
    if (own) return own;
    const rows = await db.select({ u: s.users }).from(s.users).innerJoin(s.persons, eq(s.persons.id, s.users.personId))
      .where(sql`lower(${s.persons.federationId}) = ${id}`).limit(2);
    return rows.length === 1 ? rows[0].u : null;
  }
  const phone = phoneKey(id);
  if (phone) {
    // The same expression as persons_phone_last10_idx (drizzle/0143), so the index serves it.
    const rows = await db.select({ u: s.users }).from(s.users).innerJoin(s.persons, eq(s.persons.id, s.users.personId))
      .where(sql`right(regexp_replace(coalesce(${s.persons.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phone}`).limit(2);
    return rows.length === 1 ? rows[0].u : null;
  }
  return null;
}

/**
 * The address a person's own mail may go to: their member record's email, or
 * the account's email when that is a real one, or their staff mailbox once it
 * has signed in. Never a sign-in name that is not a connected mailbox, a name
 * the account used to carry, or a member number.
 */
export async function contactEmail(db: DB, user: { id?: number | null; email?: string | null; username?: string | null; personId?: number | null }): Promise<string | null> {
  const signInId = String(user.username ?? '').trim().toLowerCase();
  const old = user.id != null
    ? new Set((await db.select({ a: signInAliases.address }).from(signInAliases).where(eq(signInAliases.userId, user.id))).map((r: any) => String(r.a).toLowerCase()))
    : new Set<string>();
  const mailbox = (e: string) => e.includes('@') && e !== signInId && !old.has(e);
  if (user.personId) {
    const [p] = await db.select({ email: s.persons.email }).from(s.persons).where(eq(s.persons.id, user.personId)).limit(1);
    const e = String(p?.email ?? '').trim().toLowerCase();
    if (mailbox(e)) return e;
  }
  // An account made without an email holds its member number (or, made before
  // 6 December 2026, its old sign-in name) in users.email: neither is a
  // mailbox. Any other address there is the person's own (an office address
  // such as admin@mmakf.in included).
  const own = String(user.email ?? '').trim().toLowerCase();
  if (mailbox(own)) return own;
  if (user.id != null && signInId) {
    const [m] = await db.select({ address: staffMailboxes.address, status: staffMailboxes.status }).from(staffMailboxes)
      .where(eq(staffMailboxes.userId, user.id)).limit(1);
    if (m && m.status === 'connected' && String(m.address).toLowerCase() === signInId) return signInId;
  }
  return null;
}

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/**
 * The cron's sign-in names step, a batch at a time:
 *   1. a staff account without a department name gets one; its plain old
 *      name@mmakf.in, if it had one, keeps working as an alias;
 *   2. an account that holds no staff role gives its name up: the name becomes
 *      an alias, so the person still signs in with it, and any mailbox
 *      connected for it is disconnected.
 */
export async function ensureSignInIds(db: DB, limit = 200): Promise<{ assigned: number; renamed: number; retired: number }> {
  const activeStaff = and(
    eq(s.roleBindings.status, 'active'),
    or(isNull(s.roleBindings.expiresAt), gt(s.roleBindings.expiresAt, new Date())),
    inArray(s.roleBindings.role, STAFF_ROLES),
  );
  let assigned = 0;
  let renamed = 0;

  const staff = await db.selectDistinct({ id: s.users.id, username: s.users.username, email: s.users.email, fullName: s.persons.fullName })
    .from(s.users)
    .innerJoin(s.roleBindings, eq(s.roleBindings.userId, s.users.id))
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(and(activeStaff, or(isNull(s.users.username), sql`lower(${s.users.username}) not like ${`%@%.${SIGN_IN_DOMAIN}`}`)))
    .orderBy(s.users.id).limit(limit);
  if (staff.length) {
    const held = await db.select({ userId: s.roleBindings.userId, role: s.roleBindings.role }).from(s.roleBindings)
      .where(and(activeStaff, inArray(s.roleBindings.userId, staff.map((r: any) => r.id))));
    for (const r of staff) {
      const dept = staffDepartment(held.filter((h: any) => h.userId === r.id).map((h: any) => h.role));
      if (!dept) continue;
      const old = r.username ? String(r.username).toLowerCase() : null;
      const local = (old ?? String(r.email ?? '')).split('@')[0].replace(/[^a-z0-9.]/gi, '').toLowerCase();
      try {
        const id = await allocateSignInId(db, r.fullName, local || `staff${r.id}`, dept.label);
        if (old) await db.insert(signInAliases).values({ userId: r.id, address: old, reason: 'renamed' }).onConflictDoNothing();
        const done = await db.update(s.users).set({ username: id, updatedAt: new Date() })
          .where(and(eq(s.users.id, r.id), old ? sql`lower(${s.users.username}) = ${old}` : isNull(s.users.username)))
          .returning({ id: s.users.id });
        if (done.length) { if (old) renamed++; else assigned++; }
      } catch { /* taken at the same moment by another account: the next run picks another */ }
    }
  }

  // One statement for the batch: the names become aliases and leave the accounts.
  const roles = sql.join(STAFF_ROLES.map((r) => sql`${r}`), sql`, `);
  const gone = rowsOf(await db.execute(sql`
    WITH gone AS (
      SELECT u.id, lower(u.username) AS address FROM users u
      WHERE u.username IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM role_bindings rb
          WHERE rb.user_id = u.id AND rb.status = 'active'
            AND (rb.expires_at IS NULL OR rb.expires_at > now())
            AND rb.role IN (${roles})
        )
      ORDER BY u.id LIMIT ${limit}
    ), kept AS (
      INSERT INTO sign_in_aliases (user_id, address, reason)
      SELECT id, address, 'retired' FROM gone
      ON CONFLICT DO NOTHING
    )
    UPDATE users SET username = NULL, updated_at = now()
    FROM gone WHERE users.id = gone.id
    RETURNING users.id
  `));
  const ids = gone.map((r: any) => Number(r.id));
  if (ids.length) {
    await db.update(staffMailboxes)
      .set({ secretSealed: null, status: 'disconnected', lastError: 'The account no longer holds a staff role.', updatedAt: new Date() })
      .where(inArray(staffMailboxes.userId, ids));
  }
  return { assigned, renamed, retired: ids.length };
}
