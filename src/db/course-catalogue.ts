// The public course catalogue, and the office's starting point for building it.
//
// THE GAP. The academy engine held courses, the fee register held their prices,
// and a learner could pay — but only from /my/courses, after signing in. There
// was no public page listing a single course, a search hit for a course had no
// link (there was no course page to link to), and the homepage's "Join the
// program" scrolled to a generic form. Nothing a visitor could find led to a
// course.
//
//   publicCatalogue()   published courses with how they are taught and the
//                       fee IN FORCE for each way of attending, for /courses.
//   publicCourse()      one published course by slug, with its outline (titles
//                       only — lesson content stays behind enrolment).
//   starterCourses()    course fees in the register that no course uses yet, so
//                       the office can create the course for each in one click.
//
// Prices come from the fee register exactly as checkout reads them (feeInForce);
// a fee that is still proposed is shown as "to be confirmed", never as a number.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { feeInForce } from '@/db/course-payments';
import { deliveryMap, feeCodeFor, type CourseDelivery, type AttendMode } from '@/db/course-delivery';
import { feeRegister } from '@/db/fee-register';
import type { AuditContext } from '@/db/federation';
import { createCourse } from '@/db/academy';
import { slugify } from '@/db/course-authoring';

type DB = any;

export interface CatalogueWay {
  attend: AttendMode;
  feeCode: string | null;
  /** null when the course is free (no fee code) OR the fee is not yet in force — see `feeState`. */
  amountPaise: number | null;
  feeState: 'free' | 'in_force' | 'to_be_confirmed';
}

export interface CatalogueCourse {
  id: number;
  slug: string;
  title: string;
  summary: string | null;
  category: string | null;
  level: string | null;
  estimatedHours: number | null;
  certificateOnCompletion: boolean;
  hasFreePreview: boolean;
  lessonCount: number;
  delivery: CourseDelivery;
  ways: CatalogueWay[];
}

export const CATEGORY_LABEL: Record<string, string> = {
  shotokan: 'Shotokan',
  'wkf-performance': 'WKF performance',
  'self-defence': 'Self-defence',
  children: 'Children',
  'grading-preparation': 'Grading preparation',
  'instructor-development': 'Instructor development',
};

async function waysFor(db: DB, course: any, delivery: CourseDelivery): Promise<CatalogueWay[]> {
  const modes: AttendMode[] = delivery.mode === 'hybrid' ? ['online', 'in_person'] : [delivery.mode === 'in_person' ? 'in_person' : 'online'];
  const out: CatalogueWay[] = [];
  for (const attend of modes) {
    const code = feeCodeFor(course, delivery, attend);
    if (!code) { out.push({ attend, feeCode: null, amountPaise: null, feeState: 'free' }); continue; }
    const fee = await feeInForce(db, code);
    out.push({ attend, feeCode: code, amountPaise: fee ? fee.amountPaise : null, feeState: fee ? 'in_force' : 'to_be_confirmed' });
  }
  return out;
}

async function lessonCounts(db: DB, ids: number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ courseId: s.lessons.courseId, n: sql<number>`count(*)::int` })
    .from(s.lessons).where(inArray(s.lessons.courseId, ids)).groupBy(s.lessons.courseId);
  return new Map(rows.map((r: any) => [r.courseId, Number(r.n)]));
}

function toCatalogue(c: any, delivery: CourseDelivery, ways: CatalogueWay[], lessons: number): CatalogueCourse {
  return {
    id: c.id, slug: c.slug, title: c.title, summary: c.summary ?? null,
    category: c.category ?? null, level: c.level ?? null,
    estimatedHours: c.estimatedHours ?? null,
    certificateOnCompletion: !!c.certificateOnCompletion,
    hasFreePreview: !!c.hasFreePreview,
    lessonCount: lessons, delivery, ways,
  };
}

/** Published courses, optionally narrowed by category. */
export async function publicCatalogue(db: DB, opts: { category?: string | null } = {}): Promise<CatalogueCourse[]> {
  const conds = [eq(s.courses.status, 'published')];
  if (opts.category) conds.push(eq(s.courses.category, opts.category));
  const rows = await db.select().from(s.courses).where(and(...conds)).orderBy(asc(s.courses.title)).limit(200);
  const ids = rows.map((r: any) => r.id);
  const [deliveries, counts] = await Promise.all([deliveryMap(db, ids), lessonCounts(db, ids)]);
  const out: CatalogueCourse[] = [];
  for (const c of rows) {
    const d = deliveries.get(c.id)!;
    out.push(toCatalogue(c, d, await waysFor(db, c, d), counts.get(c.id) ?? 0));
  }
  return out;
}

/** The categories that have at least one published course, for the filter chips. */
export async function catalogueCategories(db: DB): Promise<string[]> {
  const rows = await db.selectDistinct({ category: s.courses.category }).from(s.courses)
    .where(eq(s.courses.status, 'published'));
  return rows.map((r: any) => r.category).filter(Boolean).sort();
}

export interface PublicCourse extends CatalogueCourse {
  description: string | null;
  modules: Array<{ title: string; summary: string | null; lessons: Array<{ title: string; kind: string; durationMinutes: number | null; isPreview: boolean }> }>;
}

/** One published course and its outline. null when there is no such published course. */
export async function publicCourse(db: DB, slug: string): Promise<PublicCourse | null> {
  const c = (await db.select().from(s.courses)
    .where(and(eq(s.courses.slug, String(slug ?? '').toLowerCase()), eq(s.courses.status, 'published'))).limit(1))[0];
  if (!c) return null;
  const d = (await deliveryMap(db, [c.id])).get(c.id)!;
  const mods = await db.select().from(s.courseModules).where(eq(s.courseModules.courseId, c.id))
    .orderBy(asc(s.courseModules.displayOrder), asc(s.courseModules.id));
  const lessons = await db.select({
    moduleId: s.lessons.moduleId, title: s.lessons.title, kind: s.lessons.kind,
    durationMinutes: s.lessons.durationMinutes, isPreview: s.lessons.isPreview,
  }).from(s.lessons).where(eq(s.lessons.courseId, c.id)).orderBy(asc(s.lessons.displayOrder), asc(s.lessons.id));
  const modules = mods.map((m: any) => ({
    title: m.title, summary: m.summary ?? null,
    lessons: lessons.filter((l: any) => l.moduleId === m.id)
      .map((l: any) => ({ title: l.title, kind: String(l.kind), durationMinutes: l.durationMinutes ?? null, isPreview: !!l.isPreview })),
  }));
  return { ...toCatalogue(c, d, await waysFor(db, c, d), lessons.length), description: c.description ?? null, modules };
}

/** The published course that best answers "women's programme", for the homepage. */
export async function womensCourse(db: DB): Promise<{ slug: string; title: string } | null> {
  const row = (await db.select({ slug: s.courses.slug, title: s.courses.title }).from(s.courses)
    .where(and(eq(s.courses.status, 'published'), sql`(${s.courses.title} ilike '%women%' or ${s.courses.slug} like '%women%')`))
    .orderBy(asc(s.courses.title)).limit(1))[0];
  return row ?? null;
}

// ─── The office's starting point ───────────────────────────────────────────

export interface StarterCourse {
  feeCode: string;
  label: string;
  amountPaise: number;
  state: string;
  category: string;
  title: string;
}

/** Category for a fee code, so a course created from it lands in the right shelf. */
export function categoryForFee(code: string): string {
  if (/self-defen[cs]e/.test(code)) return 'self-defence';
  if (/^wkf\./.test(code)) return 'wkf-performance';
  if (/childrens?/.test(code)) return 'children';
  if (/dan-preparation|grading/.test(code)) return 'grading-preparation';
  if (/instructor|coach/.test(code)) return 'instructor-development';
  return 'shotokan';
}

/** "Course 01 – Taste the Discipline (White to Yellow Belt)" → title and level. */
function titleAndLevel(label: string): { title: string; level: string | null } {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(label);
  if (m && !/per month|programme|per student/i.test(m[2])) return { title: m[1].trim(), level: m[2].trim() };
  return { title: label.trim(), level: null };
}

/** Course fees (kind 'course') that are not archived and that no course uses yet. */
export async function starterCourses(db: DB): Promise<StarterCourse[]> {
  const fees = (await feeRegister(db)).filter((f) => f.kind === 'course' && f.state !== 'archived' && f.state !== 'refused');
  const used = new Set((await db.select({ code: s.courses.feeCode }).from(s.courses)).map((r: any) => r.code).filter(Boolean));
  const seen = new Set<string>();
  const out: StarterCourse[] = [];
  for (const f of fees) {
    if (used.has(f.code) || seen.has(f.code)) continue;
    seen.add(f.code);
    out.push({ feeCode: f.code, label: f.label, amountPaise: f.amountPaise, state: f.state, category: categoryForFee(f.code), title: titleAndLevel(f.label).title });
  }
  return out;
}

/**
 * Create a DRAFT course from a course fee in the register: title, level,
 * category and fee prefilled. Nothing is published — the office adds lessons or
 * an in-person venue and publishes when it is ready.
 */
export async function createCourseFromFee(db: DB, ctx: AuditContext, feeCode: string) {
  const starter = (await starterCourses(db)).find((x) => x.feeCode === feeCode);
  if (!starter) {
    const err: any = new Error('That fee is not a course fee in the register, or a course already uses it.');
    err.code = 'not_a_starter';
    throw err;
  }
  const { title, level } = titleAndLevel(starter.label);
  let slug = slugify(title) || slugify(feeCode);
  const taken = (await db.select({ id: s.courses.id }).from(s.courses).where(eq(s.courses.slug, slug)).limit(1))[0];
  if (taken) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
  return createCourse(db, ctx, {
    slug, title, level, category: starter.category, feeCode: starter.feeCode,
    summary: null, description: null, certificateOnCompletion: true,
  } as any);
}
