// The communication policy (owner's brief, 14 November 2026): WhatsApp first,
// email reserved. Against every migration, with every transport mocked: no
// real email or WhatsApp message is sent by this suite.
//
//   · routine notices are not emailed (the quota is kept), unless the member
//     asked for routine email; formal ones are, as high priority;
//   · the daily email quota: formal mail first and from the reserve, the rest
//     waits, still queued — and waiting mail holds up nothing else; a direct
//     email (sign-in details, a shop answer) is held to it and counted in it;
//   · the shop's one unpaid-order reminder waits as low priority;
//   · a formal message that fails becomes a task for the office, once;
//   · the receipt: the same receipt number and secure link in the email and in
//     the WhatsApp message;
//   · the WhatsApp automations switched on to match the policy in one step;
//   · what to bring to a class or a competition, linked to the shop.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq, isNotNull } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { publish } from '../src/lib/domain-events';
import { notifyForEvent, queueEmailForEssentialNotifications, deliverQueued, emailQuota, emailsSentToday, sendEmailNow } from '../src/lib/notifications';
import { policyTable } from '../src/db/comms-report';
import { sendReminder } from '../src/db/shop-merch';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { COMMS_POLICY, commsRule, emailAllowed, ROUTINE_EMAIL_TOPIC, WHATSAPP_KEYS } from '../src/lib/comms-policy';
import { queuePaymentReceipt, receiptLink } from '../src/lib/receipts';
import { applyCommsPolicy, enqueueAutomations, listAutomations } from '../src/db/whatsapp-automations';
import { whatsappOutbox } from '../src/db/whatsapp.schema';
import { tasks } from '../src/db/operations.schema';
import { bringText, contextFor, recommendFor } from '../src/lib/class-essentials';
import { allShopProducts } from '../src/db/shop-categories';

process.env.DATABASE_URL = 'postgresql://comms-policy-test/pglite';
let db: any;
const ctx = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
const office = { principal: { userId: null, label: 'Test office', bindings: [{ role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null }] } } as any;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
}, 120_000);

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.EMAIL_DAILY_QUOTA;
  delete process.env.EMAIL_FROM;
  delete process.env.EMAIL_PROVIDER_URL;
});

describe('the policy itself', () => {
  it('routine is WhatsApp only, formal is WhatsApp and email, account is email', () => {
    expect(commsRule('CLASS_SESSION_CANCELLED')).toMatchObject({ cls: 'routine', whatsapp: true, email: false });
    expect(commsRule('fee_due_soon')).toMatchObject({ cls: 'routine', email: false });
    expect(commsRule('payment_receipt')).toMatchObject({ cls: 'formal', whatsapp: true, email: true, priority: 'high' });
    expect(commsRule('CERTIFICATE_ISSUED')).toMatchObject({ cls: 'formal', email: true });
    expect(commsRule('password_reset')).toMatchObject({ cls: 'account', whatsapp: false, email: true, waCategory: 'AUTHENTICATION' });
    // Anything unclassified can never spend the email quota by default.
    expect(commsRule('SOMETHING_NEW')).toMatchObject({ cls: 'routine', email: false });
    expect(emailAllowed('SCHEDULE_PUBLISHED')).toBe(false);
    expect(emailAllowed('SCHEDULE_PUBLISHED', { routineEmail: true })).toBe(true);
    expect(commsRule('announcement').waCategory).toBe('MARKETING');
    expect(WHATSAPP_KEYS).not.toContain('announcement');
    // Letters to applicants and institutions, who have no account and no
    // WhatsApp: email only, formal and first; a routine notice to them is last.
    expect(commsRule('application_received')).toMatchObject({ cls: 'formal', whatsapp: false, email: true, priority: 'high' });
    expect(commsRule('booking_reminder')).toMatchObject({ cls: 'routine', email: true, priority: 'low' });
    expect(policyTable().find((p) => p.key === 'application_received')!.channels).toEqual(['email']);
    expect(policyTable().find((p) => p.key === 'payment_receipt')!.channels).toEqual(['in-app', 'WhatsApp', 'email']);
    expect(policyTable().find((p) => p.key === 'fee_due_soon')!.channels).toEqual(['in-app', 'WhatsApp']);
    expect(WHATSAPP_KEYS).not.toContain('application_received');
    expect(Object.values(COMMS_POLICY).every((r) => ['UTILITY', 'AUTHENTICATION', 'MARKETING'].includes(r.waCategory))).toBe(true);
  });
});

describe('email follows the policy', () => {
  it('a formal notice is emailed as high priority; a routine one is not, unless the member asked', async () => {
    const [person] = await db.insert(s.persons).values({ federationId: 'MMAKF-A-2026-91001', fullName: 'Learner Two', email: 'two@example.com' }).returning();
    const [user] = await db.insert(s.users).values({ email: 'two@example.com', passwordHash: 'x', personId: person.id }).returning();
    await publish(db, { eventType: 'CERTIFICATE_ISSUED', entityType: 'certificate', entityId: '501', payload: { personId: person.id, certificateId: 501 } });
    await publish(db, { eventType: 'MEMBERSHIP_EXPIRING', entityType: 'membership', entityId: '601', payload: { personId: person.id } });
    for (const ev of await db.select().from(s.domainEvents)) await notifyForEvent(db, ctx, ev);
    await queueEmailForEssentialNotifications(db);
    const emails = async () => db.select({ title: s.notifications.title, priority: s.notifications.priority, eventType: s.domainEvents.eventType })
      .from(s.notifications).innerJoin(s.domainEvents, eq(s.domainEvents.id, s.notifications.domainEventId))
      .where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.personId, person.id)));
    expect((await emails()).map((e: any) => [e.eventType, e.priority])).toEqual([['CERTIFICATE_ISSUED', 'high']]);
    // The member asks for routine email too: now the renewal reminder is emailed, as low priority.
    await db.insert(s.notificationPreferences).values({ userId: user.id, topic: ROUTINE_EMAIL_TOPIC, channelEmail: true });
    await queueEmailForEssentialNotifications(db);
    expect((await emails()).map((e: any) => [e.eventType, e.priority]).sort()).toEqual([['CERTIFICATE_ISSUED', 'high'], ['MEMBERSHIP_EXPIRING', 'low']]);
  });

  it('the daily quota: formal mail first and from the reserve; the rest waits, still queued', async () => {
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    process.env.EMAIL_DAILY_QUOTA = '3';
    expect(emailQuota()).toEqual({ limit: 3, reserve: 1 });
    const sent: string[] = [];
    globalThis.fetch = vi.fn(async (_u: any, init: any) => { sent.push(JSON.parse(init.body).subject); return new Response('{}', { status: 200 }); }) as any;
    const row = (title: string, priority: string) => ({ channel: 'email', title, body: 'b', recipientEmail: 'x@example.com', priority, status: 'queued' });
    await db.insert(s.notifications).values([row('Reminder A', 'low'), row('Reminder B', 'low'), row('Receipt', 'high'), row('Reminder C', 'low')]);
    const r = await deliverQueued(db, 50);
    // The receipt goes first even though it was queued third; then one
    // reminder; the last two wait because only the reserve is left.
    expect(sent).toEqual(['Receipt', 'Reminder A']);
    expect(r.deferredQuota).toBe(2);
    const waiting = await db.select().from(s.notifications).where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'queued')));
    expect(waiting.map((w: any) => w.title).sort()).toEqual(['Reminder B', 'Reminder C']);
  });

  it('a day with no email left holds up nothing else: the waiting mail is not even selected', async () => {
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    await db.update(s.notifications).set({ status: 'sent' }).where(eq(s.notifications.status, 'queued'));
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    process.env.EMAIL_DAILY_QUOTA = '1';
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as any;
    // Today's one email has gone already.
    await db.insert(s.notifications).values({ channel: 'email', title: 'Sent earlier', body: 'b', recipientEmail: 'x@example.com', status: 'sent', sentAt: new Date() });
    const letter = (title: string) => ({ channel: 'email', title, body: 'b', recipientEmail: 'x@example.com', priority: 'normal', status: 'queued' });
    await db.insert(s.notifications).values([letter('Letter 1'), letter('Letter 2'), letter('Letter 3'), letter('Letter 4')]);
    const [inApp] = await db.insert(s.notifications).values({ channel: 'in_app', title: 'Your class moved', body: 'b', status: 'queued' }).returning();
    // A page of two: were the waiting letters selected, they would fill it and the in-app notice would never go.
    const r = await deliverQueued(db, 2);
    expect(r.deferredQuota).toBe(4);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    const [after] = await db.select().from(s.notifications).where(eq(s.notifications.id, inApp.id));
    expect(after.status).toBe('sent');
  });

  it('a direct email is held to the quota and counted in it, keeping neither the text nor the address', async () => {
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    process.env.EMAIL_DAILY_QUOTA = '3';
    const sent: string[] = [];
    globalThis.fetch = vi.fn(async (_u: any, init: any) => { sent.push(JSON.parse(init.body).subject); return new Response('{}', { status: 200 }); }) as any;
    const answer = { db, priority: 'normal' as const, label: 'Shop: the answer to a question' };
    expect((await sendEmailNow('a@example.com', 'Answer one', 't', answer)).sent).toBe(true);
    expect((await sendEmailNow('a@example.com', 'Answer two', 't', answer)).sent).toBe(true);
    // Only the reserve is left: the next answer waits; an account message still goes.
    const refused = await sendEmailNow('a@example.com', 'Answer three', 't', answer);
    expect(refused).toMatchObject({ sent: false });
    expect(refused.reason).toMatch(/allowance/);
    expect((await sendEmailNow('new@example.com', 'Your MMAKF account', 'one-time password 1234', { db, priority: 'high', label: 'Sign-in details for a new account' })).sent).toBe(true);
    expect(sent).toEqual(['Answer one', 'Answer two', 'Your MMAKF account']);
    expect(await emailsSentToday(db)).toBe(3);
    const rows = await db.select().from(s.notifications).where(eq(s.notifications.template, 'direct'));
    expect(rows.map((x: any) => x.title)).toContain('Sign-in details for a new account');
    expect(rows.every((x: any) => x.recipientEmail == null && !/password|1234/.test(x.body))).toBe(true);
  });

  it("the buyer's one unpaid-order reminder waits in the email queue as low priority", async () => {
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    const [v] = await db.select({ id: s.productVariants.id }).from(s.productVariants)
      .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
      .where(isNotNull(s.products.shopCategory)).limit(1);
    const [order] = await db.insert(s.orders).values({ orderNo: 'MMAKF-ORD-T-92', status: 'awaiting_payment', subtotalPaise: 100, totalPaise: 100, currency: 'INR', email: 'buyer@example.com', buyerName: 'Ravi Kumar', reminderConsent: true }).returning();
    await db.insert(s.orderLines).values({ orderId: order.id, kind: 'product', variantId: v.id, description: 'Karate-Gi (150 cm)', quantity: 1, unitPricePaise: 100, totalPaise: 100 });
    expect(await sendReminder(db, order)).toBe(true);
    expect(await sendReminder(db, order)).toBe(false);   // claimed: never twice
    const [mail] = await db.select().from(s.notifications).where(eq(s.notifications.dedupeKey, `shop-reminder:${order.id}`));
    expect(mail).toMatchObject({ channel: 'email', priority: 'low', status: 'queued', recipientEmail: 'buyer@example.com', template: 'shop_order_unpaid' });
    expect(mail.body).toContain('MMAKF-ORD-T-92');
  });

  it('a formal email that fails becomes one task for the office', async () => {
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 503 })) as any;
    const [n] = await db.insert(s.notifications).values({ channel: 'email', title: 'Your receipt', body: 'b', recipientEmail: 'x@example.com', priority: 'high', status: 'queued' }).returning();
    await deliverQueued(db, 10);
    await deliverQueued(db, 10);
    const raised = await db.select().from(tasks).where(eq(tasks.idempotencyKey, `comms:notification:${n.id}`));
    expect(raised).toHaveLength(1);
    expect(raised[0].title).toMatch(/could not be sent/);
  });

  it('a formal WhatsApp message that fails becomes one task too; a routine one does not', async () => {
    const { enqueue, applyOutboxStatus } = await import('../src/db/whatsapp-outbox');
    await enqueue(db, { kind: 'automation', waId: '919876500111', templateName: 'mmakf_payment_received', language: 'en', variables: ['Asha', '₹1.00', 'Belt', 'MMAKF-ORD-T-93'], dedupeKey: 'test-formal-wa' });
    await enqueue(db, { kind: 'automation', waId: '919876500111', templateName: 'mmakf_update', language: 'en', variables: ['Asha', 'Your class moved', 'https://www.mmakf.in/my'], dedupeKey: 'test-routine-wa' });
    const [formal] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.dedupeKey, 'test-formal-wa'));
    const [routine] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.dedupeKey, 'test-routine-wa'));
    await db.update(whatsappOutbox).set({ status: 'sent', waMessageId: 'wamid.formal' }).where(eq(whatsappOutbox.id, formal.id));
    await db.update(whatsappOutbox).set({ status: 'sent', waMessageId: 'wamid.routine' }).where(eq(whatsappOutbox.id, routine.id));
    // Meta reports both as failed, the formal one twice.
    await applyOutboxStatus(db, 'wamid.formal', 'failed', 'Message undeliverable');
    await applyOutboxStatus(db, 'wamid.formal', 'failed', 'Message undeliverable');
    await applyOutboxStatus(db, 'wamid.routine', 'failed', 'Message undeliverable');
    const raised = await db.select().from(tasks).where(eq(tasks.idempotencyKey, `comms:whatsapp:${formal.id}`));
    expect(raised).toHaveLength(1);
    expect(raised[0].title).toMatch(/formal WhatsApp message/);
    expect(await db.select().from(tasks).where(eq(tasks.idempotencyKey, `comms:whatsapp:${routine.id}`))).toHaveLength(0);
  });
});

describe('the receipt: one number, one link, both channels', () => {
  it('the email and the WhatsApp message carry the same receipt number and secure link', async () => {
    const [person] = await db.insert(s.persons).values({ federationId: 'MMAKF-A-2026-91002', fullName: 'Asha Kumari', email: 'asha@example.com', phone: '+91 98765 43210' }).returning();
    const [order] = await db.insert(s.orders).values({ orderNo: 'MMAKF-ORD-T-91', personId: person.id, status: 'paid', subtotalPaise: 450000, totalPaise: 450000, currency: 'INR', email: 'asha@example.com', buyerName: 'Asha Kumari', paidAt: new Date() }).returning();
    await db.insert(s.orderLines).values({ orderId: order.id, kind: 'product', description: 'General Practice Karate-Gi — Single', quantity: 1, unitPricePaise: 450000, totalPaise: 450000 });
    const [invoice] = await db.insert(s.invoices).values({ orderId: order.id, invoiceNo: 'MMAKF/2026/09001', snapshot: { orderNo: order.orderNo, totalPaise: 450000 }, verifyToken: 'tok-123' }).returning();
    await queuePaymentReceipt(db, order.id);
    const [mail] = await db.select().from(s.notifications).where(eq(s.notifications.dedupeKey, `receipt:order:${order.id}:email`));
    const link = receiptLink(invoice);
    expect(link).toBe('https://www.mmakf.in/receipt/MMAKF%2F2026%2F09001?t=tok-123');
    expect(mail.body).toContain('MMAKF/2026/09001');
    expect(mail.body).toContain(link);
    expect(mail.priority).toBe('high');

    const r = await applyCommsPolicy(db, office);
    expect(r.switchedOn).toBeGreaterThan(5);
    const autos = await listAutomations(db);
    expect(autos.find((a: any) => a.key === 'payment_receipt')).toMatchObject({ enabled: true, templateName: 'mmakf_receipt' });
    expect(autos.find((a: any) => a.key === 'CLASS_SESSION_CANCELLED')).toMatchObject({ enabled: true });

    await enqueueAutomations(db);
    const [wa] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.templateName, 'mmakf_receipt'));
    expect(wa.variables).toEqual(['Asha', '₹4,500.00', 'General Practice Karate-Gi — Single', 'MMAKF/2026/09001', link]);
    // Enqueued, not sent: the outbox checks the member's opt-in and Meta's approval before anything leaves.
    expect(wa.status).toBe('queued');
  });
});

describe('what to bring', () => {
  it('names the right things for the class or event, and finds them in the shop', async () => {
    expect(contextFor({ code: 'womens-self-defence.onsite.batch.month', title: "Women's Self-Defence" })).toBe('self-defence');
    expect(contextFor({ code: 'wkf.online.batch.month', title: 'WKF Performance' })).toBe('competition');
    expect(contextFor({ code: 'grading.kyu.yellow' })).toBe('grading');
    expect(contextFor({ code: 'training.online.standard.month' })).toBe('online-class');
    const products = await allShopProducts(db);
    const kumite = recommendFor('kumite', products as any);
    const mouth = kumite.find((r) => /gum shield/.test(r.item))!;
    // No single mouthguard is sold yet, so the kit that contains one is offered.
    expect(mouth.product).toMatchObject({ how: 'in-kit' });
    expect(kumite.find((r) => /karate-gi/.test(r.item))!.product).toMatchObject({ href: '/shop/karate-gi/karate-gi' });
    // Once the office sells a water bottle and tags it, that is what is offered.
    const water = recommendFor('karate-class', [...(products as any), { id: 999, name: 'Water bottle', slug: 'water-bottle', category: 'practice-kit', tags: ['water-bottle'], photos: [], bom: [], fromPaise: 40000, variants: [{ pricePaise: 40000 }], ready: true }]).find((r) => /water/.test(r.item))!;
    expect(water.product).toMatchObject({ name: 'Water bottle', how: 'own' });
    // An athlete is never sent to a referee's kit, nor an official to an athlete's.
    const athlete = recommendFor('competition', products as any).filter((r) => r.product?.how === 'in-kit');
    expect(athlete.length).toBeGreaterThan(0);
    for (const r of athlete) expect(r.product!.href).not.toMatch(/referee/);
    expect(recommendFor('competition', products as any).find((r) => /competition belts/.test(r.item))!.product).toMatchObject({ how: 'in-kit' });
    const official = recommendFor('officiating', products as any).filter((r) => r.product?.how === 'in-kit');
    expect(official.length).toBeGreaterThan(0);
    for (const r of official) expect(r.product!.href).toMatch(/^\/shop\/referee-judge-kits\//);
    // Everyday things: one's own is fine, and the page does not price a kit against a water bottle.
    const everyday = recommendFor('self-defence', products as any).filter((r) => r.everyday);
    expect(everyday.map((r) => r.item)).toEqual(['A water bottle', 'A towel']);
    const page = readFileSync('src/components/WhatToBring.astro', 'utf8');
    expect(page).toContain('Your own is fine. Also comes in the');
    // The guides are linked only once a reviewer has approved one.
    expect(page).toContain('(await publishedGuides(db())).size > 0');
    // The reminders carry the same list, in one line.
    expect(bringText('karate-class')).toBe('A karate-gi and the belt of your grade; a water bottle; a towel');
    expect(contextFor({ title: 'State selection trial' })).toBe('competition');
  });
});

describe('WhatsApp never sends a backlog late', () => {
  it('nothing is queued while WhatsApp is not connected', () => {
    expect(readFileSync('src/pages/api/cron/notify.ts', 'utf8')).toContain('whatsappConfig() ? enqueueAutomations(db())');
  });

  it('a notice two days stale is dropped; a receipt is still judged as ever', async () => {
    const { enqueue, processOutbox } = await import('../src/db/whatsapp-outbox');
    const { whatsappConfig } = await import('../src/lib/whatsapp');
    // Connected but not sending (dry run): no request can leave this test.
    const cfg = whatsappConfig({ WHATSAPP_PHONE_NUMBER_ID: '100', WHATSAPP_ACCESS_TOKEN: 'test-token', WHATSAPP_APP_SECRET: 'test-secret' } as any)!;
    expect(cfg.sendEnabled).toBe(false);
    await enqueue(db, { kind: 'automation', waId: '919876500222', templateName: 'mmakf_update', language: 'en', variables: ['Asha', 'Your class moved', 'https://www.mmakf.in/my'], dedupeKey: 'stale-routine' });
    await enqueue(db, { kind: 'automation', waId: '919876500222', templateName: 'mmakf_payment_received', language: 'en', variables: ['Asha', '₹1.00', 'Belt', 'MMAKF-ORD-T-94'], dedupeKey: 'stale-receipt' });
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3_600_000);
    for (const key of ['stale-routine', 'stale-receipt']) await db.update(whatsappOutbox).set({ createdAt: threeDaysAgo }).where(eq(whatsappOutbox.dedupeKey, key));
    await processOutbox(db, cfg);
    const [routine] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.dedupeKey, 'stale-routine'));
    const [receipt] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.dedupeKey, 'stale-receipt'));
    expect(routine).toMatchObject({ status: 'excluded', reason: 'stale' });
    expect(receipt.reason).not.toBe('stale');
  });
});

describe('mail problems are explained, alerted and recovered', () => {
  it('a mail server refusal becomes words that name the setting to change', async () => {
    const { explainSmtpError } = await import('../src/lib/notifications');
    const auth = explainSmtpError({ code: 'EAUTH', responseCode: 535, message: 'Invalid login: 535 5.7.8 Error: authentication failed: (reason unavailable)' });
    expect(auth.config).toBe(true);
    expect(auth.text).toMatch(/SMTP_USER or SMTP_PASS/);
    expect(auth.text).toMatch(/smtpout\.secureserver\.net/);
    expect(explainSmtpError({ code: 'ECONNECTION', message: 'connect ECONNREFUSED 1.2.3.4:465' }).text).toMatch(/SMTP_HOST and SMTP_PORT/);
    expect(explainSmtpError({ responseCode: 553, message: '553 Sender address rejected: not owned by user' }).text).toMatch(/EMAIL_FROM/);
    expect(explainSmtpError({ responseCode: 550, message: '550 5.1.1 User unknown' })).toMatchObject({ config: false });
  });

  it('email that failed only because of the mailbox setting goes again once the mailbox accepts a sign-in, and nothing else does', async () => {
    const { retryConfigFailures } = await import('../src/lib/notifications');
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    const row = (title: string, failureReason: string) => ({ channel: 'email', title, body: 'b', recipientEmail: 'x@example.com', status: 'failed', failureReason });
    await db.insert(s.notifications).values([
      row('Receipt during the outage', 'SMTP: Invalid login: 535 5.7.8 Error: authentication failed: (reason unavailable)'),
      row('Wrong address', "The recipient's address was refused; check it is spelt correctly. (550 User unknown)"),
    ]);
    // The mailbox still refuses: nothing moves.
    expect(await retryConfigFailures(db, { verify: async () => ({ ok: false }) })).toEqual({ checked: true, requeued: 0 });
    // Corrected: only the outage's email is queued again.
    expect(await retryConfigFailures(db, { verify: async () => ({ ok: true }) })).toEqual({ checked: true, requeued: 1 });
    const queued = await db.select().from(s.notifications).where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'queued')));
    expect(queued.map((q: any) => q.title)).toEqual(['Receipt during the outage']);
    // Nothing left to retry: no mailbox sign-in is attempted at all.
    expect(await retryConfigFailures(db, { verify: async () => { throw new Error('should not be asked'); } })).toEqual({ checked: false, requeued: 0 });
  });

  it('a wrong mailbox setting puts one task in front of the office that day', async () => {
    await db.delete(s.notifications).where(eq(s.notifications.channel, 'email'));
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = '1'; process.env.SMTP_USER = 'admin@mmakf.in'; process.env.SMTP_PASS = 'wrong';
    try {
      await db.insert(s.notifications).values([
        { channel: 'email', title: 'One', body: 'b', recipientEmail: 'x@example.com', status: 'queued' },
        { channel: 'email', title: 'Two', body: 'b', recipientEmail: 'y@example.com', status: 'queued' },
      ]);
      await deliverQueued(db, 10);
      const failed = await db.select().from(s.notifications).where(and(eq(s.notifications.channel, 'email'), eq(s.notifications.status, 'failed')));
      expect(failed).toHaveLength(2);
      expect(failed[0].failureReason).toMatch(/could not be reached/);
      const raised = (await db.select().from(tasks)).filter((t: any) => String(t.idempotencyKey).startsWith('comms:email-config:'));
      expect(raised).toHaveLength(1);
      expect(raised[0].title).toMatch(/mailbox setting/);
    } finally {
      for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
    }
  }, 60_000);
});
