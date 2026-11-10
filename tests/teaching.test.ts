// The live teaching timetable — the owner's 9 November request: "the calendar
// live and updatable from the website and from the super admin's WhatsApp, who
// chooses who can teach; those coaches accept to teach, on WhatsApp or the app."
//
// Drives the real scheduling engine (class, published weekly pattern, dated
// sessions), the real WhatsApp desk context and the real outbox.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import * as ops from '../src/db/operations.schema';
import * as sch from '../src/db/scheduling.schema';
import * as cl from '../src/db/claims.schema';
import { __setTestClient } from '../src/db';
import { createUser } from '../src/db/users';
import { createLearnerProfile } from '../src/db/learner-profile';
import { createSchedule, draftVersion, publishVersion, todayIso, addDays } from '../src/db/scheduling';
import {
  addWeeklyClass, inviteCoach, respondToInvite, timetableFor, classesOverview, myTeaching,
  teachableCoaches, teachingCommand, extendTimetable, cancelClassSession,
} from '../src/db/teaching';
import { intentOf } from '../src/db/whatsapp';
import { ForbiddenError, type Principal } from '../src/lib/rbac';

process.env.DATABASE_URL = 'postgresql://teaching-test/pglite';
let db: any;
let office: Principal;
let DOJO: number;
let coachA: { userId: number; personId: number };
let coachB: { userId: number; personId: number };
let student: { userId: number; personId: number };
const ctx = () => ({ principal: office, reason: 'test', authority: 'test' }) as any;
let n = 0;
async function member(name: string) {
  const u = await createUser(db, { email: `t${++n}@example.com`, password: 'correct horse battery staple 7' } as any);
  const r = await createLearnerProfile(db, { userId: u.id, fullName: name, dob: '1990-01-01', phone: `98111${String(10000 + n).slice(-5)}` });
  return { userId: u.id, personId: r.personId };
}

beforeAll(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema: s });
  for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
    for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) {
      if (st.trim()) await client.exec(st.trim());
    }
  }
  __setTestClient(db);
  const admin = await createUser(db, { email: 'super@example.com', password: 'correct horse battery staple 7' } as any);
  office = { userId: admin.id, label: 'super admin', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
  const [st] = await db.insert(s.stateUnits).values({ code: 'JH', name: 'Jharkhand', state: 'Jharkhand' } as any).returning();
  const [dojo] = await db.insert(s.dojos).values({ code: 'HQ', name: 'MMAKF Headquarters Dojo', stateUnitId: st.id, status: 'active' } as any).returning();
  DOJO = dojo.id;
  coachA = await member('Sensei Arjun Mehta');
  coachB = await member('Sensei Beena Rao');
  student = await member('Student Chirag');
  // Coach A: an instructor account made by the office. Coach B: the coach register.
  await db.insert(s.roleBindings).values({ userId: coachA.userId, role: 'INSTRUCTOR', scopeType: 'national', scopeId: null } as any);
  await db.insert(ops.coachProfiles).values({ personId: coachB.personId, status: 'active' } as any);
}, 120_000);

describe('adding a weekly class', () => {
  it('refuses a class at the dojo when the dojo has no room on record', async () => {
    await expect(addWeeklyClass(db, ctx(), { dojoId: DOJO, name: 'Adults all levels', days: [1, 3], startsAt: '18:00', endsAt: '19:00', mode: 'at_dojo' }))
      .rejects.toMatchObject({ code: 'no_room' });
  });

  it('an at-dojo class is created in the room, within its published hours', async () => {
    const [venue] = await db.insert(ops.venues).values({ code: 'V-HQ', name: 'HQ main hall', kind: 'dojo', dojoId: DOJO, stateUnitId: null, timezone: 'Asia/Kolkata', slug: 'hq-hall' } as any).returning();
    // A room with no published hours: refused, and nothing is left half-made.
    await expect(addWeeklyClass(db, ctx(), { dojoId: DOJO, name: 'Too early', days: [2], startsAt: '17:00', endsAt: '18:00', mode: 'at_dojo' }))
      .rejects.toMatchObject({ code: 'no_hours' });
    expect(await db.select().from(sch.dojoClasses)).toEqual([]);
    const hall = await createSchedule(db, ctx(), { name: 'HQ hall hours', purpose: 'training', owner: { scope: 'dojo', id: DOJO }, venueId: venue.id });
    const v = await draftVersion(db, ctx(), hall.id, { effectiveFrom: '2026-01-01', rules: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, opensAt: '05:00', closesAt: '21:00' })) });
    await publishVersion(db, ctx(), v.id, 'Hall hours');
    const r = await addWeeklyClass(db, ctx(), { dojoId: DOJO, name: 'Kids beginners', days: [2, 4], startsAt: '17:00', endsAt: '18:00', mode: 'at_dojo', level: 'beginner', audience: 'kids' });
    expect(r.code).toMatch(/^MMAKF-CLS-/);
    expect(r.generated.created).toBeGreaterThanOrEqual(7); // two a week for four weeks, less any that already passed today
    expect(r.generated.refused).toEqual([]);
  });

  it('an online class needs no room, and fills four weeks of dated sessions', async () => {
    const r = await addWeeklyClass(db, ctx(), { dojoId: DOJO, name: 'Online kata', days: [6], startsAt: '07:00', endsAt: '08:00', mode: 'online', onlineUrl: 'https://meet.example.com/kata' });
    const rows = await db.select().from(sch.classSessions).where(eq(sch.classSessions.classId, r.classId));
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((x: any) => x.localStart === '07:00' && x.mode === 'online')).toBe(true);
    // Running the nightly extension again creates nothing new.
    const again = await extendTimetable(db, ctx());
    expect(again).toMatchObject({ created: 0, failed: 0 });
  });

  it('only someone who may write the schedule can add one', async () => {
    const nobody: Principal = { userId: student.userId, label: 'student', bindings: [] };
    await expect(addWeeklyClass(db, { principal: nobody } as any, { dojoId: DOJO, name: 'Rogue class', days: [1], startsAt: '06:00', endsAt: '07:00', mode: 'online' }))
      .rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('the office asks, the coach answers', () => {
  let kids: any;
  it('both kinds of coach can be asked; a student cannot', async () => {
    const coaches = await teachableCoaches(db);
    expect(coaches.map((c) => c.personId).sort()).toEqual([coachA.personId, coachB.personId].sort());
    kids = (await classesOverview(db, office)).find((c: any) => c.name === 'Kids beginners');
    await expect(inviteCoach(db, ctx(), { classRef: kids.id, coachPersonId: student.personId })).rejects.toMatchObject({ code: 'not_a_coach' });
  });

  it('an invitation tells the coach, and nothing changes on the timetable until they accept', async () => {
    const r = await inviteCoach(db, ctx(), { classRef: kids.id, coachPersonId: coachA.personId });
    expect(r.pattern).toMatch(/Tue, Thu 17:00–18:00|Tue 17:00–18:00|Thu 17:00–18:00/);
    const notes = await db.select().from(s.notifications).where(eq(s.notifications.personId, coachA.personId));
    expect(notes.some((x: any) => x.title.includes('Kids beginners') && x.linkUrl === '/my/teaching')).toBe(true);
    const outbox = await db.execute(`select template_name, variables from whatsapp_outbox`);
    const rows = Array.isArray(outbox) ? outbox : outbox.rows;
    expect(rows.some((x: any) => x.template_name === 'mmakf_update' && JSON.stringify(x.variables).includes(`ACCEPT ${r.responseId}`))).toBe(true);
    const week = await timetableFor(db, { dojoId: DOJO, days: 28 });
    expect(week.filter((w) => w.className === 'Kids beginners').every((w) => w.coach === null)).toBe(true);
    const mine = await myTeaching(db, [coachA.personId]);
    expect(mine.invites.map((i: any) => [i.className, i.status])).toEqual([['Kids beginners', 'invited']]);
  });

  it('a coach cannot answer someone else\'s request', async () => {
    const [req] = await db.select().from(cl.teachingResponses).where(eq(cl.teachingResponses.coachPersonId, coachA.personId));
    await expect(respondToInvite(db, { responseId: req.id, coachPersonIds: [coachB.personId], decision: 'accepted', channel: 'web' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('accepting puts the coach on the class and on every coming session, live', async () => {
    const [req] = await db.select().from(cl.teachingResponses).where(eq(cl.teachingResponses.coachPersonId, coachA.personId));
    const r = await respondToInvite(db, { responseId: req.id, coachPersonIds: [coachA.personId], decision: 'accepted', channel: 'web' });
    expect(r.status).toBe('accepted');
    // From tomorrow: accepting changes only sessions that have not started, so a
    // class earlier today (the suite may run after it began) keeps its coach.
    const week = await timetableFor(db, { dojoId: DOJO, fromIso: addDays(todayIso(), 1), days: 27 });
    const kidsRows = week.filter((w) => w.className === 'Kids beginners');
    expect(kidsRows.length).toBeGreaterThan(0);
    expect(kidsRows.every((w) => w.coach === 'Sensei Arjun Mehta')).toBe(true);
    const [klass] = await db.select().from(sch.dojoClasses).where(eq(sch.dojoClasses.id, kids.id));
    expect(klass.defaultCoachPersonId).toBe(coachA.personId);
    // The office hears back.
    const back = await db.select().from(s.notifications).where(eq(s.notifications.userId, office.userId!));
    expect(back.some((x: any) => x.title.includes('will teach'))).toBe(true);
    await expect(respondToInvite(db, { responseId: req.id, coachPersonIds: [coachA.personId], decision: 'declined', channel: 'web' })).rejects.toMatchObject({ code: 'answered' });
  });

  it('a coach cannot accept a class that clashes with one they already teach', async () => {
    const clash = await addWeeklyClass(db, ctx(), { dojoId: DOJO, name: 'Online kids theory', days: [2, 4], startsAt: '17:30', endsAt: '18:30', mode: 'online' });
    const r = await inviteCoach(db, ctx(), { classRef: clash.code, coachMemberId: (await db.select().from(s.persons).where(eq(s.persons.id, coachA.personId)))[0].federationId });
    await expect(respondToInvite(db, { responseId: r.responseId, coachPersonIds: [coachA.personId], decision: 'accepted', channel: 'whatsapp' })).rejects.toMatchObject({ code: 'clash' });
    const declined = await respondToInvite(db, { responseId: r.responseId, coachPersonIds: [coachA.personId], decision: 'declined', channel: 'whatsapp', note: 'I teach the kids class then' });
    expect(declined.status).toBe('declined');
    const overview = (await classesOverview(db, office)).find((c: any) => c.code === clash.code);
    expect(overview.responses).toEqual([expect.objectContaining({ status: 'declined', note: 'I teach the kids class then', coach: 'Sensei Arjun Mehta' })]);
  });

  it('a cancelled session stays on the timetable, struck, with its reason', async () => {
    const [next] = (await timetableFor(db, { dojoId: DOJO, days: 28 })).filter((w) => w.className === 'Online kata');
    await cancelClassSession(db, ctx(), next.sessionId, 'Dojo closed for the state championship');
    const [after] = (await timetableFor(db, { dojoId: DOJO, days: 28 })).filter((w) => w.sessionId === next.sessionId);
    expect(after).toMatchObject({ status: 'cancelled', cancelledReason: 'Dojo closed for the state championship' });
  });
});

describe('the same, on WhatsApp', () => {
  const coachDesk = () => ({ members: [{ id: coachB.personId }], linked: true, staff: null, staffLinkFresh: false });
  const officeDesk = () => ({ members: [], linked: true, staff: office, staffLinkFresh: true });

  it('the commands are not swallowed by the member menu', () => {
    for (const t of ['TEACH', 'accept 12', 'Decline 12 travelling', 'A7', 'ASSIGN MMAKF-CLS-2026-000001 MMAKF-MEM-2026-000002', 'CANCEL 5 rain']) {
      expect(intentOf(t)).toBe('menu');
    }
  });

  it('the super admin lists the week, asks a coach and cancels a class', async () => {
    const week = await teachingCommand(db, officeDesk(), 'A7');
    expect(week).toMatch(/Kids beginners/);
    expect(week).toMatch(/Sensei Arjun Mehta/);
    const kata = (await classesOverview(db, office)).find((c: any) => c.name === 'Online kata');
    const [b] = await db.select().from(s.persons).where(eq(s.persons.id, coachB.personId));
    const asked = await teachingCommand(db, officeDesk(), `ASSIGN ${kata.code} ${b.federationId}`);
    expect(asked).toMatch(/^Asked: Online kata/);
    // A member who is not staff gets the refusal, not the timetable.
    expect(await teachingCommand(db, coachDesk(), 'A7')).toMatch(/office desk is for federation staff/);
  });

  it('the coach sees the request with TEACH and accepts with ACCEPT n', async () => {
    const list = await teachingCommand(db, coachDesk(), 'teach');
    const id = /ACCEPT (\d+)/.exec(list!)![1];
    expect(list).toMatch(/Online kata/);
    const reply = await teachingCommand(db, coachDesk(), `ACCEPT ${id}`);
    expect(reply).toMatch(/you teach Online kata/);
    const rows = (await timetableFor(db, { dojoId: DOJO, days: 28 })).filter((w) => w.className === 'Online kata' && w.status !== 'cancelled');
    expect(rows.every((w) => w.coach === 'Sensei Beena Rao')).toBe(true);
    // Unlinked numbers cannot answer.
    expect(await teachingCommand(db, { ...coachDesk(), linked: false }, `DECLINE ${id}`)).toMatch(/linked to your MMAKF account/);
  });

  it('CANCEL needs a reason and is refused to non-staff', async () => {
    const [row] = (await timetableFor(db, { dojoId: DOJO, days: 28 })).filter((w) => w.className === 'Kids beginners' && w.status !== 'cancelled');
    expect(await teachingCommand(db, coachDesk(), `CANCEL ${row.sessionId} sick`)).toMatch(/office desk/);
    expect(await teachingCommand(db, officeDesk(), `CANCEL ${row.sessionId} Coach unwell, class resumes Thursday`)).toMatch(/^Cancelled session/);
    const [after] = await db.select().from(sch.classSessions).where(and(eq(sch.classSessions.id, row.sessionId)));
    expect(after.status).toBe('cancelled');
  });

  it('plain text that is not a teaching command is left to the menu', async () => {
    expect(await teachingCommand(db, coachDesk(), 'hello')).toBeNull();
  });
});
