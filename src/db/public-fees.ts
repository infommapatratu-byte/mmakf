// The public fee list: every price the federation office has published, and
// how each one is paid.
//
// ONE READ, THREE READERS. /fees (people), /llms.txt (AI answer engines) and the
// Offer markup on /fees (search engines) all come from publicFeeList(), so a
// person, a crawler and an AI summary can never be quoted different figures.
//
// WHERE A FIGURE COMES FROM
//   The fee register (fee_schedule) first: it is what checkout charges.
//   The office's fee master (src/data/fee-master-2026.ts) for any fee the
//   register has not been loaded with yet. The office stated those figures, so
//   they are shown, with the governance the office gave them, and nothing is
//   payable until the register holds the row, because createOrder() reads only
//   the register.
//
// WHAT IS NEVER SHOWN
//   · a fee the student rule refuses: a student is never charged for standing,
//     so printing a price for it would advertise a charge that cannot be made;
//   · an archived fee: it is history, not a price;
//   · any figure that is not a positive whole number of paise.
//
// HOW EACH FEE IS PAID (decided here, once)
//   training, grading, certificate, other  on /fees directly, via startFeePayment()
//   an admission (admission.*)             on /fees directly too, billed as an
//                                          'other' line: paying it admits, it does
//                                          not issue a membership, and a membership
//                                          line with no configured term would be
//                                          parked as a blocked entitlement
//   course                                 on its course page, which enrols the
//                                          learner as it takes the payment. A course
//                                          fee paid anywhere else would be money with
//                                          no enrolment behind it, and
//                                          activateEnrolment() could never match it.
//   membership, affiliation, event entry   through their own application flows
//   delivery charges                       added to the shop order they belong to
//
// A TRAINING MONTH PAID HERE is an order line of kind 'training', so it is
// receipted, reported as training income and visible to the office. The
// right-to-train engine (src/db/training-products.ts) prices from the fee
// framework, not this register, so it records such a line as blocked rather
// than issuing a term. The office places the learner in the batch.

import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { feeRegister, studentRefusal, type FeeRegisterRow } from '@/db/fee-register';
import { createOrder, federationToday } from '@/db/orders';
import { FEE_MASTER, FEE_GROUPS, type FeeGroup } from '@/data/fee-master-2026';

type DB = any;

export type PublicFeeState = 'payable' | 'scheduled' | 'opening' | 'proposed';

export type FeeAction =
  | { kind: 'pay'; perMonth: boolean }
  | { kind: 'course'; href: string; title: string }
  | { kind: 'link'; href: string; label: string }
  | { kind: 'none' };

export interface PublicFee {
  code: string;
  label: string;
  /** The register's kind: training, course, grading, membership… */
  kind: string;
  amountPaise: number;
  state: PublicFeeState;
  /** For a scheduled fee: the date it takes effect. */
  from: string | null;
  perMonth: boolean;
  note: string | null;
  action: FeeAction;
}

export interface PublicFeeGroup {
  key: string;
  title: string;
  blurb: string | null;
  fees: PublicFee[];
}

export interface PublicFeeList {
  groups: PublicFeeGroup[];
  /** Fees a visitor can pay right now, on this page or on a course page. */
  payableCount: number;
  total: number;
  /** False when the register could not be read (or is empty): every figure is then the office's master. */
  registerLoaded: boolean;
  asOf: string;
}

export const STATE_LABEL: Record<PublicFeeState, string> = {
  payable: 'Approved',
  scheduled: 'Approved · starts later',
  opening: 'Approved · online payment opening soon',
  proposed: 'Proposed · not yet payable',
};

const GROUP_INFO: Record<FeeGroup, { key: string; title: string; blurb: string | null }> = {
  '01 Long-term Training': { key: 'training', title: 'Long-term karate training', blurb: 'Monthly training, online or on-site, in a batch or one-to-one.' },
  '02 Academy Courses': { key: 'courses', title: 'Complete Shotokan courses', blurb: 'Structured courses from white belt to Sandan. Paid when you enrol on the course.' },
  '03 WKF Performance': { key: 'wkf', title: 'WKF performance pathway', blurb: 'One integrated long-term programme: kihon, WKF kata and kumite, rules and strategy, conditioning, competition preparation and assessment.' },
  '04 Specialised Programmes': { key: 'programmes', title: 'Specialised programmes', blurb: null },
  '05 Kyu & Dan Grading': { key: 'grading', title: 'Kyu and Dan grading examinations', blurb: 'The examination fee for each grade.' },
  '06 Membership': { key: 'membership', title: 'Membership and registration', blurb: null },
  '07 Affiliation': { key: 'affiliation', title: 'Affiliation', blurb: 'For clubs, schools, colleges, companies and associations.' },
  '08 Tournaments & Events': { key: 'events', title: 'Tournaments, seminars and events', blurb: null },
  '09 Equipment & Certificates': { key: 'certificates', title: 'Certificates and delivery', blurb: null },
};
const OTHER_GROUP = { key: 'other', title: 'Other fees', blurb: null };

const ON_SITE_NOTE = 'On-site batches run where at least 50 paid students train at one location; below that, the group trains online.';

/** What the public is told about a fee from the office's master: the useful facts, none of the governance wording. */
const PUBLIC_NOTES: Record<string, string> = {
  'training.onsite.standard.student-month': ON_SITE_NOTE,
  'training.onsite.premium.student-month': ON_SITE_NOTE,
  'wkf.onsite.batch.student-month': ON_SITE_NOTE,
  'wkf.onsite.premium.student-month': ON_SITE_NOTE,
  'course.shotokan.02-the-black-belt': '54 months. Includes the ₹45,000 online student kit.',
  'course.shotokan.advanced-black-belt': 'Courses 03A and 03B together.',
  'programme.womens-self-defence.12-week': 'A 12-week programme.',
  'delivery.online-belt': 'Added to a shop order when a belt is posted to you. Collecting a belt in person carries no delivery charge.',
};

const MASTER_BY_CODE = new Map(FEE_MASTER.map((m) => [m.code, m]));

/** Paid on /fees itself. Every other kind has a page of its own that takes the payment. */
const DIRECT_KINDS = new Set(['training', 'grading', 'certificate', 'other']);

/** The order-line kind a directly paid fee is billed as. */
const LINE_KIND: Record<string, 'training' | 'grading' | 'certificate' | 'other'> = {
  training: 'training', grading: 'grading', certificate: 'certificate', other: 'other',
};

const isAdmission = (code: string) => code.startsWith('admission.');

function lineKindFor(code: string, kind: string): 'training' | 'grading' | 'certificate' | 'other' {
  return isAdmission(code) ? 'other' : LINE_KIND[kind] ?? 'other';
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

function cleanNote(notes: string | null): string | null {
  if (!notes) return null;
  const n = notes
    .replace(/^PROPOSED — not chargeable until approved\.\s*/, '')
    .replace(/^REFUSED BY THE STUDENT RULE:.*$/s, '')
    .trim();
  return n || null;
}

function actionFor(code: string, kind: string, label: string, courses: Map<string, { slug: string; title: string }>): FeeAction {
  if (code.startsWith('delivery.')) return { kind: 'none' };
  if (kind === 'course') {
    const c = courses.get(code);
    return c ? { kind: 'course', href: `/courses/${c.slug}`, title: c.title } : { kind: 'none' };
  }
  if (DIRECT_KINDS.has(kind) || isAdmission(code)) return { kind: 'pay', perMonth: isPerMonth(code, label) };
  if (kind === 'affiliation') return { kind: 'link', href: '/affiliation', label: 'How affiliation works' };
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

const STATE_OF_REGISTER: Record<string, PublicFeeState> = { approved: 'payable', scheduled: 'scheduled', proposed: 'proposed' };

/** Every published fee, grouped as the office's master groups them. */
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
    if (!Number.isInteger(fee.amountPaise) || fee.amountPaise <= 0) return;
    const list = grouped.get(group) ?? [];
    list.push(fee);
    grouped.set(group, list);
  };

  for (const [code, rows] of byCode) {
    const row = decisiveRow(rows);
    if (!row) continue;
    const master = MASTER_BY_CODE.get(code);
    const state = STATE_OF_REGISTER[row.state];
    add(master?.group ?? OTHER_GROUP.key, {
      code,
      label: row.label,
      kind: row.kind,
      amountPaise: row.amountPaise,
      state,
      from: state === 'scheduled' ? row.effectiveFrom : null,
      perMonth: isPerMonth(code, row.label),
      note: master ? (PUBLIC_NOTES[code] ?? null) : cleanNote(row.notes),
      action: actionFor(code, row.kind, row.label, courses),
    });
  }

  // The office's own figures for anything the register does not hold yet.
  for (const m of FEE_MASTER) {
    if (byCode.has(m.code) || studentRefusal(m)) continue;
    add(m.group, {
      code: m.code,
      label: m.label,
      kind: m.kind,
      amountPaise: m.amountPaise,
      state: m.status === 'approved' ? 'opening' : 'proposed',
      from: null,
      perMonth: isPerMonth(m.code, m.label),
      note: PUBLIC_NOTES[m.code] ?? null,
      action: actionFor(m.code, m.kind, m.label, courses),
    });
  }

  const order = (code: string) => {
    const i = FEE_MASTER.findIndex((m) => m.code === code);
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

  const all = groups.flatMap((g) => g.fees);
  return {
    groups,
    payableCount: all.filter(isPayableNow).length,
    total: all.length,
    registerLoaded: register.length > 0,
    asOf: federationToday(now),
  };
}

/** True when a visitor can pay this fee today, here or on its course page. */
export function isPayableNow(f: PublicFee): boolean {
  return f.state === 'payable' && (f.action.kind === 'pay' || f.action.kind === 'course');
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
  name: unknown;
  email: unknown;
  phone: unknown;
  /** The student, when somebody else (a parent) is paying. */
  forName?: unknown;
  memberId?: unknown;
  /** The signed-in payer's own linked member record, never one the request names. */
  personId?: number | null;
}

export interface StartedFeePayment {
  orderId: number;
  orderNo: string;
  totalPaise: number;
  currency: string;
  label: string;
  quantity: number;
  buyerName: string;
  email: string;
  phone: string;
}

const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Contact details checked the way a receipt needs them. Throws FeePaymentError. */
export function payerDetails(input: Pick<FeePaymentInput, 'name' | 'email' | 'phone' | 'forName' | 'memberId'>) {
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
  const forName = text(input.forName, 120) || null;
  const memberId = text(input.memberId, 40).replace(/[^A-Za-z0-9-]/g, '').toUpperCase() || null;
  return { name, email, phone, forName, memberId };
}

/**
 * Open an order for one fee from the list, priced by createOrder() from the
 * register. Nothing here sets an amount. A proposed fee, a fee not yet in the
 * register, or a fee paid on its own page is refused before any order exists.
 */
export async function startFeePayment(db: DB, input: FeePaymentInput, now: Date = new Date()): Promise<StartedFeePayment> {
  const code = text(input.feeCode, 80);
  if (!/^[a-z0-9][a-z0-9.-]{2,79}$/.test(code)) throw new FeePaymentError('unknown_fee', 'Choose a fee from the list.');
  const payer = payerDetails(input);

  const list = await publicFeeList(db, now);
  const fee = list.groups.flatMap((g) => g.fees).find((f) => f.code === code);
  if (!fee) throw new FeePaymentError('unknown_fee', 'That fee is not on the federation\'s fee list.');

  // The course page first: it enrols as it charges, and says itself when its fee
  // is not yet confirmed. Then whether the fee can be charged at all, and only
  // then where else it is paid — so a proposed fee is always called proposed.
  if (fee.action.kind === 'course') {
    throw new FeePaymentError('pay_on_course_page', `This fee is paid when you enrol on ${fee.action.title}.`, fee.action.href);
  }
  if (fee.state !== 'payable') {
    const why = fee.state === 'proposed'
      ? 'This fee is proposed and has not been approved, so it cannot be paid yet.'
      : fee.state === 'scheduled'
        ? `This fee takes effect on ${fee.from}.`
        : 'Online payment for this fee is not open yet.';
    throw new FeePaymentError('not_payable', `${why} Nothing has been charged.`);
  }
  if (fee.action.kind !== 'pay') {
    throw new FeePaymentError('pay_elsewhere', fee.action.kind === 'link'
      ? `This fee is paid through its own application: ${fee.action.label.toLowerCase()}.`
      : fee.kind === 'course'
        ? 'This course fee is paid when you enrol, and enrolment opens when the office publishes the course. Nothing has been charged.'
        : 'This fee is not paid on its own. Nothing has been charged.', fee.action.kind === 'link' ? fee.action.href : null);
  }

  let quantity = 1;
  if (fee.perMonth) {
    const months = input.months == null || input.months === '' ? 1 : Number(input.months);
    if (!Number.isInteger(months) || months < 1 || months > 12) {
      throw new FeePaymentError('bad_months', 'Choose between 1 and 12 months.');
    }
    quantity = months;
  }

  const order = await createOrder(db, null, {
    personId: input.personId ?? null,
    buyerName: payer.name,
    email: payer.email,
    phone: payer.phone,
    lines: [{
      kind: lineKindFor(fee.code, fee.kind),
      description: fee.label,
      quantity,
      feeCode: fee.code,
      refType: 'fee_list',
    }],
  });

  const notes = [
    'Paid from the public fee list (/fees).',
    payer.forName ? `For: ${payer.forName}.` : null,
    payer.memberId ? `Member ID: ${payer.memberId}.` : null,
  ].filter(Boolean).join(' ');
  await db.update(s.orders).set({ notes }).where(eq(s.orders.id, order.id));

  return {
    orderId: order.id,
    orderNo: order.orderNo,
    totalPaise: Number(order.totalPaise),
    currency: order.currency ?? 'INR',
    label: fee.label,
    quantity,
    buyerName: payer.name,
    email: payer.email,
    phone: payer.phone,
  };
}
