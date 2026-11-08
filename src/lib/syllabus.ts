// Where a technique, a kata or a kumite form sits in MMAKF's grading syllabus.
//
// The federation's syllabus is published on /belt-system from the content store
// (key `syllabus`): for each examination, White → Yellow up to 1st Kyu →
// Shodan, the kihon, the kata and the kumite it names. The technical library
// used to say "MMAKF has not published its grading syllabus" on every page; it
// had, and this module reads it.
//
// HOW A PLACEMENT IS FOUND. Each syllabus cell is split into its items
// ("Kiba-dachi · empi strikes · mawashi-geri" → three items; "yoko-geri keage &
// kekomi" → two). A record matches an item when one of its names or aliases is
// the item, or is contained in it with only plain words left over ("empi" in
// "empi strikes", "mae-geri" in "mae-geri combinations") — never another
// technique word, so "shuto" does not match "shuto-uke". The FIRST examination
// that names it is where it enters the syllabus.
//
// WHAT IS SAID WHEN NOTHING NAMES IT. Only what the syllabus itself says: the
// Shodan examination takes the complete kihon syllabus, so an unnamed technique
// is examined there at the latest; it takes a tokui (chosen) kata, so an unnamed
// kata is studied as one; and kumite principles run through every kumite form.

import { get } from '@/lib/storage';
import { LEVELS } from '@/data/academy-catalogue';

export interface SyllabusRow { grade: string; belt: string; kihon: string; kata: string; kumite: string }
export type SyllabusColumn = 'kihon' | 'kata' | 'kumite';

export interface Placement {
  status: 'named' | 'complete-kihon' | 'tokui-kata' | 'kumite-principle' | 'unavailable';
  row: SyllabusRow | null;
  column: SyllabusColumn | null;
  /** The academy grade page of the grade that studies this examination's syllabus. */
  levelSlug: string | null;
  heading: string;
  sentence: string;
}

/** Words that name a technique or a form; an item with one left over is a different technique. */
const TECHNIQUE_WORDS = new Set([
  'uke', 'zuki', 'tsuki', 'geri', 'uchi', 'dachi', 'barai', 'harai', 'ate', 'kumite', 'kata',
  'shodan', 'nidan', 'sandan', 'yondan', 'godan', 'dai', 'sho', 'ippon', 'gohon', 'sanbon', 'jiyu',
]);

export function norm(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "Kiba-dachi · empi strikes · mawashi-geri" → items; "yoko-geri keage & kekomi" → two items. */
export function cellItems(cell: unknown): string[] {
  const out: string[] = [];
  for (const part of String(cell ?? '').split(/[·+,]/)) {
    const p = part.trim();
    if (!p) continue;
    const both = /^(.*\S)\s+(\S+)\s*&\s*(\S+)$/.exec(p);
    if (both) out.push(`${both[1]} ${both[2]}`, `${both[1]} ${both[3]}`);
    else out.push(p);
  }
  return out.map(norm).filter(Boolean);
}

export function itemMatches(item: string, term: string): boolean {
  if (!term || !item) return false;
  if (item === term) return true;
  const padded = ` ${item} `;
  if (!padded.includes(` ${term} `)) return false;
  const leftover = padded.replace(` ${term} `, ' ').trim().split(/\s+/).filter(Boolean);
  return !leftover.some((w) => TECHNIQUE_WORDS.has(w));
}

export function firstNamed(rows: SyllabusRow[], terms: readonly string[], column: SyllabusColumn): number {
  const ts = terms.map(norm).filter(Boolean);
  for (let i = 0; i < rows.length; i++) {
    if (cellItems(rows[i]?.[column]).some((it) => ts.some((t) => itemMatches(it, t)))) return i;
  }
  return -1;
}

export async function syllabusRows(): Promise<SyllabusRow[]> {
  try {
    const rows = await get<any[]>('syllabus');
    return Array.isArray(rows) ? rows.filter((r) => r && r.grade) as SyllabusRow[] : [];
  } catch {
    return [];
  }
}

const levelFor = (row: SyllabusRow | null) => (row ? LEVELS.find((l) => l.syllabusGrade === row.grade)?.slug ?? null : null);

function named(name: string, row: SyllabusRow, column: SyllabusColumn): Placement {
  const where = column === 'kihon' ? 'kihon' : column === 'kata' ? 'kata' : 'kumite';
  return {
    status: 'named', row, column, levelSlug: levelFor(row),
    heading: `${row.grade} · ${row.belt}`,
    sentence: `${name} enters the federation's syllabus in the ${where} of the ${row.grade} examination (${row.belt}), and is kept in every grade after it.`,
  };
}

const unavailable = (name: string): Placement => ({
  status: 'unavailable', row: null, column: null, levelSlug: null,
  heading: 'The grading syllabus',
  sentence: `Where ${name} sits in grading is set out in the federation's syllabus on the belt system page.`,
});

/** A kihon technique or stance, by its name and aliases. */
export function placeTechnique(rows: SyllabusRow[], t: { name: string; aliases?: readonly string[] }): Placement {
  if (!rows.length) return unavailable(t.name);
  const i = firstNamed(rows, [t.name, ...(t.aliases ?? [])], 'kihon');
  if (i >= 0) return named(t.name, rows[i], 'kihon');
  const complete = [...rows].reverse().find((r) => /complete kihon/i.test(r.kihon)) ?? rows[rows.length - 1];
  return {
    status: 'complete-kihon', row: complete, column: 'kihon', levelSlug: levelFor(complete),
    heading: 'Part of the complete kihon',
    sentence: `${t.name} is not named at a single grade: it belongs to the complete kihon syllabus examined for ${complete.belt.split('→').pop()?.trim() || 'Shodan'} (${complete.grade}) — "${complete.kihon}".`,
  };
}

/** A kata, by its name (and former name). */
export function placeKata(rows: SyllabusRow[], k: { name: string; formerName?: string | null }): Placement {
  if (!rows.length) return unavailable(k.name);
  const i = firstNamed(rows, [k.name, k.formerName ?? ''], 'kata');
  if (i >= 0) return named(k.name, rows[i], 'kata');
  const last = [...rows].reverse().find((r) => /tokui/i.test(r.kata)) ?? rows[rows.length - 1];
  return {
    status: 'tokui-kata', row: last, column: 'kata', levelSlug: levelFor(last),
    heading: 'A black-belt kata',
    sentence: `${k.name} is not named at a kyu grade. It is studied at black belt and above, and may be presented as the tokui (chosen) kata, which the ${last.grade} examination includes.`,
  };
}

/** A kumite form or principle, by its name. */
export function placeKumite(rows: SyllabusRow[], r: { name: string; aliases?: readonly string[] }): Placement {
  if (!rows.length) return unavailable(r.name);
  const i = firstNamed(rows, [r.name, ...(r.aliases ?? [])], 'kumite');
  if (i >= 0) return named(r.name, rows[i], 'kumite');
  return {
    status: 'kumite-principle', row: null, column: 'kumite', levelSlug: null,
    heading: 'Trained in every kumite form',
    sentence: `${r.name} is a principle rather than an examined form: it runs through the whole kumite syllabus, from ${rows[0].kumite} at the first examination to ${rows[rows.length - 1].kumite} for ${rows[rows.length - 1].grade}.`,
  };
}
