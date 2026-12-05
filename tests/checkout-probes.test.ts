// Owner, 5 December 2026: a self-described security researcher's "test checkout
// probe" left unpaid order MMAKF-ORD-2026-000015 for probe@example.com, and
// asked the office to void it. "make sure there should be no such issues".
//
// Three guards: an address at a reserved test domain never gets an order
// number; a connection is limited per hour as well as per minute; and an
// unpaid order's 45-minute hold is released within five minutes of ending,
// not at the next daily reconcile.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { isUndeliverableEmail } from '../src/lib/email-domains';

process.env.DATABASE_URL = 'postgresql://checkout-probes-test/pglite';

describe('addresses that can never receive mail', () => {
  it('recognises reserved and local-only domains', () => {
    for (const e of ['probe@example.com', 'x@EXAMPLE.ORG', 'y@shop.example.net', 'a@foo.test', 'b@thing.invalid', 'c@localhost', 'd@box.local', 'e@site.example', ' probe@example.com. ']) {
      expect(isUndeliverableEmail(e), e).toBe(true);
    }
  });

  it('leaves real addresses alone, including look-alikes', () => {
    for (const e of ['someone@gmail.com', 'office@mmakf.in', 'a@example.in', 'b@myexample.com', 'c@example.co.in', 'd@testing.org', '', null, 'not-an-email', 'x@']) {
      expect(isUndeliverableEmail(e as any), String(e)).toBe(false);
    }
  });
});

describe('the public routes refuse a probe before an order number is taken', () => {
  let POST: any;
  beforeAll(async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
    }
    __setTestClient(db as any);
    ({ POST } = await import('../src/pages/api/payments/checkout'));
  });

  it('the shop checkout answers 400 for probe@example.com and creates no order', async () => {
    const request = new Request('https://www.mmakf.in/api/payments/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.77.0.1' },
      body: JSON.stringify({ name: 'Probe', email: 'probe@example.com', phone: '9876543210', lines: [{ kind: 'product', variantId: 1, quantity: 1 }] }),
    });
    const res = await POST({ request, url: new URL(request.url) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('undeliverable_email');
    expect(body.field).toBe('email');
  });

  it('both public order routes run the check, and checkout is limited per hour too', () => {
    const checkout = readFileSync('src/pages/api/payments/checkout.ts', 'utf8');
    expect(checkout.indexOf('isUndeliverableEmail(body.email)')).toBeGreaterThan(0);
    expect(checkout.indexOf('isUndeliverableEmail(body.email)')).toBeLessThan(checkout.indexOf('await createOrder('));
    expect(checkout).toContain("rateLimit(request, 'checkout-hour', 30, 3600)");
    const register = readFileSync('src/pages/api/affiliate/register.ts', 'utf8');
    expect(register.indexOf('isUndeliverableEmail(body?.email)')).toBeGreaterThan(0);
    expect(register.indexOf('isUndeliverableEmail(body?.email)')).toBeLessThan(register.indexOf('startAffiliationPayment('));
  });
});

describe('unpaid holds end on time', () => {
  it('the five-minute job expires unpaid orders past their hold, as well as the daily reconcile', () => {
    const notify = readFileSync('src/pages/api/cron/notify.ts', 'utf8');
    expect(notify).toContain("step(report, 'ordersExpired'");
    expect(notify).toContain('expireStaleOrders(db())');
    expect(readFileSync('src/pages/api/cron/reconcile.ts', 'utf8')).toContain('expireStaleOrders(db())');
    // A payment arriving after expiry still completes the order.
    const orders = readFileSync('src/db/orders.ts', 'utf8');
    expect(orders).toMatch(/set\(\{ status: 'paid', paidAt: new Date\(\)/);
  });
});
