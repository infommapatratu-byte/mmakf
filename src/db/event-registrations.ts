// Open registration for every kind of event: seminars, camps, training
// sessions, Dan training, gradings, technical and coaching courses, referee and
// judge courses — and, at a competition, everyone who is not an athlete:
// coaches, referees, judges, technical officials, team managers and medical
// officers. www.mmakf.in/events/<code>; the office's desk is
// /admin/event-registrations.
//
// Owner, 25 November 2026: "we will also accept applications from under-12
// categories ... I can't see technicals, coaches, judges and referees, like
// Sportdata, delegation, qualification ... no share button, and many are also
// non-members ... a smooth registration for each type of event ... it should
// not charge any fee for being a member of any federation."
//
// THE RULES
// - Anyone may register. A member gives their MMAKF ID and is linked to their
//   record when the date of birth agrees; a non-member registers with their own
//   details. Nobody is made to buy a membership to take part — an event's own
//   fee, if the office set one, is the only charge. A non-member is invited to
//   join, never required to.
// - Athletes still enter competitions through the entry register
//   (src/db/competition.ts), which checks eligibility against their record;
//   this module never creates a competition entry.
// - Children are welcome, under 12 included. Anyone under 18 on the event's
//   first day needs a parent's or guardian's name, number and consent.
// - Registration is open only while the event itself is open for registration
//   (sanctioned and published, src/db/competition.ts) and the office has not
//   closed it here. Places, ages, roles and the fee are the office's settings.
// - The office confirms, waitlists or cancels; the person is told by email.

import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import * as s from './schema';
import { PUBLIC_EVENT_STATUSES } from './competition.schema';
import { allocateFederationId, writeAudit, type AuditContext } from './federation';
import { can, canAnywhere, type Principal } from '@/lib/rbac';
import { sendEmailNow } from '@/lib/notifications';
import { isActive } from './activations';

type DB = any;

export const EVENT_KIND_LABEL: Record<string, string> = {
  national_championship: 'National championship',
  open_national: 'Open national championship',
  state_championship: 'State championship',
  district_championship: 'District championship',
  selection_trial: 'Selection trial',
  seminar: 'Seminar',
  camp: 'Camp',
  grading: 'Grading',
  technical_course: 'Technical and coaching course',
  referee_course: 'Referee and judge course',
  training_session: 'Training session',
  dan_training: 'Dan training',
  other: 'Event',
};

export const COMPETITION_KINDS = ['national_championship', 'open_national', 'state_championship', 'district_championship', 'selection_trial'];

export const ROLES = {
  participant: 'Participant',
  coach: 'Coach',
  referee: 'Referee',
  judge: 'Judge',
  technical_official: 'Technical official',
  team_manager: 'Team manager or delegation official',
  medical: 'Medical officer',
} as const;
export type Role = keyof typeof ROLES;
const OFFICIAL_ROLES: Role[] = ['referee', 'judge', 'technical_official', 'medical'];

export const STATUS_LABEL: Record<string, string> = {
  submitted: 'Received',
  confirmed: 'Confirmed',
  waitlisted: 'On the waiting list',
  cancelled: 'Cancelled',
};

// The register's own list of statuses the public may see, so this page and the sitemap agree.
const PUBLIC_STATUSES: readonly string[] = PUBLIC_EVENT_STATUSES;

export class RegistrationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RegistrationError';
    this.code = code;
  }
}

/** Who may register for an event of this kind, until the office says otherwise. */
export function defaultRoles(kind: string): Role[] {
  if (COMPETITION_KINDS.includes(kind)) return ['coach', 'referee', 'judge', 'technical_official', 'team_manager', 'medical'];
  if (kind === 'referee_course') return ['referee', 'judge'];
  if (kind === 'technical_course') return ['coach', 'participant'];
  return ['participant', 'coach'];
}

/** Whole years of age on a day. */
export function ageOn(dob: string, day: string): number {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** The age band a person is in on the event's first day — for the lists, not a competition category. */
export function ageBand(age: number): string {
  if (age < 8) return 'Under 8';
  if (age < 10) return 'Under 10';
  if (age < 12) return 'Under 12';
  if (age < 14) return 'Under 14';
  if (age < 16) return 'Cadet (14–15)';
  if (age < 18) return 'Junior (16–17)';
  if (age < 21) return 'Under 21 (18–20)';
  return 'Senior';
}

export interface RegistrationSettings {
  open: boolean;
  roles: Role[];
  capacity: number | null;
  feeCode: string | null;
  minAge: number | null;
  maxAge: number | null;
  membersOnly: boolean;
  note: string | null;
  saved: boolean;
}

const clean = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const todayIst = (now: Date) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export async function settingsFor(db: DB, event: { id: number; kind: string }): Promise<RegistrationSettings> {
  const [row] = await db.select().from(s.eventRegistrationSettings).where(eq(s.eventRegistrationSettings.eventId, event.id)).limit(1);
  if (!row) return { open: true, roles: defaultRoles(event.kind), capacity: null, feeCode: null, minAge: null, maxAge: null, membersOnly: false, note: null, saved: false };
  const roles = (Array.isArray(row.roles) ? row.roles : []).filter((r: string) => r in ROLES) as Role[];
  return {
    open: !!row.open, roles: roles.length ? roles : defaultRoles(event.kind), capacity: row.capacity ?? null, feeCode: row.feeCode ?? null,
    minAge: row.minAge ?? null, maxAge: row.maxAge ?? null, membersOnly: !!row.membersOnly, note: row.note ?? null, saved: true,
  };
}

/** Whether registration is open now, and if not, why — in words for the page. */
export function openState(event: any, settings: RegistrationSettings, now: Date = new Date()): { open: boolean; why: string | null } {
  if (event.status !== 'registration_open') {
    return { open: false, why: event.status === 'published' ? 'Registration has not opened yet.' : 'Registration is closed.' };
  }
  if (!settings.open) return { open: false, why: 'Registration is closed.' };
  if (event.registrationOpensAt && now < new Date(event.registrationOpensAt)) return { open: false, why: 'Registration has not opened yet.' };
  if (event.registrationClosesAt && now > new Date(event.registrationClosesAt)) return { open: false, why: 'Registration is closed.' };
  return { open: true, why: null };
}

/** An event the public may see, by its code, with its registration settings. Null when it is not public. */
export async function publicEventByCode(db: DB, code: string, now: Date = new Date()) {
  const c = clean(code, 40).toUpperCase();
  if (!/^MMAKF-EVT-\d{4}-\d{6}$/.test(c)) return null;
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.code, c)).limit(1);
  if (!event || !PUBLIC_STATUSES.includes(event.status)) return null;
  const settings = await settingsFor(db, event);
  const state = openState(event, settings, now);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.eventRegistrations)
    .where(and(eq(s.eventRegistrations.eventId, event.id), inArray(s.eventRegistrations.status, ['submitted', 'confirmed'])));
  const placesLeft = settings.capacity != null ? Math.max(0, settings.capacity - Number(n)) : null;
  return { event, settings, ...state, placesLeft, isCompetition: COMPETITION_KINDS.includes(event.kind), kindLabel: EVENT_KIND_LABEL[event.kind] ?? 'Event' };
}

/** Every public event whose registration is open now, for the calendar's buttons. */
export async function openRegistrationCodes(db: DB, now: Date = new Date()): Promise<Set<string>> {
  const events = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.status, 'registration_open'));
  const out = new Set<string>();
  for (const e of events as any[]) {
    if (openState(e, await settingsFor(db, e), now).open) out.add(e.code);
  }
  return out;
}

// ─── Registering ────────────────────────────────────────────────────────────

export interface RegistrationInput {
  role?: unknown; fullName?: unknown; dob?: unknown; gender?: unknown; phone?: unknown; email?: unknown;
  academy?: unknown; city?: unknown; state?: unknown; country?: unknown; grade?: unknown; qualification?: unknown;
  memberRef?: unknown; guardianName?: unknown; guardianPhone?: unknown; guardianConsent?: unknown; notes?: unknown;
  declaration?: unknown; website?: unknown;
}

const yes = (v: unknown) => v === true || v === 'yes' || v === 'on' || v === 'true';

export async function register(
  db: DB, code: string, input: RegistrationInput,
  opts: { ip?: string | null; userId?: number | null; now?: Date } = {},
): Promise<{ id: number; ref: string; status: string; member: boolean; memberRefUnmatched: boolean; event: any; minor: boolean }> {
  const now = opts.now ?? new Date();
  if (clean(input.website)) throw new RegistrationError('rejected', 'The registration could not be accepted. Write to admin@mmakf.in instead.');
  const page = await publicEventByCode(db, code, now);
  if (!page) throw new RegistrationError('unknown_event', 'That event is not open to the public.');
  if (!page.open) throw new RegistrationError('closed', page.why ?? 'Registration is closed.');
  const { event, settings } = page;

  const role = String(input.role ?? '') as Role;
  if (!settings.roles.includes(role)) throw new RegistrationError('role', `Choose how you are taking part: ${settings.roles.map((r) => ROLES[r]).join(', ')}.`);
  const fullName = clean(input.fullName, 120);
  if (fullName.length < 2) throw new RegistrationError('name', 'Enter your full name.');
  const phone = digits(input.phone);
  if (phone.length < 10 || phone.length > 15) throw new RegistrationError('phone', 'Enter a mobile number with at least 10 digits.');
  const email = clean(input.email, 200).toLowerCase() || null;
  if (email && !EMAIL.test(email)) throw new RegistrationError('email', 'That email address is not valid.');
  const gender = clean(input.gender, 10).toLowerCase() || null;
  if (gender && !['male', 'female', 'other'].includes(gender)) throw new RegistrationError('gender', 'Gender is male, female or other.');

  const dob = clean(input.dob, 10) || null;
  const today = todayIst(now);
  if (dob && (!ISO.test(dob) || Number.isNaN(Date.parse(dob)) || dob > today || dob < '1920-01-01')) throw new RegistrationError('dob', 'That date of birth is not a real date.');
  if (role === 'participant' && !dob) throw new RegistrationError('dob', 'Enter the participant’s date of birth: it decides the age group, and whether a parent’s consent is needed.');
  const onDay = String(event.startsOn ?? today);
  const age = dob ? ageOn(dob, onDay) : null;
  if (role === 'participant' && age != null) {
    if (settings.minAge != null && age < settings.minAge) throw new RegistrationError('too_young', `This event is for ages ${settings.minAge}${settings.maxAge != null ? ` to ${settings.maxAge}` : ' and over'}.`);
    if (settings.maxAge != null && age > settings.maxAge) throw new RegistrationError('too_old', `This event is for ages ${settings.minAge != null ? `${settings.minAge} to ` : 'up to '}${settings.maxAge}.`);
  }
  const minor = age != null && age < 18;
  const guardianName = clean(input.guardianName, 120) || null;
  const guardianPhone = digits(input.guardianPhone) || null;
  if (minor) {
    if (!guardianName || !guardianPhone || guardianPhone.length < 10) throw new RegistrationError('guardian', 'For anyone under 18, give a parent’s or guardian’s name and mobile number.');
    if (!yes(input.guardianConsent)) throw new RegistrationError('guardian_consent', 'A parent or guardian must agree to this registration.');
  }
  if (OFFICIAL_ROLES.includes(role) && !clean(input.qualification)) {
    throw new RegistrationError('qualification', 'Give your qualification or licence (for example the course you passed, its level and year), or write "none yet".');
  }
  if (!yes(input.declaration)) throw new RegistrationError('declaration', 'Confirm that the details are true.');

  // A member: linked to their record when the ID and the date of birth agree.
  const memberRefTyped = clean(input.memberRef, 40).toUpperCase() || null;
  let personId: number | null = null;
  if (memberRefTyped) {
    const [p] = await db.select({ id: s.persons.id, dob: s.persons.dob }).from(s.persons).where(eq(s.persons.federationId, memberRefTyped)).limit(1);
    if (p && (!p.dob || !dob || String(p.dob) === dob)) personId = p.id;
  }
  if (settings.membersOnly && !personId) throw new RegistrationError('members_only', 'This event is for MMAKF members: give your MMAKF ID and the date of birth on your record.');

  // The office can switch registration off for a state or an account (src/db/activations.ts).
  const stateText = clean(input.state, 80).toLowerCase();
  let stateUnitId: number | null = null;
  if (personId) {
    const [p] = await db.select({ stateUnitId: s.persons.stateUnitId }).from(s.persons).where(eq(s.persons.id, personId)).limit(1);
    stateUnitId = p?.stateUnitId ?? null;
  }
  if (!stateUnitId && stateText) {
    const [st] = await db.select({ id: s.stateUnits.id }).from(s.stateUnits).where(sql`lower(${s.stateUnits.state}) = ${stateText}`).limit(1);
    stateUnitId = st?.id ?? null;
  }
  if (!(await isActive(db, 'event_registration', { userId: opts.userId ?? null, stateUnitId }))) {
    throw new RegistrationError('not_available', 'Registration for this event is not available here. Write to admin@mmakf.in.');
  }

  // The same person registering twice for the same role.
  const [twin] = await db.select({ ref: s.eventRegistrations.ref }).from(s.eventRegistrations).where(and(
    eq(s.eventRegistrations.eventId, event.id), eq(s.eventRegistrations.role, role), ne(s.eventRegistrations.status, 'cancelled'),
    sql`lower(${s.eventRegistrations.fullName}) = ${fullName.toLowerCase()}`, eq(s.eventRegistrations.phone, phone),
  )).limit(1);
  if (twin) throw new RegistrationError('already_registered', `${fullName} is already registered for this event as ${ROLES[role].toLowerCase()}: reference ${twin.ref}.`);

  const status = page.placesLeft === 0 ? 'waitlisted' : 'submitted';
  const ref = await allocateFederationId(db, 'REG', now.getUTCFullYear());
  const [row] = await db.insert(s.eventRegistrations).values({
    ref, eventId: event.id, role, status, personId, memberRef: memberRefTyped,
    fullName, dob, gender, phone, email,
    academy: clean(input.academy, 160) || null, city: clean(input.city, 80) || null, state: clean(input.state, 80) || null,
    country: clean(input.country, 80) || 'India', grade: clean(input.grade, 80) || null, qualification: clean(input.qualification, 300) || null,
    guardianName: minor ? guardianName : null, guardianPhone: minor ? guardianPhone : null, guardianConsent: minor ? true : false,
    notes: clean(input.notes, 600) || null,
    ipHash: opts.ip ? crypto.createHash('sha256').update(opts.ip).digest('base64url').slice(0, 22) : null,
    submittedUserId: opts.userId ?? null, createdAt: now, updatedAt: now,
  }).returning({ id: s.eventRegistrations.id });
  return { id: row.id, ref, status, member: !!personId, memberRefUnmatched: !!memberRefTyped && !personId, event, minor };
}

const dayText = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/** The confirmation email, when the person gave an address. */
export async function sendRegistrationEmail(db: DB, id: number, headline?: string, extra: string[] = []): Promise<{ sent: boolean; reason: string | null }> {
  const [r] = await db.select().from(s.eventRegistrations).where(eq(s.eventRegistrations.id, id)).limit(1);
  if (!r?.email) return { sent: false, reason: 'No email address was given.' };
  const [e] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, r.eventId)).limit(1);
  const when = e?.startsOn ? `${dayText(e.startsOn)}${e.endsOn && e.endsOn !== e.startsOn ? ` to ${dayText(e.endsOn)}` : ''}` : 'dates to be announced';
  const text = [
    `Dear ${r.fullName},`,
    '',
    headline ?? `Your registration for ${e?.title ?? 'the event'} is received. Its reference is ${r.ref}.`,
    ...(extra.length ? ['', ...extra] : []),
    '',
    `Event: ${e?.title ?? ''} (${e?.code ?? ''})`,
    `When: ${when}${e?.venue || e?.city ? `\nWhere: ${[e?.venue, e?.city].filter(Boolean).join(', ')}` : ''}`,
    `Taking part as: ${ROLES[r.role as Role] ?? r.role}`,
    `Status: ${STATUS_LABEL[r.status] ?? r.status}`,
    '',
    `The event: https://www.mmakf.in/events/${encodeURIComponent(e?.code ?? '')}`,
    '',
    'MMAKF, Modern Martial Arts Karate-Do Federation of India · admin@mmakf.in',
  ].join('\n');
  try {
    return await sendEmailNow(r.email, `MMAKF registration ${r.ref}: ${STATUS_LABEL[r.status] ?? r.status}`, text, { db, priority: 'high', label: 'Event registration' });
  } catch (err: any) {
    return { sent: false, reason: String(err?.message ?? err).slice(0, 160) };
  }
}

// ─── The office ─────────────────────────────────────────────────────────────

const placementOf = (e: any) => ({ stateUnitId: e.stateUnitId ?? null, districtUnitId: e.districtUnitId ?? null, dojoId: e.organiserDojoId ?? null });

function assertManage(principal: Principal, event: any): void {
  if (!can(principal, 'competition:write', placementOf(event) as any)) {
    const err: any = new Error('Forbidden: competition:write');
    err.name = 'ForbiddenError';
    throw err;
  }
}

/** Events the desk lists: every event from published onwards, with its registration counts. */
export async function deskEvents(db: DB, principal: Principal) {
  if (!canAnywhere(principal, 'competition:read')) return [];
  const events = await db.select().from(s.competitionEvents)
    .where(inArray(s.competitionEvents.status, ['published', 'registration_open', 'registration_closed', 'check_in', 'live', 'results_pending', 'draft', 'approved', 'sanction_review', 'technical_review']))
    .orderBy(desc(s.competitionEvents.startsOn)).limit(200);
  const counts = await db.select({ eventId: s.eventRegistrations.eventId, status: s.eventRegistrations.status, n: sql<number>`count(*)::int` })
    .from(s.eventRegistrations).groupBy(s.eventRegistrations.eventId, s.eventRegistrations.status);
  return (events as any[]).map((e) => {
    const c = (counts as any[]).filter((x) => x.eventId === e.id);
    const of = (st: string) => Number(c.find((x) => x.status === st)?.n ?? 0);
    return { ...e, kindLabel: EVENT_KIND_LABEL[e.kind] ?? e.kind, received: of('submitted'), confirmed: of('confirmed'), waitlisted: of('waitlisted'), cancelled: of('cancelled') };
  });
}

export async function deskEvent(db: DB, principal: Principal, eventId: number) {
  if (!canAnywhere(principal, 'competition:read')) return null;
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) return null;
  const settings = await settingsFor(db, event);
  const rows = await db.select().from(s.eventRegistrations).where(eq(s.eventRegistrations.eventId, eventId))
    .orderBy(asc(s.eventRegistrations.role), asc(s.eventRegistrations.createdAt));
  const onDay = String(event.startsOn ?? todayIst(new Date()));
  const mayManage = can(principal, 'competition:write', placementOf(event) as any);
  const list = (rows as any[]).map((r) => ({
    ...r,
    age: r.dob ? ageOn(String(r.dob), onDay) : null,
    band: r.dob ? ageBand(ageOn(String(r.dob), onDay)) : null,
    // Contact details only for those who run the event.
    phone: mayManage ? r.phone : null, email: mayManage ? r.email : null, guardianPhone: mayManage ? r.guardianPhone : null,
  }));
  return { event, settings, rows: list, mayManage, kindLabel: EVENT_KIND_LABEL[event.kind] ?? event.kind, state: openState(event, settings) };
}

export async function saveSettings(db: DB, ctx: AuditContext, eventId: number, input: Record<string, unknown>) {
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, eventId)).limit(1);
  if (!event) throw new RegistrationError('unknown_event', 'No such event.');
  assertManage(ctx.principal, event);
  const roles = (Array.isArray(input.roles) ? input.roles : String(input.roles ?? '').split(',')).map((r) => String(r).trim()).filter((r) => r in ROLES);
  if (!roles.length) throw new RegistrationError('roles', 'Choose at least one way of taking part.');
  const int = (v: unknown, lo: number, hi: number, what: string) => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    const n = Number(t);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new RegistrationError('bad_number', `${what} must be a whole number from ${lo} to ${hi}.`);
    return n;
  };
  const values = {
    open: yes(input.open), roles, capacity: int(input.capacity, 1, 100000, 'Places'),
    feeCode: clean(input.feeCode, 80) || null, minAge: int(input.minAge, 3, 99, 'The youngest age'), maxAge: int(input.maxAge, 3, 99, 'The oldest age'),
    membersOnly: yes(input.membersOnly), note: clean(input.note, 600) || null,
    updatedByUserId: ctx.principal.userId ?? null, updatedAt: new Date(),
  };
  if (values.minAge != null && values.maxAge != null && values.maxAge < values.minAge) throw new RegistrationError('ages', 'The oldest age cannot be below the youngest.');
  await db.insert(s.eventRegistrationSettings).values({ eventId, ...values })
    .onConflictDoUpdate({ target: s.eventRegistrationSettings.eventId, set: values });
  await writeAudit(db, ctx, { entityType: 'competition_event', entityId: eventId, action: 'update', newValue: { registrationSettings: { ...values, updatedAt: undefined } } });
  return values;
}

export async function decideRegistration(db: DB, ctx: AuditContext, id: number, input: { status: string; note?: string }) {
  const status = String(input.status ?? '');
  if (!['confirmed', 'waitlisted', 'cancelled', 'submitted'].includes(status)) throw new RegistrationError('status', 'Choose confirm, waiting list or cancel.');
  const [r] = await db.select().from(s.eventRegistrations).where(eq(s.eventRegistrations.id, id)).limit(1);
  if (!r) throw new RegistrationError('not_found', 'No such registration.');
  const [event] = await db.select().from(s.competitionEvents).where(eq(s.competitionEvents.id, r.eventId)).limit(1);
  assertManage(ctx.principal, event);
  const note = clean(input.note, 400) || null;
  await db.update(s.eventRegistrations).set({ status, decisionNote: note, decidedByUserId: ctx.principal.userId ?? null, decidedAt: new Date(), updatedAt: new Date() })
    .where(eq(s.eventRegistrations.id, id));
  await writeAudit(db, ctx, { entityType: 'event_registration', entityId: id, action: 'update', newValue: { status } });
  const words: Record<string, string> = {
    confirmed: `Your place at ${event.title} is confirmed (reference ${r.ref}).`,
    waitlisted: `You are on the waiting list for ${event.title} (reference ${r.ref}). We will write if a place opens.`,
    cancelled: `Your registration for ${event.title} (reference ${r.ref}) is cancelled.`,
    submitted: `Your registration for ${event.title} (reference ${r.ref}) is back with the office for review.`,
  };
  const mail = await sendRegistrationEmail(db, id, words[status], note ? [note] : []);
  return { status, emailed: mail.sent };
}

/** The registrations as a spreadsheet, for the office running the event. */
export function registrationsCsv(rows: any[]): string {
  const cols: Array<[string, (r: any) => unknown]> = [
    ['Reference', (r) => r.ref], ['Role', (r) => ROLES[r.role as Role] ?? r.role], ['Status', (r) => STATUS_LABEL[r.status] ?? r.status],
    ['Name', (r) => r.fullName], ['Member', (r) => (r.personId ? 'yes' : 'no')], ['MMAKF ID given', (r) => r.memberRef],
    ['Date of birth', (r) => r.dob], ['Age on the day', (r) => r.age], ['Age band', (r) => r.band], ['Gender', (r) => r.gender],
    ['Mobile', (r) => r.phone], ['Email', (r) => r.email], ['Academy or club', (r) => r.academy], ['City', (r) => r.city],
    ['State', (r) => r.state], ['Country', (r) => r.country], ['Grade', (r) => r.grade], ['Qualification', (r) => r.qualification],
    ['Guardian', (r) => r.guardianName], ['Guardian mobile', (r) => r.guardianPhone], ['Notes', (r) => r.notes],
    ['Registered', (r) => (r.createdAt ? new Date(r.createdAt).toISOString() : '')],
  ];
  // A cell that starts with = + - @ is read as a formula by spreadsheets: neutralised.
  const cell = (v: unknown) => {
    let t = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(t)) t = `'${t}`;
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [cols.map(([h]) => h).join(','), ...rows.map((r) => cols.map(([, f]) => cell(f(r))).join(','))].join('\r\n') + '\r\n';
}
