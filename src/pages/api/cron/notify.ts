// /api/cron/notify — the notification pipeline, every five minutes.
//
// WHY THIS EXISTS BESIDE /api/cron/reconcile. Reconcile runs once a day (it was
// pinned to daily by the Hobby plan, and it does heavy work: order expiry,
// fulfilment retries, review sweeps). Notifications rode along with it, so a
// payment receipt or a class notice could wait up to 24 hours. On the Pro plan a
// short schedule is allowed, and this route does only the notification steps:
//
//   1. drain the domain-event feed into inbox notifications (notifyForEvent)
//   2. give every essential inbox notification an email twin
//   3. fan new inbox notifications out to subscribed devices as web push
//      (deliverPushForNotifications had no caller before this route)
//   4. send what is queued: inbox, email (SMTP or HTTP provider)
//   5. retry the push backlog
//   (and first: activate any paid course enrolment the webhook did not reach)
//
// Every step is idempotent and deduplicated, so overlapping with the nightly run
// is harmless. Each step is isolated: one failing step is reported and the rest
// still run. Authorised exactly like reconcile: Authorization: Bearer CRON_SECRET,
// which Vercel Cron sends when CRON_SECRET is set on the project.

import type { APIRoute } from 'astro';
import { isConfigured, db } from '@/db';
import { consume } from '@/lib/domain-events';
import { notifyForEvent, deliverQueued, queueEmailForEssentialNotifications } from '@/lib/notifications';
import { deliverPushForNotifications, deliverQueuedPush } from '@/lib/push';
import { legacyAdminPrincipal } from '@/lib/rbac';
import { activatePaidCourseEnrolments, enrolPrepaidLearners } from '@/db/course-payments';
import { applyPaidRenewals } from '@/db/affiliation-payments';
import { ensureFeesOnSale } from '@/db/fee-register';
import { ensureShopCatalogue } from '@/db/federation-shop';
import { get } from '@/lib/storage';
import { enqueueAutomations } from '@/db/whatsapp-automations';
import { processOutbox } from '@/db/whatsapp-outbox';
import { whatsappConfig } from '@/lib/whatsapp';
import { integrationEnv } from '@/db/integration-settings';

export const prerender = false;

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') || '';
  return header === `Bearer ${secret}`;
}

async function step(report: Record<string, unknown>, name: string, fn: () => Promise<unknown>) {
  try {
    report[name] = await fn();
  } catch (err: any) {
    report[`${name}Error`] = String(err?.message ?? err).slice(0, 300);
  }
}

export const GET: APIRoute = async ({ request }) => {
  if (!authorised(request)) return json({ error: 'Unauthorized' }, 401);
  if (!isConfigured()) return json({ ok: true, skipped: 'no database configured' }, 200);

  const report: Record<string, unknown> = {};
  const ctx = {
    principal: legacyAdminPrincipal(),
    reason: 'Scheduled notification pipeline.',
    authority: 'MMAKF cron',
  };

  // Every fee in the office's documents on sale, with no approval step: the
  // register is loaded if it lacks them and every new fee is approved.
  await step(report, 'feeMaster', () => ensureFeesOnSale(db()));
  // Staff sign in as name@department.mmakf.in; a name an account no longer
  // should carry becomes an alias that still signs it in (src/db/sign-in-ids.ts).
  await step(report, 'signInIds', async () => (await import('@/db/sign-in-ids')).ensureSignInIds(db()));
  // The published shop catalogue, made orderable once (only while no product exists).
  await step(report, 'shopCatalogue', async () => ensureShopCatalogue(db(), (await get<any[]>('products')) ?? []));

  // Reminders, published as events before the feed runs so this run delivers
  // them: live classes within the hour, booked classes within a day, entered
  // competitions and camps within three days, courses left for a week.
  await step(report, 'reminders', async () => (await import('@/db/engagement-reminders')).runEngagementReminders(db()));
  // Live classes on Zoom, Meet or an instructor's YouTube channel open at their
  // start time (telling their learners) and close when their time is over.
  await step(report, 'liveRooms', async () => (await import('@/db/live-room-schedule')).openAndCloseLiveRooms(db()));
  await step(report, 'feed', async () => {
    const drained = await consume(
      db(),
      'notifications',
      async (event) => { await notifyForEvent(db(), ctx, event); },
      { maxClassification: 'member' },
    );
    return {
      from: drained.from, to: drained.to, delivered: drained.delivered,
      skipped: drained.skipped, failedAtEventId: drained.failedAtEventId, backlog: drained.more,
    };
  });
  // Paid course enrolments the webhook did not get to (interrupted, retried).
  await step(report, 'courseActivation', () => activatePaidCourseEnrolments(db()));
  // Unpaid orders past their 45-minute hold are expired and their stock
  // released here, every five minutes, not only by the 03:00 UTC reconcile:
  // an abandoned or test checkout (owner, 5 December 2026) must not hold stock
  // or sit in the order list as live for a day. A payment that still arrives
  // later completes the order all the same (confirmPayment marks it paid).
  await step(report, 'ordersExpired', async () => (await import('@/db/orders')).expireStaleOrders(db()));
  // Tell the office about every new order, payment, application, enquiry and
  // ticket: one push and one email per run (owner, 5 December 2026).
  await step(report, 'officeAlerts', async () => (await import('@/db/office-alerts')).runOfficeAlerts(db()));
  // The security watch: many failed sign-ins from one network or against one
  // account become an incident that alerts the office (src/db/security-events.ts).
  await step(report, 'securityWatch', async () => (await import('@/db/security-events')).watchSecurityEvents(db()));
  // Shop: the one reminder a buyer asked for on an unpaid order, only when the
  // office has switched automatic reminders on (src/db/shop-merch.ts).
  await step(report, 'shopReminders', async () => (await import('@/db/shop-merch')).runReminders(db()));
  // Anonymous shop statistics older than their retention are deleted.
  await step(report, 'shopEventsPurge', async () => (new Date().getUTCMinutes() < 5 ? (await import('@/db/shop-analytics')).purgeOldEvents(db()) : 0));
  // Programmes paid in advance on /fees: enrolled once their course is published.
  await step(report, 'coursePrepaid', () => enrolPrepaidLearners(db()));
  // Affiliation renewals paid on /affiliation/renew: each extends its charter by a year, once.
  await step(report, 'affiliationRenewals', () => applyPaidRenewals(db()));
  await step(report, 'emailFanOut', () => queueEmailForEssentialNotifications(db()));
  await step(report, 'pushFanOut', () => deliverPushForNotifications(db()));
  // Email that failed only because the mailbox setting was wrong goes again,
  // once the mailbox accepts a sign-in (src/lib/notifications.ts). While the
  // mailbox refuses, email pauses and is tried every 15 minutes, not every run.
  await step(report, 'emailRetry', async () => (await import('@/lib/notifications')).retryConfigFailures(db()));
  await step(report, 'delivery', () => deliverQueued(db()));
  // The office's tasks for mail that has since gone, or for a mailbox problem
  // that has cleared, close themselves, so nothing is sent twice by hand.
  await step(report, 'mailTasks', async () => (await import('@/lib/notifications')).closeResolvedMailTasks(db()));
  await step(report, 'pushBacklog', () => deliverQueuedPush(db()));
  // WhatsApp: queue notices for the events the office switched on (after the
  // feed above has created this run's notifications), then send a bounded,
  // paced batch of whatever is due — campaigns included. Not connected, the
  // outbox is left untouched until it is.
  // Nothing is queued while WhatsApp is not connected, so no backlog goes out
  // late the day it is (the outbox also drops what is two days stale).
  // The credentials saved at Admin → API connections, or Vercel's.
  const waCfg = whatsappConfig(await integrationEnv(db()));
  await step(report, 'whatsappAutomations', async () => (waCfg ? enqueueAutomations(db()) : { skipped: 'WhatsApp is not connected' }));
  await step(report, 'whatsappOutbox', () => processOutbox(db(), waCfg, {
    limit: Math.min(Number(process.env.WHATSAPP_BATCH_SIZE) || 120, 300), pauseMs: 60,
  }));

  const ok = !Object.keys(report).some((k) => k.endsWith('Error'));
  return json({ ok, ...report }, ok ? 200 : 500);
};
