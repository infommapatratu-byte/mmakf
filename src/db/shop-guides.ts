// Publication of the shop's buying guides (src/data/shop-guides.ts): nothing
// is public until a named person has read it and approved it, exactly as the
// karate style profiles are handled (src/db/styles.ts).
//
//   1. An editorial check (content:write), optional and recorded.
//   2. Approval (content:publish) by a reviewer named with their
//      qualification, who confirms they checked it against its sources. This
//      publishes it; the page shows who reviewed it and when.
//
// The row keeps a SHA-256 of the guide's text: if the text changes, the
// guide stops being public until it is approved again.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { writeAudit } from './federation';
import { SHOP_GUIDES, guideContent } from '../data/shop-guides';

type DB = any;
interface Ctx { principal: Principal }

export class GuideReviewError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'GuideReviewError';
  }
}

export function guideHash(slug: string): string | null {
  const c = guideContent(slug);
  return c == null ? null : createHash('sha256').update(c).digest('hex');
}

export type GuideState = 'draft' | 'in_review' | 'published' | 'changed' | 'archived';

export async function guideQueue(db: DB) {
  const rows = await db.select().from(s.guideReviews);
  const by = new Map<string, any>(rows.map((r: any) => [r.slug, r]));
  return SHOP_GUIDES.map((g) => {
    const r = by.get(g.slug);
    let state: GuideState = 'draft';
    if (r) state = r.status === 'archived' ? 'archived' : r.contentHash !== guideHash(g.slug) ? 'changed' : r.status === 'published' ? 'published' : 'in_review';
    return { slug: g.slug, title: g.title, state, editorName: r?.editorName ?? null, reviewerName: r?.reviewerName ?? null, reviewerQualification: r?.reviewerQualification ?? null, publishedAt: r?.publishedAt ?? null };
  });
}

export interface PublishedGuide { reviewerName: string; reviewerQualification: string; publishedAt: Date; updatedAt: Date }

/** Guides whose approved text is still the text in code. */
export async function publishedGuides(db: DB): Promise<Map<string, PublishedGuide>> {
  const out = new Map<string, PublishedGuide>();
  for (const r of await db.select().from(s.guideReviews).where(eq(s.guideReviews.status, 'published'))) {
    if (r.contentHash !== guideHash(r.slug)) continue;
    out.set(r.slug, { reviewerName: r.reviewerName, reviewerQualification: r.reviewerQualification, publishedAt: r.publishedAt, updatedAt: r.updatedAt });
  }
  return out;
}

const cleanText = (value: unknown, field: string, max: number) => {
  const v = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (v.length < 3 || v.length > max) throw new GuideReviewError('invalid', `${field} must be 3 to ${max} characters.`);
  return v;
};
const known = (slug: unknown) => {
  const sl = typeof slug === 'string' ? slug : '';
  const hash = guideHash(sl);
  if (!hash) throw new GuideReviewError('not_found', 'There is no guide with that name.');
  return { slug: sl, hash };
};

export async function recordGuideCheck(db: DB, ctx: Ctx, input: { slug: unknown; editorName: unknown }, now = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:write');
  const { slug, hash } = known(input.slug);
  const editorName = cleanText(input.editorName, 'Your name', 120);
  const [existing] = await db.select().from(s.guideReviews).where(eq(s.guideReviews.slug, slug));
  const status = existing && existing.status === 'published' && existing.contentHash === hash ? 'published' : 'in_review';
  const values = { status, contentHash: hash, editorName, editorUserId: ctx.principal.userId ?? null, editorCheckedAt: now, updatedAt: now };
  if (existing) await db.update(s.guideReviews).set(values).where(eq(s.guideReviews.slug, slug));
  else await db.insert(s.guideReviews).values({ slug, ...values });
  await writeAudit(db, ctx as any, { entityType: 'shop_guide', entityId: slug, action: 'update', newValue: { event: 'editorial_check', editorName } });
}

export async function approveGuide(db: DB, ctx: Ctx, input: { slug: unknown; reviewerName: unknown; reviewerQualification: unknown; confirmed: unknown }, now = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const { slug, hash } = known(input.slug);
  const reviewerName = cleanText(input.reviewerName, 'Reviewer name', 120);
  const reviewerQualification = cleanText(input.reviewerQualification, 'Reviewer qualification', 200);
  if (!(input.confirmed === true || input.confirmed === 'on' || input.confirmed === '1')) {
    throw new GuideReviewError('confirmation_required', 'Confirm that you have read the guide and checked it against its sources.');
  }
  const [existing] = await db.select().from(s.guideReviews).where(eq(s.guideReviews.slug, slug));
  const values = { status: 'published', contentHash: hash, reviewerName, reviewerQualification, reviewerUserId: ctx.principal.userId ?? null, publishedAt: now, updatedAt: now };
  if (existing) await db.update(s.guideReviews).set(values).where(eq(s.guideReviews.slug, slug));
  else await db.insert(s.guideReviews).values({ slug, ...values });
  await writeAudit(db, ctx as any, { entityType: 'shop_guide', entityId: slug, action: 'approve', newValue: { reviewerName, reviewerQualification, contentHash: hash } });
}

export async function withdrawGuide(db: DB, ctx: Ctx, input: { slug: unknown; reason: unknown }, now = new Date()) {
  assertCanAnywhere(ctx.principal, 'content:publish');
  const { slug, hash } = known(input.slug);
  const reason = cleanText(input.reason, 'Reason', 500);
  const [existing] = await db.select().from(s.guideReviews).where(eq(s.guideReviews.slug, slug));
  if (!existing) throw new GuideReviewError('not_published', 'That guide has never been published.');
  await db.update(s.guideReviews).set({ status: 'archived', contentHash: hash, notes: reason, updatedAt: now }).where(eq(s.guideReviews.slug, slug));
  await writeAudit(db, ctx as any, { entityType: 'shop_guide', entityId: slug, action: 'revoke', newValue: { reason } });
}
