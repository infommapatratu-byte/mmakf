/**
 * /sitemap.xml — the URLs MMAKF asks search engines to index.
 *
 * WHY THIS ENUMERATES INSTEAD OF LISTING
 * ──────────────────────────────────────
 * The previous version of this file held `const ROUTES = ['/', '/about', ...]`
 * — fifteen paths typed by hand. By the time anyone looked, twelve more public
 * pages existed (/athletes, /officials, /dojos, /competitions, /rankings,
 * /regulations, /press, /calendar, /search, /verify, /scoreboard, /live) and
 * the sitemap knew about none of them. Nothing had gone wrong; a hand-written
 * list simply does not follow the code. So the routes come from the files.
 *
 * WHY `import.meta.glob` AND NOT `readdir`
 * ────────────────────────────────────────
 * This is SSR on Vercel. At request time there is no `src/pages` on disk — the
 * function is a bundle. `import.meta.glob` is resolved by Vite at BUILD time
 * into a literal map of module paths, so the route list is baked into the
 * bundle and is correct for exactly the code that was deployed. It is
 * non-eager: only the KEYS are read, so no page module is ever imported and no
 * page's dependencies are dragged into this endpoint.
 *
 * WHAT IS REFUSED, AND BY WHOM
 * ────────────────────────────
 * Classification lives in src/lib/seo.ts with a written reason per refusal, and
 * `renderSitemap` re-applies the private-path filter as a last line of defence.
 * A page in a section that has been declared neither public nor private is
 * `unclassified`: it is NOT advertised, and tests/seo.test.ts fails until
 * somebody decides. Failing the build beats leaking the URL.
 */

import type { APIRoute } from 'astro';
import { get } from '@/lib/storage';
import { slugify } from '@/lib/people';
import { classifyRoute, renderSitemap, routeFromPageFile, SITE_ORIGIN } from '@/lib/seo';
import { AUDIENCES } from '@/data/audiences';
import { TECHNIQUES, SYSTEMS, CONCEPTS } from '@/data/shotokan';
import { KATA } from '@/data/kata';
import { MARTIAL_ARTS } from '@/data/martial-arts';
import { isConfigured, db } from '@/db';
import { publishableClubs } from '@/db/clubs';
import { publishedDocuments, PRIVACY_NOTICE_CODE, TERMS_CODE } from '@/db/public-documents';
import { statesWithClubs } from '@/db/state-pages';
import { seriesEditions } from '@/db/nkl';
import { liveArticleSlugs } from '@/db/knowledge';
import { careerSitemap } from '@/db/recruitment';
import { publicCatalogue } from '@/db/course-catalogue';
import { LEVELS, SCHOOLS, PATHWAYS } from '@/data/academy-catalogue';
import {
  publishableListings, publishableStorefronts,
  SITEMAP_LISTING_CAP, SITEMAP_STOREFRONT_CAP,
} from '@/db/marketplace';
import { publishableCategoryPaths, SITEMAP_CATEGORY_CAP } from '@/db/marketplace-browse';

export const prerender = false;

/** Build-time map of every page module. Keys only — nothing here is imported. */
const PAGE_MODULES = import.meta.glob('./**/*.{astro,md,mdx,ts,js}');

/** Every route Astro serves, derived from the files that were deployed. */
export function discoveredRoutes(): string[] {
  return Object.keys(PAGE_MODULES)
    .map(routeFromPageFile)
    .filter((r): r is string => r !== null)
    .sort();
}

/**
 * Profiles of the people the federation has published.
 *
 * These are editorial records, already linked from /governance, and the slug is
 * computed with the SAME `slugify` the profile page matches on — a second
 * implementation here would advertise URLs that 404.
 *
 * Only the leadership register is expanded. /athlete/[id] deliberately is not:
 * see DYNAMIC_ROUTE_POLICY in src/lib/seo.ts.
 */
async function peopleRoutes(): Promise<string[]> {
  try {
    const leadership = (await get<any[]>('leadership')) || [];
    return leadership
      .map((p: any) => slugify(p?.name || ''))
      .filter(Boolean)
      .map((s: string) => `/people/${s}`);
  } catch {
    // A sitemap that 500s because the editorial store blinked is worse than a
    // sitemap missing six profiles. The static routes are still worth serving.
    return [];
  }
}

/**
 * The six audience pages on the learn surface.
 *
 * Expanded from the SAME array the pages render from, so the sitemap cannot
 * advertise a slug that returns 404 — which is precisely what happened twice in
 * the navigation before the route list was derived rather than hand-written.
 *
 * These are the most search-valuable pages the federation has: they are how a
 * school looking for karate finds MMAKF at all. They were missing from the
 * sitemap entirely, because /learn/[audience] is dynamic and a dynamic route
 * contributes nothing without an expansion policy — the safe default, and the
 * wrong outcome here.
 *
 * No editorial store, no database, no failure mode: the array is compiled in.
 */
function audienceRoutes(): string[] {
  return AUDIENCES.map((a) => `/learn/${a.slug}`);
}

/**
 * The twenty-six kata of the Shotokan canon.
 *
 * Expanded from the same array /kata and /kata/[slug] render from. These are
 * among the most search-valuable pages the federation has — a student looking
 * up a form is how a great many people find MMAKF at all — and they were
 * absent from the sitemap entirely, because /kata/[slug] is dynamic and a
 * dynamic route contributes nothing without an expansion policy.
 *
 * That is the SAME defect, with the same cause, that /learn/[audience] had and
 * that the note above it describes. It happened twice because nothing checked
 * that a public dynamic route has a policy AT ALL — only that a policy key
 * names a real route, which is the other direction. tests/seo.test.ts now
 * checks both, so there is no third time.
 */
function kataRoutes(): string[] {
  return KATA.map((k) => `/kata/${k.slug}`);
}

/**
 * The Shotokan technical library.
 *
 * Expanded from the SAME arrays the pages render from, for the same reason as
 * the audience pages: a sitemap that computes slugs its own way advertises URLs
 * that 404. These are the pages §45 asks to be genuinely indexable — real
 * educational content about public martial-arts knowledge, not keyword-stuffed
 * doorways.
 *
 * Compiled in. No store, no database, no failure mode.
 */
function techniqueRoutes(): string[] {
  return TECHNIQUES.map((t) => `/shotokan/techniques/${t.slug}`);
}

function kumiteRoutes(): string[] {
  return [...SYSTEMS, ...CONCEPTS].map((k) => `/shotokan/kumite/${k.slug}`);
}

/**
 * The affiliated clubs that have a public page.
 *
 * FROM THE REGISTER, AND ONLY THE VERIFIED PART OF IT. publishableClubs()
 * returns clubs that are currently affiliated AND carry a slug an administrator
 * set. The federation's instruction is explicit — "DO NOT generate fake
 * location pages. Only index real verified locations" — and the two halves of
 * that filter are the two ways this could go wrong: advertising a lapsed club
 * as the federation's recommendation, and minting a URL from a name that will
 * change.
 *
 * A database failure returns NOTHING rather than throwing. A sitemap missing
 * the club pages is a smaller harm than a sitemap that 500s and takes the
 * hundred static routes down with it — the same reasoning peopleRoutes()
 * applies to the editorial store.
 */
async function clubRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const clubs = await publishableClubs(db());
    return clubs.map((c) => `/clubs/${c.slug}`);
  } catch {
    return [];
  }
}

/**
 * The open vacancies that have a public page.
 *
 * ONE PREDICATE DECIDES BOTH THIS AND THE PAGE. careerSitemap() and
 * careerVacancy() — which /careers/[slug] resolves through — share
 * distributedWhere() (src/db/recruitment.ts): published, open, MMAKF's own, not
 * paused and not on hold. It has no
 * cap: publicVacancies() stopped at 200, which left most posts out. So a post that
 * is filled, withdrawn, closed, paused or held leaves the sitemap in the same query that
 * stops it rendering, and the stale listing a job board usually accumulates
 * cannot form here.
 *
 * A database failure returns NOTHING rather than throwing, exactly as
 * clubRoutes() does and for the same reason.
 */
/**
 * Published courses. publicCatalogue() is the same read /courses and
 * /courses/[slug] render from, so a withdrawn course leaves the sitemap in the
 * same query that stops its page rendering. Degrades to nothing on failure.
 */
async function courseRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const courses = await publicCatalogue(db());
    return courses.map((c) => `/courses/${c.slug}`);
  } catch {
    return [];
  }
}

async function vacancyRoutes(): Promise<Array<{ path: string; lastmod: string | null }>> {
  if (!isConfigured()) return [];
  try {
    // Each dated by the post's own last change (updated_at), the one page kind here with a recorded date.
    return (await careerSitemap(db())).map((x) => ({ path: `/careers/${x.slug}`, lastmod: x.lastmod }));
  } catch {
    return [];
  }
}

/**
 * The marketplace — items and storefronts.
 *
 * BOTH COME FROM publicListingPredicate(), the same predicate the shop, the
 * product page and the storefront resolve through. Nothing here re-states the
 * visibility rule and nothing filters after the fetch, for the reason
 * src/db/marketplace.ts sets out at length: a sitemap assembled from `select
 * ref from listings` would invite a crawler to index every draft, rejected and
 * quarantined item in the marketplace under www.mmakf.in, and a search engine
 * that has taken them will keep them long after somebody notices.
 *
 * Storefronts additionally require at least one publicly visible listing — an
 * empty shop is a thin doorway page, and a domain full of them is penalised.
 *
 * A database failure returns NOTHING rather than throwing, exactly as
 * clubRoutes() does. A sitemap missing the shop is a smaller harm than a
 * sitemap that 500s and takes the hundred static routes with it.
 *
 * TRUNCATION IS LOGGED, NOT SWALLOWED. Both queries are capped, and a cap that
 * hides itself reads as "everything is in there" to whoever looks next. When
 * either bites, the federation has outgrown a single sitemap and needs a
 * sitemap index — which is a decision for a person, not a silent slice.
 */
/** The four shop categories and their products (drizzle/0080). */
async function shopRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { shopCategoryRoutes } = await import('@/db/shop-categories');
    return await shopCategoryRoutes(db());
  } catch {
    return [];
  }
}

/** Buying guides a named reviewer has approved (src/db/shop-guides.ts). */
async function guideRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { publishedGuides } = await import('@/db/shop-guides');
    return [...(await publishedGuides(db())).keys()].map((slug) => `/shop/guides/${slug}`);
  } catch {
    return [];
  }
}

/** Countries the office has published for online orders (src/db/shop-international.ts). */
async function countryRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { publishedCountries } = await import('@/db/shop-international');
    return (await publishedCountries(db())).map((c) => `/shop/country/${c.code.toLowerCase()}`);
  } catch {
    return [];
  }
}

async function productRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { values, truncated } = await publishableListings(db());
    if (truncated) {
      console.warn(
        `[sitemap] listing cap reached (${SITEMAP_LISTING_CAP}); ` +
        'more items qualify than one sitemap advertises. A sitemap index is now needed.'
      );
    }
    return values.map((ref) => `/shop/product/${encodeURIComponent(ref)}`);
  } catch {
    return [];
  }
}

async function storefrontRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { values, truncated } = await publishableStorefronts(db());
    if (truncated) {
      console.warn(
        `[sitemap] storefront cap reached (${SITEMAP_STOREFRONT_CAP}); ` +
        'more storefronts qualify than one sitemap advertises.'
      );
    }
    return values.map((slug) => `/shop/seller/${encodeURIComponent(slug)}`);
  } catch {
    return [];
  }
}


/**
 * The marketplace taxonomy — the third way into the shop.
 *
 * publishableCategoryPaths() was written, documented and capped, and then
 * reached no caller: /shop/category/[...path] is where a buyer and a search
 * engine can BOTH start — the other two shop routes need a reference or a
 * seller you already knew — and it contributed nothing to the sitemap, because
 * a dynamic route without a policy contributes nothing by design.
 *
 * Only populated, active nodes are advertised; empty categories still answer
 * 200 and stay linked from their parent. See the function's own note.
 *
 * Degrades to nothing on a database failure, exactly as clubRoutes() and
 * productRoutes() do.
 */
async function categoryRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { values, truncated } = await publishableCategoryPaths(db());
    if (truncated) {
      console.warn(
        `[sitemap] category cap reached (${SITEMAP_CATEGORY_CAP}); ` +
        'more categories qualify than one sitemap advertises.'
      );
    }
    // The path is MULTI-SEGMENT ("uniforms/gi"), so each segment is encoded on
    // its own. encodeURIComponent over the whole string would turn the separator
    // into %2F and advertise a URL the route cannot match.
    return values.map((p) => `/shop/category/${p.split('/').map((seg) => encodeURIComponent(seg)).join('/')}`);
  } catch {
    return [];
  }
}

/**
 * The federation's published documents: every active, public document with a
 * version in force today (src/db/public-documents.ts). Degrades to nothing on a
 * database failure, as clubRoutes() does.
 */
/** Knowledge Centre articles whose reviewed copy is live (src/db/knowledge.ts). */
/** Style profiles a named reviewer has approved, whose text is unchanged since (src/db/styles.ts). */
async function styleRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const { publishedStyleReviews } = await import('@/db/styles');
    return [...(await publishedStyleReviews(db())).keys()].filter((slug) => slug !== 'overview').map((slug) => `/styles/${slug}`);
  } catch {
    return [];
  }
}

async function articleRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    // The sitemap endpoint enforces Google's 50,000 URL limit. Reserve space
    // for every other published section and list up to 45,000 reviewed articles.
    return (await liveArticleSlugs(db(), 45_000)).map((slug) => `/knowledge/${slug}`);
  } catch {
    return [];
  }
}

/** Karate in each state with a current affiliated club (src/db/state-pages.ts). */
async function stateRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    return (await statesWithClubs(db())).map((st) => `/karate/${st.slug}`);
  } catch {
    return [];
  }
}

/** Every public NKL edition (src/db/nkl.ts). */
async function nklRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    return (await seriesEditions(db())).map((e: any) => `/national-karate-league/${encodeURIComponent(e.code)}`);
  } catch {
    return [];
  }
}

/**
 * The sponsorship page of every public NKL edition that offers a package, and
 * one page per published package (owner, 3 December 2026). One read of the
 * editions and one of their packages.
 */
async function sponsorshipRoutes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    const editions = (await seriesEditions(db())) as any[];
    if (!editions.length) return [];
    const { sponsorshipPackages } = await import('@/db/sponsors.schema');
    const { packageSlug } = await import('@/lib/sponsors');
    const { and, eq, inArray } = await import('drizzle-orm');
    const rows: any[] = await db().select({ eventId: sponsorshipPackages.eventId, title: sponsorshipPackages.title })
      .from(sponsorshipPackages)
      .where(and(inArray(sponsorshipPackages.eventId, editions.map((e) => e.id)), eq(sponsorshipPackages.status, 'published')));
    const out: string[] = [];
    for (const e of editions) {
      const mine = rows.filter((r) => r.eventId === e.id);
      if (!mine.length) continue;
      const base = `/national-karate-league/${encodeURIComponent(e.code)}/sponsorship`;
      out.push(base, ...[...new Set(mine.map((r) => packageSlug(r.title)))].map((slug) => `${base}/${slug}`));
    }
    return out;
  } catch {
    return [];
  }
}

async function documentCodes(): Promise<string[]> {
  if (!isConfigured()) return [];
  try {
    return (await publishedDocuments(db())).map((d) => d.code);
  } catch {
    return [];
  }
}

export const GET: APIRoute = async ({ site }) => {
  const origin = (site?.href || SITE_ORIGIN).replace(/\/$/, '');

  const routes = discoveredRoutes();
  const docCodes = await documentCodes();
  // /privacy-policy and /terms answer 404 until the federation publishes their
  // documents, so each is advertised only while a version is in force. /privacy
  // is now a redirect to /privacy-policy (EXCLUSIONS in src/lib/seo.ts).
  const paths = routes.filter((r) => classifyRoute(r).kind === 'public')
    .filter((r) => (r !== '/privacy-policy' || docCodes.includes(PRIVACY_NOTICE_CODE)) && (r !== '/terms' || docCodes.includes(TERMS_CODE)));

  if (routes.includes('/people/[slug]')) paths.push(...(await peopleRoutes()));
  if (routes.includes('/learn/[audience]')) paths.push(...audienceRoutes());
  if (routes.includes('/kata/[slug]')) paths.push(...kataRoutes());
  if (routes.includes('/documents/[code]')) paths.push(...docCodes.map((c) => `/documents/${encodeURIComponent(c)}`));
  if (routes.includes('/events/[code]') && isConfigured()) {
    // Every event the public can see has its own page (src/pages/events/[code].astro).
    try {
      const { publicEvents } = await import('@/pages/api/competition/[...action]');
      paths.push(...((await publicEvents(200)) as any[]).map((e) => `/events/${encodeURIComponent(e.code)}`));
    } catch { /* the page list stays without them */ }
  }
  if (routes.includes('/enter/[code]') && isConfigured()) {
    // The athlete registration page of each competition open for entries (src/pages/enter/[code].astro).
    try {
      const { entryOpenCatalogue } = await import('@/db/competition');
      paths.push(...(await entryOpenCatalogue(db())).map((e: any) => `/enter/${encodeURIComponent(e.code)}`));
    } catch { /* the page list stays without them */ }
  }
  if (routes.includes('/shotokan/techniques/[slug]')) paths.push(...techniqueRoutes());
  if (routes.includes('/shotokan/kumite/[slug]')) paths.push(...kumiteRoutes());
  if (routes.includes('/clubs/[slug]')) paths.push(...(await clubRoutes()));
  if (routes.includes('/karate/[state]')) paths.push(...(await stateRoutes()));
  if (routes.includes('/national-karate-league/[code]')) paths.push(...(await nklRoutes()));
  if (routes.includes('/national-karate-league/[code]/sponsorship')) paths.push(...(await sponsorshipRoutes()));
  if (routes.includes('/knowledge/[slug]')) paths.push(...(await articleRoutes()));
  if (routes.includes('/martial-arts/[slug]')) paths.push(...MARTIAL_ARTS.map((art) => `/martial-arts/${art.slug}`));
  if (routes.includes('/styles/[slug]')) paths.push(...(await styleRoutes()));
  const lastmod = new Map<string, string>();
  if (routes.includes('/careers/[slug]')) {
    for (const v of await vacancyRoutes()) {
      paths.push(v.path);
      if (v.lastmod) lastmod.set(v.path, v.lastmod);
    }
  }
  if (routes.includes('/courses/[slug]')) paths.push(...(await courseRoutes()));
  // The academy: grades, schools and careers — fixed editorial sets (src/data/academy-catalogue.ts).
  if (routes.includes('/courses/levels/[slug]')) paths.push(...LEVELS.map((l) => `/courses/levels/${l.slug}`));
  if (routes.includes('/courses/programmes/[code]')) {
    const { publicFeeList, courseOffers } = await import('@/db/public-fees');
    const { programmePaths } = await import('@/lib/course-tiers');
    // The same list the page reads (with the database), or the sitemap lists
    // pages that answer 404 — it listed programme.yellow-belt.3-months.
    let list = null;
    try { list = await publicFeeList(isConfigured() ? db() : null); } catch { list = await publicFeeList(null); }
    paths.push(...programmePaths(courseOffers(list).flatMap((g) => g.fees).map((f) => f.code)));
  }
  if (routes.includes('/courses/schools/[slug]')) paths.push(...SCHOOLS.map((s) => `/courses/schools/${s.slug}`));
  if (routes.includes('/courses/careers/[slug]')) paths.push(...PATHWAYS.map((p) => `/courses/careers/${p.slug}`));
  if (routes.includes('/shop/product/[ref]')) paths.push(...(await productRoutes()));
  if (routes.includes('/shop/[category]')) paths.push(...(await shopRoutes()));
  if (routes.includes('/shop/guides/[slug]')) paths.push(...(await guideRoutes()));
  if (routes.includes('/shop/country/[code]')) paths.push(...(await countryRoutes()));
  if (routes.includes('/shop/seller/[slug]')) paths.push(...(await storefrontRoutes()));
  if (routes.includes('/shop/category/[...path]')) paths.push(...(await categoryRoutes()));

  const body = renderSitemap(paths, origin, lastmod);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
};
