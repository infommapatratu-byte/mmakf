// The WhatsApp member desk, over Meta's official Cloud API — and never a real
// message in a test: every send goes to a fake fetch, and with sending switched
// off (the default) nothing is attempted at all.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { whatsappMessages } from '../src/db/whatsapp.schema';
import {
  whatsappConfig, whatsappStatus, verifySignature, verifySubscription, parseWebhook, sendText,
} from '../src/lib/whatsapp';
import { intentOf, membersForNumber, handleWebhook } from '../src/db/whatsapp';

const SECRET = 'test-app-secret-not-real';
const ENV = {
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_ACCESS_TOKEN: 'test-token-not-real',
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_VERIFY_TOKEN: 'verify-me-0123456789',
};
const sign = (body: string, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;

let seq = 0;
function inbound(from: string, text: string, id = `wamid.TEST${++seq}`) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: '1234567890' },
      contacts: [{ wa_id: from, profile: { name: 'Sender' } }],
      messages: [{ from, id, timestamp: '1762500000', type: 'text', text: { body: text } }],
    } }] }],
  };
}

describe('configuration and the Cloud API contract', () => {
  it('is not connected until the number, token and secret are all present; sending is opt-in', () => {
    expect(whatsappConfig({})).toBeNull();
    expect(whatsappConfig({ ...ENV, WHATSAPP_APP_SECRET: '' })).toBeNull();
    expect(whatsappConfig(ENV)).toMatchObject({ phoneNumberId: '1234567890', sendEnabled: false, apiVersion: 'v23.0' });
    expect(whatsappConfig({ ...ENV, WHATSAPP_SEND_ENABLED: 'yes' })!.sendEnabled).toBe(false);
    expect(whatsappConfig({ ...ENV, WHATSAPP_SEND_ENABLED: 'true' })!.sendEnabled).toBe(true);
    // The status shown on the admin page is booleans only.
    expect(Object.values(whatsappStatus(ENV)).every((v) => typeof v === 'boolean')).toBe(true);
  });

  it('a delivery is believed only with a valid signature over the exact bytes', () => {
    const body = JSON.stringify(inbound('919876543210', 'hi'));
    expect(verifySignature(body, sign(body), SECRET)).toBe(true);
    expect(verifySignature(body + ' ', sign(body), SECRET)).toBe(false);
    expect(verifySignature(body, sign(body, 'another-secret'), SECRET)).toBe(false);
    expect(verifySignature(body, 'sha1=abc', SECRET)).toBe(false);
    expect(verifySignature(body, null, SECRET)).toBe(false);
  });

  it('the subscription handshake echoes the challenge only for our verify token', () => {
    const p = (token: string) => new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '4242' });
    expect(verifySubscription(p(ENV.WHATSAPP_VERIFY_TOKEN), ENV.WHATSAPP_VERIFY_TOKEN)).toBe('4242');
    expect(verifySubscription(p('wrong'), ENV.WHATSAPP_VERIFY_TOKEN)).toBeNull();
    expect(verifySubscription(p(''), '')).toBeNull();
  });

  it('parses messages and delivery statuses out of a webhook', () => {
    const parsed = parseWebhook(inbound('919876543210', 'Hello', 'wamid.A'));
    expect(parsed.messages).toEqual([{ id: 'wamid.A', from: '919876543210', type: 'text', text: 'Hello', profileName: 'Sender' }]);
    const st = parseWebhook({ entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.B', status: 'delivered', recipient_id: '919876543210' }] } }] }] });
    expect(st.statuses).toEqual([{ id: 'wamid.B', status: 'delivered', recipient: '919876543210', error: null }]);
  });

  it('reads the menu by number or by word', () => {
    expect(intentOf('hi')).toBe('menu');
    expect(intentOf('1')).toBe('fees');
    expect(intentOf('Fees?')).toBe('fees');
    expect(intentOf('3')).toBe('certificates');
    expect(intentOf('my belt certificate')).toBe('menu');
    expect(intentOf('certificate please')).toBe('certificates');
    expect(intentOf('5 my son needs help')).toBe('office');
  });

  it('with sending off, nothing leaves — not even an attempt', async () => {
    const fetchSpy = vi.fn();
    const r = await sendText(whatsappConfig(ENV)!, '919876543210', 'hello', fetchSpy as any);
    expect(r).toEqual({ ok: true, id: null, dryRun: true, error: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a live send posts to the Graph API with the bearer token and reports the message id', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.SENT' }] }), { status: 200 }));
    const r = await sendText(whatsappConfig({ ...ENV, WHATSAPP_SEND_ENABLED: 'true' })!, '+91 98765 43210', 'hello', fetchSpy as any);
    expect(r).toMatchObject({ ok: true, id: 'wamid.SENT', dryRun: false });
    const [url, init] = fetchSpy.mock.calls[0] as any;
    expect(url).toBe('https://graph.facebook.com/v23.0/1234567890/messages');
    expect(init.headers.Authorization).toBe('Bearer test-token-not-real');
    expect(JSON.parse(init.body)).toMatchObject({ messaging_product: 'whatsapp', to: '919876543210', type: 'text', text: { body: 'hello' } });
  });
});

describe('the member desk, against a real schema', () => {
  let db: any;
  const dry = whatsappConfig(ENV)!;
  const live = whatsappConfig({ ...ENV, WHATSAPP_SEND_ENABLED: 'true' })!;
  const lastOut = async (waId: string) => (await db.select().from(whatsappMessages)
    .where(eq(whatsappMessages.waId, waId))).filter((m: any) => m.direction === 'out').pop();

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    // A parent and child share one mobile — the ordinary case.
    const [parent] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-000101', fullName: 'Ravi Kumar', phone: '9876543210', status: 'active' }).returning();
    const [child] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-000102', fullName: 'Anya Kumar', phone: '+91 98765-43210', status: 'active' }).returning();
    await db.insert(s.certificates).values({
      certificateNo: 'BB/2015/0007', kind: 'dan_grade', personId: parent.id, title: 'Shodan (1st Dan)',
      issuedOn: '2015-08-15', issuingAuthority: 'MMAKF', verifyToken: 'tok-1', snapshot: { provenance: 'unverified_legacy' },
    });
    await db.insert(s.orders).values({ orderNo: 'MMAKF-ORD-2026-000777', personId: child.id, status: 'awaiting_payment', totalPaise: 150000 });
  }, 120_000);

  it('a number is matched to every member record that carries it', async () => {
    const m = await membersForNumber(db, '919876543210');
    expect(m.map((x) => x.fullName).sort()).toEqual(['Anya Kumar', 'Ravi Kumar']);
    expect(await membersForNumber(db, '919000000000')).toEqual([]);
  });

  it('"hi" gets the menu; with sending off it is recorded as a dry run and nothing is sent', async () => {
    const fetchSpy = vi.fn();
    const r = await handleWebhook(db, dry, inbound('919876543210', 'hi'), fetchSpy as any);
    expect(r).toMatchObject({ received: 1, dryRuns: 1, replied: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
    const out = await lastOut('919876543210');
    expect(out).toMatchObject({ status: 'dry_run' });
    expect(out.body).toMatch(/1 — Fees due/);
    // Not "answered": nothing actually left.
    const [asked] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, out.inReplyTo));
    expect(asked.status).toBe('received');
  });

  it("certificates and fees are answered from the family's own records", async () => {
    await handleWebhook(db, dry, inbound('919876543210', '3'));
    const certs = await lastOut('919876543210');
    expect(certs.body).toContain('BB/2015/0007');
    expect(certs.body).toContain('https://www.mmakf.in/verify?id=BB%2F2015%2F0007');
    // Fees are private: a number that is only MATCHED (not linked to an account)
    // is told how to link, and shown nothing (tests/whatsapp-system.test.ts
    // covers the linked answer).
    await handleWebhook(db, dry, inbound('919876543210', 'fees'));
    const fees = await lastOut('919876543210');
    expect(fees.body).toMatch(/linked to your MMAKF account/);
    expect(fees.body).not.toContain('MMAKF-ORD-2026-000777');
  });

  it("a number on no record is told how to add it, and shown nobody's data", async () => {
    await handleWebhook(db, dry, inbound('919111111111', '3'));
    const out = await lastOut('919111111111');
    expect(out.body).toMatch(/not on any MMAKF member record/);
    expect(out.body).not.toContain('BB/2015/0007');
  });

  it('Meta re-delivering the same message is a no-op — no second answer', async () => {
    const payload = inbound('919876543210', 'hi', 'wamid.REDELIVERED');
    await handleWebhook(db, dry, payload);
    const before = (await db.select().from(whatsappMessages)).length;
    const r = await handleWebhook(db, dry, payload);
    expect(r).toMatchObject({ received: 0, duplicates: 1 });
    expect((await db.select().from(whatsappMessages)).length).toBe(before);
  });

  it('"5" then a question: the question is marked for the office', async () => {
    await handleWebhook(db, dry, inbound('919876543210', '5'));
    await handleWebhook(db, dry, inbound('919876543210', 'My grading date is wrong on the certificate'));
    const rows = await db.select().from(whatsappMessages).where(eq(whatsappMessages.status, 'needs_office'));
    expect(rows.map((r: any) => r.body)).toEqual(expect.arrayContaining(['5', 'My grading date is wrong on the certificate']));
  });

  it('live: the reply is sent, recorded with Meta\'s id, and later delivery statuses update it', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT1' }] }), { status: 200 }));
    const r = await handleWebhook(db, live, inbound('919876543210', '4'), fetchSpy as any);
    expect(r).toMatchObject({ replied: 1 });
    const [sent] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.waMessageId, 'wamid.OUT1'));
    expect(sent).toMatchObject({ direction: 'out', status: 'sent' });
    const [asked] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, sent.inReplyTo));
    expect(asked.status).toBe('replied');
    await handleWebhook(db, live, { entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.OUT1', status: 'read', recipient_id: '919876543210' }] } }] }] });
    const [after] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.waMessageId, 'wamid.OUT1'));
    expect(after.status).toBe('read');
  });

  it('the webhook route refuses a bad signature and accepts a signed delivery', async () => {
    Object.assign(process.env, ENV, { DATABASE_URL: process.env.DATABASE_URL || 'postgres://test-only/never-connected' });
    const { __setTestClient } = await import('../src/db');
    __setTestClient(db);
    const { POST, GET } = await import('../src/pages/api/whatsapp/webhook');
    const body = JSON.stringify(inbound('919876543210', 'hi'));
    const req = (sig: string) => new Request('https://www.mmakf.in/api/whatsapp/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body,
    });
    expect((await (POST as any)({ request: req(sign(body, 'forged')) })).status).toBe(401);
    const ok = await (POST as any)({ request: req(sign(body)) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, received: 1, dryRuns: 1 });
    const url = new URL(`https://www.mmakf.in/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${ENV.WHATSAPP_VERIFY_TOKEN}&hub.challenge=99`);
    const hs = await (GET as any)({ url });
    expect(await hs.text()).toBe('99');
  });

  it('the route is signature-authenticated in the middleware, and on the operations menu', () => {
    expect(readFileSync('src/middleware.ts', 'utf8')).toContain("'/api/whatsapp/webhook'");
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/admin/whatsapp'");
  });
});
