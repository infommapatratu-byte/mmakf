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

/** "₹4,50,000": an amount to pay, written out in full in the Indian way. */
export const exactRupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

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

// ─── A page for each sponsorship (owner, 3 December 2026) ───────────────────
//
// "Can we make the dedicated pages for these sponsors: what they will get and
// the payment, and all the forms, and dedicated SEO boost and GEO." Each
// package an edition publishes has its own page under
// /national-karate-league/<code>/sponsorship/<slug>, with what it includes
// (the office's own list), its price or "on request", how payment works, an
// application form and its questions answered. Nothing here states a figure,
// an audience size or a reach: those are the office's to publish.

/** "Official Food Partner" → "official-food-partner": the package's address. */
export function packageSlug(title: string): string {
  return String(title ?? '')
    .toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'package';
}

/** The package an address names: its slug, or "p-<id>" for one whose title has changed. */
export function findPackageBySlug<T extends { id: number; title: string }>(packages: T[], slug: string): T | null {
  const s = String(slug ?? '').toLowerCase();
  const byId = /^p-(\d+)$/.exec(s);
  if (byId) return packages.find((p) => p.id === Number(byId[1])) ?? null;
  return packages.find((p) => packageSlug(p.title) === s) ?? null;
}

/**
 * Who a sponsorship suits, by its category: one sentence for the page and its
 * description. Descriptive, never a promise of reach.
 */
export const CATEGORY_SUITS: Record<string, string> = {
  title: 'A national brand that wants its name on the championship itself, from the first entry to the medal ceremonies.',
  co_sponsor: 'A brand that wants to stand beside the title sponsor on the main backdrop and the competition areas.',
  associate: 'A business that wants its logo in front of athletes, coaches, families and officials, with hospitality and a stall at the venue.',
  official: 'An organisation that wants to be an official partner of the championship.',
  food: 'Caterers, restaurant groups and packaged-food brands that can serve athletes, officials and spectators at the venue.',
  hospitality: 'Hotels and hospitality groups that can host state delegations, coaches and officials.',
  travel: 'Travel companies, transport operators and airlines that can move delegations to and from the venue.',
  media: 'Newspapers, magazines and news sites that want access to the finals and the medal ceremonies.',
  broadcast: 'Broadcasters and streaming platforms that want to show the competition.',
  digital: 'Digital and social-media agencies and platforms.',
  fitness: 'Gyms, fitness brands and sports-science providers that can support athletes’ warm-up and recovery.',
  nutrition: 'Sports-nutrition and health-food brands that want a stall in front of athletes and their families.',
  beverage: 'Drinks and hydration brands that can supply athletes and officials.',
  medical: 'Hospitals, clinics and medical teams that can provide cover at the venue.',
  equipment: 'Makers and sellers of karate and sports equipment.',
  apparel: 'Sportswear and apparel brands that can dress officials and volunteers.',
  technology: 'Technology companies that want to be part of the championship.',
  banking: 'Banks and payment companies.',
  education: 'Schools, universities, coaching institutes and education companies.',
  venue: 'Arenas and venues that can host the championship.',
  security: 'Licensed security agencies.',
  partner: 'An organisation that wants to partner with the championship.',
};

/** What a sponsor may bring: money, goods and services, or both. */
export const CONTRIBUTION_OPTIONS = [
  { value: 'cash', label: 'Sponsorship money' },
  { value: 'in_kind', label: 'Goods or services (in kind)' },
  { value: 'both', label: 'Both' },
] as const;

/** The applicant's own budget, if they want to say. Brackets for the office, not prices. */
export const BUDGET_OPTIONS = [
  { value: 'under_10l', label: 'Up to ₹10 lakh' },
  { value: '10l_50l', label: '₹10 lakh to ₹50 lakh' },
  { value: '50l_1cr', label: '₹50 lakh to ₹1 crore' },
  { value: '1cr_5cr', label: '₹1 crore to ₹5 crore' },
  { value: '5cr_20cr', label: '₹5 crore to ₹20 crore' },
  { value: 'over_20cr', label: 'Above ₹20 crore' },
  { value: 'discuss', label: 'To discuss' },
] as const;

/** What the sponsor wants from it. */
export const OBJECTIVE_OPTIONS = [
  { value: 'visibility', label: 'Brand visibility' },
  { value: 'hospitality', label: 'Hospitality for clients or staff' },
  { value: 'sampling', label: 'Product sampling or sales at the venue' },
  { value: 'csr', label: 'Corporate social responsibility (CSR)' },
  { value: 'youth_sport', label: 'Supporting young athletes' },
  { value: 'digital', label: 'Digital and social-media reach' },
] as const;

/** How a sponsorship is agreed and paid, step by step: the same for every package. */
export const SPONSORSHIP_STEPS = [
  { t: 'Apply', d: 'Send the form on this page. You get a reference at once.' },
  { t: 'The office replies', d: 'The federation office confirms the package is available and answers your questions.' },
  { t: 'Proposal and agreement', d: 'You receive the proposal and the sponsorship agreement: what you get, the price and the dates.' },
  { t: 'Invoice and payment', d: 'Once the agreement is signed, the federation invoices you. Pay by bank transfer, or online where the invoice offers it. Taxes are as applicable and shown on the invoice.' },
  { t: 'Receipt', d: 'The receipt is issued when the payment is confirmed by the bank or the payment provider.' },
  { t: 'Your brand goes live', d: 'The office adds your logo to the edition’s page and the venue plan, and publishes it.' },
] as const;

export interface SponsorshipFaqInput {
  edition: string;
  packageTitle?: string;
  pricePaise?: number | null;
  slots?: number | null;
  /** The cheapest stated price across the edition's packages. */
  fromPaise?: number | null;
  dates?: string | null;
  city?: string | null;
  /** The confirmation amount, when it is offered for this package. */
  confirmationPaise?: number | null;
}

/** The questions a prospective sponsor asks, answered from the record. */
export function sponsorshipFaq(i: SponsorshipFaqInput): Array<{ q: string; a: string }> {
  const out: Array<{ q: string; a: string }> = [];
  const when = [i.dates, i.city].filter(Boolean).join(', ');
  if (i.packageTitle) {
    out.push({
      q: `How much does the ${i.packageTitle} of ${i.edition} cost?`,
      a: i.pricePaise != null
        ? `${bigRupees(i.pricePaise)}, plus taxes as applicable. The price is set by the federation office and stated in the agreement.`
        : 'The price is on request: the federation office quotes it for your proposal, depending on what you bring, in money or in kind.',
    });
    out.push({
      q: `How many ${i.packageTitle} places are there?`,
      a: i.slots === 1 ? `One only: ${i.edition} has a single ${i.packageTitle}.` : i.slots ? `${i.slots}. Places are confirmed in the order agreements are signed.` : 'The federation office confirms availability when it replies to your application.',
    });
  }
  out.push({
    q: `How do I sponsor ${i.edition}?`,
    a: 'Send the application form on the package’s page. The federation office replies, sends the proposal and the agreement, and invoices you once the agreement is signed. You can also write to admin@mmakf.in.',
  });
  const c = i.confirmationPaise != null ? exactRupees(i.confirmationPaise) : null;
  out.push({
    q: 'How is a sponsorship paid?',
    a: c
      ? `${c} online to confirm, when you apply or later from the link you are given; the rest against the federation’s invoice once the agreement is signed, less the ${c}: by bank transfer, or online where the invoice offers it. Taxes are as applicable. Each receipt is issued when the payment is confirmed.`
      : 'Against the federation’s invoice, after the agreement is signed: by bank transfer, or online where the invoice offers it. Taxes are as applicable. The receipt is issued when the payment is confirmed.',
  });
  if (c) {
    out.push({
      q: `What is the ${c} confirmation?`,
      a: `The amount that confirms your sponsorship, paid online. It is part of the sponsorship, adjusted against your invoice, not an extra charge. If the federation cannot confirm your sponsorship, the ${c} is refunded in full.`,
    });
  }
  out.push({
    q: 'Can we sponsor in kind instead of money?',
    a: 'Yes. Food, rooms, travel, equipment, medical cover, media and other goods or services can make up a partnership, agreed with the federation office.',
  });
  out.push({
    q: 'When does our logo appear?',
    a: 'When the agreement is signed and the office publishes it on the edition’s page. Nothing appears before the office publishes it.',
  });
  if (when) out.push({ q: `When and where is ${i.edition}?`, a: `${when}.` });
  if (i.fromPaise != null && !i.packageTitle) {
    out.push({ q: `What sponsorship does ${i.edition} offer?`, a: `A title sponsorship, co-sponsorship, associate sponsorship and official partnerships. Stated prices start from ${bigRupees(i.fromPaise)}; the rest are on request.` });
  }
  return out;
}

/**
 * Whether a package is held by one sponsor only: one slot, or the office's own
 * list of what it includes says so ("The only official food partner of the
 * edition").
 */
export function isExclusive(p: { slots: number | null; benefits: string[] }): boolean {
  return p.slots === 1 || p.benefits.some((b) => /^the only official\b/i.test(b.trim()));
}

// ─── Levels inside a partner category (owner, 3 December 2026) ────────────
//
// "We can have associate and co-sponsor in each category." A partner category
// (food, hotel, travel, media, ...) has its official partner, one only, and
// beside it co-sponsors and associates of that category. The title,
// co-sponsor and associate packages are levels already and have none.

export const PARTNER_TIERS = [
  { key: 'official', label: 'Official partner', note: 'one only' },
  { key: 'co_sponsor', label: 'Co-Sponsor', note: '' },
  { key: 'associate', label: 'Associate', note: '' },
] as const;
export type PartnerTier = typeof PARTNER_TIERS[number]['key'];
export const isPartnerTier = (t: unknown): t is PartnerTier => PARTNER_TIERS.some((x) => x.key === t);

/** A partner category (food, hotel, travel...), as against the title, co-sponsor and associate packages. */
export const isPartnerCategory = (category: string) => SPONSOR_CATEGORIES.find((c) => c.key === category)?.group === 'partner';

/** "Food Co-Sponsor", "Hotel and Hospitality Associate", "Food Partner": a sponsor's place, as the page heads it. */
export function sponsorLabel(category: string, tier: string | null | undefined): string {
  const base = categoryLabel(category);
  if (!isPartnerCategory(category) || !tier || tier === 'official') return base;
  const stem = base.replace(/ Partner$/, '');
  return `${stem} ${tier === 'co_sponsor' ? 'Co-Sponsor' : 'Associate'}`;
}

/** The order of levels inside a category: the official partner first. */
export const tierOrder = (tier: string | null | undefined) => (tier === 'co_sponsor' ? 1 : tier === 'associate' ? 2 : 0);

/**
 * Who holds a package now. In a partner category only the official partner
 * holds the package itself (a published sponsor of that category with no
 * level, or 'official'); co-sponsors and associates sit beside it, and their
 * places stay open. An exclusive package with an official holder, or a package
 * whose slots are all held, is taken at its own level.
 */
export function packageAvailability(
  p: { category: string; slots: number | null; benefits: string[] },
  sponsors: Array<{ category: string; name: string; tier?: string | null }>,
): { exclusive: boolean; holders: string[]; taken: boolean; tiersOpen: PartnerTier[] } {
  const holders = sponsors.filter((s) => s.category === p.category && (!s.tier || s.tier === 'official')).map((s) => s.name);
  const exclusive = isExclusive(p);
  const taken = holders.length > 0 && (exclusive || (p.slots != null && holders.length >= p.slots));
  const tiersOpen: PartnerTier[] = isPartnerCategory(p.category)
    ? PARTNER_TIERS.map((t) => t.key).filter((k) => k !== 'official' || !taken)
    : [];
  return { exclusive, holders, taken, tiersOpen };
}

/** Whether anything about a package can still be applied for: its own place, or a level beside it. */
export const canApply = (a: { taken: boolean; tiersOpen: PartnerTier[] }) => !a.taken || a.tiersOpen.length > 0;

/**
 * The steps from application to the brand going live. With a confirmation
 * amount in force (owner, 3 December 2026: "they can submit 4,50,000 for the
 * confirmation, rest in the mentioned invoice"), confirming is the second step.
 */
export function sponsorshipSteps(confirmationPaise: number | null): Array<{ t: string; d: string }> {
  const steps: Array<{ t: string; d: string }> = [...SPONSORSHIP_STEPS];
  if (confirmationPaise == null) return steps;
  const amount = exactRupees(confirmationPaise);
  steps.splice(1, 0, { t: `Confirm with ${amount}`, d: `Pay ${amount} online to confirm your sponsorship. It is adjusted against your invoice.` });
  steps[4] = { t: 'Invoice for the rest', d: `Once the agreement is signed, the federation invoices the rest, less the ${amount} paid. Pay by bank transfer, or online where the invoice offers it. Taxes are as applicable and shown on the invoice.` };
  return steps;
}

/** The confirmation is offered unless the package's own stated price is no more than it. */
export const confirmationApplies = (pricePaise: number | null, confirmationPaise: number | null) =>
  confirmationPaise != null && (pricePaise == null || pricePaise > confirmationPaise);

/** "2027-04-09", "2027-04-11" → "9–11 April 2027": a date range the way it is said. */
export function shortDateRange(start: string | null | undefined, end?: string | null): string | null {
  if (!start) return null;
  const d1 = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(d1.getTime())) return null;
  const d2 = end && end !== start ? new Date(`${end}T00:00:00Z`) : null;
  const month = (d: Date) => d.toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' });
  const y1 = d1.getUTCFullYear();
  if (!d2 || Number.isNaN(d2.getTime())) return `${d1.getUTCDate()} ${month(d1)} ${y1}`;
  if (y1 === d2.getUTCFullYear() && d1.getUTCMonth() === d2.getUTCMonth()) return `${d1.getUTCDate()}–${d2.getUTCDate()} ${month(d1)} ${y1}`;
  if (y1 === d2.getUTCFullYear()) return `${d1.getUTCDate()} ${month(d1)} – ${d2.getUTCDate()} ${month(d2)} ${y1}`;
  return `${d1.getUTCDate()} ${month(d1)} ${y1} – ${d2.getUTCDate()} ${month(d2)} ${d2.getUTCFullYear()}`;
}
