// What to bring and wear: for a class, a course, a grading, a competition or
// an officiating duty, and where each thing is in the federation shop.
//
// The owner, 14 November 2026: recommend what one must have for the class or
// event at hand — "may be simple like water bottle or towel which comes under
// kit or they may buy as needed". So each item is matched first to a product of
// its own (a product the office tags with the item's key, e.g. "water-bottle"),
// then to a kit whose contents list it, then to the uniform. Nothing is put in
// a basket for anyone, and an item the shop does not sell is still named, so
// the list is useful even before the office adds single items.
//
// The lists are general practice for karate, and the competition ones follow
// the WKF Kumite Competition Rules 2026, Article 2.2.7 (src/lib/wkf-rules.ts).

export type EssentialContext =
  | 'karate-class' | 'kata' | 'kumite' | 'self-defence' | 'competition' | 'grading' | 'officiating' | 'online-class';

export interface Essential {
  /** The tag the office gives a product of its own for this item. */
  key: string;
  item: string;
  why: string;
  /** Words that find the item in a kit's contents. */
  words: string[];
  /** The shop category that supplies it when no product or kit item matches. */
  category?: string;
  /** Something everybody already has (a water bottle, a towel): one's own is fine, and a kit is only mentioned, never priced against it. */
  everyday?: boolean;
}

const GI: Essential = { key: 'karate-gi', item: 'A karate-gi and the belt of your grade', why: 'The uniform every class and grading is taught in.', words: ['karate-gi', 'gi'], category: 'karate-gi' };
const WATER: Essential = { key: 'water-bottle', item: 'A water bottle', why: 'Drink between rounds and at breaks.', words: ['water bottle'], everyday: true };
const TOWEL: Essential = { key: 'towel', item: 'A towel', why: 'For sweat during training and after.', words: ['towel'], everyday: true };
const MOUTH: Essential = { key: 'mouthguard', item: 'A gum shield (mouthguard)', why: 'Compulsory in kumite under the WKF rules.', words: ['mouthguard'] };
const MITTS: Essential = { key: 'kumite-gloves', item: 'Kumite mitts, red and blue', why: 'Compulsory in kumite; you wear the colour of the draw.', words: ['gloves', 'mitts'] };
const SHIN: Essential = { key: 'shin-instep-guards', item: 'Shin pads and foot (instep) protection', why: 'Compulsory in kumite, in red or blue.', words: ['shin', 'instep'] };
const BODY: Essential = { key: 'body-protector', item: 'A body protector (a chest protector for women and girls)', why: 'Compulsory in kumite; under 14s also wear a helmet.', words: ['body protector', 'chest protector'] };
const GROIN: Essential = { key: 'groin-guard', item: 'A groin guard (male athletes)', why: 'Compulsory for male athletes in kumite.', words: ['groin'] };
const BELTS: Essential = { key: 'competition-belts', item: 'Red and blue competition belts', why: 'In competition you wear the belt of the draw, not your grade belt.', words: ['competition red belt', 'competition blue belt', 'red competition belt', 'blue competition belt'] };
const BAG: Essential = { key: 'kit-bag', item: 'A kit bag', why: 'Uniform, protection and water in one place.', words: ['bag', 'backpack'], everyday: true };
const MAT: Essential = { key: 'training-mat', item: 'A training mat', why: 'For floor work and stretching at home.', words: ['mat'] };
const TRIPOD: Essential = { key: 'phone-tripod', item: 'A phone tripod and light', why: 'So the instructor can see you clearly online.', words: ['tripod', 'ring light'] };
const REF: Essential = { key: 'referee-dress', item: 'Referee dress: navy blazer, grey trousers, white shirt, official tie', why: 'The official uniform for referees and judges (WKF rules, Article 2.1).', words: ['blazer'], category: 'referee-judge-kits' };
const WHISTLE: Essential = { key: 'whistle', item: 'A black whistle on a white cord', why: 'Part of the official uniform.', words: ['whistle'] };

/** The kits an item may be found in, for each context: an athlete is never sent to a referee's kit, nor a referee to an athlete's. */
const KIT_CATEGORIES: Record<EssentialContext, string[]> = {
  'karate-class': ['practice-kit', 'wkf-athlete-kits'],
  kata: ['practice-kit', 'wkf-athlete-kits'],
  kumite: ['practice-kit', 'wkf-athlete-kits'],
  'self-defence': ['practice-kit'],
  competition: ['wkf-athlete-kits', 'practice-kit'],
  grading: ['practice-kit'],
  officiating: ['referee-judge-kits'],
  'online-class': ['practice-kit', 'wkf-athlete-kits'],
};

export const ESSENTIALS: Record<EssentialContext, { title: string; items: Essential[] }> = {
  'karate-class': { title: 'What to bring to class', items: [GI, WATER, TOWEL] },
  kata: { title: 'What to bring for kata training', items: [GI, WATER, TOWEL, MAT] },
  kumite: { title: 'What to bring for kumite', items: [GI, MOUTH, MITTS, SHIN, BODY, GROIN, WATER, TOWEL] },
  // Loose training wear is sold since 29 November 2026 (drizzle/0126, shop category "clothing").
  'self-defence': { title: 'What to bring to self-defence classes', items: [{ key: 'self-defence-wear', item: 'Loose, comfortable training clothes, or a karate-gi for the Sunday karate sessions', why: 'You kick, fall and move freely; the Sunday sessions are full karate training.', words: ['training wear', 'training top', 'training trousers'], category: 'clothing' }, WATER, TOWEL] },
  competition: { title: 'What athletes bring to a competition', items: [{ ...GI, item: 'A white karategi (WKF-approved for WKF events)', why: 'Without stripes, piping or personal embroidery; the national flag only on the left breast.' }, BELTS, MOUTH, MITTS, SHIN, BODY, GROIN, BAG, WATER] },
  grading: { title: 'What to bring to a grading', items: [{ ...GI, item: 'A clean white karate-gi and your current belt', why: 'Examiners grade you in uniform.' }, WATER, TOWEL] },
  officiating: { title: 'What officials bring', items: [REF, WHISTLE, BAG] },
  'online-class': { title: 'What you need for online classes', items: [GI, MAT, TRIPOD, WATER, TOWEL] },
};

/** The context a course, fee or event belongs to, from its code and title. */
export function contextFor(input: { code?: string | null; title?: string | null; kind?: string | null }): EssentialContext {
  const t = `${input.code ?? ''} ${input.title ?? ''} ${input.kind ?? ''}`.toLowerCase();
  if (/referee|judge|officiat/.test(t)) return 'officiating';
  if (/self-defen[cs]e|self defen[cs]e/.test(t)) return 'self-defence';
  if (/grading|kyu|dan\b|shodan|nidan|sandan/.test(t)) return 'grading';
  if (/championship|tournament|competition|event_entry|selection|wkf/.test(t)) return /kata/.test(t) && !/kumite/.test(t) ? 'kata' : 'competition';
  if (/kumite|sparring/.test(t)) return 'kumite';
  if (/kata/.test(t)) return 'kata';
  if (/online/.test(t)) return 'online-class';
  return 'karate-class';
}

export interface ShopLike {
  id: number; name: string; slug: string; category: string; tags?: string[];
  photos: Array<{ url: string }>; bom: Array<{ item: string }>;
  fromPaise: number | null; variants: Array<{ pricePaise: number }>; ready: boolean;
}
export interface Recommendation { item: string; why: string; everyday?: boolean; product: { href: string; name: string; fromPaise: number | null; img: string | null; how: 'own' | 'in-kit' | 'category' } | null }

/** The list in one line, for a reminder: "A karate-gi and the belt of your grade; a water bottle; a towel". */
export function bringText(ctx: EssentialContext): string {
  return ESSENTIALS[ctx].items.map((e, i) => (i === 0 ? e.item : e.item.charAt(0).toLowerCase() + e.item.slice(1))).join('; ');
}

const has = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(text));

/**
 * Each thing to bring, with where it is sold: a product of its own first (the
 * office tags it with the item's key), then a kit that contains it, then the
 * category that supplies it. Products that cannot be ordered are left out.
 */
export function recommendFor(ctx: EssentialContext, products: ShopLike[]): Recommendation[] {
  const live = products.filter((p) => p.ready);
  // The kits that suit the context, in the order the context prefers, then the lower price first.
  const order = KIT_CATEGORIES[ctx];
  const kits = live.filter((p) => p.bom.length > 0 && order.includes(p.category))
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || (a.fromPaise ?? 0) - (b.fromPaise ?? 0));
  const view = (p: ShopLike, how: 'own' | 'in-kit' | 'category') => ({ href: `/shop/${p.category}/${p.slug}`, name: p.name, fromPaise: p.fromPaise, img: p.photos[0]?.url ?? null, how });
  return ESSENTIALS[ctx].items.map((e) => {
    const base = { item: e.item, why: e.why, ...(e.everyday ? { everyday: true } : {}) };
    const own = live.find((p) => (p.tags ?? []).includes(e.key) && p.bom.length === 0);
    if (own) return { ...base, product: view(own, 'own') };
    const byCategory = e.category ? live.find((p) => p.category === e.category) : null;
    if (byCategory && e.category === 'karate-gi') return { ...base, product: view(byCategory, 'category') };
    const kit = kits.find((k) => k.bom.some((b) => has(b.item, e.words)));
    if (kit) return { ...base, product: view(kit, 'in-kit') };
    if (byCategory) return { ...base, product: view(byCategory, 'category') };
    return { ...base, product: null };
  });
}
