#!/usr/bin/env node
// KIN Global Security: enrol the first director, from the command line.
//
//   npm run gsec:bootstrap -- --email <address> --name "Full Name" --operator <your name>
//
// Nothing in the existing roles gives access to the security administration,
// the super administrator included, so the first director has to be named by
// the owner, once. It needs the production DATABASE_URL, which only the
// operator holds (load it with scripts/db-session.ps1), so possessing this
// script grants nothing.
//
// The account must already exist, on the person's own name@karate.net.in
// (a super administrator makes it at www.mmakf.in/admin/accounts, as a KIN
// employee or KIN administrator account), and must set up two-step sign-in
// before the administration opens to it. The enrolment is the
// first row of the security audit, labelled with the operator's name. Refused
// once any director is in force: after that, directors are made inside
// /security/admin/people, by another director, with a fresh code.
// Prints the account's email and the new row numbers; never a secret.
import postgres from 'postgres';
import { tlsFor, tlsHint } from './db-tls.mjs';
import { bootstrapFirstDirector, GsecError } from '../src/lib/gsec/audit-chain.ts';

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
const name = sentenceArg('name') || '';
const operator = (arg('operator') || '').trim();
if (!email.includes('@') || name.length < 2 || operator.length < 2) {
  console.error('Usage: npm run gsec:bootstrap -- --email <address> --name "Full Name" --operator <your name>');
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15, ...tlsFor(url) });
try {
  const r = await sql.begin((tx) => bootstrapFirstDirector((text, params) => tx.unsafe(text, (params ?? []) as any[]) as unknown as Promise<any[]>, { email, displayName: name, operator }));
  console.log(`
First director enrolled.
  Account   ${email}
  Staff     #${r.staffId}
  Role      #${r.bindingId} (director)
The administration opens at https://www.karate.net.in/security/admin once the
account has two-step sign-in: set it up at https://www.karate.net.in/security,
then sign in again.
Recorded as the first row of the security audit, by operator:${operator}.
`);
} catch (err: any) {
  if (err instanceof GsecError) console.error(`\nRefused: ${err.message}\n`);
  else {
    console.error(`\nFailed: ${err?.message ?? err}\n`);
    const hint = tlsHint(err);
    if (hint) console.error(hint);
  }
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
