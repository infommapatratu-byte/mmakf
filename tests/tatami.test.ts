// The schedule engine, the tatami registry, Tatami OS boards and the control
// room (docs/MASTER-TRACKER.md SCH-01, TAT-01, TAT-02).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { createPerson } from '../src/db/federation';
import { generateDraw, publishDraw } from '../src/db/draws';
import { transitionMatch } from '../src/db/matches';
import { planSchedule, boardFrom, registerTatami, setTatamiStatus, previewSchedule, applySchedule, tatamiBoard, controlRoom } from '../src/db/tatami';
import type { Principal } from '../src/lib/rbac';

const national: Principal = { userId: 1, label: 'office', bindings: [{ role: 'FEDERATION_ADMIN', scopeType: 'national', scopeId: null }] };
const ctx = { principal: national, reason: 'test' } as any;
const T0 = new Date('2027-02-06T03:30:00Z');
const settings = { startAt: T0, minutes: { kumite: 4, kata: 5 }, changeoverMinutes: 1, categoryBreakMinutes: 5, restMinutes: 10 };
const bout = (id: number, categoryId: number, roundOrder: number, red: number | null, blue: number | null, discipline = 'kumite') =>
  ({ id, matchNo: `M${id}`, categoryId, discipline, roundOrder, status: 'scheduled', redEntryId: red, blueEntryId: blue });

describe('planSchedule', () => {
  it('keeps each category on one tatami, in round order, and balances the load', () => {
    const bouts = [bout(1, 10, 1, 1, 2), bout(2, 10, 1, 3, 4), bout(3, 10, 2, null, null), bout(4, 20, 1, 5, 6, 'kata'), bout(5, 30, 1, 7, 8)];
    const { plan, conflicts } = planSchedule(bouts, ['T1', 'T2'], settings, new Map());
    const where = (id: number) => plan.find((p) => p.matchId === id)!;
    expect(new Set([1, 2, 3].map((id) => where(id).tatami)).size).toBe(1);
    expect(where(3).startAt.getTime()).toBeGreaterThan(where(2).startAt.getTime());
    expect(where(1).startAt).toEqual(T0);
    // The longest category goes first; the next one to the other, free tatami.
    expect(where(4).tatami).not.toBe(where(1).tatami);
    expect(conflicts).toEqual([]);
  });

  it('reports an athlete due on two tatamis at once, and a short rest, before anything is saved', () => {
    // Person 100 is in category 10 (entry 1) and category 20 (entry 9).
    const people = new Map([[1, [100]], [9, [100]]]);
    const { conflicts } = planSchedule([bout(1, 10, 1, 1, 2), bout(4, 20, 1, 9, 6)], ['T1', 'T2'], settings, people);
    expect(conflicts[0]).toMatchObject({ kind: 'athlete_overlap', personId: 100 });
    const one = planSchedule([bout(1, 10, 1, 1, 2), bout(4, 20, 1, 9, 6)], ['T1'], settings, people);
    expect(one.conflicts[0]).toMatchObject({ kind: 'short_rest', personId: 100 });
  });

  it('assumes no duration', () => {
    expect(() => planSchedule([bout(1, 10, 1, 1, 2, 'team_kumite')], ['T1'], settings, new Map())).toThrow(/team kumite bout takes/);
    expect(() => planSchedule([bout(1, 10, 1, 1, 2)], [], settings, new Map())).toThrow(/Register at least one tatami/);
  });
});

describe('boardFrom', () => {
  it('shows the bout on the mat, the next two and how late it runs', () => {
    const at = (min: number) => new Date(T0.getTime() + min * 60_000);
    const b = (id: number, status: string, min: number) => ({ id, matchNo: `M${id}`, status, scheduledAt: at(min) });
    const board = boardFrom([b(1, 'completed', 0), b(2, 'called', 5), b(3, 'scheduled', 10), b(4, 'scheduled', 15), b(5, 'scheduled', 20)], at(17));
    expect(board.current.id).toBe(2);
    expect(board.next.id).toBe(3);
    expect(board.following.id).toBe(4);
    expect(board.queue.map((x: any) => x.id)).toEqual([5]);
    expect(board.lateMinutes).toBe(12);
    expect(board.done).toBe(1);
  });
});

describe('the registry, applying a schedule and the control room', () => {
  let db: any;
  beforeAll(async () => {
    const client = new PGlite();
    db = drizzle(client, { schema: s });
    for (const f of readdirSync('drizzle').filter((x) => x.endsWith('.sql')).sort()) {
      for (const st of readFileSync(`drizzle/${f}`, 'utf8').split('--> statement-breakpoint')) if (st.trim()) await client.exec(st.trim());
    }
  }, 120_000);

  it('plans, applies, leaves a started bout alone, and shows every tatami', async () => {
    const [st] = await db.insert(s.stateUnits).values({ code: 'ST-T', state: 'Jharkhand', name: 'JH', status: 'active' }).returning();
    const [dj] = await db.insert(s.dojos).values({ code: 'DJ-T', name: 'Dojo', stateUnitId: st.id, status: 'active' }).returning();
    const [ev] = await db.insert(s.competitionEvents).values({ code: 'MMAKF-EVT-2027-000900', title: 'NKL', kind: 'national_championship', status: 'check_in', startsOn: '2027-02-06', stateUnitId: st.id }).returning();
    const [cat] = await db.insert(s.eventCategories).values({ eventId: ev.id, code: 'K75', label: 'Kumite −75', discipline: 'kumite', drawFormat: 'single_elimination' }).returning();
    for (let i = 0; i < 4; i++) {
      const p = await createPerson(db, ctx, { fullName: `Fighter ${i}`, stateUnitId: st.id, dojoId: dj.id } as any);
      await db.insert(s.eventEntries).values({ entryNo: `MMAKF-ENT-2027-0009${i}0`, eventId: ev.id, categoryId: cat.id, personId: p.id, dojoId: dj.id, stateUnitId: st.id, status: 'confirmed' });
    }
    const { draw } = await generateDraw(db, ctx, { categoryId: cat.id, seed: 'tatami' });
    await publishDraw(db, ctx, draw.id);
    await registerTatami(db, ctx, { eventId: ev.id, code: 't1', name: 'Tatami 1' });
    await expect(registerTatami(db, ctx, { eventId: ev.id, code: 'T1', name: 'Again' })).rejects.toThrow(/already registered/);
    const preview = await previewSchedule(db, national, ev.id, settings);
    expect(preview.plan.length).toBe(3);
    const applied = await applySchedule(db, ctx, { eventId: ev.id, settings });
    expect(applied.changed).toBe(3);
    const ms = await db.select().from(s.matches).where(eq(s.matches.eventId, ev.id));
    expect(ms.every((m: any) => m.mat === 'T1' && m.scheduledAt)).toBe(true);
    // Call the first bout; a new schedule leaves it where it is.
    const first = ms.sort((a: any, b: any) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt))[0];
    await transitionMatch(db, ctx, { matchId: first.id, to: 'called' });
    await registerTatami(db, ctx, { eventId: ev.id, code: 'T2', name: 'Tatami 2' });
    await applySchedule(db, ctx, { eventId: ev.id, settings: { ...settings, startAt: new Date(T0.getTime() + 3600e3) } });
    const [still] = await db.select().from(s.matches).where(eq(s.matches.id, first.id));
    expect(+new Date(still.scheduledAt)).toBe(+new Date(first.scheduledAt));
    const board = await tatamiBoard(db, national, ev.id, 'T1', new Date(+new Date(first.scheduledAt) + 15 * 60_000));
    expect(board.current.id).toBe(first.id);
    expect(board.lateMinutes).toBe(15);
    const [t2] = await db.select().from(s.tatamis).where(eq(s.tatamis.code, 'T2'));
    await expect(setTatamiStatus(db, ctx, { tatamiId: t2.id, status: 'paused' })).rejects.toThrow(/Say why/);
    await setTatamiStatus(db, ctx, { tatamiId: t2.id, status: 'paused', reason: 'Mat repair' });
    const room = await controlRoom(db, national, ev.id);
    expect(room.totals).toMatchObject({ bouts: 3, completed: 0, remaining: 3, activeTatamis: 1 });
    expect(room.tatamis.find((t) => t.code === 'T2')).toMatchObject({ status: 'paused', statusReason: 'Mat repair' });
  });
});
