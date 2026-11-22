// UI/UX audit, November 2026: "only Course 02 shows a duration"; "Online Batch
// and Premium have no details"; "Enrol now goes straight to payment". The
// course facts give every course its payment terms, and a duration ONLY where
// a federation record states one — never a guess.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { publicFeeList, findFee, type PublicFee } from '../src/db/public-fees';
import { academyFacts } from '../src/lib/academy';
import {
  statedDuration, courseDuration, minimumMonths, paymentTerms, billingKind, inclusions, courseFacts, reviewData, levelYearsOf,
} from '../src/lib/course-facts';

const fee = async (code: string): Promise<PublicFee> => {
  const f = findFee(await publicFeeList(null), code);
  if (!f) throw new Error(`no fee ${code}`);
  return f;
};

describe('a duration is shown only where a record states one', () => {
  it('reads the register\'s own words', async () => {
    expect(statedDuration(await fee('course.shotokan.02-the-black-belt'))).toBe('54 months');
    expect(statedDuration({ label: "Women's Self-Defence (12-week programme)", note: null, perMonth: false, code: 'programme.x' })).toBe('12 weeks');
    expect(statedDuration({ label: 'Yellow Belt training (3 months)', note: null, perMonth: false, code: 'programme.y' })).toBe('3 months');
  });

  it('gives no duration to a course no record times, nor to a monthly fee', async () => {
    expect(statedDuration(await fee('course.shotokan.01-taste-the-discipline'))).toBeNull();
    expect(courseDuration(await fee('course.shotokan.01-taste-the-discipline'), [])).toBeNull();
    expect(statedDuration(await fee('training.online.standard.month'))).toBeNull();
  });

  it('times a Dan course by the federation\'s published minimum time in grade', async () => {
    const levels = levelYearsOf((await academyFacts()).levels);
    const a = courseDuration(await fee('course.shotokan.03a-shodan-to-nidan'), levels);
    const b = courseDuration(await fee('course.shotokan.03b-nidan-to-sandan'), levels);
    const both = courseDuration(await fee('course.shotokan.advanced-black-belt'), levels);
    // "Minimum 2 years after Shodan", "Minimum 3 years after Nidan" (beltGrading).
    expect(a).toEqual({ text: 'At least 24 months', source: "the federation's minimum time from Shodan to Nidan" });
    expect(b?.text).toBe('At least 36 months');
    expect(both?.text).toBe('At least 60 months');
  });

  it('says nothing when a step of the minimum time is unpublished', () => {
    const levels = [
      { slug: 'shodan', order: 11, minYears: 1 },
      { slug: 'nidan', order: 12, minYears: null },
      { slug: 'sandan', order: 13, minYears: 3 },
    ];
    expect(minimumMonths('shodan', 'sandan', levels)).toBeNull();
    expect(minimumMonths('nidan', 'sandan', levels)).toBe(36);
  });
});

describe('every course says how it is paid', () => {
  it('monthly, once, per examination, once with the first payment', async () => {
    expect(paymentTerms(await fee('training.online.standard.month'))).toBe('Monthly: pay 1 to 12 months at a time');
    expect(paymentTerms(await fee('admission.academy'))).toMatch(/^Once, with the first/);
    expect(billingKind(await fee('admission.academy'))).toBe('one-time');
    expect(billingKind(await fee('grading.kyu.yellow'))).toBe('examination');
    const course = await fee('course.shotokan.02-the-black-belt');
    expect(billingKind(course)).toBe('programme');
    expect(paymentTerms(course)).toMatch(/^One payment/);
  });
});

describe('the options of a course are described from the federation\'s records', () => {
  it('a WKF Performance batch and premium batch each say what they include', () => {
    expect(inclusions({ code: 'wkf.online.batch.month' })).toContain('The full WKF programme in an online group');
    expect(inclusions({ code: 'wkf.online.premium.month' })).toContain('Closer coaching for competitive athletes');
  });

  it('the review data carries facts and a link, never an amount to charge', async () => {
    const f = await fee('training.online.premium.month');
    const r = JSON.parse(reviewData(f, []));
    expect(r.payment).toMatch(/Monthly/);
    expect(r.href).toBe('/courses/programmes/karate-training#online-premium');
    expect(JSON.stringify(r)).not.toMatch(/₹|paise|amount/i);
    expect(courseFacts(f).includes.length).toBeGreaterThan(0);
  });
});

describe('the pages use the facts', () => {
  it('the fee list, the cards, the belt path and the course page all read them', () => {
    expect(readFileSync('src/pages/fees.astro', 'utf8')).toContain('courseFacts(');
    expect(readFileSync('src/components/CourseCards.astro', 'utf8')).toContain('courseFacts(');
    expect(readFileSync('src/components/BeltPath.astro', 'utf8')).toContain('courseDuration(');
    expect(readFileSync('src/pages/courses/programmes/[code].astro', 'utf8')).toContain('courseFacts(');
  });

  it('a course page that trains one grade lists that grade\'s syllabus and its examination', () => {
    const page = readFileSync('src/pages/courses/programmes/[code].astro', 'utf8');
    expect(page).toContain("'programme.white-belt': 'white-belt'");
    expect(page).toContain('The grade it trains');
  });
});
