// The algorithms behind search, rooming, transport, forecasting and ranking.
//
// Owner, 28 November 2026: "build … understanding the best existing algorithm".
// Each is a standard, well-understood method, implemented small and pure so it
// can be tested exactly and run anywhere — on the server or, where that is the
// better place, in the browser:
//
//   · Okapi BM25 (Robertson & Spärck Jones) with per-field weights — the ranking
//     function behind Lucene, Elasticsearch and most search engines.
//   · Best-fit decreasing bin packing under constraint groups — rooming lists:
//     same gender, minors never with adults, fewest beds wasted.
//   · First-fit decreasing bin packing with splitting — seats in vehicles.
//   · Holt's linear exponential smoothing (double exponential smoothing), its two
//     parameters chosen by grid search on one-step-ahead squared error — the
//     standard short-series forecaster.
//   · The Bayesian average — ranking by ratings without rewarding a single
//     five-star review over many good ones.

// ─── Text ───────────────────────────────────────────────────────────────────

const STOP = new Set('a an and are as at be but by for from has have how i if in into is it its me my no not of on or our so than that the their them then there these they this to was we what when where which who why will with you your'.split(' '));

/** Lower-case, strip accents and macrons (ō → o), split on non-letters, drop stop words, light stemming. */
export function tokenize(text: string): string[] {
  const plain = String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const out: string[] = [];
  for (const raw of plain.split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/** A light suffix stripper: enough that "kicks"/"kicking"/"kicked" meet, never so much that words collide. */
export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('es') && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

// ─── BM25 ───────────────────────────────────────────────────────────────────

export interface SearchDoc {
  id: string;
  /** Field name → text. Every field is weighted by `weights` (default 1). */
  fields: Record<string, string>;
}

export interface SearchHit {
  id: string;
  score: number;
  matched: string[];
}

/**
 * BM25F-style index: each field's term frequency is weighted, then the usual
 * BM25 saturation and length normalisation apply to the combined document.
 * k1 = 1.2, b = 0.75 are the textbook defaults.
 */
export class Bm25Index {
  private docs: Array<{ id: string; tf: Map<string, number>; len: number }> = [];
  private df = new Map<string, number>();
  private avgLen = 0;

  constructor(docs: SearchDoc[], private weights: Record<string, number> = {}, private k1 = 1.2, private b = 0.75) {
    let total = 0;
    for (const d of docs) {
      const tf = new Map<string, number>();
      let len = 0;
      for (const [field, text] of Object.entries(d.fields)) {
        const w = this.weights[field] ?? 1;
        for (const t of tokenize(text)) {
          tf.set(t, (tf.get(t) ?? 0) + w);
          len += w;
        }
      }
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ id: d.id, tf, len });
      total += len;
    }
    this.avgLen = this.docs.length ? total / this.docs.length : 0;
  }

  get size(): number { return this.docs.length; }

  /** Robertson–Spärck Jones IDF with the +1 that keeps it positive for common terms. */
  idf(term: string): number {
    const n = this.df.get(term) ?? 0;
    return Math.log(1 + (this.docs.length - n + 0.5) / (n + 0.5));
  }

  search(query: string, limit = 10, minScore = 0): SearchHit[] {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length) return [];
    const hits: SearchHit[] = [];
    for (const d of this.docs) {
      let score = 0;
      const matched: string[] = [];
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        matched.push(t);
        const norm = 1 - this.b + this.b * (d.len / (this.avgLen || 1));
        score += this.idf(t) * ((f * (this.k1 + 1)) / (f + this.k1 * norm));
      }
      if (score > minScore) hits.push({ id: d.id, score, matched });
    }
    return hits.sort((x, y) => y.score - x.score || x.id.localeCompare(y.id)).slice(0, limit);
  }
}

/** The sentence of `text` that best matches the query, for a result snippet. */
export function bestSnippet(text: string, query: string, max = 220): string {
  const q = new Set(tokenize(query));
  const sentences = String(text ?? '').split(/(?<=[.!?])\s+/).filter(Boolean);
  let best = sentences[0] ?? '';
  let bestScore = -1;
  for (const s of sentences) {
    const score = tokenize(s).filter((t) => q.has(t)).length;
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best.length > max ? best.slice(0, max - 1).trimEnd() + '…' : best;
}

// ─── Rooming: best-fit decreasing under constraint groups ──────────────────

export interface RoomMember { id: number; name: string; gender: string | null; age: number | null; role: string }
export interface RoomSlot { key: string; beds: number; label: string }
export interface RoomPlan {
  rooms: Array<{ key: string; label: string; beds: number; group: string; members: RoomMember[] }>;
  unplaced: Array<{ member: RoomMember; reason: string }>;
}

/** Who may share: same gender; under-18s only with under-18s. Unknown gender rooms alone, for a person to decide. */
export function roomGroup(m: RoomMember): string {
  const g = (m.gender ?? '').toLowerCase();
  const gender = g === 'male' || g === 'female' ? g : `unknown-${m.id}`;
  const minor = m.age !== null && m.age < 18 ? 'minor' : 'adult';
  return `${gender}:${minor}`;
}

/**
 * Allocate members to rooms. Groups are filled largest first; for each group
 * the next room chosen is the one whose beds fit the people still to place
 * most closely (best fit), so beds are not wasted where a smaller room would
 * do. People of one group never share a room with another group.
 */
export function allocateRooms(members: RoomMember[], slots: RoomSlot[]): RoomPlan {
  const free = [...slots].sort((a, b) => b.beds - a.beds || a.key.localeCompare(b.key));
  const groups = new Map<string, RoomMember[]>();
  for (const m of members) {
    const g = roomGroup(m);
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  const order = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const plan: RoomPlan = { rooms: [], unplaced: [] };
  const roleRank = (r: string) => ({ athlete: 0, coach: 1, team_manager: 2, official: 3, medical: 4 } as Record<string, number>)[r] ?? 5;
  for (const [group, people] of order) {
    const queue = [...people].sort((a, b) => roleRank(a.role) - roleRank(b.role) || a.name.localeCompare(b.name));
    while (queue.length) {
      const need = queue.length;
      if (!free.length) {
        for (const m of queue.splice(0)) plan.unplaced.push({ member: m, reason: 'Not enough rooms reserved.' });
        break;
      }
      // Best fit: an exact fit; else the largest room not bigger than the need; else the smallest bigger one.
      let idx = free.findIndex((r) => r.beds === need);
      if (idx < 0) idx = free.findIndex((r) => r.beds < need);
      if (idx < 0) {
        let smallest = -1;
        free.forEach((r, i) => { if (r.beds >= need && (smallest < 0 || r.beds < free[smallest].beds)) smallest = i; });
        idx = smallest;
      }
      const [room] = free.splice(idx, 1);
      plan.rooms.push({ key: room.key, label: room.label, beds: room.beds, group, members: queue.splice(0, room.beds) });
    }
  }
  return plan;
}

// ─── Vehicles: first-fit decreasing, splitting what no vehicle can hold ────

export interface TripRequest { id: number; people: number; slot: string }
export interface Vehicle { id: number; seats: number; label: string }
export interface TripPlan {
  trips: Array<{ vehicleId: number; slot: string; seatsUsed: number; loads: Array<{ requestId: number; people: number }> }>;
  unplaced: Array<{ requestId: number; people: number }>;
}

/**
 * Pack each slot's requests (same date, time and route) into vehicles. Requests
 * go largest first into the first vehicle already on that slot with room; else
 * the smallest free vehicle that takes them whole; else the largest free
 * vehicle, and the rest of the group continues in the next. A vehicle serves
 * one slot here; reuse across slots is the operator's call.
 */
export function allocateVehicles(requests: TripRequest[], vehicles: Vehicle[]): TripPlan {
  const free = [...vehicles].sort((a, b) => a.seats - b.seats || a.id - b.id);
  const plan: TripPlan = { trips: [], unplaced: [] };
  const slots = [...new Set(requests.map((r) => r.slot))].sort();
  for (const slot of slots) {
    const open: TripPlan['trips'] = [];
    const reqs = requests.filter((r) => r.slot === slot).sort((a, b) => b.people - a.people || a.id - b.id);
    for (const r of reqs) {
      let left = r.people;
      while (left > 0) {
        const trip = open.find((t) => (vehicles.find((v) => v.id === t.vehicleId)!.seats - t.seatsUsed) >= left);
        if (trip) { trip.loads.push({ requestId: r.id, people: left }); trip.seatsUsed += left; left = 0; break; }
        if (!free.length) { plan.unplaced.push({ requestId: r.id, people: left }); break; }
        let i = free.findIndex((v) => v.seats >= left);
        if (i < 0) i = free.length - 1;
        const [v] = free.splice(i, 1);
        const take = Math.min(left, v.seats);
        open.push({ vehicleId: v.id, slot, seatsUsed: take, loads: [{ requestId: r.id, people: take }] });
        left -= take;
      }
    }
    plan.trips.push(...open);
  }
  return plan;
}

// ─── Forecasting: Holt's linear exponential smoothing ─────────────────────

export interface Forecast { level: number; trend: number; alpha: number; beta: number; next: number[]; mae: number | null }

/**
 * Holt's method. With fewer than four points there is no trend to learn, so the
 * forecast is the mean, honestly flat. Parameters are chosen on a grid by the
 * one-step-ahead squared error over the history; never below zero.
 */
export function holtForecast(series: number[], horizon = 4): Forecast {
  const y = series.map((v) => (Number.isFinite(v) ? v : 0));
  if (y.length < 4) {
    const mean = y.length ? y.reduce((a, b) => a + b, 0) / y.length : 0;
    return { level: mean, trend: 0, alpha: 1, beta: 0, next: Array(horizon).fill(Math.max(0, mean)), mae: null };
  }
  let best: { sse: number; alpha: number; beta: number; level: number; trend: number; abs: number } | null = null;
  for (let a = 1; a <= 9; a++) for (let bb = 1; bb <= 9; bb++) {
    const alpha = a / 10, beta = bb / 10;
    let level = y[0], trend = y[1] - y[0], sse = 0, abs = 0;
    for (let t = 1; t < y.length; t++) {
      const forecast = level + trend;
      const err = y[t] - forecast;
      sse += err * err; abs += Math.abs(err);
      const prevLevel = level;
      level = alpha * y[t] + (1 - alpha) * (level + trend);
      trend = beta * (level - prevLevel) + (1 - beta) * trend;
    }
    if (!best || sse < best.sse) best = { sse, alpha, beta, level, trend, abs };
  }
  const b2 = best!;
  return {
    level: b2.level, trend: b2.trend, alpha: b2.alpha, beta: b2.beta,
    next: Array.from({ length: horizon }, (_, h) => Math.max(0, b2.level + (h + 1) * b2.trend)),
    mae: b2.abs / (y.length - 1),
  };
}

// ─── Ranking ────────────────────────────────────────────────────────────────

/**
 * The Bayesian average: (C·m + Σ ratings) / (C + n). With few ratings it stays
 * near the prior m; with many it approaches the true mean. C = 5, m = 3.5 on a
 * 1–5 scale. No ratings → null, never an invented score.
 */
export function bayesianAverage(ratings: number[], prior = 3.5, weight = 5): number | null {
  if (!ratings.length) return null;
  const sum = ratings.reduce((a, b) => a + b, 0);
  return (weight * prior + sum) / (weight + ratings.length);
}
