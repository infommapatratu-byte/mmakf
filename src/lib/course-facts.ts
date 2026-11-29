// What a course or training fee is, read from the federation's own records,
// for the places where a visitor decides: the course cards, the fee list and
// the review shown before payment (UI/UX audit, November 2026: "only Course 02
// shows a duration", "Enrol now goes straight to payment").
//
// Nothing here is written for the page. A duration is shown only where a
// record states one:
//   · the fee register's own words ("54 months", "12-week programme",
//     "Yellow Belt training (3 months)");
//   · for a course that spans Dan grades, the federation's published minimum
//     time in grade (content key `beltGrading`: "Minimum 2 years after
//     Shodan"), read through academyFacts().
// A course no record times shows no duration rather than a guess.

import { ADMISSION_CODE, isPerSession, type PublicFee } from '@/db/public-fees';
import { programmesForFee } from '@/data/academy-catalogue';
import { tierOf, FAMILIES, programmeHref } from '@/lib/course-tiers';
import { isExtraClassFee } from '@/lib/extra-classes';

export type BillingKind = 'one-time' | 'monthly' | 'programme' | 'examination' | 'session' | 'annual';

export const BILLING_LABEL: Record<BillingKind, string> = {
  'one-time': 'One-time',
  monthly: 'Monthly',
  programme: 'Programme',
  examination: 'Examination',
  session: 'Per session',
  annual: 'Every year',
};

/** The order a stage's fees are listed in: what is paid first, first. */
export const BILLING_ORDER: BillingKind[] = ['one-time', 'monthly', 'session', 'programme', 'examination', 'annual'];

/** The minimum time in each grade, as academyFacts() reads it. */
export interface LevelYears { slug: string; order: number; minYears: number | null }

/** academyFacts().levels in the shape the durations need. */
export const levelYearsOf = (levels: Array<{ level: { slug: string; order: number }; minYears: number | null }>): LevelYears[] =>
  levels.map((l) => ({ slug: l.level.slug, order: l.level.order, minYears: l.minYears }));

/** The Dan grades a course takes a student between, for its minimum time. */
const DAN_SPAN: Record<string, [from: string, to: string, fromName: string, toName: string]> = {
  'course.shotokan.03a-shodan-to-nidan': ['shodan', 'nidan', 'Shodan', 'Nidan'],
  'course.shotokan.03b-nidan-to-sandan': ['nidan', 'sandan', 'Nidan', 'Sandan'],
  'course.shotokan.advanced-black-belt': ['shodan', 'sandan', 'Shodan', 'Sandan'],
};

export function billingKind(f: Pick<PublicFee, 'code' | 'kind' | 'perMonth'>): BillingKind {
  if (f.code === ADMISSION_CODE || f.code.startsWith('admission.')) return 'one-time';
  if (isPerSession(f.code) || isExtraClassFee(f.code)) return 'session';
  if (f.perMonth) return 'monthly';
  if (f.kind === 'grading') return 'examination';
  if (/\.annual$/.test(f.code)) return 'annual';
  return 'programme';
}

/** How and when the fee is paid, in the terms checkout applies. */
export function paymentTerms(f: PublicFee): string {
  switch (billingKind(f)) {
    case 'one-time': return 'Once, with the first training or course payment';
    case 'session': return isExtraClassFee(f.code) ? 'Per extra class or hour, by students enrolled on the course' : 'By the session';
    case 'monthly': return 'Monthly: pay 1 to 12 months at a time';
    case 'examination': return 'Once, for the examination';
    case 'annual': return 'Every year';
    default:
      return f.action.kind === 'pay' && f.action.prepay
        ? 'One payment at enrolment; the office confirms your batch and start date'
        : 'One payment at enrolment';
  }
}

/** A length the fee register states for the course itself ("54 months"). */
export function statedDuration(f: Pick<PublicFee, 'label' | 'note' | 'perMonth' | 'code'>): string | null {
  if (f.perMonth || isPerSession(f.code) || isExtraClassFee(f.code)) return null;
  const m = /\b(\d{1,3})\s*-?\s*(month|week)s?\b/i.exec(`${f.label} ${f.note ?? ''}`);
  if (!m) return null;
  const n = Number(m[1]);
  return `${n} ${m[2].toLowerCase()}${n === 1 ? '' : 's'}`;
}

/** The published minimum time between two grades, in months, or null when any step is unpublished. */
export function minimumMonths(fromSlug: string, toSlug: string, levels: LevelYears[]): number | null {
  const from = levels.find((l) => l.slug === fromSlug)?.order;
  const to = levels.find((l) => l.slug === toSlug)?.order;
  if (from == null || to == null || to <= from) return null;
  let years = 0;
  for (const l of levels) {
    if (l.order <= from || l.order > to) continue;
    if (l.minYears == null) return null;
    years += l.minYears;
  }
  return years * 12;
}

export interface Duration {
  /** "54 months", "At least 24 months". */
  text: string;
  /** Where the figure comes from, when it is not the register's own words. */
  source: string | null;
}

export function courseDuration(f: PublicFee, levels: LevelYears[] = []): Duration | null {
  const stated = statedDuration(f);
  if (stated) return { text: stated, source: null };
  const span = DAN_SPAN[f.code];
  if (span) {
    const months = minimumMonths(span[0], span[1], levels);
    if (months != null && months > 0) {
      return { text: `At least ${months} months`, source: `the federation's minimum time from ${span[2]} to ${span[3]}` };
    }
  }
  return null;
}

/** What the fee buys: a tier's inclusions, or the catalogue's outcomes and focus. */
export function inclusions(f: Pick<PublicFee, 'code'>, max = 4): string[] {
  const t = tierOf(f.code);
  const fam = t ? FAMILIES[t.family] : null;
  if (t && fam) return (fam.includes[t.mode]?.[t.tier] ?? []).slice(0, max);
  const { programmes, stages } = programmesForFee(f.code);
  return [...new Set([...programmes.flatMap((p) => p.outcomes), ...(stages[0]?.focus ?? [])])].slice(0, max);
}

export interface CourseFacts {
  code: string;
  label: string;
  /** The register's note, or the course's summary. */
  about: string | null;
  who: string | null;
  how: string | null;
  duration: Duration | null;
  payment: string;
  billing: BillingKind;
  includes: string[];
  /** The course's own page. */
  href: string;
}

export function courseFacts(f: PublicFee, levels: LevelYears[] = []): CourseFacts {
  const t = tierOf(f.code);
  const fam = t ? FAMILIES[t.family] : null;
  const pr = programmesForFee(f.code).programmes[0] ?? null;
  const how = pr?.mode ?? (/\.online\./.test(f.code) ? 'Online' : /\.onsite\./.test(f.code) ? 'In person, at the dojo or on-site' : null);
  return {
    code: f.code,
    label: f.label,
    about: f.note ?? fam?.summary ?? null,
    who: pr?.levels ?? fam?.forWhom ?? null,
    how,
    duration: courseDuration(f, levels),
    payment: paymentTerms(f),
    billing: billingKind(f),
    includes: inclusions(f),
    href: programmeHref(f.code),
  };
}

/** The same facts as plain strings, for the review dialog's data attribute. */
export function reviewData(f: PublicFee, levels: LevelYears[] = []): string {
  const c = courseFacts(f, levels);
  return JSON.stringify({
    about: c.about,
    who: c.who,
    how: c.how,
    duration: c.duration ? `${c.duration.text}${c.duration.source ? ` (${c.duration.source})` : ''}` : null,
    payment: c.payment,
    includes: c.includes,
    href: f.kind === 'training' || f.kind === 'course' ? c.href : null,
  });
}
