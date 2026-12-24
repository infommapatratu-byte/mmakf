// KIN Global Security: the hash chain of its audit, and the one change made
// outside the application, the first director (scripts/gsec-bootstrap.ts).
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
 */
export async function bootstrapFirstDirector(
  run: GsecRun,
  input: { email: unknown; displayName: unknown; operator: string },
  now = new Date(),
): Promise<{ staffId: number; bindingId: number; userId: number }> {
  const at = now.toISOString();
  await run(`SELECT pg_advisory_xact_lock(${GSEC_AUDIT_LOCK})`);
  const [dirs] = await run(DIRECTORS_IN_FORCE, [at]);
  if (Number(dirs?.n ?? 0) > 0) throw new GsecError('already_bootstrapped', 'A director is already in force; directors are now made inside the security administration.');
  const email = String(input.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new GsecError('bad_email', 'Give the email address of the director’s account.');
  if (!isKinStaffEmail(email)) throw new GsecError('not_kin_email', `The director’s account must use a ${kinStaffAddress()} address. Make that account at www.mmakf.in/register, then name it.`);
  const [user] = await run('SELECT id FROM users WHERE lower(email) = $1 LIMIT 1', [email]);
  if (!user) throw new GsecError('no_account', 'No account uses that email. Use the email of an account that signs in at karate.net.in (accounts are made at www.mmakf.in/register, or by an operator with npm run user:create).');
  const name = String(input.displayName ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (name.length < 2) throw new GsecError('name_required', 'Give the director’s name.');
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
    at: now, actorUserId: null,
    actorLabel: `operator:${String(input.operator).replace(/[^\w.@-]/g, '').slice(0, 60) || 'unknown'}`,
    action: 'director.bootstrap', entity: 'gsec_bindings', entityRef: String(bindingId), detail: { staffId, userId },
  };
  await run(
    `INSERT INTO gsec_audit (at, actor_user_id, actor_label, action, entity, entity_ref, detail, prev_hash, hash)
     VALUES ($1::timestamptz, NULL, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [at, row.actorLabel, row.action, row.entity, row.entityRef, JSON.stringify(row.detail), prev, gsecRowHash(prev, row)],
  );
  return { staffId, bindingId, userId };
}
