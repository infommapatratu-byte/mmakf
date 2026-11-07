// Who an announcement reaches — read from the register at the moment it is
// asked, never from a stored list.
//
// A SEGMENT IS A QUESTION, NOT A LIST. "All coaches in Jharkhand" is answered
// from coach_profiles and the person's placement each time it is asked, so a
// coach who moves district, an athlete who joins a club or a member whose
// membership lapses is in or out of every future send automatically.
//
// SCOPE IS THE SENDER'S, AND IT IS APPLIED IN SQL. visibleScopes(principal,
// 'notification:send') bounds every segment: a state official's "all athletes"
// is the athletes of their own state, a club administrator's is their own
// club's. A national segment needs a national binding. No filter a sender
// chooses can widen it.
//
// A FAMILY IS ONE NUMBER. Records are grouped by WhatsApp number, so a parent
// whose number is on three children's records receives one message, not three.
//
// EVERY EXCLUSION HAS A REASON: no usable mobile number, no WhatsApp opt-in, or
// opted out. The sender sees the counts before anything is sent.

import { and, eq, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as ops from '@/db/operations.schema';
import { whatsappContacts } from '@/db/whatsapp.schema';
import { visibleScopes, type Principal } from '@/lib/rbac';
import { toWaId } from '@/lib/whatsapp';

type DB = any;

export const SEGMENT_KINDS = [
  'members_active', 'everyone_placed', 'athletes', 'instructors', 'coaches', 'officials', 'examiners',
  'office_bearers', 'dan_holders', 'kyu_holders', 'event_entrants', 'fees_due', 'membership_expiring', 'selected',
] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

export const SEGMENT_LABEL: Record<SegmentKind, { label: string; hint: string }> = {
  members_active: { label: 'All members with an active membership', hint: 'Membership in force today.' },
  everyone_placed: { label: 'Everyone on the register', hint: 'Every active person placed at a state, district or club.' },
  athletes: { label: 'Athletes', hint: 'Active athlete memberships.' },
  instructors: { label: 'Instructors', hint: 'Active instructor licences.' },
  coaches: { label: 'Coaches', hint: 'Approved and active coach profiles.' },
  officials: { label: 'Referees, judges and officials', hint: 'Active officiating licences.' },
  examiners: { label: 'Examiners', hint: 'Active examiner licences.' },
  office_bearers: { label: 'Federation office bearers and team', hint: 'Active appointments in the federation team.' },
  dan_holders: { label: 'Black belts (Dan grades)', hint: 'Active Dan grade on record.' },
  kyu_holders: { label: 'Kyu grades (coloured belts)', hint: 'Active Kyu grade on record.' },
  event_entrants: { label: 'Entrants of one event', hint: 'Choose the event. Withdrawn and ineligible entries are left out.' },
  fees_due: { label: 'Members with a payment waiting', hint: 'An order awaiting payment.' },
  membership_expiring: { label: 'Memberships ending soon', hint: 'Active memberships ending within the days you choose.' },
  selected: { label: 'Selected members', hint: 'Member IDs, one per line or separated by commas.' },
};

export interface Segment {
  kind: SegmentKind;
  stateUnitId?: number | null;
  districtUnitId?: number | null;
  dojoId?: number | null;
  eventId?: number | null;
  withinDays?: number | null;
  memberIds?: string[];
}

export class SegmentError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'SegmentError'; }
}

/** Validate and normalise a segment from a form or a stored campaign. */
export function parseSegment(input: any): Segment {
  const kind = String(input?.kind ?? '') as SegmentKind;
  if (!(SEGMENT_KINDS as readonly string[]).includes(kind)) throw new SegmentError('bad_segment', 'Choose who the message is for.');
  const int = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
  const seg: Segment = { kind, stateUnitId: int(input.stateUnitId), districtUnitId: int(input.districtUnitId), dojoId: int(input.dojoId) };
  if (kind === 'event_entrants') {
    seg.eventId = int(input.eventId);
    if (!seg.eventId) throw new SegmentError('event_required', 'Choose the event whose entrants should receive this.');
  }
  if (kind === 'membership_expiring') {
    const d = int(input.withinDays) ?? 30;
    seg.withinDays = Math.min(d, 365);
  }
  if (kind === 'selected') {
    const raw: string = Array.isArray(input.memberIds) ? input.memberIds.join(',') : String(input.memberIds ?? '');
    const ids: string[] = [...new Set<string>(raw.split(/[\s,;]+/).map((x: string) => x.trim().toUpperCase()).filter(Boolean))].slice(0, 2000);
    if (!ids.length) throw new SegmentError('members_required', 'List at least one member ID.');
    seg.memberIds = ids;
  }
  return seg;
}

/** A segment with no state, district or club chosen reaches the whole of the sender's scope. */
export function isNationwide(seg: Segment, principal: Principal | null): boolean {
  return !seg.stateUnitId && !seg.districtUnitId && !seg.dojoId && seg.kind !== 'selected' && seg.kind !== 'event_entrants'
    && visibleScopes(principal, 'notification:send').kind === 'all';
}

function iso(d: Date) { return d.toISOString().slice(0, 10); }

/** The person ids the segment's question answers, before scope and geography. */
async function basePersons(db: DB, seg: Segment, today: Date): Promise<number[] | null> {
  const t = iso(today);
  const ids = (rows: any[]) => [...new Set(rows.map((r) => Number(r.id)))];
  const activeMembership = sql`${s.memberships.status} = 'active' and ${s.memberships.validFrom} <= ${t} and (${s.memberships.validTo} is null or ${s.memberships.validTo} >= ${t})`;
  switch (seg.kind) {
    case 'everyone_placed':
      return null; // every placed person; narrowed by placement below
    case 'members_active':
      return ids(await db.select({ id: s.memberships.personId }).from(s.memberships).where(activeMembership));
    case 'athletes':
      return ids(await db.select({ id: s.memberships.personId }).from(s.memberships).where(and(activeMembership, eq(s.memberships.category, 'athlete'))));
    case 'instructors':
      return ids(await db.select({ id: s.instructorQuals.personId }).from(s.instructorQuals).where(eq(s.instructorQuals.status, 'active')));
    case 'coaches':
      return ids(await db.select({ id: ops.coachProfiles.personId }).from(ops.coachProfiles).where(inArray(ops.coachProfiles.status, ['approved', 'active'])));
    case 'officials':
      return ids(await db.select({ id: s.officialQuals.personId }).from(s.officialQuals).where(eq(s.officialQuals.status, 'active')));
    case 'examiners':
      return ids(await db.select({ id: s.examinerQuals.personId }).from(s.examinerQuals).where(eq(s.examinerQuals.status, 'active')));
    case 'office_bearers': {
      const rows = await db.execute(sql`select person_id as id from team_appointments where status = 'active'`);
      return ids(Array.isArray(rows) ? rows : rows?.rows ?? []);
    }
    case 'dan_holders':
    case 'kyu_holders':
      return ids(await db.select({ id: s.rankRecords.personId }).from(s.rankRecords)
        .where(and(eq(s.rankRecords.status, 'active'), eq(s.rankRecords.kind, seg.kind === 'dan_holders' ? 'dan' : 'kyu'))));
    case 'event_entrants':
      return ids(await db.select({ id: s.eventEntries.personId }).from(s.eventEntries)
        .where(and(eq(s.eventEntries.eventId, seg.eventId!), sql`${s.eventEntries.status} not in ('draft', 'withdrawn', 'disqualified', 'ineligible')`)));
    case 'fees_due':
      return ids(await db.select({ id: s.orders.personId }).from(s.orders)
        .where(and(eq(s.orders.status, 'awaiting_payment'), sql`${s.orders.personId} is not null`)));
    case 'membership_expiring': {
      const until = iso(new Date(today.getTime() + (seg.withinDays ?? 30) * 86_400_000));
      return ids(await db.select({ id: s.memberships.personId }).from(s.memberships)
        .where(and(activeMembership, sql`${s.memberships.validTo} is not null and ${s.memberships.validTo} <= ${until}`)));
    }
    case 'selected':
      return ids(await db.select({ id: s.persons.id }).from(s.persons)
        .where(inArray(sql`upper(${s.persons.federationId})`, seg.memberIds ?? [])));
  }
}

export interface Recipient {
  waId: string;
  personIds: number[];
  names: string[];
}

export interface Audience {
  /** People the segment matched within the sender's scope. */
  people: number;
  /** Distinct WhatsApp numbers among them. */
  numbers: number;
  eligible: Recipient[];
  excluded: { no_number: number; no_opt_in: number; opted_out: number };
}

/**
 * Answer the segment for this sender, today. Reads only.
 *
 * `requireOptIn` is true for anything MMAKF starts (every campaign); it is the
 * WhatsApp rule, not a preference.
 */
export async function resolveAudience(
  db: DB, principal: Principal | null, seg: Segment,
  opts: { today?: Date; requireOptIn?: boolean } = {},
): Promise<Audience> {
  const empty: Audience = { people: 0, numbers: 0, eligible: [], excluded: { no_number: 0, no_opt_in: 0, opted_out: 0 } };
  const scope = visibleScopes(principal, 'notification:send');
  if (scope.kind === 'none') return empty;

  const base = await basePersons(db, seg, opts.today ?? new Date());
  if (base && base.length === 0) return empty;

  const conds: any[] = [sql`${s.persons.status} in ('active', 'pending')`];
  if (base) conds.push(inArray(s.persons.id, base));
  else conds.push(sql`(${s.persons.dojoId} is not null or ${s.persons.districtUnitId} is not null or ${s.persons.stateUnitId} is not null)`);
  if (seg.stateUnitId) conds.push(eq(s.persons.stateUnitId, seg.stateUnitId));
  if (seg.districtUnitId) conds.push(eq(s.persons.districtUnitId, seg.districtUnitId));
  if (seg.dojoId) conds.push(eq(s.persons.dojoId, seg.dojoId));
  if (scope.kind === 'scoped') {
    const parts: any[] = [];
    if (scope.states.length) parts.push(inArray(s.persons.stateUnitId, scope.states));
    if (scope.districts.length) parts.push(inArray(s.persons.districtUnitId, scope.districts));
    if (scope.dojos.length) parts.push(inArray(s.persons.dojoId, scope.dojos));
    if (!parts.length) return empty;
    conds.push(sql`(${sql.join(parts, sql` or `)})`);
  }

  const people = await db.select({ id: s.persons.id, fullName: s.persons.fullName, phone: s.persons.phone })
    .from(s.persons).where(and(...conds)).limit(50_000);
  if (!people.length) return empty;

  // Numbers: the person row's mobile, and any active phone/WhatsApp contact filed for them.
  const byPerson = new Map<number, Set<string>>();
  const add = (pid: number, phone: unknown) => {
    const wa = toWaId(String(phone ?? ''));
    if (!wa) return;
    if (!byPerson.has(pid)) byPerson.set(pid, new Set());
    byPerson.get(pid)!.add(wa);
  };
  for (const p of people) add(p.id, p.phone);
  const ids = people.map((p: any) => p.id);
  for (let i = 0; i < ids.length; i += 5000) {
    const chunk = ids.slice(i, i + 5000);
    const rows = await db.execute(sql`select person_id as "personId", normalized from person_contacts
      where status = 'active' and kind in ('phone', 'whatsapp') and person_id in (${sql.join(chunk.map((x: number) => sql`${x}`), sql`, `)})`);
    for (const r of (Array.isArray(rows) ? rows : rows?.rows ?? []) as any[]) add(Number(r.personId), r.normalized);
  }

  const names = new Map<number, string>(people.map((p: any) => [p.id, String(p.fullName)]));
  const groups = new Map<string, Recipient>();
  let noNumber = 0;
  for (const p of people) {
    const nums = byPerson.get(p.id);
    if (!nums || !nums.size) { noNumber++; continue; }
    for (const wa of nums) {
      const g = groups.get(wa) ?? { waId: wa, personIds: [], names: [] };
      if (!g.personIds.includes(p.id)) { g.personIds.push(p.id); g.names.push(names.get(p.id)!); }
      groups.set(wa, g);
    }
  }

  // Consent, per number.
  const numbers = [...groups.keys()];
  const consent = new Map<string, { optedIn: boolean; optedOut: boolean }>();
  for (let i = 0; i < numbers.length; i += 5000) {
    const rows = await db.select().from(whatsappContacts).where(inArray(whatsappContacts.waId, numbers.slice(i, i + 5000)));
    for (const r of rows) consent.set(r.waId, { optedIn: !!r.optedInAt && !r.optedOutAt, optedOut: !!r.optedOutAt });
  }
  const audience: Audience = { people: people.length, numbers: numbers.length, eligible: [], excluded: { no_number: noNumber, no_opt_in: 0, opted_out: 0 } };
  for (const g of groups.values()) {
    const c = consent.get(g.waId);
    if (c?.optedOut) { audience.excluded.opted_out++; continue; }
    if ((opts.requireOptIn ?? true) && !c?.optedIn) { audience.excluded.no_opt_in++; continue; }
    audience.eligible.push(g);
  }
  audience.eligible.sort((a, b) => a.waId.localeCompare(b.waId));
  return audience;
}

/** Human description of a segment for the confirmation step. */
export async function describeSegment(db: DB, seg: Segment): Promise<string> {
  const parts = [SEGMENT_LABEL[seg.kind].label];
  const one = async (table: any, col: any, id: number) => (await db.select({ n: col }).from(table).where(eq(table.id, id)).limit(1))[0]?.n;
  if (seg.stateUnitId) parts.push(`in ${(await one(s.stateUnits, s.stateUnits.name, seg.stateUnitId)) ?? `state #${seg.stateUnitId}`}`);
  if (seg.districtUnitId) parts.push(`in ${(await one(s.districtUnits, s.districtUnits.name, seg.districtUnitId)) ?? `district #${seg.districtUnitId}`}`);
  if (seg.dojoId) parts.push(`at ${(await one(s.dojos, s.dojos.name, seg.dojoId)) ?? `club #${seg.dojoId}`}`);
  if (seg.eventId) parts.push(`— ${(await one(s.competitionEvents, s.competitionEvents.title, seg.eventId)) ?? `event #${seg.eventId}`}`);
  if (seg.kind === 'membership_expiring') parts.push(`(within ${seg.withinDays ?? 30} days)`);
  if (seg.kind === 'selected') parts.push(`(${seg.memberIds?.length ?? 0} IDs)`);
  return parts.join(' ');
}

