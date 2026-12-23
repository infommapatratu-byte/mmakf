// "Never create a replacement payment while the original payment outcome is
// ambiguous." Master corrective brief, section 08 (owner, 23 December 2026).
//
// Every press of Pay used to open a new gateway order. A payer whose UPI
// payment went through in the bank's app after the window had closed could
// press Pay again and pay twice. src/db/payment-guard.ts now finds the earlier
// attempts at the same purchase and asks the gateway about each before a new
// one opens. These tests pin:
//   - what counts as the same purchase;
//   - what the gateway's answer allows;
//   - the Razorpay call itself, against a stand-in for its API (no network);
//   - that every flow opening a gateway order asks first.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import crypto from 'node:crypto';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import {
  assertNoPaymentInFlight, earlierOrdersFor, gatewayLookup, isPaymentInFlightError,
  LOOKBACK_DAYS, PENDING_MINUTES, type OrderPaymentsLookup,
} from '../src/db/payment-guard';
import { VERIFYING } from '../src/lib/payment-messages';
import { ensureFeeMaster } from '../src/db/fee-register';
import { createPerson } from '../src/db/federation';
import { beginPayment } from '../src/db/orders';
import { startFeePayment } from '../src/db/public-fees';
import { legacyAdminPrincipal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://payment-guard-test/pglite';
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let db: any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
});

// ── Fixtures: rows written directly, so each case states exactly what exists ──

let seq = 0;
const DAY = 86_400_000;

async function order(over: Record<string, any> = {}, lines: Array<Record<string, any>> = [{}]) {
  seq++;
  const [o] = await db.insert(s.orders).values({
    orderNo: `GUARD-ORD-${String(seq).padStart(4, '0')}`, status: 'awaiting_payment', totalPaise: 10_000, ...over,
  }).returning();
  for (const l of lines) {
    await db.insert(s.orderLines).values({ orderId: o.id, kind: 'other', description: 'Test line', unitPricePaise: 10_000, totalPaise: 10_000, ...l });
  }
  return o;
}

async function attempt(o: any, over: Record<string, any> = {}) {
  const [p] = await db.insert(s.payments).values({
    orderId: o.id, provider: 'razorpay', providerOrderId: `order_${crypto.randomBytes(6).toString('hex')}`,
    amountPaise: o.totalPaise, status: 'created', idempotencyKey: crypto.randomUUID(), ...over,
  }).returning();
  return p;
}

/** A stand-in gateway: what it reports for each gateway order, and what it was asked. */
function gateway(answers: Record<string, Array<{ status: any; minutesAgo?: number | null }>>) {
  const asked: string[] = [];
  const lookup: OrderPaymentsLookup = async (_provider, id) => {
    asked.push(id);
    return (answers[id] ?? []).map((p) => ({
      status: p.status,
      createdAt: p.minutesAgo === null ? null : new Date(Date.now() - (p.minutesAgo ?? 1) * 60_000),
    }));
  };
  return { lookup, asked };
}

async function refusal(promise: Promise<unknown>) {
  try { await promise; } catch (err) { return err as any; }
  return null;
}

describe('the same purchase', () => {
  it('a thing by reference, from any buyer when the server resolved the reference', async () => {
    const ref = { refType: 'charter_renewal:club', refId: 7001 };
    const open = await order({}, [ref]);
    const paid = await order({ status: 'paid' }, [ref]);
    const cancelled = await order({ status: 'cancelled' }, [ref]);
    const old = await order({ createdAt: new Date(Date.now() - (LOOKBACK_DAYS + 1) * DAY) }, [ref]);
    const expired = await order({ status: 'expired' }, [ref]);
    const found = await earlierOrdersFor(db, { refs: [ref] });
    expect(found.sort((a, b) => a - b)).toEqual([open.id, expired.id].sort((a, b) => a - b));
    expect(found).not.toContain(paid.id);
    expect(found).not.toContain(cancelled.id);
    expect(found).not.toContain(old.id);
  });

  it('a reference the browser sent counts only on the same buyer\'s orders', async () => {
    const ref = { refType: 'event_entry', refId: 7002 };
    const mine = await order({ email: 'Parent@Example.in', phone: '+91 98765 43210' }, [ref]);
    const theirs = await order({ email: 'other@example.in', phone: '9000000000' }, [ref]);
    expect(await earlierOrdersFor(db, { refs: [ref], buyer: { email: 'parent@example.IN' } })).toEqual([mine.id]);
    expect(await earlierOrdersFor(db, { refs: [ref], buyer: { phone: '98765-43210' } })).toEqual([mine.id]);
    expect(await earlierOrdersFor(db, { refs: [ref], buyer: { email: 'stranger@example.in', phone: '9111111111' } })).toEqual([]);
    // A buyer who gave nothing to match on finds nothing, rather than everyone's orders.
    expect(await earlierOrdersFor(db, { refs: [ref], buyer: { email: '', phone: '' } })).toEqual([]);
    expect(theirs.id).toBeGreaterThan(0);
  });

  it('a fee counts for the same member record only', async () => {
    const [p1] = await db.insert(s.persons).values({ federationId: 'GUARD-MEM-0001', fullName: 'Guard Student One' }).returning();
    const [p2] = await db.insert(s.persons).values({ federationId: 'GUARD-MEM-0002', fullName: 'Guard Student Two' }).returning();
    const o = await order({ personId: p1.id }, [{ feeCode: 'guard.fee.month' }]);
    expect(await earlierOrdersFor(db, { personId: p1.id, feeCodes: ['guard.fee.month'] })).toEqual([o.id]);
    expect(await earlierOrdersFor(db, { personId: p2.id, feeCodes: ['guard.fee.month'] })).toEqual([]);
    expect(await earlierOrdersFor(db, { feeCodes: ['guard.fee.month'] })).toEqual([]);
  });

  it('a product counts for the same buyer only', async () => {
    const [product] = await db.insert(s.products).values({ sku: 'GUARD-GI', name: 'Guard test gi' }).returning();
    const [variant] = await db.insert(s.productVariants).values({ productId: product.id, sku: 'GUARD-GI-150', label: '150 cm', pricePaise: 10_000 }).returning();
    const o = await order({ email: 'buyer@example.in' }, [{ kind: 'product', variantId: variant.id }]);
    expect(await earlierOrdersFor(db, { variantIds: [variant.id], buyer: { email: 'BUYER@example.in' } })).toEqual([o.id]);
    expect(await earlierOrdersFor(db, { variantIds: [variant.id] })).toEqual([]);
    expect(await earlierOrdersFor(db, { variantIds: [variant.id], buyer: { email: 'someone@example.in' } })).toEqual([]);
  });
});

describe('what the gateway\'s answer allows', () => {
  const ref = (n: number) => ({ refType: 'sponsorship_application', refId: 8000 + n });

  it('no earlier attempt: a new payment starts, and the gateway is not asked', async () => {
    await order({}, [ref(1)]);
    const g = gateway({});
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(1)] } }, { lookup: g.lookup })).resolves.toBeUndefined();
    expect(g.asked).toEqual([]);
  });

  it('an attempt with no payment at all (the window was closed): a new payment starts', async () => {
    const a = await attempt(await order({}, [ref(2)]));
    const g = gateway({ [a.providerOrderId]: [] });
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(2)] } }, { lookup: g.lookup })).resolves.toBeUndefined();
    expect(g.asked).toEqual([a.providerOrderId]);
  });

  it('money taken or held: refused with the brief\'s words and the earlier reference', async () => {
    for (const [n, status] of [[3, 'captured'], [4, 'authorized']] as const) {
      const o = await order({}, [ref(n)]);
      const a = await attempt(o);
      const err = await refusal(assertNoPaymentInFlight(db, { keys: { refs: [ref(n)] } }, { lookup: gateway({ [a.providerOrderId]: [{ status: 'failed' }, { status }] }).lookup }));
      expect(isPaymentInFlightError(err), status).toBe(true);
      expect(err.code).toBe('payment_being_verified');
      expect(err.reason).toBe('taken');
      expect(err.orderNo).toBe(o.orderNo);
      expect(err.message).toBe(`${VERIFYING} Reference: ${o.orderNo}.`);
    }
  });

  it('a payment started minutes ago and not finished: refused; after half an hour: a new payment starts', async () => {
    const o = await order({}, [ref(5)]);
    const a = await attempt(o);
    const err = await refusal(assertNoPaymentInFlight(db, { keys: { refs: [ref(5)] } }, { lookup: gateway({ [a.providerOrderId]: [{ status: 'created', minutesAgo: 5 }] }).lookup }));
    expect(err?.reason).toBe('pending');
    expect(err.message).toContain(`Reference: ${o.orderNo}.`);
    expect(err.message).toContain('please do not pay again');
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(5)] } }, {
      lookup: gateway({ [a.providerOrderId]: [{ status: 'created', minutesAgo: PENDING_MINUTES + 1 }] }).lookup,
    })).resolves.toBeUndefined();
    // A gateway payment that does not say when it began is treated as recent.
    const undated = await refusal(assertNoPaymentInFlight(db, { keys: { refs: [ref(5)] } }, { lookup: gateway({ [a.providerOrderId]: [{ status: 'created', minutesAgo: null }] }).lookup }));
    expect(undated?.reason).toBe('pending');
  });

  it('only failed or refunded payments: a new payment starts', async () => {
    const a = await attempt(await order({}, [ref(6)]));
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(6)] } }, {
      lookup: gateway({ [a.providerOrderId]: [{ status: 'failed' }, { status: 'refunded' }] }).lookup,
    })).resolves.toBeUndefined();
  });

  it('a gateway that cannot answer is not an answer: refused', async () => {
    const o = await order({}, [ref(7)]);
    await attempt(o);
    const err = await refusal(assertNoPaymentInFlight(db, { keys: { refs: [ref(7)] } }, { lookup: async () => { throw new Error('timed out'); } }));
    expect(err?.reason).toBe('unchecked');
    expect(err.message).toContain(`reference ${o.orderNo}`);
    expect(err.message).toContain('Please do not pay again yet.');
  });

  it('a provider with nothing to ask (manual UPI) does not block', async () => {
    await attempt(await order({}, [ref(8)]), { provider: 'manual_upi' });
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(8)] } }, { lookup: async () => null })).resolves.toBeUndefined();
  });

  it('attempts the webhook already settled, and old attempts, are not asked about', async () => {
    const o = await order({}, [ref(9)]);
    await attempt(o, { status: 'failed' });
    await attempt(o, { status: 'captured' });
    await attempt(o, { createdAt: new Date(Date.now() - (LOOKBACK_DAYS + 1) * DAY) });
    const g = gateway({});
    await expect(assertNoPaymentInFlight(db, { keys: { refs: [ref(9)] } }, { lookup: g.lookup })).resolves.toBeUndefined();
    expect(g.asked).toEqual([]);
  });

  it('an order paid again on itself: its own earlier attempts are asked, each gateway order once', async () => {
    const o = await order({}, [{}]);
    const shared = `order_${crypto.randomBytes(6).toString('hex')}`;
    await attempt(o, { providerOrderId: shared });
    await attempt(o, { providerOrderId: shared });
    const g = gateway({ [shared]: [{ status: 'captured' }] });
    const err = await refusal(assertNoPaymentInFlight(db, { orderIds: [o.id] }, { lookup: g.lookup }));
    expect(err?.reason).toBe('taken');
    expect(g.asked).toEqual([shared]);
  });
});

describe('the Razorpay call, against a stand-in for its API', () => {
  it('without credentials on this deployment it asks nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await gatewayLookup('razorpay', 'order_NoKeys')).toBeNull();
    expect(await gatewayLookup('manual_upi', 'upi_1')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('GET /v1/orders/:id/payments, read into statuses and times, with a time limit', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_A1b2C3d4E5';
    process.env.RAZORPAY_KEY_SECRET = 'guard-test-secret';
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      entity: 'collection', count: 3,
      items: [
        { id: 'pay_A', entity: 'payment', status: 'failed', created_at: 1766550000 },
        { id: 'pay_B', entity: 'payment', status: 'captured', created_at: 1766550300 },
        { id: 'pay_C', entity: 'payment', status: 'something_new' },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    const found = await gatewayLookup('razorpay', 'order_Guard123');
    expect(found).toEqual([
      { status: 'failed', createdAt: new Date(1766550000 * 1000) },
      { status: 'captured', createdAt: new Date(1766550300 * 1000) },
      // A status Razorpay may add later reads as unfinished, never as settled.
      { status: 'created', createdAt: null },
    ]);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.razorpay.com/v1/orders/order_Guard123/payments');
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Basic /);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('a failed call refuses the new payment as unchecked', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_A1b2C3d4E5';
    process.env.RAZORPAY_KEY_SECRET = 'guard-test-secret';
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const o = await order({}, [{ refType: 'sponsorship_application', refId: 8100 }]);
    await attempt(o);
    const err = await refusal(assertNoPaymentInFlight(db, { keys: { refs: [{ refType: 'sponsorship_application', refId: 8100 }] } }));
    expect(err?.reason).toBe('unchecked');
  });
});

describe('a fee paid again (startFeePayment, the real path to the gateway)', () => {
  it('waits for an earlier payment Razorpay reports taken, and goes ahead once it failed', async () => {
    await ensureFeeMaster(db);
    const person = await createPerson(db, ctx, { fullName: 'Guard Fee Student', phone: '9876500077', email: 'guard.fee@example.in' } as any);
    const payer = { feeCode: 'training.online.standard.month', months: 1, name: 'Guard Fee Student', email: 'guard.fee@example.in', phone: '9876500077', personId: person.id };
    const first = await startFeePayment(db, payer);
    await beginPayment(db, first.orderId, { provider: 'razorpay', providerOrderId: 'order_GuardFirst', amountPaise: first.totalPaise, idempotencyKey: crypto.randomUUID() });

    process.env.RAZORPAY_KEY_ID = 'rzp_test_A1b2C3d4E5';
    process.env.RAZORPAY_KEY_SECRET = 'guard-test-secret';
    const answer = { items: [{ id: 'pay_G1', status: 'captured', created_at: Math.floor(Date.now() / 1000) - 120 }] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 })));
    const before = (await db.select().from(s.orders).where(eq(s.orders.personId, person.id))).length;
    const err = await refusal(startFeePayment(db, payer));
    expect(isPaymentInFlightError(err)).toBe(true);
    expect(err.message).toBe(`${VERIFYING} Reference: ${first.orderNo}.`);
    // Refused before an order number was taken.
    expect((await db.select().from(s.orders).where(eq(s.orders.personId, person.id))).length).toBe(before);

    answer.items[0].status = 'failed';
    const second = await startFeePayment(db, payer);
    expect(second.orderNo).not.toBe(first.orderNo);
  });
});

describe('every flow that opens a gateway order asks first', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  const before = (src: string, a: string, b: string) => src.indexOf(a) >= 0 && src.indexOf(b) >= 0 && src.indexOf(a) < src.indexOf(b);

  it('the flows that open a new order every time look for the same purchase', () => {
    const fees = read('src/db/public-fees.ts');
    expect(before(fees, 'await assertNoPaymentInFlight(db, { keys: { personId, feeCodes:', 'const order = await createOrder(db, null, { personId, buyerName: payer.name')).toBe(true);
    const renew = read('src/db/affiliation-payments.ts');
    expect(before(renew, "await assertNoPaymentInFlight(db, { keys: { refs: [{ refType: `charter_renewal:${unit.kind}`, refId: unit.id }] } });", 'affiliation renewal, one year')).toBe(true);
    const sponsor = read('src/db/sponsorship-applications.ts');
    expect(before(sponsor, "await assertNoPaymentInFlight(db, { keys: { refs: [{ refType: 'sponsorship_application', refId: app.id }] } });", "refType: 'sponsorship_application',\n")).toBe(true);
    const checkout = read('src/pages/api/payments/checkout.ts');
    expect(before(checkout, 'await assertNoPaymentInFlight(db(), { keys: {', 'const order = await createOrder(db(), null, {')).toBe(true);
    expect(checkout).toContain('buyer: { personId, email:');
  });

  it('the flows that pay the same order again ask about its own attempts', () => {
    const academy = read('src/pages/api/academy/[...action].ts');
    expect(before(academy, 'await assertNoPaymentInFlight(db(), { orderIds: [started.orderId] });', 'const providerOrder = await provider.createOrder({')).toBe(true);
    const shop = read('src/pages/api/shop/pay.ts');
    expect(before(shop, 'await assertNoPaymentInFlight(db(), { orderIds: [order.id] });', 'const providerOrder = await provider.createOrder({')).toBe(true);
  });

  it('each refusal reaches the payer as a 409 with the words and the reference', () => {
    for (const f of ['src/pages/api/payments/checkout.ts', 'src/pages/api/pay/fee.ts', 'src/pages/api/affiliate/renew.ts',
      'src/pages/api/sponsorship/confirm.ts', 'src/pages/api/academy/[...action].ts', 'src/pages/api/shop/pay.ts']) {
      expect(read(f), f).toMatch(/isPaymentInFlightError\(err\)\)\s*\{?\s*(return )?json\(\{ error: err\.message, code: err\.code, orderNo: err\.orderNo \}, 409\)/);
    }
  });

  it('Razorpay can be asked; the guard is named in the provider contract', () => {
    expect(read('src/lib/payments/provider.ts')).toContain('orderPayments?(providerOrderId: string): Promise<GatewayOrderPayment[]>;');
    expect(read('src/lib/payments/razorpay.ts')).toContain('`/orders/${encodeURIComponent(providerOrderId)}/payments`');
  });
});
