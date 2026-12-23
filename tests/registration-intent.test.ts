// The master corrective brief (owner, 23 December 2026), issues 1 to 7 and 15:
// the account form asks only what the person's purpose needs, the purpose
// survives account creation, a course-only basket says nothing about delivery,
// an extra class never shows an admission, and the join page speaks plainly.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { intentFrom, asksForCourse, personHeading, stepsFor, type FeeRef } from '@/lib/registration-intent';

const read = (f: string) => readFileSync(f, 'utf8');
const FEES: FeeRef[] = [
  { code: 'course.shotokan.01-taste-the-discipline', href: '/courses/taste-the-discipline', anchor: 'fee-course-shotokan-01-taste-the-discipline', extraClass: false },
  { code: 'training.online.standard.month', href: '/fees?pay=1#fee-training-online-standard-month', anchor: 'fee-training-online-standard-month', extraClass: false },
  { code: 'training.online.standard.extra-class', href: '/fees?pay=1#fee-training-online-standard-extra-class', anchor: 'fee-training-online-standard-extra-class', extraClass: true },
];

describe('the purpose behind "Create an account"', () => {
  it('1. a course chosen on its own page is that course, and the form shows it rather than the catalogue', () => {
    const i = intentFrom('/courses/taste-the-discipline', FEES);
    expect(i).toMatchObject({ purpose: 'course', feeCode: 'course.shotokan.01-taste-the-discipline' });
    expect(asksForCourse(i)).toBe(true);
    expect(stepsFor(i, 'Course 01 – Taste the Discipline').afterSignIn).toContain('Taste the Discipline');
  });

  it('1. the option chosen in a course page\'s enrol window (?enrol=<code>) is that course', () => {
    // EnrolDialog.astro sends a newcomer to /register?next=<page>?enrol=<code>, and reopens the window after sign-in.
    expect(intentFrom('/courses/programmes/course.shotokan.01-taste-the-discipline?enrol=course.shotokan.01-taste-the-discipline', FEES))
      .toMatchObject({ purpose: 'course', feeCode: 'course.shotokan.01-taste-the-discipline' });
    expect(intentFrom('/courses/programmes/karate-training?enrol=training.online.standard.month', FEES)).toMatchObject({ purpose: 'course', feeCode: 'training.online.standard.month' });
    // A code the form does not offer is no course at all: the learner chooses one, as before.
    expect(intentFrom('/courses/programmes/x?enrol=nonsense', FEES)).toMatchObject({ purpose: 'general', feeCode: null });
    // The register page keeps that page as the way back, so the enrol window reopens there.
    expect(read('src/components/EnrolDialog.astro')).toContain('reg.href = `/register?next=${encodeURIComponent(back(cur.code))}`');
    expect(read('src/pages/register.astro')).toContain("if (course && !(intent.purpose === 'course' && intent.feeCode === course.code)) { next = payNext(course);");
  });

  it('a fee\'s "Register to pay" button (/fees with its anchor) is that fee', () => {
    expect(intentFrom('/fees?pay=1#fee-training-online-standard-month', FEES)).toMatchObject({ purpose: 'course', feeCode: 'training.online.standard.month' });
    expect(intentFrom('/fees#fee-training-online-standard-month', FEES)).toMatchObject({ purpose: 'course', feeCode: 'training.online.standard.month' });
  });

  it('2. a basket is kept and paid at checkout: no course is asked for again', () => {
    for (const next of ['/checkout', '/shop', '/shop/kit/123']) {
      const i = intentFrom(next, FEES);
      expect(i.purpose, next).toBe('basket');
      expect(asksForCourse(i), next).toBe(false);
    }
  });

  it('4. an extra class (₹125) is for an enrolled student and never carries the admission line', () => {
    const i = intentFrom('/fees?pay=1#fee-training-online-standard-extra-class', FEES);
    expect(i).toMatchObject({ purpose: 'extra-class', feeCode: 'training.online.standard.extra-class' });
    expect(stepsFor(i).steps.join(' ')).not.toMatch(/admission/i);
    expect(stepsFor(i).steps[0]).toMatch(/already enrolled/);
  });

  it('5. a competition entry needs no training course', () => {
    const i = intentFrom('/enter/MMAKF-EVT-2026-000001', FEES);
    expect(i).toMatchObject({ purpose: 'competition', eventCode: 'MMAKF-EVT-2026-000001' });
    expect(asksForCourse(i)).toBe(false);
    expect(personHeading(i).legend).toBe('The athlete');
    expect(stepsFor(i).steps.join(' ')).toMatch(/No training course is needed/);
  });

  it('6. a team desk keeps its competition, and needs no course', () => {
    const i = intentFrom('/compete/MMAKF-EVT-2026-000001', FEES);
    expect(i).toMatchObject({ purpose: 'team', eventCode: 'MMAKF-EVT-2026-000001' });
    expect(asksForCourse(i)).toBe(false);
    expect(intentFrom('/compete', FEES).purpose).toBe('team');
  });

  it('7. a role application keeps its role, and needs no course', () => {
    const i = intentFrom('/join?role=INSTRUCTOR#apply', FEES);
    expect(i).toMatchObject({ purpose: 'role', role: 'INSTRUCTOR' });
    expect(asksForCourse(i)).toBe(false);
    for (const next of ['/specialists/apply', '/partners/apply', '/careers/coach', '/affiliate-register?fee=x']) expect(intentFrom(next, FEES).purpose, next).toBe('role');
    expect(intentFrom('/join?role=<script>', FEES).role).toBe('SCRIPT');
  });

  it('nowhere in particular is a learner, who chooses a course (owner, 8 November 2026: "nothing is free")', () => {
    for (const next of ['', '/', '/fees', '/my', '/programs']) expect(asksForCourse(intentFrom(next, FEES)), next).toBe(true);
    expect(intentFrom('/belt-record', FEES).purpose).toBe('other');
    expect(asksForCourse(intentFrom('/belt-record', FEES))).toBe(false);
  });

  it('never reads another site, or a malformed address, as a purpose', () => {
    for (const next of ['//evil.example/enter/X', 'https://evil.example/checkout', 'javascript:alert(1)']) expect(intentFrom(next, FEES).purpose, next).toBe('general');
  });
});

describe('wired', () => {
  it('/register asks for a course only for a learner, and shows a chosen course as a summary', () => {
    const page = read('src/pages/register.astro');
    expect(page).toContain('intentFrom(next, feeRefs)');
    expect(page).toContain('const wantsCourse = asksForCourse(intent);');
    expect(page).toContain('if (wantsCourse && courseFees.length > 0 && !course)');
    expect(page).toContain('<legend class="blk-h">Your programme</legend>');
    expect(page).toContain('<summary>Change programme</summary>');
    expect(page).toContain('{heading.legend}');
  });

  it('every "Create an account" on a competition, team, course or application page carries where to come back to', () => {
    expect(read('src/pages/compete/[code].astro')).not.toMatch(/href="\/register"/);
    expect(read('src/pages/compete/index.astro')).toContain('/register?next=%2Fcompete');
    expect(read('src/pages/courses/[slug].astro')).not.toMatch(/href="\/register"/);
    expect(read('src/pages/join.astro')).not.toMatch(/href="\/register"/);
    expect(read('src/pages/join.astro')).toContain('encodeURIComponent(joinBack)');
    expect(read('src/pages/specialists/apply.astro')).not.toMatch(/href="\/register"/);
    expect(read('src/pages/enter/[code].astro')).toContain('/register?next=${encodeURIComponent(back)}');
  });

  it('3. a basket of courses and fees says nothing about delivery, shipping abroad or customs', () => {
    const page = read('src/pages/checkout.astro');
    expect(page).toContain('<p class="co-note" data-ship-only>\n            Free delivery anywhere in India:');
    expect(page).toContain('data-ship-only></div>');
    expect(page).toContain("document.querySelectorAll<HTMLElement>('[data-ship-only]')");
    expect(page).toContain("head.textContent = on ? 'Buyer & delivery details' : 'Your details';");
    expect(page).not.toContain('give us the delivery details');
  });

  it('4. on /fees a signed-out visitor is sent to sign in for an extra class, not to register for it', () => {
    const page = read('src/pages/fees.astro');
    expect(page).toMatch(/isExtraClassFee\(f\.code\)\s*\n\s*\? <a class="btn btn-ghost btn-sm" href=\{`\/my\?next=/);
    expect(page).toContain('Sign in to pay');
  });

  it('15. the join page speaks to applicants, not about role bindings', () => {
    const page = read('src/pages/join.astro');
    for (const phrase of ['An account grants nothing', 'role bindings whatsoever', 'grants nothing on its own', 'Nobody gets authority', 'confers nothing until', 'on this deployment']) {
      expect(page, phrase).not.toContain(phrase);
    }
  });
});
