// Requests to delete, correct or restrict personal data (src/db/data-requests.ts,
// www.mmakf.in/data-deletion, /admin/data-requests). Owner's Meta app brief,
// 24 November 2026: a working request mechanism, an identity check, status
// updates, office tools to verify, decide, track, record what is kept and why,
// and confirm completion — and "do not automatically delete financial,
// competition, safeguarding or statutory records".
//
// No email leaves: the mailbox is not configured in tests, so every send is
// recorded in the request's history as not sent.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import {
  submitDataRequest, sendReceivedEmail, receivedEmail, findByCode, openByLink, withdrawRequest, publicView,
  listDataRequests, dataRequestDetail, verifyRequester, linkMemberRecord, decideRequest, addRetention, logStep, completeRequest,
  DataRequestError,
} from '../src/db/data-requests';
import type { Principal } from '../src/lib/rbac';

const admin: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const shared: Principal = { userId: null as any, label: 'shared office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;
const GOOD = { kind: 'account_deletion', name: 'Asha Test', email: 'Asha@Example.test', phone: '90000 00001', declaration: 'yes' };

let db: any;
let personId = 0;
let memberRef = '';

beforeAll(async () => {
  delete process.env.SMTP_PASS;
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  await db.insert(s.users).values([{ id: 1, email: 'admin@example.test' }, { id: 3, email: 'comp@example.test' }]);
  const p = await createPerson(db, ctx(), { fullName: 'Asha Test', email: 'asha@example.test', phone: '+91 90000-00001' } as any);
  personId = p.id;
  memberRef = p.federationId;
}, 120_000);

describe('making a request', () => {
  it('refuses what it cannot act on, and robots', async () => {
    await expect(submitDataRequest(db, { ...GOOD, kind: 'everything' })).rejects.toMatchObject({ code: 'kind' });
    await expect(submitDataRequest(db, { ...GOOD, email: 'not-an-email' })).rejects.toMatchObject({ code: 'email' });
    await expect(submitDataRequest(db, { ...GOOD, declaration: '' })).rejects.toMatchObject({ code: 'declaration' });
    await expect(submitDataRequest(db, { ...GOOD, kind: 'correction' })).rejects.toMatchObject({ code: 'details' });
    await expect(submitDataRequest(db, { ...GOOD, actingFor: 'child' })).rejects.toMatchObject({ code: 'subject' });
    await expect(submitDataRequest(db, { ...GOOD, phone: '123' })).rejects.toMatchObject({ code: 'phone' });
    await expect(submitDataRequest(db, { ...GOOD, website: 'http://spam.example' })).rejects.toBeInstanceOf(DataRequestError);
    expect(await db.select().from(s.dataRequests)).toEqual([]);
  });

  it('gives a reference, emails the private link, and keeps only a hash of the code', async () => {
    const r = await submitDataRequest(db, { ...GOOD, memberRef: memberRef.toLowerCase() }, { ip: '203.0.113.9' });
    expect(r.ref).toMatch(/^MMAKF-DRQ-\d{4}-000001$/);
    expect(r.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const [row] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, r.id));
    expect(JSON.stringify(row)).not.toContain(r.code);
    expect(JSON.stringify(row)).not.toContain('203.0.113.9');
    expect(row).toMatchObject({ requesterEmail: 'asha@example.test', requesterPhone: '9000000001', memberRef, status: 'received' });
    const mail = receivedEmail(row, r.code);
    expect(mail.text).toContain(`https://www.mmakf.in/data-deletion/status?ref=${r.ref}&code=${r.code}`);
    // No mailbox in tests: nothing is sent, and the history says so.
    expect(await sendReceivedEmail(db, r.id, r.code)).toMatchObject({ sent: false });
    const [after] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, r.id));
    expect(after.history.at(-1)).toMatchObject({ public: false, event: expect.stringMatching(/^Email not sent/) });
  });
});

describe('the requester\'s link', () => {
  it('opens only with the right code, confirms the email the first time, and shows no office note', async () => {
    const r = await submitDataRequest(db, { ...GOOD, kind: 'correction', details: 'My date of birth is wrong: it is 2001-02-03.' });
    expect(await findByCode(db, r.ref, 'AAAA-BBBB-CCCC')).toBeNull();
    expect(await findByCode(db, 'MMAKF-DRQ-2026-999999', r.code)).toBeNull();
    expect(await findByCode(db, r.ref, r.code.toLowerCase().replace(/-/g, ' '))).not.toBeNull();
    const v = await openByLink(db, r.ref, r.code);
    expect(v).toMatchObject({ status: 'received', emailConfirmed: true, canWithdraw: true });
    expect(v!.history.map((h) => h.event)).toEqual(['Request received', 'Email address confirmed by the emailed link']);
    const again = await openByLink(db, r.ref, r.code);
    expect(again!.history.filter((h) => h.event.startsWith('Email address confirmed'))).toHaveLength(1);
    // Withdrawing closes it; a closed request cannot be withdrawn again.
    const w = await withdrawRequest(db, r.ref, r.code);
    expect(w).toMatchObject({ status: 'withdrawn', canWithdraw: false });
    await expect(withdrawRequest(db, r.ref, r.code)).rejects.toMatchObject({ code: 'closed' });
    await expect(withdrawRequest(db, r.ref, 'WRONG-CODE-0000')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the office', () => {
  it('reads with person:read_pii and acts with profilechange:decide, from a named account', async () => {
    await expect(listDataRequests(db, compAdmin)).rejects.toThrow();
    const [first] = (await listDataRequests(db, admin)).rows;
    await expect(verifyRequester(db, ctx(compAdmin), first.id, { method: 'phone_call', outcome: 'confirmed' })).rejects.toThrow();
    await expect(verifyRequester(db, ctx(shared), first.id, { method: 'phone_call', outcome: 'confirmed' })).rejects.toMatchObject({ code: 'named_account' });
  });

  it('matches member records exactly, by email, mobile and MMAKF ID', async () => {
    const { rows } = await listDataRequests(db, admin, { filter: 'all' });
    const d = await dataRequestDetail(db, admin, rows.at(-1).id);
    expect(d!.persons.map((p: any) => p.id)).toEqual([personId]);
  });

  it('verify → decide → record what is kept → complete, telling the requester at each step; nothing is deleted', async () => {
    const before = await db.select({ n: sql<number>`count(*)::int` }).from(s.persons);
    const r = await submitDataRequest(db, { ...GOOD, kind: 'data_deletion' });
    // Not yet: the link has not been opened, so "email link" cannot be the check.
    await expect(verifyRequester(db, ctx(), r.id, { method: 'email_link', outcome: 'confirmed' })).rejects.toMatchObject({ code: 'not_confirmed' });
    // Carrying out needs a confirmed identity.
    await expect(decideRequest(db, ctx(), r.id, { decision: 'approve' })).rejects.toMatchObject({ code: 'stage' });
    await openByLink(db, r.ref, r.code);
    await verifyRequester(db, ctx(), r.id, { method: 'email_link', outcome: 'confirmed', note: 'Link opened; email matches the record.', memberRef });
    await expect(decideRequest(db, ctx(), r.id, { decision: 'partial', reason: 'short' })).rejects.toMatchObject({ code: 'reason' });
    await decideRequest(db, ctx(), r.id, { decision: 'partial', reason: 'Your grading record stays: it is a lifelong credential others verify.' });
    await addRetention(db, ctx(), r.id, { category: 'financial', records: 'Receipts for 2026', reason: 'Tax and accounting law requires payment records to be kept.' });
    await expect(addRetention(db, ctx(), r.id, { category: 'whim', records: 'x', reason: 'y' })).rejects.toMatchObject({ code: 'category' });
    await logStep(db, ctx(), r.id, 'Removed the email and mobile from the record; disabled the sign-in at Admin → Accounts.');
    await expect(completeRequest(db, ctx(), r.id, 'Done.')).rejects.toMatchObject({ code: 'message' });
    const done = await completeRequest(db, ctx(), r.id, 'Your contact details are removed and your sign-in is closed.');
    expect(done).toMatchObject({ status: 'completed', personId, decision: 'partial' });

    const v = publicView(done);
    expect(v.retention).toEqual([{ category: expect.stringMatching(/^Payments/), records: 'Receipts for 2026', reason: expect.any(String) }]);
    expect(v.decisionReason).toMatch(/grading record stays/);
    expect(v.completionNote).toMatch(/sign-in is closed/);
    // The office's notes stay with the office.
    expect(JSON.stringify(v)).not.toContain('Link opened');
    expect(JSON.stringify(v)).not.toContain('Removed the email');
    expect(v.history.map((h) => h.event)).toEqual(expect.arrayContaining(['Identity confirmed', 'To be carried out in part', 'Completed']));
    // Every stage tried to tell the requester (no mailbox in tests): identity
    // confirmed, the decision, and completion.
    const [stored] = await db.select().from(s.dataRequests).where(eq(s.dataRequests.id, r.id));
    expect(stored.history.filter((h: any) => /^Email not sent/.test(h.event))).toHaveLength(3);
    // Nothing was deleted.
    expect(await db.select({ n: sql<number>`count(*)::int` }).from(s.persons)).toEqual(before);
    expect((await db.select().from(s.persons).where(eq(s.persons.id, personId)))[0].email).toBe('asha@example.test');
    // Completed is closed.
    await expect(logStep(db, ctx(), r.id, 'late note')).rejects.toMatchObject({ code: 'stage' });
  });

  it('a request whose identity cannot be confirmed is refused, with the reason sent', async () => {
    const r = await submitDataRequest(db, { ...GOOD, actingFor: 'child', subjectName: 'Bina Test' });
    await expect(verifyRequester(db, ctx(), r.id, { method: 'guardian', outcome: 'failed' })).rejects.toMatchObject({ code: 'note' });
    const u = await verifyRequester(db, ctx(), r.id, { method: 'guardian', outcome: 'failed', note: 'The caller is not the guardian on the record.' });
    expect(u).toMatchObject({ status: 'refused', decision: 'refuse' });
    expect(publicView(u).decisionReason).toMatch(/could not confirm/);
    await expect(linkMemberRecord(db, ctx(), r.id, memberRef)).rejects.toMatchObject({ code: 'stage' });
  });
});

describe('the doors', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('the public form, the status page, the office pages and the menu are wired', () => {
    expect(read('src/pages/data-deletion.astro')).toContain('submitDataRequest(db(),');
    expect(read('src/pages/data-deletion.astro')).toContain('sendReceivedEmail(db(), r.id, r.code)');
    expect(read('src/pages/data-deletion/status.astro')).toContain('openByLink(db(), ref, code)');
    expect(read('src/pages/data-deletion/status.astro')).toContain('noindex');
    expect(read('src/pages/admin/data-requests/[id].astro')).toContain('completeRequest(db(), ctx, id,');
    expect(read('src/pages/admin/data-requests/index.astro')).toContain('listDataRequests(db(), principal,');
    expect(read('src/lib/surface.ts')).toContain("href: '/admin/data-requests'");
    // The office page carries no delete action of its own.
    expect(read('src/db/data-requests.ts')).not.toMatch(/db\.delete\(/);
  });
});
