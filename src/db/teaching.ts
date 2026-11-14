// Who teaches which class — chosen by the office, accepted by the coach.
//
// The owner, 9 November 2026: "the calendar should be live and updatable, from
// the website and from the super admin's WhatsApp, who chooses who can teach;
// those coaches accept to teach — on WhatsApp or in the app."
//
// THE TIMETABLE IS THE SCHEDULING ENGINE'S. A weekly class is created through
// src/db/scheduling.ts exactly as the engine requires — the class, its own
// published weekly pattern, and real dated sessions — so every rule the engine
// enforces (a room must be open, a coach cannot be double-booked, a cancelled
// class records why) applies here too. This file adds only the part the engine
// never had: the office ASKS a coach, and the coach ANSWERS.
//
//   invite  → teaching_responses 'invited'; the coach is told in the app, by
//             email, and on WhatsApp (queued; sent only once WhatsApp is live);
//   accept  → that coach takes the class: the class's coach and every future
//             session's coach become them, and anyone else asked is withdrawn;
//   decline → the office is told, with the coach's reason.
// A coach may answer only for themselves. Nothing here picks a coach on its own.

import { and, asc, desc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as sch from '@/db/scheduling.schema';
import * as o from '@/db/operations.schema';
import * as cl from '@/db/claims.schema';
import type { AuditContext } from '@/db/federation';
import { writeAudit } from '@/db/federation';
import {
  createClass, createSchedule, draftVersion, publishVersion, generateSessions, cancelSession,
  todayIso, addDays, DAY_NAMES, DAY_SHORT,
} from '@/db/scheduling';
import { assertCanAnywhere, type Principal } from '@/lib/rbac';
import { queue, wantsRoutineEmail } from '@/lib/notifications';

type DB = any;
const SITE = 'https://www.mmakf.in';
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);

export class TeachingError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'TeachingError'; }
}
export const isTeachingError = (e: unknown): e is TeachingError => e instanceof TeachingError;

/** How far ahead the timetable is kept filled with dated sessions. */
export const WEEKS_AHEAD = 4;

// ─── Who may be asked ──────────────────────────────────────────────────────

export interface Coach { personId: number; fullName: string; federationId: string; userId: number | null }

/**
 * Everyone who may be asked to teach: an active coach in the coach register, or
 * an account the office made an instructor (role INSTRUCTOR, active).
 */
export async function teachableCoaches(db: DB): Promise<Coach[]> {
  const rows = rowsOf(await db.execute(sql`
    select p.id as "personId", p.full_name as "fullName", p.federation_id as "federationId",
           (select u.id from users u where u.person_id = p.id and u.status <> 'disabled' order by u.id limit 1) as "userId"
      from persons p
     where p.id in (
       select cp.person_id from coach_profiles cp where cp.status = 'active'
       union
       select u.person_id from users u join role_bindings rb on rb.user_id = u.id
        where u.person_id is not null and u.status <> 'disabled' and rb.role = 'INSTRUCTOR' and rb.status = 'active'
          and (rb.expires_at is null or rb.expires_at > now())
     )
     order by p.full_name`));
  return rows.map((r) => ({ personId: Number(r.personId), fullName: String(r.fullName), federationId: String(r.federationId), userId: r.userId == null ? null : Number(r.userId) }));
}

async function isTeachable(db: DB, personId: number): Promise<boolean> {
  return (await teachableCoaches(db)).some((c) => c.personId === personId);
}

// ─── Adding a weekly class ─────────────────────────────────────────────────

export interface WeeklyClassInput {
  dojoId: number;
  name: string;
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  days: number[];
  startsAt: string;
  endsAt: string;
  mode: 'at_dojo' | 'online';
  venueId?: number | null;
  level?: string | null;
  audience?: string | null;
  discipline?: string | null;
  onlineUrl?: string | null;
}

const slugify = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'class';

/**
 * A class on the weekly timetable: the class, its published weekly pattern and
 * the next WEEKS_AHEAD weeks of dated sessions, in the engine's three steps.
 */
export async function addWeeklyClass(db: DB, ctx: AuditContext, input: WeeklyClassInput, now: Date = new Date()) {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (name.length < 3) throw new TeachingError('name_required', 'Give the class a name, e.g. "Kids beginners" or "Adults — all levels".');
  const days = [...new Set((input.days ?? []).map(Number))].filter((d) => d >= 1 && d <= 7).sort();
  if (!days.length) throw new TeachingError('days_required', 'Choose at least one day of the week.');
  if (!/^\d{2}:\d{2}$/.test(input.startsAt ?? '') || !/^\d{2}:\d{2}$/.test(input.endsAt ?? '') || input.endsAt <= input.startsAt) {
    throw new TeachingError('bad_time', 'Give a start and an end time, the end after the start.');
  }
  const mode = input.mode === 'online' ? 'online' : 'at_dojo';
  const [dojo] = await db.select({ id: s.dojos.id, name: s.dojos.name }).from(s.dojos).where(eq(s.dojos.id, Number(input.dojoId))).limit(1);
  if (!dojo) throw new TeachingError('no_dojo', 'Choose the dojo this class belongs to.');

  let venueId: number | null = null;
  if (mode !== 'online') {
    const [room] = input.venueId
      ? await db.select({ id: o.venues.id }).from(o.venues).where(and(eq(o.venues.id, Number(input.venueId)), eq(o.venues.dojoId, dojo.id))).limit(1)
      : await db.select({ id: o.venues.id }).from(o.venues).where(eq(o.venues.dojoId, dojo.id)).orderBy(asc(o.venues.id)).limit(1);
    if (!room) throw new TeachingError('no_room', `${dojo.name} has no training room on record. Add it at /admin/venues, or make this class online.`);
    venueId = room.id;
  }
  const onlineUrl = String(input.onlineUrl ?? '').trim();
  if (onlineUrl && !/^https:\/\/\S+$/.test(onlineUrl)) throw new TeachingError('bad_url', 'The online class link must start with https://');

  const owner = { scope: 'dojo' as const, id: dojo.id };
  // All or nothing: a class whose sessions could not be placed must not be left
  // on the timetable half-made.
  try {
    return await db.transaction(async (tx: DB) => {
      const klass = await createClass(tx, ctx, {
        name, slug: `${slugify(name)}-${Date.now().toString(36)}`, owner, venueId, mode,
        level: input.level ?? null, audience: input.audience ?? null, discipline: input.discipline ?? null,
        onlineUrl: onlineUrl || null, onlinePlatform: onlineUrl ? 'link' : null,
        requiresBooking: false, publicVisible: true, activate: true,
      });
      const schedule = await createSchedule(tx, ctx, { name: `${name} — weekly`, purpose: 'class', owner, classId: klass.id });
      const from = todayIso();
      const version = await draftVersion(tx, ctx, schedule.id, {
        effectiveFrom: from,
        reason: 'Added from the teaching timetable',
        rules: days.map((d) => ({ dayOfWeek: d, opensAt: input.startsAt, closesAt: input.endsAt, kind: 'open' as const, label: name })),
      });
      await publishVersion(tx, ctx, version.id, 'Added from the teaching timetable');
      const generated = await generateSessions(tx, ctx, klass.id, from, addDays(from, WEEKS_AHEAD * 7 - 1));
      return { classId: klass.id as number, code: klass.code as string, generated };
    });
  } catch (err: any) {
    if (err?.code === 'facility_unscheduled') {
      throw new TeachingError('no_hours', `${dojo.name} has no opening hours on record for its training room, and a class cannot be placed in a building whose hours nobody has recorded. Publish the hours at /admin/schedules/start (or make this class online), then add it.`);
    }
    throw err;
  }
}

/** Keep every active weekly class filled WEEKS_AHEAD weeks ahead (the nightly run). Idempotent. */
export async function extendTimetable(db: DB, ctx: AuditContext): Promise<{ classes: number; created: number; failed: number }> {
  const classes = rowsOf(await db.execute(sql`
    select distinct c.id from dojo_classes c join schedules sc on sc.class_id = c.id
     where c.status = 'active' and sc.purpose = 'class'`));
  const from = todayIso();
  let created = 0, failed = 0;
  for (const c of classes) {
    try {
      const r = await generateSessions(db, ctx, Number(c.id), from, addDays(from, WEEKS_AHEAD * 7 - 1));
      created += r.created;
    } catch { failed++; }
  }
  return { classes: classes.length, created, failed };
}

// ─── Asking a coach, and the coach's answer ────────────────────────────────

async function classById(db: DB, ref: number | string) {
  const key = String(ref).trim().toUpperCase();
  const where = /^\d+$/.test(key) ? eq(sch.dojoClasses.id, Number(key)) : sql`upper(${sch.dojoClasses.code}) = ${key}`;
  const [k] = await db.select().from(sch.dojoClasses).where(where).limit(1);
  return k ?? null;
}

/** "Mon, Wed 17:00–18:00" from the class's coming sessions. */
export async function patternOf(db: DB, classId: number): Promise<string> {
  const from = todayIso();
  const rows = await db.select({ d: sch.classSessions.localDate, a: sch.classSessions.localStart, b: sch.classSessions.localEnd })
    .from(sch.classSessions)
    .where(and(eq(sch.classSessions.classId, classId), gte(sch.classSessions.localDate, from), lte(sch.classSessions.localDate, addDays(from, 6))))
    .orderBy(asc(sch.classSessions.localDate));
  if (!rows.length) return 'no sessions this week';
  const byTime = new Map<string, Set<number>>();
  for (const r of rows) {
    const dow = new Date(`${String(r.d).slice(0, 10)}T00:00:00Z`).getUTCDay() || 7;
    const key = `${r.a}–${r.b}`;
    if (!byTime.has(key)) byTime.set(key, new Set());
    byTime.get(key)!.add(dow);
  }
  return [...byTime.entries()].map(([t, ds]) => `${[...ds].sort().map((d) => DAY_SHORT[d - 1]).join(', ')} ${t}`).join('; ');
}

/** The office asks a coach to teach a class. */
export async function inviteCoach(
  db: DB, ctx: AuditContext,
  input: { classRef: number | string; coachPersonId?: number | null; coachMemberId?: string | null; note?: string | null },
  now: Date = new Date(),
) {
  assertCanAnywhere(ctx.principal, 'coach:assign');
  const klass = await classById(db, input.classRef);
  if (!klass || klass.status === 'retired') throw new TeachingError('no_class', `No class ${input.classRef} on the timetable.`);
  let coachId = input.coachPersonId ? Number(input.coachPersonId) : null;
  if (!coachId && input.coachMemberId) {
    const [p] = await db.select({ id: s.persons.id }).from(s.persons).where(sql`upper(${s.persons.federationId}) = ${String(input.coachMemberId).trim().toUpperCase()}`).limit(1);
    coachId = p?.id ?? null;
  }
  if (!coachId) throw new TeachingError('no_coach', 'Choose the coach to ask.');
  if (!(await isTeachable(db, coachId))) {
    throw new TeachingError('not_a_coach', 'That member is not an active coach or instructor. Add them as an instructor at /admin/accounts first.');
  }
  const [existing] = await db.select().from(cl.teachingResponses)
    .where(and(eq(cl.teachingResponses.classId, klass.id), eq(cl.teachingResponses.coachPersonId, coachId))).limit(1);
  if (existing?.status === 'accepted') throw new TeachingError('already_teaching', 'That coach already teaches this class.');
  const values = { status: 'invited', invitedByUserId: ctx.principal.userId ?? null, invitedAt: now, respondedAt: null, channel: null, note: input.note ? String(input.note).slice(0, 300) : null };
  const [row] = existing
    ? await db.update(cl.teachingResponses).set(values).where(eq(cl.teachingResponses.id, existing.id)).returning()
    : await db.insert(cl.teachingResponses).values({ classId: klass.id, coachPersonId: coachId, ...values }).returning();

  await writeAudit(db, { ...ctx, reason: 'Coach asked to teach a class' }, {
    entityType: 'teaching_response', entityId: row.id, action: 'create',
    newValue: { classId: klass.id, classCode: klass.code, coachPersonId: coachId },
  });

  const pattern = await patternOf(db, klass.id);
  const title = `You are asked to teach ${klass.name}`;
  const body = `${klass.name} (${pattern}). Accept or decline at ${SITE}/my/teaching — or on WhatsApp reply ACCEPT ${row.id} or DECLINE ${row.id}.`;
  // Routine (communication policy): in the app and on WhatsApp, where the
  // coach can answer; by email only to a coach who asked for routine email.
  await queue(db, { personId: coachId, channel: 'in_app', title, body, linkUrl: '/my/teaching' }).catch(() => {});
  if (await wantsRoutineEmail(db, { personId: coachId }).catch(() => false)) {
    await queue(db, { personId: coachId, channel: 'email', title, body, linkUrl: '/my/teaching', priority: 'low' }).catch(() => {});
  }
  await whatsappTo(db, coachId, `${title}: ${klass.name}, ${pattern}. Reply ACCEPT ${row.id} or DECLINE ${row.id}`, `${SITE}/my/teaching`, `teach:${row.id}:${now.getTime()}`);
  return { responseId: row.id as number, classId: klass.id as number, className: klass.name as string, pattern };
}

/** Queue a WhatsApp notice (the approved mmakf_update template). Sent only once WhatsApp is connected. */
async function whatsappTo(db: DB, personId: number, what: string, link: string, dedupeKey: string) {
  try {
    const { numbersFor } = await import('@/db/whatsapp-automations');
    const { enqueue } = await import('@/db/whatsapp-outbox');
    const [p] = await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, personId)).limit(1);
    const first = String(p?.n ?? '').trim().split(/\s+/)[0] || 'coach';
    for (const wa of (await numbersFor(db, [personId])).get(personId) ?? []) {
      await enqueue(db, { kind: 'automation', waId: wa, templateName: 'mmakf_update', language: 'en', variables: [first, what.slice(0, 900), link], dedupeKey: `${dedupeKey}:${wa}`, personIds: [personId] });
    }
  } catch { /* the in-app and email notices already carry it */ }
}

/**
 * The coach answers. `coachPersonId` is the caller's OWN person (from their
 * session or their linked WhatsApp number), never a value from the request.
 */
export async function respondToInvite(
  db: DB,
  input: { responseId: number; coachPersonIds: number[]; decision: 'accepted' | 'declined'; channel: 'web' | 'whatsapp'; note?: string | null },
  now: Date = new Date(),
) {
  const [row] = await db.select().from(cl.teachingResponses).where(eq(cl.teachingResponses.id, Number(input.responseId))).limit(1);
  // The same answer for "no such request" and "not yours", so ids cannot be probed.
  if (!row || !input.coachPersonIds.includes(Number(row.coachPersonId))) throw new TeachingError('not_found', `There is no teaching request ${input.responseId} for you.`);
  if (row.status !== 'invited') throw new TeachingError('answered', `You already answered request ${row.id} (${row.status}).`);
  const klass = await classById(db, row.classId);
  if (!klass) throw new TeachingError('not_found', `There is no teaching request ${input.responseId} for you.`);
  const note = input.note ? String(input.note).trim().slice(0, 300) || null : null;

  if (input.decision === 'accepted') {
    // The coach cannot be in two places: refuse if a coming session of this
    // class overlaps a session they already teach.
    const clash = rowsOf(await db.execute(sql`
      select a.local_date as "day", a.local_start as "from", b.local_start as "otherFrom", c2.name as "other"
        from class_sessions a
        join class_sessions b on b.coach_person_id = ${row.coachPersonId} and b.class_id <> a.class_id
             and b.status in ('scheduled', 'rescheduled') and b.starts_at < a.ends_at and b.ends_at > a.starts_at
        join dojo_classes c2 on c2.id = b.class_id
       where a.class_id = ${row.classId} and a.status in ('scheduled', 'rescheduled') and a.starts_at > ${now.toISOString()}::timestamptz
       order by a.starts_at limit 1`));
    if (clash.length) {
      const c = clash[0];
      throw new TeachingError('clash', `You already teach ${c.other} at ${c.otherFrom} on ${String(c.day).slice(0, 10)}, which overlaps this class. Ask the office to change one of them.`);
    }
    await db.update(cl.teachingResponses).set({ status: 'accepted', respondedAt: now, channel: input.channel, note })
      .where(and(eq(cl.teachingResponses.id, row.id), eq(cl.teachingResponses.status, 'invited')));
    // Anyone else asked, or teaching it before, steps aside.
    await db.update(cl.teachingResponses).set({ status: 'withdrawn', respondedAt: now })
      .where(and(eq(cl.teachingResponses.classId, row.classId), sql`${cl.teachingResponses.id} <> ${row.id}`, inArray(cl.teachingResponses.status, ['invited', 'accepted'])));
    await db.update(sch.dojoClasses).set({ defaultCoachPersonId: row.coachPersonId }).where(eq(sch.dojoClasses.id, row.classId));
    await db.update(sch.classSessions).set({ coachPersonId: row.coachPersonId })
      .where(and(eq(sch.classSessions.classId, row.classId), gt(sch.classSessions.startsAt, now), inArray(sch.classSessions.status, ['scheduled', 'rescheduled'])));
  } else {
    await db.update(cl.teachingResponses).set({ status: 'declined', respondedAt: now, channel: input.channel, note })
      .where(and(eq(cl.teachingResponses.id, row.id), eq(cl.teachingResponses.status, 'invited')));
  }

  const [coach] = await db.select({ n: s.persons.fullName }).from(s.persons).where(eq(s.persons.id, row.coachPersonId)).limit(1);
  await writeAudit(db, { principal: { userId: null, label: `coach ${coach?.n ?? row.coachPersonId}`, bindings: [] }, authority: input.channel, reason: note ?? `Coach ${input.decision} via ${input.channel}` }, {
    entityType: 'teaching_response', entityId: row.id, action: input.decision === 'accepted' ? 'approve' : 'reject',
    newValue: { status: input.decision, classId: row.classId, channel: input.channel },
  });
  if (row.invitedByUserId) {
    await queue(db, {
      userId: row.invitedByUserId, channel: 'in_app',
      title: `${coach?.n ?? 'The coach'} ${input.decision === 'accepted' ? 'will teach' : 'declined'} ${klass.name}`,
      body: input.decision === 'accepted' ? `${klass.name} now shows ${coach?.n ?? 'them'} as its instructor on the timetable.` : `Reason: ${note ?? 'none given'}. Ask another coach at ${SITE}/admin/teaching.`,
      linkUrl: '/admin/teaching',
    }).catch(() => {});
  }
  return { status: input.decision, classId: row.classId as number, className: klass.name as string };
}

// ─── Reading it back ───────────────────────────────────────────────────────

export interface TimetableRow {
  sessionId: number; classId: number; classCode: string; className: string;
  date: string; day: string; from: string; to: string;
  level: string | null; audience: string | null; mode: string; status: string; cancelledReason: string | null;
  coach: string | null;
}

/** The dated sessions of a dojo's public classes, with who teaches each. */
export async function timetableFor(db: DB, input: { dojoId?: number | null; fromIso?: string; days?: number }): Promise<TimetableRow[]> {
  const from = input.fromIso ?? todayIso();
  const to = addDays(from, (input.days ?? 7) - 1);
  const conds: any[] = [
    gte(sch.classSessions.localDate, from), lte(sch.classSessions.localDate, to),
    eq(sch.dojoClasses.publicVisible, true), inArray(sch.dojoClasses.status, ['active', 'paused']),
  ];
  if (input.dojoId) conds.push(eq(sch.dojoClasses.ownerScope, 'dojo' as any), eq(sch.dojoClasses.ownerId, input.dojoId));
  const rows = await db.select({
    sessionId: sch.classSessions.id, classId: sch.dojoClasses.id, classCode: sch.dojoClasses.code, className: sch.dojoClasses.name,
    date: sch.classSessions.localDate, from: sch.classSessions.localStart, to: sch.classSessions.localEnd,
    level: sch.dojoClasses.level, audience: sch.dojoClasses.audience, mode: sch.classSessions.mode,
    status: sch.classSessions.status, cancelledReason: sch.classSessions.cancelledReason, coach: s.persons.fullName,
  }).from(sch.classSessions)
    .innerJoin(sch.dojoClasses, eq(sch.dojoClasses.id, sch.classSessions.classId))
    .leftJoin(s.persons, eq(s.persons.id, sch.classSessions.coachPersonId))
    .where(and(...conds))
    .orderBy(asc(sch.classSessions.startsAt)).limit(500);
  return rows.map((r: any) => {
    const date = String(r.date).slice(0, 10);
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    return { ...r, date, day: DAY_NAMES[dow - 1], coach: r.coach ?? null };
  });
}

/** Every class on the timetable, with its pattern, its coach and who has been asked. */
export async function classesOverview(db: DB, principal: Principal) {
  assertCanAnywhere(principal, 'coach:assign');
  const classes = await db.select({
    id: sch.dojoClasses.id, code: sch.dojoClasses.code, name: sch.dojoClasses.name, status: sch.dojoClasses.status,
    level: sch.dojoClasses.level, audience: sch.dojoClasses.audience, mode: sch.dojoClasses.mode,
    ownerScope: sch.dojoClasses.ownerScope, ownerId: sch.dojoClasses.ownerId, coach: s.persons.fullName,
  }).from(sch.dojoClasses)
    .leftJoin(s.persons, eq(s.persons.id, sch.dojoClasses.defaultCoachPersonId))
    .where(inArray(sch.dojoClasses.status, ['active', 'paused']))
    .orderBy(asc(sch.dojoClasses.name)).limit(300);
  const ids = classes.map((c: any) => c.id);
  const responses = ids.length ? await db.select({
    id: cl.teachingResponses.id, classId: cl.teachingResponses.classId, status: cl.teachingResponses.status,
    note: cl.teachingResponses.note, respondedAt: cl.teachingResponses.respondedAt, coach: s.persons.fullName,
  }).from(cl.teachingResponses)
    .innerJoin(s.persons, eq(s.persons.id, cl.teachingResponses.coachPersonId))
    .where(inArray(cl.teachingResponses.classId, ids))
    .orderBy(desc(cl.teachingResponses.invitedAt)) : [];
  const dojoIds = [...new Set(classes.filter((c: any) => c.ownerScope === 'dojo' && c.ownerId).map((c: any) => Number(c.ownerId)))];
  const dojos = dojoIds.length ? await db.select({ id: s.dojos.id, name: s.dojos.name }).from(s.dojos).where(inArray(s.dojos.id, dojoIds as number[])) : [];
  const out = [];
  for (const c of classes) {
    out.push({
      ...c,
      dojo: dojos.find((d: any) => d.id === c.ownerId)?.name ?? null,
      pattern: await patternOf(db, c.id),
      responses: responses.filter((r: any) => r.classId === c.id),
    });
  }
  return out;
}

/** What a coach has been asked, and what they teach in the coming fortnight. */
export async function myTeaching(db: DB, personIds: number[], days = 14) {
  if (!personIds.length) return { invites: [], sessions: [] };
  const invites = await db.select({
    id: cl.teachingResponses.id, status: cl.teachingResponses.status, invitedAt: cl.teachingResponses.invitedAt,
    classId: sch.dojoClasses.id, className: sch.dojoClasses.name, level: sch.dojoClasses.level, mode: sch.dojoClasses.mode,
  }).from(cl.teachingResponses)
    .innerJoin(sch.dojoClasses, eq(sch.dojoClasses.id, cl.teachingResponses.classId))
    .where(and(inArray(cl.teachingResponses.coachPersonId, personIds), inArray(cl.teachingResponses.status, ['invited', 'accepted'])))
    .orderBy(desc(cl.teachingResponses.invitedAt)).limit(50);
  const withPattern = [];
  for (const i of invites) withPattern.push({ ...i, pattern: await patternOf(db, i.classId) });
  const from = todayIso();
  const sessions = await db.select({
    sessionId: sch.classSessions.id, className: sch.dojoClasses.name, date: sch.classSessions.localDate,
    from: sch.classSessions.localStart, to: sch.classSessions.localEnd, status: sch.classSessions.status,
    mode: sch.classSessions.mode, onlineUrl: sch.classSessions.onlineUrl,
  }).from(sch.classSessions)
    .innerJoin(sch.dojoClasses, eq(sch.dojoClasses.id, sch.classSessions.classId))
    .where(and(inArray(sch.classSessions.coachPersonId, personIds), gte(sch.classSessions.localDate, from), lte(sch.classSessions.localDate, addDays(from, days - 1))))
    .orderBy(asc(sch.classSessions.startsAt)).limit(100);
  return { invites: withPattern, sessions: sessions.map((x: any) => ({ ...x, date: String(x.date).slice(0, 10) })) };
}

/** The office cancels one dated class (the engine records why and tells those booked). */
export async function cancelClassSession(db: DB, ctx: AuditContext, sessionId: number, reason: string) {
  return cancelSession(db, ctx, Number(sessionId), reason);
}

// ─── WhatsApp ──────────────────────────────────────────────────────────────

/**
 * WhatsApp commands for teaching. A coach (linked number): TEACH, ACCEPT n,
 * DECLINE n reason. The office (linked staff account): A7 / WEEK,
 * ASSIGN <class code> <member ID>, CANCEL <session no> <reason>.
 */
export async function teachingCommand(
  db: DB,
  c: { members: Array<{ id: number }>; linked: boolean; staff: Principal | null; staffLinkFresh: boolean },
  text: string,
  now: Date = new Date(),
): Promise<string | null> {
  const raw = String(text ?? '').trim();
  const t = raw.toLowerCase().replace(/\s+/g, ' ');
  const mine = c.members.map((m) => m.id);
  const needLink = `Teaching requests are answered only from a number linked to your MMAKF account: sign in at ${SITE}/my → WhatsApp → "Link my WhatsApp".`;

  if (/^(teach|teaching|my teaching|t7)$/.test(t)) {
    if (!c.linked) return needLink;
    const { invites, sessions } = await myTeaching(db, mine, 7);
    const asked = invites.filter((i: any) => i.status === 'invited');
    const lines: string[] = [];
    if (asked.length) {
      lines.push('Asked to teach:');
      for (const i of asked) lines.push(`• ${i.className} — ${i.pattern}\n  ACCEPT ${i.id} or DECLINE ${i.id} <reason>`);
    }
    lines.push(sessions.length ? 'Your classes this week:' : 'No classes for you this week.');
    for (const x of sessions.slice(0, 15)) lines.push(`• ${x.date} ${x.from}–${x.to} ${x.className}${x.status === 'cancelled' ? ' (cancelled)' : ''}`);
    lines.push(`${SITE}/my/teaching`);
    return lines.join('\n');
  }
  const answer = /^(accept|decline)\s+(\d{1,9})\b\s*(.*)$/i.exec(raw);
  if (answer) {
    if (!c.linked) return needLink;
    const decision = answer[1].toLowerCase() === 'accept' ? 'accepted' : 'declined';
    try {
      const r = await respondToInvite(db, { responseId: Number(answer[2]), coachPersonIds: mine, decision, channel: 'whatsapp', note: answer[3] || null }, now);
      return decision === 'accepted'
        ? `Thank you — you teach ${r.className}. It is on the timetable under your name. Reply TEACH for your week.`
        : `Noted — you declined ${r.className}. The office is told.`;
    } catch (err) {
      if (isTeachingError(err)) return err.message;
      throw err;
    }
  }

  const isWeek = /^(a7|week|this week|timetable admin)$/.test(t);
  const assign = /^assign\s+(\S+)\s+(\S+)\s*$/i.exec(raw);
  const cancel = /^cancel\s+(\d{1,9})\s+(.{3,})$/i.exec(raw);
  if (!isWeek && !assign && !cancel) return null;
  if (!c.staff) return 'The office desk is for federation staff with a linked account. Reply MENU for the member menu.';
  if (!c.staffLinkFresh) return `Your WhatsApp link is old. For the office desk, link it again from ${SITE}/my.`;
  const ctx: AuditContext = { principal: c.staff, authority: 'whatsapp', reason: 'From the WhatsApp office desk' };
  try {
    if (isWeek) {
      const rows = await timetableFor(db, { days: 7 });
      if (!rows.length) return `No classes are on the timetable this week. Add them at ${SITE}/admin/teaching`;
      return `This week's classes (session no · time · class · coach):\n${rows.slice(0, 40).map((r) =>
        `• ${r.sessionId} · ${DAY_SHORT[(new Date(`${r.date}T00:00:00Z`).getUTCDay() || 7) - 1]} ${r.date.slice(5)} ${r.from} · ${r.className} (${r.classCode}) · ${r.status === 'cancelled' ? 'CANCELLED' : r.coach ?? 'no coach yet'}`).join('\n')}\n\nASSIGN <class code> <member ID> — ask a coach\nCANCEL <session no> <reason> — cancel one class`;
    }
    if (assign) {
      const r = await inviteCoach(db, ctx, { classRef: assign[1], coachMemberId: assign[2] }, now);
      return `Asked: ${r.className} (${r.pattern}). The coach is told and answers in the app or here. Request no. ${r.responseId}.`;
    }
    if (cancel) {
      const r = await cancelClassSession(db, ctx, Number(cancel[1]), cancel[2]);
      return `Cancelled session ${r.sessionId}. ${r.bookingsCancelled} booking(s) released; members are told why.`;
    }
  } catch (err: any) {
    if (isTeachingError(err)) return err.message;
    if (err?.name === 'ForbiddenError' || err?.constructor?.name === 'ForbiddenError') return 'This account may not do that.';
    if (err?.name === 'SchedulingError' || typeof err?.code === 'string') return String(err.message ?? 'That could not be done.');
    throw err;
  }
  return null;
}
