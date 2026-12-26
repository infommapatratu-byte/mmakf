#!/usr/bin/env node
// Break-glass: reset an account's two-step sign-in from the command line.
//
//   npm run user:mfa-reset -- --email <address> --reason "why"
//
// For the one case the security centre cannot help with: no super
// administrator can sign in (the only one lost both phone and recovery codes).
// It needs the production DATABASE_URL, which only the operator holds (load it
// with scripts/db-session.ps1), so possessing this script grants nothing.
//
// It clears the account's two-step secret and recovery codes, ends every
// session, and writes the reset to the audit trail as 'recovery-cli' with the
// reason given. The account must set two-step sign-in up again at its next
// sign-in before any administrator permission works (src/db/mfa-accounts.ts).
// Nothing is deleted.
//
// It is the only way to reset the two-step sign-in of a member of KIN Global
// Security's directory (the security centre refuses one, src/db/gsec-guard.ts),
// and for a member the reset is written to the security audit chain as well.
import postgres from 'postgres';
import { tlsFor, tlsHint } from './db-tls.mjs';
import { appendGsecAuditRun, gsecMemberRun } from '../src/lib/gsec/audit-chain.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function sentenceArg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const words: string[] = [];
  for (let j = i + 1; j < process.argv.length; j += 1) {
    if (process.argv[j].startsWith('--')) break;
    words.push(process.argv[j]);
  }
  return words.join(' ').trim() || undefined;
}

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const email = (arg('email') || '').trim().toLowerCase();
const reason = (sentenceArg('reason') || '').slice(0, 500);
if (!email || !email.includes('@') || reason.length < 10) {
  console.error('Usage: npm run user:mfa-reset -- --email <address> --reason "why the reset is needed (at least 10 characters)"');
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15, ...tlsFor(url) });
try {
  const [found] = await sql`SELECT id, email, mfa_enrolled_at FROM users WHERE lower(email) = ${email} LIMIT 1`;
  if (!found) { console.error(`\nNo account has the email ${email}.\n`); process.exitCode = 1; }
  else {
    const member = await sql.begin(async (tx) => {
      await tx`
        UPDATE users SET mfa_secret_encrypted = NULL, mfa_enrolled_at = NULL, mfa_recovery_hashes = NULL,
          mfa_last_used_at = NULL, session_epoch = session_epoch + 1, updated_at = now()
        WHERE id = ${found.id}
      `;
      await tx`
        INSERT INTO audit_events (actor_label, entity_type, entity_id, action, new_value, reason)
        VALUES ('recovery-cli', 'user', ${String(found.id)}, 'update',
                ${tx.json({ email: found.email, mfaReset: true, wasEnrolled: Boolean(found.mfa_enrolled_at), sessionsRevoked: true })},
                ${reason})
      `;
      await tx`
        INSERT INTO security_events (kind, severity, user_id, detail)
        VALUES ('mfa_reset', 'high', ${found.id}, ${tx.json({ by: 'recovery-cli', reason })})
      `;
      // A member of KIN Global Security: the security audit records it too, by reference.
      const run = (text: string, params?: unknown[]) => tx.unsafe(text, (params ?? []) as any[]) as unknown as Promise<any[]>;
      const m = await gsecMemberRun(run, Number(found.id));
      if (m) await appendGsecAuditRun(run, { actorLabel: 'recovery-cli', action: 'account.reset', entity: 'users', entityRef: String(found.id), detail: { staffId: m.staffId, what: 'two-step sign-in' } });
      return m;
    });
    console.log(`
Two-step sign-in reset.
  Email   ${found.email}
Every session of the account has ended. At its next sign-in the account must
set two-step sign-in up again (at /my/security) before its administrator
permissions work. Recorded in the audit trail as recovery-cli.${member ? '\nThe account is in KIN Global Security: the reset is in its security audit too.' : ''}
`);
  }
} catch (err: any) {
  console.error(`\nFailed: ${err?.message ?? err}\n`);
  const hint = tlsHint(err);
  if (hint) console.error(hint);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
