// /api/my/whatsapp — a member's own WhatsApp settings.
//
//   POST { action: 'link-code' }        a one-time code to send as "LINK 123456"
//   POST { action: 'unlink' }           unlink every number from this account
//   POST { action: 'opt', optIn: bool } updates on / off for this account's numbers
//
// Takes no number and no person id: everything acts on the signed-in account's
// own links, so it cannot be pointed at anybody else.

import type { APIRoute } from 'astro';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { createLinkCode, linkedNumbers, unlinkAll, optIn, optOut, LINK_CODE_MINUTES } from '@/db/whatsapp-contacts';
import { displayNumber } from '@/lib/whatsapp';
import { integrationEnv } from '@/db/integration-settings';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'my-whatsapp', 20, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity || identity.userId == null || identity.shared) return json({ error: 'Sign in with your own account first.' }, 401);
  if (!isConfigured()) return json({ error: 'Not available on this deployment.' }, 503);

  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }

  try {
    switch (String(body?.action ?? '')) {
      case 'link-code': {
        const { code, expiresAt } = await createLinkCode(db(), identity.userId);
        const number = displayNumber(await integrationEnv(db()));
        return json({
          ok: true, code, expiresAt, minutes: LINK_CODE_MINUTES,
          number,
          waLink: number ? `https://wa.me/${number}?text=${encodeURIComponent(`LINK ${code}`)}` : null,
        }, 200);
      }
      case 'unlink':
        await unlinkAll(db(), identity.userId);
        return json({ ok: true }, 200);
      case 'opt': {
        const numbers = await linkedNumbers(db(), identity.userId);
        if (!numbers.length) return json({ error: 'Link a WhatsApp number first.' }, 409);
        for (const n of numbers) {
          if (body.optIn === true) await optIn(db(), n.waId, 'member_settings');
          else await optOut(db(), n.waId);
        }
        return json({ ok: true, numbers: numbers.length }, 200);
      }
      default:
        return json({ error: 'Unknown action' }, 404);
    }
  } catch (err: any) {
    if (err?.code === 'too_many_codes') return json({ error: err.message }, 429);
    console.error('[api/my/whatsapp]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be done just now.' }, 500);
  }
};
