// Getting back into a KIN Global Security member's account (rule S1: no MMAKF
// or KIN administrator can take over a security member's account).
//
// The hole these tests close: recovery mail went to contactEmail(), which
// prefers a linked member record's email. An administrator could link a
// member's sign-in to a record whose mailbox they hold (or change that
// record's email), ask the public recovery page for a link, and set the
// password themselves; the "password changed" notice went to the same mailbox,
// and no security event was raised. Each test below is an attack that worked
// before the fix, or a check that ordinary accounts recover as before.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createPerson } from '../src/db/federation';
import { linkAccountToMember } from '../src/db/accounts';
import { sendResetLink, sendResetCode, resetWithLink, resetWithCode } from '../src/db/account-recovery';
import { bootstrapFirstDirector, verifyGsecAudit } from '../src/db/gsec';
import { securityEvents } from '../src/db/security-events';
import { registerAccount, KIN_STAFF_REGISTRATION_REFUSAL } from '../src/db/onboarding';
import type { Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://gsec-recovery-test/pglite';
let db: any; let client: PGlite;
const realFetch = globalThis.fetch;
const sent: Array<{ to: string; subject: string; text: string }> = [];
const admin: Principal = { userId: 1, label: 'admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = () => ({ principal: admin, reason: 'test' }) as any;
const run = (tx: any) => (text: string, params?: unknown[]) => tx.query(text, params as any[]).then((r: any) => r.rows as any[]);
const PW = 'correct horse battery staple 8';
// Each step is hours after the last, so the three-sends-an-hour limit never interferes.
const BASE = Date.now() + 3_600_000;
let step = 0;
const later = () => new Date(BASE + (step += 2) * 3_600_000);

let MEMBER: number; let KIN_PLAIN: number; let PARENT: number;
let rogueRecord: { id: number; federationId: string };

function mailbox() {
  process.env.EMAIL_FROM = 'office@mmakf.in';
  process.env.EMAIL_PROVIDER_URL = 'https://mail.example.test/send';
  globalThis.fetch = vi.fn(async (_u: any, init: any) => { const b = JSON.parse(init.body); sent.push({ to: b.to, subject: b.subject, text: b.text }); return new Response('{}', { status: 200 }); }) as any;
}
afterEach(() => { globalThis.fetch = realFetch; delete process.env.EMAIL_FROM; delete process.env.EMAIL_PROVIDER_URL; sent.length = 0; });
const to = (subject: RegExp) => sent.filter((m) => subject.test(m.subject)).map((m) => m.to);
const tokenIn = (text: string) => /\?link=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? '';
const codeIn = (text: string) => /is (\d{6})\./.exec(text)?.[1] ?? '';

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  __setTestClient(db);
  await db.insert(s.users).values({ id: 1, email: 'admin@example.test', status: 'active' } as any);
  await db.insert(s.roleBindings).values({ userId: 1, role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null, status: 'active' } as any);
  await db.execute(sql`select setval(pg_get_serial_sequence('users', 'id'), 10)`);
  MEMBER = (await createUser(db, { email: 'guard@karate.net.in', password: PW })).id;
  KIN_PLAIN = (await createUser(db, { email: 'desk@karate.net.in', password: PW })).id;
  PARENT = (await createUser(db, { email: 'parent@example.test', password: PW })).id;
  await client.transaction((tx) => bootstrapFirstDirector(run(tx), { email: 'guard@karate.net.in', displayName: 'Guard Director', operator: 'test' }, new Date()));
  // A record whose mailbox the administrator holds.
  rogueRecord = await createPerson(db, ctx(), { fullName: 'Rogue Record' } as any);
  await db.update(s.persons).set({ email: 'attacker@example.test' } as any).where(eq(s.persons.id, rogueRecord.id));
  const family = await createPerson(db, ctx(), { fullName: 'Family Record' } as any);
  await db.update(s.persons).set({ email: 'family@example.test' } as any).where(eq(s.persons.id, family.id));
  await db.update(s.users).set({ personId: family.id } as any).where(eq(s.users.id, PARENT));
}, 120_000);

describe('an administrator cannot point a security member’s recovery at their own mailbox', () => {
  it('linking a member’s sign-in to a member record is refused', async () => {
    await expect(linkAccountToMember(db, ctx(), { userId: MEMBER, memberId: rogueRecord.federationId }))
      .rejects.toMatchObject({ code: 'gsec_member' });
    const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, MEMBER));
    expect(u.personId).toBeNull();
  });

  it('linking any KIN staff account (name@karate.net.in) is refused, member or not', async () => {
    await expect(linkAccountToMember(db, ctx(), { userId: KIN_PLAIN, memberId: rogueRecord.federationId }))
      .rejects.toMatchObject({ code: 'kin_account' });
    const [u] = await db.select({ personId: s.users.personId }).from(s.users).where(eq(s.users.id, KIN_PLAIN));
    expect(u.personId).toBeNull();
  });

  it('even with a record linked behind the administration’s back, the link, the code and the “changed” notice go only to the member’s own address', async () => {
    // As if the link had been made directly in the database, or the record's email changed.
    await db.update(s.users).set({ personId: rogueRecord.id } as any).where(eq(s.users.id, MEMBER));
    mailbox();
    expect(await sendResetLink(db, 'guard@karate.net.in', later())).toBe('sent');
    expect(await sendResetCode(db, 'guard@karate.net.in', later())).toBe('sent');
    expect(to(/Reset your MMAKF password/)).toEqual(['guard@karate.net.in']);
    expect(to(/reset code/)).toEqual(['guard@karate.net.in']);
    expect(sent.some((m) => m.to === 'attacker@example.test')).toBe(false);

    const before = (await db.select().from(s.gsecAudit)).length;
    const link = tokenIn(sent.find((m) => /Reset your MMAKF password/.test(m.subject))!.text);
    expect(link).not.toBe('');
    sent.length = 0;
    expect(await resetWithLink(db, link, 'a fresh pass phrase for the guard 1', later())).toBe(true);
    expect(to(/password was changed/)).toEqual(['guard@karate.net.in']);
    expect(sent.some((m) => m.to === 'attacker@example.test')).toBe(false);

    // Written to the security audit chain, which still verifies; the row names the staff id only.
    const rows = (await db.select().from(s.gsecAudit)).filter((r: any) => r.action === 'account.recover');
    expect((await db.select().from(s.gsecAudit)).length).toBe(before + 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorUserId: MEMBER, actorLabel: 'self-recovery', entity: 'users', entityRef: String(MEMBER) });
    expect(Object.keys(rows[0].detail).sort()).toEqual(['staffId', 'what']);
    expect(rows[0].detail.what).toBe('password');
    expect(JSON.stringify(rows[0].detail)).not.toMatch(/@/);
    expect((await verifyGsecAudit(db)).ok).toBe(true);

    // A member counts as privileged: the office is alerted at once.
    const events = await db.select().from(securityEvents).where(and(eq(securityEvents.userId, MEMBER), eq(securityEvents.kind, 'password_reset_privileged')));
    expect(events).toHaveLength(1);
    expect(events[0].severity).toBe('high');
  });

  it('a reset with a code is on the chain too', async () => {
    mailbox();
    const t = later(); // a code works for fifteen minutes from when it was sent
    expect(await sendResetCode(db, 'guard@karate.net.in', t)).toBe('sent');
    const mail = sent.find((m) => /reset code/.test(m.subject))!;
    expect(mail.to).toBe('guard@karate.net.in');
    const code = codeIn(mail.text);
    expect(code).toMatch(/^\d{6}$/);
    expect(await resetWithCode(db, 'guard@karate.net.in', code, 'another fresh pass phrase here 2', t)).toBe(true);
    const rows = (await db.select().from(s.gsecAudit)).filter((r: any) => r.action === 'account.recover');
    expect(rows).toHaveLength(2);
    expect((await verifyGsecAudit(db)).ok).toBe(true);
  });

  it('an offboarded member recovers like anyone else, and is no longer written to the chain', async () => {
    const [st] = await db.select().from(s.gsecStaff).where(eq(s.gsecStaff.userId, MEMBER));
    // The directory refuses to lose its last director, so this is set directly, as a later offboarding would.
    await db.update(s.gsecStaff).set({ status: 'offboarded' } as any).where(eq(s.gsecStaff.id, st.id));
    try {
      mailbox();
      expect(await sendResetLink(db, 'guard@karate.net.in', later())).toBe('sent');
      // Not a member any more: contactEmail decides, which prefers the linked record.
      expect(to(/Reset your MMAKF password/)).toEqual(['attacker@example.test']);
    } finally {
      await db.update(s.gsecStaff).set({ status: 'active' } as any).where(eq(s.gsecStaff.id, st.id));
      await db.update(s.users).set({ personId: null } as any).where(eq(s.users.id, MEMBER));
    }
  });
});

describe('everyone else recovers as before', () => {
  it('a non-member’s link goes to their own email as contactEmail finds it (the linked record’s), with no chain row and no privileged alert', async () => {
    const before = (await db.select().from(s.gsecAudit)).length;
    mailbox();
    expect(await sendResetLink(db, 'parent@example.test', later())).toBe('sent');
    expect(to(/Reset your MMAKF password/)).toEqual(['family@example.test']);
    const link = tokenIn(sent[0].text);
    expect(await resetWithLink(db, link, 'the family pass phrase is long 3', later())).toBe(true);
    expect((await db.select().from(s.gsecAudit)).length).toBe(before);
    const events = await db.select().from(securityEvents).where(eq(securityEvents.userId, PARENT));
    expect(events.filter((e: any) => e.kind === 'password_reset_privileged')).toHaveLength(0);
  });
});

describe('nobody registers a KIN staff address themselves', () => {
  it('registerAccount refuses name@karate.net.in, by the address alone, and writes nothing', async () => {
    const count = async () => Number((await db.select({ n: sql<number>`count(*)::int` }).from(s.users))[0].n);
    const n = await count();
    await expect(registerAccount(db, { email: 'newhire@karate.net.in', password: PW })).rejects.toMatchObject({ code: 'kin_staff_address', message: KIN_STAFF_REGISTRATION_REFUSAL });
    // An address that has an account gets the same answer: nothing is learnt.
    await expect(registerAccount(db, { email: 'Guard@Karate.net.in', password: PW })).rejects.toMatchObject({ code: 'kin_staff_address' });
    expect(await count()).toBe(n);
    const ok = await registerAccount(db, { email: 'someone@example.test', password: PW });
    expect(ok.email).toBe('someone@example.test');
    expect(await count()).toBe(n + 1);
  });

  it('the registration form says so before anything else is tried', () => {
    const api = readFileSync('src/pages/api/auth/register.ts', 'utf8');
    expect(api).toMatch(/if \(isKinStaffEmail\(email\)\) \{\s*return \{ kind: 'invalid', field: 'email', message: KIN_STAFF_REGISTRATION_REFUSAL \};/);
    expect(KIN_STAFF_REGISTRATION_REFUSAL).toMatch(/made by Karate India Network’s office/);
    expect(KIN_STAFF_REGISTRATION_REFUSAL).toMatch(/Forgot password/);
  });
});
