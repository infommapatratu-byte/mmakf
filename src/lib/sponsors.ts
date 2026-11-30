// Sponsors, co-sponsors and partners of an event, and the sponsorship it offers.
//
// Owner, 30 November 2026, on the National Karate League page: "here we can
// mention sponsors and co-sponsors of this event, and we can post sponsorships
// as well starting with 20 crores as this is of huge event ... also for the
// seller partner food, hotel, everything means everything ... media, fitness.
// Keep the logo which will be added [with a] transparent background ... we
// should be able [to] add from admin with different type of sponsor category".
//
// Pure: the categories, their order and the wording, shared by the admin desk
// (/admin/sponsors), the public event page and the tests. The rows themselves
// live in the database (src/db/sponsors.ts, drizzle/0127): nothing here names a
// sponsor, and nothing is shown publicly until the office publishes it.

export interface SponsorCategory {
  key: string;
  /** As the event page heads it. */
  label: string;
  /** A sponsor buys a package; a partner supplies or serves the event. */
  group: 'sponsor' | 'partner';
  /** Where the partner applies to serve the event (/partners/apply), for partner kinds that have one. */
  serviceKind?: string;
}

/** In the order the event page shows them: the title sponsor first. */
export const SPONSOR_CATEGORIES: SponsorCategory[] = [
  { key: 'title', label: 'Title Sponsor', group: 'sponsor' },
  { key: 'co_sponsor', label: 'Co-Sponsor', group: 'sponsor' },
  { key: 'associate', label: 'Associate Sponsor', group: 'sponsor' },
  { key: 'official', label: 'Official Partner', group: 'sponsor' },
  { key: 'food', label: 'Food Partner', group: 'partner', serviceKind: 'catering' },
  { key: 'hospitality', label: 'Hotel and Hospitality Partner', group: 'partner', serviceKind: 'hotel' },
  { key: 'travel', label: 'Travel Partner', group: 'partner', serviceKind: 'transport' },
  { key: 'media', label: 'Media Partner', group: 'partner', serviceKind: 'media' },
  { key: 'broadcast', label: 'Broadcast Partner', group: 'partner', serviceKind: 'media' },
  { key: 'digital', label: 'Digital Partner', group: 'partner' },
  { key: 'fitness', label: 'Fitness Partner', group: 'partner', serviceKind: 'fitness' },
  { key: 'nutrition', label: 'Nutrition Partner', group: 'partner', serviceKind: 'catering' },
  { key: 'beverage', label: 'Beverage Partner', group: 'partner', serviceKind: 'catering' },
  { key: 'medical', label: 'Medical Partner', group: 'partner', serviceKind: 'medical' },
  { key: 'equipment', label: 'Equipment Partner', group: 'partner', serviceKind: 'vendor' },
  { key: 'apparel', label: 'Apparel Partner', group: 'partner', serviceKind: 'vendor' },
  { key: 'technology', label: 'Technology Partner', group: 'partner' },
  { key: 'banking', label: 'Banking Partner', group: 'partner' },
  { key: 'education', label: 'Education Partner', group: 'partner' },
  { key: 'venue', label: 'Venue Partner', group: 'partner', serviceKind: 'venue' },
  { key: 'security', label: 'Security Partner', group: 'partner', serviceKind: 'security' },
  { key: 'partner', label: 'Partner', group: 'partner' },
];

export const SPONSOR_CATEGORY_KEYS = SPONSOR_CATEGORIES.map((c) => c.key);
export const isSponsorCategory = (k: unknown): k is string => typeof k === 'string' && SPONSOR_CATEGORY_KEYS.includes(k);
export const categoryLabel = (k: string) => SPONSOR_CATEGORIES.find((c) => c.key === k)?.label ?? 'Partner';
export const categoryOrder = (k: string) => {
  const i = SPONSOR_CATEGORY_KEYS.indexOf(k);
  return i < 0 ? SPONSOR_CATEGORY_KEYS.length : i;
};

/** The owner's starting figure for sponsorship (30 November 2026): ₹20 crore. */
export const SPONSORSHIP_FROM_PAISE = 20_00_00_000 * 100;

/** "₹20 crore", "₹2.5 crore", "₹75 lakh", "₹50,000": how a sponsorship price is said in India. */
export function bigRupees(paise: number): string {
  const r = Math.round(paise / 100);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
  if (r >= 1_00_00_000) return `₹${fmt(r / 1_00_00_000)} crore`;
  if (r >= 1_00_000) return `₹${fmt(r / 1_00_000)} lakh`;
  return `₹${r.toLocaleString('en-IN')}`;
}

/** "20 crore", "2.5 crore", "75 lakh", "50000" or "₹20,00,00,000" typed by the office → paise; null when it is not a sum. */
export function parseBigRupees(input: unknown): number | null {
  const t = String(input ?? '').toLowerCase().replace(/[₹,\s]|rs\.?|inr/g, '');
  const m = /^(\d+(?:\.\d+)?)(crores?|cr|lakhs?|lacs?|l)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? '';
  const rupees = /^c/.test(unit) ? n * 1_00_00_000 : /^l/.test(unit) ? n * 1_00_000 : n;
  const paise = Math.round(rupees * 100);
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

/** The lowest price any published package states, for "Sponsorship from …"; null when none states one. */
export function sponsorshipFrom(packages: Array<{ pricePaise: number | null }>): number | null {
  const prices = packages.map((p) => p.pricePaise).filter((n): n is number => n != null && n > 0);
  return prices.length ? Math.min(...prices) : null;
}

/** A logo address the site may show: its own media, or https. */
export function safeLogoUrl(input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (!v) return null;
  if (/^\/media\/[a-z0-9/_.-]+\.(png|webp|svg|jpe?g)$/i.test(v)) return v;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** A sponsor's own website: https only, or nothing. */
export function safeWebsite(input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}
