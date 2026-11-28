// One button for approvals (owner, 28 November 2026: "still there is no one
// button approval and clean UI"; "I approve all above").
//   · the legal pages publish from the approval centre in one press, through
//     the governance functions, with only MMAKF's own decisions typed in;
//   · women's premium batches and specialists' rates are approved there too;
//   · the admin home shows how many wait, and the page has no tick boxes.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { decisionBlanks, legalWaiting, publishLegalDraft } from '../src/db/legal-publish';
import { publishedDocument } from '../src/db/public-documents';
import { approvalCentre, approveInSection, approvalCounts } from '../src/db/approval-centre';
import { createPremiumBatch } from '../src/db/womens-premium';
import { setMyTitle } from '../src/db/deciders';
import { PRIVACY_NOTICE_DRAFT } from '../src/data/privacy-notice-draft';
import { TERMS_DRAFT } from '../src/data/terms-draft';
import { DATA_RIGHTS_DRAFT } from '../src/data/data-rights-draft';
import type { Principal } from '../src/lib/rbac';

let db: any;
const owner: Principal = { userId: 40, label: 'owner@example.test', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] as any };
const clerk: Principal = { userId: 41, label: 'clerk', bindings: [{ role: 'HR_OFFICER', scopeType: 'national', scopeId: null }] as any };
const ctx = (p: Principal = owner) => ({ principal: p, reason: null, authority: 'test' });

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) { const t = st.trim(); if (t) await pg.exec(t); }
  }
  db = drizzle(pg, { schema: s });
  await db.insert(s.users).values([{ id: 40, email: 'owner@example.test', status: 'active' }, { id: 41, email: 'clerk@example.test', status: 'active' }]).onConflictDoNothing();
  await db.insert(s.roleBindings).values({ userId: 40, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null, status: 'active' });
});

describe('the legal pages, in one press', () => {
  it('asks only for the decisions MMAKF must make — never the approver or the date', () => {
    const privacy = decisionBlanks(PRIVACY_NOTICE_DRAFT.bodyMarkdown);
    expect(privacy.map((b) => b.label)).toEqual([
      'Name and designation of the grievance officer', 'Their email or phone',
      'How long after a membership ends they are kept', 'How long they are kept', 'How long they are kept',
    ]);
    // The two "how long they are kept" blanks are different decisions, told apart by their line.
    expect(privacy.slice(3).map((b) => b.context)).toEqual(['Applications that do not go ahead', 'Medical declarations']);
    expect(decisionBlanks(TERMS_DRAFT.bodyMarkdown).map((b) => b.label)).toEqual(['The refund rule for admission, membership and course fees']);
    expect(decisionBlanks(DATA_RIGHTS_DRAFT.bodyMarkdown)).toEqual([]);
  });

  it('lists the three unpublished pages in the centre, and "approve all" publishes only the one that needs nothing typed', async () => {
    expect((await legalWaiting(db)).map((x) => x.path)).toEqual(['/privacy-policy', '/terms', '/data-deletion']);
    const centre = await approvalCentre(db, owner);
    const legal = centre.sections.find((x) => x.key === 'legal')!;
    expect(legal).toMatchObject({ approvable: true, count: 3, approveLabel: 'Publish' });
    expect(legal.items.find((i) => i.id === 'MMAKF-DOC-PRIVACY')!.blanks).toHaveLength(5);
    await setMyTitle(db, ctx(), 'Chief Executive Officer');
    const r = await approveInSection(db, ctx(), 'legal');
    expect(r).toEqual({ approved: 1, failed: [] });
    const doc = await publishedDocument(db, 'MMAKF-DOC-DATA-RIGHTS');
    expect(doc).toMatchObject({ version: '1.0', approvedUnder: 'Approved and published from the approval centre' });
    expect(doc!.bodyMarkdown).toContain('approved by the Chief Executive Officer of MMAKF on');
    // The approver's sign-in email is never printed (the federation's own admin@ address is part of the text).
    expect(doc!.bodyMarkdown).not.toContain('owner@example.test');
    expect(doc!.bodyMarkdown).not.toContain('[[');
    expect(await publishedDocument(db, 'MMAKF-DOC-PRIVACY')).toBeNull();
  });

  it('publishes a page with its decisions filled in place, and only once', async () => {
    await expect(publishLegalDraft(db, ctx(), 'MMAKF-DOC-TERMS', {})).rejects.toThrow(/Fill in/);
    await expect(publishLegalDraft(db, ctx(), 'MMAKF-DOC-TERMS', { b0: '<script>' })).rejects.toThrow(/cannot contain/);
    await expect(publishLegalDraft(db, ctx(clerk), 'MMAKF-DOC-TERMS', { b0: 'Refunded within 7 days of payment if no class has been attended.' })).rejects.toThrow();
    await publishLegalDraft(db, ctx(), 'MMAKF-DOC-TERMS', { b0: 'Refunded within 7 days of payment if no class has been attended.' });
    const terms = await publishedDocument(db, 'MMAKF-DOC-TERMS');
    expect(terms!.bodyMarkdown).toContain('Admission, membership and course fees: Refunded within 7 days of payment if no class has been attended.');
    await expect(publishLegalDraft(db, ctx(), 'MMAKF-DOC-TERMS', { b0: 'x' })).rejects.toThrow(/already published/);

    await publishLegalDraft(db, ctx(), 'MMAKF-DOC-PRIVACY', { b0: 'A. Officer, Grievance Officer', b1: 'grievance@mmakf.in', b2: 'Three years', b3: 'One year', b4: 'Five years' });
    const privacy = (await publishedDocument(db, 'MMAKF-DOC-PRIVACY'))!.bodyMarkdown!;
    expect(privacy).toContain('Applications that do not go ahead: One year.');
    expect(privacy).toContain('Medical declarations: Five years.');
    expect(privacy).not.toContain('[[');
    expect(await legalWaiting(db)).toEqual([]);
  });
});

describe('the rest of one interface', () => {
  it("approves a women's premium batch that is ready, and counts what waits for the home page", async () => {
    await createPremiumBatch(db, ctx(), { city: 'Jamshedpur', instructor: 'n:Sensei Sumitra Devi', venue: 'MMAKF Dojo, Bistupur', schedule: 'Tue, Thu · 6–7 pm' });
    await createPremiumBatch(db, ctx(), { city: 'Ranchi' }); // not ready: no venue, schedule or instructor
    const counts = await approvalCounts(db, owner);
    expect(counts.ready).toBeGreaterThanOrEqual(1);
    const sec = (await approvalCentre(db, owner)).sections.find((x) => x.key === 'premium-batches')!;
    expect(sec).toMatchObject({ count: 1, approvable: true });
    expect(sec.items[0].detail).toContain('Sensei Sumitra Devi');
    expect(await approveInSection(db, ctx(), 'premium-batches')).toEqual({ approved: 1, failed: [] });
    expect((await approvalCentre(db, owner)).sections.find((x) => x.key === 'premium-batches')!.count).toBe(0);
  });

  it('the page has one button and no tick boxes; the admin home links to it with the count', () => {
    const page = readFileSync('src/pages/admin/approval-centre.astro', 'utf8');
    expect(page).toContain('Approve all {nf(oneClick)}');
    expect(page).not.toContain('I have checked what this approves');
    expect(page).not.toContain('name="confirm"');
    const home = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(home).toContain("approvals = await approvalCounts(fedDb(), principal)");
    expect(home).toContain("href={opsHref('/admin/approval-centre')}");
  });
});
