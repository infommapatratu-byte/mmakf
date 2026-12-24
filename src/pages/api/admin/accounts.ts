// /api/admin/accounts — the office's account actions.
//
//   create      { email, typeKey, scopeType?, scopeId?, memberId?, fullName?, phone?, dob?, sendEmail? }
//                                                                    → one-time password, shown once,
//                                                                      emailed now when asked, plus WhatsApp and email links
//   create-many { people: [{ fullName, email, phone }], typeKey, scopeType?, scopeId?, sendEmail? } → one result each
//   add-role    { userId, typeKey, scopeType?, scopeId? }
//   remove-role { bindingId, reason }
//   reset       { userId, sendEmail? }                               → one-time password, shown once, and the same links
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
import { createAccount, addRole, removeRole, resetPassword, setStatus, isAccountError, credentialMessage, linkAccountToMember } from '@/db/accounts';
import { CANDIDATE_KINDS, createAccountsFor, type CandidateKind } from '@/db/account-candidates';
import { sendEmailNow } from '@/lib/notifications';
import { toWaId } from '@/lib/whatsapp';
import { isKinAccount } from '@/lib/kin-staff-email';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

/**
 * The ways to get someone their sign-in details. Emailed now when asked and the
 * mailbox is connected (never queued: the password must not sit in a table),
 * and always a WhatsApp link and an email link for the office to send from
 * its own phone or mailbox. Returned to the office once, like the password.
 */
async function deliver(
  r: { email?: string | null; signInId?: string | null; oneTimePassword: string; fullName?: string | null; phone?: string | null; federationId?: string | null; role?: string | null },
  sendEmail: boolean,
) {
  const msg = credentialMessage({ fullName: r.fullName, email: r.email, signInId: r.signInId, password: r.oneTimePassword, federationId: r.federationId, role: r.role });
  // An account message (communication policy): may use the quota's reserve, and
  // is counted in the day's email; the text is not kept. Only to their own
  // email: the sign-in ID is not a mailbox.
  const emailed = sendEmail && r.email
    ? await sendEmailNow(r.email, msg.subject, msg.text, { db: db(), priority: 'high', label: 'Sign-in details for a new account', brand: isKinAccount(r.role, r.email) ? 'kin' : 'mmakf' })
    : { sent: false, reason: sendEmail && !r.email ? 'No email of their own on record: send it on WhatsApp.' : null };
  const wa = toWaId(r.phone ?? null);
  return {
    emailed: emailed.sent,
    emailReason: emailed.reason,
    whatsappHref: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(msg.text)}` : null,
    mailtoHref: r.email ? `mailto:${r.email}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.text)}` : null,
  };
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
      case 'create': {
        const r = await createAccount(db(), ctx, body);
        return json({ ok: true, ...r, ...(await deliver(r, body.sendEmail !== false)) }, 200);
      }
      case 'create-many': {
        const people = (Array.isArray(body.people) ? body.people : []).slice(0, 50);
        if (!people.length) return json({ error: 'Add at least one person, one per line: full name, email, mobile.' }, 400);
        const results: any[] = [];
        for (const p of people) {
          try {
            const r = await createAccount(db(), ctx, {
              typeKey: body.typeKey, scopeType: body.scopeType, scopeId: body.scopeId,
              email: String(p?.email ?? ''), fullName: String(p?.fullName ?? ''), phone: String(p?.phone ?? ''), memberId: null,
            });
            results.push({ ok: true, ...r, ...(await deliver(r, body.sendEmail !== false)) });
          } catch (err: any) {
            if (err instanceof ForbiddenError) throw err;
            results.push({ ok: false, email: String(p?.email ?? ''), fullName: String(p?.fullName ?? ''), error: isAccountError(err) ? err.message : 'This one could not be created.' });
          }
        }
        return json({ ok: true, results }, 200);
      }
      case 'create-for': {
        // People without an account, ticked on the page: the keys only. Who
        // they are is looked up again on the server (src/db/account-candidates.ts).
        const kind = String(body.kind ?? '');
        if (!CANDIDATE_KINDS.some((k) => k.key === kind)) return json({ error: 'Choose whose accounts to make.' }, 400);
        const keys = (Array.isArray(body.keys) ? body.keys : []).map(String).slice(0, 50);
        if (!keys.length) return json({ error: 'Tick at least one person.' }, 400);
        const made = await createAccountsFor(db(), ctx, kind as CandidateKind, keys);
        const results: any[] = [];
        for (const r of made) results.push(r.ok ? { ...r, ...(await deliver(r, body.sendEmail !== false)) } : r);
        return json({ ok: true, results }, 200);
      }
      case 'add-role': return json({ ok: true, ...(await addRole(db(), ctx, { ...body, userId: Number(body.userId) })) }, 200);
      case 'remove-role': await removeRole(db(), ctx, Number(body.bindingId), String(body.reason ?? '')); return json({ ok: true }, 200);
      case 'reset': {
        const r = await resetPassword(db(), ctx, Number(body.userId));
        return json({ ok: true, ...r, ...(await deliver(r, body.sendEmail === true)) }, 200);
      }
      case 'link-member': {
        const r = await linkAccountToMember(db(), ctx, { userId: Number(body.userId), memberId: String(body.memberId ?? ''), move: body.move === true || body.move === 'yes', reason: String(body.reason ?? '') });
        return json({ ok: true, linked: { fullName: r.linked.fullName, federationId: r.linked.federationId }, movedFrom: r.movedFrom }, 200);
      }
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
