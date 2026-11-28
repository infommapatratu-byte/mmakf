// Support conversations: the door to the ticket desk.
//
// Owner's brief, 28 November 2026 ("In-house chat and support system —
// mandatory"): a person starts a conversation on the website, sees their
// earlier conversations, reads the replies and is told of a reply on their
// device. Staff see the conversation, reply, write internal notes, and resolve
// it. Email and WhatsApp are not the primary channel.
//
// THIS IS NOT A SECOND HELP DESK. src/db/cases.ts owns tickets (raiseTicket,
// resolveTicket, the per-ticket desk gate) and src/db/support.ts owns their
// threads (postTicketMessage, ticketThread, reopenTicket, categories, triage).
// Both were complete and tested, and nothing outside the admin list could reach
// them. This file adds what a conversation needs and they did not have:
//
//   · OWNERSHIP. postTicketMessage and ticketThread take a ticket id and trust
//     the caller about whose it is. Here a requester reaches a ticket only by
//     its reference AND their own account (support_tickets.raised_by_user_id,
//     0116), so a guessed reference reads as "not found".
//   · READ STATE. ticket_messages.read_at, so each side sees what is new.
//   · THE NOTICE. A staff reply is told to the requester's account in-house —
//     an in-app notification tied to a SUPPORT_TICKET_REPLY event, which the
//     push fan-out delivers to a device the person allowed. Never an email.
//
// Nothing here polls. A page shows the conversation when it is opened, and a
// reply arrives as a notification: no compute is spent while nobody is looking.

import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import * as o from './operations.schema';
import { raiseTicket, resolveTicket, assertTicketDeskAccess } from './cases';
import { postTicketMessage, departmentFor, isSupportCategory, triage, SUPPORT_CATEGORIES } from './support';
import { queue } from '@/lib/notifications';
import { canAnywhere, type Principal } from '@/lib/rbac';
import { writeAudit, type AuditContext } from './federation';

type DB = any;

export const SUBJECT_MAX = 140;
export const MESSAGE_MAX = 4000;
/** The topic a person's notification preference is kept under. */
export const SUPPORT_TOPIC = 'SUPPORT_TICKET_REPLY';

export class ConversationError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'ConversationError';
  }
}
export const isConversationError = (e: unknown): e is ConversationError => e instanceof ConversationError;

const CLOSED = new Set(['resolved', 'closed']);

/** What a status means, in words a member reads. */
export const STATUS_WORDS: Record<string, string> = {
  open: 'With the support team',
  in_progress: 'Being worked on',
  awaiting_member: 'Waiting for your reply',
  escalated: 'Raised to a senior member of staff',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const categoryLabel = (v: unknown) =>
  SUPPORT_CATEGORIES.find((c) => c.value === v)?.label ?? String(v ?? '').replace(/_/g, ' ');

function clean(text: unknown, max: number, what: string): string {
  const t = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) throw new ConversationError('bad_input', `Write ${what} first.`);
  if (t.length > max) throw new ConversationError('bad_input', `${what[0].toUpperCase()}${what.slice(1)} can be up to ${max.toLocaleString('en-IN')} characters.`);
  return t;
}

const selfCtx = (principal: Principal): AuditContext => ({ principal, reason: null, authority: 'self' });

/** Tell the requester of a reply: in-app, and by push where they allowed it. Never by email. */
async function notifyRequester(db: DB, ticket: { id: number; ticketNo: string; subject: string; raisedByUserId: number | null }) {
  if (!ticket.raisedByUserId) return null;
  const now = new Date();
  const [ev] = await db.insert(s.domainEvents).values({
    eventType: 'SUPPORT_TICKET_REPLY', entityType: 'support_ticket', entityId: String(ticket.id),
    payload: { ticketNo: ticket.ticketNo }, classification: 'confidential' as any,
    actorUserId: null, actorLabel: 'support', occurredAt: now, publishedAt: now,
  }).returning({ id: s.domainEvents.id });
  return queue(db, {
    userId: ticket.raisedByUserId, channel: 'in_app',
    title: `Support replied: ${ticket.subject}`.slice(0, 200),
    body: 'There is a reply to your conversation with MMAKF support.',
    linkUrl: `/my/support?t=${encodeURIComponent(ticket.ticketNo)}`,
    domainEventId: ev.id,
  });
}

// ─── The requester's side ───────────────────────────────────────────────────

/**
 * Start a conversation. The account is the signed-in principal's — never an id
 * from a form. A message that reads as harm to a person is still recorded, at
 * the top priority, and the caller is told so it can point to safeguarding.
 */
export async function startConversation(
  db: DB,
  principal: Principal,
  input: { category: unknown; subject: unknown; body: unknown },
): Promise<{ ticketNo: string; safeguarding: string | null }> {
  const userId = principal.userId;
  if (userId == null) throw new ConversationError('signed_out', 'Sign in to start a conversation.');
  const category = String(input.category ?? '');
  if (!isSupportCategory(category)) throw new ConversationError('bad_input', 'Choose what the conversation is about.');
  const subject = clean(input.subject, SUBJECT_MAX, 'a subject');
  const body = clean(input.body, MESSAGE_MAX, 'a message');

  const [user] = await db.select({ email: s.users.email, personId: s.users.personId }).from(s.users).where(eq(s.users.id, userId)).limit(1);
  const t = triage({ category, subject, body });
  const { ticket } = await raiseTicket(db, selfCtx(principal), {
    category, subject, body,
    priority: t.priority,
    raisedByUserId: userId,
    raisedByPersonId: user?.personId ?? null,
    contactEmail: user?.email ?? null,
    department: departmentFor(category),
    confidential: t.redirectToSafeguarding,
  });
  await db.update(s.supportTickets).set({ lastActivityAt: ticket.createdAt ?? new Date() }).where(eq(s.supportTickets.id, ticket.id));
  // Replies reach the device the person allows at /my/devices; email stays off.
  await db.insert(s.notificationPreferences)
    .values({ userId, topic: SUPPORT_TOPIC, channelInApp: true, channelEmail: false, channelPush: true })
    .onConflictDoNothing();
  return { ticketNo: ticket.ticketNo, safeguarding: t.redirectToSafeguarding ? t.note : null };
}

/** The account's conversations, newest activity first, with how many replies are unread. */
export async function myConversations(db: DB, userId: number) {
  const rows = await db.select({
    id: s.supportTickets.id, ticketNo: s.supportTickets.ticketNo, subject: s.supportTickets.subject,
    category: s.supportTickets.category, status: s.supportTickets.status,
    createdAt: s.supportTickets.createdAt, lastActivityAt: s.supportTickets.lastActivityAt,
  }).from(s.supportTickets)
    .where(eq(s.supportTickets.raisedByUserId, userId))
    .orderBy(desc(sql`coalesce(${s.supportTickets.lastActivityAt}, ${s.supportTickets.createdAt})`), desc(s.supportTickets.id))
    .limit(50);
  const ids = (rows as any[]).map((r) => r.id);
  const unread = new Map<number, number>();
  if (ids.length) {
    const counts = await db.select({ ticketId: o.ticketMessages.ticketId, n: sql<number>`count(*)::int` })
      .from(o.ticketMessages)
      .where(and(inArray(o.ticketMessages.ticketId, ids), eq(o.ticketMessages.authorKind, 'staff'), eq(o.ticketMessages.internal, false), isNull(o.ticketMessages.readAt)))
      .groupBy(o.ticketMessages.ticketId);
    for (const c of counts as any[]) unread.set(c.ticketId, Number(c.n));
  }
  return (rows as any[]).map((r) => ({ ...r, unread: unread.get(r.id) ?? 0, statusWords: STATUS_WORDS[r.status] ?? r.status }));
}

async function ownTicket(db: DB, userId: number, ticketNo: string) {
  const ref = String(ticketNo ?? '').trim().slice(0, 40);
  if (!ref) return null;
  const [t] = await db.select().from(s.supportTickets)
    .where(and(eq(s.supportTickets.ticketNo, ref), eq(s.supportTickets.raisedByUserId, userId))).limit(1);
  return t ?? null;
}

/**
 * One conversation, as its requester sees it: the opening message, then every
 * message that is not an internal note. Opening it marks the replies read.
 * Another person's reference reads as not found.
 */
export async function myConversation(db: DB, userId: number, ticketNo: string) {
  const t = await ownTicket(db, userId, ticketNo);
  if (!t) return null;
  const messages = await db.select({
    id: o.ticketMessages.id, at: o.ticketMessages.at, authorKind: o.ticketMessages.authorKind,
    authorName: o.ticketMessages.authorName, body: o.ticketMessages.body,
  }).from(o.ticketMessages)
    .where(and(eq(o.ticketMessages.ticketId, t.id), eq(o.ticketMessages.internal, false)))
    .orderBy(o.ticketMessages.at, o.ticketMessages.id);
  await db.update(o.ticketMessages).set({ readAt: new Date() })
    .where(and(eq(o.ticketMessages.ticketId, t.id), eq(o.ticketMessages.authorKind, 'staff'), eq(o.ticketMessages.internal, false), isNull(o.ticketMessages.readAt)));
  return {
    ticket: { id: t.id, ticketNo: t.ticketNo, subject: t.subject, category: t.category, status: t.status, createdAt: t.createdAt, body: t.body, resolution: t.resolution },
    statusWords: STATUS_WORDS[t.status] ?? t.status,
    closed: CLOSED.has(t.status),
    messages: messages as any[],
  };
}

/**
 * The requester replies. A reply to a resolved conversation opens it again —
 * a person who writes back has not been helped — through reopenTicket's own
 * record of why.
 */
export async function replyToConversation(db: DB, principal: Principal, ticketNo: string, body: unknown) {
  const userId = principal.userId;
  if (userId == null) throw new ConversationError('signed_out', 'Sign in to reply.');
  const t = await ownTicket(db, userId, ticketNo);
  if (!t) throw new ConversationError('not_found', 'That conversation is not on your account.');
  const text = clean(body, MESSAGE_MAX, 'a message');
  if (CLOSED.has(t.status)) {
    // reopenTicket is a desk action and needs desk authority, which a requester
    // does not hold and is not given here. Their own reply reopens their own
    // conversation, recorded in the same three places reopenTicket records it.
    const now = new Date();
    await db.update(s.supportTickets).set({
      status: 'in_progress', resolvedAt: null,
      reopenedCount: sql`${s.supportTickets.reopenedCount} + 1`, lastActivityAt: now,
    }).where(eq(s.supportTickets.id, t.id));
    await db.insert(o.ticketMessages).values({
      ticketId: t.id, at: now, authorKind: 'system', authorName: 'support',
      body: 'Reopened: the person who raised it replied.', internal: true,
    });
    await writeAudit(db, { ...selfCtx(principal), reason: 'The person who raised it replied.' }, {
      entityType: 'support_ticket', entityId: t.id, action: 'update',
      oldValue: { status: t.status }, newValue: { status: 'in_progress', reopened: true },
    });
  }
  const row = await postTicketMessage(db, selfCtx(principal), { ticketId: t.id, authorKind: 'requester', body: text, authorName: null });
  return row;
}

/** Unread replies across the account, for a badge. */
export async function supportUnread(db: DB, userId: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(o.ticketMessages)
    .innerJoin(s.supportTickets, eq(s.supportTickets.id, o.ticketMessages.ticketId))
    .where(and(eq(s.supportTickets.raisedByUserId, userId), eq(o.ticketMessages.authorKind, 'staff'), eq(o.ticketMessages.internal, false), isNull(o.ticketMessages.readAt)));
  return Number(r?.n ?? 0);
}

// ─── The desk's side ────────────────────────────────────────────────────────

/** One conversation for the desk, internal notes included. Opening it marks the requester's messages read. */
export async function deskConversation(db: DB, principal: Principal, ticketId: number) {
  const t = await assertTicketDeskAccess(db, principal, ticketId);
  const messages = await db.select().from(o.ticketMessages)
    .where(eq(o.ticketMessages.ticketId, t.id))
    .orderBy(o.ticketMessages.at, o.ticketMessages.id);
  await db.update(o.ticketMessages).set({ readAt: new Date() })
    .where(and(eq(o.ticketMessages.ticketId, t.id), eq(o.ticketMessages.authorKind, 'requester'), isNull(o.ticketMessages.readAt)));
  return {
    ticket: t,
    statusWords: STATUS_WORDS[t.status] ?? t.status,
    closed: CLOSED.has(t.status),
    messages: messages as any[],
    canWrite: canAnywhere(principal, 'support:write'),
  };
}

/** Requester messages the desk has not read, per ticket, for the desk list. */
export async function deskUnreadByTicket(db: DB, ticketIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ticketIds.length) return out;
  const rows = await db.select({ ticketId: o.ticketMessages.ticketId, n: sql<number>`count(*)::int` })
    .from(o.ticketMessages)
    .where(and(inArray(o.ticketMessages.ticketId, ticketIds), eq(o.ticketMessages.authorKind, 'requester'), isNull(o.ticketMessages.readAt)))
    .groupBy(o.ticketMessages.ticketId);
  for (const r of rows as any[]) out.set(r.ticketId, Number(r.n));
  return out;
}

/**
 * The desk replies, or writes an internal note. A reply waits on the member and
 * is told to them; a note is seen by staff only and tells nobody.
 */
export async function deskReply(db: DB, ctx: AuditContext, ticketId: number, body: unknown, internal: boolean) {
  const t = await assertTicketDeskAccess(db, ctx.principal, ticketId);
  const text = clean(body, MESSAGE_MAX, internal ? 'a note' : 'a reply');
  const row = await postTicketMessage(db, ctx, { ticketId: t.id, authorKind: 'staff', body: text, internal, authorName: 'MMAKF support' });
  if (!internal) {
    if (!CLOSED.has(t.status)) {
      await db.update(s.supportTickets).set({ status: 'awaiting_member' }).where(eq(s.supportTickets.id, t.id));
    }
    await notifyRequester(db, t);
  }
  return row;
}

/** Resolve, with the resolution the requester will read. */
export async function deskResolve(db: DB, ctx: AuditContext, ticketId: number, resolution: unknown) {
  const t = await assertTicketDeskAccess(db, ctx.principal, ticketId);
  const text = clean(resolution, MESSAGE_MAX, 'a resolution');
  await resolveTicket(db, ctx, { ticketId: t.id, resolution: text });
  await postTicketMessage(db, ctx, { ticketId: t.id, authorKind: 'staff', body: `Resolved: ${text}`, authorName: 'MMAKF support' });
  await notifyRequester(db, t);
}

// ─── Guests: support without an account ────────────────────────────────────
//
// The brief asks for "guest support where appropriate". A guest gets a secret
// link to their conversation; only its SHA-256 is stored, so a leaked database
// row does not open anyone's conversation. Replies cannot be pushed to a guest
// (there is no device to push to), so the link is the way back — and creating
// an account gives notifications.

const GUEST: Principal = { userId: null, label: 'guest', bindings: [] } as unknown as Principal;
const hashToken = (token: string) => createHash('sha256').update(String(token)).digest('hex');

export async function startGuestConversation(db: DB, input: { name: unknown; email: unknown; category: unknown; subject: unknown; body: unknown }) {
  const category = String(input.category ?? '');
  if (!isSupportCategory(category)) throw new ConversationError('bad_input', 'Choose what the conversation is about.');
  const name = clean(input.name, 120, 'your name');
  const email = clean(input.email, 254, 'your email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConversationError('bad_input', 'That email address does not look right.');
  const subject = clean(input.subject, SUBJECT_MAX, 'a subject');
  const body = clean(input.body, MESSAGE_MAX, 'a message');
  const t = triage({ category, subject, body });
  const token = randomBytes(24).toString('base64url');
  const { ticket } = await raiseTicket(db, { principal: { ...GUEST, label: `guest: ${name}` } as Principal, reason: null, authority: 'guest' }, {
    category, subject, body: `${body}\n\n— ${name}`, priority: t.priority, contactEmail: email,
    department: departmentFor(category), confidential: t.redirectToSafeguarding,
  });
  await db.update(s.supportTickets).set({ guestTokenHash: hashToken(token), lastActivityAt: new Date() }).where(eq(s.supportTickets.id, ticket.id));
  return { ticketNo: ticket.ticketNo, token, ticketId: ticket.id, safeguarding: t.redirectToSafeguarding ? t.note : null };
}

/** The ticket a guest link opens, or null. */
export async function guestTicketId(db: DB, token: string): Promise<number | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token ?? ''))) return null;
  const [t] = await db.select({ id: s.supportTickets.id }).from(s.supportTickets).where(eq(s.supportTickets.guestTokenHash, hashToken(token))).limit(1);
  return t?.id ?? null;
}

export async function guestConversation(db: DB, token: string) {
  const id = await guestTicketId(db, token);
  if (!id) return null;
  const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.id, id)).limit(1);
  const messages = await db.select({ id: o.ticketMessages.id, at: o.ticketMessages.at, authorKind: o.ticketMessages.authorKind, body: o.ticketMessages.body })
    .from(o.ticketMessages).where(and(eq(o.ticketMessages.ticketId, id), eq(o.ticketMessages.internal, false))).orderBy(o.ticketMessages.at, o.ticketMessages.id);
  await db.update(o.ticketMessages).set({ readAt: new Date() })
    .where(and(eq(o.ticketMessages.ticketId, id), eq(o.ticketMessages.authorKind, 'staff'), eq(o.ticketMessages.internal, false), isNull(o.ticketMessages.readAt)));
  return {
    ticket: { id: t.id, ticketNo: t.ticketNo, subject: t.subject, category: t.category, status: t.status, createdAt: t.createdAt, body: t.body },
    statusWords: STATUS_WORDS[t.status] ?? t.status, closed: CLOSED.has(t.status), messages: messages as any[],
  };
}

export async function replyAsGuest(db: DB, token: string, body: unknown) {
  const id = await guestTicketId(db, token);
  if (!id) throw new ConversationError('not_found', 'That conversation link is not valid.');
  const text = clean(body, MESSAGE_MAX, 'a message');
  const [t] = await db.select({ status: s.supportTickets.status }).from(s.supportTickets).where(eq(s.supportTickets.id, id)).limit(1);
  if (CLOSED.has(t.status)) {
    await db.update(s.supportTickets).set({ status: 'in_progress', resolvedAt: null, reopenedCount: sql`${s.supportTickets.reopenedCount} + 1`, lastActivityAt: new Date() }).where(eq(s.supportTickets.id, id));
  }
  return postTicketMessage(db, { principal: GUEST, reason: null, authority: 'guest' }, { ticketId: id, authorKind: 'requester', body: text, authorName: 'Guest' });
}
