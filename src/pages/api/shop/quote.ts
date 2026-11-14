/**
 * POST /api/shop/quote — what a basket costs delivered to another country, in
 * that country's currency, BEFORE an order is placed.
 *
 * The checkout page shows this so the buyer sees the total, the delivery
 * charge and whether import taxes are included before anything is created or
 * charged. It writes nothing. The figure that is charged is computed again by
 * createOrder() from the same functions and frozen on the order; a price that
 * moved in between (a new exchange rate recorded) is the one the payment page
 * then shows, never a silent difference.
 */
import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { isConfigured, db } from '@/db';
import * as s from '@/db/schema';
import { rateLimit } from '@/lib/ratelimit';
import { validatePersonalisation, PersonalisationError, orderReadiness } from '@/lib/shop-personalisation';
import { embroideryCharges, embroideryParts } from '@/lib/gi-embroidery';
import { quoteInternational, isInternationalError, dutyDisclosure, providersFor, getCountry } from '@/db/shop-international';
import { formatMoney } from '@/db/currency';
import { providerById } from '@/lib/payments';

export const prerender = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const rl = await rateLimit(request, 'shop-quote', 40, 300);
  if (!rl.ok) return json({ error: 'Too many price checks. Try again shortly.' }, 429);
  if (!isConfigured()) return json({ error: 'The shop is not available on this deployment.' }, 503);
  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 65536) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  const country = typeof body?.country === 'string' && /^[A-Za-z]{2}$/.test(body.country) ? body.country.toUpperCase() : '';
  if (!country || country === 'IN') return json({ error: 'Choose a country outside India.' }, 400);
  const basket = Array.isArray(body?.lines) ? body.lines.slice(0, 50) : [];
  if (!basket.length) return json({ error: 'The basket is empty.' }, 400);

  try {
    const lines: Array<{ description: string; qty: number; inrPaise: number; variantId: number | null; productId: number | null }> = [];
    const gi: Array<{ config: any; uniforms: any[]; name: string; variantId: number }> = [];
    for (const l of basket) {
      const variantId = Number(l?.v);
      const qty = Number.isInteger(l?.q) && l.q >= 1 && l.q <= 99 ? l.q : 1;
      const [v] = await db().select().from(s.productVariants).where(eq(s.productVariants.id, variantId)).limit(1);
      const [p] = v ? await db().select().from(s.products).where(eq(s.products.id, v.productId)).limit(1) : [];
      if (!v || !p || v.status !== 'active' || p.status !== 'active') return json({ error: 'An item in the basket is no longer available.' }, 400);
      if (p.shopCategory && !orderReadiness(p).ready) return json({ error: `${p.name} cannot be ordered online yet.` }, 400);
      const pers = validatePersonalisation(p.personalisation as any, l?.p, { variantSku: v.sku, quantity: qty });
      if ((p.personalisation as any)?.kind === 'gi' && pers) gi.push({ config: p.personalisation, uniforms: (pers as any).uniforms ?? [], name: p.name, variantId: v.id });
      lines.push({ description: `${p.name} — ${v.label}`, qty, inrPaise: v.pricePaise, variantId: v.id, productId: p.id });
    }
    // Embroidery charges, exactly as createOrder() adds them.
    const bulkCount = gi.reduce((n, g) => n + g.uniforms.filter((u) => embroideryParts(u).length > 0).length, 0);
    let digitise = true;
    let uniformNo = 1;
    for (const g of gi) {
      const ch = embroideryCharges(g.config, g.uniforms, { bulkCount, digitise, firstUniform: uniformNo });
      uniformNo += g.uniforms.length;
      if (ch.items.some((it) => it.label.startsWith('Logo digitisation'))) digitise = false;
      if (ch.totalPaise > 0) lines.push({ description: `Embroidery for the ${g.name}`, qty: 1, inrPaise: ch.totalPaise, variantId: null, productId: null });
    }
    const q = await quoteInternational(db(), country, lines);
    const cur = { code: q.currency, minorUnit: q.minorUnit, symbol: q.symbol };
    const c = await getCountry(db(), country);
    const methods = c ? (await providersFor(db(), c)).map((id) => ({ id, label: providerById(id)?.label ?? id })) : [];
    return json({
      ok: true,
      country: q.country, countryName: q.countryName, currency: q.currency,
      lines: q.lines.map((l) => ({ description: l.description, qty: l.qty, unit: formatMoney(l.unitMinor, cur), total: formatMoney(l.totalMinor, cur) })),
      subtotal: formatMoney(q.subtotalMinor, cur),
      shipping: formatMoney(q.shippingMinor, cur),
      tax: q.taxMinor ? formatMoney(q.taxMinor, cur) : null,
      total: formatMoney(q.totalMinor, cur),
      delivery: `${q.shipping.carrier}, ${q.shipping.transitDaysMin}–${q.shipping.transitDaysMax} days after dispatch${q.shipping.insured ? ', insured' : ''}`,
      disclosure: dutyDisclosure(q),
      postalPattern: c?.postalPattern ?? null,
      methods,
    });
  } catch (err: any) {
    if (err instanceof PersonalisationError) return json({ error: err.message }, 400);
    if (isInternationalError(err)) return json({ error: err.message, code: err.code }, 400);
    console.error('[api/shop/quote]', err);
    return json({ error: 'The basket could not be priced for that country.' }, 500);
  }
};
