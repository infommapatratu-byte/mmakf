// Owner, 25 November 2026:
// - the Executive programme: four classes a month; any extra class, a fifth
//   week included, is charged per class (src/db/executive-classes.ts);
// - "the super admin can do anything": governed profile changes applied, or
//   approved, without a second officer — audited (src/db/member-records.ts,
//   src/db/identity.ts); other administrators still file requests;
// - Under-12 categories (src/data/wkf-categories.ts, src/db/edition-setup.ts);
// - one short, ranked list of suggestions in the shop (src/lib/shop-recommend.ts).

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { createPerson } from '../src/db/federation';
import { parseClassDays, classesIn, extraClassesIn, executiveSummary, EXECUTIVE } from '../src/db/executive-classes';
import { recordEarlierPayment } from '../src/db/recorded-payments';
import { saveRecord } from '../src/db/member-records';
import { requestProfileChange, decideProfileChange } from '../src/db/identity';
import { planCategories, addEditionCategories } from '../src/db/edition-setup';
import { parseWeights, ALL_AGE_GROUPS } from '../src/data/wkf-categories';
import { rankSuggestions } from '../src/lib/shop-recommend';
import { isSuperAdmin, type Principal } from '../src/lib/rbac';

const admin: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const superAdmin: Principal = { userId: 2, label: 'owner', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;
let db: any;

beforeAll(async () => {
  delete process.env.SMTP_PASS;
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  await db.insert(s.users).values([{ id: 1, email: 'admin@example.test' }, { id: 2, email: 'owner@example.test' }]);
}, 120_000);

describe('the Executive programme: four classes a month, the rest per class', () => {
  it('counts each month’s classes from the class days', () => {
    expect(parseClassDays('Sat')).toEqual([6]);
    expect(parseClassDays('Tue and Thu')).toEqual([2, 4]);
    expect(parseClassDays('Saturday, Sunday')).toEqual([0, 6]);
    expect(classesIn('2027-01', [6])).toBe(5); // five Saturdays
    expect(extraClassesIn('2027-01', [6])).toBe(1);
    expect(classesIn('2027-02', [6])).toBe(4);
    expect(extraClassesIn('2027-02', [6])).toBe(0);
  });

  it('a member’s extra classes owed, and a payment for them recorded by the class', async () => {
    const p = await createPerson(db, ctx(), { fullName: 'Exec Learner', phone: '9000000020' } as any);
    await db.insert(idn.personOfficeDetails).values({ personId: p.id, details: { classDays: 'Sat' } });
    await recordEarlierPayment(db, ctx(), { member: p.federationId, feeCode: EXECUTIVE.monthlyFee, months: '2', amountRupees: '40000', paidOn: '2026-12-20', method: 'upi', reference: 'UPI-EXEC-1' }, new Date('2026-12-21T06:00:00Z'));
    let sum = await executiveSummary(db, p.id, new Date('2026-12-21T06:00:00Z'));
    expect(sum!.months.filter((m) => m.paid).map((m) => [m.month, m.classes, m.extra])).toEqual([['2026-12', 4, 0], ['2027-01', 5, 1]]);
    expect(sum).toMatchObject({ extraOwed: 1, extraPaid: 0, extraDue: 1 });
    const r = await recordEarlierPayment(db, ctx(), { member: p.federationId, feeCode: EXECUTIVE.extraClassFee, classes: '1', amountRupees: '5000', paidOn: '2026-12-21', method: 'upi', reference: 'UPI-EXEC-2' }, new Date('2026-12-21T06:00:00Z'));
    expect(r.order.orderNo).toBeTruthy();
    sum = await executiveSummary(db, p.id, new Date('2026-12-21T06:00:00Z'));
    expect(sum).toMatchObject({ extraPaid: 1, extraDue: 0 });
    await expect(recordEarlierPayment(db, ctx(), { member: p.federationId, feeCode: EXECUTIVE.extraClassFee, classes: '0', amountRupees: '5000', paidOn: '2026-12-21', method: 'upi', reference: 'UPI-EXEC-3' })).rejects.toThrow(/Classes paid for/);
  });

  it('is named on the public fee note and the desk', () => {
    expect(readFileSync('src/db/public-fees.ts', 'utf8')).toContain("'executive.extra-class':");
    expect(readFileSync('src/data/fee-additions-2026-11-08.ts', 'utf8')).toMatch(/code: 'executive\.extra-class'.*status: 'proposed'/);
    expect(readFileSync('src/pages/admin/records/[id].astro', 'utf8')).toContain('executiveSummary(db(), view.person.id)');
  });
});

describe('profiles: administrators add and change; the super admin may act alone', () => {
  it('an administrator’s change to a name is a request; the super admin’s is applied, and audited', async () => {
    const p = await createPerson(db, ctx(), { fullName: 'Wrong Name', dob: '2010-01-01' } as any);
    const byAdmin = await saveRecord(db, ctx(admin), p.id, { fullName: 'Right Name' });
    expect(byAdmin.requested.length).toBe(1);
    expect((await db.select().from(s.persons).where(eq(s.persons.id, p.id)))[0].fullName).toBe('Wrong Name');
    expect(isSuperAdmin(superAdmin)).toBe(true);
    expect(isSuperAdmin({ ...superAdmin, userId: null as any })).toBe(false);
    const bySuper = await saveRecord(db, ctx(superAdmin), p.id, { fullName: 'Right Name', dob: '2010-02-02' });
    expect(bySuper.changed).toEqual(expect.arrayContaining(['fullName', 'dob']));
    const row = (await db.select().from(s.persons).where(eq(s.persons.id, p.id)))[0];
    expect([row.fullName, String(row.dob)]).toEqual(['Right Name', '2010-02-02']);
    const audit = (await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityId, String(p.id)))).map((a: any) => a.newValue);
    expect(audit.some((v: any) => v?.governedChangeBySuperAdmin)).toBe(true);
  });

  it('the super admin may decide a request they filed; anyone else may not', async () => {
    const p = await createPerson(db, ctx(), { fullName: 'Kid One', dob: '2012-05-05' } as any);
    const mine = await requestProfileChange(db, ctx(admin), { personId: p.id, field: 'dob', newValue: '2012-06-06' });
    await expect(decideProfileChange(db, ctx(admin), { requestId: mine.id, decision: 'approved', reason: 'form' })).rejects.toMatchObject({ code: 'self_decision' });
    const owners = await requestProfileChange(db, ctx(superAdmin), { personId: p.id, field: 'gender', newValue: 'female' });
    await expect(decideProfileChange(db, ctx(superAdmin), { requestId: owners.id, decision: 'approved', reason: 'birth certificate seen' })).resolves.toMatchObject({ applied: true });
  });
});

describe('Under-12 categories', () => {
  it('kata and team kata for ages 10–11; kumite only with the weights the office types', () => {
    expect(ALL_AGE_GROUPS[0]).toMatchObject({ key: 'U12', minAge: 10, maxAge: 11 });
    expect(parseWeights('-30, -35,+40 nonsense')).toEqual([{ kg: 30, over: false }, { kg: 35, over: false }, { kg: 40, over: true }]);
    expect(planCategories([{ group: 'U12', discipline: 'kumite' }])).toEqual([]);
    const kata = planCategories([{ group: 'U12', discipline: 'kata' }, { group: 'U12', discipline: 'team_kata' }]);
    expect(kata.map((c) => c.code)).toEqual(['U12-M-KAT', 'U12-F-KAT', 'U12-M-TKAT', 'U12-F-TKAT']);
    expect(kata.every((c) => c.minAgeYears === 10 && c.maxAgeYears === 11)).toBe(true);
    const kumite = planCategories([{ group: 'U12', discipline: 'kumite', weights: { male: parseWeights('-30,+30'), female: parseWeights('-28,+28') } }]);
    expect(kumite.map((c) => c.label)).toEqual(['Under 12 Male Kumite −30 kg', 'Under 12 Male Kumite +30 kg', 'Under 12 Female Kumite −28 kg', 'Under 12 Female Kumite +28 kg']);
  });

  it('are added to an edition that already exists, once', async () => {
    const [ev] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2026-000050', title: 'Edition', kind: 'national_championship', status: 'registration_open' } as any).returning();
    const first = await addEditionCategories(db, ctx(), ev.id, [{ group: 'U12', discipline: 'kata' }]);
    expect(first.added.length).toBe(2);
    const again = await addEditionCategories(db, ctx(), ev.id, [{ group: 'U12', discipline: 'kata' }]);
    expect(again).toMatchObject({ added: [], skipped: 2 });
    expect(readFileSync('src/pages/admin/nkl.astro', 'utf8')).toContain("case 'add-categories':");
  });
});

describe('shop suggestions: one short list, built on the browser’s own activity', () => {
  const c = (key: string, category: string, base: number, from: string[] = []) => ({ key, category, base, why: key, from });
  it('at most four, at most two of a kind, nothing already held, the recent counting more', () => {
    const list = [c('gi', 'gi', 3, ['kit']), c('gi2', 'gi', 3), c('gi3', 'gi', 3), c('belt', 'belt', 2), c('bag', 'bag', 2, ['old']), c('mitts', 'protect', 2, ['kit']), c('held', 'bag', 9)];
    const out = rankSuggestions(list, { viewed: ['kit', 'x', 'y', 'old'], saved: [], basket: ['held'] });
    expect(out.length).toBe(4);
    expect(out.filter((o) => o.category === 'gi').length).toBe(2);
    expect(out.some((o) => o.key === 'held')).toBe(false);
    // gi: 3 plus the latest view; mitts 2 plus the latest view; bag 2 plus an
    // older view (1/4) beats belt, which nothing viewed points to.
    expect(out.map((o) => o.key)).toEqual(['gi', 'gi2', 'mitts', 'bag']);
  });
});
