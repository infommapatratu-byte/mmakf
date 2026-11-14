// The outbox: every message MMAKF starts on WhatsApp, sent at a controlled pace.
//
// Producers (campaigns, automations, fee reminders) only ENQUEUE, with a unique
// dedupe key, so a producer that runs twice queues nothing twice. The cron sends
// a bounded batch every few minutes, so a national announcement to thousands
// never blocks a page or a function.
//
// AT SEND TIME, NOT ENQUEUE TIME, the rules are checked again: a member who
// replied STOP after the campaign was queued is not written to; a template Meta
// has paused is not used. Each refusal is recorded with its reason.
//
// RETRY. A rate limit or a Meta/network fault is retried with backoff (1, 5, 30
// minutes, 2 hours); after five attempts the row is dead-lettered as failed with
// the last error. A refusal (number not on WhatsApp, template not approved) is
// failed at once — retrying a refusal is how an account's quality rating falls.
//
// HONEST STATUS. "sent" means Meta accepted it; "delivered" and "read" come only
// from Meta's own status webhooks. A dry run (sending switched off) is recorded
// as dry_run and never counted as sent.

import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { whatsappOutbox, whatsappCampaigns, whatsappMessages, whatsappContacts } from '@/db/whatsapp.schema';
import { templateFor } from '@/db/whatsapp-templates';
import { sendTemplate, renderTemplate, type WhatsAppConfig } from '@/lib/whatsapp';

type DB = any;

export const BACKOFF_MINUTES = [1, 5, 30, 120];
export const MAX_ATTEMPTS = 5;

export interface EnqueueInput {
  kind: 'campaign' | 'automation' | 'reminder';
  waId: string;
  templateName: string;
  language: string;
  variables: string[];
  dedupeKey: string;
  campaignId?: number | null;
  notificationId?: number | null;
  personIds?: number[];
  notBefore?: Date | null;
}

/** Queue one message. Returns false when the dedupe key was already queued. */
export async function enqueue(db: DB, input: EnqueueInput): Promise<boolean> {
  const rows = await db.insert(whatsappOutbox).values({
    kind: input.kind,
    waId: input.waId,
    templateName: input.templateName,
    language: input.language,
    variables: input.variables,
    dedupeKey: input.dedupeKey,
    campaignId: input.campaignId ?? null,
    notificationId: input.notificationId ?? null,
    personIds: input.personIds ?? [],
    nextAttemptAt: input.notBefore ?? new Date(),
  }).onConflictDoNothing().returning({ id: whatsappOutbox.id });
  return rows.length > 0;
}

export interface OutboxReport {
  considered: number;
  sent: number;
  dryRuns: number;
  excluded: number;
  failed: number;
  retrying: number;
  notConnected: boolean;
  campaignsCompleted: number;
}

/** Send what is due. Safe to run any number of times. */
export async function processOutbox(
  db: DB,
  cfg: WhatsAppConfig | null,
  opts: { limit?: number; now?: Date; fetchImpl?: typeof fetch; pauseMs?: number } = {},
): Promise<OutboxReport> {
  const now = opts.now ?? new Date();
  const report: OutboxReport = { considered: 0, sent: 0, dryRuns: 0, excluded: 0, failed: 0, retrying: 0, notConnected: !cfg, campaignsCompleted: 0 };
  // Not connected: everything stays queued, untouched, until it is.
  if (!cfg) return report;

  const due = await db.select().from(whatsappOutbox)
    .where(and(eq(whatsappOutbox.status, 'queued'), lte(whatsappOutbox.nextAttemptAt, now)))
    .orderBy(asc(whatsappOutbox.nextAttemptAt), asc(whatsappOutbox.id))
    .limit(opts.limit ?? 120);

  const touchedCampaigns = new Set<number>();
  for (const row of due) {
    report.considered++;
    if (row.campaignId) touchedCampaigns.add(row.campaignId);
    const finish = (set: Record<string, unknown>) =>
      db.update(whatsappOutbox).set({ ...set, updatedAt: new Date() }).where(eq(whatsappOutbox.id, row.id));

    // Too late to be useful: a reminder or notice that could not leave within
    // two days is not sent at all — a class reminder after the class, or a
    // backlog going out the day WhatsApp is connected, helps nobody. Campaigns
    // keep their own schedule, and a formal message (a receipt) is still worth
    // having late.
    if (row.kind !== 'campaign' && !FORMAL_TEMPLATES.has(String(row.templateName))
      && now.getTime() - new Date(row.createdAt).getTime() > STALE_AFTER_MS) {
      await finish({ status: 'excluded', reason: 'stale' }); report.excluded++; continue;
    }

    // Consent, re-read now.
    const contact = (await db.select().from(whatsappContacts).where(eq(whatsappContacts.waId, row.waId)).limit(1))[0];
    if (contact?.optedOutAt) { await finish({ status: 'excluded', reason: 'opted_out' }); report.excluded++; continue; }
    if (!contact?.optedInAt) { await finish({ status: 'excluded', reason: 'no_opt_in' }); report.excluded++; continue; }

    // The template, as Meta last decided it.
    const tpl = await templateFor(db, row.templateName, row.language) ?? (row.language !== 'en' ? await templateFor(db, row.templateName, 'en') : null);
    if (!tpl) { await finish({ status: 'failed', reason: `template ${row.templateName}/${row.language} is not in the library` }); report.failed++; await alertIfFormal(db, row, 'template not in the library'); continue; }
    if (cfg.sendEnabled && tpl.status !== 'APPROVED') {
      await finish({ status: 'failed', reason: `template ${tpl.name}/${tpl.language} is ${tpl.status}, not approved by Meta` });
      report.failed++;
      await alertIfFormal(db, row, `template ${tpl.name} is ${tpl.status}`);
      continue;
    }

    const variables = (Array.isArray(row.variables) ? row.variables : []).map(String);
    const res = await sendTemplate(cfg, row.waId, { name: tpl.name, language: tpl.language, variables }, opts.fetchImpl);
    const rendered = renderTemplate(tpl.body, variables);

    if (res.ok) {
      await finish({ status: res.dryRun ? 'dry_run' : 'sent', waMessageId: res.id, sentAt: new Date(), attempts: row.attempts + 1, reason: null });
      await db.insert(whatsappMessages).values({
        direction: 'out', waMessageId: res.id, waId: row.waId, kind: 'template', body: rendered,
        status: res.dryRun ? 'dry_run' : 'sent', personIds: row.personIds ?? [],
      }).onConflictDoNothing();
      if (res.dryRun) report.dryRuns++; else report.sent++;
    } else {
      const attempts = row.attempts + 1;
      if (res.transient && attempts < MAX_ATTEMPTS) {
        const wait = BACKOFF_MINUTES[Math.min(attempts - 1, BACKOFF_MINUTES.length - 1)];
        await finish({ attempts, reason: res.error, nextAttemptAt: new Date(now.getTime() + wait * 60_000) });
        report.retrying++;
      } else {
        await finish({ status: 'failed', attempts, reason: res.error });
        report.failed++;
        await alertIfFormal(db, row, res.error ?? null);
      }
    }
    if (opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs));
  }

  report.campaignsCompleted = await settleCampaigns(db, [...touchedCampaigns]);
  return report;
}

/** Templates that carry formal messages (communication policy): a failure is put in front of the office. */
export const FORMAL_TEMPLATES = new Set(['mmakf_receipt', 'mmakf_payment_received']);

/** A reminder or notice older than this when its turn comes is not sent (formal messages and campaigns excepted). */
export const STALE_AFTER_MS = 48 * 3_600_000;

/** A formal WhatsApp message that has failed for good becomes a task for the office, once. */
async function alertIfFormal(db: DB, row: any, reason: string | null) {
  let formal = FORMAL_TEMPLATES.has(String(row.templateName));
  if (!formal && row.notificationId) {
    const { commsRule } = await import('@/lib/comms-policy');
    const ev = await db.execute(sql`select de.event_type as "t" from notifications n join domain_events de on de.id = n.domain_event_id where n.id = ${row.notificationId}`);
    const t = (Array.isArray(ev) ? ev : ev?.rows ?? [])[0]?.t;
    formal = Boolean(t) && commsRule(String(t)).cls === 'formal';
  }
  if (!formal) return;
  const { alertFailedCritical } = await import('@/lib/notifications');
  await alertFailedCritical(db, {
    key: `whatsapp:${row.id}`,
    title: `A formal WhatsApp message could not be delivered (${row.templateName})`,
    detail: `Outbox message #${row.id} to ${row.waId} failed: ${reason ?? 'no reason given'}. The email copy, if any, is separate; check it was delivered, or reach the member another way.`,
  });
}

/** A campaign is complete when nothing of it is still queued. */
export async function settleCampaigns(db: DB, ids: number[]): Promise<number> {
  let done = 0;
  for (const id of ids) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(whatsappOutbox)
      .where(and(eq(whatsappOutbox.campaignId, id), eq(whatsappOutbox.status, 'queued')));
    if (Number(n) === 0) {
      const updated = await db.update(whatsappCampaigns).set({ status: 'completed', completedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(whatsappCampaigns.id, id), inArray(whatsappCampaigns.status, ['sending', 'scheduled']))).returning({ id: whatsappCampaigns.id });
      done += updated.length;
    } else {
      await db.update(whatsappCampaigns).set({ status: 'sending', startedAt: sql`coalesce(${whatsappCampaigns.startedAt}, now())`, updatedAt: new Date() })
        .where(and(eq(whatsappCampaigns.id, id), eq(whatsappCampaigns.status, 'scheduled')));
    }
  }
  return done;
}

/** Meta's delivery statuses, applied to what the outbox sent. */
export async function applyOutboxStatus(db: DB, waMessageId: string, status: string, error: string | null): Promise<boolean> {
  const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
  const row = (await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.waMessageId, waMessageId)).limit(1))[0];
  if (!row) return false;
  if (status === 'failed') {
    await db.update(whatsappOutbox).set({ status: 'failed', reason: error ?? 'WhatsApp reported the message failed', updatedAt: new Date() }).where(eq(whatsappOutbox.id, row.id));
    await alertIfFormal(db, row, error ?? 'WhatsApp reported the message failed');
    return true;
  }
  // Never move backwards: a late "delivered" after "read" changes nothing.
  if ((rank[status] ?? 0) > (rank[row.status] ?? 0)) {
    await db.update(whatsappOutbox).set({ status, updatedAt: new Date() }).where(eq(whatsappOutbox.id, row.id));
  }
  return true;
}

export interface OutboxCounts { total: number; queued: number; sent: number; delivered: number; read: number; failed: number; excluded: number; cancelled: number; dry_run: number }

export async function outboxCounts(db: DB, where: { campaignId?: number; kind?: string } = {}): Promise<OutboxCounts> {
  const conds: any[] = [];
  if (where.campaignId != null) conds.push(eq(whatsappOutbox.campaignId, where.campaignId));
  if (where.kind) conds.push(eq(whatsappOutbox.kind, where.kind));
  const rows = await db.select({ status: whatsappOutbox.status, n: sql<number>`count(*)::int` }).from(whatsappOutbox)
    .where(conds.length ? and(...conds) : undefined).groupBy(whatsappOutbox.status);
  const out: OutboxCounts = { total: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, excluded: 0, cancelled: 0, dry_run: 0 };
  for (const r of rows) { (out as any)[r.status] = Number(r.n); out.total += Number(r.n); }
  return out;
}
