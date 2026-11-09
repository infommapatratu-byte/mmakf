// POST /api/my/family — a parent adds or links a child from their own account.
//
//   { action: 'add_child', fullName, dob, phone?, city?, relation, consent }
//        → the child's student record, a guardian claim for the office, consent
//   { action: 'link_child', memberId, dob, relation }
//        → a claim on an existing record, shown once the office verifies it
//
// The rules are src/db/family.ts; this only identifies the account.

import type { APIRoute } from 'astro';
import { identify } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { addChild, linkChild, isFamilyError } from '@/db/family';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'my-family', 10, 3600);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity || identity.userId == null) return json({ error: 'Sign in with your own account first.' }, 401);
  if (identity.shared) return json({ error: 'A shared sign-in cannot add a child. Use your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The member register is not available on this deployment.' }, 503);
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  try {
    if (body?.action === 'add_child') {
      const r = await addChild(db(), { userId: identity.userId, fullName: body.fullName, dob: body.dob, phone: body.phone, city: body.city, relation: body.relation, consent: body.consent });
      return json({ ok: true, ...r, message: 'Your child is added. You can enrol and pay for them now; the office confirms you as their guardian.' }, 200);
    }
    if (body?.action === 'link_child') {
      const r = await linkChild(db(), { userId: identity.userId, memberId: body.memberId, dob: body.dob, relation: body.relation });
      return json({ ok: true, ...r, message: 'Your request is with the office. Once it confirms you as their guardian, your child appears here.' }, 200);
    }
    return json({ error: 'Unknown action', actions: ['add_child', 'link_child'] }, 404);
  } catch (err: any) {
    if (isFamilyError(err)) return json({ error: err.message, code: err.code, field: err.field }, err.code === 'no_match' ? 404 : 400);
    console.error('[api/my/family]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be saved. Please try again.' }, 500);
  }
};
