// POST /api/belt-record — send belts and certificates already held, for approval.
//
//   { claimant: { name, dob, email?, phone? }, entries: [...], evidenceUrl?, consent: true }
//
// A member signed in to their own account adds to their own record and the
// claimant fields are ignored. Nothing is written to the register here: the
// office approves each entry (src/db/certificate-claims.ts).

import type { APIRoute } from 'astro';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { submitClaims, isClaimError } from '@/db/certificate-claims';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'belt-record', 10, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  if (!isConfigured()) return json({ error: 'The member register is not available on this deployment.' }, 503);
  let body: any;
  try {
    const raw = await request.text();
    // Photos travel inside the request, shrunk by the browser first: at most
    // five pictures, and the whole request under the platform's 4.5 MB limit.
    if (raw.length > 3_800_000) return json({ error: 'That is too much at once. Send up to five photos at a time.' }, 413);
    body = JSON.parse(raw || '{}');
  } catch { return json({ error: 'Invalid request' }, 400); }
  const photos = Array.isArray(body?.entries) ? body.entries.filter((e: any) => e && e.photo).length : 0;
  if (photos > 5) return json({ error: 'Send up to five photos at a time; send the rest in a second form.' }, 413);
  if (body?.consent !== true) return json({ error: 'Confirm that the details are true.' }, 400);

  const identity = await identify(request.headers.get('cookie')).catch(() => null);
  const userId = identity && !identity.shared ? identity.userId : null;
  try {
    const r = await submitClaims(db(), { userId, claimant: body?.claimant ?? {}, entries: body?.entries ?? [], evidenceUrl: body?.evidenceUrl });
    const n = r.refs.length;
    return json({
      ok: true, refs: r.refs,
      message: `Sent: ${n === 1 ? 'reference' : 'references'} ${r.refs.join(', ')}. The office checks ${n === 1 ? 'it' : 'each one'}; once approved it is on your member record${userId ? '' : ', which is created for you if you do not have one yet'}, and you are told.`,
    }, 200);
  } catch (err: any) {
    if (isClaimError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/belt-record]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be sent. Please try again.' }, 500);
  }
};
