// WKF competition categories, as a TEMPLATE the federation chooses from.
//
// WHERE EVERY NUMBER COMES FROM. The WKF Kumite Competition Rules, Rules
// Version 2024.00, valid from 1 January 2024:
//   · Appendix 3, "Categories, age & weight divisions" — the age groups and
//     every kumite weight division below, copied from the printed table;
//   · Article 16.1, "Age" — U14 is 12 and 13 years old, Cadet 14 and 15,
//     Junior 16 and 17, Under 21 18, 19 and 20, Senior 18 and over, and the
//     age category is "determined by the age of the Competitor on the first
//     day of competition of the event" (which is how checkEntryEligibility()
//     in src/db/competition.ts already measures age);
//   · Article 3.5, "Composition of kumite Teams" — five bouts for men, three
//     for women.
// Team kata is three competitors (WKF Kata Competition Rules).
//
// A TEMPLATE, NOT A DECISION. Nothing in this file creates a category. When an
// edition is set up at /admin/nkl the federation ticks the age groups and
// disciplines the edition holds; each tick becomes an ordinary category the
// office can edit, and categories the WKF does not define (under-12s, for
// example) are added by hand in Admin → Competition.

export const WKF_RULES = {
  title: 'WKF Kumite Competition Rules',
  version: '2024.00',
  validFrom: '2024-01-01',
  // A copy published by the Finnish Karate Federation; the text is the WKF's.
  url: 'https://karateliitto.fi/app/uploads/2024/02/WKF_Kumite_Competition_Rules_2024.pdf',
} as const;

export type WkfGroupKey = 'U12' | 'U14' | 'CAD' | 'JUN' | 'U21' | 'SEN';
export type CategoryDiscipline = 'kata' | 'kumite' | 'team_kata' | 'team_kumite';
export type Sex = 'male' | 'female';

/** A weight division as printed: "-60" is up to 60 kg, "+84" is over 84 kg. */
export interface WeightDivision { kg: number; over: boolean }

export interface WkfAgeGroup {
  key: WkfGroupKey;
  name: string;
  minAge: number;
  maxAge: number | null;
  kumite: Record<Sex, WeightDivision[]>;
}

const d = (...list: string[]): WeightDivision[] =>
  list.map((x) => ({ kg: Number(x.replace(/[+-]/, '')), over: x.startsWith('+') }));

const SENIOR_WEIGHTS: Record<Sex, WeightDivision[]> = {
  male: d('-60', '-67', '-75', '-84', '+84'),
  female: d('-50', '-55', '-61', '-68', '+68'),
};

export const WKF_AGE_GROUPS: readonly WkfAgeGroup[] = [
  { key: 'U14', name: 'Under 14', minAge: 12, maxAge: 13,
    kumite: { male: d('-40', '-45', '-50', '-55', '+55'), female: d('-42', '-47', '-52', '+52') } },
  { key: 'CAD', name: 'Cadet', minAge: 14, maxAge: 15,
    kumite: { male: d('-52', '-57', '-63', '-70', '+70'), female: d('-47', '-54', '-61', '+61') } },
  { key: 'JUN', name: 'Junior', minAge: 16, maxAge: 17,
    kumite: { male: d('-55', '-61', '-68', '-76', '+76'), female: d('-48', '-53', '-59', '-66', '+66') } },
  { key: 'U21', name: 'Under 21', minAge: 18, maxAge: 20, kumite: SENIOR_WEIGHTS },
  { key: 'SEN', name: 'Senior', minAge: 18, maxAge: null, kumite: SENIOR_WEIGHTS },
];

/**
 * Younger groups the federation runs itself (owner, 25 November 2026: "we will
 * also accept applications from under-12 categories"). NOT WKF groups — the
 * WKF's youngest is Under 14 — so they are listed apart and labelled national.
 * There is no WKF weight table for them: kumite divisions are the ones the
 * office types when it adds the categories (planCategories' `weights`), and
 * without them no Under-12 kumite category is made.
 */
export const NATIONAL_AGE_GROUPS: readonly WkfAgeGroup[] = [
  { key: 'U12', name: 'Under 12', minAge: 10, maxAge: 11, kumite: { male: [], female: [] } },
];

/** Every group the category planner offers, youngest first. */
export const ALL_AGE_GROUPS: readonly WkfAgeGroup[] = [...NATIONAL_AGE_GROUPS, ...WKF_AGE_GROUPS];

/** "-30,-35,+40" → weight divisions; anything else is ignored. */
export function parseWeights(text: string | null | undefined): WeightDivision[] {
  return String(text ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^[+-]\d{2,3}$/.test(x))
    .map((x) => ({ kg: Number(x.slice(1)), over: x.startsWith('+') }))
    .sort((a, b) => (a.kg - b.kg) || (a.over ? 1 : -1));
}

/** How many competitors make up a team (the number named on a team entry). */
export const WKF_TEAM_SIZE: Record<'team_kata' | 'team_kumite', Record<Sex, number>> = {
  team_kata: { male: 3, female: 3 },
  team_kumite: { male: 5, female: 3 },
};

export const DISCIPLINE_LABEL: Record<CategoryDiscipline, string> = {
  kata: 'Kata',
  kumite: 'Kumite',
  team_kata: 'Team kata',
  team_kumite: 'Team kumite',
};

/** The age-group label as a category name uses it ("Under 14 Male Kata"). */
export function ageRange(g: WkfAgeGroup): string {
  return g.maxAge == null ? `${g.minAge} and over` : `${g.minAge}–${g.maxAge}`;
}
