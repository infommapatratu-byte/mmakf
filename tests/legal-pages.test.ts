// The three addresses Meta's app settings ask for (owner's brief, 24 November
// 2026): /privacy-policy, /terms and /data-deletion. Each shows a document the
// federation publishes in its register; nothing in the code publishes one.
// The drafts are accurate to the system and cannot be published with a blank.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { registerDocument, publishVersion, GovernanceError } from '../src/db/governance-ops';
import { publishedDocument, LEGAL_PAGES, PRIVACY_NOTICE_CODE, TERMS_CODE, DATA_RIGHTS_CODE } from '../src/db/public-documents';
import { PRIVACY_NOTICE_DRAFT } from '../src/data/privacy-notice-draft';
import { TERMS_DRAFT } from '../src/data/terms-draft';
import { DATA_RIGHTS_DRAFT } from '../src/data/data-rights-draft';
import { classifyRoute } from '../src/lib/seo';
import type { Principal } from '../src/lib/rbac';

const read = (p: string) => readFileSync(p, 'utf8');
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = { principal: national };
const NOW = new Date('2026-11-24T06:00:00Z');
let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
}, 120_000);

describe('the drafts', () => {
  const DRAFTS = [PRIVACY_NOTICE_DRAFT, TERMS_DRAFT, DATA_RIGHTS_DRAFT];

  it('are the three documents the pages show, each disclosing AI drafting and leaving approval to a named person', () => {
    expect(DRAFTS.map((d) => d.code)).toEqual([PRIVACY_NOTICE_CODE, TERMS_CODE, DATA_RIGHTS_CODE]);
    expect(LEGAL_PAGES.map((p) => [p.path, p.code])).toEqual([['/privacy-policy', PRIVACY_NOTICE_CODE], ['/terms', TERMS_CODE], ['/data-deletion', DATA_RIGHTS_CODE]]);
    for (const d of DRAFTS) {
      expect(d.bodyMarkdown).toMatch(/Prepared with the help of an AI drafting tool and approved by \[\[name and office of the person approving it\]\] on \[\[date of approval\]\]/);
      expect(d.category).toBe('policy');
    }
  });

  it('cannot be published with a blank left in, and can once the federation fills them', async () => {
    for (const d of DRAFTS) {
      await registerDocument(db, ctx, { code: d.code, title: d.title, category: d.category });
      const publish = (body: string) => publishVersion(db, ctx, { documentCode: d.code, version: d.version, content: { bodyMarkdown: body }, effectiveFrom: '2026-11-24', approvedUnder: 'Test approval' }, NOW);
      await expect(publish(d.bodyMarkdown)).rejects.toBeInstanceOf(GovernanceError);
      await publish(d.bodyMarkdown.replace(/\[\[[^\]]*\]\]/g, 'Decided by the federation'));
      expect((await publishedDocument(db, d.code, '2026-11-24'))?.title).toBe(d.title);
    }
  });

  it('the privacy policy says what the system actually does', () => {
    const t = PRIVACY_NOTICE_DRAFT.bodyMarkdown;
    // The mailbox is GoDaddy's; Vercel Web Analytics is switched on in astro.config.
    expect(t).toContain('**GoDaddy**: our email');
    expect(t).not.toMatch(/Titan/);
    expect(read('astro.config.mjs')).toContain('webAnalytics: { enabled: true }');
    expect(t).toContain('Vercel Web Analytics');
    expect(t).not.toMatch(/no third-party analytics/i);
    for (const must of ['Razorpay', 'Meta (WhatsApp)', 'Supabase', 'Mumbai', 'Google Maps', 'YouTube', 'replying STOP', 'Data Protection Board of India', 'parent or guardian', 'https://www.mmakf.in/data-deletion', '180 days']) expect(t).toContain(must);
    // Retention periods and the grievance officer are the federation's to decide.
    for (const blank of ['[[name and designation of the grievance officer]]', '[[how long after a membership ends they are kept]]', '[[how long they are kept]]']) expect(t).toContain(blank);
    expect(read('src/lib/notifications.ts')).toMatch(/secureserver/);
    expect(read('src/db/shop-analytics.ts')).toContain('RETAIN_DAYS = 180');
  });

  it('the terms keep each event\'s rules apart, and leave the refund rule to the federation', () => {
    const t = TERMS_DRAFT.bodyMarkdown;
    expect(t).toMatch(/for that event, they prevail where they differ from these terms/);
    expect(t).toContain('[[the refund rule for admission, membership and course fees]]');
    expect(t).toContain('A payment counts only when the federation has received and confirmed it.');
    expect(t).toContain('governed by the laws of India');
  });

  it('the deletion procedure names what is kept, and promises no automatic deletion', () => {
    const t = DATA_RIGHTS_DRAFT.bodyMarkdown;
    for (const kept of ['payment records', 'grading records and certificates', 'competition entries and results', 'safeguarding records', 'disciplinary records']) expect(t).toContain(kept);
    expect(t).toContain('We do not act on a request we cannot confirm');
  });

  it('are offered on the governance page, which fills the forms and saves nothing', () => {
    const page = read('src/pages/admin/governance.astro');
    for (const id of ['privacy-draft', 'terms-draft', 'data-rights-draft']) expect(page).toContain(`data-fill-draft="${id}"`);
    expect(page).toContain("import { TERMS_DRAFT } from '@/data/terms-draft'");
    expect(page).toContain("import { DATA_RIGHTS_DRAFT } from '@/data/data-rights-draft'");
  });
});

describe('the pages', () => {
  it('each shows its document; /privacy redirects; /data-deletion always takes requests', () => {
    expect(read('src/pages/privacy-policy.astro')).toContain('publishedDocument(db(), PRIVACY_NOTICE_CODE)');
    expect(read('src/pages/terms.astro')).toContain('publishedDocument(db(), TERMS_CODE)');
    expect(read('src/pages/data-deletion.astro')).toContain('publishedDocument(db(), DATA_RIGHTS_CODE)');
    expect(read('src/pages/privacy.astro')).toContain("Astro.redirect('/privacy-policy', 301)");
    for (const p of ['src/pages/privacy-policy.astro', 'src/pages/terms.astro']) expect(read(p)).toContain('if (!doc) Astro.response.status = 404;');
    expect(read('src/pages/data-deletion.astro')).not.toContain('Astro.response.status = 404');
  });

  it('are public, advertised only while published, and the status page and the redirect are never advertised', () => {
    expect(classifyRoute('/privacy-policy').kind).toBe('public');
    expect(classifyRoute('/terms').kind).toBe('public');
    expect(classifyRoute('/data-deletion').kind).toBe('public');
    expect(classifyRoute('/privacy').kind).toBe('excluded');
    expect(classifyRoute('/data-deletion/status').kind).toBe('excluded');
    const sitemap = read('src/pages/sitemap.xml.ts');
    expect(sitemap).toContain("(r !== '/privacy-policy' || docCodes.includes(PRIVACY_NOTICE_CODE))");
    expect(sitemap).toContain("(r !== '/terms' || docCodes.includes(TERMS_CODE))");
  });

  it('are linked from every page\'s footer, and beside sign-in, registration and payment', () => {
    const base = read('src/layouts/Base.astro');
    for (const href of ['/privacy-policy', '/terms', '/data-deletion']) expect(base).toContain(`<a href={h('${href}')}>`);
    for (const [file, kind] of [
      ['src/pages/my/index.astro', 'signin'], ['src/pages/register.astro', 'form'], ['src/pages/registration.astro', 'form'],
      ['src/pages/join.astro', 'form'], ['src/pages/affiliate-register.astro', 'payment'], ['src/pages/checkout.astro', 'payment'],
      ['src/pages/shop/checkout.astro', 'payment'], ['src/pages/pay/[token].astro', 'payment'],
    ]) expect(read(file)).toContain(`<LegalNote kind="${kind}" />`);
  });
});

describe('the Meta app icon', () => {
  it('is the federation crest as a 1024 × 1024 PNG', () => {
    const b = readFileSync('public/brand/mmakf-app-icon-1024.png');
    expect(b.subarray(1, 4).toString()).toBe('PNG');
    expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([1024, 1024]);
    expect(read('src/pages/admin/integrations.astro')).toContain("const ICON = '/brand/mmakf-app-icon-1024.png'");
  });
});
