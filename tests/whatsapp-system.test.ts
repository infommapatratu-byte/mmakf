// The federation messaging system on WhatsApp, end to end against a real schema.
// No real message is ever sent: every send goes to a fake fetch, and with
// sending off (the default) nothing is even attempted.
//
// Maps to the acceptance tests in the brief (numbers in brackets): individual
// messages and profile matching [1,2], announcements to everyone / coaches /
// a state / a district [3-6], overdue fees and the reminder [7,8], one payment
// confirmation [9], scheduled and manual sends [10,11], WhatsApp commands
// [12], scope [13,14], an unauthorised command [15], opt-out [16], duplicate
// webhooks [17], failure and retry [18], an unapproved template [19],
// cancellation and reporting [21], history and audit [22].

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import {
  whatsappOutbox, whatsappMessages, whatsappTemplates, whatsappCampaigns, whatsappContacts, whatsappAutomations,
} from '../src/db/whatsapp.schema';
import { whatsappConfig } from '../src/lib/whatsapp';
import { handleWebhook, intentOf } from '../src/db/whatsapp';
import { createLinkCode, contactState, optIn } from '../src/db/whatsapp-contacts';
import { resolveAudience, parseSegment } from '../src/db/whatsapp-segments';
import { loadStandardTemplates } from '../src/db/whatsapp-templates';
import {
  previewCampaign, draftCampaign, sendCampaign, requestCampaignApproval, cancelCampaign, retryFailed, campaignDetail, TWO_PERSON_THRESHOLD,
} from '../src/db/whatsapp-campaigns';
import { processOutbox, outboxCounts, MAX_ATTEMPTS } from '../src/db/whatsapp-outbox';
import { enqueueAutomations, setAutomation } from '../src/db/whatsapp-automations';
import { createUser, grantRole, resolvePrincipal } from '../src/db/users';
import { approve } from '../src/lib/approvals';
import { legacyAdminPrincipal } from '../src/lib/rbac';

/** A membership end date that is always in the future when the suite runs. */
const A_YEAR_ON = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

const ENV = { WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_ACCESS_TOKEN: 'test-token-not-real', WHATSAPP_APP_SECRET: 'secret-not-real', WHATSAPP_VERIFY_TOKEN: 'v' };
const dry = whatsappConfig(ENV)!;
const live = whatsappConfig({ ...ENV, WHATSAPP_SEND_ENABLED: 'true' })!;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;

let seq = 0;
const inbound = (from: string, text: string, id = `wamid.SYS${++seq}`) => ({
  entry: [{ changes: [{ field: 'messages', value: { messages: [{ from, id, type: 'text', text: { body: text } }] } }] }],
});
const okFetch = (prefix = 'wamid.OUT') => {
  let n = 0;
  return vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `${prefix}${++n}` }] }), { status: 200 }));
};

describe('the WhatsApp federation messaging system', () => {
  let db: any;
  let state1: number, state2: number, district1: number, dojo1: number, eventId: number;
  let staffUser: number, clubUser: number, memberUser: number, approverUser: number;
  let memberPersonId: number;
  const staffCtx = async (userId: number) => {
    // Two-step sign-in set up: privileged roles hold nothing without it (src/db/mfa-accounts.ts).
    await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, userId));
    const [u] = await db.select().from(s.users).where(eq(s.users.id, userId));
    return { principal: await resolvePrincipal(db, userId, u.sessionEpoch ?? 0), reason: 'test', authority: 'user' } as any;
  };
  const lastOut = async (waId: string) => (await db.select().from(whatsappMessages).where(eq(whatsappMessages.waId, waId)))
    .filter((m: any) => m.direction === 'out').pop();

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    [{ id: state1 }] = await db.insert(s.stateUnits).values({ code: 'JH', name: 'Jharkhand', state: 'Jharkhand' } as any).returning();
    [{ id: state2 }] = await db.insert(s.stateUnits).values({ code: 'BR', name: 'Bihar', state: 'Bihar' } as any).returning();
    [{ id: district1 }] = await db.insert(s.districtUnits).values({ stateUnitId: state1, code: 'RNC', name: 'Ranchi', district: 'Ranchi' } as any).returning();
    [{ id: dojo1 }] = await db.insert(s.dojos).values({ code: 'RNC-HOMBU', name: 'Ranchi Hombu', stateUnitId: state1, districtUnitId: district1 } as any).returning();

    const person = async (fid: string, name: string, phone: string | null, place: { st?: number; di?: number; dj?: number }) => {
      const [p] = await db.insert(s.persons).values({
        federationId: fid, fullName: name, phone, status: 'active',
        stateUnitId: place.st ?? null, districtUnitId: place.di ?? null, dojoId: place.dj ?? null,
      }).returning();
      return p.id as number;
    };
    // A family on one number in Ranchi; a coach in Ranchi; an athlete in Bihar; one with no number.
    memberPersonId = await person('MMAKF-MEM-2026-000201', 'Ravi Kumar', '9876500001', { st: state1, di: district1, dj: dojo1 });
    const child = await person('MMAKF-MEM-2026-000202', 'Anya Kumar', '+91 98765 00001', { st: state1, di: district1, dj: dojo1 });
    const coach = await person('MMAKF-MEM-2026-000203', 'Coach Meena', '9876500003', { st: state1, di: district1, dj: dojo1 });
    const bihar = await person('MMAKF-MEM-2026-000204', 'Bihar Athlete', '9876500004', { st: state2 });
    await person('MMAKF-MEM-2026-000205', 'No Phone', null, { st: state1 });
    // Valid until a year from today, never a fixed date: the coach's ran to
    // 2026-11-20 and every segment count was one short from 21 November 2026.
    for (const pid of [memberPersonId, child, bihar]) {
      await db.insert(s.memberships).values({ personId: pid, category: 'athlete', validFrom: '2026-01-01', validTo: A_YEAR_ON, status: 'active' } as any);
    }
    await db.insert(s.memberships).values({ personId: coach, category: 'instructor', validFrom: '2026-01-01', validTo: A_YEAR_ON, status: 'active' } as any);
    const ops = await import('../src/db/operations.schema');
    await db.insert(ops.coachProfiles).values({ personId: coach, status: 'active' } as any);
    [{ id: eventId }] = await db.insert(s.competitionEvents).values({ code: 'JH-26', title: 'Jharkhand State Championship', kind: 'state_championship', status: 'published', startsOn: '2026-11-10', endsOn: '2026-11-11' } as any).returning();

    // Opt-ins: the family number and the coach. Bihar has not opted in.
    await optIn(db, '919876500001', 'office');
    await optIn(db, '919876500003', 'office');

    // Accounts: a national officer, a club administrator, a plain member, a second national approver.
    // Each account has two-step sign-in set up: a privileged role holds nothing
    // without it, on WhatsApp as on the web (src/db/mfa-accounts.ts).
    const mk = async (email: string, personId: number | null) => {
      const id = (await createUser(db, { email, password: 'correct horse battery staple 9', personId } as any)).id as number;
      await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, id));
      return id;
    };
    staffUser = await mk('officer@example.com', null);
    approverUser = await mk('approver@example.com', null);
    clubUser = await mk('club@example.com', null);
    memberUser = await mk('ravi@example.com', memberPersonId);
    await grantRole(db, sys, { userId: staffUser, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
    await grantRole(db, sys, { userId: approverUser, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
    await grantRole(db, sys, { userId: clubUser, role: 'DOJO_ADMIN', scopeType: 'dojo', scopeId: dojo1 });

    await loadStandardTemplates(db);
  }, 180_000);

  // ── Consent, linking, privacy [1, 2, 16, 17] ──────────────────────────
  it('STOP opts a number out at once; START opts it back in', async () => {
    await handleWebhook(db, dry, inbound('919876500009', 'STOP'));
    expect((await contactState(db, '919876500009')).optedOut).toBe(true);
    expect((await lastOut('919876500009')).body).toMatch(/will not send you updates/);
    await handleWebhook(db, dry, inbound('919876500009', 'start'));
    expect((await contactState(db, '919876500009')).optedIn).toBe(true);
  });

  it('a number links to an account only with a fresh one-time code from that account', async () => {
    const { code } = await createLinkCode(db, memberUser);
    await handleWebhook(db, dry, inbound('919876500001', 'LINK 000000'));
    expect((await lastOut('919876500001')).body).toMatch(/did not work/);
    await handleWebhook(db, dry, inbound('919876500001', `LINK ${code}`));
    const c = await contactState(db, '919876500001');
    expect(c.userId).toBe(memberUser);
    expect(c.optedIn).toBe(true);
    // Single use.
    await handleWebhook(db, dry, inbound('919876500002', `LINK ${code}`));
    expect((await contactState(db, '919876500002')).userId).toBeNull();
  });

  it('a linked family number sees fees for every record on it; nothing is ever opened by a typed member ID', async () => {
    await db.insert(s.orders).values({ orderNo: 'MMAKF-ORD-2026-000901', personId: memberPersonId, status: 'awaiting_payment', totalPaise: 150000 } as any);
    await handleWebhook(db, dry, inbound('919876500001', '1'));
    const out = await lastOut('919876500001');
    expect(out.body).toContain('MMAKF-ORD-2026-000901');
    expect(out.body).toContain('₹1,500.00');
    expect(intentOf('MMAKF-MEM-2026-000204')).toBe('menu');
  });

  it('a plain member cannot use the office desk [15]', async () => {
    await handleWebhook(db, dry, inbound('919876500001', 'ADMIN'));
    expect((await lastOut('919876500001')).body).toMatch(/for federation staff/);
  });

  it('Hindi: HINDI switches the desk, and a Devanagari message is answered in Hindi', async () => {
    await handleWebhook(db, dry, inbound('919876500001', 'HINDI'));
    await handleWebhook(db, dry, inbound('919876500001', 'menu'));
    expect((await lastOut('919876500001')).body).toMatch(/नंबर लिखकर उत्तर दें/);
    await handleWebhook(db, dry, inbound('919876500001', 'ENGLISH'));
    await handleWebhook(db, dry, inbound('919876500003', 'नमस्ते'));
    expect((await lastOut('919876500003')).body).toMatch(/नमस्ते/);
  });

  it('a duplicate webhook is a no-op [17]', async () => {
    const p = inbound('919876500003', 'hi', 'wamid.DUPLICATE');
    await handleWebhook(db, dry, p);
    const before = (await db.select().from(whatsappMessages)).length;
    expect(await handleWebhook(db, dry, p)).toMatchObject({ received: 0, duplicates: 1 });
    expect((await db.select().from(whatsappMessages)).length).toBe(before);
  });

  // ── Staff commands, scope [12, 13, 14] ─────────────────────────────────
  it('a linked national officer gets the office desk and can look up any member — and the lookup is audited', async () => {
    const { code } = await createLinkCode(db, staffUser);
    await handleWebhook(db, dry, inbound('919811100001', `LINK ${code}`));
    await handleWebhook(db, dry, inbound('919811100001', 'ADMIN'));
    expect((await lastOut('919811100001')).body).toMatch(/A4 MMAKF-MEM/);
    await handleWebhook(db, dry, inbound('919811100001', 'A4 MMAKF-MEM-2026-000204'));
    const out = await lastOut('919811100001');
    expect(out.body).toContain('Bihar Athlete');
    expect(out.body).not.toMatch(/9876500004/);   // no phone numbers leave
    const audit = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'person'), eq(s.auditEvents.action, 'export')));
    expect(audit.length).toBeGreaterThan(0);
  });

  it('a club administrator sees only their own club — another state\'s member reads as not within access [14]', async () => {
    const { code } = await createLinkCode(db, clubUser);
    await handleWebhook(db, dry, inbound('919822200001', `LINK ${code}`));
    await handleWebhook(db, dry, inbound('919822200001', 'A4 MMAKF-MEM-2026-000204'));
    expect((await lastOut('919822200001')).body).toMatch(/not within your access|No member/);
    await handleWebhook(db, dry, inbound('919822200001', 'A4 MMAKF-MEM-2026-000203'));
    expect((await lastOut('919822200001')).body).toContain('Coach Meena');
  });

  // ── Segments [3-6, 13] ─────────────────────────────────────────────────
  it('segments answer from the register, one message per family number, with every exclusion counted', async () => {
    const officer = (await staffCtx(staffUser)).principal;
    const all = await resolveAudience(db, officer, parseSegment({ kind: 'members_active' }));
    expect(all.people).toBe(4);                              // Ravi, Anya, Meena, Bihar athlete
    expect(all.eligible.map((r) => r.waId).sort()).toEqual(['919876500001', '919876500003']);
    expect(all.eligible.find((r) => r.waId === '919876500001')!.personIds).toHaveLength(2);   // the family
    expect(all.excluded).toMatchObject({ no_opt_in: 1, opted_out: 0 });                     // Bihar
    const coaches = await resolveAudience(db, officer, parseSegment({ kind: 'coaches' }));
    expect(coaches.eligible.map((r) => r.names[0])).toEqual(['Coach Meena']);
    const bihar = await resolveAudience(db, officer, parseSegment({ kind: 'everyone_placed', stateUnitId: state2 }));
    expect(bihar.people).toBe(1);
    const ranchi = await resolveAudience(db, officer, parseSegment({ kind: 'everyone_placed', districtUnitId: district1 }));
    expect(ranchi.people).toBe(3);
  });

  it('a club administrator\'s "everyone" is their own club only — no filter can widen it [13]', async () => {
    const club = (await staffCtx(clubUser)).principal;
    const a = await resolveAudience(db, club, parseSegment({ kind: 'everyone_placed', stateUnitId: state2 }));
    expect(a.people).toBe(0);
    const b = await resolveAudience(db, club, parseSegment({ kind: 'members_active' }));
    expect(b.people).toBe(3);
  });

  // ── Campaigns [3, 10, 11, 19, 21] ─────────────────────────────────────
  let campaignId: number;
  it('a draft freezes the count; sending must restate it; the preview shows the exact message', async () => {
    const ctx = await staffCtx(staffUser);
    const pv = await previewCampaign(db, ctx.principal, {
      segment: { kind: 'members_active' }, templateName: 'mmakf_announcement', language: 'en',
      variables: ['{name}', 'State championship entries open on 1 December', 'https://www.mmakf.in/events'],
    });
    expect(pv).toMatchObject({ eligible: 2, needsApproval: false });
    expect(pv.rendered).toMatch(/^Namaste Asha, a notice from the Modern Martial Arts Karate-Do Federation of India/);
    const c = await draftCampaign(db, ctx, {
      title: 'Championship notice', templateName: 'mmakf_announcement', language: 'en', segment: { kind: 'members_active' },
      variables: ['{name}', 'State championship entries open on 1 December', 'https://www.mmakf.in/events'],
    });
    campaignId = c.id;
    expect(c).toMatchObject({ status: 'draft', eligibleCount: 2, audienceCount: 4 });
    await expect(sendCampaign(db, ctx, c.id, { confirmedCount: 3, sendEnabled: false })).rejects.toMatchObject({ code: 'count_mismatch' });
  });

  it('live sending refuses a template Meta has not approved [19]', async () => {
    const ctx = await staffCtx(staffUser);
    await expect(sendCampaign(db, ctx, campaignId, { confirmedCount: 2, sendEnabled: true })).rejects.toMatchObject({ code: 'template_not_approved' });
  });

  it('sent: one message per number, personalised, paced through the outbox; Meta\'s statuses report delivery honestly', async () => {
    const ctx = await staffCtx(staffUser);
    await db.update(whatsappTemplates).set({ status: 'APPROVED' }).where(eq(whatsappTemplates.name, 'mmakf_announcement'));
    const res = await sendCampaign(db, ctx, campaignId, { confirmedCount: 2, sendEnabled: true });
    expect(res).toMatchObject({ queued: 2, scheduled: false });
    // A second send is refused; the dedupe key would refuse it anyway.
    await expect(sendCampaign(db, ctx, campaignId, { confirmedCount: 2, sendEnabled: true })).rejects.toMatchObject({ code: 'not_sendable' });
    const fetchSpy = okFetch('wamid.CAMP');
    const r = await processOutbox(db, live, { fetchImpl: fetchSpy as any });
    expect(r).toMatchObject({ sent: 2, failed: 0, campaignsCompleted: 1 });
    const bodies = fetchSpy.mock.calls.map((c: any) => JSON.parse(c[1].body));
    expect(bodies.every((b: any) => b.type === 'template' && b.template.name === 'mmakf_announcement')).toBe(true);
    // The family number gets "member"; the coach gets her first name.
    const names = bodies.map((b: any) => b.template.components[0].parameters[0].text).sort();
    expect(names).toEqual(['Coach', 'member']);
    expect((await outboxCounts(db, { campaignId })).delivered).toBe(0);   // accepted ≠ delivered
    await handleWebhook(db, live, { entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.CAMP1', status: 'delivered', recipient_id: '919876500001' }] } }] }] });
    expect((await outboxCounts(db, { campaignId })).delivered).toBe(1);
  });

  it('a number that says STOP after being queued is not written to', async () => {
    const ctx = await staffCtx(staffUser);
    const c = await draftCampaign(db, ctx, { title: 'Second', templateName: 'mmakf_announcement', language: 'en', segment: { kind: 'coaches' }, variables: ['{name}', 'Coaches meeting', 'https://www.mmakf.in'] });
    await sendCampaign(db, ctx, c.id, { confirmedCount: 1, sendEnabled: true });
    await handleWebhook(db, dry, inbound('919876500003', 'STOP'));
    const fetchSpy = okFetch();
    await processOutbox(db, live, { fetchImpl: fetchSpy as any });
    expect(fetchSpy).not.toHaveBeenCalled();
    const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.campaignId, c.id));
    expect(row).toMatchObject({ status: 'excluded', reason: 'opted_out' });
    await optIn(db, '919876500003', 'office');
  });

  it('a scheduled announcement waits for its time; cancelling stops what is still queued [10, 21]', async () => {
    const ctx = await staffCtx(staffUser);
    const c = await draftCampaign(db, ctx, { title: 'Later', templateName: 'mmakf_announcement', language: 'en', segment: { kind: 'members_active' }, variables: ['{name}', 'Later notice', 'https://www.mmakf.in'] });
    const at = new Date(Date.now() + 3 * 3_600_000);
    expect(await sendCampaign(db, ctx, c.id, { confirmedCount: 2, sendEnabled: true, scheduleAt: at })).toMatchObject({ scheduled: true });
    const fetchSpy = okFetch();
    await processOutbox(db, live, { fetchImpl: fetchSpy as any });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await db.select().from(whatsappCampaigns).where(eq(whatsappCampaigns.id, c.id)))[0].status).toBe('scheduled');
    expect(await cancelCampaign(db, ctx, c.id, 'wrong date')).toMatchObject({ stopped: 2 });
    expect((await outboxCounts(db, { campaignId: c.id })).cancelled).toBe(2);
  });

  it('a rate limit is retried with backoff and dead-lettered after the last attempt; retry puts failures back [18]', async () => {
    const ctx = await staffCtx(staffUser);
    const c = await draftCampaign(db, ctx, { title: 'Flaky', templateName: 'mmakf_announcement', language: 'en', segment: { kind: 'coaches' }, variables: ['{name}', 'x notice', 'https://www.mmakf.in'] });
    await sendCampaign(db, ctx, c.id, { confirmedCount: 1, sendEnabled: true });
    const limited = vi.fn(async () => new Response(JSON.stringify({ error: { code: 130429, message: 'Rate limit hit' } }), { status: 400 }));
    let now = new Date();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await processOutbox(db, live, { fetchImpl: limited as any, now });
      now = new Date(now.getTime() + 3 * 3_600_000);
    }
    const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.campaignId, c.id));
    expect(row).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    expect(row.reason).toMatch(/Rate limit/);
    expect(await retryFailed(db, ctx, c.id)).toMatchObject({ retried: 1 });
    const d = await campaignDetail(db, ctx.principal, c.id);
    expect(d.counts.queued).toBe(1);
  });

  it(`above ${TWO_PERSON_THRESHOLD} numbers it takes a second person, through the approvals engine`, async () => {
    const rows = Array.from({ length: TWO_PERSON_THRESHOLD + 1 }, (_, i) => ({
      federationId: `MMAKF-MEM-2026-1${String(i).padStart(5, '0')}`, fullName: `Bulk ${i}`, phone: `97${String(i).padStart(8, '0')}`, status: 'active', stateUnitId: state2,
    }));
    const people = await db.insert(s.persons).values(rows).returning({ id: s.persons.id, phone: s.persons.phone });
    for (const p of people) {
      await db.insert(s.memberships).values({ personId: p.id, category: 'athlete', validFrom: '2026-01-01', validTo: A_YEAR_ON, status: 'active' } as any);
    }
    await db.insert(whatsappContacts).values(people.map((p: any) => ({ waId: `91${p.phone}`, optedInAt: new Date(), optInSource: 'office' })));
    const ctx = await staffCtx(staffUser);
    const c = await draftCampaign(db, ctx, { title: 'Bihar circular', templateName: 'mmakf_announcement', language: 'en', segment: { kind: 'athletes', stateUnitId: state2 }, variables: ['{name}', 'Bihar circular', 'https://www.mmakf.in'] });
    expect(c.eligibleCount).toBe(TWO_PERSON_THRESHOLD + 1);
    await expect(sendCampaign(db, ctx, c.id, { confirmedCount: c.eligibleCount, sendEnabled: true })).rejects.toMatchObject({ code: 'approval_required' });
    const { requestId } = await requestCampaignApproval(db, ctx, c.id, 'Annual circular to Bihar athletes');
    // The requester cannot approve their own request.
    await expect(approve(db, ctx, requestId)).rejects.toBeTruthy();
    await approve(db, await staffCtx(approverUser), requestId);
    expect(await sendCampaign(db, ctx, c.id, { confirmedCount: c.eligibleCount, sendEnabled: true })).toMatchObject({ queued: TWO_PERSON_THRESHOLD + 1 });
  });

  // ── Automations [7, 8, 9] ─────────────────────────────────────────────
  it('automations are off until switched on; then the platform\'s own notices go out once, as templates', async () => {
    const ctx = await staffCtx(staffUser);
    const [ev] = await db.insert(s.domainEvents).values({ eventType: 'CERTIFICATE_ISSUED', entityType: 'certificate', entityId: '77', payload: {} } as any).returning();
    const [n] = await db.insert(s.notifications).values({ personId: memberPersonId, channel: 'in_app', title: 'Your certificate has been issued', body: 'Shodan, MMAKF-CERT-2026-000077', linkUrl: '/my/passport', domainEventId: ev.id }).returning();
    expect(await enqueueAutomations(db)).toMatchObject({ queued: 0 });
    await setAutomation(db, ctx, { eventKey: 'CERTIFICATE_ISSUED', enabled: true });
    expect(await enqueueAutomations(db)).toMatchObject({ queued: 1 });
    expect(await enqueueAutomations(db)).toMatchObject({ queued: 0 });   // idempotent
    const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.notificationId, n.id));
    expect(row).toMatchObject({ kind: 'automation', templateName: 'mmakf_update', waId: '919876500001' });
    expect(row.variables[1]).toContain('Your certificate has been issued');
  });

  it('a fee reminder quotes the order\'s own amount, weekly at most; a paid order gets one confirmation [7, 8, 9]', async () => {
    const ctx = await staffCtx(staffUser);
    await setAutomation(db, ctx, { eventKey: 'fee_reminder', enabled: true });
    await setAutomation(db, ctx, { eventKey: 'payment_receipt', enabled: true });
    await db.update(s.orders).set({ createdAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(s.orders.orderNo, 'MMAKF-ORD-2026-000901'));
    await enqueueAutomations(db);
    await enqueueAutomations(db);
    const reminders = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.kind, 'reminder'));
    expect(reminders).toHaveLength(1);
    expect(reminders[0].variables.slice(1, 4)).toEqual(['₹1,500.00', 'your order', 'MMAKF-ORD-2026-000901']);

    const [o] = await db.update(s.orders).set({ status: 'paid', paidAt: new Date() }).where(eq(s.orders.orderNo, 'MMAKF-ORD-2026-000901')).returning();
    await db.insert(s.notifications).values({ personId: memberPersonId, channel: 'in_app', title: 'Payment received', body: 'Thank you', dedupeKey: `receipt:order:${o.id}:in_app` } as any);
    await enqueueAutomations(db);
    await enqueueAutomations(db);
    const receipts = await db.select().from(whatsappOutbox).where(sql`${whatsappOutbox.dedupeKey} like 'receipt:%'`);
    expect(receipts).toHaveLength(1);
    // The official receipt template (communication policy, 14 November 2026):
    // the same receipt number and link as the email.
    expect(receipts[0]).toMatchObject({ templateName: 'mmakf_receipt' });
  });

  it('only a national account may switch automations', async () => {
    await expect(setAutomation(db, await staffCtx(clubUser), { eventKey: 'fee_reminder', enabled: false })).rejects.toMatchObject({ code: 'national_only' });
    expect((await db.select().from(whatsappAutomations).where(eq(whatsappAutomations.eventKey, 'fee_reminder')))[0].enabled).toBe(true);
  });
});

describe('wired', () => {
  it('the cron runs automations and the outbox; the pages and APIs exist', () => {
    const cron = readFileSync('src/pages/api/cron/notify.ts', 'utf8');
    expect(cron).toContain("step(report, 'whatsappAutomations'");
    expect(cron).toContain("step(report, 'whatsappOutbox'");
    for (const f of ['src/pages/admin/whatsapp.astro', 'src/pages/admin/whatsapp/campaigns.astro', 'src/pages/admin/whatsapp/templates.astro',
      'src/pages/admin/whatsapp/automations.astro', 'src/pages/api/admin/whatsapp.ts', 'src/pages/api/my/whatsapp.ts']) {
      expect(() => readFileSync(f), f).not.toThrow();
    }
    expect(readFileSync('src/pages/my/index.astro', 'utf8')).toContain('<WhatsAppLink');
  });
});
