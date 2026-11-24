// /api/admin/whatsapp — every office action on the WhatsApp system.
//
//   Inbox (support:read to read, support:write to act)
//     reply { to, text }                       free-form, inside the 24-hour window only
//     note { waId, body }                      internal; never sent
//     conversation { waId, status?, priority?, tags?, assign?: 'me' | 'none' | userId }
//     mark-read { waId }
//     consent { waId, optIn, evidence }        an opt-in the office holds evidence for
//   Announcements (notification:send, within the sender's scope)
//     campaign-preview { segment, templateName?, language?, variables? }
//     campaign-draft { title, templateName, language, variables, segment }
//     campaign-request-approval { id, reason }
//     campaign-send { id, confirmedCount, scheduleAt? }
//     campaign-cancel { id, reason }
//     campaign-retry { id }
//   Library and automations (notification:send at NATIONAL scope)
//     templates-load | template-submit { id } | templates-sync
//     automation-set { eventKey, enabled, templateName?, language?, delayMinutes? }
//     outbox-run                               send what is due now, as the cron does
//
// Every action needs a NAMED account (never the shared office credential), is
// rate limited, and is audited by the module that performs it.

import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { identify, clientIp } from '@/lib/session';
import { rateLimit, tooManyRequests } from '@/lib/ratelimit';
import { isConfigured, db } from '@/db';
import { canAnywhere, visibleScopes, ForbiddenError, type Principal } from '@/lib/rbac';
import { writeAudit, type AuditContext } from '@/db/federation';
import { whatsappConfig, sendText, toWaId } from '@/lib/whatsapp';
import { integrationEnv } from '@/db/integration-settings';
import { whatsappMessages, whatsappConversations, whatsappNotes } from '@/db/whatsapp.schema';
import { contactState, optIn, optOut } from '@/db/whatsapp-contacts';
import {
  previewCampaign, draftCampaign, requestCampaignApproval, sendCampaign, cancelCampaign, retryFailed, isCampaignError,
} from '@/db/whatsapp-campaigns';
import { loadStandardTemplates, submitTemplate, syncTemplates } from '@/db/whatsapp-templates';
import { setAutomation } from '@/db/whatsapp-automations';
import { processOutbox } from '@/db/whatsapp-outbox';
import { SegmentError } from '@/db/whatsapp-segments';
import { ApprovalError } from '@/lib/approvals';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const WINDOW_MS = 24 * 60 * 60 * 1000;

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'admin-whatsapp', 60, 60);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  const identity = await identify(request.headers.get('cookie'));
  if (!identity) return json({ error: 'Sign in first.' }, 401);
  if (identity.shared) return json({ error: 'WhatsApp actions are taken by a named person. Sign in with your own account.' }, 403);
  if (!isConfigured()) return json({ error: 'The register is not available on this deployment.' }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 64_000) return json({ error: 'Too large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  const p: Principal = identity.principal;
  const ctx: AuditContext = { principal: p, ip: clientIp(request), authority: 'user', reason: String(body?.reason ?? '').slice(0, 1000) || null };
  const need = (action: Parameters<typeof canAnywhere>[1]) => {
    if (!canAnywhere(p, action)) throw new ForbiddenError(action);
  };
  const national = () => {
    need('notification:send');
    if (visibleScopes(p, 'notification:send').kind !== 'all') {
      const e: any = new Error('This changes WhatsApp for the whole federation, so it needs a national account.');
      e.status = 403;
      throw e;
    }
  };
  const cfg = whatsappConfig(await integrationEnv(db()));
  const waIdOf = (v: unknown) => toWaId(String(v ?? '')) ?? String(v ?? '').replace(/\D/g, '');

  try {
    switch (String(body?.action ?? '')) {
      // ── Inbox ─────────────────────────────────────────────────────────
      case 'reply': {
        need('support:write');
        if (!cfg) return json({ error: 'WhatsApp is not connected yet: the number id, access token and app secret are not all set.' }, 503);
        const to = waIdOf(body.to);
        const text = String(body.text ?? '').trim();
        if (to.length < 11 || to.length > 15) return json({ error: 'Give the number with its country code, e.g. 919876543210.' }, 400);
        if (!text) return json({ error: 'Write the message.' }, 400);
        if (text.length > 4000) return json({ error: 'A WhatsApp message holds at most 4,000 characters here.' }, 400);
        const contact = await contactState(db(), to);
        if (!contact.lastInboundAt || Date.now() - new Date(contact.lastInboundAt).getTime() > WINDOW_MS) {
          return json({
            error: 'This member has not written in the last 24 hours, so WhatsApp only accepts an approved template. Send one from Announcements → "Selected members".',
            code: 'outside_window',
          }, 409);
        }
        const sent = await sendText(cfg, to, text);
        const [row] = await db().insert(whatsappMessages).values({
          direction: 'out', waMessageId: sent.id, waId: to, kind: 'text', body: text,
          status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed', error: sent.error,
        }).returning({ id: whatsappMessages.id });
        await db().update(whatsappConversations).set({ unread: 0, status: 'pending', updatedAt: new Date() }).where(eq(whatsappConversations.waId, to));
        await writeAudit(db(), { ...ctx, reason: 'WhatsApp reply from the office' }, {
          entityType: 'whatsapp_message', entityId: row.id, action: 'create',
          newValue: { to, length: text.length, status: sent.dryRun ? 'dry_run' : sent.ok ? 'sent' : 'failed' },
        });
        if (!sent.ok) return json({ error: sent.error ?? 'WhatsApp refused the message.' }, 502);
        return json({ ok: true, dryRun: sent.dryRun, id: row.id }, 200);
      }
      case 'note': {
        need('support:write');
        const waId = waIdOf(body.waId);
        const text = String(body.body ?? '').trim().slice(0, 4000);
        if (!waId || !text) return json({ error: 'A note needs a conversation and some text.' }, 400);
        await db().insert(whatsappNotes).values({ waId, authorUserId: p.userId ?? null, body: text });
        return json({ ok: true }, 200);
      }
      case 'conversation': {
        need('support:write');
        const waId = waIdOf(body.waId);
        if (!waId) return json({ error: 'Which conversation?' }, 400);
        const set: Record<string, unknown> = { updatedAt: new Date() };
        if (['open', 'pending', 'closed'].includes(body.status)) set.status = body.status;
        if (['normal', 'high'].includes(body.priority)) set.priority = body.priority;
        if (Array.isArray(body.tags)) set.tags = body.tags.map((t: unknown) => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 10);
        if (body.assign === 'me') set.assignedUserId = p.userId;
        else if (body.assign === 'none') set.assignedUserId = null;
        else if (Number.isInteger(Number(body.assign)) && Number(body.assign) > 0) set.assignedUserId = Number(body.assign);
        await db().insert(whatsappConversations).values({ waId, ...set } as any)
          .onConflictDoUpdate({ target: whatsappConversations.waId, set });
        return json({ ok: true }, 200);
      }
      case 'mark-read': {
        need('support:read');
        const waId = waIdOf(body.waId);
        await db().update(whatsappConversations).set({ unread: 0, updatedAt: new Date() }).where(eq(whatsappConversations.waId, waId));
        return json({ ok: true }, 200);
      }
      case 'consent': {
        need('support:write');
        const waId = waIdOf(body.waId);
        const evidence = String(body.evidence ?? '').trim();
        if (!waId) return json({ error: 'Which number?' }, 400);
        if (body.optIn === true) {
          if (evidence.length < 10) return json({ error: 'Name the evidence for this opt-in (for example: "signed registration form, 12 Nov 2026, Ranchi dojo").' }, 400);
          await optIn(db(), waId, 'office');
        } else {
          await optOut(db(), waId);
        }
        await writeAudit(db(), { ...ctx, reason: evidence || 'Opt-out recorded by the office' }, {
          entityType: 'whatsapp_contact', entityId: waId, action: 'update', newValue: { optIn: body.optIn === true, source: 'office' },
        });
        return json({ ok: true }, 200);
      }

      // ── Announcements ─────────────────────────────────────────────────
      case 'campaign-preview':
        return json({ ok: true, preview: await previewCampaign(db(), p, body) }, 200);
      case 'campaign-draft':
        return json({ ok: true, campaign: await draftCampaign(db(), ctx, body) }, 200);
      case 'campaign-request-approval':
        return json({ ok: true, ...(await requestCampaignApproval(db(), ctx, Number(body.id), String(body.reason ?? ''))) }, 200);
      case 'campaign-send': {
        const at = body.scheduleAt ? new Date(String(body.scheduleAt)) : null;
        if (at && Number.isNaN(at.getTime())) return json({ error: 'That schedule time is not a date.' }, 400);
        const res = await sendCampaign(db(), ctx, Number(body.id), { confirmedCount: Number(body.confirmedCount), scheduleAt: at, sendEnabled: !!cfg?.sendEnabled });
        return json({ ok: true, ...res, dryRun: !cfg?.sendEnabled }, 200);
      }
      case 'campaign-cancel':
        return json({ ok: true, ...(await cancelCampaign(db(), ctx, Number(body.id), String(body.reason ?? ''))) }, 200);
      case 'campaign-retry':
        return json({ ok: true, ...(await retryFailed(db(), ctx, Number(body.id))) }, 200);

      // ── Library, automations, queue ───────────────────────────────────
      case 'templates-load':
        national();
        return json({ ok: true, ...(await loadStandardTemplates(db())) }, 200);
      case 'template-submit':
        national();
        if (!cfg) return json({ error: 'WhatsApp is not connected yet.' }, 503);
        return json({ ok: true, ...(await submitTemplate(db(), cfg, Number(body.id))) }, 200);
      case 'templates-sync':
        national();
        if (!cfg) return json({ error: 'WhatsApp is not connected yet.' }, 503);
        return json({ ok: true, ...(await syncTemplates(db(), cfg)) }, 200);
      case 'automation-set':
        await setAutomation(db(), ctx, body);
        return json({ ok: true }, 200);
      case 'outbox-run':
        national();
        return json({ ok: true, report: await processOutbox(db(), cfg, { limit: 60 }) }, 200);

      default:
        return json({ error: 'Unknown action' }, 404);
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) return json({ error: `Your account does not hold ${err.action ?? 'the permission this needs'}.`, code: 'forbidden' }, 403);
    if (err?.status === 403) return json({ error: err.message, code: 'forbidden' }, 403);
    if (isCampaignError(err) || err instanceof SegmentError) return json({ error: err.message, code: err.code }, 409);
    if (err instanceof ApprovalError) return json({ error: err.message, code: (err as any).code }, 409);
    if (err?.code && typeof err.message === 'string' && err.message.length < 400) return json({ error: err.message, code: err.code }, 409);
    console.error('[api/admin/whatsapp]', String(err?.message ?? err).slice(0, 300));
    return json({ error: 'That could not be done. Nothing was sent.', code: 'internal' }, 500);
  }
};

