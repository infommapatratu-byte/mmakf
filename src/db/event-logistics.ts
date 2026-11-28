// Event logistics on top of event operations (0119): meal choices, rooming
// lists, vehicles and trip manifests, and hotel statements with their payment.
//
//   · ROOMING: a delegation manager's confirmed rooms are filled by best-fit
//     decreasing under constraint groups (src/lib/algorithms.ts): same gender,
//     under-18s never with adults, fewest beds wasted. Anyone who cannot be
//     placed is listed, never squeezed in. Running it again replaces the list.
//   · TRIPS: the desk packs a day's travel requests into the vehicles transport
//     providers registered for the event, by first-fit decreasing per slot
//     (date, time and route), splitting a group no vehicle can hold.
//   · STATEMENTS: a hotel's confirmed booking × nights × the hotel's own rate,
//     itemised, with the payment recorded. Hotel money is the hotel's: it is
//     kept apart from every athlete fee and never passes through the fee register.
//   · MEALS: what each delegation declares it eats; the dashboard counts those
//     and estimates only for delegations that have not declared.

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as s from './schema';
import * as ev from './event-ops.schema';
import { roomingAssignments, eventVehicles, tripAssignments, providerStatements, delegationMealChoices } from './extras.schema';
import { competitionEvents } from './competition.schema';
import { delegations, delegationMembers } from './nkl.schema';
import { writeAudit, type AuditContext } from './federation';
import { isUniqueViolation } from './pgerror';
import { EventOpsError, ROOM_TYPES } from './event-ops';
import { allocateRooms, allocateVehicles, type RoomMember, type RoomSlot } from '@/lib/algorithms';
import { assertCanAnywhere, canAnywhere, type Principal } from '@/lib/rbac';

type DB = any;
const isDesk = (p: Principal | null | undefined) => canAnywhere(p ?? null, 'competition:write');

async function nextRef(db: DB, prefix: string, year = new Date().getFullYear()): Promise<string> {
  await db.insert(s.idSequences).values({ prefix, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + 1` })
    .where(and(eq(s.idSequences.prefix, prefix), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  return `MMAKF-${prefix}-${year}-${String((rows[0]?.next ?? 1) - 1).padStart(6, '0')}`;
}

const count = (v: unknown, label: string) => {
  const raw = String(v ?? '').trim();
  if (!raw) return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100_000) throw new EventOpsError('bad_input', `${label} must be a whole number.`);
  return n;
};

async function managedDelegation(db: DB, principal: Principal, delegationId: number) {
  const [d] = await db.select().from(delegations).where(eq(delegations.id, Number(delegationId))).limit(1);
  if (!d) throw new EventOpsError('not_found', 'No such delegation.');
  if (d.managerUserId !== principal.userId && !isDesk(principal)) throw new EventOpsError('not_yours', 'Only the delegation manager or the event desk can do this.');
  return d;
}

// ─── Meals ──────────────────────────────────────────────────────────────────

export async function saveMealChoices(db: DB, principal: Principal, delegationId: number, input: Record<string, unknown>) {
  const d = await managedDelegation(db, principal, delegationId);
  const values = {
    vegetarian: count(input.vegetarian, 'Vegetarian'), nonVegetarian: count(input.nonVegetarian, 'Non-vegetarian'),
    jain: count(input.jain, 'Jain'), vegan: count(input.vegan, 'Vegan'),
    notes: String(input.notes ?? '').trim().slice(0, 1000) || null, updatedByUserId: principal.userId ?? null, updatedAt: new Date(),
  };
  const [row] = await db.insert(delegationMealChoices).values({ delegationId: d.id, ...values })
    .onConflictDoUpdate({ target: delegationMealChoices.delegationId, set: values }).returning();
  return row;
}

/** Meals per day for an event: declared choices, and an estimate only for delegations that have not declared. */
export async function mealPlan(db: DB, eventId: number) {
  const rows = await db.select({ d: delegations.id, veg: delegationMealChoices.vegetarian, nonVeg: delegationMealChoices.nonVegetarian, jain: delegationMealChoices.jain, vegan: delegationMealChoices.vegan, notes: delegationMealChoices.notes })
    .from(delegations).leftJoin(delegationMealChoices, eq(delegationMealChoices.delegationId, delegations.id))
    .where(and(eq(delegations.eventId, eventId), inArray(delegations.status, ['submitted', 'approved'])));
  const undeclared = rows.filter((r: any) => r.veg == null).map((r: any) => r.d);
  const members = undeclared.length
    ? Number((await db.select({ n: sql<number>`count(*)::int` }).from(delegationMembers).where(and(inArray(delegationMembers.delegationId, undeclared), isNull(delegationMembers.removedAt))))[0]?.n ?? 0)
    : 0;
  const sum = (k: string) => rows.reduce((t: number, r: any) => t + Number(r[k] ?? 0), 0);
  return {
    declared: { vegetarian: sum('veg'), nonVegetarian: sum('nonVeg'), jain: sum('jain'), vegan: sum('vegan') },
    undeclaredDelegations: undeclared.length, undeclaredPeople: members,
    notes: rows.map((r: any) => r.notes).filter(Boolean) as string[],
  };
}

// ─── Rooming ────────────────────────────────────────────────────────────────

function ageOn(dob: string | null, on: string | null): number | null {
  if (!dob) return null;
  const d = new Date(`${dob}T00:00:00Z`), t = new Date(`${on ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  let age = t.getUTCFullYear() - d.getUTCFullYear();
  if (t.getUTCMonth() < d.getUTCMonth() || (t.getUTCMonth() === d.getUTCMonth() && t.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

/** Fill a delegation's CONFIRMED rooms with its members. Replaces any earlier list. */
export async function generateRooming(db: DB, principal: Principal, delegationId: number) {
  const d = await managedDelegation(db, principal, delegationId);
  const [e] = await db.select({ startsOn: competitionEvents.startsOn }).from(competitionEvents).where(eq(competitionEvents.id, d.eventId)).limit(1);
  const res = await db.select({ r: ev.accommodationReservations, beds: ev.hotelRoomBlocks.bedsPerRoom, roomType: ev.hotelRoomBlocks.roomType, hotel: ev.serviceProviders.legalName, trading: ev.serviceProviders.tradingName })
    .from(ev.accommodationReservations)
    .innerJoin(ev.hotelRoomBlocks, eq(ev.hotelRoomBlocks.id, ev.accommodationReservations.blockId))
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .where(and(eq(ev.accommodationReservations.delegationId, d.id), eq(ev.accommodationReservations.status, 'confirmed')));
  if (!res.length) throw new EventOpsError('no_rooms', 'There are no confirmed rooms to fill yet.');
  const slots: RoomSlot[] = [];
  for (const x of res as any[]) {
    for (let n = 1; n <= x.r.rooms; n++) slots.push({ key: `${x.r.id}:${n}`, beds: x.beds, label: `${x.trading || x.hotel} · ${ROOM_TYPES[x.roomType as keyof typeof ROOM_TYPES] ?? x.roomType} room ${n}` });
  }
  const people = await db.select({ id: s.persons.id, name: s.persons.fullName, gender: s.persons.gender, dob: s.persons.dob, role: delegationMembers.role })
    .from(delegationMembers).innerJoin(s.persons, eq(s.persons.id, delegationMembers.personId))
    .where(and(eq(delegationMembers.delegationId, d.id), isNull(delegationMembers.removedAt)));
  const members: RoomMember[] = (people as any[]).map((p) => ({ id: p.id, name: p.name, gender: p.gender ?? null, age: ageOn(p.dob ?? null, e?.startsOn ?? null), role: p.role }));
  const plan = allocateRooms(members, slots);
  const resIds = res.map((x: any) => x.r.id);
  await db.delete(roomingAssignments).where(inArray(roomingAssignments.reservationId, resIds));
  const rows = plan.rooms.flatMap((room) => {
    const [rid, no] = room.key.split(':').map(Number);
    return room.members.map((m) => ({ reservationId: rid, roomNo: no, personId: m.id }));
  });
  if (rows.length) await db.insert(roomingAssignments).values(rows);
  return plan;
}

/** The rooming list as saved: room by room, with names. */
export async function roomingList(db: DB, delegationId: number) {
  const rows = await db.select({ reservationId: roomingAssignments.reservationId, roomNo: roomingAssignments.roomNo, name: s.persons.fullName, roomType: ev.hotelRoomBlocks.roomType, hotel: ev.serviceProviders.legalName, trading: ev.serviceProviders.tradingName })
    .from(roomingAssignments)
    .innerJoin(ev.accommodationReservations, eq(ev.accommodationReservations.id, roomingAssignments.reservationId))
    .innerJoin(ev.hotelRoomBlocks, eq(ev.hotelRoomBlocks.id, ev.accommodationReservations.blockId))
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .innerJoin(s.persons, eq(s.persons.id, roomingAssignments.personId))
    .where(eq(ev.accommodationReservations.delegationId, Number(delegationId)))
    .orderBy(asc(roomingAssignments.reservationId), asc(roomingAssignments.roomNo), asc(s.persons.fullName));
  const rooms = new Map<string, { label: string; names: string[] }>();
  for (const r of rows as any[]) {
    const key = `${r.reservationId}:${r.roomNo}`;
    if (!rooms.has(key)) rooms.set(key, { label: `${r.trading || r.hotel} · ${ROOM_TYPES[r.roomType as keyof typeof ROOM_TYPES] ?? r.roomType} room ${r.roomNo}`, names: [] });
    rooms.get(key)!.names.push(r.name);
  }
  return [...rooms.values()];
}

// ─── Vehicles and trips ─────────────────────────────────────────────────────

async function approvedTransportFor(db: DB, providerId: number, eventId: number) {
  const [a] = await db.select({ id: ev.eventProviderAssignments.id }).from(ev.eventProviderAssignments)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.eventProviderAssignments.providerId))
    .where(and(eq(ev.eventProviderAssignments.providerId, providerId), eq(ev.eventProviderAssignments.eventId, eventId), eq(ev.eventProviderAssignments.status, 'approved'), eq(ev.serviceProviders.status, 'approved'), eq(ev.serviceProviders.kind, 'transport'))).limit(1);
  return Boolean(a);
}

export async function addVehicle(db: DB, principal: Principal, providerId: number, eventCode: string, input: Record<string, unknown>) {
  const [p] = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.id, Number(providerId))).limit(1);
  if (!p || (p.applicantUserId !== principal.userId && !isDesk(principal))) throw new EventOpsError('not_yours', 'That provider record is not on your account.');
  const [e] = await db.select().from(competitionEvents).where(eq(competitionEvents.code, String(eventCode ?? '').toUpperCase())).limit(1);
  if (!e || !(await approvedTransportFor(db, p.id, e.id))) throw new EventOpsError('not_approved', 'Vehicles are added once you are approved for this event as a transport provider.');
  const label = String(input.label ?? '').trim().slice(0, 120);
  if (!label) throw new EventOpsError('bad_input', 'Name the vehicle, for example "Bus 1, JH01AB1234".');
  const seats = Number(input.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 100) throw new EventOpsError('bad_input', 'Seats must be a whole number from 1 to 100.');
  const [row] = await db.insert(eventVehicles).values({ eventId: e.id, providerId: p.id, label, seats, driverName: String(input.driverName ?? '').trim().slice(0, 120) || null, driverPhone: String(input.driverPhone ?? '').trim().slice(0, 40) || null }).returning();
  return row;
}

const slotOf = (t: { travelDate: string; travelTime: string | null; fromPlace: string; toPlace: string }) =>
  `${t.travelDate} ${t.travelTime ?? 'time to be set'} · ${t.fromPlace} → ${t.toPlace}`;

/** Pack one day's travel requests into the event's vehicles. Replaces that day's earlier plan. */
export async function planTrips(db: DB, ctx: AuditContext, eventCode: string, date: string) {
  assertCanAnywhere(ctx.principal, 'competition:write');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) throw new EventOpsError('bad_input', 'Choose the date to plan.');
  const [e] = await db.select().from(competitionEvents).where(eq(competitionEvents.code, String(eventCode ?? '').toUpperCase())).limit(1);
  if (!e) throw new EventOpsError('no_event', 'That event is not on the calendar.');
  const requests = await db.select().from(ev.eventTravelRequests)
    .where(and(eq(ev.eventTravelRequests.eventId, e.id), eq(ev.eventTravelRequests.travelDate, date), inArray(ev.eventTravelRequests.status, ['requested', 'arranged'])));
  const vehicles = await db.select({ v: eventVehicles }).from(eventVehicles)
    .innerJoin(ev.eventProviderAssignments, and(eq(ev.eventProviderAssignments.providerId, eventVehicles.providerId), eq(ev.eventProviderAssignments.eventId, eventVehicles.eventId)))
    .where(and(eq(eventVehicles.eventId, e.id), eq(ev.eventProviderAssignments.status, 'approved')));
  const plan = allocateVehicles(
    (requests as any[]).map((r) => ({ id: r.id, people: r.headcount, slot: slotOf(r) })),
    (vehicles as any[]).map((x) => ({ id: x.v.id, seats: x.v.seats, label: x.v.label })),
  );
  const ids = requests.map((r: any) => r.id);
  if (ids.length) await db.delete(tripAssignments).where(inArray(tripAssignments.travelRequestId, ids));
  const rows = plan.trips.flatMap((t) => t.loads.map((l) => ({ travelRequestId: l.requestId, vehicleId: t.vehicleId, seats: l.people })));
  if (rows.length) await db.insert(tripAssignments).values(rows);
  // A request fully seated is arranged, with the provider of its first vehicle.
  const providerOf = new Map((vehicles as any[]).map((x) => [x.v.id, x.v.providerId]));
  const unplacedIds = new Set(plan.unplaced.map((u) => u.requestId));
  for (const r of requests as any[]) {
    if (unplacedIds.has(r.id) || r.status === 'arranged') continue;
    const first = rows.find((x) => x.travelRequestId === r.id);
    if (first) await db.update(ev.eventTravelRequests).set({ status: 'arranged', providerId: providerOf.get(first.vehicleId) ?? null, decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() }).where(eq(ev.eventTravelRequests.id, r.id));
  }
  return plan;
}

/** Manifests: each vehicle's loads, for the desk or the vehicle's own provider. */
export async function tripManifests(db: DB, principal: Principal, eventId: number, providerId: number | null = null) {
  if (providerId == null) assertCanAnywhere(principal, 'competition:write');
  else {
    const [p] = await db.select({ u: ev.serviceProviders.applicantUserId }).from(ev.serviceProviders).where(eq(ev.serviceProviders.id, providerId)).limit(1);
    if (p?.u !== principal.userId && !isDesk(principal)) throw new EventOpsError('not_yours', 'Not your vehicles.');
  }
  const where = providerId == null ? eq(eventVehicles.eventId, eventId) : and(eq(eventVehicles.eventId, eventId), eq(eventVehicles.providerId, providerId));
  const rows = await db.select({ v: eventVehicles, t: tripAssignments, r: ev.eventTravelRequests, delegation: delegations.name })
    .from(eventVehicles)
    .leftJoin(tripAssignments, eq(tripAssignments.vehicleId, eventVehicles.id))
    .leftJoin(ev.eventTravelRequests, eq(ev.eventTravelRequests.id, tripAssignments.travelRequestId))
    .leftJoin(delegations, eq(delegations.id, ev.eventTravelRequests.delegationId))
    .where(where).orderBy(asc(eventVehicles.label));
  const out = new Map<number, any>();
  for (const x of rows as any[]) {
    if (!out.has(x.v.id)) out.set(x.v.id, { ...x.v, loads: [] });
    if (x.t) out.get(x.v.id).loads.push({ seats: x.t.seats, delegation: x.delegation ?? 'Desk', slot: slotOf(x.r), ref: x.r.ref });
  }
  return [...out.values()];
}

// ─── Hotel rates and statements ─────────────────────────────────────────────

export async function setBlockRate(db: DB, principal: Principal, blockId: number, rupees: unknown) {
  const [b] = await db.select({ b: ev.hotelRoomBlocks, owner: ev.serviceProviders.applicantUserId }).from(ev.hotelRoomBlocks)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId)).where(eq(ev.hotelRoomBlocks.id, Number(blockId))).limit(1);
  if (!b || (b.owner !== principal.userId && !isDesk(principal))) throw new EventOpsError('not_yours', 'Not your rooms.');
  const t = String(rupees ?? '').replace(/[₹,\s]/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) throw new EventOpsError('bad_input', 'Give the rate per room per night in rupees, for example 3000.');
  const [row] = await db.update(ev.hotelRoomBlocks).set({ rateMinor: Math.round(Number(t) * 100) }).where(eq(ev.hotelRoomBlocks.id, b.b.id)).returning();
  return row;
}

/** An itemised statement for one confirmed booking: rooms × nights × the hotel's rate. */
export async function issueStatement(db: DB, principal: Principal, reservationId: number) {
  const [x] = await db.select({ r: ev.accommodationReservations, b: ev.hotelRoomBlocks, owner: ev.serviceProviders.applicantUserId, providerId: ev.serviceProviders.id, delegation: delegations.name })
    .from(ev.accommodationReservations)
    .innerJoin(ev.hotelRoomBlocks, eq(ev.hotelRoomBlocks.id, ev.accommodationReservations.blockId))
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .leftJoin(delegations, eq(delegations.id, ev.accommodationReservations.delegationId))
    .where(eq(ev.accommodationReservations.id, Number(reservationId))).limit(1);
  if (!x || (x.owner !== principal.userId && !isDesk(principal))) throw new EventOpsError('not_yours', 'Only the hotel or the event desk issues this statement.');
  if (x.r.status !== 'confirmed') throw new EventOpsError('bad_state', 'A statement is issued for a confirmed booking.');
  if (x.b.rateMinor == null) throw new EventOpsError('no_rate', 'Set your rate per room per night for these rooms first.');
  const nights = Math.round((Date.parse(`${x.r.checkOut}T00:00:00Z`) - Date.parse(`${x.r.checkIn}T00:00:00Z`)) / 86_400_000);
  const quantity = x.r.rooms * nights;
  try {
    const [row] = await db.insert(providerStatements).values({
      ref: await nextRef(db, 'HST'), eventId: x.r.eventId, providerId: x.providerId, reservationId: x.r.id,
      description: `${x.r.rooms} ${ROOM_TYPES[x.b.roomType as keyof typeof ROOM_TYPES]?.toLowerCase() ?? ''} room${x.r.rooms === 1 ? '' : 's'} × ${nights} night${nights === 1 ? '' : 's'} (${x.r.checkIn} to ${x.r.checkOut}) for ${x.delegation ?? 'the event desk'}, booking ${x.r.ref}`,
      quantity, unitMinor: x.b.rateMinor, amountMinor: quantity * x.b.rateMinor, recordedByUserId: principal.userId ?? null,
    }).returning();
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new EventOpsError('duplicate', 'This booking already has a statement.');
    throw err;
  }
}

export async function recordStatementPayment(db: DB, ctx: AuditContext, statementId: number, reference: unknown) {
  const [st] = await db.select({ s: providerStatements, owner: ev.serviceProviders.applicantUserId }).from(providerStatements)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, providerStatements.providerId)).where(eq(providerStatements.id, Number(statementId))).limit(1);
  if (!st || (st.owner !== ctx.principal.userId && !isDesk(ctx.principal))) throw new EventOpsError('not_yours', 'Only the hotel or the event desk records this payment.');
  const ref = String(reference ?? '').trim().slice(0, 120);
  if (!ref) throw new EventOpsError('bad_input', 'Give the payment reference.');
  const [row] = await db.update(providerStatements).set({ status: 'paid', paidReference: ref, paidAt: new Date() })
    .where(and(eq(providerStatements.id, st.s.id), eq(providerStatements.status, 'issued'))).returning();
  if (!row) throw new EventOpsError('bad_state', 'That statement is not waiting for payment.');
  await writeAudit(db, ctx, { entityType: 'provider_statement', entityId: row.id, action: 'update', newValue: { status: 'paid', reference: ref } });
  return row;
}

export async function statementsForProvider(db: DB, providerIds: number[]) {
  if (!providerIds.length) return [];
  return db.select().from(providerStatements).where(inArray(providerStatements.providerId, providerIds)).orderBy(asc(providerStatements.id));
}

/** Reconciliation for the dashboard: what was issued, what was paid, what is outstanding. */
export async function statementTotals(db: DB, eventId: number) {
  const rows = await db.select({ status: providerStatements.status, n: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${providerStatements.amountMinor}), 0)::bigint` })
    .from(providerStatements).where(eq(providerStatements.eventId, eventId)).groupBy(providerStatements.status);
  const by = (k: string) => rows.find((r: any) => r.status === k);
  const issued = Number(by('issued')?.amount ?? 0), paid = Number(by('paid')?.amount ?? 0);
  return { issuedCount: Number(by('issued')?.n ?? 0) + Number(by('paid')?.n ?? 0), outstandingMinor: issued, paidMinor: paid, totalMinor: issued + paid };
}
