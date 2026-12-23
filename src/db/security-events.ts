// Security events and the watch over them (owner's security directive,
// 6 December 2026; drizzle/0137_security_events.sql).
//
// recordSecurityEvent() is called where something security-relevant happens:
// a failed or locked sign-in, a wrong two-step code, a recovery code used,
// two-step sign-in set up or reset, a privileged account signing in from a
// network it has not used before. It never throws: a logging fault must not
// stop a sign-in. Critical events (and the high ones listed in ALERT_NOW) tell
// the office at once — push to every super administrator and one email to
// the office mailbox — instead of waiting for the five-minute run.
//
// watchSecurityEvents(), run by the five-minute cron, turns patterns into
// incidents: many failed sign-ins from one network (credential stuffing or
// brute force) or against one account (a targeted attack). Containment is the
// existing, proportionate kind — five wrong passwords or codes lock that
// account for fifteen minutes, and sign-in is rate-limited per connection —
// never a permanent block that would shut out a school sharing one network.
//
// Nothing secret is ever stored or sent: no password, code or token. An email
// typed at a failed sign-in is kept masked, with a hash to group attempts.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import { pgTable, serial, text, integer, jsonb, timestamp } from 'drizzle-orm/pg-core';
import type { DB } from '@/db';
import * as s from '@/db/schema';

export const securityEvents = pgTable('security_events', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  userId: integer('user_id'),
  subject: text('subject'),
  subjectHash: text('subject_hash'),
  ip: text('ip'),
  detail: jsonb('detail'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export interface SecurityEventInput {
  kind: string;
  severity: Severity;
  userId?: number | null;
  email?: string | null;
  ip?: string | null;
  detail?: Record<string, unknown>;
}

/** What each kind means, for the security page and the alerts. */
export const EVENT_LABEL: Record<string, string> = {
  login_failed: 'Failed sign-in',
  account_locked: 'Account locked after repeated failures',
  mfa_failed: 'Wrong two-step code',
  mfa_recovery_used: 'Recovery code used to sign in',
  mfa_enrolled: 'Two-step sign-in set up',
  mfa_reset: 'Two-step sign-in reset by a super administrator',
  sessions_revoked: 'All sessions of an account ended',
  password_reset_privileged: 'Privileged account password reset by the holder',
  new_sign_in_location: 'Privileged account signed in from a new network',
  privileged_sign_in: 'Privileged account signed in',
  incident_bruteforce_ip: 'Many failed sign-ins from one network',
  incident_account_targeted: 'Many failed sign-ins against one account',
  restricted_mode_on: 'Restricted mode switched ON: changes are paused',
  restricted_mode_off: 'Restricted mode switched off',
  session_ended_by_admin: 'A session ended by a super administrator',
  rate_limited: 'Rate limit reached',
  bulk_export: 'Records exported in bulk',
  refund_issued: 'Refund requested',
  discount_created: 'Discount or coupon created',
  step_up_failed: 'Wrong code for a protected action',
};

/** High-severity kinds that alert at once, as well as every critical one. */
const ALERT_NOW = new Set(['password_reset_privileged', 'mfa_enrolled', 'mfa_reset', 'mfa_recovery_used', 'new_sign_in_location', 'sessions_revoked', 'incident_bruteforce_ip', 'incident_account_targeted', 'restricted_mode_off', 'session_ended_by_admin', 'bulk_export', 'refund_issued', 'discount_created']);

export function maskEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return '(not an email)';
  return `${e[0]}${'*'.repeat(Math.min(6, Math.max(1, at - 1)))}${e.slice(at)}`;
}
const hashOf = (v: string) => crypto.createHash('sha256').update(`mmakf-security:${v.trim().toLowerCase()}`).digest('base64url').slice(0, 22);

/** Record a security event. Never throws. Returns whether an immediate alert went out. */
export async function recordSecurityEvent(db: DB, e: SecurityEventInput, deps?: Partial<AlertDeps>): Promise<boolean> {
  try {
    const email = e.email ? String(e.email).slice(0, 254) : null;
    await db.insert(securityEvents).values({
      kind: e.kind.slice(0, 60), severity: e.severity, userId: e.userId ?? null,
      subject: email ? maskEmail(email) : null, subjectHash: email ? hashOf(email) : null,
      ip: e.ip ? String(e.ip).slice(0, 64) : null, detail: e.detail ?? null,
    });
    if (e.severity === 'critical' || (e.severity === 'high' && ALERT_NOW.has(e.kind))) {
      return await alertNow(db, e, deps);
    }
  } catch (err) {
    console.error('[security] could not record event', e.kind, err);
  }
  return false;
}

export interface AlertDeps {
  push: (db: DB, input: { userId: number; topic: string; title: string; body: string; url: string }) => Promise<unknown>;
  email: (to: string, subject: string, text: string, opts: { db: DB }) => Promise<{ sent: boolean; reason?: string }>;
}
async function defaultAlertDeps(): Promise<AlertDeps> {
  const { sendToUser } = await import('@/lib/push');
  const { sendEmailNow } = await import('@/lib/notifications');
  return { push: sendToUser as any, email: sendEmailNow as any };
}

async function accountLabel(db: DB, userId: number | null | undefined): Promise<string> {
  if (!userId) return 'an account';
  const [u] = await db.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  return u?.email ? maskEmail(String(u.email)) : `account ${userId}`;
}

/** Tell every super administrator (push) and the office mailbox (email), now. */
async function alertNow(db: DB, e: SecurityEventInput, depsIn?: Partial<AlertDeps>): Promise<boolean> {
  const deps = { ...(await defaultAlertDeps()), ...depsIn } as AlertDeps;
  const what = EVENT_LABEL[e.kind] ?? e.kind;
  const who = await accountLabel(db, e.userId);
  const severity = e.severity.toUpperCase();
  const action = e.kind === 'new_sign_in_location' || e.kind === 'mfa_enrolled' || e.kind === 'mfa_recovery_used' || e.kind === 'password_reset_privileged'
    ? 'If this was not the account holder, end its sessions and reset its password and two-step sign-in at /admin/security.'
    : 'Review it at /admin/security.';
  const body = `${what}: ${who}${e.ip ? ` from ${e.ip}` : ''}. ${action}`;
  let sent = false;
  const admins = await db.select({ userId: s.roleBindings.userId }).from(s.roleBindings)
    .innerJoin(s.users, eq(s.users.id, s.roleBindings.userId))
    .where(and(eq(s.roleBindings.role, 'SUPER_ADMIN'), eq(s.roleBindings.status, 'active'), eq(s.users.status, 'active')));
  for (const id of [...new Set<number>(admins.map((a: any) => Number(a.userId)))]) {
    try { await deps.push(db, { userId: id, topic: 'OFFICE_ACTIVITY', title: `Security ${severity}: ${what}`, body, url: '/admin/security' }); sent = true; }
    catch (err) { console.error('[security] push', err); }
  }
  try {
    const { officeMailbox } = await import('@/db/office-alerts');
    const text = `Security alert (${severity})\n\nWhat: ${what}\nAccount: ${who}\n${e.ip ? `Network: ${e.ip}\n` : ''}Detected: ${new Date().toISOString()}\nContainment: ${e.kind === 'account_locked' ? 'the account is locked for 15 minutes' : 'none automatic beyond rate limits and account locks'}\nAction: ${action}\n\nhttps://www.mmakf.in/admin/security\n`;
    const r = await deps.email(officeMailbox(), `MMAKF security ${severity}: ${what}`, text, { db });
    sent = sent || r.sent;
  } catch (err) { console.error('[security] email', err); }
  return sent;
}

/**
 * After a successful sign-in to an account holding a privileged role: record
 * it, and raise new_sign_in_location when the network is one this account has
 * not signed in from in the last 90 days. Never throws.
 */
export async function notePrivilegedSignIn(db: DB, userId: number, ip: string | null, deps?: Partial<AlertDeps>): Promise<void> {
  try {
    const since = new Date(Date.now() - 90 * 86_400_000);
    const seen = ip ? await db.select({ id: securityEvents.id }).from(securityEvents)
      .where(and(eq(securityEvents.userId, userId), inArray(securityEvents.kind, ['privileged_sign_in', 'new_sign_in_location']), eq(securityEvents.ip, ip), gte(securityEvents.createdAt, since))).limit(1) : [];
    const before = await db.select({ id: securityEvents.id }).from(securityEvents)
      .where(and(eq(securityEvents.userId, userId), inArray(securityEvents.kind, ['privileged_sign_in', 'new_sign_in_location']))).limit(1);
    const isNew = Boolean(ip) && !seen.length && before.length > 0;
    await recordSecurityEvent(db, { kind: isNew ? 'new_sign_in_location' : 'privileged_sign_in', severity: isNew ? 'high' : 'info', userId, ip }, deps);
  } catch (err) { console.error('[security] privileged sign-in', err); }
}

/**
 * The five-minute watch: raise an incident for many failed sign-ins from one
 * network or against one account in fifteen minutes, at most once an hour
 * for the same network or account. Returns the incidents raised.
 */
export async function watchSecurityEvents(db: DB, deps?: Partial<AlertDeps>, opts = { perIp: 20, perAccount: 10 }): Promise<number> {
  const window = new Date(Date.now() - 15 * 60_000);
  const hour = new Date(Date.now() - 60 * 60_000);
  const failed = ['login_failed', 'mfa_failed', 'account_locked'];
  let raised = 0;
  const byIp: any[] = await db.select({ ip: securityEvents.ip, n: sql<number>`count(*)::int` }).from(securityEvents)
    .where(and(inArray(securityEvents.kind, failed), gte(securityEvents.createdAt, window), sql`${securityEvents.ip} IS NOT NULL`))
    .groupBy(securityEvents.ip).having(sql`count(*) >= ${opts.perIp}`);
  for (const r of byIp) {
    const [dup] = await db.select({ id: securityEvents.id }).from(securityEvents)
      .where(and(eq(securityEvents.kind, 'incident_bruteforce_ip'), eq(securityEvents.ip, r.ip), gte(securityEvents.createdAt, hour))).limit(1);
    if (dup) continue;
    await recordSecurityEvent(db, { kind: 'incident_bruteforce_ip', severity: 'high', ip: r.ip, detail: { failures: Number(r.n), minutes: 15 } }, deps);
    raised++;
  }
  const byAccount: any[] = await db.select({ h: securityEvents.subjectHash, subject: sql<string>`max(${securityEvents.subject})`, userId: sql<number>`max(${securityEvents.userId})`, n: sql<number>`count(*)::int` })
    .from(securityEvents)
    .where(and(inArray(securityEvents.kind, failed), gte(securityEvents.createdAt, window), sql`${securityEvents.subjectHash} IS NOT NULL`))
    .groupBy(securityEvents.subjectHash).having(sql`count(*) >= ${opts.perAccount}`);
  for (const r of byAccount) {
    const [dup] = await db.select({ id: securityEvents.id }).from(securityEvents)
      .where(and(eq(securityEvents.kind, 'incident_account_targeted'), eq(securityEvents.subjectHash, r.h), gte(securityEvents.createdAt, hour))).limit(1);
    if (dup) continue;
    await db.insert(securityEvents).values({ kind: 'incident_account_targeted', severity: 'high', subject: r.subject, subjectHash: r.h, userId: r.userId ?? null, detail: { failures: Number(r.n), minutes: 15 } });
    await alertNow(db, { kind: 'incident_account_targeted', severity: 'high', userId: r.userId ?? null, detail: { failures: Number(r.n) } }, deps);
    raised++;
  }
  return raised;
}

/** Is restricted mode on? The latest switch event decides (src/lib/restricted-mode.ts). */
export async function latestRestrictedState(db: DB): Promise<boolean> {
  const [row] = await db.select({ kind: securityEvents.kind }).from(securityEvents)
    .where(inArray(securityEvents.kind, ['restricted_mode_on', 'restricted_mode_off']))
    .orderBy(desc(securityEvents.createdAt), desc(securityEvents.id)).limit(1);
  return row?.kind === 'restricted_mode_on';
}

/** Recent events for /admin/security. */
export async function recentSecurityEvents(db: DB, limit = 150) {
  return db.select().from(securityEvents).orderBy(desc(securityEvents.createdAt), desc(securityEvents.id)).limit(Math.max(1, Math.min(500, limit)));
}

/** Counts by kind over a number of hours, for /admin/security. */
export async function securityCounts(db: DB, hours: number): Promise<Record<string, number>> {
  const since = new Date(Date.now() - hours * 3_600_000);
  const rows: any[] = await db.select({ kind: securityEvents.kind, n: sql<number>`count(*)::int` }).from(securityEvents)
    .where(gte(securityEvents.createdAt, since)).groupBy(securityEvents.kind);
  return Object.fromEntries(rows.map((r) => [r.kind, Number(r.n)]));
}
