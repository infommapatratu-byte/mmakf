// The product feed for Google Merchant Center (owner's brief, 12 November
// 2026: "Google Merchant Center, subject to eligibility. Product feeds.").
//
// ELIGIBILITY IS DECIDED HERE, NOT HOPED FOR. Google requires the image to
// show the product itself, and the brief says "Do not portray an illustrative
// image as a certified or homologated product". So a product enters the feed
// only with at least one photograph NOT marked representative; the four
// pictures the owner supplied are marked representative and keep their
// products out until real photographs are added. Prices are the catalogue's,
// in rupees; delivery in India is free; nothing is invented.
import { allShopProducts } from './shop-categories';
import { schemaPrice } from '@/lib/seo';
import { SHOP_CATEGORIES } from '@/lib/shop-personalisation';

type DB = any;
const ORIGIN = 'https://www.mmakf.in';
const abs = (u: string) => (u.startsWith('/') ? `${ORIGIN}${u}` : u);

export interface FeedItem {
  id: string; groupId: string; title: string; description: string; link: string; image: string; images: string[];
  price: string; productType: string; handlingDays: number | null;
}

export async function feedProducts(db: DB): Promise<FeedItem[]> {
  const products = await allShopProducts(db);
  const out: FeedItem[] = [];
  for (const p of products) {
    if (!p.ready) continue;
    const own = p.photos.filter((ph) => !ph.representative);
    if (!own.length) continue;
    const cat = SHOP_CATEGORIES.find((c) => c.key === p.category);
    for (const v of p.variants) {
      const set = p.personalisation?.kind === 'gi' && p.variants.length > 1 ? (/-DOUBLE$/i.test(v.sku) ? '?set=double' : '?set=single') : '';
      out.push({
        id: v.sku, groupId: p.sku, title: p.variants.length > 1 ? `${p.name} — ${v.label}` : p.name,
        description: [p.summary, p.description].filter(Boolean).join(' ').slice(0, 4900) || p.name,
        link: `${ORIGIN}/shop/${p.category}/${p.slug}${set}`, image: abs(own[0].url), images: own.slice(1, 10).map((x) => abs(x.url)),
        price: `${schemaPrice(v.pricePaise)} INR`, productType: cat?.title ?? 'Karate equipment', handlingDays: p.leadTimeDays,
      });
    }
  }
  return out;
}

const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** RSS 2.0 with the Google namespace, as Merchant Center reads it. */
export function renderFeed(items: FeedItem[]): string {
  const body = items.map((i) => `    <item>
      <g:id>${x(i.id)}</g:id>
      <g:item_group_id>${x(i.groupId)}</g:item_group_id>
      <title>${x(i.title)}</title>
      <description>${x(i.description)}</description>
      <link>${x(i.link)}</link>
      <g:image_link>${x(i.image)}</g:image_link>
${i.images.map((u) => `      <g:additional_image_link>${x(u)}</g:additional_image_link>`).join('\n')}
      <g:availability>in_stock</g:availability>
      <g:price>${x(i.price)}</g:price>
      <g:brand>MMAKF</g:brand>
      <g:condition>new</g:condition>
      <g:identifier_exists>no</g:identifier_exists>
      <g:product_type>${x(i.productType)}</g:product_type>
      <g:shipping><g:country>IN</g:country><g:price>0.00 INR</g:price></g:shipping>
${i.handlingDays ? `      <g:min_handling_time>0</g:min_handling_time>\n      <g:max_handling_time>${i.handlingDays}</g:max_handling_time>` : ''}
    </item>`.replace(/\n\n/g, '\n')).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>MMAKF Shop</title>
    <link>${ORIGIN}/shop</link>
    <description>Karate equipment sold by the Modern Martial Arts Karate-Do Federation of India.</description>
${body}
  </channel>
</rss>
`;
}
