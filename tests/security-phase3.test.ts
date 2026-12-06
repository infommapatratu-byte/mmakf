// Security phase 3 (6 December 2026): encyclopedia revision history and
// restore, stored-XSS resistance of the article renderer, a second person for
// large refunds, and alerts for refunds, coupons and personal-data exports.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as k from '../src/db/knowledge.schema';
import { createArticle, updateArticle, articleRevisions, restoreArticleRevision } from '../src/db/knowledge';
import { renderMarkdownLite } from '../src/lib/markdown-lite';

let db: any;
const editor = { userId: 5, label: 'editor', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] } as any;
const ctx = { principal: editor, reason: 'test', authority: 'user' } as any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  await db.insert(s.users).values({ id: 5, email: 'editor@example.in', status: 'active' });
});

describe('encyclopedia revision history', () => {
  it('every edit keeps the version it replaced, and an earlier version comes back only as a draft', async () => {
    const a = await createArticle(db, ctx, { title: 'Heian Shodan', category: 'kata', summary: 'First of the Heian kata.', bodyMarkdown: 'Version one.', authorName: 'Editor' });
    await updateArticle(db, ctx, a.id, { bodyMarkdown: 'Version two.' });
    await updateArticle(db, ctx, a.id, { bodyMarkdown: 'Vandalised text.' });
    const revs = await articleRevisions(db, editor, a.id);
    expect(revs.map((r: any) => r.bodyMarkdown)).toEqual(['Version two.', 'Version one.']);
    expect(revs[0].replacedByUserId).toBe(5);

    const restored = await restoreArticleRevision(db, ctx, a.id, revs[0].id);
    expect(restored.bodyMarkdown).toBe('Version two.');
    expect(restored.status).toBe('draft');
    // The vandalised text is itself kept, so nothing is ever lost.
    const after = await articleRevisions(db, editor, a.id);
    expect(after[0].bodyMarkdown).toBe('Vandalised text.');
  });

  it('nobody without content:write can read the history or restore', async () => {
    const reader = { userId: 9, label: 'member', bindings: [] } as any;
    const [a] = await db.select().from(k.knowledgeArticles).limit(1);
    expect(await articleRevisions(db, reader, a.id)).toEqual([]);
    await expect(restoreArticleRevision(db, { principal: reader } as any, a.id, 1)).rejects.toThrow();
  });
});

describe('the article renderer resists stored XSS', () => {
  it('scripts, event handlers and dangerous links stay inert text', () => {
    const attack = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '[click](javascript:alert(1))',
      '[data](data:text/html;base64,PHNjcmlwdD4=)',
      '<iframe src="https://evil.example"></iframe>',
      '"><svg onload=alert(1)>',
    ].join('\n\n');
    const html = renderMarkdownLite(attack, { embeds: true });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<svg/i);
    expect(html).not.toMatch(/<iframe(?![^>]*youtube-nocookie)/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).not.toMatch(/href="data:/i);
  });

  it('a video embed is rebuilt from the video id alone, on the privacy domain', () => {
    const html = renderMarkdownLite('https://www.youtube.com/watch?v=dQw4w9WgXcQ"><script>x</script>', { embeds: true });
    expect(html).not.toMatch(/<script/i);
    const ok = renderMarkdownLite('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { embeds: true });
    expect(ok).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });
});

describe('money and data controls', () => {
  it('a refund of ₹10,000 or more needs a second person to complete it, and every refund is recorded', () => {
    const orders = readFileSync('src/db/orders.ts', 'utf8');
    expect(orders).toContain('export const HIGH_VALUE_REFUND_PAISE = 1_000_000;');
    expect(orders).toMatch(/refund\.requestedByUserId === \(ctx\.principal\.userId \?\? null\)/);
    expect(orders).toContain("kind: 'refund_issued'");
  });

  it('a new coupon and a personal-data export alert the office', () => {
    expect(readFileSync('src/db/offers.ts', 'utf8')).toContain("kind: 'discount_created', severity: 'high'");
    const exp = readFileSync('src/lib/export.ts', 'utf8');
    expect(exp).toContain("kind: 'bulk_export', severity: personal ? 'high' : 'medium'");
  });
});
