// API connections entered from the portal (src/db/integration-settings.ts,
// /admin/integrations). Owner, 24 November 2026: "create [a] section of api and
// all to put from the portal".
//
// Every value here is an obviously fake test value. No real token, secret or
// phone number appears in this file, and no request leaves the machine: every
// call to Meta goes to a fetch stub.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import {
  sealValue, openValue, keySource, integrationEnv, saveWhatsAppSettings, removeSetting, connectionView,
  checkConnection, runConnectionCheck, setLiveSending, subscribeWebhooks, forgetCachedSettings, IntegrationError,
} from '../src/db/integration-settings';
import { whatsappConfig } from '../src/lib/whatsapp';
import type { Principal } from '../src/lib/rbac';

const ENV = { ADMIN_SESSION_SECRET: 'test-only-session-secret-0123456789' } as Record<string, string | undefined>;
const FAKE = {
  WHATSAPP_PHONE_NUMBER_ID: '100000000000001',
  WHATSAPP_BUSINESS_ACCOUNT_ID: '200000000000002',
  WHATSAPP_DISPLAY_NUMBER: '+91 90000 00000',
  WHATSAPP_ACCESS_TOKEN: 'EAAtestTOKENnotREAL' + 'x'.repeat(60),
  WHATSAPP_APP_SECRET: 'abcdef0123456789abcdef0123456789',
  WHATSAPP_VERIFY_TOKEN: 'verify-token-for-tests-only',
  META_APP_ID: '300000000000003',
};

const admin: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const shared: Principal = { userId: null as any, label: 'shared office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;

let db: any;

/** A Meta stand-in: answers the phone number and subscribed_apps reads, and the subscribe POST. */
function metaStub(opts: { tokenOk?: boolean; subscribedAppId?: string | null; calls?: string[] } = {}) {
  const { tokenOk = true, subscribedAppId = FAKE.META_APP_ID, calls = [] } = opts;
  return (async (url: any, init?: any) => {
    const u = String(url);
    calls.push(`${init?.method ?? 'GET'} ${u.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '')}`);
    if (!u.startsWith('https://graph.facebook.com/')) throw new Error('only Meta is called');
    if (init?.headers?.Authorization !== `Bearer ${FAKE.WHATSAPP_ACCESS_TOKEN}`) throw new Error('token not sent');
    if (!tokenOk) return new Response(JSON.stringify({ error: { code: 190, message: 'Invalid OAuth access token.' } }), { status: 401 });
    if (u.includes('/subscribed_apps')) {
      if (init?.method === 'POST') return new Response(JSON.stringify({ success: true }), { status: 200 });
      return new Response(JSON.stringify({ data: subscribedAppId ? [{ whatsapp_business_api_data: { id: subscribedAppId, name: 'MMAKF Services' } }] : [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ display_phone_number: '+91 90000 00000', verified_name: 'MMAKF', code_verification_status: 'VERIFIED', quality_rating: 'GREEN', platform_type: 'CLOUD_API' }), { status: 200 });
  }) as typeof fetch;
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  await db.insert(s.users).values([{ id: 1, email: 'admin@example.test' }, { id: 3, email: 'comp@example.test' }]);
}, 120_000);

beforeEach(() => forgetCachedSettings());

describe('sealing', () => {
  it('opens only with the same key and the same setting name, and detects tampering', () => {
    const sealed = sealValue('WHATSAPP_APP_SECRET', FAKE.WHATSAPP_APP_SECRET, ENV);
    expect(sealed).not.toContain(FAKE.WHATSAPP_APP_SECRET);
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(openValue('WHATSAPP_APP_SECRET', sealed, ENV)).toBe(FAKE.WHATSAPP_APP_SECRET);
    // Moved onto another setting, it does not open.
    expect(openValue('WHATSAPP_ACCESS_TOKEN', sealed, ENV)).toBeNull();
    // Another key: does not open.
    expect(openValue('WHATSAPP_APP_SECRET', sealed, { ADMIN_SESSION_SECRET: 'a-different-secret-0123456789' })).toBeNull();
    // A changed byte: does not open.
    const parts = sealed.split('.');
    parts[4] = (parts[4][0] === 'A' ? 'B' : 'A') + parts[4].slice(1);
    expect(openValue('WHATSAPP_APP_SECRET', parts.join('.'), ENV)).toBeNull();
    // Two seals of the same value differ (a fresh IV every time).
    expect(sealValue('WHATSAPP_APP_SECRET', FAKE.WHATSAPP_APP_SECRET, ENV)).not.toBe(sealed);
  });

  it('prefers INTEGRATION_SECRETS_KEY, falls back to ADMIN_SESSION_SECRET, and refuses with neither', () => {
    expect(keySource({ INTEGRATION_SECRETS_KEY: 'k'.repeat(32), ADMIN_SESSION_SECRET: 's'.repeat(32) })).toBe('INTEGRATION_SECRETS_KEY');
    expect(keySource(ENV)).toBe('ADMIN_SESSION_SECRET');
    expect(keySource({})).toBeNull();
    expect(() => sealValue('X', 'y', {})).toThrow(IntegrationError);
  });
});

describe('saving from the portal', () => {
  it('needs role:grant at national level and a named account', async () => {
    await expect(saveWhatsAppSettings(db, ctx(compAdmin), FAKE, ENV)).rejects.toThrow();
    await expect(saveWhatsAppSettings(db, ctx(shared), FAKE, ENV)).rejects.toMatchObject({ code: 'named_account' });
  });

  it('checks every box before writing any, and stores nothing in clear', async () => {
    await expect(saveWhatsAppSettings(db, ctx(), { ...FAKE, WHATSAPP_APP_SECRET: 'not-a-secret' }, ENV)).rejects.toMatchObject({ code: 'bad_value' });
    expect(await db.select().from(s.integrationSettings)).toEqual([]);
    await expect(saveWhatsAppSettings(db, ctx(), {}, ENV)).rejects.toMatchObject({ code: 'nothing' });

    const r = await saveWhatsAppSettings(db, ctx(), FAKE, ENV);
    expect(r.saved).toEqual(expect.arrayContaining(['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_PHONE_NUMBER_ID']));
    const raw = JSON.stringify(await db.select().from(s.integrationSettings));
    for (const v of [FAKE.WHATSAPP_ACCESS_TOKEN, FAKE.WHATSAPP_APP_SECRET, FAKE.WHATSAPP_VERIFY_TOKEN, FAKE.WHATSAPP_PHONE_NUMBER_ID]) expect(raw).not.toContain(v);
    // The audit trail names the settings, never a value.
    const audit = JSON.stringify(await db.select().from(s.auditEvents));
    expect(audit).toContain('WHATSAPP_APP_SECRET');
    expect(audit).not.toContain(FAKE.WHATSAPP_APP_SECRET);
    expect(audit).not.toContain(FAKE.WHATSAPP_ACCESS_TOKEN);
  });

  it('is what WhatsApp reads, over the deployment variables; an empty box keeps a value; removing falls back', async () => {
    const env = { ...ENV, WHATSAPP_APP_SECRET: 'ffffffffffffffffffffffffffffffff', WHATSAPP_SEND_ENABLED: 'true' };
    let merged = await integrationEnv(db, env, { fresh: true });
    expect(merged.WHATSAPP_APP_SECRET).toBe(FAKE.WHATSAPP_APP_SECRET);
    expect(merged.WHATSAPP_DISPLAY_NUMBER).toBe('919000000000');
    const cfg = whatsappConfig(merged)!;
    expect(cfg).toMatchObject({ phoneNumberId: FAKE.WHATSAPP_PHONE_NUMBER_ID, accessToken: FAKE.WHATSAPP_ACCESS_TOKEN, businessAccountId: FAKE.WHATSAPP_BUSINESS_ACCOUNT_ID, displayNumber: '919000000000' });

    await saveWhatsAppSettings(db, ctx(), { WHATSAPP_API_VERSION: 'v23.0' }, env);
    merged = await integrationEnv(db, env, { fresh: true });
    expect(merged.WHATSAPP_ACCESS_TOKEN).toBe(FAKE.WHATSAPP_ACCESS_TOKEN);

    await removeSetting(db, ctx(), 'WHATSAPP_APP_SECRET');
    merged = await integrationEnv(db, env, { fresh: true });
    expect(merged.WHATSAPP_APP_SECRET).toBe('ffffffffffffffffffffffffffffffff');
    await expect(removeSetting(db, ctx(), 'DATABASE_URL')).rejects.toMatchObject({ code: 'unknown_setting' });
    await saveWhatsAppSettings(db, ctx(), { WHATSAPP_APP_SECRET: FAKE.WHATSAPP_APP_SECRET }, env);
  });

  it('a value sealed under a key that has since changed is reported, never used', async () => {
    const other = { ADMIN_SESSION_SECRET: 'rotated-secret-abcdefghijklmnop' };
    const merged = await integrationEnv(db, other, { fresh: true });
    expect(merged.WHATSAPP_APP_SECRET).toBeUndefined();
    const view = await connectionView(db, admin, other);
    expect(view.fields.find((f) => f.key === 'WHATSAPP_APP_SECRET')).toMatchObject({ unreadable: true, source: null });
    forgetCachedSettings();
  });

  it('the page view never carries a secret value', async () => {
    const view = await connectionView(db, admin, ENV);
    const text = JSON.stringify(view);
    expect(text).not.toContain(FAKE.WHATSAPP_ACCESS_TOKEN);
    expect(text).not.toContain(FAKE.WHATSAPP_APP_SECRET);
    expect(view.fields.find((f) => f.key === 'WHATSAPP_ACCESS_TOKEN')).toMatchObject({ secret: true, value: null, source: 'portal', updatedBy: 'federation-admin' });
    // The verify token is shown: it has to be typed into Meta's form.
    expect(view.fields.find((f) => f.key === 'WHATSAPP_VERIFY_TOKEN')?.value).toBe(FAKE.WHATSAPP_VERIFY_TOKEN);
    expect(view.ready).toBe(true);
    await expect(connectionView(db, compAdmin, ENV)).rejects.toThrow();
  });
});

describe('checking with Meta, and live sending', () => {
  it('reads the number and the webhook subscription, and sends no message', async () => {
    const calls: string[] = [];
    const cfg = whatsappConfig(await integrationEnv(db, ENV, { fresh: true }))!;
    const check = await checkConnection(cfg, { META_APP_ID: FAKE.META_APP_ID }, metaStub({ calls }));
    expect(check).toMatchObject({ ok: true, webhooks: 'subscribed', problems: [], phone: { verifiedName: 'MMAKF', codeVerification: 'VERIFIED', quality: 'GREEN' } });
    expect(calls.every((c) => c.startsWith('GET '))).toBe(true);
    expect(calls.some((c) => c.includes('/messages'))).toBe(false);

    const bad = await checkConnection(cfg, {}, metaStub({ tokenOk: false }));
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/expired or was revoked/);
    expect(bad.problems.join(' ')).not.toContain(FAKE.WHATSAPP_ACCESS_TOKEN);

    const unsub = await checkConnection(cfg, { META_APP_ID: FAKE.META_APP_ID }, metaStub({ subscribedAppId: '999' }));
    expect(unsub.webhooks).toBe('not_subscribed');
  });

  it('live sending: off by default, on only with confirmation and a passing check, and the portal "off" wins', async () => {
    const env = { ...ENV, WHATSAPP_SEND_ENABLED: 'true' };
    await expect(setLiveSending(db, ctx(), { on: true }, ENV, metaStub())).rejects.toMatchObject({ code: 'not_confirmed' });
    await expect(setLiveSending(db, ctx(), { on: true, confirmed: true }, ENV, metaStub({ tokenOk: false }))).rejects.toMatchObject({ code: 'check_failed' });
    expect(whatsappConfig(await integrationEnv(db, ENV, { fresh: true }))!.sendEnabled).toBe(false);

    await setLiveSending(db, ctx(), { on: true, confirmed: true }, ENV, metaStub());
    expect(whatsappConfig(await integrationEnv(db, ENV, { fresh: true }))!.sendEnabled).toBe(true);

    await setLiveSending(db, ctx(), { on: false }, ENV);
    expect(whatsappConfig(await integrationEnv(db, env, { fresh: true }))!.sendEnabled).toBe(false);
  });

  it('remembers the last check for the page, and subscribes the account to the app on request', async () => {
    const calls: string[] = [];
    await runConnectionCheck(db, ctx(), ENV, metaStub({ calls }));
    expect((await connectionView(db, admin, ENV)).lastCheck).toMatchObject({ ok: true, webhooks: 'subscribed' });
    await subscribeWebhooks(db, ctx(), ENV, metaStub({ calls }));
    expect(calls).toContain(`POST ${FAKE.WHATSAPP_BUSINESS_ACCOUNT_ID}/subscribed_apps`);
    await expect(subscribeWebhooks(db, ctx(compAdmin), ENV, metaStub())).rejects.toThrow();
  });
});

describe('the webhook reads the portal values', () => {
  it('answers Meta\'s handshake with the saved verify token and checks signatures with the saved app secret', async () => {
    for (const k of Object.keys(FAKE)) delete process.env[k];
    Object.assign(process.env, ENV, { DATABASE_URL: process.env.DATABASE_URL || 'postgres://test-only/never-connected' });
    const { __setTestClient } = await import('../src/db');
    __setTestClient(db);
    forgetCachedSettings();
    const { GET, POST } = await import('../src/pages/api/whatsapp/webhook');
    const ok = await (GET as any)({ url: new URL(`https://www.mmakf.in/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${FAKE.WHATSAPP_VERIFY_TOKEN}&hub.challenge=4711`) });
    expect(await ok.text()).toBe('4711');
    const no = await (GET as any)({ url: new URL('https://www.mmakf.in/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1') });
    expect(no.status).toBe(403);

    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const sign = (secret: string) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
    const post = (sig: string) => (POST as any)({ request: new Request('https://www.mmakf.in/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body }) });
    expect((await post(sign('0'.repeat(32)))).status).toBe(401);
    expect((await post(sign(FAKE.WHATSAPP_APP_SECRET))).status).toBe(200);
  });
});

describe('the door', () => {
  it('the page is on the menu, and a secret box is write-only', () => {
    expect(readFileSync('src/lib/surface.ts', 'utf8')).toContain("href: '/admin/integrations'");
    const page = readFileSync('src/pages/admin/integrations.astro', 'utf8');
    expect(page).toContain('saveWhatsAppSettings(db(), ctx, input)');
    expect(page).toContain('type="password" name={f.key} autocomplete="new-password"');
    // The secret branch renders no value attribute at all.
    const secretInput = page.slice(page.indexOf('type="password"'), page.indexOf('/>', page.indexOf('type="password"')));
    expect(secretInput).not.toContain('value=');
  });
});
