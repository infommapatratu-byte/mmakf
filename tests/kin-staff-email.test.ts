// Karate India Network's employees use their own name@karate.net.in address
// (owner, 24 December 2026: "all name@karate.net.in for employee of kin"):
// the rule itself, and every door that gives a KIN staff role or a place in
// KIN Global Security. The doors' behaviour on a database is in
// tests/accounts.test.ts and tests/gsec-foundation.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { isKinStaffEmail, isKinStaffRole, kinStaffDomains, kinStaffAddress, KIN_STAFF_EMAIL_DOMAIN } from '../src/lib/kin-staff-email';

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

  it('loads with Node’s type stripping alone: no imports, so the owner-run scripts can use it', () => {
    const t = read('src/lib/kin-staff-email.ts');
    expect(t).not.toMatch(/^\s*import\s/m);
  });
});

describe('every door', () => {
  it('the office’s account screens: creating a KIN account or giving a KIN role', () => {
    const a = read('src/db/accounts.ts');
    expect(a).toContain("if (type.role && isKinStaffRole(type.role) && !isKinStaffEmail(email))");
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
