// The international shop: prices in a buyer's own currency, delivery abroad,
// import taxes, and the payment methods that may take the money.
//
// ═══════════════════════════════════════════════════════════════════════════
// WHAT THE OWNER'S BRIEF (12 NOVEMBER 2026) ASKS, AND HOW IT IS HELD HERE
// ═══════════════════════════════════════════════════════════════════════════
//
// "Do not merely convert INR into another currency." A country's price is the
// approved India price, times the multiplier the office set for the country or
// its region (inside the planning range it approved), converted at a recorded
// exchange rate with the office's buffer for currency risk, rounded UP to the
// country's price step — or, where the office has fixed one, the country's own
// price for that item, which wins.
//
// "Do not publish a country price until shipping and payment feasibility have
// been confirmed." A country is a DRAFT until publishCountry() succeeds, and it
// refuses unless a named person has confirmed shipping and payment for it, its
// currency is active, a rate no older than RATE_MAX_AGE_DAYS is on record, a
// multiplier is set, delivery is costed, and a tested payment method takes its
// currency. A draft country shows nothing and sells nothing.
//
// "Never silently change the checkout amount." quoteInternational() prices an
// order once, on the server; createOrder() freezes that quote on the order
// (`presentment`) with the rate and its date; the gateway is asked for exactly
// that figure, and confirmPayment() compares the captured amount with it.
//
// "Never trust the amount sent from the frontend." Nothing here accepts an
// amount from a request. The browser names a country and what it wants.
//
// No arithmetic on money except whole-unit addition: every multiplier, rate,
// buffer and insurance percentage goes through applyFactor() or applyRate(),
// in BigInt, rounded half up, as tests/money-safety.test.ts requires.

import { and, asc, eq, inArray } from 'drizzle-orm';
import * as s from './schema';
import { applyFactor, PPM, taxOnMinor } from './fees';
import { rateAsOf, applyRate, recordRate, formatMoney, type FrozenRate } from './currency';
import { writeAudit, type AuditContext } from './federation';
import { assertCanAnywhere } from '@/lib/rbac';
import { countryName, isCountryCode, SHOP_REGIONS, SUGGESTED_COUNTRIES, isShopRegion } from '@/lib/countries';

type DB = any;

export class InternationalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'InternationalError';
    this.code = code;
  }
}
export const isInternationalError = (e: unknown): e is InternationalError => (e as any)?.name === 'InternationalError';

/** A rate older than this is not used to price anything. */
export const RATE_MAX_AGE_DAYS = 7;
/** The payment methods that can take a foreign currency, in the order a buyer sees them. */
export const INTERNATIONAL_PROVIDERS = ['razorpay', 'paypal', 'stripe'] as const;

const bpsToPpm = (bps: number) => Math.round(bps) * 100;
const today = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Round up to a step of minor units: 6,437 pence to the pound is 6,500. */
export function roundUpTo(minor: number, step: number): number {
  if (!Number.isInteger(minor) || !Number.isInteger(step) || step <= 0) throw new InternationalError('bad_amount', 'Amounts and steps are whole minor units.');
  const r = minor % step;
  return r === 0 ? minor : minor + (step - r);
}

/**
 * The factor that turns an amount in the foreign currency back into paise,
 * for the books, from the frozen INR→currency rate. Parts per million, so it
 * is applied by applyFactor() like every other factor.
 */
export function inversePpm(rate: FrozenRate): number {
  const r = BigInt(rate.ratePpm);
  return Number((10n ** 12n + r / 2n) / r);
}

/** Paise from a decimal string ("1.25" → 1_250_000 ppm), refusing anything else. */
export function ppmFromDecimal(v: unknown, what: string): number | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(t)) throw new InternationalError('invalid', `${what} is a number like 1.25.`);
  const [int, frac = ''] = t.split('.');
  return Number(int) * PPM + Number((frac + '000000').slice(0, 6));
}
export const decimalFromPpm = (ppm: number | null | undefined) => (ppm == null ? '' : (ppm / PPM).toFixed(6).replace(/\.?0+$/, ''));

// ─── Reading ────────────────────────────────────────────────────────────────

export async function listRegions(db: DB) {
  const rows = await db.select().from(s.shopRegions);
  const order: string[] = SHOP_REGIONS.map((r) => r.code);
  return rows.sort((a: any, b: any) => order.indexOf(a.code) - order.indexOf(b.code));
}
export async function listCountries(db: DB) {
  return db.select().from(s.shopCountries).orderBy(asc(s.shopCountries.name));
}
export async function getCountry(db: DB, code: string) {
  const [row] = await db.select().from(s.shopCountries).where(eq(s.shopCountries.code, String(code || '').toUpperCase())).limit(1);
  return row ?? null;
}

/** The countries a buyer may choose, with their currency, for the shop's "Deliver to". */
export async function publishedCountries(db: DB): Promise<Array<{ code: string; name: string; currency: string; symbol: string | null }>> {
  const rows = await db.select({ c: s.shopCountries, cur: s.currencies })
    .from(s.shopCountries)
    .innerJoin(s.currencies, eq(s.currencies.code, s.shopCountries.currencyCode))
    .where(eq(s.shopCountries.status, 'published'))
    .orderBy(asc(s.shopCountries.name));
  return rows.map((r: any) => ({ code: r.c.code, name: r.c.name, currency: r.c.currencyCode, symbol: r.cur.symbol }));
}

// ─── Payment methods ────────────────────────────────────────────────────────

/** Which gateways the office has switched on, for which currencies. */
export async function paymentMethodRows(db: DB) {
  return db.select().from(s.shopPaymentMethods);
}

/**
 * The payment methods that can take this country's currency right now: the
 * office switched the method on after a recorded test payment, listed the
 * currency against it, chose it for the country, and its credentials are
 * present. Only these are shown — "Only display payment methods that are
 * actually enabled for MMAKF."
 */
export async function providersFor(db: DB, country: { providers: string[]; currencyCode: string }): Promise<string[]> {
  const { providerById } = await import('@/lib/payments');
  const rows = await paymentMethodRows(db);
  return INTERNATIONAL_PROVIDERS.filter((id) => {
    const row = rows.find((r: any) => r.provider === id);
    const p = providerById(id);
    return Boolean(row?.enabled && row.testedAt && (row.currencies ?? []).includes(country.currencyCode)
      && (country.providers ?? []).includes(id) && p && p.isConfigured());
  });
}

// ─── Pricing ────────────────────────────────────────────────────────────────

export interface PriceContext {
  country: any;
  region: any;
  currency: { code: string; minorUnit: number; symbol: string | null };
  rate: FrozenRate;
  inversePpm: number;
  multiplierPpm: number;
  overrides: Map<number, number>;
  asOf: string;
}

/** What it takes to sell in a country, as sentences an operator can act on. Empty when it can sell. */
export async function sellingGaps(db: DB, code: string, now = new Date()): Promise<string[]> {
  const gaps: string[] = [];
  const c = await getCountry(db, code);
  if (!c) return ['The country is not set up.'];
  const [region] = await db.select().from(s.shopRegions).where(eq(s.shopRegions.code, c.regionCode)).limit(1);
  const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, c.currencyCode)).limit(1);
  if (!cur) gaps.push(`${c.currencyCode} is not in the currency table.`);
  else if (!cur.isActive) gaps.push(`${c.currencyCode} has not been activated for trading (finance).`);
  const m = c.multiplierPpm ?? region?.multiplierPpm ?? null;
  if (m == null) gaps.push(`No price multiplier is set for ${c.name} or for its region.`);
  else {
    const lo = region?.minMultiplierPpm;
    const hi = region?.maxMultiplierPpm;
    if ((lo != null && m < lo) || (hi != null && m > hi)) gaps.push(`The multiplier ${decimalFromPpm(m)} is outside the approved range for ${region?.name} (${decimalFromPpm(lo)}–${decimalFromPpm(hi)}).`);
  }
  if (c.currencyCode !== 'INR') {
    const rate = await rateAsOf(db, 'INR', c.currencyCode, today(now));
    if (!rate) gaps.push(`No INR→${c.currencyCode} exchange rate is recorded.`);
    else if (daysBetween(rate.effectiveOn, today(now)) > RATE_MAX_AGE_DAYS) gaps.push(`The INR→${c.currencyCode} rate is from ${rate.effectiveOn}: record one from the last ${RATE_MAX_AGE_DAYS} days.`);
  }
  if (c.shippingBasePaise == null || c.shippingPerKgPaise == null) gaps.push('The delivery charge (base and per kg) is not set.');
  if (!c.carrier) gaps.push('The carrier is not named.');
  if (c.transitDaysMin == null || c.transitDaysMax == null) gaps.push('The delivery time in days is not set.');
  if (c.incoterm === 'DDP' && c.importTaxBps == null) gaps.push('Import taxes are collected at checkout (DDP) but no rate is set.');
  if (!c.taxNote) gaps.push('The import duty and tax note for buyers is not written.');
  if (!c.shippingConfirmedAt) gaps.push('Nobody has confirmed that delivery to this country is feasible.');
  if (!c.paymentConfirmedAt) gaps.push('Nobody has confirmed that payment from this country is feasible.');
  if (!(await providersFor(db, c)).length) gaps.push(`No tested payment method is switched on for ${c.currencyCode} in this country.`);
  return gaps;
}

/**
 * Everything needed to price items for a country, or a refusal a buyer can
 * read. `draft` lets the office preview a country that is not published yet;
 * nothing a buyer reaches passes it.
 */
export async function priceContext(db: DB, code: string, now = new Date(), opts: { draft?: boolean } = {}): Promise<PriceContext> {
  const c = await getCountry(db, code);
  if (!c || (c.status !== 'published' && !opts.draft)) {
    throw new InternationalError('country_unavailable', `Online orders for delivery to ${c?.name ?? countryName(code)} are not open. Contact the office for a quotation.`);
  }
  const [region] = await db.select().from(s.shopRegions).where(eq(s.shopRegions.code, c.regionCode)).limit(1);
  const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, c.currencyCode)).limit(1);
  const multiplierPpm = c.multiplierPpm ?? region?.multiplierPpm ?? null;
  const asOf = today(now);
  const rate = await rateAsOf(db, 'INR', c.currencyCode, asOf);
  if (!cur || !cur.isActive || multiplierPpm == null || !rate || daysBetween(rate.effectiveOn, asOf) > RATE_MAX_AGE_DAYS) {
    throw new InternationalError('prices_updating', `Prices for ${c.name} are being updated. Please try again later, or contact the office.`);
  }
  const overrides = new Map<number, number>();
  for (const o of await db.select().from(s.shopCountryPrices).where(eq(s.shopCountryPrices.countryCode, c.code))) {
    overrides.set(o.variantId, Number(o.priceMinor));
  }
  return {
    country: c, region, currency: { code: cur.code, minorUnit: cur.minorUnit, symbol: cur.symbol },
    rate, inversePpm: inversePpm(rate), multiplierPpm, overrides, asOf,
  };
}

export interface LocalPrice { unitMinor: number; inrBasePaise: number; multiplierPpm: number | null; overrideMinor: number | null }

/** One item's price in the country's currency. */
export function localUnitPrice(ctx: PriceContext, inrPaise: number, variantId?: number | null): LocalPrice {
  if (variantId != null && ctx.overrides.has(variantId)) {
    const o = ctx.overrides.get(variantId)!;
    return { unitMinor: o, inrBasePaise: inrPaise, multiplierPpm: null, overrideMinor: o };
  }
  const regional = applyFactor(inrPaise, ctx.multiplierPpm);
  const converted = applyRate(regional, ctx.rate);
  const buffered = applyFactor(converted, PPM + bpsToPpm(ctx.country.fxBufferBps ?? 0));
  const step = ctx.country.priceStepMinor ?? 10 ** ctx.currency.minorUnit;
  return { unitMinor: roundUpTo(buffered, step), inrBasePaise: inrPaise, multiplierPpm: ctx.multiplierPpm, overrideMinor: null };
}

/** Paise for the books, from an amount in the country's currency at the frozen rate. */
export const bookValue = (ctx: { inversePpm: number }, minor: number) => applyFactor(minor, ctx.inversePpm);

export const money = (ctx: PriceContext, minor: number) => formatMoney(minor, ctx.currency);

export interface IntlLineIn { description: string; qty: number; inrPaise: number; variantId?: number | null; productId?: number | null }
export interface IntlLineOut extends LocalPrice { description: string; qty: number; totalMinor: number; variantId: number | null; unitBookPaise: number; bookPaise: number }
export interface InternationalQuote {
  country: string; countryName: string; currency: string; minorUnit: number; symbol: string | null;
  lines: IntlLineOut[];
  subtotalMinor: number; shippingMinor: number; taxMinor: number; totalMinor: number;
  shipping: { carrier: string; transitDaysMin: number; transitDaysMax: number; chargeableGrams: number; insured: boolean };
  incoterm: 'DAP' | 'DDP'; importTaxBps: number | null; taxNote: string;
  rate: FrozenRate; inversePpm: number; fxBufferBps: number; asOf: string; quotedAt: string;
  book: { subtotalPaise: number; shippingPaise: number; taxPaise: number; totalPaise: number };
}

/**
 * Price an order for delivery to a country: every line, delivery, and import
 * taxes where they are collected at checkout. The quote is what the order
 * freezes; nothing recomputes it afterwards.
 */
export async function quoteInternational(db: DB, code: string, lines: IntlLineIn[], now = new Date()): Promise<InternationalQuote> {
  const ctx = await priceContext(db, code, now);
  const c = ctx.country;
  if (!lines.length) throw new InternationalError('empty', 'The order has nothing in it.');

  const out: IntlLineOut[] = lines.map((l) => {
    const p = localUnitPrice(ctx, l.inrPaise, l.variantId ?? null);
    const unitBookPaise = bookValue(ctx, p.unitMinor);
    // Quantities are added, not multiplied, so unit × quantity is the total on both sides.
    let totalMinor = 0;
    let bookPaise = 0;
    for (let i = 0; i < l.qty; i++) { totalMinor += p.unitMinor; bookPaise += unitBookPaise; }
    return { ...p, description: l.description, qty: l.qty, totalMinor, variantId: l.variantId ?? null, unitBookPaise, bookPaise };
  });
  const subtotalMinor = out.reduce((a, l) => a + l.totalMinor, 0);

  // Delivery: the heavier of actual and volumetric weight (L × W × H / 5000,
  // in kg), in half-kilogram steps, for every item that ships.
  const productIds = [...new Set(lines.map((l) => l.productId).filter((x): x is number => Number.isInteger(x)))];
  const products = productIds.length ? await db.select({ id: s.products.id, name: s.products.name, w: s.products.shippingWeightG, dims: s.products.packageCm }).from(s.products).where(inArray(s.products.id, productIds)) : [];
  let grams = 0;
  for (const l of lines) {
    if (l.productId == null) continue;
    const p = products.find((x: any) => x.id === l.productId);
    if (!p?.w) throw new InternationalError('no_weight', `${p?.name ?? 'An item'} is not yet set up for delivery outside India. Contact the office for a quotation.`);
    const d = p.dims && typeof p.dims === 'object' ? p.dims : null;
    const volumetric = d && d.l > 0 && d.w > 0 && d.h > 0 ? Math.ceil((Number(d.l) * Number(d.w) * Number(d.h)) / 5) : 0;
    grams += Math.max(Number(p.w), volumetric) * l.qty;
  }
  const halfKg = Math.max(1, Math.ceil(grams / 500));
  const goodsBook = out.reduce((a, l) => a + l.bookPaise, 0);
  const shippingInr = (c.shippingBasePaise ?? 0)
    + applyFactor(c.shippingPerKgPaise ?? 0, halfKg * (PPM / 2))
    + applyFactor(goodsBook, bpsToPpm(c.insuranceBps ?? 0));
  const shippingMinor = applyFactor(applyRate(shippingInr, ctx.rate), PPM + bpsToPpm(c.fxBufferBps ?? 0));

  const ddp = c.incoterm === 'DDP';
  const taxMinor = ddp ? taxOnMinor(subtotalMinor + shippingMinor, c.importTaxBps ?? 0) : 0;
  const totalMinor = subtotalMinor + shippingMinor + taxMinor;
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new InternationalError('bad_total', 'This order could not be priced.');

  const book = {
    subtotalPaise: goodsBook,
    shippingPaise: bookValue(ctx, shippingMinor),
    taxPaise: bookValue(ctx, taxMinor),
    totalPaise: 0,
  };
  book.totalPaise = book.subtotalPaise + book.shippingPaise + book.taxPaise;

  return {
    country: c.code, countryName: c.name, currency: ctx.currency.code, minorUnit: ctx.currency.minorUnit, symbol: ctx.currency.symbol,
    lines: out, subtotalMinor, shippingMinor, taxMinor, totalMinor,
    shipping: { carrier: c.carrier ?? '', transitDaysMin: c.transitDaysMin ?? 0, transitDaysMax: c.transitDaysMax ?? 0, chargeableGrams: grams, insured: (c.insuranceBps ?? 0) > 0 },
    incoterm: ddp ? 'DDP' : 'DAP', importTaxBps: ddp ? c.importTaxBps : null, taxNote: c.taxNote ?? '',
    rate: ctx.rate, inversePpm: ctx.inversePpm, fxBufferBps: c.fxBufferBps ?? 0, asOf: ctx.asOf, quotedAt: now.toISOString(),
    book,
  };
}

/** What a buyer is told about duties and taxes, from the country's own settings. */
export function dutyDisclosure(q: { incoterm: 'DAP' | 'DDP'; countryName: string; taxNote: string }): string {
  const lead = q.incoterm === 'DDP'
    ? `Import taxes and duties for ${q.countryName} are included in the total: nothing more is due on delivery.`
    : `Import taxes and duties for ${q.countryName} are not included: the carrier may collect them from you on delivery.`;
  return q.taxNote ? `${lead} ${q.taxNote}` : lead;
}

/** Each published configuration's price in a country, for product and country pages. */
export async function localPrices(db: DB, code: string, variants: Array<{ id: number; pricePaise: number }>, now = new Date()): Promise<{ ctx: PriceContext; prices: Map<number, LocalPrice> } | null> {
  let ctx: PriceContext;
  try { ctx = await priceContext(db, code, now); } catch { return null; }
  const prices = new Map<number, LocalPrice>();
  for (const v of variants) prices.set(v.id, localUnitPrice(ctx, v.pricePaise, v.id));
  return { ctx, prices };
}

// ─── Administration ─────────────────────────────────────────────────────────

const PRICING = 'shop:publish';
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const intOrNull = (v: unknown, what: string, min = 0, max = 1_000_000_000): number | null => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) throw new InternationalError('invalid', `${what} is a whole number.`);
  const n = Number(t);
  if (n < min || n > max) throw new InternationalError('invalid', `${what} must be between ${min} and ${max}.`);
  return n;
};
/** "123.45" rupees to paise, or null when empty. Digits only, never a float. */
export function paiseFromText(v: unknown, what: string): number | null {
  const t = String(v ?? '').trim().replace(/,/g, '');
  if (!t) return null;
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new InternationalError('invalid', `${what} is an amount in rupees, like 1500 or 1500.50.`);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}
/** "12.5" percent to basis points. */
export function bpsFromText(v: unknown, what: string): number | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new InternationalError('invalid', `${what} is a percentage, like 3 or 12.5.`);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export async function saveRegion(db: DB, ctx: AuditContext, code: string, input: { multiplier?: unknown; min?: unknown; max?: unknown }) {
  assertCanAnywhere(ctx.principal, PRICING);
  if (!isShopRegion(code)) throw new InternationalError('invalid', 'Unknown region.');
  const multiplierPpm = ppmFromDecimal(input.multiplier, 'The multiplier');
  const minMultiplierPpm = ppmFromDecimal(input.min, 'The lowest multiplier');
  const maxMultiplierPpm = ppmFromDecimal(input.max, 'The highest multiplier');
  if (minMultiplierPpm != null && maxMultiplierPpm != null && minMultiplierPpm > maxMultiplierPpm) throw new InternationalError('invalid', 'The lowest multiplier is above the highest.');
  if (multiplierPpm != null && ((minMultiplierPpm != null && multiplierPpm < minMultiplierPpm) || (maxMultiplierPpm != null && multiplierPpm > maxMultiplierPpm))) {
    throw new InternationalError('out_of_range', 'The multiplier must be inside the approved range.');
  }
  if (multiplierPpm != null && multiplierPpm < PPM) throw new InternationalError('invalid', 'A multiplier below 1.00 would sell below the approved India price.');
  const [old] = await db.select().from(s.shopRegions).where(eq(s.shopRegions.code, code));
  await db.update(s.shopRegions).set({ multiplierPpm, minMultiplierPpm, maxMultiplierPpm, updatedAt: new Date(), updatedByUserId: ctx.principal.userId ?? null }).where(eq(s.shopRegions.code, code));
  await writeAudit(db, ctx, { entityType: 'shop_region', entityId: code, action: 'update', oldValue: { multiplierPpm: old?.multiplierPpm, min: old?.minMultiplierPpm, max: old?.maxMultiplierPpm }, newValue: { multiplierPpm, min: minMultiplierPpm, max: maxMultiplierPpm } });
}

export async function addCountry(db: DB, ctx: AuditContext, input: { code: unknown; region: unknown; currency: unknown }) {
  assertCanAnywhere(ctx.principal, PRICING);
  const code = clean(input.code, 2).toUpperCase();
  const region = clean(input.region, 30);
  const currency = clean(input.currency, 3).toUpperCase();
  if (!isCountryCode(code)) throw new InternationalError('invalid', 'Choose a country.');
  if (code === 'IN') throw new InternationalError('invalid', 'India is the home market: its prices are the catalogue prices.');
  if (!isShopRegion(region) || region === 'india') throw new InternationalError('invalid', 'Choose the region the country is priced in.');
  const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, currency)).limit(1);
  if (!cur) throw new InternationalError('invalid', `${currency || 'That currency'} is not in the currency table.`);
  if (await getCountry(db, code)) throw new InternationalError('exists', `${countryName(code)} is already set up.`);
  await db.insert(s.shopCountries).values({ code, name: countryName(code), regionCode: region, currencyCode: currency, updatedByUserId: ctx.principal.userId ?? null });
  await writeAudit(db, ctx, { entityType: 'shop_country', entityId: code, action: 'create', newValue: { region, currency } });
}

/** The brief's 24 countries, as drafts, skipping any already set up. Sells nothing. */
export async function addSuggestedCountries(db: DB, ctx: AuditContext): Promise<number> {
  assertCanAnywhere(ctx.principal, PRICING);
  let added = 0;
  for (const c of SUGGESTED_COUNTRIES) {
    if (await getCountry(db, c.code)) continue;
    await db.insert(s.shopCountries).values({ code: c.code, name: countryName(c.code), regionCode: c.region, currencyCode: c.currency, updatedByUserId: ctx.principal.userId ?? null });
    added++;
  }
  if (added) await writeAudit(db, ctx, { entityType: 'shop_country', entityId: 'suggested', action: 'create', newValue: { added } });
  return added;
}

export async function saveCountry(db: DB, ctx: AuditContext, code: string, f: Record<string, unknown>) {
  assertCanAnywhere(ctx.principal, PRICING);
  const c = await getCountry(db, code);
  if (!c) throw new InternationalError('not_found', 'Unknown country.');
  const incoterm = f.incoterm === 'DDP' ? 'DDP' : 'DAP';
  const importTaxBps = bpsFromText(f.importTaxPercent, 'Import taxes');
  if (incoterm === 'DDP' && importTaxBps == null) throw new InternationalError('invalid', 'Give the import tax rate collected at checkout, or choose that the buyer pays on delivery.');
  const multiplierPpm = ppmFromDecimal(f.multiplier, 'The multiplier');
  if (multiplierPpm != null && multiplierPpm < PPM) throw new InternationalError('invalid', 'A multiplier below 1.00 would sell below the approved India price.');
  const [region] = await db.select().from(s.shopRegions).where(eq(s.shopRegions.code, c.regionCode)).limit(1);
  if (multiplierPpm != null && ((region?.minMultiplierPpm != null && multiplierPpm < region.minMultiplierPpm) || (region?.maxMultiplierPpm != null && multiplierPpm > region.maxMultiplierPpm))) {
    throw new InternationalError('out_of_range', `The multiplier must be inside the range approved for ${region.name}.`);
  }
  const providers = (Array.isArray(f.providers) ? f.providers : [f.providers]).map((p) => String(p ?? '')).filter((p) => (INTERNATIONAL_PROVIDERS as readonly string[]).includes(p));
  const postal = clean(f.postalPattern, 120);
  if (postal) { try { new RegExp(postal); } catch { throw new InternationalError('invalid', 'The postal code pattern is not a valid pattern.'); } }
  const values = {
    multiplierPpm,
    fxBufferBps: bpsFromText(f.fxBufferPercent, 'The currency buffer') ?? 0,
    priceStepMinor: intOrNull(f.priceStepMinor, 'The price step', 1, 1_000_000_000),
    incoterm,
    importTaxBps: incoterm === 'DDP' ? importTaxBps : null,
    taxNote: clean(f.taxNote, 600) || null,
    shippingBasePaise: paiseFromText(f.shippingBaseRupees, 'The base delivery charge'),
    shippingPerKgPaise: paiseFromText(f.shippingPerKgRupees, 'The charge per kg'),
    insuranceBps: bpsFromText(f.insurancePercent, 'Insurance') ?? 0,
    carrier: clean(f.carrier, 80) || null,
    transitDaysMin: intOrNull(f.transitDaysMin, 'The shortest delivery time', 1, 120),
    transitDaysMax: intOrNull(f.transitDaysMax, 'The longest delivery time', 1, 120),
    postalPattern: postal || null,
    providers,
    faq: parseFaq(f.faq),
    updatedAt: new Date(),
    updatedByUserId: ctx.principal.userId ?? null,
  };
  if (values.transitDaysMin != null && values.transitDaysMax != null && values.transitDaysMin > values.transitDaysMax) throw new InternationalError('invalid', 'The shortest delivery time is longer than the longest.');
  await db.update(s.shopCountries).set(values).where(eq(s.shopCountries.code, c.code));
  await writeAudit(db, ctx, { entityType: 'shop_country', entityId: c.code, action: 'update', oldValue: { multiplierPpm: c.multiplierPpm, incoterm: c.incoterm, providers: c.providers }, newValue: { multiplierPpm, incoterm, providers } });
  // A published country whose settings no longer sell is paused, not left half-working.
  if (c.status === 'published' && (await sellingGaps(db, c.code)).length) {
    await db.update(s.shopCountries).set({ status: 'paused' }).where(eq(s.shopCountries.code, c.code));
    return { paused: true };
  }
  return { paused: false };
}

/** "Question | Answer" per line, written by the office. */
export function parseFaq(v: unknown): Array<{ q: string; a: string }> {
  return String(v ?? '').split(/\r?\n/).map((line) => line.split('|').map((x) => x.trim())).filter(([q, a]) => q && a)
    .slice(0, 12).map(([q, a]) => ({ q: q.slice(0, 200), a: a.slice(0, 1200) }));
}

/** A named person confirms delivery or payment for a country is feasible. */
export async function confirmFeasibility(db: DB, ctx: AuditContext, code: string, which: 'shipping' | 'payment', note: unknown) {
  assertCanAnywhere(ctx.principal, PRICING);
  const c = await getCountry(db, code);
  if (!c) throw new InternationalError('not_found', 'Unknown country.');
  const text = clean(note, 300);
  if (text.length < 5) throw new InternationalError('invalid', 'Say what was confirmed and with whom (for example the carrier and the rate card date).');
  const now = new Date();
  const set = which === 'shipping'
    ? { shippingConfirmedAt: now, shippingConfirmedByUserId: ctx.principal.userId ?? null, shippingConfirmedNote: text }
    : { paymentConfirmedAt: now, paymentConfirmedByUserId: ctx.principal.userId ?? null, paymentConfirmedNote: text };
  await db.update(s.shopCountries).set({ ...set, updatedAt: now }).where(eq(s.shopCountries.code, c.code));
  await writeAudit(db, ctx, { entityType: 'shop_country', entityId: c.code, action: 'approve', newValue: { confirmed: which, note: text } });
}

export async function publishCountry(db: DB, ctx: AuditContext, code: string) {
  assertCanAnywhere(ctx.principal, PRICING);
  const c = await getCountry(db, code);
  if (!c) throw new InternationalError('not_found', 'Unknown country.');
  const gaps = await sellingGaps(db, c.code);
  if (gaps.length) throw new InternationalError('not_ready', `${c.name} cannot be published yet: ${gaps.join(' ')}`);
  await db.update(s.shopCountries).set({ status: 'published', publishedAt: new Date(), publishedByUserId: ctx.principal.userId ?? null, updatedAt: new Date() }).where(eq(s.shopCountries.code, c.code));
  await writeAudit(db, ctx, { entityType: 'shop_country', entityId: c.code, action: 'approve', newValue: { status: 'published' } });
}

export async function pauseCountry(db: DB, ctx: AuditContext, code: string) {
  assertCanAnywhere(ctx.principal, PRICING);
  const c = await getCountry(db, code);
  if (!c) throw new InternationalError('not_found', 'Unknown country.');
  await db.update(s.shopCountries).set({ status: 'paused', updatedAt: new Date() }).where(eq(s.shopCountries.code, c.code));
  await writeAudit(db, ctx, { entityType: 'shop_country', entityId: c.code, action: 'suspend', newValue: { status: 'paused' } });
}

/** A fixed price for one item in one country, in that country's minor units; empty removes it. */
export async function setCountryPrice(db: DB, ctx: AuditContext, code: string, variantId: number, major: unknown) {
  assertCanAnywhere(ctx.principal, PRICING);
  const c = await getCountry(db, code);
  if (!c) throw new InternationalError('not_found', 'Unknown country.');
  const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, c.currencyCode)).limit(1);
  const t = String(major ?? '').trim().replace(/,/g, '');
  const [variant] = await db.select({ id: s.productVariants.id, pricePaise: s.productVariants.pricePaise }).from(s.productVariants).where(eq(s.productVariants.id, variantId)).limit(1);
  if (!variant) throw new InternationalError('not_found', 'Unknown item.');
  if (!t) {
    await db.delete(s.shopCountryPrices).where(and(eq(s.shopCountryPrices.countryCode, c.code), eq(s.shopCountryPrices.variantId, variantId)));
    await writeAudit(db, ctx, { entityType: 'shop_country_price', entityId: `${c.code}:${variantId}`, action: 'delete' });
    return;
  }
  const mu = cur?.minorUnit ?? 2;
  const re = mu === 0 ? /^(\d{1,12})$/ : new RegExp(`^(\\d{1,12})(?:\\.(\\d{1,${mu}}))?$`);
  const m = re.exec(t);
  if (!m) throw new InternationalError('invalid', `Give the price in ${c.currencyCode}${mu ? `, with at most ${mu} decimals` : ', in whole units'}.`);
  const priceMinor = Number(m[1]) * 10 ** mu + (mu ? Number((m[2] ?? '').padEnd(mu, '0') || '0') : 0);
  if (!Number.isSafeInteger(priceMinor) || priceMinor <= 0) throw new InternationalError('invalid', 'The price must be above zero.');
  // A country price below the India price is refused: the brief keeps India's as the base.
  const rate = await rateAsOf(db, 'INR', c.currencyCode, today(new Date()));
  if (rate && applyFactor(priceMinor, inversePpm(rate)) < variant.pricePaise) {
    throw new InternationalError('below_base', `That is below the approved India price at today's rate. A country price is never lower than the India price.`);
  }
  await db.insert(s.shopCountryPrices).values({ countryCode: c.code, variantId, priceMinor, setByUserId: ctx.principal.userId ?? null })
    .onConflictDoUpdate({ target: [s.shopCountryPrices.countryCode, s.shopCountryPrices.variantId], set: { priceMinor, setByUserId: ctx.principal.userId ?? null, setAt: new Date() } });
  await writeAudit(db, ctx, { entityType: 'shop_country_price', entityId: `${c.code}:${variantId}`, action: 'update', newValue: { priceMinor, currency: c.currencyCode } });
}

/**
 * Record a rate the office read somewhere ("1 GBP = 106.20 INR"), as the
 * INR→currency rate the prices use, with its source and the day it applies.
 */
export async function recordInrRate(db: DB, ctx: AuditContext, input: { currency: unknown; inrPerUnit: unknown; source: unknown; sourceRef?: unknown; effectiveOn?: unknown }) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const code = clean(input.currency, 3).toUpperCase();
  const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, code)).limit(1);
  if (!cur || code === 'INR') throw new InternationalError('invalid', 'Choose the currency.');
  const t = String(input.inrPerUnit ?? '').trim();
  const m = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(t);
  if (!m) throw new InternationalError('invalid', 'Give how many rupees one unit of the currency is worth, like 106.20.');
  const micro = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0');
  if (micro <= 0n) throw new InternationalError('invalid', 'The rate must be above zero.');
  const num = 10n ** BigInt(cur.minorUnit + 10);
  const ratePpm = Number((num + micro / 2n) / micro);
  const source = clean(input.source, 60) || 'manual_entry';
  const effectiveOn = /^\d{4}-\d{2}-\d{2}$/.test(String(input.effectiveOn ?? '')) ? String(input.effectiveOn) : today(new Date());
  return recordRate(db, ctx, {
    baseCode: 'INR', quoteCode: code, ratePpm, rateText: `1 ${code} = ${t} INR`, source,
    sourceRef: clean(input.sourceRef, 300) || null, retrievedAt: new Date(), effectiveOn,
  });
}

export const REFERENCE_RATES_URL = 'https://api.frankfurter.dev/v1/latest';

/**
 * Fetch the European Central Bank's reference rates (published by Frankfurter,
 * free and without an account) for the currencies of the countries set up,
 * and record each with its source and date. Currencies the ECB does not
 * publish (AED, KES, NGN, GHS, EGP, MAD among them) are reported, not guessed.
 */
export async function fetchReferenceRates(db: DB, ctx: AuditContext, fetcher: typeof fetch = fetch): Promise<{ recorded: string[]; missing: string[]; date: string | null }> {
  assertCanAnywhere(ctx.principal, 'finance:write');
  const wanted = [...new Set((await listCountries(db)).map((c: any) => c.currencyCode).filter((c: string) => c !== 'INR'))] as string[];
  if (!wanted.length) return { recorded: [], missing: [], date: null };
  const url = `${REFERENCE_RATES_URL}?from=INR&to=${wanted.join(',')}`;
  const res = await fetcher(url, { headers: { 'User-Agent': 'mmakf-shop/1.0 (exchange rates)', Accept: 'application/json' } });
  if (!res.ok) throw new InternationalError('provider', `The reference-rate service answered ${res.status}. Record the rates by hand.`);
  const body: any = await res.json();
  const date = typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null;
  if (!date || !body?.rates || typeof body.rates !== 'object') throw new InternationalError('provider', 'The reference-rate service sent something unexpected. Record the rates by hand.');
  const recorded: string[] = [];
  const missing: string[] = [];
  for (const code of wanted) {
    const v = body.rates[code];
    const [cur] = await db.select().from(s.currencies).where(eq(s.currencies.code, code)).limit(1);
    const t = typeof v === 'number' ? v.toFixed(8) : '';
    const m = /^(\d+)\.(\d{1,8})$/.exec(t);
    if (!cur || !m || Number(t) <= 0) { missing.push(code); continue; }
    // rates[X] is units of X per rupee; minor X per paisa × 10^6 is that × 10^(mu + 4).
    const scaled = BigInt(m[1]) * 100_000_000n + BigInt(m[2].padEnd(8, '0'));
    const factor = 10n ** BigInt(cur.minorUnit + 4);
    const ratePpm = Number((scaled * factor + 50_000_000n) / 100_000_000n);
    if (ratePpm <= 0) { missing.push(code); continue; }
    await recordRate(db, ctx, {
      baseCode: 'INR', quoteCode: code, ratePpm, rateText: `1 INR = ${v} ${code}`, source: 'ecb',
      sourceRef: `${REFERENCE_RATES_URL}?from=INR (European Central Bank reference rate, ${date})`, retrievedAt: new Date(), effectiveOn: date,
    });
    recorded.push(code);
  }
  return { recorded, missing, date };
}

/** The latest recorded INR→currency rate per currency, for the admin page. */
export async function latestRates(db: DB, codes: string[]) {
  const out: Record<string, FrozenRate | null> = {};
  for (const c of codes) out[c] = await rateAsOf(db, 'INR', c, today(new Date()));
  return out;
}

/** Record that a payment method took a real test payment, then switch it on or off for currencies. */
export async function savePaymentMethod(db: DB, ctx: AuditContext, provider: string, input: { enabled: unknown; currencies: unknown; testedNote?: unknown }) {
  assertCanAnywhere(ctx.principal, 'finance:write');
  if (!(INTERNATIONAL_PROVIDERS as readonly string[]).includes(provider)) throw new InternationalError('invalid', 'Unknown payment method.');
  const currencies = String(input.currencies ?? '').toUpperCase().split(/[^A-Z]+/).filter((c) => /^[A-Z]{3}$/.test(c) && c !== 'INR');
  const note = clean(input.testedNote, 300);
  const [row] = await db.select().from(s.shopPaymentMethods).where(eq(s.shopPaymentMethods.provider, provider)).limit(1);
  const testedAt = note ? new Date() : row?.testedAt ?? null;
  const enabled = input.enabled === true || input.enabled === 'on' || input.enabled === '1';
  if (enabled && !testedAt) throw new InternationalError('untested', 'Record the test payment (what was paid, in which currency, and the gateway reference) before switching the method on.');
  const values = {
    enabled, currencies, testedAt, testedByUserId: note ? ctx.principal.userId ?? null : row?.testedByUserId ?? null,
    testedNote: note || row?.testedNote || null, updatedAt: new Date(), updatedByUserId: ctx.principal.userId ?? null,
  };
  if (row) await db.update(s.shopPaymentMethods).set(values).where(eq(s.shopPaymentMethods.provider, provider));
  else await db.insert(s.shopPaymentMethods).values({ provider, ...values });
  await writeAudit(db, ctx, { entityType: 'shop_payment_method', entityId: provider, action: 'update', oldValue: { enabled: row?.enabled ?? false, currencies: row?.currencies ?? [] }, newValue: { enabled, currencies, tested: Boolean(testedAt) } });
}

/** Product weights and packed sizes, for delivery abroad. */
export async function saveShippingProfile(db: DB, ctx: AuditContext, productId: number, input: { weightKg: unknown; l: unknown; w: unknown; h: unknown }) {
  assertCanAnywhere(ctx.principal, 'shop:write');
  const kg = String(input.weightKg ?? '').trim();
  let grams: number | null = null;
  if (kg) {
    const m = /^(\d{1,4})(?:\.(\d{1,3}))?$/.exec(kg);
    if (!m) throw new InternationalError('invalid', 'The packed weight is in kilograms, like 2.5.');
    grams = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0') || '0');
    if (grams <= 0) grams = null;
  }
  const dim = (v: unknown) => { const n = Number(String(v ?? '').trim()); return Number.isFinite(n) && n > 0 && n <= 400 ? Math.round(n) : null; };
  const l = dim(input.l), w = dim(input.w), h = dim(input.h);
  const packageCm = l && w && h ? { l, w, h } : null;
  await db.update(s.products).set({ shippingWeightG: grams, packageCm, updatedAt: new Date() }).where(eq(s.products.id, productId));
  await writeAudit(db, ctx, { entityType: 'product', entityId: productId, action: 'update', newValue: { shippingWeightG: grams, packageCm } });
}

export { countryName };
