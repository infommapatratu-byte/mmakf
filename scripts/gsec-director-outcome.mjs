#!/usr/bin/env node
// Did the deploy name KIN Global Security's first director?
//
// scripts/deploy.ps1 -GsecFirstDirector <name@karate.net.in> hands the address
// to Vercel's build, where scripts/migrate-on-deploy.mjs runs
// scripts/gsec-bootstrap.ts against the production database. The person
// deploying never sees that build's log, so a refusal ("No account uses that
// email") looked exactly like success. deploy.ps1 now runs this after the live
// site reports the new commit: it reads the build log with the Vercel CLI and
// prints one short answer. It only reports; it never fails the deploy.
//
//   node scripts/gsec-director-outcome.mjs [deployment URL or host] [--global-config <folder>]
//
// The host defaults to www.mmakf.in, the alias of the live deployment.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STEP = '[migrate-on-deploy] naming the first KIN Global Security director.';
const NAMED = '[migrate-on-deploy] first director named.';
const NOT_NAMED = '[migrate-on-deploy] first director NOT named';

/**
 * What a build log says about the director step: whether it ran, whether the
 * director was named, the account, whether that account was made in the step
 * (with no password yet), and the refusal's reason. Log lines may
 * carry a timestamp in front; only the lines between the step's start and its
 * result are read, so nothing else in the build can be mistaken for them.
 */
export function directorOutcome(log) {
  const lines = String(log ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(STEP));
  if (start < 0) return { ran: false, named: false, account: null, made: false, reason: null };
  let end = lines.findIndex((l, i) => i > start && (l.includes(NAMED) || l.includes(NOT_NAMED)));
  if (end < 0) end = lines.length;
  const step = lines.slice(start + 1, end);
  const named = end < lines.length && lines[end].includes(NAMED);
  const account = step.map((l) => /\bAccount\s{2,}(\S+@\S+)\s*$/.exec(l)?.[1]).find(Boolean) ?? null;
  const made = step.some((l) => /\bMade now\s{2,}/.test(l));
  const reason = step.map((l) => /\b(?:Refused|Failed):\s*(.+?)\s*$/.exec(l)?.[1]).find(Boolean) ?? null;
  return { ran: true, named, account, made: named && made, reason };
}

/** The answer, in a few lines, for the person who deployed. */
export function describeOutcome(o, { readable = true, target = 'www.mmakf.in' } = {}) {
  if (o.named && o.made) {
    return [
      `KIN Global Security: first director named${o.account ? ` (${o.account})` : ''}; the account was made now, with no password yet.`,
      `  Next: at https://www.karate.net.in/recover, "Email me a link" for ${o.account ?? 'that address'} and choose the password with it;`,
      '  then sign in at https://www.karate.net.in/account/security and set up two-step sign-in,',
      '  then sign in again and open https://www.karate.net.in/security/admin.',
    ].join('\n');
  }
  if (o.named) {
    return [
      `KIN Global Security: first director named${o.account ? ` (${o.account})` : ''}.`,
      '  Next: sign in at https://www.karate.net.in/account/security and set up two-step sign-in,',
      '  then sign in again and open https://www.karate.net.in/security/admin.',
    ].join('\n');
  }
  if (o.ran) {
    return [
      'KIN Global Security: the first director was NOT named.',
      `  Why: ${o.reason ?? 'the build log gives no reason; read it with the command below.'}`,
      '  The rest of the deploy is live; nothing else changed.',
      ...(o.reason ? [] : [`  npx vercel inspect ${target} --logs --scope edurankai`]),
    ].join('\n');
  }
  return readable
    ? 'KIN Global Security: this build did not run the director step, so nobody was named.'
    : [
        'KIN Global Security: the build log could not be read, so it is not known whether the director was named.',
        `  Read it with: npx vercel inspect ${target} --logs --scope edurankai`,
      ].join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const gi = args.indexOf('--global-config');
  const config = gi >= 0 ? args[gi + 1] : null;
  const target = args.find((a, i) => !a.startsWith('--') && (gi < 0 || i !== gi + 1)) || 'www.mmakf.in';
  // One command line, through the shell (npx is a .cmd file on Windows, which
  // Node runs only that way); each part is plain or quoted, never a shell word.
  const q = (a) => (/^[\w@.:\/\\-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '')}"`);
  const cmd = ['npx', '--yes', 'vercel', 'inspect', target, '--logs', '--scope', 'edurankai', ...(config ? ['--global-config', config] : [])].map(q).join(' ');
  const r = spawnSync(cmd, {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8', shell: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
  });
  const log = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const outcome = directorOutcome(log);
  console.log(describeOutcome(outcome, { readable: r.status === 0 && log.includes('[migrate-on-deploy]'), target }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
