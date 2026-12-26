// Getting back into an account.
//
//   1. A RESET LINK, emailed to the person's own email (owner, 23 December
//      2026: "that reset link should be valid for whole day", "one time
//      only"). It works for 24 hours and once: choosing a new password with
//      it, or changing the password any other way, spends it. Only a hash of
//      its 32 random bytes is kept.
//   1b. A ONE-TIME CODE on WhatsApp, to a number on their record that agreed
//      to messages (or by email, the older way): six digits, valid for
//      fifteen minutes, five tries; then they choose a new password. Not for
//      privileged accounts (office, staff, officials): they use the link.
//   And the office can always issue a one-time password (/admin/accounts),
//   shown to the officer, never emailed by the system.
//
// WITHDRAWN on 23 December 2026 (master corrective brief, issue 12: "Remove
// insecure recovery methods. Never email plaintext passwords." / "Do not allow
// date of birth alone to reset an account."): a new password made and emailed,
// a reset with the date of birth, and two recovery questions. A date of birth
// and the answers to such questions can be learnt by others; a password sent
// by email stays readable in the mailbox. The answers already given stay in
// security_answers, hashed and unused, until the office decides to delete them.
//
// Codes and links go only to the person's OWN email — never to the sign-in ID,
// which is not a mailbox — or, for a code, to their WhatsApp through the
// approved AUTHENTICATION template mmakf_login_code, which is inert until
// WhatsApp is connected and Meta has approved it. Every answer to the public is
// the same whether or not the account exists, so none of this tells a stranger
// who has an account. Every reset ends every session, is audited, and is
// confirmed by email to the account's own address; a reset of a privileged
// account also alerts the office at once (src/db/security-events.ts), and its
// two-step sign-in is still asked for afterwards.
//
// A member of KIN Global Security (rule S1: no administrator can take over a
// security member's account) gets recovery mail only at their own
// name@karate.net.in address, never at a linked member record's email, which
// an administrator could point at a mailbox they hold; gets no WhatsApp code;
// counts as privileged; and each reset of their password is written to the
// security audit chain in the same transaction.

import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { hashPassword, equalizeTiming, passwordProblem } from '@/lib/password';
import { sendEmailNow, withoutAddresses } from '@/lib/notifications';
import { log } from '@/lib/observability';
import { writeAudit } from './federation';
import { contactEmail, userBySignIn } from './sign-in-ids';
import { holdsMfaRole } from './mfa-accounts';
import { recordSecurityEvent } from './security-events';
import { gsecMemberStaffId, isGsecMember } from './gsec-guard';
import { appendGsecAudit } from './gsec';
import { isKinStaffEmail } from '@/lib/kin-staff-email';

type DB = any;

export const CODE_MINUTES = 15;
export const CODE_TRIES = 5;
/** At most this many codes or links per account per hour. */
export const SENDS_PER_HOUR = 3;

export class RecoveryError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'RecoveryError'; }
}

const codeHash = (userId: number, code: string) => crypto.createHash('sha256').update(`mmakf-reset:${userId}:${code}`).digest('hex');
const audit = (db: DB, userId: number, via: string) => writeAudit(db, { principal: { userId: null, label: 'password-recovery', bindings: [] } } as any, {
  entityType: 'user', entityId: userId, action: 'password_reset', newValue: { via, sessionsInvalidated: true },
}).catch(() => {});

async function sendsInLastHour(db: DB, userId: number, now: Date): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(s.authCodes)
    .where(and(eq(s.authCodes.userId, userId), gt(s.authCodes.createdAt, new Date(now.getTime() - 3_600_000))));
  return Number(r?.n ?? 0);
}

/**
 * Set a new password and end every session; the failure counter and any lock
 * are cleared, and every code and link still waiting for this account is spent,
 * so a reset can be done once with what was sent, never twice.
 */
async function setPassword(db: DB, userId: number, newPassword: string) {
  await db.update(s.users).set({
    passwordHash: await hashPassword(newPassword), mustChangePassword: 'no', failedAttempts: 0, lockedUntil: null,
    tempPasswordHash: null, tempPasswordExpiresAt: null,
    sessionEpoch: sql`${s.users.sessionEpoch} + 1`, updatedAt: new Date(),
  }).where(eq(s.users.id, userId));
  await db.update(s.authCodes).set({ usedAt: new Date() }).where(and(eq(s.authCodes.userId, userId), isNull(s.authCodes.usedAt)));
}

/**
 * A page of this site to return to after the reset: "/enter/NKL-2027" yes;
 * "//elsewhere", "https://…", or anything with a backslash or space, no.
 */
export function safeNextPath(v: unknown): string {
  const p = String(v ?? '').trim();
  return p.length <= 300 && /^\/(?!\/)[^\\\s]*$/.test(p) ? p : '';
}

/** Is this a privileged account (a role that needs two-step sign-in, or a member of KIN Global Security)? A fault counts as yes: the stricter path. */
async function privileged(db: DB, userId: number): Promise<boolean> {
  try { return (await isGsecMember(db, userId)) || (await holdsMfaRole(db, userId)); } catch { return true; }
}

/**
 * Where recovery mail for this account goes. For a member of KIN Global
 * Security, only their own name@karate.net.in address (users.email), or
 * nowhere: never a linked member record's email, which an administrator could
 * have linked or changed to a mailbox they hold, and so take the account over.
 * A fault in the member check counts as a member. Anyone else: their own
 * email, as contactEmail finds it.
 */
async function recoveryEmail(db: DB, user: any): Promise<string | null> {
  let member = true;
  try { member = await isGsecMember(db, user.id); } catch { member = true; }
  if (!member) return contactEmail(db, user);
  const own = String(user.email ?? '').trim().toLowerCase();
  return isKinStaffEmail(own) ? own : null;
}

/**
 * Make a reset. For a member of KIN Global Security it runs in one transaction
 * with a row on the security audit chain, so neither happens without the
 * other; a fault in the member check stops the reset. The row holds the staff
 * id only: no email, name or password.
 */
async function resetRecorded(db: DB, userId: number, now: Date, change: (tx: DB) => Promise<boolean>): Promise<boolean> {
  const staffId = await gsecMemberStaffId(db, userId);
  if (staffId == null) return change(db);
  return db.transaction(async (tx: DB) => {
    if (!(await change(tx))) return false;
    await appendGsecAudit(tx, { actorUserId: userId, actorLabel: 'self-recovery', action: 'account.recover', entity: 'users', entityRef: String(userId), detail: { staffId, what: 'password' } }, now);
    return true;
  });
}

/**
 * After a reset: tell the account's own email that the password changed, so a
 * reset the holder did not make is seen at once; and for a privileged account,
 * alert the office now. Neither can undo the reset if it fails.
 */
async function afterReset(db: DB, user: any, via: string, site: RecoverySite) {
  const mail = CHANGED_MAIL[site];
  try {
    const to = await recoveryEmail(db, user);
    if (to) {
      await sendEmailNow(to, mail.subject,
        `The password of ${mail.of} was changed just now, with ${via === 'emailed_link' ? 'a reset link sent to this email' : 'a one-time code'}. Every device that was signed in has been signed out.\n\nIf you did this, there is nothing more to do.\n\nIf you did not, get back in at ${mail.page} and tell the office: ${mail.office}.\n\n${mail.signature}`,
        { db, priority: 'high', label: 'Password changed notice', brand: site });
    }
  } catch { /* the reset stands */ }
  if (await privileged(db, user.id)) {
    await recordSecurityEvent(db, { kind: 'password_reset_privileged', severity: 'high', userId: user.id, detail: { via } });
  }
}

const CHANGED_MAIL: Record<'mmakf' | 'kin', { subject: string; of: string; page: string; office: string; signature: string }> = {
  mmakf: { subject: 'Your MMAKF password was changed', of: 'your MMAKF account', page: 'https://www.mmakf.in/account/recover', office: 'admin@mmakf.in', signature: 'Modern Martial Arts Karate-Do Federation of India' },
  kin: { subject: 'Your Karate India Network password was changed', of: 'your Karate India Network account', page: 'https://www.karate.net.in/recover', office: 'https://www.karate.net.in/we/contact', signature: 'Karate India Network' },
};

async function usable(db: DB, signIn: unknown, now: Date) {
  const user = await userBySignIn(db, signIn);
  if (!user || user.status === 'disabled') return null;
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > now.getTime()) return null;
  return user;
}

export type SendResult = 'sent' | 'not-sent';

/**
 * Why a reset email did or did not go, in the server log only: the page answers
 * the same either way, so that nobody learns from it whether an account exists,
 * but the office can see why a person's link never came (owner, 24 December
 * 2026: "when I tried to send reset link it didn't come"). Neither the address
 * nor what was typed is logged.
 */
function outcome(kind: 'link' | 'code', site: RecoverySite, why: string, reason?: unknown): SendResult {
  const line = { kind, site, outcome: why, ...(reason ? { reason: withoutAddresses(reason) } : {}) };
  if (why === 'sent') log.info('recover.email', line); else log.warn('recover.email', line);
  return why === 'sent' ? 'sent' : 'not-sent';
}

/** The site a code was asked for on: each institution writes in its own name, and sends the person back to its own page. */
export type RecoverySite = 'mmakf' | 'kin';
const RESET_MAIL: Record<RecoverySite, { subject: string; of: string; page: string; signature: string }> = {
  mmakf: { subject: 'Your MMAKF password reset code', of: 'your MMAKF password', page: 'https://www.mmakf.in/account/recover', signature: 'Modern Martial Arts Karate-Do Federation of India' },
  kin: { subject: 'Your Karate India Network password reset code', of: 'your Karate India Network password', page: 'https://www.karate.net.in/recover', signature: 'Karate India Network' },
};

/** How long an emailed reset link works. */
export const LINK_HOURS = 24;
const LINK_PURPOSE = 'reset_link';
const LINK_MAIL: Record<RecoverySite, { subject: string; of: string; page: string; signature: string }> = {
  mmakf: { subject: 'Reset your MMAKF password', of: 'your MMAKF account', page: 'https://www.mmakf.in/account/recover', signature: 'Modern Martial Arts Karate-Do Federation of India' },
  kin: { subject: 'Reset your Karate India Network password', of: 'your Karate India Network account', page: 'https://www.karate.net.in/recover', signature: 'Karate India Network' },
};
// The link carries 32 random bytes; only their hash is kept, so the table
// cannot be used to reset anybody's password.
const linkHash = (token: string) => crypto.createHash('sha256').update(`mmakf-reset-link:${token}`).digest('hex');
const cleanToken = (t: unknown) => { const v = String(t ?? '').trim(); return /^[A-Za-z0-9_-]{43}$/.test(v) ? v : ''; };
// The account's session count when the link was made rides in the purpose
// ("reset_link:3"). Any password change, sign-out everywhere or two-step change
// raises it, and the link stops working: once used, it is spent.
const linkPurpose = (epoch: unknown) => `${LINK_PURPOSE}:${Number(epoch ?? 0)}`;

/** 1. Email a reset link that works for a day and once. Answers the same whether or not the account exists. */
export async function sendResetLink(db: DB, signIn: unknown, now: Date = new Date(), site: RecoverySite = 'mmakf', next: unknown = ''): Promise<SendResult> {
  const user = await usable(db, signIn, now);
  if (!user) return outcome('link', site, 'no-usable-account');
  const to = await recoveryEmail(db, user);
  if (!to) return outcome('link', site, 'no-email-on-account');
  if ((await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return outcome('link', site, 'hourly-limit');
  const token = crypto.randomBytes(32).toString('base64url');
  await db.insert(s.authCodes).values({ userId: user.id, purpose: linkPurpose(user.sessionEpoch), codeHash: linkHash(token), expiresAt: new Date(now.getTime() + LINK_HOURS * 3_600_000) });
  const mail = LINK_MAIL[site];
  // Staff sign in with their name@department.mmakf.in, which is not this mailbox: say which.
  const signInWith = user.username ?? (String(user.email ?? '').includes('@') ? user.email : String(user.email ?? '').toUpperCase());
  // Back to the page they started from, after signing in again (a page of this site only).
  const back = safeNextPath(next);
  const r = await sendEmailNow(to, mail.subject,
    `To choose a new password for ${mail.of}, open this link:\n\n${mail.page}?link=${token}${back ? `&next=${encodeURIComponent(back)}` : ''}\n\nIt works for ${LINK_HOURS} hours, and only once.\n\nYou sign in with: ${signInWith}\n\nIf you did not ask for this, ignore this email: your password has not changed.\n\n${mail.signature}`,
    { db, priority: 'high', label: 'Password reset link', brand: site }).catch((err: any) => ({ sent: false, reason: String(err?.message ?? err) }));
  return (r as any).sent ? outcome('link', site, 'sent') : outcome('link', site, 'mail-not-sent', (r as any).reason);
}

/** The waiting link and its account, or null when it is unknown, used, out of date, or the account changed since. */
async function linkFor(db: DB, token: unknown, now: Date) {
  const t = cleanToken(token);
  if (!t) return null;
  const [row] = await db.select().from(s.authCodes)
    .where(and(eq(s.authCodes.codeHash, linkHash(t)), isNull(s.authCodes.usedAt), gt(s.authCodes.expiresAt, now))).limit(1);
  if (!row || !String(row.purpose).startsWith(`${LINK_PURPOSE}:`)) return null;
  const [user] = await db.select().from(s.users).where(eq(s.users.id, row.userId)).limit(1);
  if (!user || user.status === 'disabled' || String(row.purpose) !== linkPurpose(user.sessionEpoch)) return null;
  return { row, user };
}

/** Does this link still work? Reading it spends nothing: mail scanners open links too. */
export async function resetLinkWorks(db: DB, token: unknown, now: Date = new Date()): Promise<boolean> {
  return !!(await linkFor(db, token, now));
}

/**
 * 1, continued. The link and a new password. A lock from wrong passwords does
 * not stop it: whoever opened the link has the account's own email.
 */
export async function resetWithLink(db: DB, token: unknown, newPassword: string, now: Date = new Date(), site: RecoverySite = 'mmakf'): Promise<boolean> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new RecoveryError('weak_password', problem);
  const found = await linkFor(db, token, now);
  if (!found) { await equalizeTiming(newPassword); return false; }
  // Spent first, and only if still unspent: two tabs sending at once change the password once.
  const changed = await resetRecorded(db, found.user.id, now, async (tx) => {
    const spent = await tx.update(s.authCodes).set({ usedAt: now })
      .where(and(eq(s.authCodes.id, found.row.id), isNull(s.authCodes.usedAt))).returning({ id: s.authCodes.id });
    if (!spent.length) return false;
    await setPassword(tx, found.user.id, newPassword);
    return true;
  });
  if (!changed) return false;
  await audit(db, found.user.id, 'emailed_link');
  await afterReset(db, found.user, 'emailed_link', site);
  return true;
}

/** 1b. Email a six-digit code (the older way; the pages now send a link). Answers the same whether or not the account exists. */
export async function sendResetCode(db: DB, signIn: unknown, now: Date = new Date(), site: RecoverySite = 'mmakf'): Promise<SendResult> {
  const user = await usable(db, signIn, now);
  if (!user) return outcome('code', site, 'no-usable-account');
  const to = await recoveryEmail(db, user);
  if (!to) return outcome('code', site, 'no-email-on-account');
  if ((await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return outcome('code', site, 'hourly-limit');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db.insert(s.authCodes).values({ userId: user.id, purpose: 'password_reset', codeHash: codeHash(user.id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) });
  const mail = RESET_MAIL[site];
  const r = await sendEmailNow(to, mail.subject,
    `Your code to reset ${mail.of} is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. Enter it at ${mail.page} with a new password.\n\nIf you did not ask for this, ignore this email: your password has not changed.\n\n${mail.signature}`,
    { db, priority: 'high', label: 'Password reset code', brand: site }).catch((err: any) => ({ sent: false, reason: String(err?.message ?? err) }));
  return (r as any).sent ? outcome('code', site, 'sent') : outcome('code', site, 'mail-not-sent', (r as any).reason);
}

/** The WhatsApp template that carries a reset code (src/db/whatsapp-templates.ts). */
export const LOGIN_CODE_TEMPLATE = 'mmakf_login_code';

/**
 * 1b. The same six-digit code on WhatsApp (owner, 15 November 2026), through
 * Meta's AUTHENTICATION template. Only to a number on the person's own record
 * (or a paying parent's, for a child) that has agreed to WhatsApp messages
 * from MMAKF — a stranger asking cannot message anybody who has not — and only
 * while WhatsApp is connected and the template approved. It is sent at once,
 * not queued, so the code arrives while it is still valid; the delivery record
 * keeps "******" in place of the code, which lives only hashed.
 */
export async function sendResetCodeByWhatsApp(db: DB, signIn: unknown, now: Date = new Date(), fetchImpl?: typeof fetch): Promise<SendResult> {
  const { whatsappConfig, sendAuthCode } = await import('@/lib/whatsapp');
  const { integrationEnv } = await import('./integration-settings');
  const cfg = whatsappConfig(await integrationEnv(db));
  if (!cfg) return 'not-sent';
  const user = await usable(db, signIn, now);
  if (!user?.personId) return 'not-sent';
  // Office, staff and official accounts use the emailed link: a WhatsApp number
  // on a record can be a family's shared phone.
  if (await privileged(db, user.id)) return 'not-sent';
  if ((await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return 'not-sent';
  const { templateFor } = await import('@/db/whatsapp-templates');
  const tpl = await templateFor(db, LOGIN_CODE_TEMPLATE, 'en');
  if (!tpl || (cfg.sendEnabled && tpl.status !== 'APPROVED')) return 'not-sent';
  const { numbersFor } = await import('@/db/whatsapp-automations');
  const { whatsappContacts, whatsappOutbox } = await import('@/db/whatsapp.schema');
  let to: string | null = null;
  for (const wa of (await numbersFor(db, [user.personId])).get(user.personId) ?? []) {
    const [c] = await db.select().from(whatsappContacts).where(eq(whatsappContacts.waId, wa)).limit(1);
    if (c?.optedInAt && !c.optedOutAt) { to = wa; break; }
  }
  if (!to) return 'not-sent';
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await db.insert(s.authCodes).values({ userId: user.id, purpose: 'password_reset', codeHash: codeHash(user.id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) }).returning({ id: s.authCodes.id });
  const res = await sendAuthCode(cfg, to, { name: LOGIN_CODE_TEMPLATE, language: 'en', code }, fetchImpl);
  await db.insert(whatsappOutbox).values({
    kind: 'automation', waId: to, templateName: LOGIN_CODE_TEMPLATE, language: 'en', variables: ['******'],
    dedupeKey: `login-code:${row.id}`, personIds: [user.personId],
    status: res.dryRun ? 'dry_run' : res.ok ? 'sent' : 'failed', waMessageId: res.id, attempts: 1,
    reason: res.ok ? null : res.error, sentAt: res.ok ? now : null, nextAttemptAt: now,
  }).catch(() => {});
  return res.ok && !res.dryRun ? 'sent' : 'not-sent';
}

/** 1, continued. A right code sets the new password; five wrong tries spend the code. */
export async function resetWithCode(db: DB, signIn: unknown, code: unknown, newPassword: string, now: Date = new Date(), site: RecoverySite = 'mmakf'): Promise<boolean> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new RecoveryError('weak_password', problem);
  const user = await usable(db, signIn, now);
  const digits = String(code ?? '').replace(/\D/g, '');
  if (!user || digits.length !== 6) { await equalizeTiming(newPassword); return false; }
  const [row] = await db.select().from(s.authCodes)
    .where(and(eq(s.authCodes.userId, user.id), eq(s.authCodes.purpose, 'password_reset'), isNull(s.authCodes.usedAt), gt(s.authCodes.expiresAt, now)))
    .orderBy(desc(s.authCodes.id)).limit(1);
  if (!row || row.attempts >= CODE_TRIES) { await equalizeTiming(newPassword); return false; }
  const a = Buffer.from(row.codeHash, 'hex');
  const b = Buffer.from(codeHash(user.id, digits), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    await db.update(s.authCodes).set({ attempts: row.attempts + 1 }).where(eq(s.authCodes.id, row.id));
    return false;
  }
  await resetRecorded(db, user.id, now, async (tx) => {
    await tx.update(s.authCodes).set({ usedAt: now }).where(eq(s.authCodes.id, row.id));
    await setPassword(tx, user.id, newPassword);
    return true;
  });
  await audit(db, user.id, 'emailed_code');
  await afterReset(db, user, 'emailed_code', site);
  return true;
}

