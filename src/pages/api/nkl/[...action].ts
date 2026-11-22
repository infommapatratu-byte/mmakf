// /api/nkl/<action> — the National Karate League API (docs/NKL-IMPLEMENTATION-PLAN.md).
//
// A thin shell over src/db/nkl.ts, withdrawals.ts and weigh-in.ts: it
// identifies the caller, limits the rate, reads the body, and lets each
// module's own permission checks and typed errors decide. Two reads are public
// (the editions and one edition, confirmed facts only); everything else needs a
// signed-in account with the authority the module asks for.
import type { APIRoute } from 'astro';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { ForbiddenError } from '@/lib/rbac';
import { isConfigured, db } from '@/db';
import {
  NklError, seriesEditions, publicEdition, publicEditionByCode, setSeriesSettings, draftPolicy, approvePolicy, acceptPolicy,
  createDelegation, addDelegationMember, removeDelegationMember, submitDelegation, decideDelegation, enterForDelegation,
  delegationDashboard, eventDelegations,
} from '@/db/nkl';
import { WithdrawalError, requestWithdrawal, reviewWithdrawal, decideWithdrawal, closeWithdrawal, eventWithdrawals } from '@/db/withdrawals';
import { WeighInError, registerScale, recordWeighing, correctWeighing, requestException, decideException, closeWeighIn, weighInBoard } from '@/db/weigh-in';
import { CompetitionError } from '@/db/competition';

export const prerender = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

function fail(err: any): Response {
  if (err instanceof ForbiddenError) return json({ error: 'You do not hold the authority for this action in this scope.', code: 'forbidden' }, 403);
  if (err instanceof NklError || err instanceof WithdrawalError || err instanceof WeighInError || err instanceof CompetitionError) {
    const code = err.code;
    const status = /^unknown_/.test(code) ? 404 : /^(already_|duplicate_)/.test(code) ? 409 : 400;
    return json({ error: err.message, code }, status);
  }
  console.error('[nkl] unexpected', err);
  return json({ error: 'The request could not be completed.' }, 500);
}

const int = (v: unknown) => (v == null || v === '' ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);

export const GET: APIRoute = async ({ params, url, request }) => {
  if (!isConfigured()) return json({ error: 'The federation database is not configured.', code: 'database_not_configured' }, 503);
  const action = String(params.action ?? '');
  const rl = await rateLimit(request, 'nkl-read', 120, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  try {
    if (action === 'editions') return json({ editions: (await seriesEditions(db())).map(publicEdition) });
    if (action === 'edition') {
      const found = await publicEditionByCode(db(), String(url.searchParams.get('code') ?? ''));
      if (!found) return json({ error: 'Not found.' }, 404);
      return json({ edition: found.view, categories: found.categories.map((c: any) => ({ code: c.code, label: c.label, discipline: c.discipline })) });
    }
    const identity = await identify(request.headers.get('cookie'));
    if (!identity) return json({ error: 'Sign in.' }, 401);
    const p = identity.principal;
    const eventId = int(url.searchParams.get('eventId'));
    if (action === 'delegations') return json({ delegations: await eventDelegations(db(), p, eventId!) });
    if (action === 'delegation') return json(await delegationDashboard(db(), p, int(url.searchParams.get('id'))!));
    if (action === 'withdrawals') return json({ withdrawals: await eventWithdrawals(db(), p, eventId!) });
    if (action === 'weigh-in') return json(await weighInBoard(db(), p, eventId!, int(url.searchParams.get('categoryId'))));
    return json({ error: 'Unknown endpoint.' }, 404);
  } catch (err) {
    return fail(err);
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  if (!isConfigured()) return json({ error: 'The federation database is not configured.', code: 'database_not_configured' }, 503);
  const action = String(params.action ?? '');
  const rl = await rateLimit(request, 'nkl-write', 60, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in.' }, 401);
  let b: any;
  try {
    const raw = await request.text();
    if (raw.length > 32768) return json({ error: 'Request too large.' }, 413);
    b = JSON.parse(raw || '{}');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('bad');
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const ctx: any = { principal: identity.principal, ip: clientIp(request), reason: typeof b.reason === 'string' ? b.reason.slice(0, 1000) : null };
  const d = db();
  try {
    switch (action) {
      case 'settings': return json({ event: await setSeriesSettings(d, ctx, int(b.eventId)!, b.settings ?? {}) });
      case 'policy-draft': return json({ policy: await draftPolicy(d, ctx, b) }, 201);
      case 'policy-approve': return json({ policy: await approvePolicy(d, ctx, { policyId: int(b.policyId)!, note: String(b.note ?? '') }) });
      case 'policy-accept': return json(await acceptPolicy(d, ctx, {
        eventId: int(b.eventId)!, acceptedName: String(b.acceptedName ?? ''), personId: int(b.personId), delegationId: int(b.delegationId), actingAs: b.actingAs,
      }), 201);
      case 'delegation-create': return json({ delegation: await createDelegation(d, ctx, b) }, 201);
      case 'delegation-add': return json({ member: await addDelegationMember(d, ctx, { delegationId: int(b.delegationId)!, personId: int(b.personId)!, role: b.role }) }, 201);
      case 'delegation-remove': return json({ member: await removeDelegationMember(d, ctx, { memberId: int(b.memberId)!, reason: String(b.reason ?? '') }) });
      case 'delegation-submit': return json({ delegation: await submitDelegation(d, ctx, int(b.delegationId)!) });
      case 'delegation-decide': return json({ delegation: await decideDelegation(d, ctx, { delegationId: int(b.delegationId)!, decision: b.decision, note: b.note }) });
      case 'delegation-enter': return json({ results: await enterForDelegation(d, ctx, { delegationId: int(b.delegationId)!, entries: Array.isArray(b.entries) ? b.entries.slice(0, 200) : [] }) });
      case 'withdrawal-request': return json({ withdrawal: await requestWithdrawal(d, ctx, {
        entryId: int(b.entryId)!, reason: String(b.reason ?? b.why ?? ''), memberPersonId: int(b.memberPersonId), replacementPersonId: int(b.replacementPersonId),
        evidence: Array.isArray(b.evidence) ? b.evidence : [],
      }) }, 201);
      case 'withdrawal-review': return json({ withdrawal: await reviewWithdrawal(d, ctx, int(b.withdrawalId)!) });
      case 'withdrawal-decide': return json({ withdrawal: await decideWithdrawal(d, ctx, {
        withdrawalId: int(b.withdrawalId)!, decision: b.decision, note: b.note, refund: b.refund ?? null,
      }) });
      case 'withdrawal-close': return json({ withdrawal: await closeWithdrawal(d, ctx, { withdrawalId: int(b.withdrawalId)!, note: b.note }) });
      case 'scale-register': return json({ scale: await registerScale(d, ctx, b) }, 201);
      case 'weigh': return json(await recordWeighing(d, ctx, {
        entryId: int(b.entryId)!, kind: b.kind, grams: int(b.grams)!, scaleCode: b.scaleCode ?? null, operatorPersonId: int(b.operatorPersonId)!,
      }), 201);
      case 'weigh-correct': return json(await correctWeighing(d, ctx, { recordId: int(b.recordId)!, grams: int(b.grams)!, reason: String(b.reason ?? b.why ?? '') }), 201);
      case 'weigh-exception': return json({ exception: await requestException(d, ctx, { entryId: int(b.entryId)!, reason: String(b.why ?? b.grounds ?? '') }) }, 201);
      case 'weigh-exception-decide': return json({ exception: await decideException(d, ctx, { exceptionId: int(b.exceptionId)!, decision: b.decision, note: String(b.note ?? '') }) });
      case 'weigh-close': return json({ entry: await closeWeighIn(d, ctx, { entryId: int(b.entryId)!, outcome: b.outcome, reason: String(b.why ?? '') }) });
      default: return json({ error: 'Unknown endpoint.' }, 404);
    }
  } catch (err) {
    return fail(err);
  }
};
