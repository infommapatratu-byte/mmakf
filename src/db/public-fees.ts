// The public fee list: every fee the federation charges or has named, and how
// each one is paid.
//
// ONE READ, EVERY READER. /fees, /programs, /llms.txt, the directory search,
// the belt-system page and the Offer markup all come from publicFeeList(), so a
// person, a crawler and an AI summary can never be quoted different figures.
//
// WHERE A FIGURE COMES FROM, in order:
//   1. the fee register (fee_schedule) — what checkout charges;
//   2. the office's fee master of 2026-11-06, for a fee the register has not
//      been loaded with (approved ones show "online payment opening soon");
//   3. the consolidated catalogue of 2026-11-08 (proposed figures) and the
//      categories it names with no figure (src/data/fee-additions-2026-11-08.ts).
//
// AN UNAPPROVED FEE IS NEVER PRINTED. A proposed figure, a category with no
// figure, and an approved fee held back by an open question all come out as
// "Fee to be confirmed" — with amountPaise null, so no surface can print the
// figure by accident. A fee the student rule refuses is not listed at all, and
// neither is an archived one.
//
// EVERY PAYMENT IS A STUDENT'S. startFeePayment() takes the signed-in person's
// own member record; a visitor is sent to the one-form registration and back.
// A new student's first training or course payment carries the one-time
// admission as its own line (src/db/admission.ts).
//
// HOW EACH FEE IS PAID (decided here, once)
//   training, grading, certificate, other  on /fees, via startFeePayment()
//   admission                              on /fees too, once, billed as 'other'
//   course with a published course page    on that page, which enrols as it charges
//   course with no course page yet         on /fees as a PRE-PAYMENT: the learner
//                                          is enrolled without paying again when
//                                          the course is published
//                                          (attachPrepaidCoursePayment / the cron)
//   membership, affiliation, event entry   through their own application flows
//   delivery charges                       added to the shop order they belong to
//
// A TRAINING MONTH PAID HERE is an order line of kind 'training': receipted,
// reported as training income, visible to the office. The right-to-train
// engine prices from the fee framework, not this register, so it records such a
// line as blocked rather than issuing a term; the office places the learner in
// the batch.

import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import { feeRegister, studentRefusal, type FeeRegisterRow } from '@/db/fee-register';
import { createOrder, federationToday } from '@/db/orders';
import { assertNoPaymentInFlight } from '@/db/payment-guard';
import { FEE_MASTER, FEE_GROUPS, type FeeGroup } from '@/data/fee-master-2026';
import { FEE_ADDITIONS, FEE_AWAITING_FIGURE, FEE_HOLDS, RENEWAL_FEES, isRetiredFee } from '@/data/fee-additions-2026-11-08';
import { ADMISSION_CODE, admissionStatus, admissionInProgress, admissionLine } from '@/db/admission';
import { isOfferedTier, tierOf, FAMILIES, programmeHref } from '@/lib/course-tiers';
import { hasConfirmedPremiumPlace, PREMIUM_FEE_PREFIX } from '@/db/womens-premium';
import { isExtraClassFee, extraParentOf, planOfExtra, STANDARD_CLASSES_A_MONTH } from '@/lib/extra-classes';

type DB = any;

export type PublicFeeState = 'payable' | 'scheduled' | 'opening' | 'to_be_confirmed';
/** Why a fee is to be confirmed: a proposed figure, no figure at all, or an approved figure held back. */
export type TbcReason = 'proposed' | 'no_figure' | 'held';

export type FeeAction =
  | { kind: 'pay'; perMonth: boolean; prepay: boolean }
  | { kind: 'course'; href: string; title: string }
  | { kind: 'link'; href: string; label: string }
  | { kind: 'none' };

export interface PublicFee {
  code: string;
  label: string;
  /** The register's kind: training, course, grading, membership… */
  kind: string;
  /** Null whenever the fee is to be confirmed: an unapproved figure is never published. */
  amountPaise: number | null;
  state: PublicFeeState;
  tbc: TbcReason | null;
  /** For a scheduled fee: the date it takes effect. */
  from: string | null;
  perMonth: boolean;
  note: string | null;
  action: FeeAction;
  /**
   * The fee this one is charged as. Set only on an affiliation renewal that has
   * no approved fee of its own yet: it is priced, and charged, as the annual fee.
   */
  sameAs?: string | null;
}

export interface PublicFeeGroup {
  key: string;
  title: string;
  blurb: string | null;
  fees: PublicFee[];
}

export interface PublicFeeList {
  groups: PublicFeeGroup[];
  /** Fees a visitor can pay right now, on /fees or on a course page. */
  payableCount: number;
  total: number;
  /** False when the register could not be read (or is empty): figures then come from the office's documents. */
  registerLoaded: boolean;
  asOf: string;
}

export const STATE_LABEL: Record<PublicFeeState, string> = {
  payable: 'Approved',
  scheduled: 'Approved · starts later',
  opening: 'Approved · online payment opening soon',
  to_be_confirmed: 'Fee to be confirmed',
};

const GROUP_INFO: Record<FeeGroup, { key: string; title: string; blurb: string | null }> = {
  '01 Long-term Training': { key: 'training', title: 'Regular Karate training', blurb: 'Monthly training, online or on-site, in a batch or one-to-one. Three classes a day to choose from; a new student pays the one-time admission once.' },
  '02 Academy Courses': { key: 'courses', title: 'Foundation and black belt programmes', blurb: 'Structured programmes from white belt to Sandan, paid once per programme.' },
  '03 WKF Performance': { key: 'wkf', title: 'WKF competitive development', blurb: 'One integrated long-term programme: kihon, WKF kata and kumite, rules and strategy, conditioning, competition preparation and assessment.' },
  '04 Specialised Programmes': { key: 'programmes', title: 'Specialised programmes', blurb: null },
  '10 Executive Education': { key: 'executive', title: 'Executive programmes', blurb: 'Personal programmes for executives: small online cohorts or one-to-one.' },
  '05 Kyu & Dan Grading': { key: 'grading', title: 'Kyu and Dan grading examinations', blurb: 'The examination fee for each grade.' },
  '06 Membership': { key: 'membership', title: 'Admission, membership and registration', blurb: null },
  '07 Affiliation': { key: 'affiliation', title: 'Affiliation', blurb: 'For clubs, academies, schools, colleges, companies and associations.' },
  '08 Tournaments & Events': { key: 'events', title: 'Tournaments, seminars and events', blurb: null },
  '09 Equipment & Certificates': { key: 'certificates', title: 'Certificates and delivery', blurb: 'Belts, kits and uniforms are sold in the shop.' },
};
const OTHER_GROUP = { key: 'other', title: 'Other fees', blurb: null };

// The group-size threshold for an on-site batch is internal (fee master notes).
const ON_SITE_NOTE = 'Taught in person at your school, club or venue, arranged with the federation office.';

/** What the public is told about a fee: the useful facts, none of the governance wording. */
const PUBLIC_NOTES: Record<string, string> = {
  'training.onsite.standard.student-month': ON_SITE_NOTE,
  'training.onsite.premium.student-month': 'For students already enrolled on it. In person, new students choose the batch or one-to-one; premium batches are taught online.',
  'wkf.onsite.batch.student-month': ON_SITE_NOTE,
  'wkf.onsite.premium.student-month': 'For students already enrolled on it. In person, new students choose the batch or one-to-one; premium batches are taught online.',
  'admission.academy': 'Once per student, with the first training or course payment. Existing members do not pay it.',
  'course.shotokan.02-the-black-belt': '54 months, white belt to Shodan. Includes the ₹45,000 online student kit.',
  'course.shotokan.advanced-black-belt': 'Courses 03A and 03B together.',
  'delivery.online-belt': 'Added to a shop order when a belt is posted to you. Collecting a belt in person carries no delivery charge.',
  'executive.online.month': 'Four classes a month, at most 9 participants in a cohort. A class beyond the four, such as a fifth week in the month, is charged per class.',
  'executive.extra-class': 'Each class beyond the four a month includes (a fifth week in the month, or any extra session), or each extra hour. For participants enrolled on the programme; no admission.',
};
const HELD_NOTE = 'The federation office is confirming how this is priced.';

const MASTER_BY_CODE = new Map(FEE_MASTER.map((m) => [m.code, m]));
const ADDITION_BY_CODE = new Map(FEE_ADDITIONS.map((m) => [m.code, m]));
const AWAITING_BY_CODE = new Map(FEE_AWAITING_FIGURE.map((m) => [m.code, m]));
const RENEWAL_BY_CODE = new Map<string, (typeof RENEWAL_FEES)[number]>(RENEWAL_FEES.map((r) => [r.code, r]));
const ORDER = [...FEE_MASTER.map((m) => m.code), ...FEE_ADDITIONS.map((m) => m.code), ...FEE_AWAITING_FIGURE.map((m) => m.code)];

/** Paid on /fees itself. Every other kind has a page of its own that takes the payment. */
const DIRECT_KINDS = new Set(['training', 'grading', 'certificate', 'other']);

const isAdmission = (code: string) => code.startsWith('admission.');

/**
 * Annual registrations a coach, referee, judge, examiner or instructor pays for
 * themselves, signed in, on /fees. Professional standing, never a student's
 * membership: the student rule in createOrder() still applies to every line.
 */
const PROFESSIONAL_CODES = new Set([
  'membership.coach-affiliation.annual', 'membership.referee-registration.annual', 'membership.instructor.annual',
  'membership.judge-registration.annual', 'membership.examiner-registration.annual',
  'membership.assistant-coach.annual', 'membership.senior-coach.annual',
  'licence.coach', 'licence.referee', 'licence.judge',
]);

/** The order-line kind a fee paid from the list is billed as. */
function lineKindFor(code: string, kind: string): 'training' | 'grading' | 'certificate' | 'course' | 'membership' | 'other' {
  if (isAdmission(code)) return 'other';
  if (PROFESSIONAL_CODES.has(code)) return 'membership';
  if (kind === 'training' || kind === 'grading' || kind === 'certificate' || kind === 'course') return kind;
  return 'other';
}

export function isPerMonth(code: string, label: string): boolean {
  return /\.(student-)?month$/.test(code) || /per month/i.test(label);
}

/** Whole rupees with Indian grouping (₹1,43,800); paise only when there are some. Positive amounts only. */
export function rupees(paise: number): string {
  if (!Number.isInteger(paise) || paise <= 0) {
    throw new RangeError('rupees() prints positive amounts only; a missing fee is not a price.');
  }
  const whole = String(Math.floor(paise / 100));
  const rest = paise % 100;
  const head = whole.slice(0, -3);
  const tail = whole.slice(-3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}` : tail;
  return rest ? `₹${grouped}.${String(rest).padStart(2, '0')}` : `₹${grouped}`;
}

/** What a fee costs, as a person reads it: the price, or "Fee to be confirmed". */
export function priceText(f: Pick<PublicFee, 'amountPaise' | 'perMonth'> & { code?: string }): string {
  if (f.amountPaise == null) return 'Fee to be confirmed';
  const per = f.perMonth ? ' a month' : isPerSession(f.code ?? '') ? ' a session' : isExtraClassFee(f.code ?? '') ? ` a ${planOfExtra(f.code ?? '')?.unit ?? 'class'}` : '';
  return `${rupees(f.amountPaise)}${per}`;
}

/** What the public is told about an extra class: how many the month includes, and who pays it. */
function extraClassNote(code: string): string | null {
  const plan = planOfExtra(code);
  if (!plan) return null;
  const beyond = plan.months
    ? `the ${plan.classesIncluded} the course includes (${STANDARD_CLASSES_A_MONTH} a month for ${plan.months} months)`
    : `the ${plan.classesIncluded} a month includes`;
  return `Each ${plan.unit} beyond ${beyond}, or each extra hour. For students enrolled on the course; no admission.`;
}

/** A fee charged for one session at a time (womens-self-defence.onsite.batch.session). */
export const isPerSession = (code: string) => /\.session$/.test(code);

function cleanNote(notes: string | null): string | null {
  if (!notes) return null;
  const n = notes
    .replace(/^PROPOSED — not chargeable until approved\.\s*/, '')
    .replace(/^REFUSED BY THE STUDENT RULE:.*$/s, '')
    .trim();
  return n || null;
}

function isHeld(code: string, label: string): boolean {
  return FEE_HOLDS.some((h) => h.code === code && h.label === label);
}

function actionFor(code: string, kind: string, label: string, courses: Map<string, { slug: string; title: string }>): FeeAction {
  if (code.startsWith('delivery.')) return { kind: 'none' };
  // A sponsorship's confirmation is paid against an application, on the package's own page (src/db/sponsorship-applications.ts).
  if (code.startsWith('sponsorship.')) return { kind: 'link', href: '/sponsorship', label: 'Sponsorship packages' };
  if (kind === 'course') {
    const c = courses.get(code);
    return c ? { kind: 'course', href: `/courses/${c.slug}`, title: c.title } : { kind: 'pay', perMonth: false, prepay: true };
  }
  if (DIRECT_KINDS.has(kind) || isAdmission(code) || PROFESSIONAL_CODES.has(code)) return { kind: 'pay', perMonth: isPerMonth(code, label), prepay: false };
  if (kind === 'affiliation') {
    return RENEWAL_BY_CODE.has(code)
      ? { kind: 'link', href: '/affiliation/renew', label: 'Renew online' }
      : { kind: 'link', href: `/affiliate-register?fee=${encodeURIComponent(code)}`, label: 'Apply and pay' };
  }
  if (kind === 'event_entry') return { kind: 'link', href: '/competitions', label: 'Competitions and entries' };
  if (kind === 'membership') return { kind: 'link', href: '/join', label: 'How to join' };
  return { kind: 'none' };
}

/** Published courses by the fee codes they charge (online fee and in-person fee). */
async function courseFeeLinks(db: DB): Promise<Map<string, { slug: string; title: string }>> {
  const out = new Map<string, { slug: string; title: string }>();
  const rows = await db.select({ id: s.courses.id, slug: s.courses.slug, title: s.courses.title, feeCode: s.courses.feeCode })
    .from(s.courses).where(eq(s.courses.status, 'published'));
  for (const r of rows) if (r.feeCode && !out.has(r.feeCode)) out.set(r.feeCode, { slug: r.slug, title: r.title });
  try {
    const { deliveryMap } = await import('@/db/course-delivery');
    const deliveries = await deliveryMap(db, rows.map((r: any) => r.id));
    for (const r of rows) {
      const code = deliveries.get(r.id)?.inPersonFeeCode;
      if (code && !out.has(code)) out.set(code, { slug: r.slug, title: r.title });
    }
  } catch { /* delivery table not migrated: online fee codes are still linked */ }
  return out;
}

/** The register row that decides what the public is told, or null when the code is not shown. */
function decisiveRow(rows: FeeRegisterRow[]): FeeRegisterRow | null {
  if (rows.some((r) => r.refusal || r.state === 'refused')) return null;
  const newest = (xs: FeeRegisterRow[]) => xs.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
  return newest(rows.filter((r) => r.state === 'approved'))
    ?? rows.filter((r) => r.state === 'scheduled').sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0]
    ?? newest(rows.filter((r) => r.state === 'proposed'));
}

/** Every fee, grouped as the office's documents group them. */
export async function publicFeeList(db: DB | null, now: Date = new Date()): Promise<PublicFeeList> {
  let register: FeeRegisterRow[] = [];
  let courses = new Map<string, { slug: string; title: string }>();
  if (db) {
    try { register = await feeRegister(db, now); } catch { register = []; }
    try { courses = await courseFeeLinks(db); } catch { courses = new Map(); }
  }

  const byCode = new Map<string, FeeRegisterRow[]>();
  for (const r of register) {
    const list = byCode.get(r.code) ?? [];
    list.push(r);
    byCode.set(r.code, list);
  }

  const grouped = new Map<string, PublicFee[]>();
  const add = (group: string, fee: PublicFee) => {
    if (fee.amountPaise != null && (!Number.isInteger(fee.amountPaise) || fee.amountPaise <= 0)) return;
    const list = grouped.get(group) ?? [];
    list.push(fee);
    grouped.set(group, list);
  };
  const groupOf = (code: string) =>
    MASTER_BY_CODE.get(code)?.group ?? ADDITION_BY_CODE.get(code)?.group ?? AWAITING_BY_CODE.get(code)?.group
    // A renewal fee sits beside the annual fee it renews.
    ?? (RENEWAL_BY_CODE.has(code) ? MASTER_BY_CODE.get(RENEWAL_BY_CODE.get(code)!.sameAs)?.group : undefined)
    ?? OTHER_GROUP.key;
  const tbc = (reason: TbcReason, base: Omit<PublicFee, 'amountPaise' | 'state' | 'tbc' | 'from' | 'note'>, note: string | null): PublicFee =>
    ({ ...base, amountPaise: null, state: 'to_be_confirmed', tbc: reason, from: null, note });

  for (const [code, rows] of byCode) {
    if (isRetiredFee(code)) continue;
    const row = decisiveRow(rows);
    if (!row) continue;
    // A renewal fee proposed but not yet approved leaves the renewal at the
    // annual fee (added below) — never at "to be confirmed".
    if (RENEWAL_BY_CODE.has(code) && row.state !== 'approved' && row.state !== 'scheduled') continue;
    const base = { code, label: row.label, kind: row.kind, perMonth: isPerMonth(code, row.label), action: actionFor(code, row.kind, row.label, courses) };
    const known = MASTER_BY_CODE.has(code) || ADDITION_BY_CODE.has(code);
    const note = known ? (PUBLIC_NOTES[code] ?? extraClassNote(code)) : cleanNote(row.notes);
    if (row.state === 'proposed') { add(groupOf(code), tbc('proposed', base, note)); continue; }
    if (row.state === 'approved' && isHeld(code, row.label)) { add(groupOf(code), tbc('held', base, HELD_NOTE)); continue; }
    add(groupOf(code), {
      ...base,
      amountPaise: row.amountPaise,
      state: row.state === 'scheduled' ? 'scheduled' : 'payable',
      tbc: null,
      from: row.state === 'scheduled' ? row.effectiveFrom : null,
      note,
    });
  }

  // The office's own documents, for whatever the register does not hold yet.
  for (const m of [...FEE_MASTER, ...FEE_ADDITIONS]) {
    if (byCode.has(m.code) || studentRefusal(m) || isRetiredFee(m.code)) continue;
    byCode.set(m.code, []);   // first document wins (the master before the additions)
    const base = { code: m.code, label: m.label, kind: m.kind, perMonth: isPerMonth(m.code, m.label), action: actionFor(m.code, m.kind, m.label, courses) };
    if (m.status !== 'approved') { add(m.group, tbc('proposed', base, PUBLIC_NOTES[m.code] ?? extraClassNote(m.code))); continue; }
    if (isHeld(m.code, m.label)) { add(m.group, tbc('held', base, HELD_NOTE)); continue; }
    add(m.group, { ...base, amountPaise: m.amountPaise, state: 'opening', tbc: null, from: null, note: PUBLIC_NOTES[m.code] ?? extraClassNote(m.code) });
  }
  for (const a of FEE_AWAITING_FIGURE) {
    if (byCode.has(a.code)) continue;
    add(a.group, tbc('no_figure', { code: a.code, label: a.label, kind: a.kind, perMonth: false, action: actionFor(a.code, a.kind, a.label, courses) }, null));
  }
  // Affiliation renewals: the office's own renewal fee once approved; until
  // then the annual fee for that kind of unit, and the list says so.
  for (const r of RENEWAL_FEES) {
    const group = groupOf(r.sameAs);
    const inGroup = grouped.get(group) ?? [];
    if (inGroup.some((f) => f.code === r.code)) continue;
    const annual = inGroup.find((f) => f.code === r.sameAs);
    if (!annual) continue;
    add(group, {
      code: r.code, label: r.label, kind: 'affiliation', perMonth: false,
      action: actionFor(r.code, 'affiliation', r.label, courses),
      amountPaise: annual.amountPaise, state: annual.state, tbc: annual.tbc, from: annual.from,
      note: 'The same as the annual fee until a renewal fee is set.', sameAs: r.sameAs,
    });
  }

  const order = (code: string): number => {
    // An extra class sits straight after the month it adds to.
    const parent = extraParentOf(code);
    if (parent) return order(parent) + 0.5;
    const i = ORDER.indexOf(code);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const groups: PublicFeeGroup[] = [];
  for (const g of [...FEE_GROUPS, OTHER_GROUP.key]) {
    const fees = grouped.get(g);
    if (!fees?.length) continue;
    fees.sort((a, b) => order(a.code) - order(b.code) || a.label.localeCompare(b.label));
    const info = g === OTHER_GROUP.key ? OTHER_GROUP : GROUP_INFO[g as FeeGroup];
    groups.push({ key: info.key, title: info.title, blurb: info.blurb, fees });
  }

  // An extra class is offered only beside its course. One whose course is not
  // on the list (refused or archived in the register) is not offered either:
  // its "Part of the course" link would lead nowhere (site audit, 30 November
  // 2026: the Yellow Belt extra class pointed at a course page that is 404).
  const listed = new Set(groups.flatMap((g) => g.fees.map((f) => f.code)));
  for (const g of groups) g.fees = g.fees.filter((f) => { const parent = extraParentOf(f.code); return !parent || listed.has(parent); });
  for (let i = groups.length - 1; i >= 0; i--) if (!groups[i].fees.length) groups.splice(i, 1);

  const all = groups.flatMap((g) => g.fees);
  return {
    groups,
    payableCount: all.filter(isPayableNow).length,
    total: all.length,
    registerLoaded: register.length > 0,
    asOf: federationToday(now),
  };
}

/** True when a student can pay this fee today, here or on its course page. */
export function isPayableNow(f: PublicFee): boolean {
  return f.state === 'payable' && f.amountPaise != null && (f.action.kind === 'pay' || f.action.kind === 'course');
}

/** One fee by code, from the same list every surface reads. */
export function findFee(list: PublicFeeList, code: string): PublicFee | null {
  for (const g of list.groups) for (const f of g.fees) if (f.code === code) return f;
  return null;
}

// ─── Programmes ─────────────────────────────────────────────────────────────

/**
 * Which fees each programme on /programs is paid with. Fee CODES, never
 * figures: the price always comes from the list above. Kata and kumite are
 * parts of regular training, not separate subscriptions.
 */
const PROGRAMME_FEES: Record<string, { codes: string[]; note?: string }> = {
  'shotokan karate': { codes: ['training.online.standard.month', 'training.onsite.standard.student-month'] },
  kata: { codes: ['training.online.standard.month'], note: 'Taught within regular training: not a separate fee.' },
  kumite: { codes: ['training.onsite.standard.student-month'], note: 'Taught within regular training: not a separate fee.' },
  'self defence': { codes: ['programme.advanced-self-defence'] },
  'womens training': { codes: ['womens-self-defence.onsite.batch.month', 'womens-self-defence.onsite.one-to-one.month'] },
  children: { codes: ['programme.childrens-karate.month'] },
  'competitive development': { codes: ['wkf.online.batch.month', 'wkf.online.premium.month'] },
  'online academy': { codes: ['training.online.standard.month', 'training.online.premium.month', 'training.online.one-to-one.month'] },
  'dan preparation': { codes: ['programme.dan-preparation', 'grading.dan.shodan'] },
};

export function programmeKey(name: unknown): string {
  return String(name ?? '').toLowerCase().replace(/defense/g, 'defence').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function programmeFees(list: PublicFeeList, name: unknown): { fees: PublicFee[]; note: string | null } {
  const entry = PROGRAMME_FEES[programmeKey(name)];
  if (!entry) return { fees: [], note: null };
  return { fees: entry.codes.map((c) => findFee(list, c)).filter((f): f is PublicFee => !!f), note: entry.note ?? null };
}

/** The anchor of a fee's row on /fees. */
export function feeAnchor(code: string): string {
  return `fee-${code.replace(/[^a-z0-9-]/gi, '-')}`;
}

/**
 * Where a person goes to pay for a fee, and what the button says. A published
 * course is paid on its own page. Otherwise a signed-in person lands on /fees
 * with that fee's review already open (?pay=1): the course, what it includes,
 * how long it runs, how it is paid and the total, then "Confirm and pay" opens
 * the payment window. A visitor registers first with that course chosen, then
 * lands on the same review. (UI/UX audit, November 2026: "Enrol now" went
 * straight to the payment gateway with no summary.)
 */
export function payLink(f: Pick<PublicFee, 'code' | 'action'>, signedIn: boolean): { href: string; label: string } {
  if (f.action.kind === 'course') return { href: f.action.href, label: 'Enrol and pay' };
  const row = `/fees?pay=1#${feeAnchor(f.code)}`;
  return signedIn ? { href: row, label: 'Pay now' } : { href: `/register?next=${encodeURIComponent(row)}`, label: 'Register and pay' };
}

/**
 * The register fees that fit what one person asked for on /start/individual:
 * how they want to train (online, at a centre, one-to-one at home), who for (a
 * young child or anyone else), whether they have trained before, and what for
 * (competition, self-defence). Codes only — every price is the register's. The
 * first fee is the recommendation.
 */
export function individualOffers(list: PublicFeeList | null, answers: Record<string, unknown>): PublicFee[] {
  if (!list) return [];
  const mode = String(answers.mode ?? '');
  const youngChild = answers.participantIs === 'child' && ['4-6', '7-9', '10-12'].includes(String(answers.ageBand ?? ''));
  const beginner = answers.experience === 'none';
  const raw = answers.objectives;
  const objectives = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String);
  const codes: string[] = [];
  if (mode === 'online') {
    codes.push('training.online.standard.month');
    if (beginner) codes.push('course.shotokan.01-taste-the-discipline');
    codes.push('training.online.premium.month', 'training.online.one-to-one.month');
  } else if (mode === 'on_site') {
    codes.push('training.onsite.one-to-one.month');
  } else {
    if (youngChild) codes.push('programme.childrens-karate.month');
    codes.push('training.onsite.standard.student-month', 'training.onsite.premium.student-month');
  }
  if (objectives.includes('competition')) codes.push(mode === 'online' ? 'wkf.online.batch.month' : 'wkf.onsite.batch.student-month');
  if (objectives.includes('self_defence')) codes.push('programme.advanced-self-defence');
  if (objectives.includes('womens')) codes.push('womens-self-defence.onsite.batch.month');
  return [...new Set(codes)].filter(isOfferedTier).map((c) => findFee(list, c)).filter((f): f is PublicFee => !!f);
}

/** Training, courses and programmes a person can enrol in, grouped as the fee list groups them. */
export function courseOffers(list: PublicFeeList | null): Array<{ key: string; title: string; fees: PublicFee[] }> {
  return (list?.groups ?? [])
    // An extra class is part of its course (owner, 29 November 2026), never a course of its own.
    .map((g) => ({ key: g.key, title: g.title, fees: g.fees.filter((f) => (f.kind === 'training' || f.kind === 'course') && !f.code.startsWith('admission.') && !isExtraClassFee(f.code) && isOfferedTier(f.code)) }))
    .filter((g) => g.fees.length > 0);
}

// ─── Paying a fee from the list ─────────────────────────────────────────────

export class FeePaymentError extends Error {
  constructor(public code: string, message: string, public href: string | null = null) {
    super(message);
    this.name = 'FeePaymentError';
  }
}

export function isFeePaymentError(err: unknown): err is FeePaymentError {
  return err instanceof FeePaymentError;
}

export interface FeePaymentInput {
  feeCode: unknown;
  months?: unknown;
  /** For an extra-class fee: how many extra classes (or hours). */
  classes?: unknown;
  name: unknown;
  email: unknown;
  phone: unknown;
  /** The signed-in student's own member record, never one the request names. */
  personId: number | null;
  /** A coupon code the student typed (src/db/offers.ts). Never an amount. */
  coupon?: unknown;
  /**
   * Where the payment was made: MMAKF's fee list (the default) or a programme
   * on karate.net.in, which takes the same fees through the same checkout. Only
   * the order's note says which, for the office.
   */
  site?: 'mmakf' | 'kin';
}

export interface StartedFeePayment {
  /** Coupon or scholarship applied, as the receipt will say it. */
  reductions?: Array<{ label: string; amountPaise: number }>;
  orderId: number;
  orderNo: string;
  totalPaise: number;
  currency: string;
  label: string;
  quantity: number;
  /** What the quantity counts, as the receipt says it. */
  per: 'months' | 'classes' | 'sessions';
  admissionPaise: number;
  prepay: boolean;
  buyerName: string;
  email: string;
  phone: string;
}

const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Contact details checked the way a receipt needs them. Throws FeePaymentError. */
export function payerDetails(input: Pick<FeePaymentInput, 'name' | 'email' | 'phone'>) {
  const name = text(input.name, 120);
  if (name.length < 2) throw new FeePaymentError('name_required', 'Enter the payer\'s full name.');
  const email = text(input.email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) {
    throw new FeePaymentError('email_invalid', 'Enter a valid email address: the receipt is sent there.');
  }
  const phone = text(input.phone, 24).replace(/[\s().-]/g, '');
  if (!/^\+?\d{10,15}$/.test(phone)) {
    throw new FeePaymentError('phone_invalid', 'Enter a mobile number of 10 to 15 digits.');
  }
  return { name, email, phone };
}

/** A paid order of this person already carrying this fee code (a course paid in advance), or null. */
async function paidLineFor(db: DB, personId: number, feeCode: string): Promise<string | null> {
  const rows = await db.select({ orderNo: s.orders.orderNo }).from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(eq(s.orders.personId, personId), eq(s.orderLines.feeCode, feeCode), isNotNull(s.orders.paidAt)))
    .limit(1);
  return rows[0]?.orderNo ?? null;
}

/**
 * Open an order for one fee from the list, priced by createOrder() from the
 * register — this sends no amount. Refused before any order exists: a visitor
 * with no member record, a fee still to be confirmed, a fee paid on its own
 * page, a second admission, a course already paid for.
 */
export async function startFeePayment(db: DB, input: FeePaymentInput, now: Date = new Date()): Promise<StartedFeePayment> {
  const code = text(input.feeCode, 80);
  if (!/^[a-z0-9][a-z0-9.-]{2,79}$/.test(code)) throw new FeePaymentError('unknown_fee', 'Choose a fee from the list.');
  const back = `/fees#${feeAnchor(code)}`;
  if (input.personId == null) {
    throw new FeePaymentError('sign_in_required',
      'Fees are paid by registered students, so every receipt is on the right record. Create your account (one form) or sign in, and you come straight back here.',
      `/register?next=${encodeURIComponent(back)}`);
  }
  const personId = input.personId;
  const payer = payerDetails(input);

  const list = await publicFeeList(db, now);
  const { fee } = await checkFeeForPayment(db, list, personId, code);

  // ── The one-time admission ──
  const admission = await admissionStatus(db, personId, now);
  const inProgress = await admissionInProgress(db, personId, now);
  if (isAdmission(code)) {
    if (!admission.owed) {
      throw new FeePaymentError('admission_not_due', admission.reason === 'paid'
        ? 'Your admission is already paid. It is charged once per student.'
        : 'No admission is due: existing members do not pay it.');
    }
    if (inProgress) {
      throw new FeePaymentError('payment_in_progress', `Order ${inProgress} already carries your admission and is waiting for payment. Finish it, or try again in two hours.`);
    }
  }
  const addAdmission = !isAdmission(code) && !isExtraClassFee(code) && (fee.kind === 'training' || fee.kind === 'course') && admission.owed;
  if (addAdmission && inProgress) {
    throw new FeePaymentError('payment_in_progress', `Order ${inProgress}, which carries your one-time admission, is waiting for payment. Finish it first, or try again in two hours, so the admission is never charged twice.`);
  }

  // ── A course paid before its course page exists: once ──
  const prepay = fee.action.kind === 'pay' && fee.action.prepay;
  await assertNotPrepaidTwice(db, personId, fee);
  const quantity = feeQuantity(fee, { months: input.months, classes: input.classes });

  const lines: any[] = [{ kind: lineKindFor(code, fee.kind), description: fee.label, quantity, feeCode: fee.code, refType: 'fee_list' }];
  if (addAdmission && admission.owed) lines.push(admissionLine(admission.fee.label));

  const coupon = typeof input.coupon === 'string' && input.coupon.trim() ? [input.coupon.trim().slice(0, 40)] : [];
  // Never a replacement payment while an earlier one for the same fee, or the
  // same admission, may have taken money (brief, section 08).
  await assertNoPaymentInFlight(db, { keys: { personId, feeCodes: lines.map((l) => l.feeCode).filter(Boolean) } });
  const order = await createOrder(db, null, { personId, buyerName: payer.name, email: payer.email, phone: payer.phone, lines, discountCodes: coupon });

  const notes = [
    input.site === 'kin' ? 'Paid on karate.net.in, Karate India Network\'s site.' : 'Paid from the public fee list (/fees).',
    prepay ? 'The course is not open yet: the learner is enrolled, without paying again, when it is published.' : null,
  ].filter(Boolean).join(' ');
  await db.update(s.orders).set({ notes }).where(eq(s.orders.id, order.id));

  return {
    orderId: order.id,
    orderNo: order.orderNo,
    totalPaise: Number(order.totalPaise),
    currency: order.currency ?? 'INR',
    label: fee.label,
    reductions: Array.isArray((order as any).reductions) ? (order as any).reductions.map((r: any) => ({ label: r.label, amountPaise: r.amountPaise })) : [],
    quantity,
    per: isExtraClassFee(code) ? (planOfExtra(code)?.unit === 'session' ? 'sessions' : 'classes') : 'months',
    admissionPaise: addAdmission && admission.owed ? admission.fee.amountPaise : 0,
    prepay,
    buyerName: payer.name,
    email: payer.email,
    phone: payer.phone,
  };
}

/**
 * Every check a fee must pass before it is charged to a student, short of the
 * admission: it is on the list, payable today, paid here rather than on its own
 * page, a tier still sold (or one this student already pays for), a premium
 * place the office confirmed, an extra class of a course the student is
 * enrolled on. Used by the single payment (startFeePayment) and by the basket
 * (feeBasketLines), so the two can never disagree. Throws FeePaymentError.
 */
async function checkFeeForPayment(db: DB, list: PublicFeeList, personId: number, code: string): Promise<{ fee: PublicFee; extraOf: string | null }> {
  const fee = findFee(list, code);
  if (!fee) throw new FeePaymentError('unknown_fee', 'That fee is not on the federation\'s fee list.');

  if (fee.action.kind === 'course') {
    throw new FeePaymentError('pay_on_course_page', `This fee is paid when you enrol on ${fee.action.title}.`, fee.action.href);
  }
  if (fee.state !== 'payable' || fee.amountPaise == null) {
    const why = fee.state === 'to_be_confirmed'
      ? 'This fee is still to be confirmed by the federation office, so it cannot be paid yet.'
      : fee.state === 'scheduled'
        ? `This fee takes effect on ${fee.from}.`
        : 'Online payment for this fee is not open yet.';
    throw new FeePaymentError('not_payable', `${why} Nothing has been charged.`);
  }
  if (fee.action.kind !== 'pay') {
    throw new FeePaymentError('pay_elsewhere', fee.action.kind === 'link'
      ? `This fee is paid through its own application: ${fee.action.label.toLowerCase()}.`
      : 'This fee is not paid on its own. Nothing has been charged.', fee.action.kind === 'link' ? fee.action.href : null);
  }

  // ── A tier no longer sold to new students (an in-person premium batch) ──
  // Only a student who has paid for it before may go on paying for it, so a
  // subscription already running is never broken and never re-priced.
  if (!isOfferedTier(code)) {
    const prior = await db.select({ id: s.orderLines.id }).from(s.orderLines)
      .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
      .where(and(eq(s.orders.personId, personId), eq(s.orderLines.feeCode, code), isNotNull(s.orders.paidAt), inArray(s.orders.status, ['paid', 'fulfilled'])))
      .limit(1);
    if (!prior.length) {
      const fam = FAMILIES[tierOf(code)?.family ?? ''];
      throw new FeePaymentError('not_offered', 'Premium batches are taught online. In person, choose the batch or one-to-one. Nothing has been charged.', fam ? `/courses/programmes/${fam.slug}` : '/courses');
    }
  }

  // ── The Women's Self-Defence premium small batch (owner, 28 November 2026) ──
  // Never enrolled automatically: it is paid only with a place the office has
  // confirmed in a batch it approved (src/db/womens-premium.ts).
  if (code.startsWith(PREMIUM_FEE_PREFIX) && !(await hasConfirmedPremiumPlace(db, personId))) {
    throw new FeePaymentError('premium_needs_place', 'The premium small batch is paid once the federation office has confirmed your place in an approved batch. Enquire first. Nothing has been charged.', '/courses/programmes/womens-self-defence/premium');
  }

  // ── An extra class: part of a course the student is enrolled on ──
  // Owner, 29 November 2026: extra classes belong to their course and are paid
  // in its ratio. Only a student who has paid for the course pays for extra
  // classes of it, and they carry no admission.
  const extraOf = extraParentOf(code);
  if (isExtraClassFee(code)) {
    const courseHref = programmeHref(code);
    if (!extraOf) throw new FeePaymentError('not_offered', 'This extra class does not belong to a course on the list. Nothing has been charged.', '/courses');
    const enrolled = await db.select({ id: s.orderLines.id }).from(s.orderLines)
      .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
      .where(and(eq(s.orders.personId, personId), eq(s.orderLines.feeCode, extraOf), isNotNull(s.orders.paidAt), inArray(s.orders.status, ['paid', 'fulfilled'])))
      .limit(1);
    if (!enrolled.length) {
      throw new FeePaymentError('extra_needs_course', 'Extra classes are paid by students enrolled on the course. Pay for the month first; extra classes are added to it. Nothing has been charged.', courseHref);
    }
  }

  return { fee, extraOf };
}

/** A course paid before its course page exists is paid once. */
async function assertNotPrepaidTwice(db: DB, personId: number, fee: PublicFee) {
  if (fee.action.kind !== 'pay' || !fee.action.prepay) return;
  const paid = await paidLineFor(db, personId, fee.code);
  if (paid) throw new FeePaymentError('already_paid', `You have already paid for this programme (order ${paid}). The office confirms your batch and start date; you are enrolled when the course opens.`);
}

/** How many of a fee: months for a monthly fee (1 to 12), classes for an extra class (1 to 31), else one. */
function feeQuantity(fee: PublicFee, input: { months?: unknown; classes?: unknown }): number {
  if (fee.perMonth) {
    const months = input.months == null || input.months === '' ? 1 : Number(input.months);
    if (!Number.isInteger(months) || months < 1 || months > 12) {
      throw new FeePaymentError('bad_months', 'Choose between 1 and 12 months.');
    }
    return months;
  }
  if (isExtraClassFee(fee.code)) {
    const raw = input.classes ?? input.months;
    const classes = raw == null || raw === '' ? 1 : Number(raw);
    if (!Number.isInteger(classes) || classes < 1 || classes > 31) {
      throw new FeePaymentError('bad_classes', 'Choose between 1 and 31 extra classes.');
    }
    return classes;
  }
  return 1;
}

/**
 * Courses and fees from the basket (/checkout), turned into order lines for
 * the signed-in student: each checked exactly as a single payment is, the
 * one-time admission added once when a training or course fee carries it.
 * Owner, 30 November 2026: "things which [are] bought, any courses or any
 * things, [don't] come in [the] cart". Prices are never taken from the
 * basket: createOrder() prices every line from the register.
 */
export async function feeBasketLines(
  db: DB,
  personId: number,
  items: Array<{ feeCode: unknown; count?: unknown }>,
  now: Date = new Date(),
): Promise<{ lines: any[]; admissionPaise: number; prepay: boolean }> {
  if (!items.length) return { lines: [], admissionPaise: 0, prepay: false };
  if (items.length > 20) throw new FeePaymentError('too_many', 'A basket holds at most 20 courses and fees.');
  const list = await publicFeeList(db, now);
  const seen = new Set<string>();
  const lines: any[] = [];
  let admits = false;
  let prepay = false;
  for (const item of items) {
    const code = text(item.feeCode, 80);
    if (!/^[a-z0-9][a-z0-9.-]{2,79}$/.test(code)) throw new FeePaymentError('unknown_fee', 'Choose a fee from the list.');
    if (isAdmission(code)) throw new FeePaymentError('admission_automatic', 'The one-time admission is added by itself, with your first training or course payment.');
    if (seen.has(code)) throw new FeePaymentError('duplicate_fee', 'Each course or fee is in the basket once: change its months or classes instead.');
    seen.add(code);
    const { fee } = await checkFeeForPayment(db, list, personId, code);
    await assertNotPrepaidTwice(db, personId, fee);
    const quantity = feeQuantity(fee, { months: item.count, classes: item.count });
    lines.push({ kind: lineKindFor(code, fee.kind), description: fee.label, quantity, feeCode: fee.code, refType: 'fee_list' });
    if (!isExtraClassFee(code) && (fee.kind === 'training' || fee.kind === 'course')) admits = true;
    if (fee.action.kind === 'pay' && fee.action.prepay) prepay = true;
  }
  let admissionPaise = 0;
  if (admits) {
    const admission = await admissionStatus(db, personId, now);
    if (admission.owed) {
      const inProgress = await admissionInProgress(db, personId, now);
      if (inProgress) {
        throw new FeePaymentError('payment_in_progress', `Order ${inProgress}, which carries your one-time admission, is waiting for payment. Finish it first, or try again in two hours, so the admission is never charged twice.`);
      }
      lines.push(admissionLine(admission.fee.label));
      admissionPaise = admission.fee.amountPaise;
    }
  }
  return { lines, admissionPaise, prepay };
}

/** For /fees and /programs: is this signed-in student owed the admission (shown before they pay)? */
export async function admissionDueFor(db: DB, personId: number | null): Promise<number> {
  const st = await admissionStatus(db, personId);
  return st.owed ? st.fee.amountPaise : 0;
}

export { ADMISSION_CODE };
