// The four-category shop, read for the public pages (drizzle/0080).
//
// Prices come from product_variants, the one place they are kept. Internal
// fields (cost_paise, min_price_paise) are never selected here, so a public
// page cannot leak them by accident.
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import * as s from './schema';
import { SHOP_CATEGORIES, orderReadiness, type PersonalisationConfig, type ShopCategory } from '../lib/shop-personalisation';

type DB = any;

export interface ShopVariantView { id: number; sku: string; label: string; pricePaise: number }
/** One line of a kit's contents, exactly as the brief lists it. */
export interface BomLine {
  section?: string;
  item: string;
  /** As written: "1", "2 pairs", "1 set", "As applicable". */
  qty: string | number | null;
  note?: string;
  /** Competition equipment, as distinct from training accessories. */
  use?: 'competition' | 'training';
  /** 'to-verify' until the exact manufacturer and model are checked against the WKF list; then 'verified'. */
  wkf?: 'to-verify' | 'verified';
  /** Shown prominently (the kumite kit's mouthguard). */
  highlight?: boolean;
}
export interface ShopProductView {
  id: number;
  sku: string;
  slug: string;
  name: string;
  summary: string | null;
  description: string | null;
  category: ShopCategory;
  /** representative: an image of the kind of item, not of the item supplied (drizzle/0083). credit and source: the licence's attribution for an openly licensed photograph (drizzle/0126). */
  photos: Array<{ url: string; alt: string; representative?: boolean; credit?: string; source?: string }>;
  specs: Array<{ label: string; value: string }>;
  bom: BomLine[];
  fulfilment: 'stock' | 'made_to_order';
  leadTimeDays: number | null;
  personalisation: PersonalisationConfig | null;
  notices: string[];
  wkfApproval: { status: string; note?: string; evidenceUrl?: string; checkedAt?: string } | null;
  sizeGuide: string | null;
  variants: ShopVariantView[];
  fromPaise: number | null;
  ready: boolean;
  missing: string[];
  /** Office-added search words and the featured flag (drizzle/0084). */
  tags: string[];
  featured: boolean;
  /** Set up for delivery abroad (a packed weight is recorded). */
  shipsAbroad: boolean;
}

const PUBLIC_COLUMNS = {
  id: s.products.id, sku: s.products.sku, slug: s.products.slug, name: s.products.name, summary: s.products.summary,
  description: s.products.description, shopCategory: s.products.shopCategory, imageUrl: s.products.imageUrl,
  gallery: s.products.gallery, specs: s.products.specs, bom: s.products.bom, fulfilment: s.products.fulfilment,
  leadTimeDays: s.products.leadTimeDays, personalisation: s.products.personalisation, notices: s.products.notices,
  wkfApproval: s.products.wkfApproval, sizeGuide: s.products.sizeGuide, sortOrder: s.products.sortOrder,
  tags: s.products.tags, featured: s.products.featured, shippingWeightG: s.products.shippingWeightG,
};

function view(p: any, variants: any[]): ShopProductView {
  const gallery = Array.isArray(p.gallery) ? p.gallery.filter((g: any) => g && typeof g.url === 'string') : [];
  const photos = [...(p.imageUrl ? [{ url: p.imageUrl, alt: p.name }] : []), ...gallery.map((g: any) => ({
    url: g.url, alt: typeof g.alt === 'string' && g.alt ? g.alt : p.name, ...(g.representative ? { representative: true } : {}),
    ...(typeof g.credit === 'string' && g.credit ? { credit: g.credit } : {}),
    ...(typeof g.source === 'string' && /^https:\/\//.test(g.source) ? { source: g.source } : {}),
  }))];
  const vs: ShopVariantView[] = variants
    .filter((v) => v.productId === p.id && v.status === 'active')
    .sort((a, b) => a.pricePaise - b.pricePaise)
    .map((v) => ({ id: v.id, sku: v.sku, label: v.label, pricePaise: v.pricePaise }));
  const readiness = orderReadiness({ ...p, gallery });
  return {
    id: p.id, sku: p.sku, slug: p.slug, name: p.name, summary: p.summary, description: p.description,
    category: p.shopCategory, photos,
    specs: Array.isArray(p.specs) ? p.specs : [],
    bom: Array.isArray(p.bom) ? p.bom : [],
    fulfilment: p.fulfilment === 'made_to_order' ? 'made_to_order' : 'stock',
    leadTimeDays: p.leadTimeDays ?? null,
    personalisation: p.personalisation ?? null,
    notices: Array.isArray(p.notices) ? p.notices.filter((n: unknown) => typeof n === 'string') : [],
    wkfApproval: p.wkfApproval ?? null,
    sizeGuide: p.sizeGuide ?? null,
    variants: vs,
    fromPaise: vs.length ? vs[0].pricePaise : null,
    // Orderable only when ready AND it has something to buy.
    ready: readiness.ready && vs.length > 0,
    missing: vs.length ? readiness.missing : [...readiness.missing, 'a price'],
    tags: Array.isArray(p.tags) ? p.tags : [],
    featured: p.featured === true,
    shipsAbroad: Number(p.shippingWeightG) > 0,
  };
}

async function load(db: DB, where: any): Promise<ShopProductView[]> {
  const rows = await db.select(PUBLIC_COLUMNS).from(s.products).where(where).orderBy(asc(s.products.sortOrder), asc(s.products.name));
  if (!rows.length) return [];
  const variants = await db.select().from(s.productVariants).where(inArray(s.productVariants.productId, rows.map((r: any) => r.id)));
  return rows.map((r: any) => view(r, variants));
}

/** The published products of one category, in their set order. */
export async function categoryProducts(db: DB, category: ShopCategory): Promise<ShopProductView[]> {
  return load(db, and(eq(s.products.shopCategory, category), eq(s.products.status, 'active'), isNotNull(s.products.slug)));
}

/** One published product by its category and address. */
export async function shopProduct(db: DB, category: ShopCategory, slug: string): Promise<ShopProductView | null> {
  const [p] = await load(db, and(eq(s.products.shopCategory, category), eq(s.products.slug, slug), eq(s.products.status, 'active')));
  return p ?? null;
}

/** For /shop: each category with how many products it has and the lowest price in it. */
export async function categorySummaries(db: DB): Promise<Array<{ key: ShopCategory; no: string; title: string; blurb: string; count: number; fromPaise: number | null }>> {
  const all = await load(db, and(isNotNull(s.products.shopCategory), eq(s.products.status, 'active'), isNotNull(s.products.slug)));
  return SHOP_CATEGORIES.map((c) => {
    const items = all.filter((p) => p.category === c.key);
    const prices = items.map((p) => p.fromPaise).filter((n): n is number => n != null);
    return { key: c.key, no: c.no, title: c.title, blurb: c.blurb, count: items.length, fromPaise: prices.length ? Math.min(...prices) : null };
  });
}

/** Sitemap: every category page, and every published product page. */
export async function shopCategoryRoutes(db: DB): Promise<string[]> {
  const all = await load(db, and(isNotNull(s.products.shopCategory), eq(s.products.status, 'active'), isNotNull(s.products.slug)));
  return [...SHOP_CATEGORIES.map((c) => `/shop/${c.key}`), ...all.map((p) => `/shop/${p.category}/${p.slug}`)];
}

/** Every published product of the four categories, in their set order. */
export async function allShopProducts(db: DB): Promise<ShopProductView[]> {
  return load(db, and(isNotNull(s.products.shopCategory), eq(s.products.status, 'active'), isNotNull(s.products.slug)));
}
