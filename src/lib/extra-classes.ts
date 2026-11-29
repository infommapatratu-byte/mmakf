// Extra classes: part of the course they add to, priced in its ratio.
//
// Owner, 29 November 2026, on the Executive extra-class page: "it should be
// into the executive only and also in all other as well in the ratio of the
// respective course fees, for each additional classes even in per hour they
// have to pay". So:
//   · an extra class is never a course of its own. It is shown, and paid,
//     inside the course it adds to, by a student enrolled on that course, and
//     it carries no admission;
//   · every monthly course has one, costing that course's monthly fee divided
//     by the classes its month includes;
//   · an extra hour is charged as one extra class.
//
// How many classes a month includes, as the owner set it: Executive, four;
// Women's Self-Defence, twelve sessions (its per-session fees already stand in
// that ratio); every other course, twelve one-hour classes ("yes those have
// 12", owner, 29 November 2026).
//
// A course paid once is priced the same way over its whole length (owner, the
// same day: "same also in black belt as well, just the difference is that they
// have 54 months, so keep per hour there also, also for Dan"): the course fee
// over twelve classes a month for the months it runs. The Black Belt course's
// fee includes the ₹45,000 student kit, which is not classes, so the kit is
// left out of the ratio. The Dan courses run for the federation's published
// minimum time between the grades (/belt-system: two years Shodan to Nidan,
// three Nidan to Sandan). A course whose length is on no record has no extra
// class until the office states it.
//
// Every page that prices an extra class says how many classes the month or the
// course includes. The figures are fee-register rows
// (src/data/fee-additions-2026-11-08.ts); tests/extra-classes.test.ts checks
// each stays in its course's ratio.

export const STANDARD_CLASSES_A_MONTH = 12;

export interface ExtraClassPlan {
  /** The month's fee code. */
  parent: string;
  /** The fee code an extra class is charged under. */
  extra: string;
  /** The classes (or sessions) one month of the course includes. */
  classesIncluded: number;
  /** What the course calls one: a class or a session. */
  unit: 'class' | 'session';
  /** Who set the count: the owner, or the federation's published minimum time (the Dan courses). */
  basis: 'owner' | 'published';
  /** For a course paid once: the months it runs (classesIncluded is twelve a month over them). */
  months?: number;
  /** Part of the course fee that is not classes (the Black Belt course's student kit), left out of the ratio. */
  excludes?: { paise: number; what: string };
}

const standard = (parent: string, extra: string): ExtraClassPlan =>
  ({ parent, extra, classesIncluded: STANDARD_CLASSES_A_MONTH, unit: 'class', basis: 'owner' });
const course = (parent: string, months: number, basis: ExtraClassPlan['basis'], excludes?: ExtraClassPlan['excludes']): ExtraClassPlan =>
  ({ parent, extra: `${parent}.extra-class`, classesIncluded: STANDARD_CLASSES_A_MONTH * months, unit: 'class', basis, months, ...(excludes ? { excludes } : {}) });

export const EXTRA_CLASS_PLANS: ExtraClassPlan[] = [
  // Owner, 25 November 2026: "they have 4 classes per month".
  { parent: 'executive.online.month', extra: 'executive.extra-class', classesIncluded: 4, unit: 'class', basis: 'owner' },
  // Owner, 14 November 2026: twelve self-defence sessions a month, or ₹1,500 a
  // session (one-to-one five times that): the session fee IS the month's ratio.
  { parent: 'womens-self-defence.onsite.batch.month', extra: 'womens-self-defence.onsite.batch.session', classesIncluded: 12, unit: 'session', basis: 'owner' },
  { parent: 'womens-self-defence.onsite.one-to-one.month', extra: 'womens-self-defence.onsite.one-to-one.session', classesIncluded: 12, unit: 'session', basis: 'owner' },
  { parent: 'womens-self-defence.onsite.premium.month', extra: 'womens-self-defence.onsite.premium.extra-class', classesIncluded: 12, unit: 'session', basis: 'owner' },
  standard('training.online.standard.month', 'training.online.standard.extra-class'),
  standard('training.online.premium.month', 'training.online.premium.extra-class'),
  standard('training.online.one-to-one.month', 'training.online.one-to-one.extra-class'),
  standard('training.onsite.standard.student-month', 'training.onsite.standard.extra-class'),
  standard('training.onsite.one-to-one.month', 'training.onsite.one-to-one.extra-class'),
  standard('wkf.online.batch.month', 'wkf.online.batch.extra-class'),
  standard('wkf.online.premium.month', 'wkf.online.premium.extra-class'),
  standard('wkf.onsite.batch.student-month', 'wkf.onsite.batch.extra-class'),
  standard('programme.childrens-karate.month', 'programme.childrens-karate.extra-class'),
  standard('programme.competitive-athlete.month', 'programme.competitive-athlete.extra-class'),
  standard('programme.advanced-karate.month', 'programme.advanced-karate.extra-class'),
  // Courses paid once, over their whole length.
  course('course.shotokan.02-the-black-belt', 54, 'owner', { paise: 4_500_000, what: 'the ₹45,000 student kit' }),
  course('course.shotokan.03a-shodan-to-nidan', 24, 'published'),
  course('course.shotokan.03b-nidan-to-sandan', 36, 'published'),
  course('course.shotokan.advanced-black-belt', 60, 'published'),
  course('programme.yellow-belt.3-months', 3, 'owner'),
];

const BY_PARENT = new Map(EXTRA_CLASS_PLANS.map((p) => [p.parent, p]));
const BY_EXTRA = new Map(EXTRA_CLASS_PLANS.map((p) => [p.extra, p]));

/** A fee charged only as an extra class of a course, never sold as a course. */
export const isExtraClassFee = (code: string) => /\.extra-class$/.test(String(code ?? ''));

/** The extra-class plan of a monthly course, or null when it has none. */
export const extraPlanFor = (parentCode: string): ExtraClassPlan | null => BY_PARENT.get(parentCode) ?? null;

/** The plan an extra-class fee belongs to (by its own code), or null. */
export const planOfExtra = (extraCode: string): ExtraClassPlan | null => BY_EXTRA.get(extraCode) ?? null;

/** The course an extra-class fee is part of, or null for any other fee. */
export const extraParentOf = (code: string): string | null => (isExtraClassFee(code) ? BY_EXTRA.get(code)?.parent ?? null : null);

/** One extra class in the course's ratio: the month (or the course) over its classes, to the whole rupee. */
export const extraClassPaise = (monthPaise: number, classesIncluded: number) =>
  Math.round(monthPaise / classesIncluded / 100) * 100;

/** The same for a plan: the fee less anything that is not classes, over the classes. */
export const planPaise = (plan: ExtraClassPlan, parentPaise: number) =>
  extraClassPaise(parentPaise - (plan.excludes?.paise ?? 0), plan.classesIncluded);

/** "12 a month" or "648 over the course: 12 a month for 54 months", as a page says it. */
export function includedText(plan: ExtraClassPlan): string {
  const units = plan.unit === 'class' ? 'classes' : 'sessions';
  if (!plan.months) return `The month includes ${plan.classesIncluded} ${units}`;
  return `The course includes ${plan.classesIncluded} ${units}: ${STANDARD_CLASSES_A_MONTH} a month over ${plan.basis === 'published' ? 'the minimum ' : ''}${plan.months} months`;
}
