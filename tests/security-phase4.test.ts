// Security phase 4 (6 December 2026): release safety. A secret scan of every
// tracked file, a migration safety check that refuses destructive changes
// without an explicit approval line, a software bill of materials, and the
// gates in CI and in the deploy script.
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const node = (script: string, args: string[] = [], cwd = ROOT) =>
  spawnSync(process.execPath, [resolve(ROOT, script), ...args], { cwd, encoding: 'utf8', timeout: 120_000 });

describe('secret scan', () => {
  it('finds no credential in the tracked files', () => {
    const r = node('scripts/security/secret-scan.mjs');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/no credentials found/);
  });
});

describe('migration safety check', () => {
  it('refuses a destructive migration without an approval line, and accepts it with one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-check-'));
    try {
      const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
      git('init', '-q'); git('config', 'user.email', 't@example.invalid'); git('config', 'user.name', 't');
      mkdirSync(join(dir, 'drizzle'));
      writeFileSync(join(dir, 'drizzle', '0001_a.sql'), 'CREATE TABLE a (id int);\n');
      git('add', '.'); git('commit', '-qm', 'base');
      const base = git('rev-parse', 'HEAD').trim();

      // A comment that mentions DROP is not a DROP; an additive change passes.
      writeFileSync(join(dir, 'drizzle', '0002_b.sql'), '-- we never DROP TABLE here\nALTER TABLE a ADD COLUMN IF NOT EXISTS b int;\nUPDATE a SET b = 1 WHERE b IS NULL;\nCREATE TRIGGER a_keep BEFORE TRUNCATE ON a FOR EACH STATEMENT EXECUTE FUNCTION keep();\n');
      git('add', '.'); git('commit', '-qm', 'additive');
      expect(node('scripts/security/migration-check.mjs', ['--base', base], dir).status).toBe(0);

      writeFileSync(join(dir, 'drizzle', '0003_c.sql'), 'ALTER TABLE a DROP COLUMN b;\nDELETE FROM a;\nTRUNCATE a;\n');
      git('add', '.'); git('commit', '-qm', 'destructive');
      const refused = node('scripts/security/migration-check.mjs', ['--base', base], dir);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toMatch(/DROP COLUMN/);
      expect(refused.stderr).toMatch(/DELETE without WHERE/);
      expect(refused.stderr).toMatch(/TRUNCATE: TRUNCATE a/);

      writeFileSync(join(dir, 'drizzle', '0003_c.sql'), '-- migration-safety: destructive approved by Test Owner on 2026-12-07: column retired after export\nALTER TABLE a DROP COLUMN b;\nDELETE FROM a;\n');
      git('add', '.'); git('commit', '-qm', 'approved');
      expect(node('scripts/security/migration-check.mjs', ['--base', base], dir).status).toBe(0);

      // Editing a migration that was already released is refused.
      writeFileSync(join(dir, 'drizzle', '0001_a.sql'), 'CREATE TABLE a (id bigint);\n');
      git('add', '.'); git('commit', '-qm', 'edit released');
      const edited = node('scripts/security/migration-check.mjs', ['--base', base], dir);
      expect(edited.status).toBe(1);
      expect(edited.stderr).toMatch(/0001_a\.sql: changed after it was released/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('every migration in this repository since phase 1 is additive', () => {
    const r = node('scripts/security/migration-check.mjs', ['--base', 'ca301cd']);
    expect(r.status, r.stderr).toBe(0);
  });
});

describe('software bill of materials', () => {
  it('lists the production dependencies in CycloneDX, with licences and hashes, and no development tools', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sbom-'));
    try {
      const out = join(dir, 'sbom.json');
      expect(node('scripts/security/sbom.mjs', [out]).status).toBe(0);
      const bom = JSON.parse(readFileSync(out, 'utf8'));
      expect(bom.bomFormat).toBe('CycloneDX');
      expect(bom.specVersion).toBe('1.5');
      expect(bom.components.length).toBeGreaterThan(100);
      expect(bom.components.some((c: any) => c.name === 'astro')).toBe(true);
      expect(bom.components.some((c: any) => c.name === 'vitest')).toBe(false);
      expect(bom.components.every((c: any) => c.purl.startsWith('pkg:npm/'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the gates are wired', () => {
  it('CI runs the audit, the secret scan, the migration check, the SBOM and CodeQL', () => {
    // One pipeline since 23 December 2026: checks and security in ci.yml, deploy after both.
    const sec = readFileSync('.github/workflows/ci.yml', 'utf8');
    for (const step of ['npm audit --omit=dev --audit-level=critical', 'scripts/security/secret-scan.mjs', 'scripts/security/migration-check.mjs', 'scripts/security/sbom.mjs']) expect(sec).toContain(step);
    for (const step of ['tsc -p tsconfig.check.json', 'npm test', 'npm run build']) expect(sec).toContain(step);
    expect(sec).toContain('needs: [checks, security]');
    expect(sec).toMatch(/if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'/);
    expect(sec).toContain('https://www.mmakf.in/api/health');
    expect(sec).toContain('https://www.karate.net.in/api/health');
    expect(sec).not.toMatch(/VERCEL_TOKEN: [^\n]*[A-Za-z0-9]{20}/);
    // 24 December 2026: the workflow deploys nothing (Vercel's Git connection
    // or scripts/deploy.ps1 does), so nothing is deployed twice and no token is
    // kept in GitHub; and its last job fails, rather than passing green, when
    // the sites do not run the pushed commit.
    expect(sec).not.toMatch(/vercel(@latest)? deploy/);
    expect(sec).not.toContain('secrets.VERCEL_TOKEN');
    expect(sec).toContain('This commit is NOT live.');
    expect(sec).not.toContain('Not deployed: the repository has no VERCEL_TOKEN');
    expect(existsSync('.github/workflows/security.yml')).toBe(false);
    expect(readFileSync('.github/workflows/codeql.yml', 'utf8')).toContain('github/codeql-action/analyze');
  });

  it('the deploy script stops before uploading when a gate fails, and verifies the live commit after', () => {
    const ps = readFileSync('scripts/deploy.ps1', 'utf8');
    const gate = ps.indexOf("scripts\\security\\migration-check.mjs");
    expect(ps.indexOf("scripts\\security\\secret-scan.mjs")).toBeGreaterThan(0);
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(ps.indexOf('git archive HEAD'));
    expect(ps).toContain("Verified: www.mmakf.in reports $commit.");
    expect(readFileSync('scripts/rollback.ps1', 'utf8')).toContain('npx vercel rollback');
  });
});
