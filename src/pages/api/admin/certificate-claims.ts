// /api/admin/certificate-claims — the office's side of /belt-record.
//
//   POST { action: 'list', status? }                         submissions, newest first
//   POST { action: 'decide', claimId, decision, reason? }    approve (writes the register) or reject (reason told to the holder)
//   POST { action: 'add', claimant, entry }                  the office enters one record and approves it in the same step
//
// Every action needs certificate:issue; approving a grade also needs rank:award.
// A decision is a named person's: a shared sign-in is refused.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import { claimQueue, claimPhoto, decideClaim, submitClaims, isClaimError } from '@/db/certificate-claims';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'certificate-claims', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Records are approved by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The register is not available on this deployment.' }, 503);
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: null, authority: 'user' };
  try {
    if (body?.action === 'list') {
      const status = ['submitted', 'approved', 'rejected'].includes(body.status) ? body.status : 'submitted';
      return json({ ok: true, rows: await claimQueue(db(), identity.principal, status) }, 200);
    }
    if (body?.action === 'photo') {
      const photo = await claimPhoto(db(), identity.principal, Number(body.id));
      if (!photo) return json({ error: 'There is no photo: none was sent, or the record has been decided and the photo deleted.' }, 404);
      return json({ ok: true, ...photo }, 200);
    }
    if (body?.action === 'decide') {
      const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : null;
      if (!decision) return json({ error: 'Choose approve or reject.' }, 400);
      return json({ ok: true, result: await decideClaim(db(), ctx, { claimId: Number(body.claimId), decision, reason: body.reason }) }, 200);
    }
    if (body?.action === 'add') {
      // Checked before anything is written, so a refused approval leaves no stray submission.
      await claimQueue(db(), identity.principal, 'submitted', 1);
      const { ids } = await submitClaims(db(), { userId: identity.userId, office: true, claimant: body.claimant ?? {}, entries: [body.entry ?? {}], evidenceUrl: body.evidenceUrl });
      try {
        const result = await decideClaim(db(), { ...ctx, reason: 'Entered and approved by the office' }, { claimId: ids[0], decision: 'approved', reason: 'Entered by the office' });
        return json({ ok: true, result }, 200);
      } catch (err) {
        // Recorded but not approved (e.g. no authority to award grades): it waits in the queue.
        if (err instanceof ForbiddenError) return json({ ok: true, queued: true, message: 'Saved for approval by someone who may award grades.' }, 200);
        if (isClaimError(err)) return json({ error: `${err.message} It is kept in the list waiting for approval.`, queued: true }, 400);
        throw err;
      }
    }
    return json({ error: 'Unknown action', actions: ['list', 'decide', 'add'] }, 404);
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'Your account may not approve this record (it needs certificate issue, and for a grade, grade award).' }, 403);
    if (isClaimError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/admin/certificate-claims]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'The register did not answer. Nothing was changed.' }, 500);
  }
};
