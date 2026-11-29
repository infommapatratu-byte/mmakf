// Courses with tiers: one course, several ways to take it.
//
// The owner, 10 November 2026: "Batch, Premium and One-to-one should be inside
// the WKF course, or any course" and "on-site will have only batch and
// one-to-one; online will have all three". So a fee whose code reads
// <course>.<online|onsite>.<standard|batch|premium|one-to-one>… is not a course
// of its own: it is one tier of its course, shown on that course's page.
//
// What each tier includes is written from the federation's own records (the
// fee master of 6 November and the catalogue of 8 November, src/data/fee-*.ts):
// the 25-student premium cap, the 50-student on-site rule, and the WKF
// one-to-one being quoted case by case. Prices are never written here; they
// come from the fee register, and a tier with no approved fee says "fee on
// request" rather than borrowing another fee's figure.

import type { PublicFee } from '@/db/public-fees';
import { isExtraClassFee, extraParentOf, extraPlanFor, type ExtraClassPlan } from '@/lib/extra-classes';

export type DeliveryMode = 'online' | 'onsite';
export type Tier = 'batch' | 'premium' | 'one-to-one';

export interface TierRef { family: string; mode: DeliveryMode; tier: Tier }

/** The course, mode and tier a fee code stands for, or null when it is not a tier. */
export function tierOf(code: string): TierRef | null {
  const m = /^([a-z0-9-]+)\.(online|onsite)\.(standard|batch|premium|one-to-one)(?:\.|$)/.exec(String(code ?? ''));
  if (!m) return null;
  const tier: Tier = m[3] === 'standard' || m[3] === 'batch' ? 'batch' : (m[3] as Tier);
  return { family: m[1], mode: m[2] as DeliveryMode, tier };
}

/** The owner's rule: online offers all three; in person, batch and one-to-one. */
export const OFFERED: Record<DeliveryMode, Tier[]> = {
  online: ['batch', 'premium', 'one-to-one'],
  onsite: ['batch', 'one-to-one'],
};

/** The tiers a course offers in a mode: the general rule, unless the course has its own (owner's later decision). */
export function offeredFor(familyKey: string, mode: DeliveryMode): Tier[] {
  return FAMILIES[familyKey]?.tiers?.[mode] ?? OFFERED[mode];
}

/** False for a tier the federation no longer sells to new students (an on-site premium batch). */
export function isOfferedTier(code: string): boolean {
  const t = tierOf(code);
  if (!t || !FAMILIES[t.family]) return true;
  return offeredFor(t.family, t.mode).includes(t.tier);
}

export const MODE_LABEL: Record<DeliveryMode, string> = { online: 'Online', onsite: 'In person' };
export const MODE_NOTE: Record<DeliveryMode, string> = {
  online: 'Classes from home, on a phone or laptop.',
  onsite: 'An MMAKF instructor teaches you in person.',
};
export const TIER_LABEL: Record<Tier, string> = { batch: 'Batch', premium: 'Premium batch', 'one-to-one': 'One-to-one' };
/** A tier's name on one course, where the course names its options itself. */
export const tierLabel = (family: CourseFamily, tier: Tier) => family.labels?.[tier] ?? TIER_LABEL[tier];

export interface CourseFamily {
  /** The fee-code prefix. */
  key: string;
  /** The course's own address: /courses/programmes/<slug>. */
  slug: string;
  title: string;
  /** What the course is, in the federation's words. */
  summary: string;
  /** Who it suits. */
  forWhom: string;
  /** What the course covers, whichever tier is chosen. */
  covers: string[];
  /** What each tier adds, per mode. */
  includes: Record<DeliveryMode, Partial<Record<Tier, string[]>>>;
  /** A tier sold without a register fee: how it is priced instead. */
  quoted?: Partial<Record<Tier, string>>;
  /** How it is billed, when not month by month only. */
  billing?: string;
  /** This course's own tiers per mode, where the owner set them apart from the general rule. */
  tiers?: Partial<Record<DeliveryMode, Tier[]>>;
  /** This course's own names for its tiers. */
  labels?: Partial<Record<Tier, string>>;
  /** A tier taken only after an enquiry and a batch the office approves: never paid directly from the page. */
  enquiryOnly?: Partial<Record<Tier, { href: string; label: string; note: string }>>;
}

// The minimum group size for an in-person batch is the federation's own
// planning rule (src/data/fee-master-2026.ts); the public is told where the
// batch is taught, not the threshold.
const ON_SITE_RULE = 'At your school, club or venue, arranged with the federation office';

export const FAMILIES: Record<string, CourseFamily> = {
  training: {
    key: 'training',
    slug: 'karate-training',
    title: 'Karate Training',
    summary: 'Long-term Shotokan karate, month by month: the federation\'s syllabus from your first class upward, with gradings when your instructor puts you forward.',
    forWhom: 'Beginners to black belts',
    covers: ['Kihon: stances, blocks, strikes and kicks', 'Kata of the Shotokan syllabus for your grade', 'Kumite: from step sparring to free sparring', 'Preparation for each belt grading'],
    includes: {
      online: {
        batch: ['Group classes online with an MMAKF instructor', 'The syllabus for your grade, followed with your batch'],
        premium: ['A smaller online batch: at most 25 students', 'More of the instructor\'s attention than a standard batch'],
        'one-to-one': ['Private online classes with one instructor', 'Times agreed with you; the programme fitted to your goals'],
      },
      onsite: {
        batch: ['An MMAKF instructor trains your group in person', ON_SITE_RULE],
        'one-to-one': ['Private classes in person with one instructor', 'At a place and times agreed with you'],
      },
    },
  },
  wkf: {
    key: 'wkf',
    slug: 'wkf-performance',
    title: 'WKF Performance',
    summary: 'One integrated long-term programme for competition karate: kihon, WKF kata, WKF kumite, the rules and strategy of competition, conditioning, competition preparation and assessment.',
    forWhom: 'Intermediate grades and competitive athletes',
    covers: ['WKF kata: performance to the competition rules', 'WKF kumite: distance, timing and scoring techniques', 'Rules and strategy of competition', 'Conditioning and competition preparation', 'Regular assessment of your performance'],
    includes: {
      online: {
        batch: ['The full WKF programme in an online group', 'For intermediate grades and above'],
        premium: ['Closer coaching for competitive athletes', 'For athletes already competing'],
        'one-to-one': ['Private WKF coaching with one coach', 'Built around your events and your weak points'],
      },
      onsite: {
        batch: ['The full WKF programme, taught in person', ON_SITE_RULE],
        'one-to-one': ['Private WKF coaching in person', 'At a place and times agreed with you'],
      },
    },
    quoted: { 'one-to-one': 'Private WKF coaching is priced individually by the federation office.' },
  },
  // The owner, 14 November 2026: a month of twelve self-defence sessions and
  // four full karate training sessions on Sundays (four hours, with a break),
  // or by the session; in a batch, or one-to-one on-site. The figures are in
  // the fee register (src/data/fee-additions-2026-11-08.ts), not here.
  'womens-self-defence': {
    key: 'womens-self-defence',
    slug: 'womens-self-defence',
    title: "Women's Self-Defence",
    summary: 'Practical self-defence for women, in women-only batches or one-to-one. Each month brings twelve self-defence sessions and four full karate training sessions on Sundays, four hours each with a break, on karate culture, curriculum and lifestyle.',
    forWhom: 'Women, 14+',
    covers: [
      'Twelve self-defence sessions a month',
      'Four full karate training sessions a month, on Sundays: four hours each, with a break',
      'Karate culture, curriculum and lifestyle',
      'Confidence and practical defence',
    ],
    includes: {
      online: {},
      onsite: {
        batch: ['A women-only batch, at an MMAKF dojo or at your school, college or workplace', 'Each month: 12 self-defence sessions and 4 Sunday karate sessions', 'Or come by the session'],
        // Owner, 28 November 2026: the Premium Small-Batch option, as the owner described it.
        premium: [
          'At most 6 participants in a batch',
          'Women-only, with a female instructor',
          'Greater individual attention and personalised technique correction',
          'Practical self-defence drills: escape and release techniques, scenario-based defensive training',
          'Individual progress monitoring',
          'The federation’s 12-week Women’s Self-Defence curriculum',
        ],
        'one-to-one': ['Private sessions with one instructor, at a place and times agreed with you', 'The same month of 12 self-defence sessions and 4 Sunday karate sessions', 'Or book by the session'],
      },
    },
    billing: 'Monthly (pay one to twelve months at a time), or by the session',
    // Owner, 28 November 2026: in person this course offers three options.
    tiers: { onsite: ['batch', 'premium', 'one-to-one'] },
    labels: { batch: 'Standard batch', premium: 'Premium small batch', 'one-to-one': 'Personal training (one-to-one)' },
    enquiryOnly: {
      premium: {
        href: '/courses/programmes/womens-self-defence/premium',
        label: 'Enquire',
        note: 'A new option. Batches are formed where women ask for them: the federation office confirms a female instructor, a venue and a schedule, approves the batch, and then confirms your place.',
      },
    },
  },
};

export const familyBySlug = (slug: string): CourseFamily | null =>
  Object.values(FAMILIES).find((f) => f.slug === slug) ?? null;

export interface TierOption {
  mode: DeliveryMode;
  tier: Tier;
  anchor: string;
  /** The register fee, or null when the tier is quoted. */
  fee: PublicFee | null;
  /** Other ways to pay for the same tier: by the session beside the month. */
  more: PublicFee[];
  includes: string[];
  quoteNote: string | null;
  /** Set when this tier is taken by enquiry only (see CourseFamily.enquiryOnly). */
  enquiry: { href: string; label: string; note: string } | null;
  /** An extra class (or hour) beyond the month, in the month's ratio (src/lib/extra-classes.ts). */
  extra: { fee: PublicFee; plan: ExtraClassPlan } | null;
}

/** A month fee's extra class, from the same fee list, or null. */
export function extraOffer(month: PublicFee | null, fees: PublicFee[]): { fee: PublicFee; plan: ExtraClassPlan } | null {
  const plan = month ? extraPlanFor(month.code) : null;
  const fee = plan ? fees.find((f) => f.code === plan.extra) ?? null : null;
  return plan && fee ? { fee, plan } : null;
}

export interface FamilyOffer {
  family: CourseFamily;
  modes: Array<{ mode: DeliveryMode; options: TierOption[] }>;
  /** The register fees this course is sold under, for the "from" price and schema.org offers. */
  fees: PublicFee[];
}

export const tierAnchor = (mode: DeliveryMode, tier: Tier) => `${mode === 'onsite' ? 'in-person' : 'online'}-${tier}`;

/** One course with every tier it is offered in, priced from the register. */
export function familyOffer(family: CourseFamily, fees: PublicFee[]): FamilyOffer {
  // An extra class is shown on its month's option, not as a tier of its own.
  const mine = fees.filter((f) => tierOf(f.code)?.family === family.key && isOfferedTier(f.code) && !isExtraClassFee(f.code));
  const modes = (['online', 'onsite'] as DeliveryMode[]).map((mode) => ({
    mode,
    options: offeredFor(family.key, mode).map((tier): TierOption | null => {
      // The month first, then the session, when a tier is sold both ways.
      const all = mine.filter((f) => { const t = tierOf(f.code)!; return t.mode === mode && t.tier === tier; })
        .sort((a, b) => Number(/\.session$/.test(a.code)) - Number(/\.session$/.test(b.code)));
      const fee = all[0] ?? null;
      // An enquiry-only tier exists only where the course describes it for this mode.
      const enquiry = family.includes[mode]?.[tier] ? family.enquiryOnly?.[tier] ?? null : null;
      const quoteNote = fee ? null : family.quoted?.[tier] ?? null;
      if (!fee && !quoteNote && !enquiry) return null;
      return { mode, tier, anchor: tierAnchor(mode, tier), fee, more: all.slice(1), includes: family.includes[mode]?.[tier] ?? [], quoteNote, enquiry, extra: extraOffer(fee, fees) };
    }).filter((o): o is TierOption => !!o),
  })).filter((m) => m.options.length > 0);
  return { family, modes, fees: mine };
}

/** The lowest approved monthly price across the course's tiers, for "from …". */
export function fromPrice(offer: FamilyOffer): number | null {
  // A month is compared with a month: a per-session fee is not a "from" price.
  const monthly = offer.fees.filter((f) => !/\.session$/.test(f.code));
  const prices = monthly.map((f) => f.amountPaise).filter((n): n is number => n != null);
  return prices.length ? Math.min(...prices) : null;
}

/**
 * A course listing with tiers folded into their course: each tiered course
 * appears once, where its first tier stood, and every other fee as before.
 */
export type ListingItem = { kind: 'fee'; fee: PublicFee } | { kind: 'family'; offer: FamilyOffer };

export function foldTiers(groupFees: PublicFee[], allFees: PublicFee[]): ListingItem[] {
  const out: ListingItem[] = [];
  const seen = new Set<string>();
  for (const f of groupFees) {
    const t = tierOf(f.code);
    const fam = t ? FAMILIES[t.family] : null;
    if (t && fam) {
      if (seen.has(fam.key)) continue;
      seen.add(fam.key);
      const offer = familyOffer(fam, allFees);
      if (offer.modes.length) out.push({ kind: 'family', offer });
      continue;
    }
    out.push({ kind: 'fee', fee: f });
  }
  return out;
}

/** Where a fee's course is described: its course's page (at the tier) for a tier, its own page otherwise. */
export function programmeHref(code: string): string {
  // An extra class is described, and paid, on its course's page.
  const parent = extraParentOf(code);
  if (parent) {
    const href = programmeHref(parent);
    return href.includes('#') ? href : `${href}#extra-classes`;
  }
  const t = tierOf(code);
  const fam = t ? FAMILIES[t.family] : null;
  if (t && fam) return `/courses/programmes/${fam.slug}${isOfferedTier(code) ? `#${tierAnchor(t.mode, t.tier)}` : ''}`;
  return `/courses/programmes/${code}`;
}

/** The pages the course list publishes: one per tiered course, one per other fee. */
export function programmePaths(codes: string[]): string[] {
  return [...new Set(codes.map((c) => programmeHref(c).replace(/#.*$/, '')))];
}
