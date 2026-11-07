// Who a WhatsApp number is, and what they have agreed to.
//
// CONSENT. WhatsApp allows a business to START a conversation only with people
// who opted in. So a number is eligible for announcements, reminders and
// automated notices only once it has an opt-in on record — from linking an
// account, from the member's own settings, from the keyword JOIN/START, or
// recorded by the office with the evidence named — and STOP (or रोकें / बंद)
// withdraws it at once. Replies to a member who wrote first need no opt-in: that
// is the 24-hour service window, and it is what the member asked for.
//
// VERIFIED LINKING. A phone number alone never authorises anything sensitive.
// A signed-in member asks /my for a one-time code and sends "LINK 123456" from
// WhatsApp: the code proves the account, the message proves the number. Only a
// linked number sees fees and enrolments, and only a linked staff account gets
// the office commands — and then only within that account's own permissions.

import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { whatsappContacts, whatsappLinkCodes, whatsappConversations, whatsappMessages } from '@/db/whatsapp.schema';

type DB = any;

export const LINK_CODE_MINUTES = 15;
const MAX_CODES_PER_HOUR = 5;
const MAX_LINK_ATTEMPTS_PER_HOUR = 5;

const hash = (code: string) => crypto.createHash('sha256').update(`mmakf-wa-link:${code}`).digest('hex');

export interface ContactState {
  waId: string;
  userId: number | null;
  linkedAt: Date | null;
  optedIn: boolean;
  optedOut: boolean;
  language: 'en' | 'hi';
  lastInboundAt: Date | null;
}

export async function contactState(db: DB, waId: string): Promise<ContactState> {
  const row = (await db.select().from(whatsappContacts).where(eq(whatsappContacts.waId, waId)).limit(1))[0];
  return {
    waId,
    userId: row?.userId ?? null,
    linkedAt: row?.linkedAt ?? null,
    optedIn: !!row?.optedInAt && !row?.optedOutAt,
    optedOut: !!row?.optedOutAt,
    language: row?.language === 'hi' ? 'hi' : 'en',
    lastInboundAt: row?.lastInboundAt ?? null,
  };
}

async function upsert(db: DB, waId: string, set: Record<string, unknown>) {
  await db.insert(whatsappContacts).values({ waId, ...set, updatedAt: new Date() })
    .onConflictDoUpdate({ target: whatsappContacts.waId, set: { ...set, updatedAt: new Date() } });
}

/** A member wrote: the 24-hour window opens and the inbox shows it unread. */
export async function touchInbound(db: DB, waId: string, now: Date = new Date()) {
  await upsert(db, waId, { lastInboundAt: now });
  await db.insert(whatsappConversations).values({ waId, unread: 1, lastMessageAt: now, status: 'open' })
    .onConflictDoUpdate({
      target: whatsappConversations.waId,
      set: {
        unread: sql`${whatsappConversations.unread} + 1`,
        lastMessageAt: now,
        // A closed conversation re-opens when the member writes again.
        status: sql`case when ${whatsappConversations.status} = 'closed' then 'open' else ${whatsappConversations.status} end`,
        updatedAt: now,
      },
    });
}

export async function optIn(db: DB, waId: string, source: 'link' | 'keyword' | 'member_settings' | 'office', now: Date = new Date()) {
  await upsert(db, waId, { optedInAt: now, optInSource: source, optedOutAt: null });
}

export async function optOut(db: DB, waId: string, now: Date = new Date()) {
  await upsert(db, waId, { optedOutAt: now });
}

export async function setLanguage(db: DB, waId: string, language: 'en' | 'hi') {
  await upsert(db, waId, { language });
}

/** Is this number one MMAKF may START a conversation with? */
export async function mayInitiate(db: DB, waId: string): Promise<{ ok: true } | { ok: false; reason: 'opted_out' | 'no_opt_in' }> {
  const c = await contactState(db, waId);
  if (c.optedOut) return { ok: false, reason: 'opted_out' };
  if (!c.optedIn) return { ok: false, reason: 'no_opt_in' };
  return { ok: true };
}

/** A fresh one-time code for the signed-in account. Earlier unused codes stop working. */
export async function createLinkCode(db: DB, userId: number, now: Date = new Date()): Promise<{ code: string; expiresAt: Date }> {
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(whatsappLinkCodes)
    .where(and(eq(whatsappLinkCodes.userId, userId), gt(whatsappLinkCodes.createdAt, hourAgo)));
  if (Number(n) >= MAX_CODES_PER_HOUR) {
    const err: any = new Error('Too many codes in the last hour. Try again later.');
    err.code = 'too_many_codes';
    throw err;
  }
  await db.update(whatsappLinkCodes).set({ usedAt: now })
    .where(and(eq(whatsappLinkCodes.userId, userId), isNull(whatsappLinkCodes.usedAt)));
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now.getTime() + LINK_CODE_MINUTES * 60 * 1000);
  await db.insert(whatsappLinkCodes).values({ userId, codeHash: hash(code), expiresAt, createdAt: now });
  return { code, expiresAt };
}

/**
 * "LINK 123456" from a WhatsApp number. Links the number to the account that
 * asked for the code, and records the opt-in the member gave by linking.
 */
export async function consumeLinkCode(db: DB, waId: string, code: string, now: Date = new Date()):
  Promise<{ ok: true; userId: number } | { ok: false; reason: 'bad_code' | 'too_many_attempts' }> {
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(whatsappMessages)
    .where(and(eq(whatsappMessages.waId, waId), eq(whatsappMessages.direction, 'in'),
      sql`upper(${whatsappMessages.body}) like 'LINK%'`, gt(whatsappMessages.createdAt, hourAgo)));
  if (Number(n) > MAX_LINK_ATTEMPTS_PER_HOUR) return { ok: false, reason: 'too_many_attempts' };

  const clean = String(code ?? '').replace(/\D/g, '');
  if (clean.length !== 6) return { ok: false, reason: 'bad_code' };
  const rows = await db.select().from(whatsappLinkCodes)
    .where(and(eq(whatsappLinkCodes.codeHash, hash(clean)), isNull(whatsappLinkCodes.usedAt), gt(whatsappLinkCodes.expiresAt, now)))
    .orderBy(desc(whatsappLinkCodes.id)).limit(2);
  if (rows.length !== 1) return { ok: false, reason: 'bad_code' };
  const row = rows[0];
  await db.update(whatsappLinkCodes).set({ usedAt: now }).where(eq(whatsappLinkCodes.id, row.id));
  await upsert(db, waId, { userId: row.userId, linkedAt: now, optedInAt: now, optInSource: 'link', optedOutAt: null });
  return { ok: true, userId: row.userId };
}

/** The numbers linked to an account. */
export async function linkedNumbers(db: DB, userId: number) {
  return db.select().from(whatsappContacts).where(eq(whatsappContacts.userId, userId));
}

export async function unlinkAll(db: DB, userId: number) {
  await db.update(whatsappContacts).set({ userId: null, linkedAt: null, updatedAt: new Date() })
    .where(eq(whatsappContacts.userId, userId));
}
