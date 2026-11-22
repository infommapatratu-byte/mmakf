// The home page (redesign of 22 November 2026, and the owner's two corrections
// the same day: "where is the competition" and "keep the previous tag of
// forging warriors").
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const home = readFileSync('src/pages/index.astro', 'utf8');

describe('the home page', () => {
  it('keeps the federation\'s tagline as its headline', () => {
    expect(home).toMatch(/<h1 id="hp-title"[^>]*>Forging warriors through <em>discipline<\/em>, <em>lineage<\/em> and <em>purpose<\/em>\.<\/h1>/);
  });

  it('shows competition near the top, from the register, with only confirmed league facts', () => {
    const comp = home.indexOf('id="competition"');
    expect(comp).toBeGreaterThan(0);
    expect(comp).toBeLessThan(home.indexOf('id="member-services"'));
    expect(home).toContain('seriesEditions(fedDb())');
    expect(home).toContain('publicEdition(current)');
    expect(home).toContain("league.facts.dates.confirmed ? league.facts.dates.value : 'To be confirmed'");
    expect(home).toContain('href="/competitions"');
  });

  it('uses only the federation\'s own photographs', () => {
    expect(home).not.toMatch(/images\.unsplash\.com/);
    for (const m of home.matchAll(/<img[^>]*src="([^"{]+)"/g)) expect(m[1]).toMatch(/^\/media\/archive\//);
  });
});
