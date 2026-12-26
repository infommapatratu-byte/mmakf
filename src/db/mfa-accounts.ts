// Two-step sign-in (TOTP) for accounts, built on src/lib/mfa.ts.
//
// Owner's security directive, 6 December 2026: "Mandatory MFA for privileged
// accounts." src/lib/mfa.ts had the algorithm since Q-27 but nothing used it,
// so every administrator, the super administrator included, signed in with a
// password alone. This file is the door:
//   · setting up: a secret sealed (AES-256-GCM, src/db/integration-settings.ts)
//     and bound to the account, confirmed by a code from the app, then ten
//     one-use recovery codes shown once and stored only as hashes;
//   · signing in: once set up, every password sign-in also needs a current
//     code (or a recovery code); a code is accepted once, and five wrong codes
//     lock the account for fifteen minutes, as five wrong passwords do;
//   · enforcing: an account holding a role in MFA_FLOOR_ROLES (or a role the
//     MFA_REQUIRED_SCOPE policy names) keeps those roles' permissions only once
//     two-step sign-in is set up — src/db/users.ts resolvePrincipal() withholds
//     them until then, on the server, for every page and API alike;
//   · recovering: a super administrator can reset another account's two-step
//     sign-in (audited, every session ended); scripts/mfa-reset.ts is the
//     documented break-glass for the operator with database access.
// Setting up or resetting ends every other session of the account.
import { eq, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import type { DB } from '@/db';
import * as s from '@/db/schema';
import { beginEnrolment, verifyTotp, totp, hashRecoveryCode, consumeRecoveryCode, mfaRequirement, MfaError } from '@/lib/mfa';
import { sealValue, openValue } from '@/db/integration-settings';
import { canAnywhere, type Principal } from '@/lib/rbac';
import { GSEC_MEMBER_RESET_REFUSAL, isGsecMember } from '@/db/gsec-guard';

/** Roles that always need two-step sign-in, whatever MFA_REQUIRED_SCOPE says. */
export const MFA_FLOOR_ROLES = [
  'SUPER_ADMIN', 'FEDERATION_ADMIN', 'FINANCE_OFFICER', 'HR_OFFICER', 'SAFEGUARDING_OFFICER',
  'MEDICAL_OFFICER', 'HIRING_APPROVER', 'KIN_ADMIN',
] as const;

/** Does holding this role require two-step sign-in? */
export function roleNeedsMfa(role: string): boolean {
  return (MFA_FLOOR_ROLES as readonly string[]).includes(role) || mfaRequirement([role]).required;
}

const sealName = (userId: number) => `mfa-secret:${userId}`;
const PERIOD = 30;
const MAX_WRONG = 5;
const LOCK_MINUTES = 15;

async function userRow(db: DB, userId: number) {
  const [row] = await db.select().from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!row) throw new MfaError('no_account', 'That account no longer exists.');
  return row as any;
}

/** Has this account finished setting up two-step sign-in? Throws on a database fault: callers fail closed. */
export async function mfaEnrolled(db: DB, userId: number): Promise<boolean> {
  const [row] = await db.select({ at: s.users.mfaEnrolledAt }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  return Boolean(row?.at);
}

/** Does the account hold a role that requires two-step sign-in (active bindings)? */
export async function holdsMfaRole(db: DB, userId: number): Promise<boolean> {
  const rows = await db.select({ role: s.roleBindings.role }).from(s.roleBindings)
    .where(sql`${s.roleBindings.userId} = ${userId} AND ${s.roleBindings.status} = 'active'`);
  return rows.some((r: any) => roleNeedsMfa(String(r.role)));
}

export interface MfaStatus { enrolled: boolean; pending: boolean; enrolledAt: string | null; recoveryLeft: number; required: boolean }

export async function mfaStatus(db: DB, userId: number): Promise<MfaStatus> {
  const row = await userRow(db, userId);
  const roles = (await db.select({ role: s.roleBindings.role }).from(s.roleBindings)
    .where(sql`${s.roleBindings.userId} = ${userId} AND ${s.roleBindings.status} = 'active'`)).map((r: any) => String(r.role));
  const hashes = Array.isArray(row.mfaRecoveryHashes) ? row.mfaRecoveryHashes : [];
  return {
    enrolled: Boolean(row.mfaEnrolledAt),
    pending: !row.mfaEnrolledAt && Boolean(row.mfaSecretEncrypted),
    enrolledAt: row.mfaEnrolledAt ? new Date(row.mfaEnrolledAt).toISOString() : null,
    recoveryLeft: row.mfaEnrolledAt ? hashes.length : 0,
    required: roles.some(roleNeedsMfa),
  };
}

/** Step 1: a new secret for the authenticator app. Replaces any unfinished set-up; refuses if already set up. */
export async function startMfaEnrolment(db: DB, userId: number): Promise<{ secret: string; otpauthUri: string }> {
  const row = await userRow(db, userId);
  if (row.mfaEnrolledAt) throw new MfaError('already_enrolled', 'Two-step sign-in is already set up on this account.');
  const e = beginEnrolment(String(row.email), 'MMAKF');
  await db.update(s.users).set({ mfaSecretEncrypted: sealValue(sealName(userId), e.secret), mfaRecoveryHashes: null, updatedAt: new Date() } as any)
    .where(eq(s.users.id, userId));
  return { secret: e.secret, otpauthUri: e.otpauthUri };
}

function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => crypto.randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})/, '$1-'));
}

/**
 * Step 2: the first code from the app confirms the secret. Returns the ten
 * recovery codes, shown once. Every session of the account ends, this one too.
 */
export async function confirmMfaEnrolment(db: DB, userId: number, code: unknown, now = new Date()): Promise<{ recoveryCodes: string[] }> {
  const row = await userRow(db, userId);
  if (row.mfaEnrolledAt) throw new MfaError('already_enrolled', 'Two-step sign-in is already set up on this account.');
  const secret = row.mfaSecretEncrypted ? openValue(sealName(userId), String(row.mfaSecretEncrypted)) : null;
  if (!secret) throw new MfaError('not_started', 'Start the set-up again: no secret is waiting for this account.');
  if (!verifyTotp(secret, String(code ?? ''), now)) {
    throw new MfaError('code_rejected', 'That code was not accepted. Check that your phone shows the right time, then enter the next code.');
  }
  const recoveryCodes = newRecoveryCodes();
  await db.update(s.users).set({
    mfaEnrolledAt: now, mfaLastUsedAt: now, mfaRecoveryHashes: recoveryCodes.map(hashRecoveryCode),
    sessionEpoch: sql`${s.users.sessionEpoch} + 1`, updatedAt: now,
  } as any).where(eq(s.users.id, userId));
  return { recoveryCodes };
}

/** The time step a code belongs to, within one step either side; null when none matches. */
function matchedStep(secret: string, code: string, now: Date): number | null {
  const step = Math.floor(now.getTime() / 1000 / PERIOD);
  for (const d of [0, -1, 1]) {
    if (totp(secret, new Date((step + d) * PERIOD * 1000)) === code) return step + d;
  }
  return null;
}

export type LoginCodeResult = { ok: true; method: 'totp' | 'recovery'; recoveryLeft: number } | { ok: false; locked: boolean };

/**
 * Check the code given at sign-in. A code from the app is accepted once (a
 * replayed code within its window is refused); a recovery code is consumed.
 * Wrong codes count toward the same fifteen-minute lock as wrong passwords.
 */
export async function verifyLoginCode(db: DB, userId: number, code: unknown, now = new Date()): Promise<LoginCodeResult> {
  const row = await userRow(db, userId);
  if (!row.mfaEnrolledAt) return { ok: true, method: 'totp', recoveryLeft: 0 };
  const given = String(code ?? '').trim().replace(/\s/g, '');
  const secret = row.mfaSecretEncrypted ? openValue(sealName(userId), String(row.mfaSecretEncrypted)) : null;
  if (secret && /^\d{6}$/.test(given)) {
    const step = matchedStep(secret, given, now);
    const lastStep = row.mfaLastUsedAt ? Math.floor(new Date(row.mfaLastUsedAt).getTime() / 1000 / PERIOD) : -1;
    if (step != null && step > lastStep) {
      await db.update(s.users).set({ mfaLastUsedAt: new Date(step * PERIOD * 1000), failedAttempts: 0 } as any).where(eq(s.users.id, userId));
      const left = Array.isArray(row.mfaRecoveryHashes) ? row.mfaRecoveryHashes.length : 0;
      return { ok: true, method: 'totp', recoveryLeft: left };
    }
  } else if (given.length >= 10) {
    const r = consumeRecoveryCode(given, Array.isArray(row.mfaRecoveryHashes) ? row.mfaRecoveryHashes : []);
    if (r.ok) {
      await db.update(s.users).set({ mfaRecoveryHashes: r.remaining, failedAttempts: 0 } as any).where(eq(s.users.id, userId));
      return { ok: true, method: 'recovery', recoveryLeft: r.remaining.length };
    }
  }
  const failed = (row.failedAttempts ?? 0) + 1;
  const lock = failed >= MAX_WRONG;
  await db.update(s.users).set({
    failedAttempts: lock ? 0 : failed,
    ...(lock ? { lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) } : {}),
  } as any).where(eq(s.users.id, userId));
  return { ok: false, locked: lock };
}

/**
 * Emergency: clear another account's two-step sign-in so it can be set up
 * again, and end every session of that account. A super administrator only;
 * written to the audit trail by the caller.
 */
export async function resetMfa(db: DB, principal: Principal, targetUserId: number): Promise<void> {
  if (!principal || !principal.bindings.some((b) => b.role === 'SUPER_ADMIN' && (!b.status || b.status === 'active'))) {
    throw new MfaError('forbidden', 'Only a super administrator can reset two-step sign-in.');
  }
  if (principal.userId === targetUserId) throw new MfaError('own_account', 'Another super administrator must reset your own two-step sign-in.');
  await userRow(db, targetUserId);
  // A member of KIN Global Security's directory: only the owner's script resets
  // it (src/db/gsec-guard.ts), so a super administrator cannot take it over.
  if (await isGsecMember(db, targetUserId)) throw new MfaError('gsec_member', GSEC_MEMBER_RESET_REFUSAL);
  await db.update(s.users).set({
    mfaSecretEncrypted: null, mfaEnrolledAt: null, mfaRecoveryHashes: null, mfaLastUsedAt: null,
    sessionEpoch: sql`${s.users.sessionEpoch} + 1`, updatedAt: new Date(),
  } as any).where(eq(s.users.id, targetUserId));
}

/** Who may read the two-step coverage report. */
export const canSeeMfaCoverage = (p: Principal | null) => Boolean(p && canAnywhere(p, 'audit:read'));
