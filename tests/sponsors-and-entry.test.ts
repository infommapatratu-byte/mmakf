// Owner, 30 November 2026:
//   · "when [I] click on online registration it opens [the team page] instead of
//     smooth registration of tournament, causing no one [to be] registering";
//   · "when clicking on enroll it shows [it] as another page as to login";
//   · "here we can mention sponsors and co-sponsors of this event ... post
//     sponsorships as well starting with 20 crores ... food, hotel, everything
//     ... media, fitness ... [a] transparent background ... add from admin with
//     different type of sponsor category".
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { createEvent, transitionEvent, sanctionEvent, addCategory, submitPublicEntry } from '../src/db/competition';
import { saveSponsor, setSponsorStatus, deleteSponsor, savePackage, publicSponsorship, deskSponsorship, groupSponsors } from '../src/db/sponsors';
import { eventSponsors, sponsorshipPackages } from '../src/db/sponsors.schema';
import { bigRupees, parseBigRupees, safeLogoUrl, safeWebsite, sponsorshipFrom, SPONSOR_CATEGORIES, SPONSORSHIP_FROM_PAISE } from '../src/lib/sponsors';
import { ADMIN_GROUPS } from '../src/lib/surface';
import { PROVIDER_KINDS } from '../src/db/event-ops';
import { validatePersonalisation } from '../src/lib/shop-personalisation';
import type { Principal } from '../src/lib/rbac';

let db: any, client: PGlite, JH: number, PRES_P: number;
const NOW = new Date('2026-12-01T06:00:00Z');
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const president: Principal = { userId: 2, label: 'president', bindings: [{ role: 'PRESIDENT', scopeType: 'national', scopeId: null }] };
const athleteOnly: Principal = { userId: 9, label: 'athlete', bindings: [{ role: 'ATHLETE', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;
let eventId = 0;
let eventCode = '';
let cats: any[] = [];

async function openEvent() {
  const ev = await createEvent(db, ctx(national), { title: 'National Karate League 2027', kind: 'national_championship', startsOn: '2027-02-01', endsOn: '2027-02-02', stateUnitId: JH, venue: 'Ranchi Indoor Stadium', city: 'Ranchi' } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'technical_review', reason: 'ready' }, NOW);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'sanction_review', reason: 'cleared' }, NOW);
  await sanctionEvent(db, ctx(president), { eventId: ev.id, sanctionedByPersonId: PRES_P, sanctionReference: 'MMAKF/SANC/NKL/2027' }, NOW);
  const out = [];
  out.push(await addCategory(db, ctx(national), { eventId: ev.id, code: 'U14-F-KATA', label: 'Under 14 Female Kata', discipline: 'kata', gender: 'female', minAgeYears: 12, maxAgeYears: 13 } as any));
  out.push(await addCategory(db, ctx(national), { eventId: ev.id, code: 'SR-M-KUM-75', label: 'Senior Male Kumite -75kg', discipline: 'kumite', gender: 'male', minAgeYears: 18 } as any));
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'published', reason: 'published' }, NOW);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'registration_open', reason: 'open' }, NOW);
  await db.update(s.competitionEvents).set({ seriesCode: 'NKL' }).where(eq(s.competitionEvents.id, ev.id));
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id));
  return { event, categories: out };
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  PRES_P = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
  for (const id of [1, 2, 9]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  const { event, categories } = await openEvent();
  eventId = event.id;
  eventCode = event.code;
  cats = categories;
}, 240_000);

describe('a smooth athlete registration', () => {
  it('a member who registered online (pending record, no membership term, no gender) can enter as themselves', async () => {
    // As /register leaves it: a member record awaiting the office's verification, no membership term, no gender.
    const p = await createPerson(db, ctx(national), { fullName: 'Online Registrant', stateUnitId: JH } as any);
    await db.update(s.persons).set({ status: 'pending', dob: '1995-03-03', gender: null }).where(eq(s.persons.id, p.id));

    const r = await submitPublicEntry(db, { eventCode, categoryCode: 'SR-M-KUM-75', federationId: '', dob: '', selfPersonId: p.id, declaredGender: 'male' }, NOW);
    expect(r.eligible).toBe(true);
    expect(r.reasons).toEqual([]);
    const [person] = await db.select().from(s.persons).where(eq(s.persons.id, p.id));
    expect(person.gender).toBe('male');
    const [entry] = await db.select().from(s.eventEntries).where(eq(s.eventEntries.id, r.entryId));
    const checks = entry.eligibilitySnapshot.checks;
    expect(checks.find((c: any) => c.rule === 'person_active')).toMatchObject({ passed: true, detail: expect.stringMatching(/pending/) });
    expect(checks.find((c: any) => c.rule === 'membership_active')).toMatchObject({ passed: true, detail: expect.stringMatching(/registered member MMAKF-MEM-/) });
  });

  it('a stated gender never overwrites one on record, and a lapsed membership term is still refused', async () => {
    const p = await createPerson(db, ctx(national), { fullName: 'Recorded Female', stateUnitId: JH } as any);
    await db.update(s.persons).set({ status: 'active', dob: '2013-06-01', gender: 'female' }).where(eq(s.persons.id, p.id));
    const r = await submitPublicEntry(db, { eventCode, categoryCode: 'U14-F-KATA', federationId: '', dob: '', selfPersonId: p.id, declaredGender: 'male' }, NOW);
    expect(r.eligible).toBe(true);
    expect((await db.select().from(s.persons).where(eq(s.persons.id, p.id)))[0].gender).toBe('female');

    const lapsed = await createPerson(db, ctx(national), { fullName: 'Lapsed Coach Athlete', stateUnitId: JH } as any);
    await db.update(s.persons).set({ status: 'active', dob: '1990-01-01', gender: 'male' }).where(eq(s.persons.id, lapsed.id));
    await db.insert(s.memberships).values({ personId: lapsed.id, category: 'athlete', validFrom: '2024-01-01', validTo: '2024-12-31', status: 'active' as any });
    const refused = await submitPublicEntry(db, { eventCode, categoryCode: 'SR-M-KUM-75', federationId: '', dob: '', selfPersonId: lapsed.id }, NOW);
    expect(refused.eligible).toBe(false);
    expect(refused.reasons.join(' ')).toMatch(/No active federation membership/);
  });

  it('the endpoint takes "myself" only from the session, never a record named in the request', () => {
    const api = readFileSync('src/pages/api/event-register.ts', 'utf8');
    expect(api).toContain('if (body.self === true) {');
    expect(api).toContain('selfPersonId,');
    expect(api).not.toMatch(/selfPersonId:\s*body\./);
  });

  it('every registration button leads to the one-page athlete registration', () => {
    const menu = readFileSync('src/lib/surface.ts', 'utf8');
    expect(menu).toContain("{ href: '/enter', label: 'Online registration' }");
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain("href={`/enter/${encodeURIComponent(league.code)}`}>Register now</a>");
    expect(home).toContain("{ href: '/enter', t: 'Online registration' }");
    const nkl = readFileSync('src/pages/national-karate-league/[code].astro', 'utf8');
    expect(nkl).toContain('Register as an athlete</a>');
    expect(nkl).not.toContain('/events#register');
    const compete = readFileSync('src/pages/compete/index.astro', 'utf8');
    expect(compete).not.toContain('/events#register');
    const page = readFileSync('src/pages/enter/[code].astro', 'utf8');
    expect(page).toContain("fetch('/api/event-register'");
    expect(page).toContain('Register with MMAKF');
    expect(page).toContain("fetch('/api/auth/login'");
  });
});

describe('enrolling where you are', () => {
  it('course pages open the review and payment in place, signed in or not', () => {
    const course = readFileSync('src/pages/courses/programmes/[code].astro', 'utf8');
    expect(course).toContain('<EnrolDialog ctx={payCtx} returnTo={herePath} />');
    expect(course).toContain('{...enrolAttrs(fee)}');
    const family = readFileSync('src/components/CourseFamily.astro', 'utf8');
    expect(family).toContain('enrolAttrs(o.fee)');
    const dialog = readFileSync('src/components/EnrolDialog.astro', 'utf8');
    expect(dialog).toContain("fetch('/api/pay/fee'");
    expect(dialog).toContain("fetch('/api/auth/login'");
    expect(dialog).toContain("new URLSearchParams(location.search).get('enrol')");
  });

  it('a weight out of range says the range and what was entered', () => {
    const config: any = { kind: 'sizes', items: [], bodyMetrics: true };
    expect(() => validatePersonalisation(config, { kind: 'sizes', sizes: {}, heightCm: '123', weightKg: '12' }, { variantSku: 'x', quantity: 1 }))
      .toThrow('Weight must be between 15 and 200 kg; 12 kg was entered.');
    expect(() => validatePersonalisation(config, { kind: 'sizes', sizes: {}, heightCm: '', weightKg: '50' }, { variantSku: 'x', quantity: 1 }))
      .toThrow('Give the athlete’s height in centimetres (90 to 230).');
  });
});

describe('sponsors, co-sponsors and partners', () => {
  it('prices are said as India says them, and typed the same way', () => {
    expect(SPONSORSHIP_FROM_PAISE).toBe(20_000_000_000);
    expect(bigRupees(20_000_000_000)).toBe('₹20 crore');
    expect(bigRupees(2_000_000_000)).toBe('₹2 crore');
    expect(bigRupees(2_500_000_000)).toBe('₹2.5 crore');
    expect(bigRupees(750_000_000)).toBe('₹75 lakh');
    expect(parseBigRupees('20 crore')).toBe(20_000_000_000);
    expect(parseBigRupees('₹75 Lakh')).toBe(750_000_000);
    expect(parseBigRupees('20,00,00,000')).toBe(20_000_000_000);
    expect(parseBigRupees('twenty')).toBeNull();
    expect(sponsorshipFrom([{ pricePaise: null }, { pricePaise: 20_000_000_000 }])).toBe(20_000_000_000);
    expect(safeLogoUrl('/media/sponsors/tutor.png')).toBe('/media/sponsors/tutor.png');
    expect(safeLogoUrl('http://x.example/logo.png')).toBeNull();
    expect(safeLogoUrl('javascript:alert(1)')).toBeNull();
    expect(safeWebsite('tutor.example')).toBe('https://tutor.example/');
  });

  it('every kind the owner named is a category, and fitness partners can apply', () => {
    const labels = SPONSOR_CATEGORIES.map((c) => c.label);
    for (const k of ['Title Sponsor', 'Co-Sponsor', 'Food Partner', 'Hotel and Hospitality Partner', 'Media Partner', 'Fitness Partner']) expect(labels).toContain(k);
    expect(PROVIDER_KINDS.fitness.label).toBe('Fitness and sports science');
  });

  it('a sponsor is a draft until published with one press, and only the published one is shown', async () => {
    const draft = await saveSponsor(db, ctx(national), { eventId, name: 'Acme Foods', category: 'food', website: 'acme.example', logoUrl: '/media/sponsors/tutor.png' });
    expect(draft.status).toBe('draft');
    expect((await publicSponsorship(db, eventId)).sponsors).toEqual([]);
    const title = await saveSponsor(db, ctx(national), { eventId, name: 'Big Title Co', category: 'title' });
    await setSponsorStatus(db, ctx(national), title.id, 'published');
    await setSponsorStatus(db, ctx(national), draft.id, 'published');
    const shown = (await publicSponsorship(db, eventId)).sponsors;
    expect(shown.map((x) => x.name)).toEqual(['Big Title Co', 'Acme Foods']);
    expect(groupSponsors(shown).map((g) => g.category)).toEqual(['title', 'food']);
    await expect(deleteSponsor(db, ctx(national), draft.id)).rejects.toThrow(/Take the sponsor down first/);
    await setSponsorStatus(db, ctx(national), draft.id, 'draft');
    await deleteSponsor(db, ctx(national), draft.id);
    expect((await deskSponsorship(db, ctx(national), eventId)).sponsors.map((x) => x.name)).toEqual(['Big Title Co']);
    await expect(saveSponsor(db, ctx(athleteOnly), { eventId, name: 'Nope', category: 'food' })).rejects.toThrow();
    await expect(saveSponsor(db, ctx(national), { eventId, name: 'Bad Site', category: 'food', website: 'http://plain.example' })).rejects.toThrow(/https/);
  });

  it('packages carry their price or "on request"; the title sponsorship is ₹20 crore', async () => {
    const title = await savePackage(db, ctx(national), { eventId, category: 'title', title: 'Title Sponsor', price: '20 crore', benefits: 'Naming rights\nLogo first', slots: '1' });
    expect(title).toMatchObject({ pricePaise: 20_000_000_000, slots: 1, benefits: ['Naming rights', 'Logo first'] });
    await savePackage(db, ctx(national), { eventId, category: 'fitness', title: 'Official Fitness Partner', price: '' });
    const { packages } = await publicSponsorship(db, eventId);
    expect(packages.find((p) => p.category === 'fitness')!.pricePaise).toBeNull();
    await expect(savePackage(db, ctx(national), { eventId, category: 'title', title: 'Extra title', price: 'a lot' })).rejects.toThrow(/20 crore/);
  });

  it('the migration offers the league its sponsorship and keeps the TUTOR logo as a draft', async () => {
    const sql = readFileSync('drizzle/0127_event_sponsors.sql', 'utf8');
    expect(sql).toContain("('title', 'Title Sponsor', 20000000000::bigint,");
    expect(sql).toContain("SELECT e.\"id\", 'TUTOR', 'co_sponsor', '/media/sponsors/tutor.png', 'draft', 0");
    // Re-run its seed for an edition that now exists under the live code: packages and the draft appear, once.
    await db.update(s.competitionEvents).set({ code: 'MMAKF-EVT-2026-000001' }).where(eq(s.competitionEvents.id, eventId));
    await db.delete(sponsorshipPackages).where(eq(sponsorshipPackages.eventId, eventId));
    const seeds = sql.split('--> statement-breakpoint').map((x) => x.trim()).filter((x) => /^(-- .*\n)*INSERT INTO/m.test(x));
    for (const st of seeds) { await client.exec(st); await client.exec(st); }
    const pk = await db.select().from(sponsorshipPackages).where(eq(sponsorshipPackages.eventId, eventId));
    expect(pk.find((p: any) => p.category === 'title')).toMatchObject({ pricePaise: 20_000_000_000 });
    expect(pk.filter((p: any) => p.pricePaise == null).length).toBe(pk.length - 1);
    const tutor = await db.select().from(eventSponsors).where(and(eq(eventSponsors.eventId, eventId), eq(eventSponsors.name, 'TUTOR')));
    expect(tutor).toHaveLength(1);
    expect(tutor[0]).toMatchObject({ status: 'draft', logoUrl: '/media/sponsors/tutor.png' });
    await db.update(s.competitionEvents).set({ code: eventCode }).where(eq(s.competitionEvents.id, eventId));
  });

  it('TUTOR and GIRIVON are published as the edition’s education and technology partners (owner, 30 November 2026)', async () => {
    const sql = readFileSync('drizzle/0129_league_partners_tutor_girivon.sql', 'utf8');
    await db.update(s.competitionEvents).set({ code: 'MMAKF-EVT-2026-000001' }).where(eq(s.competitionEvents.id, eventId));
    // Every statement of the migration, run twice: the second run changes nothing.
    for (const st of sql.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) { await client.exec(st); await client.exec(st); }
    const rows = await db.select().from(eventSponsors).where(eq(eventSponsors.eventId, eventId));
    expect(rows.find((r: any) => r.name === 'TUTOR')).toMatchObject({ category: 'education', website: 'https://www.tutor.org.in/', status: 'published' });
    expect(rows.filter((r: any) => r.name === 'GIRIVON')).toHaveLength(1);
    expect(rows.find((r: any) => r.name === 'GIRIVON')).toMatchObject({ category: 'technology', website: 'https://www.girivon.com/', status: 'published', logoUrl: '/media/sponsors/girivon.png' });
    const shown = (await publicSponsorship(db, eventId)).sponsors.map((x) => x.name);
    expect(shown).toEqual(expect.arrayContaining(['TUTOR', 'GIRIVON']));
    const png = readFileSync('public/media/sponsors/girivon.png');
    expect(png[25]).toBe(6);
    await db.update(s.competitionEvents).set({ code: eventCode }).where(eq(s.competitionEvents.id, eventId));
  });

  it('the TUTOR logo has a transparent background', () => {
    const png = readFileSync('public/media/sponsors/tutor.png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png[25]).toBe(6); // colour type 6: RGBA, an alpha channel
  });

  it('the desk is on the admin menu, and the event page shows what is published', () => {
    expect(ADMIN_GROUPS.flatMap((g) => g.modules).some((m) => m.href === '/admin/sponsors')).toBe(true);
    const nkl = readFileSync('src/pages/national-karate-league/[code].astro', 'utf8');
    expect(nkl).toContain('show="sponsors"');
    expect(nkl).toContain('show="sponsorship"');
    const comp = readFileSync('src/components/EventSponsors.astro', 'utf8');
    expect(comp).toContain('/support?about=sponsorship&subject=');
    expect(comp).toContain('rel="sponsored noopener"');
  });
});
