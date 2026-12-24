// Event operations (src/db/event-ops.ts, migration 0117).
//
// The brief's acceptance criteria, as tests: a delegation manager registers and
// manages accommodation and transport; a hotel applies, is verified, publishes
// inventory and receives bookings without overbooking; a vendor registers and
// gets event-specific approval; the desk sees it all on one dashboard; and a
// vendor credential never opens a competition zone.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as ev from '../src/db/event-ops.schema';
import {
  applyAsProvider, decideProvider, requestToServe, decideAssignment, addRoomBlock, availableBlocks, reserveRooms,
  decideReservation, requestTravel, decideTravel, issueAccreditation, accreditDelegations, revokeAccreditation,
  accreditationByToken, checkIn, eventOpsDashboard, myDelegations, myProviders, reportIncident, isEventOpsError,
  ZONES_BY_CATEGORY, RESTRICTED_ZONES, PROVIDER_KINDS, PROVIDER_KIND_KEYS, upcomingEvents, isProviderKind, isAccreditationCategory,
} from '../src/db/event-ops';
import type { Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';

let db: any;
let EVENT = 0;
let DELEGATION = 0;
const CODE = 'MMAKF-EVT-2027-000007';
const user = (id: number): Principal => ({ userId: id, label: `u${id}`, bindings: [] });
const hotelier = user(70), vendor = user(71), manager = user(72), stranger = user(74), driver = user(75);
const desk: Principal = { userId: 73, label: 'event desk', bindings: [{ role: 'COMPETITION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = (p: Principal): AuditContext => ({ principal: p, reason: null, authority: 'test' });
const fail = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); expect(isEventOpsError(e), String(e?.message ?? e)).toBe(true); return e; };

const HOTEL = {
  kind: 'hotel', subtype: 'Hotel', legalName: 'Patratu Lake Hotel Pvt Ltd', tradingName: 'Lake View', representativeName: 'R. Sharma',
  contactPhone: '9800000001', city: 'Ranchi', totalRooms: '80', bedCapacity: '170', roomCategories: 'double, triple',
  licences: 'Trade licence TL-123; fire NOC F-456', documents: 'https://example.test/licence.pdf',
};

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      const t = stmt.trim();
      if (t) await pg.exec(t);
    }
  }
  db = drizzle(pg, { schema: s });
  for (const id of [70, 71, 72, 73, 74, 75]) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  [{ id: EVENT }] = await db.insert(s.competitionEvents).values({
    code: CODE, title: 'National Karate League 2027', kind: 'national_championship', status: 'registration_open',
    startsOn: '2099-01-10', endsOn: '2099-01-12', city: 'Ranchi', venue: 'Khelgaon',
  }).returning({ id: s.competitionEvents.id });
  [{ id: DELEGATION }] = await db.insert(s.delegations).values({ code: 'DEL-JH-1', eventId: EVENT, name: 'Jharkhand', organisationKind: 'state', managerUserId: 72, status: 'approved' }).returning({ id: s.delegations.id });
  let n = 0;
  for (const [name, role] of [['Asha Kumari', 'athlete'], ['Ravi Oraon', 'athlete'], ['Coach Meena', 'coach'], ['Team Manager Arun', 'team_manager'], ['Helper', 'other']] as const) {
    const [p] = await db.insert(s.persons).values({ federationId: `MMAKF-MEM-2026-0090${n++}`, fullName: name, status: 'active' }).returning();
    await db.insert(s.delegationMembers).values({ delegationId: DELEGATION, personId: p.id, role });
  }
});

beforeEach(async () => {
  for (const t of ['accreditation_checkins', 'event_accreditations', 'event_incidents', 'event_travel_requests', 'accommodation_reservations', 'hotel_room_blocks', 'event_provider_assignments', 'service_providers']) {
    await db.execute(`delete from ${t}`);
  }
});

async function verifiedHotelWithRooms(rooms = 5) {
  const h = await applyAsProvider(db, hotelier, HOTEL);
  await decideProvider(db, ctx(desk), h.id, 'approve', '');
  const a = await requestToServe(db, hotelier, h.id, CODE, 'Rooms for delegations, breakfast included');
  await decideAssignment(db, ctx(desk), a.id, 'approve', '');
  const b = await addRoomBlock(db, hotelier, h.id, CODE, { roomType: 'triple', bedsPerRoom: '3', roomsTotal: String(rooms), rateText: '₹3,000 a night' });
  return { h, a, b };
}

describe('providers register once and are approved per event', () => {
  it('asks each kind only for its own fields, and refuses a second application of the same kind', async () => {
    expect(PROVIDER_KINDS.hotel.fields.map((f) => f.key)).toContain('totalRooms');
    expect(PROVIDER_KINDS.vendor.fields.map((f) => f.key)).not.toContain('totalRooms');
    const err = await fail(applyAsProvider(db, hotelier, { ...HOTEL, totalRooms: '' }));
    expect(err.message).toMatch(/Total rooms is required/);
    const h = await applyAsProvider(db, hotelier, HOTEL);
    expect(h).toMatchObject({ kind: 'hotel', status: 'applied', applicantUserId: 70 });
    expect(h.ref).toMatch(/^MMAKF-SP-\d{4}-\d{6}$/);
    expect((await fail(applyAsProvider(db, hotelier, HOTEL))).code).toBe('duplicate');
    // A vendor on another account is a separate record.
    const v = await applyAsProvider(db, vendor, { kind: 'vendor', subtype: 'Karate uniforms and protective equipment', legalName: 'Dojo Gear', representativeName: 'S. Khan', contactPhone: '9800000002', city: 'Pune', catalogue: 'Gis, belts, gloves' });
    expect(v.kind).toBe('vendor');
  });

  it('serves an event only once verified, and only with the desk approving that event', async () => {
    const h = await applyAsProvider(db, hotelier, HOTEL);
    expect((await fail(requestToServe(db, hotelier, h.id, CODE, 'Rooms'))).code).toBe('not_verified');
    await expect(decideProvider(db, ctx(stranger), h.id, 'approve', '')).rejects.toThrow();
    await decideProvider(db, ctx(desk), h.id, 'approve', '');
    expect((await fail(requestToServe(db, stranger, h.id, CODE, 'Rooms'))).code).toBe('not_yours');
    const a = await requestToServe(db, hotelier, h.id, CODE, 'Rooms');
    expect((await fail(addRoomBlock(db, hotelier, h.id, CODE, { roomType: 'double', bedsPerRoom: '2', roomsTotal: '10' }))).code).toBe('not_approved');
    await decideAssignment(db, ctx(desk), a.id, 'approve', '');
    const b = await addRoomBlock(db, hotelier, h.id, CODE, { roomType: 'double', bedsPerRoom: '2', roomsTotal: '10' });
    expect(b.roomsTotal).toBe(10);
    expect((await upcomingEvents(db, '2026-11-28')).map((e: any) => e.code)).toContain(CODE);
  });

  it('shows no rooms from a hotel that is suspended, however many it published', async () => {
    const { h } = await verifiedHotelWithRooms(5);
    expect(await availableBlocks(db, EVENT)).toHaveLength(1);
    await decideProvider(db, ctx(desk), h.id, 'suspend', 'Fire NOC expired');
    expect(await availableBlocks(db, EVENT)).toEqual([]);
  });
});

describe('rooms are never given twice', () => {
  it('holds rooms in one conditional update, and refuses the request that would overbook', async () => {
    const { b } = await verifiedHotelWithRooms(5);
    const r1 = await reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '3', guests: '9', checkIn: '2099-01-09', checkOut: '2099-01-13' });
    expect(r1).toMatchObject({ status: 'requested', rooms: 3 });
    const err = await fail(reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '3', guests: '6', checkIn: '2099-01-09', checkOut: '2099-01-13' }));
    expect(err.code).toBe('full');
    expect(err.message).toMatch(/Only 2 rooms are left/);
    // Concurrent requests for the last two rooms: exactly one wins.
    const results = await Promise.allSettled([1, 2, 3].map(() => reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '2', guests: '4', checkIn: '2099-01-09', checkOut: '2099-01-13' })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const [block] = await db.select().from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, b.id));
    expect(block.roomsHeld).toBe(5);
  });

  it('refuses more guests than beds, a stranger booking for a delegation, and dates far from the event', async () => {
    const { b } = await verifiedHotelWithRooms(5);
    expect((await fail(reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '1', guests: '4', checkIn: '2099-01-09', checkOut: '2099-01-13' }))).message).toMatch(/sleep at most 3/);
    expect((await fail(reserveRooms(db, stranger, { blockId: b.id, delegationId: DELEGATION, rooms: '1', guests: '2', checkIn: '2099-01-09', checkOut: '2099-01-13' }))).code).toBe('not_yours');
    expect((await fail(reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '1', guests: '2', checkIn: '2099-03-01', checkOut: '2099-03-02' }))).message).toMatch(/too far/);
  });

  it('the hotel confirms; a decline or a cancellation gives the rooms back', async () => {
    const { b } = await verifiedHotelWithRooms(5);
    const r1 = await reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '2', guests: '6', checkIn: '2099-01-09', checkOut: '2099-01-13' });
    const r2 = await reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '3', guests: '9', checkIn: '2099-01-09', checkOut: '2099-01-13' });
    expect((await fail(decideReservation(db, ctx(manager), r1.id, 'confirm'))).code).toBe('not_yours');
    await decideReservation(db, ctx(hotelier), r1.id, 'confirm');
    await decideReservation(db, ctx(hotelier), r2.id, 'decline');
    let [block] = await db.select().from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, b.id));
    expect(block.roomsHeld).toBe(2);
    await decideReservation(db, ctx(manager), r1.id, 'cancel');
    [block] = await db.select().from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, b.id));
    expect(block.roomsHeld).toBe(0);
    const mine = await myProviders(db, 70);
    expect(mine[0].blocks[0].reservations.map((r: any) => r.status).sort()).toEqual(['cancelled', 'declined']);
  });
});

describe('the delegation manager plans travel; the desk arranges it with an approved provider', () => {
  it('requests a transfer, and only a transport provider approved for the event can be given it', async () => {
    const t = await requestTravel(db, manager, { eventCode: CODE, delegationId: DELEGATION, kind: 'airport_transfer', travelDate: '2099-01-09', travelTime: '14:30', fromPlace: 'Birsa Munda Airport', toPlace: 'Lake View', headcount: '12' });
    expect(t.status).toBe('requested');
    const { h } = await verifiedHotelWithRooms(1);
    expect((await fail(decideTravel(db, ctx(desk), t.id, 'arrange', { providerId: h.id }))).code).toBe('not_approved');
    const bus = await applyAsProvider(db, driver, { kind: 'transport', subtype: 'Bus operator', legalName: 'Ranchi Travels', representativeName: 'M. Das', contactPhone: '9800000005', city: 'Ranchi', vehicles: 'Bus, 40 seats, JH01AB1234', serviceArea: 'Ranchi and Ramgarh' });
    await decideProvider(db, ctx(desk), bus.id, 'approve', '');
    const a = await requestToServe(db, driver, bus.id, CODE, 'Airport and station transfers');
    await decideAssignment(db, ctx(desk), a.id, 'approve', '');
    const done = await decideTravel(db, ctx(desk), t.id, 'arrange', { providerId: bus.id, note: 'Bus 1 at arrivals' });
    expect(done).toMatchObject({ status: 'arranged', providerId: bus.id });
    const page = await myDelegations(db, 72);
    expect(page[0]).toMatchObject({ name: 'Jharkhand', members: 5 });
    expect(page[0].travel[0].status).toBe('arranged');
  });
});

describe('accreditation', () => {
  it('fixes each category to its zones: no vendor, hotel, transport, media or guest credential opens a competition zone', () => {
    for (const c of ['vendor', 'hotel', 'transport', 'media', 'guest', 'volunteer', 'staff'] as const) {
      for (const z of RESTRICTED_ZONES) expect(ZONES_BY_CATEGORY[c], `${c} → ${z}`).not.toContain(z);
    }
    expect(ZONES_BY_CATEGORY.athlete).toContain('field_of_play');
  });

  it('refuses to widen a credential, and gives a provider only the credential of its kind', async () => {
    expect((await fail(issueAccreditation(db, ctx(desk), { eventCode: CODE, category: 'vendor', holderName: 'Stall staff', zones: ['vendor', 'field_of_play'] }))).code).toBe('bad_zone');
    const { h } = await verifiedHotelWithRooms(1);
    expect((await fail(issueAccreditation(db, ctx(desk), { eventCode: CODE, category: 'athlete', holderName: 'Hotel desk', providerId: h.id }))).code).toBe('bad_zone');
    const ok = await issueAccreditation(db, ctx(desk), { eventCode: CODE, category: 'hotel', holderName: 'Hotel desk', providerId: h.id });
    expect(ok.zones).toEqual(['spectator', 'hospitality']);
  });

  it('issues every approved delegation member a credential once, and checks gates against zone, date and revocation', async () => {
    const first = await accreditDelegations(db, ctx(desk), CODE);
    expect(first).toEqual({ issued: 4, skipped: 1 }); // 'other' is issued individually
    expect(await accreditDelegations(db, ctx(desk), CODE)).toEqual({ issued: 0, skipped: 5 });
    const [athlete] = await db.select().from(ev.eventAccreditations).where(eq(ev.eventAccreditations.holderName, 'Asha Kumari'));
    expect(athlete.category).toBe('athlete');
    // The event is in 2099, so a check today is refused as not yet valid — and recorded.
    const early = await checkIn(db, ctx(desk), athlete.token, 'field_of_play', 'Gate A');
    expect(early).toMatchObject({ result: 'refused' });
    await db.update(ev.eventAccreditations).set({ validFrom: new Date(Date.now() - 3_600_000) }).where(eq(ev.eventAccreditations.id, athlete.id));
    expect((await checkIn(db, ctx(desk), athlete.token, 'field_of_play')).result).toBe('admitted');
    const refused = await checkIn(db, ctx(desk), athlete.token, 'officials');
    expect(refused).toMatchObject({ result: 'refused' });
    expect(refused.reason).toMatch(/does not open the officials area/);
    await revokeAccreditation(db, ctx(desk), athlete.id, 'Withdrawn from the event');
    expect((await checkIn(db, ctx(desk), athlete.token, 'field_of_play')).reason).toMatch(/revoked/);
    // Anyone holding the link sees the standing; only the desk sees the gate history.
    const pub = await accreditationByToken(db, athlete.token, null);
    expect(pub).toMatchObject({ holderName: 'Asha Kumari', standing: 'revoked', staff: false, checkins: [] });
    const staff = await accreditationByToken(db, athlete.token, desk);
    expect(staff!.checkins.length).toBe(4);
    expect(await accreditationByToken(db, 'not-a-token')).toBeNull();
    // Gate checks are the desk's.
    await expect(checkIn(db, ctx(manager), athlete.token, 'spectator')).rejects.toThrow();
  });
});

describe('one dashboard per event', () => {
  it('counts participants, providers, rooms, travel, credentials, incidents and what waits for a decision', async () => {
    const { b } = await verifiedHotelWithRooms(5);
    await reserveRooms(db, manager, { blockId: b.id, delegationId: DELEGATION, rooms: '2', guests: '5', checkIn: '2099-01-09', checkOut: '2099-01-13' });
    await requestTravel(db, manager, { eventCode: CODE, delegationId: DELEGATION, kind: 'arrival', travelDate: '2099-01-09', fromPlace: 'Ranchi station', toPlace: 'Lake View', headcount: '5' });
    await applyAsProvider(db, vendor, { kind: 'media', subtype: 'Photographer', legalName: 'Frames Studio', representativeName: 'P. Roy', contactPhone: '9800000003', city: 'Kolkata', outlet: 'Freelance' });
    await accreditDelegations(db, ctx(desk), CODE);
    await reportIncident(db, ctx(desk), { eventCode: CODE, kind: 'venue', severity: 'low', summary: 'Mat 2 tape lifting', location: 'Mat 2' });
    const d = await eventOpsDashboard(db, desk, CODE);
    expect(d.people).toBe(5);
    expect(d.members).toMatchObject({ athlete: 2, coach: 1, team_manager: 1, other: 1 });
    expect(d.providers.find((p: any) => p.kind === 'hotel')).toMatchObject({ approved: 1 });
    expect(d.rooms).toEqual({ total: 5, held: 2, beds: 15 });
    expect(d.reservations.requested).toMatchObject({ n: 1, rooms: 2, guests: 5 });
    expect(d.outstanding).toMatchObject({ providersToVerify: 1, reservations: 1, travel: 1 });
    expect(d.accreditations).toMatchObject({ athlete: 2, coach: 1, delegation_manager: 1 });
    expect(d.incidentsOpen).toBe(1);
    expect(d.meals).toMatchObject({ days: 3, estimate: 5 * 3 * 3 });
    await expect(eventOpsDashboard(db, manager, CODE)).rejects.toThrow();
  });

  it('every provider kind has a label, a summary, types and its own fields', () => {
    // Fitness and sports science partners since 30 November 2026 (drizzle/0127).
    expect(PROVIDER_KIND_KEYS).toEqual(['vendor', 'hotel', 'transport', 'catering', 'medical', 'security', 'venue', 'media', 'fitness']);
    for (const k of PROVIDER_KIND_KEYS) {
      expect(PROVIDER_KINDS[k].subtypes.length).toBeGreaterThan(0);
      expect(PROVIDER_KINDS[k].fields.some((f) => f.required)).toBe(true);
    }
  });
});

describe('a kind, room type, travel need or zone is one of the list\'s own', () => {
  // `'constructor' in {}` is true: every object has it. These names must be refused, not stored.
  const PROTO = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
  it('refuses the names every object has', async () => {
    for (const k of PROTO) {
      expect(isProviderKind(k), k).toBe(false);
      expect(isAccreditationCategory(k), k).toBe(false);
    }
    expect(isProviderKind('hotel')).toBe(true);
    expect(isAccreditationCategory('athlete')).toBe(true);
    const h = await applyAsProvider(db, hotelier, HOTEL);
    await decideProvider(db, ctx(desk), h.id, 'approve', '');
    const a = await requestToServe(db, hotelier, h.id, CODE, 'Rooms for delegations');
    await decideAssignment(db, ctx(desk), a.id, 'approve', '');
    const guest = await issueAccreditation(db, ctx(desk), { eventCode: CODE, category: 'guest', holderName: 'Visitor' });
    for (const k of PROTO) {
      expect((await fail(addRoomBlock(db, hotelier, h.id, CODE, { roomType: k, bedsPerRoom: '2', roomsTotal: '1', rateText: 'x' }))).code, k).toBe('bad_input');
      expect((await fail(requestTravel(db, manager, { eventCode: CODE, delegationId: String(DELEGATION), kind: k }))).code, k).toBe('bad_input');
      expect((await fail(checkIn(db, ctx(desk), guest.token, k))).code, k).toBe('bad_input');
    }
    expect(await db.select().from(ev.hotelRoomBlocks)).toHaveLength(0);
    expect(await db.select().from(ev.eventTravelRequests)).toHaveLength(0);
  });
});
