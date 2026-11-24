// API connections entered from the admin portal (/admin/integrations): the
// WhatsApp Cloud API first.
//
// Owner, 24 November 2026: "create [a] section of api and all to put from the
// portal". Until now every WhatsApp credential was a Vercel environment
// variable, which only somebody holding the Vercel account could set, and each
// change needed a redeploy. This module lets an administrator who may grant
// roles (role:grant, national) enter them on the site instead.
//
// THE RULES THIS FILE KEEPS
//
// 1. A value is ENCRYPTED before it reaches the database: AES-256-GCM, a fresh
//    IV for every write, the setting's name as additional data (a ciphertext
//    copied onto another setting does not open). The key is derived (HKDF) from
//    INTEGRATION_SECRETS_KEY, or failing that ADMIN_SESSION_SECRET, which live
//    only in the deployment's environment. A copy of the database alone does
//    not reveal a token. If the key changes, stored values stop opening: the
//    page says so, and they are entered again.
// 2. A SECRET IS NEVER READ BACK TO A PAGE. The access token and the app secret
//    are write-only: the page shows whether one is saved, who saved it and
//    when. The webhook verify token is shown, because it has to be typed into
//    Meta's form and it guards nothing but the subscription handshake.
// 3. A value saved here wins over the same Vercel variable; removing it falls
//    back to Vercel. Vercel variables still work on their own (and in tests).
// 4. Live sending is switched on only after a connection check against Meta
//    succeeds at that moment, and only by a named administrator who confirms
//    the number, payment method and templates are ready. Switching it off needs
//    nothing: the portal's "off" wins over a Vercel "true", so it is also the
//    stop button.
// 5. Every change is audited by the setting's NAME. A value never enters the
//    audit trail, a log line, an error message or a page.

import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCan, type Principal } from '@/lib/rbac';
import { whatsappConfig, type WhatsAppConfig } from '@/lib/whatsapp';

type DB = any;
type Env = Record<string, string | undefined>;

export class IntegrationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
  }
}

export interface FieldSpec {
  key: string;
  label: string;
  /** Write-only: never shown again once saved. */
  secret: boolean;
  /** Where to find it in Meta, in the office's words. */
  help: string;
  pattern: RegExp;
  /** What the office is told when a value does not fit. */
  shape: string;
  normalise: (v: string) => string;
  optional?: boolean;
}

const noSpaces = (v: string) => v.replace(/\s+/g, '');
const digits = (v: string) => v.replace(/\D/g, '');

export const WHATSAPP_FIELDS: readonly FieldSpec[] = [
  {
    key: 'WHATSAPP_PHONE_NUMBER_ID', label: 'Phone number ID', secret: false,
    pattern: /^\d{6,25}$/, shape: 'digits only', normalise: noSpaces,
    help: 'Meta App Dashboard → WhatsApp → API Setup → "Phone number ID". It is not the phone number itself.',
  },
  {
    key: 'WHATSAPP_BUSINESS_ACCOUNT_ID', label: 'WhatsApp Business Account ID', secret: false,
    pattern: /^\d{6,25}$/, shape: 'digits only', normalise: noSpaces,
    help: 'WhatsApp → API Setup → "WhatsApp Business Account ID". Needed for templates and webhooks.',
  },
  {
    key: 'WHATSAPP_DISPLAY_NUMBER', label: 'Business number', secret: false,
    pattern: /^\d{11,15}$/, shape: 'the number with its country code, such as 91 and ten digits',
    normalise: (v) => { const d = digits(v); return d.length === 10 ? `91${d}` : d; },
    help: 'The number members see, used for the "Message us on WhatsApp" links. Not a secret.',
  },
  {
    key: 'WHATSAPP_ACCESS_TOKEN', label: 'Access token', secret: true,
    pattern: /^[A-Za-z0-9_|.-]{40,4096}$/, shape: 'a long token without spaces (a System User token starts EAA)', normalise: noSpaces,
    help: 'Business settings → Users → System users → Generate token, with whatsapp_business_messaging and whatsapp_business_management, expiry "Never".',
  },
  {
    key: 'WHATSAPP_APP_SECRET', label: 'App secret', secret: true,
    pattern: /^[a-f0-9]{32}$/, shape: '32 characters, digits and the letters a to f', normalise: (v) => noSpaces(v).toLowerCase(),
    help: 'App settings → Basic → App secret → Show. It proves every webhook delivery came from Meta.',
  },
  {
    key: 'WHATSAPP_VERIFY_TOKEN', label: 'Webhook verify token', secret: false,
    pattern: /^[A-Za-z0-9._~-]{16,128}$/, shape: '16 to 128 letters, digits, dots, dashes or underscores', normalise: noSpaces,
    help: 'Any long random text, typed exactly the same into Meta: WhatsApp → Configuration → Webhook → Verify token. "Make one" writes a random one.',
  },
  {
    key: 'META_APP_ID', label: 'Meta app ID', secret: false, optional: true,
    pattern: /^\d{6,25}$/, shape: 'digits only', normalise: noSpaces,
    help: 'App settings → Basic → App ID. Optional: used to check that webhooks reach this app.',
  },
  {
    key: 'WHATSAPP_API_VERSION', label: 'Graph API version', secret: false, optional: true,
    pattern: /^v\d{1,3}\.\d{1,2}$/, shape: 'like v23.0', normalise: noSpaces,
    help: 'Optional. Leave it empty to use v23.0.',
  },
];

export const SEND_KEY = 'WHATSAPP_SEND_ENABLED';
const LAST_CHECK_KEY = 'WHATSAPP_LAST_CHECK';
const FIELD_KEYS = WHATSAPP_FIELDS.map((f) => f.key);
const ALL_KEYS = [...FIELD_KEYS, SEND_KEY, LAST_CHECK_KEY];

// ─── Sealing ────────────────────────────────────────────────────────────────

/** Which environment variable the sealing key comes from, or null when there is none. */
export function keySource(env: Env = process.env): 'INTEGRATION_SECRETS_KEY' | 'ADMIN_SESSION_SECRET' | null {
  if ((env.INTEGRATION_SECRETS_KEY ?? '').trim().length >= 16) return 'INTEGRATION_SECRETS_KEY';
  if ((env.ADMIN_SESSION_SECRET ?? '').trim().length >= 16) return 'ADMIN_SESSION_SECRET';
  return null;
}

function sealingKey(env: Env): Buffer | null {
  const src = keySource(env);
  if (!src) return null;
  const ikm = Buffer.from(String(env[src]).trim(), 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, Buffer.from('mmakf-integrations'), Buffer.from('integration settings v1'), 32));
}

const keyId = (key: Buffer) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);

/** `v1.<key id>.<iv>.<tag>.<ciphertext>`, bound to the setting's name. */
export function sealValue(name: string, plaintext: string, env: Env = process.env): string {
  const key = sealingKey(env);
  if (!key) throw new IntegrationError('no_key', 'This deployment has no key to encrypt with. Set INTEGRATION_SECRETS_KEY (or ADMIN_SESSION_SECRET) in Vercel first.');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(name, 'utf8'));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return ['v1', keyId(key), iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** The plaintext, or null when it cannot be opened (another key, another name, tampered). */
export function openValue(name: string, stored: string, env: Env = process.env): string | null {
  try {
    const [v, kid, ivB, tagB, ctB] = String(stored ?? '').split('.');
    if (v !== 'v1' || !ivB || !tagB || ctB == null) return null;
    const key = sealingKey(env);
    if (!key || keyId(key) !== kid) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64url'));
    d.setAAD(Buffer.from(name, 'utf8'));
    d.setAuthTag(Buffer.from(tagB, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ctB, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ─── Reading ────────────────────────────────────────────────────────────────

interface Stored { value: string | null; updatedAt: Date | null; updatedByLabel: string | null }

// Base.astro asks on every public page (the "Message us" number), so the rows
// are kept for a short while per server instance. A change made here clears it
// at once in this instance; other instances catch up within the interval.
const CACHE_MS = 30_000;
let cache: { at: number; rows: Map<string, Stored> } | null = null;

export function forgetCachedSettings(): void {
  cache = null;
}

async function storedRows(db: DB, env: Env, fresh = false): Promise<Map<string, Stored>> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const rows = await db.select().from(s.integrationSettings).where(inArray(s.integrationSettings.key, ALL_KEYS));
  const map = new Map<string, Stored>();
  for (const r of rows as any[]) {
    map.set(r.key, { value: openValue(r.key, r.valueEncrypted, env), updatedAt: r.updatedAt ?? null, updatedByLabel: r.updatedByLabel ?? null });
  }
  cache = { at: Date.now(), rows: map };
  return map;
}

/**
 * The environment the WhatsApp code reads: the deployment's variables, with
 * every value saved in the portal on top. Never throws: without the table (a
 * database not yet migrated) or the database, it is the deployment's own.
 *
 * `timeoutMs` is for the page layout, which asks on every public page: a slow
 * or unreachable database must not hold a page that otherwise needs none. A
 * failure is remembered for the cache interval, so an outage costs one wait
 * per instance, not one per page.
 */
export async function integrationEnv(db: DB, env: Env = process.env, opts: { fresh?: boolean; timeoutMs?: number } = {}): Promise<Env> {
  let rows: Map<string, Stored>;
  try {
    const read = storedRows(db, env, opts.fresh);
    rows = opts.timeoutMs
      ? await Promise.race([read, new Promise<never>((_, reject) => { const t: any = setTimeout(() => reject(new Error('timeout')), opts.timeoutMs); t?.unref?.(); })])
      : await read;
  } catch {
    cache = { at: Date.now(), rows: new Map() };
    return env;
  }
  if (!rows.size) return env;
  const out: Env = { ...env };
  for (const [k, r] of rows) {
    if (k !== LAST_CHECK_KEY && r.value != null && r.value !== '') out[k] = r.value;
  }
  return out;
}

/** The WhatsApp configuration in force, or null while the number is not connected. */
export async function loadWhatsAppConfig(db: DB, env: Env = process.env): Promise<WhatsAppConfig | null> {
  return whatsappConfig(await integrationEnv(db, env));
}

// ─── Writing ────────────────────────────────────────────────────────────────

function assertNamedAdmin(ctx: AuditContext): void {
  assertCan(ctx.principal, 'role:grant', {});
  if (!ctx.principal.userId) throw new IntegrationError('named_account', 'Sign in with your own account to change API connections.');
}

async function upsert(db: DB, ctx: AuditContext, key: string, plaintext: string, env: Env): Promise<void> {
  const sealed = sealValue(key, plaintext, env);
  const values = { key, valueEncrypted: sealed, updatedByUserId: ctx.principal.userId ?? null, updatedByLabel: ctx.principal.label ?? null, updatedAt: new Date() };
  await db.insert(s.integrationSettings).values(values).onConflictDoUpdate({
    target: s.integrationSettings.key,
    set: { valueEncrypted: sealed, updatedByUserId: values.updatedByUserId, updatedByLabel: values.updatedByLabel, updatedAt: values.updatedAt },
  });
}

/**
 * Save what the office typed. An empty box leaves the saved value as it is;
 * every value is checked before anything is written, so a mistake in one box
 * saves nothing.
 */
export async function saveWhatsAppSettings(db: DB, ctx: AuditContext, input: Record<string, unknown>, env: Env = process.env): Promise<{ saved: string[] }> {
  assertNamedAdmin(ctx);
  if (!keySource(env)) sealValue('probe', 'probe', env); // throws the no_key explanation
  const toSave: Array<[string, string]> = [];
  for (const f of WHATSAPP_FIELDS) {
    const raw = String(input[f.key] ?? '').trim();
    if (!raw) continue;
    const v = f.normalise(raw);
    if (!f.pattern.test(v)) throw new IntegrationError('bad_value', `${f.label}: that does not look right. Expected ${f.shape}.`);
    toSave.push([f.key, v]);
  }
  if (!toSave.length) throw new IntegrationError('nothing', 'Nothing to save: every box was empty, so the saved values are unchanged.');
  for (const [k, v] of toSave) await upsert(db, ctx, k, v, env);
  forgetCachedSettings();
  const saved = toSave.map(([k]) => k);
  await writeAudit(db, ctx, { entityType: 'integration_setting', entityId: 'whatsapp', action: 'update', newValue: { saved } });
  return { saved };
}

/** Remove one saved value; the Vercel variable of the same name, if any, applies again. */
export async function removeSetting(db: DB, ctx: AuditContext, key: string): Promise<void> {
  assertNamedAdmin(ctx);
  if (!FIELD_KEYS.includes(key)) throw new IntegrationError('unknown_setting', 'That is not a setting this page manages.');
  await db.delete(s.integrationSettings).where(eq(s.integrationSettings.key, key));
  forgetCachedSettings();
  await writeAudit(db, ctx, { entityType: 'integration_setting', entityId: key, action: 'delete', newValue: { removed: key } });
}

// ─── Checking with Meta (read-only calls) ───────────────────────────────────

export interface ConnectionCheck {
  /** The token can read the phone number: the connection works. */
  ok: boolean;
  at: string;
  phone: {
    display: string | null;
    verifiedName: string | null;
    codeVerification: string | null;
    quality: string | null;
    nameStatus: string | null;
    platform: string | null;
  } | null;
  /** Whether the WhatsApp Business Account sends its webhooks to an app (this one, when the app ID is known). */
  webhooks: 'subscribed' | 'not_subscribed' | 'unknown';
  problems: string[];
}

/** Meta's refusal in the office's words. Meta's own text never carries the token. */
function explainGraphError(data: any, status: number): string {
  const e = data?.error ?? {};
  const code = Number(e.code ?? 0);
  if (code === 190) return 'Meta refused the access token: it has expired or was revoked. Generate a new System User token.';
  if (code === 10 || code === 200 || code === 294 || (code >= 200 && code < 300)) return 'The token lacks a permission. It needs whatsapp_business_messaging and whatsapp_business_management, and the WhatsApp account must be assigned to the System User.';
  if (code === 100 && Number(e.error_subcode ?? 0) === 33) return 'Meta does not know that ID, or the token cannot see it. Check the phone number ID and the WhatsApp Business Account ID.';
  if (code === 4 || code === 80007 || status === 429) return 'Meta is limiting requests just now. Try again in a few minutes.';
  return `Meta answered ${status}: ${String(e.message ?? 'no reason given').slice(0, 200)}`;
}

const graph = (cfg: WhatsAppConfig, path: string) => `https://graph.facebook.com/${cfg.apiVersion}/${path}`;

/** Read-only calls to Meta: the phone number, and the webhook subscription. Sends no message. */
export async function checkConnection(cfg: WhatsAppConfig, env: Env, fetchImpl: typeof fetch = fetch): Promise<ConnectionCheck> {
  const out: ConnectionCheck = { ok: false, at: new Date().toISOString(), phone: null, webhooks: 'unknown', problems: [] };
  const headers = { Authorization: `Bearer ${cfg.accessToken}` };
  try {
    const res = await fetchImpl(graph(cfg, `${encodeURIComponent(cfg.phoneNumberId)}?fields=display_phone_number,verified_name,code_verification_status,quality_rating,name_status,platform_type`), { headers });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) out.problems.push(explainGraphError(data, res.status));
    else {
      out.ok = true;
      out.phone = {
        display: data?.display_phone_number ? String(data.display_phone_number) : null,
        verifiedName: data?.verified_name ? String(data.verified_name) : null,
        codeVerification: data?.code_verification_status ? String(data.code_verification_status) : null,
        quality: data?.quality_rating ? String(data.quality_rating) : null,
        nameStatus: data?.name_status ? String(data.name_status) : null,
        platform: data?.platform_type ? String(data.platform_type) : null,
      };
    }
  } catch (err: any) {
    out.problems.push(`Meta could not be reached: ${String(err?.message ?? err).slice(0, 120)}`);
  }
  if (cfg.businessAccountId) {
    try {
      const res = await fetchImpl(graph(cfg, `${encodeURIComponent(cfg.businessAccountId)}/subscribed_apps`), { headers });
      const data: any = await res.json().catch(() => null);
      if (!res.ok) out.problems.push(`Webhook subscription: ${explainGraphError(data, res.status)}`);
      else {
        const apps: any[] = Array.isArray(data?.data) ? data.data : [];
        const appId = (env.META_APP_ID ?? '').trim();
        const mine = appId ? apps.some((a) => String(a?.whatsapp_business_api_data?.id ?? a?.id ?? '') === appId) : apps.length > 0;
        out.webhooks = mine ? 'subscribed' : 'not_subscribed';
        if (!mine) out.problems.push('The WhatsApp Business Account does not send its webhooks to this app yet: use "Connect webhooks".');
      }
    } catch (err: any) {
      out.problems.push(`Meta could not be reached: ${String(err?.message ?? err).slice(0, 120)}`);
    }
  } else {
    out.problems.push('Without the WhatsApp Business Account ID the webhook subscription and templates cannot be checked.');
  }
  return out;
}

async function rememberCheck(db: DB, ctx: AuditContext, check: ConnectionCheck, env: Env): Promise<void> {
  await upsert(db, ctx, LAST_CHECK_KEY, JSON.stringify(check), env);
  forgetCachedSettings();
}

function configOrThrow(env: Env): WhatsAppConfig {
  const cfg = whatsappConfig(env);
  if (!cfg) throw new IntegrationError('not_connected', 'Enter the phone number ID, the access token and the app secret first.');
  return cfg;
}

/** Check the connection now and keep the result for the page. */
export async function runConnectionCheck(db: DB, ctx: AuditContext, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<ConnectionCheck> {
  assertNamedAdmin(ctx);
  const merged = await integrationEnv(db, env, { fresh: true });
  const check = await checkConnection(configOrThrow(merged), merged, fetchImpl);
  await rememberCheck(db, ctx, check, env);
  await writeAudit(db, ctx, { entityType: 'integration_setting', entityId: 'whatsapp', action: 'update', newValue: { checked: true, ok: check.ok, webhooks: check.webhooks } });
  return check;
}

/** Ask Meta to send this WhatsApp Business Account's webhooks to the app (POST subscribed_apps). */
export async function subscribeWebhooks(db: DB, ctx: AuditContext, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<void> {
  assertNamedAdmin(ctx);
  const merged = await integrationEnv(db, env, { fresh: true });
  const cfg = configOrThrow(merged);
  if (!cfg.businessAccountId) throw new IntegrationError('no_waba', 'Enter the WhatsApp Business Account ID first.');
  let res: Response;
  try {
    res = await fetchImpl(graph(cfg, `${encodeURIComponent(cfg.businessAccountId)}/subscribed_apps`), { method: 'POST', headers: { Authorization: `Bearer ${cfg.accessToken}` } });
  } catch (err: any) {
    throw new IntegrationError('unreachable', `Meta could not be reached: ${String(err?.message ?? err).slice(0, 120)}`);
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok || data?.success === false) throw new IntegrationError('meta_refused', explainGraphError(data, res.status));
  await writeAudit(db, ctx, { entityType: 'integration_setting', entityId: 'whatsapp', action: 'update', newValue: { webhooksSubscribed: true } });
}

/**
 * Switch real sending on or off. On needs a named administrator's confirmation
 * that the number, payment method and templates are ready in Meta, and a
 * connection check that succeeds now. Off always works.
 */
export async function setLiveSending(
  db: DB, ctx: AuditContext, input: { on: boolean; confirmed?: boolean }, env: Env = process.env, fetchImpl: typeof fetch = fetch,
): Promise<{ on: boolean; check: ConnectionCheck | null }> {
  assertNamedAdmin(ctx);
  let check: ConnectionCheck | null = null;
  if (input.on) {
    if (!input.confirmed) throw new IntegrationError('not_confirmed', 'Tick the box to confirm the number, the payment method and the templates are ready in Meta.');
    const merged = await integrationEnv(db, env, { fresh: true });
    check = await checkConnection(configOrThrow(merged), merged, fetchImpl);
    await rememberCheck(db, ctx, check, env);
    if (!check.ok) throw new IntegrationError('check_failed', `Live sending stays off. ${check.problems.join(' ')}`);
    if (check.phone?.quality === 'RED') throw new IntegrationError('check_failed', 'Live sending stays off: Meta rates the number\'s quality RED.');
  }
  await upsert(db, ctx, SEND_KEY, input.on ? 'true' : 'false', env);
  forgetCachedSettings();
  await writeAudit(db, ctx, { entityType: 'integration_setting', entityId: SEND_KEY, action: 'update', newValue: { liveSending: input.on } });
  return { on: input.on, check };
}

// ─── The page's view ────────────────────────────────────────────────────────

export interface FieldView {
  key: string;
  label: string;
  secret: boolean;
  optional: boolean;
  help: string;
  shape: string;
  source: 'portal' | 'vercel' | null;
  /** Shown only for values that are not secret. */
  value: string | null;
  /** Saved, but the key has changed since: enter it again. */
  unreadable: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export async function connectionView(db: DB, principal: Principal, env: Env = process.env) {
  assertCan(principal, 'role:grant', {});
  const rows = await storedRows(db, env, true);
  const fields: FieldView[] = WHATSAPP_FIELDS.map((f) => {
    const r = rows.get(f.key);
    const inPortal = !!r && r.value != null;
    const inVercel = !!(env[f.key] ?? '').trim();
    return {
      key: f.key, label: f.label, secret: f.secret, optional: !!f.optional, help: f.help, shape: f.shape,
      source: inPortal ? 'portal' : inVercel ? 'vercel' : null,
      value: f.secret ? null : inPortal ? r!.value : inVercel ? String(env[f.key]).trim() : null,
      unreadable: !!r && r.value == null,
      updatedAt: r?.updatedAt ?? null,
      updatedBy: r?.updatedByLabel ?? null,
    };
  });
  const merged = await integrationEnv(db, env);
  const send = rows.get(SEND_KEY);
  let lastCheck: ConnectionCheck | null = null;
  try { lastCheck = rows.get(LAST_CHECK_KEY)?.value ? JSON.parse(rows.get(LAST_CHECK_KEY)!.value!) : null; } catch { lastCheck = null; }
  const cfg = whatsappConfig(merged);
  return {
    fields,
    ready: !!cfg,
    missing: fields.filter((f) => !f.optional && !f.source).map((f) => f.label),
    liveSending: {
      on: !!cfg?.sendEnabled,
      source: send && send.value != null ? 'portal' as const : (env[SEND_KEY] ?? '').trim() ? 'vercel' as const : null,
      updatedAt: send?.updatedAt ?? null,
      updatedBy: send?.updatedByLabel ?? null,
    },
    lastCheck,
    keySource: keySource(env),
  };
}
