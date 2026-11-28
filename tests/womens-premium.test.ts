// The Women's Self-Defence Premium Small-Batch option (owner, 28 November 2026).
// A new offering beside the standard batch and one-to-one, whose fees are
// untouched; enquiry first, a batch with a female instructor from the
// register, approval before any place, never more than six, and the premium
// fee payable only with a confirmed place.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { FEE_ADDITIONS } from '../src/data/fee-additions-2026-11-08';
import { FAMILIES, familyOffer, isOfferedTier, offeredFor, tierLabel, OFFERED } from '../src/lib/course-tiers';
import {
  submitPremiumEnquiry, createPremiumBatch, updatePremiumBatch, approvePremiumBatch, placeEnquiry, confirmEnquiry,
  scheduledPremiumBatches, hasConfirmedPremiumPlace, femaleInstructors, isPremiumError, premiumEnquiries,
} from '../src/db/womens-premium';
import type { Principal } from '../src/lib/rbac';

let db: any;
let woman = 0, man = 0, payer = 0;
const desk: Principal = { userId: 90, label: 'training office', bindings: [{ role: 'TRAINING_DIRECTOR', scopeType: 'national', scopeId: null }] as any };
const ctx = { principal: desk, reason: null, authority: 'test' };
const fee = (code: string) => FEE_ADDITIONS.find((a) => a.code === code)!;

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) { const t = stmt.trim(); if (t) await pg.exec(t); }
  }
  db = drizzle(pg, { schema: s });
  await db.insert(s.users).values({ id: 90, email: 'office@example.test', status: 'active' }).onConflictDoNothing();
  const [w] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-007001', fullName: 'Sensei Meera', status: 'active', gender: 'female' }).returning();
  const [m] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-007002', fullName: 'Sensei Arun', status: 'active', gender: 'male' }).returning();
  woman = w.id; man = m.id;
  for (const pid of [woman, man]) await db.insert(s.instructorQuals).values({ personId: pid, level: 'instructor', grantedOn: '2020-01-01', status: 'active' } as any);
  const [p] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-007003', fullName: 'Priya', status: 'active', gender: 'female' }).returning();
  payer = p.id;
  await db.insert(s.users).values({ id: 91, email: 'priya@example.test', status: 'active', personId: payer }).onConflictDoNothing();
});

describe('the three options', () => {
  it('adds the premium fee at ₹36,000 a month, proposed like every figure, and leaves standard and one-to-one as they were', () => {
    expect(fee('womens-self-defence.onsite.premium.month')).toMatchObject({ amountPaise: 3_600_000, kind: 'training', status: 'proposed' });
    expect(fee('womens-self-defence.onsite.batch.month').amountPaise).toBe(1_800_000);
    expect(fee('womens-self-defence.onsite.one-to-one.month').amountPaise).toBe(9_000_000);
  });

  it('offers a premium batch in person on this course only; every other course keeps the general rule', () => {
    expect(offeredFor('womens-self-defence', 'onsite')).toEqual(['batch', 'premium', 'one-to-one']);
    expect(isOfferedTier('womens-self-defence.onsite.premium.month')).toBe(true);
    expect(OFFERED.onsite).toEqual(['batch', 'one-to-one']);
    expect(isOfferedTier('training.onsite.premium.student-month')).toBe(false);
    const fam = FAMILIES['womens-self-defence'];
    expect([tierLabel(fam, 'batch'), tierLabel(fam, 'premium'), tierLabel(fam, 'one-to-one')]).toEqual(['Standard batch', 'Premium small batch', 'Personal training (one-to-one)']);
    expect(fam.includes.onsite.premium).toEqual(expect.arrayContaining(['At most 6 participants in a batch', 'Women-only, with a female instructor']));
  });

  it('shows premium as an enquiry, never a payment, even before its fee is approved', () => {
    const offer = familyOffer(FAMILIES['womens-self-defence'], []);
    const premium = offer.modes.find((m) => m.mode === 'onsite')!.options.find((o) => o.tier === 'premium')!;
    expect(premium.enquiry).toMatchObject({ href: '/courses/programmes/womens-self-defence/premium', label: 'Enquire' });
    expect(premium.fee).toBeNull();
    const component = readFileSync('src/components/CourseFamily.astro', 'utf8');
    expect(component).toContain('if (o.enquiry) return { href: o.enquiry.href');
  });
});

describe('enquiry, batch, approval, place', () => {
  it('records an enquiry of at most six, with location and schedule', async () => {
    const e = await submitPremiumEnquiry(db, null, { name: 'Asha', phone: '98000 11111', city: 'Ranchi', preferredDays: 'Mon, Wed', preferredTimes: '7 am', participants: '4' });
    expect(e).toMatchObject({ status: 'new', participants: 4, city: 'Ranchi' });
    expect(e.ref).toMatch(/^MMAKF-WPE-/);
    expect(isPremiumError(await submitPremiumEnquiry(db, null, { name: 'X', phone: '9800011111', city: 'Ranchi', participants: '7' }).catch((x) => x))).toBe(true);
  });

  it('takes only a female instructor from the register, and approves only with instructor, venue and schedule', async () => {
    expect((await femaleInstructors(db)).filter((p) => p.source === 'register').map((p) => p.id)).toEqual([woman]);
    await expect(createPremiumBatch(db, ctx, { city: 'Ranchi', instructorPersonId: man })).rejects.toThrow(/female instructor/);
    const b = await createPremiumBatch(db, ctx, { city: 'Ranchi' });
    await expect(approvePremiumBatch(db, ctx, b.id)).rejects.toThrow(/female instructor/);
    await updatePremiumBatch(db, ctx, b.id, { instructorPersonId: woman });
    await expect(approvePremiumBatch(db, ctx, b.id)).rejects.toThrow(/venue and the schedule/);
    expect(await scheduledPremiumBatches(db)).toEqual([]);
    await updatePremiumBatch(db, ctx, b.id, { venue: 'MMAKF Dojo, Lalpur', schedule: 'Mon, Wed, Fri · 7–8 am' });
    await approvePremiumBatch(db, ctx, b.id);
    expect(await scheduledPremiumBatches(db)).toEqual([expect.objectContaining({ city: 'Ranchi', placesLeft: 6 })]);
    await expect(approvePremiumBatch(db, { ...ctx, principal: { userId: 99, label: 'x', bindings: [] } as any }, b.id)).rejects.toThrow();
  });

  it("also takes a Lady Instructor from the federation's published people list, and never a free-text name (0123)", async () => {
    // The people list here is the seed's (no Redis in tests): Sensei Sumitra Devi, "Lady Instructor · Tournament Secretary".
    const people = (await femaleInstructors(db)).filter((p) => p.source === 'people');
    expect(people).toEqual([{ key: 'n:Sensei Sumitra Devi', name: 'Sensei Sumitra Devi', source: 'people', id: null }]);
    await expect(createPremiumBatch(db, ctx, { city: 'Ramgarh', instructor: 'n:Sensei Vikas Pathak' })).rejects.toThrow(/female instructor/);
    await expect(createPremiumBatch(db, ctx, { city: 'Ramgarh', instructor: 'n:Someone Else' })).rejects.toThrow(/female instructor/);
    const b = await createPremiumBatch(db, ctx, { city: 'Ramgarh', instructor: 'n:Sensei Sumitra Devi', venue: 'MMAKF Dojo, Ramgarh', schedule: 'Wed · 5–6 pm' });
    expect(b).toMatchObject({ instructorName: 'Sensei Sumitra Devi', instructorPersonId: null });
    expect(await approvePremiumBatch(db, ctx, b.id)).toMatchObject({ status: 'approved' });
  });

  it('never lets a batch pass six, even with places given at the same moment', async () => {
    const b = await createPremiumBatch(db, ctx, { city: 'Patna', instructorPersonId: woman, venue: 'Hall', schedule: 'Sat 9 am' });
    const es = [];
    for (let i = 0; i < 3; i++) es.push(await submitPremiumEnquiry(db, null, { name: `P${i}`, phone: `98000222${i}0`, city: 'Patna', participants: '3' }));
    const results = await Promise.allSettled(es.map((e) => placeEnquiry(db, ctx, e.id, b.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const placed = await db.select().from(premiumEnquiries).where(eq(premiumEnquiries.batchId, b.id));
    expect(placed.reduce((t: number, r: any) => t + r.participants, 0)).toBe(6);
    // A place is confirmed only once the batch is approved.
    await expect(confirmEnquiry(db, ctx, placed[0].id)).rejects.toThrow(/Approve the batch/);
  });

  it('lets the premium fee be paid only with a confirmed place in an approved batch', async () => {
    expect(await hasConfirmedPremiumPlace(db, payer)).toBe(false);
    const [b] = await db.select().from((await import('../src/db/womens-premium')).premiumBatches).where(eq((await import('../src/db/womens-premium')).premiumBatches.city, 'Ranchi'));
    const e = await submitPremiumEnquiry(db, { userId: 91, label: 'priya', bindings: [] } as any, { name: 'Priya', phone: '9800033333', email: 'priya@example.test', city: 'Ranchi', participants: '1' });
    await placeEnquiry(db, ctx, e.id, b.id);
    expect(await hasConfirmedPremiumPlace(db, payer)).toBe(false);
    await confirmEnquiry(db, ctx, e.id);
    expect(await hasConfirmedPremiumPlace(db, payer)).toBe(true);
    const guard = readFileSync('src/db/public-fees.ts', 'utf8');
    expect(guard).toContain("code.startsWith(PREMIUM_FEE_PREFIX) && !(await hasConfirmedPremiumPlace(db, personId))");
  });
});
