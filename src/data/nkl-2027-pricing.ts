// The NKL 2027 registration price list.
//
// From the owner's brief of 23 November 2026, "NKL 2027 — Universal
// registration fees & deadline-based pricing":
//
//   "The minimum individual participation/application fee is USD $50 for EVERY
//    participant, including domestic Indian participants. There must be no
//    separate cheaper domestic entry tier." … "Early Bird: $50" … "Late
//    Registration: Pricing increases progressively, reaching up to $100" …
//    "Final Registration Deadline: 1 February 2027." … "Late registration/
//    extended consideration deadline: 20 February 2027, subject to availability
//    and administrator approval." … "Do not leave pricing as a proposal or
//    placeholder."
//
// So the athlete and team entry fees below are IN FORCE on the owner's
// instruction: an individual category entry is US$50 → 65 → 80 → 100, and a
// team pays the same per athlete. The team (delegation) registration fees are
// in force too, on the owner's later message the same day ("put team reg fees
// also"). Everything else the brief asked to be generated — accreditation,
// officials' and service fees — is loaded PROPOSED: it is in the admin fee
// matrix with its projected revenue, and nobody is charged it until the
// federation approves it at /admin/nkl-fees. Every amount and date is editable
// there.
//
// Amounts are set in US dollars (the brief's base currency) and charged in
// rupees at the edition's conversion rate, which the office sets and can
// change. The default is the FBIL USD/INR reference rate of 12 November 2026.

import type { PricingPlan, PlanFee, PricePeriod } from '@/db/registration-pricing';

export const NKL_2027_AUTHORITY = "Owner's instruction of 23 November 2026 (NKL 2027 universal registration fees)";
/** The owner's later message the same day: "put team reg fees also". */
export const NKL_2027_TEAM_REG_AUTHORITY = "Owner's instruction of 23 November 2026 (team registration fees in force)";

export const NKL_2027_PERIODS: PricePeriod[] = [
  { key: 'early', label: 'Early bird', endsOn: '2026-12-15' },
  { key: 'standard', label: 'Standard registration', endsOn: '2027-01-10' },
  { key: 'final', label: 'Final registration', endsOn: '2027-02-01' },
  { key: 'late', label: 'Late registration', endsOn: '2027-02-20', late: true },
];

export const NKL_2027_RATE = {
  // ₹93.765 per US$, held as rupees × 10,000 so no float touches money.
  rupeesPerUsd4: 937650,
  source: 'FBIL USD/INR reference rate of 12 November 2026',
  asOf: '2026-11-12',
  roundToRupees: 10,
};

const ATHLETE = [5000, 6500, 8000, 10000];
const times = (n: number) => ATHLETE.map((c) => c * n);

const REFUND_ENTRY = 'Under the NKL participation policy an entry fee is not refundable, except where the federation cancels the event or the category, a payment is duplicated or fails in the payment system, or the federation made an administrative error. Withdrawing is not, by itself, a ground for a refund.';
const REFUND_FLAT = 'Refunded if the federation refuses the application or cancels the event, or a payment is duplicated; otherwise not refundable once the accreditation or service is issued.';
const TAXES = 'Inclusive of any tax the federation must charge; the receipt shows it. Payment-gateway charges are not added.';
const DISCOUNTS = 'Only through a discount code or scholarship the federation has approved (Admin → Offers); applied at checkout and shown on the receipt.';

type Draft = Omit<PlanFee, 'code' | 'projectedQty'> & { suffix: string; qty: number };

const DRAFTS: Draft[] = [
  // ── Athletes and teams: in force on the owner's instruction ──
  {
    suffix: 'individual', label: 'Individual category entry (kata or kumite)', group: 'athletes', basis: 'individual_entry', unit: 'per athlete, per category',
    tiered: true, usdCents: ATHLETE, status: 'approved', collection: 'online', qty: 0,
    covers: 'Entry of one athlete in one individual category: kata, or one kumite weight division.',
    eligibility: 'An MMAKF member who meets the category’s age, gender, weight and grade rules, entered by their academy, state association or themselves. The same fee for Indian and international athletes.',
    includes: 'Athlete accreditation, the draw, every bout or performance in the category, results, ranking points, a certificate of participation, and eligibility for the category’s medals and prize money.',
    extras: 'Each further category is a further entry at the same fee for the period.',
    deadline: 'Pay before the price period ends; normal registration closes 1 February 2027.',
    refund: REFUND_ENTRY, lateFee: 'Late registration (2–20 February 2027) is US$100 per category and needs the federation’s approval.',
    discounts: DISCOUNTS, taxes: TAXES,
  },
  {
    suffix: 'team-3', label: 'Team entry, three athletes (team kata; women’s team kumite)', group: 'teams', basis: 'team_entry', teamSize: 3, unit: 'per team',
    tiered: true, usdCents: times(3), status: 'approved', collection: 'online', qty: 0,
    covers: 'Entry of one team of three in one team category.',
    eligibility: 'Three athletes from the same academy or state delegation, each eligible for the category.',
    includes: 'Team accreditation, the draw, every round, results, certificates for each athlete, and the category’s medals and team prize money.',
    extras: 'Priced at the individual fee for each of the three athletes, so every participant pays at least US$50.',
    deadline: 'As for individual entries.', refund: REFUND_ENTRY,
    lateFee: 'Late registration is US$300 per team and needs the federation’s approval.', discounts: DISCOUNTS, taxes: TAXES,
  },
  {
    suffix: 'team-5', label: 'Team entry, five athletes (men’s team kumite)', group: 'teams', basis: 'team_entry', teamSize: 5, unit: 'per team',
    tiered: true, usdCents: times(5), status: 'approved', collection: 'online', qty: 0,
    covers: 'Entry of one team of five in men’s team kumite.',
    eligibility: 'Five athletes from the same academy or state delegation, each eligible for the category.',
    includes: 'Team accreditation, the draw, every round, results, certificates for each athlete, and the category’s medals and team prize money.',
    extras: 'Priced at the individual fee for each of the five athletes.',
    deadline: 'As for individual entries.', refund: REFUND_ENTRY,
    lateFee: 'Late registration is US$500 per team and needs the federation’s approval.', discounts: DISCOUNTS, taxes: TAXES,
  },
  // ── Delegations: proposed ──
  {
    suffix: 'delegation-club', label: 'Academy or club delegation registration', group: 'delegations', basis: 'delegation', organisationKinds: ['dojo', 'institution', 'other'], unit: 'per delegation',
    tiered: false, usdCents: [10000], status: 'approved', decidedBy: NKL_2027_TEAM_REG_AUTHORITY, collection: 'online', qty: 40,
    covers: 'Registering an academy, club or institution as a delegation: its team workspace, entries, documents and communications.',
    eligibility: 'An MMAKF-affiliated academy, club or institution.', includes: 'Delegation accreditation pack, team-area allocation and the delegation’s results report.',
    extras: 'Athlete, team and staff fees are separate.', deadline: 'With the delegation’s first entries.', refund: REFUND_FLAT,
    lateFee: 'None.', discounts: DISCOUNTS, taxes: TAXES,
  },
  {
    suffix: 'delegation-state', label: 'State or district association delegation registration', group: 'delegations', basis: 'delegation', organisationKinds: ['state', 'district'], unit: 'per delegation',
    tiered: false, usdCents: [20000], status: 'approved', decidedBy: NKL_2027_TEAM_REG_AUTHORITY, collection: 'online', qty: 12,
    covers: 'Registering a state or district association’s delegation.',
    eligibility: 'An MMAKF state or district association in good standing.', includes: 'Delegation accreditation pack, team-area allocation, the delegation’s results report and its place in the overall state standings.',
    extras: 'Athlete, team and staff fees are separate.', deadline: 'With the delegation’s first entries.', refund: REFUND_FLAT,
    lateFee: 'None.', discounts: DISCOUNTS, taxes: TAXES,
  },
  // ── Delegation staff: proposed ──
  ...([
    ['coach', 'Coach accreditation', ['coach'], 60, 'A coach registered with MMAKF, named by the delegation. The coach’s credentials are verified before accreditation; nothing is claimed for a coach that has not been verified.'],
    ['team-manager', 'Team manager accreditation', ['team_manager'], 45, 'The person who manages the delegation, named by it.'],
    ['medical', 'Delegation medical staff accreditation', ['medical'], 12, 'A doctor, physiotherapist or paramedic travelling with the delegation, with a registration document to show.'],
    ['delegation-staff', 'Delegation official or support staff accreditation', ['official', 'other'], 20, 'A delegation official or support person named by the delegation.'],
  ] as const).map(([suffix, label, roles, qty, eligibility]): Draft => ({
    suffix, label, group: 'personnel', basis: 'member', roles: [...roles], unit: 'per person',
    tiered: false, usdCents: [4000], status: 'proposed', collection: 'online', qty,
    covers: 'Accreditation of one member of a delegation’s staff for the edition.', eligibility,
    includes: 'Accreditation card, access to the warm-up and team areas allowed for the role, and the edition’s briefings.',
    extras: 'A replacement card is a separate service fee.', deadline: 'Before the delegation’s accreditation is printed.', refund: REFUND_FLAT,
    lateFee: 'None.', discounts: DISCOUNTS, taxes: TAXES,
  })),
  // ── Officials' applications: proposed, collected by the office ──
  ...([
    ['referee', 'Referee application (licence check and assessment)', 30, 30, 'A referee holding a licence the federation can verify. Licences are checked, never assumed.'],
    ['judge', 'Judge application (licence check and assessment)', 40, 30, 'A judge holding a licence the federation can verify.'],
    ['technical-official', 'Technical official application', 20, 25, 'A scorer, timekeeper, recorder or call-room official the federation can assess.'],
  ] as const).map(([suffix, label, qty, usd, eligibility]): Draft => ({
    suffix, label, group: 'officials', basis: 'request', unit: 'per application',
    tiered: false, usdCents: [usd * 100], status: 'proposed', collection: 'office', qty,
    covers: 'Processing an application to officiate: the licence and document check, and the assessment.', eligibility,
    includes: 'The check, the assessment, and the outcome in writing. Appointed officials are paid under the edition’s compensation framework.',
    extras: 'None.', deadline: 'With the application.', refund: 'Not refundable once the assessment has taken place.',
    lateFee: 'None.', discounts: DISCOUNTS, taxes: TAXES,
  })),
  // ── Accreditations without a fee: proposed exemptions ──
  ...([
    ['media', 'Media accreditation', 'Journalists, photographers and broadcasters working for a recognised outlet, with a letter of assignment.', 15],
    ['vip', 'VIP and delegate accreditation', 'Guests and delegates invited by the federation.', 30],
    ['volunteer', 'Volunteer application', 'Volunteers accepted by the organising committee.', 80],
  ] as const).map(([suffix, label, eligibility, qty]): Draft => ({
    suffix, label, group: 'accreditation', basis: 'request', unit: 'per person',
    tiered: false, usdCents: [0], status: 'proposed_exempt', collection: 'office', qty,
    covers: 'Accreditation for the edition, at no charge.', eligibility,
    includes: 'Accreditation card and the access the role allows.', extras: 'None.', deadline: 'Before accreditation is printed.',
    refund: 'No fee is charged.', lateFee: 'None.', discounts: 'Not applicable.', taxes: 'Not applicable.',
  })),
  // ── Services: proposed, collected by the office ──
  ...([
    ['amendment', 'Registration amendment after submission', 'Changing a submitted entry: its category, or details the federation must re-check.', 25, 1500],
    ['substitution', 'Replacement or substitution of an athlete', 'An approved substitution after registration has closed.', 10, 2500],
    ['accreditation-extra', 'Additional or replacement accreditation card', 'A second or replacement accreditation card.', 20, 1000],
    ['certificate-copy', 'Additional certified certificate or result copy', 'A further signed copy of a certificate or official result.', 20, 1000],
  ] as const).map(([suffix, label, covers, qty, cents]): Draft => ({
    suffix, label, group: 'services', basis: 'request', unit: 'per request',
    tiered: false, usdCents: [cents], status: 'proposed', collection: 'office', qty,
    covers, eligibility: 'A registered participant or delegation.', includes: 'The service named.', extras: 'None.',
    deadline: 'When the service is requested.', refund: 'Refunded if the federation does not provide the service.',
    lateFee: 'None.', discounts: DISCOUNTS, taxes: TAXES,
  })),
];

/** How the registration types without a fee of their own are charged. */
export const NKL_2027_RULES = [
  'Each additional individual category is a further entry at the individual fee for the period: there is no cheaper second category and no surcharge.',
  'Kata and kumite are separate categories; an athlete entering both pays two entries.',
  'International and Indian participants pay the same fees. Amounts are set in US dollars and charged in Indian rupees at the edition’s conversion rate.',
  'Late registration is the late price period: US$100 per individual category (and the same per athlete in a team). Acceptance is subject to availability, category capacity, document verification and the federation’s approval.',
  'The fee is fixed when the payment is made. A page left open across a price change cannot pay the old price: the payment is refused and the new fee shown.',
];

export const NKL_2027_REFUND_POLICY = 'As the NKL participation policy states, entry fees are not refundable, because the organiser commits the venue, officials and logistics in advance. A refund is made only where the federation cancels the event or a category, a payment is duplicated or fails in the payment system, the federation made an administrative error, or another circumstance the published policy allows. A late application is paid for only after it is accepted. Refunds go back to the original payment method.';

export const NKL_2027_LATE_NOTICE = 'Late registration is open from 2 to 20 February 2027 at the late fee. A late application is accepted only if there is space in the category, the documents are verified and the federation approves it; it is paid for after it is accepted.';

/**
 * The plan for an edition: the brief's schedule, codes under the edition's own
 * label, and the projected numbers worked out from the categories it runs.
 */
export function nkl2027Plan(input: { editionLabel?: string | null; individualCategories: number; teamCategoriesBySize: Record<number, number> }, now: Date = new Date()): PricingPlan {
  const label = String(input.editionLabel ?? '2027').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || '2027';
  const projected = (d: Draft) => {
    if (d.basis === 'individual_entry') return input.individualCategories * 8;
    if (d.basis === 'team_entry') return (input.teamCategoriesBySize[d.teamSize ?? 0] ?? 0) * 4;
    return d.qty;
  };
  return {
    version: 1,
    baseCurrency: 'USD',
    rate: { ...NKL_2027_RATE },
    periods: NKL_2027_PERIODS.map((p) => ({ ...p })),
    fees: DRAFTS.map(({ suffix, qty, ...d }) => ({
      ...d,
      code: `nkl.${label}.${suffix}`,
      projectedQty: projected({ suffix, qty, ...d }),
      decidedBy: d.status === 'approved' ? (d.decidedBy ?? NKL_2027_AUTHORITY) : null,
      decidedOn: d.status === 'approved' ? '2026-11-23' : null,
    })),
    rules: [...NKL_2027_RULES],
    refundPolicy: NKL_2027_REFUND_POLICY,
    lateNotice: NKL_2027_LATE_NOTICE,
    exceptions: [],
    authority: NKL_2027_AUTHORITY,
    updatedAt: now.toISOString(),
    updatedBy: 'NKL 2027 price list',
  };
}
