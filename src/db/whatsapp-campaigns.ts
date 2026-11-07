// Announcements on WhatsApp — counted, confirmed, approved when large, and
// impossible to send twice.
//
// THE SAME FOUR SAFETIES AS src/db/schedule-announce.ts, deliberately:
//
//   1. THE AUDIENCE IS COUNTED AND FROZEN when the draft is made. The sender
//      authorises a NUMBER ("this will go to 4,182 numbers"), and sending must
//      restate it; a stale page is refused.
//   2. ABOVE A THRESHOLD IT TAKES TWO PEOPLE, through src/lib/approvals.ts
//      ('mass_notification') — its once-only execution guard, not a second one.
//      Every nationwide announcement over 50 numbers also needs the second
//      person, because one mistyped national notice cannot be recalled.
//   3. WHAT WENT OUT IS RECORDED SEPARATELY FROM WHAT WAS AUTHORISED: the
//      audience is re-read at send time, and the outbox counts what was
//      queued, sent, delivered, read, failed and excluded — never an estimate.
//   4. NOBODY IS WRITTEN TO TWICE: each recipient is queued under
//      campaign:<id>:<number>, a unique key.
//
// Campaigns send APPROVED TEMPLATES only — WhatsApp refuses anything else
// outside the 24-hour window — and only to numbers that opted in.

import { and, desc, eq, inArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { whatsappCampaigns, whatsappOutbox } from '@/db/whatsapp.schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCanAnywhere, visibleScopes, type Principal } from '@/lib/rbac';
import { requestApproval, approvalState, executeIfApproved } from '@/lib/approvals';
import { resolveAudience, parseSegment, isNationwide, describeSegment, type Segment } from '@/db/whatsapp-segments';
import { templateFor } from '@/db/whatsapp-templates';
import { enqueue, outboxCounts } from '@/db/whatsapp-outbox';
import { placeholderCount, renderTemplate } from '@/lib/whatsapp';

type DB = any;

export const TWO_PERSON_THRESHOLD = 200;
export const NATIONWIDE_THRESHOLD = 50;
const NAME_TOKEN = '{name}';

export class CampaignError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'CampaignError'; }
}
export const isCampaignError = (e: unknown): e is CampaignError => e instanceof CampaignError;

export function needsApproval(eligible: number, nationwide: boolean): boolean {
  return eligible > TWO_PERSON_THRESHOLD || (nationwide && eligible > NATIONWIDE_THRESHOLD);
}

async function load(db: DB, id: number) {
  const row = (await db.select().from(whatsappCampaigns).where(eq(whatsappCampaigns.id, id)).limit(1))[0];
  if (!row) throw new CampaignError('not_found', 'No such announcement.');
  return row;
}

/** Per recipient: {name} becomes their first name (or "member" for a family number). */
export function personalise(variables: string[], names: string[], language: string): string[] {
  const first = names.length === 1 ? names[0].split(/\s+/)[0] : (language === 'hi' ? 'सदस्य' : 'member');
  return variables.map((v) => (v === NAME_TOKEN ? first : v));
}

export interface CampaignPreview {
  description: string;
  people: number;
  numbers: number;
  eligible: number;
  excluded: { no_number: number; no_opt_in: number; opted_out: number };
  sample: string[];
  needsApproval: boolean;
  nationwide: boolean;
  rendered: string | null;
}

/** What a send WOULD reach, and how the message reads. Reads only. */
export async function previewCampaign(
  db: DB, principal: Principal, input: { segment: unknown; templateName?: string; language?: string; variables?: string[] },
): Promise<CampaignPreview> {
  assertCanAnywhere(principal, 'notification:send');
  const seg = parseSegment(input.segment);
  const audience = await resolveAudience(db, principal, seg);
  const nationwide = isNationwide(seg, principal);
  let rendered: string | null = null;
  if (input.templateName) {
    const tpl = await templateFor(db, input.templateName, input.language ?? 'en');
    if (tpl) rendered = renderTemplate(tpl.body, personalise(input.variables ?? [], ['Asha Devi'], input.language ?? 'en'));
  }
  return {
    description: await describeSegment(db, seg),
    people: audience.people,
    numbers: audience.numbers,
    eligible: audience.eligible.length,
    excluded: audience.excluded,
    sample: audience.eligible.slice(0, 5).map((r) => r.names.join(', ')),
    needsApproval: needsApproval(audience.eligible.length, nationwide),
    nationwide,
    rendered,
  };
}

export interface DraftInput {
  title: string;
  templateName: string;
  language: string;
  variables: string[];
  segment: unknown;
}

/** Make a draft, with the audience counted and frozen. Sends nothing. */
export async function draftCampaign(db: DB, ctx: AuditContext, input: DraftInput) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  const title = String(input.title ?? '').trim().slice(0, 200);
  if (!title) throw new CampaignError('title_required', 'Give the announcement a title (for the office; members do not see it).');
  const language = input.language === 'hi' ? 'hi' : 'en';
  const tpl = await templateFor(db, String(input.templateName ?? ''), language);
  if (!tpl) throw new CampaignError('no_template', 'Choose a template from the library (load the standard set first if it is empty).');
  const variables = (input.variables ?? []).map((v) => String(v ?? '').trim().slice(0, 900));
  const need = placeholderCount(tpl.body);
  if (variables.length !== need || variables.some((v) => !v)) {
    throw new CampaignError('variables', `This template needs ${need} value${need === 1 ? '' : 's'}; fill every one (use {name} for the recipient's name).`);
  }
  const seg = parseSegment(input.segment);
  const audience = await resolveAudience(db, ctx.principal, seg);
  const [row] = await db.insert(whatsappCampaigns).values({
    title, templateName: tpl.name, language, variables, segment: seg,
    audienceCount: audience.people, eligibleCount: audience.eligible.length, excluded: audience.excluded,
    createdByUserId: ctx.principal.userId ?? null, status: 'draft',
  }).returning();
  await writeAudit(db, ctx, {
    entityType: 'whatsapp_campaign', entityId: row.id, action: 'create',
    newValue: { title, template: `${tpl.name}/${language}`, segment: seg, eligible: audience.eligible.length },
  });
  return row;
}

/** Raise the two-person request for a large or nationwide announcement. */
export async function requestCampaignApproval(db: DB, ctx: AuditContext, id: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  const row = await load(db, id);
  if (row.status !== 'draft') throw new CampaignError('not_draft', `That announcement is ${row.status.replace(/_/g, ' ')}.`);
  const seg = parseSegment(row.segment);
  if (!needsApproval(row.eligibleCount, isNationwide(seg, ctx.principal))) {
    throw new CampaignError('not_required', `This reaches ${row.eligibleCount} numbers, which does not need a second person. Send it.`);
  }
  if (!String(reason ?? '').trim()) throw new CampaignError('reason_required', 'Say why this announcement is going out — the approver reads it.');
  const requestId = await requestApproval(db, ctx, {
    action: 'mass_notification',
    entityType: 'whatsapp_campaign',
    entityId: id,
    payload: { title: row.title, template: `${row.templateName}/${row.language}`, segment: seg, eligibleCount: row.eligibleCount },
    reason: String(reason).trim().slice(0, 1000),
    classification: 'official',
  });
  await db.update(whatsappCampaigns).set({ status: 'awaiting_approval', approvalRequestId: requestId, updatedAt: new Date() })
    .where(eq(whatsappCampaigns.id, id));
  await writeAudit(db, ctx, { entityType: 'whatsapp_campaign', entityId: id, action: 'update', newValue: { status: 'awaiting_approval', requestId } });
  return { requestId };
}

/** Queue every eligible recipient, re-read now. Inside whatever transaction it is handed. */
async function queueRecipients(tx: DB, ctx: AuditContext, row: any, notBefore: Date | null): Promise<number> {
  const seg = parseSegment(row.segment) as Segment;
  const audience = await resolveAudience(tx, ctx.principal, seg);
  let queued = 0;
  for (const r of audience.eligible) {
    const ok = await enqueue(tx, {
      kind: 'campaign', waId: r.waId, templateName: row.templateName, language: row.language,
      variables: personalise((row.variables ?? []) as string[], r.names, row.language),
      dedupeKey: `campaign:${row.id}:${r.waId}`, campaignId: row.id, personIds: r.personIds, notBefore,
    });
    if (ok) queued++;
  }
  await tx.update(whatsappCampaigns).set({
    status: notBefore && notBefore.getTime() > Date.now() ? 'scheduled' : 'sending',
    startedAt: notBefore && notBefore.getTime() > Date.now() ? null : new Date(),
    scheduledAt: notBefore, updatedAt: new Date(),
  }).where(eq(whatsappCampaigns.id, row.id));
  return queued;
}

/**
 * Send (or schedule) it. The confirmed count must equal the frozen one. Large
 * and nationwide sends run through executeIfApproved, so they run once.
 */
export async function sendCampaign(
  db: DB, ctx: AuditContext, id: number,
  opts: { confirmedCount: number; scheduleAt?: Date | null; sendEnabled: boolean },
) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  const row = await load(db, id);
  if (!['draft', 'awaiting_approval'].includes(row.status)) throw new CampaignError('not_sendable', `That announcement is ${row.status.replace(/_/g, ' ')}.`);
  if (Number(opts.confirmedCount) !== row.eligibleCount) {
    throw new CampaignError('count_mismatch', `This was prepared for ${row.eligibleCount} numbers and you confirmed ${opts.confirmedCount}. Nothing was sent — reload and check the figure.`);
  }
  if (row.eligibleCount === 0) throw new CampaignError('nobody', 'Nobody in this audience can receive it (no opted-in WhatsApp numbers). Nothing was sent.');
  const tpl = await templateFor(db, row.templateName, row.language);
  if (opts.sendEnabled && tpl?.status !== 'APPROVED') {
    throw new CampaignError('template_not_approved', `The template ${row.templateName} (${row.language}) is ${tpl?.status ?? 'missing'}; WhatsApp only accepts templates Meta has approved.`);
  }
  const notBefore = opts.scheduleAt && opts.scheduleAt.getTime() > Date.now() ? opts.scheduleAt : null;
  const nationwide = isNationwide(parseSegment(row.segment), ctx.principal);

  let queued: number;
  if (needsApproval(row.eligibleCount, nationwide)) {
    if (!row.approvalRequestId) throw new CampaignError('approval_required', `Sending to ${row.eligibleCount} numbers${nationwide ? ' nationwide' : ''} needs a second person to agree. Raise the request first.`);
    const state = await approvalState(db, ctx, row.approvalRequestId);
    if (state.status !== 'approved') throw new CampaignError('approval_required', `The request to send this is ${state.status}. Nothing was sent.`);
    const exec = await executeIfApproved(db, ctx, row.approvalRequestId, async (_st, tx) => ({ queued: await queueRecipients(tx, ctx, row, notBefore) }));
    queued = (exec.outcome as any)?.queued ?? 0;
  } else {
    queued = await db.transaction(async (tx: DB) => queueRecipients(tx, ctx, row, notBefore));
  }
  await writeAudit(db, ctx, {
    entityType: 'whatsapp_campaign', entityId: id, action: 'approve',
    newValue: { queued, scheduledAt: notBefore?.toISOString() ?? null, frozen: row.eligibleCount },
  });
  return { queued, scheduled: !!notBefore };
}

export async function cancelCampaign(db: DB, ctx: AuditContext, id: number, reason: string) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  const row = await load(db, id);
  if (['completed', 'cancelled'].includes(row.status)) throw new CampaignError('not_cancellable', `That announcement is already ${row.status}.`);
  const stopped = await db.update(whatsappOutbox).set({ status: 'cancelled', reason: 'campaign cancelled', updatedAt: new Date() })
    .where(and(eq(whatsappOutbox.campaignId, id), eq(whatsappOutbox.status, 'queued'))).returning({ id: whatsappOutbox.id });
  await db.update(whatsappCampaigns).set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: String(reason ?? '').slice(0, 500) || null, updatedAt: new Date() })
    .where(eq(whatsappCampaigns.id, id));
  await writeAudit(db, ctx, { entityType: 'whatsapp_campaign', entityId: id, action: 'revoke', newValue: { stopped: stopped.length, reason } });
  return { stopped: stopped.length };
}

/** Put failed recipients back in the queue (refusals will simply fail again — check the reason first). */
export async function retryFailed(db: DB, ctx: AuditContext, id: number) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  const row = await load(db, id);
  const again = await db.update(whatsappOutbox).set({ status: 'queued', attempts: 0, nextAttemptAt: new Date(), updatedAt: new Date() })
    .where(and(eq(whatsappOutbox.campaignId, id), eq(whatsappOutbox.status, 'failed'))).returning({ id: whatsappOutbox.id });
  if (again.length && row.status === 'completed') {
    await db.update(whatsappCampaigns).set({ status: 'sending', completedAt: null, updatedAt: new Date() }).where(eq(whatsappCampaigns.id, id));
  }
  await writeAudit(db, ctx, { entityType: 'whatsapp_campaign', entityId: id, action: 'update', newValue: { retried: again.length } });
  return { retried: again.length };
}

/** Recent announcements this account may see: all of them nationally, its own otherwise. */
export async function listCampaigns(db: DB, principal: Principal, limit = 30) {
  const national = visibleScopes(principal, 'notification:send').kind === 'all';
  const rows = await db.select().from(whatsappCampaigns)
    .where(national ? undefined : eq(whatsappCampaigns.createdByUserId, principal.userId ?? -1))
    .orderBy(desc(whatsappCampaigns.id)).limit(limit);
  const out = [];
  for (const r of rows) out.push({ ...r, counts: await outboxCounts(db, { campaignId: r.id }) });
  return out;
}

export async function campaignDetail(db: DB, principal: Principal, id: number) {
  const row = await load(db, id);
  const national = visibleScopes(principal, 'notification:send').kind === 'all';
  if (!national && row.createdByUserId !== principal.userId) throw new CampaignError('not_found', 'No such announcement.');
  const counts = await outboxCounts(db, { campaignId: id });
  const failures = await db.select({ waId: whatsappOutbox.waId, reason: whatsappOutbox.reason, status: whatsappOutbox.status })
    .from(whatsappOutbox).where(and(eq(whatsappOutbox.campaignId, id), inArray(whatsappOutbox.status, ['failed', 'excluded']))).limit(50);
  const creator = row.createdByUserId
    ? (await db.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, row.createdByUserId)).limit(1))[0]?.email ?? null
    : null;
  return { campaign: row, counts, failures, creator, description: await describeSegment(db, parseSegment(row.segment)) };
}
