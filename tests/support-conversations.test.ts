// Support conversations (src/db/support-conversations.ts, /my/support, the desk thread).
//
// The owner's brief asks for in-house support: a person starts a conversation
// on the site, sees the replies and is told of one on their device; staff reply,
// write internal notes and resolve. These tests hold the parts that matter:
// a conversation is reachable only from the account that started it, internal
// notes never reach the requester, a reply is told in-house and never emailed,
// and the desk keeps its per-ticket scope.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as o from '../src/db/operations.schema';
import {
  startConversation, myConversations, myConversation, replyToConversation, supportUnread,
  deskConversation, deskReply, deskResolve, deskUnreadByTicket, isConversationError, SUPPORT_TOPIC,
} from '../src/db/support-conversations';
import { NOTIFIABLE } from '../src/lib/notifications';
import { EVENT_TYPES } from '../src/lib/domain-events';
import type { Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';

let db: any;
const bind = (role: any) => [{ role, scopeType: 'national' as const, scopeId: null }];
const member: Principal = { userId: 60, label: 'u60@example.test', bindings: [] };
const stranger: Principal = { userId: 61, label: 'u61@example.test', bindings: [] };
const agent: Principal = { userId: 62, label: 'support agent', bindings: bind('SUPPORT_AGENT') };
const ctx = (p: Principal): AuditContext => ({ principal: p, reason: null, authority: 'test' });

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      const t = stmt.trim();
      if (t) await pg.exec(t);
    }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [60, 61, 62]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
});

beforeEach(async () => {
  for (const t of ['ticket_messages', 'notifications', 'notification_preferences', 'domain_events', 'support_tickets', 'audit_events']) {
    await db.execute(`delete from ${t}`);
  }
});

const start = () => startConversation(db, member, { category: 'grading', subject: 'When is the next grading?', body: 'My son is ready for his yellow belt.' });

describe('a conversation belongs to the account that started it', () => {
  it('starts, lists and opens on the account, and turns replies on for the device, not email', async () => {
    const { ticketNo, safeguarding } = await start();
    expect(ticketNo).toMatch(/^MMAKF-TKT-/);
    expect(safeguarding).toBeNull();
    const list = await myConversations(db, 60);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ ticketNo, subject: 'When is the next grading?', status: 'open', unread: 0 });
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, ticketNo));
    expect(t).toMatchObject({ raisedByUserId: 60, contactEmail: 'u60@example.test', department: 'technical' });
    const [pref] = await db.select().from(s.notificationPreferences).where(eq(s.notificationPreferences.userId, 60));
    expect(pref).toMatchObject({ topic: SUPPORT_TOPIC, channelPush: true, channelEmail: false });
    const open = await myConversation(db, 60, ticketNo);
    expect(open!.ticket.body).toBe('My son is ready for his yellow belt.');
  });

  it("is not found from anybody else's account, and cannot be replied to from it", async () => {
    const { ticketNo } = await start();
    expect(await myConversation(db, 61, ticketNo)).toBeNull();
    expect(await myConversations(db, 61)).toEqual([]);
    const err = await replyToConversation(db, stranger, ticketNo, 'Hello').catch((e) => e);
    expect(isConversationError(err) && err.code).toBe('not_found');
  });

  it('refuses an empty message, an unknown category and a signed-out start', async () => {
    for (const bad of [
      startConversation(db, member, { category: 'grading', subject: 'x', body: '   ' }),
      startConversation(db, member, { category: 'not-a-category', subject: 'x', body: 'y' }),
      startConversation(db, { userId: null, label: 'guest', bindings: [] } as any, { category: 'general', subject: 'x', body: 'y' }),
    ]) {
      expect(isConversationError(await bad.catch((e) => e))).toBe(true);
    }
  });

  it('records a message about harm to a person at the top priority, confidentially, and says so', async () => {
    const r = await startConversation(db, member, { category: 'general', subject: 'Something happened', body: 'A coach hit my child after class.' });
    expect(r.safeguarding).toMatch(/safeguarding/i);
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, r.ticketNo));
    expect(t).toMatchObject({ priority: 'urgent', confidential: true });
  });
});

describe('the desk replies, and the requester is told in-house', () => {
  it('a reply waits on the member, is unread until opened, and queues an in-app notice tied to a pushable event', async () => {
    const { ticketNo } = await start();
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, ticketNo));
    expect((await deskUnreadByTicket(db, [t.id])).get(t.id) ?? 0).toBe(0);
    await replyToConversation(db, member, ticketNo, 'Also, what should he bring?');
    expect((await deskUnreadByTicket(db, [t.id])).get(t.id)).toBe(1);

    const view = await deskConversation(db, agent, t.id);
    expect(view.messages.map((m: any) => m.body)).toContain('Also, what should he bring?');
    expect((await deskUnreadByTicket(db, [t.id])).get(t.id) ?? 0).toBe(0);

    await deskReply(db, ctx(agent), t.id, 'The next grading is on the 14th. Bring his grading card.', false);
    await deskReply(db, ctx(agent), t.id, 'Check he paid the grading fee.', true);
    const [after] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.id, t.id));
    expect(after.status).toBe('awaiting_member');
    expect(after.firstResponseAt).not.toBeNull();

    expect(await supportUnread(db, 60)).toBe(1);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.userId, 60));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ channel: 'in_app', linkUrl: `/my/support?t=${ticketNo}` });
    const [ev] = await db.select().from(s.domainEvents).where(eq(s.domainEvents.id, notes[0].domainEventId));
    expect(ev.eventType).toBe('SUPPORT_TICKET_REPLY');
    expect(NOTIFIABLE.SUPPORT_TICKET_REPLY).toMatchObject({ essential: false });
    expect((EVENT_TYPES as any).SUPPORT_TICKET_REPLY).toBeTruthy();

    // The requester sees the reply, never the internal note, and opening marks it read.
    const mine = await myConversation(db, 60, ticketNo);
    const bodies = mine!.messages.map((m: any) => m.body);
    expect(bodies).toContain('The next grading is on the 14th. Bring his grading card.');
    expect(bodies).not.toContain('Check he paid the grading fee.');
    expect(await supportUnread(db, 60)).toBe(0);
  });

  it('the member replying moves a waiting conversation back to the desk', async () => {
    const { ticketNo } = await start();
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, ticketNo));
    await deskReply(db, ctx(agent), t.id, 'Which club does he train at?', false);
    await replyToConversation(db, member, ticketNo, 'Patratu.');
    const [after] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.id, t.id));
    expect(after.status).toBe('in_progress');
  });

  it('resolving tells the member, and their reply opens it again', async () => {
    const { ticketNo } = await start();
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, ticketNo));
    await deskResolve(db, ctx(agent), t.id, 'Grading confirmed for the 14th.');
    let mine = await myConversation(db, 60, ticketNo);
    expect(mine!.closed).toBe(true);
    expect(mine!.messages.at(-1).body).toBe('Resolved: Grading confirmed for the 14th.');
    await replyToConversation(db, member, ticketNo, 'Sorry, one more question.');
    mine = await myConversation(db, 60, ticketNo);
    expect(mine!.closed).toBe(false);
    const [after] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.id, t.id));
    expect(after).toMatchObject({ status: 'in_progress', reopenedCount: 1, resolvedAt: null });
  });

  it('keeps the desk to staff: a member cannot open the desk view or reply as staff', async () => {
    const { ticketNo } = await start();
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.ticketNo, ticketNo));
    await expect(deskConversation(db, member, t.id)).rejects.toThrow();
    await expect(deskReply(db, ctx(member), t.id, 'Staff reply', false)).rejects.toThrow();
    const msgs = await db.select().from(o.ticketMessages).where(eq(o.ticketMessages.ticketId, t.id));
    expect(msgs).toEqual([]);
  });
});
