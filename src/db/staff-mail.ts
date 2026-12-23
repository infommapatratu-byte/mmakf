// Staff mailboxes (owner, 6 December 2026). Every staff sign-in name
// (ravi.kumar@coach.mmakf.in, src/db/sign-in-ids.ts) is meant to be a real
// mailbox, "and the super admin has access of all activities".
//
//   · The office creates each mailbox at the federation's mail provider (paid
//     per mailbox there; nothing here can create one). The staff member, or the
//     super administrator who set it up, connects it with its password.
//     Connecting signs in to the provider's mail server first, so a mailbox that
//     does not exist, or a wrong password, is refused and never stored.
//   · The password is sealed (src/db/integration-settings.ts) and never shown
//     again, to anyone. Only a provider's own server is contacted: the host
//     comes from MAIL_PROVIDERS, never from a form.
//   · Mail is written in the portal (/my/mail) and sent through that mailbox,
//     as that address. Every message is kept in staff_mail_messages and the
//     super administrator reads all of it at /admin/mail; the page that sends
//     says so.
//   · Not here yet: mail ARRIVING at the mailbox is read in the provider's own
//     webmail or a phone app, and mail sent from those does not pass through
//     the portal, so it is not in the record.

import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import * as s from './schema';
import { staffMailboxes, staffMailMessages } from './staff-mail.schema';
import { sealValue, openValue, IntegrationError } from './integration-settings';
import { departmentOf, staffDepartment, STAFF_ROLES, STAFF_DEPARTMENTS, SIGN_IN_DOMAIN } from './sign-in-ids';
import { writeAudit } from './federation';
import { canAnywhere, type Principal } from '@/lib/rbac';
import { isUndeliverableEmail } from '@/lib/email-domains';

type DB = any;

/** The mail servers a staff mailbox may be at. The server is chosen from here, never typed in. */
export const MAIL_PROVIDERS = {
  godaddy: { label: 'GoDaddy Email (Workspace)', host: 'smtpout.secureserver.net', port: 465, secure: true },
  microsoft: { label: 'Microsoft 365 from GoDaddy', host: 'smtp.office365.com', port: 587, secure: false },
  titan: { label: 'Professional Email (Titan)', host: 'smtp.titan.email', port: 465, secure: true },
} as const;
export type MailProvider = keyof typeof MAIL_PROVIDERS;
export const isMailProvider = (v: unknown): v is MailProvider => typeof v === 'string' && Object.prototype.hasOwnProperty.call(MAIL_PROVIDERS, v);

/** What one person may send from the portal: a colleague's mailbox, not a mailing list. */
export const SEND_LIMITS = { perHour: 30, perDay: 150, recipients: 20, subject: 200, body: 20_000 };

export class StaffMailError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'StaffMailError';
  }
}

type TransportConfig = {
  host: string; port: number; secure: boolean; requireTLS: boolean;
  auth: { user: string; pass: string };
  connectionTimeout: number; greetingTimeout: number; socketTimeout: number;
};
type MailTransport = { verify(): Promise<unknown>; sendMail(message: Record<string, unknown>): Promise<{ messageId?: string } | undefined> };

let testTransport: ((cfg: TransportConfig) => MailTransport) | null = null;
/** Tests only: stand in for the mail server, so nothing in a suite reaches a real one. */
export function __setStaffMailTransportForTests(f: ((cfg: TransportConfig) => MailTransport) | null) { testTransport = f; }

async function transport(provider: MailProvider, address: string, password: string): Promise<MailTransport> {
  const p = MAIL_PROVIDERS[provider];
  const cfg: TransportConfig = {
    host: p.host, port: p.port, secure: p.secure, requireTLS: !p.secure,
    auth: { user: address, pass: password },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  };
  if (testTransport) return testTransport(cfg);
  const nodemailer: any = await import('nodemailer');
  return (nodemailer.default ?? nodemailer).createTransport(cfg);
}

/** The mail server's refusal, in words; never the password. */
function explain(err: any): { text: string; auth: boolean } {
  const code = String(err?.code ?? '');
  const rc = Number(err?.responseCode ?? 0);
  const said = String(err?.response ?? err?.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (code === 'EAUTH' || rc === 535 || rc === 534) {
    return { auth: true, text: 'The mail server refused the sign-in: check that this mailbox exists at the mail provider and use its current password.' };
  }
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ECONNRESET'].includes(code)) {
    return { auth: false, text: 'The mail server could not be reached just now. Try again in a few minutes.' };
  }
  if (code === 'EENVELOPE') return { auth: false, text: `The mail server refused a recipient${said ? `: ${said}` : '.'}` };
  return { auth: false, text: `The mail server refused it${said ? `: ${said}` : '.'}` };
}

function activeRoles(principal: Principal | null | undefined): string[] {
  const now = Date.now();
  return (principal?.bindings ?? [])
    .filter((b: any) => (!b.status || b.status === 'active') && (!b.expiresAt || new Date(b.expiresAt).getTime() > now))
    .map((b: any) => String(b.role));
}

export interface StaffIdentity {
  userId: number;
  /** Their sign-in name, which is the mailbox's address. */
  address: string;
  /** The department the name is under (coach for ravi@coach.mmakf.in). */
  department: string;
  departmentName: string;
  fullName: string | null;
}

/**
 * The staff name a signed-in person may send as, or null: they must hold a
 * staff role right now and carry a department name (name@department.mmakf.in).
 */
export async function staffIdentity(db: DB, principal: Principal | null | undefined): Promise<StaffIdentity | null> {
  if (!principal || principal.userId == null) return null;
  if (!staffDepartment(activeRoles(principal))) return null;
  const [u] = await db.select({ username: s.users.username, fullName: s.persons.fullName }).from(s.users)
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(eq(s.users.id, Number(principal.userId))).limit(1);
  const address = String(u?.username ?? '').trim().toLowerCase();
  const department = departmentOf(address);
  if (!department) return null;
  return {
    userId: Number(principal.userId), address, department,
    departmentName: STAFF_DEPARTMENTS.find((d) => d.label === department)?.name ?? department,
    fullName: u?.fullName ?? null,
  };
}

/** This account's department name, when it holds a staff role and is not disabled; else null. */
async function staffNameOf(db: DB, userId: number): Promise<{ address: string; fullName: string | null } | null> {
  const [u] = await db.select({ username: s.users.username, status: s.users.status, fullName: s.persons.fullName }).from(s.users)
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .where(eq(s.users.id, userId)).limit(1);
  const address = String(u?.username ?? '').trim().toLowerCase();
  if (!u || u.status === 'disabled' || !departmentOf(address)) return null;
  const [b] = await db.select({ id: s.roleBindings.id }).from(s.roleBindings)
    .where(and(
      eq(s.roleBindings.userId, userId), eq(s.roleBindings.status, 'active'),
      or(isNull(s.roleBindings.expiresAt), gt(s.roleBindings.expiresAt, new Date())),
      inArray(s.roleBindings.role, STAFF_ROLES),
    )).limit(1);
  return b ? { address, fullName: u.fullName ?? null } : null;
}

function mayManage(principal: Principal, userId: number): { self: boolean; overseer: boolean } {
  const self = principal.userId != null && Number(principal.userId) === userId;
  const overseer = canAnywhere(principal, 'mail:oversee' as any);
  if (!self && !overseer) throw new StaffMailError('forbidden', 'Only the staff member, or the super administrator, can change this mailbox.');
  return { self, overseer };
}

/**
 * Connect a staff mailbox: sign in to the provider's server with this password
 * and, only if it is accepted, keep the password sealed.
 */
export async function connectMailbox(
  db: DB,
  principal: Principal,
  input: { userId: number; provider: unknown; password: unknown },
  ip?: string | null,
): Promise<{ address: string }> {
  const userId = Number(input.userId);
  const { self } = mayManage(principal, userId);
  const target = await staffNameOf(db, userId);
  if (!target) {
    throw new StaffMailError('no_name', 'This account has no staff sign-in name. Names are for staff, officials, instructors and coaches; a new one appears within five minutes of the role being given.');
  }
  if (!isMailProvider(input.provider)) throw new StaffMailError('bad_provider', 'Choose the mail provider the mailbox is at.');
  const password = typeof input.password === 'string' ? input.password : '';
  if (!password || password.length > 200) throw new StaffMailError('no_password', 'Enter the mailbox password.');

  try {
    await (await transport(input.provider, target.address, password)).verify();
  } catch (err) {
    throw new StaffMailError('refused', `${explain(err).text} Nothing was saved.`);
  }
  let sealed: string;
  try {
    sealed = sealValue(`staff-mailbox:${userId}`, password);
  } catch (err) {
    if (err instanceof IntegrationError) throw new StaffMailError('no_key', err.message);
    throw err;
  }
  const now = new Date();
  const values = {
    address: target.address, provider: input.provider, secretSealed: sealed, status: 'connected', lastError: null,
    connectedByUserId: principal.userId ?? null, connectedAt: now, checkedAt: now, updatedAt: now,
  };
  await db.insert(staffMailboxes).values({ userId, ...values })
    .onConflictDoUpdate({ target: staffMailboxes.userId, set: values });
  await writeAudit(db, { principal, ip, reason: self ? 'connected their own mailbox' : 'connected a staff mailbox', authority: 'user' }, {
    entityType: 'staff_mailbox', entityId: userId, action: 'create',
    newValue: { address: target.address, provider: input.provider, by: self ? 'the staff member' : 'the super administrator' },
  });
  return { address: target.address };
}

/** Forget a mailbox's password. The messages already sent stay in the record. */
export async function disconnectMailbox(db: DB, principal: Principal, userId: number, ip?: string | null): Promise<boolean> {
  const { self } = mayManage(principal, Number(userId));
  const done = await db.update(staffMailboxes)
    .set({ secretSealed: null, status: 'disconnected', lastError: null, updatedAt: new Date() })
    .where(and(eq(staffMailboxes.userId, Number(userId)), isNotNull(staffMailboxes.secretSealed)))
    .returning({ address: staffMailboxes.address });
  if (done.length) {
    await writeAudit(db, { principal, ip, reason: self ? 'disconnected their own mailbox' : 'disconnected a staff mailbox', authority: 'user' }, {
      entityType: 'staff_mailbox', entityId: Number(userId), action: 'revoke', newValue: { address: done[0].address },
    });
  }
  return done.length > 0;
}

const EMAIL_RE = /^[^@\s<>(),;:"[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** Addresses typed into To or Cc, separated by commas, semicolons or spaces. */
export function parseRecipients(v: unknown): { ok: string[]; bad: string[] } {
  const ok: string[] = [];
  const bad: string[] = [];
  for (const p of String(v ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (EMAIL_RE.test(p) && !isUndeliverableEmail(p)) { if (!ok.includes(p)) ok.push(p); } else bad.push(p);
  }
  return { ok, bad };
}

/** Send a message through the signed-in staff member's own mailbox, and keep it in the record. */
export async function sendStaffMail(
  db: DB,
  principal: Principal,
  input: { to: unknown; cc?: unknown; subject: unknown; body: unknown },
  now: Date = new Date(),
): Promise<{ id: number }> {
  const me = await staffIdentity(db, principal);
  if (!me) throw new StaffMailError('not_staff', 'Only staff, officials, instructors and coaches have an MMAKF mailbox.');
  const [box] = await db.select().from(staffMailboxes).where(eq(staffMailboxes.userId, me.userId)).limit(1);
  if (!box || !box.secretSealed) throw new StaffMailError('not_connected', 'Connect your mailbox first.');
  if (String(box.address).toLowerCase() !== me.address) {
    throw new StaffMailError('renamed', 'Your sign-in name has changed since this mailbox was connected. Connect the mailbox for your new name.');
  }

  const to = parseRecipients(input.to);
  const cc = parseRecipients(input.cc);
  const bad = [...to.bad, ...cc.bad];
  if (bad.length) throw new StaffMailError('bad_recipient', `Not an address that can receive mail: ${bad.slice(0, 3).join(', ')}.`);
  if (!to.ok.length) throw new StaffMailError('no_recipient', 'Enter who the message is to.');
  const ccList = cc.ok.filter((x) => !to.ok.includes(x));
  if (to.ok.length + ccList.length > SEND_LIMITS.recipients) {
    throw new StaffMailError('too_many', `At most ${SEND_LIMITS.recipients} people on one message.`);
  }
  const subject = String(input.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
  const body = String(input.body ?? '').replace(/\r\n/g, '\n');
  if (!subject) throw new StaffMailError('no_subject', 'Enter a subject.');
  if (subject.length > SEND_LIMITS.subject) throw new StaffMailError('long_subject', `Keep the subject under ${SEND_LIMITS.subject} characters.`);
  if (!body.trim()) throw new StaffMailError('no_body', 'Write the message.');
  if (body.length > SEND_LIMITS.body) throw new StaffMailError('long_body', `Keep the message under ${SEND_LIMITS.body.toLocaleString('en-IN')} characters.`);

  const since = async (ms: number) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(staffMailMessages)
    .where(and(eq(staffMailMessages.senderUserId, me.userId), gt(staffMailMessages.createdAt, new Date(now.getTime() - ms)))))[0]?.n ?? 0);
  if (await since(3_600_000) >= SEND_LIMITS.perHour || await since(86_400_000) >= SEND_LIMITS.perDay) {
    throw new StaffMailError('limit', `That is the most for now (${SEND_LIMITS.perHour} an hour, ${SEND_LIMITS.perDay} a day). For a bulk message, ask the office.`);
  }

  const password = openValue(`staff-mailbox:${me.userId}`, box.secretSealed);
  if (!password) {
    await db.update(staffMailboxes).set({ status: 'failing', lastError: 'The stored password can no longer be opened (the site\'s key changed). Connect the mailbox again.', updatedAt: now })
      .where(eq(staffMailboxes.id, box.id));
    throw new StaffMailError('reconnect', 'This mailbox has to be connected again. Nothing was sent.');
  }

  const record = { senderUserId: me.userId, fromAddress: me.address, toAddresses: to.ok, ccAddresses: ccList, subject, body };
  let messageId: string | null = null;
  try {
    const t = await transport(isMailProvider(box.provider) ? box.provider : 'godaddy', me.address, password);
    const info = await t.sendMail({
      from: { name: me.fullName ? `${me.fullName} (MMAKF)` : 'MMAKF', address: me.address },
      to: to.ok,
      ...(ccList.length ? { cc: ccList } : {}),
      subject,
      text: body,
    });
    messageId = String(info?.messageId ?? '').slice(0, 200) || null;
  } catch (err) {
    const e = explain(err);
    await db.insert(staffMailMessages).values({ ...record, status: 'failed', error: e.text });
    if (e.auth) {
      await db.update(staffMailboxes).set({ status: 'failing', lastError: e.text, checkedAt: now, updatedAt: now }).where(eq(staffMailboxes.id, box.id));
    }
    throw new StaffMailError('send_failed', `${e.text} Nothing was sent.`);
  }
  const [row] = await db.insert(staffMailMessages).values({ ...record, status: 'sent', providerMessageId: messageId }).returning({ id: staffMailMessages.id });
  await db.update(staffMailboxes).set({ status: 'connected', lastError: null, lastSentAt: now, checkedAt: now, updatedAt: now }).where(eq(staffMailboxes.id, box.id));
  return { id: row.id };
}

export interface MailboxView {
  address: string;
  provider: MailProvider | null;
  providerLabel: string | null;
  status: 'connected' | 'failing' | 'disconnected';
  lastError: string | null;
  connectedAt: Date | null;
  lastSentAt: Date | null;
}

/** A staff member's own mailbox, without its password. */
export async function myMailbox(db: DB, userId: number): Promise<MailboxView | null> {
  const [b] = await db.select({
    address: staffMailboxes.address, provider: staffMailboxes.provider, status: staffMailboxes.status, lastError: staffMailboxes.lastError,
    connectedAt: staffMailboxes.connectedAt, lastSentAt: staffMailboxes.lastSentAt, sealed: staffMailboxes.secretSealed,
  }).from(staffMailboxes).where(eq(staffMailboxes.userId, userId)).limit(1);
  if (!b) return null;
  const provider: MailProvider | null = isMailProvider(b.provider) ? b.provider : null;
  return {
    address: b.address, provider, providerLabel: provider ? MAIL_PROVIDERS[provider].label : null,
    status: !b.sealed ? 'disconnected' : b.status === 'failing' ? 'failing' : 'connected',
    lastError: b.lastError ?? null, connectedAt: b.connectedAt ?? null, lastSentAt: b.lastSentAt ?? null,
  };
}

const messageColumns = {
  id: staffMailMessages.id, senderUserId: staffMailMessages.senderUserId, fromAddress: staffMailMessages.fromAddress,
  toAddresses: staffMailMessages.toAddresses, ccAddresses: staffMailMessages.ccAddresses, subject: staffMailMessages.subject,
  status: staffMailMessages.status, error: staffMailMessages.error, createdAt: staffMailMessages.createdAt,
};

/** What this staff member has sent from the portal, newest first. */
export async function myMessages(db: DB, userId: number, limit = 30) {
  return db.select(messageColumns).from(staffMailMessages)
    .where(eq(staffMailMessages.senderUserId, userId))
    .orderBy(desc(staffMailMessages.id)).limit(Math.min(Math.max(1, limit), 100));
}

function assertOverseer(principal: Principal) {
  if (!canAnywhere(principal, 'mail:oversee' as any)) throw new StaffMailError('forbidden', 'Only the super administrator reads staff mail.');
}

/** Every staff name, its mailbox and how much it has sent in 30 days (super administrator). */
export async function mailOverview(db: DB, principal: Principal) {
  assertOverseer(principal);
  const rows = await db.select({
    userId: s.users.id, address: s.users.username, accountStatus: s.users.status, fullName: s.persons.fullName,
    provider: staffMailboxes.provider, boxStatus: staffMailboxes.status, sealed: staffMailboxes.secretSealed,
    lastError: staffMailboxes.lastError, lastSentAt: staffMailboxes.lastSentAt,
  }).from(s.users)
    .leftJoin(s.persons, eq(s.persons.id, s.users.personId))
    .leftJoin(staffMailboxes, eq(staffMailboxes.userId, s.users.id))
    .where(sql`lower(${s.users.username}) like ${`%@%.${SIGN_IN_DOMAIN}`}`)
    .orderBy(s.users.username).limit(1000);
  const counts = new Map<number, number>();
  if (rows.length) {
    const c = await db.select({ u: staffMailMessages.senderUserId, n: sql<number>`count(*)::int` }).from(staffMailMessages)
      .where(and(gt(staffMailMessages.createdAt, new Date(Date.now() - 30 * 86_400_000)), eq(staffMailMessages.status, 'sent')))
      .groupBy(staffMailMessages.senderUserId);
    for (const r of c) counts.set(Number(r.u), Number(r.n));
  }
  return rows.map((r: any) => {
    const department = departmentOf(r.address);
    return {
      userId: Number(r.userId), address: String(r.address), fullName: r.fullName ?? null, disabled: r.accountStatus === 'disabled',
      department, departmentName: STAFF_DEPARTMENTS.find((d) => d.label === department)?.name ?? department,
      mailbox: !r.provider ? 'none' : !r.sealed ? 'disconnected' : r.boxStatus === 'failing' ? 'failing' : 'connected',
      providerLabel: isMailProvider(r.provider) ? MAIL_PROVIDERS[r.provider as MailProvider].label : null,
      lastError: r.lastError ?? null, lastSentAt: r.lastSentAt ?? null, sent30: counts.get(Number(r.userId)) ?? 0,
    };
  });
}

/** Every message sent from the portal, newest first, optionally one sender's (super administrator). */
export async function mailLog(db: DB, principal: Principal, opts: { senderUserId?: number | null; beforeId?: number | null; limit?: number } = {}) {
  assertOverseer(principal);
  const conds: any[] = [];
  if (opts.senderUserId) conds.push(eq(staffMailMessages.senderUserId, Number(opts.senderUserId)));
  if (opts.beforeId) conds.push(lt(staffMailMessages.id, Number(opts.beforeId)));
  return db.select(messageColumns).from(staffMailMessages)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(staffMailMessages.id)).limit(Math.min(Math.max(1, opts.limit ?? 100), 200));
}

/** One message in full (super administrator). */
export async function mailMessage(db: DB, principal: Principal, id: number) {
  assertOverseer(principal);
  const [m] = await db.select().from(staffMailMessages).where(eq(staffMailMessages.id, Number(id))).limit(1);
  return m ?? null;
}

/** Mailboxes connected and disconnected, newest first, from the audit log (super administrator). */
export async function mailboxEvents(db: DB, principal: Principal, limit = 20) {
  assertOverseer(principal);
  return db.select({ at: s.auditEvents.at, actor: s.auditEvents.actorLabel, action: s.auditEvents.action, value: s.auditEvents.newValue })
    .from(s.auditEvents).where(eq(s.auditEvents.entityType, 'staff_mailbox'))
    .orderBy(desc(s.auditEvents.id)).limit(Math.min(Math.max(1, limit), 100));
}
