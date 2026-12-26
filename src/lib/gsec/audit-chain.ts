// KIN Global Security: the hash chain of its audit, and the changes made
// outside the application: the first director (scripts/gsec-bootstrap.ts), and
// the owner's break-glass resets of a member's password or two-step sign-in
// (scripts/reset-password.ts, scripts/mfa-reset.ts), the only way a member's
// credentials are reset (src/db/gsec-guard.ts).
//
// Plain TypeScript with no path aliases, so the owner-run script and the
// application share one definition of a row's hash: a row written by either
// verifies with verifyGsecAudit (src/db/gsec.ts).
import crypto from 'node:crypto';
import { isKinStaffEmail, kinStaffAddress } from '../kin-staff-email.ts';

// No parameter properties: Node runs this file with its types stripped (scripts/gsec-bootstrap.ts).
export class GsecError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export const GSEC_AUDIT_GENESIS = '0'.repeat(64);
/** pg_advisory_xact_lock key that serialises appends to gsec_audit. */
export const GSEC_AUDIT_LOCK = 7314501;

/** JSON with keys in a fixed order at every level, so the stored jsonb (which reorders keys) hashes the same. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

export interface GsecChainRow { at: Date; actorUserId: number | null; actorLabel: string; action: string; entity: string; entityRef: string | null; detail: unknown }

export function gsecRowHash(prev: string, r: GsecChainRow): string {
  const body = canonical({ prev, at: r.at.toISOString(), actor: r.actorUserId, label: r.actorLabel, action: r.action, entity: r.entity, ref: r.entityRef, detail: r.detail ?? {} });
  return crypto.createHash('sha256').update(body).digest('hex');
}

/** Runs one parameterised statement inside the caller's transaction and returns its rows. */
export type GsecRun = (text: string, params?: unknown[]) => Promise<any[]>;

/** Is this account in the security directory, and not offboarded? For the owner's scripts. */
export async function gsecMemberRun(run: GsecRun, userId: number): Promise<{ staffId: number } | null> {
  const [row] = await run(`SELECT id FROM gsec_staff WHERE user_id = $1 AND status <> 'offboarded' LIMIT 1`, [userId]);
  return row ? { staffId: Number(row.id) } : null;
}

/**
 * Append one row to the chain from a script that holds the database itself.
 * Call inside the caller's transaction, after the change it records: it takes
 * the chain's lock, as the application does, so the row follows the last one
 * and verifies with verifyGsecAudit (src/db/gsec.ts). References only.
 */
export async function appendGsecAuditRun(
  run: GsecRun,
  e: { actorLabel: string; action: string; entity: string; entityRef: string | null; detail: Record<string, unknown> },
  now = new Date(),
): Promise<void> {
  await run(`SELECT pg_advisory_xact_lock(${GSEC_AUDIT_LOCK})`);
  const [last] = await run('SELECT hash FROM gsec_audit ORDER BY id DESC LIMIT 1');
  const prev = last?.hash ?? GSEC_AUDIT_GENESIS;
  const row: GsecChainRow = { at: now, actorUserId: null, actorLabel: e.actorLabel, action: e.action, entity: e.entity, entityRef: e.entityRef, detail: e.detail };
  await run(
    `INSERT INTO gsec_audit (at, actor_user_id, actor_label, action, entity, entity_ref, detail, prev_hash, hash)
     VALUES ($1::timestamptz, NULL, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [now.toISOString(), row.actorLabel, row.action, row.entity, row.entityRef, JSON.stringify(row.detail), prev, gsecRowHash(prev, row)],
  );
}

/** The SQL that counts directors in force; shared so the script and the application agree. */
const DIRECTORS_IN_FORCE = `
  SELECT count(DISTINCT b.staff_id)::int AS n
    FROM gsec_bindings b JOIN gsec_staff st ON st.id = b.staff_id
   WHERE b.role = 'GSEC_DIRECTOR' AND b.revoked_at IS NULL
     AND (b.expires_at IS NULL OR b.expires_at > $1::timestamptz) AND st.status = 'active'`;

/**
 * The first director. Call inside a transaction. Refused once any director is
 * in force: after that, directors are made only in the security
 * administration, with its codes and audit. Dates travel as ISO text and are
 * cast in SQL, so the same statements run on postgres.js and on PGlite.
 *
 * With createAccount, an address that has no account yet gets one here: a KIN
 * employee's account (no role) with NO password, so nobody, the operator
 * included, can sign in with it until the holder of that mailbox chooses a
 * password with a link from https://www.karate.net.in/recover. Only asked for
 * explicitly (deploy.ps1 -GsecCreateAccount), so a mistyped address is refused
 * rather than made into the only director.
 */
export async function bootstrapFirstDirector(
  run: GsecRun,
  input: { email: unknown; displayName: unknown; operator: string; createAccount?: boolean },
  now = new Date(),
): Promise<{ staffId: number; bindingId: number; userId: number; accountMade: boolean }> {
  const at = now.toISOString();
  const actorLabel = `operator:${String(input.operator).replace(/[^\w.@-]/g, '').slice(0, 60) || 'unknown'}`;
  await run(`SELECT pg_advisory_xact_lock(${GSEC_AUDIT_LOCK})`);
  const [dirs] = await run(DIRECTORS_IN_FORCE, [at]);
  if (Number(dirs?.n ?? 0) > 0) throw new GsecError('already_bootstrapped', 'A director is already in force; directors are now made inside the security administration.');
  const email = String(input.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new GsecError('bad_email', 'Give the email address of the director’s account.');
  if (!isKinStaffEmail(email)) throw new GsecError('not_kin_email', `The director’s account must use a ${kinStaffAddress()} address.`);
  const name = String(input.displayName ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (name.length < 2) throw new GsecError('name_required', 'Give the director’s name.');
  let [user] = await run('SELECT id FROM users WHERE lower(email) = $1 LIMIT 1', [email]);
  let accountMade = false;
  if (!user) {
    if (!input.createAccount) throw new GsecError('no_account', 'No account uses that email yet. Make it first: a super administrator, at www.mmakf.in/admin/accounts, creates a KIN employee (or KIN administrator) account for that address. Or name the director again asking for the account to be made with it (deploy.ps1 -GsecCreateAccount), with no password: its holder chooses one at https://www.karate.net.in/recover.');
    // Sign-in accepts a sign-in name, current or old, as well as an email: the
    // address must be no other account's.
    const [taken] = await run('SELECT 1 AS x FROM users WHERE lower(username) = $1 UNION ALL SELECT 1 AS x FROM sign_in_aliases WHERE lower(address) = $1 LIMIT 1', [email]);
    if (taken) throw new GsecError('address_taken', 'That address is another account’s sign-in name. Name the director by their own address.');
    [user] = await run(
      `INSERT INTO users (email, password_hash, status, must_change_password, created_at, updated_at)
       VALUES ($1, NULL, 'active', 'no', $2::timestamptz, $2::timestamptz) RETURNING id`,
      [email, at],
    );
    // In the office's audit too, where every other account's making is.
    await run(
      `INSERT INTO audit_events (at, actor_user_id, actor_label, entity_type, entity_id, action, new_value)
       VALUES ($1::timestamptz, NULL, $2, 'user', $3, 'create', $4::jsonb)`,
      [at, actorLabel, String(user.id), JSON.stringify({ email, signInId: null, type: 'kin_employee', personId: null, passwordSet: false, via: 'gsec-bootstrap' })],
    );
    accountMade = true;
  }
  const userId = Number(user.id);
  const [existing] = await run('SELECT id FROM gsec_staff WHERE user_id = $1', [userId]);
  const [staff] = existing
    ? await run(`UPDATE gsec_staff SET status = 'active', display_name = $2, offboarded_at = NULL WHERE id = $1 RETURNING id`, [Number(existing.id), name])
    : await run('INSERT INTO gsec_staff (user_id, display_name, created_at) VALUES ($1, $2, $3::timestamptz) RETURNING id', [userId, name, at]);
  const staffId = Number(staff.id);
  const [binding] = await run(
    `INSERT INTO gsec_bindings (staff_id, role, reason, granted_at) VALUES ($1, 'GSEC_DIRECTOR', $2, $3::timestamptz) RETURNING id`,
    [staffId, 'First director, enrolled by the owner (scripts/gsec-bootstrap.ts)', at],
  );
  const bindingId = Number(binding.id);
  const [last] = await run('SELECT hash FROM gsec_audit ORDER BY id DESC LIMIT 1');
  const prev = last?.hash ?? GSEC_AUDIT_GENESIS;
  const row: GsecChainRow = {
    at: now, actorUserId: null, actorLabel,
    action: 'director.bootstrap', entity: 'gsec_bindings', entityRef: String(bindingId),
    detail: accountMade ? { staffId, userId, accountMade: true } : { staffId, userId },
  };
  await run(
    `INSERT INTO gsec_audit (at, actor_user_id, actor_label, action, entity, entity_ref, detail, prev_hash, hash)
     VALUES ($1::timestamptz, NULL, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [at, row.actorLabel, row.action, row.entity, row.entityRef, JSON.stringify(row.detail), prev, gsecRowHash(prev, row)],
  );
  return { staffId, bindingId, userId, accountMade };
}
