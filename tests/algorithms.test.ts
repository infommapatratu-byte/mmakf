// src/lib/algorithms.ts — the standard methods, held to their definitions.
import { describe, it, expect } from 'vitest';
import { tokenize, stem, Bm25Index, bestSnippet, allocateRooms, roomGroup, allocateVehicles, holtForecast, bayesianAverage } from '../src/lib/algorithms';

describe('text', () => {
  it('folds case and macrons, drops stop words and stems lightly', () => {
    expect(tokenize('The Gyaku-Zuki and Gōjū-ryū kicks')).toEqual(['gyaku', 'zuki', 'goju', 'ryu', 'kick']);
    expect(stem('kicking')).toBe('kick');
    expect(stem('class')).toBe('class');
    expect(stem('punches')).toBe('punch');
  });
});

describe('BM25', () => {
  const idx = new Bm25Index([
    { id: 'gyaku', fields: { title: 'Gyaku-zuki', body: 'The reverse punch, thrown from the rear hand with hip rotation.' } },
    { id: 'oi', fields: { title: 'Oi-zuki', body: 'The lunge punch, thrown from the same side as the stepping leg.' } },
    { id: 'mae', fields: { title: 'Mae-geri', body: 'The front kick, snapped or thrust from the knee.' } },
    { id: 'heian', fields: { title: 'Heian Shodan', body: 'The first kata of the Heian series. It contains oi-zuki and gedan-barai.' } },
  ], { title: 3 });

  it('ranks the document whose title matches above one that only mentions it', () => {
    const hits = idx.search('oi zuki punch');
    expect(hits[0].id).toBe('oi');
    expect(hits.map((h) => h.id)).toContain('heian');
  });

  it('gives a rarer term more weight than a common one, and nothing for no match', () => {
    expect(idx.idf('kata')).toBeGreaterThan(idx.idf('punch'));
    expect(idx.search('tennis racket')).toEqual([]);
  });

  it('picks the sentence that answers the query as the snippet', () => {
    expect(bestSnippet('The first kata. It contains oi-zuki and gedan-barai. It ends facing front.', 'gedan barai')).toBe('It contains oi-zuki and gedan-barai.');
  });
});

describe('rooming: best-fit decreasing under constraint groups', () => {
  const m = (id: number, gender: string | null, age: number | null, role = 'athlete') => ({ id, name: `P${id}`, gender, age, role });

  it('never puts a minor with an adult, or girls with boys, and wastes as few beds as it can', () => {
    const members = [m(1, 'female', 15), m(2, 'female', 16), m(3, 'female', 14), m(4, 'male', 15), m(5, 'male', 16), m(6, 'male', 40, 'coach'), m(7, 'female', 35, 'coach')];
    const rooms = [{ key: 'a', beds: 3, label: 'A' }, { key: 'b', beds: 2, label: 'B' }, { key: 'c', beds: 1, label: 'C' }, { key: 'd', beds: 1, label: 'D' }];
    const plan = allocateRooms(members, rooms);
    expect(plan.unplaced).toEqual([]);
    for (const r of plan.rooms) expect(new Set(r.members.map(roomGroup)).size).toBe(1);
    const girls = plan.rooms.find((r) => r.members.some((x) => x.id === 1))!;
    expect(girls.beds).toBe(3); // the three girls fill the triple exactly
    const boys = plan.rooms.find((r) => r.members.some((x) => x.id === 4))!;
    expect(boys.beds).toBe(2);
  });

  it('says who could not be placed rather than squeezing them in', () => {
    const plan = allocateRooms([m(1, 'male', 20), m(2, 'female', 20), m(3, 'male', 16)], [{ key: 'a', beds: 3, label: 'A' }]);
    expect(plan.rooms).toHaveLength(1);
    expect(plan.unplaced.length).toBe(2);
    expect(plan.unplaced[0].reason).toMatch(/Not enough rooms/);
  });

  it('rooms a person of unrecorded gender alone, for someone to decide', () => {
    expect(roomGroup(m(9, null, 20))).not.toBe(roomGroup(m(10, null, 20)));
  });
});

describe('vehicles: first-fit decreasing with splitting', () => {
  it('fills shared vehicles per slot and splits a group no vehicle can hold', () => {
    const plan = allocateVehicles(
      [{ id: 1, people: 30, slot: 'a' }, { id: 2, people: 10, slot: 'a' }, { id: 3, people: 60, slot: 'b' }],
      [{ id: 11, seats: 40, label: 'Bus' }, { id: 12, seats: 45, label: 'Bus 2' }, { id: 13, seats: 7, label: 'Van' }],
    );
    const slotA = plan.trips.filter((t) => t.slot === 'a');
    expect(slotA).toHaveLength(1);
    expect(slotA[0]).toMatchObject({ vehicleId: 11, seatsUsed: 40 });
    const slotB = plan.trips.filter((t) => t.slot === 'b');
    expect(slotB.reduce((s, t) => s + t.seatsUsed, 0) + plan.unplaced.reduce((s, u) => s + u.people, 0)).toBe(60);
    expect(plan.unplaced.reduce((s, u) => s + u.people, 0)).toBe(8);
  });
});

describe("Holt's linear exponential smoothing", () => {
  it('follows a straight line exactly', () => {
    const f = holtForecast([10, 12, 14, 16, 18, 20], 3);
    expect(f.next.map((x) => Math.round(x))).toEqual([22, 24, 26]);
    expect(f.mae!).toBeLessThan(0.01);
  });
  it('is flat and says so when the history is too short, and never forecasts below zero', () => {
    expect(holtForecast([3, 5], 2)).toMatchObject({ next: [4, 4], mae: null });
    expect(Math.min(...holtForecast([9, 6, 3, 1, 0, 0], 4).next)).toBeGreaterThanOrEqual(0);
  });
});

describe('Bayesian average', () => {
  it('does not let one five-star review outrank many good ones, and invents nothing without ratings', () => {
    expect(bayesianAverage([5])!).toBeLessThan(bayesianAverage(Array(40).fill(4.6))!);
    expect(bayesianAverage([])).toBeNull();
  });
});
