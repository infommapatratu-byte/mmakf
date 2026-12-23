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
import { linkTo } from '../src/lib/surface';
import { sendResetCode, resetWithCode, sendNewPassword, setRecoveryAnswers, resetWithAnswers, CODE_TRIES, SENDS_PER_HOUR, sendResetLink, resetLinkWorks, resetWithLink, LINK_HOURS } from '../src/db/account-recovery';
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

// Owner, 6 December 2026: only staff, officials, instructors and coaches carry an
// @mmakf.in name, on their department's domain; everyone else signs in with
// their own email, member number or phone. src/db/sign-in-ids.ts
const signInOf = (r: any) => r.signInId ?? r.email ?? r.federationId;

describe('sign-in names: name@department.mmakf.in for staff only', () => {
  it('are made from the name, without titles or accents, on the department domain, and never collide', async () => {
    expect(signInBase('Riya Das')).toBe('riya.das');
    expect(signInBase('  Dr. Anand  Kumar   Singh ')).toBe('anand.singh');
    expect(signInBase('Smt. Sunita')).toBe('sunita');
    expect(signInBase('Jos\u00e9 P\u00e9rez')).toBe('jose.perez');
    expect(signInBase('\u0935\u093f\u0915\u093e\u0938', 'vikas99')).toBe('vikas99');
    expect(signInBase('', '')).toBe('member');
    const a = await createAccount(db, ctx, { typeKey: 'instructor', scopeType: 'national', fullName: 'Riya Das', phone: '9876500101' });
    const b = await createAccount(db, ctx, { typeKey: 'instructor', scopeType: 'national', fullName: 'Riya Das', phone: '9876500102' });
    expect(a.signInId).toBe('riya.das@coach.mmakf.in');
    expect(b.signInId).toBe('riya.das2@coach.mmakf.in');
    const f = await createAccount(db, ctx, { typeKey: 'finance', scopeType: 'national', fullName: 'Riya Das', email: 'riya.finance@example.com' });
    expect(f.signInId).toBe('riya.das@finance.mmakf.in');
    // Someone whose real email reads like the next name is never given it.
    await createUser(db, { email: 'riya.das3@coach.mmakf.in', password: 'correct horse battery staple 8' });
    expect(await allocateSignInId(db, 'Riya Das', undefined, 'coach')).toBe('riya.das4@coach.mmakf.in');
  });

  it('a learner without an email gets an account, with no MMAKF name: member number or phone signs them in', async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Kavya Nair', phone: '9876500103' });
    expect(r.email).toBeNull();
    expect(r.signInId).toBeNull();
    expect(r.federationId).toMatch(/^MMAKF-MEM-/);
    const user = await userBySignIn(db, r.federationId);
    expect(user.username).toBeNull();
    expect(user.email).toBe(r.federationId!.toLowerCase());
    expect(await contactEmail(db, user)).toBeNull();
    // The member number, as typed on the card, signs in; so does the phone; the temporary password must then be changed.
    expect(await signIn(db, r.federationId, r.oneTimePassword)).toMatchObject({ ok: true, user: { mustChangePassword: true } });
    expect((await signIn(db, '+91 98765 00103', r.oneTimePassword)).ok).toBe(true);
    expect((await signIn(db, 'kavya.nair@mmakf.in', r.oneTimePassword)).ok).toBe(false);
    const msg = credentialMessage({ fullName: 'Kavya Nair', signInId: r.signInId, email: null, password: r.oneTimePassword, federationId: r.federationId });
    expect(msg.text).toContain(`Sign in with your member number: ${r.federationId}`);
    expect(msg.text).not.toMatch(/Sign-in ID|@mmakf\.in/);
    expect(msg.text).toContain('/account/recover');
  });

  it('a learner with an email signs in with it or the member number; a phone two accounts share signs in neither', async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Arjun Mehta', email: 'Arjun@Example.com', phone: '9876500777' });
    expect(r).toMatchObject({ email: 'arjun@example.com', signInId: null });
    expect((await signIn(db, 'arjun@example.com', r.oneTimePassword)).ok).toBe(true);
    expect((await signIn(db, r.federationId!.toLowerCase(), r.oneTimePassword)).ok).toBe(true);
    expect((await signIn(db, '9876500777', r.oneTimePassword)).ok).toBe(true);
    const sib = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Arya Mehta', email: 'arya@example.com', phone: '09876500777' });
    expect(await userBySignIn(db, '9876500777')).toBeNull();
    expect((await userBySignIn(db, sib.federationId)).email).toBe('arya@example.com');
    expect(await contactEmail(db, await userBySignIn(db, 'arjun@example.com'))).toBe('arjun@example.com');
    expect(credentialMessage({ fullName: 'Arjun Mehta', signInId: null, email: r.email, password: 'x', federationId: r.federationId }).text).toContain('Sign in with your email: arjun@example.com');
  });

  it('the cron names staff by department, and retires the names learners were given; old names keep signing in', async () => {
    // Accounts from before 6 December 2026: everyone had name@mmakf.in.
    const office = await createUser(db, { email: 'admin@mmakf.in', password: 'correct horse battery staple 8' });
    await grantRole(db, sys, { userId: office.id, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
    const coach = await createUser(db, { email: 'coach.old@example.com', username: 'meena.roy@mmakf.in', password: 'correct horse battery staple 8' });
    await grantRole(db, sys, { userId: coach.id, role: 'INSTRUCTOR', scopeType: 'national', scopeId: null });
    const learner = await createUser(db, { email: 'sonu@example.com', username: 'sonu.das@mmakf.in', password: 'correct horse battery staple 8' });
    const noMail = await createUser(db, { email: 'gita.pal@mmakf.in', username: 'gita.pal@mmakf.in', password: 'correct horse battery staple 8' });
    const kin = await createUser(db, { email: 'kin.desk@example.com', username: 'kin.desk@mmakf.in', password: 'correct horse battery staple 8' });
    await grantRole(db, sys, { userId: kin.id, role: 'KIN_ADMIN', scopeType: 'national', scopeId: null });

    const first = await ensureSignInIds(db);
    expect(first.retired).toBeGreaterThanOrEqual(3);
    const row = async (id: number) => (await db.select().from(s.users).where(eq(s.users.id, id)))[0];
    // An office mailbox stays a real address; the account gets its department name.
    expect((await row(office.id)).username).toBe('admin@admin.mmakf.in');
    expect(await contactEmail(db, await row(office.id))).toBe('admin@mmakf.in');
    // A coach's plain name becomes their department name; the old one still signs in.
    expect((await row(coach.id)).username).toBe('meena.roy@coach.mmakf.in');
    expect((await signIn(db, 'meena.roy@mmakf.in', 'correct horse battery staple 8')).ok).toBe(true);
    expect((await signIn(db, 'meena.roy@coach.mmakf.in', 'correct horse battery staple 8')).ok).toBe(true);
    // Learners, and the Karate India Network, carry no MMAKF name any more; nobody is locked out.
    for (const u of [learner, noMail, kin]) expect((await row(u.id)).username).toBeNull();
    expect((await signIn(db, 'sonu.das@mmakf.in', 'correct horse battery staple 8')).ok).toBe(true);
    expect((await signIn(db, 'gita.pal@mmakf.in', 'correct horse battery staple 8')).ok).toBe(true);
    // A retired name is never a mailbox, and never given to anyone else.
    expect(await contactEmail(db, await row(noMail.id))).toBeNull();
    expect(await contactEmail(db, await row(learner.id))).toBe('sonu@example.com');
    expect(await allocateSignInId(db, 'Sonu Das')).toBe('sonu.das2@mmakf.in');
    await expect(createUser(db, { email: 'sonu.das@mmakf.in', password: 'correct horse battery staple 8' })).rejects.toThrow(/already exists/);
    // Nothing left to do on the next run.
    expect(await ensureSignInIds(db)).toMatchObject({ assigned: 0, renamed: 0, retired: 0 });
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
    // Learners: no MMAKF name; they sign in with their own email.
    expect(made.map((r) => r.signInId)).toEqual([null, null]);
    expect(made.map((r) => r.email).sort()).toEqual(['neha@example.com', 'vikram@example.com']);
    // The guest's member record is made, and their paid order is now theirs.
    const vikram = await userBySignIn(db, 'vikram@example.com');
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
    expect(ir).toMatchObject({ ok: true, signInId: 'suresh.yadav@coach.mmakf.in', role: 'INSTRUCTOR' });

    // Employees.
    const [emp] = await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2026-700003', fullName: 'Pooja Sinha', email: 'pooja@example.com', status: 'active' }).returning();
    await db.insert(w.employments).values({ personId: emp.id, employeeNo: 'MMAKF-EMP-T-1', employmentType: 'intern', startedOn: '2026-11-01', status: 'active' } as any);
    const emps = await accountCandidates(db, 'employees');
    expect(emps.map((c) => c.fullName)).toEqual(['Pooja Sinha']);
    const [er] = await createAccountsFor(db, ctx, 'employees', emps.map((c) => c.key));
    // A plain account: their work and grade are given on the Staff access page.
    expect(er).toMatchObject({ ok: true, signInId: null, email: 'pooja@example.com', role: null });
  });
});

describe('getting back into an account', () => {
  let signInId: string;
  let dobAccount: string;
  beforeAll(async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Meera Joshi', email: 'meera@example.com', dob: '2001-04-09' });
    signInId = signInOf(r);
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
    expect(await sendResetCode(db, signInOf(noMail))).toBe('not-sent');
    expect(sent).toHaveLength(0);
    // Nor anything for an account that does not exist; the API answers the same either way.
    expect(await sendResetCode(db, 'nobody@mmakf.in')).toBe('not-sent');
  });

  // Owner, 23 December 2026: "that reset link should be valid for whole day", "one time only".
  const linkOf = (text: string) => /[?&]link=([A-Za-z0-9_-]{43})\b/.exec(text)?.[1] ?? '';

  it('1. an emailed link works for a whole day, and once; opening it spends nothing', async () => {
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Lata Mehra', email: 'lata@example.com' });
    const t0 = new Date();
    expect(await sendResetLink(db, signInOf(r), t0)).toBe('sent');
    expect(sent[0].to).toBe('lata@example.com');
    expect(sent[0].text).toContain('https://www.mmakf.in/account/recover?link=');
    expect(sent[0].text).toContain(`It works for ${LINK_HOURS} hours, and only once.`);
    expect(sent[0].text).toContain(`You sign in with: ${signInOf(r)}`);
    const token = linkOf(sent[0].text);
    expect(token).toHaveLength(43);
    // Only its hash is kept.
    expect(JSON.stringify(await db.select().from(s.authCodes))).not.toContain(token);
    // Opening it, as a mail scanner does, many times, spends nothing.
    for (let i = 0; i < 3; i++) expect(await resetLinkWorks(db, token)).toBe(true);
    // A day less a minute later it still works; a day and a minute later it does not.
    expect(await resetLinkWorks(db, token, new Date(t0.getTime() + (LINK_HOURS * 60 - 1) * 60_000))).toBe(true);
    expect(await resetLinkWorks(db, token, new Date(t0.getTime() + (LINK_HOURS * 60 + 1) * 60_000))).toBe(false);
    expect(await resetWithLink(db, token, 'a brand new passphrase 1', new Date(t0.getTime() + (LINK_HOURS * 60 + 1) * 60_000))).toBe(false);
    // Twenty-three hours later, it changes the password, once.
    const later = new Date(t0.getTime() + 23 * 3_600_000);
    expect(await resetWithLink(db, token, 'a brand new passphrase 1', later)).toBe(true);
    expect(await resetWithLink(db, token, 'a brand new passphrase 2', later)).toBe(false);
    expect(await resetLinkWorks(db, token, later)).toBe(false);
    expect((await signIn(db, signInOf(r), 'a brand new passphrase 1')).ok).toBe(true);
    // Rubbish, a truncated link or nothing at all opens nothing.
    for (const bad of ['', 'x', token.slice(0, 42), `${token}x`, null]) expect(await resetLinkWorks(db, bad)).toBe(false);
  });

  it('1. a reset by any way spends every other link and code that was sent', async () => {
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Neha Rao', email: 'neha.rao.link@example.com' });
    await sendResetLink(db, signInOf(r));
    await sendResetLink(db, signInOf(r));
    const [first, second] = sent.map((m) => linkOf(m.text));
    expect(first).not.toBe(second);
    expect(await resetWithLink(db, second, 'a brand new passphrase 1')).toBe(true);
    expect(await resetLinkWorks(db, first)).toBe(false);
    // A link sent before a password change made some other way stops working too.
    sent.length = 0;
    await sendResetLink(db, signInOf(r));
    const third = linkOf(sent[0].text);
    expect(await resetPasswordByDob(db, signInOf(r), '1990-01-01', 'a brand new passphrase 2')).toBe(false);   // no DOB on record: refused, nothing changes
    expect(await resetLinkWorks(db, third)).toBe(true);
    const [u] = await db.select().from(s.users).where(eq(s.users.id, r.userId));
    await db.update(s.users).set({ sessionEpoch: (u.sessionEpoch ?? 0) + 1 } as any).where(eq(s.users.id, r.userId));   // as a password change does
    expect(await resetLinkWorks(db, third)).toBe(false);
    expect(await resetWithLink(db, third, 'a brand new passphrase 3')).toBe(false);
  });

  it('1. a link already sent still works after five wrong passwords lock the account, and lifts the lock', async () => {
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Omkar Jain', email: 'omkar@example.com' });
    await sendResetLink(db, signInOf(r));
    const token = linkOf(sent[0].text);
    await db.update(s.users).set({ lockedUntil: new Date(Date.now() + 15 * 60_000) } as any).where(eq(s.users.id, r.userId));
    expect(await resetWithLink(db, token, 'a brand new passphrase 1')).toBe(true);
    const [u] = await db.select().from(s.users).where(eq(s.users.id, r.userId));
    expect(u.lockedUntil).toBeNull();
    // A disabled account is not reopened by a link.
    sent.length = 0;
    await sendResetLink(db, signInOf(r));
    const again = linkOf(sent[0].text);
    await db.update(s.users).set({ status: 'disabled' } as any).where(eq(s.users.id, r.userId));
    expect(await resetWithLink(db, again, 'a brand new passphrase 2')).toBe(false);
  });

  it('1. a link asked for on karate.net.in is Karate India Network\'s own email and page', async () => {
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Pooja Sen', email: 'pooja.sen.link@example.com' });
    expect(await sendResetLink(db, signInOf(r), new Date(), 'kin')).toBe('sent');
    expect(sent[0].text).toContain('https://www.karate.net.in/recover?link=');
    expect(`${sent[0].subject} ${sent[0].text.replace(/You sign in with: .*/, '')}`).not.toMatch(/MMAKF|mmakf\.in/);
    expect(await resetWithLink(db, linkOf(sent[0].text), 'a brand new passphrase 1')).toBe(true);
    // No email of its own, no account: nothing is sent, and the answer is the same.
    const noMail = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Ravi Kumar', phone: '9876500402' });
    sent.length = 0;
    expect(await sendResetLink(db, signInOf(noMail))).toBe('not-sent');
    expect(await sendResetLink(db, 'nobody@mmakf.in')).toBe('not-sent');
    expect(sent).toHaveLength(0);
  });

  it('1. five wrong tries spend a code', async () => {
    mailbox();
    sent.length = 0;
    const other = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Tara Bose', email: 'tara@example.com' });
    await sendResetCode(db, signInOf(other));
    const code = sent[0].text.match(/\b(\d{6})\b/)![1];
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < CODE_TRIES; i++) expect(await resetWithCode(db, signInOf(other), wrong, 'a brand new passphrase 1')).toBe(false);
    expect(await resetWithCode(db, signInOf(other), code, 'a brand new passphrase 1')).toBe(false);
  });

  it('1b. the code on WhatsApp: only to a number that agreed to messages, sent at once, never stored in clear', async () => {
    const { sendResetCodeByWhatsApp } = await import('../src/db/account-recovery');
    const { whatsappContacts, whatsappOutbox, whatsappTemplates } = await import('../src/db/whatsapp.schema');
    const { loadStandardTemplates } = await import('../src/db/whatsapp-templates');
    await loadStandardTemplates(db);
    await db.update(whatsappTemplates).set({ status: 'APPROVED' }).where(eq(whatsappTemplates.name, 'mmakf_login_code'));
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Anil Kumar', phone: '9876500501' });
    // WhatsApp not connected: nothing.
    expect(await sendResetCodeByWhatsApp(db, signInOf(r))).toBe('not-sent');
    const env = { WHATSAPP_PHONE_NUMBER_ID: '100', WHATSAPP_ACCESS_TOKEN: 'test-token', WHATSAPP_APP_SECRET: 'test-secret', WHATSAPP_SEND_ENABLED: 'true' };
    Object.assign(process.env, env);
    try {
      const calls: any[] = [];
      const fetchSpy = vi.fn(async (_u: any, init: any) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify({ messages: [{ id: 'wamid.code1' }] }), { status: 200 }); });
      // The number has not agreed to messages from MMAKF: nothing is sent to it.
      expect(await sendResetCodeByWhatsApp(db, signInOf(r), new Date(), fetchSpy as any)).toBe('not-sent');
      expect(calls).toHaveLength(0);
      await db.insert(whatsappContacts).values({ waId: '919876500501', optedInAt: new Date(), optInSource: 'test' });
      expect(await sendResetCodeByWhatsApp(db, signInOf(r), new Date(), fetchSpy as any)).toBe('sent');
      const code = calls[0].template.components[0].parameters[0].text;
      expect(code).toMatch(/^\d{6}$/);
      // Meta's authentication format: the code in the body and on the copy-code button.
      expect(calls[0]).toMatchObject({ to: '919876500501', template: { name: 'mmakf_login_code', components: [{ type: 'body' }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ text: code }] }] } });
      const [row] = await db.select().from(whatsappOutbox).where(eq(whatsappOutbox.waMessageId, 'wamid.code1'));
      expect(row).toMatchObject({ status: 'sent', variables: ['******'] });
      expect(await resetWithCode(db, signInOf(r), code, 'a brand new passphrase 5')).toBe(true);
      expect((await signIn(db, signInOf(r), 'a brand new passphrase 5')).ok).toBe(true);
      // A template Meta has not approved is never used.
      await db.update(whatsappTemplates).set({ status: 'PENDING' }).where(eq(whatsappTemplates.name, 'mmakf_login_code'));
      expect(await sendResetCodeByWhatsApp(db, signInOf(r), new Date(), fetchSpy as any)).toBe('not-sent');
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
    for (let i = 0; i < SENDS_PER_HOUR; i++) expect(await sendResetCode(db, signInOf(r))).toBe('sent');
    expect(await sendNewPassword(db, signInOf(r))).toBe('not-sent');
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
    const all = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'user'), eq(s.auditEvents.action, 'password_reset')));
    expect(all.map((r: any) => r.newValue?.via)).toContain('emailed_link');
    expect(user.sessionEpoch).toBeGreaterThan(0);
  });

  it('1. a code asked for on karate.net.in is Karate India Network\'s own email, and works on its own page', async () => {
    mailbox();
    sent.length = 0;
    const staff = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Kiran Das', email: 'kiran@example.com' });
    expect(await sendResetCode(db, signInOf(staff), new Date(), 'kin')).toBe('sent');
    expect(sent[0].text).toContain('https://www.karate.net.in/recover');
    expect(sent[0].text).not.toMatch(/MMAKF|mmakf\.in/);
    expect(await resetWithCode(db, signInOf(staff), sent[0].text.match(/\b(\d{6})\b/)![1], 'a brand new passphrase 1')).toBe(true);
  });

  it('"Forgotten your password?" opens the page that works, on both administrators\' sign-in pages', () => {
    // It used to say "contact the federation office" — on the office's own sign-in page.
    const admin = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(admin).toMatch(/<a [^>]*href=\{linkTo\(surface, '\/account\/recover'\)\}>Forgotten your password\?<\/a>/);
    expect(admin).not.toMatch(/system maintainer|Contact the federation office/);
    const kin = readFileSync('src/pages/kin/sign-in.astro', 'utf8');
    expect(kin).toContain('<a href="/recover">Forgotten your password?</a>');
    const page = readFileSync('src/pages/kin/recover.astro', 'utf8');
    expect(page).toContain('noindex');
    for (const action of ['send-link', 'reset-with-link']) expect(page).toContain(`action: '${action}'`);
    expect(page).toContain("'Referrer-Policy', 'no-referrer'");
    // The commonest mistake is said on both pages, for every refusal alike.
    for (const p of [admin, kin]) expect(p).toContain('not the password of your email mailbox');
    // A locked account is sent no code; the page says when to ask again.
    expect(page).toContain('rests for 15 minutes');
  });

  it('no administrator\'s sign-in form is a dead end: each opens the recovery page and names the mailbox mix-up', () => {
    // Nine admin pages draw their own form, and any of them may be the one opened first.
    const forms = readdirSync('src/pages/admin').filter((f) => f.endsWith('.astro') && readFileSync(`src/pages/admin/${f}`, 'utf8').includes('id="loginForm"'));
    expect(forms.length).toBeGreaterThanOrEqual(9);
    for (const f of forms) {
      const page = readFileSync(`src/pages/admin/${f}`, 'utf8');
      const form = page.split('<form id="loginForm"')[1]?.split('</form>')[0] ?? '';
      expect(form, f).toMatch(/<RecoverLink \/>|href=\{linkTo\(surface, '\/account\/recover'\)\}>Forgotten your password\?<\/a>/);
      expect(form, f).not.toContain('href="/account/recover"');
      expect(page, f).toContain('not the password of your email mailbox');
      expect(page, f).toMatch(/!\((body|b) && \1\.mfaRequired\)/);
    }
    expect(readFileSync('src/components/RecoverLink.astro', 'utf8')).toContain(`href={linkTo(surface, '/account/recover')}>Forgotten your password?</a>`);
  });

  it('on admin.mmakf.in the recovery link opens www.mmakf.in, not /admin/account/recover, which does not exist', () => {
    expect(linkTo('admin', '/account/recover')).toBe('https://www.mmakf.in/account/recover');
    expect(linkTo('public', '/account/recover')).toBe('/account/recover');
  });

  it('a signed-in account without the editorial console goes to its own first module, not to the sign-in form again', () => {
    const admin = readFileSync('src/pages/admin/index.astro', 'utf8');
    expect(admin).toMatch(/if \(!authed && identity\?\.principal\) \{\s*const own = adminNavFor\(/);
    expect(admin).toContain("if (own && own !== '/admin') return Astro.redirect(");
  });

  it('the recovery page is linked from both sign-in forms, and is not for search engines', () => {
    expect(readFileSync('src/pages/admin/index.astro', 'utf8')).toContain("href={linkTo(surface, '/account/recover')}");
    const my = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(my).toContain('href="/account/recover"');
    expect(my).toContain('not the password of your email mailbox');
    const page = readFileSync('src/pages/account/recover.astro', 'utf8');
    expect(page).toContain("'X-Robots-Tag', 'noindex'");
    for (const step of ['send-link', 'reset-with-link', 'send-code-whatsapp', 'reset-with-code', 'send-new-password', 'dob', 'reset-with-answers']) expect(page).toContain(`data-step="${step}"`);
    // The link is the first way, open; its secret leaves the address bar and is never sent on as a referrer.
    expect(page.indexOf('data-step="send-link"')).toBeLessThan(page.indexOf('data-step="send-code-whatsapp"'));
    expect(page).toContain("'Referrer-Policy', 'no-referrer'");
    expect(page).toContain("history.replaceState(null, '', location.pathname)");
    // The API takes the link without a sign-in name, before it asks for one.
    const api = readFileSync('src/pages/api/auth/recover.ts', 'utf8');
    expect(api.indexOf("action === 'reset-with-link'")).toBeLessThan(api.indexOf('const signIn ='));
  });
});
