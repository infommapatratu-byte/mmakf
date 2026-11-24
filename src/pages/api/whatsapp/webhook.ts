// /api/whatsapp/webhook — Meta's WhatsApp Cloud API webhook.
//
//   GET   the subscription handshake. Meta sends hub.mode=subscribe,
//         hub.verify_token and hub.challenge; the challenge is echoed only when
//         the token is OUR verify token (saved at Admin → API connections, or
//         WHATSAPP_VERIFY_TOKEN in Vercel).
//   POST  message and delivery-status events. AUTHENTICATED BY SIGNATURE, not by
//         origin: X-Hub-Signature-256 must be the HMAC of the raw body under
//         the app secret (the portal's, or WHATSAPP_APP_SECRET), checked before
//         the body is parsed. That is why the
//         path is listed in src/middleware.ts SIGNATURE_AUTHENTICATED.
//
// Answers 200 once an event is durably handled; Meta re-delivers anything it
// does not see acknowledged, and the message id makes a re-delivery a no-op.

import type { APIRoute } from 'astro';
import { db, isConfigured } from '@/db';
import { whatsappConfig, verifySignature, verifySubscription } from '@/lib/whatsapp';
import { handleWebhook } from '@/db/whatsapp';
import { integrationEnv } from '@/db/integration-settings';

// The deployment's variables with the values saved in the portal on top
// (src/db/integration-settings.ts). Without a database, the deployment's own.
// The handshake reads fresh: it happens once, while the office is setting the
// webhook up in Meta, often seconds after saving the token, and a server
// instance that cached the settings before the save would refuse it.
const currentEnv = async (fresh = false) => (isConfigured() ? integrationEnv(db(), process.env, { fresh }) : process.env);

export const prerender = false;

const MAX_BODY_BYTES = 1_000_000;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET: APIRoute = async ({ url }) => {
  const verifyToken = ((await currentEnv(true)).WHATSAPP_VERIFY_TOKEN ?? '').trim();
  const challenge = verifySubscription(url.searchParams, verifyToken);
  if (challenge == null) return new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request }) => {
  const cfg = whatsappConfig(await currentEnv());
  if (!cfg) return json(503, { error: 'WhatsApp is not connected on this deployment.' });

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return json(413, { error: 'Too large' });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BODY_BYTES) return json(413, { error: 'Too large' });

  // Before anything is parsed or believed.
  if (!verifySignature(raw, request.headers.get('x-hub-signature-256'), cfg.appSecret)) {
    console.warn('[whatsapp] webhook refused: bad signature');
    return json(401, { error: 'Bad signature' });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch {
    return json(400, { error: 'Not JSON' });
  }

  // Without the register there is nowhere to keep the message: 503 makes Meta
  // try again later rather than the message being answered and forgotten.
  if (!isConfigured()) return json(503, { error: 'Not available' });

  try {
    const report = await handleWebhook(db(), cfg, payload);
    return json(200, { ok: true, ...report });
  } catch (err: any) {
    console.error('[whatsapp] webhook processing failed', String(err?.message ?? err).slice(0, 300));
    return json(500, { error: 'Not processed' });
  }
};
