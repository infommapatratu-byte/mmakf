// Personalisation for the four-category shop (brief of 11 November 2026):
// Karate-Gi sizes and embroidery, kit sizes, and officials' measurements.
//
// One module for both sides. The product page uses it to build the form and
// the order code uses it to REFUSE anything the form would not have allowed,
// because a basket in localStorage can be edited by anyone. Pure functions,
// unit-tested in tests/shop-categories.test.ts.

export const SHOP_CATEGORIES = [
  { key: 'karate-gi', no: '01', title: 'General Practice Karate-Gi', blurb: 'Single uniforms, double sets and multiple orders, each with its own size and embroidered name.' },
  { key: 'practice-kit', no: '02', title: 'Normal Complete Karate Practice Kit', blurb: 'Everything a student needs to train at the dojo and online, in one kit.' },
  { key: 'wkf-athlete-kits', no: '03', title: 'Professional WKF Athlete Kits', blurb: 'Separate kits for kata and for kumite athletes, built to WKF competition requirements.' },
  { key: 'referee-judge-kits', no: '04', title: 'Professional Referee & Judge Collection', blurb: 'Official dress and officiating equipment for national and international referees and judges.' },
] as const;
export type ShopCategory = (typeof SHOP_CATEGORIES)[number]['key'];
export const SHOP_CATEGORY_KEYS: string[] = SHOP_CATEGORIES.map((c) => c.key);
export const isShopCategory = (k: unknown): k is ShopCategory => typeof k === 'string' && SHOP_CATEGORY_KEYS.includes(k);

/** Which drawing a product gets while it has no photographs (src/components/ShopIllustration.astro). */
export function illustrationFor(category: string, sku: string): 'gi' | 'practice' | 'kata' | 'kumite' | 'official' {
  if (category === 'karate-gi') return 'gi';
  if (category === 'practice-kit') return 'practice';
  if (category === 'referee-judge-kits') return 'official';
  return /KATA/i.test(sku) ? 'kata' : 'kumite';
}

export interface GiConfig {
  kind: 'gi';
  /** Uniforms in one unit of this variant is decided by the variant label, see uniformsFor(). */
  sizes: string[];
  /** The cut of each uniform (men's, women's, children's). */
  fits: string[];
  positions: string[];
  colours: string[];
  styles: string[];
  nameMax: number;
  /** The children's cut comes in these sizes only (drizzle/0082). */
  childFit?: string;
  childSizes?: string[];
}
export interface Measurement { key: string; label: string; min: number; max: number }
export interface SizesConfig {
  kind: 'sizes';
  items: Array<{ key: string; label: string; options: string[] }>;
  /** Ask height and weight, which the office uses to size protective equipment. */
  bodyMetrics: boolean;
  /** The athlete's sex, where it decides equipment (a female chest protector, the right groin guard). */
  genders?: string[];
  /** The athlete's age group; the child group is limited to childSizes and the children's cut. */
  ageGroups?: string[];
  childAgeGroup?: string;
  childSizes?: string[];
  /** The cut of the kit's Karate-Gi: by sex ("Female", "Male"), and "child" for the child group. */
  giCuts?: Record<string, string>;
  /** Measurements asked only for one sex, e.g. the chest for a female chest protector. */
  genderMeasurements?: Record<string, Measurement[]>;
  /** The name for the kit's personalised athlete identification (bag, backpack, labels; drizzle/0083). */
  idName?: boolean;
}
export interface OfficialConfig {
  kind: 'official';
  /** International kits also collect country, federation and the dress rules that apply. */
  international: boolean;
  /** Men's or women's tailoring. */
  tailoring?: string[];
  /** onlyFor: asked only for these tailorings; labelFor: the label a tailoring uses (bust, not chest). */
  measurements: Array<Measurement & { onlyFor?: string[]; labelFor?: Record<string, string> }>;
}
export type PersonalisationConfig = GiConfig | SizesConfig | OfficialConfig;

export class PersonalisationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersonalisationError';
  }
}

/** How many uniforms one unit of a gi variant contains: the double set has two. */
export function uniformsFor(variantSku: string): number {
  return /-DOUBLE$/i.test(variantSku) ? 2 : 1;
}

/** The Gi sizes a cut comes in: the children's cut stops at the largest child size. */
export function giSizesFor(config: GiConfig, fit: string): string[] {
  return config.childFit && fit === config.childFit && config.childSizes?.length ? config.childSizes : config.sizes;
}
/** Whether a kit's athlete is in the child age group. */
export const isChildGroup = (config: SizesConfig, ageGroup: string) => Boolean(config.childAgeGroup && ageGroup === config.childAgeGroup);
/** The cut of a kit's Karate-Gi, decided by the athlete's sex and age group. */
export function kitGiCut(config: SizesConfig, gender: string, ageGroup: string): string | null {
  if (isChildGroup(config, ageGroup)) return config.giCuts?.child ?? null;
  return config.giCuts?.[gender] ?? null;
}
/** The sizes offered for a kit item: a child's Gi is limited to the children's sizes. */
export function kitItemOptions(config: SizesConfig, itemKey: string, ageGroup: string): string[] {
  const item = config.items.find((i) => i.key === itemKey);
  if (!item) return [];
  return itemKey === 'gi' && isChildGroup(config, ageGroup) && config.childSizes?.length ? config.childSizes : item.options;
}
/** The measurements an official gives for a tailoring, with that tailoring's labels. */
export function officialMeasurements(config: OfficialConfig, tailoring: string): Measurement[] {
  return config.measurements
    .filter((m) => !m.onlyFor || !tailoring || m.onlyFor.includes(tailoring))
    .map((m) => ({ key: m.key, label: (tailoring && m.labelFor?.[tailoring]) || m.label, min: m.min, max: m.max }));
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
/** Embroidery is stitched exactly as typed, so only letters, spaces and . - ' are accepted. */
const EMBROIDERY_OK = /^[\p{L} .'-]*$/u;

export interface GiUniform { size: string; fit: string; name: string; position: string; colour: string; style: string; confirmed?: boolean }

/** The longest name an athlete identification carries. */
export const ID_NAME_MAX = 30;

/**
 * Check what a buyer asked for against the product's own options. Returns the
 * cleaned record to store on the order line, or throws PersonalisationError
 * with a sentence the buyer can act on.
 */
export function validatePersonalisation(config: PersonalisationConfig | null | undefined, input: unknown, ctx: { variantSku: string; quantity: number }): Record<string, unknown> | null {
  if (!config) return null;
  const p = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, any>) : null;
  if (!p) throw new PersonalisationError('This item needs its details (size and the rest) before it can be ordered.');
  if (ctx.quantity !== 1) throw new PersonalisationError('Each personalised item is ordered one at a time, with its own details.');

  if (config.kind === 'gi') {
    const want = uniformsFor(ctx.variantSku);
    const list = Array.isArray(p.uniforms) ? p.uniforms : [];
    if (list.length !== want) throw new PersonalisationError(want === 2 ? 'A double set needs the details of both uniforms.' : 'Give the size of the uniform.');
    const uniforms: GiUniform[] = list.map((u: any, i: number) => {
      const fit = text(u?.fit, 40);
      if (!config.fits.includes(fit)) throw new PersonalisationError(`Choose the cut (men's, women's or children's) for uniform ${i + 1}.`);
      const size = text(u?.size, 20);
      if (!config.sizes.includes(size)) throw new PersonalisationError(`Choose a size for uniform ${i + 1}.`);
      const sizes = giSizesFor(config, fit);
      if (!sizes.includes(size)) throw new PersonalisationError(`The ${fit.toLowerCase()} comes in sizes up to ${sizes[sizes.length - 1]}: choose one for uniform ${i + 1}, or the women's or men's cut.`);
      const name = text(u?.name, config.nameMax);
      if (!EMBROIDERY_OK.test(name)) throw new PersonalisationError(`The name on uniform ${i + 1} can use letters, spaces, full stops, hyphens and apostrophes only.`);
      if (!name) return { size, fit, name: '', position: '', colour: '', style: '' };
      const position = text(u?.position, 40);
      const colour = text(u?.colour, 40);
      const style = text(u?.style, 40);
      if (!config.positions.includes(position)) throw new PersonalisationError(`Choose where the name goes on uniform ${i + 1}.`);
      if (!config.colours.includes(colour)) throw new PersonalisationError(`Choose the thread colour for uniform ${i + 1}.`);
      if (!config.styles.includes(style)) throw new PersonalisationError(`Choose the lettering style for uniform ${i + 1}.`);
      // Nothing is embroidered until the buyer has checked it: a name is
      // stitched exactly as typed and cannot be unpicked.
      if (u?.confirmed !== true) throw new PersonalisationError(`Confirm the spelling and design of the name on uniform ${i + 1}.`);
      return { size, fit, name, position, colour, style, confirmed: true };
    });
    if (want === 2 && uniforms[0].size !== uniforms[1].size) throw new PersonalisationError('Both uniforms in a double set are the same size. For two sizes, order two single uniforms.');
    return { kind: 'gi', uniforms };
  }

  if (config.kind === 'sizes') {
    const out: Record<string, unknown> = { kind: 'sizes' };
    let gender = '';
    if (config.genders?.length) {
      gender = text(p.gender, 20);
      if (!config.genders.includes(gender)) throw new PersonalisationError('Say whether the kit is for a female or a male athlete, so the protective equipment fits.');
      out.gender = gender;
    }
    let ageGroup = '';
    if (config.ageGroups?.length) {
      ageGroup = text(p.ageGroup, 40);
      if (!config.ageGroups.includes(ageGroup)) throw new PersonalisationError('Choose the athlete’s age group, so the equipment is the right size.');
      out.ageGroup = ageGroup;
    }
    const sizes: Record<string, string> = {};
    for (const item of config.items) {
      const v = text(p.sizes?.[item.key], 20);
      const options = kitItemOptions(config, item.key, ageGroup);
      if (!options.includes(v)) {
        throw new PersonalisationError(item.key === 'gi' && isChildGroup(config, ageGroup) && item.options.includes(v)
          ? `A child’s Karate-Gi comes in sizes up to ${options[options.length - 1]}.`
          : `Choose the ${item.label.toLowerCase()}.`);
      }
      sizes[item.key] = v;
    }
    out.sizes = sizes;
    if (config.idName) {
      const idName = text(p.idName, ID_NAME_MAX);
      if (idName.length < 2 || !EMBROIDERY_OK.test(idName)) throw new PersonalisationError('Give the athlete’s name for the personalised identification, in letters, spaces, full stops, hyphens and apostrophes.');
      out.idName = idName;
    }
    const cut = kitGiCut(config, gender, ageGroup);
    if (cut) out.giCut = cut;
    const extra = config.genderMeasurements?.[gender] ?? [];
    if (extra.length) {
      const m: Record<string, number> = {};
      for (const x of extra) {
        const v = Number(p.measurements?.[x.key]);
        if (!Number.isFinite(v) || v < x.min || v > x.max) throw new PersonalisationError(`Give the ${x.label.replace(/^./, (c) => c.toLowerCase())} (${x.min}–${x.max}).`);
        m[x.key] = Math.round(v * 10) / 10;
      }
      out.measurements = m;
    }
    if (config.bodyMetrics) {
      const h = Number(p.heightCm);
      const w = Number(p.weightKg);
      if (!Number.isFinite(h) || h < 90 || h > 230) throw new PersonalisationError('Give the athlete’s height in centimetres.');
      if (!Number.isFinite(w) || w < 15 || w > 200) throw new PersonalisationError('Give the athlete’s weight in kilograms.');
      out.heightCm = Math.round(h);
      out.weightKg = Math.round(w);
    }
    return out;
  }

  // Officials' dress is tailored: nothing is confirmed without measurements.
  const designation = text(p.designation, 80);
  if (designation.length < 2) throw new PersonalisationError('Give your designation (for example, Referee or Judge).');
  const out: Record<string, unknown> = { kind: 'official', designation };
  if (config.tailoring?.length) {
    const tailoring = text(p.tailoring, 40);
    if (!config.tailoring.includes(tailoring)) throw new PersonalisationError('Choose men’s or women’s tailoring.');
    out.tailoring = tailoring;
  }
  if (config.international) {
    const insignia = text(p.insignia, 200);
    const country = text(p.country, 60);
    const federation = text(p.federation, 120);
    const dressRules = text(p.dressRules, 400);
    if (country.length < 2) throw new PersonalisationError('Give the country you officiate for.');
    if (federation.length < 2) throw new PersonalisationError('Give the federation or continental body you officiate under.');
    if (dressRules.length < 2) throw new PersonalisationError('Describe the dress rules that apply to you (or write "standard WKF").');
    if (insignia.length < 2) throw new PersonalisationError('List the national insignia you are authorised to wear (or write "none").');
    Object.assign(out, { country, federation, dressRules, insignia });
  }
  const measurements: Record<string, number> = {};
  for (const m of officialMeasurements(config, String(out.tailoring ?? ''))) {
    const v = Number(p.measurements?.[m.key]);
    if (!Number.isFinite(v) || v < m.min || v > m.max) throw new PersonalisationError(`Give your ${m.label.toLowerCase()} (${m.min}–${m.max}).`);
    measurements[m.key] = Math.round(v * 10) / 10;
  }
  out.measurements = measurements;
  return out;
}

/** One line for the receipt and the office: what was asked for. */
export function personalisationSummary(p: Record<string, any> | null | undefined): string {
  if (!p) return '';
  if (p.kind === 'gi') {
    return (p.uniforms as GiUniform[]).map((u, i) => {
      const who = u.name ? `"${u.name}", ${u.position}, ${u.colour}, ${u.style}` : 'no name';
      return `${p.uniforms.length > 1 ? `uniform ${i + 1}: ` : ''}${u.fit}, size ${u.size}, ${who}`;
    }).join('; ');
  }
  if (p.kind === 'sizes') {
    const parts: string[] = [];
    if (p.gender) parts.push(`${p.gender} athlete`);
    if (p.ageGroup) parts.push(p.ageGroup);
    if (p.idName) parts.push(`identification "${p.idName}"`);
    if (p.giCut) parts.push(p.giCut);
    parts.push(...Object.entries(p.sizes as Record<string, string>).map(([k, v]) => `${k} ${v}`));
    if (p.measurements) parts.push(...Object.entries(p.measurements as Record<string, number>).map(([k, v]) => `${k} ${v} cm`));
    if (p.heightCm) parts.push(`${p.heightCm} cm`, `${p.weightKg} kg`);
    return parts.join(', ');
  }
  if (p.kind === 'official') {
    const parts = [p.designation, p.tailoring].filter(Boolean);
    if (p.country) parts.push(p.country, p.federation);
    parts.push('measurements given');
    return parts.join(', ');
  }
  return '';
}

/** Whether the office has added any photograph of the product. */
export function hasPhotos(product: { gallery?: unknown; imageUrl?: string | null }): boolean {
  return (Array.isArray(product.gallery) ? product.gallery.length : 0) + (product.imageUrl ? 1 : 0) > 0;
}

/**
 * Whether a product can be ordered online yet, and what is missing. A buyer
 * must see what is in the box and when it will be dispatched before paying.
 *
 * A photograph is not required: the owner opened ordering on 12 November 2026
 * before photographs were taken. Until the office adds them, the page shows a
 * drawn illustration, captioned as one, never a photograph of something else.
 */
export function orderReadiness(product: { gallery?: unknown; imageUrl?: string | null; bom?: unknown; fulfilment?: string | null; leadTimeDays?: number | null; shopCategory?: string | null }): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  const kit = product.shopCategory && product.shopCategory !== 'karate-gi';
  if (kit && !(Array.isArray(product.bom) && product.bom.length > 0)) missing.push('the itemised contents list');
  if (product.fulfilment === 'made_to_order' && !(Number.isInteger(product.leadTimeDays) && (product.leadTimeDays as number) > 0)) missing.push('the dispatch time');
  return { ready: missing.length === 0, missing };
}
