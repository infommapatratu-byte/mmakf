#!/usr/bin/env node
// Secret scan (security phase 4). Fails when a tracked file holds something
// that looks like a real credential: live payment keys, cloud keys, private
// keys, access tokens, signed JWTs, or a database URL with a password in it.
//
//   node scripts/security/secret-scan.mjs        (npm run security:secrets)
//
// The repository is PUBLIC: anything committed is published. Known test
// fixtures that only LOOK like secrets are listed, with the reason, in
// scripts/security/secret-scan-allow.json — an exact file and an exact text.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  { name: 'Razorpay live key', re: /rzp_live_[A-Za-z0-9]{8,}/g },
  { name: 'Stripe live key', re: /sk_live_[A-Za-z0-9]{12,}/g },
  { name: 'AWS access key', re: /AKIA[0-9A-Z]{16}/g },
  { name: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |)PRIVATE KEY-----/g },
  { name: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{30,}/g },
  { name: 'Slack token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'Signed JWT', re: /eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g },
  { name: 'Database URL with password', re: /postgres(?:ql)?:\/\/[^:@/\s'"`]+:(?!\[|\$\{|<|password\b|postgres@)[^@\s'"`]{6,}@[A-Za-z0-9.-]+/g },
  { name: 'Vercel token', re: /\bvercel_[A-Za-z0-9]{24,}\b/g },
];
// A connection string to a host that cannot exist (reserved test domains, the
// local machine) is a test fixture by construction, never a real database.
function reservedHost(url) {
  const host = (url.split('@').pop() || '').split(/[:/]/)[0].toLowerCase();
  return /(^|\.)(invalid|example|test|localhost)$/.test(host) || host === 'localhost' || host.startsWith('127.')
    || /(^|\.)example\.(com|net|org)$/.test(host);
}
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|zip|gz|tar|mp4|mp3|svg)$/i;

const allow = JSON.parse(readFileSync(new URL('./secret-scan-allow.json', import.meta.url), 'utf8'));
const allowed = (file, text) => allow.some((a) => a.file === file && text.includes(a.text));

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
const findings = [];
for (const file of files) {
  // The allowlist holds the known fixtures themselves, by definition.
  if (BINARY.test(file) || file === 'package-lock.json' || file === 'scripts/security/secret-scan-allow.json') continue;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { continue; }
  if (text.length > 5_000_000) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      for (const m of line.matchAll(p.re)) {
        if (allowed(file, m[0])) continue;
        if (p.name === 'Database URL with password' && reservedHost(m[0])) continue;
        findings.push(`${file}:${i + 1}  ${p.name}  ${m[0].slice(0, 12)}…`);
      }
    }
  });
}

if (findings.length) {
  console.error(`Secret scan: ${findings.length} possible credential(s) in tracked files. The repository is public.`);
  for (const f of findings) console.error(`  ${f}`);
  console.error('\nRemove the value, rotate the credential, and keep it only in Vercel environment variables.');
  console.error('If it is a harmless test fixture, add it to scripts/security/secret-scan-allow.json with the reason.');
  process.exit(1);
}
console.log(`Secret scan: ${files.length} tracked files, no credentials found.`);
