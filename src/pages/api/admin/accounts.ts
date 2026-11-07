// /api/admin/accounts — the office's account actions.
//
//   create      { email, typeKey, scopeType?, scopeId?, memberId? }  → one-time password, shown once
//   add-role    { userId, typeKey, scopeType?, scopeId? }
//   remove-role { bindingId, reason }
//   reset       { userId }                                           → one-time password, shown once
//   status      { userId, status: 'active' | 'disabled', reason }
//
// Every action needs user:write and a named account; roles go through
// canGrantRole() inside src/db/accounts.ts. Responses are never cached.

import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { ForbiddenError } from '@/lib/rbac';
import type { AuditContext } from '@/db/federation';
import { createAccount, addRole, removeRole, resetPassword, setStatus, isAccountError } from '@/db/accounts';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-accounts', 40, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'Accounts are managed by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'Not available on this deployment.' }, 503);
  let body: any;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return json({ error: 'Invalid request' }, 400); }
  const ctx: AuditContext = { principal: identity.principal, ip: clientIp(request), authority: 'user', reason: String(body?.reason ?? '').slice(0, 500) || null };
  try {
    switch (String(body?.action ?? '')) {
      case 'create': return json({ ok: true, ...(await createAccount(db(), ctx, body)) }, 200);
      case 'add-role': return json({ ok: true, ...(await addRole(db(), ctx, { ...body, userId: Number(body.userId) })) }, 200);
      case 'remove-role': await removeRole(db(), ctx, Number(body.bindingId), String(body.reason ?? '')); return json({ ok: true }, 200);
      case 'reset': return json({ ok: true, ...(await resetPassword(db(), ctx, Number(body.userId))) }, 200);
      case 'status': await setStatus(db(), ctx, Number(body.userId), body.status === 'disabled' ? 'disabled' : 'active', String(body.reason ?? '')); return json({ ok: true }, 200);
      default: return json({ error: 'Unknown action' }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: 'Managing accounts needs user:write.' }, 403);
    if (isAccountError(err)) return json({ error: err.message, code: err.code }, 409);
    if (/already exists/i.test(String(err?.message))) return json({ error: 'An account with that email already exists.' }, 409);
    if (/password/i.test(String(err?.message)) && String(err?.message).length < 200) return json({ error: err.message }, 400);
    console.error('[api/admin/accounts]', String(err?.message ?? err).slice(0, 200));
    return json({ error: 'That could not be done.' }, 500);
  }
};
