// Owner, 5 December 2026: "no notification comes when there is any activity".
// Every new order, payment, application, enquiry, registration, entry and
// ticket now reaches the office: one push per office account and one email
// to the office mailbox per five-minute run, and the list at /admin/activity.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { runOfficeAlerts, recentOfficeAlerts, OFFICE_ALERT_SOURCES, OFFICE_ROLES } from '../src/db/office-alerts';
import { submitKinEnquiry } from '../src/db/kin-enquiries';
import { NOTIFIABLE } from '../src/lib/notifications';
import { COMMS_POLICY } from '../src/lib/comms-policy';
import { eventsFor } from '../src/lib/domain-events';
import { canAnywhere } from '../src/lib/rbac';

let db: any;
const pushes: any[] = [];
const emails: any[] = [];
const deps = {
  push: async (_db: any, input: any) => { pushes.push(input); return {}; },
  email: async (to: string, subject: string, text: string) => { emails.push({ to, subject, text }); return { sent: true }; },
};

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  const people: Array<[number, string, string]> = [[1, 'SUPER_ADMIN', 'active'], [2, 'FEDERATION_ADMIN', 'active'], [3, 'KIN_ADMIN', 'active'], [4, 'FEDERATION_ADMIN', 'disabled']];
  for (const [id, role, status] of people) {
    await db.insert(s.users).values({ id, email: `office${id}@example.in`, status });
    await db.insert(s.roleBindings).values({ userId: id, role, scopeType: 'national', scopeId: null });
  }
});

describe('every source reads columns that exist', () => {
  it('each source query runs against the migrated schema', async () => {
    for (const src of OFFICE_ALERT_SOURCES) {
      await expect(db.execute(sql.raw(`${src.query} LIMIT 1`)), src.key).resolves.toBeTruthy();
    }
  });
});

describe('the office hears about new activity, once', () => {
  it('a new order and a KIN enquiry reach the right people, with one push each and one email', async () => {
    await db.execute(sql.raw(`INSERT INTO orders (order_no, status, subtotal_paise, tax_paise, shipping_paise, discount_paise, total_paise, currency, fulfilment, email, buyer_name)
      VALUES ('MMAKF-ORD-2026-000099', 'awaiting_payment', 199900, 0, 0, 0, 199900, 'INR', 'pending', 'buyer@example.in', 'Asha Buyer')`));
    await submitKinEnquiry(db, { kind: 'corporate', organisation: 'Example Industries', contactName: 'Ravi', email: 'ravi@example.in', consent: 'on', topic: '/corporate/karate' });

    const r = await runOfficeAlerts(db, deps);
    expect(r.recorded).toBe(2);
    expect(r.failedSources).toEqual([]);
    const to = (id: number) => pushes.filter((p) => p.userId === id);
    expect(to(1)).toHaveLength(1);                      // super administrator: both, in one push
    expect(to(1)[0].body).toMatch(/MMAKF-ORD-2026-000099/);
    expect(to(1)[0].body).toMatch(/KIN corporate enquiry/);
    expect(to(2)).toHaveLength(1);                      // federation administrator: the order only
    expect(to(2)[0].body).not.toMatch(/KIN/);
    expect(to(3)).toHaveLength(1);                      // KIN administrator: the enquiry only, linked to KIN's desk
    expect(to(3)[0].body).not.toMatch(/MMAKF-ORD/);
    expect(to(3)[0].url).toBe('https://www.karate.net.in/admin');
    expect(to(4)).toHaveLength(0);                      // a disabled account hears nothing
    expect(pushes.every((p) => p.topic === 'OFFICE_ACTIVITY')).toBe(true);
    expect(to(1)[0].body).toContain('₹1,999');
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe('admin@mmakf.in');
    expect(emails[0].subject).toMatch(/^MMAKF office: 2 new/);
    expect(emails[0].text).toContain('https://www.mmakf.in/admin/reconciliation');

    const again = await runOfficeAlerts(db, deps);
    expect(again.recorded).toBe(0);
    expect(pushes).toHaveLength(3);
    expect(emails).toHaveLength(1);
  });

  it('a payment is its own alert', async () => {
    await db.execute(sql.raw(`UPDATE orders SET status = 'paid', paid_at = now() WHERE order_no = 'MMAKF-ORD-2026-000099'`));
    const r = await runOfficeAlerts(db, deps);
    expect(r.recorded).toBe(1);
    expect(emails.at(-1).subject).toMatch(/Payment received: order MMAKF-ORD-2026-000099/);
  });

  it('the activity list keeps KIN items for those who may read KIN', async () => {
    const all = await recentOfficeAlerts(db, { includeKin: true });
    const mmakfOnly = await recentOfficeAlerts(db, { includeKin: false });
    expect(all.some((a: any) => a.scope === 'kin')).toBe(true);
    expect(mmakfOnly.some((a: any) => a.scope === 'kin')).toBe(false);
  });
});

describe('the alert is a real, essential push topic that never goes to WhatsApp', () => {
  it('is registered in the notification list, the event catalogue and the communications policy', () => {
    expect((NOTIFIABLE as any).OFFICE_ACTIVITY.essential).toBe(true);
    expect(eventsFor('notifications')).toContain('OFFICE_ACTIVITY');
    expect(COMMS_POLICY.OFFICE_ACTIVITY.whatsapp).toBe(false);
  });

  it('KIN items never go to a federation administrator; the activity page opens for the office', () => {
    expect(OFFICE_ROLES.kin).not.toContain('FEDERATION_ADMIN');
    const who = (role: string) => ({ userId: 1, label: role, bindings: [{ role, scopeType: 'national', scopeId: null }] } as any);
    expect(canAnywhere(who('FEDERATION_ADMIN'), 'audit:read')).toBe(true);
    expect(canAnywhere(who('SUPER_ADMIN'), 'audit:read')).toBe(true);
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain("step(report, 'officeAlerts'");
  });
});
