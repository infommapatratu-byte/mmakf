// Publication of the karate style profiles: nothing in src/data/karate-styles.ts
// is public until a named person has read it and approved it.
//
// Two steps, as the Knowledge Centre does it:
//   1. An editorial check (content:write): someone has read the profile for
//      sense, tone and the house rules. Optional, recorded.
//   2. Approval (content:publish): a reviewer, named with their qualification,
//      confirms they checked the profile against its cited references. This
//      publishes it, and the page shows who reviewed it and when.
//
// THE APPROVAL COVERS THE WORDS THAT WERE READ. The row keeps a SHA-256 of the
// profile's text. If the text in code changes, the hashes differ and the
// profile stops being public until it is approved again: an approval can never
// silently extend to sentences nobody reviewed.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as st from './styles.schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { writeAudit } from './federation';
import { reviewContent, reviewUnits } from '../data/karate-styles';

type DB = any;
interface Ctx { principal: Principal }

export class StyleReviewError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'StyleReviewError';
  }
}

export function styleContentHash(slug: string): string | null {
  const content = reviewContent(slug);
  return content == null ? null : createHash('sha256').update(content).digest('hex');
}

export type StyleReviewState = 'draft' | 'in_review' | 'published' | 'changed' | 'archived';

export interface StyleReviewRow {
  slug: string;
  title: string;
  state: StyleReviewState;
  editorName: string | null;
  editorCheckedAt: Date | null;
  reviewerName: string | null;
  reviewerQualification: string | null;
  publishedAt: Date | null;
  updatedAt: Date | null;
}

/** The state of every profile, for the review page. */
export async function styleReviewQueue(db: DB): Promise<StyleReviewRow[]> {
  const rows = await db.select().from(st.styleReviews);
  const bySlug = new Map<string, any>(rows.map((r: any) => [r.slug, r]));
  return reviewUnits().map(({ slug, title }) => {
    const r = bySlug.get(slug);
    const hash = styleContentHash(slug);
    let state: StyleReviewState = 'draft';
    if (r) {
      if (r.status === 'archived') state = 'archived';
      else if (r.contentHash !== hash) state = 'changed';
      else state = r.status === 'published' ? 'published' : 'in_review';
    }
    return {
      slug, title, state,
      editorName: r?.editorName ?? null, editorCheckedAt: r?.editorCheckedAt ?? null,
      reviewerName: r?.reviewerName ?? null, reviewerQualification: r?.reviewerQualification ?? null,
      publishedAt: r?.publishedAt ?? null, updatedAt: r?.updatedAt ?? null,
    };
  });
}

export interface PublishedReview { reviewerName: string; reviewerQualification: string; publishedAt: Date; updatedAt: Date }

/** Published profiles whose approved text is still the text in code, by slug. */
export async function publishedStyleReviews(db: DB): Promise<Map<string, PublishedReview>> {
  const out = new Map<string, PublishedReview>();
  for (const r of await db.select().from(st.styleReviews).where(eq(st.styleReviews.status, 'published'))) {
    if (r.contentHash !== styleContentHash(r.slug)) continue;
    out.set(r.slug, { reviewerName: r.reviewerName, reviewerQualification: r.reviewerQualification, publishedAt: r.publishedAt, updatedAt: r.updatedAt });
  }
  return out;
}

function cleanText(value: unknown, field: string, max: number): string {
  const v = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (v.length < 3 || v.length > max) throw new StyleReviewError('invalid', `${field} must be 3 to ${max} characters.`);
  return v;
}
function knownSlug(slug: unknown): { slug: string; hash: string } {
  const s = typeof slug === 'string' ? slug : '';
  const hash = styleContentHash(s);
  if (!hash) throw new StyleReviewError('not_found', 'There is no style profile with that name.');
  return { slug: s, hash };
}

/** Step 1: an editor has read the profile. Records it; publishes nothing. */
export async function recordEditorialCheck(db: DB, ctx: Ctx, input: { slug: unknown; editorName: unknown }, now = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  const { slug, hash } = knownSlug(input.slug);
  const editorName = cleanText(input.editorName, 'Your name', 120);
  const [existing] = await db.select().from(st.styleReviews).where(eq(st.styleReviews.slug, slug));
  // A published profile whose text is unchanged stays published: the check is a note, not a demotion.
  const status = existing && existing.status === 'published' && existing.contentHash === hash ? 'published' : 'in_review';
  const values = { status, contentHash: hash, editorName, editorUserId: ctx.principal.userId ?? null, editorCheckedAt: now, updatedAt: now };
  if (existing) await db.update(st.styleReviews).set(values).where(eq(st.styleReviews.slug, slug));
  else await db.insert(st.styleReviews).values({ slug, ...values });
  await writeAudit(db, ctx as any, { entityType: 'style_profile', entityId: slug, action: 'update', newValue: { event: 'editorial_check', editorName } });
  return { slug, status };
}

/** Step 2: a named reviewer approves the profile as it now stands, which publishes it. */
export async function approveStyleProfile(
  db: DB, ctx: Ctx,
  input: { slug: unknown; reviewerName: unknown; reviewerQualification: unknown; confirmed: unknown },
  now = new Date(),
) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const { slug, hash } = knownSlug(input.slug);
  const reviewerName = cleanText(input.reviewerName, 'Reviewer name', 120);
  const reviewerQualification = cleanText(input.reviewerQualification, 'Reviewer qualification', 200);
  if (!(input.confirmed === true || input.confirmed === 'on' || input.confirmed === '1')) {
    throw new StyleReviewError('confirmation_required', 'Confirm that you have read the profile and checked it against its references.');
  }
  const [existing] = await db.select().from(st.styleReviews).where(eq(st.styleReviews.slug, slug));
  const values = {
    status: 'published', contentHash: hash, reviewerName, reviewerQualification,
    reviewerUserId: ctx.principal.userId ?? null, publishedAt: now, updatedAt: now,
  };
  if (existing) await db.update(st.styleReviews).set(values).where(eq(st.styleReviews.slug, slug));
  else await db.insert(st.styleReviews).values({ slug, ...values });
  await writeAudit(db, ctx as any, { entityType: 'style_profile', entityId: slug, action: 'approve', newValue: { reviewerName, reviewerQualification, contentHash: hash } });
  return { slug, status: 'published' as const };
}

/** Take a profile down. It stays down until it is approved again. */
export async function withdrawStyleProfile(db: DB, ctx: Ctx, input: { slug: unknown; reason: unknown }, now = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const { slug, hash } = knownSlug(input.slug);
  const reason = cleanText(input.reason, 'Reason', 500);
  const [existing] = await db.select().from(st.styleReviews).where(eq(st.styleReviews.slug, slug));
  if (!existing) throw new StyleReviewError('not_published', 'That profile has never been published.');
  await db.update(st.styleReviews).set({ status: 'archived', contentHash: hash, notes: reason, updatedAt: now }).where(eq(st.styleReviews.slug, slug));
  await writeAudit(db, ctx as any, { entityType: 'style_profile', entityId: slug, action: 'revoke', newValue: { reason } });
  return { slug, status: 'archived' as const };
}
