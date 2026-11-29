// The office's controls for the four-category shop (drizzle/0080): category,
// address, photographs, contents, specifications, dispatch time, notices,
// personalisation options, WKF-approval record, cost and minimum price.
//
// Contents and prices are the commercial heart of a kit, so changing the
// itemised contents needs shop:publish, and every change is audited with the
// old and new values: nothing about a package changes silently.
import { eq } from 'drizzle-orm';
import * as s from './schema';
import { assertCanAnywhere, type Principal } from '../lib/rbac';
import { writeAudit } from './federation';
import { isShopCategory, type PersonalisationConfig } from '../lib/shop-personalisation';

type DB = any;
interface Ctx { principal: Principal }

export class ShopAdminError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'ShopAdminError';
  }
}

const lines = (v: unknown): string[] => (typeof v === 'string' ? v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);
const rupees = (v: unknown, field: string): number | null => {
  const t = typeof v === 'string' ? v.trim().replace(/[₹,\s]/g, '') : '';
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new ShopAdminError('invalid', `${field} must be an amount in rupees.`);
  return Math.round(Number(t) * 100);
};

/** "Section | Item | Quantity | flags" per line; flags: competition, wkf-to-verify, wkf-verified, highlight. */
export function parseBom(text: unknown) {
  return lines(text).map((l, i) => {
    const [section, item, qty, flags = ''] = l.split('|').map((x) => x.trim());
    if (!item || !qty) throw new ShopAdminError('invalid', `Contents line ${i + 1} needs at least "Section | Item | Quantity".`);
    const f = flags.toLowerCase().split(/[,\s]+/).filter(Boolean);
    return {
      section: section || 'Kit contents', item: item.slice(0, 160), qty: qty.slice(0, 40),
      ...(f.includes('competition') ? { use: 'competition' } : {}),
      ...(f.includes('wkf-verified') ? { wkf: 'verified' } : f.includes('wkf-to-verify') ? { wkf: 'to-verify' } : {}),
      ...(f.includes('highlight') ? { highlight: true } : {}),
    };
  });
}
export function bomText(bom: unknown): string {
  if (!Array.isArray(bom)) return '';
  return bom.map((b: any) => {
    const flags = [b.use === 'competition' ? 'competition' : '', b.wkf === 'verified' ? 'wkf-verified' : b.wkf === 'to-verify' ? 'wkf-to-verify' : '', b.highlight ? 'highlight' : ''].filter(Boolean).join(', ');
    return [b.section ?? '', b.item, b.qty ?? '', flags].join(' | ').replace(/ \| $/, '');
  }).join('\n');
}

/**
 * "address | description | representative | credit | source" per line. The flag
 * marks an image of the kind of item, not the item supplied; credit and source
 * are the attribution an openly licensed photograph needs (drizzle/0126).
 */
function parseGallery(text: unknown) {
  return lines(text).slice(0, 12).map((l, i) => {
    const [url, alt = '', flag = '', credit = '', source = ''] = l.split('|').map((x) => x.trim());
    const representative = /^representative$/i.test(flag) ? { representative: true } : {};
    const attribution = {
      ...(credit ? { credit: credit.slice(0, 200) } : {}),
      ...(/^https:\/\/[^\s]+$/.test(source) ? { source: source.slice(0, 500) } : {}),
    };
    // The site's own images (public/media/shop) are kept as site paths.
    if (/^\/media\/[a-z0-9/_.-]+\.(webp|jpe?g|png|avif)$/i.test(url)) return { url, alt: alt.slice(0, 300), ...representative, ...attribution };
    let u: URL;
    try { u = new URL(url); } catch { throw new ShopAdminError('invalid', `Photo ${i + 1} is not a web address.`); }
    if (u.protocol !== 'https:') throw new ShopAdminError('invalid', `Photo ${i + 1} must be an https address.`);
    return { url: u.href, alt: alt.slice(0, 300), ...representative, ...attribution };
  });
}

function parseSpecs(text: unknown) {
  return lines(text).slice(0, 40).map((l, i) => {
    const at = l.indexOf(':');
    if (at < 1) throw new ShopAdminError('invalid', `Specification line ${i + 1} needs "Label: value".`);
    return { label: l.slice(0, at).trim().slice(0, 80), value: l.slice(at + 1).trim().slice(0, 300) };
  });
}

/** The personalisation options, as JSON, checked for shape so the product page and the order code can rely on them. */
export function parsePersonalisationConfig(text: unknown): PersonalisationConfig | null {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) return null;
  let c: any;
  try { c = JSON.parse(t); } catch { throw new ShopAdminError('invalid', 'The personalisation options are not valid JSON.'); }
  const list = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim());
  if (c?.kind === 'gi' && list(c.sizes) && list(c.fits) && list(c.positions) && list(c.colours) && list(c.styles) && Number.isInteger(c.nameMax)) return c;
  if (c?.kind === 'sizes' && Array.isArray(c.items) && c.items.every((it: any) => it?.key && it?.label && list(it.options))) return c;
  if (c?.kind === 'official' && Array.isArray(c.measurements) && c.measurements.every((m: any) => m?.key && m?.label && Number.isFinite(m.min) && Number.isFinite(m.max))) return c;
  throw new ShopAdminError('invalid', 'The personalisation options must be of kind "gi", "sizes" or "official" with all their lists filled in.');
}

export async function saveShopDetails(db: DB, ctx: Ctx, productId: number, input: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const [product] = await db.select().from(s.products).where(eq(s.products.id, productId)).limit(1);
  if (!product) throw new ShopAdminError('not_found', 'Product not found.');

  const category = String(input.shopCategory ?? '').trim();
  if (category && !isShopCategory(category)) throw new ShopAdminError('invalid', 'Unknown shop category.');
  const slug = String(input.slug ?? '').trim().toLowerCase();
  if (category && !/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(slug)) throw new ShopAdminError('invalid', 'The address must be 3 to 80 lowercase letters, digits and hyphens.');
  const fulfilment = input.fulfilment === 'made_to_order' ? 'made_to_order' : 'stock';
  const leadRaw = String(input.leadTimeDays ?? '').trim();
  const leadTimeDays = leadRaw ? Number(leadRaw) : null;
  if (leadTimeDays != null && !(Number.isInteger(leadTimeDays) && leadTimeDays >= 1 && leadTimeDays <= 365)) throw new ShopAdminError('invalid', 'Dispatch time must be 1 to 365 days.');
  const costPaise = rupees(input.costRupees, 'Cost');
  const minPricePaise = rupees(input.minPriceRupees, 'Minimum selling price');
  const wkfStatus = String(input.wkfStatus ?? '');

  const values: Record<string, unknown> = {
    shopCategory: category || null, slug: category ? slug : (slug || null), fulfilment, leadTimeDays,
    gallery: parseGallery(input.gallery), specs: parseSpecs(input.specs),
    notices: lines(input.notices).slice(0, 10).map((n) => n.slice(0, 400)),
    sizeGuide: String(input.sizeGuide ?? '').trim().slice(0, 2000) || null,
    personalisation: parsePersonalisationConfig(input.personalisation),
    costPaise, minPricePaise,
    wkfApproval: wkfStatus === 'verified' || wkfStatus === 'unverified' ? { status: wkfStatus, note: String(input.wkfNote ?? '').trim().slice(0, 400) || undefined, checkedAt: wkfStatus === 'verified' ? new Date().toISOString() : undefined } : null,
    updatedAt: new Date(),
  };

  // The contents of a package are only changed by someone who may publish.
  // Compared as text: the database stores the lines as jsonb, which reorders
  // each line's keys, so comparing serialised objects would see every save as
  // a change. Round-tripping the stored lines through the same parser makes the
  // two sides comparable line for line.
  const bom = parseBom(input.bom);
  let stored = '';
  try { stored = bomText(parseBom(bomText(product.bom))); } catch { stored = bomText(product.bom); }
  const bomChanged = bomText(bom) !== stored;
  if (bomChanged) {
    assertCanAnywhere(ctx.principal, 'shop:publish');
    values.bom = bom;
  }

  try {
    await db.update(s.products).set(values).where(eq(s.products.id, productId));
  } catch (e: any) {
    if (String(e?.constraint ?? e?.cause?.constraint ?? e?.message).includes('products_slug_uk')) throw new ShopAdminError('duplicate_slug', 'Another product already uses that address.');
    throw e;
  }
  await writeAudit(db, ctx as any, {
    entityType: 'product', entityId: productId, action: 'update',
    oldValue: { event: 'shop_details', bom: bomChanged ? product.bom : undefined, minPricePaise: product.minPricePaise, shopCategory: product.shopCategory },
    newValue: { event: 'shop_details', bom: bomChanged ? bom : undefined, minPricePaise, shopCategory: category || null },
  });
  return { bomChanged };
}
