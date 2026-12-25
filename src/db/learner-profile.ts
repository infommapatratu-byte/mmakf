// Self-service learner records: the step between "I registered" and "I can pay".
//
// THE DEAD END THIS REMOVES. Public registration creates an account with no
// person attached, by design (registration grants nothing). Everything a
// learner does — enrol, pay, learn, hold a certificate — reads the PERSON. So a
// newly registered student met "Your account is not linked to a member record.
// The federation office makes the link", and nothing in the application could
// make it. No student could register and then pay without manual office work.
//
// TWO DOORS, AND THE RULE THAT KEEPS THEM FROM DUPLICATING PEOPLE:
//
//   claimMemberRecord()     an existing member links their account to the record
//                           the federation already holds, with their member ID
//                           and date of birth. Their history — grades, past
//                           certificates — comes with it. One record, one
//                           account: a record already linked elsewhere is refused.
//   createLearnerProfile()  someone new creates their own record. Refused only
//                           when a record with the SAME NAME AND DATE OF BIRTH
//                           exists — that is the same human being, and they are
//                           sent to the claim door instead. A shared mobile or
//                           email is NOT a refusal: families share them.
//
// A CHILD'S RECORD CARRIES A PARENT OR GUARDIAN. Indian data-protection law
// (DPDP Act 2023, s.9) needs a parent's consent before a child's personal data
// is kept. So for someone under 18 the same form takes the parent or guardian's
// name and mobile and their consent, in the same step. It used to refuse and
// send the family to the long membership application and an office link-up,
// which was three forms and a wait for what is one decision.
//
// What is recorded is exactly what the long form records for a minor
// (src/db/provisioning.ts): the guardian as a person of their own (pending), an
// ASSERTED relationship that confers nothing until the office verifies it at
// /admin/guardianships, and the consent as the federation's record of a claim
// (capacity 'staff', the claim kept as evidence), never as a guardian's verified
// authority, because nobody has checked it yet.
//
// The person is created by createPersonForSource() — the register's own path,
// idempotent per source ref, with a federation ID from the atomic allocator —
// acting as the system for this one purpose, audited with the account's id.

import crypto from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { createPersonForSource, writeAudit, type AuditContext } from '@/db/federation';
import { legacyAdminPrincipal } from '@/lib/rbac';
import { queue } from '@/lib/notifications';
import { addContact, assertRelationship, computeMatchKey, detectPersonDuplicates, recordConsent } from '@/db/identity';

/** The consent sentence a parent or guardian ticks. Its digest is the consent's version, so the record says what was agreed to. */
export const GUARDIAN_CONSENT_WORDING =
  'I am this learner\'s parent or legal guardian. I agree to MMAKF keeping this record and the details on this form to run their training, gradings and payments.';

export const GUARDIAN_RELATIONS = ['Mother', 'Father', 'Guardian'] as const;

/**
 * The site a form was filled on. The record is the same register's either way;
 * what differs is the wording the person was shown, which is what their
 * consent records, and the office they are told to write to.
 */
export type LearnerSite = 'mmakf' | 'kin';

/**
 * The consent on karate.net.in: the same agreement, naming what the family sees
 * there and who keeps the record (the data fiduciary), with MMAKF named once,
 * in the credit Karate India Network's pages allow.
 */
export const KIN_GUARDIAN_CONSENT_WORDING =
  'I am this learner\'s parent or legal guardian. Karate India Network\'s programmes are organised by MMAKF, which keeps this record. I agree to it keeping the details on this form to run the learner\'s training, gradings and payments.';

/** Said to everyone who gives a learner's details on karate.net.in, adult or child: who keeps the account and the record. */
export const KIN_RECORD_NOTICE =
  'Karate India Network\'s programmes are organised by MMAKF, which keeps your account and this record to run training, gradings and payments.';

/** The consent sentence shown on a site's form, and recorded with the consent given there. */
export const guardianConsentWording = (site: LearnerSite = 'mmakf'): string =>
  site === 'kin' ? KIN_GUARDIAN_CONSENT_WORDING : GUARDIAN_CONSENT_WORDING;

/** Where a person writes about their record, from each site. */
const OFFICE: Record<LearnerSite, string> = { mmakf: 'admin@mmakf.in', kin: 'connect@karate.net.in' };

type DB = any;

export class LearnerProfileError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'LearnerProfileError';
  }
}

export function isLearnerProfileError(err: unknown): err is LearnerProfileError {
  return err instanceof LearnerProfileError;
}

const noMatch = (site: LearnerSite) => `No member record matches that member ID and date of birth. Check both, or write to ${OFFICE[site]}.`;

function isoDate(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

export function ageOn(dob: string, now: Date = new Date()): number {
  const [y, m, d] = dob.split('-').map(Number);
  let age = now.getUTCFullYear() - y;
  const beforeBirthday = now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d);
  if (beforeBirthday) age--;
  return age;
}

/** Digits only, last 10: "+91 98765-43210" and "09876543210" compare equal. */
export function normalisePhone(v: unknown): string | null {
  const digits = String(v ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

async function loadAccount(db: DB, userId: number) {
  const user = (await db.select().from(s.users).where(eq(s.users.id, userId)).limit(1))[0];
  if (!user) throw new LearnerProfileError('no_account', 'Sign in again.');
  if (user.personId != null) {
    throw new LearnerProfileError('already_linked', 'Your account is already linked to a member record.');
  }
  return user;
}

async function link(db: DB, userId: number, personId: number) {
  const [row] = await db.update(s.users).set({ personId, updatedAt: new Date() })
    .where(and(eq(s.users.id, userId), isNull(s.users.personId)))
    .returning({ id: s.users.id });
  if (!row) throw new LearnerProfileError('already_linked', 'Your account was linked a moment ago. Refresh the page.');
}

const systemCtx = (userId: number, what: string): AuditContext => ({
  principal: legacyAdminPrincipal(),
  reason: `${what} by the holder of account #${userId}, through the self-service member area.`,
  authority: 'self-service',
});

/**
 * Link the signed-in account to the member record the federation already holds.
 * The same refusal is given for "no such ID" and "wrong date of birth", so the
 * form cannot be used to discover which member IDs exist.
 */
export async function claimMemberRecord(
  db: DB,
  input: { userId: number; federationId: string; dob: string; site?: LearnerSite },
): Promise<{ personId: number; federationId: string; fullName: string }> {
  const office = OFFICE[input.site ?? 'mmakf'];
  const user = await loadAccount(db, input.userId);
  const id = String(input.federationId ?? '').trim().toUpperCase();
  const dob = isoDate(input.dob);
  if (!id || !dob) throw new LearnerProfileError('bad_input', 'Enter your member ID and your date of birth.');

  const person = (await db.select().from(s.persons)
    .where(sql`upper(${s.persons.federationId}) = ${id}`).limit(1))[0];
  if (!person || !person.dob || String(person.dob) !== dob) {
    throw new LearnerProfileError('no_match', noMatch(input.site ?? 'mmakf'));
  }
  if (person.status === 'deceased' || person.status === 'suspended') {
    throw new LearnerProfileError('not_claimable', `This member record cannot be linked online. Write to ${office}.`);
  }
  const other = (await db.select({ id: s.users.id }).from(s.users)
    .where(eq(s.users.personId, person.id)).limit(1))[0];
  if (other) {
    throw new LearnerProfileError('linked_elsewhere', `This member record is already linked to another sign-in. Write to ${office} if that is not you.`);
  }

  await link(db, user.id, person.id);
  await writeAudit(db, systemCtx(user.id, 'Member record claimed'), {
    entityType: 'user', entityId: user.id, action: 'update',
    newValue: { personId: person.id, federationId: person.federationId, method: 'member ID + date of birth' },
  });
  // Tell the record's own address, if it differs: a claim made with somebody
  // else's ID and date of birth is then noticed by the real member.
  if (person.email && String(person.email).toLowerCase() !== String(user.email).toLowerCase()) {
    await queue(db, {
      personId: person.id,
      channel: 'email',
      title: 'Your MMAKF member record was linked to a sign-in',
      body: `Your member record ${person.federationId} was linked to the MMAKF sign-in ${user.email}. If this was not you, write to admin@mmakf.in straight away.`,
      linkUrl: '/my',
      // An account-security message (communication policy): first in the day's email.
      priority: 'high',
    });
  }
  return { personId: person.id, federationId: person.federationId, fullName: person.fullName };
}

export interface GuardianInput {
  name?: unknown;
  phone?: unknown;
  relation?: unknown;
  /** The consent box: true, 'on', 'yes' or '1' when ticked. */
  consent?: unknown;
}

export interface LearnerFields {
  fullName: unknown;
  dob: unknown;
  phone: unknown;
  city?: unknown;
  guardian?: GuardianInput | null;
}

export interface CheckedLearner {
  fullName: string;
  dob: string;
  phone: string;
  city: string | null;
  age: number;
  guardian: { name: string; phone: string; relation: string | null } | null;
}

const ticked = (v: unknown) => v === true || v === 'on' || v === 'yes' || v === 'true' || v === '1' || v === 1;

/**
 * Check a learner's details without touching the database. /register runs it
 * BEFORE the email is looked up, so no answer about these fields can say
 * anything about whether an account exists. Throws LearnerProfileError, with
 * `field` naming the input to fix.
 */
export function checkLearnerFields(input: LearnerFields, now: Date = new Date()): CheckedLearner {
  const bad = (field: string, message: string) => Object.assign(new LearnerProfileError('bad_input', message), { field });
  const fullName = String(input.fullName ?? '').trim().replace(/\s+/g, ' ');
  if (fullName.length < 2 || fullName.length > 120) throw bad('fullName', 'Enter the learner\'s full name.');
  const dob = isoDate(input.dob);
  if (!dob) throw bad('dob', 'Enter the date of birth.');
  const age = ageOn(dob, now);
  if (age < 0 || age > 110) throw bad('dob', 'Check the date of birth.');
  const phone = normalisePhone(input.phone);
  if (!phone) throw bad('phone', 'Enter a 10-digit mobile number.');
  const cityText = String(input.city ?? '').trim().slice(0, 80);

  let guardian: CheckedLearner['guardian'] = null;
  if (age < 18) {
    const g = input.guardian ?? {};
    const name = String(g.name ?? '').trim().replace(/\s+/g, ' ');
    const gPhone = normalisePhone(g.phone);
    const required = (message: string) => Object.assign(new LearnerProfileError('guardian_required', message), { field: 'guardian' });
    if (name.length < 2 || name.length > 120) {
      throw required('The learner is under 18, so a parent or guardian adds their name, mobile number and consent below.');
    }
    if (name.toLowerCase() === fullName.toLowerCase()) throw required('Enter the parent or guardian\'s own name, not the learner\'s.');
    if (!gPhone) throw required('Enter the parent or guardian\'s 10-digit mobile number.');
    if (!ticked(g.consent)) throw required('The parent or guardian needs to tick the consent box.');
    const relation = String(g.relation ?? '').trim();
    guardian = { name, phone: gPhone, relation: (GUARDIAN_RELATIONS as readonly string[]).includes(relation) ? relation : null };
  }
  return { fullName, dob, phone, city: cityText || null, age, guardian };
}

/**
 * Record a minor's parent or guardian the way a minor's membership application
 * does: their own (pending) person, an ASSERTED relationship for the office to
 * verify, and the consent as the federation's record of what was ticked.
 */
async function recordGuardian(db: DB, userId: number, childPersonId: number, g: NonNullable<CheckedLearner['guardian']>, site: LearnerSite) {
  const ctx = systemCtx(userId, 'Parent or guardian recorded for a learner under 18');
  const wording = guardianConsentWording(site);
  const guardian = await createPersonForSource(db, ctx, {
    sourceRef: `self-registration:user:${userId}:guardian`,
    fullName: g.name,
    phone: g.phone,
    // No email: the account's address may be the learner's own, and is not
    // attributed to the guardian on a guess.
    status: 'pending',
  });
  const rel = await assertRelationship(db, ctx, {
    holderPersonId: guardian.id,
    subjectPersonId: childPersonId,
    type: 'authorized_guardian',
    evidence: {
      source: 'self-registration',
      statedRelationship: g.relation,
      accountUserId: userId,
      note: 'Named on the self-service learner form, with the consent box ticked. No evidence of guardianship was supplied or checked.',
    },
  });
  await recordConsent(db, ctx, {
    subjectPersonId: childPersonId,
    policyKey: 'guardian.application',
    policyVersion: `wording:${crypto.createHash('sha256').update(wording).digest('hex').slice(0, 12)}`,
    decision: 'granted',
    // 'staff', never 'guardian': the relationship is only asserted, so this is
    // the federation's record of a ticked box, with the claim kept beside it.
    capacity: 'staff',
    givenByPersonId: guardian.id,
    relationshipId: rel.id,
    channel: 'self-registration',
    evidence: {
      wording,
      site,
      claimedCapacity: 'guardian',
      guardianRelationshipStatus: 'asserted',
      accountUserId: userId,
    },
  });
  return { guardianPersonId: guardian.id, relationshipId: rel.id };
}

/**
 * Create a learner record for someone new to MMAKF and link it to their account.
 * Under 18, the parent or guardian's details and consent come in the same call.
 * `site` is where the form was filled (default MMAKF's): its consent wording is
 * the one recorded, and its office the one named in a refusal.
 */
export async function createLearnerProfile(
  db: DB,
  input: { userId: number; fullName: string; dob: string; phone: string; city?: string | null; guardian?: GuardianInput | null; site?: LearnerSite },
  now: Date = new Date(),
): Promise<{ personId: number; federationId: string; created: boolean; guardianRecorded: boolean }> {
  const site = input.site ?? 'mmakf';
  const user = await loadAccount(db, input.userId);
  const checked = checkLearnerFields(input, now);
  const { fullName, dob, phone } = checked;
  const sourceRef = `self-registration:user:${user.id}`;

  // ── THE SAME PERSON, NOT THE SAME TELEPHONE ──────────────────────────────
  //
  // This used to refuse whenever ANY record held the same email or mobile. In
  // India a family very often shares one mobile number and one email address —
  // a parent's number on every child's record, siblings on one phone — so the
  // second member of every family was told they "already" had a record, which
  // was not true, and was stopped from registering at all.
  //
  // What makes two records one human being is the same NAME and the same DATE
  // OF BIRTH. That alone refuses, and sends the person to the claim door. A
  // shared contact is recorded (unverified) and handed to the duplicate
  // detector, which raises a question for the office only when the evidence is
  // strong — it never blocks a registration.
  const email = String(user.email).toLowerCase();
  const key = computeMatchKey(fullName);
  const sameBirthday = await db.select({
    id: s.persons.id, fullName: s.persons.fullName, matchKey: s.persons.matchKey, sourceRef: s.persons.sourceRef,
  }).from(s.persons).where(sql`${s.persons.dob} = ${dob}`).limit(500);
  // This account's own earlier attempt (interrupted before the link) is not
  // somebody else: createPersonForSource() below finds it by source ref.
  const samePerson = key
    ? sameBirthday.find((p: any) => p.sourceRef !== sourceRef && (p.matchKey ?? computeMatchKey(p.fullName)) === key)
    : null;
  if (samePerson) {
    const linked = (await db.select({ id: s.users.id }).from(s.users)
      .where(eq(s.users.personId, samePerson.id)).limit(1))[0];
    throw new LearnerProfileError(
      'possible_duplicate',
      linked
        ? `A member record with this name and date of birth is already linked to another sign-in. If that is not you, write to ${OFFICE[site]} and the office will sort it out.`
        : site === 'kin'
          ? 'A member record with this name and date of birth is already on the register, very likely yours. Link it with the member ID on your card or certificate instead, or write to connect@karate.net.in if you do not have it.'
          : 'The federation already holds a member record with this name and date of birth — very likely yours. Link it with the member ID on your card or certificate (the form on the left), or write to admin@mmakf.in if you do not have it.',
    );
  }

  const person = await createPersonForSource(db, systemCtx(user.id, 'Learner record created'), {
    fullName,
    dob,
    phone,
    email,
    city: checked.city,
    sourceRef,
    status: 'pending',
  });
  // The guardian BEFORE the link: a child's record is never handed to an
  // account without its parent's details and consent on file. If this fails,
  // nothing is linked and a retry finds the same record by its source ref.
  let guardianRecorded = false;
  if (checked.guardian) {
    await recordGuardian(db, user.id, person.id, checked.guardian, site);
    guardianRecorded = true;
  }
  await link(db, user.id, person.id);
  await writeAudit(db, systemCtx(user.id, 'Learner record linked'), {
    entityType: 'user', entityId: user.id, action: 'update',
    newValue: { personId: person.id, federationId: person.federationId, method: 'self-registration', minor: checked.age < 18 },
  });

  // The register's own bookkeeping, as provisioning does it — and none of it
  // may undo a registration that has already succeeded.
  if (person.created) {
    try {
      await db.update(s.persons).set({ matchKey: key }).where(eq(s.persons.id, person.id));
    } catch { /* the key is an index for matching, not part of the record */ }
    const ctx = systemCtx(user.id, 'Learner contacts recorded');
    for (const [kind, value] of [['email', email], ['phone', phone]] as Array<['email' | 'phone', string]>) {
      try { await addContact(db, ctx, { personId: person.id, kind, value, primary: true }); } catch { /* recorded on the person row already */ }
    }
    try { await detectPersonDuplicates(db, person.id); } catch { /* raises questions; never gates */ }
  }
  return { personId: person.id, federationId: person.federationId, created: person.created, guardianRecorded };
}
