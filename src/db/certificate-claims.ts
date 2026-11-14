// Belt and certificate records, submitted by the holder and approved by the office.
//
// The owner, 9 November 2026: "add a form to collect the information of the
// belt; when they submit, the profile builds after approval — and a person
// already registered should be able to add it themselves, and we approve it."
//
// SUBMITTING WRITES NOTHING TO THE REGISTER. A claim waits in
// certificate_claims. APPROVING does two things, through the engines that
// already own them:
//   · the certificate goes into the SAME register as every other, through
//     importLegacyCertificates() — matched to the holder by member ID or name
//     and date of birth, a record created only when nobody matches, the number
//     kept as printed, and marked as a legacy record, never as an examination;
//   · a kyu or Dan grade goes into the member's grade record through
//     recordLegacyGrade(), so "current grade" on their profile is the new one —
//     unless the record already holds a higher grade, which an older
//     certificate must never replace.
// Approving a grade needs the authority to award grades (rank:award) as well as
// to issue certificates; rejecting needs a reason the holder is told. The
// decision is always a person's: nothing here approves by itself.

import crypto from 'node:crypto';
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as cl from '@/db/claims.schema';
import type { AuditContext } from '@/db/federation';
import { importLegacyCertificates, type LegacyRow, type CertificateKind } from '@/db/legacy-certificates';
import { recordLegacyGrade } from '@/db/grading';
import { LEVELS } from '@/data/academy-catalogue';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { queue, sendEmailNow } from '@/lib/notifications';

type DB = any;

export class ClaimError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'ClaimError'; }
}
export const isClaimError = (e: unknown): e is ClaimError => e instanceof ClaimError;

/** Certificates that are not a belt grade. A belt is chosen from GRADE_OPTIONS. */
export const OTHER_KINDS = [
  { key: 'instructor', label: 'Instructor certificate' },
  { key: 'referee', label: 'Referee or judge certificate' },
  { key: 'course', label: 'Course completion' },
  { key: 'event', label: 'Event, camp or seminar' },
] as const;

export const GRADE_OPTIONS = LEVELS.map((l) => ({ slug: l.slug, label: `${l.grade} · ${l.name}`, kind: l.kind }));

/** The grade ordinal the register uses: kyu 10..1, Dan 1..10. */
export function ordinalFor(slug: string): { kind: 'kyu' | 'dan'; ordinal: number; title: string } | null {
  const l = LEVELS.find((x) => x.slug === slug);
  if (!l) return null;
  return l.kind === 'kyu'
    ? { kind: 'kyu', ordinal: 11 - l.order, title: `${l.name} (${l.grade})` }
    : { kind: 'dan', ordinal: l.order - 10, title: `${l.name} (${l.grade})` };
}

/** One step up the ladder from 10th Kyu (1) to 10th Dan (20), for comparing grades. */
export const ladderStep = (kind: string, ordinal: number) => (kind === 'dan' ? 10 + ordinal : 11 - ordinal);

const CERT_KIND: Record<string, CertificateKind> = {
  kyu: 'kyu_grade', dan: 'dan_grade', instructor: 'instructor', referee: 'official', course: 'course_completion', event: 'event_participation',
};

const isoDate = (v: unknown): string | null => {
  const t = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : null;
};
const clean = (v: unknown, max: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max) || null;

export interface ClaimEntry {
  /** A belt from the ladder (LEVELS slug), or empty for another certificate. */
  level?: unknown;
  kind?: unknown;
  title?: unknown;
  issuedOn: unknown;
  certificateNo?: unknown;
  issuingAuthority?: unknown;
  examiner?: unknown;
  dojo?: unknown;
  notes?: unknown;
  /** A photo of the certificate as a data: URL (JPEG, PNG or WebP), checked and then deleted on decision. */
  photo?: unknown;
}

/** The largest photo kept for checking, after the browser has shrunk it. */
export const MAX_PHOTO_BYTES = 700 * 1024;

/** A certificate photo: the bytes must really be a JPEG, PNG or WebP image, whatever the label says. */
export function readPhoto(raw: unknown, n = ''): { type: string; base64: string; sha256: string } | null {
  if (raw == null || raw === '') return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(raw));
  if (!m) throw new ClaimError('bad_photo', `${n}the photo must be a JPEG, PNG or WebP picture.`);
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length) throw new ClaimError('bad_photo', `${n}the photo is empty.`);
  if (bytes.length > MAX_PHOTO_BYTES) throw new ClaimError('photo_too_large', `${n}the photo is too large; take it again a little further away.`);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  const real = jpeg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : null;
  if (!real) throw new ClaimError('bad_photo', `${n}that file is not a picture.`);
  return { type: real, base64: bytes.toString('base64'), sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

/**
 * Submit one or more records for approval.
 *   · a signed-in member submits for their own record (userId);
 *   · anyone else gives their name, date of birth and a way to reach them;
 *   · the office enters one on someone's behalf (office: true), by member ID or
 *     by name and date of birth, with no contact details required.
 */
export async function submitClaims(
  db: DB,
  input: {
    userId?: number | null;
    office?: boolean;
    claimant?: { name?: unknown; dob?: unknown; email?: unknown; phone?: unknown; memberId?: unknown };
    entries: ClaimEntry[];
    evidenceUrl?: unknown;
  },
  now: Date = new Date(),
): Promise<{ ids: number[]; refs: string[] }> {
  const entries = Array.isArray(input.entries) ? input.entries.filter(Boolean).slice(0, 20) : [];
  if (!entries.length) throw new ClaimError('no_entries', 'Add at least one belt or certificate.');

  let personId: number | null = null;
  let name: string | null = null;
  let dob: string | null = null;
  let email: string | null = null;
  let phone: string | null = null;
  const memberId = String(input.claimant?.memberId ?? '').trim().toUpperCase();

  // An account with a member record adds to that record. An account without one
  // (signed up, never registered) is treated like a visitor, but still told.
  const [account] = input.userId != null && !input.office
    ? await db.select({ personId: s.users.personId, email: s.users.email }).from(s.users).where(eq(s.users.id, input.userId)).limit(1)
    : [];
  if (account?.personId) {
    const [p] = await db.select({ fullName: s.persons.fullName, dob: s.persons.dob, phone: s.persons.phone }).from(s.persons).where(eq(s.persons.id, account.personId)).limit(1);
    personId = Number(account.personId);
    name = p?.fullName ?? null;
    dob = p?.dob ? String(p.dob).slice(0, 10) : null;
    email = account.email ?? null;
    phone = p?.phone ?? null;
  } else if (input.office && memberId) {
    const [p] = await db.select({ id: s.persons.id, fullName: s.persons.fullName, dob: s.persons.dob, phone: s.persons.phone, email: s.persons.email })
      .from(s.persons).where(sql`upper(${s.persons.federationId}) = ${memberId}`).limit(1);
    if (!p) throw new ClaimError('no_member', `No member has the ID ${memberId}.`);
    personId = Number(p.id);
    name = p.fullName;
    dob = p.dob ? String(p.dob).slice(0, 10) : null;
    email = p.email ?? null;
    phone = p.phone ?? null;
  } else {
    name = clean(input.claimant?.name, 120);
    dob = isoDate(input.claimant?.dob);
    email = clean(input.claimant?.email, 254)?.toLowerCase() ?? account?.email ?? null;
    phone = String(input.claimant?.phone ?? '').replace(/[^\d+]/g, '').slice(0, 16) || null;
    if (!name || name.length < 2) throw new ClaimError('name_required', 'Enter the full name as it is on the certificates.');
    if (!dob) throw new ClaimError('dob_required', 'Enter the date of birth: it is how the record is matched.');
    if (dob >= now.toISOString().slice(0, 10)) throw new ClaimError('dob_required', 'That date of birth is not possible.');
    if (email && !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) throw new ClaimError('email_invalid', 'That email address does not look right.');
    if (!input.office && !email && (!phone || phone.replace(/\D/g, '').length < 10)) {
      throw new ClaimError('contact_required', 'Give an email address or a 10-digit mobile number, so the office can reach you.');
    }
  }
  const evidenceUrl = clean(input.evidenceUrl, 500);
  if (evidenceUrl && !/^https:\/\/\S+$/i.test(evidenceUrl)) throw new ClaimError('evidence_url', 'A link to the certificate photo must start with https://');

  const today = now.toISOString().slice(0, 10);
  const rows: any[] = [];
  const numbers = new Set<string>();
  for (const [i, e] of entries.entries()) {
    const n = entries.length > 1 ? `Entry ${i + 1}: ` : '';
    const issuedOn = isoDate(e.issuedOn);
    if (!issuedOn || issuedOn > today) throw new ClaimError('bad_date', `${n}enter the date it was awarded (not in the future).`);
    if (dob && issuedOn < dob) throw new ClaimError('bad_date', `${n}the award date is before the date of birth.`);
    const levelSlug = String(e.level ?? '').trim();
    let kind: string;
    let title: string;
    let ordinal: number | null = null;
    if (levelSlug) {
      const g = ordinalFor(levelSlug);
      if (!g) throw new ClaimError('bad_grade', `${n}choose the belt from the list.`);
      kind = g.kind; title = g.title; ordinal = g.ordinal;
    } else {
      kind = String(e.kind ?? '');
      if (!OTHER_KINDS.some((k) => k.key === kind)) throw new ClaimError('bad_kind', `${n}choose a belt, or say what kind of certificate it is.`);
      title = clean(e.title, 160) ?? '';
      if (title.length < 3) throw new ClaimError('bad_title', `${n}give the certificate's title as printed.`);
    }
    const photo = readPhoto(e.photo, n);
    const certificateNo = clean(e.certificateNo, 80);
    if (certificateNo) {
      if (numbers.has(certificateNo.toUpperCase())) throw new ClaimError('duplicate_number', `${n}certificate ${certificateNo} is listed twice.`);
      numbers.add(certificateNo.toUpperCase());
      const [exists] = await db.select({ id: s.certificates.id }).from(s.certificates).where(eq(s.certificates.certificateNo, certificateNo)).limit(1);
      if (exists) throw new ClaimError('already_registered', `${n}certificate ${certificateNo} is already in the register. Check it at /verify.`);
      const [pending] = await db.select({ id: cl.certificateClaims.id }).from(cl.certificateClaims)
        .where(and(eq(cl.certificateClaims.certificateNo, certificateNo), eq(cl.certificateClaims.status, 'submitted'))).limit(1);
      if (pending) throw new ClaimError('already_submitted', `${n}certificate ${certificateNo} is already waiting for the office.`);
    }
    rows.push({
      ref: `CLM-${now.getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      personId, submittedByUserId: input.office ? null : input.userId ?? null,
      claimantName: name!, claimantDob: dob, claimantEmail: email, claimantPhone: phone,
      kind, title, gradeOrdinal: ordinal, certificateNo, issuedOn,
      issuingAuthority: clean(e.issuingAuthority, 160), examiner: clean(e.examiner, 120), dojo: clean(e.dojo, 160),
      notes: clean(e.notes, 1000), evidenceUrl, status: 'submitted', createdAt: now,
      ...(photo ? { evidenceImage: photo.base64, evidenceImageType: photo.type, evidenceImageSha256: photo.sha256 } : {}),
    });
  }
  const inserted = await db.insert(cl.certificateClaims).values(rows).returning({ id: cl.certificateClaims.id, ref: cl.certificateClaims.ref });
  return { ids: inserted.map((r: any) => r.id), refs: inserted.map((r: any) => r.ref) };
}

/** A decided record keeps no picture: only the fingerprint of the one that was checked. */
function purgePhoto(now: Date) {
  return {
    evidenceImage: null,
    evidenceImageType: null,
    evidenceImagePurgedAt: sql`case when ${cl.certificateClaims.evidenceImage} is not null then ${now.toISOString()}::timestamptz else ${cl.certificateClaims.evidenceImagePurgedAt} end`,
  };
}

/** Claims for the office, newest first. */
export async function claimQueue(db: DB, principal: Principal, status: 'submitted' | 'approved' | 'rejected' = 'submitted', limit = 100) {
  assertCanAnywhere(principal, 'certificate:issue');
  // The photo itself is never part of the list: it is fetched one at a time
  // by claimPhoto(), so a long queue does not carry every picture with it.
  const { evidenceImage, ...columns } = getTableColumns(cl.certificateClaims);
  const rows = await db.select({
    claim: columns,
    hasPhoto: sql<boolean>`${evidenceImage} is not null`,
    federationId: s.persons.federationId,
  }).from(cl.certificateClaims)
    .leftJoin(s.persons, eq(s.persons.id, cl.certificateClaims.personId))
    .where(eq(cl.certificateClaims.status, status))
    .orderBy(desc(cl.certificateClaims.createdAt)).limit(Math.min(500, Math.max(1, limit)));
  return rows.map((r: any) => ({ ...r.claim, hasPhoto: Boolean(r.hasPhoto), federationId: r.federationId ?? null }));
}

/** One record's certificate photo, for the office checking it; null once the record is decided. */
export async function claimPhoto(db: DB, principal: Principal, claimId: number): Promise<{ dataUrl: string; sha256: string | null } | null> {
  assertCanAnywhere(principal, 'certificate:issue');
  const [r] = await db.select({ image: cl.certificateClaims.evidenceImage, type: cl.certificateClaims.evidenceImageType, sha: cl.certificateClaims.evidenceImageSha256 })
    .from(cl.certificateClaims).where(eq(cl.certificateClaims.id, Number(claimId))).limit(1);
  if (!r?.image || !r.type) return null;
  return { dataUrl: `data:${r.type};base64,${r.image}`, sha256: r.sha ?? null };
}

/** How many wait for a decision (for the admin menu and the dashboard). */
export async function claimsWaiting(db: DB): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(cl.certificateClaims).where(eq(cl.certificateClaims.status, 'submitted'));
  return Number(r?.n ?? 0);
}

/** A member's own submissions, for their page. */
export async function myClaims(db: DB, personId: number) {
  return db.select({
    ref: cl.certificateClaims.ref, title: cl.certificateClaims.title, issuedOn: cl.certificateClaims.issuedOn,
    certificateNo: cl.certificateClaims.certificateNo, status: cl.certificateClaims.status,
    decisionReason: cl.certificateClaims.decisionReason, createdAt: cl.certificateClaims.createdAt,
  }).from(cl.certificateClaims).where(eq(cl.certificateClaims.personId, personId))
    .orderBy(desc(cl.certificateClaims.createdAt)).limit(50);
}

/**
 * Approve or reject one claim. Approval writes the certificate and the grade
 * through their own engines; the claim records where they went.
 */
export async function decideClaim(
  db: DB,
  ctx: AuditContext,
  input: { claimId: number; decision: 'approved' | 'rejected'; reason?: unknown },
  now: Date = new Date(),
): Promise<{ status: string; federationId: string | null; certificateNo: string | null; gradeRecorded: boolean }> {
  assertCanAnywhere(ctx.principal, 'certificate:issue');
  const [claim] = await db.select().from(cl.certificateClaims).where(eq(cl.certificateClaims.id, Number(input.claimId))).limit(1);
  if (!claim) throw new ClaimError('not_found', 'No such submission.');
  if (claim.status !== 'submitted') throw new ClaimError('decided', `This submission was already ${claim.status}.`);
  const reason = clean(input.reason, 500);
  const deciderUserId = ctx.principal?.userId ?? null;

  if (input.decision === 'rejected') {
    if (!reason) throw new ClaimError('reason_required', 'Say why it is not approved: the holder is told.');
    await db.update(cl.certificateClaims).set({ status: 'rejected', decisionReason: reason, decidedByUserId: deciderUserId, decidedAt: now, ...purgePhoto(now) })
      .where(and(eq(cl.certificateClaims.id, claim.id), eq(cl.certificateClaims.status, 'submitted')));
    await tellHolder(db, claim, `Your ${claim.title} record was not approved`,
      `The MMAKF office could not approve your ${claim.title} record (${claim.ref}): ${reason}\nReply to this message or send it again with the correction.`);
    return { status: 'rejected', federationId: null, certificateNo: null, gradeRecorded: false };
  }
  if (input.decision !== 'approved') throw new ClaimError('bad_decision', 'Choose approve or reject.');

  const isGrade = claim.kind === 'kyu' || claim.kind === 'dan';
  if (isGrade) assertCanAnywhere(ctx.principal, 'rank:award');

  let memberId: string | null = null;
  if (claim.personId) {
    const [p] = await db.select({ f: s.persons.federationId }).from(s.persons).where(eq(s.persons.id, claim.personId)).limit(1);
    memberId = p?.f ?? null;
  }
  const certificateNo: string = claim.certificateNo || claim.ref;
  const row: LegacyRow = {
    line: 1,
    certificateNo,
    holderName: claim.claimantName,
    dob: claim.claimantDob ? String(claim.claimantDob).slice(0, 10) : null,
    memberId,
    kind: CERT_KIND[claim.kind] ?? 'other',
    title: claim.title,
    issuedOn: String(claim.issuedOn).slice(0, 10),
    issuingAuthority: claim.issuingAuthority || 'As stated by the holder',
    notes: [
      `Submitted by the holder as ${claim.ref}`,
      claim.examiner ? `examiner: ${claim.examiner}` : null,
      claim.dojo ? `dojo: ${claim.dojo}` : null,
      claim.evidenceUrl ? `evidence: ${claim.evidenceUrl}` : null,
      claim.notes ? `holder's note: ${claim.notes}` : null,
    ].filter(Boolean).join('; '),
  };
  const report = await importLegacyCertificates(db, ctx, [row], { sourceLabel: `holder's submission ${claim.ref}`, now });
  const planned = report.rows[0];
  if (!planned || planned.outcome === 'error') {
    throw new ClaimError('cannot_record', planned?.error ?? 'The record could not be matched to one person. Check the name, date of birth or member ID.');
  }
  if (planned.outcome === 'exists') throw new ClaimError('already_registered', `Certificate ${certificateNo} is already in the register.`);

  const federationId = planned.federationId ?? memberId;
  const [person] = federationId
    ? await db.select({ id: s.persons.id }).from(s.persons).where(sql`upper(${s.persons.federationId}) = ${String(federationId).toUpperCase()}`).limit(1)
    : [];
  const [cert] = await db.select({ id: s.certificates.id }).from(s.certificates).where(eq(s.certificates.certificateNo, certificateNo)).limit(1);

  // The grade goes on the record unless the record already holds this grade or a
  // higher one: an older certificate is history, not a demotion.
  let gradeRecorded = false;
  if (isGrade && person) {
    const active = await db.select({ kind: s.rankRecords.kind, ordinal: s.rankRecords.gradeOrdinal }).from(s.rankRecords)
      .where(and(eq(s.rankRecords.personId, person.id), eq(s.rankRecords.status, 'active')));
    const claimed = ladderStep(claim.kind, Number(claim.gradeOrdinal));
    const highest = Math.max(0, ...active.map((r: any) => ladderStep(r.kind, Number(r.ordinal))));
    if (claimed > highest) {
      await recordLegacyGrade(db, ctx, {
        personId: person.id, kind: claim.kind, gradeLabel: claim.title, gradeOrdinal: Number(claim.gradeOrdinal),
        awardedOn: String(claim.issuedOn).slice(0, 10), awardedBy: claim.issuingAuthority ?? undefined,
        evidence: `Certificate ${certificateNo} submitted by the holder (${claim.ref}) and approved by the office.`,
      }, now);
      gradeRecorded = true;
    }
  }

  await db.update(cl.certificateClaims).set({
    status: 'approved', decisionReason: reason, decidedByUserId: deciderUserId, decidedAt: now,
    certificateId: cert?.id ?? null, personId: claim.personId ?? person?.id ?? null, ...purgePhoto(now),
  }).where(and(eq(cl.certificateClaims.id, claim.id), eq(cl.certificateClaims.status, 'submitted')));
  await tellHolder(db, { ...claim, personId: claim.personId ?? person?.id ?? null }, `Your ${claim.title} record is approved`,
    `The MMAKF office approved your ${claim.title} record (${claim.ref}). It is on your MMAKF member record${federationId ? ` ${federationId}` : ''}, and anyone can check certificate ${certificateNo} at https://www.mmakf.in/verify.`);
  return { status: 'approved', federationId: federationId ?? null, certificateNo, gradeRecorded };
}

/** In-app and email for an account holder; a direct email for someone without an account yet. */
async function tellHolder(db: DB, claim: any, title: string, body: string) {
  if (claim.submittedByUserId) {
    // A decision on a member's own record is FORMAL (communication policy): emailed, first in the day's queue.
    for (const channel of ['in_app', 'email'] as const) {
      await queue(db, { userId: claim.submittedByUserId, personId: claim.personId ?? null, channel, title, body, linkUrl: '/belt-record', priority: channel === 'email' ? 'high' : undefined }).catch(() => {});
    }
    return;
  }
  if (claim.claimantEmail) await sendEmailNow(claim.claimantEmail, title, body, { db, priority: 'high', label: 'Belt or certificate record: the decision' }).catch(() => null);
}
