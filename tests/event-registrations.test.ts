// Open registration for every kind of event (src/db/event-registrations.ts,
// /events/<code>, /admin/event-registrations) and the offers the office switches
// on for everyone, a state or one account (src/db/activations.ts). Owner,
// 25 November 2026. No email leaves: the mailbox is not configured in tests.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import {
  register, publicEventByCode, saveSettings, decideRegistration, deskEvent, registrationsCsv, defaultRoles, ageBand, ageOn,
  openRegistrationCodes, RegistrationError,
} from '../src/db/event-registrations';
import { isActive, addRule, endRule, listRules } from '../src/db/activations';
import type { Principal } from '../src/lib/rbac';

const admin: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const clubAdmin: Principal = { userId: 2, label: 'club-admin', bindings: [{ role: 'DOJO_ADMIN', scopeType: 'dojo', scopeId: 1 }] };
const ctx = (p: Principal = admin) => ({ principal: p, reason: 'test' }) as any;
const NOW = new Date('2026-11-25T06:00:00Z');
let db: any;
let JH = 0;
let seminar: any;
let nationals: any;
let member: { id: number; federationId: string };
const base = { phone: '9000000001', declaration: 'yes', state: 'Jharkhand' };

beforeAll(async () => {
  delete process.env.SMTP_PASS;
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  await db.insert(s.users).values([{ id: 1, email: 'admin@example.test' }, { id: 2, email: 'club@example.test' }, { id: 3, email: 'member@example.test' }]);
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  await db.insert(s.stateUnits).values({ code: 'ST-BR', state: 'Bihar', name: 'BR', status: 'active' });
  [seminar] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2026-000010', title: 'Kids Kata Seminar', kind: 'seminar', status: 'registration_open', startsOn: '2026-11-29', city: 'Ranchi' } as any).returning();
  [nationals] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2026-000011', title: 'Test Nationals', kind: 'national_championship', status: 'registration_open', startsOn: '2027-02-20' } as any).returning();
  await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2026-000012', title: 'Draft Camp', kind: 'camp', status: 'draft' } as any);
  const p = await createPerson(db, ctx(), { fullName: 'Asha Member', dob: '2015-03-04', stateUnitId: JH } as any);
  member = { id: p.id, federationId: p.federationId };
  await db.update(s.users).set({ personId: p.id }).where(eq(s.users.id, 3));
}, 120_000);

describe('who may register', () => {
  it('each kind of event takes its own people; a draft is not public', async () => {
    expect(defaultRoles('seminar')).toEqual(['participant', 'coach']);
    expect(defaultRoles('referee_course')).toEqual(['referee', 'judge']);
    expect(defaultRoles('national_championship')).toEqual(['coach', 'referee', 'judge', 'technical_official', 'team_manager', 'medical']);
    expect(await publicEventByCode(db, 'MMAKF-EVT-2026-000012')).toBeNull();
    expect((await publicEventByCode(db, seminar.code, NOW))?.open).toBe(true);
    expect([...await openRegistrationCodes(db, NOW)].sort()).toEqual([seminar.code, nationals.code]);
  });

  it('ages: an under-12 is welcome with a guardian; age bands', () => {
    expect(ageOn('2016-11-30', '2026-11-29')).toBe(9);
    expect(ageBand(9)).toBe('Under 10');
    expect(ageBand(11)).toBe('Under 12');
    expect(ageBand(15)).toBe('Cadet (14–15)');
  });
});

describe('registering', () => {
  it('a non-member child registers with a guardian; no membership is asked for', async () => {
    await expect(register(db, seminar.code, { ...base, role: 'participant', fullName: 'Ravi Kid', dob: '2016-11-30' }, { now: NOW })).rejects.toMatchObject({ code: 'guardian' });
    await expect(register(db, seminar.code, { ...base, role: 'participant', fullName: 'Ravi Kid', dob: '2016-11-30', guardianName: 'Sunita', guardianPhone: '9000000002' }, { now: NOW })).rejects.toMatchObject({ code: 'guardian_consent' });
    const r = await register(db, seminar.code, { ...base, role: 'participant', fullName: 'Ravi Kid', dob: '2016-11-30', guardianName: 'Sunita', guardianPhone: '9000000002', guardianConsent: 'yes' }, { now: NOW });
    expect(r).toMatchObject({ status: 'submitted', member: false, minor: true });
    expect(r.ref).toMatch(/^MMAKF-REG-2026-\d{6}$/);
    await expect(register(db, seminar.code, { ...base, role: 'participant', fullName: 'Ravi Kid', dob: '2016-11-30', guardianName: 'Sunita', guardianPhone: '9000000002', guardianConsent: 'yes' }, { now: NOW })).rejects.toMatchObject({ code: 'already_registered' });
  });

  it('a member is linked when the ID and date of birth agree, and not otherwise', async () => {
    const ok = await register(db, seminar.code, { ...base, role: 'participant', fullName: 'Asha Member', dob: '2015-03-04', memberRef: member.federationId.toLowerCase(), guardianName: 'Parent', guardianPhone: '9000000003', guardianConsent: 'yes', phone: '9000000004' }, { now: NOW });
    expect(ok).toMatchObject({ member: true, memberRefUnmatched: false });
    const no = await register(db, seminar.code, { ...base, role: 'coach', fullName: 'Someone Else', dob: '1990-01-01', memberRef: member.federationId, phone: '9000000005' }, { now: NOW });
    expect(no).toMatchObject({ member: false, memberRefUnmatched: true });
  });

  it('a referee needs a qualification; a competition takes officials, never athletes, here', async () => {
    await expect(register(db, nationals.code, { ...base, role: 'participant', fullName: 'Athlete', dob: '2000-01-01' }, { now: NOW })).rejects.toMatchObject({ code: 'role' });
    await expect(register(db, nationals.code, { ...base, role: 'referee', fullName: 'Ref One', phone: '9000000006' }, { now: NOW })).rejects.toMatchObject({ code: 'qualification' });
    const r = await register(db, nationals.code, { ...base, role: 'referee', fullName: 'Ref One', phone: '9000000006', qualification: 'National Referee B, 2025' }, { now: NOW });
    expect(r.status).toBe('submitted');
  });

  it('the office sets places, ages and members-only; a full event takes a waiting list', async () => {
    await expect(saveSettings(db, ctx(clubAdmin), seminar.id, { open: 'yes', roles: ['participant'] })).rejects.toThrow();
    await saveSettings(db, ctx(), seminar.id, { open: 'yes', roles: ['participant', 'coach'], capacity: '3', minAge: '5', maxAge: '17' });
    await expect(register(db, seminar.code, { ...base, role: 'participant', fullName: 'Too Old', dob: '1990-01-01', phone: '9000000007' }, { now: NOW })).rejects.toMatchObject({ code: 'too_old' });
    const w = await register(db, seminar.code, { ...base, role: 'coach', fullName: 'Coach Four', phone: '9000000008' }, { now: NOW });
    expect(w.status).toBe('waitlisted');
    await saveSettings(db, ctx(), seminar.id, { open: '', roles: ['participant'] });
    await expect(register(db, seminar.code, { ...base, role: 'participant', fullName: 'Late', dob: '2014-01-01', phone: '9000000009' }, { now: NOW })).rejects.toMatchObject({ code: 'closed' });
    await saveSettings(db, ctx(), seminar.id, { open: 'yes', roles: ['participant', 'coach'] });
  });

  it('a robot filling the hidden field is refused', async () => {
    await expect(register(db, seminar.code, { ...base, role: 'coach', fullName: 'Bot', website: 'x' }, { now: NOW })).rejects.toBeInstanceOf(RegistrationError);
  });
});

describe('the office', () => {
  it('lists, decides and downloads; contact details only for those who run the event', async () => {
    const desk = await deskEvent(db, admin, seminar.id);
    expect(desk!.rows.length).toBeGreaterThanOrEqual(4);
    const kid = desk!.rows.find((r: any) => r.fullName === 'Ravi Kid');
    expect(kid).toMatchObject({ age: 9, band: 'Under 10', phone: '9000000001' });
    const res = await decideRegistration(db, ctx(), kid.id, { status: 'confirmed' });
    expect(res).toMatchObject({ status: 'confirmed', emailed: false });
    const csv = registrationsCsv([{ ...kid, fullName: '=HYPERLINK("x")', status: 'confirmed' }]);
    expect(csv.split('\r\n')[0]).toContain('Reference,Role,Status,Name');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('offers and access, by region or account', () => {
  it('the most specific rule decides: account, then state, then everyone, then the default', async () => {
    expect(await isActive(db, 'affiliation_offer', { userId: 3, stateUnitId: JH })).toBe(false);
    expect(await isActive(db, 'membership_invite', {})).toBe(true);
    await expect(addRule(db, ctx(clubAdmin), { feature: 'affiliation_offer', scope: 'everyone', on: true })).rejects.toThrow();
    await addRule(db, ctx(), { feature: 'affiliation_offer', scope: 'state', stateUnitId: JH, on: true, note: 'Jharkhand first' });
    expect(await isActive(db, 'affiliation_offer', { stateUnitId: JH })).toBe(true);
    expect(await isActive(db, 'affiliation_offer', { stateUnitId: JH + 1 })).toBe(false);
    const acct = await addRule(db, ctx(), { feature: 'affiliation_offer', scope: 'account', account: member.federationId, on: false });
    expect(await isActive(db, 'affiliation_offer', { userId: 3, stateUnitId: JH })).toBe(false);
    await endRule(db, ctx(), acct.id);
    expect(await isActive(db, 'affiliation_offer', { userId: 3, stateUnitId: JH })).toBe(true);
    expect((await listRules(db, admin)).find((r: any) => r.scope === 'state')).toMatchObject({ target: 'Jharkhand', featureLabel: 'Offer affiliation' });
  });

  it('switching event registration off for a state stops registrations from there', async () => {
    await addRule(db, ctx(), { feature: 'event_registration', scope: 'state', stateUnitId: JH, on: false });
    await expect(register(db, seminar.code, { ...base, role: 'coach', fullName: 'Blocked Coach', phone: '9000000010' }, { now: NOW })).rejects.toMatchObject({ code: 'not_available' });
    const other = await register(db, seminar.code, { ...base, state: 'Bihar', role: 'coach', fullName: 'Bihar Coach', phone: '9000000011' }, { now: NOW });
    expect(other.ref).toMatch(/^MMAKF-REG-/);
  });
});

describe('the doors', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('the event page, the calendar, the desks and the menu are wired', () => {
    const page = read('src/pages/events/[code].astro');
    expect(page).toContain('register(db(), code,');
    expect(page).toContain('data-share-copy');
    expect(page).toContain('https://wa.me/?text=');
    expect(page).toContain("isActive(db(), 'membership_invite'");
    expect(read('src/pages/events.astro')).toContain('openRegistrationCodes(db())');
    expect(read('src/pages/admin/event-registrations.astro')).toContain('decideRegistration(db(), ctx,');
    expect(read('src/pages/admin/activations.astro')).toContain('addRule(db(), ctx,');
    expect(read('src/pages/my/index.astro')).toContain("isActive(db(), 'affiliation_offer'");
    const surface = read('src/lib/surface.ts');
    expect(surface).toContain("href: '/admin/event-registrations'");
    expect(surface).toContain("href: '/admin/activations'");
  });
});
