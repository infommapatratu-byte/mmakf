// The owner, 10 November 2026, on the home page's course list: "this listing is
// good but the fees should be inside; we should tell more about the course in
// full detail." The card describes; the course's own page prices and takes
// payment.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { programmesForFee } from '../src/data/academy-catalogue';

const card = readFileSync('src/components/CourseCards.astro', 'utf8');
const page = readFileSync('src/pages/courses/programmes/[code].astro', 'utf8');

describe('course cards describe; the course page prices', () => {
  it('a card carries no price, and leads to the full details and fee', () => {
    expect(card).not.toMatch(/priceText\(/);
    expect(card).not.toContain('crs-price');
    expect(card).toContain('Full details &amp; fee');
    expect(card).toContain('/courses/programmes/${f.code}');
  });

  it('a card says who the course is for, how it is taught, how long it runs, how it is paid and what is learned — from the records', () => {
    for (const part of ['<dt>For</dt>', '<dt>How</dt>', '<dt>Duration</dt>', '<dt>Payment</dt>', 'crs-learn', 'courseFacts(', 'programmesForFee(']) expect(card).toContain(part);
    const { programmes, stages } = programmesForFee('course.shotokan.01-taste-the-discipline');
    expect(programmes[0].levels).toBeTruthy();
    expect(stages[0].focus.length).toBeGreaterThan(0);
  });

  it('the course page carries the fee, the pay button and a fuller description', () => {
    for (const part of ['About this course', 'What you train', 'pg-price', 'priceText(fee!)', 'pg-go']) expect(page).toContain(part);
  });
});
