// The Knowledge Centre: articles written by named authors, checked by a second
// person, published with their references.
//
// WORKFLOW
//   draft      the author writes (content:write). Editing a live article
//              returns its working copy here; the public keeps reading the
//              approved copy until the change is reviewed.
//   in_review  submitted. Needs a title, a body and at least one reference:
//              a federation that publishes knowledge says where it came from.
//   published  a reviewer holding content:publish who is NOT the author (or the
//              person who submitted it) confirmed the editorial checklist and
//              approved it. Only this step writes the published_* copy.
//   withdrawn  taken down by a reviewer, with the reason. The published copy is
//              kept as the record of what was said.
//
// A reviewer may instead return the article with notes, and it goes back to
// draft. On the staff ladder 'content:publish' is a deciding action, so staff
// below manager write articles but cannot publish them (src/lib/rbac.ts).
//
// The wording is the author's and the decision is the reviewer's. Nothing here
// writes an article.

import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import * as s from './schema';
import * as k from './knowledge.schema';
import { assertCanAnywhere, canAnywhere, type Principal } from '../lib/rbac';
import { writeAudit, type AuditContext } from './federation';
import { isUniqueViolation } from './pgerror';
import { safeHref } from '../lib/markdown-lite';
import { STARTER_ARTICLES, STARTER_AUTHOR } from '../data/knowledge-starter';
import { moderateArticle, findingsText, ENGINE_NAME, type ModerationResult } from '../lib/moderation';
import { youtubeId } from '../lib/markdown-lite';

type DB = any;

export class KnowledgeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'KnowledgeError';
    this.code = code;
  }
}
export const isKnowledgeError = (e: unknown): e is KnowledgeError =>
  e instanceof KnowledgeError || (e as any)?.name === 'KnowledgeError';

export const KNOWLEDGE_CATEGORIES: Array<{ key: string; label: string }> = [
  { key: 'discipline', label: 'Martial arts and disciplines' },
  { key: 'technique', label: 'Techniques and kihon' },
  { key: 'kata', label: 'Kata' },
  { key: 'kumite', label: 'Kumite and competition' },
  { key: 'grading', label: 'Belts and grading' },
  { key: 'training', label: 'Training and conditioning' },
  { key: 'safety', label: 'Safety and safeguarding' },
  { key: 'equipment', label: 'Equipment and buying guides' },
  { key: 'rules', label: 'Rules and competition' },
  { key: 'culture', label: 'Culture and traditions' },
  { key: 'history', label: 'History and tradition' },
  { key: 'parents', label: 'For parents' },
  { key: 'coaching', label: 'For coaches' },
  { key: 'federation', label: 'The federation' },
];
export const categoryLabel = (key: string | null | undefined) =>
  KNOWLEDGE_CATEGORIES.find((c) => c.key === key)?.label ?? 'Articles';

/** What the reviewer confirms before approving. Shown beside the approve button. */
export const REVIEW_CHECKLIST = [
  'Every factual claim is supported by a listed reference, or is the federation’s own published rule; no source text or image is reused without permission.',
  'No medical, psychological or injury-treatment claim; health matters point the reader to a qualified professional.',
  'No promise of employment, earnings, selection, or a qualification the federation does not award (no degrees; an MMAKF grade is not a WKF, SGFI or SAI licence).',
  'The author’s name and stated credentials are accurate.',
  'Nothing identifies a child, and no photograph or name is used without consent.',
  'Every video and picture is the federation’s own, or used with its owner’s permission.',
];

const MIN_BODY = 200;
const MAX_BODY = 60_000;
const MAX_REFS = 30;

const clean = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

export function slugifyTitle(title: string): string {
  return String(title ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 80).replace(/-+$/, '') || 'article';
}

export interface ReferenceInput { title: string; url?: string | null; publisher?: string | null; note?: string | null }

function normaliseReferences(refs: ReferenceInput[] | undefined): Array<Required<ReferenceInput>> {
  const out: Array<Required<ReferenceInput>> = [];
  for (const r of (refs ?? []).slice(0, MAX_REFS + 1)) {
    if (!r) continue;
    const title = clean(r.title, 300);
    const url = clean(r.url, 1000);
    if (!title && !url) continue;
    if (!title) throw new KnowledgeError('reference_title', 'Every reference needs a title (the book, article, rule or page it points to).');
    if (url && !(safeHref(url) && (/^https?:\/\//i.test(url) || url.startsWith('/')))) {
      throw new KnowledgeError('reference_url', `“${title}”: a reference link starts with https:// or is a page on this site (/…).`);
    }
    out.push({ title, url: url ?? null, publisher: clean(r.publisher, 200), note: clean(r.note, 500) });
  }
  if (out.length > MAX_REFS) throw new KnowledgeError('too_many_references', `An article lists at most ${MAX_REFS} references.`);
  return out;
}

async function loadArticle(db: DB, id: number) {
  const row = (await db.select().from(k.knowledgeArticles).where(eq(k.knowledgeArticles.id, Number(id))).limit(1))[0];
  if (!row) throw new KnowledgeError('not_found', 'No such article.');
  return row;
}

async function nameOfUser(db: DB, userId: number | null | undefined): Promise<string | null> {
  if (userId == null) return null;
  const r = (await db.select({ name: s.persons.fullName })
    .from(s.users).innerJoin(s.persons, eq(s.users.personId, s.persons.id))
    .where(eq(s.users.id, userId)).limit(1))[0];
  return r?.name ?? null;
}

export interface ArticleInput {
  title: string;
  category: string;
  summary?: string | null;
  bodyMarkdown?: string | null;
  authorName?: string | null;
  authorCredentials?: string | null;
  slug?: string | null;
  references?: ReferenceInput[];
}

function checkCategory(category: string) {
  if (!KNOWLEDGE_CATEGORIES.some((c) => c.key === category)) throw new KnowledgeError('bad_category', 'Choose a category from the list.');
}

/** Start an article. The byline defaults to the author's own member name. */
export async function createArticle(db: DB, ctx: AuditContext, input: ArticleInput, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  return createArticleUnchecked(db, ctx, input, now);
}

async function createArticleUnchecked(db: DB, ctx: AuditContext, input: ArticleInput, now: Date) {
  const title = clean(input.title, 200);
  if (!title) throw new KnowledgeError('title_required', 'An article needs a title.');
  checkCategory(String(input.category ?? ''));
  const authorName = clean(input.authorName, 160) ?? (await nameOfUser(db, ctx.principal?.userId));
  if (!authorName) throw new KnowledgeError('author_required', 'Give the author’s name as it should appear on the article.');
  const body = typeof input.bodyMarkdown === 'string' ? input.bodyMarkdown.slice(0, MAX_BODY) : '';
  const refs = normaliseReferences(input.references);
  const base = input.slug ? slugifyTitle(input.slug) : slugifyTitle(title);

  for (let n = 1; n <= 20; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    try {
      return await db.transaction(async (tx: DB) => {
        const [row] = await tx.insert(k.knowledgeArticles).values({
          slug, category: input.category, title, summary: clean(input.summary, 400), bodyMarkdown: body,
          authorName, authorCredentials: clean(input.authorCredentials, 200),
          authorUserId: ctx.principal?.userId ?? null, status: 'draft', createdAt: now, updatedAt: now,
        }).returning();
        if (refs.length) {
          await tx.insert(k.knowledgeReferences).values(refs.map((r, i) => ({ articleId: row.id, ...r, displayOrder: i })));
        }
        await writeAudit(tx, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'create', newValue: { slug, title, category: input.category, authorName } });
        return row;
      });
    } catch (err) {
      if (isUniqueViolation(err) && !input.slug) continue;
      if (isUniqueViolation(err)) throw new KnowledgeError('slug_taken', 'Another article already uses that web address.');
      throw err;
    }
  }
  throw new KnowledgeError('slug_taken', 'Choose a different title or web address.');
}

/**
 * Save the working copy. Editing an article under review recalls it to draft;
 * editing a live article leaves the public copy online until it is re-approved.
 * The web address is fixed once an article has been published.
 */
export async function updateArticle(db: DB, ctx: AuditContext, id: number, input: Partial<ArticleInput>, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  return updateArticleUnchecked(db, ctx, id, input, now);
}

async function updateArticleUnchecked(db: DB, ctx: AuditContext, id: number, input: Partial<ArticleInput>, now: Date) {
  const row = await loadArticle(db, id);
  const patch: Record<string, unknown> = { updatedAt: now };
  if (input.title !== undefined) {
    const title = clean(input.title, 200);
    if (!title) throw new KnowledgeError('title_required', 'An article needs a title.');
    patch.title = title;
  }
  if (input.category !== undefined) { checkCategory(String(input.category)); patch.category = input.category; }
  if (input.summary !== undefined) patch.summary = clean(input.summary, 400);
  if (input.bodyMarkdown !== undefined) patch.bodyMarkdown = String(input.bodyMarkdown ?? '').slice(0, MAX_BODY);
  if (input.authorName !== undefined) {
    const a = clean(input.authorName, 160);
    if (!a) throw new KnowledgeError('author_required', 'Give the author’s name as it should appear on the article.');
    patch.authorName = a;
  }
  if (input.authorCredentials !== undefined) patch.authorCredentials = clean(input.authorCredentials, 200);
  if (input.slug !== undefined && input.slug !== null && slugifyTitle(input.slug) !== row.slug) {
    if (row.firstPublishedAt) throw new KnowledgeError('slug_fixed', 'A published article keeps its web address, so links to it keep working.');
    patch.slug = slugifyTitle(input.slug);
  }
  const refs = input.references !== undefined ? normaliseReferences(input.references) : null;
  // Any edit to a submitted, live or withdrawn article puts its working copy back to draft.
  if (row.status !== 'draft') patch.status = 'draft';

  try {
    return await db.transaction(async (tx: DB) => {
      // Revision history (security phase 3): the version this edit replaces is
      // kept, with who saved over it, so it can be read and restored.
      if (['title', 'summary', 'category', 'bodyMarkdown', 'authorName', 'authorCredentials'].some((f) => f in patch)) {
        await tx.insert(k.knowledgeArticleRevisions).values({
          articleId: row.id, title: row.title, summary: row.summary ?? null, category: row.category ?? null,
          bodyMarkdown: row.bodyMarkdown ?? '', authorName: row.authorName ?? null, authorCredentials: row.authorCredentials ?? null,
          statusBefore: row.status ?? null, replacedByUserId: ctx.principal?.userId ?? null, replacedAt: now,
        });
      }
      const [updated] = await tx.update(k.knowledgeArticles).set(patch).where(eq(k.knowledgeArticles.id, row.id)).returning();
      if (refs) {
        await tx.delete(k.knowledgeReferences).where(eq(k.knowledgeReferences.articleId, row.id));
        if (refs.length) await tx.insert(k.knowledgeReferences).values(refs.map((r, i) => ({ articleId: row.id, ...r, displayOrder: i })));
      }
      await writeAudit(tx, ctx, {
        entityType: 'knowledge_article', entityId: row.id, action: 'update',
        newValue: { event: 'edited', fields: Object.keys(patch).filter((f) => f !== 'updatedAt'), references: refs ? refs.length : undefined, statusBefore: row.status },
      });
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new KnowledgeError('slug_taken', 'Another article already uses that web address.');
    throw err;
  }
}

/** An article's earlier versions, newest first (editors only). */
export async function articleRevisions(db: DB, principal: Principal | null, articleId: number, limit = 50) {
  if (!principal || !canAnywhere(principal, 'content:write')) return [];
  return db.select().from(k.knowledgeArticleRevisions).where(eq(k.knowledgeArticleRevisions.articleId, articleId))
    .orderBy(desc(k.knowledgeArticleRevisions.replacedAt), desc(k.knowledgeArticleRevisions.id)).limit(Math.max(1, Math.min(200, limit)));
}

/**
 * Put an earlier version back as the working copy. It is an ordinary edit: the
 * current text is kept as a revision first, the article returns to draft, and
 * only a named reviewer's approval publishes it again.
 */
export async function restoreArticleRevision(db: DB, ctx: AuditContext, articleId: number, revisionId: number, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  const [rev] = await db.select().from(k.knowledgeArticleRevisions)
    .where(and(eq(k.knowledgeArticleRevisions.id, revisionId), eq(k.knowledgeArticleRevisions.articleId, articleId))).limit(1);
  if (!rev) throw new KnowledgeError('no_revision', 'That earlier version is not on record for this article.');
  const updated = await updateArticleUnchecked(db, ctx, articleId, {
    title: rev.title, summary: rev.summary ?? '', category: rev.category ?? undefined, bodyMarkdown: rev.bodyMarkdown,
    ...(rev.authorName ? { authorName: rev.authorName } : {}), authorCredentials: rev.authorCredentials ?? '',
  } as any, now);
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: articleId, action: 'update', newValue: { event: 'restored', revisionId } });
  return updated;
}

export async function referencesOf(db: DB, articleId: number) {
  return db.select().from(k.knowledgeReferences)
    .where(eq(k.knowledgeReferences.articleId, articleId))
    .orderBy(asc(k.knowledgeReferences.displayOrder), asc(k.knowledgeReferences.id));
}

/** Send the working copy for review. */
export async function submitArticle(db: DB, ctx: AuditContext, id: number, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  return submitArticleUnchecked(db, ctx, id, now);
}

async function submitArticleUnchecked(db: DB, ctx: AuditContext, id: number, now: Date) {
  const row = await loadArticle(db, id);
  if (row.status === 'in_review') return row;
  if (row.status === 'published') throw new KnowledgeError('nothing_to_review', 'This article is live and unchanged; edit it first.');
  const reasons: string[] = [];
  if (!row.title?.trim()) reasons.push('a title');
  if ((row.bodyMarkdown ?? '').trim().length < MIN_BODY) reasons.push(`a body of at least ${MIN_BODY} characters`);
  if (!row.summary?.trim()) reasons.push('a one-line summary');
  const refs = await referencesOf(db, row.id);
  if (!refs.length) reasons.push('at least one reference');
  if (reasons.length) throw new KnowledgeError('incomplete', `Before review the article needs ${reasons.join(', ')}.`);
  const submittedBy = ctx.principal?.userId ?? null;

  if (row.editorialReviewRequired || !autoModerationOn()) {
    const [updated] = await db.update(k.knowledgeArticles)
      .set({ status: 'in_review', submittedAt: now, submittedByUserId: submittedBy, updatedAt: now, moderation: null })
      .where(eq(k.knowledgeArticles.id, row.id)).returning();
    await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'update', newValue: { event: row.editorialReviewRequired ? 'research_import_submitted_for_human_review' : 'submitted', slug: row.slug } });
    return updated;
  }

  // The moderation engine reads it first (src/lib/moderation.ts).
  const result = await moderate(db, row, refs, now);
  if (result.verdict === 'return') {
    const [updated] = await db.update(k.knowledgeArticles)
      .set({ status: 'draft', reviewNotes: `Returned by the automatic check:\n${findingsText(result)}`, moderation: result, updatedAt: now })
      .where(eq(k.knowledgeArticles.id, row.id)).returning();
    await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'reject', newValue: { event: 'auto_returned', slug: row.slug, rules: result.findings.map((f) => f.rule) } });
    return updated;
  }
  if (result.verdict === 'review') {
    const [updated] = await db.update(k.knowledgeArticles)
      .set({ status: 'in_review', submittedAt: now, submittedByUserId: submittedBy, moderation: result, updatedAt: now })
      .where(eq(k.knowledgeArticles.id, row.id)).returning();
    await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'update', newValue: { event: 'submitted_flagged', slug: row.slug, rules: result.findings.map((f) => f.rule) } });
    return updated;
  }
  const published = await writePublishedCopy(db, { ...row, submittedAt: now, submittedByUserId: submittedBy }, refs, { userId: null, name: ENGINE_NAME }, now, result);
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'approve', newValue: { event: 'auto_published', slug: row.slug, title: row.title, references: refs.length } });
  return published;
}

/**
 * The moderation engine is on unless KNOWLEDGE_AUTO_PUBLISH=off, which sends
 * every article to a person instead (the office may choose that at any time).
 */
export function autoModerationOn(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.KNOWLEDGE_AUTO_PUBLISH ?? '').trim().toLowerCase() !== 'off';
}

/** Run the engine on an article, with what it needs from the database. */
async function moderate(db: DB, row: any, refs: any[], now: Date): Promise<ModerationResult> {
  const existing = await db.select({ slug: k.knowledgeArticles.slug, title: k.knowledgeArticles.publishedTitle, body: k.knowledgeArticles.publishedBodyMarkdown })
    .from(k.knowledgeArticles).where(and(liveWhere, ne(k.knowledgeArticles.id, row.id))).limit(500);
  const ids = [...new Set(String(row.bodyMarkdown ?? '').split('\n').map((l: string) => youtubeId(l.trim())).filter((x): x is string => !!x))];
  const library = ids.length
    ? await db.select({ id: s.mediaAssets.externalId }).from(s.mediaAssets).where(and(inArray(s.mediaAssets.externalId, ids), eq(s.mediaAssets.published, true)))
    : [];
  let authorGrade: string | null = null;
  if (row.authorUserId != null) {
    const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, row.authorUserId)).limit(1);
    if (u?.personId) {
      const ranks = await db.select({ label: s.rankRecords.gradeLabel, kind: s.rankRecords.kind, awardedOn: s.rankRecords.awardedOn })
        .from(s.rankRecords).where(and(eq(s.rankRecords.personId, u.personId), eq(s.rankRecords.status, 'active')));
      const top = ranks.sort((a: any, b: any) => (a.kind !== b.kind ? (a.kind === 'dan' ? -1 : 1) : String(b.awardedOn).localeCompare(String(a.awardedOn))))[0];
      authorGrade = top?.label ?? null;
    }
  }
  return moderateArticle({
    title: row.title, summary: row.summary ?? null, bodyMarkdown: row.bodyMarkdown ?? '',
    references: refs.map((r: any) => ({ title: r.title, url: r.url ?? null })), authorCredentials: row.authorCredentials ?? null,
  }, {
    existing: existing.filter((e: any) => e.body).map((e: any) => ({ slug: e.slug, title: e.title ?? e.slug, bodyMarkdown: e.body })),
    libraryVideoIds: new Set(library.map((l: any) => String(l.id))),
    authorGrade,
  }, now);
}

/** Make the working copy the published copy: by a person (approve) or by the engine. */
async function writePublishedCopy(db: DB, row: any, refs: any[], reviewer: { userId: number | null; name: string }, now: Date, moderation: ModerationResult | null) {
  const published = refs.map((r: any) => ({ title: r.title, url: r.url, publisher: r.publisher, note: r.note }));
  const [updated] = await db.update(k.knowledgeArticles).set({
    status: 'published', reviewNotes: null,
    publishedTitle: row.title, publishedSummary: row.summary, publishedBodyMarkdown: row.bodyMarkdown,
    publishedCategory: row.category, publishedAuthorName: row.authorName, publishedAuthorCredentials: row.authorCredentials,
    publishedReferences: published, publishedSourceProvenance: row.sourceProvenance ?? null,
    reviewerUserId: reviewer.userId, reviewerName: reviewer.name,
    firstPublishedAt: row.firstPublishedAt ?? now, revisedAt: now, withdrawnAt: null, withdrawnReason: null, updatedAt: now,
    submittedAt: row.submittedAt ?? now, submittedByUserId: row.submittedByUserId ?? null,
    autoPublished: reviewer.userId == null, ...(moderation ? { moderation } : {}),
  }).where(eq(k.knowledgeArticles.id, row.id)).returning();
  return updated;
}

function assertReviewer(ctx: AuditContext, row: any) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const me = ctx.principal?.userId ?? null;
  if (me == null) throw new KnowledgeError('named_reviewer', 'A review is signed by a named person. Sign in with your own account.');
  if (me === row.authorUserId || me === row.submittedByUserId) {
    throw new KnowledgeError('own_article', 'An article is reviewed by someone other than the person who wrote or submitted it.');
  }
}

/** Approve and publish: the working copy becomes what the public reads. */
export async function approveArticle(db: DB, ctx: AuditContext, id: number, input: { checked: boolean }, now: Date = new Date()) {
  const row = await loadArticle(db, id);
  assertReviewer(ctx, row);
  if (row.status !== 'in_review') throw new KnowledgeError('not_in_review', 'Only an article sent for review can be approved.');
  if (input?.checked !== true) throw new KnowledgeError('checklist', 'Confirm the editorial checklist before approving.');
  const reviewerName = await nameOfUser(db, ctx.principal?.userId);
  if (!reviewerName) throw new KnowledgeError('reviewer_name', 'Your account has no member record, so the review cannot carry your name. Ask the office to link it.');
  const refs = await referencesOf(db, row.id);
  const updated = await writePublishedCopy(db, row, refs, { userId: ctx.principal!.userId!, name: reviewerName }, now, null);
  // A person has now looked at it: any readers' reports that took it down are settled.
  await db.update(k.knowledgeReports).set({ resolvedAt: now, resolvedByUserId: ctx.principal!.userId })
    .where(and(eq(k.knowledgeReports.articleId, row.id), isNull(k.knowledgeReports.resolvedAt)));
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'approve', newValue: { slug: row.slug, title: row.title, references: refs.length, reviewerName } });
  return updated;
}

/** Return to the author with notes. */
export async function returnArticle(db: DB, ctx: AuditContext, id: number, notes: string, now: Date = new Date()) {
  const row = await loadArticle(db, id);
  assertReviewer(ctx, row);
  if (row.status !== 'in_review') throw new KnowledgeError('not_in_review', 'Only an article sent for review can be returned.');
  const n = clean(notes, 2000);
  if (!n) throw new KnowledgeError('notes_required', 'Say what needs to change.');
  const [updated] = await db.update(k.knowledgeArticles).set({ status: 'draft', reviewNotes: n, updatedAt: now })
    .where(eq(k.knowledgeArticles.id, row.id)).returning();
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'reject', newValue: { slug: row.slug, notes: n } });
  return updated;
}

/** Take a live article down, with the reason. */
export async function withdrawArticle(db: DB, ctx: AuditContext, id: number, reason: string, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  if (ctx.principal?.userId == null) throw new KnowledgeError('named_reviewer', 'Sign in with your own account.');
  const row = await loadArticle(db, id);
  if (!row.publishedBodyMarkdown || row.status === 'withdrawn') throw new KnowledgeError('not_live', 'This article is not on the public site.');
  const r = clean(reason, 1000);
  if (!r) throw new KnowledgeError('reason_required', 'Give the reason for withdrawing it.');
  const [updated] = await db.update(k.knowledgeArticles).set({ status: 'withdrawn', withdrawnAt: now, withdrawnReason: r, updatedAt: now })
    .where(eq(k.knowledgeArticles.id, row.id)).returning();
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: row.id, action: 'revoke', newValue: { slug: row.slug, reason: r } });
  return updated;
}

// ── Members writing ─────────────────────────────────────────────────────────────
//
// "Others may also post" (the owner, 10 November 2026). Any member with a
// member record may write for the Knowledge Centre. The byline is always their
// own member name; they edit only their own articles; and nothing they write
// reaches the public without the same second-person review as the office's.

/**
 * The researched starting drafts (src/data/knowledge-starter.ts), loaded as
 * ordinary drafts. Each is published only after a second person reviews it;
 * the account that loads them is recorded as their author and so cannot be
 * the one who approves them. A draft already loaded is left alone.
 */
export async function loadStarterArticles(db: DB, ctx: AuditContext, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  let created = 0;
  let skipped = 0;
  let published = 0;
  let review = 0;
  let returned = 0;
  for (const a of STARTER_ARTICLES) {
    const [exists] = await db.select({ id: k.knowledgeArticles.id }).from(k.knowledgeArticles).where(eq(k.knowledgeArticles.slug, a.slug)).limit(1);
    if (exists) { skipped++; continue; }
    const row = await createArticleUnchecked(db, ctx, {
      title: a.title, category: a.category, summary: a.summary, bodyMarkdown: a.bodyMarkdown,
      authorName: STARTER_AUTHOR, slug: a.slug, references: a.references,
    }, now);
    created++;
    const after = await submitArticleUnchecked(db, ctx, row.id, now);
    if (after.status === 'published') published++;
    else if (after.status === 'in_review') review++;
    else returned++;
  }
  return { created, skipped, published, review, returned };
}

/** How many of the starting drafts are not yet loaded. */
export async function startersMissing(db: DB): Promise<number> {
  const rows = await db.select({ slug: k.knowledgeArticles.slug }).from(k.knowledgeArticles);
  const have = new Set(rows.map((r: any) => r.slug));
  return STARTER_ARTICLES.filter((a) => !have.has(a.slug)).length;
}

// ── Readers' reports ────────────────────────────────────────────────────────────

export const REPORT_REASONS: Array<{ key: string; label: string }> = [
  { key: 'wrong', label: 'Wrong or misleading' },
  { key: 'copied', label: 'Copied from somewhere else' },
  { key: 'offensive', label: 'Offensive' },
  { key: 'personal', label: 'Shows someone’s personal information' },
  { key: 'unsafe', label: 'Unsafe advice' },
  { key: 'other', label: 'Something else' },
];

/** Reports from this many different readers take an article down until the office looks. */
export const REPORT_THRESHOLD = 3;

/**
 * A reader reports a live article. One report per reader per article; when
 * REPORT_THRESHOLD different readers have reported it, it is withdrawn at once
 * and waits for the office. `reporterKey` identifies the reader without storing
 * who they are (a hash of their account or address, made by the caller).
 */
export async function reportArticle(db: DB, input: { slug: string; reason: string; note?: string | null; reporterKey: string }, now: Date = new Date()) {
  if (!REPORT_REASONS.some((r) => r.key === input.reason)) throw new KnowledgeError('bad_reason', 'Choose what is wrong with the article.');
  const key = String(input.reporterKey ?? '').slice(0, 128);
  if (!key) throw new KnowledgeError('bad_reporter', 'The report could not be recorded.');
  const row = (await db.select().from(k.knowledgeArticles).where(and(eq(k.knowledgeArticles.slug, String(input.slug ?? '')), liveWhere)).limit(1))[0];
  if (!row) throw new KnowledgeError('not_found', 'That article is not on the site.');
  await db.insert(k.knowledgeReports).values({ articleId: row.id, reason: input.reason, note: clean(input.note, 1000), reporterKey: key, createdAt: now })
    .onConflictDoNothing();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(k.knowledgeReports)
    .where(and(eq(k.knowledgeReports.articleId, row.id), isNull(k.knowledgeReports.resolvedAt)));
  let hidden = false;
  if (Number(n) >= REPORT_THRESHOLD) {
    await db.update(k.knowledgeArticles).set({
      status: 'withdrawn', withdrawnAt: now, updatedAt: now,
      withdrawnReason: `Taken down automatically after ${Number(n)} readers reported it. The office will look at it.`,
    }).where(eq(k.knowledgeArticles.id, row.id));
    // No person did this: the audit names the automatic rule that acted.
    const automatic = { principal: { userId: null, label: 'readers’ reports (automatic)', bindings: [] } } as unknown as AuditContext;
    await writeAudit(db, automatic, { entityType: 'knowledge_article', entityId: row.id, action: 'revoke', newValue: { event: 'hidden_after_reports', slug: row.slug, reports: Number(n) } });
    hidden = true;
  }
  return { reports: Number(n), hidden };
}

/** Open reports, by article, for the office. */
export async function openReports(db: DB, principal: Principal | null) {
  assertCanAnywhere(principal, 'content:publish');
  return db.select({
    articleId: k.knowledgeReports.articleId, reason: k.knowledgeReports.reason, note: k.knowledgeReports.note,
    createdAt: k.knowledgeReports.createdAt, title: k.knowledgeArticles.title, slug: k.knowledgeArticles.slug,
  }).from(k.knowledgeReports)
    .innerJoin(k.knowledgeArticles, eq(k.knowledgeReports.articleId, k.knowledgeArticles.id))
    .where(isNull(k.knowledgeReports.resolvedAt))
    .orderBy(desc(k.knowledgeReports.createdAt)).limit(300);
}

/** The office has looked: the reports on this article are settled, and a live article stays live. */
export async function dismissReports(db: DB, ctx: AuditContext, articleId: number, now: Date = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const res = await db.update(k.knowledgeReports).set({ resolvedAt: now, resolvedByUserId: ctx.principal?.userId ?? null })
    .where(and(eq(k.knowledgeReports.articleId, Number(articleId)), isNull(k.knowledgeReports.resolvedAt))).returning({ id: k.knowledgeReports.id });
  await writeAudit(db, ctx, { entityType: 'knowledge_article', entityId: Number(articleId), action: 'update', newValue: { event: 'reports_dismissed', count: res.length } });
  return { dismissed: res.length };
}

/** How many unpublished articles one member may have open at a time. */
export const MAX_MEMBER_OPEN = 10;

async function memberName(db: DB, ctx: AuditContext): Promise<{ userId: number; name: string }> {
  const userId = ctx.principal?.userId ?? null;
  if (userId == null) throw new KnowledgeError('sign_in', 'Sign in with your own account to write for the Knowledge Centre.');
  const name = await nameOfUser(db, userId);
  if (!name) throw new KnowledgeError('no_member_record', 'Writing for the Knowledge Centre needs a member record. Register first; your article carries your member name.');
  return { userId, name };
}

async function ownArticle(db: DB, ctx: AuditContext, id: number) {
  const { userId } = await memberName(db, ctx);
  const row = await loadArticle(db, id);
  if (row.authorUserId !== userId) throw new KnowledgeError('not_yours', 'You can change only the articles you wrote.');
  return row;
}

export async function memberCreateArticle(db: DB, ctx: AuditContext, input: ArticleInput, now: Date = new Date()) {
  const { userId, name } = await memberName(db, ctx);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(k.knowledgeArticles).where(and(
    eq(k.knowledgeArticles.authorUserId, userId), or(eq(k.knowledgeArticles.status, 'draft'), eq(k.knowledgeArticles.status, 'in_review')),
  ));
  if (Number(n) >= MAX_MEMBER_OPEN) throw new KnowledgeError('too_many_open', `You have ${MAX_MEMBER_OPEN} articles in progress. Finish or send one before starting another.`);
  return createArticleUnchecked(db, ctx, { ...input, authorName: name, slug: null }, now);
}

export async function memberUpdateArticle(db: DB, ctx: AuditContext, id: number, input: Partial<ArticleInput>, now: Date = new Date()) {
  await ownArticle(db, ctx, id);
  const { authorName: _ignored, ...rest } = input;
  return updateArticleUnchecked(db, ctx, id, rest, now);
}

export async function memberSubmitArticle(db: DB, ctx: AuditContext, id: number, now: Date = new Date()) {
  await ownArticle(db, ctx, id);
  return submitArticleUnchecked(db, ctx, id, now);
}

/** A member's own articles, newest change first. */
export async function memberArticles(db: DB, userId: number) {
  const rows = await db.select().from(k.knowledgeArticles)
    .where(eq(k.knowledgeArticles.authorUserId, userId))
    .orderBy(desc(k.knowledgeArticles.updatedAt)).limit(100);
  return rows.map((r: any) => ({ ...r, live: isLive(r) }));
}

/** One of a member's own articles, with its references, or null. */
export async function memberArticle(db: DB, userId: number, id: number) {
  const row = (await db.select().from(k.knowledgeArticles).where(eq(k.knowledgeArticles.id, Number(id))).limit(1))[0];
  if (!row || row.authorUserId !== userId) return null;
  return { article: row, references: await referencesOf(db, row.id), live: isLive(row) };
}

// ── Reading ─────────────────────────────────────────────────────────────────

export const isLive = (row: { status: string; publishedBodyMarkdown: string | null }) =>
  row.status !== 'withdrawn' && row.publishedBodyMarkdown != null;

/** Every article for the office, newest change first, with what each needs next. */
export async function editorList(db: DB, principal: Principal | null, opts: { limit?: number; offset?: number; q?: string | null } = {}) {
  assertCanAnywhere(principal, 'content:write');
  const q = String(opts.q ?? '').trim().slice(0, 100);
  const where = q
    ? ilike(k.knowledgeArticles.title, `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    : undefined;
  const rows = await db.select({
    id: k.knowledgeArticles.id, slug: k.knowledgeArticles.slug, title: k.knowledgeArticles.title,
    category: k.knowledgeArticles.category, status: k.knowledgeArticles.status, authorName: k.knowledgeArticles.authorName,
    authorUserId: k.knowledgeArticles.authorUserId, submittedByUserId: k.knowledgeArticles.submittedByUserId,
    updatedAt: k.knowledgeArticles.updatedAt, revisedAt: k.knowledgeArticles.revisedAt,
    publishedBodyMarkdown: sql<boolean>`${k.knowledgeArticles.publishedBodyMarkdown} is not null`,
    editorialReviewRequired: k.knowledgeArticles.editorialReviewRequired,
    sourceProvenance: k.knowledgeArticles.sourceProvenance,
    reviewNotes: k.knowledgeArticles.reviewNotes,
  }).from(k.knowledgeArticles).where(where)
    .orderBy(desc(k.knowledgeArticles.updatedAt), desc(k.knowledgeArticles.id))
    .limit(Math.min(Math.max(1, opts.limit ?? 100), 200)).offset(Math.max(0, opts.offset ?? 0));
  const me = principal?.userId ?? null;
  const mayPublish = canAnywhere(principal, 'content:publish');
  return rows.map((r: any) => ({
    ...r,
    live: r.status !== 'withdrawn' && Boolean(r.publishedBodyMarkdown),
    reviewableByMe: mayPublish && r.status === 'in_review' && me != null && me !== r.authorUserId && me !== r.submittedByUserId,
  }));
}

export async function editorArticleCount(db: DB, principal: Principal | null, query?: string | null): Promise<number> {
  assertCanAnywhere(principal, 'content:write');
  const q = String(query ?? '').trim().slice(0, 100);
  const where = q
    ? ilike(k.knowledgeArticles.title, `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    : undefined;
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(k.knowledgeArticles).where(where);
  return Number(row?.n ?? 0);
}

/** The editor's view of one article: the working copy, its references, and the live copy if any. */
export async function articleForEditor(db: DB, principal: Principal | null, id: number) {
  assertCanAnywhere(principal, 'content:write');
  const row = (await db.select().from(k.knowledgeArticles).where(eq(k.knowledgeArticles.id, Number(id))).limit(1))[0];
  if (!row) return null;
  return { article: row, references: await referencesOf(db, row.id), live: isLive(row) };
}

/** How many articles wait for a reviewer other than this person. */
export async function articlesAwaitingReview(db: DB, principal: Principal | null): Promise<number> {
  if (!canAnywhere(principal, 'content:publish')) return 0;
  const me = principal?.userId ?? -1;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(k.knowledgeArticles).where(and(
    eq(k.knowledgeArticles.status, 'in_review'),
    or(sql`${k.knowledgeArticles.authorUserId} is null`, ne(k.knowledgeArticles.authorUserId, me)),
    or(sql`${k.knowledgeArticles.submittedByUserId} is null`, ne(k.knowledgeArticles.submittedByUserId, me)),
  ));
  return Number(n);
}

export interface PublicArticle {
  slug: string; title: string; summary: string | null; category: string; bodyMarkdown: string;
  authorName: string; authorCredentials: string | null; reviewerName: string | null;
  firstPublishedAt: Date | null; revisedAt: Date | null;
  references: Array<{ title: string; url: string | null; publisher: string | null; note: string | null }>;
  sourceProvenance: { format?: string; packId?: string; sourceCheckedAt?: string; rightsBasis?: string; sourceCount?: number } | null;
}

const toPublic = (r: any): PublicArticle => ({
  slug: r.slug, title: r.publishedTitle, summary: r.publishedSummary ?? null, category: r.publishedCategory,
  bodyMarkdown: r.publishedBodyMarkdown, authorName: r.publishedAuthorName, authorCredentials: r.publishedAuthorCredentials ?? null,
  reviewerName: r.reviewerName ?? null, firstPublishedAt: r.firstPublishedAt ?? null, revisedAt: r.revisedAt ?? null,
  references: Array.isArray(r.publishedReferences) ? r.publishedReferences : [],
  sourceProvenance: r.publishedSourceProvenance && typeof r.publishedSourceProvenance === 'object' ? r.publishedSourceProvenance : null,
});

const liveWhere = and(isNotNull(k.knowledgeArticles.publishedBodyMarkdown), ne(k.knowledgeArticles.status, 'withdrawn'));

/** One live article by its web address, as approved; null otherwise. */
export async function publicArticle(db: DB, slug: string): Promise<PublicArticle | null> {
  const sl = String(slug ?? '');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(sl) || sl.length > 90) return null;
  const row = (await db.select().from(k.knowledgeArticles).where(and(eq(k.knowledgeArticles.slug, sl), liveWhere)).limit(1))[0];
  return row ? toPublic(row) : null;
}

/** Live articles for the index: newest first, optionally one category or a search. */
export async function publicArticles(db: DB, opts: { category?: string | null; q?: string | null; limit?: number } = {}): Promise<PublicArticle[]> {
  const conds: any[] = [liveWhere];
  if (opts.category && KNOWLEDGE_CATEGORIES.some((c) => c.key === opts.category)) conds.push(eq(k.knowledgeArticles.publishedCategory, opts.category));
  const q = (opts.q ?? '').trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(or(ilike(k.knowledgeArticles.publishedTitle, like), ilike(k.knowledgeArticles.publishedSummary, like), ilike(k.knowledgeArticles.publishedBodyMarkdown, like)));
  }
  const rows = await db.select().from(k.knowledgeArticles).where(and(...conds))
    .orderBy(desc(k.knowledgeArticles.revisedAt), desc(k.knowledgeArticles.id))
    .limit(Math.min(Math.max(1, opts.limit ?? 60), 200));
  return rows.map(toPublic);
}

/** Live article addresses, for the sitemap. */
export async function liveArticleSlugs(db: DB, limit = 45_000): Promise<string[]> {
  const rows = await db.select({ slug: k.knowledgeArticles.slug }).from(k.knowledgeArticles).where(liveWhere)
    .orderBy(asc(k.knowledgeArticles.slug)).limit(Math.min(Math.max(1, limit), 45_000));
  return rows.map((r: any) => r.slug);
}

/** Live article counts per category, for the index's category list. */
export async function liveCategoryCounts(db: DB): Promise<Record<string, number>> {
  const rows = await db.select({ c: k.knowledgeArticles.publishedCategory, n: sql<number>`count(*)::int` })
    .from(k.knowledgeArticles).where(liveWhere).groupBy(k.knowledgeArticles.publishedCategory);
  const out: Record<string, number> = {};
  for (const r of rows) if (r.c) out[String(r.c)] = Number(r.n);
  return out;
}
