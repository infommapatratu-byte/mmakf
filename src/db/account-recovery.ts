// Getting back into an account (owner, 15 November 2026): "the password can be
// reset by one-time authentication, DOB, some question based password, or
// automated regeneration of new password".
//
//   1. A RESET LINK, emailed to the person's own email (owner, 23 December
//      2026: "that reset link should be valid for whole day", "one time
//      only"). It works for 24 hours and once: choosing a new password with
//      it, or changing the password any other way, spends it.
//   1b. A ONE-TIME CODE on WhatsApp, to a number on their record that agreed
//      to messages (or by email, the older way): six digits, valid for
//      fifteen minutes, five tries; then they choose a new password.
//   2. A NEW PASSWORD, made for them and emailed: it works beside the old one
//      for a day, so a stranger asking for one locks nobody out; signing in
//      with it means choosing a new password at once (src/db/users.ts).
//   3. DATE OF BIRTH with the sign-in ID or email (src/db/users.ts,
//      resetPasswordByDob, which already existed).
//   4. TWO RECOVERY QUESTIONS the person set themselves, with their date of
//      birth when the register holds one.
//   And the office can always issue a new one-time password (/admin/accounts).
//
// Codes and new passwords go only to the person's OWN email — never to the
// sign-in ID, which is not a mailbox — or, for a code, to their WhatsApp
// through the approved AUTHENTICATION template mmakf_login_code, which is
// inert until WhatsApp is connected and Meta has approved it. Every answer to the public is the same
// whether or not the account exists, so none of this tells a stranger who has
// an account. Every reset ends every session and is audited.

import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import { hashPassword, verifyPassword, equalizeTiming, passwordProblem } from '@/lib/password';
import { sendEmailNow } from '@/lib/notifications';
import { writeAudit } from './federation';
import { contactEmail, userBySignIn } from './sign-in-ids';
import { oneTimePassword } from './accounts';

type DB = any;

export const CODE_MINUTES = 15;
export const CODE_TRIES = 5;
export const TEMP_PASSWORD_HOURS = 24;
/** At most this many codes or new passwords per account per hour. */
export const SENDS_PER_HOUR = 3;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export const RECOVERY_QUESTIONS: Array<{ key: string; label: string }> = [
  { key: 'first-school', label: 'The name of your first school' },
  { key: 'birth-town', label: 'The town or village where you were born' },
  { key: 'first-dojo', label: 'Where you first trained in karate' },
  { key: 'mother-first-name', label: 'Your mother’s first name' },
  { key: 'childhood-friend', label: 'The first name of a childhood friend' },
  { key: 'favourite-teacher', label: 'The surname of a favourite teacher' },
  { key: 'first-sensei', label: 'The name of your first karate teacher' },
];

export class RecoveryError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'RecoveryError'; }
}

/** Letters and digits only, lower case: "St. Xavier's" and "st xaviers" are the same answer. */
const normAnswer = (a: unknown) => String(a ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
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

async function usable(db: DB, signIn: unknown, now: Date) {
  const user = await userBySignIn(db, signIn);
  if (!user || user.status === 'disabled') return null;
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > now.getTime()) return null;
  return user;
}

export type SendResult = 'sent' | 'not-sent';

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
export async function sendResetLink(db: DB, signIn: unknown, now: Date = new Date(), site: RecoverySite = 'mmakf'): Promise<SendResult> {
  const user = await usable(db, signIn, now);
  if (!user) return 'not-sent';
  const to = await contactEmail(db, user);
  if (!to || (await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return 'not-sent';
  const token = crypto.randomBytes(32).toString('base64url');
  await db.insert(s.authCodes).values({ userId: user.id, purpose: linkPurpose(user.sessionEpoch), codeHash: linkHash(token), expiresAt: new Date(now.getTime() + LINK_HOURS * 3_600_000) });
  const mail = LINK_MAIL[site];
  // Staff sign in with their name@department.mmakf.in, which is not this mailbox: say which.
  const signInWith = user.username ?? (String(user.email ?? '').includes('@') ? user.email : String(user.email ?? '').toUpperCase());
  const r = await sendEmailNow(to, mail.subject,
    `To choose a new password for ${mail.of}, open this link:\n\n${mail.page}?link=${token}\n\nIt works for ${LINK_HOURS} hours, and only once.\n\nYou sign in with: ${signInWith}\n\nIf you did not ask for this, ignore this email: your password has not changed.\n\n${mail.signature}`,
    { db, priority: 'high', label: 'Password reset link' }).catch(() => ({ sent: false }));
  return (r as any).sent ? 'sent' : 'not-sent';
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
export async function resetWithLink(db: DB, token: unknown, newPassword: string, now: Date = new Date()): Promise<boolean> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new RecoveryError('weak_password', problem);
  const found = await linkFor(db, token, now);
  if (!found) { await equalizeTiming(newPassword); return false; }
  // Spent first, and only if still unspent: two tabs sending at once change the password once.
  const spent = await db.update(s.authCodes).set({ usedAt: now })
    .where(and(eq(s.authCodes.id, found.row.id), isNull(s.authCodes.usedAt))).returning({ id: s.authCodes.id });
  if (!spent.length) return false;
  await setPassword(db, found.user.id, newPassword);
  await audit(db, found.user.id, 'emailed_link');
  return true;
}

/** 1b. Email a six-digit code (the older way; the pages now send a link). Answers the same whether or not the account exists. */
export async function sendResetCode(db: DB, signIn: unknown, now: Date = new Date(), site: RecoverySite = 'mmakf'): Promise<SendResult> {
  const user = await usable(db, signIn, now);
  if (!user) return 'not-sent';
  const to = await contactEmail(db, user);
  if (!to || (await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return 'not-sent';
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db.insert(s.authCodes).values({ userId: user.id, purpose: 'password_reset', codeHash: codeHash(user.id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) });
  const mail = RESET_MAIL[site];
  const r = await sendEmailNow(to, mail.subject,
    `Your code to reset ${mail.of} is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. Enter it at ${mail.page} with a new password.\n\nIf you did not ask for this, ignore this email: your password has not changed.\n\n${mail.signature}`,
    { db, priority: 'high', label: 'Password reset code' }).catch(() => ({ sent: false }));
  return (r as any).sent ? 'sent' : 'not-sent';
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
export async function resetWithCode(db: DB, signIn: unknown, code: unknown, newPassword: string, now: Date = new Date()): Promise<boolean> {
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
  await db.update(s.authCodes).set({ usedAt: now }).where(eq(s.authCodes.id, row.id));
  await setPassword(db, user.id, newPassword);
  await audit(db, user.id, 'emailed_code');
  return true;
}

/** 2. Make a new password and email it; the old one keeps working until the new one is used. */
export async function sendNewPassword(db: DB, signIn: unknown, now: Date = new Date()): Promise<SendResult> {
  const user = await usable(db, signIn, now);
  if (!user) return 'not-sent';
  const to = await contactEmail(db, user);
  if (!to || (await sendsInLastHour(db, user.id, now)) >= SENDS_PER_HOUR) return 'not-sent';
  const password = oneTimePassword();
  // Counted with the codes, so the hourly limit covers both.
  await db.insert(s.authCodes).values({ userId: user.id, purpose: 'new_password', codeHash: 'issued', expiresAt: new Date(now.getTime() + TEMP_PASSWORD_HOURS * 3_600_000), usedAt: now });
  await db.update(s.users).set({ tempPasswordHash: await hashPassword(password), tempPasswordExpiresAt: new Date(now.getTime() + TEMP_PASSWORD_HOURS * 3_600_000), updatedAt: new Date() })
    .where(eq(s.users.id, user.id));
  // Staff sign in with their name@department.mmakf.in; everyone else with the
  // email this goes to (or, made without one, their member number).
  const signInWith = user.username ?? (String(user.email ?? '').includes('@') ? user.email : String(user.email ?? '').toUpperCase());
  const r = await sendEmailNow(to, 'Your new MMAKF password',
    `A new password was made for your MMAKF account, as asked.\n\nSign in with: ${signInWith}\nNew password: ${password}\n\nIt works for ${TEMP_PASSWORD_HOURS} hours. Your old password also still works until you use this one. When you sign in with it, you will choose a password of your own.\n\nSign in at https://www.mmakf.in/my\n\nIf you did not ask for this, ignore this email: nothing has changed.\n\nModern Martial Arts Karate-Do Federation of India`,
    { db, priority: 'high', label: 'New password, emailed on request' }).catch(() => ({ sent: false }));
  if ((r as any).sent) await audit(db, user.id, 'emailed_new_password');
  return (r as any).sent ? 'sent' : 'not-sent';
}

/** The questions a signed-in person has set (keys only). */
export async function recoveryQuestionsSet(db: DB, userId: number): Promise<string[]> {
  return (await db.select({ k: s.securityAnswers.questionKey }).from(s.securityAnswers).where(eq(s.securityAnswers.userId, userId))).map((r: any) => r.k);
}

/** 4. Set (or replace) the two recovery questions of a signed-in person. */
export async function setRecoveryAnswers(db: DB, userId: number, answers: Array<{ key: unknown; answer: unknown }>) {
  const picked = answers.map((a) => ({ key: String(a.key ?? ''), answer: normAnswer(a.answer) }));
  if (picked.length !== 2 || picked[0].key === picked[1].key) throw new RecoveryError('two_questions', 'Choose two different questions.');
  for (const p of picked) {
    if (!RECOVERY_QUESTIONS.some((q) => q.key === p.key)) throw new RecoveryError('bad_question', 'Choose questions from the list.');
    if (p.answer.length < 2) throw new RecoveryError('short_answer', 'Each answer needs at least two letters or numbers.');
  }
  await db.delete(s.securityAnswers).where(eq(s.securityAnswers.userId, userId));
  for (const p of picked) {
    await db.insert(s.securityAnswers).values({ userId, questionKey: p.key, answerHash: await hashPassword(p.answer) });
  }
  await writeAudit(db, { principal: { userId, label: 'self', bindings: [] } } as any, { entityType: 'user', entityId: userId, action: 'update', newValue: { recoveryQuestionsSet: picked.map((p) => p.key) } }).catch(() => {});
}

/**
 * 4, continued. Two answers (and the date of birth, when the register holds
 * one) set a new password. Wrong answers count towards the same lock as wrong
 * passwords: five, and the account rests for fifteen minutes.
 */
export async function resetWithAnswers(
  db: DB, signIn: unknown, answers: Array<{ key: unknown; answer: unknown }>, dob: unknown, newPassword: string, now: Date = new Date(),
): Promise<boolean> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new RecoveryError('weak_password', problem);
  const user = await usable(db, signIn, now);
  if (!user) { await equalizeTiming(newPassword); return false; }
  const stored = await db.select().from(s.securityAnswers).where(eq(s.securityAnswers.userId, user.id));
  const given = answers.slice(0, 2).map((a) => ({ key: String(a.key ?? ''), answer: normAnswer(a.answer) }));
  let ok = stored.length === 2 && given.length === 2 && given[0].key !== given[1].key;
  for (const g of given) {
    const row = stored.find((r: any) => r.questionKey === g.key);
    const match = row ? await verifyPassword(g.answer, row.answerHash) : (await equalizeTiming(g.answer), false);
    ok = ok && match;
  }
  if (ok && user.personId) {
    const [p] = await db.select({ dob: s.persons.dob }).from(s.persons).where(eq(s.persons.id, user.personId)).limit(1);
    if (p?.dob && String(p.dob) !== String(dob ?? '').trim()) ok = false;
  }
  if (!ok) {
    const failed = (user.failedAttempts ?? 0) + 1;
    const lock = failed >= MAX_FAILED;
    await db.update(s.users).set({ failedAttempts: lock ? 0 : failed, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : user.lockedUntil, updatedAt: new Date() })
      .where(eq(s.users.id, user.id));
    return false;
  }
  await setPassword(db, user.id, newPassword);
  await audit(db, user.id, 'recovery_questions');
  return true;
}
