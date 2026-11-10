import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import {
  createArticle, updateArticle, submitArticle, approveArticle, returnArticle, withdrawArticle,
  publicArticle, publicArticles, liveArticleSlugs, liveCategoryCounts, editorList, articlesAwaitingReview,
  slugifyTitle, KnowledgeError,
} from '../src/db/knowledge';
import { ForbiddenError, type Principal } from '../src/lib/rbac';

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
