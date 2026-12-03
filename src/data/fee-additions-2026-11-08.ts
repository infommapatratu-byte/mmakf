// The consolidated MMAKF fee catalogue of 2026-11-08, reconciled against the
// office's fee master of 2026-11-06 (src/data/fee-master-2026.ts).
//
// THE RULE IT WAS SUPPLIED WITH: the Fee Register is the single source of
// truth; nothing approved is overwritten; anything not approved shows "Fee to
// be confirmed"; no figure is invented; no category is silently dropped.
//
// So this file holds four things, and decides none of them:
//
//   FEE_ADDITIONS        figures the catalogue states that the master does not.
//                        Every one is PROPOSED. Loaded into the register they
//                        are recorded and never charged until a person with
//                        feeframework:publish approves them. A figure for a
//                        code the register already prices (the one-to-one online
//                        rate) is loaded as a proposed NEW PRICE for that code:
//                        the approved price stays in force until the office
//                        approves the new one, which then retires the old.
//   FEE_AWAITING_FIGURE  categories the catalogue names with no figure. Shown as
//                        "Fee to be confirmed" until the office enters a price
//                        under the same code at /admin/fee-register.
//   FEE_HOLDS            approved fees the catalogue says must not be sold online
//                        until a question is answered. A hold matches the exact
//                        label it was raised on, so approving a new price whose
//                        label states the answer releases it with no code change.
//   FEE_RECONCILIATION   every line of the catalogue and where it stands — the
//                        approved-versus-unapproved report /admin/fee-register
//                        renders against the live register.

import type { FeeGroup, FeeMasterRow } from '@/data/fee-master-2026';

export const FEE_ADDITIONS_SOURCE = 'MMAKF consolidated fee catalogue, 2026-11-08 (every figure proposed until approved)';

const rs = (rupees: number) => Math.round(rupees * 100);

export const FEE_ADDITIONS: FeeMasterRow[] = [
  { group: '01 Long-term Training', code: 'training.online.one-to-one.month', label: 'Online One-to-one (per month)', kind: 'training', amountPaise: rs(15000), status: 'proposed',
    notes: 'Proposed new price (catalogue of 8 November: "Private Online, one-to-one"). The approved price stays in force until this is approved.' },
  { group: '02 Academy Courses', code: 'programme.white-belt', label: 'White Belt programme', kind: 'course', amountPaise: rs(6500), status: 'proposed',
    notes: 'Proposed. The office to settle how it relates to Course 01 (White to Yellow Belt).' },
  { group: '02 Academy Courses', code: 'programme.yellow-belt.3-months', label: 'Yellow Belt training (3 months)', kind: 'course', amountPaise: rs(4500), status: 'proposed',
    notes: 'Proposed. A three-month package.' },
  { group: '10 Executive Education', code: 'executive.online.month', label: 'Executive Online (per participant, per month)', kind: 'training', amountPaise: rs(20000), status: 'proposed',
    notes: 'Proposed. At most 9 participants in a cohort.' },
  // Owner, 25 November 2026: "for executive ... they have 4 classes per month;
  // for any extra classes they have to [pay], even for a 5th week in a month,
  // like per class cost." The figure proposed is the monthly fee over its four
  // classes; it is charged only once the office approves it in the price list.
  { group: '10 Executive Education', code: 'executive.extra-class', label: 'Executive extra class (per class, beyond the four a month includes)', kind: 'training', amountPaise: rs(5000), status: 'proposed',
    notes: 'Proposed: the monthly fee (₹20,000) over its four classes. A fifth week in a month, or any extra session, is one extra class each.' },
  { group: '10 Executive Education', code: 'executive.private', label: 'Executive Private, one-to-one (per participant)', kind: 'training', amountPaise: rs(150000), status: 'proposed',
    notes: 'Proposed. Whether this is per month or per programme is still to be confirmed.' },
  // Women's Self-Defence, as the owner set it on 14 November 2026: "18000 per
  // month in which it will have 12 whole self defence sessions along with 4
  // full karate training sessions on Sundays of 4 hr with break ... or 1500 /
  // session, can be also in batch, and one-one in onsite ... for one-one it's
  // 5 times more". New codes, so the five-minute cron puts them on sale; they
  // replace programme.womens-self-defence.12-week (RETIRED_FEES below).
  { group: '04 Specialised Programmes', code: 'womens-self-defence.onsite.batch.month', label: "Women's Self-Defence – Batch (per month)", kind: 'training', amountPaise: rs(18000), status: 'proposed',
    notes: 'Owner, 14 November 2026. Each month: 12 self-defence sessions and 4 full karate training sessions on Sundays (4 hours, with a break) on karate culture, curriculum and lifestyle. Women-only batch, at a dojo or on-site.' },
  { group: '04 Specialised Programmes', code: 'womens-self-defence.onsite.batch.session', label: "Women's Self-Defence – Batch (per session)", kind: 'training', amountPaise: rs(1500), status: 'proposed',
    notes: 'Owner, 14 November 2026. One session in a women-only batch.' },
  { group: '04 Specialised Programmes', code: 'womens-self-defence.onsite.one-to-one.month', label: "Women's Self-Defence – One-to-one on-site (per month)", kind: 'training', amountPaise: rs(90000), status: 'proposed',
    notes: 'Owner, 14 November 2026: one-to-one is five times the batch fee. The same monthly programme, taught privately on-site.' },
  { group: '04 Specialised Programmes', code: 'womens-self-defence.onsite.one-to-one.session', label: "Women's Self-Defence – One-to-one on-site (per session)", kind: 'training', amountPaise: rs(7500), status: 'proposed',
    notes: 'Owner, 14 November 2026: one-to-one is five times the batch fee. One private session on-site.' },
  // Owner, 28 November 2026: a NEW Premium Small-Batch option beside the
  // standard batch and one-to-one, whose fees are unchanged. Paid only by a
  // woman with a confirmed place in a batch the office has approved
  // (src/db/womens-premium.ts; the guard is in src/db/public-fees.ts).
  { group: '04 Specialised Programmes', code: 'womens-self-defence.onsite.premium.month', label: "Women's Self-Defence – Premium small batch, at most 6 (per month)", kind: 'training', amountPaise: rs(36000), status: 'proposed',
    notes: 'Owner, 28 November 2026. At most 6 participants, women-only, with a female instructor: more individual attention, personalised technique correction, practical drills, escapes and releases, scenario-based training and individual progress monitoring. Places only in a batch the federation office has approved.' },
  // Owner, 29 November 2026: "it should be into the executive only and also in
  // all other as well in the ratio of the respective course fees, for each
  // additional classes even in per hour they have to pay". One extra class (or
  // extra hour) of each monthly course: its month over the classes the month
  // includes (src/lib/extra-classes.ts), to the whole rupee. Paid only by a
  // student enrolled on the course, with no admission. Women's Self-Defence
  // batch and one-to-one already have per-session fees in that ratio.
  extra('01 Long-term Training', 'training.online.standard.extra-class', 'Standard Online Batch – extra class or hour', 125, '₹1,500 a month over 12 classes.'),
  extra('01 Long-term Training', 'training.online.premium.extra-class', 'Premium Online Batch – extra class or hour', 250, '₹3,000 a month over 12 classes.'),
  extra('01 Long-term Training', 'training.online.one-to-one.extra-class', 'Online One-to-one – extra class or hour', 583, '₹7,000 a month (the price in force) over 12 classes. If the proposed ₹15,000 is approved, propose ₹1,250 here.'),
  extra('01 Long-term Training', 'training.onsite.standard.extra-class', 'Standard On-site Batch – extra class or hour (per student)', 125, '₹1,500 per student a month over 12 classes.'),
  extra('01 Long-term Training', 'training.onsite.one-to-one.extra-class', 'On-site One-to-one – extra class or hour', 4167, '₹50,000 a month over 12 classes.'),
  extra('03 WKF Performance', 'wkf.online.batch.extra-class', 'WKF Performance – Online Batch, extra class or hour', 1250, '₹15,000 a month over 12 classes.'),
  extra('03 WKF Performance', 'wkf.online.premium.extra-class', 'WKF Performance – Online Premium, extra class or hour', 2500, '₹30,000 a month over 12 classes.'),
  extra('03 WKF Performance', 'wkf.onsite.batch.extra-class', 'WKF Performance – On-site Batch, extra class or hour (per student)', 1250, '₹15,000 per student a month over 12 classes.'),
  extra('04 Specialised Programmes', 'programme.childrens-karate.extra-class', "Children's Karate – extra class or hour", 125, '₹1,500 a month over 12 classes.'),
  extra('04 Specialised Programmes', 'programme.competitive-athlete.extra-class', 'Competitive Athlete Development – extra class or hour', 250, '₹3,000 a month over 12 classes.'),
  extra('04 Specialised Programmes', 'programme.advanced-karate.extra-class', 'Advanced Karate Development – extra class or hour', 250, '₹3,000 a month over 12 classes.'),
  extra('04 Specialised Programmes', 'womens-self-defence.onsite.premium.extra-class', "Women's Self-Defence – Premium small batch, extra session or hour", 3000, '₹36,000 a month over 12 sessions. Only with a confirmed place in an approved batch.'),
  // Owner, the same day: "yes those have 12, and same also in black belt as
  // well, just the difference is that they have 54 months, so keep per hour
  // there also, also for Dan". A course paid once: its fee over twelve classes
  // a month for the months it runs.
  extra('02 Academy Courses', 'course.shotokan.02-the-black-belt.extra-class', 'Course 02 – The Black Belt: extra class or hour', 152, '₹1,43,800 less the ₹45,000 student kit, over 648 classes (12 a month for 54 months).'),
  extra('02 Academy Courses', 'course.shotokan.03a-shodan-to-nidan.extra-class', 'Course 03A – Shodan to Nidan: extra class or hour', 160, '₹46,000 over 288 classes (12 a month for the published minimum of 2 years).'),
  extra('02 Academy Courses', 'course.shotokan.03b-nidan-to-sandan.extra-class', 'Course 03B – Nidan to Sandan: extra class or hour', 160, '₹69,000 over 432 classes (12 a month for the published minimum of 3 years).'),
  extra('02 Academy Courses', 'course.shotokan.advanced-black-belt.extra-class', 'Complete Advanced Black Belt: extra class or hour', 160, '₹1,15,000 over 720 classes (12 a month for the published minimum of 5 years).'),
  extra('02 Academy Courses', 'programme.yellow-belt.3-months.extra-class', 'Yellow Belt training: extra class or hour', 125, '₹4,500 over 36 classes (12 a month for 3 months).'),
  // Owner, 3 December 2026: "it should go [by] invoice, but they can submit
  // 4,50,000 for the confirmation, rest in the mentioned invoice". Paid from a
  // sponsorship package's page (src/db/sponsorship-applications.ts), never from
  // the fee list (src/db/public-fees.ts actionFor), and adjusted against the
  // sponsorship invoice.
  { group: '08 Tournaments & Events', code: 'sponsorship.confirmation', label: 'Sponsorship confirmation (adjusted against the sponsorship invoice)', kind: 'other', amountPaise: rs(450000), status: 'proposed',
    notes: 'Owner, 3 December 2026: paid online to confirm a sponsorship or partnership applied for on its package page; the rest of the sponsorship is invoiced, less this amount.' },
];

function extra(group: FeeGroup, code: string, label: string, rupees: number, ratio: string): FeeMasterRow {
  return { group, code, label, kind: 'training', amountPaise: rs(rupees), status: 'proposed',
    notes: `Owner, 29 November 2026: each extra class or extra hour, in the ratio of the course fee. ${ratio} For students enrolled on the course; no admission.` };
}

/**
 * Fees the federation has replaced. Never loaded into a new register, never
 * listed, and their old page sends visitors to what replaced them; in an
 * existing register drizzle/0087 closes them with an end date, so nothing can
 * charge them.
 */
export const RETIRED_FEES: Array<{ code: string; replacedBy: string; on: string; why: string }> = [
  { code: 'programme.womens-self-defence.12-week', replacedBy: '/courses/programmes/womens-self-defence', on: '2026-11-14', why: 'Replaced by the monthly and per-session fees the owner set on 14 November 2026 (batch, and one-to-one on-site).' },
];
export const isRetiredFee = (code: string) => RETIRED_FEES.some((r) => r.code === code);

export interface AwaitingFigure {
  group: FeeGroup;
  code: string;
  label: string;
  kind: FeeMasterRow['kind'];
}

export const FEE_AWAITING_FIGURE: AwaitingFigure[] = [
  // Four brown grades are examined (4th, 3rd, 2nd and 1st Kyu); the office
  // master has fees for three. Shown as "Fee to be confirmed" until entered.
  { group: '05 Kyu & Dan Grading', code: 'grading.kyu.brown-4', label: 'Kyu grading – Brown (4th Kyu)', kind: 'grading' },
  { group: '05 Kyu & Dan Grading', code: 'grading.re-examination', label: 'Grading re-examination', kind: 'grading' },
  { group: '05 Kyu & Dan Grading', code: 'certification.dan', label: 'Dan certification', kind: 'certificate' },
  { group: '06 Membership', code: 'membership.renewal.annual', label: 'Membership renewal (annual)', kind: 'membership' },
  { group: '06 Membership', code: 'membership.judge-registration.annual', label: 'Judge registration (annual)', kind: 'membership' },
  { group: '06 Membership', code: 'membership.examiner-registration.annual', label: 'Examiner registration (annual)', kind: 'membership' },
  { group: '06 Membership', code: 'membership.assistant-coach.annual', label: 'Assistant coach registration (annual)', kind: 'membership' },
  { group: '06 Membership', code: 'membership.senior-coach.annual', label: 'Senior coach registration (annual)', kind: 'membership' },
  { group: '06 Membership', code: 'licence.coach', label: 'Coach licence and certification renewal', kind: 'other' },
  { group: '06 Membership', code: 'licence.referee', label: 'Referee licence', kind: 'other' },
  { group: '06 Membership', code: 'licence.judge', label: 'Judge licence', kind: 'other' },
  { group: '07 Affiliation', code: 'affiliation.academy.annual', label: 'Affiliation – Academy (annual)', kind: 'affiliation' },
  { group: '07 Affiliation', code: 'affiliation.institutional.annual', label: 'Affiliation – Institution (annual)', kind: 'affiliation' },
  { group: '08 Tournaments & Events', code: 'event.championship-registration', label: 'Championship registration', kind: 'event_entry' },
  { group: '08 Tournaments & Events', code: 'event.accreditation', label: 'Event accreditation', kind: 'event_entry' },
  { group: '08 Tournaments & Events', code: 'event.training-camp', label: 'Training camp', kind: 'event_entry' },
  { group: '08 Tournaments & Events', code: 'event.workshop', label: 'Workshop', kind: 'event_entry' },
  { group: '08 Tournaments & Events', code: 'programme.technical-development', label: 'Technical development programme', kind: 'event_entry' },
  { group: '09 Equipment & Certificates', code: 'certificate.issue', label: 'Certificate issuance', kind: 'certificate' },
  { group: '09 Equipment & Certificates', code: 'document.membership-card', label: 'Membership card', kind: 'certificate' },
  { group: '09 Equipment & Certificates', code: 'document.verification', label: 'Documentation and verification', kind: 'certificate' },
];

/** Approved fees held back from online sale, by the exact label the question was raised on. */
/**
 * Affiliation renewal fees, one per kind of chartered unit.
 *
 * The owner's decision of 8 November 2026: a renewal costs the SAME AS THE
 * ANNUAL FEE until the office sets a renewal fee of its own — by proposing and
 * approving a fee under one of these codes in /admin/fee-register. Until then
 * the public list shows each renewal at the annual fee and says so, and the
 * renewal is charged under the annual fee's code (`sameAs`).
 */
export const RENEWAL_FEES = [
  { code: 'affiliation.club-dojo.renewal', label: 'Affiliation renewal – Karate Club / Dojo (annual)', unitLabel: 'Club or dojo', sameAs: 'affiliation.club-dojo.annual', unitKind: 'dojo' },
  { code: 'affiliation.district-association.renewal', label: 'Affiliation renewal – District Association (annual)', unitLabel: 'District association', sameAs: 'affiliation.district-association.annual', unitKind: 'district' },
  { code: 'affiliation.state-association.renewal', label: 'Affiliation renewal – State Association (annual)', unitLabel: 'State association', sameAs: 'affiliation.state-association.annual', unitKind: 'state' },
] as const;

// The one hold this list carried (Women's Self-Defence, 12 weeks, ₹20,000:
// "for one woman, or for a group?") was answered by the owner on 14 November
// 2026 with monthly and per-session fees, batch and one-to-one, and the old
// fee was retired (RETIRED_FEES above).
export const FEE_HOLDS: Array<{ code: string; label: string; question: string }> = [];

export type ReconciliationVerdict = 'register' | 'product' | 'quotation' | 'awaiting_figure' | 'decision';

export interface ReconciliationLine {
  item: string;
  /** The catalogue's own figure, as written there. */
  stated: string;
  /** Register codes it corresponds to (empty when it is not a register fee). */
  codes: string[];
  verdict: ReconciliationVerdict;
  note: string;
}

/** Every line of the 8 November catalogue, and where it belongs. Statuses are read live from the register. */
export const FEE_RECONCILIATION: ReconciliationLine[] = [
  { item: 'Student admission (one-time)', stated: '₹500', codes: ['admission.academy'], verdict: 'register', note: 'Charged once per student: added automatically to a new student\'s first training or course payment, never twice, never to an existing member.' },
  { item: 'Regular Karate training / online batch', stated: '₹1,500 a month', codes: ['training.online.standard.month', 'training.onsite.standard.student-month'], verdict: 'register', note: 'Online and on-site standard batches.' },
  { item: 'Premium online batch', stated: '₹3,000 a month', codes: ['training.online.premium.month'], verdict: 'register', note: 'The catalogue adds a 25-student cap: cohort limits are a later phase.' },
  { item: 'Private online (one-to-one)', stated: '₹15,000 a month', codes: ['training.online.one-to-one.month'], verdict: 'decision', note: 'The office master approved ₹7,000. ₹15,000 is loaded as a proposed new price; approving it retires ₹7,000.' },
  { item: 'Online delivery charge', stated: '₹150', codes: ['delivery.online-belt'], verdict: 'register', note: 'Added to a shop order when a belt is posted.' },
  { item: 'On-site institutional batch', stated: 'Quotation, 50 paid students minimum', codes: [], verdict: 'quotation', note: 'Institutional pricing engine (Standard 50 / Premium 25 / One-to-one, cohort tiers, day multipliers): next phase, as a draft for approval.' },
  { item: 'Belt', stated: '₹350', codes: [], verdict: 'product', note: 'A product: sold in the shop with stock, not as a fee.' },
  { item: 'Kyu grading examinations', stated: '₹1,000–₹1,700', codes: ['grading.kyu.yellow', 'grading.kyu.orange', 'grading.kyu.green', 'grading.kyu.blue-6', 'grading.kyu.blue-5', 'grading.kyu.brown-3', 'grading.kyu.brown-2', 'grading.kyu.brown-1'], verdict: 'register', note: 'Per grade, as in the office master.' },
  { item: 'White Belt programme', stated: '₹6,500', codes: ['programme.white-belt'], verdict: 'register', note: 'New, proposed.' },
  { item: 'Yellow Belt training (3 months)', stated: '₹4,500', codes: ['programme.yellow-belt.3-months'], verdict: 'register', note: 'New, proposed.' },
  { item: 'Dan gradings, Shodan to Godan', stated: '₹7,000–₹25,000', codes: ['grading.dan.shodan', 'grading.dan.nidan', 'grading.dan.sandan', 'grading.dan.yondan', 'grading.dan.godan'], verdict: 'register', note: 'The office master records these as examination fees, approved.' },
  { item: 'Foundation: Taste the Discipline', stated: '₹8,000', codes: ['course.shotokan.01-taste-the-discipline'], verdict: 'register', note: '' },
  { item: 'Complete Black Belt (54 months)', stated: '₹1,43,800', codes: ['course.shotokan.02-the-black-belt'], verdict: 'register', note: 'Includes the ₹45,000 student kit; the kit is never charged again with it.' },
  { item: 'Shodan to Nidan', stated: '₹46,000', codes: ['course.shotokan.03a-shodan-to-nidan'], verdict: 'register', note: '' },
  { item: 'Nidan to Sandan', stated: '₹69,000', codes: ['course.shotokan.03b-nidan-to-sandan'], verdict: 'register', note: '' },
  { item: 'Shodan to Sandan pathway', stated: '₹1,15,000', codes: ['course.shotokan.advanced-black-belt'], verdict: 'register', note: '' },
  { item: 'Student kit (standalone)', stated: '₹45,000', codes: [], verdict: 'product', note: 'A product in the shop; included in Course 02.' },
  { item: 'WKF competitive development', stated: '₹15,000 a month', codes: ['wkf.online.batch.month', 'wkf.onsite.batch.student-month'], verdict: 'register', note: '' },
  { item: 'Premium athlete development', stated: '₹30,000 a month', codes: ['wkf.online.premium.month', 'wkf.onsite.premium.student-month'], verdict: 'register', note: '' },
  { item: 'WKF professional coaching session', stated: '300 CHF a session', codes: [], verdict: 'quotation', note: 'In Swiss francs: the register charges rupees only, so this is quoted case by case.' },
  { item: "Women's Self-Defence (12 weeks)", stated: '₹20,000', codes: ['womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.batch.session', 'womens-self-defence.onsite.one-to-one.month', 'womens-self-defence.onsite.one-to-one.session'], verdict: 'register', note: 'The owner, 14 November 2026: ₹18,000 a month in a batch (12 self-defence sessions and 4 Sunday karate sessions of 4 hours) or ₹1,500 a session; one-to-one on-site five times that. Replaces the 12-week fee.' },
  { item: 'Advanced Self-Defence', stated: '₹30,000', codes: ['programme.advanced-self-defence'], verdict: 'register', note: '' },
  { item: "Children's Karate", stated: '₹1,500 a month', codes: ['programme.childrens-karate.month'], verdict: 'register', note: 'The one-time admission applies.' },
  { item: 'Executive online', stated: '₹20,000 a month', codes: ['executive.online.month'], verdict: 'register', note: 'New, proposed. Cohort cap of 9: a later phase.' },
  { item: 'Executive private', stated: '₹1,50,000', codes: ['executive.private'], verdict: 'register', note: 'New, proposed. Billing period to be confirmed.' },
  { item: 'Individual membership, athlete affiliation', stated: 'Range ₹5,000–₹30,000 (not approved)', codes: ['membership.individual.annual', 'membership.athlete-registration.annual'], verdict: 'register', note: 'Refused by the student rule where they charge a student for standing; never charged.' },
  { item: 'Coach, referee and instructor registration', stated: 'Not approved', codes: ['membership.coach-affiliation.annual', 'membership.referee-registration.annual', 'membership.instructor.annual'], verdict: 'register', note: 'Proposed in the office master.' },
  { item: 'Club, school, college, corporate, district, state affiliation', stated: 'Range ₹5,000–₹30,000 (not approved)', codes: ['affiliation.club-dojo.annual', 'affiliation.school.annual', 'affiliation.college-university.annual', 'affiliation.corporate.annual', 'affiliation.district-association.annual', 'affiliation.state-association.annual'], verdict: 'register', note: 'Each category has its own proposed figure in the office master; none is a universal fee.' },
  { item: 'Judge, examiner, assistant and senior coach registration; licences; renewals', stated: 'No figure', codes: ['membership.judge-registration.annual', 'membership.examiner-registration.annual', 'membership.assistant-coach.annual', 'membership.senior-coach.annual', 'licence.coach', 'licence.referee', 'licence.judge', 'membership.renewal.annual'], verdict: 'awaiting_figure', note: 'Shown as "Fee to be confirmed" until a figure is entered.' },
  { item: 'Academy and institutional affiliation', stated: 'No figure', codes: ['affiliation.academy.annual', 'affiliation.institutional.annual'], verdict: 'awaiting_figure', note: 'University affiliation is the office master\'s College / University line.' },
  { item: 'Affiliation renewal', stated: 'No figure', codes: ['affiliation.club-dojo.renewal', 'affiliation.district-association.renewal', 'affiliation.state-association.renewal'], verdict: 'decision', note: 'Decided on 8 November 2026: a renewal costs the same as the annual fee until the office sets a renewal fee, per kind of unit, in this register.' },
  { item: 'Tournaments, seminars, team entry', stated: 'Not approved', codes: ['event.tournament.individual-entry', 'event.tournament.team-entry', 'event.kata', 'event.kumite', 'seminar.coaching', 'seminar.technical', 'seminar.referee'], verdict: 'register', note: 'Proposed in the office master.' },
  { item: 'Championship registration, accreditation, camps, workshops, technical development', stated: 'No figure', codes: ['event.championship-registration', 'event.accreditation', 'event.training-camp', 'event.workshop', 'programme.technical-development'], verdict: 'awaiting_figure', note: '' },
  { item: 'Grading re-examination, Dan certification', stated: 'No figure', codes: ['grading.re-examination', 'certification.dan'], verdict: 'awaiting_figure', note: '' },
  { item: 'Certificates, membership card, documentation and verification', stated: 'No figure (duplicate certificate proposed)', codes: ['certificate.duplicate', 'certificate.issue', 'document.membership-card', 'document.verification', 'document.student-identity-card'], verdict: 'awaiting_figure', note: '' },
  { item: 'Equipment, uniform, training materials', stated: 'Product-wise', codes: [], verdict: 'product', note: 'Products in the shop catalogue.' },
  { item: 'School, college, university, corporate, community programmes', stated: 'Quotation (tiers ₹2,500–₹850 a student a month proposed)', codes: [], verdict: 'quotation', note: 'Institutional pricing engine: next phase, as a draft framework, published only when approved.' },
];
