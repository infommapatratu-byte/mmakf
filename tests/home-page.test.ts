// The home page (22 November 2026): built on the WKF home page's structure, and
// the owner's corrections the same day — "where is the competition", "keep the
// previous tag of forging warriors", "why these names are here", "make it
// world grade".
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { PHOTO_CREDITS, creditLine } from '../src/data/photo-credits';

const home = readFileSync('src/pages/index.astro', 'utf8');
// What a visitor can read or load: the page without its comments.
const visible = home.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

describe('the home page', () => {
  it('keeps the federation\'s tagline as its headline', () => {
    expect(home).toMatch(/<h1 id="hp-title"[^>]*>Forging warriors through <em>discipline<\/em>, <em>lineage<\/em> and <em>purpose<\/em>\.<\/h1>/);
  });

  it('shows competition straight after the banner, from the register, with only confirmed league facts', () => {
    const comp = home.indexOf('id="competition"');
    expect(comp).toBeGreaterThan(0);
    expect(comp).toBeLessThan(home.indexOf('id="news"'));
    expect(comp).toBeLessThan(home.indexOf('id="member-services"'));
    expect(home).toContain('seriesEditions(fedDb())');
    expect(home).toContain("league.facts.dates.confirmed ? league.facts.dates.value : 'To be confirmed'");
    expect(home).toContain('href="/competitions"');
  });

  it('names no individual: the lineage and the faculty are on /about', () => {
    expect(home).not.toContain('lineageSteps');
    expect(visible).not.toMatch(/Sensei|Shihan|Grandmaster/);
  });

  it('uses the federation\'s photographs or credited, openly licensed ones, and never WKF or Olympic images', () => {
    expect(visible).not.toMatch(/images\.unsplash\.com|wkf\.net|olympics\.com/);
    for (const m of home.matchAll(/<img[^>]*src="([^"{]+)"/g)) expect(m[1]).toMatch(/^\/media\/(archive|commons)\//);
    for (const c of Object.values(PHOTO_CREDITS)) {
      expect(existsSync(`public${c.src}`), c.src).toBe(true);
      expect(c.licence).toMatch(/^(CC0 1\.0|CC BY(-SA)? \d\.\d)$/);
      expect(creditLine(c)).toMatch(/^Illustrative: /);
    }
    // Every licensed photograph on the page carries its credit line.
    expect(home.match(/creditLine\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
