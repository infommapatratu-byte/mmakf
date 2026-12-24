// Event operations: the rules (migration 0117, owner's brief of 28 November 2026,
// "National event operations, vendor and logistics management system").
//
// Everything hangs on the event master record, competition_events:
//
//   · A SERVICE PROVIDER (vendor, hotel, transport, catering, medical, security,
//     venue, media) applies once on its own account and is verified by the event
//     desk. It then asks to serve a particular event; that is approved per event
//     ("event-specific approval").
//   · A HOTEL that is approved AND approved for the event publishes room blocks.
//     Delegation managers request rooms. The hold is one conditional UPDATE —
//     rooms_held + n <= rooms_total — so two requests for the last room cannot
//     both succeed, and the table's CHECK refuses an overbooked row outright.
//     A request is "requested" until the hotel or the desk confirms it: nothing
//     unverified is ever shown as confirmed availability.
//   · A DELEGATION MANAGER (delegations.manager_user_id) requests rooms and
//     transfers for their delegation; the desk arranges transport.
//   · ACCREDITATION: one credential per person per event, its zones fixed by its
//     category. A vendor, hotel, transport, media or guest credential never
//     opens a competition zone. Every gate check is recorded.
//   · INCIDENTS are logged per event, without medical detail.
//
// AUTHORITY. The event desk is `competition:write` — the closest existing
// action (src/lib/rbac.ts is not this module's to edit). Providers act only on
// their own records; delegation managers only on their own delegations.
//
// NO MONEY MOVES HERE. A hotel's rate is the hotel's own statement and is shown
// as such. No fee is invented and nothing touches the athlete fee register.

import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import * as s from './schema';
import * as ev from './event-ops.schema';
import { competitionEvents } from './competition.schema';
import { delegations, delegationMembers } from './nkl.schema';
import { writeAudit, type AuditContext } from './federation';
import { isUniqueViolation } from './pgerror';
import { assertCanAnywhere, canAnywhere, type Principal } from '@/lib/rbac';

type DB = any;
const DESK = 'competition:write' as const;

export class EventOpsError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'EventOpsError';
  }
}
export const isEventOpsError = (e: unknown): e is EventOpsError => e instanceof EventOpsError;

// ─── Vocabulary ─────────────────────────────────────────────────────────────

export interface FieldSpec {
  key: string;
  label: string;
  type: 'text' | 'number' | 'textarea' | 'select';
  required?: boolean;
  options?: readonly string[];
  help?: string;
}

export type ProviderKind = 'vendor' | 'hotel' | 'transport' | 'catering' | 'medical' | 'security' | 'venue' | 'media' | 'fitness';

/** Each kind of provider: what it is, its kinds, and ONLY the fields it is asked for. */
export const PROVIDER_KINDS: Record<ProviderKind, { label: string; summary: string; subtypes: readonly string[]; fields: readonly FieldSpec[] }> = {
  vendor: {
    label: 'Vendor or supplier',
    summary: 'Equipment, uniforms, merchandise, printing, production, audio-visual, technology, stalls, cleaning and rentals.',
    subtypes: ['Sports equipment', 'Karate uniforms and protective equipment', 'Merchandise and retail', 'Food and beverage stall', 'Printing and branding', 'Event production', 'Photography and videography', 'Audio, video and lighting', 'Technology and software', 'Exhibition stall', 'Sponsor or commercial partner', 'Cleaning and sanitation', 'Infrastructure and equipment rental'],
    fields: [
      { key: 'catalogue', label: 'Products or services you offer', type: 'textarea', required: true },
      { key: 'capacity', label: 'What you can supply for one event', type: 'textarea', help: 'Quantities, staff or stalls.' },
    ],
  },
  hotel: {
    label: 'Hotel or accommodation',
    summary: 'Hotels, resorts, guesthouses, hostels, institutional accommodation and sports dormitories.',
    subtypes: ['Hotel', 'Resort', 'Guesthouse', 'Hostel', 'Institutional accommodation', 'Sports dormitory', 'Other approved lodging'],
    fields: [
      { key: 'totalRooms', label: 'Total rooms', type: 'number', required: true },
      { key: 'bedCapacity', label: 'Total beds', type: 'number', required: true },
      { key: 'roomCategories', label: 'Room categories', type: 'text', required: true, help: 'For example: single, double, triple, dormitory.' },
      { key: 'meals', label: 'Meals', type: 'select', options: ['Breakfast included', 'All meals available', 'No meals'] },
      { key: 'distance', label: 'Distance from the competition venues', type: 'text' },
      { key: 'transport', label: 'Transport to the venues', type: 'select', options: ['We provide transport', 'We do not provide transport'] },
      { key: 'accessibility', label: 'Accessibility', type: 'textarea', help: 'Lifts, ramps, accessible rooms.' },
      { key: 'checkInOut', label: 'Check-in and check-out times', type: 'text' },
      { key: 'cancellationPolicy', label: 'Cancellation and refund policy', type: 'textarea' },
      { key: 'licences', label: 'Licences and safety certificates', type: 'textarea', required: true, help: 'Trade licence, fire safety and others, with their numbers.' },
    ],
  },
  transport: {
    label: 'Transport provider',
    summary: 'Bus operators, taxi companies, travel agencies, fleet owners and airport, railway and ambulance transfers.',
    subtypes: ['Bus operator', 'Taxi company', 'Travel agency', 'Fleet owner', 'Airport transfers', 'Railway transfers', 'Ambulance transport'],
    fields: [
      { key: 'vehicles', label: 'Vehicles', type: 'textarea', required: true, help: 'One per line: type, seats and registration number.' },
      { key: 'drivers', label: 'Licensed drivers', type: 'number' },
      { key: 'insurance', label: 'Fleet insurance', type: 'text', help: 'Insurer and policy number.' },
      { key: 'serviceArea', label: 'Area you serve', type: 'text', required: true },
    ],
  },
  catering: {
    label: 'Food and catering',
    summary: 'Hotels and restaurants, caterers, food stalls, institutional kitchens, packaged food and drinking water.',
    subtypes: ['Hotel or restaurant', 'Caterer', 'Food stall', 'Institutional kitchen', 'Packaged food supplier', 'Drinking water supplier'],
    fields: [
      { key: 'menus', label: 'Menus or meal packages', type: 'textarea', required: true },
      { key: 'vegNonVeg', label: 'Food served', type: 'select', options: ['Vegetarian only', 'Vegetarian and non-vegetarian'] },
      { key: 'dietary', label: 'Dietary and allergen options', type: 'textarea', help: 'Jain, vegan, gluten-free, nut-free and so on.' },
      { key: 'mealsPerDay', label: 'Meals you can serve in a day', type: 'number', required: true },
      { key: 'fssai', label: 'FSSAI licence number', type: 'text', required: true },
    ],
  },
  medical: {
    label: 'Medical provider',
    summary: 'Hospitals, clinics, ambulance providers, doctors, physiotherapists and emergency medical teams.',
    subtypes: ['Hospital', 'Clinic', 'Ambulance provider', 'Doctor', 'Physiotherapist', 'Emergency medical team'],
    fields: [
      { key: 'registrations', label: 'Registrations and qualifications', type: 'textarea', required: true, help: 'Council, registration number and qualification for each professional.' },
      { key: 'staff', label: 'Medical staff you can deploy', type: 'number' },
      { key: 'ambulances', label: 'Ambulances', type: 'number' },
      { key: 'emergencyContact', label: '24-hour emergency contact', type: 'text', required: true },
    ],
  },
  security: {
    label: 'Security agency',
    summary: 'Licensed private security agencies and emergency response teams.',
    subtypes: ['Security agency', 'Emergency response team'],
    fields: [
      { key: 'psara', label: 'PSARA licence number and state', type: 'text', required: true, help: 'Private Security Agencies (Regulation) Act, 2005.' },
      { key: 'guards', label: 'Licensed guards you can deploy', type: 'number', required: true },
      { key: 'supervisors', label: 'Supervisors', type: 'number' },
      { key: 'emergencyContact', label: '24-hour emergency contact', type: 'text', required: true },
    ],
  },
  venue: {
    label: 'Venue or infrastructure',
    summary: 'Arenas, stadiums, training and practice halls, tatami and equipment, storage, parking, media facilities, power and internet.',
    subtypes: ['Competition arena', 'Indoor stadium', 'Training facility', 'Practice area', 'Tatami and competition equipment', 'Storage', 'Parking', 'Media facilities', 'Temporary infrastructure', 'Power and internet'],
    fields: [
      { key: 'capacity', label: 'Capacity', type: 'number', help: 'Seated or standing people.' },
      { key: 'area', label: 'Floor area and competition areas', type: 'text' },
      { key: 'facilities', label: 'Facilities', type: 'textarea', help: 'Changing rooms, medical room, parking, power backup, internet.' },
      { key: 'safety', label: 'Fire and safety approvals', type: 'textarea', required: true, help: 'With their numbers and validity.' },
    ],
  },
  media: {
    label: 'Media',
    summary: 'Journalists, photographers, videographers, broadcasters and media organisations.',
    subtypes: ['Journalist', 'Photographer', 'Videographer', 'Broadcaster', 'Media organisation'],
    fields: [
      { key: 'outlet', label: 'Publication, channel or agency', type: 'text', required: true },
      { key: 'coverage', label: 'What you plan to cover', type: 'textarea' },
      { key: 'pressCard', label: 'Press card or accreditation number', type: 'text' },
    ],
  },
  // Owner, 30 November 2026: partners "food, hotel, everything ... media, fitness" (drizzle/0127).
  fitness: {
    label: 'Fitness and sports science',
    summary: 'Gyms, fitness equipment, physiotherapy, sports massage and sports nutrition for the athletes.',
    subtypes: ['Gym or fitness centre', 'Fitness equipment', 'Physiotherapy', 'Sports massage', 'Sports nutrition', 'Strength and conditioning'],
    fields: [
      { key: 'services', label: 'Services you offer at the event', type: 'textarea', required: true },
      { key: 'qualifications', label: 'Qualifications and registrations', type: 'textarea', help: 'Physiotherapy registration, certifications, with their numbers.' },
    ],
  },
};
export const PROVIDER_KIND_KEYS = Object.keys(PROVIDER_KINDS) as ProviderKind[];
// Own keys only: `in` also finds 'constructor', 'toString' and '__proto__' on
// every object, so /partners/apply?kind=constructor was taken for a kind, and a
// room type, travel need or zone called 'constructor' would have been stored.
const ownKey = (list: object, v: unknown): boolean => typeof v === 'string' && Object.prototype.hasOwnProperty.call(list, v);
export const isProviderKind = (v: unknown): v is ProviderKind => ownKey(PROVIDER_KINDS, v);

export const PROVIDER_STATUS_WORDS: Record<string, string> = {
  applied: 'With the event desk for verification', approved: 'Verified', rejected: 'Not approved', suspended: 'Suspended',
};

export const ACCREDITATION_CATEGORIES = {
  athlete: 'Athlete', coach: 'Coach', referee: 'Referee', judge: 'Judge', delegation_manager: 'Delegation manager',
  vendor: 'Vendor', hotel: 'Hotel representative', transport: 'Transport provider', volunteer: 'Volunteer',
  medical: 'Medical staff', security: 'Security staff', media: 'Media', guest: 'VIP or authorised guest', staff: 'Event staff',
} as const;
export type AccreditationCategory = keyof typeof ACCREDITATION_CATEGORIES;
export const isAccreditationCategory = (v: unknown): v is AccreditationCategory => ownKey(ACCREDITATION_CATEGORIES, v);

export const ZONES = {
  spectator: 'Public areas', field_of_play: 'Field of play', warm_up: 'Warm-up area', call_room: 'Call room',
  officials: 'Officials area', medical: 'Medical room', operations: 'Operations', vendor: 'Vendor area',
  media: 'Media zone', transport: 'Transport bay', hospitality: 'Accreditation and hospitality desk', vip: 'VIP area',
} as const;
export type Zone = keyof typeof ZONES;

/** The competition zones. Only competition categories, medical and security may hold them. */
export const RESTRICTED_ZONES: readonly Zone[] = ['field_of_play', 'warm_up', 'call_room', 'officials', 'medical'];

/** What each category opens. Fixed here: an issuer can narrow it, never widen it. */
export const ZONES_BY_CATEGORY: Record<AccreditationCategory, readonly Zone[]> = {
  athlete: ['spectator', 'warm_up', 'call_room', 'field_of_play'],
  coach: ['spectator', 'warm_up', 'call_room', 'field_of_play'],
  referee: ['spectator', 'officials', 'field_of_play'],
  judge: ['spectator', 'officials', 'field_of_play'],
  delegation_manager: ['spectator', 'warm_up', 'hospitality'],
  vendor: ['spectator', 'vendor'],
  hotel: ['spectator', 'hospitality'],
  transport: ['spectator', 'transport'],
  volunteer: ['spectator', 'operations'],
  medical: ['spectator', 'medical', 'warm_up', 'field_of_play'],
  security: ['spectator', 'operations', 'warm_up', 'call_room', 'field_of_play', 'vendor', 'media', 'transport', 'hospitality'],
  media: ['spectator', 'media'],
  guest: ['spectator', 'vip'],
  staff: ['spectator', 'operations', 'hospitality'],
};

/** The credential a provider's people carry. */
const CATEGORY_FOR_PROVIDER: Record<ProviderKind, AccreditationCategory> = {
  vendor: 'vendor', catering: 'vendor', hotel: 'hotel', transport: 'transport',
  medical: 'medical', security: 'security', venue: 'staff', media: 'media', fitness: 'vendor',
};

/** A delegation member's credential, by their role in the delegation. 'other' is issued individually. */
const CATEGORY_FOR_MEMBER: Record<string, AccreditationCategory | null> = {
  athlete: 'athlete', coach: 'coach', team_manager: 'delegation_manager', official: 'delegation_manager', medical: 'medical', other: null,
};

export const TRAVEL_KINDS = {
  arrival: 'Arrival', departure: 'Departure', airport_transfer: 'Airport transfer', rail_transfer: 'Railway station transfer', local_transport: 'Local transport',
} as const;
export const ROOM_TYPES = { single: 'Single', double: 'Double', triple: 'Triple', shared: 'Shared or dormitory' } as const;
export const INCIDENT_KINDS = ['medical', 'security', 'venue', 'transport', 'accommodation', 'catering', 'other'] as const;
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

/** Events providers may serve and delegations may plan for. */
const SERVABLE = ['approved', 'published', 'registration_open', 'registration_closed', 'check_in', 'live'];

// ─── Helpers ────────────────────────────────────────────────────────────────

async function nextRef(db: DB, prefix: string, year = new Date().getFullYear()): Promise<string> {
  await db.insert(s.idSequences).values({ prefix, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + 1` })
    .where(and(eq(s.idSequences.prefix, prefix), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  return `MMAKF-${prefix}-${year}-${String((rows[0]?.next ?? 1) - 1).padStart(6, '0')}`;
}

/** `count` references in ONE update, for bulk issue: thousands of credentials, one round trip for their numbers. */
async function nextRefs(db: DB, prefix: string, count: number, year = new Date().getFullYear()): Promise<string[]> {
  if (count <= 0) return [];
  await db.insert(s.idSequences).values({ prefix, year, next: 1 }).onConflictDoNothing({ target: [s.idSequences.prefix, s.idSequences.year] });
  const rows = await db.update(s.idSequences).set({ next: sql`${s.idSequences.next} + ${count}` })
    .where(and(eq(s.idSequences.prefix, prefix), eq(s.idSequences.year, year))).returning({ next: s.idSequences.next });
  const start = Number(rows[0]?.next ?? count + 1) - count;
  return Array.from({ length: count }, (_, i) => `MMAKF-${prefix}-${year}-${String(start + i).padStart(6, '0')}`);
}

function text(v: unknown, label: string, { required = false, max = 200 } = {}): string | null {
  const t = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (!t) {
    if (required) throw new EventOpsError('bad_input', `${label} is required.`);
    return null;
  }
  if (t.length > max) throw new EventOpsError('bad_input', `${label} can be up to ${max} characters.`);
  return t;
}

function whole(v: unknown, label: string, { required = false, min = 0, max = 1_000_000 } = {}): number | null {
  const raw = String(v ?? '').trim();
  if (!raw) {
    if (required) throw new EventOpsError('bad_input', `${label} is required.`);
    return null;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new EventOpsError('bad_input', `${label} must be a whole number from ${min} to ${max.toLocaleString('en-IN')}.`);
  return n;
}

function isoDate(v: unknown, label: string, required = true): string | null {
  const t = String(v ?? '').trim();
  if (!t) {
    if (required) throw new EventOpsError('bad_input', `${label} is required.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(`${t}T00:00:00Z`))) throw new EventOpsError('bad_input', `${label} must be a date.`);
  return t;
}

const isDesk = (p: Principal | null | undefined) => canAnywhere(p ?? null, DESK);

async function eventByCode(db: DB, code: unknown) {
  const c = String(code ?? '').trim().toUpperCase();
  if (!/^MMAKF-EVT-\d{4}-\d{6}$/.test(c)) throw new EventOpsError('no_event', 'Choose an event.');
  const [e] = await db.select().from(competitionEvents).where(eq(competitionEvents.code, c)).limit(1);
  if (!e) throw new EventOpsError('no_event', 'That event is not on the calendar.');
  return e;
}

async function ownProvider(db: DB, principal: Principal, providerId: number) {
  const [p] = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.id, Number(providerId))).limit(1);
  if (!p || p.applicantUserId !== principal.userId) throw new EventOpsError('not_yours', 'That provider record is not on your account.');
  return p;
}

async function delegationFor(db: DB, principal: Principal, delegationId: number, eventId: number) {
  const [d] = await db.select().from(delegations).where(eq(delegations.id, Number(delegationId))).limit(1);
  if (!d || d.eventId !== eventId) throw new EventOpsError('bad_input', 'That delegation is not entered for this event.');
  if (d.managerUserId !== principal.userId && !isDesk(principal)) throw new EventOpsError('not_yours', 'Only the delegation manager or the event desk can do this.');
  if (['withdrawn', 'rejected'].includes(d.status)) throw new EventOpsError('closed', `This delegation is ${d.status}.`);
  return d;
}

// ─── Providers ──────────────────────────────────────────────────────────────

/** Apply as a provider of one kind, on the signed-in account. One live application per account per kind. */
export async function applyAsProvider(db: DB, principal: Principal, input: Record<string, unknown>) {
  if (principal.userId == null) throw new EventOpsError('signed_out', 'Sign in to apply.');
  const kind = input.kind;
  if (!isProviderKind(kind)) throw new EventOpsError('bad_input', 'Choose what kind of provider you are.');
  const spec = PROVIDER_KINDS[kind];
  const subtype = text(input.subtype, 'Type', { required: true, max: 80 })!;
  if (!spec.subtypes.includes(subtype)) throw new EventOpsError('bad_input', 'Choose a type from the list.');
  const details: Record<string, string | number> = {};
  for (const f of spec.fields) {
    if (f.type === 'number') {
      const n = whole(input[f.key], f.label, { required: f.required, max: 1_000_000 });
      if (n !== null) details[f.key] = n;
    } else if (f.type === 'select') {
      const v = text(input[f.key], f.label, { required: f.required, max: 80 });
      if (v !== null) {
        if (!f.options!.includes(v)) throw new EventOpsError('bad_input', `Choose ${f.label.toLowerCase()} from the list.`);
        details[f.key] = v;
      }
    } else {
      const v = text(input[f.key], f.label, { required: f.required, max: f.type === 'textarea' ? 2000 : 200 });
      if (v !== null) details[f.key] = v;
    }
  }
  const documents = String(input.documents ?? '').split(/\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20);
  for (const d of documents) if (!/^https:\/\/\S{4,500}$/.test(d)) throw new EventOpsError('bad_input', 'Each document link must start with https:// — one link per line.');
  const row = {
    ref: await nextRef(db, 'SP'),
    kind, subtype,
    legalName: text(input.legalName, 'Legal name', { required: true, max: 160 })!,
    tradingName: text(input.tradingName, 'Trading name', { max: 160 }),
    representativeName: text(input.representativeName, 'Authorised representative', { required: true, max: 120 })!,
    contactEmail: text(input.contactEmail, 'Email', { max: 254 }),
    contactPhone: text(input.contactPhone, 'Phone', { required: true, max: 40 })!,
    address: text(input.address, 'Address', { max: 300 }),
    city: text(input.city, 'City', { required: true, max: 120 })!,
    state: text(input.state, 'State', { max: 80 }),
    registrationNo: text(input.registrationNo, 'Business registration', { max: 80 }),
    gstin: text(input.gstin, 'GSTIN', { max: 20 }),
    details,
    documents: documents.map((url) => ({ url })),
    documentsExpireOn: isoDate(input.documentsExpireOn, 'Documents valid until', false),
    applicantUserId: principal.userId,
  };
  if (row.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.contactEmail)) throw new EventOpsError('bad_input', 'That email address does not look right.');
  try {
    const [p] = await db.insert(ev.serviceProviders).values(row).returning();
    await writeAudit(db, { principal, reason: null, authority: 'self' }, { entityType: 'service_provider', entityId: p.id, action: 'create', newValue: { ref: p.ref, kind } });
    return p;
  } catch (err) {
    if (isUniqueViolation(err)) throw new EventOpsError('duplicate', `Your account already has a ${spec.label.toLowerCase()} application. It is on your provider page.`);
    throw err;
  }
}

/** The account's provider records, with their events, room blocks and the reservations against them. */
export async function myProviders(db: DB, userId: number) {
  const providers = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.applicantUserId, userId)).orderBy(desc(ev.serviceProviders.id));
  const ids = providers.map((p: any) => p.id);
  if (!ids.length) return [];
  const assignments = await db.select({ a: ev.eventProviderAssignments, title: competitionEvents.title, code: competitionEvents.code, startsOn: competitionEvents.startsOn, endsOn: competitionEvents.endsOn, city: competitionEvents.city })
    .from(ev.eventProviderAssignments).innerJoin(competitionEvents, eq(competitionEvents.id, ev.eventProviderAssignments.eventId))
    .where(inArray(ev.eventProviderAssignments.providerId, ids)).orderBy(desc(ev.eventProviderAssignments.id));
  const blocks = await db.select().from(ev.hotelRoomBlocks).where(inArray(ev.hotelRoomBlocks.providerId, ids)).orderBy(asc(ev.hotelRoomBlocks.id));
  const blockIds = blocks.map((b: any) => b.id);
  const reservations = blockIds.length
    ? await db.select({ r: ev.accommodationReservations, delegation: delegations.name }).from(ev.accommodationReservations)
      .leftJoin(delegations, eq(delegations.id, ev.accommodationReservations.delegationId))
      .where(inArray(ev.accommodationReservations.blockId, blockIds)).orderBy(desc(ev.accommodationReservations.id))
    : [];
  return providers.map((p: any) => ({
    ...p,
    statusWords: PROVIDER_STATUS_WORDS[p.status] ?? p.status,
    assignments: assignments.filter((x: any) => x.a.providerId === p.id).map((x: any) => ({ ...x.a, eventTitle: x.title, eventCode: x.code, startsOn: x.startsOn, endsOn: x.endsOn, eventCity: x.city })),
    blocks: blocks.filter((b: any) => b.providerId === p.id).map((b: any) => ({
      ...b,
      reservations: reservations.filter((x: any) => x.r.blockId === b.id).map((x: any) => ({ ...x.r, delegation: x.delegation })),
    })),
  }));
}

export async function upcomingEvents(db: DB, today = new Date().toISOString().slice(0, 10)) {
  return db.select({ id: competitionEvents.id, code: competitionEvents.code, title: competitionEvents.title, startsOn: competitionEvents.startsOn, endsOn: competitionEvents.endsOn, city: competitionEvents.city, venue: competitionEvents.venue, status: competitionEvents.status })
    .from(competitionEvents)
    .where(and(inArray(competitionEvents.status, SERVABLE as any), or(isNull(competitionEvents.endsOn), gte(competitionEvents.endsOn, today))))
    .orderBy(asc(competitionEvents.startsOn)).limit(50);
}

/** The desk's list of providers. */
export async function providerDesk(db: DB, principal: Principal, opts: { kind?: string; status?: string } = {}) {
  assertCanAnywhere(principal, DESK);
  const where = [];
  if (opts.kind && isProviderKind(opts.kind)) where.push(eq(ev.serviceProviders.kind, opts.kind));
  if (opts.status) where.push(eq(ev.serviceProviders.status, opts.status));
  return db.select().from(ev.serviceProviders).where(where.length ? and(...where) : undefined)
    .orderBy(sql`case when ${ev.serviceProviders.status} = 'applied' then 0 else 1 end`, desc(ev.serviceProviders.id)).limit(200);
}

export async function decideProvider(db: DB, ctx: AuditContext, providerId: number, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', note: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const [p] = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.id, Number(providerId))).limit(1);
  if (!p) throw new EventOpsError('not_found', 'No such provider.');
  const allowed: Record<string, string[]> = { approve: ['applied'], reject: ['applied'], suspend: ['approved'], reinstate: ['suspended'] };
  if (!allowed[decision]?.includes(p.status)) throw new EventOpsError('bad_state', `This provider is ${p.status}.`);
  const reason = text(note, 'A note', { required: decision !== 'approve', max: 1000 });
  const status = { approve: 'approved', reject: 'rejected', suspend: 'suspended', reinstate: 'approved' }[decision];
  const [row] = await db.update(ev.serviceProviders).set({ status, decisionNote: reason, decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date(), updatedAt: new Date() })
    .where(eq(ev.serviceProviders.id, p.id)).returning();
  await writeAudit(db, { ...ctx, reason }, { entityType: 'service_provider', entityId: p.id, action: 'update', oldValue: { status: p.status }, newValue: { status } });
  return row;
}

/** A verified provider asks to serve one event. */
export async function requestToServe(db: DB, principal: Principal, providerId: number, eventCode: unknown, scope: unknown) {
  const p = await ownProvider(db, principal, providerId);
  if (p.status !== 'approved') throw new EventOpsError('not_verified', 'Your provider record must be verified before you can serve an event.');
  const e = await eventByCode(db, eventCode);
  if (!SERVABLE.includes(e.status)) throw new EventOpsError('closed', 'That event is not taking providers.');
  const what = text(scope, 'What you will provide', { required: true, max: 1000 })!;
  try {
    const [a] = await db.insert(ev.eventProviderAssignments).values({ eventId: e.id, providerId: p.id, scope: what }).returning();
    return a;
  } catch (err) {
    if (isUniqueViolation(err)) throw new EventOpsError('duplicate', 'You have already asked to serve this event.');
    throw err;
  }
}

export async function decideAssignment(db: DB, ctx: AuditContext, assignmentId: number, decision: 'approve' | 'decline', note: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const [a] = await db.select().from(ev.eventProviderAssignments).where(eq(ev.eventProviderAssignments.id, Number(assignmentId))).limit(1);
  if (!a) throw new EventOpsError('not_found', 'No such request.');
  if (a.status !== 'requested') throw new EventOpsError('bad_state', `This request is ${a.status}.`);
  const [p] = await db.select({ status: ev.serviceProviders.status }).from(ev.serviceProviders).where(eq(ev.serviceProviders.id, a.providerId)).limit(1);
  if (decision === 'approve' && p?.status !== 'approved') throw new EventOpsError('not_verified', 'Only a verified provider can be approved for an event.');
  const status = decision === 'approve' ? 'approved' : 'declined';
  const reason = text(note, 'A note', { required: decision === 'decline', max: 1000 });
  const [row] = await db.update(ev.eventProviderAssignments).set({ status, decisionNote: reason, decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() })
    .where(eq(ev.eventProviderAssignments.id, a.id)).returning();
  await writeAudit(db, { ...ctx, reason }, { entityType: 'event_provider_assignment', entityId: a.id, action: 'update', oldValue: { status: a.status }, newValue: { status } });
  return row;
}

async function approvedFor(db: DB, providerId: number, eventId: number): Promise<boolean> {
  const [a] = await db.select({ id: ev.eventProviderAssignments.id }).from(ev.eventProviderAssignments)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.eventProviderAssignments.providerId))
    .where(and(eq(ev.eventProviderAssignments.providerId, providerId), eq(ev.eventProviderAssignments.eventId, eventId), eq(ev.eventProviderAssignments.status, 'approved'), eq(ev.serviceProviders.status, 'approved'))).limit(1);
  return Boolean(a);
}

// ─── Accommodation ──────────────────────────────────────────────────────────

/** A verified hotel, approved for the event, publishes a block of rooms. */
export async function addRoomBlock(db: DB, principal: Principal, providerId: number, eventCode: unknown, input: Record<string, unknown>) {
  const p = await ownProvider(db, principal, providerId);
  if (p.kind !== 'hotel') throw new EventOpsError('bad_input', 'Only a hotel or accommodation provider publishes rooms.');
  const e = await eventByCode(db, eventCode);
  if (!(await approvedFor(db, p.id, e.id))) throw new EventOpsError('not_approved', 'Your rooms can be published once the event desk has approved you for this event.');
  const roomType = String(input.roomType ?? '');
  if (!ownKey(ROOM_TYPES, roomType)) throw new EventOpsError('bad_input', 'Choose a room type.');
  const [b] = await db.insert(ev.hotelRoomBlocks).values({
    eventId: e.id, providerId: p.id, roomType,
    bedsPerRoom: whole(input.bedsPerRoom, 'Beds per room', { required: true, min: 1, max: 12 })!,
    roomsTotal: whole(input.roomsTotal, 'Rooms', { required: true, min: 1, max: 5000 })!,
    rateText: text(input.rateText, 'Rate', { max: 200 }),
    meals: text(input.meals, 'Meals', { max: 200 }),
    policies: text(input.policies, 'Policies', { max: 1000 }),
  }).returning();
  return b;
}

/** Rooms a delegation can ask for: open blocks of verified hotels approved for the event, with rooms left. */
export async function availableBlocks(db: DB, eventId: number) {
  const rows = await db.select({ b: ev.hotelRoomBlocks, name: ev.serviceProviders.legalName, trading: ev.serviceProviders.tradingName, city: ev.serviceProviders.city, details: ev.serviceProviders.details })
    .from(ev.hotelRoomBlocks)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .innerJoin(ev.eventProviderAssignments, and(eq(ev.eventProviderAssignments.providerId, ev.hotelRoomBlocks.providerId), eq(ev.eventProviderAssignments.eventId, ev.hotelRoomBlocks.eventId)))
    .where(and(eq(ev.hotelRoomBlocks.eventId, eventId), eq(ev.hotelRoomBlocks.status, 'open'), eq(ev.serviceProviders.status, 'approved'), eq(ev.eventProviderAssignments.status, 'approved'), sql`${ev.hotelRoomBlocks.roomsHeld} < ${ev.hotelRoomBlocks.roomsTotal}`))
    .orderBy(asc(ev.serviceProviders.legalName), asc(ev.hotelRoomBlocks.id));
  return rows.map((r: any) => ({ ...r.b, hotel: r.trading || r.name, city: r.city, distance: (r.details as any)?.distance ?? null, roomsLeft: r.b.roomsTotal - r.b.roomsHeld }));
}

/**
 * Ask for rooms. The hold is ONE conditional update, so the last rooms cannot
 * be given twice; the reservation stays "requested" until the hotel or the
 * desk confirms it.
 */
export async function reserveRooms(db: DB, principal: Principal, input: Record<string, unknown>) {
  if (principal.userId == null) throw new EventOpsError('signed_out', 'Sign in first.');
  const blockId = whole(input.blockId, 'Rooms', { required: true, min: 1, max: 2_000_000_000 })!;
  const [b] = await db.select().from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, blockId)).limit(1);
  if (!b || b.status !== 'open' || !(await approvedFor(db, b.providerId, b.eventId))) throw new EventOpsError('not_available', 'Those rooms are not available.');
  const [e] = await db.select().from(competitionEvents).where(eq(competitionEvents.id, b.eventId)).limit(1);
  const delegationId = input.delegationId ? whole(input.delegationId, 'Delegation', { min: 1, max: 2_000_000_000 }) : null;
  if (delegationId) await delegationFor(db, principal, delegationId, b.eventId);
  else if (!isDesk(principal)) throw new EventOpsError('not_yours', 'Rooms are requested for a delegation, by its manager.');
  const rooms = whole(input.rooms, 'Rooms', { required: true, min: 1, max: 500 })!;
  const guests = whole(input.guests, 'Guests', { required: true, min: 1, max: 5000 })!;
  if (guests > rooms * b.bedsPerRoom) throw new EventOpsError('bad_input', `${rooms} ${b.roomType} room${rooms === 1 ? '' : 's'} sleep at most ${rooms * b.bedsPerRoom}.`);
  const checkIn = isoDate(input.checkIn, 'Check-in')!;
  const checkOut = isoDate(input.checkOut, 'Check-out')!;
  if (checkOut <= checkIn) throw new EventOpsError('bad_input', 'Check-out must be after check-in.');
  if (e?.startsOn) {
    const lo = new Date(Date.parse(`${e.startsOn}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    const hi = new Date(Date.parse(`${e.endsOn ?? e.startsOn}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    if (checkIn < lo || checkOut > hi) throw new EventOpsError('bad_input', 'Those dates are too far from the event.');
  }
  const held = await db.update(ev.hotelRoomBlocks).set({ roomsHeld: sql`${ev.hotelRoomBlocks.roomsHeld} + ${rooms}` })
    .where(and(eq(ev.hotelRoomBlocks.id, b.id), eq(ev.hotelRoomBlocks.status, 'open'), sql`${ev.hotelRoomBlocks.roomsHeld} + ${rooms} <= ${ev.hotelRoomBlocks.roomsTotal}`))
    .returning({ id: ev.hotelRoomBlocks.id });
  if (!held.length) {
    const [now] = await db.select({ t: ev.hotelRoomBlocks.roomsTotal, h: ev.hotelRoomBlocks.roomsHeld }).from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, b.id));
    throw new EventOpsError('full', `Only ${Math.max(0, (now?.t ?? 0) - (now?.h ?? 0))} room${(now?.t ?? 0) - (now?.h ?? 0) === 1 ? ' is' : 's are'} left in this block.`);
  }
  const [r] = await db.insert(ev.accommodationReservations).values({
    ref: await nextRef(db, 'ACC'), blockId: b.id, eventId: b.eventId, delegationId, requestedByUserId: principal.userId,
    rooms, guests, checkIn, checkOut, note: text(input.note, 'Note', { max: 1000 }),
  }).returning();
  return r;
}

async function releaseRooms(db: DB, blockId: number, rooms: number) {
  await db.update(ev.hotelRoomBlocks).set({ roomsHeld: sql`greatest(${ev.hotelRoomBlocks.roomsHeld} - ${rooms}, 0)` }).where(eq(ev.hotelRoomBlocks.id, blockId));
}

/** The hotel (or the desk) confirms or declines; the requester, their manager or the desk cancels. */
export async function decideReservation(db: DB, ctx: AuditContext, reservationId: number, decision: 'confirm' | 'decline' | 'cancel') {
  const principal = ctx.principal;
  const [r] = await db.select().from(ev.accommodationReservations).where(eq(ev.accommodationReservations.id, Number(reservationId))).limit(1);
  if (!r) throw new EventOpsError('not_found', 'No such reservation.');
  const [b] = await db.select().from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.id, r.blockId)).limit(1);
  const [p] = await db.select().from(ev.serviceProviders).where(eq(ev.serviceProviders.id, b.providerId)).limit(1);
  const isHotel = p?.applicantUserId === principal.userId;
  let isManager = r.requestedByUserId === principal.userId;
  if (!isManager && r.delegationId) {
    const [d] = await db.select({ m: delegations.managerUserId }).from(delegations).where(eq(delegations.id, r.delegationId)).limit(1);
    isManager = d?.m === principal.userId;
  }
  if (decision === 'cancel') {
    if (!isManager && !isDesk(principal)) throw new EventOpsError('not_yours', 'Only the delegation manager or the event desk can cancel.');
    if (!['requested', 'confirmed'].includes(r.status)) throw new EventOpsError('bad_state', `This reservation is ${r.status}.`);
  } else {
    if (!isHotel && !isDesk(principal)) throw new EventOpsError('not_yours', 'Only the hotel or the event desk can decide.');
    if (r.status !== 'requested') throw new EventOpsError('bad_state', `This reservation is ${r.status}.`);
  }
  const status = { confirm: 'confirmed', decline: 'declined', cancel: 'cancelled' }[decision];
  const [row] = await db.update(ev.accommodationReservations).set({ status, decidedByUserId: principal.userId ?? null, decidedAt: new Date() })
    .where(and(eq(ev.accommodationReservations.id, r.id), eq(ev.accommodationReservations.status, r.status))).returning();
  if (!row) throw new EventOpsError('bad_state', 'This reservation changed meanwhile. Reload and try again.');
  if (decision !== 'confirm') await releaseRooms(db, r.blockId, r.rooms);
  await writeAudit(db, ctx, { entityType: 'accommodation_reservation', entityId: r.id, action: 'update', oldValue: { status: r.status }, newValue: { status } });
  return row;
}

// ─── Delegations: travel and the manager's page ────────────────────────────

export async function myDelegations(db: DB, userId: number) {
  const ds = await db.select({ d: delegations, title: competitionEvents.title, code: competitionEvents.code, startsOn: competitionEvents.startsOn, endsOn: competitionEvents.endsOn, city: competitionEvents.city, venue: competitionEvents.venue, eventStatus: competitionEvents.status })
    .from(delegations).innerJoin(competitionEvents, eq(competitionEvents.id, delegations.eventId))
    .where(eq(delegations.managerUserId, userId)).orderBy(desc(delegations.id)).limit(20);
  const ids = ds.map((x: any) => x.d.id);
  if (!ids.length) return [];
  const members = await db.select({ delegationId: delegationMembers.delegationId, n: sql<number>`count(*)::int` }).from(delegationMembers)
    .where(and(inArray(delegationMembers.delegationId, ids), isNull(delegationMembers.removedAt))).groupBy(delegationMembers.delegationId);
  const reservations = await db.select({ r: ev.accommodationReservations, hotel: ev.serviceProviders.legalName, trading: ev.serviceProviders.tradingName, roomType: ev.hotelRoomBlocks.roomType })
    .from(ev.accommodationReservations)
    .innerJoin(ev.hotelRoomBlocks, eq(ev.hotelRoomBlocks.id, ev.accommodationReservations.blockId))
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .where(inArray(ev.accommodationReservations.delegationId, ids)).orderBy(desc(ev.accommodationReservations.id));
  const travel = await db.select().from(ev.eventTravelRequests).where(inArray(ev.eventTravelRequests.delegationId, ids)).orderBy(asc(ev.eventTravelRequests.travelDate));
  const accreditations = await db.select({ id: ev.eventAccreditations.id, ref: ev.eventAccreditations.ref, token: ev.eventAccreditations.token, holderName: ev.eventAccreditations.holderName, category: ev.eventAccreditations.category, status: ev.eventAccreditations.status, delegationId: ev.eventAccreditations.delegationId })
    .from(ev.eventAccreditations).where(inArray(ev.eventAccreditations.delegationId, ids)).orderBy(asc(ev.eventAccreditations.holderName));
  const out = [];
  for (const x of ds as any[]) {
    out.push({
      ...x.d, eventTitle: x.title, eventCode: x.code, startsOn: x.startsOn, endsOn: x.endsOn, eventCity: x.city, venue: x.venue, eventStatus: x.eventStatus,
      members: Number(members.find((m: any) => m.delegationId === x.d.id)?.n ?? 0),
      blocks: await availableBlocks(db, x.d.eventId),
      reservations: reservations.filter((r: any) => r.r.delegationId === x.d.id).map((r: any) => ({ ...r.r, hotel: r.trading || r.hotel, roomType: r.roomType })),
      travel: travel.filter((t: any) => t.delegationId === x.d.id),
      accreditations: accreditations.filter((a: any) => a.delegationId === x.d.id),
    });
  }
  return out;
}

export async function requestTravel(db: DB, principal: Principal, input: Record<string, unknown>) {
  if (principal.userId == null) throw new EventOpsError('signed_out', 'Sign in first.');
  const e = await eventByCode(db, input.eventCode);
  const delegationId = whole(input.delegationId, 'Delegation', { required: !isDesk(principal), min: 1, max: 2_000_000_000 });
  if (delegationId) await delegationFor(db, principal, delegationId, e.id);
  const kind = String(input.kind ?? '');
  if (!ownKey(TRAVEL_KINDS, kind)) throw new EventOpsError('bad_input', 'Choose what is needed.');
  const [r] = await db.insert(ev.eventTravelRequests).values({
    ref: await nextRef(db, 'TRV'), eventId: e.id, delegationId, requestedByUserId: principal.userId, kind,
    travelDate: isoDate(input.travelDate, 'Date')!,
    travelTime: text(input.travelTime, 'Time', { max: 20 }),
    fromPlace: text(input.fromPlace, 'From', { required: true, max: 160 })!,
    toPlace: text(input.toPlace, 'To', { required: true, max: 160 })!,
    headcount: whole(input.headcount, 'People', { required: true, min: 1, max: 5000 })!,
    note: text(input.note, 'Note', { max: 1000 }),
  }).returning();
  return r;
}

/** The desk arranges a request with a verified transport provider approved for the event, or a requester cancels it. */
export async function decideTravel(db: DB, ctx: AuditContext, requestId: number, decision: 'arrange' | 'cancel', input: { providerId?: unknown; note?: unknown } = {}) {
  const [t] = await db.select().from(ev.eventTravelRequests).where(eq(ev.eventTravelRequests.id, Number(requestId))).limit(1);
  if (!t) throw new EventOpsError('not_found', 'No such request.');
  if (t.status !== 'requested') throw new EventOpsError('bad_state', `This request is ${t.status}.`);
  let providerId: number | null = null;
  if (decision === 'arrange') {
    assertCanAnywhere(ctx.principal, DESK);
    providerId = whole(input.providerId, 'Transport provider', { required: true, min: 1, max: 2_000_000_000 });
    const [p] = await db.select({ kind: ev.serviceProviders.kind }).from(ev.serviceProviders).where(eq(ev.serviceProviders.id, providerId!)).limit(1);
    if (p?.kind !== 'transport' || !(await approvedFor(db, providerId!, t.eventId))) throw new EventOpsError('not_approved', 'Choose a verified transport provider approved for this event.');
  } else if (t.requestedByUserId !== ctx.principal.userId && !isDesk(ctx.principal)) {
    throw new EventOpsError('not_yours', 'Only the requester or the event desk can cancel.');
  }
  const status = decision === 'arrange' ? 'arranged' : 'cancelled';
  const [row] = await db.update(ev.eventTravelRequests).set({ status, providerId, arrangedNote: text(input.note, 'Note', { max: 1000 }), decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date() })
    .where(eq(ev.eventTravelRequests.id, t.id)).returning();
  return row;
}

// ─── Incidents ──────────────────────────────────────────────────────────────

export async function reportIncident(db: DB, ctx: AuditContext, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, DESK);
  const e = await eventByCode(db, input.eventCode);
  const kind = String(input.kind ?? '');
  const severity = String(input.severity ?? '');
  if (!(INCIDENT_KINDS as readonly string[]).includes(kind)) throw new EventOpsError('bad_input', 'Choose the kind of incident.');
  if (!(SEVERITIES as readonly string[]).includes(severity)) throw new EventOpsError('bad_input', 'Choose how serious it is.');
  const [row] = await db.insert(ev.eventIncidents).values({
    ref: await nextRef(db, 'INC'), eventId: e.id, kind, severity,
    summary: text(input.summary, 'What happened', { required: true, max: 1000 })!,
    location: text(input.location, 'Where', { max: 160 }), reportedByUserId: ctx.principal.userId ?? null,
  }).returning();
  await writeAudit(db, ctx, { entityType: 'event_incident', entityId: row.id, action: 'create', newValue: { ref: row.ref, kind, severity } });
  return row;
}

export async function closeIncident(db: DB, ctx: AuditContext, incidentId: number, note: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const [row] = await db.update(ev.eventIncidents).set({ status: 'closed', closedNote: text(note, 'How it was closed', { required: true, max: 1000 }), closedByUserId: ctx.principal.userId ?? null, closedAt: new Date() })
    .where(and(eq(ev.eventIncidents.id, Number(incidentId)), eq(ev.eventIncidents.status, 'open'))).returning();
  if (!row) throw new EventOpsError('bad_state', 'That incident is not open.');
  return row;
}

// ─── Accreditation ──────────────────────────────────────────────────────────

function eventWindow(e: { startsOn: string | null; endsOn: string | null }): { from: Date; to: Date } | null {
  if (!e.startsOn) return null;
  // From two days before the first day (arrivals, set-up) to the end of the day after the last (departures), India time.
  const from = new Date(Date.parse(`${e.startsOn}T00:00:00+05:30`) - 2 * 86_400_000);
  const to = new Date(Date.parse(`${e.endsOn ?? e.startsOn}T23:59:59+05:30`) + 86_400_000);
  return { from, to };
}

/** Issue one credential. Its zones come from its category; `zones` may only narrow them. */
export async function issueAccreditation(db: DB, ctx: AuditContext, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, DESK);
  const e = await eventByCode(db, input.eventCode);
  const category = input.category;
  if (!isAccreditationCategory(category)) throw new EventOpsError('bad_input', 'Choose a category.');
  let zones: Zone[] = [...ZONES_BY_CATEGORY[category]];
  if (Array.isArray(input.zones) && input.zones.length) {
    const wanted = input.zones.map(String);
    if (wanted.some((z) => !zones.includes(z as Zone))) throw new EventOpsError('bad_zone', `A ${ACCREDITATION_CATEGORIES[category].toLowerCase()} credential cannot open that zone.`);
    zones = zones.filter((z) => wanted.includes(z));
  }
  let providerId: number | null = null;
  if (input.providerId) {
    providerId = whole(input.providerId, 'Provider', { min: 1, max: 2_000_000_000 });
    const [p] = await db.select({ kind: ev.serviceProviders.kind }).from(ev.serviceProviders).where(eq(ev.serviceProviders.id, providerId!)).limit(1);
    if (!p || !(await approvedFor(db, providerId!, e.id))) throw new EventOpsError('not_approved', 'That provider is not approved for this event.');
    if (CATEGORY_FOR_PROVIDER[p.kind as ProviderKind] !== category) throw new EventOpsError('bad_zone', `A ${PROVIDER_KINDS[p.kind as ProviderKind].label.toLowerCase()} carries a ${ACCREDITATION_CATEGORIES[CATEGORY_FOR_PROVIDER[p.kind as ProviderKind]].toLowerCase()} credential.`);
  }
  const win = eventWindow(e);
  const from = input.validFrom ? new Date(String(input.validFrom)) : win?.from;
  const to = input.validTo ? new Date(String(input.validTo)) : win?.to;
  if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new EventOpsError('bad_input', 'Give the dates the credential is valid.');
  try {
    const [row] = await db.insert(ev.eventAccreditations).values({
      ref: await nextRef(db, 'ACR'), token: randomBytes(16).toString('hex'), eventId: e.id, category,
      holderName: text(input.holderName, 'Name', { required: true, max: 120 })!,
      personId: input.personId ? whole(input.personId, 'Person', { min: 1, max: 2_000_000_000 }) : null,
      providerId,
      delegationId: input.delegationId ? whole(input.delegationId, 'Delegation', { min: 1, max: 2_000_000_000 }) : null,
      zones, validFrom: from, validTo: to, issuedByUserId: ctx.principal.userId ?? null,
    }).returning();
    await writeAudit(db, ctx, { entityType: 'event_accreditation', entityId: row.id, action: 'create', newValue: { ref: row.ref, category, zones } });
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new EventOpsError('duplicate', 'That person already holds an active credential for this event.');
    throw err;
  }
}

/** Credentials for every member of every approved delegation who has none yet. Safe to run again. */
export async function accreditDelegations(db: DB, ctx: AuditContext, eventCode: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const e = await eventByCode(db, eventCode);
  const win = eventWindow(e);
  if (!win) throw new EventOpsError('no_dates', 'The event needs its dates before credentials are issued.');
  const members = await db.select({ personId: delegationMembers.personId, role: delegationMembers.role, delegationId: delegationMembers.delegationId, name: s.persons.fullName })
    .from(delegationMembers)
    .innerJoin(delegations, eq(delegations.id, delegationMembers.delegationId))
    .innerJoin(s.persons, eq(s.persons.id, delegationMembers.personId))
    .where(and(eq(delegations.eventId, e.id), eq(delegations.status, 'approved'), isNull(delegationMembers.removedAt)));
  const existing = new Set((await db.select({ p: ev.eventAccreditations.personId }).from(ev.eventAccreditations)
    .where(and(eq(ev.eventAccreditations.eventId, e.id), eq(ev.eventAccreditations.status, 'active')))).map((r: any) => r.p));
  let issued = 0, skipped = 0;
  const seen = new Set<number>();
  const wanted: Array<{ m: any; category: AccreditationCategory }> = [];
  for (const m of members as any[]) {
    const category = CATEGORY_FOR_MEMBER[m.role] ?? null;
    if (!category || existing.has(m.personId) || seen.has(m.personId)) { skipped++; continue; }
    seen.add(m.personId);
    wanted.push({ m, category });
  }
  const refs = await nextRefs(db, 'ACR', wanted.length);
  const batch = wanted.map(({ m, category }, i) => ({
    ref: refs[i], token: randomBytes(16).toString('hex'), eventId: e.id, category, holderName: m.name,
    personId: m.personId, delegationId: m.delegationId, zones: [...ZONES_BY_CATEGORY[category]], validFrom: win.from, validTo: win.to,
    issuedByUserId: ctx.principal.userId ?? null,
  }));
  for (let i = 0; i < batch.length; i += 200) {
    const done = await db.insert(ev.eventAccreditations).values(batch.slice(i, i + 200)).onConflictDoNothing().returning({ id: ev.eventAccreditations.id });
    issued += done.length;
  }
  if (issued) await writeAudit(db, ctx, { entityType: 'event_accreditation', entityId: e.id, action: 'create', newValue: { event: e.code, issued } });
  return { issued, skipped };
}

export async function revokeAccreditation(db: DB, ctx: AuditContext, accreditationId: number, reason: unknown) {
  assertCanAnywhere(ctx.principal, DESK);
  const why = text(reason, 'The reason', { required: true, max: 500 })!;
  const [row] = await db.update(ev.eventAccreditations).set({ status: 'revoked', revokedReason: why, revokedAt: new Date() })
    .where(and(eq(ev.eventAccreditations.id, Number(accreditationId)), eq(ev.eventAccreditations.status, 'active'))).returning();
  if (!row) throw new EventOpsError('bad_state', 'That credential is not active.');
  await writeAudit(db, { ...ctx, reason: why }, { entityType: 'event_accreditation', entityId: row.id, action: 'update', oldValue: { status: 'active' }, newValue: { status: 'revoked' } });
  return row;
}

function standing(a: { status: string; validFrom: Date | string; validTo: Date | string }, now = new Date()): 'valid' | 'revoked' | 'expired' | 'not_yet' {
  if (a.status !== 'active') return 'revoked';
  if (now < new Date(a.validFrom)) return 'not_yet';
  if (now > new Date(a.validTo)) return 'expired';
  return 'valid';
}

/** What a credential's page shows. The token is the only key; nothing private beyond the name. */
export async function accreditationByToken(db: DB, token: string, principal: Principal | null = null) {
  if (!/^[a-f0-9]{32}$/.test(String(token ?? ''))) return null;
  const [r] = await db.select({ a: ev.eventAccreditations, title: competitionEvents.title, code: competitionEvents.code, startsOn: competitionEvents.startsOn, endsOn: competitionEvents.endsOn, venue: competitionEvents.venue, city: competitionEvents.city })
    .from(ev.eventAccreditations).innerJoin(competitionEvents, eq(competitionEvents.id, ev.eventAccreditations.eventId))
    .where(eq(ev.eventAccreditations.token, token)).limit(1);
  if (!r) return null;
  const staff = isDesk(principal);
  const checkins = staff
    ? await db.select().from(ev.accreditationCheckins).where(eq(ev.accreditationCheckins.accreditationId, r.a.id)).orderBy(desc(ev.accreditationCheckins.at)).limit(20)
    : [];
  return {
    ref: r.a.ref, token: r.a.token, holderName: r.a.holderName, category: r.a.category,
    categoryLabel: ACCREDITATION_CATEGORIES[r.a.category as AccreditationCategory] ?? r.a.category,
    zones: (r.a.zones as Zone[]).map((z) => ({ key: z, label: ZONES[z] ?? z })),
    validFrom: r.a.validFrom, validTo: r.a.validTo, standing: standing(r.a), revokedReason: staff ? r.a.revokedReason : null,
    event: { title: r.title, code: r.code, startsOn: r.startsOn, endsOn: r.endsOn, venue: r.venue, city: r.city },
    staff, checkins,
  };
}

/** A gate check. Admitted only when the credential is active, in date and opens the zone. Every check is kept. */
export async function checkIn(db: DB, ctx: AuditContext, token: string, zone: unknown, gate: unknown = null) {
  assertCanAnywhere(ctx.principal, DESK);
  const [a] = await db.select().from(ev.eventAccreditations).where(eq(ev.eventAccreditations.token, String(token ?? ''))).limit(1);
  if (!a) throw new EventOpsError('not_found', 'No such credential.');
  const z = String(zone ?? '');
  if (!ownKey(ZONES, z)) throw new EventOpsError('bad_input', 'Choose the zone being entered.');
  const st = standing(a);
  let result: 'admitted' | 'refused' = 'admitted';
  let reason: string | null = null;
  if (st === 'revoked') { result = 'refused'; reason = 'The credential is revoked.'; }
  else if (st === 'expired') { result = 'refused'; reason = 'The credential has expired.'; }
  else if (st === 'not_yet') { result = 'refused'; reason = 'The credential is not valid yet.'; }
  else if (!(a.zones as string[]).includes(z)) { result = 'refused'; reason = `This credential does not open the ${ZONES[z as Zone].toLowerCase()}.`; }
  const [row] = await db.insert(ev.accreditationCheckins).values({ accreditationId: a.id, zone: z, gate: text(gate, 'Gate', { max: 60 }), result, reason, byUserId: ctx.principal.userId ?? null }).returning();
  return { ...row, holderName: a.holderName, category: a.category };
}

// ─── The event desk ─────────────────────────────────────────────────────────

/** Events for the desk's list: upcoming and the last few months. */
export async function eventsForDesk(db: DB, principal: Principal) {
  assertCanAnywhere(principal, DESK);
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
  return db.select({ code: competitionEvents.code, title: competitionEvents.title, startsOn: competitionEvents.startsOn, endsOn: competitionEvents.endsOn, city: competitionEvents.city, status: competitionEvents.status })
    .from(competitionEvents)
    .where(and(ne(competitionEvents.status, 'draft'), or(isNull(competitionEvents.startsOn), gte(competitionEvents.startsOn, since))))
    .orderBy(asc(competitionEvents.startsOn)).limit(100);
}

/** One event, everything about it on one page. Counted here, never estimated, except the meals — which says so. */
export async function eventOpsDashboard(db: DB, principal: Principal, eventCode: unknown) {
  assertCanAnywhere(principal, DESK);
  const e = await eventByCode(db, eventCode);
  const count = async (q: any) => Number((await q)[0]?.n ?? 0);
  const n = sql<number>`count(*)::int`;

  const delegationRows = await db.select({ status: delegations.status, n }).from(delegations).where(eq(delegations.eventId, e.id)).groupBy(delegations.status);
  const memberRows = await db.select({ role: delegationMembers.role, n }).from(delegationMembers)
    .innerJoin(delegations, eq(delegations.id, delegationMembers.delegationId))
    .where(and(eq(delegations.eventId, e.id), isNull(delegationMembers.removedAt), inArray(delegations.status, ['submitted', 'approved']))).groupBy(delegationMembers.role);
  const providers = await db.select({ kind: ev.serviceProviders.kind, status: ev.eventProviderAssignments.status, n }).from(ev.eventProviderAssignments)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.eventProviderAssignments.providerId))
    .where(eq(ev.eventProviderAssignments.eventId, e.id)).groupBy(ev.serviceProviders.kind, ev.eventProviderAssignments.status);
  const [rooms] = await db.select({ total: sql<number>`coalesce(sum(${ev.hotelRoomBlocks.roomsTotal}), 0)::int`, held: sql<number>`coalesce(sum(${ev.hotelRoomBlocks.roomsHeld}), 0)::int`, beds: sql<number>`coalesce(sum(${ev.hotelRoomBlocks.roomsTotal} * ${ev.hotelRoomBlocks.bedsPerRoom}), 0)::int` })
    .from(ev.hotelRoomBlocks).where(eq(ev.hotelRoomBlocks.eventId, e.id));
  const reservations = await db.select({ status: ev.accommodationReservations.status, n, rooms: sql<number>`coalesce(sum(${ev.accommodationReservations.rooms}), 0)::int`, guests: sql<number>`coalesce(sum(${ev.accommodationReservations.guests}), 0)::int` })
    .from(ev.accommodationReservations).where(eq(ev.accommodationReservations.eventId, e.id)).groupBy(ev.accommodationReservations.status);
  const travel = await db.select({ status: ev.eventTravelRequests.status, n, people: sql<number>`coalesce(sum(${ev.eventTravelRequests.headcount}), 0)::int` })
    .from(ev.eventTravelRequests).where(eq(ev.eventTravelRequests.eventId, e.id)).groupBy(ev.eventTravelRequests.status);
  const accreditations = await db.select({ category: ev.eventAccreditations.category, n }).from(ev.eventAccreditations)
    .where(and(eq(ev.eventAccreditations.eventId, e.id), eq(ev.eventAccreditations.status, 'active'))).groupBy(ev.eventAccreditations.category);
  const admitted = await count(db.select({ n: sql<number>`count(distinct ${ev.accreditationCheckins.accreditationId})::int` }).from(ev.accreditationCheckins)
    .innerJoin(ev.eventAccreditations, eq(ev.eventAccreditations.id, ev.accreditationCheckins.accreditationId))
    .where(and(eq(ev.eventAccreditations.eventId, e.id), eq(ev.accreditationCheckins.result, 'admitted'))));
  const incidentsOpen = await count(db.select({ n }).from(ev.eventIncidents).where(and(eq(ev.eventIncidents.eventId, e.id), eq(ev.eventIncidents.status, 'open'))));
  const providersToVerify = await count(db.select({ n }).from(ev.serviceProviders).where(eq(ev.serviceProviders.status, 'applied')));

  const sumBy = (rows: any[], key: string, value: string) => rows.filter((r) => r[key] === value).reduce((t, r) => t + Number(r.n), 0);
  const people = memberRows.reduce((t: number, r: any) => t + Number(r.n), 0);
  const providerPeople = accreditations.filter((a: any) => !['athlete', 'coach', 'delegation_manager'].includes(a.category)).reduce((t: number, a: any) => t + Number(a.n), 0);
  const days = e.startsOn ? Math.max(1, Math.round((Date.parse(`${e.endsOn ?? e.startsOn}T00:00:00Z`) - Date.parse(`${e.startsOn}T00:00:00Z`)) / 86_400_000) + 1) : null;

  return {
    event: e,
    delegations: Object.fromEntries(delegationRows.map((r: any) => [r.status, Number(r.n)])),
    members: Object.fromEntries(memberRows.map((r: any) => [r.role, Number(r.n)])),
    people,
    providers: PROVIDER_KIND_KEYS.map((k) => ({ kind: k, label: PROVIDER_KINDS[k].label, approved: providers.filter((p: any) => p.kind === k && p.status === 'approved').reduce((t: number, p: any) => t + Number(p.n), 0), requested: providers.filter((p: any) => p.kind === k && p.status === 'requested').reduce((t: number, p: any) => t + Number(p.n), 0) })),
    rooms: { total: Number(rooms?.total ?? 0), held: Number(rooms?.held ?? 0), beds: Number(rooms?.beds ?? 0) },
    reservations: Object.fromEntries(reservations.map((r: any) => [r.status, { n: Number(r.n), rooms: Number(r.rooms), guests: Number(r.guests) }])),
    travel: Object.fromEntries(travel.map((r: any) => [r.status, { n: Number(r.n), people: Number(r.people) }])),
    accreditations: Object.fromEntries(accreditations.map((r: any) => [r.category, Number(r.n)])),
    accreditedAdmitted: admitted,
    incidentsOpen,
    meals: days && (people + providerPeople) > 0
      ? { estimate: (people + providerPeople) * days * 3, people: people + providerPeople, days, note: 'Everyone entered or accredited × days × three meals. Meal choices are not collected, so this is an estimate.' }
      : null,
    outstanding: {
      providersToVerify,
      assignments: providers.filter((p: any) => p.status === 'requested').reduce((t: number, p: any) => t + Number(p.n), 0),
      reservations: sumBy(reservations as any[], 'status', 'requested'),
      travel: sumBy(travel as any[], 'status', 'requested'),
      delegations: Number(delegationRows.find((r: any) => r.status === 'submitted')?.n ?? 0),
    },
  };
}

/** The desk's queues for one event. */
export async function eventDeskQueues(db: DB, principal: Principal, eventCode: unknown) {
  assertCanAnywhere(principal, DESK);
  const e = await eventByCode(db, eventCode);
  const assignments = await db.select({ a: ev.eventProviderAssignments, p: ev.serviceProviders }).from(ev.eventProviderAssignments)
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.eventProviderAssignments.providerId))
    .where(eq(ev.eventProviderAssignments.eventId, e.id)).orderBy(sql`case when ${ev.eventProviderAssignments.status} = 'requested' then 0 else 1 end`, desc(ev.eventProviderAssignments.id)).limit(200);
  const reservations = await db.select({ r: ev.accommodationReservations, hotel: ev.serviceProviders.legalName, delegation: delegations.name }).from(ev.accommodationReservations)
    .innerJoin(ev.hotelRoomBlocks, eq(ev.hotelRoomBlocks.id, ev.accommodationReservations.blockId))
    .innerJoin(ev.serviceProviders, eq(ev.serviceProviders.id, ev.hotelRoomBlocks.providerId))
    .leftJoin(delegations, eq(delegations.id, ev.accommodationReservations.delegationId))
    .where(eq(ev.accommodationReservations.eventId, e.id)).orderBy(desc(ev.accommodationReservations.id)).limit(200);
  const travel = await db.select({ t: ev.eventTravelRequests, delegation: delegations.name }).from(ev.eventTravelRequests)
    .leftJoin(delegations, eq(delegations.id, ev.eventTravelRequests.delegationId))
    .where(eq(ev.eventTravelRequests.eventId, e.id)).orderBy(asc(ev.eventTravelRequests.travelDate)).limit(200);
  const transport = await db.select({ id: ev.serviceProviders.id, name: ev.serviceProviders.legalName }).from(ev.serviceProviders)
    .innerJoin(ev.eventProviderAssignments, eq(ev.eventProviderAssignments.providerId, ev.serviceProviders.id))
    .where(and(eq(ev.serviceProviders.kind, 'transport'), eq(ev.serviceProviders.status, 'approved'), eq(ev.eventProviderAssignments.eventId, e.id), eq(ev.eventProviderAssignments.status, 'approved')));
  const accreditations = await db.select().from(ev.eventAccreditations).where(eq(ev.eventAccreditations.eventId, e.id)).orderBy(desc(ev.eventAccreditations.id)).limit(100);
  const incidents = await db.select().from(ev.eventIncidents).where(eq(ev.eventIncidents.eventId, e.id)).orderBy(desc(ev.eventIncidents.id)).limit(100);
  return {
    assignments: assignments.map((x: any) => ({ ...x.a, provider: x.p })),
    reservations: reservations.map((x: any) => ({ ...x.r, hotel: x.hotel, delegation: x.delegation })),
    travel: travel.map((x: any) => ({ ...x.t, delegation: x.delegation })),
    transport, accreditations, incidents,
  };
}
