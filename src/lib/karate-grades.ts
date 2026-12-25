// Karate grades, and who may teach at which grade.
//
// The grade ladder and its parser used to live in src/db/recruitment.ts. They
// are here so the application path (src/db/workforce.ts) can check a grade
// without importing the recruitment module, which itself imports workforce.
//
// WHO MAY TEACH (owner, 28 November 2026):
//   "those who are 1st Dan, they are not even allowed"
//       → no karate teaching post takes anyone below 2nd Dan;
//   "those who are 2nd or 3rd, their compensation is 9–25k"
//       → 2nd and 3rd Dan teach as Karate Instructors, at ₹9,000–25,000 a month;
//   "complete 3rd Dan and achieve 4th Dan or above for specialist instructor,
//    or other, keep more senior"
//       → a Specialist Karate Instructor, and every more senior teaching post,
//         needs 4th Dan or above.
// A teaching post's own grade can only raise these floors, never lower them.

/** Karate grades in order: 10th Kyu (lowest) to 1st Kyu, then 1st Dan to 10th Dan. */
export const KARATE_GRADES: Array<{ key: string; label: string; rank: number }> = [
  ...Array.from({ length: 10 }, (_, i) => {
    const n = 10 - i;
    return { key: `kyu${n}`, label: `${ordinal(n)} Kyu`, rank: i + 1 };
  }),
  ...Array.from({ length: 10 }, (_, i) => ({ key: `dan${i + 1}`, label: `${ordinal(i + 1)} Dan`, rank: 11 + i })),
];

function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${tail}`;
}

/** "1st Dan", "dan1", "Shodan", "1 dan", "2nd kyu" → the grade, or null. */
export function parseGrade(text: unknown): { key: string; label: string; rank: number } | null {
  const t = String(text ?? '').toLowerCase().trim();
  if (!t) return null;
  const direct = KARATE_GRADES.find((g) => g.key === t.replace(/\s+/g, '') || g.label.toLowerCase() === t);
  if (direct) return direct;
  if (/^shodan\b/.test(t)) return KARATE_GRADES.find((g) => g.key === 'dan1')!;
  const m = /(\d{1,2})\s*(?:st|nd|rd|th)?\s*(kyu|dan)/.exec(t) ?? /(kyu|dan)\s*(\d{1,2})/.exec(t);
  if (!m) return null;
  const [n, kind] = /\d/.test(m[1]) ? [Number(m[1]), m[2]] : [Number(m[2]), m[1]];
  return KARATE_GRADES.find((g) => g.key === `${kind}${n}`) ?? null;
}

/** The lowest grade that may teach karate for the federation at all. */
export const INSTRUCTOR_MIN_GRADE = '2nd Dan';
/** Specialist instructors and every more senior teaching post. */
export const SENIOR_INSTRUCTOR_MIN_GRADE = '4th Dan';
/** Pay for 2nd and 3rd Dan Karate Instructors, in paise a month (owner, 28 November 2026). */
export const INSTRUCTOR_PAY_MINOR = { min: 900_000, max: 2_500_000, currency: 'INR', period: 'month' } as const;

/**
 * A post whose work is teaching, training, coaching or examining karate. An
 * internship never is, whatever its title names: "Instructor Training
 * Coordination Intern" organises training and teaches nobody.
 */
const TEACHING_TITLE = /\b(instructors?|trainers?|coach(es)?|technical director|examiners?|sensei)\b/i;
const INTERN_TITLE = /\b(interns?|internship)\b/i;
export function isTeachingPost(title: unknown, level?: string | null): boolean {
  const t = String(title ?? '');
  if (level === 'internship' || INTERN_TITLE.test(t)) return false;
  return TEACHING_TITLE.test(t);
}

/**
 * The grade a teaching post takes at least: its own required grade, but never
 * below 2nd Dan. Null for a post that is not a teaching post.
 */
export function teachingMinimum(title: unknown, requiredGrade: unknown, level?: string | null): { key: string; label: string; rank: number } | null {
  if (!isTeachingPost(title, level)) return null;
  const floor = parseGrade(INSTRUCTOR_MIN_GRADE)!;
  const own = parseGrade(requiredGrade);
  return own && own.rank > floor.rank ? own : floor;
}
