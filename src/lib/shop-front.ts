// The shop front's view of the catalogue: the purchasable configurations, what
// each includes at a glance, what goes with what, and a search that knows the
// words buyers use. Pure functions over the product records, so the same
// answers come out on /shop, on product pages and in tests.
//
// Nothing here is a statistic: there is no "popular" or "best selling" order,
// because MMAKF has no sales history to show yet and inventing one would be a
// claim about other buyers.
import { SHOP_CATEGORIES, uniformsFor } from './shop-personalisation';

export type ShopView = {
  id: number; sku: string; slug: string; name: string; summary: string | null; category: string;
  photos: Array<{ url: string; alt: string; representative?: boolean }>;
  bom: Array<{ section?: string; item: string; qty: string | number | null; use?: string; highlight?: boolean }>;
  variants: Array<{ id: number; sku: string; label: string; pricePaise: number }>;
  leadTimeDays: number | null; ready: boolean; personalisation: any;
  /** Words the office added for search and filters (drizzle/0084). */
  tags?: string[];
  featured?: boolean;
};

/** Where the shop's filters put a product: discipline, level and who it is for. */
export function productTags(p: ShopView): { discipline: 'kata' | 'kumite' | 'all' | 'officiating'; level: 'training' | 'competition' | 'officiating'; audience: string[] } {
  if (p.category === 'referee-judge-kits') return { discipline: 'officiating', level: 'officiating', audience: ['referees', 'judges'] };
  if (p.category === 'wkf-athlete-kits') return { discipline: /KATA/i.test(p.sku) ? 'kata' : 'kumite', level: 'competition', audience: ['athletes'] };
  if (p.category === 'clothing' || p.category === 'kobudo' || p.category === 'training-equipment') return { discipline: 'all', level: 'training', audience: ['students'] };
  return { discipline: 'all', level: 'training', audience: p.category === 'karate-gi' ? ['beginners', 'students', 'children'] : ['beginners', 'students'] };
}

/** One card per purchasable configuration: the Gi's single uniform and double set are two. */
export interface Configuration {
  key: string; productId: number; variantId: number; name: string; category: string; categoryTitle: string;
  pricePaise: number; priceNote: string | null; href: string; summary: string | null;
  photo: { url: string; alt: string } | null; keyItems: string[]; leadTimeDays: number | null; ready: boolean;
  tags: ReturnType<typeof productTags>;
}

/** The few things a buyer looks for first: the highlighted and competition items, then the rest. */
export function keyItems(p: ShopView, n = 4): string[] {
  if (!p.bom.length) {
    if (p.personalisation?.kind === 'gi') {
      const sizes: string[] = p.personalisation.sizes ?? [];
      return ['Jacket and trousers', 'Name embroidery, if you want it', sizes.length ? `Sizes ${sizes[0]} to ${sizes[sizes.length - 1]}` : ''].filter(Boolean);
    }
    return [];
  }
  const fmt = (b: ShopView['bom'][number]) => (b.qty && String(b.qty) !== '1' ? `${b.item} (${b.qty})` : b.item);
  const first = p.bom.filter((b) => b.highlight);
  const comp = p.bom.filter((b) => !b.highlight && b.use === 'competition');
  const rest = p.bom.filter((b) => !b.highlight && b.use !== 'competition');
  return [...first, ...comp, ...rest].slice(0, n).map(fmt);
}

export function configurations(products: ShopView[]): Configuration[] {
  const out: Configuration[] = [];
  const order: string[] = SHOP_CATEGORIES.map((c) => c.key);
  for (const p of [...products].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))) {
    const cat = SHOP_CATEGORIES.find((c) => c.key === p.category);
    const base = {
      productId: p.id, category: p.category, categoryTitle: cat?.title ?? '', summary: p.summary,
      photo: p.photos[0] ? { url: p.photos[0].url, alt: p.photos[0].alt } : null,
      keyItems: keyItems(p), leadTimeDays: p.leadTimeDays, ready: p.ready, tags: productTags(p),
    };
    const href = `/shop/${p.category}/${p.slug}`;
    if (p.personalisation?.kind === 'gi' && p.variants.length > 1) {
      for (const v of p.variants) {
        const two = uniformsFor(v.sku) === 2;
        out.push({
          ...base, key: v.sku, variantId: v.id, pricePaise: v.pricePaise,
          name: two ? 'Double Karate-Gi Set' : 'Single Karate-Gi',
          priceNote: two ? 'two uniforms, same size' : 'or several, the same price each, sizes can differ',
          href: `${href}?set=${two ? 'double' : 'single'}`,
          summary: two ? 'Two complete uniforms in one size, each with its own embroidered name if you want one.' : p.summary,
        });
      }
      continue;
    }
    out.push({ ...base, key: p.sku, variantId: p.variants[0]?.id ?? 0, name: p.name, pricePaise: p.variants[0]?.pricePaise ?? 0, priceNote: null, href });
  }
  return out.filter((c) => c.pricePaise > 0);
}

/**
 * What goes with a product: the next step for a student, the other WKF kit for
 * an athlete, the other officials' kit for a referee. Karate only, and only a
 * suggestion: nothing is ever added to the basket for the buyer.
 */
export function relatedTo(p: ShopView, all: ShopView[]): Array<{ product: ShopView; why: string }> {
  const first = (pred: (x: ShopView) => boolean) => all.find((x) => x.id !== p.id && pred(x));
  const kata = first((x) => x.category === 'wkf-athlete-kits' && /KATA/i.test(x.sku));
  const kumite = first((x) => x.category === 'wkf-athlete-kits' && /KUMITE/i.test(x.sku));
  const practice = first((x) => x.category === 'practice-kit');
  const gi = first((x) => x.category === 'karate-gi');
  const out: Array<{ product: ShopView | undefined; why: string }> = [];
  switch (p.category) {
    case 'karate-gi':
      out.push({ product: practice, why: 'Everything else a student trains with, in one kit' });
      break;
    case 'practice-kit':
      out.push({ product: gi, why: 'A spare uniform, with a name embroidered' }, { product: kumite, why: 'The next step for a student entering kumite competition' });
      break;
    case 'wkf-athlete-kits': {
      const isKata = /KATA/i.test(p.sku);
      out.push({ product: isKata ? kumite : kata, why: isKata ? 'For an athlete who also competes in kumite' : 'For an athlete who also competes in kata' }, { product: gi, why: 'Training uniforms with a name embroidered' });
      break;
    }
    case 'referee-judge-kits':
      for (const x of all.filter((y) => y.id !== p.id && y.category === 'referee-judge-kits')) {
        out.push({ product: x, why: /INTERNATIONAL/i.test(x.sku) ? 'For officials at international and continental events' : 'For officials at national events' });
      }
      break;
    // Clothing, kobudo and gym equipment (drizzle/0126): the whole set for a
    // single item, then what sits beside it in the same collection.
    case 'clothing':
    case 'kobudo':
    case 'training-equipment': {
      const set = all.find((x) => x.id !== p.id && x.category === p.category && /-SET$|-PACKAGE$/.test(x.sku));
      if (set && !/-SET$|-PACKAGE$/.test(p.sku)) out.push({ product: set, why: p.category === 'kobudo' ? 'Every kobudo weapon in one set' : 'Everything in one package' });
      for (const x of all.filter((y) => y.id !== p.id && y.category === p.category && y.id !== set?.id).slice(0, 2)) {
        out.push({ product: x, why: `Also in ${SHOP_CATEGORIES.find((c) => c.key === p.category)?.title ?? 'this collection'}` });
      }
      break;
    }
  }
  return out.filter((r): r is { product: ShopView; why: string } => !!r.product);
}

// ─── Search ──────────────────────────────────────────────────────────────────

/** The words buyers use, each mapped to the word the catalogue uses. */
export const SYNONYMS: Record<string, string[]> = {
  gi: ['karate-gi', 'karategi', 'uniform', 'uniforms', 'dogi', 'suit'],
  mouthguard: ['mouth guard', 'gum shield', 'gumshield', 'teeth guard'],
  gloves: ['mitts', 'mitt', 'glove', 'hand protector', 'hand protectors'],
  shin: ['shin pads', 'shin pad', 'leg guard', 'leg guards'],
  instep: ['instep protectors', 'instep protector', 'foot protectors', 'foot protector', 'foot guards'],
  protector: ['protection', 'pad', 'pads', 'guard'],
  head: ['headgear', 'helmet'],
  referee: ['judge', 'judges', 'official', 'officials', 'umpire', 'refree', 'referees', 'officiating'],
  female: ['women', 'woman', 'ladies', 'lady', 'girl', 'girls', 'womens'],
  male: ['men', 'man', 'boy', 'boys', 'mens'],
  child: ['children', 'kids', 'kid', 'junior', 'juniors'],
  beginner: ['beginners', 'starter', 'starting', 'new'],
  embroidery: ['embroidered', 'name', 'personalised', 'personalized', 'custom'],
  competition: ['tournament', 'championship', 'professional', 'pro'],
  belt: ['belts', 'obi'],
  bag: ['backpack', 'holdall'],
  // Kobudo, clothing and gym words (drizzle/0126).
  nunchaku: ['nunchucks', 'nunchuck', 'nunchuk', 'nunchuks', 'nanchaku'],
  tonfa: ['tongfa', 'tuifa'],
  kobudo: ['weapons', 'weapon', 'kobujutsu'],
  bo: ['staff', 'lathi', 'stick'],
  dumbbells: ['dumbbell', 'dumbell', 'dumbells', 'weights'],
  gym: ['fitness', 'workout', 'exercise'],
  wear: ['clothes', 'clothing', 'tracksuit'],
};
const STOP = new Set(['karate', 'for', 'a', 'an', 'the', 'and', 'of', 'with', 'kit', 'kits', 'equipment', 'buy', 'online', 'set', 'in', 'my', 'i', 'need', 'to', 'where', 'applicable', 'required', 'approved']);
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The office's own search words (drizzle/0084, /admin/shop-merchandising):
 * "dobok" → "karate gi". Applied before the built-in synonyms.
 */
export function withOfficeWords(q: string, office: Record<string, string> = {}): string {
  let t = ` ${q.toLowerCase()} `;
  for (const [term, means] of Object.entries(office).sort((a, b) => b[0].length - a[0].length)) {
    t = t.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(term)}(?=[^\\p{L}\\p{N}]|$)`, 'gu'), `$1${means}`);
  }
  return t.trim();
}

/** Lower-case words, each synonym folded to the catalogue's own word, filler words dropped. */
export function normaliseQuery(q: string): string[] {
  let t = ` ${q.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim()} `;
  for (const [word, alts] of Object.entries(SYNONYMS)) {
    for (const a of [...alts].sort((x, y) => y.length - x.length)) {
      t = t.replace(new RegExp(` ${escapeRe(a.replace(/-/g, ' '))}(?= )`, 'g'), ` ${word}`);
    }
  }
  return t.trim().split(' ').filter((w) => w && !STOP.has(w));
}

/** Equal, a prefix, or one typing slip apart (only for words long enough that this is not a guess). */
export function wordMatches(have: string, want: string): boolean {
  if (have === want) return true;
  if (want.length >= 3 && have.startsWith(want)) return true;
  if (Math.min(have.length, want.length) < 5 || Math.abs(have.length - want.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < have.length && j < want.length) {
    if (have[i] === want[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (have.length > want.length) i++;
    else if (want.length > have.length) j++;
    else { i++; j++; }
  }
  return edits + (have.length - i) + (want.length - j) <= 1;
}

export interface SearchDoc { key: string; text: string; items: string[]; sku?: string }

/**
 * Every query word must be found in the configuration or in its contents.
 * Matched contents are named, so "mouth guard" finds the kit the Mouthguard is in.
 */
export function searchConfigurations(docs: SearchDoc[], query: string, office: Record<string, string> = {}): Array<{ key: string; score: number; matched: string[] }> {
  // A product code typed whole finds its product first.
  const code = query.trim().toUpperCase();
  const bySku = /^[A-Z0-9-]{5,}$/.test(code) ? docs.filter((d) => d.sku && (d.sku === code || d.key === code || d.sku.startsWith(code))) : [];
  if (bySku.length) return bySku.map((d) => ({ key: d.key, score: 100, matched: [] }));
  const words = normaliseQuery(withOfficeWords(query, office));
  if (!words.length) return [];
  const out: Array<{ key: string; score: number; matched: string[] }> = [];
  for (const d of docs) {
    const hay = normaliseQuery(d.text);
    const itemWords = d.items.map((it) => ({ it, w: normaliseQuery(it) }));
    let score = 0;
    let all = true;
    const matched = new Set<string>();
    for (const w of words) {
      const inText = hay.some((h) => wordMatches(h, w));
      const inItems = itemWords.filter((x) => x.w.some((h) => wordMatches(h, w)));
      if (!inText && !inItems.length) { all = false; break; }
      // A word in the name, category or description counts for more than one
      // found among the contents: a kit that lists a "spare uniform" is not a uniform.
      score += (inText ? 3 : 0) + (inItems.length ? 1 : 0);
      for (const x of inItems) matched.add(x.it);
    }
    if (all) out.push({ key: d.key, score, matched: [...matched].slice(0, 4) });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** The searchable text of each configuration: names, category, summary, who it is for, and its contents. */
export function searchDocs(configs: Configuration[], products: ShopView[]): SearchDoc[] {
  return configs.map((c) => {
    const p = products.find((x) => x.id === c.productId);
    const extra: string[] = [];
    if (p?.personalisation?.kind === 'gi') extra.push('gi', 'embroidery', 'name', 'beginner', 'child', 'female', 'male');
    if (p?.personalisation?.genders) extra.push('female', 'male');
    if (p?.personalisation?.ageGroups) extra.push('child');
    if (p?.category === 'practice-kit') extra.push('beginner', 'complete');
    const tags = [c.tags.discipline, c.tags.level, ...c.tags.audience, ...(p?.tags ?? [])];
    return { key: c.key, sku: p?.sku, text: [c.name, c.categoryTitle, c.summary ?? '', ...tags, ...extra].join(' '), items: p?.bom.map((b) => b.item) ?? [] };
  });
}

/** The small version of one of the site's own shop pictures; any other address as it is. */
export const thumbUrl = (url: string): string => (/^\/media\/shop\/[a-z0-9-]+\.webp$/.test(url) ? url.replace(/\.webp$/, '-600.webp') : url);

/** Two kits' contents side by side: what only one has, and what both have with each quantity. */
export function compareContents(a: ShopView, b: ShopView): {
  onlyA: Array<{ item: string; qty: string }>; onlyB: Array<{ item: string; qty: string }>;
  both: Array<{ item: string; qtyA: string; qtyB: string }>;
} {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(premium|professional|official|wkf approved)\b/g, '').replace(/\s+/g, ' ').trim();
  const q = (v: unknown) => (v == null || v === '' ? 'Included' : String(v));
  const mapB = new Map(b.bom.map((x) => [key(x.item), x]));
  const seen = new Set<string>();
  const onlyA: Array<{ item: string; qty: string }> = [];
  const both: Array<{ item: string; qtyA: string; qtyB: string }> = [];
  for (const x of a.bom) {
    const k = key(x.item);
    const y = mapB.get(k);
    if (y) { both.push({ item: x.item, qtyA: q(x.qty), qtyB: q(y.qty) }); seen.add(k); }
    else onlyA.push({ item: x.item, qty: q(x.qty) });
  }
  const onlyB = b.bom.filter((y) => !seen.has(key(y.item))).map((y) => ({ item: y.item, qty: q(y.qty) }));
  return { onlyA, onlyB, both };
}

/**
 * Suggestions as a buyer types: product names first, then categories, then
 * equipment found inside the kits ("Mouthguard — in the Professional WKF Kumite
 * Kit"). From the catalogue only; nothing about other buyers.
 */
export function suggest(configs: Array<Pick<Configuration, 'key' | 'name' | 'href' | 'categoryTitle'>>, docs: SearchDoc[], query: string, max = 6): Array<{ label: string; hint: string; href: string }> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const words = normaliseQuery(q);
  const starts = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)) || text.toLowerCase().includes(q);
  const out: Array<{ label: string; hint: string; href: string }> = [];
  const seen = new Set<string>();
  for (const c of configs) if (starts(c.name) && !seen.has(c.href)) { out.push({ label: c.name, hint: c.categoryTitle, href: c.href }); seen.add(c.href); }
  for (const c of configs) if (!seen.has(c.href) && starts(c.categoryTitle)) { out.push({ label: c.name, hint: c.categoryTitle, href: c.href }); seen.add(c.href); }
  for (const d of docs) {
    const c = configs.find((x) => x.key === d.key);
    if (!c) continue;
    for (const it of d.items) {
      const iw = normaliseQuery(it);
      const hit = starts(it) || (words.length > 0 && words.every((w) => iw.some((h) => wordMatches(h, w))));
      const k = `${it}|${c.href}`;
      if (hit && !seen.has(k)) { out.push({ label: it, hint: `in the ${c.name}`, href: c.href }); seen.add(k); }
      if (out.length >= max * 2) break;
    }
  }
  return out.slice(0, max);
}
