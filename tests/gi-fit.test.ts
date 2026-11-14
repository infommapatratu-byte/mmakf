// "Try it on" (src/lib/gi-fit.ts): the size the shop suggests fits under the
// WKF length rules, a size too small or too large says which part is wrong,
// and the figure is plain, safe markup.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fitReport, fitSvg, BELTS } from '../src/lib/gi-fit';
import { WKF_LENGTH_RULES } from '../src/lib/wkf-rules';

const part = (h: number, s: number, name: string) => fitReport(h, s).parts.find((p) => p.part === name)!;

describe('try it on', () => {
  it('a uniform of the wearer’s own height meets every WKF length rule', () => {
    for (const h of [110, 130, 150, 170, 190]) expect(fitReport(h, h).ok).toBe(true);
  });

  it('the size "Find my size" suggests (the next size up) fits as well', () => {
    for (const h of [101, 121, 143, 158, 171, 184]) {
      const suggested = Math.ceil(h / 10) * 10;
      expect(fitReport(h, suggested).ok, `${h} cm in size ${suggested}`).toBe(true);
    }
  });

  it('every size from 0.94 to 1.09 times the height fits; 0.88 and 1.14 do not', () => {
    for (const h of [100, 125, 150, 175, 200]) {
      for (const k of [0.94, 1, 1.05, 1.09]) expect(fitReport(h, h * k).ok, `${h} cm × ${k}`).toBe(true);
      for (const k of [0.88, 1.14]) expect(fitReport(h, h * k).ok, `${h} cm × ${k}`).toBe(false);
    }
  });

  it('two sizes too small: short sleeves and trousers, each named', () => {
    expect(part(150, 130, 'sleeves')).toMatchObject({ ok: false, text: expect.stringMatching(/too short/) });
    expect(part(150, 130, 'trousers')).toMatchObject({ ok: false, text: expect.stringMatching(/less than two-thirds of the shin/) });
  });

  it('two sizes too large: past the wrist and below the anklebone', () => {
    expect(part(150, 170, 'sleeves')).toMatchObject({ ok: false, text: expect.stringMatching(/past the bend of the wrist/) });
    expect(part(150, 170, 'trousers')).toMatchObject({ ok: false, text: expect.stringMatching(/below the anklebone/) });
  });

  it('each verdict carries the WKF rule it was checked against, quoted', () => {
    const r = fitReport(150, 150);
    expect(r.parts.map((p) => p.rule)).toEqual([WKF_LENGTH_RULES.jacket, WKF_LENGTH_RULES.sleeves, WKF_LENGTH_RULES.trousers]);
    expect(WKF_LENGTH_RULES.sleeves).toContain('no longer than the bend of the wrist and no shorter than halfway down the forearm');
  });

  it('the figure is an SVG of numbers and fixed colours, with the chosen belt', () => {
    const svg = fitSvg(150, 150, 'brown');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain(BELTS.brown.fill);
    expect(svg).toContain('150 cm');
    expect(svg).not.toMatch(/<script|on[a-z]+=|href=/i);
    // Nonsense in, a bounded drawing out, never an error.
    expect(fitSvg(Number.NaN, 0, 'not-a-belt')).toContain(BELTS.white.fill);
  });

  it('is on the Gi page, inside "Find my size"', () => {
    const page = readFileSync('src/pages/shop/[category]/[slug].astro', 'utf8');
    expect(page).toContain('data-try-svg');
    expect(page).toContain("import { fitReport, fitSvg } from '@/lib/gi-fit'");
    expect(page).toContain('WKF_LENGTH_RULES.source');
  });
});
