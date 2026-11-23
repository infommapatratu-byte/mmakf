// A parent's own account and the children it acts for — Priority 1 of the
// 9 November continuation: one parent, several children, each with their own
// record, ledger and one-time admission, paid for by the parent.
//
// Drives the real identity engine (relationships, grants, consent), the real
// fee module and the real payment confirmation.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { createPerson } from '../src/db/federation';
import { decideRelationship, grantGuardianCapability, revokeRelationship } from '../src/db/identity';
import { importFeeMaster } from '../src/db/fee-register';
import { startFeePayment } from '../src/db/public-fees';
import { beginPayment, confirmPayment } from '../src/db/orders';
import { addChild, linkChild, childrenFor, pendingClaims, mayPayFor, payingGuardians, childSourcePrefix } from '../src/db/family';
import { remindFeesDue, feesDueFor, addMonths } from '../src/db/fees-due';
import { legacyAdminPrincipal, type Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://family-test/pglite';
const office: Principal = { userId: 1, label: 'federation admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const officeCtx = { principal: office, reason: 'test', authority: 'test' } as any;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;
let n = 0;

async function account(name: string, dob: string) {
  const u = await createUser(db, { email: `parent${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
  const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob, phone: `98760${String(10000 + n).slice(-5)}` });
  return { userId: u.id, personId: r.personId };
}
async function pay(started: { orderId: number; totalPaise: number }) {
  const p = await beginPayment(db, started.orderId, { provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(5).toString('hex')}`, amountPaise: started.totalPaise, idempotencyKey: crypto.randomUUID() });
  await confirmPayment(db, null, { providerPaymentId: `pay_${crypto.randomBytes(6).toString('hex')}`, providerOrderId: p.providerOrderId, amountPaise: started.totalPaise, currency: 'INR', status: 'captured', method: 'upi' } as any);
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
  await importFeeMaster(db, sys);
});

describe('a parent adds children from their own account', () => {
  let parent: { userId: number; personId: number };
  it('each child gets their own record, a guardian claim for the office, and the parent\'s consent', async () => {
    parent = await account('Sunita Sharma', '1985-03-14');
    const a = await addChild(db, { userId: parent.userId, fullName: 'Aarav Sharma', dob: '2016-07-02', relation: 'Mother', consent: 'on' });
    const b = await addChild(db, { userId: parent.userId, fullName: 'Diya Sharma', dob: '2019-11-20', relation: 'Mother', consent: true });
    expect(a.federationId).toMatch(/^MMAKF-MEM-/);
    expect(b.personId).not.toBe(a.personId);
    const [child] = await db.select().from(s.persons).where(eq(s.persons.id, a.personId));
    expect(String(child.sourceRef)).toMatch(new RegExp(`^${childSourcePrefix(parent.userId)}`));
    const [rel] = await db.select().from(idn.personRelationships).where(eq(idn.personRelationships.id, a.relationshipId));
    expect(rel).toMatchObject({ holderPersonId: parent.personId, subjectPersonId: a.personId, type: 'authorized_guardian', status: 'asserted' });
    const consents = await db.select().from(idn.consentRecords).where(eq(idn.consentRecords.subjectPersonId, a.personId));
    expect(consents[0]).toMatchObject({ givenByPersonId: parent.personId, decision: 'granted', relationshipId: a.relationshipId });

    const kids = await childrenFor(db, parent.userId);
    expect(kids.map((k) => k.fullName).sort()).toEqual(['Aarav Sharma', 'Diya Sharma']);
    expect(kids.every((k) => k.mayPay && k.addedHere && k.status === 'asserted')).toBe(true);
  });

  it('refuses an adult, a missing consent, the parent\'s own name and a second record for the same child', async () => {
    await expect(addChild(db, { userId: parent.userId, fullName: 'Grown Up', dob: '2000-01-01', consent: 'on' })).rejects.toMatchObject({ code: 'adult' });
    await expect(addChild(db, { userId: parent.userId, fullName: 'No Consent', dob: '2015-01-01' })).rejects.toMatchObject({ code: 'consent_required' });
    await expect(addChild(db, { userId: parent.userId, fullName: 'Sunita Sharma', dob: '2015-01-01', consent: 'on' })).rejects.toMatchObject({ code: 'bad_input' });
    await expect(addChild(db, { userId: parent.userId, fullName: 'Aarav  Sharma', dob: '2016-07-02', consent: 'on' })).rejects.toMatchObject({ code: 'possible_duplicate' });
  });

  it('pays for each child: the order, ledger and one-time admission are the child\'s, the receipt the parent\'s', async () => {
    const [aarav, diya] = (await childrenFor(db, parent.userId)).sort((x, y) => x.fullName.localeCompare(y.fullName));
    const first = await startFeePayment(db, { feeCode: 'training.onsite.standard.student-month', months: 1, name: 'Sunita Sharma', email: 'sunita@example.com', phone: '9876012345', personId: aarav.personId });
    expect(first.admissionPaise).toBeGreaterThan(0);
    await pay(first);
    const [order] = await db.select().from(s.orders).where(eq(s.orders.id, first.orderId));
    expect(order).toMatchObject({ personId: aarav.personId, buyerName: 'Sunita Sharma', email: 'sunita@example.com', status: 'paid' });

    // Aarav's admission is paid once; Diya's is still owed; the parent's own is untouched.
    const again = await startFeePayment(db, { feeCode: 'training.onsite.standard.student-month', months: 1, name: 'Sunita Sharma', email: 'sunita@example.com', phone: '9876012345', personId: aarav.personId });
    expect(again.admissionPaise).toBe(0);
    const forDiya = await startFeePayment(db, { feeCode: 'programme.childrens-karate.month', months: 1, name: 'Sunita Sharma', email: 'sunita@example.com', phone: '9876012345', personId: diya.personId });
    expect(forDiya.admissionPaise).toBeGreaterThan(0);

    // One calendar month paid: due on the 1st, which late in a short month is already "soon".
    const [aaravDue] = await feesDueFor(db, aarav.personId);
    expect(aaravDue).toMatchObject({ feeCode: 'training.onsite.standard.student-month' });
    expect(['paid', 'due_soon']).toContain(aaravDue.status);
  });

  it('a parent is reminded of a child\'s fee, once, on the family page', async () => {
    const [aarav] = (await childrenFor(db, parent.userId)).filter((k) => k.fullName === 'Aarav Sharma');
    const [due] = await feesDueFor(db, aarav.personId);
    const twoDaysBefore = new Date(`${addMonths(due.dueOn, 0)}T06:00:00Z`);
    twoDaysBefore.setUTCDate(twoDaysBefore.getUTCDate() - 2);
    expect((await payingGuardians(db, aarav.personId)).map((g) => g.userId)).toEqual([parent.userId]);
    // On WhatsApp, the child's notices also reach the paying parent's own number.
    const { numbersFor } = await import('../src/db/whatsapp-automations');
    const { toWaId } = await import('../src/lib/whatsapp');
    const [pp] = await db.select({ phone: s.persons.phone }).from(s.persons).where(eq(s.persons.id, parent.personId));
    expect(toWaId(pp.phone)).toBeTruthy();
    expect((await numbersFor(db, [aarav.personId])).get(aarav.personId)).toContain(toWaId(pp.phone));
    // A routine reminder (communication policy): in the app and on WhatsApp.
    // This parent asked for routine reminders by email as well, so it is also
    // emailed — as low priority, never from the part of the day's quota kept
    // for receipts. (A student who did not ask gets no email: pay-directly.test.ts.)
    await db.insert(s.notificationPreferences).values({ userId: parent.userId, topic: 'routine-email', channelEmail: true });
    await remindFeesDue(db, twoDaysBefore);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.personId, parent.personId));
    expect(notes.map((x: any) => x.channel).sort()).toEqual(['email', 'in_app']);
    expect(notes.find((x: any) => x.channel === 'email').priority).toBe('low');
    expect(notes[0].title).toContain("Aarav's");
    expect(notes[0].linkUrl).toContain('/my/family');
    await remindFeesDue(db, twoDaysBefore);
    expect((await db.select().from(s.notifications).where(eq(s.notifications.personId, parent.personId))).length).toBe(2);
  });
});

describe('linking a child who already has an MMAKF ID', () => {
  it('waits for the office; once verified and granted "pay", the parent can pay', async () => {
    const parent = await account('Rakesh Verma', '1980-06-01');
    const existing = await createPerson(db, sys, { fullName: 'Kabir Verma', dob: '2014-02-10' } as any);
    await expect(linkChild(db, { userId: parent.userId, memberId: existing.federationId, dob: '2014-02-11' })).rejects.toMatchObject({ code: 'no_match' });
    await expect(linkChild(db, { userId: parent.userId, memberId: 'MMAKF-MEM-2026-999999', dob: '2014-02-10' })).rejects.toMatchObject({ code: 'no_match' });
    const claim = await linkChild(db, { userId: parent.userId, memberId: existing.federationId.toLowerCase(), dob: '2014-02-10', relation: 'Father' });
    expect(claim.created).toBe(true);
    // Someone else's record shows nothing until the office decides.
    expect(await childrenFor(db, parent.userId)).toEqual([]);
    expect((await pendingClaims(db, parent.userId)).length).toBe(1);
    expect(await mayPayFor(db, { payerUserId: parent.userId, payerPersonId: parent.personId, studentPersonId: existing.id })).toBe(false);

    await decideRelationship(db, officeCtx, { relationshipId: claim.relationshipId, decision: 'verified', reason: 'Birth certificate seen' });
    // Verified, but no grant yet: still no payment.
    expect(await mayPayFor(db, { payerUserId: parent.userId, payerPersonId: parent.personId, studentPersonId: existing.id })).toBe(false);
    await grantGuardianCapability(db, officeCtx, { relationshipId: claim.relationshipId, capability: 'pay' });
    expect(await mayPayFor(db, { payerUserId: parent.userId, payerPersonId: parent.personId, studentPersonId: existing.id })).toBe(true);
    const kids = await childrenFor(db, parent.userId);
    expect(kids).toHaveLength(1);
    expect(kids[0]).toMatchObject({ fullName: 'Kabir Verma', status: 'verified', addedHere: false, mayPay: true });
  });

  it('nobody pays for a stranger\'s child, and a revoked guardian loses the right', async () => {
    const mum = await account('Meena Rao', '1987-09-09');
    const stranger = await account('Unrelated Person', '1990-01-01');
    const kid = await addChild(db, { userId: mum.userId, fullName: 'Isha Rao', dob: '2017-05-05', consent: 'on' });
    expect(await mayPayFor(db, { payerUserId: stranger.userId, payerPersonId: stranger.personId, studentPersonId: kid.personId })).toBe(false);
    expect(await mayPayFor(db, { payerUserId: mum.userId, payerPersonId: mum.personId, studentPersonId: kid.personId })).toBe(true);
    await revokeRelationship(db, officeCtx, { relationshipId: kid.relationshipId, reason: 'Recorded in error' } as any);
    expect(await mayPayFor(db, { payerUserId: mum.userId, payerPersonId: mum.personId, studentPersonId: kid.personId })).toBe(false);
    expect(await childrenFor(db, mum.userId)).toEqual([]);
  });
});

describe('wired', () => {
  it('the payment route, the fee window and the family page', () => {
    const route = readFileSync('src/pages/api/pay/fee.ts', 'utf8');
    expect(route).toContain('mayPayFor(db(), { payerUserId, payerPersonId: personId, studentPersonId: wanted })');
    expect(route).toContain("code: 'not_your_student'");
    expect(route).toContain('personId: studentId,');
    const fees = readFileSync('src/pages/fees.astro', 'utf8');
    expect(fees).toContain('id="pay-student" name="studentId"');
    const family = readFileSync('src/pages/my/family.astro', 'utf8');
    for (const part of ['fy-add-form', 'fy-link-form', '/api/my/family', 'GUARDIAN_CONSENT_WORDING']) expect(family).toContain(part);
    const api = readFileSync('src/pages/api/my/family.ts', 'utf8');
    expect(api).toContain("body?.action === 'add_child'");
    expect(api).toContain("body?.action === 'link_child'");
  });
});
