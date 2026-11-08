// Affiliation fees: paid when the application is made, and every year at renewal.
//
// Drives the real fee register, the real application intake, the real charter
// engine and the real order confirmation, so a pass means: an approved fee is
// charged then and there; a fee still to be confirmed is never charged; a paid
// renewal extends a charter by exactly one year, once; and the schedulers call it.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createPerson } from '../src/db/federation';
import {
  applyForAffiliation, beginDocumentReview, recordDocumentReview, recordTechnicalReview, grantCharter, affiliationStage,
} from '../src/db/affiliation';
import { submitApplication, WIZARD_STEPS } from '../src/db/applications';
import { importFeeMaster, importFeeAdditions, approveFee, proposeFee } from '../src/db/fee-register';
import { FEE_MASTER } from '../src/data/fee-master-2026';
import { FEE_ADDITIONS, FEE_AWAITING_FIGURE } from '../src/data/fee-additions-2026-11-08';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { publicFeeList } from '../src/db/public-fees';
import {
  AFFILIATION_LEVELS, levelByKey, levelByFeeCode, levelsWithFees, affiliationFee, startAffiliationPayment,
  findUnitByCode, startRenewalPayment, renewalRefusal, renewalTerm, applyPaidRenewals, remindRenewals, applicationPayments,
} from '../src/db/affiliation-payments';
import { classifyRoute } from '../src/lib/seo';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import type { VerifiedPayment } from '../src/lib/payments';

process.env.DATABASE_URL = 'postgresql://affiliation-payments-test/pglite';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const NOW = new Date('2026-08-12T00:00:00Z');
const TODAY = new Date('2026-11-08T06:00:00Z');
let db: any;
let JH = 0;
let RANKED = 0;
let seq = 0;

const captured = (over: Partial<VerifiedPayment> = {}): VerifiedPayment => ({
  providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`,
  providerOrderId: '', amountPaise: 0, currency: 'INR', status: 'captured', method: 'upi', ...over,
});
async function pay(order: { id: number; totalPaise: number }) {
  const p = await beginPayment(db, order.id, {
    provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`,
    amountPaise: order.totalPaise, idempotencyKey: crypto.randomUUID(),
  });
  await confirmPayment(db, null, captured({ providerOrderId: p.providerOrderId, amountPaise: order.totalPaise }));
}
async function approve(code: string) {
  const [row] = await db.select().from(s.feeSchedule).where(eq(s.feeSchedule.code, code));
  await approveFee(db, ctx, row.id);
}
/** A dojo carried through both reviews; chartered when `validUntil` is given. */
async function dojo(validUntil: string | null) {
  const d = await applyForAffiliation(db, ctx, { name: `Dojo ${++seq}`, stateUnitId: JH, chiefInstructorPersonId: RANKED, city: 'Ramgarh' } as any, NOW);
  const unit = { kind: 'dojo' as const, id: d.id };
  await beginDocumentReview(db, ctx, { unit, reason: 'Dossier received.', now: NOW });
  await recordDocumentReview(db, ctx, { unit, decision: 'passed', reason: 'Documents in order.', now: NOW });
  await recordTechnicalReview(db, ctx, { unit, decision: 'passed', reason: 'Inspection satisfactory.', now: NOW });
  if (validUntil) await grantCharter(db, ctx, { unit, charteredOn: '2025-01-01', validUntil, reason: 'Charter granted.', now: NOW });
  const [row] = await db.select().from(s.dojos).where(eq(s.dojos.id, d.id));
  return row;
}
const expiry = async (id: number) => String((await db.select().from(s.dojos).where(eq(s.dojos.id, id)))[0].affiliationExpiresOn);

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
  const [jh] = await db.insert(s.stateUnits)
    .values({ code: 'MMAKF-ST-JH', state: 'Jharkhand', name: 'Jharkhand State Unit', status: 'active' })
    .returning({ id: s.stateUnits.id });
  JH = jh.id;
  const p = await createPerson(db, { principal: legacyAdminPrincipal() } as any, { fullName: 'Ranked Sensei', stateUnitId: JH });
  RANKED = p.id;
  await db.insert(s.rankRecords).values({ personId: RANKED, kind: 'dan', gradeLabel: 'Sandan', gradeOrdinal: 3, awardedOn: '2019-04-01', status: 'active' });
  await importFeeMaster(db, ctx);
  await importFeeAdditions(db, ctx);
});

describe('the levels on the form', () => {
  it('every level names a fee the register knows, and an institution type the intake accepts', () => {
    const known = new Set([...FEE_MASTER, ...FEE_ADDITIONS, ...FEE_AWAITING_FIGURE].map((m) => m.code));
    const types = WIZARD_STEPS.flatMap((st) => st.fields).find((f) => f.name === 'institutionType')!.options!.map((o) => o.value);
    for (const l of AFFILIATION_LEVELS) {
      expect(known.has(l.feeCode), l.feeCode).toBe(true);
      expect(types, `${l.key} → ${l.institutionType}`).toContain(l.institutionType);
      expect(levelByKey(l.key)).toBe(l);
      expect(levelByFeeCode(l.feeCode)).toBe(l);
    }
    expect(levelByKey('international')).toBeNull();
    expect(levelByKey('individual')).toBeNull();
  });

  it('the page states no figure of its own', () => {
    const page = readFileSync('src/pages/affiliate-register.astro', 'utf8');
    expect(page).not.toMatch(/₹\s*\d/);
    expect(page).not.toMatch(/CHF/);
  });
});

describe('the first year, paid as the application is made', () => {
  const payload = (level = levelByKey('club')!) => ({
    institutionName: `Ramgarh Karate Club ${++seq}`, institutionType: level.institutionType, affiliationLevel: level.key,
    city: 'Ramgarh', stateName: 'Jharkhand', contactName: 'Asha Devi', contactEmail: `asha${seq}@example.com`, contactPhone: '9876543210',
    requirements: `Affiliation: ${level.label} (${level.feeCode}).`,
  });

  it('the application is accepted by the intake (it used to be refused for a missing institution type)', async () => {
    const r = await submitApplication(db, { payload: payload() });
    expect(r.ref).toBeTruthy();
    expect(r.accessToken).toBeTruthy();
  });

  it('a fee still to be confirmed is shown as such and never charged', async () => {
    const club = levelByKey('club')!;
    const list = await publicFeeList(db);
    expect(levelsWithFees(list).find((l) => l.key === 'club')).toMatchObject({ payable: false, fee: { state: 'to_be_confirmed', amountPaise: null } });
    expect(await affiliationFee(db, club)).toBeNull();
    const r = await submitApplication(db, { payload: payload() });
    const before = (await db.select().from(s.orders)).length;
    await expect(startAffiliationPayment(db, { applicationId: r.applicationId, level: club, name: 'Asha Devi', email: 'asha@example.com' }))
      .rejects.toMatchObject({ code: 'fee_to_be_confirmed' });
    expect((await db.select().from(s.orders)).length).toBe(before);
  });

  it('once approved, the register price is charged against the application, and the office sees it paid', async () => {
    await approve('affiliation.club-dojo.annual');
    const club = levelByKey('club')!;
    expect(await affiliationFee(db, club)).toMatchObject({ state: 'payable', amountPaise: 500000 });
    const r = await submitApplication(db, { payload: payload() });
    const order = await startAffiliationPayment(db, { applicationId: r.applicationId, level: club, name: 'Asha Devi', email: 'Asha@Example.com', phone: '+91 98765 43210' });
    expect(order.totalPaise).toBe(500000);
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    expect(line).toMatchObject({ kind: 'affiliation', feeCode: 'affiliation.club-dojo.annual', refType: 'institution_application', refId: r.applicationId });
    await pay(order);
    const seen = await applicationPayments(db, r.applicationId);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ orderNo: order.orderNo, status: 'paid', totalPaise: 500000 });
  });

  it('refuses a payer without a name or a usable email', async () => {
    const r = await submitApplication(db, { payload: payload() });
    const club = levelByKey('club')!;
    await expect(startAffiliationPayment(db, { applicationId: r.applicationId, level: club, name: 'A', email: 'asha@example.com' })).rejects.toMatchObject({ code: 'name_required' });
    await expect(startAffiliationPayment(db, { applicationId: r.applicationId, level: club, name: 'Asha', email: 'nope' })).rejects.toMatchObject({ code: 'email_invalid' });
  });
});

describe('renewal, every year', () => {
  it('a renewal buys one year from the current expiry, or from today once it has run out', () => {
    expect(renewalTerm('2027-08-11', TODAY)).toEqual({ from: '2027-08-11', to: '2028-08-11' });
    expect(renewalTerm('2026-01-31', TODAY)).toEqual({ from: '2026-11-08', to: '2027-11-08' });
    expect(renewalTerm(null, TODAY)).toEqual({ from: '2026-11-08', to: '2027-11-08' });
  });

  it('finds a unit by the code on its charter, in any case, and nothing by a bad one', async () => {
    const d = await dojo('2027-08-11');
    const found = await findUnitByCode(db, String(d.code).toLowerCase());
    expect(found).toMatchObject({ kind: 'dojo', id: d.id, stage: 'chartered', validUntil: '2027-08-11', feeCode: 'affiliation.club-dojo.renewal' });
    expect(await findUnitByCode(db, 'MMAKF-DOJO-NOPE-999')).toBeNull();
    expect(await findUnitByCode(db, "x'; drop table dojos; --")).toBeNull();
    await expect(startRenewalPayment(db, { code: 'MMAKF-DOJO-NOPE-999', name: 'Asha', email: 'a@example.com' })).rejects.toMatchObject({ code: 'unknown_unit' });
  });

  it('a club that was never chartered cannot renew, and is told why', async () => {
    const d = await dojo(null);
    const unit = (await findUnitByCode(db, d.code))!;
    expect(renewalRefusal(unit)).toMatch(/review|provisional/i);
    await expect(startRenewalPayment(db, { code: d.code, name: 'Asha', email: 'a@example.com' })).rejects.toMatchObject({ code: 'not_renewable' });
  });

  it('a paid renewal extends the charter by exactly one year, once', async () => {
    const d = await dojo('2027-08-11');
    const { order, unit } = await startRenewalPayment(db, { code: d.code, name: 'Asha Devi', email: 'asha@example.com' });
    expect(order.totalPaise).toBe(500000);
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    // No renewal fee of its own yet: charged as the annual fee.
    expect(line).toMatchObject({ kind: 'affiliation', refType: 'charter_renewal:dojo', refId: unit.id, feeCode: 'affiliation.club-dojo.annual' });

    // Not paid yet: nothing moves.
    await applyPaidRenewals(db, TODAY);
    expect(await expiry(d.id)).toBe('2027-08-11');

    await pay(order);
    const first = await applyPaidRenewals(db, TODAY);
    expect(first.renewed).toBeGreaterThanOrEqual(1);
    expect(await expiry(d.id)).toBe('2028-08-11');
    expect((await affiliationStage(db, { kind: 'dojo', id: d.id }) as any).stage).toBe('chartered');

    // A second run, and a third, change nothing.
    await applyPaidRenewals(db, TODAY);
    await applyPaidRenewals(db, TODAY);
    expect(await expiry(d.id)).toBe('2028-08-11');
    const [o] = await db.select().from(s.orders).where(eq(s.orders.id, order.id));
    expect(o.notes).toContain('[renewal applied]');
  });

  it('a charter that already ran out is renewed from today', async () => {
    const d = await dojo('2026-09-30');
    const { order } = await startRenewalPayment(db, { code: d.code, name: 'Asha Devi', email: 'asha@example.com' });
    await pay(order);
    await applyPaidRenewals(db, TODAY);
    expect(await expiry(d.id)).toBe('2027-11-08');
  });

  it('thirty days out, a chartered unit is marked renewal due — once', async () => {
    const d = await dojo('2026-11-30');
    const r1 = await remindRenewals(db, TODAY);
    expect(r1.marked).toBeGreaterThanOrEqual(1);
    expect((await affiliationStage(db, { kind: 'dojo', id: d.id }) as any).stage).toBe('renewal_due');
    const r2 = await remindRenewals(db, TODAY);
    expect(r2.marked).toBe(0);
    // Still renewable online, and paying returns it to chartered for another year.
    const { order } = await startRenewalPayment(db, { code: d.code, name: 'Asha Devi', email: 'asha@example.com' });
    await pay(order);
    await applyPaidRenewals(db, TODAY);
    expect(await expiry(d.id)).toBe('2027-11-30');
    expect((await affiliationStage(db, { kind: 'dojo', id: d.id }) as any).stage).toBe('chartered');
  });

  it('the renewal fee is the annual fee until the office approves one of its own', async () => {
    const renewal = async () => (await publicFeeList(db)).groups.flatMap((g) => g.fees).find((f) => f.code === 'affiliation.club-dojo.renewal')!;
    expect(await renewal()).toMatchObject({ amountPaise: 500000, state: 'payable', sameAs: 'affiliation.club-dojo.annual', action: { href: '/affiliation/renew' } });

    // Proposed, not approved: nothing changes.
    const row = await proposeFee(db, ctx, { code: 'affiliation.club-dojo.renewal', label: 'Affiliation renewal – Karate Club / Dojo (annual)', kind: 'affiliation', amountRupees: '4000' });
    expect(await renewal()).toMatchObject({ amountPaise: 500000, sameAs: 'affiliation.club-dojo.annual' });

    // Approved: the renewal has its own fee, and is charged under its own code.
    await approveFee(db, ctx, row.id);
    const own = await renewal();
    expect(own).toMatchObject({ amountPaise: 400000, state: 'payable' });
    expect(own.sameAs ?? null).toBeNull();
    const d = await dojo('2027-08-11');
    const { order } = await startRenewalPayment(db, { code: d.code, name: 'Asha Devi', email: 'asha@example.com' });
    expect(order.totalPaise).toBe(400000);
    const [line] = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, order.id));
    expect(line.feeCode).toBe('affiliation.club-dojo.renewal');
    // The first year is still the annual fee.
    expect(await affiliationFee(db, levelByKey('club')!)).toMatchObject({ amountPaise: 500000 });
  });
});

describe('the doors', () => {
  it('the renewal page is public and in the sitemap section list', () => {
    expect(classifyRoute('/affiliation/renew').kind).toBe('public');
    expect(classifyRoute('/affiliate-register').kind).toBe('public');
  });
  it('both schedulers run the renewal steps', () => {
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toMatch(/applyPaidRenewals\(db\(\)\)/);
    expect(readFileSync('src/pages/api/cron/reconcile.ts', 'utf8')).toMatch(/remindRenewals\(db\(\)\)/);
  });
  it('/affiliation links to applying and renewing, and /fees sends affiliation fees to the form', async () => {
    const page = readFileSync('src/pages/affiliation.astro', 'utf8');
    expect(page).toContain('href="/affiliate-register"');
    expect(page).toContain('href="/affiliation/renew"');
    const list = await publicFeeList(db);
    const club = list.groups.flatMap((g) => g.fees).find((f) => f.code === 'affiliation.club-dojo.annual')!;
    expect(club.action).toMatchObject({ kind: 'link', href: '/affiliate-register?fee=affiliation.club-dojo.annual' });
  });
});
