// Accounts: creating every kind of account from the office, and what each one may do.
//
// THE GAP. Accounts could be made only from a terminal (scripts/create-user.ts)
// and roles granted only by a database operator. The office could not create a
// coach's account, a club administrator, a finance officer or a second national
// administrator.
//
// WHAT AN "ACCOUNT TYPE" IS. A sign-in, optionally linked to a member record,
// and optionally given ONE role at ONE place in the hierarchy (the whole
// federation, a state, a district, a club or a client institution). What a
// role may DO is defined once, in src/lib/rbac.ts; tuning that matrix is a
// separate, later step and nothing here changes it.
//
// THE RULES THAT KEEP IT SAFE — all from the existing model, none relaxed:
//   · creating or changing accounts needs user:write;
//   · a role is conferred only through canGrantRole(): the granter must hold
//     role:grant over that place, may not confer a role more powerful than
//     their own, and SUPER_ADMIN / HR / safeguarding / medical roles need a
//     SUPER_ADMIN;
//   · a member record links to one account only;
//   · a new account's password is a one-time password shown ONCE to the office
//     and must be changed at first sign-in; it is never stored in clear or
//     written to the audit trail;
//   · nobody disables or strips their own account here.
//
// Members, athletes and parents need NO role: their own records are reached
// through the member link, and a role would only ever widen what they see.

import crypto from 'node:crypto';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { createUser, grantRole, revokeRole } from '@/db/users';
import { allocateSignInId, contactEmail, signInTaken, staffDepartment } from '@/db/sign-in-ids';
import { writeAudit, createPerson, type AuditContext } from '@/db/federation';
import { hashPassword } from '@/lib/password';
import { assertCanAnywhere, canGrantRole, ROLES, type Role, type ScopeType } from '@/lib/rbac';
import { isKinAccount, isKinStaffEmail, isKinStaffRole, kinStaffAddress } from '@/lib/kin-staff-email';
import { GSEC_MEMBER_RESET_REFUSAL, isGsecMember } from '@/db/gsec-guard';

type DB = any;

export class AccountError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'AccountError'; }
}
export const isAccountError = (e: unknown): e is AccountError => e instanceof AccountError;

/**
 * Every account type the office can create, grouped as people think of them.
 * `authority`, on a type with no role: only someone who may give that role
 * (nationally) makes this kind of account.
 */
export const ACCOUNT_TYPES: Array<{ group: string; key: string; label: string; role: Role | null; scope: ScopeType[]; hint: string; authority?: Role }> = [
  { group: 'Students and members', key: 'member', label: 'Student / learner / athlete / parent', role: null, scope: [], hint: 'A learner\'s own account: courses, fees, receipts, belt record, certificates, family. No office access.' },
  { group: 'Teaching and officiating', key: 'instructor', label: 'Instructor / coach', role: 'INSTRUCTOR', scope: ['dojo', 'district', 'state', 'national'], hint: 'Their club\'s members, classes, registers and gradings.' },
  { group: 'Teaching and officiating', key: 'examiner', label: 'Examiner', role: 'EXAMINER', scope: ['state', 'national', 'district'], hint: 'Grading panels and scoring.' },
  { group: 'Teaching and officiating', key: 'referee', label: 'Referee', role: 'REFEREE', scope: ['national', 'state', 'district'], hint: 'Competition results entry.' },
  { group: 'Teaching and officiating', key: 'judge', label: 'Judge', role: 'JUDGE', scope: ['national', 'state', 'district'], hint: 'Competition results entry.' },
  { group: 'Units', key: 'dojo_admin', label: 'Club administrator', role: 'DOJO_ADMIN', scope: ['dojo'], hint: 'Runs one club: members, timetable, announcements.' },
  { group: 'Units', key: 'district_admin', label: 'District administrator', role: 'DISTRICT_ADMIN', scope: ['district'], hint: 'One district and its clubs.' },
  { group: 'Units', key: 'state_admin', label: 'State administrator', role: 'STATE_ADMIN', scope: ['state'], hint: 'One state, its districts and clubs.' },
  { group: 'Federation staff', key: 'finance', label: 'Finance officer', role: 'FINANCE_OFFICER', scope: ['national', 'state'], hint: 'Fees, payments, reconciliation.' },
  { group: 'Federation staff', key: 'support', label: 'Support agent', role: 'SUPPORT_AGENT', scope: ['national', 'state'], hint: 'Support desk and WhatsApp inbox.' },
  { group: 'Federation staff', key: 'media', label: 'Media officer', role: 'MEDIA_OFFICER', scope: ['national'], hint: 'Content and media.' },
  { group: 'Federation staff', key: 'education', label: 'Education officer', role: 'EDUCATION_OFFICER', scope: ['national'], hint: 'Courses and learning.' },
  { group: 'Federation staff', key: 'training_ops', label: 'Training operations', role: 'TRAINING_OPERATIONS', scope: ['national', 'state'], hint: 'Programmes, sessions and coaches.' },
  { group: 'Federation staff', key: 'training_director', label: 'Training director', role: 'TRAINING_DIRECTOR', scope: ['national'], hint: 'Training and engagement.' },
  { group: 'Federation staff', key: 'coach_manager', label: 'Coach manager', role: 'COACH_MANAGER', scope: ['national', 'state'], hint: 'Coach applications and assignments.' },
  { group: 'Federation staff', key: 'competition_admin', label: 'Competition administrator', role: 'COMPETITION_ADMIN', scope: ['national', 'state'], hint: 'Events, entries, draws and results.' },
  { group: 'Federation staff', key: 'school_pm', label: 'School programme manager', role: 'SCHOOL_PROGRAM_MANAGER', scope: ['national', 'state'], hint: 'School programmes.' },
  { group: 'Federation staff', key: 'corporate_pm', label: 'Corporate programme manager', role: 'CORPORATE_PROGRAM_MANAGER', scope: ['national', 'state'], hint: 'Corporate programmes.' },
  { group: 'Federation staff', key: 'university_pm', label: 'University programme manager', role: 'UNIVERSITY_PROGRAM_MANAGER', scope: ['national', 'state'], hint: 'University programmes.' },
  { group: 'Federation staff', key: 'auditor', label: 'Auditor', role: 'AUDITOR', scope: ['national'], hint: 'Read-only oversight.' },
  { group: 'Federation staff', key: 'hr', label: 'HR officer', role: 'HR_OFFICER', scope: ['national'], hint: 'Staff records. Only a super administrator can create this.' },
  { group: 'Federation staff', key: 'recruiter', label: 'Recruiter', role: 'RECRUITER', scope: ['national'], hint: 'Drafts and uploads vacancies, moves candidates; cannot approve or publish. Only a super administrator can create this.' },
  { group: 'Federation staff', key: 'hiring_approver', label: 'Hiring approver', role: 'HIRING_APPROVER', scope: ['national'], hint: 'Approves and publishes vacancies and salaries, issues offers. Only a super administrator can create this.' },
  { group: 'Federation staff', key: 'hiring_auditor', label: 'Recruitment auditor', role: 'HIRING_AUDITOR', scope: ['national'], hint: 'Reads all recruitment records; changes nothing. Only a super administrator can create this.' },
  { group: 'Federation staff', key: 'safeguarding', label: 'Safeguarding officer', role: 'SAFEGUARDING_OFFICER', scope: ['national', 'state'], hint: 'Child-protection casework. Only a super administrator can create this.' },
  { group: 'Federation staff', key: 'medical', label: 'Medical officer', role: 'MEDICAL_OFFICER', scope: ['national', 'state'], hint: 'Medical records. Only a super administrator can create this.' },
  { group: 'National leadership', key: 'president', label: 'President', role: 'PRESIDENT', scope: ['national'], hint: 'Statutory office.' },
  { group: 'National leadership', key: 'general_secretary', label: 'General Secretary', role: 'GENERAL_SECRETARY', scope: ['national'], hint: 'Statutory office.' },
  { group: 'National leadership', key: 'technical_director', label: 'Technical Director', role: 'TECHNICAL_DIRECTOR', scope: ['national'], hint: 'Technical standards, gradings.' },
  { group: 'National leadership', key: 'federation_admin', label: 'Federation administrator', role: 'FEDERATION_ADMIN', scope: ['national'], hint: 'Runs the federation\'s operations.' },
  { group: 'National leadership', key: 'super_admin', label: 'Super administrator (all access)', role: 'SUPER_ADMIN', scope: ['national'], hint: 'Everything, including conferring every role. Only a super administrator can create this.' },
  { group: 'Karate India Network', key: 'kin_employee', label: 'KIN employee (no desk access)', role: null, scope: [], authority: 'KIN_STAFF', hint: `A Karate India Network employee's account with no role: it opens nothing until the security director adds it to KIN Global Security or a KIN role is given. Needs their own ${kinStaffAddress()} email. Only a super administrator can create this.` },
  { group: 'Karate India Network', key: 'kin_admin', label: 'KIN administrator', role: 'KIN_ADMIN', scope: ['national'], hint: `Runs the Karate India Network desk at karate.net.in/admin. Needs their own ${kinStaffAddress()} email. Only a super administrator can create this.` },
  { group: 'Karate India Network', key: 'kin_staff', label: 'KIN staff (read-only)', role: 'KIN_STAFF', scope: ['national'], hint: `Reads the Karate India Network desk; changes nothing. Needs their own ${kinStaffAddress()} email. Only a super administrator can create this.` },
  { group: 'Client institutions', key: 'institution_admin', label: 'Institution administrator', role: 'INSTITUTION_ADMIN', scope: ['institution'], hint: 'A school, college or company: its programmes and invoices.' },
  { group: 'Client institutions', key: 'institution_coordinator', label: 'Institution coordinator', role: 'INSTITUTION_COORDINATOR', scope: ['institution'], hint: 'Day-to-day contact for an institution.' },
];

export const ROLE_LABEL: Record<string, string> = Object.fromEntries(
  ACCOUNT_TYPES.filter((t) => t.role).map((t) => [t.role as string, t.label]),
);

/** A kind of account that is Karate India Network's: its employees and desk staff (src/lib/kin-staff-email.ts). */
export const isKinType = (t: { key: string; role: Role | null }): boolean => t.key === 'kin_employee' || isKinStaffRole(t.role);

/** A strong one-time password: 18 characters from an unambiguous alphabet. */
export function oneTimePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(18);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${out.slice(0, 6)}-${out.slice(6, 12)}-${out.slice(12)}`;
}

function scopeFor(type: (typeof ACCOUNT_TYPES)[number], scopeType: unknown, scopeId: unknown): { scopeType: ScopeType; scopeId: number | null } {
  const st = String(scopeType ?? type.scope[0] ?? 'national') as ScopeType;
  if (!type.scope.includes(st)) throw new AccountError('bad_scope', `A ${type.label.toLowerCase()} is given at: ${type.scope.join(', ')}.`);
  if (st === 'national') return { scopeType: st, scopeId: null };
  const id = Number(scopeId);
  if (!Number.isInteger(id) || id <= 0) throw new AccountError('scope_required', `Choose the ${st} this account is for.`);
  return { scopeType: st, scopeId: id };
}

export interface CreateAccountInput {
  /**
   * Their own email, for receipts and password codes. Optional: a learner with
   * no email signs in with their member number or phone (owner, 6 December
   * 2026; src/db/sign-in-ids.ts), and staff with their name@department.mmakf.in.
   */
  email?: string | null;
  typeKey: string;
  scopeType?: string | null;
  scopeId?: number | string | null;
  memberId?: string | null;
  /**
   * The person, when they are not in the register yet: with a name and no
   * member ID, their member record is made with the account and linked to it.
   */
  fullName?: string | null;
  phone?: string | null;
  dob?: string | null;
}

/** Create an account of any type. Returns the one-time password exactly once. */
export async function createAccount(db: DB, ctx: AuditContext, input: CreateAccountInput) {
  assertCanAnywhere(ctx.principal, 'user:write');
  let email = String(input.email ?? '').trim().toLowerCase();
  if (email && !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) throw new AccountError('bad_email', 'That email address is not valid. Leave it empty if they have none.');
  const type = ACCOUNT_TYPES.find((t) => t.key === input.typeKey);
  if (!type) throw new AccountError('bad_type', 'Choose the kind of account.');
  const scope = type.role ? scopeFor(type, input.scopeType, input.scopeId) : null;
  if (type.role && !canGrantRole(ctx.principal, type.role, scope!)) {
    throw new AccountError('cannot_grant', `Your account cannot create a ${type.label.toLowerCase()} there — the role would exceed your own authority or your area.`);
  }
  if (!type.role && type.authority && !canGrantRole(ctx.principal, type.authority, { scopeType: 'national', scopeId: null })) {
    throw new AccountError('cannot_grant', `Your account cannot create this kind of account (${type.label}).`);
  }
  const kinType = isKinType(type);
  if (kinType && String(input.memberId ?? '').trim()) {
    throw new AccountError('kin_member', 'Karate India Network accounts have no member record: leave the member ID empty.');
  }

  let personId: number | null = null;
  let personName: string | null = null;
  const memberId = String(input.memberId ?? '').trim().toUpperCase();
  if (memberId) {
    const person = (await db.select({ id: s.persons.id, fullName: s.persons.fullName, email: s.persons.email }).from(s.persons).where(sql`upper(${s.persons.federationId}) = ${memberId}`).limit(1))[0];
    if (!person) throw new AccountError('no_member', `No member record has the ID ${memberId}.`);
    const taken = (await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, person.id)).limit(1))[0];
    if (taken) throw new AccountError('member_linked', 'That member record is already linked to another account.');
    personId = person.id;
    personName = person.fullName ?? null;
    // Their member record's email, when none was typed.
    if (!email && /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(String(person.email ?? '').trim())) email = String(person.email).trim().toLowerCase();
  }

  // Karate India Network staff use their own name@karate.net.in address (owner,
  // 24 December 2026; src/lib/kin-staff-email.ts): the account is made with it.
  if (kinType && !isKinStaffEmail(email)) {
    throw new AccountError('kin_email', `Karate India Network staff use their own ${kinStaffAddress()} address: enter it as the email.`);
  }
  // And that address is only theirs: an account with no role on it is read as
  // a KIN employee's (its sign-in details come from KIN, in KIN's words).
  if (!kinType && !type.role && isKinStaffEmail(email)) {
    throw new AccountError('kin_email', `A ${kinStaffAddress()} address is for Karate India Network's people: choose KIN employee as the kind of account.`);
  }

  if (email && await signInTaken(db, email)) {
    throw new AccountError('email_taken', 'An account with that email already exists. Open it below to add a role instead.');
  }

  // A new person: their member record is made here, placed where the role
  // applies. Not for Karate India Network's accounts: KIN's people are not on
  // the federation's register, so the name only greets them in the message.
  const fullName = String(input.fullName ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const phone = String(input.phone ?? '').replace(/[^\d+]/g, '').slice(0, 16) || null;
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(input.dob ?? '')) ? String(input.dob) : null;
  // Without an email, the account is known by its member record (made here from
  // the name, so the person signs in with its member number); with an email and
  // no name, the account has no member record, as before.
  if (!personId && !fullName && !email) throw new AccountError('name_required', 'Enter the person\'s full name, their member ID, or their email.');
  let federationId: string | null = null;
  if (!personId && fullName && !kinType) {
    if (fullName.length < 2) throw new AccountError('bad_name', 'Enter the person\'s full name.');
    const place = scope && scope.scopeId != null
      ? (scope.scopeType === 'dojo' ? { dojoId: Number(scope.scopeId) } : scope.scopeType === 'district' ? { districtUnitId: Number(scope.scopeId) } : scope.scopeType === 'state' ? { stateUnitId: Number(scope.scopeId) } : {})
      : {};
    const person = await createPerson(db, ctx, { fullName, email: email || null, phone, dob, ...place });
    personId = person.id;
    federationId = person.federationId;
  } else if (personId) {
    federationId = (await db.select({ f: s.persons.federationId }).from(s.persons).where(eq(s.persons.id, personId)).limit(1))[0]?.f ?? null;
  }

  // Staff, officials, instructors and coaches sign in as name@department.mmakf.in
  // (src/db/sign-in-ids.ts); everyone else with their email, member number or
  // phone. Without an email, the required users.email holds the sign-in name or
  // the member number; neither is ever written to as a mailbox.
  const dept = type.role ? staffDepartment([type.role]) : null;
  const signInId = dept ? await allocateSignInId(db, fullName || personName, email ? email.split('@')[0] : undefined, dept.label) : null;
  const key = email || signInId || (federationId ? federationId.toLowerCase() : '');
  if (!key) throw new AccountError('name_required', 'Enter the person\'s full name, their member ID, or their email.');
  const password = oneTimePassword();
  const user = await createUser(db, { email: key, username: signInId, password, personId, mustChangePassword: true });
  await writeAudit(db, ctx, {
    entityType: 'user', entityId: user.id, action: 'create',
    newValue: { email: email || null, signInId, type: type.key, personId, mustChangePassword: true },
  });
  let bindingId: number | null = null;
  if (type.role) {
    bindingId = (await grantRole(db, ctx, { userId: user.id, role: type.role, scopeType: scope!.scopeType, scopeId: scope!.scopeId })).id;
  }
  return { userId: user.id, email: email || null, signInId, oneTimePassword: password, bindingId, federationId, fullName: fullName || personName || null, phone, role: type.role };
}

/**
 * The message that carries someone's sign-in details, by email and on WhatsApp.
 * One wording for both. The password is temporary: it must be changed at the
 * first sign-in, which is why it may travel in a message at all.
 */
export function credentialMessage(input: {
  fullName?: string | null; email?: string | null; signInId?: string | null; password: string; federationId?: string | null; role?: string | null;
}): { subject: string; text: string } {
  if (isKinAccount(input.role, input.email)) {
    // Karate India Network's accounts: KIN's own wording and addresses, no MMAKF
    // ID (src/lib/kin-staff-email.ts); sent from KIN's mailbox by the caller. A
    // desk role signs in to the desk; an employee with no role yet, to their
    // password and two-step sign-in page.
    return {
      subject: 'Your Karate India Network account',
      text: [
        `Namaste${input.fullName ? ` ${input.fullName}` : ''},`,
        '',
        `Your Karate India Network account is ready${input.role && ROLE_LABEL[input.role] ? ` (${ROLE_LABEL[input.role]})` : ''}.`,
        input.role ? 'Sign in at https://www.karate.net.in/sign-in' : 'Sign in at https://www.karate.net.in/account/security',
        ...(input.email ? [`Sign in with your email: ${input.email}`] : []),
        `Temporary password: ${input.password}`,
        'You will choose your own password when you first sign in. Forgotten it later? https://www.karate.net.in/recover',
        '',
        'Karate India Network',
      ].join('\n'),
    };
  }
  const staff = !!input.role;
  const where = staff ? 'https://www.mmakf.in/admin' : 'https://www.mmakf.in/my';
  const lines = [
    `Namaste${input.fullName ? ` ${input.fullName}` : ''},`,
    '',
    `Your MMAKF account is ready${input.role && ROLE_LABEL[input.role] ? ` (${ROLE_LABEL[input.role]})` : ''}.`,
    `Sign in at ${where}`,
    ...(input.signInId ? [`Your MMAKF sign-in name: ${input.signInId}`] : []),
    ...(input.email && input.email !== input.signInId ? [`${input.signInId ? 'Or sign in with your email' : 'Sign in with your email'}: ${input.email}`] : []),
    ...(!input.signInId && !input.email && input.federationId ? [`Sign in with your member number: ${input.federationId}`, '(or with your phone number, if no one else in your family uses it)'] : []),
    `Temporary password: ${input.password}`,
    'You will choose your own password when you first sign in. Forgotten it later? https://www.mmakf.in/account/recover',
  ];
  if (input.federationId) lines.push('', `Your MMAKF ID: ${input.federationId}. Anyone can check it at https://www.mmakf.in/verify`);
  lines.push('', 'Modern Martial Arts Karate-Do Federation of India');
  return { subject: 'Your MMAKF account', text: lines.join('\n') };
}

/** Give an existing account one more role, under the same grant rules. */
export async function addRole(db: DB, ctx: AuditContext, input: { userId: number; typeKey: string; scopeType?: string | null; scopeId?: number | string | null }) {
  assertCanAnywhere(ctx.principal, 'user:write');
  const type = ACCOUNT_TYPES.find((t) => t.key === input.typeKey && t.role);
  if (!type) throw new AccountError('bad_type', 'Choose a role.');
  const scope = scopeFor(type, input.scopeType, input.scopeId);
  if (!canGrantRole(ctx.principal, type.role!, scope)) {
    throw new AccountError('cannot_grant', `Your account cannot give the ${type.label.toLowerCase()} role there.`);
  }
  const user = (await db.select({ id: s.users.id, email: s.users.email }).from(s.users).where(eq(s.users.id, input.userId)).limit(1))[0];
  if (!user) throw new AccountError('no_account', 'No such account.');
  if (isKinStaffRole(type.role) && !isKinStaffEmail(user.email)) {
    throw new AccountError('kin_email', `KIN roles need an account made with the person's own ${kinStaffAddress()} address. Make that account, then give it the role.`);
  }
  return grantRole(db, ctx, { userId: input.userId, role: type.role!, scopeType: scope.scopeType, scopeId: scope.scopeId });
}

/** Withdraw a role. You need the authority to have granted it; you cannot strip your own. */
export async function removeRole(db: DB, ctx: AuditContext, bindingId: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'user:write');
  const b = (await db.select().from(s.roleBindings).where(eq(s.roleBindings.id, bindingId)).limit(1))[0];
  if (!b) throw new AccountError('no_role', 'No such role.');
  if (b.userId === ctx.principal.userId) throw new AccountError('own_role', 'You cannot remove a role from your own account here.');
  if (!canGrantRole(ctx.principal, b.role as Role, { scopeType: b.scopeType, scopeId: b.scopeId })) {
    throw new AccountError('cannot_grant', 'Your account does not have the authority over that role.');
  }
  if (!String(reason ?? '').trim()) throw new AccountError('reason_required', 'Say why the role is being removed.');
  await revokeRole(db, ctx, bindingId, String(reason).trim());
}

/**
 * Link a sign-in to a member record by its member ID — the office's act, for
 * a sign-in made before its holder's record existed (an administrator's own
 * account, say). A record belongs to one sign-in at a time, so a record already
 * linked elsewhere is MOVED only when asked, with a reason on the record; the
 * other sign-in keeps working, without the record.
 */
export async function linkAccountToMember(
  db: DB, ctx: AuditContext,
  input: { userId: number; memberId: string; move?: boolean; reason?: string | null },
) {
  assertCanAnywhere(ctx.principal, 'user:write');
  const memberId = String(input.memberId ?? '').trim().toUpperCase();
  if (!memberId) throw new AccountError('member_required', 'Give the member ID, for example MMAKF-MEM-2026-000001.');
  const [person] = await db.select({ id: s.persons.id, fullName: s.persons.fullName, federationId: s.persons.federationId })
    .from(s.persons).where(eq(s.persons.federationId, memberId)).limit(1);
  if (!person) throw new AccountError('member_not_found', `No member record has the ID ${memberId}.`);
  const [target] = await db.select({ id: s.users.id, email: s.users.email, personId: s.users.personId }).from(s.users).where(eq(s.users.id, input.userId)).limit(1);
  if (!target) throw new AccountError('not_found', 'That account does not exist.');
  // A security member's account is never linked (rule S1): recovery mail could
  // then reach the record's email. A fault in the check counts as a member.
  let member = true;
  try { member = await isGsecMember(db, target.id); } catch { member = true; }
  if (member) throw new AccountError('gsec_member', 'This account is in KIN Global Security: it is never linked to a member record, and only the owner’s scripts change it.');
  if (isKinStaffEmail(target.email)) throw new AccountError('kin_account', 'Karate India Network staff accounts (name@karate.net.in) have no member record, so this one cannot be linked to one.');
  if (target.personId === person.id) return { linked: person, movedFrom: null };
  if (target.personId != null) throw new AccountError('account_linked', 'This sign-in is already linked to another member record.');
  const holders = await db.select({ id: s.users.id, email: s.users.email }).from(s.users).where(eq(s.users.personId, person.id));
  const reason = String(input.reason ?? '').trim();
  if (holders.length) {
    if (!input.move) {
      throw new AccountError('member_linked', `${person.fullName}'s record is linked to the sign-in ${holders.map((h: any) => h.email).join(', ')}. Tick "move it here" to link it to this sign-in instead; that one keeps working without the record.`);
    }
    if (!reason) throw new AccountError('reason_required', 'Say why the record is moved to this sign-in; it is on the record.');
    await db.update(s.users).set({ personId: null }).where(inArray(s.users.id, holders.map((h: any) => h.id)));
  }
  await db.update(s.users).set({ personId: person.id }).where(eq(s.users.id, target.id));
  await writeAudit(db, { ...ctx, reason: reason || ctx.reason || null } as any, {
    entityType: 'user', entityId: target.id, action: 'update',
    newValue: { linkedMember: person.federationId, movedFromUserIds: holders.map((h: any) => h.id) },
  });
  return { linked: person, movedFrom: holders.length ? holders.map((h: any) => h.email) : null };
}

/** A fresh one-time password; every session of that account ends. */
export async function resetPassword(db: DB, ctx: AuditContext, userId: number) {
  assertCanAnywhere(ctx.principal, 'user:write');
  if (userId === ctx.principal.userId) throw new AccountError('own_account', 'Change your own password from your account menu instead.');
  const target = (await db.select().from(s.users).where(eq(s.users.id, userId)).limit(1))[0];
  if (!target) throw new AccountError('no_account', 'No such account.');
  // A member of KIN Global Security's directory: whatever the role asking, only
  // the owner's script resets it (src/db/gsec-guard.ts), so no administrator here
  // can take over a security account.
  if (await isGsecMember(db, userId)) throw new AccountError('gsec_member', GSEC_MEMBER_RESET_REFUSAL);
  const roles = await db.select({ role: s.roleBindings.role, scopeType: s.roleBindings.scopeType, scopeId: s.roleBindings.scopeId })
    .from(s.roleBindings).where(and(eq(s.roleBindings.userId, userId), eq(s.roleBindings.status, 'active')));
  // Resetting someone's password is acting as them: only over accounts whose
  // every role you could have granted yourself, where it is held.
  for (const r of roles) {
    if (!canGrantRole(ctx.principal, r.role as Role, { scopeType: r.scopeType as ScopeType, scopeId: r.scopeId ?? null })) {
      throw new AccountError('cannot_reset', 'That account holds a role above your authority; ask a super administrator.');
    }
  }
  const password = oneTimePassword();
  await db.update(s.users).set({
    passwordHash: await hashPassword(password), mustChangePassword: 'yes', failedAttempts: 0, lockedUntil: null,
    sessionEpoch: sql`${s.users.sessionEpoch} + 1`, updatedAt: new Date(),
  }).where(eq(s.users.id, userId));
  await writeAudit(db, ctx, { entityType: 'user', entityId: userId, action: 'password_reset', newValue: { sessionsInvalidated: true, mustChangePassword: true } });
  // Who it is for, so the new password can be sent to them.
  const person = target.personId
    ? (await db.select({ fullName: s.persons.fullName, phone: s.persons.phone, federationId: s.persons.federationId }).from(s.persons).where(eq(s.persons.id, target.personId)).limit(1))[0]
    : null;
  return {
    oneTimePassword: password,
    // Their own email (never the sign-in ID, which is not a mailbox).
    email: await contactEmail(db, target), signInId: (target.username as string | null) ?? null,
    fullName: person?.fullName ?? null, phone: person?.phone ?? null, federationId: person?.federationId ?? null,
    // A KIN role first: a KIN account's new password goes in KIN's words.
    role: ((roles.find((r: any) => isKinStaffRole(r.role)) ?? roles[0])?.role as string) ?? null,
  };
}

/** Disable or re-enable an account. Disabling ends every session at once. */
export async function setStatus(db: DB, ctx: AuditContext, userId: number, status: 'active' | 'disabled', reason: string) {
  assertCanAnywhere(ctx.principal, 'user:write');
  if (userId === ctx.principal.userId) throw new AccountError('own_account', 'You cannot disable your own account.');
  if (!String(reason ?? '').trim()) throw new AccountError('reason_required', 'Say why.');
  const target = (await db.select().from(s.users).where(eq(s.users.id, userId)).limit(1))[0];
  if (!target) throw new AccountError('no_account', 'No such account.');
  await db.update(s.users).set({
    status, updatedAt: new Date(),
    ...(status === 'disabled' ? { sessionEpoch: sql`${s.users.sessionEpoch} + 1` } : { failedAttempts: 0, lockedUntil: null }),
  }).where(eq(s.users.id, userId));
  await writeAudit(db, { ...ctx, reason }, {
    entityType: 'user', entityId: userId, action: status === 'disabled' ? 'suspend' : 'reinstate',
    oldValue: { status: target.status }, newValue: { status },
  });
}

/** Accounts for the office list: search by email or linked name, filter by role. */
/**
 * Why an account looks like a test or placeholder: a reserved or throwaway
 * email domain, or "test", "demo", "dummy" and the like in the email or name,
 * or no real name. A hint for the office to review, never acted on by itself.
 */
export function testAccountSigns(a: { email?: string | null; fullName?: string | null }): string[] {
  const email = String(a.email ?? '').toLowerCase();
  const name = String(a.fullName ?? '').trim();
  const signs: string[] = [];
  if (/@([a-z0-9-]+\.)*(example\.(com|org|net|in)|test|invalid|example|local|localhost)$/.test(email)
    || /@(mailinator|yopmail|guerrillamail|tempmail|10minutemail|trashmail|sharklasers)\./.test(email)) signs.push('test email address');
  const local = email.split('@')[0] ?? '';
  if (/(^|[^a-z])(test|testing|demo|dummy|sample|probe|e2e|qa|fake|asdf|qwerty|temp)([^a-z]|$)/.test(local)
    || /^(test|demo|dummy|sample|probe|fake|temp)/.test(local)) signs.push('test word in the email');
  if (/(^|\s)(test|testing|demo|dummy|sample|fake|asdf|qwerty|abc|xyz)(\s|$)/i.test(name)) signs.push('test word in the name');
  // Two letters in a row in any script: "Om" and "ওম" are names; "1", "." and "x" are not.
  if (name && !/\p{L}{2}/u.test(name)) signs.push('no real name');
  return signs;
}

export async function listAccounts(db: DB, opts: { q?: string; role?: string; limit?: number; includeDisabled?: boolean } = {}) {
  const conds: any[] = [];
  if (opts.includeDisabled === false) conds.push(sql`${s.users.status} <> 'disabled'`);
  const q = String(opts.q ?? '').trim();
  if (q) conds.push(or(ilike(s.users.email, `%${q}%`), ilike(s.users.username, `%${q}%`), ilike(s.persons.fullName, `%${q}%`), ilike(s.persons.federationId, `%${q}%`)));
  if (opts.role && (ROLES as readonly string[]).includes(opts.role)) {
    conds.push(sql`exists (select 1 from role_bindings b where b.user_id = ${s.users.id} and b.status = 'active' and b.role = ${opts.role})`);
  }
  if (opts.role === 'none') conds.push(sql`not exists (select 1 from role_bindings b where b.user_id = ${s.users.id} and b.status = 'active')`);
  const rows = await db.select({
    id: s.users.id, email: s.users.email, username: s.users.username, status: s.users.status, lastLoginAt: s.users.lastLoginAt,
    mustChangePassword: s.users.mustChangePassword, personId: s.users.personId,
    fullName: s.persons.fullName, federationId: s.persons.federationId,
  }).from(s.users).leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(s.users.id)).limit(opts.limit ?? 100);
  const ids = rows.map((r: any) => r.id);
  const bindings = ids.length
    ? await db.select().from(s.roleBindings).where(and(inArray(s.roleBindings.userId, ids), eq(s.roleBindings.status, 'active')))
    : [];
  return rows.map((r: any) => ({ ...r, roles: bindings.filter((b: any) => b.userId === r.id) }));
}

/** Names for scope ids, so a role reads "State administrator — Jharkhand". */
export async function scopeNames(db: DB) {
  const [states, districts, dojos, institutions] = await Promise.all([
    db.select({ id: s.stateUnits.id, name: s.stateUnits.name }).from(s.stateUnits).limit(100),
    db.select({ id: s.districtUnits.id, name: s.districtUnits.name }).from(s.districtUnits).limit(1000),
    db.select({ id: s.dojos.id, name: s.dojos.name }).from(s.dojos).limit(2000),
    db.execute(sql`select id, name from institutions order by name limit 1000`).then((r: any) => (Array.isArray(r) ? r : r?.rows ?? [])).catch(() => []),
  ]);
  return { state: states, district: districts, dojo: dojos, institution: institutions as Array<{ id: number; name: string }> };
}
