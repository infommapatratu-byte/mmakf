// The owner's rules of 8 November 2026, pinned so they cannot drift back:
//
//   · no defensive self-description ("not a dojo with a price list") anywhere a
//     visitor can read it;
//   · nothing is free: a learner registers by choosing a course and paying for
//     it with the admission, and the office cannot create a free course;
//   · four brown grades (4th, 3rd, 2nd and 1st Kyu), each examined; ten Dan
//     grades whose belt moves from black to red;
//   · courses and the shop are the first things offered, and a phone gets them
//     in a bar at the bottom of every public page.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SEED } from '../src/data/seed';
import { LEVELS, beltName } from '../src/data/academy-catalogue';
import { FEE_AWAITING_FIGURE } from '../src/data/fee-additions-2026-11-08';
import { PUBLIC_NAV, PUBLIC_ACTIONS } from '../src/lib/surface';

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(astro|ts)$/.test(name)) out.push(p);
  }
  return out;
}
/** The source with comments removed: what a visitor can actually be shown. */
const visible = (src: string) => src
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

describe('no defensive self-description on any public page', () => {
  const pages = [...files('src/pages').filter((f) => !/[\\/](admin|api)[\\/]/.test(f)), ...files('src/components').filter((f) => !/[\\/]admin[\\/]/.test(f))];
  it.each([
    /not a dojo/i,
    /dojo with a price list/i,
    /not a price list/i,
    /no price list/i,
    /not just a dojo/i,
  ])('%s appears nowhere a visitor can read', (pattern) => {
    const hits = pages.filter((f) => pattern.test(visible(readFileSync(f, 'utf8'))));
    expect(hits).toEqual([]);
  });
});

describe('nothing is free', () => {
  it('registration asks for the course, and sends the learner on to pay for it', () => {
    const page = readFileSync('src/pages/register.astro', 'utf8');
    expect(page).toContain('name="course"');
    expect(page).toContain('/fees?pay=1#');
    const fees = readFileSync('src/pages/fees.astro', 'utf8');
    expect(fees).toContain("get('pay') === '1'");
  });
  it('the office cannot create a course without a fee', () => {
    expect(readFileSync('src/pages/admin/academy.astro', 'utf8')).not.toMatch(/free course/i);
    expect(readFileSync('src/pages/api/admin/academy.ts', 'utf8')).toMatch(/every course is paid for/);
  });
  it('no first class is offered free', () => {
    expect(JSON.stringify(SEED)).not.toMatch(/first class is free/i);
  });
});

describe('the grades', () => {
  const rows = (SEED as any).syllabus as Array<{ grade: string; belt: string }>;
  it('four brown grades, each with its own examination row', () => {
    const grades = rows.map((r) => r.grade);
    for (const g of ['5th → 4th Kyu', '4th → 3rd Kyu', '3rd → 2nd Kyu', '2nd → 1st Kyu', '1st Kyu → Shodan']) expect(grades).toContain(g);
    expect(grades).not.toContain('4th → 2nd Kyu');
    expect(rows).toHaveLength(10);
    const kyu = (SEED as any).beltGrading.kyu.map((k: any) => k.rank);
    expect(kyu.slice(6)).toEqual(['4th Kyu — Brown', '3rd Kyu — Brown', '2nd Kyu — Brown', '1st Kyu — Brown']);
  });
  it('every brown level studies its own row, and the 4th Kyu examination has its fee line', () => {
    const brown = LEVELS.filter((l) => l.kind === 'kyu' && /Brown/.test(l.name));
    expect(brown.map((l) => l.syllabusGrade)).toEqual(['4th → 3rd Kyu', '3rd → 2nd Kyu', '2nd → 1st Kyu', '1st Kyu → Shodan']);
    expect(brown[0].gradingFeeCode).toBe('grading.kyu.brown-4');
    expect(FEE_AWAITING_FIGURE.some((a) => a.code === 'grading.kyu.brown-4')).toBe(true);
    for (const l of LEVELS) if (l.syllabusGrade) expect(rows.map((r) => r.grade), l.slug).toContain(l.syllabusGrade);
  });
  it('the Dan belt moves from black to red', () => {
    const dan = LEVELS.filter((l) => l.kind === 'dan');
    expect(dan).toHaveLength(10);
    expect(dan.map(beltName)).toEqual([
      'Black Belt', 'Black Belt', 'Black Belt', 'Black Belt', 'Black Belt',
      'Red-and-White Belt', 'Red-and-White Belt', 'Red-and-White Belt',
      'Red Belt', 'Red Belt',
    ]);
    expect(dan[0].belt).toBe('#111');
    expect(dan[9].belt).toBe('#c62828');
    expect(readFileSync('src/pages/belt-system.astro', 'utf8')).toContain('Black to Red Belts');
  });
});

describe('every course is visible, and every path ends at payment', () => {
  it('/courses lists every course from the fee register first, and the home page features six', async () => {
    const { publicFeeList, courseOffers, payLink } = await import('../src/db/public-fees');
    const offers = courseOffers(await publicFeeList(null));
    expect(offers.flatMap((g) => g.fees).length).toBeGreaterThan(20);
    const page = readFileSync('src/pages/courses/index.astro', 'utf8');
    expect(page).toContain('<CourseCards groups={offers}');
    expect(page.indexOf('id="enrol"')).toBeLessThan(page.indexOf('id="journey"'));
    expect(readFileSync('src/pages/index.astro', 'utf8')).toContain('only={FEATURED}');
    const fee = offers[0].fees[0];
    expect(payLink(fee, true).href).toMatch(/^\/fees\?pay=1#fee-/);
    expect(payLink(fee, false).href).toMatch(/^\/register\?next=/);
  });
  it('the individual intake prices from the register and ends at payment', async () => {
    const { publicFeeList, individualOffers } = await import('../src/db/public-fees');
    const list = await publicFeeList(null);
    expect(individualOffers(list, { mode: 'online', experience: 'none' }).map((f) => f.code).slice(0, 2))
      .toEqual(['training.online.standard.month', 'course.shotokan.01-taste-the-discipline']);
    expect(individualOffers(list, { mode: 'at_dojo', participantIs: 'child', ageBand: '7-9' })[0].code).toBe('programme.childrens-karate.month');
    const page = readFileSync('src/pages/start/individual.astro', 'utf8');
    expect(page).toContain("'Send and pay'");
    expect(page).toContain('Astro.redirect(payLink(chosen, signedIn).href, 303)');
    expect(page).not.toMatch(/has not published a fee framework/i);
  });
  it('a renewal costs the annual fee until the office sets its own', async () => {
    const { RENEWAL_FEES } = await import('../src/data/fee-additions-2026-11-08');
    expect(RENEWAL_FEES.map((r) => r.sameAs)).toEqual(['affiliation.club-dojo.annual', 'affiliation.district-association.annual', 'affiliation.state-association.annual']);
    expect(readFileSync('src/pages/admin/fee-register.astro', 'utf8')).toContain('RENEWAL_FEES.map((r) => r.code)');
  });
});

describe('readable on a phone', () => {
  const css = readFileSync('src/styles/global.css', 'utf8');
  const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
  const rem = (block: string) => Number(/font-size:\s*([\d.]+)rem/.exec(block)?.[1]);
  const track = (block: string) => Number(/letter-spacing:\s*([\d.]+)em/.exec(block)?.[1]);
  it.each(['.btn', '.pill', '.eyebrow', '.card-eyebrow', '.input-label'])('%s is at least 11.5px and not spread out', (sel) => {
    const block = rule(sel);
    expect(rem(block) * 16).toBeGreaterThanOrEqual(11.5);
    expect(track(block)).toBeLessThanOrEqual(0.16);
  });
});

describe('courses and the shop come first, and a phone has them one tap away', () => {
  it('the menu opens with Courses and Shop', () => {
    expect(PUBLIC_NAV.slice(0, 2).map((n) => n.href)).toEqual(['/courses', '/shop']);
    // Register still comes first. Since 28 November 2026 it opens the Registration
    // Centre (the owner's registration brief), which leads on to /register.
    expect(PUBLIC_ACTIONS.map((a) => a.href)).toEqual(['/registration-centre', '/courses', '/shop', '/affiliate-register']);
  });
  it('every public page carries the quick menu, and WhatsApp reads its number from the environment', () => {
    // Since 11 November 2026 the quick menu is the floating dock, not a fixed bottom bar.
    const base = readFileSync('src/layouts/Base.astro', 'utf8');
    const dock = readFileSync('src/components/FloatingDock.astro', 'utf8');
    expect(base).toContain('<FloatingDock currentPath={currentPath} signedIn={Boolean(viewer)} waNumber={waNumber} />');
    for (const href of ['/courses', '/shop', '/fees', '/clubs', '/my', '/events']) expect(dock).toContain(`href: '${href}'`);
    expect(base).toContain('displayNumber(waEnv)');
    expect(base + dock).not.toMatch(/wa\.me\/\d/);
  });
});

describe('a course is described before it is sold', () => {
  it('every course card links to its programme page, which reads the academy catalogue', async () => {
    const { programmesForFee } = await import('../src/data/academy-catalogue');
    const bb = programmesForFee('course.shotokan.02-the-black-belt');
    expect(bb.programmes.map((p) => p.name)).toContain('Complete Black Belt: White Belt to Shodan');
    expect(bb.programmes[0].outcomes.length).toBeGreaterThan(0);
    expect(programmesForFee('no.such.fee')).toEqual({ programmes: [], stages: [] });
    expect(readFileSync('src/components/CourseCards.astro', 'utf8')).toContain('/courses/programmes/${f.code}');
    const page = readFileSync('src/pages/courses/programmes/[code].astro', 'utf8');
    for (const part of ['What you will learn', 'How enrolment works', 'Who it is for', 'How it is taught', 'schemaPrice(']) expect(page).toContain(part);
    // One address per tiered course (the owner, 10 November: batch, premium and
    // one-to-one live inside their course); one per fee for every other course.
    expect(readFileSync('src/pages/sitemap.xml.ts', 'utf8')).toContain('programmePaths(');
    const { programmePaths } = await import('../src/lib/course-tiers');
    expect(programmePaths(['wkf.online.batch.month', 'course.shotokan.02-the-black-belt'])).toEqual(['/courses/programmes/wkf-performance', '/courses/programmes/course.shotokan.02-the-black-belt']);
    expect(readFileSync('src/db/academy.ts', 'utf8')).toContain("'programmes'");
  });
});
