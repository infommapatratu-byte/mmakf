// What to suggest, and how few. Owner, 25 November 2026: "in dresses there is a
// lot of cluttered and messy recommendation; putting every recommendation
// leads to frustration. It should be built on the user's own activity, and be
// more intelligent."
//
// One ranked list, never several competing rails, and short: four at most,
// no more than two from one category, nothing the person already has in the
// basket, has saved, or has just looked at (those have their own places).
//
// A candidate's score is the strength of why it is suggested — a pairing the
// federation curated, how often it is bought in the same order, a kit that
// completes the item — plus what this browser did: items it looked at
// recently count more than ones it looked at long ago, items it saved or put
// in the basket count more than a glance, and a category it keeps returning to
// counts a little. The history is the browser's own (src/lib/shop-track.ts):
// nothing about the person leaves the device, and "Keep my shop activity
// private" switches all of it off.

export interface Candidate {
  key: string;
  category: string;
  /** How strong the reason is on its own: curated 5, bought together 2 + n, completes the kit 3. */
  base: number;
  why: string;
  /** The items (by key) this candidate goes with, for the history to strengthen. */
  from?: string[];
}

export interface History {
  /** Most recent first. */
  viewed: string[];
  saved: string[];
  basket: string[];
  /** The category of each key the history mentions. */
  categoryOf?: Record<string, string>;
}

export const SHOW_AT_MOST = 4;
const PER_CATEGORY = 2;

/** Merge duplicate candidates (the same item suggested for several reasons): strongest reason, summed strength. */
export function mergeCandidates(list: Candidate[]): Candidate[] {
  const out = new Map<string, Candidate>();
  for (const c of list) {
    const had = out.get(c.key);
    if (!had) { out.set(c.key, { ...c, from: [...(c.from ?? [])] }); continue; }
    had.from = [...new Set([...(had.from ?? []), ...(c.from ?? [])])];
    if (c.base > had.base) { had.why = c.why; }
    had.base = Math.max(had.base, c.base) + Math.min(had.base, c.base) / 2;
  }
  return [...out.values()];
}

export function rankSuggestions(candidates: Candidate[], history: History = { viewed: [], saved: [], basket: [] }, limit = SHOW_AT_MOST): Candidate[] {
  const exclude = new Set([...history.viewed.slice(0, 3), ...history.saved, ...history.basket]);
  // Recency: the latest view weighs 1, then 1/2, 1/3…; a save 1.5; a basket line 2.
  const weight = new Map<string, number>();
  history.viewed.forEach((k, i) => weight.set(k, (weight.get(k) ?? 0) + 1 / (i + 1)));
  for (const k of history.saved) weight.set(k, (weight.get(k) ?? 0) + 1.5);
  for (const k of history.basket) weight.set(k, (weight.get(k) ?? 0) + 2);
  const affinity = new Map<string, number>();
  for (const [k, w] of weight) {
    const cat = history.categoryOf?.[k];
    if (cat) affinity.set(cat, (affinity.get(cat) ?? 0) + w);
  }
  const scored = mergeCandidates(candidates)
    .filter((c) => !exclude.has(c.key))
    .map((c) => ({ c, score: c.base + (c.from ?? []).reduce((n, k) => n + (weight.get(k) ?? 0), 0) + 0.3 * (affinity.get(c.category) ?? 0) }))
    .sort((a, b) => b.score - a.score || a.c.key.localeCompare(b.c.key));
  const perCat = new Map<string, number>();
  const out: Candidate[] = [];
  for (const { c } of scored) {
    if ((perCat.get(c.category) ?? 0) >= PER_CATEGORY) continue;
    perCat.set(c.category, (perCat.get(c.category) ?? 0) + 1);
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}
