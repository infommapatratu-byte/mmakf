// Meta's WhatsApp Business Cloud API — the official one, and only that.
//
// No WhatsApp Web automation, no unofficial gateway, no "group" automation:
// messages go to graph.facebook.com with the business's own access token, one
// recipient at a time, and arrive at /api/whatsapp/webhook signed with the app
// secret. The Cloud API cannot post into ordinary WhatsApp groups, so a
// "group" here is always a database segment messaged individually.
//
// CONFIGURATION (Vercel → project mmakf → Settings → Environment Variables).
// Values are never written in code, never logged and never shown on a page —
// the admin screen reports only whether each one is present.
//
//   WHATSAPP_PHONE_NUMBER_ID      the sending number's id (WhatsApp → API Setup)
//   WHATSAPP_ACCESS_TOKEN         a permanent System User token with
//                                 whatsapp_business_messaging (+ _management
//                                 for templates)
//   WHATSAPP_APP_SECRET           App settings → Basic → App secret; verifies
//                                 every webhook delivery
//   WHATSAPP_VERIFY_TOKEN         any long random string, also typed into Meta's
//                                 webhook settings
//   WHATSAPP_BUSINESS_ACCOUNT_ID  the WABA id — needed to submit and sync templates
//   WHATSAPP_DISPLAY_NUMBER       the public number, digits with country code,
//                                 for "message us" links (not a secret)
//   WHATSAPP_SEND_ENABLED         "true" to actually send. ANYTHING ELSE IS A DRY
//                                 RUN: messages are composed and recorded,
//                                 nothing leaves. Real messages are a decision
//                                 somebody takes, not a side effect of deploying.
//   WHATSAPP_API_VERSION          optional, defaults to v23.0

import crypto from 'node:crypto';

export interface WhatsAppConfig {
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  apiVersion: string;
  sendEnabled: boolean;
  businessAccountId: string | null;
  displayNumber: string | null;
}

type Env = Record<string, string | undefined>;

/** The configuration, or null while the number is not connected. */
export function whatsappConfig(env: Env = process.env): WhatsAppConfig | null {
  const phoneNumberId = (env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const accessToken = (env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const appSecret = (env.WHATSAPP_APP_SECRET ?? '').trim();
  if (!phoneNumberId || !accessToken || !appSecret) return null;
  const display = (env.WHATSAPP_DISPLAY_NUMBER ?? '').replace(/\D/g, '');
  return {
    phoneNumberId,
    accessToken,
    appSecret,
    verifyToken: (env.WHATSAPP_VERIFY_TOKEN ?? '').trim(),
    apiVersion: /^v\d+\.\d+$/.test((env.WHATSAPP_API_VERSION ?? '').trim()) ? env.WHATSAPP_API_VERSION!.trim() : 'v23.0',
    sendEnabled: (env.WHATSAPP_SEND_ENABLED ?? '').trim().toLowerCase() === 'true',
    businessAccountId: (env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim() || null,
    displayNumber: display.length >= 10 ? display : null,
  };
}

/** Which settings are present — booleans only, safe to show on an admin page. */
export function whatsappStatus(env: Env = process.env) {
  const has = (k: string) => !!(env[k] ?? '').trim();
  return {
    phoneNumberId: has('WHATSAPP_PHONE_NUMBER_ID'),
    accessToken: has('WHATSAPP_ACCESS_TOKEN'),
    appSecret: has('WHATSAPP_APP_SECRET'),
    verifyToken: has('WHATSAPP_VERIFY_TOKEN'),
    businessAccountId: has('WHATSAPP_BUSINESS_ACCOUNT_ID'),
    displayNumber: has('WHATSAPP_DISPLAY_NUMBER'),
    sendEnabled: (env.WHATSAPP_SEND_ENABLED ?? '').trim().toLowerCase() === 'true',
  };
}

/** The public "message us" number, if configured (not a secret). */
export function displayNumber(env: Env = process.env): string | null {
  const d = (env.WHATSAPP_DISPLAY_NUMBER ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d : null;
}

/**
 * A number as WhatsApp addresses it: digits with the country code. An Indian
 * ten-digit mobile gains 91; a leading 0 is dropped. Anything shorter than ten
 * digits is not a mobile number and gives null.
 */
export function toWaId(phone: string | null | undefined): string | null {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

/**
 * Meta signs every webhook delivery: X-Hub-Signature-256: sha256=<hex HMAC of
 * the raw body with the app secret>. Checked over the RAW BYTES, before the
 * body is parsed or trusted, in constant time.
 */
export function verifySignature(rawBody: Uint8Array | string, header: string | null | undefined, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(m[1], 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** The webhook subscription handshake: echo the challenge only for our own token. */
export function verifySubscription(params: URLSearchParams, verifyToken: string): string | null {
  if (!verifyToken) return null;
  if (params.get('hub.mode') !== 'subscribe') return null;
  const given = params.get('hub.verify_token') ?? '';
  const a = Buffer.from(given);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return params.get('hub.challenge');
}

export interface InboundMessage {
  id: string;
  from: string;
  type: string;
  text: string | null;
  profileName: string | null;
}

export interface StatusUpdate {
  id: string;
  status: string;
  recipient: string;
  error: string | null;
}

/** The messages and delivery statuses in one webhook delivery. */
export function parseWebhook(payload: any): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== 'messages') continue;
      const value = change.value ?? {};
      const names = new Map<string, string>();
      for (const c of Array.isArray(value.contacts) ? value.contacts : []) {
        if (c?.wa_id && c?.profile?.name) names.set(String(c.wa_id), String(c.profile.name));
      }
      for (const msg of Array.isArray(value.messages) ? value.messages : []) {
        if (!msg?.id || !msg?.from) continue;
        const text =
          msg.type === 'text' ? msg.text?.body
            : msg.type === 'interactive' ? (msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title)
              : msg.type === 'button' ? (msg.button?.payload ?? msg.button?.text)
                : null;
        messages.push({
          id: String(msg.id),
          from: String(msg.from).replace(/\D/g, ''),
          type: String(msg.type ?? 'unknown'),
          text: typeof text === 'string' ? text.slice(0, 4096) : null,
          profileName: names.get(String(msg.from)) ?? null,
        });
      }
      for (const st of Array.isArray(value.statuses) ? value.statuses : []) {
        if (!st?.id || !st?.status) continue;
        statuses.push({
          id: String(st.id),
          status: String(st.status),
          recipient: String(st.recipient_id ?? '').replace(/\D/g, ''),
          error: st.errors?.[0] ? `${st.errors[0].code ?? ''} ${st.errors[0].title ?? st.errors[0].message ?? ''}`.trim().slice(0, 300) : null,
        });
      }
    }
  }
  return { messages, statuses };
}

export interface SendResult {
  ok: boolean;
  id: string | null;
  dryRun: boolean;
  error: string | null;
  /** A failure worth retrying (rate limit, Meta or network fault) — never a refusal. */
  transient?: boolean;
  /** Meta's error code, when it gave one. */
  code?: number | null;
}

/**
 * Meta error codes that a retry can fix. Everything else is a refusal to
 * record: an unapproved template, a number not on WhatsApp, a closed window.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
const TRANSIENT_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

async function post(cfg: WhatsAppConfig, payload: unknown, fetchImpl: typeof fetch): Promise<SendResult> {
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const code = Number(data?.error?.code ?? 0) || null;
      return {
        ok: false, id: null, dryRun: false, code,
        transient: res.status === 429 || res.status >= 500 || (code != null && TRANSIENT_CODES.has(code)),
        error: String(data?.error?.message ?? `WhatsApp answered ${res.status}`).slice(0, 300),
      };
    }
    return { ok: true, id: data?.messages?.[0]?.id ? String(data.messages[0].id) : null, dryRun: false, error: null, code: null };
  } catch (err: any) {
    return { ok: false, id: null, dryRun: false, transient: true, code: null, error: `WhatsApp could not be reached: ${String(err?.message ?? err).slice(0, 200)}` };
  }
}

/**
 * Send a plain text message. Free-form text is only accepted by WhatsApp inside
 * the 24-hour window after the member last wrote — which a reply always is.
 * With WHATSAPP_SEND_ENABLED unset this sends NOTHING and says so.
 */
export async function sendText(
  cfg: WhatsAppConfig,
  to: string,
  body: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const recipient = String(to).replace(/\D/g, '');
  if (!recipient) return { ok: false, id: null, dryRun: false, error: 'No recipient number.' };
  if (!cfg.sendEnabled) return { ok: true, id: null, dryRun: true, error: null };
  return post(cfg, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'text',
    text: { preview_url: false, body: body.slice(0, 4096) },
  }, fetchImpl);
}

/**
 * Send an APPROVED template — the only kind of message WhatsApp accepts outside
 * the 24-hour window, and so the only kind an announcement, a reminder or an
 * automated notice can be. Variables fill {{1}}, {{2}} … in the body.
 */
export async function sendTemplate(
  cfg: WhatsAppConfig,
  to: string,
  template: { name: string; language: string; variables: string[] },
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const recipient = String(to).replace(/\D/g, '');
  if (!recipient) return { ok: false, id: null, dryRun: false, error: 'No recipient number.' };
  if (!cfg.sendEnabled) return { ok: true, id: null, dryRun: true, error: null };
  return post(cfg, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      components: template.variables.length
        ? [{ type: 'body', parameters: template.variables.map((v) => ({ type: 'text', text: String(v).slice(0, 1024) || '-' })) }]
        : [],
    },
  }, fetchImpl);
}

/**
 * A one-time code, through an AUTHENTICATION template (Meta's own format: the
 * code fills the body and the "Copy code" button). Used for password resets
 * (src/db/account-recovery.ts). Dry-run until sending is switched on.
 */
export async function sendAuthCode(
  cfg: WhatsAppConfig,
  to: string,
  template: { name: string; language: string; code: string },
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const recipient = String(to).replace(/\D/g, '');
  const code = String(template.code).replace(/\D/g, '').slice(0, 15);
  if (!recipient || !code) return { ok: false, id: null, dryRun: false, error: 'No recipient number or code.' };
  if (!cfg.sendEnabled) return { ok: true, id: null, dryRun: true, error: null };
  return post(cfg, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ],
    },
  }, fetchImpl);
}

/** Fill {{1}} … {{n}} for a preview, exactly as WhatsApp will. */
export function renderTemplate(body: string, variables: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => variables[Number(n) - 1] ?? `{{${n}}}`);
}

/** The number of {{n}} placeholders a template body expects. */
export function placeholderCount(body: string): number {
  let max = 0;
  for (const m of body.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejectedReason: string | null;
}

/** Every template on the WhatsApp Business Account, with Meta's decision on each. */
export async function listMetaTemplates(cfg: WhatsAppConfig, fetchImpl: typeof fetch = fetch): Promise<MetaTemplate[]> {
  if (!cfg.businessAccountId) throw new Error('WHATSAPP_BUSINESS_ACCOUNT_ID is not set, so templates cannot be read.');
  const out: MetaTemplate[] = [];
  let url: string | null = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.businessAccountId)}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=100`;
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await fetchImpl(url, { headers: { Authorization: `Bearer ${cfg.accessToken}` } });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(String(data?.error?.message ?? `Meta answered ${res.status}`).slice(0, 300));
    for (const t of Array.isArray(data?.data) ? data.data : []) {
      out.push({
        id: String(t.id), name: String(t.name), language: String(t.language), status: String(t.status),
        category: String(t.category ?? ''), rejectedReason: t.rejected_reason && t.rejected_reason !== 'NONE' ? String(t.rejected_reason) : null,
      });
    }
    url = data?.paging?.next ?? null;
  }
  return out;
}

/** Submit a template to Meta for review. Approval happens at Meta, not here. */
export async function submitMetaTemplate(
  cfg: WhatsAppConfig,
  t: { name: string; language: string; category: string; body: string; examples: string[] },
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; status: string }> {
  if (!cfg.businessAccountId) throw new Error('WHATSAPP_BUSINESS_ACCOUNT_ID is not set, so templates cannot be submitted.');
  const component: any = { type: 'BODY', text: t.body };
  if (t.examples.length) component.example = { body_text: [t.examples] };
  // An AUTHENTICATION template has no text of ours: Meta writes the wording
  // ("<code> is your verification code.") and we choose only the security
  // line, the expiry and the copy-code button.
  const components = t.category === 'AUTHENTICATION'
    ? [
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 15 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
    ]
    : [component];
  const res = await fetchImpl(`https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.businessAccountId)}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: t.name, language: t.language, category: t.category, components }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(String(data?.error?.error_user_msg ?? data?.error?.message ?? `Meta answered ${res.status}`).slice(0, 300));
  return { id: String(data?.id ?? ''), status: String(data?.status ?? 'PENDING') };
}
