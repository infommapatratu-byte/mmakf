// Owner, 3 December 2026: "can we make the dedicated pages for these sponsors,
// what they will get and the payment, and all the forms, and dedicated SEO
// boost and GEO; we need to also boost the SEO of NKL".
//
// Each package an NKL edition publishes has its own page with what it includes,
// its price or "on request", how payment works and an application form; the
// office answers applications on /admin/sponsors. Nothing states a figure the
// office has not set, and nobody is shown as a sponsor until the office
// publishes them.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { createEvent, transitionEvent, sanctionEvent, addCategory } from '../src/db/competition';
import { savePackage, saveSponsor, setSponsorStatus, publicSponsorship } from '../src/db/sponsors';
import { sponsorshipApplications } from '../src/db/sponsors.schema';
import {
  submitSponsorshipApplication, setSponsorshipApplicationStatus, deskSponsorshipApplications,
  newSponsorshipApplicationCount, normalisePhone, SponsorshipApplicationError,
} from '../src/db/sponsorship-applications';
import { packageSlug, findPackageBySlug, isExclusive, packageAvailability, sponsorshipFaq, shortDateRange, CATEGORY_SUITS, SPONSOR_CATEGORIES } from '../src/lib/sponsors';
import { DYNAMIC_ROUTE_POLICY, classifyRoute } from '../src/lib/seo';
import type { Principal } from '../src/lib/rbac';

let db: any, client: PGlite, JH: number, PRES_P: number;
const NOW = new Date('2026-12-03T06:00:00Z');
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const president: Principal = { userId: 2, label: 'president', bindings: [{ role: 'PRESIDENT', scopeType: 'national', scopeId: null }] };
const athleteOnly: Principal = { userId: 9, label: 'athlete', bindings: [{ role: 'ATHLETE', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;
let eventId = 0;
let titleId = 0;
let foodId = 0;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-JH', state: 'Jharkhand', name: 'JH', status: 'active' }).returning({ id: s.stateUnits.id });
  PRES_P = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
  for (const id of [1, 2, 9]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  const ev = await createEvent(db, ctx(national), { title: 'National Karate League 2027', kind: 'national_championship', startsOn: '2027-04-09', endsOn: '2027-04-11', stateUnitId: JH, city: 'Guwahati, Assam' } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'technical_review', reason: 'ready' }, NOW);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'sanction_review', reason: 'cleared' }, NOW);
  await sanctionEvent(db, ctx(president), { eventId: ev.id, sanctionedByPersonId: PRES_P, sanctionReference: 'MMAKF/SANC/NKL/2027' }, NOW);
  await addCategory(db, ctx(national), { eventId: ev.id, code: 'U14-F-KATA', label: 'Under 14 Female Kata', discipline: 'kata', gender: 'female', minAgeYears: 12, maxAgeYears: 13 } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'published', reason: 'published' }, NOW);
  await db.update(s.competitionEvents).set({ seriesCode: 'NKL' }).where(eq(s.competitionEvents.id, ev.id));
  eventId = ev.id;
  titleId = (await savePackage(db, ctx(national), { eventId, category: 'title', title: 'Title Sponsor', price: '20 crore', benefits: 'Naming rights: the edition is presented in your name', slots: '1' })).id;
  foodId = (await savePackage(db, ctx(national), { eventId, category: 'food', title: 'Official Food Partner', price: '', benefits: 'The only official food partner of the edition\nStall space at the venue' })).id;
}, 240_000);

describe('each package has its own address', () => {
  it('turns a title into a stable slug, and finds the package by it or by its id', () => {
    expect(packageSlug('Title Sponsor')).toBe('title-sponsor');
    expect(packageSlug('Official Hotel and Hospitality Partner')).toBe('official-hotel-and-hospitality-partner');
    expect(packageSlug('Co-Sponsor')).toBe('co-sponsor');
    expect(packageSlug('Café & Food Partner')).toBe('cafe-and-food-partner');
    const pk = [{ id: 7, title: 'Title Sponsor' }, { id: 8, title: 'Official Food Partner' }];
    expect(findPackageBySlug(pk, 'official-food-partner')?.id).toBe(8);
    expect(findPackageBySlug(pk, 'p-7')?.id).toBe(7);
    expect(findPackageBySlug(pk, 'nothing')).toBeNull();
  });

  it('every sponsor category says who it suits, without a figure', () => {
    for (const c of SPONSOR_CATEGORIES) {
      expect(CATEGORY_SUITS[c.key], c.key).toBeTruthy();
      expect(CATEGORY_SUITS[c.key]).not.toMatch(/\d/);
    }
  });
});

describe('who holds a package', () => {
  it('an exclusive package is one slot, or one whose list says it is the only one', () => {
    expect(isExclusive({ slots: 1, benefits: [] })).toBe(true);
    expect(isExclusive({ slots: null, benefits: ['The only official food partner of the edition'] })).toBe(true);
    expect(isExclusive({ slots: null, benefits: ['Your logo on this page'] })).toBe(false);
  });

  it('is taken once a published sponsor holds an exclusive package, and not before', () => {
    const food = { category: 'food', slots: null, benefits: ['The only official food partner of the edition'] };
    expect(packageAvailability(food, []).taken).toBe(false);
    expect(packageAvailability(food, [{ category: 'food', name: 'Caterer' }])).toEqual({ exclusive: true, holders: ['Caterer'], taken: true });
    const associate = { category: 'associate', slots: 3, benefits: [] };
    expect(packageAvailability(associate, [{ category: 'associate', name: 'A' }]).taken).toBe(false);
    expect(packageAvailability(associate, [{ category: 'associate', name: 'A' }, { category: 'associate', name: 'B' }, { category: 'associate', name: 'C' }]).taken).toBe(true);
  });
});

describe('questions answered from the record', () => {
  it('states the office’s price, and "on request" where it set none', () => {
    const priced = sponsorshipFaq({ edition: 'National Karate League 2027', packageTitle: 'Title Sponsor', pricePaise: 20_00_00_000 * 100, slots: 1 });
    expect(priced[0].a).toMatch(/^₹20 crore, plus taxes as applicable/);
    expect(priced[1].a).toMatch(/One only/);
    const onRequest = sponsorshipFaq({ edition: 'National Karate League 2027', packageTitle: 'Official Food Partner', pricePaise: null });
    expect(onRequest[0].a).toMatch(/on request/);
    expect(onRequest.map((f) => f.a).join(' ')).not.toMatch(/lakh|crore/);
  });
});

describe('an application from a package page', () => {
  it('records it with a reference, and a double press makes one application', async () => {
    const input = { eventId, packageId: titleId, organisation: '  Example Industries Ltd ', contactName: 'Asha Rao', designation: 'Brand head', phone: '098765 43210', email: 'Asha@Example.com', objectives: ['visibility', 'csr', 'bogus'], gstin: '20abcde1234f1z5', message: 'Interested.' };
    const first = await submitSponsorshipApplication(db, input, NOW);
    expect(first.created).toBe(true);
    expect(first.ref).toMatch(/^MMAKF-SPN-2026-\d{6}$/);
    const again = await submitSponsorshipApplication(db, input, new Date(NOW.getTime() + 60_000));
    expect(again).toEqual({ ref: first.ref, created: false });
    const [row] = await db.select().from(sponsorshipApplications).where(eq(sponsorshipApplications.ref, first.ref));
    expect(row).toMatchObject({ organisation: 'Example Industries Ltd', phone: '+919876543210', email: 'asha@example.com', gstin: '20ABCDE1234F1Z5', status: 'new', packageTitle: 'Title Sponsor', category: 'title' });
    expect(row.objectives).toEqual(['visibility', 'csr']);
  });

  it('refuses what cannot be acted on, saying which answer to fix', async () => {
    const base = { eventId, packageId: foodId, organisation: 'Caterers', contactName: 'Ravi', phone: '9876500000' };
    await expect(submitSponsorshipApplication(db, { ...base, phone: '12' }, NOW)).rejects.toMatchObject({ field: 'phone' });
    await expect(submitSponsorshipApplication(db, { ...base, organisation: 'x' }, NOW)).rejects.toMatchObject({ field: 'organisation' });
    await expect(submitSponsorshipApplication(db, { ...base, email: 'not-an-email' }, NOW)).rejects.toMatchObject({ field: 'email' });
    await expect(submitSponsorshipApplication(db, { ...base, gstin: 'ABC' }, NOW)).rejects.toMatchObject({ field: 'gstin' });
    await expect(submitSponsorshipApplication(db, { ...base, budget: '999cr' }, NOW)).rejects.toMatchObject({ field: 'budget' });
    await expect(submitSponsorshipApplication(db, { ...base, packageId: 999999 }, NOW)).rejects.toBeInstanceOf(SponsorshipApplicationError);
    const ok = await submitSponsorshipApplication(db, { ...base, contribution: 'in_kind', budget: '10l_50l' }, NOW);
    expect(ok.created).toBe(true);
  });

  it('takes no application for a hidden package', async () => {
    const hidden = await savePackage(db, ctx(national), { eventId, category: 'associate', title: 'Associate Sponsor', price: '', benefits: '', status: 'hidden' });
    await expect(submitSponsorshipApplication(db, { eventId, packageId: hidden.id, organisation: 'Org', contactName: 'Name', phone: '9876511111' }, NOW))
      .rejects.toMatchObject({ code: 'unknown_package' });
  });

  it('the office reads and answers them; only competition:write moves one on', async () => {
    expect(await newSponsorshipApplicationCount(db)).toBe(2);
    const list = await deskSponsorshipApplications(db, ctx(national), eventId);
    expect(list.length).toBe(2);
    await expect(setSponsorshipApplicationStatus(db, ctx(athleteOnly), list[0].id, 'agreed')).rejects.toThrow();
    await expect(setSponsorshipApplicationStatus(db, ctx(national), list[0].id, 'new')).rejects.toBeInstanceOf(SponsorshipApplicationError);
    const r = await setSponsorshipApplicationStatus(db, ctx(national), list[0].id, 'in_discussion', 'Called; proposal sent');
    expect(r).toMatchObject({ status: 'in_discussion', officeNote: 'Called; proposal sent' });
    expect(await newSponsorshipApplicationCount(db)).toBe(1);
    // Agreeing shows nobody on the event page: that is the office's Publish.
    await setSponsorshipApplicationStatus(db, ctx(national), list[0].id, 'agreed');
    expect((await publicSponsorship(db, eventId)).sponsors).toEqual([]);
  });

  it('a published holder makes an exclusive package taken on its page', async () => {
    const sp = await saveSponsor(db, ctx(national), { eventId, name: 'Example Caterers', category: 'food' });
    await setSponsorStatus(db, ctx(national), sp.id, 'published');
    const pub = await publicSponsorship(db, eventId);
    const food = pub.packages.find((p) => p.category === 'food')!;
    expect(packageAvailability(food, pub.sponsors)).toMatchObject({ taken: true, holders: ['Example Caterers'] });
  });
});

describe('dates the way they are said', () => {
  it('shortens a range inside a month, across months and across years', () => {
    expect(shortDateRange('2027-04-09', '2027-04-11')).toBe('9–11 April 2027');
    expect(shortDateRange('2027-03-30', '2027-04-02')).toBe('30 March – 2 April 2027');
    expect(shortDateRange('2027-12-30', '2028-01-02')).toBe('30 December 2027 – 2 January 2028');
    expect(shortDateRange('2027-04-09', null)).toBe('9 April 2027');
    expect(shortDateRange(null)).toBeNull();
  });
});

describe('telephone numbers as people write them', () => {
  it('normalises Indian and international numbers, and refuses what is not one', () => {
    expect(normalisePhone('98765 43210')).toBe('+919876543210');
    expect(normalisePhone('+91 98765-43210')).toBe('+919876543210');
    expect(normalisePhone('919876543210')).toBe('+919876543210');
    expect(normalisePhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalisePhone('12')).toBeNull();
    expect(normalisePhone('')).toBeNull();
  });
});

describe('search and answer engines', () => {
  it('lists the sponsorship pages in the sitemap by policy, and the routes exist', () => {
    for (const r of ['/national-karate-league/[code]/sponsorship', '/national-karate-league/[code]/sponsorship/[slug]']) {
      expect(DYNAMIC_ROUTE_POLICY[r], r).toBeTruthy();
      expect(classifyRoute(r).kind).toBe('dynamic');
    }
    expect(existsSync('src/pages/national-karate-league/[code]/sponsorship/index.astro')).toBe(true);
    expect(existsSync('src/pages/national-karate-league/[code]/sponsorship/[slug].astro')).toBe(true);
    const sitemap = readFileSync('src/pages/sitemap.xml.ts', 'utf8');
    expect(sitemap).toContain("routes.includes('/national-karate-league/[code]/sponsorship')");
  });

  it('the package page carries Service and FAQ data, takes no payment and posts to itself', () => {
    const page = readFileSync('src/pages/national-karate-league/[code]/sponsorship/[slug].astro', 'utf8');
    expect(page).toContain("'@type': 'Service'");
    expect(page).toContain('faqGraph(faq)');
    expect(page).toContain('<form method="post"');
    expect(page).toContain('No payment is taken on this page.');
    expect(page).toContain("'https://schema.org/SoldOut'");
  });

  it('llms.txt describes the league and its sponsorship; /sponsorship goes to the sponsorship page', () => {
    const llms = readFileSync('src/pages/llms.txt.ts', 'utf8');
    expect(llms).toContain('## National Karate League (NKL)');
    expect(llms).toContain('/sponsorship (what each package includes, how payment works, and the application form)');
    expect(readFileSync('src/pages/sponsorship.astro', 'utf8')).toContain('/sponsorship`');
  });

  it('the edition page names the confirmed city as the event location, never a proposed one, and lists entry fees as offers', () => {
    const page = readFileSync('src/pages/national-karate-league/[code].astro', 'utf8');
    expect(page).toContain("v?.facts.city.confirmed ? String(v.facts.city.value)");
    expect(page).toContain("eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode'");
    expect(page).toContain('...(offers.length ? { offers } : {})');
    expect(page).toContain('leagueCode={v.code}');
  });
});
