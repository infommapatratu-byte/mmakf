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
  // Owner, 29 November 2026: "add more clothes and accessories like full loose
  // clothes for self defence ... all kobudo equipment like tonfa and whole set
  // ... agility training set, strength and conditioning set, whole gym
  // equipment" (drizzle/0126).
  { key: 'clothing', no: '05', title: 'Clothing and Accessories', blurb: 'Loose training wear for self-defence, protection for self-defence drills, and the accessories a student carries.' },
  { key: 'kobudo', no: '06', title: 'Kobudo Weapons', blurb: 'Okinawan training weapons: tonfa, bo, sai, nunchaku and kama, one at a time or as a complete set.' },
  { key: 'training-equipment', no: '07', title: 'Training and Gym Equipment', blurb: 'Agility, strength and conditioning, striking, and complete gyms for the home or the dojo.' },
] as const;
export type ShopCategory = (typeof SHOP_CATEGORIES)[number]['key'];
export const SHOP_CATEGORY_KEYS: string[] = SHOP_CATEGORIES.map((c) => c.key);
export const isShopCategory = (k: unknown): k is ShopCategory => typeof k === 'string' && SHOP_CATEGORY_KEYS.includes(k);

export type IllustrationKind = 'gi' | 'practice' | 'kata' | 'kumite' | 'official' | 'gear' | 'kobudo' | 'agility';

/** Which drawing a product gets while it has no photographs (src/components/ShopIllustration.astro). */
export function illustrationFor(category: string, sku: string): IllustrationKind {
  if (category === 'karate-gi') return 'gi';
  if (category === 'practice-kit') return 'practice';
  if (category === 'referee-judge-kits') return 'official';
  if (category === 'clothing') return /PROTECT/i.test(sku) ? 'kumite' : 'gear';
  if (category === 'kobudo') return 'kobudo';
  if (category === 'training-equipment') return 'agility';
  return /KATA/i.test(sku) ? 'kata' : 'kumite';
}

/**
 * What embroidery costs on top of the uniform, in paise, as the office sets it
 * (owner's brief, 12 November 2026: "Keep the base uniform price separate from
 * embroidery charges"). A charge that is ABSENT has not been set: the first
 * embroidery on a uniform is then included in the uniform's price, as it always
 * has been, and every option that would cost extra (large lettering, a second
 * position, a club logo) is not offered at all. Nothing here is a price MMAKF
 * has not entered.
 */
export interface GiCharges {
  /** The first embroidery on a uniform (usually the name). Absent: included. */
  name?: number;
  /** Large lettering, per uniform. Absent: not offered. */
  large?: number;
  /** Each embroidery after the first (club, federation, flag, logo). Absent: one embroidery per uniform. */
  extraPosition?: number;
  /** A club logo, per uniform. Absent: not offered. */
  logo?: number;
  /** Digitising a logo for the machine, once per order. */
  digitisation?: number;
  /** The national flag on the competition-format uniform. Absent: included, as its one embroidery. */
  flag?: number;
  /** From this many embroidered uniforms in one order, the first embroidery costs bulkName instead. */
  bulkFrom?: number;
  bulkName?: number;
}
export const GI_CHARGE_KEYS = ['name', 'large', 'extraPosition', 'logo', 'digitisation', 'flag', 'bulkFrom', 'bulkName'] as const;

/** The two uniforms the brief separates: option A (training, personalised) and option B (competition format). */
export type GiUse = 'training' | 'competition';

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
  /** Which of the two uniforms are sold (drizzle/0086). Absent: training only. */
  uses?: GiUse[];
  /** Writing systems the embroiderer can stitch. Absent: Latin letters only. */
  scripts?: string[];
  /** Federation names a buyer authorised to use one may have embroidered. */
  federations?: string[];
  /** Whether a national flag can be embroidered. */
  flags?: boolean;
  /** Ask the first name and surname separately from the name to embroider. */
  askNames?: boolean;
  charges?: GiCharges;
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
/**
 * The letters each writing system may use. A name typed in a script the
 * embroiderer cannot stitch is refused here rather than discovered at the
 * machine; Latin covers accented letters (é, ñ, ü).
 */
const SCRIPT_OK: Record<string, RegExp> = {
  Latin: /^[\p{Script=Latin} .'-]*$/u,
  Japanese: /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC\u30FB \u3000]*$/u,
  Devanagari: /^[\p{Script=Devanagari} .]*$/u,
};
export const GI_SCRIPTS = Object.keys(SCRIPT_OK);
/** A club or academy name: letters, digits, spaces and . ' & -. */
const CLUB_OK = /^[\p{Script=Latin}0-9 .'&-]*$/u;
/** The placement a buyer describes in words, agreed with the office before stitching. */
export const OTHER_PLACEMENT = 'Other approved placement';
/** Where the competition-format uniform carries the flag (WKF rules, src/lib/wkf-rules.ts). */
export const COMPETITION_FLAG_POSITION = 'Left chest';

export interface GiUniform {
  /** Absent for the training uniform; 'competition' for the competition format. */
  use?: 'competition';
  size: string; fit: string; name: string; position: string; colour: string; style: string;
  firstName?: string; surname?: string;
  /** Absent for Latin letters. */
  script?: string;
  large?: boolean;
  club?: { name: string; position: string; authorised: true };
  federation?: { name: string; position: string; authorised: true };
  flag?: { country: string; position: string };
  logo?: { position: string };
  nationality?: string;
  otherPlacement?: string;
  confirmed?: boolean;
}

const COUNTRY = /^[A-Z]{2}$/;

/** The longest name an athlete identification carries. */
export const ID_NAME_MAX = 30;

/**
 * One uniform, checked against the Gi's options.
 *
 * The competition format (option B) and the training uniform (option A) are
 * offered DIFFERENT embroidery, as the brief requires: the competition format
 * takes no personal name and nothing but the national flag, on the left
 * breast, which is where and how large the WKF rules allow it. A name sent for
 * it is refused, not quietly dropped, so the buyer knows it will not be there.
 */
export function validateGiUniform(config: GiConfig, u: any, i: number): GiUniform {
  const n = i + 1;
  const fit = text(u?.fit, 40);
  if (!config.fits.includes(fit)) throw new PersonalisationError(`Choose the cut (men's, women's or children's) for uniform ${n}.`);
  const size = text(u?.size, 20);
  if (!config.sizes.includes(size)) throw new PersonalisationError(`Choose a size for uniform ${n}.`);
  const sizes = giSizesFor(config, fit);
  if (!sizes.includes(size)) throw new PersonalisationError(`The ${fit.toLowerCase()} comes in sizes up to ${sizes[sizes.length - 1]}: choose one for uniform ${n}, or the women's or men's cut.`);
  const uses: GiUse[] = config.uses?.length ? config.uses : ['training'];
  const use: GiUse = u?.use === 'competition' ? 'competition' : 'training';
  if (!uses.includes(use)) throw new PersonalisationError(`The ${use} uniform is not offered: choose the ${uses[0]} uniform for uniform ${n}.`);
  const charges = config.charges ?? {};
  const nationality = COUNTRY.test(text(u?.nationality, 2)) ? text(u?.nationality, 2) : '';
  const flagCountry = text(u?.flag?.country, 2);
  if (flagCountry && (!COUNTRY.test(flagCountry) || config.flags === false)) throw new PersonalisationError(`Choose the country of the flag on uniform ${n} from the list.`);

  if (use === 'competition') {
    if (text(u?.name, 60) || u?.club?.name || u?.federation?.name || u?.logo || u?.large) {
      throw new PersonalisationError(`Uniform ${n} is the competition format: the WKF rules allow no personal name or other embroidery on it, only the national flag on the left breast. For a name, choose the training uniform.`);
    }
    const base: GiUniform = { use: 'competition', size, fit, name: '', position: '', colour: '', style: '', ...(nationality ? { nationality } : {}) };
    if (!flagCountry) return base;
    if (u?.confirmed !== true) throw new PersonalisationError(`Confirm the flag and its position on uniform ${n}.`);
    return { ...base, position: COMPETITION_FLAG_POSITION, flag: { country: flagCountry, position: COMPETITION_FLAG_POSITION }, confirmed: true };
  }

  const scripts = config.scripts?.length ? config.scripts : ['Latin'];
  const script = text(u?.script, 20) || 'Latin';
  if (!scripts.includes(script) || !SCRIPT_OK[script]) throw new PersonalisationError(`The embroidery on uniform ${n} can be stitched in ${scripts.join(' or ')} letters only.`);
  const name = text(u?.name, config.nameMax);
  if (!SCRIPT_OK[script].test(name) || (script === 'Latin' && !EMBROIDERY_OK.test(name))) {
    throw new PersonalisationError(script === 'Latin'
      ? `The name on uniform ${n} can use letters, spaces, full stops, hyphens and apostrophes only.`
      : `The name on uniform ${n} must be written in ${script} characters, exactly as it should be stitched.`);
  }
  const used: string[] = [];
  const place = (raw: unknown, what: string): string => {
    const pos = text(raw, 40);
    if (!config.positions.includes(pos)) throw new PersonalisationError(`Choose where the ${what} goes on uniform ${n}.`);
    if (used.includes(pos)) throw new PersonalisationError(`Uniform ${n}: the ${what} needs a position of its own; ${pos.toLowerCase()} is already used.`);
    used.push(pos);
    return pos;
  };
  const out: GiUniform = { size, fit, name: '', position: '', colour: '', style: '' };
  let parts = 0;
  let lettered = false;
  if (name) {
    out.name = name;
    out.position = place(u?.position, 'name');
    parts++;
    lettered = true;
    if (config.askNames) {
      const firstName = text(u?.firstName, 40);
      const surname = text(u?.surname, 40);
      if (!firstName) throw new PersonalisationError(`Give the first name of the wearer of uniform ${n} (and the surname, if there is one).`);
      if (!EMBROIDERY_OK.test(firstName) || !EMBROIDERY_OK.test(surname)) throw new PersonalisationError(`The first name and surname for uniform ${n} can use letters, spaces, full stops, hyphens and apostrophes only.`);
      out.firstName = firstName;
      if (surname) out.surname = surname;
    }
    if (u?.large) {
      if (charges.large == null) throw new PersonalisationError('Large lettering is not offered yet.');
      out.large = true;
    }
  }
  if (script !== 'Latin') out.script = script;
  if (u?.club?.name) {
    const club = text(u.club.name, 40);
    if (club.length < 2 || !CLUB_OK.test(club)) throw new PersonalisationError(`The club or academy name on uniform ${n} can use letters, numbers, spaces and . ' & - only.`);
    if (u.club.authorised !== true) throw new PersonalisationError(`Confirm that you are authorised to use the club or academy name on uniform ${n}.`);
    out.club = { name: club, position: place(u.club.position, 'club or academy name'), authorised: true };
    parts++;
    lettered = true;
  }
  if (u?.federation?.name) {
    const fed = text(u.federation.name, 60);
    if (!(config.federations ?? []).includes(fed)) throw new PersonalisationError(`Choose the federation name for uniform ${n} from the list.`);
    if (u.federation.authorised !== true) throw new PersonalisationError(`Confirm that you are authorised to use the federation name on uniform ${n}.`);
    out.federation = { name: fed, position: place(u.federation.position, 'federation name'), authorised: true };
    parts++;
    lettered = true;
  }
  if (flagCountry) {
    out.flag = { country: flagCountry, position: place(u?.flag?.position, 'flag') };
    parts++;
  }
  if (u?.logo) {
    if (charges.logo == null) throw new PersonalisationError('A club logo is not offered yet.');
    out.logo = { position: place(u.logo.position, 'logo') };
    parts++;
  }
  if (nationality) out.nationality = nationality;
  if (parts === 0) return out;
  if (parts > 1 && charges.extraPosition == null) {
    throw new PersonalisationError(`Uniform ${n} can carry one embroidery: choose the name, or one other item.`);
  }
  if (lettered) {
    const colour = text(u?.colour, 40);
    const style = text(u?.style, 40);
    if (!config.colours.includes(colour)) throw new PersonalisationError(`Choose the thread colour for uniform ${n}.`);
    if (!config.styles.includes(style)) throw new PersonalisationError(`Choose the lettering style for uniform ${n}.`);
    out.colour = colour;
    out.style = style;
  }
  if (used.includes(OTHER_PLACEMENT)) {
    const other = text(u?.otherPlacement, 80);
    if (other.length < 3) throw new PersonalisationError(`Describe the other placement on uniform ${n}; the office confirms it with you before stitching.`);
    out.otherPlacement = other;
  }
  // Nothing is embroidered until the buyer has checked it: a name is
  // stitched exactly as typed and cannot be unpicked.
  if (u?.confirmed !== true) throw new PersonalisationError(`Confirm the spelling and design of the embroidery on uniform ${n}.`);
  out.confirmed = true;
  return out;
}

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
    const uniforms: GiUniform[] = list.map((u: any, i: number) => validateGiUniform(config, u, i));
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
      // Owner, 30 November 2026: "Give the athlete's weight in kilograms" was
      // shown for a weight given in kilograms that was out of range. The
      // message now says the range, and what was entered.
      const given = (v: unknown) => String(v ?? '').trim() !== '';
      if (!Number.isFinite(h) || h < 90 || h > 230) {
        throw new PersonalisationError(given(p.heightCm) && Number.isFinite(h)
          ? `Height must be between 90 and 230 cm; ${h} cm was entered.`
          : 'Give the athlete’s height in centimetres (90 to 230).');
      }
      if (!Number.isFinite(w) || w < 15 || w > 200) {
        throw new PersonalisationError(given(p.weightKg) && Number.isFinite(w)
          ? `Weight must be between 15 and 200 kg; ${w} kg was entered.`
          : 'Give the athlete’s weight in kilograms (15 to 200).');
      }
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
      const lead = `${p.uniforms.length > 1 ? `uniform ${i + 1}: ` : ''}${u.use === 'competition' ? 'competition format, ' : ''}${u.fit}, size ${u.size}`;
      if (u.use === 'competition') return `${lead}, no name, ${u.flag ? `flag ${u.flag.country} on the left breast (at most 12 x 8 cm)` : 'no flag'}`;
      const bits: string[] = [];
      if (u.name) bits.push(`"${u.name}"${u.script ? ` (${u.script})` : ''}, ${u.position}, ${u.colour}, ${u.style}${u.large ? ', large' : ''}`);
      if (u.club) bits.push(`club "${u.club.name}", ${u.club.position}`);
      if (u.federation) bits.push(`federation "${u.federation.name}", ${u.federation.position}`);
      if (u.flag) bits.push(`flag ${u.flag.country}, ${u.flag.position}`);
      if (u.logo) bits.push(`club logo, ${u.logo.position}`);
      if (u.otherPlacement) bits.push(`other placement: ${u.otherPlacement}`);
      return `${lead}, ${bits.length ? bits.join(', ') : 'no name'}`;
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
