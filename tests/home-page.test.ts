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

  it('shows competition straight after the banner, from the register; a league fact is confirmed, marked Proposed, or "To be confirmed"', () => {
    const comp = home.indexOf('id="competition"');
    expect(comp).toBeGreaterThan(0);
    expect(comp).toBeLessThan(home.indexOf('id="news"'));
    // 27 November 2026 (owner): the "Find your way" doors moved to the
    // sign-in page as cards, so competition follows the banner directly again;
    // its heading is the category, "Compete", and the four-figure band
    // (1983, Shotokan, Patratu, WKF) is gone.
    expect(comp).toBeGreaterThan(home.indexOf('id="hp-title"'));
    expect(home).not.toContain('id="member-services"');
    expect(home).toContain('id="comp-h">Compete</h2>');
    expect(home).not.toContain('hp-glance"');
    expect(home).not.toMatch(/WKF international pathway|International Pathway/i);
    const signIn = readFileSync('src/pages/my/index.astro', 'utf8');
    for (const who of ['New to karate', 'Parent', 'Member or athlete', 'Coach, referee or judge', 'Club, academy or school', 'Federation staff']) {
      expect(signIn, `the sign-in page offers "${who}"`).toContain(`t: '${who}'`);
    }
    for (const id of ['id="courses"', 'id="sport"', 'id="about"', 'id="women"']) expect(comp).toBeLessThan(home.indexOf(id));
    expect(home).toContain('seriesEditions(fedDb())');
    // The brief (22 Nov 2026): proposed dates and venue are published "with
    // appropriate status indicators", never as confirmed.
    expect(home).toContain(`league.facts.dates.confirmed ? league.facts.dates.value : league.facts.dates.proposed ? <>{league.facts.dates.proposed} <em class="hp-proposed">Proposed</em></> : 'To be confirmed'`);
    expect(home).toContain('href="/competitions"');
  });

  it('names no individual: the lineage and the faculty are on /about', () => {
    expect(home).not.toContain('lineageSteps');
    expect(visible).not.toMatch(/Sensei|Shihan|Grandmaster/);
  });

  it('uses the federation\'s photographs or free-licence ones, never WKF or Olympic images, with no "Illustrative" label', () => {
    expect(visible).not.toMatch(/images\.unsplash\.com|wkf\.net|olympics\.com/);
    expect(visible).not.toMatch(/Illustrative/);
    for (const m of home.matchAll(/<img[^>]*src="([^"{]+)"/g)) expect(m[1]).toMatch(/^\/media\/(archive|commons)\//);
    for (const c of Object.values(PHOTO_CREDITS)) {
      expect(existsSync(`public${c.src}`), c.src).toBe(true);
      expect(c.licence).toMatch(/^(CC0 1\.0|CC BY(-SA)? \d\.\d)$/);
      // CC0 needs no credit; CC BY / BY-SA must name the author and the licence.
      if (c.licence.startsWith('CC0')) expect(creditLine(c)).toBeNull();
      else expect(creditLine(c)).toBe(`Photo: ${c.author}, ${c.licence}`);
    }
    expect(home).toContain('creditLine(ARENA)');
    expect(home).toContain('credit: creditLine(KATA)');
  });
});
