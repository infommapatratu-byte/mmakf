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
// How many classes a month includes: the owner's figure where the owner gave
// one (Executive, four; Women's Self-Defence, twelve sessions, whose per-session
// fees already stand in that ratio). The federation's records give no count for
// the other monthly courses, so they use STANDARD_CLASSES_A_MONTH, one-hour
// classes three times a week, and every page that prices an extra class says how
// many classes the month includes. The figures are fee-register rows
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
  /** Who set the count: the owner, or the standard month above. */
  basis: 'owner' | 'standard';
}

const standard = (parent: string, extra: string): ExtraClassPlan =>
  ({ parent, extra, classesIncluded: STANDARD_CLASSES_A_MONTH, unit: 'class', basis: 'standard' });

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

/** One extra class in the course's ratio: the month over its classes, to the whole rupee. */
export const extraClassPaise = (monthPaise: number, classesIncluded: number) =>
  Math.round(monthPaise / classesIncluded / 100) * 100;
