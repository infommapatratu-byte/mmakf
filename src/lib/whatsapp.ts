// Meta's WhatsApp Business Cloud API — the official one, and only that.
//
// No WhatsApp Web automation, no unofficial gateway: messages go to
// graph.facebook.com with the business's own access token, and arrive at
// /api/whatsapp/webhook signed with the app secret.
//
// CONFIGURATION (Vercel → project mmakf → Settings → Environment Variables).
// Values are never written in code, never logged and never shown on a page —
// the admin screen reports only whether each one is present.
//
//   WHATSAPP_PHONE_NUMBER_ID   the sending number's id (WhatsApp → API Setup)
//   WHATSAPP_ACCESS_TOKEN      a permanent System User token with
//                              whatsapp_business_messaging
//   WHATSAPP_APP_SECRET        App settings → Basic → App secret; verifies
//                              every webhook delivery
//   WHATSAPP_VERIFY_TOKEN      any long random string, typed into Meta's webhook
//                              settings too; proves the subscription is ours
//   WHATSAPP_SEND_ENABLED      "true" to actually send. ANYTHING ELSE IS A DRY
//                              RUN: replies are composed and recorded, nothing
//                              leaves. Real messages are a decision somebody
//                              takes, not a side effect of deploying.
//   WHATSAPP_API_VERSION       optional, defaults to v23.0

import crypto from 'node:crypto';

export interface WhatsAppConfig {
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  apiVersion: string;
  sendEnabled: boolean;
}

type Env = Record<string, string | undefined>;

/** The configuration, or null while the number is not connected. */
export function whatsappConfig(env: Env = process.env): WhatsAppConfig | null {
  const phoneNumberId = (env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const accessToken = (env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const appSecret = (env.WHATSAPP_APP_SECRET ?? '').trim();
  if (!phoneNumberId || !accessToken || !appSecret) return null;
  return {
    phoneNumberId,
    accessToken,
    appSecret,
    verifyToken: (env.WHATSAPP_VERIFY_TOKEN ?? '').trim(),
    apiVersion: /^v\d+\.\d+$/.test((env.WHATSAPP_API_VERSION ?? '').trim()) ? env.WHATSAPP_API_VERSION!.trim() : 'v23.0',
    sendEnabled: (env.WHATSAPP_SEND_ENABLED ?? '').trim().toLowerCase() === 'true',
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
    sendEnabled: (env.WHATSAPP_SEND_ENABLED ?? '').trim().toLowerCase() === 'true',
  };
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
            : msg.type === 'interactive' ? (msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title)
              : msg.type === 'button' ? msg.button?.text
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
          error: st.errors?.[0] ? String(st.errors[0].title ?? st.errors[0].message ?? st.errors[0].code).slice(0, 300) : null,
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
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { preview_url: false, body: body.slice(0, 4096) },
      }),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, id: null, dryRun: false, error: String(data?.error?.message ?? `WhatsApp answered ${res.status}`).slice(0, 300) };
    }
    return { ok: true, id: data?.messages?.[0]?.id ? String(data.messages[0].id) : null, dryRun: false, error: null };
  } catch (err: any) {
    return { ok: false, id: null, dryRun: false, error: `WhatsApp could not be reached: ${String(err?.message ?? err).slice(0, 200)}` };
  }
}
