// Karate India Network's fees: affiliation and programmes.
//
// WHERE A FIGURE COMES FROM. The fee register (src/db/public-fees.ts), read
// live, so a change the office makes there reaches karate.net.in too. The
// office supplied that catalogue for "MMAKF, Karate Academy Bharat and
// Karate.net.in" (src/data/fee-master-2026.ts), so one approved figure serves
// both sites. This file holds fee CODES and never an amount.
//
//   Affiliation  the owner, 3 December 2026: "i approve all fees of
//                affiliation". One code per category.
//   Programmes   the owner, 6 December 2026, of karate.net.in/course: "it
//                doesn't have fees ... make the visibility highest". Each
//                programme names the approved fees it is taught under.
//
// WHEN THERE IS NO FIGURE the page says which of two things is true: the fee is
// quoted for the organisation (schools, companies, institutions), or it is
// given on request, in the office's reply to the enquiry. Nothing here is
// guessed from a neighbouring programme.
//
// PAYING HERE (owner, 25 December 2026: "why can't they directly pay ... the
// MMAKF Razorpay will work here as well"). A fee MMAKF's own /fees takes
// payment for is paid on karate.net.in too, through the same checkout
// (POST /api/pay/fee, src/components/kin/KinPay.astro): kinPayable() says
// which. A course sold through its course page, an event or seminar entry,
// and anything not payable today keep the enquiry.
import { findFee, publicFeeList, rupees, ADMISSION_CODE, type PublicFee, type PublicFeeList } from '@/db/public-fees';
import { isOfferedTier } from '@/lib/course-tiers';
import { isExtraClassFee } from '@/lib/extra-classes';
import { PREMIUM_FEE_PREFIX } from '@/db/womens-premium';
import { KIN_PROGRAMMES, type KinProgramme } from '@/data/kin/programmes';
import { isConfigured, db } from '@/db';
import { schemaPrice } from '@/lib/seo';

export const KIN_AFFILIATION_FEE_CODES: Record<string, string | null> = {
  individual: null,
  athlete: null,
  instructor: 'membership.instructor.annual',
  coach: 'membership.coach-affiliation.annual',
  academy: 'affiliation.academy.annual',
  club: 'affiliation.club-dojo.annual',
  dojo: 'affiliation.club-dojo.annual',
  district: 'affiliation.district-association.annual',
  state: 'affiliation.state-association.annual',
  school: 'affiliation.school.annual',
  college: 'affiliation.college-university.annual',
  university: 'affiliation.college-university.annual',
  institutional: 'affiliation.institutional.annual',
  corporate: 'affiliation.corporate.annual',
};

type PricedFee = PublicFee & { amountPaise: number };

/** The fee behind a code when the register holds an approved figure for it, else null. */
function approved(list: PublicFeeList | null, code: string | null | undefined): PricedFee | null {
  if (!code || !list) return null;
  const f = findFee(list, code);
  return f && f.amountPaise != null && (f.state === 'payable' || f.state === 'scheduled') ? (f as PricedFee) : null;
}

/** The approved annual fee for a KIN affiliation category, or null while it is being set. */
export function kinAffiliationFee(list: PublicFeeList | null, key: string): number | null {
  return approved(list, KIN_AFFILIATION_FEE_CODES[key])?.amountPaise ?? null;
}

// ─── Paying on karate.net.in ────────────────────────────────────────────────

/** A fee that can be paid on this site now, as its Pay button describes it. */
export interface KinPayable {
  code: string;
  label: string;
  /** The register's figure, shown in the window. The server prices the order itself: no amount is ever sent. */
  paise: number;
  price: string;
  monthly: boolean;
  /** A training or course fee: a new student's first one carries the one-time admission. */
  admits: boolean;
  /** A course paid before it opens: the office confirms the batch and start. */
  prepay: boolean;
  /** What happens once it is paid, as the window says it. */
  after: string;
}

/** What the office does once a fee is paid, by what the fee is for. */
function afterPaying(f: PublicFee): string {
  if (f.kind === 'training' || f.kind === 'course') return 'After payment the office confirms your batch and start date.';
  if (f.kind === 'grading') return 'After payment the office confirms the date of your examination.';
  return 'After payment the office confirms the details with you.';
}

/**
 * The fee behind a code when it can be paid on karate.net.in today: approved,
 * in force, and paid on its own, exactly as MMAKF's /fees takes it (checkout
 * applies the same rules again: src/db/public-fees.ts checkFeeForPayment).
 * Null for a course sold through its course page, an event or seminar entry, a
 * tier no longer sold to new students, the premium batch that needs a
 * confirmed place, an extra class, or a fee not yet in force.
 */
export function kinPayable(list: PublicFeeList | null, code: string): KinPayable | null {
  if (!list) return null;
  const f = findFee(list, code);
  if (!f || f.state !== 'payable' || f.amountPaise == null || f.action?.kind !== 'pay') return null;
  if (code.startsWith('admission.') || isExtraClassFee(code) || !isOfferedTier(code) || code.startsWith(PREMIUM_FEE_PREFIX)) return null;
  const unit = unitOf(f as PricedFee);
  return {
    code, label: KIN_FEE_LABELS[code] ?? f.label, paise: f.amountPaise, price: `${rupees(f.amountPaise)}${UNIT_TEXT[unit]}`,
    monthly: f.perMonth, admits: f.kind === 'training' || f.kind === 'course', prepay: f.action.prepay, after: afterPaying(f),
  };
}

/** The attributes a Pay link carries for the payment window. Display only: checkout prices the order from the register. */
export function kinPayData(p: KinPayable): Record<string, string> {
  return {
    'data-kin-pay': '', 'data-code': p.code, 'data-label': p.label, 'data-paise': String(p.paise), 'data-price': p.price,
    'data-monthly': p.monthly ? '1' : '0', 'data-admits': p.admits ? '1' : '0', 'data-prepay': p.prepay ? '1' : '0', 'data-after': p.after,
  };
}

// ─── Programmes ─────────────────────────────────────────────────────────────

/** What each fee buys, in KIN's own words (never another institution's label). */
export const KIN_FEE_LABELS: Record<string, string> = {
  'training.online.standard.month': 'Online group class',
  'training.online.premium.month': 'Online premium class, a smaller group',
  'training.online.one-to-one.month': 'Online one-to-one',
  'training.onsite.standard.student-month': 'In-person group class, at a school, club or venue',
  'training.onsite.one-to-one.month': 'In-person one-to-one',
  'course.shotokan.01-taste-the-discipline': 'White to Yellow Belt course',
  'course.shotokan.02-the-black-belt': 'White Belt to Shodan (1st Dan) course, student kit included',
  'course.shotokan.03a-shodan-to-nidan': 'Shodan to Nidan (2nd Dan) course',
  'course.shotokan.03b-nidan-to-sandan': 'Nidan to Sandan (3rd Dan) course',
  'course.shotokan.advanced-black-belt': 'Shodan to Sandan (1st to 3rd Dan), the complete course',
  'programme.childrens-karate.month': "Children's class",
  'programme.advanced-karate.month': 'Advanced training',
  'programme.competitive-athlete.month': 'Competitive athlete training',
  'programme.advanced-self-defence': 'Self-defence course',
  'womens-self-defence.onsite.batch.month': "Women's self-defence, group",
  'womens-self-defence.onsite.one-to-one.month': "Women's self-defence, one-to-one",
  'wkf.online.batch.month': 'Performance pathway, online group',
  'wkf.online.premium.month': 'Performance pathway, online premium group',
  'wkf.onsite.batch.student-month': 'Performance pathway, in-person group',
  'programme.instructor-development': 'Instructor development',
  'seminar.coaching': 'Coaching seminar',
  'seminar.technical': 'Technical seminar',
  'seminar.referee': 'Referee seminar',
  'executive.online.month': 'Online, in a small cohort',
  'executive.private': 'Private, one-to-one',
  'grading.kyu.yellow': 'Yellow belt examination',
  'grading.kyu.orange': 'Orange belt examination',
  'grading.kyu.green': 'Green belt examination',
  'grading.kyu.blue-6': 'Blue belt examination (6th Kyu)',
  'grading.kyu.blue-5': 'Blue belt examination (5th Kyu)',
  'grading.kyu.brown-4': 'Brown belt examination (4th Kyu)',
  'grading.kyu.brown-3': 'Brown belt examination (3rd Kyu)',
  'grading.kyu.brown-2': 'Brown belt examination (2nd Kyu)',
  'grading.kyu.brown-1': 'Brown belt examination (1st Kyu)',
  'grading.dan.shodan': 'Shodan (1st Dan) examination',
  'grading.dan.nidan': 'Nidan (2nd Dan) examination',
  'grading.dan.sandan': 'Sandan (3rd Dan) examination',
  'grading.dan.yondan': 'Yondan (4th Dan) examination',
  'grading.dan.godan': 'Godan (5th Dan) examination',
  'grading.re-examination': 'Re-examination',
};

interface ProgrammeFees { codes: string[]; note?: string }

const REGULAR = ['training.online.standard.month', 'training.onsite.standard.student-month'];
const PATHWAY = ['wkf.online.batch.month', 'wkf.online.premium.month', 'wkf.onsite.batch.student-month'];
const IN_REGULAR = 'Taught within regular training: there is no separate fee for it.';
const IN_PATHWAY = 'Part of the performance pathway: one monthly fee covers technique, tactics, conditioning, competition preparation and assessment.';

/** The approved fees each programme is taught under, by "category/slug". */
export const KIN_PROGRAMME_FEES: Record<string, ProgrammeFees> = {
  'individual/karate-foundation': { codes: REGULAR },
  'individual/beginner-karate': { codes: [...REGULAR, 'course.shotokan.01-taste-the-discipline'] },
  'individual/intermediate-karate': { codes: ['training.online.standard.month', 'training.online.premium.month', 'training.onsite.standard.student-month'] },
  'individual/advanced-karate': { codes: ['programme.advanced-karate.month'] },
  'individual/children-and-youth-karate': { codes: ['programme.childrens-karate.month'] },
  'individual/adult-karate': { codes: ['training.online.standard.month', 'training.online.premium.month', 'training.onsite.standard.student-month'] },
  'individual/traditional-karate': { codes: REGULAR },
  'individual/belt-progression': {
    codes: ['course.shotokan.01-taste-the-discipline', 'course.shotokan.02-the-black-belt', 'course.shotokan.03a-shodan-to-nidan', 'course.shotokan.03b-nidan-to-sandan', 'course.shotokan.advanced-black-belt'],
    note: 'One fee for each course. Each grade\'s examination has its own fee, on the Fees page.',
  },
  'individual/kata-development': { codes: REGULAR, note: IN_REGULAR },
  'individual/kumite-development': { codes: REGULAR, note: IN_REGULAR },
  'individual/personal-self-defence': { codes: ['programme.advanced-self-defence', 'womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.one-to-one.month'] },
  'individual/personal-karate-coaching': { codes: ['training.online.one-to-one.month', 'training.onsite.one-to-one.month'] },
  'performance/competitive-athlete-development': { codes: ['programme.competitive-athlete.month'] },
  'performance/elite-kata-development': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/elite-kumite-development': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/competition-preparation': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/strength-and-conditioning': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/speed-and-reaction-development': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/tactical-development': { codes: PATHWAY, note: IN_PATHWAY },
  'performance/athlete-performance-assessment': { codes: PATHWAY, note: IN_PATHWAY },
  'professional/karate-instructor-development': { codes: ['programme.instructor-development'] },
  'professional/professional-coaching': { codes: ['seminar.coaching'], note: 'The fee is for one seminar.' },
  'professional/referee-development': { codes: ['seminar.referee'], note: 'The fee is for one seminar.' },
  'professional/continuing-professional-development': { codes: ['seminar.coaching', 'seminar.technical', 'seminar.referee'], note: 'Each fee is for one seminar.' },
  'corporate/executive-karate': { codes: ['executive.online.month', 'executive.private'], note: 'For each participant.' },
};

/** Families arranged with an organisation, which receives its own quotation. */
const QUOTED_FAMILIES = new Set(['educational', 'corporate', 'institutional']);

export interface KinFeeOption { code: string; label: string; amountPaise: number; unit: 'month' | 'course' | 'seminar' | 'once'; price: string; pay: KinPayable | null }
export type KinProgrammePrice =
  | { state: 'priced'; options: KinFeeOption[]; from: string; note: string | null; admissionApplies: boolean }
  /** Quoted for the organisation that asks. */
  | { state: 'quoted' }
  /** No approved figure: the office gives the fee in reply to the enquiry. */
  | { state: 'being_set' }
  /** It has a fee, and the register could not be read just now. */
  | { state: 'unavailable' };

const unitOf = (f: PricedFee): KinFeeOption['unit'] =>
  f.perMonth ? 'month' : f.kind === 'course' ? 'course' : f.code.startsWith('seminar.') ? 'seminar' : 'once';
const UNIT_TEXT: Record<KinFeeOption['unit'], string> = { month: ' a month', course: ' for the course', seminar: ' a seminar', once: '' };

/** The one-time admission joins a new student's first training or course payment: checkout's own rule (startFeePayment). */
const takesAdmission = (f: PricedFee) => f.kind === 'training' || f.kind === 'course';

/** What a programme costs, from the register. `list` is null when it could not be read. */
export function kinProgrammePrice(list: PublicFeeList | null, p: Pick<KinProgramme, 'category' | 'slug'>): KinProgrammePrice {
  const entry = KIN_PROGRAMME_FEES[`${p.category}/${p.slug}`];
  if (!entry) return { state: QUOTED_FAMILIES.has(p.category) ? 'quoted' : 'being_set' };
  if (!list) return { state: 'unavailable' };
  const fees = entry.codes.map((code) => approved(list, code)).filter((f): f is PricedFee => !!f);
  if (!fees.length) return { state: 'being_set' };
  const options = fees.map((f): KinFeeOption => {
    const unit = unitOf(f);
    return { code: f.code, label: KIN_FEE_LABELS[f.code], amountPaise: f.amountPaise, unit, price: `${rupees(f.amountPaise)}${UNIT_TEXT[unit]}`, pay: kinPayable(list, f.code) };
  });
  // The headline is a price anyone can take: a women-only class never sets it for everyone.
  const open = options.filter((o) => !o.code.startsWith('womens-'));
  const quoted = open.length ? open : options;
  const lowest = quoted.reduce((a, b) => (b.amountPaise < a.amountPaise ? b : a));
  const oneFigure = quoted.every((o) => o.price === lowest.price);
  return {
    state: 'priced', options, from: oneFigure ? lowest.price : `From ${lowest.price}`,
    note: entry.note ?? null, admissionApplies: fees.some(takesAdmission),
  };
}

/** One line for a list or a card: the price, or what stands in its place. */
export function kinPriceLine(price: KinProgrammePrice): string {
  if (price.state === 'priced') return price.from;
  if (price.state === 'quoted') return 'Quoted for your organisation';
  return price.state === 'being_set' ? 'Fee on request' : 'Ask for the fee';
}

/** The one-time admission a new student pays with the first training or course fee. */
export const kinAdmission = (list: PublicFeeList | null): string | null => {
  const a = approved(list, ADMISSION_CODE);
  return a ? rupees(a.amountPaise) : null;
};

/** Programmes with at least one fee code, in catalogue order. */
export const kinPricedProgrammes = (): KinProgramme[] => KIN_PROGRAMMES.filter((p) => KIN_PROGRAMME_FEES[`${p.category}/${p.slug}`]);

// The register, read at most once a minute by each running server: more than a
// hundred KIN pages show a fee, and a crawler asks for them all at once.
const KEEP_MS = 60_000;
let kept: { at: number; list: PublicFeeList } | null = null;

/** The register for a KIN page, or null when it cannot be read (a page never fails for a fee). */
export async function readKinFees(now: number = Date.now()): Promise<PublicFeeList | null> {
  if (kept && now - kept.at < KEEP_MS) return kept.list;
  if (!isConfigured()) return null;
  try {
    const list = await publicFeeList(db());
    // Without the register the list falls back to the office's documents, whose
    // figures the register may since have replaced: not a price to quote.
    if (!list.registerLoaded) return null;
    kept = { at: now, list };
    return list;
  } catch (err) {
    console.error('[kin/fees] register', err);
    return null;
  }
}

// ─── The Fees page ──────────────────────────────────────────────────────────

/**
 * How karate.net.in/fees groups the fees. Every code a programme uses is here
 * once. A `standalone` group is fees no programme is sold under (the grading
 * examinations): listed, and never a programme's price.
 */
export const KIN_FEE_GROUPS: Array<{ key: string; title: string; intro: string; codes: string[]; standalone?: boolean }> = [
  { key: 'training', title: 'Regular training', intro: 'Classes week by week, charged by the month.',
    codes: ['training.online.standard.month', 'training.onsite.standard.student-month', 'programme.childrens-karate.month', 'training.online.premium.month', 'programme.advanced-karate.month'] },
  { key: 'belts', title: 'Belt courses', intro: 'One fee for the whole course, from white belt to the Dan grades.',
    codes: ['course.shotokan.01-taste-the-discipline', 'course.shotokan.02-the-black-belt', 'course.shotokan.03a-shodan-to-nidan', 'course.shotokan.03b-nidan-to-sandan', 'course.shotokan.advanced-black-belt'] },
  { key: 'grading', title: 'Grading examinations', intro: 'The examination for each new grade has its own fee.', standalone: true,
    codes: ['grading.kyu.yellow', 'grading.kyu.orange', 'grading.kyu.green', 'grading.kyu.blue-6', 'grading.kyu.blue-5', 'grading.kyu.brown-4', 'grading.kyu.brown-3', 'grading.kyu.brown-2', 'grading.kyu.brown-1',
      'grading.dan.shodan', 'grading.dan.nidan', 'grading.dan.sandan', 'grading.dan.yondan', 'grading.dan.godan', 'grading.re-examination'] },
  { key: 'one-to-one', title: 'One-to-one coaching', intro: 'Your own instructor, charged by the month.',
    codes: ['training.online.one-to-one.month', 'training.onsite.one-to-one.month'] },
  { key: 'self-defence', title: 'Self-defence', intro: 'Practical personal safety, for everyone and in classes for women.',
    codes: ['programme.advanced-self-defence', 'womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.one-to-one.month'] },
  { key: 'performance', title: 'Competition and performance', intro: 'For athletes who compete, charged by the month.',
    codes: ['programme.competitive-athlete.month', ...PATHWAY] },
  { key: 'professional', title: 'Instructors, coaches and officials', intro: 'Development and seminars for the people who teach and officiate.',
    codes: ['programme.instructor-development', 'seminar.coaching', 'seminar.technical', 'seminar.referee'] },
  { key: 'executive', title: 'Executive Karate', intro: 'For senior executives, for each participant.',
    codes: ['executive.online.month', 'executive.private'] },
];

export interface KinFeeRow { code: string; label: string; price: string; amountPaise: number; perMonth: boolean; programmes: KinProgramme[]; pay: KinPayable | null }

/** The Fees page's rows: only fees with an approved figure, each with the programmes taught under it. */
export function kinFeeRows(list: PublicFeeList | null): Array<{ key: string; title: string; intro: string; rows: KinFeeRow[] }> {
  return KIN_FEE_GROUPS.map((g) => ({
    key: g.key, title: g.title, intro: g.intro,
    rows: g.codes.flatMap((code): KinFeeRow[] => {
      const f = approved(list, code);
      if (!f) return [];
      const unit = unitOf(f);
      return [{
        code, label: KIN_FEE_LABELS[code], price: `${rupees(f.amountPaise)}${UNIT_TEXT[unit]}`, amountPaise: f.amountPaise, perMonth: unit === 'month',
        programmes: KIN_PROGRAMMES.filter((p) => KIN_PROGRAMME_FEES[`${p.category}/${p.slug}`]?.codes.includes(code)),
        pay: kinPayable(list, code),
      }];
    }),
  })).filter((g) => g.rows.length > 0);
}

/** Schema.org offers for a priced programme or fee row. */
export function kinOffer(o: { label: string; amountPaise: number; perMonth: boolean }, url: string) {
  const price = schemaPrice(o.amountPaise);
  return {
    '@type': 'Offer', name: o.label, category: 'Paid', price, priceCurrency: 'INR', url,
    ...(o.perMonth ? { priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'INR', unitCode: 'MON', unitText: 'per month' } } : {}),
  };
}
