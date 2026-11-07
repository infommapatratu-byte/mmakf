// /api/admin/whatsapp — the office's one write on the WhatsApp desk.
//
//   POST { action: 'reply', to, text }
//
// Sends a free-form text from the federation's number. WhatsApp accepts this only
// inside the 24-hour window after the member last wrote; outside it Meta refuses
// and the refusal is shown as it came. Needs support:write and a named person
// (never the shared office credential). With WHATSAPP_SEND_ENABLED unset it is a
// dry run, recorded as such, and nothing leaves.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { canAnywhere } from '@/lib/rbac';
import { writeAudit } from '@/db/federation';
import { whatsappConfig, sendText } from '@/lib/whatsapp';
import { whatsappMessages } from '@/db/whatsapp.schema';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-whatsapp', 30, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Messages are sent by a named person. Sign in with your own account.' }, 403);
  if (!canAnywhere(identity.principal, 'support:write')) return json({ error: 'Replying needs support:write.' }, 403);
  if (!isConfigured()) return json({ error: 'The register is not available on this deployment.' }, 503);
  const cfg = whatsappConfig();
  if (!cfg) return json({ error: 'WhatsApp is not connected yet: the number id, access token and app secret are not all set.' }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return json({ error: 'Too large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (body?.action !== 'reply') return json({ error: 'Unknown action', actions: ['reply'] }, 404);

  const to = String(body.to ?? '').replace(/\D/g, '');
  const text = String(body.text ?? '').trim();
  if (to.length < 10 || to.length > 15) return json({ error: 'Give the number with its country code, e.g. 919876543210.' }, 400);
  if (!text) return json({ error: 'Write the message.' }, 400);
  if (text.length > 4000) return json({ error: 'A WhatsApp message holds at most 4,000 characters here.' }, 400);

  const sent = await sendText(cfg, to, text);
  const [row] = await db().insert(whatsappMessages).values({
    direction: 'out',
    waMessageId: sent.id,
    waId: to,
    kind: 'text',
    body: text,
    status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed',
    error: sent.error,
  }).returning({ id: whatsappMessages.id });
  await writeAudit(db(), { principal: identity.principal, ip: clientIp(request), authority: 'user', reason: 'WhatsApp reply from the office' }, {
    entityType: 'whatsapp_message', entityId: row.id, action: 'create',
    newValue: { to, length: text.length, status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed' },
  });

  if (!sent.ok) return json({ error: sent.error ?? 'WhatsApp refused the message.' }, 502);
  return json({ ok: true, dryRun: sent.dryRun, id: row.id }, 200);
};
