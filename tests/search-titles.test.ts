// Titles and descriptions that answer the search (Search Console, 21 November
// 2026): nearly all of MMAKF's impressions come from technique, kumite and kata
// names typed the way they are said — "mawashi geri", "empi uchi", "sanbon
// kumite" — and the pages ranked on the first page with almost no clicks.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TECHNIQUES, SYSTEMS, CONCEPTS, techniqueBySlug } from '../src/data/shotokan';
import { KATA, kataBySlug } from '../src/data/kata';
import {
  TITLE_MAX, searchName, titleCase, techniqueTitle, techniqueDescription,
  kumiteTitle, kumiteDescription, kataTitle, kataDescription,
} from '../src/lib/seo';

describe('names the way people search them', () => {
  it('spaces and capitalises romaji, keeping particles small', () => {
    expect(searchName('Mawashi-geri')).toBe('Mawashi Geri');
    expect(searchName('Yoko-geri-keage')).toBe('Yoko Geri Keage');
    expect(searchName('Go-no-sen')).toBe('Go no Sen');
    expect(searchName('Kihon ippon kumite')).toBe('Kihon Ippon Kumite');
    expect(titleCase('Jab, leading-hand punch')).toBe('Jab, Leading-Hand Punch');
    expect(titleCase('back stance')).toBe('Back Stance');
    expect(titleCase('pressing in with the front foot')).toBe('Pressing in with the Front Foot');
  });
});

describe('technique pages', () => {
  it('lead with the searched name, the English and the promise', () => {
    expect(techniqueTitle(techniqueBySlug('mawashi-geri')!)).toBe('Mawashi Geri (Roundhouse Kick): How to Do It & Common Errors');
    expect(techniqueTitle(techniqueBySlug('empi-uchi')!)).toBe('Empi Uchi (Elbow Strike): How to Do It & Common Errors');
    expect(techniqueTitle(techniqueBySlug('kiba-dachi')!)).toMatch(/^Kiba Dachi \(.+\): How to Stand/);
  });

  it('every title fits a results page, is unique and names the technique', () => {
    const titles = TECHNIQUES.map((t) => techniqueTitle(t));
    for (const [i, title] of titles.entries()) {
      expect(title.length, title).toBeLessThanOrEqual(TITLE_MAX);
      expect(title).toContain(searchName(TECHNIQUES[i].name));
    }
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('every description promises the fixes first and stays inside a snippet', () => {
    for (const t of TECHNIQUES) {
      const d = techniqueDescription({ ...t, errors: t.commonErrors.length });
      expect(d.length, d).toBeLessThanOrEqual(156);
      expect(d).toMatch(/^How to (do|stand in) /);
      expect(d).not.toMatch(/undefined|null/);
    }
    expect(techniqueDescription({ ...techniqueBySlug('mawashi-geri')!, errors: 3 }))
      .toMatch(/^How to do Mawashi Geri \(roundhouse kick\) in Shotokan karate, with 3 common errors and how to fix them\. /);
  });
});

describe('kumite and kata pages', () => {
  it('kumite titles fit and say what the exercise is', () => {
    const sanbon = [...SYSTEMS, ...CONCEPTS].find((r) => r.slug === 'sanbon-kumite')!;
    expect(kumiteTitle(sanbon)).toBe('Sanbon Kumite (Three-Step Sparring) in Shotokan Karate, Explained');
    for (const r of [...SYSTEMS, ...CONCEPTS]) {
      expect(kumiteTitle(r).length, kumiteTitle(r)).toBeLessThanOrEqual(TITLE_MAX);
      expect(kumiteDescription(r, 'system').length).toBeLessThanOrEqual(156);
    }
  });

  it('kata titles carry the meaning and the movement count from the record', () => {
    const godan = kataBySlug('heian-godan')!;
    expect(kataTitle(godan)).toBe(`Heian Godan Kata: Meaning, ${godan.movements} Movements and What It Develops`);
    expect(kataDescription(godan)).toContain(`means “${godan.meaning}”`);
    for (const k of KATA) {
      expect(kataTitle(k).length, kataTitle(k)).toBeLessThanOrEqual(TITLE_MAX);
      expect(kataDescription(k).length).toBeLessThanOrEqual(156);
      if (k.movements) expect(kataDescription(k)).toContain(`${k.movements}-movement`);
    }
  });
});

describe('the pages use them', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('technique, kumite and kata routes take their title and description from the helpers', () => {
    expect(read('src/pages/shotokan/techniques/[slug].astro')).toContain('title={techniqueTitle(t)}');
    expect(read('src/pages/shotokan/kumite/[slug].astro')).toContain('title={kumiteTitle(record)}');
    expect(read('src/pages/kata/[slug].astro')).toContain('title={kataTitle(kata)}');
  });

  it('the terminology page answers "in Japanese" from the technique records', () => {
    const page = read('src/pages/shotokan/terminology.astro');
    expect(page).toContain('Karate techniques <em class="r">in Japanese</em>');
    expect(page).toContain('techniqueGroups()');
    // The English names people search are there to find.
    const english = TECHNIQUES.map((t) => t.english.toLowerCase());
    for (const searched of ['roundhouse kick', 'elbow strike', 'back kick']) {
      expect(english.some((e) => e.startsWith(searched)), searched).toBe(true);
    }
  });

  it('the pages search visitors land on speak plainly: no sentences about what the federation has not done', async () => {
    // Owner, 8 November 2026: defensive "not published / has not" copy reads as
    // a broken site. These are now the pages most visitors arrive on.
    const visible = (p: string) => {
      const src = read(p);
      const template = src.slice(src.indexOf('---', 3) + 3);
      return template.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    };
    const pages = [
      'src/pages/shotokan/techniques/[slug].astro', 'src/pages/kata/[slug].astro', 'src/pages/shotokan/terminology.astro',
      'src/pages/shotokan/techniques.astro', 'src/pages/shotokan/stances.astro', 'src/pages/shotokan/kihon.astro',
    ];
    for (const p of pages) {
      expect(visible(p), p).not.toMatch(/has not (filmed|published|recorded)|Not published|approved no|uncontroversially|dressed up as|false claim|machine translation|Not settled|not settled\./i);
    }
    const { VIDEO_POSITION } = await import('../src/data/kata');
    expect(VIDEO_POSITION).not.toMatch(/has not|will not/i);
  });

  it('hub titles fit a results page', () => {
    for (const [file, re] of [
      ['src/pages/shotokan/stances.astro', /title="([^"]+)"/],
      ['src/pages/shotokan/techniques.astro', /title="([^"]+)"/],
      ['src/pages/shotokan/terminology.astro', /title="([^"]+)"/],
      ['src/pages/shotokan/kumite.astro', /title="([^"]+)"/],
      ['src/pages/belt-system.astro', /title="([^"]+)"/],
      ['src/pages/fees.astro', /title="([^"]+)"/],
      ['src/pages/index.astro', /title="([^"]+)"/],
    ] as const) {
      const title = re.exec(read(file))![1];
      expect(title.length, `${file}: ${title}`).toBeLessThanOrEqual(TITLE_MAX);
    }
  });
});
