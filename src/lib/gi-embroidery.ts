// Karate-Gi embroidery: what each uniform carries, what it costs on top of the
// uniform, and the front-and-back drawing the buyer approves.
//
// One module for the browser and the server, like shop-personalisation.ts.
// The product page shows the charges and the preview as the buyer chooses;
// createOrder() computes the same charges from the same function, puts them on
// their own order line (the uniform's price stays the uniform's price), and
// saves the same drawing with the order, so the office stitches what the
// buyer approved. No arithmetic here but adding whole paise.
import type { GiConfig, GiUniform } from './shop-personalisation';
import { OTHER_PLACEMENT } from './shop-personalisation';
import { WKF_UNIFORM_RULES } from './wkf-rules';

export type PartKind = 'name' | 'club' | 'federation' | 'flag' | 'logo';
export interface EmbroideryPart { kind: PartKind; position: string; text?: string; country?: string }

const PART_LABEL: Record<PartKind, string> = {
  name: 'name', club: 'club or academy name', federation: 'federation name', flag: 'national flag', logo: 'club logo',
};

/** What is stitched on one uniform, in the order it was chosen: the name first. */
export function embroideryParts(u: GiUniform): EmbroideryPart[] {
  const out: EmbroideryPart[] = [];
  if (u.name) out.push({ kind: 'name', position: u.position, text: u.name });
  if (u.club) out.push({ kind: 'club', position: u.club.position, text: u.club.name });
  if (u.federation) out.push({ kind: 'federation', position: u.federation.position, text: u.federation.name });
  if (u.flag) out.push({ kind: 'flag', position: u.flag.position, country: u.flag.country });
  if (u.logo) out.push({ kind: 'logo', position: u.logo.position });
  return out;
}

export interface ChargeItem { label: string; paise: number }
export interface EmbroideryCharges {
  items: ChargeItem[];
  /** Sum of the items, whole paise. */
  totalPaise: number;
  /** Uniforms that carry any embroidery. */
  embroidered: number;
  /** True when something is embroidered and none of it costs extra. */
  included: boolean;
}

/**
 * The embroidery charges for some uniforms.
 *
 * `bulkCount` is how many embroidered uniforms the whole order has, so the
 * bulk rate applies across a multiple order's separate lines; `digitise` says
 * whether this call carries the once-per-order logo digitisation.
 */
export function embroideryCharges(
  config: GiConfig, uniforms: GiUniform[],
  opts: { bulkCount?: number; digitise?: boolean; firstUniform?: number } = {},
): EmbroideryCharges {
  const c = config.charges ?? {};
  const items: ChargeItem[] = [];
  let embroidered = 0;
  let logo = false;
  const bulk = c.bulkFrom != null && c.bulkName != null && (opts.bulkCount ?? 0) >= c.bulkFrom;
  uniforms.forEach((u, i) => {
    const parts = embroideryParts(u);
    if (!parts.length) return;
    embroidered++;
    const who = `Uniform ${(opts.firstUniform ?? 1) + i}`;
    if (u.use === 'competition') {
      if (c.flag) items.push({ label: `${who}: national flag, left breast`, paise: c.flag });
      return;
    }
    const first = bulk ? c.bulkName! : (c.name ?? 0);
    if (first) items.push({ label: `${who}: ${parts[0].kind === 'name' ? 'name embroidery' : PART_LABEL[parts[0].kind]}${bulk ? ' (bulk rate)' : ''}`, paise: first });
    for (const p of parts.slice(1)) {
      if (c.extraPosition) items.push({ label: `${who}: ${PART_LABEL[p.kind]}, a further position`, paise: c.extraPosition });
    }
    if (u.large && c.large) items.push({ label: `${who}: large lettering`, paise: c.large });
    if (u.logo) {
      logo = true;
      if (c.logo) items.push({ label: `${who}: club logo`, paise: c.logo });
    }
  });
  if (logo && opts.digitise && c.digitisation) items.push({ label: 'Logo digitisation, once per order', paise: c.digitisation });
  const totalPaise = items.reduce((sum, it) => sum + it.paise, 0);
  return { items, totalPaise, embroidered, included: embroidered > 0 && totalPaise === 0 };
}

/** Charges a buyer can see before choosing, for the product page: "Large lettering +₹150". */
export function chargeList(config: GiConfig): Array<{ key: string; label: string; paise: number }> {
  const c = config.charges ?? {};
  const out: Array<{ key: string; label: string; paise: number }> = [];
  if (c.name != null) out.push({ key: 'name', label: 'Name embroidery, per uniform', paise: c.name });
  if (c.extraPosition != null) out.push({ key: 'extraPosition', label: 'Each further position (club, federation, flag, logo)', paise: c.extraPosition });
  if (c.large != null) out.push({ key: 'large', label: 'Large lettering', paise: c.large });
  if (c.logo != null) out.push({ key: 'logo', label: 'Club logo, per uniform', paise: c.logo });
  if (c.digitisation != null) out.push({ key: 'digitisation', label: 'Logo digitisation, once per order', paise: c.digitisation });
  if (c.flag != null) out.push({ key: 'flag', label: 'National flag on the competition uniform', paise: c.flag });
  if (c.bulkFrom != null && c.bulkName != null) out.push({ key: 'bulk', label: `Name embroidery from ${c.bulkFrom} uniforms in one order, per uniform`, paise: c.bulkName });
  return out;
}

// ─── The drawing ────────────────────────────────────────────────────────────

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
export const THREAD: Record<string, string> = { Black: '#16130f', Red: '#b3261e', Gold: '#b8902f', 'Navy blue': '#1d2a4a', White: '#ffffff' };

/** Where each position sits on a jacket drawn 200 units wide. The wearer's left chest is on the right as you face the front. */
export const SPOTS: Record<string, { view: 'front' | 'back'; x: number; y: number; size: number; rotate?: number }> = {
  'Left chest': { view: 'front', x: 128, y: 88, size: 9 },
  'Right chest': { view: 'front', x: 72, y: 88, size: 9 },
  'Lower jacket': { view: 'front', x: 128, y: 168, size: 9 },
  'Left sleeve': { view: 'front', x: 176, y: 92, size: 7, rotate: 52 },
  'Upper back': { view: 'back', x: 100, y: 70, size: 13 },
};
/**
 * The jacket's front panel is drawn 100 units across and an adult jacket front
 * is about 56 cm, so one unit is about 0.56 cm: a 12 × 8 cm flag is drawn 21 ×
 * 14 units. Names are drawn larger than true size so they can be read.
 */
const FLAG_W = 21;
const FLAG_H = 14;

export function lettering(name: string, style: string, script?: string): { text: string; font: string; italic: boolean } {
  if (script === 'Japanese') return { text: name, font: "'Noto Sans JP', 'Yu Gothic', 'Hiragino Sans', sans-serif", italic: false };
  if (script === 'Devanagari') return { text: name, font: "'Noto Sans Devanagari', 'Nirmala UI', 'Mangal', sans-serif", italic: false };
  if (style === 'Block capitals') return { text: name.toUpperCase(), font: "'Oswald', Arial, sans-serif", italic: false };
  if (style === 'Script') return { text: name, font: "'Brush Script MT', 'Segoe Script', cursive", italic: true };
  return { text: name, font: 'Arial, sans-serif', italic: false };
}

const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

function flagSvg(country: string, x: number, y: number, rotate?: number): string {
  const x0 = x - FLAG_W / 2;
  const y0 = y - FLAG_H / 2;
  const tf = rotate ? ` transform="rotate(${rotate} ${x} ${y})"` : '';
  const frame = `<rect x="${n1(x0)}" y="${n1(y0)}" width="${FLAG_W}" height="${FLAG_H}" fill="none" stroke="#8a8f98" stroke-width=".4"/>`;
  const band = (i: number, fill: string) => `<rect x="${n1(x0)}" y="${n1(y0 + (FLAG_H / 3) * i)}" width="${FLAG_W}" height="${n1(FLAG_H / 3)}" fill="${fill}"/>`;
  if (country === 'IN') {
    return `<g${tf}>${band(0, '#FF9933')}${band(1, '#FFFFFF')}${band(2, '#138808')}<circle cx="${x}" cy="${y}" r="2" fill="none" stroke="#000080" stroke-width=".5"/>${frame}</g>`;
  }
  if (country === 'JP') {
    return `<g${tf}><rect x="${n1(x0)}" y="${n1(y0)}" width="${FLAG_W}" height="${FLAG_H}" fill="#ffffff"/><circle cx="${x}" cy="${y}" r="4.2" fill="#BC002D"/>${frame}</g>`;
  }
  return `<g${tf}><rect x="${n1(x0)}" y="${n1(y0)}" width="${FLAG_W}" height="${FLAG_H}" fill="#eef0f3"/>${frame}<text x="${x}" y="${n1(y + 2.3)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="6.5" font-weight="700" fill="#3b4047">${esc(country)}</text></g>`;
}

function textAt(t: string, spot: (typeof SPOTS)[string], colour: string, L: { font: string; italic: boolean }, scale: number): string {
  const size = n1(spot.size * scale);
  const white = colour === '#ffffff' ? ' stroke="#999" stroke-width=".3"' : '';
  const rot = spot.rotate ? ` transform="rotate(${spot.rotate} ${spot.x} ${spot.y})"` : '';
  return `<text x="${spot.x}" y="${spot.y}" text-anchor="middle" font-family="${esc(L.font)}" font-size="${size}"${L.italic ? ' font-style="italic"' : ''} fill="${colour}"${white}${rot}>${esc(t)}</text>`;
}

/**
 * The front and back of the jacket with everything the uniform carries, and a
 * close-up of the lettering beneath. Deterministic: the same uniform always
 * draws the same picture, which is what lets the order keep it as the design
 * the buyer approved.
 */
export function previewSvg(u: GiUniform, opts: { interactive?: boolean } = {}): string {
  const colour = THREAD[u.colour] ?? THREAD.Black;
  const front: string[] = [];
  const back: string[] = [];
  const put = (pos: string, svg: string) => {
    const spot = SPOTS[pos];
    if (!spot) return;
    (spot.view === 'front' ? front : back).push(svg);
  };
  for (const p of embroideryParts(u)) {
    const spot = SPOTS[p.position];
    if (!spot) continue;
    if (p.kind === 'flag') put(p.position, flagSvg(p.country!, spot.x, spot.y, spot.rotate));
    else if (p.kind === 'logo') put(p.position, `<g><circle cx="${spot.x}" cy="${spot.y}" r="7" fill="none" stroke="${colour}" stroke-width=".8" stroke-dasharray="2 1.5"/><text x="${spot.x}" y="${n1(spot.y + 1.8)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="4.5" fill="${colour}">LOGO</text></g>`);
    else {
      const L = lettering(p.text!, u.style, p.kind === 'name' ? u.script : undefined);
      const scale = p.kind === 'name' ? (u.large ? 1.35 : 1) : 0.8;
      put(p.position, textAt(L.text, spot, colour, L, scale));
    }
  }
  const hot = (view: 'front' | 'back') => opts.interactive
    ? Object.entries(SPOTS).filter(([, s]) => s.view === view).map(([pos, s]) => `<circle class="pd-spot" data-spot="${esc(pos)}" cx="${s.x}" cy="${s.y}" r="13" fill="transparent" stroke="#b8902f" stroke-width=".8" stroke-dasharray="2 2"><title>${esc(pos)}</title></circle>`).join('')
    : '';
  const jacket = (x0: number, label: string, isFront: boolean, inner: string) => `
    <g transform="translate(${x0} 0)">
      <path d="M70 22 L130 22 L176 50 L194 104 L166 114 L150 82 L148 196 L52 196 L50 82 L34 114 L6 104 L24 50 Z" fill="#fbfaf6" stroke="#2a2520" stroke-width="2" stroke-linejoin="round"/>
      ${isFront ? '<path d="M84 22 L100 62 M116 22 L100 62 M116 22 L72 128" fill="none" stroke="#2a2520" stroke-width="2" stroke-linecap="round"/>' : '<path d="M84 22 Q100 34 116 22" fill="none" stroke="#2a2520" stroke-width="2"/>'}
      <rect x="50" y="132" width="100" height="10" rx="2" fill="#16130f"/>
      ${inner}${hot(isFront ? 'front' : 'back')}
      <text x="100" y="214" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#6b6257">${label}</text>
    </g>`;
  // The close-up: the lettering at a size that can be read, in its thread colour.
  const L = u.name ? lettering(u.name, u.style, u.script) : null;
  const close = L
    ? `<rect x="40" y="226" width="320" height="32" rx="6" fill="#ffffff" stroke="#d8d2c6"/><text x="200" y="248" text-anchor="middle" font-family="${esc(L.font)}" font-size="${u.large ? 19 : 16}"${L.italic ? ' font-style="italic"' : ''} fill="${colour}"${colour === '#ffffff' ? ' stroke="#999" stroke-width=".5"' : ''}>${esc(L.text)}</text>`
    : '';
  const height = close ? 262 : 222;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 ${height}" role="img" aria-label="Embroidery preview, front and back">${jacket(0, 'Front', true, front.join(''))}${jacket(200, 'Back', false, back.join(''))}${close}</svg>`;
}

/** One sentence under the drawing, saying what it shows. */
export function previewCaption(u: GiUniform, countryName: (code: string) => string = (c) => c): string {
  const parts = embroideryParts(u);
  if (!parts.length) return '';
  const where = (pos: string) => (pos === OTHER_PLACEMENT ? `an agreed placement (${u.otherPlacement || 'to be described'})` : `the ${pos.toLowerCase()}`);
  const said = parts.map((p) => {
    if (p.kind === 'flag') return `the flag of ${countryName(p.country!)} on ${where(p.position)}${u.use === 'competition' ? `, no larger than ${WKF_UNIFORM_RULES.flagMaxCm.w} × ${WKF_UNIFORM_RULES.flagMaxCm.h} cm` : ''}`;
    if (p.kind === 'logo') return `a club logo on ${where(p.position)}`;
    const L = lettering(p.text!, u.style, p.kind === 'name' ? u.script : undefined);
    return `“${L.text}” on ${where(p.position)}`;
  });
  const thread = parts.some((p) => p.kind !== 'flag' && p.kind !== 'logo') && u.colour ? ` in ${u.colour.toLowerCase()} thread` : '';
  return `Preview: ${said.join('; ')}${thread}. The drawing shows positions and colours; names are drawn larger than stitched so they can be read.`;
}
