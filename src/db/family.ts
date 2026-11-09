// A parent's own account, and the children it acts for.
//
// THE GAP. The identity engine (src/db/identity.ts) already holds guardian
// relationships, per-capability grants (view, attendance, results, enrolment,
// pay), consent records and an office verification queue. But a relationship
// was only ever created when a MINOR registered — and then against a separate,
// account-less guardian record made for that child alone. A parent with two
// children got two guardian records, neither linked to their own sign-in, and
// no parent could pay for a child at all.
//
// NOW
//   · addChild(): from the parent's own account — the child's student record
//     (a self-registration, so the one-time admission applies once to the
//     child), an ASSERTED guardian relationship for the office to verify, and
//     the parent's consent recorded.
//   · linkChild(): a child who already has an MMAKF ID is claimed with the ID
//     and the date of birth; the claim waits for the office.
//   · childrenFor(): every child this account may act for, and how far.
//   · mayPayFor(): the one rule for paying on a child's behalf — a verified
//     relationship with the "pay" grant, OR a child this account added itself
//     (it supplied every fact on that record), and never a relationship that
//     was rejected or revoked.
// Verification of a guardian stays a human decision (/admin/guardianships).

import crypto from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as idn from '@/db/identity.schema';
import { createPersonForSource, type AuditContext } from '@/db/federation';
import { assertRelationship, recordConsent, guardianCan, computeMatchKey } from '@/db/identity';
import { checkLearnerFields, normalisePhone, ageOn, GUARDIAN_RELATIONS, GUARDIAN_CONSENT_WORDING } from '@/db/learner-profile';
import { legacyAdminPrincipal } from '@/lib/rbac';

type DB = any;

export class FamilyError extends Error {
  constructor(public code: string, message: string, public field: string | null = null) {
    super(message);
    this.name = 'FamilyError';
  }
}
export const isFamilyError = (e: unknown): e is FamilyError => e instanceof FamilyError;

const systemCtx = (userId: number, what: string): AuditContext => ({
  principal: legacyAdminPrincipal(),
  reason: `${what} by the holder of account #${userId}, through the self-service member area.`,
  authority: 'self-service',
} as AuditContext);

/** The source reference of a child added from a parent's account: a self-registration, so admission applies once. */
export const childSourcePrefix = (userId: number) => `self-registration:user:${userId}:child:`;

async function parentOf(db: DB, userId: number) {
  const [u] = await db.select({ id: s.users.id, personId: s.users.personId, email: s.users.email }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u) throw new FamilyError('no_account', 'Sign in first.');
  if (!u.personId) throw new FamilyError('no_record', 'Your own member record comes first: finish it on My MMAKF, then add your children.');
  const [p] = await db.select({ id: s.persons.id, fullName: s.persons.fullName, phone: s.persons.phone }).from(s.persons).where(eq(s.persons.id, u.personId)).limit(1);
  return { userId: u.id, email: String(u.email), personId: Number(u.personId), fullName: String(p?.fullName ?? ''), phone: p?.phone ?? null };
}

function consentVersion() {
  return `wording:${crypto.createHash('sha256').update(GUARDIAN_CONSENT_WORDING).digest('hex').slice(0, 12)}`;
}

/** Add a child from the parent's own account. */
export async function addChild(
  db: DB,
  input: { userId: number; fullName: unknown; dob: unknown; phone?: unknown; city?: unknown; relation?: unknown; consent?: unknown },
  now: Date = new Date(),
): Promise<{ personId: number; federationId: string; relationshipId: number }> {
  const parent = await parentOf(db, input.userId);
  if (!(input.consent === true || input.consent === 'on' || input.consent === 'true')) {
    throw new FamilyError('consent_required', 'Tick the consent box to add your child.', 'consent');
  }
  const relation = String(input.relation ?? '');
  // Checked first: the shared learner check would answer this with a sentence
  // about the guardian's name, which makes no sense on the parent's own form.
  const squash = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (squash(input.fullName) && squash(input.fullName) === squash(parent.fullName)) {
    throw new FamilyError('bad_input', 'Enter your child\'s name, not your own.', 'fullName');
  }
  // The child's own mobile if they have one, otherwise the parent's — the
  // record needs a number the office can reach.
  const phone = normalisePhone(input.phone) ?? normalisePhone(parent.phone);
  let checked;
  try {
    checked = checkLearnerFields({
      fullName: String(input.fullName ?? ''), dob: String(input.dob ?? ''), phone: phone ?? '', city: String(input.city ?? ''),
      guardian: { name: parent.fullName, phone: parent.phone ?? phone ?? '', relation, consent: 'on' },
    } as any, now);
  } catch (err: any) {
    throw new FamilyError(err?.code ?? 'bad_input', String(err?.message ?? 'Check the details.'), err?.field ?? null);
  }
  if (ageOn(checked.dob, now) >= 18) {
    throw new FamilyError('adult', 'An adult registers with their own account. Children under 18 are added here.', 'dob');
  }
  // The same person must not be recorded twice: a record with this name and
  // date of birth is linked with its MMAKF ID instead.
  const key = computeMatchKey(checked.fullName);
  const sameBirthday = await db.select({ id: s.persons.id, fullName: s.persons.fullName, matchKey: s.persons.matchKey })
    .from(s.persons).where(sql`${s.persons.dob} = ${checked.dob}`).limit(500);
  if (key && sameBirthday.some((p: any) => (p.matchKey ?? computeMatchKey(p.fullName)) === key)) {
    throw new FamilyError('possible_duplicate', 'MMAKF already holds a record with this name and date of birth — very likely your child. Link it with the MMAKF ID on their card or certificate instead.', 'fullName');
  }

  const ctx = systemCtx(parent.userId, 'Child added from a parent account');
  const child = await createPersonForSource(db, ctx, {
    fullName: checked.fullName,
    dob: checked.dob,
    phone: checked.phone,
    city: checked.city,
    sourceRef: `${childSourcePrefix(parent.userId)}${crypto.randomUUID()}`,
    status: 'pending',
  } as any);
  const rel = await assertRelationship(db, ctx, {
    holderPersonId: parent.personId,
    subjectPersonId: child.id,
    type: 'authorized_guardian',
    evidence: {
      source: 'parent-account',
      statedRelationship: (GUARDIAN_RELATIONS as readonly string[]).includes(relation) ? relation : null,
      accountUserId: parent.userId,
      note: 'The child was added from the parent\'s own account, with the consent box ticked. Awaiting the office\'s verification.',
    },
  });
  await recordConsent(db, ctx, {
    subjectPersonId: child.id,
    policyKey: 'guardian.application',
    policyVersion: consentVersion(),
    decision: 'granted',
    capacity: 'staff',
    givenByPersonId: parent.personId,
    relationshipId: rel.id,
    channel: 'parent-account',
    evidence: { wording: GUARDIAN_CONSENT_WORDING, claimedCapacity: 'guardian', accountUserId: parent.userId },
  } as any);
  return { personId: child.id, federationId: child.federationId, relationshipId: rel.id };
}

/**
 * Claim a child who already has an MMAKF ID. The same answer is given for an
 * unknown ID and a wrong date of birth, so the form cannot be used to find
 * out which IDs exist.
 */
export async function linkChild(
  db: DB,
  input: { userId: number; memberId: unknown; dob: unknown; relation?: unknown },
): Promise<{ relationshipId: number; created: boolean }> {
  const parent = await parentOf(db, input.userId);
  const memberId = String(input.memberId ?? '').trim().toUpperCase();
  const dob = String(input.dob ?? '').trim();
  const nope = new FamilyError('no_match', 'No record matches that MMAKF ID and date of birth. Check both, or write to admin@mmakf.in.');
  if (!/^MMAKF-[A-Z]+-\d{4}-\d{6}$/.test(memberId) || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw nope;
  const [child] = await db.select({ id: s.persons.id, dob: s.persons.dob }).from(s.persons).where(sql`upper(${s.persons.federationId}) = ${memberId}`).limit(1);
  if (!child || String(child.dob ?? '').slice(0, 10) !== dob) throw nope;
  if (child.id === parent.personId) throw new FamilyError('self', 'That is your own record.');
  const relation = String(input.relation ?? '');
  const ctx = systemCtx(parent.userId, 'Child linked from a parent account');
  const rel = await assertRelationship(db, ctx, {
    holderPersonId: parent.personId,
    subjectPersonId: child.id,
    type: 'authorized_guardian',
    evidence: {
      source: 'parent-account-link',
      statedRelationship: (GUARDIAN_RELATIONS as readonly string[]).includes(relation) ? relation : null,
      accountUserId: parent.userId,
      note: 'Claimed with the child\'s MMAKF ID and date of birth. Awaiting the office\'s verification.',
    },
  });
  return { relationshipId: rel.id, created: rel.created };
}

export interface ChildLink {
  personId: number;
  federationId: string;
  fullName: string;
  dob: string | null;
  relationshipId: number;
  /** 'verified' by the office, or 'asserted' (waiting). */
  status: string;
  /** This account added the child itself. */
  addedHere: boolean;
  mayPay: boolean;
}

/** Every child this account may act for, newest first. */
export async function childrenFor(db: DB, userId: number, now: Date = new Date()): Promise<ChildLink[]> {
  const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u?.personId) return [];
  const rows = await db.select({
    relationshipId: idn.personRelationships.id, status: idn.personRelationships.status,
    personId: s.persons.id, federationId: s.persons.federationId, fullName: s.persons.fullName, dob: s.persons.dob, sourceRef: s.persons.sourceRef,
  }).from(idn.personRelationships)
    .innerJoin(s.persons, eq(idn.personRelationships.subjectPersonId, s.persons.id))
    .where(and(
      eq(idn.personRelationships.holderPersonId, Number(u.personId)),
      inArray(idn.personRelationships.status, ['asserted', 'verified']),
    ))
    .limit(50);
  const out: ChildLink[] = [];
  for (const r of rows) {
    const addedHere = String(r.sourceRef ?? '').startsWith(childSourcePrefix(userId));
    // A claim on someone else's record shows nothing until the office verifies it.
    if (r.status !== 'verified' && !addedHere) continue;
    out.push({
      personId: r.personId, federationId: r.federationId, fullName: r.fullName, dob: r.dob ? String(r.dob).slice(0, 10) : null,
      relationshipId: r.relationshipId, status: r.status, addedHere,
      mayPay: await mayPayFor(db, { payerUserId: userId, payerPersonId: Number(u.personId), studentPersonId: r.personId }, now),
    });
  }
  return out;
}

/** Claims this account made on existing records that the office has not decided yet. */
export async function pendingClaims(db: DB, userId: number) {
  const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  if (!u?.personId) return [];
  const rows = await db.select({ id: idn.personRelationships.id, createdAt: idn.personRelationships.createdAt, sourceRef: s.persons.sourceRef })
    .from(idn.personRelationships)
    .innerJoin(s.persons, eq(idn.personRelationships.subjectPersonId, s.persons.id))
    .where(and(eq(idn.personRelationships.holderPersonId, Number(u.personId)), eq(idn.personRelationships.status, 'asserted')))
    .limit(50);
  return rows.filter((r: any) => !String(r.sourceRef ?? '').startsWith(childSourcePrefix(userId)));
}

/** May this account pay on this student's behalf? */
export async function mayPayFor(
  db: DB,
  input: { payerUserId: number; payerPersonId: number; studentPersonId: number },
  now: Date = new Date(),
): Promise<boolean> {
  if (input.studentPersonId === input.payerPersonId) return true;
  if (await guardianCan(db, { guardianPersonId: input.payerPersonId, subjectPersonId: input.studentPersonId, capability: 'pay', asOf: now })) return true;
  const [child] = await db.select({ sourceRef: s.persons.sourceRef }).from(s.persons).where(eq(s.persons.id, input.studentPersonId)).limit(1);
  if (!String(child?.sourceRef ?? '').startsWith(childSourcePrefix(input.payerUserId))) return false;
  const live = await db.select({ id: idn.personRelationships.id }).from(idn.personRelationships)
    .where(and(
      eq(idn.personRelationships.holderPersonId, input.payerPersonId),
      eq(idn.personRelationships.subjectPersonId, input.studentPersonId),
      inArray(idn.personRelationships.status, ['asserted', 'verified']),
    )).limit(1);
  return live.length > 0;
}

/**
 * The accounts to tell when a child's fee falls due: the parents who added the
 * child, and any verified guardian holding the "pay" grant.
 */
export async function payingGuardians(db: DB, studentPersonId: number, now: Date = new Date()): Promise<Array<{ personId: number; userId: number }>> {
  const holders = await db.select({ holder: idn.personRelationships.holderPersonId })
    .from(idn.personRelationships)
    .where(and(eq(idn.personRelationships.subjectPersonId, studentPersonId), inArray(idn.personRelationships.status, ['asserted', 'verified'])))
    .limit(10);
  const out: Array<{ personId: number; userId: number }> = [];
  for (const h of holders) {
    const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, h.holder)).limit(1);
    if (!u) continue;
    if (await mayPayFor(db, { payerUserId: u.id, payerPersonId: Number(h.holder), studentPersonId }, now)) out.push({ personId: Number(h.holder), userId: u.id });
  }
  return out;
}

// Re-exported for the forms.
export { GUARDIAN_RELATIONS, GUARDIAN_CONSENT_WORDING };
