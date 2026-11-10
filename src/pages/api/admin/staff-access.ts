// /api/admin/staff-access — staff access by function and grade.
//
//   POST { action: 'grade', email, functionKey, grade, scopeType, scopeId?, title?, expiresOn? }
//   POST { action: 'remove', bindingId, reason }
//
// Needs role:grant, and no one confers more than they hold (canGrantRole).
// The rules are src/db/staff-access.ts and src/lib/staff-ladder.ts.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import { gradeStaff, removeStaffAccess, isStaffAccessError } from '@/db/staff-access';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'staff-access', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Access is given by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The register is not available on this deployment.' }, 503);
  let b: any;
  try { b = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), reason: 'Staff access', authority: 'user' };
  try {
    if (b?.action === 'grade') {
      const r = await gradeStaff(db(), ctx, {
        email: b.email, functionKey: b.functionKey, grade: Number(b.grade), scopeType: b.scopeType,
        scopeId: b.scopeId ? Number(b.scopeId) : null, title: b.title, expiresOn: b.expiresOn || null,
      });
      return json({ ok: true, ...r, message: `${r.email}: ${r.function}, ${r.gradeLabel}${r.replaced ? ' (the previous access for this work is withdrawn)' : ''}. It applies from their next page.` }, 200);
    }
    if (b?.action === 'remove') {
      await removeStaffAccess(db(), ctx, Number(b.bindingId), String(b.reason ?? ''));
      return json({ ok: true, message: 'Access withdrawn.' }, 200);
    }
    return json({ error: 'Unknown action', actions: ['grade', 'remove'] }, 404);
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'You cannot give this access: it is more than your own account holds, or the role needs a super administrator.' }, 403);
    if (isStaffAccessError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/admin/staff-access]', String(err?.message ?? err).slice(0, 300));
    return json({ error: 'That could not be saved. Nothing was changed.' }, 500);
  }
};
