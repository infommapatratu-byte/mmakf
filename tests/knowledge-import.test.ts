import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_IMPORT_FORMAT, KNOWLEDGE_IMPORT_LIMIT, validateKnowledgePack } from '../scripts/knowledge-import-lib.mjs';

const body = Array.from({ length: 28 }, (_, n) =>
  `A martial arts guide should explain this topic with concrete detail for a student. Section ${n + 1} describes the training context, names the limits of the available evidence, and directs the reader to ask a qualified instructor before choosing class equipment or competition rules.`
).join('\n\n');
const record = (over: Record<string, unknown> = {}) => ({
  slug: 'judo-beginner-guide',
  title: 'A guide to starting judo classes',
  category: 'discipline',
  summary: 'A practical, sourced guide to what a new student can expect at a judo class.',
  bodyMarkdown: body,
  rights: { basis: 'original-synthesis', statement: 'Original editorial summary; facts are cited and no source text or imagery is reproduced.' },
  references: [
    { title: 'Judo history and culture', publisher: 'International Judo Federation', url: 'https://ijf.org/page/history-and-culture/2/history' },
    { title: 'Judo techniques', publisher: 'International Judo Federation', url: 'https://judo.ijf.org/' },
  ],
  ...over,
});
const pack = (records = [record()]) => ({ format: KNOWLEDGE_IMPORT_FORMAT, packId: 'judo-starters', sourceCheckedAt: '2026-12-04', records });

describe('source-backed knowledge import', () => {
  it('accepts a substantial, cited, rights-described draft pack', () => {
    const checked = validateKnowledgePack(pack());
    expect(checked.ok).toBe(true);
    expect(checked.records).toHaveLength(1);
    expect(checked.packId).toBe('judo-starters');
  });

  it('sets a 40,000 article pack ceiling without manufacturing any entries', () => {
    expect(KNOWLEDGE_IMPORT_LIMIT).toBe(40_000);
    const checked = validateKnowledgePack(pack([record(), record({ slug: 'second-guide', title: 'A second, distinct judo guide', bodyMarkdown: `${body} Additional original analysis with fresh detail for the second guide.` })]));
    expect(checked.records).toHaveLength(2);
  });

  it('rejects thin, uncited, unlicensed and duplicate content before a database is opened', () => {
    const checked = validateKnowledgePack(pack([
      record({ bodyMarkdown: 'A copied fragment.' }),
      record({ slug: 'duplicate-title', bodyMarkdown: `${body} Distinct words here.`, rights: { basis: 'cc-by-4.0', statement: 'Copied and adapted under the licence.' }, references: [{ title: 'One source', url: 'https://example.org/source' }] }),
      record({ slug: 'third-guide', title: 'A third unique martial arts guide', bodyMarkdown: `${body} Extra distinct conclusion.`, references: [{ title: 'Broken source', url: 'http://example.org/' }, { title: 'Valid source', url: 'https://example.org/valid' }] }),
    ]));
    expect(checked.ok).toBe(false);
    expect(checked.errors.join('\n')).toMatch(/at least 200 words/);
    expect(checked.errors.join('\n')).toMatch(/attribution statement/);
    expect(checked.errors.join('\n')).toMatch(/at least two references/);
  });

  it('does not silently accept repeated page slugs or copied bodies', () => {
    const checked = validateKnowledgePack(pack([record(), record({ title: 'Different title, duplicate body' })]));
    expect(checked.ok).toBe(false);
    expect(checked.errors.join('\n')).toMatch(/duplicate slug/);
    expect(checked.errors.join('\n')).toMatch(/duplicate body/);
  });
});
