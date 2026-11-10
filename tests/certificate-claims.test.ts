// Belts and certificates sent by the holder, approved by the office — the owner's
// 9 November request: "a form to collect the information of the belt; when they
// submit, the profile builds after approval; a person already registered adds it
// themselves and we approve it."
//
// Drives the real register: migrations 0000–latest in PGlite, the real legacy
// importer and the real grade record.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as cl from '../src/db/claims.schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { submitClaims, decideClaim, claimQueue, claimPhoto, readPhoto, myClaims, ordinalFor, ladderStep, isClaimError } from '../src/db/certificate-claims';
import { ForbiddenError, type Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://claims-test/pglite';
let db: any;
let office: Principal;
let secretary: Principal;
const ctx = (p: Principal) => ({ principal: p, reason: 'test', authority: 'test' }) as any;
const NOW = new Date('2026-11-09T10:00:00Z');

async function member(email: string, name: string, dob: string) {
  const u = await createUser(db, { email, password: 'correct horse battery staple 7' } as any);
  const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob, phone: '9876500001' });
  return { userId: u.id, personId: r.personId };
}
async function activeRanks(personId: number) {
  return db.select().from(s.rankRecords).where(and(eq(s.rankRecords.personId, personId), eq(s.rankRecords.status, 'active')));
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
  const a = await createUser(db, { email: 'office@example.com', password: 'correct horse battery staple 7' } as any);
  const b = await createUser(db, { email: 'secretary@example.com', password: 'correct horse battery staple 7' } as any);
  office = { userId: a.id, label: 'office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
  secretary = { userId: b.id, label: 'secretary', bindings: [{ role: 'GENERAL_SECRETARY', scopeType: 'national', scopeId: null }] };
}, 120_000);

describe('the grade ladder', () => {
  it('maps every belt to the register\'s ordinal scale (kyu 10..1, Dan 1..10)', () => {
    expect(ordinalFor('white-belt')).toMatchObject({ kind: 'kyu', ordinal: 10 });
    expect(ordinalFor('brown-belt-4th-kyu')).toMatchObject({ kind: 'kyu', ordinal: 4 });
    expect(ordinalFor('brown-belt-1st-kyu')).toMatchObject({ kind: 'kyu', ordinal: 1 });
    expect(ordinalFor('shodan')).toMatchObject({ kind: 'dan', ordinal: 1 });
    expect(ordinalFor('judan')).toMatchObject({ kind: 'dan', ordinal: 10 });
    expect(ordinalFor('purple-belt')).toBeNull();
    expect(ladderStep('dan', 1)).toBeGreaterThan(ladderStep('kyu', 1));
    expect(ladderStep('kyu', 1)).toBeGreaterThan(ladderStep('kyu', 4));
  });
});

describe('a registered member adds their own belts', () => {
  let m: { userId: number; personId: number };
  it('submitting writes nothing to the register; it waits for the office', async () => {
    m = await member('ravi@example.com', 'Ravi Kumar', '1990-03-02');
    const r = await submitClaims(db, {
      userId: m.userId,
      claimant: { name: 'Someone Else', dob: '2001-01-01' }, // ignored: the account's own record is used
      entries: [
        { level: 'brown-belt-1st-kyu', issuedOn: '2014-06-01', certificateNo: 'KY/2014/0101', issuingAuthority: 'MMAKF', examiner: 'Sensei A' },
        { level: 'shodan', issuedOn: '2016-08-15', certificateNo: 'BB/2016/0007', issuingAuthority: 'MMAKF' },
      ],
    }, NOW);
    expect(r.refs).toHaveLength(2);
    const rows = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.personId, m.personId));
    expect(rows.map((x: any) => [x.claimantName, x.kind, x.gradeOrdinal, x.status])).toEqual(expect.arrayContaining([
      ['Ravi Kumar', 'kyu', 1, 'submitted'], ['Ravi Kumar', 'dan', 1, 'submitted'],
    ]));
    expect(await db.select().from(s.certificates).where(eq(s.certificates.personId, m.personId))).toHaveLength(0);
    expect(await activeRanks(m.personId)).toHaveLength(0);
    expect((await myClaims(db, m.personId)).every((c: any) => c.status === 'submitted')).toBe(true);
  });

  it('approving the Shodan puts the certificate in the register and the grade on the profile', async () => {
    const [shodan] = (await claimQueue(db, office)).filter((c: any) => c.certificateNo === 'BB/2016/0007');
    expect(shodan.federationId).toMatch(/^MMAKF-/);
    const r = await decideClaim(db, ctx(office), { claimId: shodan.id, decision: 'approved' }, NOW);
    expect(r).toMatchObject({ status: 'approved', certificateNo: 'BB/2016/0007', gradeRecorded: true });
    const [cert] = await db.select().from(s.certificates).where(eq(s.certificates.certificateNo, 'BB/2016/0007'));
    expect(cert.personId).toBe(m.personId);
    expect(cert.snapshot.provenance).toBe('unverified_legacy');
    const ranks = await activeRanks(m.personId);
    expect(ranks.map((x: any) => [x.kind, x.gradeOrdinal])).toEqual([['dan', 1]]);
    const [claim] = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.id, shodan.id));
    expect(claim).toMatchObject({ status: 'approved', certificateId: cert.id, decidedByUserId: office.userId });
  });

  it('an older, lower grade approved later is kept as history and does not replace the Shodan', async () => {
    const [brown] = (await claimQueue(db, office)).filter((c: any) => c.certificateNo === 'KY/2014/0101');
    const r = await decideClaim(db, ctx(office), { claimId: brown.id, decision: 'approved' }, NOW);
    expect(r).toMatchObject({ status: 'approved', gradeRecorded: false });
    expect(await db.select().from(s.certificates).where(eq(s.certificates.certificateNo, 'KY/2014/0101'))).toHaveLength(1);
    expect((await activeRanks(m.personId)).map((x: any) => [x.kind, x.gradeOrdinal])).toEqual([['dan', 1]]);
  });

  it('a decided submission cannot be decided again, and a number already in the register cannot be sent', async () => {
    const [done] = await claimQueue(db, office, 'approved');
    await expect(decideClaim(db, ctx(office), { claimId: done.id, decision: 'rejected', reason: 'x' }, NOW)).rejects.toMatchObject({ code: 'decided' });
    await expect(submitClaims(db, { userId: m.userId, entries: [{ level: 'shodan', issuedOn: '2016-08-15', certificateNo: 'BB/2016/0007' }] }, NOW))
      .rejects.toMatchObject({ code: 'already_registered' });
  });
});

describe('someone not yet registered', () => {
  it('must give a name, date of birth and a way to be reached', async () => {
    const entry = { level: 'green-belt', issuedOn: '2012-01-10' };
    await expect(submitClaims(db, { claimant: { dob: '2000-01-01', phone: '9876543210' }, entries: [entry] }, NOW)).rejects.toMatchObject({ code: 'name_required' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', phone: '9876543210' }, entries: [entry] }, NOW)).rejects.toMatchObject({ code: 'dob_required' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', dob: '2000-01-01' }, entries: [entry] }, NOW)).rejects.toMatchObject({ code: 'contact_required' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', dob: '2000-01-01', phone: '9876543210' }, entries: [{ level: 'green-belt', issuedOn: '2030-01-01' }] }, NOW)).rejects.toMatchObject({ code: 'bad_date' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', dob: '2000-01-01', phone: '9876543210' }, entries: [{ level: 'green-belt', issuedOn: '1999-01-01' }] }, NOW)).rejects.toMatchObject({ code: 'bad_date' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', dob: '2000-01-01', phone: '9876543210' }, entries: [{ kind: 'instructor', issuedOn: '2012-01-10' }] }, NOW)).rejects.toMatchObject({ code: 'bad_title' });
    await expect(submitClaims(db, { claimant: { name: 'Asha Devi', dob: '2000-01-01', phone: '9876543210' }, entries: [entry], evidenceUrl: 'javascript:alert(1)' }, NOW)).rejects.toMatchObject({ code: 'evidence_url' });
  });

  it('on approval, a member record is created and the grade is on it', async () => {
    const r = await submitClaims(db, {
      claimant: { name: 'Asha Devi', dob: '2006-07-11', email: 'asha@example.com' },
      entries: [{ level: 'blue-belt-5th-kyu', issuedOn: '2019-01-20' }, { kind: 'referee', title: 'District kumite judge', issuedOn: '2021-03-01', issuingAuthority: 'District association' }],
    }, NOW);
    const queue = (await claimQueue(db, office)).filter((c: any) => r.refs.includes(c.ref));
    expect(queue.every((c: any) => c.federationId === null)).toBe(true);
    const grade = queue.find((c: any) => c.kind === 'kyu');
    const res = await decideClaim(db, ctx(office), { claimId: grade.id, decision: 'approved' }, NOW);
    expect(res.federationId).toMatch(/^MMAKF-/);
    expect(res.certificateNo).toBe(grade.ref); // no number printed: the reference stands in
    const [person] = await db.select().from(s.persons).where(eq(s.persons.federationId, res.federationId!));
    expect(person.fullName).toBe('Asha Devi');
    expect((await activeRanks(person.id)).map((x: any) => [x.kind, x.gradeOrdinal])).toEqual([['kyu', 5]]);

    // The second certificate finds the same person: no duplicate record.
    const referee = queue.find((c: any) => c.kind === 'referee');
    const res2 = await decideClaim(db, ctx(office), { claimId: referee.id, decision: 'approved' }, NOW);
    expect(res2.federationId).toBe(res.federationId);
    expect(res2.gradeRecorded).toBe(false);
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Asha Devi'))).toHaveLength(1);
  });
});

describe('the office decides, and only with the authority to', () => {
  it('rejecting needs a reason, which is stored for the holder', async () => {
    const r = await submitClaims(db, { claimant: { name: 'Vikram Rao', dob: '1985-05-05', phone: '9811122233' }, entries: [{ level: 'godan', issuedOn: '2010-01-01' }] }, NOW);
    const [c] = (await claimQueue(db, office)).filter((x: any) => x.ref === r.refs[0]);
    await expect(decideClaim(db, ctx(office), { claimId: c.id, decision: 'rejected' }, NOW)).rejects.toMatchObject({ code: 'reason_required' });
    await decideClaim(db, ctx(office), { claimId: c.id, decision: 'rejected', reason: 'No record of this grading; send the original certificate.' }, NOW);
    const [after] = await claimQueue(db, office, 'rejected');
    expect(after).toMatchObject({ ref: r.refs[0], decisionReason: 'No record of this grading; send the original certificate.' });
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Vikram Rao'))).toHaveLength(0);
  });

  it('a grade needs grade-award authority as well as certificate issue; a member cannot see the queue', async () => {
    const r = await submitClaims(db, { claimant: { name: 'Meena Iyer', dob: '1995-02-02', email: 'meena@example.com' }, entries: [{ level: 'nidan', issuedOn: '2020-02-02' }] }, NOW);
    const [c] = (await claimQueue(db, office)).filter((x: any) => x.ref === r.refs[0]);
    await expect(decideClaim(db, ctx(secretary), { claimId: c.id, decision: 'approved' }, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    const nobody: Principal = { userId: null, label: 'member', bindings: [] };
    await expect(claimQueue(db, nobody)).rejects.toBeInstanceOf(ForbiddenError);
    // Nothing was written by the refused approval.
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Meena Iyer'))).toHaveLength(0);
    const [still] = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.id, c.id));
    expect(still.status).toBe('submitted');
  });

  it('the office enters a record by member ID, without contact details', async () => {
    const m = await member('kiran@example.com', 'Kiran Patel', '2008-09-09');
    const [p] = await db.select({ f: s.persons.federationId }).from(s.persons).where(eq(s.persons.id, m.personId));
    const { ids } = await submitClaims(db, { userId: office.userId, office: true, claimant: { memberId: p.f.toLowerCase() }, entries: [{ level: 'orange-belt', issuedOn: '2022-04-04' }] }, NOW);
    const r = await decideClaim(db, ctx(office), { claimId: ids[0], decision: 'approved' }, NOW);
    expect(r).toMatchObject({ federationId: p.f, gradeRecorded: true });
    const [claim] = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.id, ids[0]));
    expect(claim.submittedByUserId).toBeNull();
    expect(claim.personId).toBe(m.personId);
    await expect(submitClaims(db, { office: true, claimant: { memberId: 'MMAKF-MEM-1900-000000' }, entries: [{ level: 'orange-belt', issuedOn: '2022-04-04' }] }, NOW))
      .rejects.toSatisfy((e: unknown) => isClaimError(e) && (e as any).code === 'no_member');
  });
});


// The owner, 10 November 2026: "take its image and authenticate it, and no need
// to save". A photo is held only until the record is decided.
describe('a photo of the certificate: checked, then deleted', () => {
  // The smallest real JPEG and PNG headers, and a file that only claims to be one.
  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString('base64');
  const fake = 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');

  it('accepts real pictures only, whatever the label says', () => {
    expect(readPhoto(jpeg)?.type).toBe('image/jpeg');
    expect(readPhoto(png)?.type).toBe('image/png');
    expect(readPhoto('')).toBeNull();
    expect(() => readPhoto(fake)).toThrow(/not a picture/);
    expect(() => readPhoto('data:text/html;base64,PGI+')).toThrow(/JPEG, PNG or WebP/);
    expect(() => readPhoto('data:image/jpeg;base64,' + Buffer.alloc(800 * 1024, 0xff).toString('base64'))).toThrow(/too large/);
  });

  it('is kept while waiting, never sent in the list, opened one at a time, and deleted on decision', async () => {
    const r = await submitClaims(db, { claimant: { name: 'Photo Sender', dob: '1990-02-02', phone: '9876511111' }, entries: [{ level: 'green-belt', issuedOn: '2015-05-05', photo: jpeg }] }, NOW);
    const id = r.ids[0];
    const queued = (await claimQueue(db, office)).find((c: any) => c.id === id)!;
    expect(queued.hasPhoto).toBe(true);
    expect('evidenceImage' in queued).toBe(false);
    const photo = await claimPhoto(db, office, id);
    expect(photo?.dataUrl).toBe(jpeg);
    expect(photo?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const aMember: Principal = { userId: 4242, label: 'member', bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
    await expect(claimPhoto(db, aMember, id)).rejects.toBeInstanceOf(ForbiddenError);

    await decideClaim(db, ctx(office), { claimId: id, decision: 'rejected', reason: 'The certificate number is not legible.' }, NOW);
    expect(await claimPhoto(db, office, id)).toBeNull();
    const [row] = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.id, id));
    expect(row.evidenceImage).toBeNull();
    expect(row.evidenceImageSha256).toBe(photo!.sha256);
    expect(row.evidenceImagePurgedAt).not.toBeNull();
  });
});
