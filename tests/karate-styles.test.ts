// Karate styles: the all-styles directory (search brief, 11 November 2026).
// The catalogue must cover the styles the brief names, keep MMAKF's own claims
// out of the educational text, and stay off the public site until a named
// reviewer approves each profile — and again after any change to its text.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as st from '../src/db/styles.schema';
import { __setTestClient } from '../src/db';
import { KARATE_STYLES, STYLES_OVERVIEW, STYLE_BY_SLUG, reviewUnits } from '../src/data/karate-styles';
import {
  styleContentHash, styleReviewQueue, publishedStyleReviews, recordEditorialCheck, approveStyleProfile, withdrawStyleProfile,
} from '../src/db/styles';
import { ROLES, canAnywhere, type Principal } from '../src/lib/rbac';
import { seoTitle, PUBLIC_SECTIONS, DYNAMIC_ROUTE_POLICY, EXCLUSIONS } from '../src/lib/seo';

process.env.DATABASE_URL = 'postgresql://karate-styles-test/pglite';
let db: any;

const principalWith = (want: { write: boolean; publish: boolean }): Principal => {
  for (const role of ROLES) {
    const p: Principal = { userId: null, label: `Test ${role}`, bindings: [{ role, scopeType: 'national', scopeId: null }] } as any;
    if (canAnywhere(p, 'content:write') === want.write && canAnywhere(p, 'content:publish') === want.publish) return p;
  }
  throw new Error(`no role with ${JSON.stringify(want)}`);
};

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (stmt.trim()) await client.exec(stmt.trim());
    }
  }
  __setTestClient(db);
});

describe('the catalogue', () => {
  it('covers every style the brief names, Shotokan not alone', () => {
    const named = ['shotokan', 'goju-ryu', 'shito-ryu', 'wado-ryu', 'kyokushin', 'shorin-ryu', 'uechi-ryu', 'isshin-ryu', 'goju-kai', 'shorinji-ryu',
      'chito-ryu', 'shukokai', 'shindo-jinen-ryu', 'motobu-ryu', 'ryuei-ryu', 'matsubayashi-ryu', 'kobayashi-ryu', 'seibukan', 'shobayashi-ryu', 'shorei-ryu'];
    expect(KARATE_STYLES.map((x) => x.slug).sort()).toEqual([...named].sort());
    expect(new Set(KARATE_STYLES.map((x) => x.tradition))).toEqual(new Set(['okinawan', 'japanese', 'full-contact', 'historical']));
  });

  it('every profile has substance and sources, and links only to profiles that exist', () => {
    for (const x of KARATE_STYLES) {
      expect(x.summary.length, x.slug).toBeGreaterThan(100);
      expect(x.history.join(' ').length, x.slug).toBeGreaterThan(x.depth === 'full' ? 500 : 150);
      expect(x.references.length, x.slug).toBeGreaterThan(0);
      for (const r of x.references) if (r.url) expect(r.url, x.slug).toMatch(/^https:\/\//);
      if (x.parent) expect(STYLE_BY_SLUG.has(x.parent), `${x.slug} parent`).toBe(true);
      for (const rel of x.related) expect(STYLE_BY_SLUG.has(rel), `${x.slug} related ${rel}`).toBe(true);
      if (x.depth === 'full') expect(x.kata.length, x.slug).toBeGreaterThan(5);
    }
  });

  it('states MMAKF\'s relationship only in the mmakf field: Shotokan is taught, nothing else', () => {
    expect(KARATE_STYLES.filter((x) => x.mmakf === 'taught').map((x) => x.slug)).toEqual(['shotokan']);
    for (const x of KARATE_STYLES) {
      const { mmakf, ...rest } = x;
      expect(JSON.stringify(rest), x.slug).not.toMatch(/MMAKF/);
      expect(JSON.stringify(rest), x.slug).not.toMatch(/affiliated (with|to)|official partner|endorsed by|accredited by/i);
    }
    expect(JSON.stringify(STYLES_OVERVIEW)).not.toMatch(/MMAKF/);
  });

  it('a profile\'s hash changes when its text changes', () => {
    const h = styleContentHash('goju-ryu');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(styleContentHash('goju-ryu')).toBe(h);
    expect(styleContentHash('shotokan')).not.toBe(h);
    expect(styleContentHash('no-such-style')).toBeNull();
    expect(reviewUnits()).toHaveLength(KARATE_STYLES.length + 1);
  });
});

describe('nothing is public until a named reviewer approves it', () => {
  it('check, approve, change, withdraw', async () => {
    const editor = principalWith({ write: true, publish: false });
    const publisher = principalWith({ write: true, publish: true });

    expect((await publishedStyleReviews(db)).size).toBe(0);
    expect((await styleReviewQueue(db)).every((r) => r.state === 'draft')).toBe(true);

    // An editorial check records a name; it publishes nothing.
    await recordEditorialCheck(db, { principal: editor }, { slug: 'goju-ryu', editorName: 'Asha Kumari' });
    expect((await publishedStyleReviews(db)).has('goju-ryu')).toBe(false);
    expect((await styleReviewQueue(db)).find((r) => r.slug === 'goju-ryu')!.state).toBe('in_review');

    // Only the publishing role approves, with a name, a qualification and the confirmation.
    await expect(approveStyleProfile(db, { principal: editor }, { slug: 'goju-ryu', reviewerName: 'R. Sharma', reviewerQualification: '4th Dan', confirmed: '1' }))
      .rejects.toMatchObject({ name: 'ForbiddenError' });
    await expect(approveStyleProfile(db, { principal: publisher }, { slug: 'goju-ryu', reviewerName: 'R. Sharma', reviewerQualification: '4th Dan', confirmed: '' }))
      .rejects.toMatchObject({ code: 'confirmation_required' });
    await expect(approveStyleProfile(db, { principal: publisher }, { slug: 'goju-ryu', reviewerName: '', reviewerQualification: '4th Dan', confirmed: '1' }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(approveStyleProfile(db, { principal: publisher }, { slug: 'made-up-ryu', reviewerName: 'R. Sharma', reviewerQualification: '4th Dan', confirmed: '1' }))
      .rejects.toMatchObject({ code: 'not_found' });

    await approveStyleProfile(db, { principal: publisher }, { slug: 'goju-ryu', reviewerName: 'R. Sharma', reviewerQualification: '4th Dan Gōjū-ryū', confirmed: '1' });
    const live = await publishedStyleReviews(db);
    expect(live.get('goju-ryu')).toMatchObject({ reviewerName: 'R. Sharma', reviewerQualification: '4th Dan Gōjū-ryū' });
    expect(live.size).toBe(1);

    // The approval covers the text that was read: a different hash takes it down.
    await db.update(st.styleReviews).set({ contentHash: 'f'.repeat(64) }).where(eq(st.styleReviews.slug, 'goju-ryu'));
    expect((await publishedStyleReviews(db)).has('goju-ryu')).toBe(false);
    expect((await styleReviewQueue(db)).find((r) => r.slug === 'goju-ryu')!.state).toBe('changed');

    // Approved again, then withdrawn.
    await approveStyleProfile(db, { principal: publisher }, { slug: 'goju-ryu', reviewerName: 'R. Sharma', reviewerQualification: '4th Dan Gōjū-ryū', confirmed: '1' });
    expect((await publishedStyleReviews(db)).has('goju-ryu')).toBe(true);
    await withdrawStyleProfile(db, { principal: publisher }, { slug: 'goju-ryu', reason: 'Founder dates to be rechecked.' });
    expect((await publishedStyleReviews(db)).has('goju-ryu')).toBe(false);

    // Every step is in the audit trail.
    const events = await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityType, 'style_profile'));
    expect(events.map((e: any) => e.action)).toEqual(expect.arrayContaining(['update', 'approve', 'revoke']));
  });
});

describe('the pages and the doors to them', () => {
  const read = (p: string) => readFileSync(p, 'utf8');

  it('a profile page answers 404 unless published, and a preview is never indexed', () => {
    const page = read('src/pages/styles/[slug].astro');
    expect(page).toContain('const show = Boolean(style && (review || preview));');
    expect(page).toContain('if (!show) Astro.response.status = 404;');
    expect(page).toContain('noindex={preview || !show}');
    expect(page).toContain("canAnywhere(identity.principal, 'content:write')");
    expect(page).toContain('drafted with AI assistance');
    expect(page).toContain('reviewedBy');
  });

  it('is reachable: menu, footer, admin menu, sitemap, llms.txt, Shotokan and Knowledge pages', () => {
    expect(read('src/lib/surface.ts')).toContain("{ href: '/styles', label: 'Karate styles'");
    expect(read('src/lib/surface.ts')).toContain("{ href: '/admin/styles', label: 'Karate style profiles', action: 'content:write' }");
    expect(read('src/layouts/Base.astro')).toContain("<a href={h('/styles')}>Karate styles</a>");
    expect(read('src/pages/sitemap.xml.ts')).toContain("if (routes.includes('/styles/[slug]')) paths.push(...(await styleRoutes()));");
    expect(read('src/pages/llms.txt.ts')).toContain("['/styles', 'Karate styles'");
    expect(read('src/pages/shotokan.astro')).toContain('href="/styles"');
    expect(read('src/pages/knowledge/index.astro')).toContain('href="/styles"');
    expect(PUBLIC_SECTIONS).toContain('/styles');
    expect(DYNAMIC_ROUTE_POLICY['/styles/[slug]']).toMatch(/publishedStyleReviews/);
  });
});

describe('technical SEO', () => {
  it('titles fit a search result, keeping the subject', () => {
    expect(seoTitle('Kizami-zuki (Jab, leading-hand punch) — Shotokan technique — MMAKF')).toBe('Kizami-zuki (Jab, leading-hand punch) — MMAKF');
    expect(seoTitle('Opening distance and lead management (Managing the opening and the lead) — Shotokan kumite — MMAKF')).toBe('Opening distance and lead management — MMAKF');
    expect(seoTitle('Course 01 · Taste the Discipline (White to Yellow Belt) — MMAKF course and fee')).toBe('Course 01 · Taste the Discipline — MMAKF course and fee');
    expect(seoTitle('Daksh Mohan Mishra — Athletes Commission · Competition Coach · MMAKF')).toBe('Daksh Mohan Mishra — Athletes Commission · MMAKF');
    expect(seoTitle('Fees and payments — MMAKF')).toBe('Fees and payments — MMAKF');
    // A dash inside parentheses is part of the subject, not a section break.
    expect(seoTitle('Go-no-sen (Late initiative — block, then counter) — Shotokan kumite — MMAKF')).toBe('Go-no-sen (Late initiative — block, then counter) — MMAKF');
    const long = seoTitle('MMAKF — Forging warriors through discipline, respect and purpose since 1983.');
    expect(long.length).toBeLessThanOrEqual(65);
    expect(long.endsWith('…')).toBe(true);
  });

  it('pages the sitemap leaves out are also kept out of search, and the WKF wording is gone from the defaults', () => {
    const base = readFileSync('src/layouts/Base.astro', 'utf8');
    expect(base).toContain('&& !(currentPath in EXCLUSIONS) && Astro.response.status < 400 && !noindex');
    expect(base).toContain('<title>{seoTitle(title)}</title>');
    expect(base).toContain('process.env.GOOGLE_SITE_VERIFICATION');
    expect(base).toContain('process.env.BING_SITE_VERIFICATION');
    expect(base).not.toMatch(/WKF international pathway/i);
    expect(EXCLUSIONS['/scoreboard']).toBeTruthy();
  });
});
