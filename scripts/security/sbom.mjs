#!/usr/bin/env node
// Software bill of materials (security phase 4): every production dependency,
// with its version, package URL, licence (where the lockfile records one) and
// integrity hash, in CycloneDX 1.5 JSON. Read from package-lock.json, so it is
// exactly what `npm ci` installs, without network access.
//
//   node scripts/security/sbom.mjs [out-file]      (npm run security:sbom)
//
// `npm sbom` is not used: it refuses while the installed tree has a version
// mismatch npm considers invalid (esbuild under vite), although the build works.
import { readFileSync, writeFileSync } from 'node:fs';
import crypto from 'node:crypto';

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const root = JSON.parse(readFileSync('package.json', 'utf8'));
const components = [];
for (const [path, p] of Object.entries(lock.packages ?? {})) {
  if (!path || p.dev || p.link || !p.version) continue;          // the project itself, development-only, local links
  const name = p.name ?? path.split('node_modules/').pop();
  const purl = `pkg:npm/${name.startsWith('@') ? name.replace('/', '%2F').replace('@', '%40') : name}@${p.version}`;
  const c = { type: 'library', 'bom-ref': `${purl}#${path}`, name, version: p.version, purl };
  if (p.license) c.licenses = [{ license: { id: String(p.license) } }];
  if (p.integrity) {
    const [alg, b64] = String(p.integrity).split('-');
    const map = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256', sha1: 'SHA-1' };
    if (map[alg] && b64) c.hashes = [{ alg: map[alg], content: Buffer.from(b64, 'base64').toString('hex') }];
  }
  components.push(c);
}
components.sort((a, b) => a['bom-ref'].localeCompare(b['bom-ref']));
const bom = {
  bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  metadata: {
    timestamp: new Date().toISOString(),
    component: { type: 'application', name: root.name, version: root.version },
    tools: [{ name: 'mmakf scripts/security/sbom.mjs' }],
  },
  components,
};
const out = process.argv[2] || 'sbom.cdx.json';
writeFileSync(out, JSON.stringify(bom, null, 2));
console.log(`SBOM: ${components.length} production components written to ${out}.`);
