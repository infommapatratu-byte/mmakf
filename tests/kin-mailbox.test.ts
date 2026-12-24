// Karate India Network's own sender (owner, 24 December 2026: "mail should go
// by connect@karate.net.in for KIN"), and a server log line for every direct
// email that does not go ("when I tried to send reset link it didn't come").
//
// Two fake mail servers on loopback, one for each mailbox, that accept every
// message and remember who signed in and who it was from. No real email is sent.
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createServer, type Socket } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { tasks } from '../src/db/operations.schema';
import { sendEmailNow, kinSmtpConfig, kinMailStatus, withoutAddresses, transportStatus, emailsSentToday, closeResolvedMailTasks, clearEmailPause } from '../src/lib/notifications';

const KEYS = ['EMAIL_FROM', 'EMAIL_PROVIDER_URL', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_SECURE',
  'KIN_SMTP_HOST', 'KIN_SMTP_PORT', 'KIN_SMTP_USER', 'KIN_SMTP_PASS', 'KIN_SMTP_SECURE', 'KIN_EMAIL_FROM'];
afterEach(() => { for (const k of KEYS) delete process.env[k]; vi.restoreAllMocks(); });

/** A mail server that signs anyone in; it accepts every message, or refuses each with `refusal`. */
async function mailServer(refusal?: string) {
  const seen: Array<{ user: string; from: string }> = [];
  const sockets = new Set<Socket>();
  const server = createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    let buf = '';
    let user = '';
    let data = false;
    sock.write('220 test.local ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; sock.write('250 OK queued\r\n'); } continue; }
        const [verb, ...rest] = line.split(' ');
        const v = verb.toUpperCase();
        if (v === 'EHLO' || v === 'HELO') sock.write('250-test.local\r\n250 AUTH PLAIN\r\n');
        else if (v === 'AUTH') {
          // AUTH PLAIN <base64 of \0user\0pass>
          user = Buffer.from(rest[1] ?? '', 'base64').toString('utf8').split('\0')[1] ?? '';
          sock.write('235 2.7.0 Authentication successful\r\n');
        } else if (v === 'MAIL') {
          if (refusal) { sock.write(`${refusal}\r\n`); continue; }
          seen.push({ user, from: /<([^>]*)>/.exec(line)?.[1] ?? '' });
          sock.write('250 OK\r\n');
        } else if (v === 'DATA') { data = true; sock.write('354 go ahead\r\n'); }
        else if (v === 'QUIT') { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return {
    port: (server.address() as any).port as number,
    seen,
    close: () => new Promise<void>((resolve) => { for (const sk of sockets) sk.destroy(); server.close(() => resolve()); }),
  };
}

function federationMailbox(port: number) {
  Object.assign(process.env, { EMAIL_FROM: 'MMAKF <admin@mmakf.in>', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_SECURE: 'false', SMTP_USER: 'admin@mmakf.in', SMTP_PASS: 'test-only' });
}
function kinMailbox(port: number) {
  Object.assign(process.env, { KIN_SMTP_HOST: '127.0.0.1', KIN_SMTP_PORT: String(port), KIN_SMTP_SECURE: 'false', KIN_SMTP_USER: 'connect@karate.net.in', KIN_SMTP_PASS: 'test-only', KIN_EMAIL_FROM: 'Karate India Network <connect@karate.net.in>' });
}

describe('Karate India Network mailbox settings', () => {
  it('has none until its own user and password are set, and then is sent in its own name', () => {
    expect(kinSmtpConfig()).toBeNull();
    process.env.SMTP_HOST = 'smtp.titan.email';
    process.env.KIN_SMTP_USER = 'connect@karate.net.in';
    expect(kinSmtpConfig(), 'a user without a password is not a mailbox').toBeNull();
    process.env.KIN_SMTP_PASS = 'test-only';
    const cfg = kinSmtpConfig()!;
    // The federation mailbox's server, unless KIN's is named.
    expect(cfg).toMatchObject({ host: 'smtp.titan.email', port: 465, secure: true, user: 'connect@karate.net.in' });
    expect(cfg.from).toBe('Karate India Network <connect@karate.net.in>');
    process.env.KIN_EMAIL_FROM = 'KIN Office <connect@karate.net.in>';
    process.env.KIN_SMTP_HOST = 'smtp.other.example';
    expect(kinSmtpConfig()).toMatchObject({ host: 'smtp.other.example', from: 'KIN Office <connect@karate.net.in>' });
  });

  it('the communications page says which mailbox KIN mail goes from, never the password', () => {
    expect(kinMailStatus().configured).toBe(false);
    expect(kinMailStatus().reason).toMatch(/KIN_SMTP_USER, KIN_SMTP_PASS and KIN_EMAIL_FROM/);
    Object.assign(process.env, { SMTP_HOST: 'smtp.titan.email', KIN_SMTP_USER: 'connect@karate.net.in', KIN_SMTP_PASS: 'never-shown-anywhere' });
    expect(kinMailStatus()).toMatchObject({ configured: true });
    expect(kinMailStatus().reason).toContain('connect@karate.net.in');
    expect(kinMailStatus().reason).not.toContain('never-shown-anywhere');
    // Only the account emails asked for on karate.net.in use it; queued email such as receipts does not.
    expect(kinMailStatus().reason).toContain('asked for on karate.net.in');
    expect(kinMailStatus().reason).toContain('Its other email still goes from the federation mailbox.');
    expect(kinMailStatus().reason).not.toMatch(/receipt/i);
    // One email transport: queued mail reads "configured" as "the federation mailbox can send".
    expect(transportStatus().filter((t) => t.channel === 'email')).toHaveLength(1);
    const page = readFileSync('src/pages/admin/communications.astro', 'utf8');
    expect(page).toContain('{kinMail.reason}');
    expect(page).toContain('await checkKinMailbox()');
    // Either mailbox refusing is a failed check, not a pass with a sentence about it.
    expect(page).toContain('if (!r.ok || (kin && !kin.ok)) throw Object.assign(new Error(message), { keep: true });');
    // Both mailboxes' answers together run past 500 characters (review, 24 December 2026): shown whole.
    expect(page).toContain('.slice(0, e?.keep ? 1000 : 500)');
    // The day's count leaves KIN's own sends out (it is the federation mailbox's allowance), and says so.
    expect(page).toContain('<dt>Sent from the federation mailbox since midnight (IST)</dt>');
  });
});

describe('who an email is sent from', () => {
  it('Karate India Network email goes from connect@karate.net.in, signed in as that mailbox', async () => {
    const fed = await mailServer();
    const kin = await mailServer();
    federationMailbox(fed.port);
    kinMailbox(kin.port);
    try {
      const r = await sendEmailNow('member@example.com', 'Reset your Karate India Network password', 'text', { priority: 'high', label: 'Password reset link', brand: 'kin' });
      expect(r.sent).toBe(true);
      expect(kin.seen).toEqual([{ user: 'connect@karate.net.in', from: 'connect@karate.net.in' }]);
      expect(fed.seen, 'the federation mailbox was not used').toEqual([]);
      // MMAKF's own email still goes from the federation mailbox.
      expect((await sendEmailNow('member@example.com', 'Reset your MMAKF password', 'text', { priority: 'high', label: 'Password reset link' })).sent).toBe(true);
      expect(fed.seen).toEqual([{ user: 'admin@mmakf.in', from: 'admin@mmakf.in' }]);
      expect(kin.seen).toHaveLength(1);
    } finally {
      await fed.close();
      await kin.close();
    }
  }, 30_000);

  it('goes from KIN\'s mailbox even while the federation mailbox is not set up', async () => {
    const kin = await mailServer();
    kinMailbox(kin.port);
    try {
      expect((await sendEmailNow('member@example.com', 'Subject', 'text', { brand: 'kin' })).sent).toBe(true);
      expect(kin.seen).toHaveLength(1);
      expect((await sendEmailNow('member@example.com', 'Subject', 'text')).sent, 'MMAKF mail still needs its own mailbox').toBe(false);
    } finally {
      await kin.close();
    }
  }, 30_000);

  it('KIN\'s mailbox refusing: logged without the address, and the federation mailbox carries the email', async () => {
    const fed = await mailServer();
    const kin = await mailServer('550 5.7.1 member@example.com: sender not allowed');
    federationMailbox(fed.port);
    kinMailbox(kin.port);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await sendEmailNow('member@example.com', 'Subject', 'text', { brand: 'kin', label: 'Password reset link' })).sent).toBe(true);
      expect(fed.seen).toHaveLength(1);
      const logged = errors.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).toContain('email.kin_mailbox_failed');
      expect(logged).toContain('Password reset link');
      expect(logged).not.toContain('member@example.com');
    } finally {
      await fed.close();
      await kin.close();
    }
  }, 30_000);

  it('a direct email that fails is logged, without the address', async () => {
    const fed = await mailServer('550 5.1.1 member@example.com: mailbox unavailable');
    federationMailbox(fed.port);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await sendEmailNow('member@example.com', 'Subject', 'text', { label: 'Password reset link' })).sent).toBe(false);
      const line = errors.mock.calls.map((c) => String(c[0])).find((l) => l.includes('email.direct_failed'));
      expect(line, 'no log line for the failed email').toBeTruthy();
      expect(line).toContain('Password reset link');
      expect(line).not.toContain('member@example.com');
    } finally {
      await fed.close();
    }
  }, 30_000);

  it('an address in a refusal never reaches the log', () => {
    expect(withoutAddresses('550 5.1.1 <someone.else+tag@sub.example.co.in>: no such user')).toBe('550 5.1.1 <<address>>: no such user');
    expect(withoutAddresses(null)).toBe('');
    expect(withoutAddresses('x'.repeat(500))).toHaveLength(300);
  });
});

describe("KIN's mail in the federation mailbox's records", () => {
  // Review, 24 December 2026: a send from connect@karate.net.in was recorded like one from
  // admin@mmakf.in, so it used up that mailbox's daily allowance and closed the office's task
  // "the mailbox setting needs correcting" while admin@mmakf.in still refused everything.
  let db: any;
  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
    }
  }, 120_000);

  it('a send from KIN is recorded apart: not in the federation count, and it closes no federation task', async () => {
    const kin = await mailServer();
    kinMailbox(kin.port);
    // The federation mailbox refuses (nothing listens on port 1): email pauses and the office gets a task.
    Object.assign(process.env, { EMAIL_FROM: 'MMAKF <admin@mmakf.in>', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_SECURE: 'false', SMTP_USER: 'admin@mmakf.in', SMTP_PASS: 'wrong' });
    const open = async () => (await db.select().from(tasks)).filter((t: any) => String(t.idempotencyKey).startsWith('comms:email-config:') && t.status === 'open');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await sendEmailNow('a@example.com', 'Your code', 't', { db, priority: 'high', label: 'Sign-in code' })).sent).toBe(false);
      expect(await open()).toHaveLength(1);
      const counted = await emailsSentToday(db);
      await new Promise((r) => setTimeout(r, 25));
      // KIN's mailbox works: the reset link goes, and is recorded as KIN's.
      expect((await sendEmailNow('member@example.com', 'Reset your password', 't', { db, priority: 'high', label: 'Password reset link', brand: 'kin' })).sent).toBe(true);
      expect(kin.seen).toHaveLength(1);
      const rows = await db.select().from(s.notifications).where(eq(s.notifications.title, 'Password reset link'));
      expect(rows.map((r: any) => [r.channel, r.status, r.template])).toEqual([['email', 'sent', 'direct-kin']]);
      expect(await emailsSentToday(db), "not in admin@mmakf.in's allowance").toBe(counted);
      expect(await closeResolvedMailTasks(db)).toEqual({ closed: 0 });
      expect(await open(), "the federation mailbox's task stays open").toHaveLength(1);
      // A send from the federation mailbox itself still counts, and still closes the task.
      await db.insert(s.notifications).values({ channel: 'email', title: 'Receipt', body: 'b', template: null, status: 'sent', sentAt: new Date(Date.now() + 1000) });
      expect(await emailsSentToday(db)).toBe(counted + 1);
      expect((await closeResolvedMailTasks(db)).closed).toBe(1);
      expect(await open()).toHaveLength(0);
    } finally {
      await clearEmailPause(db);
      await kin.close();
    }
  }, 60_000);
});
