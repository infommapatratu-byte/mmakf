// Karate India Network's employees use their own name@karate.net.in address
// (owner, 24 December 2026: "all name@karate.net.in for employee of kin"):
// the rule itself, and every door that gives a KIN staff role or a place in
// KIN Global Security. The doors' behaviour on a database is in
// tests/accounts.test.ts and tests/gsec-foundation.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { isKinAccount, isKinStaffEmail, isKinStaffRole, kinStaffDomains, kinStaffAddress, KIN_STAFF_EMAIL_DOMAIN } from '../src/lib/kin-staff-email';
import { directorOutcome, describeOutcome } from '../scripts/gsec-director-outcome.mjs';

const read = (f: string) => readFileSync(f, 'utf8');

describe('the rule', () => {
  it('accepts name@karate.net.in in any case, and nothing else', () => {
    expect(KIN_STAFF_EMAIL_DOMAIN).toBe('karate.net.in');
    for (const ok of ['priya@karate.net.in', 'Priya.Sen@KARATE.NET.IN', '  ravi_das@karate.net.in ', 'connect@karate.net.in']) expect(isKinStaffEmail(ok, {}), ok).toBe(true);
    for (const bad of [
      'priya@gmail.com', 'priya@mmakf.in', 'priya@admin.mmakf.in',
      'priya@karate.net.in.evil.example', 'priya@evilkarate.net.in', 'priya@mail.karate.net.in', 'priya@karate.net',
      '@karate.net.in', 'karate.net.in', 'a@b@karate.net.in', 'pri ya@karate.net.in', 'MMAKF-MEM-2026-000123', '', null, undefined, 42,
    ]) expect(isKinStaffEmail(bad, {}), String(bad)).toBe(false);
  });

  it('KIN_STAFF_EMAIL_DOMAIN can name other domains, and a value that is not a domain never switches the rule off', () => {
    expect(kinStaffDomains({})).toEqual(['karate.net.in']);
    expect(kinStaffDomains({ KIN_STAFF_EMAIL_DOMAIN: ' @KIN.Example.org, karate.net.in ' })).toEqual(['kin.example.org', 'karate.net.in']);
    expect(isKinStaffEmail('a@kin.example.org', { KIN_STAFF_EMAIL_DOMAIN: 'kin.example.org' })).toBe(true);
    expect(isKinStaffEmail('a@karate.net.in', { KIN_STAFF_EMAIL_DOMAIN: 'kin.example.org' })).toBe(false);
    for (const junk of ['', ' ', 'not a domain', '*', '.', 'localhost', '-x.example', 'a..b']) {
      expect(kinStaffDomains({ KIN_STAFF_EMAIL_DOMAIN: junk }), junk).toEqual(['karate.net.in']);
    }
    expect(kinStaffAddress({})).toBe('name@karate.net.in');
    expect(kinStaffAddress({ KIN_STAFF_EMAIL_DOMAIN: 'a.example,b.example' })).toBe('name@a.example or name@b.example');
  });

  it('names KIN’s two staff roles, and no MMAKF role', () => {
    expect(isKinStaffRole('KIN_ADMIN')).toBe(true);
    expect(isKinStaffRole('KIN_STAFF')).toBe(true);
    for (const r of ['SUPER_ADMIN', 'FEDERATION_ADMIN', 'INSTRUCTOR', 'GSEC_DIRECTOR', '', null]) expect(isKinStaffRole(r), String(r)).toBe(false);
  });

  it('an account is KIN’s when it holds a KIN role, or holds none and has a KIN address', () => {
    expect(isKinAccount('KIN_ADMIN', 'anyone@example.com', {})).toBe(true);
    expect(isKinAccount(null, 'anil@karate.net.in', {})).toBe(true);
    expect(isKinAccount(null, 'asha@example.com', {})).toBe(false);
    // An MMAKF role keeps the federation's words, whatever the address.
    expect(isKinAccount('INSTRUCTOR', 'anil@karate.net.in', {})).toBe(false);
  });

  it('loads with Node’s type stripping alone: no imports, so the owner-run scripts can use it', () => {
    const t = read('src/lib/kin-staff-email.ts');
    expect(t).not.toMatch(/^\s*import\s/m);
  });
});

describe('naming the first director at deploy time says whether it worked', () => {
  // As the Vercel CLI prints a build log: a timestamp, then the line.
  const log = (...lines: string[]) => ['2026-12-24T15:54:48.944Z  > node scripts/migrate-on-deploy.mjs', '2026-12-24T15:54:50.000Z  Refused: not this one (outside the step)', ...lines.map((l) => `2026-12-24T15:54:55.472Z  ${l}`), '2026-12-24T15:54:56.821Z  [build] directory: dist'].join('\n');
  const step = '[migrate-on-deploy] naming the first KIN Global Security director.';

  it('a refusal, with its reason', () => {
    const o = directorOutcome(log(step, 'Refused: No account uses that email yet.', '[migrate-on-deploy] first director NOT named (the reason is above); the deploy goes on unchanged.'));
    expect(o).toEqual({ ran: true, named: false, account: null, made: false, reason: 'No account uses that email yet.' });
    expect(describeOutcome(o)).toContain('NOT named.\n  Why: No account uses that email yet.');
  });

  it('a director named, with the account and what to do next', () => {
    const o = directorOutcome(log(step, 'First director enrolled.', '  Account   connect@karate.net.in', '  Staff     #1', '[migrate-on-deploy] first director named.'));
    expect(o).toEqual({ ran: true, named: true, account: 'connect@karate.net.in', made: false, reason: null });
    const text = describeOutcome(o);
    expect(text).toContain('first director named (connect@karate.net.in)');
    expect(text).toContain('https://www.karate.net.in/account/security');
  });

  it('an account made in the step: its password is chosen first, with a link to that mailbox', () => {
    const o = directorOutcome(log(step, 'First director enrolled.', '  Account   connect@karate.net.in', '  Made now  with no password yet', '  Staff     #1', '[migrate-on-deploy] first director named.'));
    expect(o).toEqual({ ran: true, named: true, account: 'connect@karate.net.in', made: true, reason: null });
    const text = describeOutcome(o);
    expect(text).toContain('the account was made now, with no password yet');
    expect(text).toContain('at https://www.karate.net.in/recover, "Email me a link" for connect@karate.net.in');
    expect(text.indexOf('/recover')).toBeLessThan(text.indexOf('/security/admin'));
    // The bootstrap prints that line with the gap the reader looks for.
    expect(readFileSync('scripts/gsec-bootstrap.ts', 'utf8')).toContain("'\\n  Made now  with no password yet'");
  });

  it('no director step, or no log at all, is never reported as success', () => {
    expect(directorOutcome(log())).toEqual({ ran: false, named: false, account: null, made: false, reason: null });
    expect(describeOutcome(directorOutcome(''), { readable: false })).toContain('could not be read');
    expect(describeOutcome(directorOutcome(log()))).toContain('did not run the director step');
  });

  it('deploy.ps1 asks only once the live site runs the new build', () => {
    const ps = read('scripts/deploy.ps1');
    const ask = ps.indexOf("if ($live -eq $commit) { node (Join-Path $repo 'scripts\\gsec-director-outcome.mjs') 'www.mmakf.in' @configArgs }");
    expect(ask).toBeGreaterThan(ps.indexOf('Verified: www.mmakf.in reports'));
  });
});

describe('every door', () => {
  it('the office’s account screens: creating a KIN account or giving a KIN role', () => {
    const a = read('src/db/accounts.ts');
    expect(a).toContain("export const isKinType = (t: { key: string; role: Role | null }): boolean => t.key === 'kin_employee' || isKinStaffRole(t.role);");
    expect(a).toContain('const kinType = isKinType(type);');
    expect(a).toContain('if (kinType && !isKinStaffEmail(email))');
    expect(a).toContain('if (isKinStaffRole(type.role) && !isKinStaffEmail(user.email))');
  });

  it('the operator’s script refuses before it connects', () => {
    const t = read('scripts/create-user.ts');
    expect(t).toContain("from '../src/lib/kin-staff-email.ts'");
    const check = t.indexOf('if (isKinStaffRole(role) && !isKinStaffEmail(email))');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(t.indexOf('const sql = postgres('));
  });

  it('naming the first director at deploy time stops at once on any other address, before anything is uploaded', () => {
    const ps = read('scripts/deploy.ps1');
    const check = ps.indexOf("if ($GsecFirstDirector -notmatch '@karate\\.net\\.in$') { throw 'GsecFirstDirector must be a name@karate.net.in account");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(ps.indexOf('secret-scan.mjs'));
  });

  it('the security directory: the first director, adding a person, and the gate', () => {
    const chain = read('src/lib/gsec/audit-chain.ts');
    expect(chain).toContain("from '../kin-staff-email.ts'");
    expect(chain.indexOf("'not_kin_email'")).toBeLessThan(chain.indexOf('SELECT id FROM users WHERE lower(email)'));
    const g = read('src/db/gsec.ts');
    expect(g.indexOf("reason: 'not_kin_email'")).toBeLessThan(g.indexOf('.from(s.gsecStaff).where(eq(s.gsecStaff.userId, userId))'));
    expect(g).toContain("throw new GsecError('not_kin_email'");
  });

  it('the pages say so, in KIN’s words', () => {
    expect(read('src/pages/kin/admin/index.astro')).toContain('to the person’s own {kinStaffAddress()} account');
    expect(read('src/pages/kin/security/admin/people.astro')).toContain('Use the person’s own {kinStaffAddress()} address');
  });
});
