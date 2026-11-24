// Requests to delete, correct or restrict personal data: made at
// www.mmakf.in/data-deletion, handled at /admin/data-requests.
//
// The owner's brief (24 November 2026, for the Meta app): a working way to ask
// for account or data deletion, correction or restriction; an identity check;
// confirmation and status updates; and office tools to review, verify, decide,
// track, record what is kept back and why, and confirm completion. "Do not
// automatically delete financial, competition, safeguarding or statutory
// records where retention is legally or operationally necessary."
//
// NOTHING HERE DELETES ANYTHING. A request is the record of what was asked and
// what the office did about it. The office carries each step out with the tools
// that already exist (the member records desk, accounts for a sign-in, the
// WhatsApp desk for messages, profile changes for governed fields) and records
// it here, with every kind of record kept back and the reason. A grading or a
// result is the federation's record and is corrected by a new entry, never
// erased (docs/PRIVACY.md §5).
//
// Who sees what. The requester follows the link emailed to them: it carries the
// reference and an access code that is never shown on screen, so following it
// is what shows the email address is theirs. The office needs person:read_pii
// (national) to read requests and profilechange:decide (national) to act on
// them, from a named account.

import crypto from 'node:crypto';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { assertCan, type Principal } from '@/lib/rbac';
import { sendEmailNow } from '@/lib/notifications';

type DB = any;

export const REQUEST_KINDS = {
  account_deletion: 'Delete my account',
  data_deletion: 'Delete my personal data',
  correction: 'Correct my personal data',
  restriction: 'Restrict how my personal data is used',
} as const;
export type RequestKind = keyof typeof REQUEST_KINDS;

export const ACTING_FOR = {
  self: 'Myself',
  child: 'My child, or a child in my legal care',
  other: 'Another person who has authorised me',
} as const;

export const STATUS_LABEL = {
  received: 'Received',
  verified: 'Identity confirmed',
  in_progress: 'Being carried out',
  completed: 'Completed',
  refused: 'Refused',
  withdrawn: 'Withdrawn',
} as const;
export type RequestStatus = keyof typeof STATUS_LABEL;
export const OPEN_STATUSES: RequestStatus[] = ['received', 'verified', 'in_progress'];

export const VERIFICATION_METHODS = {
  email_link: 'They followed the link emailed to the address on the request',
  signed_in: 'They made the request while signed in to their own account',
  phone_call: 'A call to the mobile number on their record',
  in_person: 'Seen in person with proof of identity',
  guardian: 'A parent or guardian shown on the record as the child’s guardian',
  other: 'Another way, described in the note',
} as const;

export const DECISIONS = {
  approve: 'To be carried out in full',
  partial: 'To be carried out in part',
  refuse: 'Refused',
} as const;

/** Kinds of record the federation may have to keep after a deletion, each needing a stated reason. */
export const RETENTION_CATEGORIES = {
  financial: 'Payments, invoices and receipts (tax and accounting law)',
  competition: 'Competition entries and results (the federation’s record of public events)',
  grading: 'Grading records and certificates (lifelong credentials)',
  safeguarding: 'Safeguarding records (child protection)',
  disciplinary: 'Disciplinary records',
  statutory: 'Records another law requires us to keep',
  dispute: 'Records needed for an open complaint, dispute or legal claim',
  other: 'Other (described)',
} as const;

export class DataRequestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DataRequestError';
    this.code = code;
  }
}

export interface HistoryEntry {
  at: string;
  by: string;
  event: string;
  note?: string;
  /** Shown to the requester on their status page. */
  public: boolean;
}

export interface RetentionItem {
  category: keyof typeof RETENTION_CATEGORIES;
  records: string;
  reason: string;
  at: string;
  by: string;
}

const SITE = 'https://www.mmakf.in';
const EMAIL_RE = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/;
const REF_RE = /^MMAKF-DRQ-\d{4}-\d{6}$/;

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const hashIp = (ip?: string | null) => (ip ? crypto.createHash('sha256').update(ip).digest('base64url').slice(0, 22) : null);
const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** Trim, drop control characters, and cut to length. Line breaks survive only where asked. */
function clean(v: unknown, max: number, keepLines = false): string {
  let t = String(v ?? '');
  t = keepLines ? t.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ') : t.replace(/\s+/g, ' ');
  t = t.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
  return t.trim().slice(0, max);
}

// 12 characters from 32 unambiguous ones (no 0/O, 1/I): 60 bits, unbiased
// because 256 is a multiple of 32. Shown as XXXX-XXXX-XXXX.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newAccessCode(): string {
  let c = '';
  for (const b of crypto.randomBytes(12)) c += CODE_ALPHABET[b % 32];
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
}
const normCode = (c: unknown) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function statusLink(ref: string, code: string): string {
  return `${SITE}/data-deletion/status?ref=${encodeURIComponent(ref)}&code=${encodeURIComponent(code)}`;
}

const entry = (by: string, event: string, isPublic: boolean, note?: string, now: Date = new Date()): HistoryEntry =>
  ({ at: now.toISOString(), by, event, public: isPublic, ...(note ? { note } : {}) });

// ─── The requester ──────────────────────────────────────────────────────────

export interface SubmitInput {
  kind?: unknown;
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  memberRef?: unknown;
  actingFor?: unknown;
  subjectName?: unknown;
  details?: unknown;
  declaration?: unknown;
  /** A field people never see and robots fill in. */
  website?: unknown;
}

export async function submitDataRequest(
  db: DB,
  input: SubmitInput,
  opts: { ip?: string | null; userId?: number | null; personId?: number | null; now?: Date } = {},
): Promise<{ ref: string; code: string; id: number }> {
  if (String(input.website ?? '').trim()) throw new DataRequestError('rejected', 'The request could not be accepted. Write to admin@mmakf.in instead.');
  const kind = String(input.kind ?? '');
  if (!(kind in REQUEST_KINDS)) throw new DataRequestError('kind', 'Choose what you are asking for.');
  const name = clean(input.name, 120);
  if (name.length < 2) throw new DataRequestError('name', 'Enter your full name.');
  const email = clean(input.email, 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new DataRequestError('email', 'Enter an email address we can write to: every update is sent there.');
  const phone = digitsOf(input.phone);
  if (phone && (phone.length < 10 || phone.length > 15)) throw new DataRequestError('phone', 'Enter the mobile number with its 10 digits, or leave it empty.');
  const memberRef = clean(input.memberRef, 40).toUpperCase() || null;
  if (memberRef && !/^[A-Z0-9-]{4,40}$/.test(memberRef)) throw new DataRequestError('member', 'An MMAKF ID looks like MMAKF-MEM-2026-000123. Leave it empty if you do not have one.');
  const actingFor = String(input.actingFor || 'self');
  if (!(actingFor in ACTING_FOR)) throw new DataRequestError('acting_for', 'Say whom the request is about.');
  const subjectName = clean(input.subjectName, 120) || null;
  if (actingFor !== 'self' && (!subjectName || subjectName.length < 2)) throw new DataRequestError('subject', 'Enter the full name of the person the request is about.');
  const details = clean(input.details, 2000, true) || null;
  if (kind === 'correction' && (!details || details.length < 5)) throw new DataRequestError('details', 'Say what is wrong and what it should say.');
  if (kind === 'restriction' && (!details || details.length < 5)) throw new DataRequestError('details', 'Say which use of your information you want stopped or limited.');
  if (!(input.declaration === true || input.declaration === 'yes' || input.declaration === 'on')) {
    throw new DataRequestError('declaration', 'Confirm that what you have written is true and that you may make this request.');
  }

  const now = opts.now ?? new Date();
  const ref = await allocateFederationId(db, 'DRQ', now.getUTCFullYear());
  const code = newAccessCode();
  const history: HistoryEntry[] = [entry('requester', 'Request received', true, undefined, now)];
  if (opts.userId) history.push(entry('system', 'Made while signed in to an MMAKF account', false, undefined, now));
  const [row] = await db.insert(s.dataRequests).values({
    ref, kind, status: 'received',
    requesterName: name, requesterEmail: email, requesterPhone: phone || null, memberRef,
    actingFor, subjectName, details,
    accessCodeHash: sha256(normCode(code)), ipHash: hashIp(opts.ip),
    submittedUserId: opts.userId ?? null, userId: opts.userId ?? null, personId: opts.personId ?? null,
    history, createdAt: now, updatedAt: now,
  }).returning({ id: s.dataRequests.id });
  return { ref, code, id: row.id };
}

/** The emailed confirmation, with the link that carries the access code. */
export function receivedEmail(r: { ref: string; kind: string; requesterName: string }, code: string): { subject: string; text: string } {
  const kind = REQUEST_KINDS[r.kind as RequestKind] ?? r.kind;
  return {
    subject: `Your MMAKF data request ${r.ref}`,
    text: [
      `Dear ${r.requesterName},`,
      '',
      `We have received your request: ${kind}. Its reference is ${r.ref}.`,
      '',
      'Open this link to confirm that this email address is yours and to follow the request:',
      statusLink(r.ref, code),
      '',
      `Keep this email. The link carries your access code (${code}); nobody can see the request without it.`,
      '',
      'What happens next: the federation office checks that the request comes from you, or from someone entitled to make it, decides it, and writes to you at each step. If some records have to be kept, such as payment records the law requires, grading records or competition results, we will tell you which and why.',
      '',
      'If you did not make this request, write to admin@mmakf.in.',
      '',
      'MMAKF, Modern Martial Arts Karate-Do Federation of India',
    ].join('\n'),
  };
}

async function appendHistory(db: DB, id: number, entries: HistoryEntry[]): Promise<void> {
  await db.update(s.dataRequests)
    .set({ history: sql`${s.dataRequests.history} || ${JSON.stringify(entries)}::jsonb` })
    .where(eq(s.dataRequests.id, id));
}

/** Email the requester; the outcome goes into the request's history, never the address or the text. */
async function emailRequester(db: DB, row: any, subject: string, text: string): Promise<{ sent: boolean; reason: string | null }> {
  let res: { sent: boolean; reason: string | null };
  try {
    res = await sendEmailNow(row.requesterEmail, subject, text, { db, priority: 'high', label: 'Data request' });
  } catch (err: any) {
    res = { sent: false, reason: String(err?.message ?? err).slice(0, 160) };
  }
  await appendHistory(db, row.id, [entry('system', res.sent ? `Emailed: ${subject}` : `Email not sent (${res.reason ?? 'no reason given'})`, false)]);
  return res;
}

/** Send the confirmation for a request just made. Returns whether it left. */
export async function sendReceivedEmail(db: DB, id: number, code: string): Promise<{ sent: boolean; reason: string | null }> {
  const [row] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, id)).limit(1);
  if (!row) return { sent: false, reason: 'No such request.' };
  const m = receivedEmail(row, code);
  return emailRequester(db, row, m.subject, m.text);
}

async function sendUpdate(db: DB, row: any, headline: string, body: string[]): Promise<void> {
  const subject = `Your MMAKF data request ${row.ref}: ${headline}`;
  const text = [
    `Dear ${row.requesterName},`,
    '',
    ...body,
    '',
    `See the request: ${SITE}/data-deletion/status (use the link in our first email; it carries your access code).`,
    '',
    'MMAKF, Modern Martial Arts Karate-Do Federation of India',
  ].join('\n');
  await emailRequester(db, row, subject, text);
}

/** The request behind a reference and access code, or null; the two are checked together, in constant time. */
export async function findByCode(db: DB, ref: unknown, code: unknown): Promise<any | null> {
  const r = clean(ref, 40).toUpperCase();
  const c = normCode(code);
  if (!REF_RE.test(r) || c.length !== 12) return null;
  const [row] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.ref, r)).limit(1);
  if (!row) return null;
  const a = Buffer.from(String(row.accessCodeHash), 'hex');
  const b = Buffer.from(sha256(c), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? row : null;
}

/** What the requester may see about their own request. */
export function publicView(row: any) {
  const decided = !!row.decision;
  return {
    ref: row.ref as string,
    kind: REQUEST_KINDS[row.kind as RequestKind] ?? row.kind,
    status: row.status as RequestStatus,
    statusLabel: STATUS_LABEL[row.status as RequestStatus] ?? row.status,
    receivedAt: row.createdAt as Date,
    emailConfirmed: !!row.emailConfirmedAt,
    decision: decided ? DECISIONS[row.decision as keyof typeof DECISIONS] ?? row.decision : null,
    decisionReason: decided && row.decision !== 'approve' ? (row.decisionReason as string | null) : null,
    retention: decided ? ((row.retention ?? []) as RetentionItem[]).map((x) => ({ category: RETENTION_CATEGORIES[x.category] ?? x.category, records: x.records, reason: x.reason })) : [],
    completionNote: row.status === 'completed' ? (row.completionNote as string | null) : null,
    history: ((row.history ?? []) as HistoryEntry[]).filter((h) => h.public).map((h) => ({ at: h.at, event: h.event, note: h.note ?? null })),
    canWithdraw: OPEN_STATUSES.includes(row.status),
  };
}

/** Following the emailed link: confirms the address the first time, then shows the request. */
export async function openByLink(db: DB, ref: unknown, code: unknown, now: Date = new Date()) {
  const row = await findByCode(db, ref, code);
  if (!row) return null;
  if (!row.emailConfirmedAt) {
    const [u] = await db.update(s.dataRequests)
      .set({ emailConfirmedAt: now, updatedAt: now, history: sql`${s.dataRequests.history} || ${JSON.stringify([entry('requester', 'Email address confirmed by the emailed link', true, undefined, now)])}::jsonb` })
      .where(and(eq(s.dataRequests.id, row.id), sql`${s.dataRequests.emailConfirmedAt} is null`))
      .returning();
    return publicView(u ?? row);
  }
  return publicView(row);
}

export async function withdrawRequest(db: DB, ref: unknown, code: unknown, now: Date = new Date()) {
  const row = await findByCode(db, ref, code);
  if (!row) throw new DataRequestError('not_found', 'No request matches that link.');
  const [u] = await db.update(s.dataRequests)
    .set({ status: 'withdrawn', updatedAt: now, history: sql`${s.dataRequests.history} || ${JSON.stringify([entry('requester', 'Withdrawn by the requester', true, undefined, now)])}::jsonb` })
    .where(and(eq(s.dataRequests.id, row.id), inArray(s.dataRequests.status, OPEN_STATUSES)))
    .returning();
  if (!u) throw new DataRequestError('closed', 'This request is already closed.');
  await sendUpdate(db, u, 'withdrawn', ['Your request has been withdrawn, as you asked. Nothing further will be done on it. You can make a new request at any time.']);
  return publicView(u);
}

// ─── The office ─────────────────────────────────────────────────────────────

function assertRead(principal: Principal): void {
  assertCan(principal, 'person:read_pii', {});
}

function assertAct(ctx: AuditContext): void {
  assertCan(ctx.principal, 'profilechange:decide', {});
  if (!ctx.principal.userId) throw new DataRequestError('named_account', 'Sign in with your own account to act on a request.');
}

const byLabel = (ctx: AuditContext) => ctx.principal.label || `user ${ctx.principal.userId}`;

async function audit(db: DB, ctx: AuditContext, id: number, newValue: Record<string, unknown>): Promise<void> {
  await writeAudit(db, ctx, { entityType: 'data_request', entityId: id, action: 'update', newValue });
}

/** Move a request on, only from the stages given; returns the updated row. */
async function transition(db: DB, id: number, from: RequestStatus[], set: Record<string, unknown>, entries: HistoryEntry[]): Promise<any> {
  const [u] = await db.update(s.dataRequests)
    .set({ ...set, updatedAt: new Date(), history: sql`${s.dataRequests.history} || ${JSON.stringify(entries)}::jsonb` })
    .where(and(eq(s.dataRequests.id, id), inArray(s.dataRequests.status, from)))
    .returning();
  if (!u) throw new DataRequestError('stage', 'The request is not at a stage where that can be done. Reload the page.');
  return u;
}

export async function listDataRequests(db: DB, principal: Principal, opts: { filter?: 'open' | 'closed' | 'all' } = {}) {
  assertRead(principal);
  const filter = opts.filter ?? 'open';
  const where = filter === 'open' ? inArray(s.dataRequests.status, OPEN_STATUSES)
    : filter === 'closed' ? inArray(s.dataRequests.status, ['completed', 'refused', 'withdrawn'])
      : undefined;
  const q = db.select({
    id: s.dataRequests.id, ref: s.dataRequests.ref, kind: s.dataRequests.kind, status: s.dataRequests.status,
    requesterName: s.dataRequests.requesterName, actingFor: s.dataRequests.actingFor, subjectName: s.dataRequests.subjectName,
    emailConfirmedAt: s.dataRequests.emailConfirmedAt, verifiedAt: s.dataRequests.verifiedAt,
    createdAt: s.dataRequests.createdAt, updatedAt: s.dataRequests.updatedAt,
  }).from(s.dataRequests);
  const rows = await (where ? q.where(where) : q).orderBy(desc(s.dataRequests.createdAt)).limit(300);
  const counts = await db.select({ status: s.dataRequests.status, n: sql<number>`count(*)::int` }).from(s.dataRequests).groupBy(s.dataRequests.status);
  const by: Record<string, number> = {};
  for (const c of counts as any[]) by[c.status] = Number(c.n);
  return { rows: rows as any[], counts: by };
}

/** One request, with the member records and sign-ins that may be the requester's — matched exactly, never fuzzily. */
export async function dataRequestDetail(db: DB, principal: Principal, id: number) {
  assertRead(principal);
  const [row] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, id)).limit(1);
  if (!row) return null;
  const conds: any[] = [sql`lower(${s.persons.email}) = ${row.requesterEmail}`];
  const last10 = digitsOf(row.requesterPhone).slice(-10);
  if (last10.length === 10) conds.push(sql`right(regexp_replace(coalesce(${s.persons.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`);
  if (row.memberRef) conds.push(eq(s.persons.federationId, row.memberRef));
  if (row.personId) conds.push(eq(s.persons.id, row.personId));
  const persons = await db.select({
    id: s.persons.id, federationId: s.persons.federationId, fullName: s.persons.fullName, status: s.persons.status,
    email: s.persons.email, phone: s.persons.phone,
  }).from(s.persons).where(or(...conds)).limit(10);
  const personIds = (persons as any[]).map((p) => p.id);
  const userConds: any[] = [sql`lower(${s.users.email}) = ${row.requesterEmail}`];
  if (personIds.length) userConds.push(inArray(s.users.personId, personIds));
  if (row.userId) userConds.push(eq(s.users.id, row.userId));
  const accounts = await db.select({ id: s.users.id, email: s.users.email, status: s.users.status, personId: s.users.personId })
    .from(s.users).where(or(...userConds)).limit(10);
  return { row, persons: persons as any[], accounts: accounts as any[] };
}

async function personByRef(db: DB, memberRef: string): Promise<{ personId: number; userId: number | null } | null> {
  const ref = clean(memberRef, 40).toUpperCase();
  if (!ref) return null;
  const [p] = await db.select({ id: s.persons.id }).from(s.persons).where(eq(s.persons.federationId, ref)).limit(1);
  if (!p) throw new DataRequestError('no_member', `No member record has the MMAKF ID ${ref}.`);
  const [u] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.personId, p.id)).limit(1);
  return { personId: p.id, userId: u?.id ?? null };
}

/** Link the request to a member record by its MMAKF ID (and to that record's sign-in, if any). */
export async function linkMemberRecord(db: DB, ctx: AuditContext, id: number, memberRef: string) {
  assertAct(ctx);
  const link = await personByRef(db, memberRef);
  if (!link) throw new DataRequestError('no_member', 'Enter the MMAKF ID of the member record.');
  const u = await transition(db, id, OPEN_STATUSES, { personId: link.personId, userId: link.userId }, [entry(byLabel(ctx), 'Linked to a member record', false, clean(memberRef, 40).toUpperCase())]);
  await audit(db, ctx, id, { linkedPersonId: link.personId });
  return u;
}

export async function verifyRequester(
  db: DB, ctx: AuditContext, id: number,
  input: { method: string; outcome: 'confirmed' | 'failed'; note?: string; memberRef?: string },
) {
  assertAct(ctx);
  const [row] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, id)).limit(1);
  if (!row) throw new DataRequestError('not_found', 'No such request.');
  const method = String(input.method ?? '');
  if (!(method in VERIFICATION_METHODS)) throw new DataRequestError('method', 'Choose how the requester’s identity was checked.');
  const note = clean(input.note, 1000, true);
  if (method === 'email_link' && !row.emailConfirmedAt) throw new DataRequestError('not_confirmed', 'The requester has not followed the emailed link yet, so the email address is not confirmed.');
  if (method === 'signed_in' && !row.submittedUserId) throw new DataRequestError('not_signed_in', 'This request was not made from a signed-in account.');
  if ((method === 'other' || input.outcome === 'failed') && note.length < 5) throw new DataRequestError('note', 'Say what was checked, in the note.');
  const link = input.memberRef ? await personByRef(db, input.memberRef) : null;
  const linkSet = link ? { personId: link.personId, userId: link.userId ?? row.userId } : {};
  const now = new Date();
  if (input.outcome === 'failed') {
    const reason = 'We could not confirm that the request was made by the person it is about, or by someone entitled to act for them.';
    const u = await transition(db, id, ['received', 'verified'], {
      ...linkSet, status: 'refused', verificationMethod: method, verificationNote: note,
      decision: 'refuse', decisionReason: reason, decidedAt: now, decidedByUserId: ctx.principal.userId,
    }, [entry(byLabel(ctx), 'Identity could not be confirmed', false, note), entry(byLabel(ctx), 'Refused', true, reason)]);
    await audit(db, ctx, id, { status: 'refused', step: 'verification_failed' });
    await sendUpdate(db, u, 'we could not confirm your identity', [
      reason,
      'If you believe this is wrong, reply to admin@mmakf.in with your reference, or make a new request from the email address on your MMAKF record.',
    ]);
    return u;
  }
  const u = await transition(db, id, ['received'], {
    ...linkSet, status: 'verified', verificationMethod: method, verificationNote: note || null, verifiedAt: now, verifiedByUserId: ctx.principal.userId,
  }, [entry(byLabel(ctx), 'Identity confirmed', true), ...(note ? [entry(byLabel(ctx), 'Verification note', false, note)] : [])]);
  await audit(db, ctx, id, { status: 'verified', method });
  await sendUpdate(db, u, 'identity confirmed', ['We have confirmed that your request comes from you, or from someone entitled to make it. The federation office will now decide it and write to you again.']);
  return u;
}

export async function decideRequest(db: DB, ctx: AuditContext, id: number, input: { decision: string; reason?: string }) {
  assertAct(ctx);
  const decision = String(input.decision ?? '');
  if (!(decision in DECISIONS)) throw new DataRequestError('decision', 'Choose a decision.');
  const reason = clean(input.reason, 2000, true);
  if (decision !== 'approve' && reason.length < 10) throw new DataRequestError('reason', 'Give the reason the requester will read: what is not done, and why.');
  const now = new Date();
  const set = { decision, decisionReason: reason || null, decidedAt: now, decidedByUserId: ctx.principal.userId, status: decision === 'refuse' ? 'refused' : 'in_progress' };
  // Refusing does not need a confirmed identity; carrying a request out does.
  const from: RequestStatus[] = decision === 'refuse' ? ['received', 'verified'] : ['verified'];
  const u = await transition(db, id, from, set, [entry(byLabel(ctx), DECISIONS[decision as keyof typeof DECISIONS], true, decision === 'approve' ? undefined : reason)]);
  await audit(db, ctx, id, { status: set.status, decision });
  if (decision === 'refuse') {
    await sendUpdate(db, u, 'refused', ['We have decided not to carry out your request, for this reason:', '', reason, '', 'If you disagree, write to admin@mmakf.in with your reference.']);
  } else {
    await sendUpdate(db, u, decision === 'approve' ? 'being carried out' : 'being carried out in part', [
      decision === 'approve' ? 'We have decided to carry out your request in full, and the work has started.' : 'We have decided to carry out your request in part. What will not be done, and why:',
      ...(decision === 'partial' ? ['', reason] : []),
      '',
      'We will write again when it is complete, with any records the law or the federation’s rules require us to keep, and the reason for each.',
    ]);
  }
  return u;
}

export async function addRetention(db: DB, ctx: AuditContext, id: number, input: { category: string; records: string; reason: string }) {
  assertAct(ctx);
  const category = String(input.category ?? '');
  if (!(category in RETENTION_CATEGORIES)) throw new DataRequestError('category', 'Choose what kind of record is kept.');
  const records = clean(input.records, 300);
  const reason = clean(input.reason, 600);
  if (records.length < 3) throw new DataRequestError('records', 'Say which records are kept.');
  if (reason.length < 10) throw new DataRequestError('reason', 'Give the reason they are kept: the law or rule that requires it.');
  const item: RetentionItem = { category: category as RetentionItem['category'], records, reason, at: new Date().toISOString(), by: byLabel(ctx) };
  const u = await transition(db, id, ['verified', 'in_progress'], { retention: sql`${s.dataRequests.retention} || ${JSON.stringify([item])}::jsonb` },
    [entry(byLabel(ctx), 'Recorded records that are kept', false, `${RETENTION_CATEGORIES[item.category]}: ${records}`)]);
  await audit(db, ctx, id, { retention: category });
  return u;
}

/** A step the office took, or a note for colleagues. Never shown to the requester. */
export async function logStep(db: DB, ctx: AuditContext, id: number, note: string) {
  assertAct(ctx);
  const t = clean(note, 1000, true);
  if (t.length < 3) throw new DataRequestError('note', 'Write what was done.');
  const u = await transition(db, id, OPEN_STATUSES, {}, [entry(byLabel(ctx), 'Step recorded', false, t)]);
  await audit(db, ctx, id, { step: 'logged' });
  return u;
}

export async function completeRequest(db: DB, ctx: AuditContext, id: number, message: string) {
  assertAct(ctx);
  const t = clean(message, 2000, true);
  if (t.length < 10) throw new DataRequestError('message', 'Say what was done: the requester reads this.');
  const now = new Date();
  const u = await transition(db, id, ['in_progress'], { status: 'completed', completionNote: t, completedAt: now, completedByUserId: ctx.principal.userId },
    [entry(byLabel(ctx), 'Completed', true, t)]);
  await audit(db, ctx, id, { status: 'completed' });
  const kept = ((u.retention ?? []) as RetentionItem[]);
  await sendUpdate(db, u, 'completed', [
    'Your request is complete. What was done:',
    '',
    t,
    ...(kept.length
      ? ['', 'Records we have kept, and why:', ...kept.map((k) => `- ${RETENTION_CATEGORIES[k.category] ?? k.category}: ${k.records}. ${k.reason}`)]
      : []),
    '',
    'If you are not satisfied, write to admin@mmakf.in with your reference.',
  ]);
  return u;
}
