// The technical library reads the federation's published grading syllabus.
//
// It used to say "MMAKF has not published its grading syllabus" on every
// technique, kata and kumite page — while /belt-system published one. These
// tests hold the library to the syllabus: each record is placed at the
// examination that first names it, and nothing else is claimed.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SEED } from '../src/data/seed';
import { cellItems, itemMatches, placeTechnique, placeKata, placeKumite, type SyllabusRow } from '../src/lib/syllabus';
import { techniqueBySlug, kumiteSystem, kumiteConcept } from '../src/data/shotokan';
import { kataBySlug } from '../src/data/kata';

const rows = (SEED as any).syllabus as SyllabusRow[];
const tech = (slug: string) => placeTechnique(rows, techniqueBySlug(slug)!);
const kata = (slug: string) => placeKata(rows, kataBySlug(slug)!);
const kumite = (slug: string) => placeKumite(rows, (kumiteSystem(slug) ?? kumiteConcept(slug)) as any);

describe('reading a syllabus cell', () => {
  it('splits items and expands "keage & kekomi"', () => {
    expect(cellItems('Kokutsu-dachi · shuto-uke · yoko-geri keage & kekomi')).toEqual(['kokutsu dachi', 'shuto uke', 'yoko geri keage', 'yoko geri kekomi']);
    expect(cellItems('Bassai Dai + all previous kata')).toEqual(['bassai dai', 'all previous kata']);
    expect(cellItems('Gohon Kumite (five-step)')).toEqual(['gohon kumite']);
  });
  it('a name matches its item, or sits inside it with only plain words left — never beside another technique word', () => {
    expect(itemMatches('empi strikes', 'empi')).toBe(true);
    expect(itemMatches('mae geri combinations', 'mae geri')).toBe(true);
    expect(itemMatches('shuto uke', 'shuto')).toBe(false);
    expect(itemMatches('jiyu ippon kumite', 'jiyu kumite')).toBe(false);
  });
});

describe('techniques are placed where the syllabus first names them', () => {
  it('the first grade\'s kihon', () => {
    for (const slug of ['zenkutsu-dachi', 'oi-zuki', 'age-uke', 'gedan-barai']) expect(tech(slug).row?.grade, slug).toBe('10th → 9th Kyu');
  });
  it('later grades', () => {
    expect(tech('mae-geri').row?.grade).toBe('9th → 8th Kyu');
    expect(tech('shuto-uke').row?.grade).toBe('8th → 7th Kyu');
    expect(tech('yoko-geri-kekomi').row?.grade).toBe('8th → 7th Kyu');
    expect(tech('empi-uchi').row?.grade).toBe('7th → 6th Kyu');
    expect(tech('ushiro-geri').row?.grade).toBe('6th → 5th Kyu');
    expect(tech('empi-uchi').levelSlug).toBe('green-belt');
    expect(tech('empi-uchi').status).toBe('named');
  });
  it('a technique the syllabus does not name is part of the complete kihon for Shodan — not placed by guesswork', () => {
    expect(tech('gyaku-zuki')).toMatchObject({ status: 'complete-kihon', row: { grade: '1st Kyu → Shodan' } });
    expect(tech('shuto-uchi').status).toBe('complete-kihon');   // "shuto" is not "shuto-uke"
    expect(tech('gyaku-zuki').sentence).toMatch(/Complete kihon syllabus/);
  });
});

describe('kata and kumite', () => {
  it('kata at the examination that names them; unnamed ones are tokui kata', () => {
    expect(kata('heian-shodan').row?.grade).toBe('10th → 9th Kyu');
    expect(kata('tekki-shodan').row?.grade).toBe('5th → 4th Kyu');
    expect(kata('bassai-dai').row?.grade).toBe('4th → 2nd Kyu');
    expect(kata('kanku-dai').row?.grade).toBe('1st Kyu → Shodan');
    expect(kata('jion').status).toBe('tokui-kata');
    expect(kata('empi').status).toBe('tokui-kata');   // the kata, not the elbow strike in the kihon
  });
  it('kumite forms at the examination that names them; principles run through all of them', () => {
    expect(kumite('gohon-kumite').row?.grade).toBe('10th → 9th Kyu');
    expect(kumite('jiyu-ippon-kumite').row?.grade).toBe('4th → 2nd Kyu');
    expect(kumite('jiyu-kumite').row?.grade).toBe('1st Kyu → Shodan');
    expect(kumite('maai').status).toBe('kumite-principle');
  });
  it('with no syllabus to read, nothing is claimed either way', () => {
    expect(placeTechnique([], techniqueBySlug('mae-geri')!).status).toBe('unavailable');
  });
});

describe('no public page says the syllabus is unpublished', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (!/admin|api|portal|employee/.test(name)) walk(p); }
      else if (p.endsWith('.astro')) files.push(p);
    }
  };
  walk('src/pages');
  it('removes "has not published its grading syllabus" from every rendered page', () => {
    const offenders = files.filter((f) => {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      return /has not published (its|a) grading syllabus|has published no syllabus|syllabus content are <strong>not yet published/i.test(code);
    });
    expect(offenders).toEqual([]);
  });
  it('technique, kata and kumite pages read the placement', () => {
    expect(readFileSync('src/pages/shotokan/techniques/[slug].astro', 'utf8')).toContain('placeTechnique(await syllabusRows(), t)');
    expect(readFileSync('src/pages/kata/[slug].astro', 'utf8')).toContain('placeKata(await syllabusRows(), kata)');
    expect(readFileSync('src/pages/shotokan/kumite/[slug].astro', 'utf8')).toContain('placeKumite(await syllabusRows()');
  });
});
