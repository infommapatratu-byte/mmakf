// The MMAKF Academy catalogue: the lifelong journey, the grades, the ten schools
// and the careers — and the rules that keep it honest: fees by code from the
// register, minimum times and syllabus read from the federation's own data,
// income only from cited sources, and no grade presented as an external licence.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  STAGES, LEVELS, SCHOOLS, PATHWAYS, GOVERNANCE_NOTE, LIFESTYLE_NOTE, ACADEMY_PRINCIPLE,
  levelBySlug, schoolBySlug, pathwayBySlug, minimumYears,
} from '../src/data/academy-catalogue';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { FEE_ADDITIONS, FEE_AWAITING_FIGURE } from '../src/data/fee-additions-2026-11-08';
import { academyFacts } from '../src/lib/academy';
import { classifyRoute, PUBLIC_SECTIONS, DYNAMIC_ROUTE_POLICY } from '../src/lib/seo';
import { directorySearch } from '../src/lib/directory';
import { createCourse } from '../src/db/academy';
import { legacyAdminPrincipal } from '../src/lib/rbac';

const KNOWN_FEES = new Set([...FEE_MASTER.map((m) => m.code), ...FEE_ADDITIONS.map((a) => a.code), ...FEE_AWAITING_FIGURE.map((a) => a.code)]);

describe('the catalogue holds together', () => {
  it('twenty grades, White Belt to Judan, in order, each in the stage that contains it', () => {
    expect(LEVELS).toHaveLength(20);
    expect(LEVELS.map((l) => l.order)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(new Set(LEVELS.map((l) => l.slug)).size).toBe(20);
    expect(LEVELS[0].slug).toBe('white-belt');
    expect(LEVELS[19].slug).toBe('judan');
    expect(LEVELS.filter((l) => l.kind === 'kyu')).toHaveLength(10);
    for (const l of LEVELS) expect(STAGES.some((s) => s.key === l.stage), l.slug).toBe(true);
  });
  it('five stages, each from one grade to the grade that completes it, as the federation described them', () => {
    expect(STAGES.map((s) => s.key)).toEqual(['foundation', 'specialised', 'advanced', 'senior', 'legacy']);
    expect(STAGES.map((s) => [s.fromLevel, s.toLevel])).toEqual([
      ['white-belt', 'shodan'], ['shodan', 'sandan'], ['sandan', 'godan'], ['godan', 'hachidan'], ['hachidan', 'judan'],
    ]);
    for (const s of STAGES) { expect(levelBySlug(s.fromLevel), s.key).toBeTruthy(); expect(levelBySlug(s.toLevel), s.key).toBeTruthy(); }
  });
  it('the federation\'s rules: coaching, refereeing and judging open at Nidan; the examiner pathway at Sandan; monthly fees end at Sandan', () => {
    expect(levelBySlug('nidan')!.opens).toEqual(expect.arrayContaining(['club-instructor', 'kata-judge', 'kumite-referee']));
    expect(levelBySlug('sandan')!.opens).toContain('technical-examiner');
    expect(levelBySlug('shodan')!.meaning).toMatch(/beginning grade/);
    expect(STAGES.find((s) => s.key === 'advanced')!.howYouPay).toMatch(/No monthly training fee/);
    expect(STAGES.find((s) => s.key === 'specialised')!.howYouPay).toMatch(/through Sandan/);
  });
  it('ten schools organised by discipline, not by belt, with unique slugs', () => {
    expect(SCHOOLS).toHaveLength(10);
    expect(new Set(SCHOOLS.map((s) => s.slug)).size).toBe(10);
    for (const s of SCHOOLS) expect(s.name).not.toMatch(/belt|dan\b|kyu/i);
    const kobudo = schoolBySlug('kobudo-weapons')!;
    expect(kobudo.programmes).toEqual([]);
    expect(kobudo.conditions!.join(' ')).toMatch(/minimum ages, qualified supervision/);
  });
  it('every link resolves: careers named by grades, stages and schools exist', () => {
    const refs = [...LEVELS.flatMap((l) => l.opens), ...STAGES.flatMap((s) => s.opens), ...SCHOOLS.flatMap((s) => s.careers)];
    for (const r of refs) expect(pathwayBySlug(r), r).toBeTruthy();
    for (const p of PATHWAYS) expect(schoolBySlug(p.school), p.slug).toBeTruthy();
  });
  it('every fee is a code the register knows — never a figure typed into the catalogue', () => {
    const codes = [
      ...STAGES.flatMap((s) => s.feeCodes),
      ...LEVELS.map((l) => l.gradingFeeCode).filter((c): c is string => !!c),
      ...SCHOOLS.flatMap((s) => s.programmes.flatMap((p) => p.feeCodes)),
    ];
    for (const c of codes) expect(KNOWN_FEES.has(c), c).toBe(true);
    const source = readFileSync('src/data/academy-catalogue.ts', 'utf8').replace(/figure: '[^']*'/g, '').replace(/\/\/.*$/gm, '');
    // Rupee figures appear only inside sourced income facts and the student kit's stated value.
    expect(source.match(/₹\s?\d/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});

describe('honesty: sourced income, no licence by grade, no promise', () => {
  it('every income figure carries a source with a link', () => {
    for (const p of PATHWAYS) {
      for (const i of p.income) {
        expect(i.source.url, `${p.slug}: ${i.label}`).toMatch(/^https:\/\//);
        expect(i.source.title.length).toBeGreaterThan(5);
      }
      expect(p.incomeNote.length, p.slug).toBeGreaterThan(10);
    }
    expect(pathwayBySlug('government-coach')!.income.map((i) => i.figure)).toEqual(expect.arrayContaining(['₹56,100 – ₹1,77,500 a month (basic pay range)']));
  });
  it('external licences are named with their own issuing bodies; MMAKF grants none', () => {
    expect(pathwayBySlug('wkf-coach')!.mmakf).toMatch(/does not issue WKF licences/);
    expect(pathwayBySlug('kumite-referee')!.external.join(' ')).toMatch(/nominated by their national federation/);
    // Its own grades and certificates — and never a claim to award a degree.
    expect(GOVERNANCE_NOTE).toMatch(/awards its own Karate-Do grades and certificates/);
    expect(GOVERNANCE_NOTE).not.toMatch(/degree/i);
    expect(GOVERNANCE_NOTE).toMatch(/no MMAKF grade grants them/);
  });
  it('no promise of a promotion, a post, earnings or a cure', () => {
    const text = JSON.stringify({ STAGES, LEVELS, SCHOOLS, PATHWAYS });
    expect(text).not.toMatch(/guarantee/i);
    expect(LIFESTYLE_NOTE).toMatch(/not a medical or mental-health treatment/);
    expect(ACADEMY_PRINCIPLE).toBe('A black belt is not the destination. It is the beginning of a deeper journey.');
  });
});

describe('the federation\'s own data is read, not restated', () => {
  it('minimum years come from the published grading data', () => {
    expect(minimumYears('Minimum 2 years after Shodan')).toBe(2);
    expect(minimumYears('Conferred by the federation')).toBeNull();
  });
  it('the journey\'s minimum times and each grade\'s syllabus come from the content store', async () => {
    const facts = await academyFacts();
    const by = new Map(facts.levels.map((f) => [f.level.slug, f]));
    expect(by.get('shodan')!.timeNote).toBe('Minimum 1 year after 1st Kyu');
    expect(by.get('nidan')!.minYears).toBe(2);
    expect(by.get('judan')!.minYears).toBe(10);
    expect(by.get('white-belt')!.syllabus).toMatchObject({ kata: 'Taikyoku Shodan · Heian Shodan' });
    expect(Object.fromEntries(facts.stages.map((s) => [s.stage.key, s.minYears]))).toEqual({
      foundation: null, specialised: 5, advanced: 9, senior: 21, legacy: 19,
    });
    expect(facts.shodanToJudan).toBe(54);
  });
});

describe('wired into the site', () => {
  it('the academy pages are public, in the sitemap, and in the menu', () => {
    expect(PUBLIC_SECTIONS).toContain('/courses');
    expect(classifyRoute('/courses/careers').kind).toBe('public');
    for (const r of ['/courses/levels/[slug]', '/courses/schools/[slug]', '/courses/careers/[slug]']) {
      expect(DYNAMIC_ROUTE_POLICY[r], r).toBeTruthy();
      expect(classifyRoute(r).kind).toBe('dynamic');
    }
    const sitemap = readFileSync('src/pages/sitemap.xml.ts', 'utf8');
    expect(sitemap).toContain("LEVELS.map((l) => `/courses/levels/${l.slug}`)");
    expect(sitemap).toContain("PATHWAYS.map((p) => `/courses/careers/${p.slug}`)");
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/courses/careers'");
  });
  it('/courses is the academy, and still lists the courses open for enrolment', () => {
    const page = readFileSync('src/pages/courses/index.astro', 'utf8');
    expect(page).toContain('academyFacts(');
    expect(page).toContain('/courses/levels/${f.level.slug}');
    expect(page).toContain('/courses/schools/${sc.slug}');
    expect(page).toContain('publicCatalogue(db(), { category })');
    expect(page).toContain('id="enrol"');
  });
  it('the AI summary and the directory search find the academy', async () => {
    expect(readFileSync('src/pages/llms.txt.ts', 'utf8')).toContain('## The MMAKF Academy: a lifelong journey');
    const nidan = await directorySearch(null, 'nidan');
    expect(nidan.find((s) => s.key === 'academy')!.hits.map((h) => h.href)).toContain('/courses/levels/nidan');
    const referee = await directorySearch(null, 'referee');
    expect(referee.find((s) => s.key === 'careers')!.hits.map((h) => h.href)).toContain('/courses/careers/kumite-referee');
  });
  it('a course can never take a slug that would hide an academy page', async () => {
    const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
    for (const slug of ['levels', 'schools', 'careers']) {
      await expect(createCourse(null as any, ctx, { slug, title: 'x' } as any)).rejects.toMatchObject({ code: 'slug_reserved' });
    }
  });
});
