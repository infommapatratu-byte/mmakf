// The encyclopaedia's search, and the support assistant's knowledge.
//
// BM25 (src/lib/algorithms.ts) over every PUBLISHED page of the Shotokan
// library: techniques, kata, kumite concepts and systems, and the terminology.
// The index is built once per server instance from data already in the code —
// no database, no service, no cost per query beyond the arithmetic.
//
// Only published library content is indexed. Nothing here writes an answer:
// a result is a page that exists, with the sentence on it that matched.

import { Bm25Index, bestSnippet, tokenize, type SearchDoc } from './algorithms';
import { TECHNIQUES, CONCEPTS, SYSTEMS, allTerms } from '@/data/shotokan';
import { KATA } from '@/data/kata';

export type LibraryKind = 'technique' | 'kata' | 'kumite' | 'system' | 'term';

export interface LibraryEntry {
  id: string;
  kind: LibraryKind;
  title: string;
  subtitle: string;
  href: string;
  /** The page's own text, for snippets. */
  text: string;
  /** For the A–Z index. */
  letter: string;
}

export const KIND_LABEL: Record<LibraryKind, string> = {
  technique: 'Technique', kata: 'Kata', kumite: 'Kumite', system: 'Kumite system', term: 'Term',
};

let cache: { entries: LibraryEntry[]; index: Bm25Index; byId: Map<string, LibraryEntry> } | null = null;

function build() {
  const entries: LibraryEntry[] = [];
  const docs: SearchDoc[] = [];
  const add = (e: LibraryEntry, titleText: string) => {
    entries.push(e);
    docs.push({ id: e.id, fields: { title: titleText, body: e.text } });
  };
  for (const t of TECHNIQUES) {
    add({
      id: `technique:${t.slug}`, kind: 'technique', title: t.name, subtitle: t.english, href: `/shotokan/techniques/${t.slug}`,
      text: [t.summary, t.application, ...t.principles, ...t.commonErrors.map((f) => `${f.error} ${f.why} ${f.fix}`)].join(' '),
      letter: t.name[0].toUpperCase(),
    }, [t.name, t.english, ...(t.aliases ?? [])].join(' '));
  }
  for (const k of KATA) {
    add({
      id: `kata:${k.slug}`, kind: 'kata', title: k.name, subtitle: k.meaning, href: `/kata/${k.slug}`,
      text: [k.character, ...k.develops, k.note ?? ''].join(' '), letter: k.name[0].toUpperCase(),
    }, [k.name, k.meaning, k.formerName ?? '', 'kata'].join(' '));
  }
  for (const c of CONCEPTS) {
    add({ id: `kumite:${c.slug}`, kind: 'kumite', title: c.name, subtitle: c.english, href: `/shotokan/kumite/${c.slug}`, text: c.summary, letter: c.name[0].toUpperCase() }, [c.name, c.english, 'kumite'].join(' '));
  }
  for (const s of SYSTEMS) {
    add({ id: `system:${s.slug}`, kind: 'system', title: s.name, subtitle: s.english, href: `/shotokan/kumite/${s.slug}`, text: s.summary, letter: s.name[0].toUpperCase() }, [s.name, s.english, 'kumite'].join(' '));
  }
  for (const t of allTerms()) {
    add({ id: `term:${t.key}`, kind: 'term', title: t.romaji, subtitle: t.english, href: `/shotokan/terminology#${t.key}`, text: t.explain, letter: t.romaji[0].toUpperCase() }, [t.romaji, t.english].join(' '));
  }
  const index = new Bm25Index(docs, { title: 3, body: 1 });
  return { entries, index, byId: new Map(entries.map((e) => [e.id, e])) };
}

function library() {
  if (!cache) cache = build();
  return cache;
}

export interface LibraryHit extends LibraryEntry {
  score: number;
  snippet: string;
}

/** Ranked library pages for a query, each with the sentence that matched. */
export function searchLibrary(query: string, limit = 12, minScore = 0): LibraryHit[] {
  const { index, byId } = library();
  return index.search(String(query ?? '').slice(0, 300), limit, minScore).map((h) => {
    const e = byId.get(h.id)!;
    return { ...e, score: h.score, snippet: bestSnippet(e.text, query) };
  });
}

/** Every entry, alphabetically, for the A–Z index. */
export function libraryEntries(): LibraryEntry[] {
  return [...library().entries].sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Pages that may answer a support question, or nothing. The bar is set so a
 * stray word does not produce a suggestion: a match must carry real weight.
 */
export function suggestPages(subject: string, body = '', limit = 3): LibraryHit[] {
  const q = `${subject} ${subject} ${body}`;
  const asked = new Set(tokenize(subject));
  const seen = new Set<string>();
  const hits = searchLibrary(q, 20, 3);
  const top = hits[0]?.score ?? 0;
  // A page is suggested only when the SUBJECT names it — its name or English
  // name — and it scores close to the best match, so a common word in the
  // message never produces a suggestion on its own.
  return hits.filter((h) => {
    const named = tokenize(`${h.title} ${h.subtitle}`).some((t) => asked.has(t));
    if (!named || h.score < top * 0.5 || seen.has(h.title.toLowerCase())) return false;
    seen.add(h.title.toLowerCase());
    return true;
  }).slice(0, limit);
}
