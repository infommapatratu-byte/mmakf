// Sign-in IDs, accounts for everyone without one, and every way back into an
// account (owner, 15 November 2026), against every migration. Email is mocked:
// nothing leaves this suite.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as w from '../src/db/workforce.schema';
import { __setTestClient } from '../src/db';
import { createUser, grantRole, resolvePrincipal, signIn, resetPasswordByDob } from '../src/db/users';
import { createAccount, credentialMessage } from '../src/db/accounts';
import { signInBase, allocateSignInId, ensureSignInIds, contactEmail, userBySignIn } from '../src/db/sign-in-ids';
import { accountCandidates, createAccountsFor } from '../src/db/account-candidates';
import { sendResetCode, resetWithCode, sendNewPassword, setRecoveryAnswers, resetWithAnswers, CODE_TRIES, SENDS_PER_HOUR } from '../src/db/account-recovery';
import { legacyAdminPrincipal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://sign-in-test/pglite';
let db: any;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let ctx: any;
const realFetch = globalThis.fetch;
const sent: Array<{ to: string; subject: string; text: string }> = [];

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  const admin = await createUser(db, { email: 'office@example.com', password: 'correct horse battery staple 8' });
  await grantRole(db, sys, { userId: admin.id, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
  // Two-step sign-in set up: a super administrator holds nothing without it (src/db/mfa-accounts.ts).
  await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, admin.id));
  const [u] = await db.select().from(s.users).where(eq(s.users.id, admin.id));
  ctx = { principal: await resolvePrincipal(db, admin.id, u.sessionEpoch ?? 0), reason: 'test', authority: 'user' };
}, 120_000);

function mailbox() {
  process.env.EMAIL_FROM = 'office@mmakf.in';
  process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
  globalThis.fetch = vi.fn(async (_u: any, init: any) => { const b = JSON.parse(init.body); sent.push({ to: b.to, subject: b.subject, text: b.text }); return new Response('{}', { status: 200 }); }) as any;
}
afterEach(() => { globalThis.fetch = realFetch; delete process.env.EMAIL_FROM; delete process.env.EMAIL_PROVIDER_URL; });

describe('sign-in IDs: name@mmakf.in', () => {
  it('are made from the name, without titles or accents, and never collide', async () => {
    expect(signInBase('Riya Das')).toBe('riya.das');
    expect(signInBase('  Dr. Anand  Kumar   Singh ')).toBe('anand.singh');
    expect(signInBase('Smt. Sunita')).toBe('sunita');
    expect(signInBase('José Pérez')).toBe('jose.perez');
    expect(signInBase('विकास', 'vikas99')).toBe('vikas99');
    expect(signInBase('', '')).toBe('member');
    const a = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Riya Das', phone: '9876500101' });
    const b = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Riya Das', phone: '9876500102' });
    expect(a.signInId).toBe('riya.das@mmakf.in');
    expect(b.signInId).toBe('riya.das2@mmakf.in');
    // Someone whose real email reads like the next ID is never given it.
    await createUser(db, { email: 'riya.das3@mmakf.in', password: 'correct horse battery staple 8' });
    expect(await allocateSignInId(db, 'Riya Das')).toBe('riya.das4@mmakf.in');
  });

  it('a learner without an email gets an account; the sign-in ID is never treated as a mailbox', async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Kavya Nair', phone: '9876500103' });
    expect(r.email).toBeNull();
    const user = await userBySignIn(db, 'KAVYA.NAIR@mmakf.in');
    expect(user.username).toBe('kavya.nair@mmakf.in');
    expect(await contactEmail(db, user)).toBeNull();
    // Sign in with the sign-in ID; the temporary password must then be changed.
    const ok = await signIn(db, 'kavya.nair@mmakf.in', r.oneTimePassword);
    expect(ok).toMatchObject({ ok: true, user: { mustChangePassword: true } });
    const msg = credentialMessage({ fullName: 'Kavya Nair', signInId: r.signInId, email: null, password: r.oneTimePassword });
    expect(msg.text).toContain('Sign-in ID: kavya.nair@mmakf.in');
    expect(msg.text).toContain('/account/recover');
  });

  it('an account with its own email signs in with either', async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Arjun Mehta', email: 'Arjun@Example.com' });
    expect(r).toMatchObject({ email: 'arjun@example.com', signInId: 'arjun.mehta@mmakf.in' });
    expect((await signIn(db, 'arjun@example.com', r.oneTimePassword)).ok).toBe(true);
    expect((await signIn(db, 'arjun.mehta@mmakf.in', r.oneTimePassword)).ok).toBe(true);
    expect(await contactEmail(db, await userBySignIn(db, 'arjun.mehta@mmakf.in'))).toBe('arjun@example.com');
  });

  it('accounts made before sign-in IDs get theirs; an office mailbox stays a real address', async () => {
    const old = await createUser(db, { email: 'admin@mmakf.in', password: 'correct horse battery staple 8' });
    await ensureSignInIds(db);
    const [row] = await db.select().from(s.users).where(eq(s.users.id, old.id));
    expect(row.username).toBe('admin2@mmakf.in');   // admin@ is the mailbox itself, so the ID differs
    expect(await contactEmail(db, row)).toBe('admin@mmakf.in');
    expect((await ensureSignInIds(db)).assigned).toBe(0);
  });
});

describe('accounts for everyone without one', () => {
  it('past fee payers, with or without a member record, instructors and employees', async () => {
    // A member who paid a fee; a guest who paid a fee; a shop-only buyer (not a learner).
    const [paid] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-700001', fullName: 'Neha Gupta', email: 'neha@example.com', status: 'active' }).returning();
    const order = async (o: any, kind: string) => {
      const [x] = await db.insert(s.orders).values({ status: 'paid', subtotalPaise: 150000, totalPaise: 150000, currency: 'INR', paidAt: new Date(), ...o }).returning();
      await db.insert(s.orderLines).values({ orderId: x.id, kind, description: 'Fee', quantity: 1, unitPricePaise: 150000, totalPaise: 150000 });
      return x;
    };
    await order({ orderNo: 'MMAKF-ORD-T-A1', personId: paid.id, email: 'neha@example.com', buyerName: 'Neha Gupta' }, 'training');
    const guest = await order({ orderNo: 'MMAKF-ORD-T-A2', email: 'vikram@example.com', phone: '9876500201', buyerName: 'Vikram Rao' }, 'course');
    await order({ orderNo: 'MMAKF-ORD-T-A3', email: 'shopper@example.com', buyerName: 'Only Shopping' }, 'product');

    const list = await accountCandidates(db, 'paid');
    expect(list.map((c) => c.fullName).sort()).toEqual(['Neha Gupta', 'Vikram Rao']);
    mailbox();
    const made = await createAccountsFor(db, ctx, 'paid', list.map((c) => c.key));
    expect(made.every((r) => r.ok)).toBe(true);
    expect(made.map((r) => r.signInId).sort()).toEqual(['neha.gupta@mmakf.in', 'vikram.rao@mmakf.in']);
    // The guest's member record is made, and their paid order is now theirs.
    const vikram = await userBySignIn(db, 'vikram.rao@mmakf.in');
    const [o] = await db.select().from(s.orders).where(eq(s.orders.id, guest.id));
    expect(o.personId).toBe(vikram.personId);
    // Nobody is offered twice.
    expect(await accountCandidates(db, 'paid')).toEqual([]);
    // Only the people on the list: a made-up key creates nothing.
    expect(await createAccountsFor(db, ctx, 'paid', ['person:999999', 'order:999999'])).toEqual([]);

    // Instructors: placed at a club, they get the instructor role there.
    const [state] = await db.insert(s.stateUnits).values({ code: 'JH', name: 'Jharkhand', state: 'Jharkhand' } as any).returning();
    const [dojo] = await db.insert(s.dojos).values({ code: 'PTR', name: 'Patratu', stateUnitId: state.id } as any).returning();
    const [sensei] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-700002', fullName: 'Suresh Yadav', phone: '9876500301', dojoId: dojo.id, status: 'active' }).returning();
    await db.insert(s.instructorQuals).values({ personId: sensei.id, level: 'instructor', grantedOn: '2020-01-01', status: 'active' } as any);
    const instr = await accountCandidates(db, 'instructors');
    expect(instr.map((c) => c.fullName)).toEqual(['Suresh Yadav']);
    const [ir] = await createAccountsFor(db, ctx, 'instructors', instr.map((c) => c.key));
    expect(ir).toMatchObject({ ok: true, signInId: 'suresh.yadav@mmakf.in', role: 'INSTRUCTOR' });

    // Employees.
    const [emp] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-700003', fullName: 'Pooja Sinha', email: 'pooja@example.com', status: 'active' }).returning();
    await db.insert(w.employments).values({ personId: emp.id, employeeNo: 'MMAKF-EMP-T-1', employmentType: 'intern', startedOn: '2026-11-01', status: 'active' } as any);
    const emps = await accountCandidates(db, 'employees');
    expect(emps.map((c) => c.fullName)).toEqual(['Pooja Sinha']);
    const [er] = await createAccountsFor(db, ctx, 'employees', emps.map((c) => c.key));
    // A plain account: their work and grade are given on the Staff access page.
    expect(er).toMatchObject({ ok: true, signInId: 'pooja.sinha@mmakf.in', email: 'pooja@example.com', role: null });
  });
});

describe('getting back into an account', () => {
  let signInId: string;
  let dobAccount: string;
  beforeAll(async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Meera Joshi', email: 'meera@example.com', dob: '2001-04-09' });
    signInId = r.signInId;
    // Settle the temporary password first, as at a first sign-in.
    const [u] = await db.select().from(s.users).where(eq(s.users.id, r.userId));
    await db.update(s.users).set({ passwordHash: u.passwordHash, mustChangePassword: 'no' }).where(eq(s.users.id, r.userId));
    dobAccount = signInId;
  });

  it('1. an emailed code: right code once, wrong codes spent after five tries, never to the sign-in ID', async () => {
    mailbox();
    sent.length = 0;
    expect(await sendResetCode(db, signInId)).toBe('sent');
    expect(sent[0].to).toBe('meera@example.com');
    const code = sent[0].text.match(/\b(\d{6})\b/)![1];
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await resetWithCode(db, signInId, wrong, 'a brand new passphrase 1')).toBe(false);
    expect(await resetWithCode(db, signInId, code, 'a brand new passphrase 1')).toBe(true);
    expect(await resetWithCode(db, signInId, code, 'a brand new passphrase 2')).toBe(false);   // used
    expect((await signIn(db, signInId, 'a brand new passphrase 1')).ok).toBe(true);
    // An account with no email of its own is never sent anything.
    const noMail = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Ravi Teja', phone: '9876500401' });
    sent.length = 0;
    expect(await sendResetCode(db, noMail.signInId)).toBe('not-sent');
    expect(sent).toHaveLength(0);
    // Nor anything for an account that does not exist; the API answers the same either way.
    expect(await sendResetCode(db, 'nobody@mmakf.in')).toBe('not-sent');
  });

  it('1. five wrong tries spend a code', async () => {
    mailbox();
    sent.length = 0;
    const other = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Tara Bose', email: 'tara@example.com' });
    await sendResetCode(db, other.signInId);
    const code = sent[0].text.match(/\b(\d{6})\b/)![1];
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < CODE_TRIES; i++) expect(await resetWithCode(db, other.signInId, wrong, 'a brand new passphrase 1')).toBe(false);
    expect(await resetWithCode(db, other.signInId, code, 'a brand new passphrase 1')).toBe(false);
  });

  it('1b. the code on WhatsApp: only to a number that agreed to messages, sent at once, never stored in clear', async () => {
    const { sendResetCodeByWhatsApp } = await import('../src/db/account-recovery');
    const { whatsappContacts, whatsappOutbox, whatsappTemplates } = await import('../src/db/whatsapp.schema');
    const { loadStandardTemplates } = await import('../src/db/whatsapp-templates');
    await loadStandardTemplates(db);
    await db.update(whatsappTemplates).set({ status: 'APPROVED' }).where(eq(whatsappTemplates.name, 'mmakf_login_code'));
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Anil Kumar', phone: '9876500501' });
    // WhatsApp not connected: nothing.
    expect(await sendResetCodeByWhatsApp(db, r.signInId)).toBe('not-sent');
    const env = { WHATSAPP_PHONE_NUMBER_ID: '100', WHATSAPP_ACCESS_TOKEN: 'test-token', WHATSAPP_APP_SECRET: 'test-secret', WHATSAPP_SEND_ENABLED: 'true' };
    Object.assign(process.env, env);
    try {
      const calls: any[] = [];
      const fetchSpy = vi.fn(async (_u: any, init: any) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.code1' }] }), { status: 200 }); });
      // The number has not agreed to messages from MMAKF: nothing is sent to it.
      expect(await sendResetCodeByWhatsApp(db, r.signInId, new Date(), fetchSpy as any)).toBe('not-sent');
      expect(calls).toHaveLength(0);
      await db.insert(whatsappContacts).values({ waId: '919876500501', optedInAt: new Date(), optInSource: 'test' });
      expect(await sendResetCodeByWhatsApp(db, r.signInId, new Date(), fetchSpy as any)).toBe('sent');
      const code = calls[0].template.components[0].parameters[0].text;
      expect(code).toMatch(/^\d{6}$/);
      // Meta's authentication format: the code in the body and on the copy-code button.
      expect(calls[0]).toMatchObject({ to: '919876500501', template: { name: 'mmakf_login_code', components: [{ type: 'body' }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ text: code }] }] } });
      const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.waMessageId, 'wamid.code1'));
      expect(row).toMatchObject({ status: 'sent', variables: ['******'] });
      expect(await resetWithCode(db, r.signInId, code, 'a brand new passphrase 5')).toBe(true);
      expect((await signIn(db, r.signInId, 'a brand new passphrase 5')).ok).toBe(true);
      // A template Meta has not approved is never used.
      await db.update(whatsappTemplates).set({ status: 'PENDING' }).where(eq(whatsappTemplates.name, 'mmakf_login_code'));
      expect(await sendResetCodeByWhatsApp(db, r.signInId, new Date(), fetchSpy as any)).toBe('not-sent');
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
    }
  });

  it('1b. the authentication template is submitted in Meta\'s own format', async () => {
    const { submitMetaTemplate } = await import('../src/lib/whatsapp');
    let sentBody: any = null;
    const fetchSpy = vi.fn(async (_u: any, init: any) => { sentBody = JSON.parse(init.body); return new Response(JSON.stringify({ id: 't1', status: 'PENDING' }), { status: 200 }); });
    await submitMetaTemplate({ businessAccountId: 'waba1', accessToken: 'x', apiVersion: 'v23.0' } as any, { name: 'mmakf_login_code', language: 'en', category: 'AUTHENTICATION', body: 'ignored', examples: ['123456'] }, fetchSpy as any);
    expect(sentBody.components).toEqual([
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 15 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
    ]);
  });

  it('2. an emailed new password works beside the old one, and must then be changed', async () => {
    mailbox();
    sent.length = 0;
    expect(await sendNewPassword(db, signInId)).toBe('sent');
    const newPw = sent[0].text.match(/New password: (\S+)/)![1];
    // The old password still works: a stranger asking locks nobody out.
    expect((await signIn(db, signInId, 'a brand new passphrase 1')).ok).toBe(true);
    const r = await signIn(db, signInId, newPw);
    expect(r).toMatchObject({ ok: true, user: { mustChangePassword: true } });
  });

  it('only a few sends an hour per account', async () => {
    mailbox();
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Isha Kapoor', email: 'isha@example.com' });
    for (let i = 0; i < SENDS_PER_HOUR; i++) expect(await sendResetCode(db, r.signInId)).toBe('sent');
    expect(await sendNewPassword(db, r.signInId)).toBe('not-sent');
  });

  it('3. the date of birth, with the sign-in ID', async () => {
    expect(await resetPasswordByDob(db, dobAccount, '2001-04-10', 'a brand new passphrase 3')).toBe(false);
    expect(await resetPasswordByDob(db, dobAccount, '2001-04-09', 'a brand new passphrase 3')).toBe(true);
    expect((await signIn(db, dobAccount, 'a brand new passphrase 3')).ok).toBe(true);
  });

  it('4. two recovery questions, with the date of birth on record; wrong answers count towards the lock', async () => {
    const user = await userBySignIn(db, signInId);
    await expect(setRecoveryAnswers(db, user.id, [{ key: 'first-school', answer: 'x' }, { key: 'birth-town', answer: 'Ranchi' }])).rejects.toMatchObject({ code: 'short_answer' });
    await setRecoveryAnswers(db, user.id, [{ key: 'first-school', answer: "St. Xavier's" }, { key: 'birth-town', answer: 'Ranchi' }]);
    const stored = await db.select().from(s.securityAnswers).where(eq(s.securityAnswers.userId, user.id));
    expect(stored.map((r: any) => r.answerHash).join(' ')).not.toMatch(/ranchi|xavier/i);   // hashed
    const answers = [{ key: 'first-school', answer: 'st xaviers' }, { key: 'birth-town', answer: '  RANCHI ' }];
    expect(await resetWithAnswers(db, signInId, answers, '1999-01-01', 'a brand new passphrase 4')).toBe(false);   // wrong date of birth
    expect(await resetWithAnswers(db, signInId, [answers[0], { key: 'birth-town', answer: 'Patna' }], '2001-04-09', 'a brand new passphrase 4')).toBe(false);
    expect(await resetWithAnswers(db, signInId, answers, '2001-04-09', 'a brand new passphrase 4')).toBe(true);
    expect((await signIn(db, signInId, 'a brand new passphrase 4')).ok).toBe(true);
    const [after] = await db.select().from(s.users).where(eq(s.users.id, user.id));
    expect(after.failedAttempts).toBe(0);
  });

  it('every reset ends the other sessions and is audited', async () => {
    const user = await userBySignIn(db, signInId);
    const rows = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'user'), eq(s.auditEvents.entityId, String(user.id)), eq(s.auditEvents.action, 'password_reset')));
    expect(rows.map((r: any) => r.newValue?.via).filter(Boolean)).toEqual(expect.arrayContaining(['emailed_code', 'emailed_new_password', 'recovery_questions']));
    expect(user.sessionEpoch).toBeGreaterThan(0);
  });

  it('the recovery page is linked from both sign-in forms, and is not for search engines', () => {
    for (const page of ['src/pages/admin/index.astro', 'src/pages/my/index.astro']) expect(readFileSync(page, 'utf8')).toContain('href="/account/recover"');
    const page = readFileSync('src/pages/account/recover.astro', 'utf8');
    expect(page).toContain("'X-Robots-Tag', 'noindex'");
    for (const step of ['send-code-whatsapp', 'send-code', 'reset-with-code', 'send-new-password', 'dob', 'reset-with-answers']) expect(page).toContain(`data-step="${step}"`);
  });
});
