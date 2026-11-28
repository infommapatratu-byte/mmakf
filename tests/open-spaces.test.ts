// The open spaces filled on 28 November 2026 (migration 0119): rooming lists,
// vehicles and manifests, hotel statements, meal choices, private documents,
// guest support, the specialist marketplace with consultation billing, and
// demand intelligence.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as ev from '../src/db/event-ops.schema';
import { roomingAssignments, privateFiles, specialists as spTable } from '../src/db/extras.schema';
import { applyAsProvider, decideProvider, requestToServe, decideAssignment, addRoomBlock, reserveRooms, decideReservation, requestTravel } from '../src/db/event-ops';
import { generateRooming, roomingList, addVehicle, planTrips, tripManifests, setBlockRate, issueStatement, recordStatementPayment, statementTotals, saveMealChoices, mealPlan } from '../src/db/event-logistics';
import { storeFile, listFiles, readFile, isFileError } from '../src/db/private-files';
import { startGuestConversation, guestConversation, replyAsGuest, guestTicketId, deskReply } from '../src/db/support-conversations';
import { applyAsSpecialist, decideSpecialist, approveRate, directory, requestConsultation, respondToRequest, completeConsultation, recordConsultationPayment, rateConsultation, isSpecialistError, rupeesToPaise } from '../src/db/specialists';
import { demandIntelligence } from '../src/db/demand';
import type { Principal } from '../src/lib/rbac';
import type { AuditContext } from '../src/db/federation';

let db: any;
let EVENT = 0, DELEGATION = 0;
const CODE = 'MMAKF-EVT-2099-000042';
const user = (id: number): Principal => ({ userId: id, label: `u${id}`, bindings: [] });
const nat = (role: string, id: number): Principal => ({ userId: id, label: role, bindings: [{ role, scopeType: 'national', scopeId: null }] as any });
const hotelier = user(80), manager = user(81), driver = user(82), coach = user(83), member = user(84), stranger = user(85);
const desk = nat('COMPETITION_ADMIN', 86), finance = nat('FINANCE_OFFICER', 87), verifier = nat('SUPER_ADMIN', 88), agent = nat('SUPPORT_AGENT', 89);
const ctx = (p: Principal): AuditContext => ({ principal: p, reason: null, authority: 'test' });
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF');

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) { const t = stmt.trim(); if (t) await pg.exec(t); }
  }
  db = drizzle(pg, { schema: s });
  for (let id = 80; id <= 89; id++) await db.insert(s.users).values({ id, email: `u${id}@example.test`, status: 'active' }).onConflictDoNothing();
  [{ id: EVENT }] = await db.insert(s.competitionEvents).values({ code: CODE, title: 'Open Nationals 2099', kind: 'open_national', status: 'registration_open', startsOn: '2099-02-10', endsOn: '2099-02-11', city: 'Pune' }).returning({ id: s.competitionEvents.id });
  [{ id: DELEGATION }] = await db.insert(s.delegations).values({ code: 'DEL-MH-1', eventId: EVENT, name: 'Maharashtra', organisationKind: 'state', managerUserId: 81, status: 'approved' }).returning({ id: s.delegations.id });
  let n = 0;
  for (const [name, gender, dob, role] of [['Girl A', 'female', '2084-05-01', 'athlete'], ['Girl B', 'female', '2084-06-01', 'athlete'], ['Girl C', 'female', '2083-01-01', 'athlete'], ['Boy A', 'male', '2084-01-01', 'athlete'], ['Coach M', 'male', '2060-01-01', 'coach']] as const) {
    const [p] = await db.insert(s.persons).values({ federationId: `MMAKF-MEM-2099-0005${n++}`, fullName: name, status: 'active', gender, dob }).returning();
    await db.insert(s.delegationMembers).values({ delegationId: DELEGATION, personId: p.id, role });
  }
});

describe('event logistics', () => {
  let blockId = 0, reservationId = 0;
  beforeAll(async () => {
    const h = await applyAsProvider(db, hotelier, { kind: 'hotel', subtype: 'Hotel', legalName: 'Shivaji Inn', representativeName: 'A. Patil', contactPhone: '9800000011', city: 'Pune', totalRooms: '50', bedCapacity: '120', roomCategories: 'triple, double', licences: 'TL-1' });
    await decideProvider(db, ctx(desk), h.id, 'approve', '');
    const a = await requestToServe(db, hotelier, h.id, CODE, 'Rooms');
    await decideAssignment(db, ctx(desk), a.id, 'approve', '');
    const b = await addRoomBlock(db, hotelier, h.id, CODE, { roomType: 'triple', bedsPerRoom: '3', roomsTotal: '10' });
    blockId = b.id;
    const r = await reserveRooms(db, manager, { blockId, delegationId: DELEGATION, rooms: '3', guests: '9', checkIn: '2099-02-09', checkOut: '2099-02-12' });
    reservationId = r.id;
  });

  it('makes a rooming list only from confirmed rooms, keeping minors from adults and girls from boys', async () => {
    await expect(generateRooming(db, manager, DELEGATION)).rejects.toThrow(/confirmed rooms/);
    await decideReservation(db, ctx(hotelier), reservationId, 'confirm');
    const plan = await generateRooming(db, manager, DELEGATION);
    expect(plan.unplaced).toEqual([]);
    expect(plan.rooms).toHaveLength(3); // three girls (14–15), one boy (15), one adult coach
    const list = await roomingList(db, DELEGATION);
    expect(list.find((r) => r.names.includes('Girl A'))!.names.sort()).toEqual(['Girl A', 'Girl B', 'Girl C']);
    expect(list.find((r) => r.names.includes('Coach M'))!.names).toEqual(['Coach M']);
    await expect(generateRooming(db, stranger, DELEGATION)).rejects.toThrow(/delegation manager/);
    // Running it again replaces the list rather than doubling it.
    await generateRooming(db, manager, DELEGATION);
    expect((await db.select().from(roomingAssignments)).length).toBe(5);
  });

  it("issues the hotel's itemised statement at its own rate, once, and records the payment", async () => {
    await expect(issueStatement(db, hotelier, reservationId)).rejects.toThrow(/rate per room per night/);
    await setBlockRate(db, hotelier, blockId, '3,000');
    const st = await issueStatement(db, hotelier, reservationId);
    expect(st).toMatchObject({ quantity: 9, unitMinor: 300000, amountMinor: 2700000, status: 'issued' }); // 3 rooms × 3 nights × ₹3,000
    await expect(issueStatement(db, hotelier, reservationId)).rejects.toThrow(/already has a statement/);
    expect(await statementTotals(db, EVENT)).toMatchObject({ outstandingMinor: 2700000, paidMinor: 0 });
    await recordStatementPayment(db, ctx(hotelier), st.id, 'NEFT 123');
    expect(await statementTotals(db, EVENT)).toMatchObject({ outstandingMinor: 0, paidMinor: 2700000 });
  });

  it('packs the day’s transfers into the registered vehicles and writes the manifests', async () => {
    const bus = await applyAsProvider(db, driver, { kind: 'transport', subtype: 'Bus operator', legalName: 'Pune Travels', representativeName: 'R. Kale', contactPhone: '9800000012', city: 'Pune', vehicles: 'Bus 40', serviceArea: 'Pune' });
    await decideProvider(db, ctx(desk), bus.id, 'approve', '');
    await expect(addVehicle(db, driver, bus.id, CODE, { label: 'Bus 1', seats: '40' })).rejects.toThrow(/approved for this event/);
    const a = await requestToServe(db, driver, bus.id, CODE, 'Transfers');
    await decideAssignment(db, ctx(desk), a.id, 'approve', '');
    await addVehicle(db, driver, bus.id, CODE, { label: 'Bus 1', seats: '40', driverName: 'Sunil' });
    await addVehicle(db, driver, bus.id, CODE, { label: 'Van 1', seats: '7' });
    await requestTravel(db, manager, { eventCode: CODE, delegationId: DELEGATION, kind: 'airport_transfer', travelDate: '2099-02-09', travelTime: '10:00', fromPlace: 'Pune Airport', toPlace: 'Shivaji Inn', headcount: '9' });
    await requestTravel(db, desk, { eventCode: CODE, kind: 'airport_transfer', travelDate: '2099-02-09', travelTime: '10:00', fromPlace: 'Pune Airport', toPlace: 'Shivaji Inn', headcount: '25' });
    const plan = await planTrips(db, ctx(desk), CODE, '2099-02-09');
    expect(plan.unplaced).toEqual([]);
    expect(plan.trips).toHaveLength(1);
    expect(plan.trips[0].seatsUsed).toBe(34);
    const manifests = await tripManifests(db, driver, EVENT, bus.id);
    expect(manifests.find((v: any) => v.label === 'Bus 1').loads.map((l: any) => l.seats).sort()).toEqual([25, 9]);
    const arranged = await db.select().from(ev.eventTravelRequests).where(eq(ev.eventTravelRequests.eventId, EVENT));
    expect(arranged.every((t: any) => t.status === 'arranged' && t.providerId === bus.id)).toBe(true);
  });

  it('counts declared meals and estimates only for delegations that have not declared', async () => {
    let plan = await mealPlan(db, EVENT);
    expect(plan).toMatchObject({ undeclaredDelegations: 1, undeclaredPeople: 5 });
    await saveMealChoices(db, manager, DELEGATION, { vegetarian: '3', nonVegetarian: '1', jain: '1', notes: 'One nut allergy' });
    plan = await mealPlan(db, EVENT);
    expect(plan).toMatchObject({ declared: { vegetarian: 3, nonVegetarian: 1, jain: 1, vegan: 0 }, undeclaredDelegations: 0, notes: ['One nut allergy'] });
  });

  it('keeps provider documents private: the owner and the desk only, sniffed, deduplicated', async () => {
    const [h] = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.applicantUserId, 80));
    const f = await storeFile(db, hotelier, { ownerKind: 'service_provider', ownerId: h.id, filename: 'licence.pdf', bytes: PDF, declaredType: 'application/pdf' });
    expect(f.duplicate).toBe(false);
    expect((await storeFile(db, hotelier, { ownerKind: 'service_provider', ownerId: h.id, filename: 'again.pdf', bytes: PDF })).duplicate).toBe(true);
    const err = await storeFile(db, hotelier, { ownerKind: 'service_provider', ownerId: h.id, filename: 'x.html', bytes: new TextEncoder().encode('<script>alert(1)</script>') }).catch((e) => e);
    expect(isFileError(err)).toBe(true);
    await expect(storeFile(db, stranger, { ownerKind: 'service_provider', ownerId: h.id, filename: 'a.pdf', bytes: PDF })).rejects.toThrow(/cannot add files/);
    expect(await readFile(db, stranger, f.id)).toBeNull();
    expect((await readFile(db, desk, f.id))!.contentType).toBe('application/pdf');
    expect(await listFiles(db, hotelier, 'service_provider', h.id)).toHaveLength(1);
    const [row] = await db.select().from(privateFiles);
    expect(row.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('guest support', () => {
  it('opens only with the secret link, which is never stored, and continues after a reply', async () => {
    const g = await startGuestConversation(db, { name: 'Ramesh', email: 'ramesh@example.test', category: 'membership', subject: 'Joining for my daughter', body: 'She is 9. Which class?' });
    const [t] = await db.select().from(s.supportTickets).where(eq(s.supportTickets.id, g.ticketId));
    expect(t.guestTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(t)).not.toContain(g.token);
    expect(await guestTicketId(db, 'x'.repeat(32))).toBeNull();
    await deskReply(db, ctx(agent), g.ticketId, 'The children’s class is on Saturdays at 9.', false);
    await replyAsGuest(db, g.token, 'Thank you!');
    const view = await guestConversation(db, g.token);
    expect(view!.messages.map((m: any) => m.body)).toEqual(['The children’s class is on Saturdays at 9.', 'Thank you!']);
    const file = await storeFile(db, null, { ownerKind: 'support_ticket', ownerId: g.ticketId, filename: 'form.pdf', bytes: PDF, guestTicketId: g.ticketId });
    expect(await readFile(db, null, file.id)).toBeNull();
    expect(await readFile(db, null, file.id, g.ticketId)).not.toBeNull();
  });
});

describe('specialist marketplace and consultation billing', () => {
  it('lists a specialist only once verified with an approved rate, bills that rate, and lets only the client rate it', async () => {
    expect(rupeesToPaise('1,500')).toBe(150000);
    const sp = await applyAsSpecialist(db, coach, { displayName: 'Dr. Asha Rao', discipline: 'physiotherapy', credentials: 'MPT; IAP registration 1234', modes: 'online', rate: '1500' });
    expect(sp).toMatchObject({ status: 'applied', rateStatus: 'proposed', rateMinor: 150000 });
    expect(await directory(db)).toEqual([]);
    await expect(decideSpecialist(db, ctx(member), sp.id, 'verify', '')).rejects.toThrow();
    await decideSpecialist(db, ctx(verifier), sp.id, 'verify', '');
    expect(await directory(db)).toEqual([]); // the rate is not approved yet
    await expect(approveRate(db, ctx(verifier), sp.id)).resolves.toBeTruthy(); // SUPER_ADMIN holds finance:write
    const listed = await directory(db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ displayName: 'Dr. Asha Rao', ratingCount: 0, rank: null });
    const req = await requestConsultation(db, member, sp.id, { topic: 'Knee pain after kumite', mode: 'online', preferredTimes: 'Evenings' });
    expect(isSpecialistError(await requestConsultation(db, member, sp.id, { topic: 'x', mode: 'in_person' }).catch((e) => e))).toBe(true);
    await expect(respondToRequest(db, member, req.id, 'accept', { scheduledAt: '2099-01-01T10:00:00Z' })).rejects.toThrow(/Only the specialist/);
    const acc = await respondToRequest(db, coach, req.id, 'accept', { scheduledAt: '2099-01-01T10:00:00Z', meetingNote: 'Video call link by message' });
    expect(acc).toMatchObject({ status: 'accepted', amountMinor: 150000 });
    await expect(rateConsultation(db, member, req.id, 5, 'Great')).rejects.toThrow(/after it is held/);
    const done = await completeConsultation(db, coach, req.id);
    expect(done).toMatchObject({ status: 'completed', billingStatus: 'invoiced' });
    expect(done.invoiceRef).toMatch(/^MMAKF-CINV-/);
    await expect(recordConsultationPayment(db, ctx(member), req.id, 'UPI 1')).rejects.toThrow();
    await recordConsultationPayment(db, ctx(finance), req.id, 'UPI 98765');
    await expect(rateConsultation(db, stranger, req.id, 5, '')).rejects.toThrow(/Only the person/);
    await rateConsultation(db, member, req.id, 5, 'Clear advice');
    await expect(rateConsultation(db, member, req.id, 5, '')).rejects.toThrow(/already rated/);
    const ranked = await directory(db);
    expect(ranked[0]).toMatchObject({ ratingCount: 1, ratingMean: 5 });
    expect(ranked[0].rank).toBeCloseTo((5 * 3.5 + 5) / 6, 5);
    const [row] = await db.select().from(spTable).where(eq(spTable.id, sp.id));
    expect(row.rateApprovedByUserId).toBe(88);
  });
});

describe('demand intelligence', () => {
  it('counts enquiries and applications by state, forecasts, and ranks states by demand per club', async () => {
    const [jh] = await db.insert(s.stateUnits).values({ code: 'ST-JH-D', state: 'Jharkhand', name: 'Jharkhand State Unit', status: 'active' }).returning();
    const [ka] = await db.insert(s.stateUnits).values({ code: 'ST-KA-D', state: 'Karnataka', name: 'Karnataka State Unit', status: 'active' }).returning();
    await db.insert(s.dojos).values([{ code: 'DJ-D1', name: 'Club 1', stateUnitId: jh.id, status: 'active' }, { code: 'DJ-D2', name: 'Club 2', stateUnitId: jh.id, status: 'active' }]);
    const now = new Date();
    for (let i = 0; i < 6; i++) await db.insert(s.leads).values({ ref: `MMAKF-LEAD-T-${i}`, audience: 'school', stateUnitId: ka.id, createdAt: new Date(now.getTime() - i * 7 * 86_400_000) } as any);
    await db.insert(s.leads).values({ ref: 'MMAKF-LEAD-T-J', audience: 'corporate', stateUnitId: jh.id, createdAt: now } as any);
    const d = await demandIntelligence(db, verifier, now);
    expect(d.states[0]).toMatchObject({ state: 'Karnataka', clubs: 0, enquiries: 6 });
    expect(d.states.find((x: any) => x.state === 'Jharkhand')).toMatchObject({ clubs: 2, demandPerClub: 0.5 });
    expect(d.audiences[0]).toMatchObject({ audience: 'school', n: 6 });
    expect(d.weeks).toHaveLength(26);
    expect(d.nationalForecast).toHaveLength(4);
    await expect(demandIntelligence(db, member)).rejects.toThrow();
  });
});
