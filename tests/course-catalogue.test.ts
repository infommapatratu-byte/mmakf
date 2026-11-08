// Courses a visitor can find: a public catalogue, a page per course, search
// results that link to it, a homepage that leads to it — and an office that can
// build the catalogue straight from the fee register.
//
// THE COMPLAINT. "Join the program" on the homepage scrolled down the page and
// never reached the women's course; no course could be found from search or
// from the homepage at all. Courses existed only inside /my/courses.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { importFeeMaster } from '../src/db/fee-register';
import { setDelivery } from '../src/db/course-delivery';
import {
  publicCatalogue, publicCourse, starterCourses, createCourseFromFee, womensCourse, categoryForFee, catalogueCategories,
} from '../src/db/course-catalogue';
import { DEFAULT_URL } from '../src/lib/search';
import { legacyAdminPrincipal } from '../src/lib/rbac';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;

describe('the catalogue against a real schema', () => {
  let db: any;
  let womenId: number;

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    await importFeeMaster(db, ctx);
  }, 120_000);

  it('the office starts from the fee register: every unused course fee is offered', async () => {
    const starters = await starterCourses(db);
    const codes = starters.map((x) => x.feeCode);
    expect(codes).toContain('course.shotokan.01-taste-the-discipline');
    expect(codes).toContain('programme.womens-self-defence.12-week');
    expect(starters.find((x) => x.feeCode === 'programme.womens-self-defence.12-week')!.category).toBe('self-defence');
    // Monthly training batches are subscriptions, not courses.
    expect(codes.some((c) => c.startsWith('training.'))).toBe(false);
  });

  it('one click makes a DRAFT course with title, level, category and fee; the fee is then no longer offered', async () => {
    const c = await createCourseFromFee(db, ctx, 'course.shotokan.01-taste-the-discipline');
    expect(c).toMatchObject({ status: 'draft', title: 'Course 01 – Taste the Discipline', level: 'White to Yellow Belt', category: 'shotokan', feeCode: 'course.shotokan.01-taste-the-discipline' });
    expect((await starterCourses(db)).map((x) => x.feeCode)).not.toContain('course.shotokan.01-taste-the-discipline');
    await expect(createCourseFromFee(db, ctx, 'course.shotokan.01-taste-the-discipline')).rejects.toMatchObject({ code: 'not_a_starter' });
    await expect(createCourseFromFee(db, ctx, 'training.online.standard.month')).rejects.toMatchObject({ code: 'not_a_starter' });
  });

  it('a draft is not in the public catalogue and has no public page', async () => {
    expect(await publicCatalogue(db)).toEqual([]);
    expect(await publicCourse(db, 'course-01-taste-the-discipline')).toBeNull();
  });

  it('a published course is listed with how it is taught and the fee in force for each way', async () => {
    const w = await createCourseFromFee(db, ctx, 'programme.womens-self-defence.12-week');
    womenId = w.id;
    await setDelivery(db, ctx, { courseId: w.id, mode: 'hybrid', venue: 'Women-only batch, Ranchi', schedule: 'Sat 4–6 pm', inPersonFeeCode: 'programme.dan-preparation' });
    const [m] = await db.insert(s.courseModules).values({ courseId: w.id, title: 'Awareness' }).returning();
    await db.insert(s.lessons).values({ moduleId: m.id, courseId: w.id, title: 'Reading a situation', kind: 'reading', body: 'x', isPreview: true });
    await db.update(s.courses).set({ status: 'published' }).where(eq(s.courses.id, w.id));

    const list = await publicCatalogue(db);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Women's Self-Defence (12-week programme)", category: 'self-defence', lessonCount: 1 });
    expect(list[0].delivery.mode).toBe('hybrid');
    expect(list[0].ways).toEqual([
      { attend: 'online', feeCode: 'programme.womens-self-defence.12-week', amountPaise: 2_000_000, feeState: 'in_force' },
      // Dan preparation is only PROPOSED in the master: never shown as a number.
      { attend: 'in_person', feeCode: 'programme.dan-preparation', amountPaise: null, feeState: 'to_be_confirmed' },
    ]);
    expect(await catalogueCategories(db)).toEqual(['self-defence']);
    expect(await publicCatalogue(db, { category: 'shotokan' })).toEqual([]);
  });

  it('the course page has its outline — titles only — and the homepage finds the women\'s course', async () => {
    const c = await publicCourse(db, list0Slug(await publicCatalogue(db)));
    expect(c!.modules).toEqual([{ title: 'Awareness', summary: null, lessons: [{ title: 'Reading a situation', kind: 'reading', durationMinutes: null, isPreview: true }] }]);
    expect(JSON.stringify(c)).not.toContain('"body"');
    expect(await womensCourse(db)).toMatchObject({ title: "Women's Self-Defence (12-week programme)" });
    expect(womenId).toBeGreaterThan(0);
  });

  it('fee codes land on the right shelf', () => {
    expect(categoryForFee('programme.advanced-self-defence')).toBe('self-defence');
    expect(categoryForFee('programme.dan-preparation')).toBe('grading-preparation');
    expect(categoryForFee('course.shotokan.02-the-black-belt')).toBe('shotokan');
  });
});

const list0Slug = (l: any[]) => l[0].slug;

describe('wired so a visitor can find a course', () => {
  it('a search hit for a course links to its page', () => {
    expect(DEFAULT_URL({ kind: 'course', ref: 'womens-self-defence' } as any)).toBe('/courses/womens-self-defence');
    expect(DEFAULT_URL({ kind: 'dojo', ref: 'x' } as any)).toBeNull();
  });

  it("the homepage's women's programme leads to the course, not to #enroll; and offers the catalogue", () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).not.toContain('href="#enroll" class="btn btn-primary mt-8">Join the program');
    expect(home).toContain('<a href={womenHref} class="btn btn-primary mt-8">Join the program</a>');
    expect(home).toContain('<a href="/courses" class="ms-card">');
  });

  it('the masthead, the academy page and the sitemap all reach /courses', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("{ href: '/courses', label: 'Academy — the lifelong journey'");
    expect(readFileSync('src/pages/academy.astro', 'utf8')).toContain('href="/courses"');
    const sitemap = readFileSync('src/pages/sitemap.xml.ts', 'utf8');
    expect(sitemap).toContain("routes.includes('/courses/[slug]')");
  });

  it('"Sign in to enrol" comes back to the course card, and only to a path on this site', () => {
    const my = readFileSync('src/pages/my/index.astro', 'utf8');
    const m = /if \((\/\^.*?\$\/)\.test\(next\)\)/.exec(my);
    expect(m).toBeTruthy();
    const rx = new Function(`return ${m![1]};`)() as RegExp;
    expect(rx.test('/my/courses#course-12')).toBe(true);
    expect(rx.test('//evil.example/x')).toBe(false);
    expect(rx.test('https://evil.example')).toBe(false);
    expect(rx.test('/\\evil.example')).toBe(false);
    const courses = readFileSync('src/pages/my/courses.astro', 'utf8');
    expect(courses).toContain('id={`course-${c.id}`}');
    expect(courses).toContain('id={`course-${c.course.id}`}');
  });

  it('the office can create a course from a fee in one click', () => {
    expect(readFileSync('src/pages/api/admin/academy.ts', 'utf8')).toContain("case 'create-from-fee':");
    expect(readFileSync('src/pages/admin/academy.astro', 'utf8')).toContain('data-from-fee={f.feeCode}');
  });
});

describe('deploying is one command that cannot ship stale code', () => {
  it('scripts/deploy.ps1 archives HEAD from the repository root into a fresh folder and stops on failure', () => {
    const ps = readFileSync('scripts/deploy.ps1', 'utf8');
    expect(ps).toContain("$ErrorActionPreference = 'Stop'");
    expect(ps).toContain('$repo = Split-Path -Parent $PSScriptRoot');
    expect(ps).toMatch(/mmakf-deploy-\$stamp/);
    expect(ps).toContain('git archive HEAD -o $tar');
    expect(ps).toMatch(/if \(\$LASTEXITCODE -ne 0\) \{ throw 'git archive failed/);
    expect(ps).toContain('npx vercel deploy --prod --yes --scope edurankai');
    // ASCII only: Windows PowerShell 5.1 reads a BOM-less script as ANSI.
    expect(/[^\x00-\x7F]/.test(ps)).toBe(false);
  });
});
