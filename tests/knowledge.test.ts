import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import {
  createArticle, updateArticle, submitArticle, approveArticle, returnArticle, withdrawArticle,
  publicArticle, publicArticles, liveArticleSlugs, liveCategoryCounts, editorList, articlesAwaitingReview,
  slugifyTitle, KnowledgeError, memberCreateArticle, memberUpdateArticle, memberSubmitArticle, memberArticles,
  loadStarterArticles, startersMissing, MAX_MEMBER_OPEN,
} from '../src/db/knowledge';
import { STARTER_ARTICLES } from '../src/data/knowledge-starter';
import { ForbiddenError, type Principal } from '../src/lib/rbac';

// These tests follow the human-review path; the moderation engine has its own
// file (knowledge-moderation.test.ts). KNOWLEDGE_AUTO_PUBLISH=off is the setting
// the office uses to send every article to a person.
process.env.KNOWLEDGE_AUTO_PUBLISH = 'off';

let db: any;
let author: Principal, reviewer: Principal, gradedExec: Principal, outsider: Principal, noName: Principal;

const BODY = 'Zenkutsu-dachi is the front stance. '.repeat(10);
const REFS = [{ title: 'Best Karate, Vol. 1', publisher: 'Kodansha', url: 'https://example.org/best-karate' }];

async function userWithPerson(email: string, name: string | null) {
  let personId: number | null = null;
  if (name) {
    const [st] = await db.select().from(s.stateUnits).limit(1);
    personId = (await createPerson(db, { principal: { userId: null, label: 'seed', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] } } as any, { fullName: name, stateUnitId: st.id } as any)).id;
  }
  const [u] = await db.insert(s.users).values({ email, personId }).returning({ id: s.users.id });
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
  author = { userId: await userWithPerson('author@example.test', 'Sensei Arjun Mehta'), label: 'author', bindings: [{ role: 'MEDIA_OFFICER', scopeType: 'national', scopeId: null }] };
  reviewer = { userId: await userWithPerson('reviewer@example.test', 'Shihan Kavita Rao'), label: 'reviewer', bindings: [{ role: 'TECHNICAL_DIRECTOR', scopeType: 'national', scopeId: null }] };
  gradedExec = { userId: await userWithPerson('exec@example.test', 'Ravi Kumar'), label: 'exec', bindings: [{ role: 'MEDIA_OFFICER', scopeType: 'national', scopeId: null, grade: 4 }] };
  outsider = { userId: await userWithPerson('member@example.test', 'A Member'), label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
  noName = { userId: await userWithPerson('noname@example.test', null), label: 'noname', bindings: [{ role: 'EDUCATION_OFFICER', scopeType: 'national', scopeId: null }] };
});

describe('Knowledge Centre: writing and review', () => {
  it('makes plain web addresses from titles', () => {
    expect(slugifyTitle('Zenkutsu-dachi: the front stance')).toBe('zenkutsu-dachi-the-front-stance');
    expect(slugifyTitle('Kata & bunkai')).toBe('kata-and-bunkai');
  });

  it('a member cannot write, and a draft is not public', async () => {
    await expect(createArticle(db, { principal: outsider }, { title: 'X', category: 'kata' })).rejects.toBeInstanceOf(ForbiddenError);
    const a = await createArticle(db, { principal: author }, { title: 'Front stance', category: 'technique', bodyMarkdown: BODY, summary: 'How to stand.' });
    expect(a.authorName).toBe('Sensei Arjun Mehta');
    expect(a.status).toBe('draft');
    expect(await publicArticle(db, a.slug)).toBeNull();
  });

  it('refuses review without a summary, a long enough body and a reference', async () => {
    const a = await createArticle(db, { principal: author }, { title: 'Short one', category: 'kata', bodyMarkdown: 'Too short.' });
    await expect(submitArticle(db, { principal: author }, a.id)).rejects.toMatchObject({ code: 'incomplete' });
    await expect(updateArticle(db, { principal: author }, a.id, { references: [{ title: 'Bad', url: 'javascript:alert(1)' }] })).rejects.toMatchObject({ code: 'reference_url' });
  });

  it('runs the whole review: submit, nobody approves their own, return with notes, approve with the checklist', async () => {
    const a = await createArticle(db, { principal: author }, { title: 'Heian Shodan explained', category: 'kata', summary: 'The first Heian kata.', bodyMarkdown: BODY, references: REFS, authorCredentials: '4th Dan' });
    await submitArticle(db, { principal: author }, a.id);
    expect(await articlesAwaitingReview(db, reviewer)).toBeGreaterThan(0);
    expect(await articlesAwaitingReview(db, author)).toBe(0);

    await expect(approveArticle(db, { principal: author }, a.id, { checked: true })).rejects.toMatchObject({ code: 'own_article' });
    await expect(approveArticle(db, { principal: gradedExec }, a.id, { checked: true })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveArticle(db, { principal: noName }, a.id, { checked: true })).rejects.toMatchObject({ code: 'reviewer_name' });
    await expect(approveArticle(db, { principal: reviewer }, a.id, { checked: false })).rejects.toMatchObject({ code: 'checklist' });

    await expect(returnArticle(db, { principal: reviewer }, a.id, '')).rejects.toMatchObject({ code: 'notes_required' });
    const back = await returnArticle(db, { principal: reviewer }, a.id, 'Cite the syllabus for the count of moves.');
    expect(back.status).toBe('draft');
    expect(back.reviewNotes).toMatch(/syllabus/);

    await updateArticle(db, { principal: author }, a.id, { references: [...REFS, { title: 'MMAKF syllabus', url: '/belt-system' }] });
    await submitArticle(db, { principal: author }, a.id);
    const ok = await approveArticle(db, { principal: reviewer }, a.id, { checked: true });
    expect(ok.status).toBe('published');
    expect(ok.reviewerName).toBe('Shihan Kavita Rao');

    const pub = await publicArticle(db, a.slug);
    expect(pub).toMatchObject({ title: 'Heian Shodan explained', authorName: 'Sensei Arjun Mehta', authorCredentials: '4th Dan', reviewerName: 'Shihan Kavita Rao', category: 'kata' });
    expect(pub!.references.map((r) => r.title)).toEqual(['Best Karate, Vol. 1', 'MMAKF syllabus']);
    expect(await liveArticleSlugs(db)).toContain(a.slug);
    expect((await liveCategoryCounts(db)).kata).toBe(1);
  });

  it('a graded executive writes but cannot publish (the staff ladder)', async () => {
    const a = await createArticle(db, { principal: gradedExec }, { title: 'Dojo etiquette', category: 'training', summary: 'Bowing in.', bodyMarkdown: BODY, references: REFS });
    await submitArticle(db, { principal: gradedExec }, a.id);
    await expect(withdrawArticle(db, { principal: gradedExec }, a.id, 'x')).rejects.toBeInstanceOf(ForbiddenError);
    const ok = await approveArticle(db, { principal: reviewer }, a.id, { checked: true });
    expect(ok.status).toBe('published');
  });

  it('an edit to a live article stays private until it is approved again', async () => {
    const [live] = await publicArticles(db, { category: 'kata' });
    const row = (await editorList(db, author)).find((r: any) => r.slug === live.slug)!;
    const edited = await updateArticle(db, { principal: author }, row.id, { title: 'Heian Shodan, revised', bodyMarkdown: `${BODY} An added paragraph.` });
    expect(edited.status).toBe('draft');
    const stillLive = await publicArticle(db, live.slug);
    expect(stillLive!.title).toBe('Heian Shodan explained');
    expect(stillLive!.bodyMarkdown).not.toMatch(/added paragraph/);
    await expect(updateArticle(db, { principal: author }, row.id, { slug: 'a-new-address' })).rejects.toMatchObject({ code: 'slug_fixed' });

    await submitArticle(db, { principal: author }, row.id);
    await approveArticle(db, { principal: reviewer }, row.id, { checked: true });
    const revised = await publicArticle(db, live.slug);
    expect(revised!.title).toBe('Heian Shodan, revised');
    expect(revised!.firstPublishedAt!.getTime()).toBeLessThanOrEqual(revised!.revisedAt!.getTime());
  });

  it('withdrawing takes it off the site, with a reason', async () => {
    const [live] = await publicArticles(db, { q: 'etiquette' });
    expect(live.title).toBe('Dojo etiquette');
    const row = (await editorList(db, reviewer)).find((r: any) => r.slug === live.slug)!;
    await expect(withdrawArticle(db, { principal: reviewer }, row.id, '')).rejects.toMatchObject({ code: 'reason_required' });
    await withdrawArticle(db, { principal: reviewer }, row.id, 'Superseded by the new dojo code.');
    expect(await publicArticle(db, live.slug)).toBeNull();
    expect(await liveArticleSlugs(db)).not.toContain(live.slug);
  });

  it('search escapes LIKE wildcards and rejects bad addresses', async () => {
    expect(await publicArticles(db, { q: '%' })).toEqual([]);
    expect(await publicArticle(db, "x' or 1=1 --")).toBeNull();
    expect(await publicArticle(db, 'Heian-Shodan')).toBeNull();
  });

  it('is a KnowledgeError with a code the API can show', () => {
    const e = new KnowledgeError('x', 'y');
    expect(e.name).toBe('KnowledgeError');
  });
});


describe('members write for the Knowledge Centre', () => {
  it('a member writes under their own name, edits only their own, and sends it for the same review', async () => {
    const own = await memberCreateArticle(db, { principal: outsider }, { title: 'My first grading', category: 'grading', authorName: 'Somebody Famous' });
    expect(own.authorName).toBe('A Member');
    const renamed = await memberUpdateArticle(db, { principal: outsider }, own.id, { authorName: 'Somebody Famous', summary: 'What the day was like.', bodyMarkdown: BODY, references: REFS });
    expect(renamed.authorName).toBe('A Member');
    await expect(memberUpdateArticle(db, { principal: noName }, own.id, { title: 'Hijack' })).rejects.toMatchObject({ code: 'no_member_record' });
    await expect(memberUpdateArticle(db, { principal: author }, own.id, { title: 'Hijack' })).rejects.toMatchObject({ code: 'not_yours' });
    await memberSubmitArticle(db, { principal: outsider }, own.id);
    expect(await publicArticle(db, own.slug)).toBeNull();
    const approved = await approveArticle(db, { principal: reviewer }, own.id, { checked: true });
    expect(approved.status).toBe('published');
    expect((await publicArticle(db, own.slug))!.authorName).toBe('A Member');
    expect((await memberArticles(db, outsider.userId!)).map((r: any) => r.id)).toContain(own.id);
  });

  it('caps the articles one member has open at a time', async () => {
    for (let i = 0; i < MAX_MEMBER_OPEN; i++) {
      try { await memberCreateArticle(db, { principal: outsider }, { title: `Draft ${i}`, category: 'kata' }); } catch { break; }
    }
    await expect(memberCreateArticle(db, { principal: outsider }, { title: 'One too many', category: 'kata' })).rejects.toMatchObject({ code: 'too_many_open' });
  });
});

describe('the starting drafts', () => {
  it('every one has a summary, a real body and at least one reference', () => {
    expect(STARTER_ARTICLES.length).toBeGreaterThanOrEqual(5);
    for (const a of STARTER_ARTICLES) {
      expect(a.summary.length).toBeGreaterThan(40);
      expect(a.bodyMarkdown.length).toBeGreaterThan(1200);
      expect(a.references.length).toBeGreaterThan(0);
      expect(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.slug)).toBe(true);
    }
  });

  it('load as drafts, once, and are not public until reviewed', async () => {
    const first = await loadStarterArticles(db, { principal: author });
    expect(first.created).toBe(STARTER_ARTICLES.length);
    expect(first.review).toBe(STARTER_ARTICLES.length);
    expect(await startersMissing(db)).toBe(0);
    const again = await loadStarterArticles(db, { principal: author });
    expect(again).toMatchObject({ created: 0, skipped: STARTER_ARTICLES.length });
    for (const a of STARTER_ARTICLES) expect(await publicArticle(db, a.slug)).toBeNull();
    await expect(loadStarterArticles(db, { principal: outsider })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
