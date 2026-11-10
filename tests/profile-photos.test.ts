// Profile photos, shown only with consent (the owner, 10 November 2026:
// "yes, we can take the consent of children"). An adult consents for
// themselves; a child's photo is added by the parent or guardian; consent is
// recorded word for word and withdrawing it deletes the photo.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { addChild } from '../src/db/family';
import { setProfilePhoto, removeProfilePhoto, ageOn, PHOTO_POLICY, PHOTO_CONSENT_SELF, type PhotoStore } from '../src/db/profile-photos';
import { publicAthleteProfile } from '../src/db/athletes';
import type { Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://profile-photos-test/pglite';
let db: any;
let n = 0;
const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]), Buffer.alloc(400, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
const FAKE = 'data:image/jpeg;base64,' + Buffer.from('<html><script>alert(1)</script></html>').toString('base64');

function fakeStore() {
  const puts: string[] = [];
  const dels: string[] = [];
  const store: PhotoStore = {
    put: async (_b, _t, pathname) => { const url = `https://store.example.public.blob.vercel-storage.com/${pathname}`; puts.push(url); return { url }; },
    del: async (url) => { dels.push(url); },
  };
  return { store, puts, dels };
}

async function account(name: string, dob: string) {
  const u = await createUser(db, { email: `member${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
  const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob, phone: `98762${String(10000 + n).slice(-5)}` });
  const principal: Principal = { userId: u.id, label: name, bindings: [{ role: 'MEMBER', scopeType: 'national', scopeId: null }] };
  return { userId: u.id, personId: r.personId as number, ctx: { principal } as any };
}
const consents = (personId: number) => db.select().from(idn.consentRecords)
  .where(and(eq(idn.consentRecords.subjectPersonId, personId), eq(idn.consentRecords.policyKey, PHOTO_POLICY.key)));

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
});

describe('age', () => {
  it('counts whole years on a date', () => {
    expect(ageOn('2008-11-11', new Date('2026-11-10T12:00:00Z'))).toBe(17);
    expect(ageOn('2008-11-10', new Date('2026-11-10T12:00:00Z'))).toBe(18);
    expect(ageOn(null, new Date())).toBeNull();
  });
});

describe('an adult adds their own photo', () => {
  it('only with the box ticked, only a real picture, and records the consent word for word', async () => {
    const me = await account('Rohan Gupta', '1990-01-01');
    const { store, puts } = fakeStore();
    await expect(setProfilePhoto(db, me.ctx, { subjectPersonId: me.personId, image: JPEG, consent: false }, store)).rejects.toMatchObject({ code: 'consent_required' });
    await expect(setProfilePhoto(db, me.ctx, { subjectPersonId: me.personId, image: FAKE, consent: true }, store)).rejects.toMatchObject({ code: 'bad_photo' });
    expect(puts).toHaveLength(0);

    const r = await setProfilePhoto(db, me.ctx, { subjectPersonId: me.personId, image: JPEG, consent: true }, store);
    expect(r.capacity).toBe('self');
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, me.personId));
    expect(p.photoUrl).toBe(puts[0]);
    const [c] = await consents(me.personId);
    expect(c).toMatchObject({ decision: 'granted', capacity: 'self', policyVersion: PHOTO_POLICY.version });
    expect(c.evidence.wording).toBe(PHOTO_CONSENT_SELF);
    expect(c.evidence.sha256).toMatch(/^[0-9a-f]{64}$/);

    // The public register entry shows it.
    await db.update(s.persons).set({ status: 'active' }).where(eq(s.persons.id, me.personId));
    expect((await publicAthleteProfile(db, p.federationId))?.photoUrl).toBe(puts[0]);
  });
});

describe("a child's photo", () => {
  it('a member under 18 cannot add their own; the parent who added them can, and can remove it', async () => {
    // Registered as an adult, then the office corrects the date of birth to 2011.
    const teen = await account('Kabir Verma', '1999-06-06');
    await db.update(s.persons).set({ dob: '2011-06-06' }).where(eq(s.persons.id, teen.personId));
    const { store, puts, dels } = fakeStore();
    await expect(setProfilePhoto(db, teen.ctx, { subjectPersonId: teen.personId, image: JPEG, consent: true }, store)).rejects.toMatchObject({ code: 'guardian_needed' });

    const parent = await account('Sunita Sharma', '1985-03-14');
    const child = await addChild(db, { userId: parent.userId, fullName: 'Aarav Sharma', dob: '2016-07-02', relation: 'Mother', consent: 'on' });
    const r = await setProfilePhoto(db, parent.ctx, { subjectPersonId: child.personId, image: JPEG, consent: true }, store);
    expect(r.capacity).toBe('staff');
    const [c] = await consents(child.personId);
    expect(c).toMatchObject({ decision: 'granted', capacity: 'staff', givenByPersonId: parent.personId });
    expect(c.evidence).toMatchObject({ claimedCapacity: 'guardian' });
    expect(c.evidence.wording).toMatch(/As Aarav Sharma's parent or guardian/);

    // A second photo replaces the first, which is deleted.
    await setProfilePhoto(db, parent.ctx, { subjectPersonId: child.personId, image: JPEG, consent: true }, store);
    expect(dels).toEqual([puts[0]]);

    // Nobody else can touch it.
    const stranger = await account('Unrelated Adult', '1980-01-01');
    await expect(setProfilePhoto(db, stranger.ctx, { subjectPersonId: child.personId, image: JPEG, consent: true }, store)).rejects.toMatchObject({ code: 'not_allowed' });
    await expect(removeProfilePhoto(db, stranger.ctx, { subjectPersonId: child.personId }, store)).rejects.toMatchObject({ code: 'not_allowed' });

    // Removing withdraws consent, unlinks the photo and deletes it.
    const rm = await removeProfilePhoto(db, parent.ctx, { subjectPersonId: child.personId }, store);
    expect(rm.removed).toBe(true);
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, child.personId));
    expect(p.photoUrl).toBeNull();
    expect(dels).toEqual([puts[0], puts[1]]);
    const records = await consents(child.personId);
    expect(records.map((x: any) => x.decision).sort()).toEqual(['granted', 'granted', 'withdrawn']);
  });
});
