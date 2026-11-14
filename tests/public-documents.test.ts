import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { registerDocument, publishVersion } from '../src/db/governance-ops';
import { publishedDocument, publishedDocuments, PRIVACY_NOTICE_CODE, istToday } from '../src/db/public-documents';
import type { Principal } from '../src/lib/rbac';

let db: any;
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = { principal: national };
const NOW = new Date('2026-11-10T06:00:00Z');
const TODAY = '2026-11-10';

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  // The privacy notice, published and in force.
  await registerDocument(db, ctx, { code: PRIVACY_NOTICE_CODE, title: 'Privacy notice', category: 'policy' });
  await publishVersion(db, ctx, { documentCode: PRIVACY_NOTICE_CODE, version: '1.0', content: { bodyMarkdown: '# Who we are\nThe federation.' }, effectiveFrom: '2026-11-01', approvedUnder: 'Board resolution 2026/11' }, NOW);
  // Registered, nothing published.
  await registerDocument(db, ctx, { code: 'MMAKF-DOC-EMPTY', title: 'Empty policy', category: 'policy' });
  // Published, but restricted.
  await registerDocument(db, ctx, { code: 'MMAKF-DOC-INTERNAL', title: 'Internal guide', category: 'policy', classification: 'restricted' } as any);
  await publishVersion(db, ctx, { documentCode: 'MMAKF-DOC-INTERNAL', version: '1.0', content: { bodyMarkdown: 'Staff only.' }, effectiveFrom: '2026-11-01' }, NOW);
  // Published, but not yet in force.
  await registerDocument(db, ctx, { code: 'MMAKF-DOC-LATER', title: 'Future rule', category: 'regulation' });
  await publishVersion(db, ctx, { documentCode: 'MMAKF-DOC-LATER', version: '1.0', content: { bodyMarkdown: 'Later.' }, effectiveFrom: '2027-01-01' }, NOW);
});

describe('public documents: the door to the governance register', () => {
  it('serves the privacy notice in force, with its text and checksum', async () => {
    const doc = await publishedDocument(db, PRIVACY_NOTICE_CODE, TODAY);
    expect(doc?.title).toBe('Privacy notice');
    expect(doc?.version).toBe('1.0');
    expect(doc?.bodyMarkdown).toContain('Who we are');
    expect(doc?.approvedUnder).toBe('Board resolution 2026/11');
    expect(doc?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('serves nothing for a document with no version, a restricted one, one not yet in force, or an unknown code', async () => {
    expect(await publishedDocument(db, 'MMAKF-DOC-EMPTY', TODAY)).toBeNull();
    expect(await publishedDocument(db, 'MMAKF-DOC-INTERNAL', TODAY)).toBeNull();
    expect(await publishedDocument(db, 'MMAKF-DOC-LATER', TODAY)).toBeNull();
    expect(await publishedDocument(db, 'NO-SUCH-DOC', TODAY)).toBeNull();
    expect(await publishedDocument(db, "x' or 1=1 --", TODAY)).toBeNull();
  });

  it('lists only public documents with a version in force', async () => {
    const rows = await publishedDocuments(db, TODAY);
    expect(rows.map((r) => r.code)).toEqual([PRIVACY_NOTICE_CODE]);
    const later = await publishedDocuments(db, '2027-02-01');
    expect(later.map((r) => r.code).sort()).toEqual(['MMAKF-DOC-LATER', PRIVACY_NOTICE_CODE].sort());
  });

  it('reads the date in India', () => {
    expect(istToday(new Date('2026-11-10T19:00:00Z'))).toBe('2026-11-11');
    expect(istToday(new Date('2026-11-10T18:00:00Z'))).toBe('2026-11-10');
  });
});

describe('the draft privacy notice (src/data/privacy-notice-draft.ts)', () => {
  it('cannot be published with its blanks, and can once they are filled', async () => {
    const { PRIVACY_NOTICE_DRAFT } = await import('../src/data/privacy-notice-draft');
    const { GovernanceError } = await import('../src/db/governance-ops');
    expect(PRIVACY_NOTICE_DRAFT.code).toBe(PRIVACY_NOTICE_CODE);
    // The decisions only the federation can make are left blank, and named.
    for (const blank of ['grievance officer', 'membership ends', 'approving it']) expect(PRIVACY_NOTICE_DRAFT.bodyMarkdown).toContain(blank);
    // It says it was drafted with AI help, and leaves the approval to a named person.
    expect(PRIVACY_NOTICE_DRAFT.bodyMarkdown).toMatch(/AI drafting tool and approved by \[\[/);
    await registerDocument(db, ctx, { code: 'MMAKF-DOC-DRAFT-TEST', title: 'Draft test', category: 'policy' });
    const publish = (body: string) => publishVersion(db, ctx, { documentCode: 'MMAKF-DOC-DRAFT-TEST', version: '1.0', content: { bodyMarkdown: body }, effectiveFrom: '2026-11-15' }, NOW);
    await expect(publish(PRIVACY_NOTICE_DRAFT.bodyMarkdown)).rejects.toBeInstanceOf(GovernanceError);
    await expect(publish(PRIVACY_NOTICE_DRAFT.bodyMarkdown)).rejects.toMatchObject({ code: 'unfilled_draft' });
    const filled = PRIVACY_NOTICE_DRAFT.bodyMarkdown.replace(/\[\[[^\]]*\]\]/g, 'Decided by the federation');
    await expect(publish(filled)).resolves.toMatchObject({ sha256: expect.any(String) });
  });

  it('is offered on the governance page, which fills the forms and saves nothing', () => {
    const page = readFileSync('src/pages/admin/governance.astro', 'utf8');
    expect(page).toContain('data-fill-privacy');
    expect(page).toContain("import { PRIVACY_NOTICE_DRAFT } from '@/data/privacy-notice-draft'");
  });
});
