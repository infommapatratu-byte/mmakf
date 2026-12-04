// The owner, 10 November 2026: articles need not all be checked by hand; an
// engine moderates. These tests run the whole path on a real database: the
// engine publishes a clean article itself, sends back personal data, hands a
// medical claim to a person, and readers' reports take an article down.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as k from '../src/db/knowledge.schema';
import { createPerson } from '../src/db/federation';
import {
  memberCreateArticle, memberUpdateArticle, memberSubmitArticle, approveArticle, publicArticle, loadStarterArticles,
  reportArticle, openReports, dismissReports, REPORT_THRESHOLD, autoModerationOn,
} from '../src/db/knowledge';
import { ENGINE_NAME } from '../src/lib/moderation';
import { STARTER_ARTICLES } from '../src/data/knowledge-starter';
import type { Principal } from '../src/lib/rbac';

process.env.KNOWLEDGE_AUTO_PUBLISH = 'on';
let db: any;
let writer: Principal, reviewer: Principal;
const BODY = 'Heian Shodan opens with a turn to the left into a front stance and a downward block. Practise each turn slowly, then at speed, keeping the hips level. '.repeat(8);
const REFS = [{ title: 'MMAKF kata library', url: '/kata' }];
/** A distinct text for each article, so the near-copy rule has nothing to match. */
const TOPICS: Record<string, string[]> = {
  health: ['Warm the shoulders with slow circles before any striking drill.', 'Hydrate between rounds and stop when the breath runs short.', 'Rest days let the tendons of the ankle adapt to deep stances.', 'Stretch the hip flexors after kiba-dachi work, never before speed drills.'],
  breathing: ['Exhale through the mouth as the technique lands and the body locks.', 'Inhale through the nose while the hand returns to hikite at the hip.', 'Sanchin breathing in Goju-ryu shows how breath and tension work together.', 'Count each breath during mokuso so the mind settles before class.'],
};
const PARAGRAPH_BREAK = String.fromCharCode(10, 10);
const textAbout = (topic: string, extra = '') => `${Array.from({ length: 6 }, (_, i) => TOPICS[topic].map((t, j) => `${t} (${i + 1}.${j + 1})`).join(' ')).join(PARAGRAPH_BREAK)} ${extra}`;

async function userWithPerson(email: string, name: string) {
  const [st] = await db.select().from(s.stateUnits).limit(1);
  const p = await createPerson(db, { principal: { userId: null, label: 'seed', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] } } as any, { fullName: name, stateUnitId: st.id } as any);
  const [u] = await db.insert(s.users).values({ email, personId: p.id }).returning({ id: s.users.id });
  return u.id as number;
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' });
  writer = { userId: await userWithPerson('writer@example.test', 'Meera Iyer'), label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
  reviewer = { userId: await userWithPerson('editor@example.test', 'Shihan Kavita Rao'), label: 'editor', bindings: [{ role: 'TECHNICAL_DIRECTOR', scopeType: 'national', scopeId: null }] };
});

async function write(title: string, body: string) {
  const a = await memberCreateArticle(db, { principal: writer }, { title, category: 'kata' });
  await memberUpdateArticle(db, { principal: writer }, a.id, { summary: 'A routine for home practice.', bodyMarkdown: body, references: REFS });
  return a;
}

describe('the engine decides', () => {
  it('is on unless the office turns it off', () => {
    expect(autoModerationOn({})).toBe(true);
    expect(autoModerationOn({ KNOWLEDGE_AUTO_PUBLISH: 'off' })).toBe(false);
  });

  it('publishes a clean article at once, and says so', async () => {
    const a = await write('Heian Shodan at home', BODY);
    const row = await memberSubmitArticle(db, { principal: writer }, a.id);
    expect(row.status).toBe('published');
    expect(row.autoPublished).toBe(true);
    expect(row.reviewerName).toBe(ENGINE_NAME);
    expect(row.moderation.verdict).toBe('publish');
    expect((await publicArticle(db, a.slug))?.title).toBe('Heian Shodan at home');
  });

  it('sends personal data back to the writer, with the reason', async () => {
    const a = await write('Join my class', `${BODY} Call me on 98765 43210 to join.`);
    const row = await memberSubmitArticle(db, { principal: writer }, a.id);
    expect(row.status).toBe('draft');
    expect(row.reviewNotes).toMatch(/phone number/);
    expect(await publicArticle(db, a.slug)).toBeNull();
  });

  it('hands a medical claim to a person, who decides', async () => {
    const a = await write('Karate and health', textAbout('health', 'Regular kata practice cures asthma.'));
    const row = await memberSubmitArticle(db, { principal: writer }, a.id);
    expect(row.status).toBe('in_review');
    expect(row.moderation.findings.map((f: any) => f.rule)).toContain('medical_claim');
    expect(await publicArticle(db, a.slug)).toBeNull();
    const ok = await approveArticle(db, { principal: reviewer }, a.id, { checked: true });
    expect(ok.status).toBe('published');
    expect(ok.autoPublished).toBe(false);
    expect(ok.reviewerName).toBe('Shihan Kavita Rao');
  });

  it('keeps web research imports behind a named review even when the automatic check is on', async () => {
    const importBody = Array.from({ length: 12 }, (_, i) =>
      `Research-import verification paragraph ${i + 1}: this distinct source-backed draft explains the evidence, identifies what a named editor should verify, and records that a citation is not a permission to copy another publisher’s writing or images.`
    ).join(PARAGRAPH_BREAK);
    const a = await write('Judo class research import', importBody);
    await db.update(k.knowledgeArticles).set({
      editorialReviewRequired: true,
      sourceProvenance: { format: 'mmakf-knowledge-import/v1', packId: 'judo-pack', sourceCheckedAt: '2026-12-04', rightsBasis: 'original-synthesis', sourceCount: 2 },
    }).where(eq(k.knowledgeArticles.id, a.id));

    const submitted = await memberSubmitArticle(db, { principal: writer }, a.id);
    expect(submitted.status).toBe('in_review');
    expect(submitted.autoPublished).toBe(false);
    expect(submitted.moderation).toBeNull();
    expect(await publicArticle(db, a.slug)).toBeNull();

    const approved = await approveArticle(db, { principal: reviewer }, a.id, { checked: true });
    expect(approved.status).toBe('published');
    expect(approved.autoPublished).toBe(false);
    expect((await publicArticle(db, a.slug))?.sourceProvenance).toMatchObject({ packId: 'judo-pack', sourceCount: 2 });
  });
});

describe('readers report, and enough reports take an article down', () => {
  it('one report per reader; the threshold withdraws it; the office can dismiss or restore', async () => {
    const a = await write('Kata breathing', textAbout('breathing'));
    await memberSubmitArticle(db, { principal: writer }, a.id);
    expect((await publicArticle(db, a.slug))).not.toBeNull();

    await reportArticle(db, { slug: a.slug, reason: 'wrong', reporterKey: 'reader-1' });
    const again = await reportArticle(db, { slug: a.slug, reason: 'wrong', reporterKey: 'reader-1' });
    expect(again).toEqual({ reports: 1, hidden: false });
    await expect(reportArticle(db, { slug: a.slug, reason: 'nonsense', reporterKey: 'reader-2' })).rejects.toMatchObject({ code: 'bad_reason' });

    for (let i = 2; i <= REPORT_THRESHOLD; i++) await reportArticle(db, { slug: a.slug, reason: 'copied', note: 'Looks copied', reporterKey: `reader-${i}` });
    expect(await publicArticle(db, a.slug)).toBeNull();
    const [row] = await db.select().from(k.knowledgeArticles).where(eq(k.knowledgeArticles.id, a.id));
    expect(row.status).toBe('withdrawn');
    expect(row.withdrawnReason).toMatch(/readers reported/);
    expect((await openReports(db, reviewer)).filter((r: any) => r.articleId === a.id)).toHaveLength(REPORT_THRESHOLD);

    // The writer fixes it and sends it again; a clean article goes straight back up.
    await memberUpdateArticle(db, { principal: writer }, a.id, { bodyMarkdown: textAbout('breathing', 'Breathe out sharply on each technique.') });
    const back = await memberSubmitArticle(db, { principal: writer }, a.id);
    expect(back.status).toBe('published');
    const d = await dismissReports(db, { principal: reviewer }, a.id);
    expect(d.dismissed).toBe(REPORT_THRESHOLD);
    expect((await openReports(db, reviewer)).filter((r: any) => r.articleId === a.id)).toHaveLength(0);
  });
});

describe('the starting drafts', () => {
  it('load and go through the engine: every one passes and is published', async () => {
    const r = await loadStarterArticles(db, { principal: reviewer });
    expect(r).toMatchObject({ created: STARTER_ARTICLES.length, published: STARTER_ARTICLES.length, review: 0, returned: 0 });
    for (const a of STARTER_ARTICLES) expect((await publicArticle(db, a.slug))?.reviewerName).toBe(ENGINE_NAME);
    const india = await publicArticle(db, 'india-martial-traditions');
    expect(india?.bodyMarkdown).toMatch(/Parashurama/);
    expect(india?.bodyMarkdown).toMatch(/432 crore years/);
  });
});
