// A new student can go from "I registered" to "I paid for a course" on their own,
// and an existing member links the record they already have instead of becoming two.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { createUser, resolvePrincipal } from '../src/db/users';
import { claimMemberRecord, createLearnerProfile, ageOn, normalisePhone, KIN_GUARDIAN_CONSENT_WORDING, guardianConsentWording, GUARDIAN_CONSENT_WORDING } from '../src/db/learner-profile';
import { importFeeMaster } from '../src/db/fee-register';
import { startCoursePayment } from '../src/db/course-payments';
import { legacyAdminPrincipal } from '../src/lib/rbac';

const NOW = new Date('2026-11-07T06:00:00Z');

describe('small rules', () => {
  it('age is counted to the birthday, not the year', () => {
    expect(ageOn('2008-11-07', NOW)).toBe(18);
    expect(ageOn('2008-11-08', NOW)).toBe(17);
  });
  it('mobile numbers compare on their last ten digits', () => {
    expect(normalisePhone('+91 98765-43210')).toBe('9876543210');
    expect(normalisePhone('09876543210')).toBe('9876543210');
    expect(normalisePhone('12345')).toBeNull();
  });
  it('the member page offers both doors and posts to the profile API', () => {
    const page = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(page).toContain('id="claimForm"');
    expect(page).toContain('id="createForm"');
    expect(page).toContain('/api/my/profile');
  });
  it('a child is registered in the same form, not sent to another one', () => {
    const page = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(page).toContain('name="guardianName"');
    expect(page).toContain('name="guardianConsent"');
    expect(page).not.toContain('(choose Athlete)');
    // Signed out, the way to an account is offered, not "write to the office".
    expect(page).toContain('href={registerHref}');
    expect(page).not.toContain('Member accounts are created by the federation office');
  });
});

describe('the self-service member record, against a real schema', () => {
  let db: any;
  const MIGRATIONS = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
  const account = async (email: string) => createUser(db, { email, password: 'correct horse battery staple 1' } as any);

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of MIGRATIONS) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    await db.insert(s.persons).values({
      federationId: 'MMAKF-MEM-2019-000042', fullName: 'Existing Member', dob: '1990-05-15',
      email: 'old-address@example.com', phone: '9000000042', status: 'active',
    });
  }, 120_000);

  it('an existing member links their own record with member ID and date of birth', async () => {
    const u = await account('member@example.com');
    const r = await claimMemberRecord(db, { userId: u.id, federationId: 'mmakf-mem-2019-000042', dob: '1990-05-15' });
    expect(r).toMatchObject({ federationId: 'MMAKF-MEM-2019-000042', fullName: 'Existing Member' });
    const [row] = await db.select().from(s.users).where(eq(s.users.id, u.id));
    expect(row.personId).toBe(r.personId);
    // The record's own address is told, so a claim with someone else's details is noticed.
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.personId, r.personId));
    expect(notes.some((n: any) => n.channel === 'email' && /linked to a sign-in/.test(n.title))).toBe(true);
  });

  it('a wrong date of birth and an unknown ID get the same answer, so IDs cannot be discovered', async () => {
    const u = await account('prober@example.com');
    const a = await claimMemberRecord(db, { userId: u.id, federationId: 'MMAKF-MEM-2019-000042', dob: '1991-01-01' }).catch((e) => e);
    const b = await claimMemberRecord(db, { userId: u.id, federationId: 'MMAKF-MEM-1900-999999', dob: '1990-05-15' }).catch((e) => e);
    expect(a.code).toBe('no_match');
    expect(b.code).toBe('no_match');
    expect(a.message).toBe(b.message);
  });

  it('one record, one account: a record already linked elsewhere is refused', async () => {
    const u = await account('second@example.com');
    await expect(claimMemberRecord(db, { userId: u.id, federationId: 'MMAKF-MEM-2019-000042', dob: '1990-05-15' }))
      .rejects.toMatchObject({ code: 'linked_elsewhere' });
  });

  it('a new adult creates a learner record with a register ID, linked to their account', async () => {
    const u = await account('newcomer@example.com');
    const r = await createLearnerProfile(db, { userId: u.id, fullName: '  Asha   Kumari ', dob: '1998-03-02', phone: '+91 91234 56789', city: 'Ranchi' }, NOW);
    expect(r.federationId).toMatch(/^MMAKF-MEM-\d{4}-\d{6}$/);
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, r.personId));
    expect(p).toMatchObject({ fullName: 'Asha Kumari', dob: '1998-03-02', phone: '9123456789', email: 'newcomer@example.com', status: 'pending' });
    const [row] = await db.select().from(s.users).where(eq(s.users.id, u.id));
    expect(row.personId).toBe(r.personId);
    await expect(createLearnerProfile(db, { userId: u.id, fullName: 'Again', dob: '1998-03-02', phone: '9123456789' }, NOW))
      .rejects.toMatchObject({ code: 'already_linked' });
  });

  it('never a second record for an existing member: the same name and date of birth is sent to the claim door', async () => {
    const u = await account('someone-else@example.com');
    // Spacing, case and word order do not make a different person.
    const err = await createLearnerProfile(db, { userId: u.id, fullName: 'member  EXISTING', dob: '1990-05-15', phone: '9999999999' }, NOW).catch((e) => e);
    expect(err.code).toBe('possible_duplicate');
    // That record is already linked (by the first test), and the message says so.
    expect(err.message).toMatch(/already linked to another sign-in/);
  });

  it('families share a mobile and an email: a second person on the same contacts is NOT refused', async () => {
    // Same mobile as the existing member, same email as that member's record, different person.
    const v = await account('old-address@example.com');
    const r = await createLearnerProfile(db, { userId: v.id, fullName: 'Sister Member', dob: '1993-09-09', phone: '+91 90000 00042' }, NOW);
    expect(r.created).toBe(true);
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, r.personId));
    expect(p).toMatchObject({ fullName: 'Sister Member', phone: '9000000042' });
    expect(p.matchKey).toBe('member sister');
    // The shared contacts are filed against the new record, unverified...
    const contacts = await db.select().from(idn.personContacts).where(eq(idn.personContacts.personId, r.personId));
    expect(contacts.map((c: any) => c.kind).sort()).toEqual(['email', 'phone']);
    expect(contacts.every((c: any) => c.verifiedAt == null)).toBe(true);
    // ...and a shared phone alone is too weak to queue the family for review.
    const raised = await db.select().from(idn.duplicateCandidates);
    expect(raised).toHaveLength(0);
  });

  it('a same-name, same-birthday record that nobody has linked yet is pointed at the claim form', async () => {
    await db.insert(s.persons).values({
      federationId: 'MMAKF-MEM-2020-000777', fullName: 'Unclaimed Person', dob: '1985-02-02', status: 'active',
    });
    const w = await account('unclaimed@example.com');
    const err = await createLearnerProfile(db, { userId: w.id, fullName: 'Unclaimed Person', dob: '1985-02-02', phone: '9811100000' }, NOW).catch((e) => e);
    expect(err.code).toBe('possible_duplicate');
    expect(err.message).toMatch(/member ID on your card or certificate/);
  });

  it('a child\'s record needs a parent or guardian\'s name, mobile and consent, and is not made without them', async () => {
    const u = await account('teen@example.com');
    const child = { userId: u.id, fullName: 'Young Learner', dob: '2012-01-01', phone: '9876500000' };
    await expect(createLearnerProfile(db, child, NOW)).rejects.toMatchObject({ code: 'guardian_required' });
    await expect(createLearnerProfile(db, { ...child, guardian: { name: 'Meena Devi', phone: '9876500001' } }, NOW))
      .rejects.toMatchObject({ code: 'guardian_required' });   // consent not ticked
    await expect(createLearnerProfile(db, { ...child, guardian: { name: 'young learner', phone: '9876500001', consent: 'on' } }, NOW))
      .rejects.toMatchObject({ code: 'guardian_required' });   // the child's own name
    const [row] = await db.select().from(s.users).where(eq(s.users.id, u.id));
    expect(row.personId).toBeNull();
    expect((await db.select().from(s.persons).where(eq(s.persons.fullName, 'Young Learner')))).toHaveLength(0);
  });

  it('with them, the child\'s record is made at once and the guardian is recorded for the office to confirm', async () => {
    const u = await account('parent@example.com');
    const r = await createLearnerProfile(db, {
      userId: u.id, fullName: 'Riya Kumari', dob: '2014-06-01', phone: '9876511111', city: 'Guwahati',
      guardian: { name: 'Meena Kumari', phone: '+91 98765 22222', relation: 'Mother', consent: 'on' },
    }, NOW);
    expect(r).toMatchObject({ created: true, guardianRecorded: true });
    const [userRow] = await db.select().from(s.users).where(eq(s.users.id, u.id));
    expect(userRow.personId).toBe(r.personId);

    const [rel] = await db.select().from(idn.personRelationships).where(eq(idn.personRelationships.subjectPersonId, r.personId));
    expect(rel).toMatchObject({ type: 'authorized_guardian', status: 'asserted' });
    expect((rel.evidence as any).statedRelationship).toBe('Mother');
    const [guardian] = await db.select().from(s.persons).where(eq(s.persons.id, rel.holderPersonId));
    expect(guardian).toMatchObject({ fullName: 'Meena Kumari', phone: '9876522222', status: 'pending' });

    const [consent] = await db.select().from(idn.consentRecords).where(eq(idn.consentRecords.subjectPersonId, r.personId));
    expect(consent).toMatchObject({ policyKey: 'guardian.application', decision: 'granted', capacity: 'staff', givenByPersonId: guardian.id, relationshipId: rel.id });
    expect(consent.policyVersion).toMatch(/^wording:[0-9a-f]{12}$/);
  });

  it('filled on karate.net.in, the consent recorded is the wording shown there, and a refusal names that site\'s office', async () => {
    expect(guardianConsentWording('kin')).toBe(KIN_GUARDIAN_CONSENT_WORDING);
    expect(guardianConsentWording()).toBe(GUARDIAN_CONSENT_WORDING);
    // The KIN wording names MMAKF once, in the credit KIN's pages allow, as the one who keeps the record.
    expect(KIN_GUARDIAN_CONSENT_WORDING.match(/MMAKF/g)).toHaveLength(1);
    expect(KIN_GUARDIAN_CONSENT_WORDING).toMatch(/organised by MMAKF, which keeps this record\./);
    const u = await account('kin-parent@example.com');
    const r = await createLearnerProfile(db, {
      userId: u.id, fullName: 'Kavya Rao', dob: '2015-02-02', phone: '9876577777', site: 'kin',
      guardian: { name: 'Lata Rao', phone: '9876577778', relation: 'Mother', consent: true },
    }, NOW);
    const [consent] = await db.select().from(idn.consentRecords).where(eq(idn.consentRecords.subjectPersonId, r.personId));
    const crypto = await import('node:crypto');
    expect(consent.policyVersion).toBe(`wording:${crypto.createHash('sha256').update(KIN_GUARDIAN_CONSENT_WORDING).digest('hex').slice(0, 12)}`);
    expect(consent.evidence).toMatchObject({ wording: KIN_GUARDIAN_CONSENT_WORDING, site: 'kin' });
    // The same person again, from karate.net.in: told to write to KIN's office, never MMAKF's.
    const twin = await account('kin-twin@example.com');
    const dup = await createLearnerProfile(db, {
      userId: twin.id, fullName: 'Kavya Rao', dob: '2015-02-02', phone: '9876577779', site: 'kin',
      guardian: { name: 'Lata Rao', phone: '9876577778', relation: 'Mother', consent: true },
    }, NOW).catch((e) => e);
    expect(dup).toMatchObject({ code: 'possible_duplicate' });
    expect(dup.message).toMatch(/connect@karate\.net\.in/);
    expect(dup.message).not.toMatch(/mmakf\.in|form on the left/);
    const miss = await claimMemberRecord(db, { userId: twin.id, federationId: 'MMAKF-MEM-1999-999999', dob: '1990-01-01', site: 'kin' }).catch((e) => e);
    expect(miss).toMatchObject({ code: 'no_match' });
    expect(miss.message).toMatch(/connect@karate\.net\.in/);
  });

  it('an adult needs no guardian, and guardian fields sent anyway are ignored', async () => {
    const u = await account('adult-with-extra@example.com');
    const r = await createLearnerProfile(db, {
      userId: u.id, fullName: 'Grown Learner', dob: '1990-01-01', phone: '9876533333',
      guardian: { name: 'Someone', phone: '9876544444', consent: 'on' },
    }, NOW);
    expect(r.guardianRecorded).toBe(false);
    expect(await db.select().from(idn.personRelationships).where(eq(idn.personRelationships.subjectPersonId, r.personId))).toHaveLength(0);
  });

  it('the whole journey: register -> create record -> pay for a course, as an ordinary account with no role', async () => {
    await importFeeMaster(db, { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any);
    const [course] = await db.insert(s.courses).values({
      slug: 'journey-course', title: 'Course 01 – Taste the Discipline', status: 'published',
      feeCode: 'course.shotokan.01-taste-the-discipline',
    }).returning();

    const u = await account('journey@example.com');
    const created = await createLearnerProfile(db, { userId: u.id, fullName: 'Journey Learner', dob: '1995-07-07', phone: '9811111111' }, NOW);
    const [userRow] = await db.select().from(s.users).where(eq(s.users.id, u.id));
    const principal = await resolvePrincipal(db, u.id, userRow.sessionEpoch ?? 0);
    expect(principal).toBeTruthy();
    expect(principal!.bindings ?? []).toHaveLength(0);   // a plain learner: no role at all

    const started = await startCoursePayment(db, { principal, reason: null, authority: 'user' } as any, {
      courseId: course.id, personId: created.personId, buyerName: 'Journey Learner', email: 'journey@example.com',
    });
    // The course fee, plus the one-time ₹500 admission a new student pays with their first payment.
    expect(started).toMatchObject({ totalPaise: 800000 + 50000, reused: false });
    const orderLines = await db.select().from(s.orderLines).where(eq(s.orderLines.orderId, started.orderId));
    expect(orderLines.map((l: any) => l.feeCode).sort()).toEqual(['admission.academy', 'course.shotokan.01-taste-the-discipline']);
    const [enrolment] = await db.select().from(s.enrolments)
      .where(and(eq(s.enrolments.courseId, course.id), eq(s.enrolments.personId, created.personId)));
    expect(enrolment.status).toBe('pending_payment');
  });
});
