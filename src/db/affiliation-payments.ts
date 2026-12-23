// Affiliation fees: collected when the application is made, and every year at renewal.
//
// WHAT WAS WRONG. /affiliate-register printed its own prices (₹8,000 a club,
// ₹50,000 a state…) that matched nothing in the fee register, and sent fee codes
// (AFF-CLUB, MEM-INSTITUTION…) that did not exist in it, so checkout refused
// every one and the page said "payment will be issued after review". The
// renewal engine in src/db/affiliation.ts (dueForRenewal, markRenewalDue,
// renewCharter) was complete and called by nothing.
//
// NOW
//   · The levels and their annual fees come from the register (the affiliation
//     group). An approved fee is paid THERE AND THEN, when the application is
//     submitted; a fee still to be confirmed is recorded with the application
//     and the office sends the payment once it is approved.
//   · A chartered club, district or state unit renews by its affiliation code
//     (/affiliation/renew): the renewal fee is the same register fee, and a paid
//     renewal extends the charter by one year — from its current expiry, or from
//     today if it has already run out — through renewCharter(), applied by the
//     five-minute cron (applyPaidRenewals), once per payment.
//   · Thirty days before a charter expires the unit is marked renewal due
//     (remindRenewals). Lapsing an unpaid charter stays the office's decision.

import { and, desc, eq, inArray, isNotNull, like, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { createOrder } from '@/db/orders';
import { assertNoPaymentInFlight } from '@/db/payment-guard';
import type { AuditContext } from '@/db/federation';
import { legacyAdminPrincipal } from '@/lib/rbac';
import { publicFeeList, findFee, type PublicFee, type PublicFeeList } from '@/db/public-fees';
import { renewCharter, dueForRenewal, markRenewalDue, affiliationStage, type UnitKind } from '@/db/affiliation';
import { log } from '@/lib/observability';

type DB = any;

export interface AffiliationLevel {
  key: string;
  label: string;
  feeCode: string;
  /** The intake's "type of institution" (WIZARD_STEPS step 1) for this applicant. */
  institutionType: 'club' | 'school' | 'university' | 'corporate' | 'other';
  /** The chartered unit a renewal applies to, where there is one. */
  unitKind: UnitKind | null;
}

export const AFFILIATION_LEVELS: AffiliationLevel[] = [
  { key: 'club', label: 'Karate club or dojo', feeCode: 'affiliation.club-dojo.annual', institutionType: 'club', unitKind: 'dojo' },
  { key: 'academy', label: 'Karate academy', feeCode: 'affiliation.academy.annual', institutionType: 'club', unitKind: 'dojo' },
  { key: 'school', label: 'School', feeCode: 'affiliation.school.annual', institutionType: 'school', unitKind: null },
  { key: 'college', label: 'College or university', feeCode: 'affiliation.college-university.annual', institutionType: 'university', unitKind: null },
  { key: 'corporate', label: 'Company', feeCode: 'affiliation.corporate.annual', institutionType: 'corporate', unitKind: null },
  { key: 'district', label: 'District association', feeCode: 'affiliation.district-association.annual', institutionType: 'club', unitKind: 'district' },
  { key: 'state', label: 'State association', feeCode: 'affiliation.state-association.annual', institutionType: 'club', unitKind: 'state' },
  { key: 'training-centre', label: 'Regional training centre', feeCode: 'affiliation.regional-training-centre.annual', institutionType: 'club', unitKind: null },
  { key: 'institution', label: 'Other institution', feeCode: 'affiliation.institutional.annual', institutionType: 'other', unitKind: null },
];

export class AffiliationPaymentError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'AffiliationPaymentError';
  }
}
export const isAffiliationPaymentError = (e: unknown): e is AffiliationPaymentError => e instanceof AffiliationPaymentError;

export function levelByKey(key: unknown): AffiliationLevel | null {
  return AFFILIATION_LEVELS.find((l) => l.key === key) ?? null;
}

/** The level a register fee code belongs to (/fees links to the form by code). */
export function levelByFeeCode(code: unknown): AffiliationLevel | null {
  return AFFILIATION_LEVELS.find((l) => l.feeCode === code) ?? null;
}

/** Each level with its fee as the register states it, for the form. */
export function levelsWithFees(list: PublicFeeList | null): Array<AffiliationLevel & { fee: PublicFee | null; payable: boolean }> {
  return AFFILIATION_LEVELS.map((l) => {
    const fee = list ? findFee(list, l.feeCode) : null;
    return { ...l, fee, payable: !!fee && fee.state === 'payable' && fee.amountPaise != null };
  });
}

/** Is this level's annual fee approved and in force today? */
export async function affiliationFee(db: DB, level: AffiliationLevel): Promise<PublicFee | null> {
  const fee = findFee(await publicFeeList(db), level.feeCode);
  return fee && fee.state === 'payable' && fee.amountPaise != null ? fee : null;
}

const contact = (input: { name: unknown; email: unknown; phone?: unknown }) => {
  const name = String(input.name ?? '').trim().slice(0, 120);
  const email = String(input.email ?? '').trim().toLowerCase().slice(0, 254);
  const phone = String(input.phone ?? '').replace(/[^\d+]/g, '').slice(0, 20);
  if (name.length < 2) throw new AffiliationPaymentError('name_required', 'Enter the responsible person\'s name.');
  if (!/^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) throw new AffiliationPaymentError('email_invalid', 'Enter a valid email address: the receipt is sent there.');
  return { name, email, phone };
};

/** The order for a new affiliation's first year, against its application. */
export async function startAffiliationPayment(
  db: DB,
  input: { applicationId: number; level: AffiliationLevel; name: unknown; email: unknown; phone?: unknown },
) {
  const fee = await affiliationFee(db, input.level);
  if (!fee) throw new AffiliationPaymentError('fee_to_be_confirmed', 'This affiliation fee is still to be confirmed by the federation office.');
  const who = contact(input);
  return createOrder(db, null, {
    buyerName: who.name, email: who.email, phone: who.phone || undefined,
    lines: [{ kind: 'affiliation', description: `${input.level.label} — affiliation, first year`, feeCode: input.level.feeCode, refType: 'institution_application', refId: input.applicationId }],
  });
}

const UNIT_TABLE: Record<UnitKind, any> = { dojo: s.dojos, district: s.districtUnits, state: s.stateUnits };
const EXPIRES: Record<UnitKind, string> = { dojo: 'affiliationExpiresOn', district: 'charterExpiresOn', state: 'charterExpiresOn' };
// The renewal fee per kind of unit (src/data/fee-additions-2026-11-08.ts). Until
// the office approves one, the public list prices it as the annual fee and
// marks it `sameAs`, and the order is charged under that annual code.
const RENEWAL_FEE: Record<UnitKind, string> = {
  dojo: 'affiliation.club-dojo.renewal', district: 'affiliation.district-association.renewal', state: 'affiliation.state-association.renewal',
};

export interface RenewableUnit {
  kind: UnitKind;
  id: number;
  code: string;
  name: string;
  validUntil: string | null;
  stage: string;
  feeCode: string;
}

/** A chartered unit by its affiliation code (MMAKF-DOJO-…, MMAKF-DIST-…, MMAKF-ST-…). */
export async function findUnitByCode(db: DB, code: unknown): Promise<RenewableUnit | null> {
  const c = String(code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,60}$/.test(c)) return null;
  for (const kind of ['dojo', 'district', 'state'] as UnitKind[]) {
    const t = UNIT_TABLE[kind];
    const [row] = await db.select().from(t).where(sql`upper(${t.code}) = ${c}`).limit(1);
    if (row) {
      const stage = (await affiliationStage(db, { kind, id: row.id })) as any;
      return {
        kind, id: row.id, code: row.code, name: row.name,
        validUntil: row[EXPIRES[kind]] ? String(row[EXPIRES[kind]]) : null,
        stage: String(stage?.stage ?? stage ?? ''),
        feeCode: RENEWAL_FEE[kind],
      };
    }
  }
  return null;
}

// The stages renewCharter() accepts. A lapsed charter renews too: lapsing is
// reversible, and the gap stays visible in the unit's ledger.
const RENEWABLE = new Set(['chartered', 'renewal_due', 'lapsed']);

/** Why this unit cannot be renewed online, or null when it can. */
export function renewalRefusal(unit: Pick<RenewableUnit, 'kind' | 'stage'>): string | null {
  if (RENEWABLE.has(unit.stage)) return null;
  const what = unit.kind === 'dojo' ? 'club' : `${unit.kind} unit`;
  if (unit.stage === 'provisional') return `This ${what} holds a provisional charter. The federation office grants the full charter, and renewal opens once it has.`;
  if (unit.stage === 'suspended') return `This ${what}'s affiliation is suspended, so it cannot be renewed online. Write to the federation office.`;
  if (unit.stage === 'revoked') return `This ${what}'s affiliation was revoked, so it cannot be renewed. Write to the federation office.`;
  return `This ${what}'s application is still being reviewed, so there is no charter to renew yet. The federation office will guide you.`;
}

/** The order for a year's renewal of a chartered unit. */
export async function startRenewalPayment(db: DB, input: { code: unknown; name: unknown; email: unknown; phone?: unknown }) {
  const unit = await findUnitByCode(db, input.code);
  if (!unit) throw new AffiliationPaymentError('unknown_unit', 'No affiliated club, district or state unit has that code. Check the code on your charter.');
  const refusal = renewalRefusal(unit);
  if (refusal) throw new AffiliationPaymentError('not_renewable', refusal);
  const fee = findFee(await publicFeeList(db), unit.feeCode);
  if (!fee || fee.state !== 'payable' || fee.amountPaise == null) {
    throw new AffiliationPaymentError('fee_to_be_confirmed', 'The renewal fee is still to be confirmed by the federation office.');
  }
  const who = contact(input);
  // Never a second renewal payment while an earlier one may have taken money (brief, section 08).
  await assertNoPaymentInFlight(db, { keys: { refs: [{ refType: `charter_renewal:${unit.kind}`, refId: unit.id }] } });
  const order = await createOrder(db, null, {
    buyerName: who.name, email: who.email, phone: who.phone || undefined,
    lines: [{ kind: 'affiliation', description: `${unit.name} (${unit.code}) — affiliation renewal, one year`, feeCode: fee.sameAs ?? fee.code, refType: `charter_renewal:${unit.kind}`, refId: unit.id }],
  });
  return { order, unit };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
function plusOneYear(fromIso: string): string {
  const d = new Date(`${fromIso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return iso(d);
}

/**
 * The term a renewal paid today buys: one year from the current expiry, so
 * renewing early loses nothing, or from today when the charter has already run out.
 */
export function renewalTerm(validUntil: string | null, now: Date = new Date()): { from: string; to: string } {
  const today = iso(now);
  const from = validUntil && validUntil >= today ? validUntil : today;
  return { from, to: plusOneYear(from) };
}

const systemCtx = (): AuditContext => ({
  principal: legacyAdminPrincipal(),
  reason: 'A paid affiliation renewal extends the charter by one year.',
  authority: 'MMAKF payments',
} as AuditContext);

export interface RenewalReport { considered: number; renewed: number; held: number; errors: string[] }

/**
 * Extend every charter whose renewal has been paid, by one year from its
 * current expiry (or from today if it already ran out). Each paid order is
 * claimed once — its notes are stamped in the same statement that selects it —
 * so two cron runs cannot both extend the same charter.
 */
export async function applyPaidRenewals(db: DB, now: Date = new Date()): Promise<RenewalReport> {
  const report: RenewalReport = { considered: 0, renewed: 0, held: 0, errors: [] };
  const lines = await db.select({ orderId: s.orders.id, refType: s.orderLines.refType, refId: s.orderLines.refId, notes: s.orders.notes })
    .from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(
      like(s.orderLines.refType, 'charter_renewal:%'),
      isNotNull(s.orders.paidAt),
      // Paid and still paid: a refunded renewal extends nothing.
      inArray(s.orders.status, ['paid', 'fulfilled']),
      sql`coalesce(${s.orders.notes}, '') not like '%[renewal applied]%'`,
    ))
    .limit(100);
  for (const l of lines) {
    report.considered++;
    const kind = String(l.refType).split(':')[1] as UnitKind;
    if (!UNIT_TABLE[kind] || l.refId == null) { report.errors.push(`order ${l.orderId}: unknown unit`); continue; }
    // Claim it: only the run that stamps the order goes on to renew.
    const claimed = await db.update(s.orders)
      .set({ notes: sql`coalesce(${s.orders.notes}, '') || ' [renewal applied]'` })
      .where(and(eq(s.orders.id, l.orderId), sql`coalesce(${s.orders.notes}, '') not like '%[renewal applied]%'`))
      .returning({ id: s.orders.id });
    if (!claimed.length) continue;
    try {
      const [row] = await db.select().from(UNIT_TABLE[kind]).where(eq(UNIT_TABLE[kind].id, l.refId)).limit(1);
      const term = renewalTerm(row?.[EXPIRES[kind]] ? String(row[EXPIRES[kind]]) : null, now);
      await renewCharter(db, systemCtx(), {
        unit: { kind, id: l.refId },
        validUntil: term.to,
        reason: `Renewal paid (order #${l.orderId}): one year from ${term.from}.`,
        now,
      });
      report.renewed++;
    } catch (err: any) {
      // Paid but not renewable automatically (suspended, never chartered…):
      // stamped so it is not retried in a loop, and held for the office.
      report.held++;
      report.errors.push(`order ${l.orderId}: ${String(err?.message ?? err).slice(0, 160)}`);
      await db.update(s.orders).set({ notes: sql`coalesce(${s.orders.notes}, '') || ' [renewal held for the office]'` }).where(eq(s.orders.id, l.orderId));
      log.warn('affiliation.renewal_held', { orderId: l.orderId, error: String(err?.message ?? err).slice(0, 200) });
    }
  }
  return report;
}

/** Mark charters expiring within thirty days as renewal due (a notice, not a withdrawal). */
export async function remindRenewals(db: DB, now: Date = new Date()): Promise<{ due: number; marked: number }> {
  const due = await dueForRenewal(db, { withinDays: 30, on: now });
  let marked = 0;
  for (const u of due) {
    try {
      const st: any = await affiliationStage(db, { kind: u.kind, id: u.id });
      if (String(st?.stage ?? st) !== 'chartered') continue;
      await markRenewalDue(db, systemCtx(), { unit: { kind: u.kind, id: u.id }, reason: `Charter expires on ${u.validUntil}: renewal due.`, now });
      marked++;
    } catch { /* a unit that cannot be marked is left as it is */ }
  }
  return { due: due.length, marked };
}

/** Payments made against an affiliation application, newest first: what the office sees on it. */
export async function applicationPayments(db: DB, applicationId: number) {
  return db.select({
    orderNo: s.orders.orderNo, status: s.orders.status, totalPaise: s.orders.totalPaise,
    paidAt: s.orders.paidAt, createdAt: s.orders.createdAt, description: s.orderLines.description,
  })
    .from(s.orderLines)
    .innerJoin(s.orders, eq(s.orderLines.orderId, s.orders.id))
    .where(and(eq(s.orderLines.refType, 'institution_application'), eq(s.orderLines.refId, applicationId)))
    .orderBy(desc(s.orders.createdAt))
    .limit(20);
}
