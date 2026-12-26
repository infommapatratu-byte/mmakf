// KIN Global Security: the security directory, its gate and its audit chain
// (owner's directive, 24 December 2026, Sections 22, 27 and 34).
//
// Three rules shape this file.
//
//  1. SEPARATE AUTHORITY. Access comes only from an active row in
//     gsec_bindings for an active member of gsec_staff. Nothing in
//     role_bindings (src/lib/rbac.ts), SUPER_ADMIN included, is read here, so
//     no federation or KIN administrator gains anything by their role.
//  2. TWO-STEP ALWAYS, AND AGAIN FOR WHAT MATTERS. Every member needs
//     two-step sign-in set up before the gate opens; granting or revoking a
//     role and offboarding a person also need a fresh code at the time.
//  3. TAMPER-EVIDENT. Every change is written to gsec_audit in the same
//     transaction as the change, each row carrying the hash of the one before
//     (append-only by trigger), so an edit or a removal anywhere breaks the
//     chain where it happened.
//
// No confidential text goes into the audit: references and field names only.
// The first director is made by scripts/gsec-bootstrap.ts
// (bootstrapFirstDirector, src/lib/gsec/audit-chain.ts).
import { and, asc, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { DB } from '@/db';
import * as s from '@/db/schema';
import { mfaEnrolled, verifyLoginCode } from '@/db/mfa-accounts';
import { GSEC_ROLES, actionsOf, isGsecRole, type GsecAction, type GsecRole } from '@/lib/gsec/roles';
import { GsecError, GSEC_AUDIT_GENESIS, GSEC_AUDIT_LOCK, gsecRowHash, bootstrapFirstDirector } from '@/lib/gsec/audit-chain';
import { isKinStaffEmail, kinStaffAddress } from '@/lib/kin-staff-email';

export { GsecError, bootstrapFirstDirector, GSEC_ROLES };

// ─── The gate ──────────────────────────────────────────────────────────────

/**
 * not_kin_email: the account signed in is not one of KIN's own name@karate.net.in
 * accounts (src/lib/kin-staff-email.ts). Asked before the directory is read, so
 * the answer depends only on the person's own address and says nothing about
 * who is in the directory.
 */
export type GsecDenial = 'signed_out' | 'not_kin_email' | 'not_staff' | 'suspended' | 'no_role' | 'mfa_required';
export type GsecAccess =
  | { ok: true; userId: number; staffId: number; displayName: string; roles: GsecRole[]; actions: Set<GsecAction> }
  | { ok: false; reason: GsecDenial };

interface IdentityLike { via?: string | null; principal?: { userId: number | null } | null }

const inForce = (now: Date) => and(isNull(s.gsecBindings.revokedAt), or(isNull(s.gsecBindings.expiresAt), gt(s.gsecBindings.expiresAt, now)));

/** Roles of a staff member that are in force now: not revoked, not expired, known. */
async function rolesInForce(db: DB, staffId: number, now: Date): Promise<GsecRole[]> {
  const rows = await db.select({ role: s.gsecBindings.role }).from(s.gsecBindings).where(and(eq(s.gsecBindings.staffId, staffId), inForce(now)));
  return [...new Set(rows.map((r: any) => String(r.role)).filter(isGsecRole))] as GsecRole[];
}

/**
 * May this signed-in person use the security administration, and with what?
 * Fails closed: a database fault throws, and callers answer 503, never "yes".
 */
export async function gsecAccess(db: DB, identity: IdentityLike | null, now = new Date()): Promise<GsecAccess> {
  const userId = identity?.via === 'user' ? identity.principal?.userId ?? null : null;
  if (!userId) return { ok: false, reason: 'signed_out' };
  const [account] = await db.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!isKinStaffEmail(account?.email)) return { ok: false, reason: 'not_kin_email' };
  const [staff] = await db.select().from(s.gsecStaff).where(eq(s.gsecStaff.userId, userId)).limit(1);
  if (!staff || staff.status === 'offboarded') return { ok: false, reason: 'not_staff' };
  if (staff.status !== 'active') return { ok: false, reason: 'suspended' };
  const roles = await rolesInForce(db, staff.id, now);
  if (!roles.length) return { ok: false, reason: 'no_role' };
  if (!(await mfaEnrolled(db, userId))) return { ok: false, reason: 'mfa_required' };
  return { ok: true, userId, staffId: staff.id, displayName: staff.displayName, roles, actions: actionsOf(roles) };
}

type Allowed = Extract<GsecAccess, { ok: true }>;

export function gsecCan(access: GsecAccess | null | undefined, action: GsecAction): access is Allowed {
  return Boolean(access && access.ok && access.actions.has(action));
}

function need(actor: GsecAccess, action: GsecAction): asserts actor is Allowed {
  if (!gsecCan(actor, action)) throw new GsecError('forbidden', 'Your security role does not allow this.');
}
/** The same check, for the security area's other modules (src/db/gsec-public.ts). */
export const gsecNeed: (actor: GsecAccess, action: GsecAction) => asserts actor is Allowed = need;

/**
 * A fresh code from the authenticator app (or a recovery code) for a
 * sensitive change. Checked before the change's transaction opens, so a wrong
 * code is counted toward the lock even though nothing else is written.
 */
async function stepUp(db: DB, actor: Allowed, code: unknown, now: Date) {
  if (!(await mfaEnrolled(db, actor.userId))) throw new GsecError('mfa_required', 'Set up two-step sign-in first.');
  const [u] = await db.select({ lockedUntil: s.users.lockedUntil }).from(s.users).where(eq(s.users.id, actor.userId)).limit(1);
  if (u?.lockedUntil && new Date(u.lockedUntil) > now) throw new GsecError('locked', 'Too many wrong codes: the account is locked for fifteen minutes.');
  const r = await verifyLoginCode(db, actor.userId, code, now);
  if (!r.ok) throw new GsecError(r.locked ? 'locked' : 'bad_code', r.locked ? 'Too many wrong codes: the account is locked for fifteen minutes.' : 'That code is not right, or has been used. Enter the current code from your authenticator app.');
}
/** A fresh code for a sensitive change in another security module. */
export const gsecStepUp = (db: DB, actor: Allowed, code: unknown, now: Date) => stepUp(db, actor, code, now);

// ─── The audit chain ───────────────────────────────────────────────────────

export interface GsecAuditEntry { actorUserId: number | null; actorLabel: string; action: string; entity: string; entityRef?: string | null; detail?: Record<string, unknown> }

/** Append inside an open transaction: the advisory lock holds until it commits; the unique predecessor index backs it up. */
async function appendIn(tx: DB, e: GsecAuditEntry, now: Date) {
  await tx.execute(sql`select pg_advisory_xact_lock(${sql.raw(String(GSEC_AUDIT_LOCK))})`);
  const [last] = await tx.select({ hash: s.gsecAudit.hash }).from(s.gsecAudit).orderBy(desc(s.gsecAudit.id)).limit(1);
  const prev = last?.hash ?? GSEC_AUDIT_GENESIS;
  const row = { at: now, actorUserId: e.actorUserId, actorLabel: e.actorLabel, action: e.action, entity: e.entity, entityRef: e.entityRef ?? null, detail: e.detail ?? {} };
  const [inserted] = await tx.insert(s.gsecAudit).values({ ...row, prevHash: prev, hash: gsecRowHash(prev, row) }).returning();
  return inserted;
}

/** Append one row to the chain, on its own. */
export async function appendGsecAudit(db: DB, e: GsecAuditEntry, now = new Date()) {
  return db.transaction((tx: DB) => appendIn(tx, e, now));
}

/** Walk the chain from the start. Returns where it first breaks, if it does. */
export async function verifyGsecAudit(db: DB): Promise<{ ok: boolean; checked: number; brokenAtId: number | null }> {
  const rows = await db.select().from(s.gsecAudit).orderBy(asc(s.gsecAudit.id));
  let prev = GSEC_AUDIT_GENESIS;
  for (const r of rows as any[]) {
    const expect = gsecRowHash(prev, { at: new Date(r.at), actorUserId: r.actorUserId ?? null, actorLabel: r.actorLabel, action: r.action, entity: r.entity, entityRef: r.entityRef ?? null, detail: r.detail ?? {} });
    if (r.prevHash !== prev || r.hash !== expect) return { ok: false, checked: rows.length, brokenAtId: Number(r.id) };
    prev = r.hash;
  }
  return { ok: true, checked: rows.length, brokenAtId: null };
}

const audit = (tx: DB, actor: Allowed, action: string, entity: string, entityRef: string | number | null, detail: Record<string, unknown>, now: Date) =>
  appendIn(tx, { actorUserId: actor.userId, actorLabel: `gsec:${actor.staffId}`, action, entity, entityRef: entityRef == null ? null : String(entityRef), detail }, now);
/** Append a staff action to the chain inside the caller's transaction. References and field names only, never what anyone wrote. */
export const gsecAuditIn = audit;

// ─── The directory ─────────────────────────────────────────────────────────

const reasonOf = (v: unknown) => {
  const r = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (r.length < 5) throw new GsecError('reason_required', 'Give a reason of at least a few words; it is kept with the change.');
  return r.slice(0, 300);
};

async function userByEmail(db: DB, email: unknown) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new GsecError('bad_email', 'Enter the email address of the person’s account.');
  if (!isKinStaffEmail(e)) throw new GsecError('not_kin_email', `Only ${kinStaffAddress()} accounts can be added.`);
  const [u] = await db.select({ id: s.users.id, email: s.users.email }).from(s.users).where(sql`lower(${s.users.email}) = ${e}`).limit(1);
  if (!u) throw new GsecError('no_account', 'No account uses that email yet. A super administrator makes it first, as a KIN employee account; then add the person here.');
  return u;
}

async function staffRow(db: DB, staffId: unknown) {
  const id = Number(staffId);
  const [row] = Number.isInteger(id) && id > 0 ? await db.select().from(s.gsecStaff).where(eq(s.gsecStaff.id, id)).limit(1) : [];
  if (!row) throw new GsecError('no_staff', 'That person is not in the security directory.');
  return row as any;
}

async function activeDirectors(db: DB, now: Date): Promise<number[]> {
  const rows = await db.select({ staffId: s.gsecBindings.staffId }).from(s.gsecBindings)
    .innerJoin(s.gsecStaff, eq(s.gsecStaff.id, s.gsecBindings.staffId))
    .where(and(eq(s.gsecBindings.role, 'GSEC_DIRECTOR'), inForce(now), eq(s.gsecStaff.status, 'active')));
  return [...new Set<number>(rows.map((r: any) => Number(r.staffId)))];
}

/** Refuses to leave the directory without a director. Run again inside the transaction, under the audit lock, so two directors removing each other at once cannot both succeed. */
async function keepADirector(db: DB, staffId: number, now: Date) {
  const dirs = await activeDirectors(db, now);
  if (dirs.length <= 1 && dirs.includes(staffId)) throw new GsecError('last_director', 'This is the only director. Grant the role to another person first.');
}

/** Add a person (an existing account) to the directory, with no role yet. */
export async function enrolGsecStaff(db: DB, actor: GsecAccess, input: { email: unknown; displayName: unknown }, now = new Date()) {
  need(actor, 'gsec.staff:write');
  const u = await userByEmail(db, input.email);
  const name = String(input.displayName ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (name.length < 2) throw new GsecError('name_required', 'Enter the person’s name as it should appear in the directory.');
  const [existing] = await db.select().from(s.gsecStaff).where(eq(s.gsecStaff.userId, u.id)).limit(1);
  if (existing && existing.status !== 'offboarded') throw new GsecError('already', 'That person is already in the directory.');
  return db.transaction(async (tx: DB) => {
    const [row] = existing
      ? await tx.update(s.gsecStaff).set({ status: 'active', displayName: name, offboardedAt: null }).where(eq(s.gsecStaff.id, existing.id)).returning()
      : await tx.insert(s.gsecStaff).values({ userId: u.id, displayName: name, createdByUserId: actor.userId, createdAt: now }).returning();
    await audit(tx, actor, existing ? 'staff.reinstate' : 'staff.enrol', 'gsec_staff', row.id, { userId: u.id }, now);
    return row;
  });
}

/** Grant a role. Needs a fresh code; nobody grants to themselves. */
export async function grantGsecRole(db: DB, actor: GsecAccess, input: { staffId: unknown; role: unknown; reason: unknown; expiresAt?: unknown; code: unknown }, now = new Date()) {
  need(actor, 'gsec.access:grant');
  if (!isGsecRole(input.role)) throw new GsecError('bad_role', 'Choose a role from the list.');
  const role = input.role;
  const reason = reasonOf(input.reason);
  const target = await staffRow(db, input.staffId);
  if (target.userId === actor.userId) throw new GsecError('self_grant', 'Roles are granted by another director, never to yourself.');
  if (target.status !== 'active') throw new GsecError('not_active', 'That person is not active in the directory.');
  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    expiresAt = new Date(String(input.expiresAt));
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) throw new GsecError('bad_expiry', 'An end date must be in the future.');
  }
  if ((await rolesInForce(db, target.id, now)).includes(role)) throw new GsecError('already', 'That person already holds this role.');
  await stepUp(db, actor, input.code, now);
  return db.transaction(async (tx: DB) => {
    const [row] = await tx.insert(s.gsecBindings).values({ staffId: target.id, role, reason, grantedByUserId: actor.userId, grantedAt: now, expiresAt }).returning();
    await audit(tx, actor, 'role.grant', 'gsec_bindings', row.id, { staffId: target.id, role, expiresAt: expiresAt?.toISOString() ?? null }, now);
    return row;
  });
}

/** Revoke a role. Needs a fresh code; the last director's role cannot be revoked. */
export async function revokeGsecRole(db: DB, actor: GsecAccess, input: { bindingId: unknown; reason: unknown; code: unknown }, now = new Date()) {
  need(actor, 'gsec.access:grant');
  const reason = reasonOf(input.reason);
  const id = Number(input.bindingId);
  const [b] = Number.isInteger(id) && id > 0 ? await db.select().from(s.gsecBindings).where(eq(s.gsecBindings.id, id)).limit(1) : [];
  if (!b || b.revokedAt) throw new GsecError('no_binding', 'That role is not in force.');
  if (b.role === 'GSEC_DIRECTOR') await keepADirector(db, b.staffId, now);
  await stepUp(db, actor, input.code, now);
  return db.transaction(async (tx: DB) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${sql.raw(String(GSEC_AUDIT_LOCK))})`);
    if (b.role === 'GSEC_DIRECTOR') await keepADirector(tx, b.staffId, now);
    const [row] = await tx.update(s.gsecBindings).set({ revokedAt: now, revokedByUserId: actor.userId, revokeReason: reason })
      .where(and(eq(s.gsecBindings.id, b.id), isNull(s.gsecBindings.revokedAt))).returning();
    if (!row) throw new GsecError('no_binding', 'That role is not in force.');
    await audit(tx, actor, 'role.revoke', 'gsec_bindings', b.id, { staffId: b.staffId, role: b.role }, now);
    return row;
  });
}

/** Offboard: every role revoked, every session of the account ended. Needs a fresh code; not yourself, not the last director. */
export async function offboardGsecStaff(db: DB, actor: GsecAccess, input: { staffId: unknown; reason: unknown; code: unknown }, now = new Date()) {
  need(actor, 'gsec.staff:write');
  const reason = reasonOf(input.reason);
  const target = await staffRow(db, input.staffId);
  if (target.userId === actor.userId) throw new GsecError('self_offboard', 'Another director offboards you, never yourself.');
  if (target.status === 'offboarded') throw new GsecError('not_active', 'That person is already offboarded.');
  await keepADirector(db, target.id, now);
  await stepUp(db, actor, input.code, now);
  return db.transaction(async (tx: DB) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${sql.raw(String(GSEC_AUDIT_LOCK))})`);
    await keepADirector(tx, target.id, now);
    await tx.update(s.gsecBindings).set({ revokedAt: now, revokedByUserId: actor.userId, revokeReason: `Offboarded: ${reason}` })
      .where(and(eq(s.gsecBindings.staffId, target.id), isNull(s.gsecBindings.revokedAt)));
    const [row] = await tx.update(s.gsecStaff).set({ status: 'offboarded', offboardedAt: now }).where(eq(s.gsecStaff.id, target.id)).returning();
    // Every session of the account ends: the same mechanism as "sign out everywhere".
    await tx.update(s.users).set({ sessionEpoch: sql`coalesce(${s.users.sessionEpoch}, 0) + 1` } as any).where(eq(s.users.id, target.userId));
    await audit(tx, actor, 'staff.offboard', 'gsec_staff', target.id, { userId: target.userId }, now);
    return row;
  });
}

// ─── Reads (the admin pages) ───────────────────────────────────────────────

export interface GsecStaffView { id: number; displayName: string; email: string; status: string; mfa: boolean; roles: Array<{ bindingId: number; role: GsecRole; expiresAt: string | null }> }

export async function listGsecStaff(db: DB, actor: GsecAccess, now = new Date()): Promise<GsecStaffView[]> {
  need(actor, 'gsec.staff:read');
  const staff = await db.select({ id: s.gsecStaff.id, displayName: s.gsecStaff.displayName, status: s.gsecStaff.status, email: s.users.email, mfaAt: s.users.mfaEnrolledAt })
    .from(s.gsecStaff).innerJoin(s.users, eq(s.users.id, s.gsecStaff.userId)).orderBy(asc(s.gsecStaff.displayName));
  const binds = await db.select().from(s.gsecBindings).where(inForce(now));
  return staff.map((r: any) => ({
    id: r.id, displayName: r.displayName, email: r.email, status: r.status, mfa: Boolean(r.mfaAt),
    roles: binds.filter((b: any) => b.staffId === r.id && isGsecRole(b.role)).map((b: any) => ({ bindingId: b.id, role: b.role, expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null })),
  }));
}

export async function listGsecAudit(db: DB, actor: GsecAccess, limit = 200) {
  need(actor, 'gsec.audit:read');
  return db.select().from(s.gsecAudit).orderBy(desc(s.gsecAudit.id)).limit(Math.min(Math.max(limit, 1), 500));
}

/** The executive overview's figures, from the tables as they are: nothing invented, nothing seeded. */
export async function gsecOverview(db: DB, actor: GsecAccess, now = new Date()) {
  need(actor, 'gsec.overview:read');
  const [staff] = await db.select({ n: sql<number>`count(*)::int` }).from(s.gsecStaff).where(eq(s.gsecStaff.status, 'active'));
  const [roles] = await db.select({ n: sql<number>`count(*)::int` }).from(s.gsecBindings).where(inForce(now));
  const [auditRows] = await db.select({ n: sql<number>`count(*)::int` }).from(s.gsecAudit);
  return { activeStaff: Number(staff?.n ?? 0), rolesInForce: Number(roles?.n ?? 0), directors: (await activeDirectors(db, now)).length, auditRows: Number(auditRows?.n ?? 0) };
}
