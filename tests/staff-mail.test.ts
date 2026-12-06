// Staff mailboxes (owner, 6 December 2026): staff sign-in names are real
// mailboxes, written to from the portal, and the super administrator sees all of
// the mail activity. src/db/staff-mail.ts, against every migration. No mail
// server is ever reached: the transport is replaced for the whole suite.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { staffMailboxes, staffMailMessages } from '../src/db/staff-mail.schema';
import { __setTestClient } from '../src/db';
import { createUser, grantRole, resolvePrincipal, revokeRole } from '../src/db/users';
import { createAccount } from '../src/db/accounts';
import { ensureSignInIds, contactEmail, isSignInId, departmentOf, staffDepartment, STAFF_ROLES } from '../src/db/sign-in-ids';
import {
  __setStaffMailTransportForTests, connectMailbox, disconnectMailbox, sendStaffMail, staffIdentity, myMailbox, myMessages,
  mailOverview, mailLog, mailMessage, mailboxEvents, parseRecipients, SEND_LIMITS, MAIL_PROVIDERS,
} from '../src/db/staff-mail';
import { canAnywhere, legacyAdminPrincipal, ROLES } from '../src/lib/rbac';
import { ADMIN_GROUPS } from '../src/lib/surface';

process.env.DATABASE_URL = 'postgresql://staff-mail-test/pglite';
const KEY = 'a staff mail test sealing key, long enough';
let db: any;
const sys = { principal: legacyAdminPrincipal(), reason: 'test', authority: 'test' } as any;
let superAdmin: any;
let fedAdmin: any;
let coach: { userId: number; address: string; principal: any };
const configs: any[] = [];
const delivered: any[] = [];
let refuse: any = null;

async function principalOf(userId: number) {
  const [u] = await db.select().from(s.users).where(eq(s.users.id, userId));
  return resolvePrincipal(db, userId, u.sessionEpoch ?? 0);
}

beforeAll(async () => {
  process.env.ADMIN_SESSION_SECRET = KEY;
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  __setStaffMailTransportForTests((cfg) => ({
    verify: async () => { configs.push(cfg); if (refuse) throw refuse; return true; },
    sendMail: async (m) => { if (refuse) throw refuse; delivered.push({ cfg, m }); return { messageId: `<t${delivered.length}@test>` }; },
  }));

  const sa = await createUser(db, { email: 'owner@example.com', password: 'correct horse battery staple 8' });
  await grantRole(db, sys, { userId: sa.id, role: 'SUPER_ADMIN', scopeType: 'national', scopeId: null });
  await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, sa.id));
  superAdmin = await principalOf(sa.id);
  const fa = await createUser(db, { email: 'ops@example.com', password: 'correct horse battery staple 8' });
  await grantRole(db, sys, { userId: fa.id, role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null });
  await db.update(s.users).set({ mfaEnrolledAt: new Date() } as any).where(eq(s.users.id, fa.id));
  fedAdmin = await principalOf(fa.id);

  const ctx = { principal: superAdmin, reason: 'test', authority: 'user' };
  const r = await createAccount(db, ctx, { typeKey: 'instructor', scopeType: 'national', fullName: 'Vikram Singh', email: 'vikram.own@gmail.com' });
  coach = { userId: r.userId, address: r.signInId!, principal: await principalOf(r.userId) };
}, 120_000);

afterAll(() => { __setStaffMailTransportForTests(null); delete process.env.ADMIN_SESSION_SECRET; });

describe('who has an MMAKF address', () => {
  it('staff roles only, each under its department; learners, parents, client institutions and KIN have none', () => {
    expect(coach.address).toBe('vikram.singh@coach.mmakf.in');
    expect(isSignInId(coach.address)).toBe(true);
    expect(departmentOf(coach.address)).toBe('coach');
    expect(departmentOf('admin@mmakf.in')).toBeNull();
    for (const role of ['MEMBER', 'ATHLETE', 'PARENT', 'INSTITUTION_ADMIN', 'INSTITUTION_COORDINATOR', 'KIN_ADMIN', 'KIN_STAFF']) {
      expect(STAFF_ROLES).not.toContain(role);
    }
    // Every other role is somebody's job at the federation, and has a department.
    for (const role of ROLES.filter((r) => !['MEMBER', 'ATHLETE', 'PARENT', 'INSTITUTION_ADMIN', 'INSTITUTION_COORDINATOR', 'KIN_ADMIN', 'KIN_STAFF'].includes(r))) {
      expect(staffDepartment([role]), role).not.toBeNull();
    }
    expect(staffDepartment(['INSTRUCTOR', 'FINANCE_OFFICER'])!.label).toBe('finance');   // the senior one
  });
});

describe('connecting a mailbox', () => {
  it('a learner, or a staff member without a department name, has no mailbox to connect', async () => {
    const ctx = { principal: superAdmin, reason: 'test', authority: 'user' };
    const learner = await createAccount(db, ctx, { typeKey: 'member', fullName: 'Asha Rani', email: 'asha@gmail.com' });
    const lp = await principalOf(learner.userId);
    expect(await staffIdentity(db, lp)).toBeNull();
    await expect(sendStaffMail(db, lp, { to: 'x@gmail.com', subject: 'Hi', body: 'Hi' })).rejects.toMatchObject({ code: 'not_staff' });
    await expect(connectMailbox(db, superAdmin, { userId: learner.userId, provider: 'godaddy', password: 'pw' })).rejects.toMatchObject({ code: 'no_name' });
    // Someone else's mailbox: not theirs to connect.
    await expect(connectMailbox(db, lp, { userId: coach.userId, provider: 'godaddy', password: 'pw' })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('a wrong password is refused at the mail server and nothing is kept', async () => {
    refuse = Object.assign(new Error('Invalid login: 535 Authentication failed'), { code: 'EAUTH', responseCode: 535 });
    await expect(connectMailbox(db, coach.principal, { userId: coach.userId, provider: 'godaddy', password: 'wrong one' }))
      .rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('refused the sign-in') });
    refuse = null;
    expect(await db.select().from(staffMailboxes)).toHaveLength(0);
    // The server is the provider's own, signed in to as the staff address itself.
    expect(configs.at(-1)).toMatchObject({ host: 'smtpout.secureserver.net', port: 465, secure: true, auth: { user: coach.address } });
    await expect(connectMailbox(db, coach.principal, { userId: coach.userId, provider: 'mail.attacker.example', password: 'x' }))
      .rejects.toMatchObject({ code: 'bad_provider' });
  });

  it('an accepted password is kept sealed, never in clear, and the connection is audited', async () => {
    await connectMailbox(db, coach.principal, { userId: coach.userId, provider: 'godaddy', password: 'Mailbox-Pass-2026' });
    const [row] = await db.select().from(staffMailboxes).where(eq(staffMailboxes.userId, coach.userId));
    expect(row).toMatchObject({ address: coach.address, provider: 'godaddy', status: 'connected' });
    expect(row.secretSealed).toMatch(/^v1\./);
    expect(row.secretSealed).not.toContain('Mailbox-Pass-2026');
    const view = await myMailbox(db, coach.userId);
    expect(view).toMatchObject({ status: 'connected', providerLabel: MAIL_PROVIDERS.godaddy.label });
    expect(JSON.stringify(view)).not.toContain('v1.');
    const events = await mailboxEvents(db, superAdmin);
    expect(events[0]).toMatchObject({ action: 'create', value: { address: coach.address, by: 'the staff member' } });
    // Now a real mailbox: mail may go to it when the person has no other address.
    const [u] = await db.select().from(s.users).where(eq(s.users.id, coach.userId));
    expect(await contactEmail(db, { ...u, email: u.username, personId: null })).toBe(coach.address);
  });
});

describe('sending', () => {
  it('goes out through the staff member\'s own mailbox, as their address, and is kept', async () => {
    delivered.length = 0;
    const r = await sendStaffMail(db, coach.principal, { to: 'Principal@DAV-School.in; parent.one@gmail.com', cc: 'parent.one@gmail.com, office@mmakf.in', subject: 'Grading on\r\nSunday', body: 'Namaste,\r\nThe grading is on Sunday at 9.' });
    expect(delivered).toHaveLength(1);
    const { cfg, m } = delivered[0];
    expect(cfg.auth).toEqual({ user: coach.address, pass: 'Mailbox-Pass-2026' });
    expect(m).toMatchObject({ from: { name: 'Vikram Singh (MMAKF)', address: coach.address }, to: ['principal@dav-school.in', 'parent.one@gmail.com'], cc: ['office@mmakf.in'], subject: 'Grading on Sunday', text: 'Namaste,\nThe grading is on Sunday at 9.' });
    const [kept] = await db.select().from(staffMailMessages).where(eq(staffMailMessages.id, r.id));
    expect(kept).toMatchObject({ senderUserId: coach.userId, fromAddress: coach.address, status: 'sent', providerMessageId: '<t1@test>' });
    expect((await myMessages(db, coach.userId)).map((x: any) => x.subject)).toEqual(['Grading on Sunday']);
  });

  it('refuses addresses that cannot receive mail, too many people, and empty messages', async () => {
    expect(parseRecipients('a@gmail.com, probe@example.com, not-an-address')).toEqual({ ok: ['a@gmail.com'], bad: ['probe@example.com', 'not-an-address'] });
    await expect(sendStaffMail(db, coach.principal, { to: 'probe@example.com', subject: 'x', body: 'x' })).rejects.toMatchObject({ code: 'bad_recipient' });
    const many = Array.from({ length: SEND_LIMITS.recipients + 1 }, (_, i) => `p${i}@gmail.com`).join(',');
    await expect(sendStaffMail(db, coach.principal, { to: many, subject: 'x', body: 'x' })).rejects.toMatchObject({ code: 'too_many' });
    await expect(sendStaffMail(db, coach.principal, { to: 'a@gmail.com', subject: ' ', body: 'x' })).rejects.toMatchObject({ code: 'no_subject' });
    await expect(sendStaffMail(db, coach.principal, { to: 'a@gmail.com', subject: 'x', body: '  ' })).rejects.toMatchObject({ code: 'no_body' });
  });

  it('a refusal at the server is kept as not sent, and a refused password marks the mailbox', async () => {
    refuse = Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 });
    await expect(sendStaffMail(db, coach.principal, { to: 'a@gmail.com', subject: 'Refused', body: 'x' })).rejects.toMatchObject({ code: 'send_failed' });
    refuse = null;
    const [failed] = await db.select().from(staffMailMessages).where(eq(staffMailMessages.subject, 'Refused'));
    expect(failed).toMatchObject({ status: 'failed' });
    expect((await myMailbox(db, coach.userId))!.status).toBe('failing');
    // The right password again.
    await connectMailbox(db, superAdmin, { userId: coach.userId, provider: 'godaddy', password: 'Mailbox-Pass-2026' });
    expect((await myMailbox(db, coach.userId))!.status).toBe('connected');
  });

  it('a few dozen an hour at most', async () => {
    const now = new Date();
    const filler = Array.from({ length: SEND_LIMITS.perHour }, () => ({ senderUserId: coach.userId, fromAddress: coach.address, toAddresses: ['a@gmail.com'], ccAddresses: [], subject: 'filler', body: 'x', status: 'sent', createdAt: now }));
    await db.insert(staffMailMessages).values(filler);
    await expect(sendStaffMail(db, coach.principal, { to: 'a@gmail.com', subject: 'One more', body: 'x' }, new Date(now.getTime() + 1000))).rejects.toMatchObject({ code: 'limit' });
    await db.delete(staffMailMessages).where(eq(staffMailMessages.subject, 'filler'));
  });
});

describe('the super administrator sees all of it; nobody else does', () => {
  it('only the super administrator holds mail:oversee', () => {
    expect(canAnywhere(superAdmin, 'mail:oversee')).toBe(true);
    expect(canAnywhere(fedAdmin, 'mail:oversee')).toBe(false);
    expect(canAnywhere(coach.principal, 'mail:oversee')).toBe(false);
    const entry = ADMIN_GROUPS.flatMap((g) => g.modules).find((m) => m.href === '/admin/mail');
    expect(entry).toMatchObject({ action: 'mail:oversee' });
  });

  it('every address, its mailbox, every message and each message in full', async () => {
    const staff = await mailOverview(db, superAdmin);
    const row = staff.find((x: any) => x.userId === coach.userId)!;
    expect(row).toMatchObject({ address: coach.address, department: 'coach', mailbox: 'connected', sent30: 1 });
    const log = await mailLog(db, superAdmin);
    expect(log.map((m: any) => m.subject)).toEqual(expect.arrayContaining(['Grading on Sunday', 'Refused']));
    const full = await mailMessage(db, superAdmin, log.find((m: any) => m.subject === 'Grading on Sunday').id);
    expect(full.body).toBe('Namaste,\nThe grading is on Sunday at 9.');
    expect((await mailLog(db, superAdmin, { senderUserId: coach.userId })).every((m: any) => m.senderUserId === coach.userId)).toBe(true);
    for (const f of [() => mailOverview(db, fedAdmin), () => mailLog(db, coach.principal), () => mailMessage(db, fedAdmin, 1), () => mailboxEvents(db, fedAdmin)]) {
      await expect(f()).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it('the super administrator can disconnect any mailbox; the password is forgotten', async () => {
    await expect(disconnectMailbox(db, fedAdmin, coach.userId)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await disconnectMailbox(db, superAdmin, coach.userId)).toBe(true);
    const [row] = await db.select().from(staffMailboxes).where(eq(staffMailboxes.userId, coach.userId));
    expect(row).toMatchObject({ status: 'disconnected', secretSealed: null });
    await expect(sendStaffMail(db, coach.principal, { to: 'a@gmail.com', subject: 'x', body: 'x' })).rejects.toMatchObject({ code: 'not_connected' });
  });

  it('when the staff role ends, the name is retired and the mailbox disconnected; the person still signs in', async () => {
    await connectMailbox(db, coach.principal, { userId: coach.userId, provider: 'titan', password: 'Mailbox-Pass-2026' });
    expect(configs.at(-1)).toMatchObject({ host: 'smtp.titan.email', port: 465 });
    const [b] = await db.select().from(s.roleBindings).where(eq(s.roleBindings.userId, coach.userId));
    await revokeRole(db, { principal: superAdmin, reason: 'left', authority: 'user' } as any, b.id, 'left the federation');
    await ensureSignInIds(db);
    const [u] = await db.select().from(s.users).where(eq(s.users.id, coach.userId));
    expect(u.username).toBeNull();
    expect((await myMailbox(db, coach.userId))!.status).toBe('disconnected');
    const { signIn } = await import('../src/db/users');
    expect((await signIn(db, coach.address, 'nothing')).ok).toBe(false);   // found, wrong password: the name still leads to the account
    const [row] = await db.select({ failed: s.users.failedAttempts }).from(s.users).where(eq(s.users.id, coach.userId));
    expect(row.failed).toBe(1);
  });
});

describe('the pages', () => {
  it('/my/mail tells the writer the super administrator can read what they send, before they send it', () => {
    const page = readFileSync('src/pages/my/mail.astro', 'utf8');
    const notice = page.indexOf('the super administrator can read it');
    expect(notice).toBeGreaterThan(0);
    expect(notice).toBeLessThan(page.indexOf('>Send</button>'));
    // The mailbox's own address beside its password, so a password manager can fill the right one.
    expect(page).toMatch(/autocomplete="username" readonly/);
    expect(page).toContain('autocomplete="current-password"');
    expect(page).not.toMatch(/value=\{[^}]*password/i);
  });

  it('/admin/mail is the super administrator\'s alone', () => {
    const page = readFileSync('src/pages/admin/mail.astro', 'utf8');
    expect(page).toContain('requires="mail:oversee"');
    expect(page).toContain("canAnywhere(principal, 'mail:oversee')");
  });
});
