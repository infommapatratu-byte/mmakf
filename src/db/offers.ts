// Coupons and scholarships on a member's own payments.
//
// COUPONS are marketing: a code the office publishes ("WELCOME10"), a
// percentage or a rupee amount off, for a scope (training, courses, the shop,
// admission…), with dates and caps. They are stored in the discount tables of
// drizzle/0018 under one policy, MMAKF-COUPONS: one rule and one code each.
//
// SCHOLARSHIPS are awards to one student: merit, need, sports, sibling or
// other, a percentage or a fixed amount off each training or course payment,
// for a period. They are stored in the concession tables of drizzle/0018: a
// policy per type and an approved application per award. They are CONFIDENTIAL
// by default — the reason for an award is never shown at checkout or on a
// receipt, and nothing on the public site advertises the need-based kind.
//
// THE SAME RULE AS THE DISCOUNT ENGINE: a buyer may hand in a CODE, never an
// amount. Every reduction is computed here from rows only an authorised officer
// can have written, and createOrder() records what it applied on the order.
//
// No coupon or scholarship ships with the system. The office creates them on
// /admin/offers; until it does, nothing here reduces anything.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { allocateFederationId, writeAudit } from './federation';
import { formatINR } from './orders';

type DB = any;
interface Ctx { principal: Principal }

export class OfferError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'OfferError';
  }
}

export const COUPON_SCOPES = {
  all: 'Everything except admission',
  fees: 'Fees, training and courses (not the shop)',
  training: 'Monthly training',
  courses: 'Courses',
  shop: 'Shop',
  admission: 'Admission',
} as const;
export type CouponScope = keyof typeof COUPON_SCOPES;

export const SCHOLARSHIP_TYPES = {
  merit: { title: 'Merit scholarship', category: 'other' },
  need: { title: 'Need-based scholarship', category: 'hardship' },
  sports: { title: 'Sports scholarship', category: 'other' },
  sibling: { title: 'Sibling scholarship', category: 'sibling' },
  other: { title: 'Scholarship', category: 'other' },
} as const;
export type ScholarshipType = keyof typeof SCHOLARSHIP_TYPES;

const COUPON_POLICY = 'MMAKF-COUPONS';
const scholarshipPolicyCode = (t: ScholarshipType) => `MMAKF-SCHOLARSHIP-${t.toUpperCase()}`;
const typeOfPolicyCode = (code: string): ScholarshipType | null => {
  const m = /^MMAKF-SCHOLARSHIP-([A-Z]+)$/.exec(code);
  const t = m?.[1]?.toLowerCase();
  return t && t in SCHOLARSHIP_TYPES ? (t as ScholarshipType) : null;
};

/** A line as createOrder prices it. */
export interface PricedLine { kind: string; feeCode?: string | null; totalPaise: number; variantId?: number | null; quantity?: number }
export interface AppliedReduction {
  /** upgrade_credit: a course already paid for, counted towards the course that contains it (src/db/course-upgrades.ts). */
  kind: 'coupon' | 'scholarship' | 'upgrade_credit';
  /** What the buyer and the receipt see: "Coupon WELCOME10", "Scholarship". */
  label: string;
  amountPaise: number;
  codeId?: number;
  code?: string;
  applicationId?: number;
  ref?: string;
  /** upgrade_credit: the course fee the credit comes from. */
  fromFeeCode?: string;
}

const isAdmission = (l: PricedLine) => String(l.feeCode ?? '').startsWith('admission.');
/** Training and courses: what a scholarship pays towards. */
const isTuition = (l: PricedLine) => !isAdmission(l) && (l.kind === 'training' || l.kind === 'course' || l.kind === 'program');

export function lineInScope(scope: CouponScope, l: PricedLine): boolean {
  if (scope === 'admission') return isAdmission(l);
  if (isAdmission(l) || l.kind === 'donation') return false;
  switch (scope) {
    case 'all': return true;
    case 'shop': return l.kind === 'product';
    case 'training': return l.kind === 'training';
    case 'courses': return l.kind === 'course' || l.kind === 'program';
    case 'fees': return l.kind !== 'product';
    default: return false;
  }
}

/** A percentage (parts per million) or a fixed amount off a base, capped, never more than the base. */
export function reductionOn(base: number, r: { basis: string; percentPpm?: number | null; amountMinor?: number | null; maxReductionMinor?: number | null }): number {
  if (base <= 0) return 0;
  let off = r.basis === 'percentage'
    ? Math.floor((base * Number(r.percentPpm ?? 0)) / 1_000_000)
    : Number(r.amountMinor ?? 0);
  if (r.maxReductionMinor != null) off = Math.min(off, Number(r.maxReductionMinor));
  return Math.max(0, Math.min(off, base));
}

const today = (now: Date) => now.toISOString().slice(0, 10);
export const normaliseCouponCode = (raw: unknown): string | null => {
  const c = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z0-9][A-Z0-9-]{2,29}$/.test(c) ? c : null;
};

/** Orders a coupon is still held by: paid, or waiting for payment and not yet expired. */
const LIVE_ORDER = sql`(${s.orders.status} in ('paid','fulfilled','partially_refunded') or (${s.orders.status} in ('draft','awaiting_payment') and (${s.orders.expiresAt} is null or ${s.orders.expiresAt} > now())))`;

/**
 * What reduces an order before it is created: the buyer's active scholarship
 * (training and courses) and at most one coupon. When both apply and the
 * coupon is not marked to combine, the larger of the two is used. Reads only;
 * createOrder() records the result.
 */
export async function orderReductions(
  db: DB,
  input: { personId: number | null; email?: string | null; lines: PricedLine[]; codes?: string[]; now?: Date },
): Promise<{ applied: AppliedReduction[]; totalPaise: number; refused: string[]; notes: string[] }> {
  const now = input.now ?? new Date();
  const refused: string[] = [];
  const notes: string[] = [];
  const lines = input.lines;

  // ── Upgrade credit ──
  // What the learner already paid for a course this one contains is counted
  // first: it is their money, not a discount, so it always applies and always
  // combines (src/db/course-upgrades.ts). Worked out from their paid orders.
  const credits: AppliedReduction[] = [];
  if (input.personId != null) {
    const { upgradeCreditFor } = await import('./course-upgrades');
    for (const l of lines) {
      if (!l.feeCode || l.kind !== 'course') continue;
      const c = await upgradeCreditFor(db, input.personId, l.feeCode, now);
      if (c && c.availablePaise > 0) {
        credits.push({ kind: 'upgrade_credit', label: `Already paid for ${c.fromLabel}`, amountPaise: Math.min(c.availablePaise, l.totalPaise), fromFeeCode: c.upgrade.from });
      }
    }
  }
  const credited = credits.reduce((a, r) => a + r.amountPaise, 0);

  // ── Scholarship ──
  let scholarship: AppliedReduction | null = null;
  if (input.personId != null) {
    const base = Math.max(0, lines.filter(isTuition).reduce((a, l) => a + l.totalPaise, 0) - credited);
    if (base > 0) {
      const awards = await db.select({ app: s.concessionApplications, policyCode: s.concessionPolicies.code })
        .from(s.concessionApplications)
        .innerJoin(s.concessionPolicies, eq(s.concessionPolicies.id, s.concessionApplications.policyId))
        .where(and(eq(s.concessionApplications.personId, input.personId), eq(s.concessionApplications.status, 'approved')))
        .orderBy(desc(s.concessionApplications.id));
      for (const { app, policyCode } of awards) {
        if (!typeOfPolicyCode(policyCode)) continue;
        if (app.validFrom && String(app.validFrom) > today(now)) continue;
        if (app.validTo && String(app.validTo) < today(now)) continue;
        const off = reductionOn(base, { basis: app.awardedBasis, percentPpm: app.awardedPercentPpm, amountMinor: app.awardedAmountMinor, maxReductionMinor: app.awardedMaxReductionMinor });
        if (off > (scholarship?.amountPaise ?? 0)) scholarship = { kind: 'scholarship', label: 'Scholarship', amountPaise: off, applicationId: app.id, ref: app.ref };
      }
    }
  }

  // ── Coupon (one) ──
  let coupon: (AppliedReduction & { stackable: boolean }) | null = null;
  const wanted = [...new Set((input.codes ?? []).map(normaliseCouponCode).filter((c): c is string => !!c))];
  for (const raw of input.codes ?? []) if (raw && !normaliseCouponCode(raw)) refused.push(`"${String(raw).slice(0, 30)}" is not a coupon code.`);
  if (wanted.length > 1) refused.push('One coupon per payment.');
  const code = wanted[0];
  if (code) {
    const [row] = await db.select({ c: s.discountCodes, r: s.discountRules, p: s.discountPolicies })
      .from(s.discountCodes)
      .innerJoin(s.discountRules, eq(s.discountRules.id, s.discountCodes.ruleId))
      .innerJoin(s.discountPolicies, eq(s.discountPolicies.id, s.discountRules.policyId))
      .where(and(eq(s.discountCodes.code, code), eq(s.discountPolicies.code, COUPON_POLICY)))
      .limit(1);
    const why = await couponRefusal(db, row, { personId: input.personId, email: input.email ?? null, now });
    if (why) refused.push(`${code}: ${why}`);
    else {
      const scope = (row.r.conditions?.scope ?? 'all') as CouponScope;
      const base = lines.filter((l) => lineInScope(scope, l)).reduce((a, l) => a + l.totalPaise, 0);
      if (base === 0) refused.push(`${code}: it does not apply to anything in this payment (${COUPON_SCOPES[scope] ?? scope}).`);
      else if (row.r.minSubtotalMinor != null && base < row.r.minSubtotalMinor) refused.push(`${code}: it needs at least ${formatINR(row.r.minSubtotalMinor)} of ${COUPON_SCOPES[scope]?.toLowerCase() ?? 'eligible items'}.`);
      else {
        let off = reductionOn(base, row.r);
        // THE MARGIN FLOOR (owner's brief, 12 November 2026: "Do not let
        // discounts automatically reduce products below the approved margin
        // floor"). A product whose minimum selling price the office has set
        // can give up at most its price above that minimum; the coupon is cut
        // to what the lines can give, and the buyer is told so.
        const room = await couponRoom(db, lines.filter((l) => lineInScope(scope, l)));
        if (off > room) {
          notes.push(`${code} was limited to ${formatINR(room)}: some items cannot be sold below their minimum price.`);
          off = room;
        }
        if (off > 0) coupon = { kind: 'coupon', label: `Coupon ${code}`, code, codeId: row.c.id, amountPaise: off, stackable: !!row.r.stackable };
        else if (room === 0) refused.push(`${code}: the items in this payment are already at their lowest price.`);
      }
    }
  }

  let applied: AppliedReduction[] = [];
  if (scholarship && coupon && !coupon.stackable) {
    applied = [coupon.amountPaise > scholarship.amountPaise ? coupon : scholarship];
    // Not a refusal: the buyer pays less than the coupon alone would give.
    if (applied[0] === scholarship) notes.push(`${coupon.code} was not used: your scholarship gives more on this payment, and the two do not combine.`);
  } else {
    applied = [scholarship, coupon].filter((x): x is AppliedReduction & any => !!x);
  }
  applied = [...credits, ...applied.map(({ stackable, ...a }: any) => a)];
  return { applied, totalPaise: applied.reduce((a, r) => a + r.amountPaise, 0), refused, notes };
}

/** How much a coupon may take off these lines without selling a product below its minimum price. */
async function couponRoom(db: DB, lines: PricedLine[]): Promise<number> {
  let room = 0;
  for (const l of lines) {
    if (l.variantId == null) { room += l.totalPaise; continue; }
    const [p] = await db.select({ min: s.products.minPricePaise }).from(s.productVariants)
      .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
      .where(eq(s.productVariants.id, l.variantId)).limit(1);
    if (p?.min == null) { room += l.totalPaise; continue; }
    let floor = 0;
    for (let i = 0; i < (l.quantity ?? 1); i++) floor += p.min;
    room += Math.max(0, l.totalPaise - floor);
  }
  return room;
}

async function couponRefusal(db: DB, row: any, ctx: { personId: number | null; email: string | null; now: Date }): Promise<string | null> {
  if (!row) return 'that is not a coupon the federation has issued.';
  if (row.c.status !== 'active') return 'this coupon is not active.';
  if (row.c.validFrom && new Date(row.c.validFrom) > ctx.now) return 'this coupon has not started yet.';
  if (row.c.validTo && new Date(row.c.validTo) < ctx.now) return 'this coupon has ended.';
  if (row.c.maxRedemptions != null) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.discountRedemptions)
      .innerJoin(s.orders, eq(s.orders.id, s.discountRedemptions.orderId))
      .where(and(eq(s.discountRedemptions.codeId, row.c.id), LIVE_ORDER));
    if (Number(n) + Number(row.c.redeemedCount ?? 0) >= row.c.maxRedemptions) return 'this coupon has been fully used.';
  }
  if (row.c.maxPerSubject != null) {
    // The same student: their member record. Only an order with no member
    // record (a shop order placed without signing in) is matched on its email,
    // because a parent's email is shared by every child they pay for.
    const email = String(ctx.email ?? '').trim().toLowerCase();
    const who = ctx.personId != null ? eq(s.orders.personId, ctx.personId)
      : email ? and(sql`${s.orders.personId} is null`, sql`lower(${s.orders.email}) = ${email}`) : null;
    if (!who) return 'sign in, or give your email, to use this coupon.';
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.discountRedemptions)
      .innerJoin(s.orders, eq(s.orders.id, s.discountRedemptions.orderId))
      .where(and(eq(s.discountRedemptions.codeId, row.c.id), who, LIVE_ORDER));
    if (Number(n) >= row.c.maxPerSubject) return 'you have already used this coupon.';
  }
  return null;
}

/** Record the coupon against the order it reduced (inside createOrder's work). */
export async function recordOrderReductions(db: DB, orderId: number, personId: number | null, applied: AppliedReduction[]) {
  for (const r of applied) {
    if (r.kind !== 'coupon' || !r.codeId) continue;
    await db.insert(s.discountRedemptions).values({ codeId: r.codeId, orderId, personId, amountMinor: r.amountPaise });
  }
}

// ─── The office ─────────────────────────────────────────────────────────────

const rupees = (v: unknown, field: string): number | null => {
  const t = String(v ?? '').trim().replace(/[₹,\s]/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new OfferError('invalid', `${field} must be an amount in rupees.`);
  return Math.round(Number(t) * 100);
};
const percent = (v: unknown): number | null => {
  const t = String(v ?? '').trim().replace('%', '');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n > 100) throw new OfferError('invalid', 'The percentage must be more than 0 and at most 100.');
  return Math.round(n * 10_000);
};
const dateOrNull = (v: unknown, field: string): string | null => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) throw new OfferError('invalid', `${field} must be a date.`);
  return t;
};
/** "10%" or "₹500": exactly one of the two. */
function basisOf(input: Record<string, unknown>) {
  const pct = percent(input.percent);
  const amt = rupees(input.amountRupees, 'The amount off');
  if ((pct == null) === (amt == null)) throw new OfferError('invalid', 'Give either a percentage or a rupee amount off, not both.');
  if (amt != null && amt <= 0) throw new OfferError('invalid', 'The amount off must be more than zero.');
  return pct != null ? { basis: 'percentage', percentPpm: pct, amountMinor: null } : { basis: 'fixed_amount', percentPpm: null, amountMinor: amt };
}

async function couponPolicyId(db: DB, userId: number | null): Promise<number> {
  const [p] = await db.select({ id: s.discountPolicies.id }).from(s.discountPolicies).where(eq(s.discountPolicies.code, COUPON_POLICY)).limit(1);
  if (p) return p.id;
  const [n] = await db.insert(s.discountPolicies).values({
    code: COUPON_POLICY, title: 'Coupons for members (marketing)', version: 1, status: 'published',
    notes: 'Each coupon is one rule and one code, created on /admin/offers.', createdByUserId: userId, publishedAt: new Date(), publishedByUserId: userId,
  }).onConflictDoNothing().returning({ id: s.discountPolicies.id });
  if (n) return n.id;
  const [again] = await db.select({ id: s.discountPolicies.id }).from(s.discountPolicies).where(eq(s.discountPolicies.code, COUPON_POLICY)).limit(1);
  return again.id;
}

export async function createCoupon(db: DB, ctx: Ctx, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'feeframework:write');
  const code = normaliseCouponCode(input.code);
  if (!code) throw new OfferError('invalid', 'The code must be 3 to 30 letters, digits or hyphens.');
  const label = String(input.label ?? '').trim().slice(0, 120) || code;
  const scope = String(input.scope ?? 'all') as CouponScope;
  if (!(scope in COUPON_SCOPES)) throw new OfferError('invalid', 'Choose what the coupon applies to.');
  const b = basisOf(input);
  const maxOff = rupees(input.maxOffRupees, 'The most it may take off');
  const minSpend = rupees(input.minSpendRupees, 'The minimum spend');
  const from = dateOrNull(input.validFrom, 'The start date');
  const to = dateOrNull(input.validTo, 'The end date');
  if (from && to && to < from) throw new OfferError('invalid', 'The coupon ends before it starts.');
  const maxUses = String(input.maxUses ?? '').trim() ? Number(input.maxUses) : null;
  const perPerson = String(input.perPerson ?? '').trim() ? Number(input.perPerson) : null;
  for (const [n, v] of [['Total uses', maxUses], ['Uses per person', perPerson]] as const) {
    if (v != null && !(Number.isInteger(v) && v > 0 && v <= 1_000_000)) throw new OfferError('invalid', `${n} must be a whole number above zero.`);
  }
  const userId = ctx.principal.userId ?? null;

  const [dupe] = await db.select({ id: s.discountCodes.id }).from(s.discountCodes).where(eq(s.discountCodes.code, code)).limit(1);
  if (dupe) throw new OfferError('duplicate', `${code} is already in use.`);

  const created = await db.transaction(async (tx: DB) => {
    const policyId = await couponPolicyId(tx, userId);
    const [rule] = await tx.insert(s.discountRules).values({
      policyId, code, label, basis: b.basis, stage: 'after_tax', amountMinor: b.amountMinor, percentPpm: b.percentPpm,
      maxReductionMinor: maxOff, minSubtotalMinor: minSpend, conditions: { scope, offer: 'coupon' },
      stackable: input.stackable === 'on' || input.stackable === true,
    }).returning();
    const [row] = await tx.insert(s.discountCodes).values({
      ruleId: rule.id, code, status: 'active',
      validFrom: from ? new Date(`${from}T00:00:00+05:30`) : null,
      validTo: to ? new Date(`${to}T23:59:59.999+05:30`) : null,
      maxRedemptions: maxUses, maxPerSubject: perPerson, issuedByUserId: userId,
      notes: String(input.notes ?? '').trim().slice(0, 500) || null,
    }).returning();
    await writeAudit(tx, ctx as any, { entityType: 'discount_code', entityId: row.id, action: 'create', newValue: { code, label, scope, ...b, maxOff, minSpend, from, to, maxUses, perPerson } });
    return row;
  });
  // Security phase 3: a new coupon takes money off every order that uses it, so
  // it alerts the office at once (src/db/security-events.ts).
  const { recordSecurityEvent } = await import('@/db/security-events');
  await recordSecurityEvent(db, {
    kind: 'discount_created', severity: 'high', userId: userId ?? null, ip: (ctx as any)?.ip ?? null,
    detail: { code, scope, basis: b.basis, percentPpm: b.percentPpm ?? null, amountMinor: b.amountMinor ?? null, maxUses: maxUses ?? null },
  });
  return created;
}

export async function setCouponStatus(db: DB, ctx: Ctx, codeId: number, status: 'active' | 'suspended') {
  assertCanAnywhere(ctx.principal, 'feeframework:write');
  const [row] = await db.select().from(s.discountCodes).where(eq(s.discountCodes.id, codeId)).limit(1);
  if (!row) throw new OfferError('not_found', 'No such coupon.');
  await db.update(s.discountCodes).set({ status, updatedAt: new Date() }).where(eq(s.discountCodes.id, codeId));
  await writeAudit(db, ctx as any, { entityType: 'discount_code', entityId: codeId, action: 'update', oldValue: { status: row.status }, newValue: { status } });
}

export async function listCoupons(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'feeframework:read');
  const rows = await db.select({ c: s.discountCodes, r: s.discountRules })
    .from(s.discountCodes)
    .innerJoin(s.discountRules, eq(s.discountRules.id, s.discountCodes.ruleId))
    .innerJoin(s.discountPolicies, eq(s.discountPolicies.id, s.discountRules.policyId))
    .where(eq(s.discountPolicies.code, COUPON_POLICY))
    .orderBy(desc(s.discountCodes.id));
  const ids = rows.map((x: any) => x.c.id);
  const used = ids.length ? await db.select({ codeId: s.discountRedemptions.codeId, n: sql<number>`count(*)::int`, off: sql<number>`coalesce(sum(${s.discountRedemptions.amountMinor}),0)::int` })
    .from(s.discountRedemptions).innerJoin(s.orders, eq(s.orders.id, s.discountRedemptions.orderId))
    .where(and(inArray(s.discountRedemptions.codeId, ids), sql`${s.orders.paidAt} is not null`))
    .groupBy(s.discountRedemptions.codeId) : [];
  const byId = new Map(used.map((u: any) => [u.codeId, u]));
  return rows.map((x: any) => ({ ...x.c, rule: x.r, scope: (x.r.conditions?.scope ?? 'all') as CouponScope, paidUses: Number((byId.get(x.c.id) as any)?.n ?? 0), paidOffPaise: Number((byId.get(x.c.id) as any)?.off ?? 0) }));
}

async function scholarshipPolicyId(db: DB, type: ScholarshipType, userId: number | null): Promise<number> {
  const code = scholarshipPolicyCode(type);
  const [p] = await db.select({ id: s.concessionPolicies.id }).from(s.concessionPolicies).where(eq(s.concessionPolicies.code, code)).limit(1);
  if (p) return p.id;
  const t = SCHOLARSHIP_TYPES[type];
  const [n] = await db.insert(s.concessionPolicies).values({
    code, title: t.title, version: 1, status: 'published', category: t.category,
    // The policy is the kind; each award sets its own amount (up to the whole fee).
    basis: 'percentage', percentPpm: 1_000_000, stage: 'after_tax',
    requiresEvidence: false, confidential: true,
    notes: 'Awards are made by the office on /admin/offers. Not advertised.',
    createdByUserId: userId, publishedAt: new Date(), publishedByUserId: userId,
  }).onConflictDoNothing().returning({ id: s.concessionPolicies.id });
  if (n) return n.id;
  const [again] = await db.select({ id: s.concessionPolicies.id }).from(s.concessionPolicies).where(eq(s.concessionPolicies.code, code)).limit(1);
  return again.id;
}

async function personByRef(db: DB, ref: unknown) {
  const r = String(ref ?? '').trim();
  if (!r) throw new OfferError('invalid', 'Give the student\'s member ID or email.');
  const where = r.includes('@') ? sql`lower(${s.persons.email}) = ${r.toLowerCase()}` : eq(s.persons.federationId, r.toUpperCase());
  const rows = await db.select({ id: s.persons.id, fullName: s.persons.fullName, federationId: s.persons.federationId, email: s.persons.email }).from(s.persons).where(where).limit(2);
  if (rows.length === 0) throw new OfferError('not_found', 'No member record matches that member ID or email.');
  if (rows.length > 1) throw new OfferError('ambiguous', 'More than one member has that email; use the member ID.');
  return rows[0];
}
export { personByRef };

export async function awardScholarship(db: DB, ctx: Ctx, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'concession:decide');
  const userId = ctx.principal.userId;
  if (userId == null) throw new OfferError('forbidden', 'A scholarship is awarded by a named officer: sign in with your own account.');
  const type = String(input.type ?? '') as ScholarshipType;
  if (!(type in SCHOLARSHIP_TYPES)) throw new OfferError('invalid', 'Choose the kind of scholarship.');
  const person = await personByRef(db, input.member);
  const b = basisOf(input);
  const maxOff = rupees(input.maxOffRupees, 'The most it may take off');
  const from = dateOrNull(input.validFrom, 'The start date') ?? today(new Date());
  const to = dateOrNull(input.validTo, 'The end date');
  if (!to) throw new OfferError('invalid', 'Give the date the scholarship ends; it can be renewed.');
  if (to < from) throw new OfferError('invalid', 'The scholarship ends before it starts.');
  const reason = String(input.reason ?? '').trim().slice(0, 1000);
  if (reason.length < 5) throw new OfferError('invalid', 'Write the reason for the award (kept private to the office).');

  return db.transaction(async (tx: DB) => {
    const policyId = await scholarshipPolicyId(tx, type, userId);
    const ref = await allocateFederationId(tx, 'CON', new Date().getUTCFullYear());
    const [app] = await tx.insert(s.concessionApplications).values({
      ref, policyId, personId: person.id, status: 'approved',
      statedCircumstance: reason, submittedByUserId: userId, submittedAt: new Date(),
      validFrom: from, validTo: to,
      awardedBasis: b.basis, awardedAmountMinor: b.amountMinor, awardedPercentPpm: b.percentPpm,
      awardedMaxReductionMinor: maxOff, awardedStage: 'after_tax', decidedAt: new Date(), confidential: true,
    }).returning();
    await tx.insert(s.concessionApprovals).values({ applicationId: app.id, decision: 'approved', decidedByUserId: userId, reason, authority: 'Awarded by the federation office (/admin/offers)' });
    await writeAudit(tx, ctx as any, { entityType: 'concession_application', entityId: app.id, action: 'approve', newValue: { ref, type, personId: person.id, ...b, maxOff, from, to } });
    return { ...app, person };
  });
}

export async function endScholarship(db: DB, ctx: Ctx, applicationId: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'concession:decide');
  const userId = ctx.principal.userId;
  if (userId == null) throw new OfferError('forbidden', 'Sign in with your own account.');
  const why = String(reason ?? '').trim().slice(0, 1000);
  if (why.length < 3) throw new OfferError('invalid', 'Give the reason for ending it.');
  const [app] = await db.select().from(s.concessionApplications).where(eq(s.concessionApplications.id, applicationId)).limit(1);
  if (!app || app.status !== 'approved') throw new OfferError('not_found', 'No active scholarship with that number.');
  await db.transaction(async (tx: DB) => {
    await tx.update(s.concessionApplications).set({ status: 'revoked', updatedAt: new Date() }).where(eq(s.concessionApplications.id, applicationId));
    await tx.insert(s.concessionApprovals).values({ applicationId, decision: 'revoked', decidedByUserId: userId, reason: why });
    await writeAudit(tx, ctx as any, { entityType: 'concession_application', entityId: applicationId, action: 'revoke', oldValue: { status: 'approved' }, newValue: { status: 'revoked' } });
  });
}

export async function listScholarships(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'concession:read');
  const rows = await db.select({
    app: s.concessionApplications, policyCode: s.concessionPolicies.code,
    fullName: s.persons.fullName, federationId: s.persons.federationId,
  }).from(s.concessionApplications)
    .innerJoin(s.concessionPolicies, eq(s.concessionPolicies.id, s.concessionApplications.policyId))
    .leftJoin(s.persons, eq(s.persons.id, s.concessionApplications.personId))
    .where(sql`${s.concessionPolicies.code} like 'MMAKF-SCHOLARSHIP-%'`)
    .orderBy(desc(s.concessionApplications.id)).limit(300);
  return rows.map((r: any) => ({ ...r.app, type: typeOfPolicyCode(r.policyCode), fullName: r.fullName, federationId: r.federationId }));
}

/** "10%" or "₹500 (at most ₹2,000)". */
export function describeReduction(r: { basis?: string | null; awardedBasis?: string | null; percentPpm?: number | null; awardedPercentPpm?: number | null; amountMinor?: number | null; awardedAmountMinor?: number | null; maxReductionMinor?: number | null; awardedMaxReductionMinor?: number | null }) {
  const basis = r.basis ?? r.awardedBasis;
  const ppm = r.percentPpm ?? r.awardedPercentPpm;
  const amt = r.amountMinor ?? r.awardedAmountMinor;
  const cap = r.maxReductionMinor ?? r.awardedMaxReductionMinor;
  const main = basis === 'percentage' ? `${Number(ppm) / 10_000}% off` : `${formatINR(Number(amt))} off`;
  return cap != null ? `${main} (at most ${formatINR(Number(cap))})` : main;
}
