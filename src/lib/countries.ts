// Countries, for flags on a Karate-Gi, nationality, and the international shop.
//
// ISO 3166-1 alpha-2 codes are a published standard, not a commercial choice,
// so the list lives here. Names come from the runtime's own Intl data, which
// both the browser and the server carry, so no translation table is kept.
//
// What is NOT here: any price, multiplier or exchange rate. Those are MMAKF's
// decisions, entered by the office in /admin/shop-international and stored in
// the database, never in this public repository.

const CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
  'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
  'UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

export const COUNTRY_CODES: readonly string[] = CODES;
const SET = new Set(CODES);

export const isCountryCode = (c: unknown): c is string => typeof c === 'string' && SET.has(c);

let names: Intl.DisplayNames | null = null;
/** "India" for IN; the code itself where the runtime has no name for it. */
export function countryName(code: string): string {
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(code) || code;
  } catch {
    return code;
  }
}

/** Every country, by name, for a select. */
export function countryOptions(): Array<{ code: string; name: string }> {
  return CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The regions of the owner's brief (12 November 2026). Names only: the
 * multiplier for each is set by the office, inside the planning range it
 * enters beside it.
 */
export const SHOP_REGIONS = [
  { code: 'india', name: 'India' },
  { code: 'asia', name: 'Other Asian countries' },
  { code: 'africa', name: 'African countries' },
  { code: 'europe', name: 'European countries' },
  { code: 'north-america', name: 'USA and Canada' },
  { code: 'latin-america', name: 'Latin America' },
  { code: 'oceania', name: 'Australia and New Zealand' },
] as const;
export type ShopRegion = (typeof SHOP_REGIONS)[number]['code'];
export const isShopRegion = (r: unknown): r is ShopRegion => typeof r === 'string' && SHOP_REGIONS.some((x) => x.code === r);

/**
 * The countries the brief names for country prices, with the region and the
 * currency it says to display. Added to the admin as drafts only when the
 * office asks; a draft country sells nothing.
 */
export const SUGGESTED_COUNTRIES: ReadonlyArray<{ code: string; region: ShopRegion; currency: string }> = [
  { code: 'JP', region: 'asia', currency: 'JPY' },
  { code: 'SG', region: 'asia', currency: 'SGD' },
  { code: 'MY', region: 'asia', currency: 'MYR' },
  { code: 'ID', region: 'asia', currency: 'IDR' },
  { code: 'AE', region: 'asia', currency: 'AED' },
  { code: 'ZA', region: 'africa', currency: 'ZAR' },
  { code: 'KE', region: 'africa', currency: 'KES' },
  { code: 'NG', region: 'africa', currency: 'NGN' },
  { code: 'GH', region: 'africa', currency: 'GHS' },
  { code: 'EG', region: 'africa', currency: 'EGP' },
  { code: 'MA', region: 'africa', currency: 'MAD' },
  { code: 'GB', region: 'europe', currency: 'GBP' },
  { code: 'DE', region: 'europe', currency: 'EUR' },
  { code: 'FR', region: 'europe', currency: 'EUR' },
  { code: 'IT', region: 'europe', currency: 'EUR' },
  { code: 'ES', region: 'europe', currency: 'EUR' },
  { code: 'NL', region: 'europe', currency: 'EUR' },
  { code: 'CH', region: 'europe', currency: 'CHF' },
  { code: 'US', region: 'north-america', currency: 'USD' },
  { code: 'CA', region: 'north-america', currency: 'CAD' },
  { code: 'BR', region: 'latin-america', currency: 'BRL' },
  { code: 'MX', region: 'latin-america', currency: 'MXN' },
  { code: 'AU', region: 'oceania', currency: 'AUD' },
  { code: 'NZ', region: 'oceania', currency: 'NZD' },
];
