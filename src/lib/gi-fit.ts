// "Try it on": a figure of the wearer's height in a chosen Karate-Gi size and
// belt, and what the WKF's own length rules say about that fit (src/lib/
// wkf-rules.ts, WKF_LENGTH_RULES).
//
// The owner, 14 November 2026: "there can be wear with me in virtual". This is
// the honest version of that: an illustration drawn from average adult body
// proportions, not a photograph, a camera overlay or a fitting. Bodies differ,
// and a maker's cut differs by a few centimetres; the page says so.
//
// THE MODEL. A size is the wearer's height in centimetres (the shop's sizes are
// named that way). A uniform of size S is taken to be cut for a wearer of
// height S: sleeves ending three-quarters of the way down the forearm, trousers
// covering four-fifths of the shin, the jacket to the upper thigh. On those
// lengths, a size from 0.93 to 1.10 times the wearer's height meets every rule,
// so the next size up, which "Find my size" suggests, always does. Its lengths are
// then laid on a body of the wearer's own height H, with the body proportions
// below (standard anthropometric ratios of standing height), and checked
// against the rules. Pure functions, so the page and the tests share them.

import { WKF_LENGTH_RULES } from './wkf-rules';

/** Heights above the floor, as fractions of standing height. */
const BODY = {
  shoulder: 0.818,
  elbow: 0.63,
  wrist: 0.485,
  fingertip: 0.377,
  belt: 0.58,
  hip: 0.53,
  crotch: 0.47,
  knee: 0.285,
  ankle: 0.039,
} as const;

const upperArm = (h: number) => (BODY.shoulder - BODY.elbow) * h;
const forearm = (h: number) => (BODY.elbow - BODY.wrist) * h;
const shin = (h: number) => (BODY.knee - BODY.ankle) * h;
const thigh = (h: number) => (BODY.hip - BODY.knee) * h;

/** The lengths of a uniform cut for a wearer of height `size`, in cm. */
export function cutFor(size: number) {
  return {
    sleeve: upperArm(size) + 0.75 * forearm(size),
    trousers: BODY.belt * size - (BODY.ankle * size + 0.2 * shin(size)),
    jacket: BODY.shoulder * size - (BODY.hip * size - 0.4 * thigh(size)),
  };
}

export type FitPartName = 'sleeves' | 'trousers' | 'jacket';
export interface FitPart { part: FitPartName; ok: boolean; text: string; rule: string }
export interface FitReport { heightCm: number; sizeCm: number; ok: boolean; parts: FitPart[]; ends: { sleeve: number; trousers: number; jacket: number } }

/** How a uniform of `sizeCm` sits on a wearer of `heightCm`, against the WKF length rules. */
export function fitReport(heightCm: number, sizeCm: number): FitReport {
  const h = heightCm;
  const cut = cutFor(sizeCm);
  // Where each edge ends on this wearer, as a height above the floor.
  const sleeveEnd = BODY.shoulder * h - cut.sleeve;
  const trouserHem = BODY.belt * h - cut.trousers;
  const jacketHem = BODY.shoulder * h - cut.jacket;

  const down = (sleeveEnd - BODY.elbow * h) / -forearm(h);      // 0 at the elbow, 1 at the wrist
  const sleeves: FitPart = down > 1
    ? { part: 'sleeves', ok: false, text: 'The sleeves reach past the bend of the wrist: too long for WKF competition.', rule: WKF_LENGTH_RULES.sleeves }
    : down < 0.5
      ? { part: 'sleeves', ok: false, text: 'The sleeves stop above halfway down the forearm: too short for WKF competition.', rule: WKF_LENGTH_RULES.sleeves }
      : { part: 'sleeves', ok: true, text: 'The sleeves end between halfway down the forearm and the wrist.', rule: WKF_LENGTH_RULES.sleeves };

  const covered = (BODY.knee * h - trouserHem) / shin(h);         // share of the shin covered, from the knee
  const trousers: FitPart = trouserHem < BODY.ankle * h
    ? { part: 'trousers', ok: false, text: 'The trousers reach below the anklebone: too long for WKF competition.', rule: WKF_LENGTH_RULES.trousers }
    : covered < 2 / 3
      ? { part: 'trousers', ok: false, text: 'The trousers cover less than two-thirds of the shin: too short for WKF competition.', rule: WKF_LENGTH_RULES.trousers }
      : { part: 'trousers', ok: true, text: 'The trousers cover the shin and stop above the anklebone.', rule: WKF_LENGTH_RULES.trousers };

  const jacket: FitPart = jacketHem > BODY.crotch * h
    ? { part: 'jacket', ok: false, text: 'The jacket does not cover the hips: too short for WKF competition.', rule: WKF_LENGTH_RULES.jacket }
    : jacketHem < BODY.hip * h - 0.75 * thigh(h)
      ? { part: 'jacket', ok: false, text: 'The jacket reaches past three-quarters of the thigh: too long for WKF competition.', rule: WKF_LENGTH_RULES.jacket }
      : { part: 'jacket', ok: true, text: 'The jacket covers the hips and stops above three-quarters of the thigh.', rule: WKF_LENGTH_RULES.jacket };

  const parts = [jacket, sleeves, trousers];
  return { heightCm: h, sizeCm, ok: parts.every((p) => p.ok), parts, ends: { sleeve: sleeveEnd, trousers: trouserHem, jacket: jacketHem } };
}

/** Belt colours, as on the belt-system page, and the two competition belts. */
export const BELTS: Record<string, { label: string; fill: string }> = {
  white: { label: 'White', fill: '#f4f4f4' },
  yellow: { label: 'Yellow', fill: '#e6c619' },
  orange: { label: 'Orange', fill: '#e07820' },
  green: { label: 'Green', fill: '#2e8b3a' },
  blue: { label: 'Blue', fill: '#2456b0' },
  brown: { label: 'Brown', fill: '#6b4226' },
  black: { label: 'Black', fill: '#151515' },
  aka: { label: 'Red (competition, AKA)', fill: '#c62828' },
  ao: { label: 'Blue (competition, AO)', fill: '#1f4fb8' },
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The figure, as an SVG string: the wearer at their height beside a height
 * scale, in the uniform's lengths and the chosen belt. Built only from numbers
 * and the fixed colours above, so it is safe to put into the page as markup.
 */
export function fitSvg(heightCm: number, sizeCm: number, belt: string = 'white'): string {
  const h = Math.max(90, Math.min(230, Number(heightCm) || 0));
  const fit = fitReport(h, Math.max(80, Math.min(240, Number(sizeCm) || 0)));
  const G = 246;                                   // the floor, in px; 1 px per cm
  const Y = (cm: number) => r1(G - cm);
  const X = 98;
  const beltFill = (BELTS[belt] ?? BELTS.white).fill;

  const tw = 0.095 * h;                            // half the torso's width
  const aw = 0.05 * h;                             // an arm's width
  const ax = tw + aw / 2 + 0.006 * h;              // arm centre, from the middle
  const lw = 0.07 * h;                             // a leg's width
  const lx = 0.043 * h;                            // leg centre, from the middle
  const head = 0.062 * h;

  const skin = '#c4c4c4';
  const gi = '#ffffff';
  const line = '#8a8a8a';
  const parts: string[] = [];

  // Height scale, every 50 cm.
  parts.push(`<line x1="18" y1="${Y(0)}" x2="18" y2="${Y(220)}" stroke="#b5b5b5" stroke-width="1"/>`);
  for (const cm of [50, 100, 150, 200]) {
    parts.push(`<line x1="14" y1="${Y(cm)}" x2="22" y2="${Y(cm)}" stroke="#b5b5b5" stroke-width="1"/><text x="25" y="${r1(Y(cm) + 3)}" font-size="8" fill="#8a8a8a">${cm}</text>`);
  }
  parts.push(`<line x1="36" y1="${Y(0)}" x2="168" y2="${Y(0)}" stroke="#cfcfcf" stroke-width="1.5"/>`);
  parts.push(`<line x1="${r1(X - 0.16 * h)}" y1="${Y(h)}" x2="${r1(X + 0.16 * h)}" y2="${Y(h)}" stroke="#d6d6d6" stroke-dasharray="2 2"/><text x="${r1(X + 0.17 * h)}" y="${r1(Y(h) + 3)}" font-size="8" fill="#8a8a8a">${Math.round(h)} cm</text>`);

  // The body: head, neck, hands and feet show beyond the uniform.
  parts.push(`<circle cx="${X}" cy="${Y(h - head)}" r="${r1(head)}" fill="${skin}"/>`);
  parts.push(`<rect x="${r1(X - 0.025 * h)}" y="${Y(BODY.shoulder * h + 0.05 * h)}" width="${r1(0.05 * h)}" height="${r1(0.06 * h)}" fill="${skin}"/>`);
  for (const side of [-1, 1]) {
    parts.push(`<rect x="${r1(X + side * ax - aw / 2)}" y="${Y(BODY.shoulder * h)}" width="${r1(aw)}" height="${r1((BODY.shoulder - BODY.wrist) * h)}" rx="${r1(aw / 2)}" fill="${skin}"/>`);
    parts.push(`<ellipse cx="${r1(X + side * ax)}" cy="${Y(((BODY.wrist + BODY.fingertip) / 2) * h)}" rx="${r1(aw * 0.45)}" ry="${r1(((BODY.wrist - BODY.fingertip) / 2) * h)}" fill="${skin}"/>`);
    parts.push(`<rect x="${r1(X + side * lx - lw / 2)}" y="${Y(BODY.crotch * h)}" width="${r1(lw)}" height="${r1((BODY.crotch - BODY.ankle) * h)}" fill="${skin}"/>`);
    parts.push(`<ellipse cx="${r1(X + side * (lx + 0.012 * h))}" cy="${Y(0.018 * h)}" rx="${r1(lw * 0.62)}" ry="${r1(0.02 * h)}" fill="${skin}"/>`);
  }

  // The trousers, from the belt to the hem.
  const hem = Math.max(fit.ends.trousers, 0);
  parts.push(`<rect x="${r1(X - lx - lw / 2 - 0.01 * h)}" y="${Y(BODY.belt * h)}" width="${r1(2 * lx + lw + 0.02 * h)}" height="${r1((BODY.belt - BODY.crotch) * h)}" fill="${gi}" stroke="${line}" stroke-width="0.8"/>`);
  for (const side of [-1, 1]) {
    parts.push(`<rect x="${r1(X + side * lx - lw / 2 - 0.01 * h)}" y="${Y(BODY.crotch * h + 0.01 * h)}" width="${r1(lw + 0.02 * h)}" height="${r1(Math.max(0, BODY.crotch * h + 0.01 * h - hem))}" fill="${gi}" stroke="${line}" stroke-width="0.8"/>`);
  }

  // The jacket, from the shoulders to its hem, and the sleeves.
  const jh = fit.ends.jacket;
  const top = BODY.shoulder * h;
  const half = tw + 0.012 * h;
  const skirt = tw + 0.03 * h;
  parts.push(`<path d="M${r1(X - half)} ${Y(top)} L${r1(X + half)} ${Y(top)} L${r1(X + skirt)} ${Y(jh)} L${r1(X - skirt)} ${Y(jh)} Z" fill="${gi}" stroke="${line}" stroke-width="0.8"/>`);
  // Lapels: the left side crossing over the right, as a Gi is worn.
  parts.push(`<path d="M${r1(X - 0.035 * h)} ${Y(top + 0.012 * h)} L${r1(X + 0.03 * h)} ${Y(BODY.belt * h)} M${r1(X + 0.035 * h)} ${Y(top + 0.012 * h)} L${r1(X - 0.005 * h)} ${Y((BODY.belt + 0.09) * h)}" stroke="${line}" stroke-width="0.9" fill="none"/>`);
  for (const side of [-1, 1]) {
    const sw = aw + 0.022 * h;
    parts.push(`<rect x="${r1(X + side * ax - sw / 2)}" y="${Y(top)}" width="${r1(sw)}" height="${r1(Math.max(0, top - fit.ends.sleeve))}" rx="${r1(0.012 * h)}" fill="${gi}" stroke="${line}" stroke-width="0.8"/>`);
  }

  // The belt, its knot and two ends.
  const bw = 0.022 * h;
  parts.push(`<rect x="${r1(X - half - 0.004 * h)}" y="${Y(BODY.belt * h + bw / 2)}" width="${r1(2 * half + 0.008 * h)}" height="${r1(bw)}" fill="${beltFill}" stroke="#555" stroke-width="0.5"/>`);
  parts.push(`<rect x="${r1(X - 0.018 * h)}" y="${Y(BODY.belt * h + bw * 0.8)}" width="${r1(0.036 * h)}" height="${r1(bw * 1.6)}" rx="2" fill="${beltFill}" stroke="#555" stroke-width="0.5"/>`);
  parts.push(`<path d="M${r1(X - 0.01 * h)} ${Y(BODY.belt * h - bw * 0.6)} l${r1(-0.03 * h)} ${r1(0.1 * h)} l${r1(0.022 * h)} 0 l${r1(0.02 * h)} ${r1(-0.1 * h)} Z M${r1(X + 0.01 * h)} ${Y(BODY.belt * h - bw * 0.6)} l${r1(0.03 * h)} ${r1(0.1 * h)} l${r1(-0.022 * h)} 0 l${r1(-0.02 * h)} ${r1(-0.1 * h)} Z" fill="${beltFill}" stroke="#555" stroke-width="0.5"/>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 252" role="img" aria-label="A figure ${Math.round(h)} cm tall in a size ${Math.round(sizeCm)} karate-gi">${parts.join('')}</svg>`;
}
