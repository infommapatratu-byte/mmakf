// Profile photos, shown only with consent.
//
// The owner, 10 November 2026: profiles may carry photos, "yes, we can take
// the consent of children". A photo appears on the public register entry and
// in federation listings only after consent to exactly that is recorded:
//
//   an adult      consents for themselves;
//   a child       (under 18) cannot: a parent or guardian consents, from their
//                 own account. A guardian the office has verified with the
//                 power to give consent records it as 'guardian'; the parent
//                 who added the child from their own account (the same
//                 standing on which they pay for the child) records it as a
//                 claim of guardianship, exactly as adding the child did.
//
// Consent is written to consent_records, which is append-only, with the
// wording agreed and the photo's SHA-256. Removing the photo writes a
// 'withdrawn' record, unlinks it from the person and deletes the file.
// Storage is passed in, so tests never reach the network.

import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import * as idn from './identity.schema';
import { recordConsent, guardianCan } from './identity';
import { childSourcePrefix } from './family';
import { writeAudit, type AuditContext } from './federation';
import { validateUpload, UploadError } from '../lib/uploads';
import { canAnywhere } from '../lib/rbac';

type DB = any;

export const PHOTO_POLICY = { key: 'public-profile-photo', version: '2026-11-10' } as const;
export const PHOTO_CONSENT_SELF =
  'I agree that this photo is shown publicly on my MMAKF register entry and in federation listings. I can remove it at any time.';
export const photoConsentGuardian = (name: string) =>
  `As ${name}'s parent or guardian, I agree that this photo is shown publicly on their MMAKF register entry and in federation listings. I can remove it at any time.`;

export class PhotoError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = 'PhotoError'; this.code = code; }
}
export const isPhotoError = (e: unknown): e is PhotoError => e instanceof PhotoError || (e as any)?.name === 'PhotoError';

export interface PhotoStore {
  put(bytes: Uint8Array, contentType: string, pathname: string): Promise<{ url: string }>;
  del(url: string): Promise<unknown>;
}

/** Age in whole years on a date, from an ISO date of birth. */
export function ageOn(dob: string | null | undefined, on: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob ?? ''));
  if (!m) return null;
  const today = on.toISOString().slice(0, 10);
  let age = Number(today.slice(0, 4)) - Number(m[1]);
  if (today.slice(5) < `${m[2]}-${m[3]}`) age--;
  return age;
}

interface Standing {
  subject: any;
  capacity: 'self' | 'guardian' | 'staff';
  givenByPersonId: number;
  relationshipId: number | null;
  wording: string;
  claimedGuardian: boolean;
}

/** Who this account is to the person in the photo, or a refusal saying why not. */
async function standing(db: DB, userId: number | null, subjectPersonId: number, now: Date): Promise<Standing> {
  if (userId == null) throw new PhotoError('sign_in', 'Sign in with your own account.');
  const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u?.personId) throw new PhotoError('no_member_record', 'Your account has no member record yet.');
  const [subject] = await db.select().from(s.persons).where(eq(s.persons.id, Number(subjectPersonId))).limit(1);
  if (!subject) throw new PhotoError('not_found', 'No such member.');
  const age = ageOn(subject.dob, now);

  if (subject.id === u.personId) {
    if (age != null && age < 18) {
      throw new PhotoError('guardian_needed', 'A member under 18 cannot agree to a public photo. A parent or guardian adds it from their own account, under My children.');
    }
    return { subject, capacity: 'self', givenByPersonId: u.personId, relationshipId: null, wording: PHOTO_CONSENT_SELF, claimedGuardian: false };
  }

  const rel = (await db.select({ id: idn.personRelationships.id, status: idn.personRelationships.status })
    .from(idn.personRelationships)
    .where(and(
      eq(idn.personRelationships.holderPersonId, u.personId),
      eq(idn.personRelationships.subjectPersonId, subject.id),
      inArray(idn.personRelationships.status, ['asserted', 'verified']),
    )).limit(1))[0] ?? null;
  const wording = photoConsentGuardian(subject.fullName);
  if (await guardianCan(db, { guardianPersonId: u.personId, subjectPersonId: subject.id, capability: 'give_consent', asOf: now })) {
    return { subject, capacity: 'guardian', givenByPersonId: u.personId, relationshipId: rel?.id ?? null, wording, claimedGuardian: false };
  }
  if (rel && String(subject.sourceRef ?? '').startsWith(childSourcePrefix(userId))) {
    return { subject, capacity: 'staff', givenByPersonId: u.personId, relationshipId: rel.id, wording, claimedGuardian: true };
  }
  throw new PhotoError('not_allowed', 'Only the member, or their parent or guardian, can add or remove this photo.');
}

/** Read and check the photo: a real JPEG, PNG or WebP under 3 MB, whatever its label says. */
function readImage(dataUrl: unknown): { bytes: Uint8Array; contentType: string; sha256: string } {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) throw new PhotoError('bad_photo', 'The photo must be a JPEG, PNG or WebP picture.');
  const bytes = new Uint8Array(Buffer.from(m[2], 'base64'));
  try {
    const v = validateUpload({ bytes, filename: `photo.${m[1].split('/')[1]}`, declaredType: m[1], purpose: 'profile_photograph' });
    return { bytes, contentType: v.contentType, sha256: v.sha256 };
  } catch (err) {
    if (err instanceof UploadError) throw new PhotoError('bad_photo', err.message);
    throw err;
  }
}

export async function setProfilePhoto(
  db: DB, ctx: AuditContext, input: { subjectPersonId: number; image: unknown; consent: unknown },
  store: PhotoStore, now: Date = new Date(),
) {
  if (input.consent !== true) throw new PhotoError('consent_required', 'Tick the box to agree to the photo being shown publicly.');
  const st = await standing(db, ctx.principal?.userId ?? null, Number(input.subjectPersonId), now);
  const img = readImage(input.image);
  const ext = img.contentType === 'image/png' ? 'png' : img.contentType === 'image/webp' ? 'webp' : 'jpg';
  const stored = await store.put(img.bytes, img.contentType, `profiles/${crypto.randomBytes(8).toString('hex')}.${ext}`);
  await recordConsent(db, ctx, {
    subjectPersonId: st.subject.id, policyKey: PHOTO_POLICY.key, policyVersion: PHOTO_POLICY.version,
    decision: 'granted', capacity: st.capacity, givenByPersonId: st.givenByPersonId, relationshipId: st.relationshipId,
    channel: 'web',
    evidence: { wording: st.wording, sha256: img.sha256, ...(st.claimedGuardian ? { claimedCapacity: 'guardian', accountUserId: ctx.principal?.userId ?? null } : {}) },
  });
  const previous = st.subject.photoUrl ?? null;
  await db.update(s.persons).set({ photoUrl: stored.url }).where(eq(s.persons.id, st.subject.id));
  if (previous && previous !== stored.url) await store.del(previous);
  await writeAudit(db, ctx, { entityType: 'person', entityId: st.subject.id, action: 'update', newValue: { event: 'profile_photo_set', capacity: st.capacity, sha256: img.sha256 } });
  return { url: stored.url, capacity: st.capacity };
}

/** Remove the photo: consent withdrawn, unlinked, and the file deleted. The office may also remove one. */
export async function removeProfilePhoto(db: DB, ctx: AuditContext, input: { subjectPersonId: number; reason?: string | null }, store: PhotoStore, now: Date = new Date()) {
  const office = canAnywhere(ctx.principal, 'person:write');
  let st: Standing | null = null;
  try {
    st = await standing(db, ctx.principal?.userId ?? null, Number(input.subjectPersonId), now);
  } catch (err) {
    if (!office || !isPhotoError(err) || err.code === 'not_found') throw err;
  }
  const [subject] = await db.select().from(s.persons).where(eq(s.persons.id, Number(input.subjectPersonId))).limit(1);
  if (!subject) throw new PhotoError('not_found', 'No such member.');
  const previous = subject.photoUrl ?? null;
  await recordConsent(db, ctx, {
    subjectPersonId: subject.id, policyKey: PHOTO_POLICY.key, policyVersion: PHOTO_POLICY.version,
    decision: 'withdrawn', capacity: st ? st.capacity : 'staff', givenByPersonId: st?.givenByPersonId ?? null,
    relationshipId: st?.relationshipId ?? null, channel: st ? 'web' : 'office',
    evidence: { ...(st ? {} : { removedByOffice: true, reason: String(input.reason ?? '').slice(0, 500) || null }) },
  });
  await db.update(s.persons).set({ photoUrl: null }).where(eq(s.persons.id, subject.id));
  if (previous) await store.del(previous);
  await writeAudit(db, ctx, { entityType: 'person', entityId: subject.id, action: 'update', newValue: { event: 'profile_photo_removed', byOffice: !st } });
  return { removed: Boolean(previous) };
}
