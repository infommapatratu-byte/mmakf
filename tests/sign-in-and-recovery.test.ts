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
import { createUser, grantRole, resolvePrincipal, signIn } from '../src/db/users';
import { createAccount, credentialMessage } from '../src/db/accounts';
import { signInBase, allocateSignInId, ensureSignInIds, contactEmail, userBySignIn } from '../src/db/sign-in-ids';
import { accountCandidates, createAccountsFor } from '../src/db/account-candidates';
import { linkTo } from '../src/lib/surface';
import { sendResetCode, resetWithCode, safeNextPath, CODE_TRIES, SENDS_PER_HOUR, sendResetLink, resetLinkWorks, resetWithLink, LINK_HOURS } from '../src/db/account-recovery';
import { legacyAdminPrincipal } from '../src/lib/rbac';
import { handleSessionPost, PASSWORD_NOTICES } from '../src/lib/session-page';
import { identify } from '../src/lib/session';
import { hashPassword } from '../src/lib/password';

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
    expect(await resetWithCode(db, signInOf(r), '000000', 'a brand new passphrase 2')).toBe(false);   // a code never sent: refused, nothing changes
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
      // An office account gets no code on WhatsApp, even with everything else in place: it uses the emailed link.
      await db.update(whatsappTemplates).set({ status: 'APPROVED' }).where(eq(whatsappTemplates.name, 'mmakf_login_code'));
      await grantRole(db, sys, { userId: r.userId, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
      const before = calls.length;
      expect(await sendResetCodeByWhatsApp(db, signInOf(r), new Date(), fetchSpy as any)).toBe('not-sent');
      expect(calls).toHaveLength(before);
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

  it('2. no password is ever emailed, and one emailed before the change no longer signs in', async () => {
    // Master corrective brief, issue 12: "Never email plaintext passwords."
    const user = await userBySignIn(db, signInId);
    const { hashPassword } = await import('../src/lib/password');
    await db.update(s.users).set({ tempPasswordHash: await hashPassword('an emailed temporary password'), tempPasswordExpiresAt: new Date(Date.now() + 3_600_000) } as any).where(eq(s.users.id, user.id));
    expect((await signIn(db, signInId, 'an emailed temporary password')).ok).toBe(false);
    expect((await signIn(db, signInId, 'a brand new passphrase 1')).ok).toBe(true);
    const recovery = await import('../src/db/account-recovery');
    for (const gone of ['sendNewPassword', 'resetWithAnswers', 'setRecoveryAnswers', 'recoveryQuestionsSet', 'RECOVERY_QUESTIONS', 'TEMP_PASSWORD_HOURS']) expect(recovery, gone).not.toHaveProperty(gone);
    const users = await import('../src/db/users');
    for (const gone of ['resetPasswordByDob', 'resetPasswordByRegistration']) expect(users, gone).not.toHaveProperty(gone);
    // Nothing that sends mail says "New password:" any more.
    expect(readFileSync('src/db/account-recovery.ts', 'utf8')).not.toMatch(/New password: \$\{/);
  });

  it('only a few sends an hour per account', async () => {
    mailbox();
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Isha Kapoor', email: 'isha@example.com' });
    for (let i = 0; i < SENDS_PER_HOUR; i++) expect(await sendResetCode(db, signInOf(r))).toBe('sent');
    expect(await sendResetLink(db, signInOf(r))).toBe('not-sent');
  });

  it('3. the date of birth, the registration code and recovery questions open nothing: each old door answers 410 with the way that works', async () => {
    // Master corrective brief, issue 12: "Do not allow date of birth alone to reset an account."
    const call = async (mod: any, url: string, body: unknown) => (await mod.POST({ request: new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Response;
    const dob = await call(await import('../src/pages/api/auth/reset-password'), 'https://www.mmakf.in/api/auth/reset-password', { email: signInId, dob: '2001-04-09', newPassword: 'a brand new passphrase 3', confirm: 'a brand new passphrase 3' });
    expect(dob.status).toBe(410);
    expect((await dob.json()).error).toContain('/account/recover');
    const questions = await call(await import('../src/pages/api/auth/recovery-questions'), 'https://www.mmakf.in/api/auth/recovery-questions', { answers: [] });
    expect(questions.status).toBe(410);
    const recover = await import('../src/pages/api/auth/recover');
    for (const action of ['send-new-password', 'reset-with-answers']) {
      const r = await call(recover, 'https://www.mmakf.in/api/auth/recover', { action, signIn: signInId, dob: '2001-04-09', answers: [], newPassword: 'a brand new passphrase 3', confirm: 'a brand new passphrase 3' });
      expect(r.status, action).toBe(410);
      expect((await r.json()).error, action).toContain('Email me a link');
    }
    // The password did not change.
    expect((await signIn(db, signInId, 'a brand new passphrase 3')).ok).toBe(false);
    expect((await signIn(db, signInId, 'a brand new passphrase 1')).ok).toBe(true);
    // And no page offers them.
    const page = readFileSync('src/pages/account/recover.astro', 'utf8');
    for (const step of ['send-new-password', 'dob', 'reset-with-answers']) expect(page).not.toContain(`data-step="${step}"`);
    expect(page).not.toMatch(/type="date"|RECOVERY_QUESTIONS|temporary password/);
    for (const f of ['src/pages/my/index.astro', 'src/pages/admin/index.astro']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/Reset password with date of birth|\/api\/auth\/reset-password|member-reset|resetSubmit/);
    }
    expect(readFileSync('src/pages/admin/password.astro', 'utf8')).not.toMatch(/rqForm|recovery-questions|RECOVERY_QUESTIONS/);
  });

  it('every reset is confirmed to the account\'s own email; a privileged account\'s reset also alerts the office', async () => {
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Uma Pillai', email: 'uma.pillai@example.com' });
    await sendResetLink(db, signInOf(r));
    expect(await resetWithLink(db, linkOf(sent[0].text), 'a brand new passphrase 1')).toBe(true);
    const notice = sent.find((m) => /password was changed/i.test(m.subject));
    expect(notice).toMatchObject({ to: 'uma.pillai@example.com', subject: 'Your MMAKF password was changed' });
    expect(notice!.text).toContain('signed out');
    expect(notice!.text).not.toContain('a brand new passphrase 1');
    // Nobody but the holder: no office alert for an ordinary member.
    const { securityEvents } = await import('../src/db/security-events');
    expect(await db.select().from(securityEvents).where(and(eq(securityEvents.userId, r.userId), eq(securityEvents.kind, 'password_reset_privileged')))).toHaveLength(0);
    // An office account: the holder is told, and so is the office, at once.
    const staff = await createUser(db, { email: 'desk.head@example.com', password: 'correct horse battery staple 9' });
    await grantRole(db, sys, { userId: staff.id, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
    sent.length = 0;
    expect(await sendResetLink(db, 'desk.head@example.com')).toBe('sent');
    expect(await resetWithLink(db, linkOf(sent[0].text), 'a brand new passphrase 2')).toBe(true);
    const ev = await db.select().from(securityEvents).where(and(eq(securityEvents.userId, staff.id), eq(securityEvents.kind, 'password_reset_privileged')));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ severity: 'high', detail: { via: 'emailed_link' } });
    expect(sent.some((m) => m.to === 'desk.head@example.com' && /password was changed/i.test(m.subject))).toBe(true);
    expect(sent.some((m) => /security HIGH/i.test(m.subject))).toBe(true);
    // The token is never in the alert.
    expect(sent.filter((m) => /security/i.test(m.subject)).map((m) => m.text).join(' ')).not.toMatch(/link=/);
  });

  it('the link brings the person back to the page they started from, and only to a page of this site', async () => {
    expect(safeNextPath('/enter/NKL-2027')).toBe('/enter/NKL-2027');
    expect(safeNextPath('/checkout?x=1#pay')).toBe('/checkout?x=1#pay');
    for (const bad of ['//evil.example', 'https://evil.example/', '/a b', '/a\\b', 'enter', '', null, `/${'x'.repeat(300)}`]) expect(safeNextPath(bad), String(bad)).toBe('');
    mailbox();
    sent.length = 0;
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Vikram Rao', email: 'vikram.rao@example.com' });
    expect(await sendResetLink(db, signInOf(r), new Date(), 'mmakf', '/enter/NKL-2027')).toBe('sent');
    expect(sent[0].text).toMatch(/\/account\/recover\?link=[A-Za-z0-9_-]{43}&next=%2Fenter%2FNKL-2027\n/);
    sent.length = 0;
    expect(await sendResetLink(db, signInOf(r), new Date(), 'mmakf', 'https://evil.example/')).toBe('sent');
    expect(sent[0].text).not.toContain('next=');
    // The page keeps it for the "Sign in" button after the reset, and /my sends it on.
    const page = readFileSync('src/pages/account/recover.astro', 'utf8');
    expect(page).toContain("const next = safeNextPath(Astro.url.searchParams.get('next'));");
    expect(page).toContain('href={signInHref}');
    expect(page).toContain('<input type="hidden" name="next" value={next} />');
    const my = readFileSync('src/pages/my/index.astro', 'utf8');
    expect(my).toContain("`/account/recover?next=${encodeURIComponent(nextParam)}` : '/account/recover'");
  });

  it('every reset ends the other sessions and is audited', async () => {
    const user = await userBySignIn(db, signInId);
    const rows = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entityType, 'user'), eq(s.auditEvents.entityId, String(user.id)), eq(s.auditEvents.action, 'password_reset')));
    const vias = rows.map((r: any) => r.newValue?.via).filter(Boolean);
    expect(vias).toContain('emailed_code');
    expect(vias).not.toEqual(expect.arrayContaining(['emailed_new_password']));
    expect(vias).not.toEqual(expect.arrayContaining(['recovery_questions']));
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
    expect(my).toContain('href={recoverHref}>Forgotten your password?</a>');
    expect(my).toContain('not the password of your email mailbox');
    const page = readFileSync('src/pages/account/recover.astro', 'utf8');
    expect(page).toContain("'X-Robots-Tag', 'noindex'");
    for (const step of ['send-link', 'reset-with-link', 'send-code-whatsapp', 'reset-with-code']) expect(page).toContain(`data-step="${step}"`);
    // The link is the first way, open; its secret leaves the address bar and is never sent on as a referrer.
    expect(page.indexOf('data-step="send-link"')).toBeLessThan(page.indexOf('data-step="send-code-whatsapp"'));
    expect(page).toContain("'Referrer-Policy', 'no-referrer'");
    expect(page).toContain("history.replaceState(null, '', location.pathname)");
    // The API takes the link without a sign-in name, before it asks for one.
    const api = readFileSync('src/pages/api/auth/recover.ts', 'utf8');
    expect(api.indexOf("action === 'reset-with-link'")).toBeLessThan(api.indexOf('const signIn ='));
  });
});

// Owner, 24 December 2026: "when I tried to send reset link it didn't come".
// The page answers the same either way (nobody learns whether an account
// exists), so the reason is written to the server log, for the office only:
// never the address, never what was typed.
describe('why a reset email did or did not go, in the server log', () => {
  const lines = (spy: any) => spy.mock.calls.map((c: any[]) => String(c[0])).filter((l: string) => l.includes('recover.email'));

  it('names the reason for each answer, and never the address or what was typed', async () => {
    mailbox();
    const info = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await sendResetLink(db, 'nobody.at.all@example.com', new Date(), 'kin')).toBe('not-sent');
      const noMail = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Asha Rao', phone: '9876500411' });
      expect(await sendResetLink(db, signInOf(noMail))).toBe('not-sent');
      const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Bina Das', email: 'bina.das.log@example.com' });
      expect(await sendResetLink(db, signInOf(r))).toBe('sent');
      for (let i = 1; i < SENDS_PER_HOUR; i++) await sendResetLink(db, signInOf(r));
      expect(await sendResetLink(db, signInOf(r))).toBe('not-sent');
      const all = [...lines(warn), ...lines(info)].join('\n');
      expect(lines(warn).join('\n')).toMatch(/"kind":"link","site":"kin","outcome":"no-usable-account"/);
      expect(lines(warn).join('\n')).toMatch(/"outcome":"no-email-on-account"/);
      expect(lines(warn).join('\n')).toMatch(/"outcome":"hourly-limit"/);
      expect(lines(info).join('\n')).toMatch(/"site":"mmakf","outcome":"sent"/);
      expect(all).not.toMatch(/nobody\.at\.all|bina\.das|9876500411/);
    } finally {
      info.mockRestore();
      warn.mockRestore();
    }
  });

  it('a mailbox that refuses: logged as not sent, with the reason and no address', async () => {
    process.env.EMAIL_FROM = 'office@mmakf.in';
    process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
    globalThis.fetch = vi.fn(async () => new Response('rejected for carla.log@example.com', { status: 550 })) as any;
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Carla Pinto', email: 'carla.log@example.com' });
      expect(await sendResetCode(db, signInOf(r))).toBe('not-sent');
      const out = lines(warn).join('\n');
      expect(out).toMatch(/"kind":"code","site":"mmakf","outcome":"mail-not-sent"/);
      expect(out).not.toContain('carla.log@example.com');
    } finally {
      warn.mockRestore();
    }
  });
});

// Owner, 24 December 2026: "there is no reset link in the mmakf user account".
// /my/security (and karate.net.in/security) now carry a password form and the
// reset link; the form is a plain POST handled by src/lib/session-page.ts.
describe('changing the password from the account\'s own page', () => {
  let userId: number;
  let identity: any;
  const post = (fields: Record<string, string>, ip: string) => {
    const body = new URLSearchParams({ act: 'change-password', ...fields });
    const request = new Request('https://www.mmakf.in/my/security', {
      method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
    });
    return handleSessionPost({ request } as any, identity, '/my/security');
  };
  const code = (res: Response | null) => new URL(String(res?.headers.get('location')), 'https://www.mmakf.in').searchParams.get('pw');

  beforeAll(async () => {
    const r = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Deepa Nair', email: 'deepa.pw@example.com' });
    userId = r.userId;
    await db.update(s.users).set({ passwordHash: await hashPassword('the old passphrase 2026'), mustChangePassword: 'no' } as any).where(eq(s.users.id, userId));
    const [u] = await db.select().from(s.users).where(eq(s.users.id, userId));
    identity = { via: 'user', userId, sid: null, principal: await resolvePrincipal(db, userId, u.sessionEpoch ?? 0) };
  });

  it('refuses each mistake with its own short code, and changes nothing', async () => {
    expect(code(await post({ currentPassword: 'the old passphrase 2026', newPassword: 'a new passphrase 2027', confirm: 'a new passphrase 2028' }, '10.0.0.1'))).toBe('mismatch');
    expect(code(await post({ currentPassword: 'not the password at all', newPassword: 'a new passphrase 2027', confirm: 'a new passphrase 2027' }, '10.0.0.2'))).toBe('wrong');
    expect(code(await post({ currentPassword: 'the old passphrase 2026', newPassword: 'short', confirm: 'short' }, '10.0.0.3'))).toBe('short');
    expect(code(await post({ currentPassword: 'the old passphrase 2026', newPassword: 'the old passphrase 2026', confirm: 'the old passphrase 2026' }, '10.0.0.4'))).toBe('same');
    expect(code(await post({ currentPassword: '', newPassword: '', confirm: '' }, '10.0.0.5'))).toBe('missing');
    expect((await signIn(db, 'deepa.pw@example.com', 'the old passphrase 2026')).ok).toBe(true);
    // Every code the page can be sent has its sentence, and none names an institution: both sites use it.
    for (const c of ['done', 'wrong', 'mismatch', 'short', 'long', 'blank', 'same', 'missing', 'busy', 'failed']) {
      expect(PASSWORD_NOTICES[c]?.text, c).toBeTruthy();
      expect(PASSWORD_NOTICES[c].text).not.toMatch(/MMAKF|Karate India/);
    }
  });

  it('changes it, keeps this device signed in, and the old password stops working', async () => {
    const res = await post({ currentPassword: 'the old passphrase 2026', newPassword: 'a new passphrase 2027', confirm: 'a new passphrase 2027' }, '10.0.0.6');
    expect(res?.status).toBe(303);
    expect(res?.headers.get('location')).toBe('/my/security?pw=done#password');
    expect(res?.headers.get('set-cookie')).toMatch(/mmakf_user=/);
    // The new cookie works: it carries the epoch changePassword() wrote (no second read that could fail after the change).
    const who = await identify(String(res?.headers.get('set-cookie')).split(';')[0]);
    expect(who?.via).toBe('user');
    expect(who?.principal?.userId).toBe(userId);
    expect(readFileSync('src/lib/session-page.ts', 'utf8')).toContain('({ epoch } = await changePassword(');
    expect((await signIn(db, 'deepa.pw@example.com', 'a new passphrase 2027')).ok).toBe(true);
    expect((await signIn(db, 'deepa.pw@example.com', 'the old passphrase 2026')).ok).toBe(false);
  });

  it('is limited like sign-in: the sixth try in a minute from one place is refused', async () => {
    const codes: Array<string | null> = [];
    // rateLimit() counts in fixed one-minute windows: the clock is held inside one, or a run that
    // crosses a whole minute would start counting again and the sixth try would pass.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Math.floor(Date.now() / 60_000) * 60_000 + 1_000);
    try {
      for (let i = 0; i < 6; i++) codes.push(code(await post({ currentPassword: 'wrong guess number ' + i, newPassword: 'a newer passphrase 2028', confirm: 'a newer passphrase 2028' }, '10.0.9.9')));
    } finally {
      clock.mockRestore();
    }
    expect(codes.slice(0, 5)).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'wrong']);
    expect(codes[5]).toBe('busy');
  });

  it('both security pages carry the form and the reset link; the member page and the account menu link to it', () => {
    const my = readFileSync('src/pages/my/security.astro', 'utf8');
    expect(my).toContain('<PasswordChange recoverHref="/account/recover?next=%2Fmy%2Fsecurity"');
    expect(my).toContain('<h1>Password and security</h1>');
    // The site-wide `section { padding: 108px 0 }` left 200 px gaps between the page's three blocks.
    expect(my).toContain('.mfa-page > :global(section) { padding: 0; border-top: 0; }');
    // An action, as a11y.css draws it: the 1.4.1 rule's :not(.link-cta) outranks a page rule for a plain link.
    expect(my).toContain('<p class="mfa-back"><a class="link-cta" href="/my">← Your MMAKF page</a></p>');
    const kin = readFileSync('src/pages/kin/account/security.astro', 'utf8');
    expect(kin).toContain('<PasswordChange recoverHref="/recover"');
    const form = readFileSync('src/components/PasswordChange.astro', 'utf8');
    expect(form).toContain('name="act" value="change-password"');
    expect(form).toContain('href={recoverHref}>Email me a reset link</a>');
    expect(form).toContain('method="post"');
    expect(form.replace(/^\/\/.*$/gm, '')).not.toMatch(/MMAKF|Karate India|mmakf\.in|karate\.net\.in/);
    expect(readFileSync('src/pages/my/index.astro', 'utf8')).toContain('<a href="/my/security">Password and security</a>');
    expect(readFileSync('src/lib/account-areas.ts', 'utf8')).toContain("href: '/my/security', label: 'Password and security'");
  });
});
