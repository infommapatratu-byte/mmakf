// The National Karate League campaign (owner, 23 December 2026: NKL 2027 as
// the federation's flagship across the website). The pure rules — the stage of
// the edition, the actions and countdown it brings, where the campaign shows,
// the check of its words against the record — and, on a throwaway PGlite
// against every migration, versions, publication, rollback, the default before
// any version exists, the scheduled window and the anonymous counts.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { createEvent, transitionEvent, sanctionEvent, addCategory } from '../src/db/competition';
import { setSeriesSettings } from '../src/db/nkl';
import {
  saveDraft, publishCampaign, retireCampaign, checkCampaign, siteFlagship, previewFlagship, forgetCampaign,
  recordMetric, campaignReport, campaignHistory, campaignAudit, editionForYear, editionFlagship, CampaignError,
} from '../src/db/campaigns';
import {
  phaseOf, statusLine, actionsFor, countdownFor, placementFor, buildFlagship, defaultCampaign, factConflicts, datesIn, amountsIn,
  NKL_SECTIONS, carryTags, withTags, shareLinks, inviteFor, editionName, shortName, remaining, isMediaImage,
  moreFor, ctaGroups, trackFor,
  type EditionFacts,
} from '../src/lib/nkl-campaign';
import { CAMPAIGN_ACTIONS, countable } from '../src/db/campaigns';
import { kinLeagueLinks, leagueHref } from '../src/lib/kin-league';
import type { Principal } from '../src/lib/rbac';

const read = (p: string) => readFileSync(p, 'utf8');
const NOW = new Date('2026-12-23T06:00:00Z');

function facts(over: Partial<EditionFacts> = {}): EditionFacts {
  return {
    eventId: 7, code: 'MMAKF-EVT-2026-000001', title: 'National Karate League', editionLabel: '2027', status: 'registration_open',
    start: '2027-04-09', end: '2027-04-11', city: 'Guwahati, Assam', venue: null,
    disciplines: { kata: true, kumite: true, individual: true, team: true },
    board: {
      phase: 'open', current: { key: 'early', label: 'Early', endsOn: '2027-01-31', index: 0 }, windowCount: 3,
      windowEnds: ['2027-01-31', '2027-02-28', '2027-03-15', '2027-03-25'], normalCloseOn: '2027-03-15', lateCloseOn: '2027-03-25',
      nextChangeAt: '2027-01-31T18:29:59.999Z', amountsPaise: [150000, 200000], amountsCents: [2000, 2500],
    },
    registrationClosesAt: null, drawsPublished: false, awardPaise: [2500000],
    ...over,
  };
}

describe('the stage of an edition', () => {
  it('follows the status, the price list and the draws', () => {
    expect(phaseOf(facts({ status: 'published' }), NOW)).toBe('announcement');
    expect(phaseOf(facts(), NOW)).toBe('registration_early');
    expect(phaseOf(facts({ board: { ...facts().board!, current: { key: 'std', label: 'Standard', endsOn: '2027-02-28', index: 1 } } }), NOW)).toBe('registration_regular');
    expect(phaseOf(facts({ board: { ...facts().board!, phase: 'late', current: null } }), NOW)).toBe('registration_late');
    expect(phaseOf(facts({ board: { ...facts().board!, phase: 'closed', current: null } }), NOW)).toBe('registration_closed');
    expect(phaseOf(facts({ board: null }), NOW)).toBe('registration_regular');
    expect(phaseOf(facts({ registrationClosesAt: '2026-12-01T00:00:00Z' }), NOW)).toBe('registration_closed');
    expect(phaseOf(facts({ status: 'registration_closed' }), NOW)).toBe('registration_closed');
    expect(phaseOf(facts({ status: 'registration_closed', drawsPublished: true }), NOW)).toBe('draws_published');
    expect(phaseOf(facts({ status: 'live' }), NOW)).toBe('live');
    expect(phaseOf(facts({ status: 'results_pending' }), NOW)).toBe('results_provisional');
    expect(phaseOf(facts({ status: 'results_final' }), NOW)).toBe('results_final');
    expect(phaseOf(facts({ status: 'archived' }), NOW)).toBe('archived');
    expect(phaseOf(facts({ status: 'draft' }), NOW)).toBeNull();
  });

  it('says the next date that matters, and the actions that fit', () => {
    expect(statusLine(facts(), 'registration_early')).toBe('Early registration open · Early fee until 31 January 2027');
    const last = facts({ board: { ...facts().board!, current: { key: 'final', label: 'Final', endsOn: '2027-03-15', index: 2 } } });
    expect(statusLine(last, 'registration_regular')).toBe('Registration open · closes 15 March 2027');
    expect(statusLine(facts(), 'registration_late')).toBe('Late applications · until 25 March 2027, with approval');
    expect(actionsFor(facts(), 'registration_early').map((a) => a.label)).toEqual(['Register as Athlete', 'Register a Team', 'Explore Championship']);
    expect(actionsFor(facts({ disciplines: { kata: true, kumite: true, individual: true, team: false } }), 'registration_early').map((a) => a.kind)).toEqual(['register', 'explore']);
    expect(actionsFor(facts(), 'registration_closed').map((a) => a.kind)).toEqual(['explore']);
    expect(actionsFor(facts(), 'live')[0]).toMatchObject({ kind: 'live', href: '/live' });
    expect(actionsFor(facts(), 'results_final')[0]).toMatchObject({ label: 'Official results', href: '/competitions?event=7' });
    expect(actionsFor(facts(), 'results_provisional')[0].label).toBe('Provisional results');
  });

  it('puts the five actions on the first screen in the owner’s order, while each can still be used', () => {
    // Owner, 24 December 2026: "Register as Athlete, Register a Team, Become a Sponsor, Coach Accreditation, Explore Championship".
    const five = ['Register as Athlete', 'Register a Team', 'Become a Sponsor', 'Coach Accreditation', 'Explore Championship'];
    const g = ctaGroups({ actions: actionsFor(facts(), 'registration_early'), more: moreFor(facts(), 'registration_early') });
    expect([g.primary, ...g.second, ...g.links].map((a) => a.label)).toEqual(five);
    expect([g.primary, ...g.second].map((a) => a.href)).toEqual(['/enter/MMAKF-EVT-2026-000001', '/compete/MMAKF-EVT-2026-000001']);
    expect(g.links.map((a) => a.href)).toEqual(['/sponsorship?edition=MMAKF-EVT-2026-000001', '/national-karate-league/MMAKF-EVT-2026-000001#coaches', '/national-karate-league/MMAKF-EVT-2026-000001']);
    expect([g.primary, ...g.second, ...g.links].map(trackFor)).toEqual(['click_register', 'click_team', 'click_sponsor', 'click_coach', 'click_explore']);
    // Registration closed: the championship's page is the button; sponsoring and coaches stay until the first day.
    const closed = ctaGroups({ actions: actionsFor(facts(), 'registration_closed'), more: moreFor(facts(), 'registration_closed') });
    expect([closed.primary, ...closed.second, ...closed.links].map((a) => a.kind)).toEqual(['explore', 'sponsor', 'coach']);
    // From the first day on there is nothing to sponsor or accredit; the results lead.
    for (const p of ['live', 'results_provisional', 'results_final', 'archived'] as const) expect(moreFor(facts(), p), p).toEqual([]);
    const results = ctaGroups({ actions: actionsFor(facts(), 'results_final'), more: moreFor(facts(), 'results_final') });
    expect([results.primary, ...results.second, ...results.links].map((a) => a.kind)).toEqual(['results', 'explore']);
    // Every count a click adds is one the endpoint keeps.
    for (const a of ['click_sponsor', 'click_coach', 'kin_view', 'kin_click_register', 'kin_click_team', 'kin_click_explore', 'kin_click_sponsor', 'kin_click_coach', 'kin_click_other']) expect(CAMPAIGN_ACTIONS as readonly string[], a).toContain(a);
  });

  it('counts down to the first day in India, or to the deadline, and never past it', () => {
    expect(countdownFor(facts(), 'registration_early', 'start', NOW)).toEqual({ target: '2027-04-08T18:30:00.000Z', label: 'to the first day' });
    expect(countdownFor(facts(), 'registration_early', 'deadline', NOW)).toEqual({ target: '2027-01-31T18:29:59.999Z', label: 'until the Early fee ends' });
    expect(countdownFor(facts(), 'registration_early', 'none', NOW)).toBeNull();
    expect(countdownFor(facts({ start: null }), 'announcement', 'start', NOW)).toBeNull();
    expect(countdownFor(facts(), 'live', 'start', NOW)).toBeNull();
    expect(countdownFor(facts(), 'registration_early', 'start', new Date('2027-04-10T00:00:00Z'))).toBeNull();
    expect(remaining('2026-12-24T07:01:01.000Z', NOW)).toMatchObject({ days: 1, hours: 1, minutes: 1, seconds: 1, done: false });
    expect(remaining('2026-12-01T00:00:00Z', NOW).done).toBe(true);
  });

  it('names the edition once', () => {
    expect(editionName({ title: 'National Karate League', editionLabel: '2027' })).toBe('National Karate League 2027');
    expect(editionName({ title: 'National Karate League 2027', editionLabel: '2027' })).toBe('National Karate League 2027');
    expect(shortName(facts())).toBe('NKL 2027');
  });
});

describe('the flagship and where it shows', () => {
  const v = buildFlagship(defaultCampaign('MMAKF-EVT-2026-000001'), facts(), NOW)!;

  it('shows only confirmed facts, and the default photograph with its phone crop', () => {
    expect(v.placeText).toBe('Guwahati, Assam, India');
    expect(v.datesText).toBe('9–11 April 2027');
    expect(v.format).toEqual({ who: 'Individual and Team Championships', what: 'Kata and Kumite' });
    expect(v.hero.isDefault).toBe(true);
    expect(v.hero.mobile).toBe('/media/nkl/kumite-final-portrait-720.webp');
    for (const f of ['public/media/nkl/kumite-final-portrait-720.webp', 'public/media/nkl/kumite-final-portrait-480.webp']) expect(existsSync(f)).toBe(true);
    expect(v.strip).toBe('NKL 2027 · Guwahati · 9–11 April 2027 · Early registration open');
    const unconfirmed = buildFlagship(defaultCampaign('X'), facts({ city: null, start: null, end: null }), NOW)!;
    expect(unconfirmed.placeText).toBeNull();
    expect(unconfirmed.datesText).toBeNull();
    expect(unconfirmed.countdown).toBeNull();
  });

  it('puts one promotion on a screen, and none on a form or a payment', () => {
    expect(placementFor(v, '/')).toMatchObject({ strip: false, nav: true, mobileCta: true, invite: true });
    expect(placementFor(v, '/rankings')).toMatchObject({ strip: true, nav: true, mobileCta: true, invite: true });
    for (const p of ['/enter/MMAKF-EVT-2026-000001', '/compete/X', '/checkout', '/pay/x', '/account/recover', '/register']) {
      expect(placementFor(v, p)).toMatchObject({ strip: false, mobileCta: false, invite: false });
    }
    expect(placementFor(v, '/national-karate-league/MMAKF-EVT-2026-000001')).toMatchObject({ strip: false, invite: false, mobileCta: true });
    expect(placementFor(v, '/admin/nkl')).toMatchObject({ nav: false, emergency: false });
    const urgent = buildFlagship({ ...defaultCampaign('X'), emergencyText: 'Weigh-in moved.' }, facts(), NOW)!;
    expect(placementFor(urgent, '/national-karate-league/X')).toMatchObject({ emergency: true, strip: false });
    const closed = buildFlagship(defaultCampaign('X'), facts({ status: 'registration_closed' }), NOW)!;
    expect(placementFor(closed, '/rankings').mobileCta).toBe(false);
    expect(placementFor(null, '/')).toMatchObject({ strip: false, nav: false, mobileCta: false, invite: false });
  });

  it('is off outside its window, for a retired version, and once the edition is archived', () => {
    expect(buildFlagship({ ...defaultCampaign('X'), startsAt: '2027-01-01T00:00:00Z' }, facts(), NOW)!.active).toBe(false);
    expect(buildFlagship({ ...defaultCampaign('X'), endsAt: '2026-12-01T00:00:00Z' }, facts(), NOW)!.active).toBe(false);
    expect(buildFlagship({ ...defaultCampaign('X'), state: 'retired' }, facts(), NOW)!.active).toBe(false);
    expect(buildFlagship({ ...defaultCampaign('X'), state: 'retired' }, facts(), NOW, { preview: true })!.active).toBe(true);
    expect(buildFlagship(defaultCampaign('X'), facts({ status: 'archived' }), NOW)!.active).toBe(false);
    expect(buildFlagship({ ...defaultCampaign('X'), showHomeTakeover: false }, facts(), NOW)!.takeover).toBe(false);
  });

  it('takes pictures only from the site itself', () => {
    expect(isMediaImage('/media/nkl/hero.webp')).toBe(true);
    for (const bad of ['https://evil.example/x.jpg', '/media/../secret.jpg', '//cdn/x.jpg', '/media/x.svg', 'javascript:alert(1)']) expect(isMediaImage(bad)).toBe(false);
    const custom = buildFlagship({ ...defaultCampaign('X'), heroImage: 'https://evil.example/x.jpg' }, facts(), NOW)!;
    expect(custom.hero.isDefault).toBe(true);
  });

  it('writes an invitation for each audience without a number or a promise in it', () => {
    for (const a of ['athletes', 'clubs', 'coaches', 'officials', 'schools', 'universities', 'members', 'calendar', 'rankings', 'search', 'registration', 'news', 'training'] as const) {
      const inv = inviteFor(v, a);
      expect(inv.title).toBe('National Karate League 2027 · 9–11 April 2027, Guwahati');
      expect(inv.text).not.toMatch(/\b\d+\s*(athletes|teams|states|participants)\b|prize|WKF|guarantee/i);
      expect(inv.action.href).toMatch(/^\/(enter|compete|national-karate-league)\//);
    }
    expect(inviteFor(v, 'clubs').action.kind).toBe('team');
  });
});

describe('the campaign’s words against the record', () => {
  const f = facts();
  const check = (value: string) => factConflicts([{ field: 'headline', value }], f, NOW);

  it('reads dates and amounts the way they are written', () => {
    expect(datesIn('9–11 April 2027').map((d) => [d.day, d.month, d.year])).toEqual([[9, 3, 2027], [11, 3, 2027]]);
    expect(datesIn('April 12th').map((d) => [d.day, d.month])).toEqual([[12, 3]]);
    expect(datesIn('on 09/04/2027').map((d) => [d.day, d.month, d.year])).toEqual([[9, 3, 2027]]);
    expect(amountsIn('Entry ₹1,500 or US$20, prize ₹25 lakh').map((a) => [a.currency, a.minor])).toEqual([['INR', 150000], ['INR', 250000000], ['USD', 2000]]);
  });

  it('passes the edition’s own dates, deadlines, city and fees', () => {
    expect(check('Guwahati, 9–11 April 2027. Early entry ₹1,500 until 31 January.')).toEqual([]);
    expect(check('Register now for NKL 2027')).toEqual([]);
  });

  it('stops a date, a year, an amount, a city or a venue the record does not have', () => {
    expect(check('12 April 2027')[0]).toMatchObject({ severity: 'block' });
    expect(check('NKL 2028 is coming')[0].message).toMatch(/2028/);
    expect(check('Entry just ₹999')[0].message).toMatch(/₹999/);
    expect(check('See you in Ranchi')[0].message).toMatch(/Ranchi/);
    expect(check('At the Sarusajai Stadium')[0].message).toMatch(/venue is not confirmed/);
    expect(factConflicts([{ field: 'x', value: 'At Sarusajai Stadium' }], facts({ venue: 'Indira Gandhi Athletic Stadium' }), NOW)[0].message).toMatch(/other than the confirmed/);
  });

  it('stops a registration invitation the stage contradicts', () => {
    expect(factConflicts([{ field: 'x', value: 'Register now!' }], facts({ status: 'registration_closed' }), NOW)[0].severity).toBe('block');
    expect(check('Registration closed')[0].severity).toBe('block');
    expect(factConflicts([{ field: 'x', value: 'Early bird fees' }], facts({ board: { ...facts().board!, current: { key: 'std', label: 'Standard', endsOn: '2027-02-28', index: 1 } } }), NOW)[0].severity).toBe('block');
  });

  it('asks for confirmation of what only the federation’s records can support', () => {
    for (const claim of ['Recognised by the WKF', 'Over 2,000 athletes', 'Prize money for every final', 'Sponsored by Acme', 'Chief guest announced']) {
      const c = check(claim);
      expect(c.length, claim).toBeGreaterThan(0);
      expect(c.every((x) => x.severity === 'confirm'), claim).toBe(true);
    }
  });
});

describe('short addresses and sharing', () => {
  it('sends each part to the page that does the job, and says when nothing is published', () => {
    const e = { code: 'MMAKF-EVT-2026-000001', eventId: 7, hasPolicy: true };
    expect(NKL_SECTIONS.register.to!(e)).toBe('/enter/MMAKF-EVT-2026-000001');
    expect(NKL_SECTIONS['team-registration'].to!(e)).toBe('/compete/MMAKF-EVT-2026-000001');
    expect(NKL_SECTIONS.categories.to!(e)).toBe('/national-karate-league/MMAKF-EVT-2026-000001#cat-h');
    expect(NKL_SECTIONS.fees.to!(e)).toBe('/national-karate-league/MMAKF-EVT-2026-000001#rf-h');
    expect(NKL_SECTIONS.eligibility.to!({ ...e, hasPolicy: false })).toMatch(/#cat-h$/);
    expect(NKL_SECTIONS.results.to!(e)).toBe('/competitions?event=7');
    expect(NKL_SECTIONS.sponsors.to!(e)).toBe('/national-karate-league/MMAKF-EVT-2026-000001/sponsorship');
    expect(NKL_SECTIONS.coaches.to!(e)).toBe('/national-karate-league/MMAKF-EVT-2026-000001#coaches');
    for (const k of ['accommodation', 'travel', 'athletes', 'teams', 'media', 'volunteers']) expect(NKL_SECTIONS[k].to).toBeNull();
    // Every anchor the map uses is on the edition page or the fees component.
    const page = read('src/pages/national-karate-league/[code].astro') + read('src/components/RegistrationFees.astro');
    for (const id of ['cat-h', 'aw-h', 'faq-h', 'pol-h', 'rf-h', 'coaches']) expect(page).toContain(`id="${id}"`);
  });

  it('passes the campaign tags on, and only clean ones', () => {
    const q = new URLSearchParams('utm_source=whatsapp&utm_campaign=nkl2027&ref=DJ-01&evil=<x>&utm_medium=a%20b');
    expect(carryTags(q)).toBe('?utm_source=whatsapp&utm_campaign=nkl2027&ref=DJ-01');
    expect(withTags('/national-karate-league/X#cat-h', q)).toBe('/national-karate-league/X?utm_source=whatsapp&utm_campaign=nkl2027&ref=DJ-01#cat-h');
    expect(withTags('/competitions?event=7', q)).toBe('/competitions?event=7&utm_source=whatsapp&utm_campaign=nkl2027&ref=DJ-01');
    expect(withTags('/live', new URLSearchParams())).toBe('/live');
  });

  it('tags every share link with where it was shared', () => {
    const links = shareLinks('https://www.mmakf.in/national-karate-league/X', 'NKL 2027', 'nkl2027');
    expect(links.map((l) => l.channel)).toEqual(['whatsapp', 'facebook', 'x', 'linkedin', 'email']);
    for (const l of links) expect(decodeURIComponent(l.href)).toContain(`utm_source=${l.channel}&utm_medium=share&utm_campaign=nkl2027`);
  });
});

// ─── Against the database ───────────────────────────────────────────────────

let db: any, JH: number, PRES_P: number, EVENT_ID: number, CODE: string;
const national: Principal = { userId: 1, label: 'federation-admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const president: Principal = { userId: 2, label: 'president', bindings: [{ role: 'PRESIDENT', scopeType: 'national', scopeId: null }] };
const compAdmin: Principal = { userId: 3, label: 'competition-admin', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
let stateAdmin: Principal;
const ctx = (p: Principal) => ({ principal: p, reason: 'test' }) as any;

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
  }
  for (const email of ['fa@example.test', 'pres@example.test', 'comp@example.test']) await db.insert(s.users).values({ email });
  [{ id: JH }] = await db.insert(s.stateUnits).values({ code: 'ST-AS', state: 'Assam', name: 'AS', status: 'active' }).returning({ id: s.stateUnits.id });
  stateAdmin = { userId: 3, label: 'state-admin', bindings: [{ role: 'STATE_ADMIN', scopeType: 'state', scopeId: JH }] };
  PRES_P = (await createPerson(db, ctx(national), { fullName: 'Sanctioning Authority', stateUnitId: JH } as any)).id;
  const NOW0 = new Date('2026-12-01T06:00:00Z');
  const ev = await createEvent(db, ctx(national), { title: 'National Karate League', kind: 'national_championship', startsOn: '2027-04-09', endsOn: '2027-04-11', stateUnitId: JH, venue: 'To be confirmed', city: 'Guwahati, Assam' } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'technical_review', reason: 'ready' }, NOW0);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'sanction_review', reason: 'cleared' }, NOW0);
  await sanctionEvent(db, ctx(president), { eventId: ev.id, sanctionedByPersonId: PRES_P, sanctionReference: 'MMAKF/SANC/NKL/2027' }, NOW0);
  await addCategory(db, ctx(national), { eventId: ev.id, code: 'SR-M-KUM-75', label: 'Senior Male Kumite -75kg', discipline: 'kumite', gender: 'male' } as any);
  await addCategory(db, ctx(national), { eventId: ev.id, code: 'SR-TK', label: 'Senior Team Kata', discipline: 'team_kata', gender: 'male', teamSize: 3 } as any);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'published', reason: 'published' }, NOW0);
  await transitionEvent(db, ctx(national), { eventId: ev.id, to: 'registration_open', reason: 'open' }, NOW0);
  await setSeriesSettings(db, ctx(national), ev.id, { seriesCode: 'nkl', editionLabel: '2027', factStatus: { dates: 'confirmed', city: 'confirmed', venue: 'proposed' } });
  EVENT_ID = ev.id;
  CODE = (await db.select({ code: s.competitionEvents.code }).from(s.competitionEvents).where(eq(s.competitionEvents.id, ev.id)))[0].code;
  forgetCampaign();
}, 120_000);

describe('versions, publication and rollback', () => {
  it('shows the current edition by default, before any version is saved', async () => {
    const v = await siteFlagship(db, NOW);
    expect(v).not.toBeNull();
    expect(v!.campaign.state).toBe('default');
    expect(v!.takeover).toBe(true);
    expect(v!.facts.code).toBe(CODE);
    expect(v!.placeText).toBe('Guwahati, Assam, India');
    expect(v!.facts.venue).toBeNull();
    expect(v!.format).toEqual({ who: 'Individual and Team Championships', what: 'Kata and Kumite' });
    expect(v!.phase).toBe('registration_regular');
    expect((await editionForYear(db, '2027'))?.code).toBe(CODE);
    expect(await editionForYear(db, '2031')).toBeNull();
    expect(await editionForYear(db, 'x; drop')).toBeNull();
    expect((await editionFlagship(db, CODE))?.name).toBe('National Karate League 2027');
  });

  it('lets national competition staff draft, and nobody scoped to a state', async () => {
    const d = await saveDraft(db, ctx(compAdmin), { eventCode: CODE, headline: 'Kata and kumite in Guwahati', note: 'first' }, NOW);
    expect(d).toMatchObject({ version: 1, state: 'draft', headline: 'Kata and kumite in Guwahati' });
    await expect(saveDraft(db, ctx(stateAdmin), { eventCode: CODE }, NOW)).rejects.toThrow(/national competition rights/);
    await expect(saveDraft(db, ctx(compAdmin), { eventCode: 'NOPE' }, NOW)).rejects.toThrow(/Choose an edition/);
    await expect(saveDraft(db, ctx(compAdmin), { eventCode: CODE, heroImage: 'https://evil.example/x.jpg' }, NOW)).rejects.toThrow(/under \/media/);
    await expect(saveDraft(db, ctx(compAdmin), { eventCode: CODE, heroImage: '/media/nkl/a.webp' }, NOW)).rejects.toThrow(/Describe the hero picture/);
    await expect(saveDraft(db, ctx(compAdmin), { eventCode: CODE, headline: 'x'.repeat(91) }, NOW)).rejects.toThrow(/90 characters/);
    await expect(saveDraft(db, ctx(compAdmin), { eventCode: CODE, startsAt: new Date('2027-01-02'), endsAt: new Date('2027-01-01') }, NOW)).rejects.toThrow(/ends after it starts/);
    // A draft changes nothing on the site.
    forgetCampaign();
    expect((await siteFlagship(db, NOW))!.campaign.state).toBe('default');
  });

  it('is published by the authority that sanctions competitions, and only when it agrees with the record', async () => {
    const [d1] = await campaignHistory(db);
    await expect(publishCampaign(db, ctx(compAdmin), d1.id, {}, NOW)).rejects.toThrow(/authority to sanction/);
    const wrong = await saveDraft(db, ctx(compAdmin), { eventCode: CODE, headline: 'Guwahati, 12–14 April 2027' }, NOW);
    const { conflicts } = await checkCampaign(db, wrong.id, NOW);
    expect(conflicts.some((c) => c.severity === 'block' && /12–14 April 2027/.test(c.message))).toBe(true);
    await expect(publishCampaign(db, ctx(president), wrong.id, {}, NOW)).rejects.toBeInstanceOf(CampaignError);

    const claim = await saveDraft(db, ctx(compAdmin), { eventCode: CODE, stripText: 'NKL 2027 · WKF rules · Guwahati' }, NOW);
    await expect(publishCampaign(db, ctx(president), claim.id, {}, NOW)).rejects.toThrow(/Confirm/);
    const live = await publishCampaign(db, ctx(president), claim.id, { claimsChecked: true }, NOW);
    expect(live.state).toBe('published');
    const v = await siteFlagship(db, NOW);
    expect(v!.campaign.version).toBe(claim.version);
    expect(v!.strip).toBe('NKL 2027 · WKF rules · Guwahati');

    // Publishing the first draft retires the live one; publishing that again is the rollback.
    await publishCampaign(db, ctx(national), d1.id, {}, NOW);
    let rows = await campaignHistory(db);
    expect(rows.filter((r: any) => r.state === 'published').map((r: any) => r.id)).toEqual([d1.id]);
    expect(rows.find((r: any) => r.id === claim.id).state).toBe('retired');
    await publishCampaign(db, ctx(president), claim.id, { claimsChecked: true }, NOW);
    rows = await campaignHistory(db);
    expect(rows.filter((r: any) => r.state === 'published').map((r: any) => r.id)).toEqual([claim.id]);
    // The database allows one live version, whatever a handler does.
    await expect(db.update(s.siteCampaigns).set({ state: 'published' }).where(eq(s.siteCampaigns.id, d1.id))).rejects.toThrow();
  });

  it('can be taken down, and then shows nowhere until a version is published', async () => {
    const live = (await campaignHistory(db)).find((r: any) => r.state === 'published');
    await expect(retireCampaign(db, ctx(compAdmin), live.id, NOW)).rejects.toThrow(/authority to sanction/);
    await retireCampaign(db, ctx(president), live.id, NOW);
    expect(await siteFlagship(db, NOW)).toBeNull();
    await expect(retireCampaign(db, ctx(president), live.id, NOW)).rejects.toThrow(/not the live one/);
  });

  it('keeps to its window, and previews any version for the office', async () => {
    const later = await saveDraft(db, ctx(compAdmin), { eventCode: CODE, startsAt: new Date('2027-01-01T00:00:00Z') }, NOW);
    await publishCampaign(db, ctx(president), later.id, {}, NOW);
    const v = await siteFlagship(db, NOW);
    expect(v!.active).toBe(false);
    expect(placementFor(v, '/rankings').strip).toBe(false);
    expect((await siteFlagship(db, new Date('2027-01-02T00:00:00Z')))!.active).toBe(true);
    const [first] = (await campaignHistory(db)).slice(-1);
    const p = await previewFlagship(db, first.id, NOW);
    expect(p!.active).toBe(true);
    expect(p!.headline).toBe('Kata and kumite in Guwahati');
  });

  it('records every draft, publication and take-down', async () => {
    const a = await campaignAudit(db);
    const kinds = a.map((r: any) => r.action);
    expect(kinds).toContain('create');
    expect(kinds).toContain('approve');
    expect(kinds).toContain('revoke');
    expect(a.find((r: any) => r.action === 'approve' && r.newValue?.rollback === true)).toBeTruthy();
  });
});

describe('a slow database', () => {
  it('never holds a page for the campaign, and is not asked again at once', async () => {
    forgetCampaign();
    let asked = 0;
    const hung: any = { select: () => { asked++; return { from: () => ({ where: () => ({ limit: () => new Promise(() => {}) }) }) }; } };
    const t0 = Date.now();
    expect(await siteFlagship(hung, NOW, { timeoutMs: 200 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(await siteFlagship(hung, NOW, { timeoutMs: 200 })).toBeNull();
    expect(asked).toBe(1);
    const broken: any = { select: () => { throw new Error('connect ECONNREFUSED'); } };
    forgetCampaign();
    expect(await siteFlagship(broken, NOW, { timeoutMs: 200 })).toBeNull();
    forgetCampaign();
  });
});

describe('the campaign’s anonymous counts', () => {
  it('counts known actions per day and kind, and drops anything else', async () => {
    expect(await recordMetric(db, { action: 'click_register', source: 'whatsapp', device: 'mobile', region: 'in-as' }, NOW)).toBe(true);
    expect(await recordMetric(db, { action: 'click_register', source: 'whatsapp', device: 'mobile', region: 'in-as' }, NOW)).toBe(true);
    expect(await recordMetric(db, { action: 'hero_view', source: 'search', device: 'desktop', ref: 'DJ-01' }, NOW)).toBe(true);
    expect(await recordMetric(db, { action: 'drop table', source: 'x' }, NOW)).toBe(false);
    expect(await recordMetric(db, { action: 'hero_view', source: '<script>', device: 'fridge', ref: 'a b' }, NOW)).toBe(true);
    const rows = await db.select().from(s.campaignMetrics);
    expect(rows.find((r: any) => r.action === 'click_register')).toMatchObject({ n: 2, source: 'whatsapp', device: 'mobile', region: 'in-as', day: '2026-12-23' });
    expect(rows.some((r: any) => r.source === '<script>' || r.device === 'fridge' || r.ref === 'a b')).toBe(false);
    const rep = await campaignReport(db, EVENT_ID, 30, NOW);
    expect(rep.byAction.find((r: any) => r.action === 'click_register').n).toBe(2);
    expect(rep.byAction.find((r: any) => r.action === 'hero_view').n).toBe(2);
    expect(rep.byRef).toEqual([{ ref: 'dj-01', n: 1 }]);
    expect(rep.entries).toMatchObject({ started: 0, done: 0, paid: 0, stale: 0 });
  });
});

describe('wired into the site', () => {
  it('adds its tables behind a fresh Data API lockdown', () => {
    const files = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
    const i = files.indexOf('0145_site_campaigns.sql');
    expect(i).toBeGreaterThan(-1);
    expect(files.slice(i + 1).some((f) => /_data_api_lockdown\.sql$/.test(f))).toBe(true);
    expect(read('src/db/schema.ts')).toContain("export * from './campaign.schema';");
  });

  it('puts the flagship first on the homepage, with the federation’s introduction under it', () => {
    const home = read('src/pages/index.astro');
    expect(home.indexOf('<NklFlagship')).toBeGreaterThan(-1);
    expect(home.indexOf('<NklFlagship')).toBeLessThan(home.indexOf('class:list={[\'hp-hero\''));
    expect(home).toContain("can(principal, 'competition:write')");
    expect(home).toContain("'private, no-store'");
    const hero = read('src/components/NklFlagship.astro');
    expect(hero).toContain('MMAKF presents');
    expect(hero).toContain('prefers-reduced-motion');
    expect(hero).toContain('saveData');
    expect(hero).not.toMatch(/class="[^"]*(carousel|slider)|setInterval\([^)]*slide/i);
    // The floating menu dot glides clear of both rows; on a 360-pixel phone it sat on Explore Championship.
    expect(hero).toContain('<div class="nf-actions" data-dock-avoid>');
    expect(hero).toMatch(/<ul class="nf-more"[^>]*data-dock-avoid/);
  });

  it('draws the strip, the masthead link and the phone button from one record, and none of them on karate.net.in', () => {
    const base = read('src/layouts/Base.astro');
    expect(base).toContain('<NklStrip');
    expect(base).toContain('<NklMobileCta');
    expect(base).toContain('class="nav-nkl"');
    expect(base).toContain("locals?.brand !== 'kin'");
    expect(base).toContain('placementFor(');
    expect(read('src/components/NklMobileCta.astro')).toContain('safe-area-inset-bottom');
    expect(read('src/components/NklMobileCta.astro')).toContain('data-dock-avoid');
  });

  it('puts the league first on karate.net.in too, in its own band, linking only to the league’s site with its tags', () => {
    const v = buildFlagship(defaultCampaign('MMAKF-EVT-2026-000001'), facts(), NOW)!;
    const { buttons, links } = kinLeagueLinks(v);
    expect([...buttons, ...links].map((a) => a.label)).toEqual(['Register as Athlete', 'Register a Team', 'Become a Sponsor', 'Coach Accreditation', 'Explore Championship']);
    for (const a of [...buttons, ...links]) {
      const u = new URL(a.href);
      expect(u.origin, a.label).toBe('https://www.mmakf.in');
      expect([u.searchParams.get('utm_source'), u.searchParams.get('utm_medium'), u.searchParams.get('utm_campaign')], a.label).toEqual(['karate.net.in', 'referral', 'nkl2027']);
      expect(a.track, a.label).toMatch(/^kin_click_(register|team|sponsor|coach|explore)$/);
    }
    // The tags go before the anchor, and the sponsor's edition is kept.
    expect(links[1].href).toBe('https://www.mmakf.in/national-karate-league/MMAKF-EVT-2026-000001?utm_source=karate.net.in&utm_medium=referral&utm_campaign=nkl2027#coaches');
    expect(links[0].href).toBe('https://www.mmakf.in/sponsorship?edition=MMAKF-EVT-2026-000001&utm_source=karate.net.in&utm_medium=referral&utm_campaign=nkl2027');
    expect(() => leagueHref('https://elsewhere.example/x', 'nkl2027')).toThrow();
    // First on the homepage (above the network's own hero) and on the events page; never waiting on a slow database.
    const home = read('src/pages/kin/index.astro');
    expect(home.indexOf('<KinNklBand')).toBeGreaterThan(-1);
    expect(home.indexOf('<KinNklBand')).toBeLessThan(home.indexOf('<section class="k-hero k-hero-full"'));
    expect(home).toContain('siteFlagship(db(), new Date(), { timeoutMs: 1500 })');
    const events = read('src/pages/kin/events/index.astro');
    expect(events.indexOf('<KinNklBand')).toBeGreaterThan(-1);
    expect(events.indexOf('<KinNklBand')).toBeLessThan(events.indexOf('<KinPageHead'));
    const band = read('src/components/kin/KinNklBand.astro');
    expect(band).toContain('Organised by MMAKF');
    expect(band).toContain('data-nkl-view="kin_view"');
    expect(band).not.toMatch(/href="\//);
    expect(band).not.toMatch(/<h1/);
  });

  it('explains on the edition page how a coach is accredited, and sends a sponsor to the edition asked for', () => {
    const page = read('src/pages/national-karate-league/[code].astro');
    expect(page).toContain('<section id="coaches"');
    expect(page).toContain('<h2 id="coach-h">Coach accreditation</h2>');
    expect(page).toContain('href="/join?role=INSTRUCTOR#apply"');
    expect(page).toContain("['published', 'registration_open', 'registration_closed', 'check_in'].includes(v.status)");
    // No accreditation fee is stated: it is shown with the fees once approved.
    const coach = page.slice(page.indexOf('<section id="coaches"'), page.indexOf('</section>', page.indexOf('<section id="coaches"')));
    expect(coach).not.toMatch(/₹|Rs\.?\s?\d|\d+\s?(rupees|INR)/i);
    const go = read('src/pages/sponsorship.astro');
    expect(go).toContain('const latest = editions.find((e) => e.code === asked) ?? editions[0];');
    expect(go).toContain('withTags(code');
  });

  it('has its admin page, in the NKL tabs and the operations menu', () => {
    expect(existsSync('src/pages/admin/nkl-campaign.astro')).toBe(true);
    expect(read('src/components/NklAdminTabs.astro')).toContain('/admin/nkl-campaign');
    expect(read('src/lib/surface.ts')).toContain("href: '/admin/nkl-campaign'");
    const page = read('src/pages/admin/nkl-campaign.astro');
    for (const call of ['saveDraft(db(), ctx,', 'publishCampaign(db(), ctx,', 'retireCampaign(db(), ctx,', 'campaign-preview=']) expect(page).toContain(call);
  });

  it('names the open edition\'s year in the hub\'s search title, from confirmed dates only', () => {
    const hub = read('src/pages/national-karate-league/index.astro');
    expect(hub).toContain("const upYear = upcoming?.confirmedStart?.slice(0, 4) ?? null;");
    expect(hub).toContain('title={pageTitle}');
    expect(hub).toContain('description={pageDescription}');
  });

  it('answers the short addresses and the poster', () => {
    for (const f of ['src/pages/nkl/index.astro', 'src/pages/nkl/[year]/index.astro', 'src/pages/nkl/[year]/[section].astro', 'src/pages/nkl/[year]/poster.svg.ts', 'src/pages/api/campaign/event.ts']) expect(existsSync(f), f).toBe(true);
    expect(read('src/pages/nkl/[year]/poster.svg.ts')).toContain("'X-Content-Type-Options': 'nosniff'");
    expect(read('src/pages/api/campaign/event.ts')).toContain('if (!countable(request.headers)) return done();');
    expect(read('src/lib/nkl-track.ts')).toContain('(navigator as any).webdriver === true');
  });

  it('counts people only: not those who asked to go uncounted, nor crawlers, monitors or automated browsers', () => {
    const h = (ua: string, extra: Record<string, string> = {}) => new Headers({ ...(ua ? { 'user-agent': ua } : {}), ...extra });
    const phone = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    expect(countable(h(phone))).toBe(true);
    expect(countable(h('Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'))).toBe(true);
    expect(countable(h('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'))).toBe(true);
    expect(countable(h(phone, { 'sec-gpc': '1' }))).toBe(false);
    expect(countable(h(phone, { dnt: '1' }))).toBe(false);
    for (const ua of [
      '',
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Chrome-Lighthouse',
      'Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)',
      'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
      'curl/8.7.1', 'python-requests/2.32.3', 'node-fetch/1.0', 'axios/1.7.7',
    ]) expect(countable(h(ua)), ua || '(no user agent)').toBe(false);
  });

  it('invites each audience on its own pages', () => {
    const pages: Record<string, string> = {
      'src/pages/competitions.astro': 'calendar', 'src/pages/events.astro': 'calendar', 'src/pages/rankings.astro': 'rankings',
      'src/pages/athletes.astro': 'athletes', 'src/pages/officials.astro': 'officials', 'src/pages/registration-centre.astro': 'registration',
      'src/pages/search.astro': 'search', 'src/pages/programs.astro': 'training', 'src/pages/clubs/index.astro': 'clubs', 'src/pages/my/index.astro': 'members',
    };
    for (const [p, a] of Object.entries(pages)) expect(read(p), p).toContain(`<NklInvite audience="${a}"`);
  });
});
