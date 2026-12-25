// One form makes the account AND the member record, for adults and (with a
// parent or guardian) for children, without telling a stranger which email
// addresses already hold an account.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as idn from '../src/db/identity.schema';
import { __setTestClient } from '../src/db';
import { submitRegistration, POST as registerPost } from '../src/pages/api/auth/register';
import { GUARDIAN_CONSENT_WORDING, KIN_GUARDIAN_CONSENT_WORDING } from '../src/db/learner-profile';
import crypto from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://register-one-step-test/pglite';

let ip = 0;
/** A fresh client address per call, so the five-an-hour limit is not what is tested. */
const req = () => new Request('https://www.mmakf.in/register', { method: 'POST', headers: { 'x-forwarded-for': `10.9.0.${++ip}` } });
const PASSWORD = 'correct horse battery staple 9';
const adult = { dob: '1995-04-12', phone: '98765 40001', city: 'Ranchi' };

describe('registering is one form', () => {
  let db: any;
  const userBy = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0];

  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
        if (st.trim()) await client.exec(st.trim());
      }
    }
    __setTestClient(db);
    await db.insert(s.persons).values({ federationId: 'MMAKF-MEM-2021-000555', fullName: 'Old Member', dob: '1988-08-08', status: 'active' });
  }, 120_000);

  it('an adult gets the account and the member record together, linked', async () => {
    const out = await submitRegistration(req(), { email: 'Learner@Example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Asha Kumari', learner: adult });
    expect(out.kind).toBe('accepted');
    const u = await userBy('learner@example.com');
    expect(u.personId).not.toBeNull();
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, u.personId));
    expect(p).toMatchObject({ fullName: 'Asha Kumari', dob: '1995-04-12', phone: '9876540001', city: 'Ranchi', status: 'pending' });
    expect(p.federationId).toMatch(/^MMAKF-MEM-\d{4}-\d{6}$/);
  });

  it('an email that already has an account gets the same answer, and its account is not touched', async () => {
    const before = await userBy('learner@example.com');
    const first = await submitRegistration(req(), { email: 'fresh@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Fresh Person', learner: { ...adult, dob: '1991-01-01' } });
    const again = await submitRegistration(req(), { email: 'learner@example.com', password: 'a different password 12', confirm: 'a different password 12', displayName: 'Someone Else', learner: { ...adult, dob: '1992-02-02' } });
    expect(again.kind).toBe('accepted');
    // Byte-identical apart from the address the caller typed.
    expect((again as any).message.replace('learner@example.com', 'X')).toBe((first as any).message.replace('fresh@example.com', 'X'));
    const after = await userBy('learner@example.com');
    expect(after).toMatchObject({ personId: before.personId, passwordHash: before.passwordHash });
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Someone Else'))).toHaveLength(0);
  });

  it('both answers take at least the same floor, so timing does not tell them apart', async () => {
    const t0 = Date.now();
    await submitRegistration(req(), { email: 'timed-new@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Timed Person', learner: { ...adult, dob: '1993-03-03' } });
    const t1 = Date.now();
    await submitRegistration(req(), { email: 'timed-new@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Timed Person', learner: { ...adult, dob: '1993-03-03' } });
    const t2 = Date.now();
    expect(t1 - t0).toBeGreaterThanOrEqual(1450);
    expect(t2 - t1).toBeGreaterThanOrEqual(1450);
  });

  it('under 18 without a parent or guardian is refused before any account exists', async () => {
    const out = await submitRegistration(req(), { email: 'kid@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Kid Learner', learner: { dob: '2013-05-05', phone: '9876540002' } });
    expect(out).toMatchObject({ kind: 'invalid', field: 'guardian' });
    expect(await userBy('kid@example.com')).toBeUndefined();
  });

  it('under 18 with a parent or guardian: account, record and guardian, in one go', async () => {
    const out = await submitRegistration(req(), {
      email: 'family@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Rohan Das',
      learner: { dob: '2009-11-09', phone: '9987654568', city: 'Guwahati', guardian: { name: 'Sunita Das', phone: '9987654500', relation: 'Mother', consent: 'on' } },
    });
    expect(out.kind).toBe('accepted');
    const u = await userBy('family@example.com');
    expect(u.personId).not.toBeNull();
    const [rel] = await db.select().from(idn.personRelationships).where(eq(idn.personRelationships.subjectPersonId, u.personId));
    expect(rel).toMatchObject({ type: 'authorized_guardian', status: 'asserted' });
  });

  it('an existing member links their record with their member ID instead of getting a second one', async () => {
    const out = await submitRegistration(req(), {
      email: 'oldmember@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Old Member',
      learner: { dob: '1988-08-08', phone: '9876540003', memberId: 'mmakf-mem-2021-000555' },
    });
    expect(out.kind).toBe('accepted');
    const u = await userBy('oldmember@example.com');
    const [p] = await db.select().from(s.persons).where(eq(s.persons.id, u.personId));
    expect(p.federationId).toBe('MMAKF-MEM-2021-000555');
    expect(await db.select().from(s.persons).where(eq(s.persons.fullName, 'Old Member'))).toHaveLength(1);
  });

  it('a record that cannot be made leaves a working account, finished on /my, and the answer does not change', async () => {
    const out = await submitRegistration(req(), {
      email: 'wrongid@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Old Member',
      learner: { dob: '1970-01-01', phone: '9876540004', memberId: 'MMAKF-MEM-2021-000555' },
    });
    expect(out.kind).toBe('accepted');
    const u = await userBy('wrongid@example.com');
    expect(u).toBeTruthy();
    expect(u.personId).toBeNull();
  });

  it('on karate.net.in, a parent\'s consent is recorded in the words that site showed, and the answer names its own office', async () => {
    const digest = (w: string) => `wording:${crypto.createHash('sha256').update(w).digest('hex').slice(0, 12)}`;
    // Through the route, as the KIN page calls it: the site comes from the host the middleware read, never the body.
    const res = await registerPost({
      request: new Request('https://www.karate.net.in/api/auth/register', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.1.${++ip}` },
        body: JSON.stringify({
          email: 'kin-family@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Ira Sen', site: 'mmakf',
          learner: { dob: '2012-03-03', phone: '9987654601', guardian: { name: 'Mala Sen', phone: '9987654602', relation: 'Mother', consent: true } },
        }),
      }),
      locals: { brand: 'kin' },
    } as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.message).not.toMatch(/MMAKF/);
    const u = await userBy('kin-family@example.com');
    const [consent] = await db.select().from(idn.consentRecords).where(eq(idn.consentRecords.subjectPersonId, u.personId));
    expect(consent.policyVersion).toBe(digest(KIN_GUARDIAN_CONSENT_WORDING));
    expect(consent.evidence).toMatchObject({ wording: KIN_GUARDIAN_CONSENT_WORDING, site: 'kin' });
    // On MMAKF's own host, MMAKF's words, as before.
    await submitRegistration(req(), {
      email: 'mmakf-family@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Tara Sen',
      learner: { dob: '2012-04-04', phone: '9987654603', guardian: { name: 'Mala Sen', phone: '9987654602', relation: 'Mother', consent: 'on' } },
    });
    const m = await userBy('mmakf-family@example.com');
    const [mc] = await db.select().from(idn.consentRecords).where(eq(idn.consentRecords.subjectPersonId, m.personId));
    expect(mc.policyVersion).toBe(digest(GUARDIAN_CONSENT_WORDING));
    expect(mc.evidence).toMatchObject({ wording: GUARDIAN_CONSENT_WORDING, site: 'mmakf' });
  });

  it('the learner\'s details are checked before any lookup, field by field', async () => {
    const base = { email: 'checks@example.com', password: PASSWORD, confirm: PASSWORD, displayName: 'Check Person' };
    expect(await submitRegistration(req(), { ...base, learner: { dob: '1990-01-01', phone: '123' } })).toMatchObject({ kind: 'invalid', field: 'phone' });
    expect(await submitRegistration(req(), { ...base, learner: { dob: '2999-01-01', phone: '9876540005' } })).toMatchObject({ kind: 'invalid', field: 'dob' });
    expect(await submitRegistration(req(), { ...base, displayName: 'X', learner: { dob: '1990-01-01', phone: '9876540005' } })).toMatchObject({ kind: 'invalid', field: 'fullName' });
    expect(await userBy('checks@example.com')).toBeUndefined();
  });
});

describe('wired', () => {
  it('/register asks for the learner, the parent (under 18) and the sign-in in one form', () => {
    const page = readFileSync('src/pages/register.astro', 'utf8');
    for (const name of ['displayName', 'dob', 'phone', 'city', 'memberId', 'guardianName', 'guardianPhone', 'guardianConsent', 'email', 'password', 'confirm']) {
      expect(page, name).toContain(`name="${name}"`);
    }
    expect(page).toContain('GUARDIAN_CONSENT_WORDING');
    expect(page).toContain("fetch('/api/auth/login'");
    expect(page).not.toContain('An account grants nothing');
  });

  it('karate.net.in/register asks the same in one form, shows its own consent wording, and signs in after', () => {
    const page = readFileSync('src/pages/kin/register.astro', 'utf8');
    for (const name of ['fullName', 'dob', 'phone', 'city', 'guardianName', 'guardianPhone', 'guardianRelation', 'guardianConsent', 'email', 'password', 'confirm']) {
      expect(page, name).toContain(`name="${name}"`);
    }
    expect(page).toContain('{KIN_GUARDIAN_CONSENT_WORDING}');
    expect(page).not.toMatch(/[^_]GUARDIAN_CONSENT_WORDING/);
    expect(page.indexOf("post('/api/auth/register'")).toBeGreaterThan(0);
    expect(page.indexOf("post('/api/auth/login'")).toBeGreaterThan(page.indexOf("post('/api/auth/register'"));
    expect(page).toContain('noindex');
    // The route takes the site from the host, never from the body.
    const route = readFileSync('src/pages/api/auth/register.ts', 'utf8');
    expect(route).toContain("site: (locals as any)?.brand === 'kin' ? 'kin' : 'mmakf',");
    expect(route).not.toMatch(/body\.site/);
  });
});
