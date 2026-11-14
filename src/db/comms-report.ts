// The communication policy, measured (owner's brief, 14 November 2026:
// "Daily message consumption and cost reports", "daily quota monitoring").
//
// Counts come from the two places messages are recorded: the WhatsApp outbox
// (src/db/whatsapp-outbox.ts) and the notification rows that carry email
// (src/lib/notifications.ts). Cost is each WhatsApp message counted, by its
// template's category, times the rate the office entered from Meta's rate card;
// with no rate entered, no cost is shown — never an estimate.
import { and, eq, gte, sql } from 'drizzle-orm';
import * as s from './schema';
import { whatsappOutbox, whatsappTemplates } from './whatsapp.schema';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { emailQuota, emailsSentToday } from '@/lib/notifications';
import { COMMS_POLICY, commsRule, type WaCategory } from '@/lib/comms-policy';

type DB = any;
export type WaRates = Partial<Record<WaCategory, number>>;

export async function waRates(db: DB): Promise<WaRates> {
  const [row] = await db.select().from(s.commsSettings).where(eq(s.commsSettings.key, 'waRates')).limit(1);
  return (row?.value as WaRates) ?? {};
}

/** Rates in rupees per message, as Meta's rate card for India states them; empty clears a rate. */
export async function saveWaRates(db: DB, ctx: AuditContext, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const out: WaRates = {};
  for (const cat of ['UTILITY', 'MARKETING', 'AUTHENTICATION'] as WaCategory[]) {
    const t = String(input[cat] ?? '').trim();
    if (!t) continue;
    const m = /^(\d{1,4})(?:\.(\d{1,4}))?$/.exec(t);
    if (!m) throw new Error(`The ${cat.toLowerCase()} rate is rupees per message, like 0.115.`);
    // Stored in hundredths of a paisa, so a rate such as ₹0.1150 is exact.
    out[cat] = Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0') || '0');
  }
  await db.insert(s.commsSettings).values({ key: 'waRates', value: out, updatedByUserId: ctx.principal.userId ?? null })
    .onConflictDoUpdate({ target: s.commsSettings.key, set: { value: out, updatedAt: new Date(), updatedByUserId: ctx.principal.userId ?? null } });
  await writeAudit(db, ctx, { entityType: 'comms_setting', entityId: 'waRates', action: 'update', newValue: out as any });
}
/** "₹0.1150" from hundredths of a paisa. */
export const rateText = (r: number | undefined) => (r == null ? '' : `₹${Math.floor(r / 10_000)}.${String(r % 10_000).padStart(4, '0')}`);

export interface DayRow {
  day: string;
  whatsapp: Record<string, number>;
  byCategory: Partial<Record<WaCategory, number>>;
  email: { sent: number; failed: number; queued: number };
  /** Whole paise, or null when a rate a day's messages need has not been entered. */
  costPaise: number | null;
}

const IST_DAY = (col: any) => sql<string>`to_char((${col} AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')`;

export async function commsReport(db: DB, principal: Principal, days = 14) {
  assertCanAnywhere(principal, 'notification:read');
  const since = new Date(Date.now() - days * 86_400_000);
  const wa = await db.select({
    day: IST_DAY(whatsappOutbox.createdAt), status: whatsappOutbox.status, cat: whatsappTemplates.category, n: sql<number>`count(*)::int`,
  }).from(whatsappOutbox)
    .leftJoin(whatsappTemplates, and(eq(whatsappTemplates.name, whatsappOutbox.templateName), eq(whatsappTemplates.language, whatsappOutbox.language)))
    .where(gte(whatsappOutbox.createdAt, since))
    .groupBy(IST_DAY(whatsappOutbox.createdAt), whatsappOutbox.status, whatsappTemplates.category);
  const mail = await db.select({ day: IST_DAY(s.notifications.createdAt), status: s.notifications.status, n: sql<number>`count(*)::int` })
    .from(s.notifications)
    .where(and(eq(s.notifications.channel, 'email'), gte(s.notifications.createdAt, since)))
    .groupBy(IST_DAY(s.notifications.createdAt), s.notifications.status);
  const rates = await waRates(db);
  const map = new Map<string, DayRow>();
  const row = (day: string) => {
    let r = map.get(day);
    if (!r) { r = { day, whatsapp: {}, byCategory: {}, email: { sent: 0, failed: 0, queued: 0 }, costPaise: 0 }; map.set(day, r); }
    return r;
  };
  for (const w of wa) {
    const r = row(String(w.day));
    r.whatsapp[w.status] = (r.whatsapp[w.status] ?? 0) + Number(w.n);
    // Meta charges for messages it accepted: sent, delivered, read.
    if (['sent', 'delivered', 'read'].includes(w.status)) {
      const cat = (w.cat ?? 'UTILITY') as WaCategory;
      r.byCategory[cat] = (r.byCategory[cat] ?? 0) + Number(w.n);
    }
  }
  for (const m of mail) {
    const r = row(String(m.day));
    if (m.status === 'sent') r.email.sent += Number(m.n);
    else if (m.status === 'failed') r.email.failed += Number(m.n);
    else r.email.queued += Number(m.n);
  }
  for (const r of map.values()) {
    let cost = 0;
    let known = true;
    for (const [cat, n] of Object.entries(r.byCategory)) {
      const rate = rates[cat as WaCategory];
      if (rate == null) { known = false; continue; }
      for (let i = 0; i < Number(n); i++) cost += rate;
    }
    // Hundredths of a paisa to whole paise, rounded.
    r.costPaise = known ? Math.round(cost / 100) : null;
  }
  const quota = emailQuota();
  const sentToday = await emailsSentToday(db);
  const [waiting] = await db.select({
    high: sql<number>`count(*) filter (where ${s.notifications.priority} = 'high')::int`,
    other: sql<number>`count(*) filter (where ${s.notifications.priority} <> 'high')::int`,
  }).from(s.notifications).where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'queued')));
  return {
    days: [...map.values()].sort((a, b) => b.day.localeCompare(a.day)),
    rates,
    email: { limit: quota.limit, reserve: quota.reserve, sentToday, remaining: quota.limit == null ? null : Math.max(0, quota.limit - sentToday), queuedHigh: Number(waiting?.high ?? 0), queuedOther: Number(waiting?.other ?? 0) },
  };
}

/** The policy, as a table for the office: every message, its class and its channels. */
export function policyTable() {
  return Object.entries(COMMS_POLICY).map(([key, r]) => ({ key, ...commsRule(key), channels: [...(r.inApp === false ? [] : ['in-app']), ...(r.whatsapp ? ['WhatsApp'] : []), ...(r.email ? ['email'] : [])] }));
}
