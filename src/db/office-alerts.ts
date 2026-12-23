// Office activity alerts. Owner, 5 December 2026: "no notification comes when
// there is any activity".
//
// Every five minutes (src/pages/api/cron/notify.ts) this looks at what the
// public has done in the last two hours: orders and payments, applications,
// enquiries, registrations, entries, support tickets. It records each new
// item once in office_alerts and tells the office:
//   · a push to every office account's devices (essential, so it is never
//     muted by a preference), ONE message per run, never one per item;
//   · ONE email to the office mailbox per run, listing everything new;
//   · the list at /admin/activity (and, for Karate India Network, the desk
//     at karate.net.in/admin).
// Karate India Network's enquiries go to KIN's own staff and the super
// administrator, never to MMAKF's federation administrators.
//
// It reads ids, times and a few labels only. Each source is a constant query
// over a table the public writes to; nothing here is built from input.
import { and, eq, inArray, desc, sql } from 'drizzle-orm';
import type { DB } from '@/db';
import * as s from '@/db/schema';
import { officeAlerts } from '@/db/office-alerts.schema';
import { rupees } from '@/db/public-fees';

export type AlertScope = 'mmakf' | 'kin';
interface Source {
  key: string;
  scope: AlertScope;
  /** A SELECT returning id, at (a timestamp) and the label columns, over the last two hours. */
  query: string;
  title: (r: any) => string;
  url: string | null;
}

const WINDOW = `now() - interval '2 hours'`;
const txt = (v: unknown, max = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const money = (paise: unknown) => (Number(paise) > 0 ? rupees(Number(paise)) : '');

export const OFFICE_ALERT_SOURCES: Source[] = [
  { key: 'order', scope: 'mmakf', url: '/admin/reconciliation',
    query: `SELECT id, created_at AS at, order_no, total_paise, buyer_name, status FROM orders WHERE created_at > ${WINDOW}`,
    title: (r) => `New order ${r.order_no}${money(r.total_paise) ? ` · ${money(r.total_paise)}` : ''}${r.buyer_name ? ` · ${txt(r.buyer_name, 40)}` : ''} (awaiting payment)` },
  { key: 'order_paid', scope: 'mmakf', url: '/admin/reconciliation',
    query: `SELECT id, paid_at AS at, order_no, total_paise, buyer_name FROM orders WHERE paid_at IS NOT NULL AND paid_at > ${WINDOW}`,
    title: (r) => `Payment received: order ${r.order_no}${money(r.total_paise) ? ` · ${money(r.total_paise)}` : ''}${r.buyer_name ? ` · ${txt(r.buyer_name, 40)}` : ''}` },
  { key: 'institution_application', scope: 'mmakf', url: '/admin/applications',
    query: `SELECT id, created_at AS at, audience, institution_name FROM institution_applications WHERE created_at > ${WINDOW}`,
    title: (r) => `New ${txt(r.audience, 20) || 'institution'} application: ${txt(r.institution_name, 60)}` },
  { key: 'role_application', scope: 'mmakf', url: '/admin/applications',
    query: `SELECT id, created_at AS at, requested_role FROM role_applications WHERE created_at > ${WINDOW}`,
    title: (r) => `New role application: ${txt(r.requested_role, 40).replace(/_/g, ' ').toLowerCase()}` },
  { key: 'coach_application', scope: 'mmakf', url: '/admin/coaches',
    query: `SELECT id, created_at AS at, full_name FROM coach_applications WHERE created_at > ${WINDOW}`,
    title: (r) => `New coach application: ${txt(r.full_name, 60)}` },
  { key: 'job_application', scope: 'mmakf', url: '/admin/hiring',
    query: `SELECT id, created_at AS at, applicant_name FROM job_applications WHERE created_at > ${WINDOW}`,
    title: (r) => `New job application: ${txt(r.applicant_name, 60)}` },
  { key: 'sponsorship_application', scope: 'mmakf', url: '/admin/sponsors',
    query: `SELECT id, created_at AS at, organisation, package_title FROM sponsorship_applications WHERE created_at > ${WINDOW}`,
    title: (r) => `Sponsorship application: ${txt(r.organisation, 50)}${r.package_title ? ` (${txt(r.package_title, 40)})` : ''}` },
  { key: 'event_registration', scope: 'mmakf', url: '/admin/competition',
    query: `SELECT id, created_at AS at, full_name, role FROM event_registrations WHERE created_at > ${WINDOW}`,
    title: (r) => `Event registration: ${txt(r.full_name, 50)}${r.role ? ` (${txt(r.role, 20)})` : ''}` },
  { key: 'event_entry', scope: 'mmakf', url: '/admin/competition',
    query: `SELECT id, created_at AS at, entry_no FROM event_entries WHERE created_at > ${WINDOW}`,
    title: (r) => `New competition entry ${txt(r.entry_no, 40)}` },
  { key: 'support_ticket', scope: 'mmakf', url: '/admin/support',
    query: `SELECT id, created_at AS at, ticket_no, subject FROM support_tickets WHERE created_at > ${WINDOW}`,
    title: (r) => `Support ticket ${txt(r.ticket_no, 30)}: ${txt(r.subject, 60)}` },
  { key: 'premium_enquiry', scope: 'mmakf', url: null,
    query: `SELECT id, created_at AS at, name, programme FROM premium_enquiries WHERE created_at > ${WINDOW}`,
    title: (r) => `Enquiry${r.programme ? ` for ${txt(r.programme, 40)}` : ''}: ${txt(r.name, 50)}` },
  { key: 'training_request', scope: 'mmakf', url: null,
    query: `SELECT id, created_at AS at, ref, audience FROM training_requests WHERE created_at > ${WINDOW}`,
    title: (r) => `Training request ${txt(r.ref, 30)}${r.audience ? ` (${txt(r.audience, 20)})` : ''}` },
  { key: 'consultation_request', scope: 'mmakf', url: null,
    query: `SELECT id, created_at AS at, ref, topic FROM consultation_requests WHERE created_at > ${WINDOW}`,
    title: (r) => `Consultation request ${txt(r.ref, 30)}: ${txt(r.topic, 60)}` },
  { key: 'kin_enquiry', scope: 'kin', url: 'https://www.karate.net.in/admin',
    query: `SELECT id, created_at AS at, ref, kind, organisation, contact_name FROM kin_enquiries WHERE created_at > ${WINDOW}`,
    title: (r) => `KIN ${txt(r.kind, 20)} enquiry ${txt(r.ref, 30)}: ${txt(r.organisation || r.contact_name, 60)}` },
];

/** Who hears about each scope. KIN's enquiries never go to MMAKF's federation administrators. */
export const OFFICE_ROLES: Record<AlertScope, string[]> = {
  mmakf: ['SUPER_ADMIN', 'FEDERATION_ADMIN'],
  kin: ['SUPER_ADMIN', 'KIN_ADMIN', 'KIN_STAFF'],
};

/** The office mailbox that receives the digest. OFFICE_ALERT_EMAIL overrides it. */
export const officeMailbox = () => (process.env.OFFICE_ALERT_EMAIL || 'admin@mmakf.in').trim();
const SITE = 'https://www.mmakf.in';
const absolute = (url: string | null) => (!url ? `${SITE}/admin/activity` : url.startsWith('http') ? url : `${SITE}${url}`);

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

export interface OfficeAlertDeps {
  push: (db: DB, input: { userId: number; topic: string; title: string; body: string; url: string }) => Promise<unknown>;
  email: (to: string, subject: string, text: string, opts: { db: DB }) => Promise<{ sent: boolean; reason?: string }>;
}

async function defaultDeps(): Promise<OfficeAlertDeps> {
  const { sendToUser } = await import('@/lib/push');
  const { sendEmailNow } = await import('@/lib/notifications');
  return { push: sendToUser as any, email: sendEmailNow as any };
}

async function officeUserIds(db: DB, roles: string[]): Promise<number[]> {
  const rows = await db.select({ userId: s.roleBindings.userId }).from(s.roleBindings)
    .innerJoin(s.users, eq(s.users.id, s.roleBindings.userId))
    .where(and(inArray(s.roleBindings.role, roles), eq(s.roleBindings.status, 'active'), eq(s.users.status, 'active')));
  return [...new Set<number>(rows.map((r: any) => Number(r.userId)))];
}

function summary(titles: string[]): string {
  const shown = titles.slice(0, 3).join('; ');
  return titles.length > 3 ? `${shown}; and ${titles.length - 3} more` : shown;
}

/**
 * Record what is new and tell the office. Returns what it did, for the cron
 * report. Each part fails on its own: a missing mailbox never stops a push.
 */
export async function runOfficeAlerts(db: DB, depsIn?: Partial<OfficeAlertDeps>) {
  const deps = { ...(await defaultDeps()), ...depsIn } as OfficeAlertDeps;
  const fresh: Array<{ scope: AlertScope; title: string; url: string | null }> = [];
  const failedSources: string[] = [];

  for (const src of OFFICE_ALERT_SOURCES) {
    let rows: any[] = [];
    try { rows = rowsOf(await db.execute(sql.raw(`${src.query} ORDER BY 1 DESC LIMIT 200`))); }
    catch (err) { failedSources.push(src.key); console.error('[office-alerts] source', src.key, err); continue; }
    if (!rows.length) continue;
    const values = rows.map((r) => ({
      source: src.key, entityId: Number(r.id), scope: src.scope, title: src.title(r).slice(0, 300), url: src.url,
      occurredAt: new Date(r.at),
    }));
    const inserted = await db.insert(officeAlerts).values(values).onConflictDoNothing()
      .returning({ title: officeAlerts.title, scope: officeAlerts.scope, url: officeAlerts.url });
    for (const i of inserted) fresh.push({ scope: i.scope as AlertScope, title: i.title, url: i.url });
  }

  const report = { recorded: fresh.length, pushed: 0, emailed: false as boolean | string, failedSources };
  if (!fresh.length) return report;

  // One push per person per run, whatever the scopes.
  const byUser = new Map<number, typeof fresh>();
  for (const scope of ['mmakf', 'kin'] as AlertScope[]) {
    const items = fresh.filter((f) => f.scope === scope);
    if (!items.length) continue;
    for (const userId of await officeUserIds(db, OFFICE_ROLES[scope])) byUser.set(userId, [...(byUser.get(userId) ?? []), ...items]);
  }
  for (const [userId, items] of byUser) {
    const onlyKin = items.every((i) => i.scope === 'kin');
    try {
      await deps.push(db, {
        userId, topic: 'OFFICE_ACTIVITY',
        title: items.length === 1 ? 'New for the office' : `${items.length} new for the office`,
        body: summary(items.map((i) => i.title)),
        url: onlyKin ? 'https://www.karate.net.in/admin' : '/admin/activity',
      });
      report.pushed++;
    } catch (err) { console.error('[office-alerts] push', userId, err); }
  }

  // One email per run to the office mailbox.
  const lines = fresh.map((f) => `- ${f.title}\n  ${absolute(f.url)}`);
  const subject = `MMAKF office: ${fresh.length} new (${summary(fresh.map((f) => f.title)).slice(0, 90)})`;
  const text = `New since the last check:\n\n${lines.join('\n')}\n\nAll recent activity: ${SITE}/admin/activity\n`;
  try {
    const r = await deps.email(officeMailbox(), subject, text, { db });
    report.emailed = r.sent ? true : (r.reason ?? 'not sent');
  } catch (err) { report.emailed = 'failed'; console.error('[office-alerts] email', err); }
  return report;
}

/** The newest alerts, for /admin/activity. KIN's only for those who may read KIN. */
export async function recentOfficeAlerts(db: DB, opts: { includeKin: boolean; limit?: number }) {
  const limit = Math.max(1, Math.min(300, opts.limit ?? 150));
  const q = db.select().from(officeAlerts);
  return (opts.includeKin ? q : q.where(eq(officeAlerts.scope, 'mmakf'))).orderBy(desc(officeAlerts.createdAt), desc(officeAlerts.id)).limit(limit);
}
