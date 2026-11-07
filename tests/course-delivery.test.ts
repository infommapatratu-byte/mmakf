// Courses taught online, in person, or both — against a real schema.
//
// The office asked for courses that run both ways. The fee master prices most
// programmes twice (online batch / on-site batch), so a learner on a course
// taught both ways chooses, and the choice decides which approved fee is
// charged. An in-person course has no online lessons and must still publish.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { importFeeMaster } from '../src/db/fee-register';
import { startCoursePayment, activatePaidCourseEnrolments } from '../src/db/course-payments';
import { setDelivery, getDelivery, deliveryMap, attendModes, inPersonSeatsTaken } from '../src/db/course-delivery';
import { publishCourse, createCourse } from '../src/db/academy';
import { legacyAdminPrincipal } from '../src/lib/rbac';

const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const ONLINE_FEE = 'training.online.standard.month';      // ₹1,500
const ONSITE_FEE = 'training.onsite.one-to-one.month';    // ₹50,000

describe('the doors are wired', () => {
  it('the admin API, the admin page and the learner page all carry delivery', () => {
    const api = readFileSync('src/pages/api/admin/academy.ts', 'utf8');
    expect(api).toContain("case 'set-delivery':");
    expect(api).toContain('setDelivery(');
    const admin = readFileSync('src/pages/admin/academy.astro', 'utf8');
    expect(admin).toContain('data-action="set-delivery"');
    expect(admin).toMatch(/name="mode" value="hybrid"/);
    const my = readFileSync('src/pages/my/courses.astro', 'utf8');
    expect(my).toContain('data-attend={w.attend}');
    expect(my).toContain("attend: button.dataset.attend");
    const learnerApi = readFileSync('src/pages/api/academy/[...action].ts', 'utf8');
    expect(learnerApi).toContain('attend: attendOf(body.attend)');
  });

  it('no in-person field on the admin page is `required` (hidden required fields block submission)', () => {
    const admin = readFileSync('src/pages/admin/academy.astro', 'utf8');
    for (const name of ['venue', 'schedule', 'startsOn', 'seatLimit', 'inPersonFeeCode']) {
      for (const m of admin.matchAll(new RegExp(`<(input|select)[^>]*name="${name}"[^>]*>`, 'g'))) {
        expect(m[0]).not.toMatch(/\brequired\b/);
      }
    }
  });
});

describe('delivery against a real schema', () => {
  let db: any;
  let personId: number;
  let otherId: number;
  let hybridId: number;
  let inPersonId: number;

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    await importFeeMaster(db, ctx);
    const [p] = await db.insert(s.persons).values({ federationId: 'MMAKF-A-2026-90021', fullName: 'Hybrid Learner', email: 'h@example.com' }).returning();
    const [q] = await db.insert(s.persons).values({ federationId: 'MMAKF-A-2026-90022', fullName: 'Second Learner', email: 'q@example.com' }).returning();
    personId = p.id; otherId = q.id;
  }, 120_000);

  it('a course with no delivery row is online', async () => {
    const c = await createCourse(db, ctx, { slug: 'plain', title: 'Plain online course' } as any);
    expect(await getDelivery(db, c.id)).toMatchObject({ mode: 'online', stored: false });
  });

  it('in-person delivery refuses to save without a venue and a schedule', async () => {
    const c = await createCourse(db, ctx, { slug: 'dojo-only', title: 'Dojo course', feeCode: ONSITE_FEE } as any);
    inPersonId = c.id;
    await expect(setDelivery(db, ctx, { courseId: c.id, mode: 'in_person', venue: 'Ranchi dojo' }))
      .rejects.toMatchObject({ code: 'in_person_needs_venue' });
  });

  it('an in-person course with no lessons publishes once it has a venue and schedule', async () => {
    await expect(publishCourse(db, ctx, inPersonId)).rejects.toMatchObject({ code: 'empty_course' });
    await setDelivery(db, ctx, { courseId: inPersonId, mode: 'in_person', venue: 'Ranchi dojo', schedule: 'Sat 7–9 am', seatLimit: 1 });
    expect(await publishCourse(db, ctx, inPersonId)).toMatchObject({ status: 'published' });
  });

  it('a published course keeps its mode, but its venue can still be corrected', async () => {
    await expect(setDelivery(db, ctx, { courseId: inPersonId, mode: 'online' })).rejects.toMatchObject({ code: 'mode_locked' });
    const d = await setDelivery(db, ctx, { courseId: inPersonId, mode: 'in_person', venue: 'Ranchi main dojo', schedule: 'Sat 7–9 am', seatLimit: 1 });
    expect(d.venue).toBe('Ranchi main dojo');
  });

  it('an in-person class with one seat fills, and the next learner is refused before any order', async () => {
    const first = await startCoursePayment(db, ctx, { courseId: inPersonId, personId });
    expect(first.totalPaise).toBe(5_000_000);
    expect(await inPersonSeatsTaken(db, inPersonId)).toBe(1);
    await expect(startCoursePayment(db, ctx, { courseId: inPersonId, personId: otherId })).rejects.toMatchObject({ code: 'class_full' });
    // The seat-holder can still resume their own payment.
    expect(await startCoursePayment(db, ctx, { courseId: inPersonId, personId })).toMatchObject({ reused: true });
    // And an in-person-only course cannot be taken online.
    await expect(startCoursePayment(db, ctx, { courseId: inPersonId, personId: otherId, attend: 'online' })).rejects.toMatchObject({ code: 'mode_not_offered' });
  });

  it('a course taught both ways charges the fee for the way the learner chooses', async () => {
    const c = await createCourse(db, ctx, { slug: 'both-ways', title: 'Both ways', feeCode: ONLINE_FEE } as any);
    hybridId = c.id;
    await setDelivery(db, ctx, { courseId: c.id, mode: 'hybrid', venue: 'Ranchi dojo', schedule: 'Sun 8 am', inPersonFeeCode: ONSITE_FEE });
    await db.insert(s.courseModules).values({ courseId: c.id, title: 'M1' });
    const [m] = await db.select().from(s.courseModules).where(eq(s.courseModules.courseId, c.id));
    await db.insert(s.lessons).values({ moduleId: m.id, courseId: c.id, title: 'Read me', kind: 'reading', body: 'Text' });
    expect(await publishCourse(db, ctx, c.id)).toMatchObject({ status: 'published' });

    const online = await startCoursePayment(db, ctx, { courseId: c.id, personId, attend: 'online' });
    expect(online.totalPaise).toBe(150_000);
    // Changing their mind raises a fresh order at the other fee.
    const inPerson = await startCoursePayment(db, ctx, { courseId: c.id, personId, attend: 'in_person' });
    expect(inPerson.totalPaise).toBe(5_000_000);
    expect(inPerson.orderId).not.toBe(online.orderId);
    expect((await attendModes(db, [inPerson.enrolmentId])).get(inPerson.enrolmentId)).toBe('in_person');

    // Paying the in-person order activates the enrolment.
    await db.update(s.orders).set({ status: 'paid', paidAt: new Date() }).where(eq(s.orders.id, inPerson.orderId));
    expect(await activatePaidCourseEnrolments(db, { orderId: inPerson.orderId })).toMatchObject({ activated: 1 });
  });

  it('a hybrid course with no separate in-person fee charges the same fee both ways', async () => {
    const c = await createCourse(db, ctx, { slug: 'same-fee', title: 'Same fee', feeCode: ONLINE_FEE } as any);
    await setDelivery(db, ctx, { courseId: c.id, mode: 'hybrid', venue: 'Dojo', schedule: 'Mon' });
    await db.update(s.courses).set({ status: 'published' }).where(eq(s.courses.id, c.id));
    expect((await startCoursePayment(db, ctx, { courseId: c.id, personId: otherId, attend: 'in_person' })).totalPaise).toBe(150_000);
  });

  it('deliveryMap answers for many courses at once', async () => {
    const m = await deliveryMap(db, [hybridId, inPersonId]);
    expect(m.get(hybridId)?.mode).toBe('hybrid');
    expect(m.get(inPersonId)?.mode).toBe('in_person');
  });
});

describe('before migration 0060 reaches the database', () => {
  it('reads fall back to online instead of breaking the page', async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema: s });
    expect((await deliveryMap(db, [1, 2])).get(2)).toMatchObject({ mode: 'online', stored: false });
    expect(await attendModes(db, [1])).toEqual(new Map());
  });

  it('saving in-person delivery says the database needs the update, not a raw error', async () => {
    const client = new PGlite();
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql') && x < '0060').sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    const db = drizzle(client, { schema: s });
    const c = await createCourse(db, ctx, { slug: 'old-db', title: 'Old database' } as any);
    await expect(setDelivery(db, ctx, { courseId: c.id, mode: 'in_person', venue: 'Dojo', schedule: 'Sat' }))
      .rejects.toMatchObject({ code: 'not_migrated' });
  }, 120_000);
});
