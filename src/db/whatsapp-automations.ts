// Event automations on WhatsApp — the platform's own notifications, carried to
// members' phones when the office switches an event on.
//
// NOT A SECOND NOTIFICATION SYSTEM. src/lib/notifications.ts already decides,
// for every platform event, WHO is told and WHAT they are told (with the
// audience rules, scope limits and per-event deduplication it has accumulated).
// This module reads the in-app notifications it created and, for the event
// types switched on here, queues the same message as an approved WhatsApp
// template. So the recipient logic is written once, and a WhatsApp notice can
// never reach someone the platform itself would not have told.
//
// Two automations are not domain events and are built here:
//   payment_receipt  — the receipt notification a verified Razorpay payment
//                      creates (src/lib/receipts.ts), once per order.
//   fee_reminder     — an order still awaiting payment two days after it was
//                      started, at most once a week per order. The amount is the
//                      order's own total, priced by the fee register when the
//                      order was made; nothing here computes a fee.
//
// Every automation is OFF until switched on, and every message still passes the
// outbox's consent and template checks at send time.

import { and, eq, gte, inArray, isNotNull, like, lte, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { whatsappAutomations } from '@/db/whatsapp.schema';
import { writeAudit, type AuditContext } from '@/db/federation';
import { assertCanAnywhere, visibleScopes } from '@/lib/rbac';
import { NOTIFIABLE } from '@/lib/notifications';
import { enqueue } from '@/db/whatsapp-outbox';
import { toWaId } from '@/lib/whatsapp';
import { formatINR } from '@/db/fees';

type DB = any;

const SITE = 'https://www.mmakf.in';

export interface AutomationDef { key: string; label: string; template: string; group: string }

export const AUTOMATION_EVENTS: AutomationDef[] = [
  { key: 'fee_reminder', label: 'Fee due: an order still unpaid after 2 days (weekly)', template: 'mmakf_fee_reminder', group: 'Finance' },
  { key: 'payment_receipt', label: 'Payment received: the official receipt (same number and link as the email)', template: 'mmakf_receipt', group: 'Finance' },
  { key: 'fee_due_soon', label: 'Monthly fee due in the next three days', template: 'mmakf_fee_due', group: 'Finance' },
  ...Object.entries(NOTIFIABLE).map(([key, v]: [string, any]) => ({
    key,
    label: String(v.title),
    template: 'mmakf_update',
    group: key.startsWith('MARKETPLACE') ? 'Shop' : /GRADING|CERTIFICATE|RANKING/.test(key) ? 'Grading and certificates'
      : /ENTRY|RESULT|DRAW|LIVE/.test(key) ? 'Competitions and classes' : /MEMBERSHIP|ENTITLEMENT|AFFILIATION|TRAINING|PROGRAM/.test(key) ? 'Membership and training'
        : 'General',
  })),
];

export async function listAutomations(db: DB) {
  const rows = await db.select().from(whatsappAutomations);
  const byKey = new Map(rows.map((r: any) => [r.eventKey, r]));
  return AUTOMATION_EVENTS.map((d) => {
    const r: any = byKey.get(d.key);
    return { ...d, enabled: !!r?.enabled, templateName: r?.templateName ?? d.template, language: r?.language ?? 'en', delayMinutes: r?.delayMinutes ?? 0 };
  });
}

/** Switch an automation on or off. National authority only: it reaches everyone the event reaches. */
export async function setAutomation(
  db: DB, ctx: AuditContext,
  input: { eventKey: string; enabled: boolean; templateName?: string; language?: string; delayMinutes?: number },
) {
  assertCanAnywhere(ctx.principal, 'notification:send');
  if (visibleScopes(ctx.principal, 'notification:send').kind !== 'all') {
    const err: any = new Error('Automations reach members across the federation, so only a national account can switch them.');
    err.code = 'national_only';
    throw err;
  }
  const def = AUTOMATION_EVENTS.find((d) => d.key === input.eventKey);
  if (!def) { const err: any = new Error('Unknown event.'); err.code = 'unknown_event'; throw err; }
  const values = {
    templateName: (input.templateName ?? def.template).slice(0, 120),
    language: input.language === 'hi' ? 'hi' : 'en',
    enabled: input.enabled === true,
    delayMinutes: Math.max(0, Math.min(10080, Math.round(Number(input.delayMinutes ?? 0)) || 0)),
    updatedByUserId: ctx.principal.userId ?? null,
    updatedAt: new Date(),
  };
  await db.insert(whatsappAutomations).values({ eventKey: def.key, ...values })
    .onConflictDoUpdate({ target: whatsappAutomations.eventKey, set: values });
  await writeAudit(db, ctx, { entityType: 'whatsapp_automation', entityId: def.key, action: 'update', newValue: values });
}

/** A person's WhatsApp numbers: the person row's mobile and any active phone/WhatsApp contact. */
export async function numbersFor(db: DB, personIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!personIds.length) return out;
  const add = (pid: number, phone: unknown) => {
    const wa = toWaId(String(phone ?? ''));
    if (!wa) return;
    const list = out.get(pid) ?? [];
    if (!list.includes(wa)) list.push(wa);
    out.set(pid, list);
  };
  const persons = await db.select({ id: s.persons.id, phone: s.persons.phone }).from(s.persons).where(inArray(s.persons.id, personIds));
  for (const p of persons) add(p.id, p.phone);
  // A child's notices also go to the parents and guardians who manage the
  // child's account (src/db/family.ts), on their own numbers.
  const { payingGuardians } = await import('@/db/family');
  for (const pid of personIds) {
    const guardians = await payingGuardians(db, pid).catch(() => []);
    if (!guardians.length) continue;
    const gp = await db.select({ id: s.persons.id, phone: s.persons.phone }).from(s.persons).where(inArray(s.persons.id, guardians.map((g) => g.personId)));
    for (const g of gp) add(pid, g.phone);
  }
  const rows = await db.execute(sql`select person_id as "personId", normalized from person_contacts
    where status = 'active' and kind in ('phone', 'whatsapp') and person_id in (${sql.join(personIds.map((x) => sql`${x}`), sql`, `)})`);
  for (const r of (Array.isArray(rows) ? rows : rows?.rows ?? []) as any[]) add(Number(r.personId), r.normalized);
  return out;
}

const firstName = (full: unknown) => String(full ?? '').trim().split(/\s+/)[0] || 'member';
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export interface AutomationReport { considered: number; queued: number }

/** Queue WhatsApp notices for enabled events. Safe to run any number of times. */
export async function enqueueAutomations(db: DB, opts: { now?: Date; lookbackHours?: number } = {}): Promise<AutomationReport> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.lookbackHours ?? 48) * 3_600_000);
  const rules = (await db.select().from(whatsappAutomations).where(eq(whatsappAutomations.enabled, true))) as any[];
  const report: AutomationReport = { considered: 0, queued: 0 };
  if (!rules.length) return report;
  const rule = new Map(rules.map((r) => [r.eventKey, r]));

  // ── Domain events, through the in-app notifications the platform created ──
  const eventKeys = rules.map((r) => r.eventKey).filter((k) => k !== 'fee_reminder' && k !== 'payment_receipt' && k !== 'fee_due_soon');
  if (eventKeys.length) {
    const notes = await db.select({
      id: s.notifications.id, personId: s.notifications.personId, title: s.notifications.title, body: s.notifications.body,
      linkUrl: s.notifications.linkUrl, createdAt: s.notifications.createdAt, eventType: s.domainEvents.eventType,
    }).from(s.notifications)
      .innerJoin(s.domainEvents, eq(s.notifications.domainEventId, s.domainEvents.id))
      .where(and(eq(s.notifications.channel, 'in_app'), isNotNull(s.notifications.personId), gte(s.notifications.createdAt, since), inArray(s.domainEvents.eventType, eventKeys)))
      .limit(2000);
    const pids: number[] = [...new Set<number>(notes.map((n: any) => Number(n.personId)))];
    const numbers = await numbersFor(db, pids);
    const people: any[] = pids.length
      ? await db.select({ id: s.persons.id, n: s.persons.fullName }).from(s.persons).where(inArray(s.persons.id, pids))
      : [];
    const names = new Map<number, string>(people.map((p: any) => [Number(p.id), String(p.n)]));
    for (const n of notes) {
      report.considered++;
      const r = rule.get(n.eventType);
      for (const wa of numbers.get(Number(n.personId)) ?? []) {
        const ok = await enqueue(db, {
          kind: 'automation', waId: wa, templateName: r.templateName, language: r.language,
          variables: [firstName(names.get(Number(n.personId))), clip(`${n.title}. ${n.body}`.replace(/\s+/g, ' '), 900), n.linkUrl ? `${SITE}${n.linkUrl}` : `${SITE}/my`],
          dedupeKey: `auto:${n.id}:${wa}`, notificationId: n.id, personIds: [Number(n.personId)],
          notBefore: new Date(new Date(n.createdAt).getTime() + (r.delayMinutes ?? 0) * 60_000),
        });
        if (ok) report.queued++;
      }
    }
  }

  // ── Payment received: the receipt notification, once per order ──
  if (rule.has('payment_receipt')) {
    const r = rule.get('payment_receipt');
    const receipts = await db.select({ id: s.notifications.id, personId: s.notifications.personId, dedupeKey: s.notifications.dedupeKey, createdAt: s.notifications.createdAt })
      .from(s.notifications)
      .where(and(like(s.notifications.dedupeKey, 'receipt:order:%:in_app'), isNotNull(s.notifications.personId), gte(s.notifications.createdAt, since)))
      .limit(1000);
    const numbers = await numbersFor(db, [...new Set<number>(receipts.map((n: any) => Number(n.personId)))]);
    for (const n of receipts) {
      report.considered++;
      const orderId = Number(/^receipt:order:(\d+):/.exec(String(n.dedupeKey))?.[1]);
      if (!orderId) continue;
      const order = (await db.select().from(s.orders).where(eq(s.orders.id, orderId)).limit(1))[0];
      if (!order?.paidAt) continue;
      const line = (await db.select({ d: s.orderLines.description }).from(s.orderLines).where(eq(s.orderLines.orderId, orderId)).limit(1))[0];
      const person = (await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, Number(n.personId))).limit(1))[0];
      const invoice = (await db.select().from(s.invoices).where(eq(s.invoices.orderId, orderId)).limit(1))[0];
      const { receiptAmount, receiptLink } = await import('@/lib/receipts');
      // The receipt template carries the receipt number and its secure link,
      // the same as the email; the older payment notice carries the order number.
      const receipt = r.templateName === 'mmakf_receipt';
      for (const wa of numbers.get(Number(n.personId)) ?? []) {
        const ok = await enqueue(db, {
          kind: 'automation', waId: wa, templateName: r.templateName, language: r.language,
          variables: receipt
            ? [firstName(person?.n), receiptAmount(order), clip(String(line?.d ?? 'your order'), 200), String(invoice?.invoiceNo ?? order.orderNo), receiptLink(invoice)]
            : [firstName(person?.n), formatINR(Number(order.totalPaise)), clip(String(line?.d ?? 'your order'), 200), String(order.orderNo)],
          dedupeKey: `receipt:${orderId}:${wa}`, notificationId: n.id, personIds: [Number(n.personId)],
          notBefore: new Date(new Date(n.createdAt).getTime() + (r.delayMinutes ?? 0) * 60_000),
        });
        if (ok) report.queued++;
      }
    }
  }

  // ── Monthly fees falling due: once per fee per due date ──
  if (rule.has('fee_due_soon')) {
    const r = rule.get('fee_due_soon');
    const { upcomingFeesDue, dueDateText } = await import('@/db/fees-due');
    const { priceText } = await import('@/db/public-fees');
    const due = await upcomingFeesDue(db, now);
    const numbers = await numbersFor(db, [...new Set<number>(due.map((d) => d.personId))]);
    for (const d of due) {
      report.considered++;
      const person = (await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, d.personId)).limit(1))[0];
      for (const wa of numbers.get(d.personId) ?? []) {
        const ok = await enqueue(db, {
          kind: 'reminder', waId: wa, templateName: r.templateName, language: r.language,
          variables: [firstName(person?.n), priceText(d.fee!), clip(d.label, 200), dueDateText(d.dueOn), `${SITE}/my`],
          dedupeKey: `due:${d.personId}:${d.feeCode}:${d.dueOn}:${wa}`, personIds: [d.personId],
        });
        if (ok) report.queued++;
      }
    }
  }

  // ── Fee reminders: unpaid orders, weekly ──
  if (rule.has('fee_reminder')) {
    const r = rule.get('fee_reminder');
    const cutoff = new Date(now.getTime() - 2 * 86_400_000);
    const week = `${now.getUTCFullYear()}-${Math.ceil(((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7)}`;
    const due = await db.select().from(s.orders)
      .where(and(eq(s.orders.status, 'awaiting_payment'), isNotNull(s.orders.personId), lte(s.orders.createdAt, cutoff)))
      .limit(1000);
    const numbers = await numbersFor(db, [...new Set<number>(due.map((o: any) => Number(o.personId)))]);
    for (const o of due) {
      report.considered++;
      if (!(Number(o.totalPaise) > 0)) continue;   // never a reminder for a zero or unpriced order
      const line = (await db.select({ d: s.orderLines.description }).from(s.orderLines).where(eq(s.orderLines.orderId, o.id)).limit(1))[0];
      const person = (await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, Number(o.personId))).limit(1))[0];
      for (const wa of numbers.get(Number(o.personId)) ?? []) {
        const ok = await enqueue(db, {
          kind: 'reminder', waId: wa, templateName: r.templateName, language: r.language,
          variables: [firstName(person?.n), formatINR(Number(o.totalPaise)), clip(String(line?.d ?? 'your order'), 200), String(o.orderNo), `${SITE}/my/orders`],
          dedupeKey: `reminder:${o.id}:${week}:${wa}`, personIds: [Number(o.personId)],
        });
        if (ok) report.queued++;
      }
    }
  }
  return report;
}

/**
 * Switch on, in one step, every WhatsApp automation the communication policy
 * sends on WhatsApp (src/lib/comms-policy.ts): routine notices and formal
 * confirmations, each with its standard template. Announcements stay with
 * campaigns. Nothing is sent by this: the outbox still checks each member's
 * opt-in and Meta's approval of the template at send time, and nothing leaves
 * while sending is switched off.
 */
export async function applyCommsPolicy(db: DB, ctx: AuditContext): Promise<{ switchedOn: number }> {
  const { commsRule } = await import('@/lib/comms-policy');
  let switchedOn = 0;
  for (const def of AUTOMATION_EVENTS) {
    const r = commsRule(def.key);
    if (!r.whatsapp || r.waCategory === 'MARKETING') continue;
    await setAutomation(db, ctx, { eventKey: def.key, enabled: true, templateName: def.template });
    switchedOn++;
  }
  return { switchedOn };
}

/**
 * Send a paid order's receipt on WhatsApp — the office's button on a member's
 * record (/admin/records), for learners who have a mobile and no email. The
 * official 'mmakf_receipt' template: the same receipt number and secure link
 * as the email. To the member's own numbers and a child's paying parents', as
 * every automation. Queued in the outbox; the five-minute cron sends it once
 * WhatsApp is connected and the template approved (a dry run until sending is
 * switched on).
 */
export async function queueReceiptOnWhatsApp(db: DB, orderId: number, now: Date = new Date()): Promise<{ queued: number; numbers: number }> {
  const order = (await db.select().from(s.orders).where(eq(s.orders.id, orderId)).limit(1))[0];
  if (!order?.paidAt) throw new Error('That order is not paid, so it has no receipt.');
  if (order.personId == null) throw new Error('That payment is not on a member’s record.');
  const numbers = (await numbersFor(db, [Number(order.personId)])).get(Number(order.personId)) ?? [];
  if (!numbers.length) throw new Error('There is no mobile number on the record. Add one first.');
  const [rule] = await db.select().from(whatsappAutomations).where(eq(whatsappAutomations.eventKey, 'payment_receipt')).limit(1);
  const line = (await db.select({ d: s.orderLines.description }).from(s.orderLines).where(eq(s.orderLines.orderId, orderId)).limit(1))[0];
  const person = (await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, Number(order.personId))).limit(1))[0];
  const invoice = (await db.select().from(s.invoices).where(eq(s.invoices.orderId, orderId)).limit(1))[0];
  const { receiptAmount, receiptLink } = await import('@/lib/receipts');
  let queued = 0;
  for (const wa of numbers) {
    const ok = await enqueue(db, {
      kind: 'automation', waId: wa, templateName: 'mmakf_receipt', language: rule?.language ?? 'en',
      variables: [firstName(person?.n), receiptAmount(order), clip(String(line?.d ?? 'your payment'), 200), String(invoice?.invoiceNo ?? order.orderNo), receiptLink(invoice)],
      dedupeKey: `receipt-office:${orderId}:${wa}:${now.getTime()}`, personIds: [Number(order.personId)],
    });
    if (ok) queued++;
  }
  return { queued, numbers: numbers.length };
}
