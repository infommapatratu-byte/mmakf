/**
 * SEO FOUNDATION — which URLs MMAKF advertises, and what it says about itself.
 *
 * Two failures shape every line here.
 *
 * THE FIRST: a sitemap is not a description of a site, it is an INVITATION.
 * Every `<loc>` is the federation telling a crawler "index this, and keep it".
 * The endpoint this replaced listed fifteen paths typed by hand in a `const
 * ROUTES` array. Twelve public pages had been built since — /athletes,
 * /officials, /dojos, /competitions, /rankings, /regulations, /press,
 * /calendar, /search, /verify, /scoreboard, /live — and none of them was in it.
 * A hand-written list does not stay true; it stays written. So routes are
 * ENUMERATED from the files that exist, and the only thing typed by hand is the
 * refusals, each with the reason it was refused.
 *
 * THE SECOND: an enumerated list fails in the opposite direction. The moment
 * somebody adds `src/pages/moderation/queue.astro`, an enumerator that defaults
 * to "public" publishes the location of the moderation queue to Google. Every
 * private area in this codebase is a DIRECTORY — admin/, api/, my/ — so a
 * directory is the unit of decision: a section must be declared public or
 * private, and an undeclared one is `unclassified`, which is never advertised
 * and fails tests/seo.test.ts until a human classifies it. The build fails
 * loudly instead of the site leaking quietly.
 *
 * Everything below is a pure function so it can be tested without a server.
 * The live proof lives in tests/seo-live.test.ts.
 */

import { eventDate } from './events';
import { SITE_ORIGIN, CREST_ABSOLUTE } from './brand';
import type { DirectoryEntry } from '../db/affiliation';

/** The canonical host, re-exported from src/lib/brand.ts rather than copied.
 *  A sitemap on a different host from the canonical tag is a split signal, and
 *  the way that happens is two files each holding their own idea of the origin. */
export { SITE_ORIGIN };

/**
 * Path prefixes that must never reach a crawler — neither in the sitemap nor as
 * an Allow in robots.txt. `/portal` is listed although no such directory exists
 * yet: it is the name the federation uses for member surfaces, and the cost of
 * reserving it now is nothing.
 */
// `/employee` is the workforce portal (migration 0058). It is private for a
// stronger reason than the other four: behind it sit leave records, expense
// claims, timesheets and a person's standing with their employer. Nothing under
// it should ever be advertised, and declaring the prefix here means a page
// added to it tomorrow inherits that without anybody remembering to.
// `/account` holds the password-recovery page (15 November 2026): reachable by
// anyone who has lost their password, of no use to a search engine.
export const PRIVATE_PREFIXES = ['/admin', '/api', '/my', '/portal', '/employee', '/account'] as const;

/**
 * Directories under src/pages whose contents are public. Declaring these is
 * what makes an undeclared directory an error rather than a silent publication.
 */
export const PUBLIC_SECTIONS = ['/athlete', '/people', '/learn', '/training', '/kata', '/start', '/shotokan', '/clubs', '/courses', '/affiliation', '/karate', '/documents', '/knowledge', '/styles', '/martial-arts', '/national-karate-league', '/compete', '/partners', '/specialists'] as const;

/**
 * Public URLs that exist and are deliberately NOT advertised, with the reason.
 * A reason is mandatory: an exclusion nobody can justify later gets deleted by
 * somebody tidying up, and the page reappears in the index.
 */
export const EXCLUSIONS: Record<string, string> = {
  '/404': 'The error page. Indexing it puts a "page not found" result in search for the federation.',
  '/privacy': 'A permanent redirect to /privacy-policy, the address given to Meta and Razorpay. The sitemap lists the destination, never the redirect.',
  '/enter': 'With one competition open for entries this redirects to its registration page (/enter/<code>), which the sitemap lists itself; with none or several it is a short list. Not listed, so the sitemap never carries a redirect.',
  '/nkl': 'A permanent redirect to /national-karate-league, the league\u2019s canonical address (src/pages/nkl/index.astro). The sitemap lists the destination, never the short address.',
  '/sponsorship': 'A redirect to the latest National Karate League edition’s sponsorship page (the Registration Centre’s "Sponsor an event"). The sitemap lists that page and each package’s page, never the redirect.',
  '/data-deletion/status': 'One person’s data request, reached only by the private link emailed to them. It carries noindex and answers 404 without the access code.',
  '/careers/application': 'One candidate’s own job application, reached only by the private link given when they applied (or from their own account). It carries noindex and answers 404 without the access code.',
  '/offline': 'What the installed app shows when there is no connection and the page asked for was never stored. It carries noindex and means nothing to a search engine.',
  '/scoreboard': 'The live scoreboard for a competition in progress. Between events it is nearly empty (48 words in the crawl of 11 November 2026), and during one its scores change by the second, so an indexed copy is always wrong. Results are published on /competitions and /rankings.',
  '/seller/apply':
    'The marketplace application. It takes no identifier — the applicant is whoever is signed in — ' +
    'so to a signed-out visitor it can only render a sign-in explanation, and to a crawler it is a ' +
    'gate with nothing behind it. Someone searching for how to sell should meet a page that says ' +
    'what MMAKF asks of a seller; landing them on the form skips the part they came for. Recorded ' +
    'here rather than by declaring /seller in PUBLIC_SECTIONS or PRIVATE_PREFIXES, because this is ' +
    'the only page under /seller today and the two possible neighbours differ: a public storefront ' +
    'would belong in the sitemap and a payout screen would never. Leaving the section undeclared ' +
    'makes the next page added there an error until somebody classifies it on purpose, which is ' +
    'the guard working rather than a gap in it.',
  '/learn/apply':
    'The twenty-step application form. Indexing it would send a school straight into step one ' +
    'without ever reading what MMAKF does for schools — /karate-for-schools and /learn/schools are ' +
    'the pages that should meet a searcher, and both link here.',
  '/application': 'Sets X-Robots-Tag: noindex on its own response. A sitemap entry would contradict the page itself.',
  '/learn/portal':
    'The client portal. It sits under /learn, which is a public section, but it is a per-tenant ' +
    'surface: signed in it renders one institution’s own programmes, documents and agreements, ' +
    'and signed out it renders a sign-in explanation. It sets X-Robots-Tag: noindex on its own ' +
    'response, so a sitemap entry would contradict the page. /learn links to it for the clients ' +
    'who need it.',
  '/checkout': 'A transactional step that only means anything with a basket behind it; on its own it renders the reasons it cannot take an order.',
  '/shop/checkout':
    'The MARKETPLACE basket — a different basket from /checkout, because the two ' +
    'catalogues are two id spaces and merging them would charge somebody for the wrong ' +
    'item. Excluded for the same reason /checkout is: it holds one visitor\'s own basket ' +
    'in their own browser, so to a crawler it is a page that says "your basket is empty" ' +
    'and to a searcher it is a dead end. /shop and the product pages are what should meet ' +
    'them, and both link here. Recorded here rather than by declaring /shop in ' +
    'PUBLIC_SECTIONS, because the section\'s two other routes are dynamic and already ' +
    'carry their own expansion policies — leaving it undeclared keeps the next static ' +
    'page added under /shop an error until somebody classifies it on purpose.',
  '/shop/review':
    'Where a buyer writes a review of something they bought. It opens only with a signed link or for the ' +
    'buyer signed in, so to a crawler it is a refusal; the reviews themselves appear on the product pages.',
  '/shop/guides':
    'The index of the buying guides. Each guide is public only once a named reviewer has approved it, and ' +
    'the approved guides are listed in the sitemap themselves through /shop/guides/[slug]; until one is ' +
    'approved this index says so and carries noindex.',
  '/shop/feed.xml':
    'The Google Merchant Center product feed: a data file for Merchant Center, not a page, listing products ' +
    'whose own pages are already in the sitemap.',
  '/shop/compare':
    'Two kits side by side, chosen by two query parameters, so every pair is its own URL. Reached ' +
    'from /shop and from the WKF kit pages; the products it compares are what the sitemap lists.',
  '/shop/search':
    'The marketplace search box and, with no term typed, the whole catalogue on one paginated ' +
    'surface. A RESULTS PAGE IS NAVIGATION, NOT CONTENT — the same judgement /shop/category ' +
    'already makes when it noindexes its own filtered and paginated variants — and here there is ' +
    'no unfiltered form worth advertising: a search URL is minted by whoever typed into the box, ' +
    'so listing it offers a crawler an unbounded set of near-identical pages built from arbitrary ' +
    'strings, and anyone at all could mint mmakf.in/shop/search?q=<their own slogan> and have the ' +
    'federation host it under its own domain. The page sets X-Robots-Tag: noindex on every ' +
    'response, including the error ones, so a sitemap entry would contradict the page. What SHOULD ' +
    'meet a searcher is the category page and the item page, which carry the same items, are ' +
    'expanded in the sitemap under their own policies, and are linked from every result here.',
  '/unit': 'The Unit Portal sign-in. Same class of surface as /admin — an access-code gate, not a page for readers.',
  '/calendar.ics': 'A subscription feed, not a page. It is linked from /calendar, which is what a reader should find.',
  '/sitemap.xml': 'The sitemap does not list itself; robots.txt is how a crawler is told where it is.',
  '/robots.txt': 'A crawler directive, not content.',
  '/llms.txt':
    'A plain-text summary of the federation for AI answer engines (the llms.txt convention). Answer '
    + 'engines fetch it at this fixed address and robots.txt names it; as a search result it would '
    + 'compete with the pages it summarises.',
  '/knowledge/write':
    'Where a signed-in member writes an article. To a signed-out visitor or a crawler it shows only a sign-in '
    + 'prompt; the articles themselves are in the sitemap once reviewed and published.',
  '/knowledge/feed.xml':
    'The Knowledge Centre RSS feed. Feed readers find it from the link in each page head; it is a list of '
    + 'articles, not a page, and every article it lists is in the sitemap in its own right.',
  '/indexnow-key.txt':
    'The IndexNow ownership key. Search engines fetch it to confirm that a list of changed URLs '
    + 'really came from mmakf.in; it is a credential check, not content.',
};

/**
 * Dynamic routes and how their URLs are found — or the reason they have none.
 * A route absent from this map contributes nothing, which is the safe default:
 * an unexpanded page is merely undiscovered, while a wrongly expanded one
 * publishes records the federation did not agree to publish in bulk.
 */
export const DYNAMIC_ROUTE_POLICY: Record<string, string> = {
  // Karate India Network (karate.net.in) has its own sitemap; none of its
  // routes is ever part of MMAKF's (classifyRoute excludes /kin/**).
  '/kin/[...rest]': "NOT expanded: Karate India Network's own 404 for any other karate.net.in address. Nothing to list.",
  '/kin/course/[category]': "NOT expanded here: a Karate India Network programme family, served only on karate.net.in. KIN's own sitemap (src/lib/kin-seo.ts) lists every family from KIN_CATEGORIES in src/data/kin/programmes.ts.",
  '/kin/course/[category]/[slug]': "NOT expanded here: a Karate India Network programme page, served only on karate.net.in. KIN's own sitemap (src/lib/kin-seo.ts) lists every programme from KIN_PROGRAMMES: a fixed, editorial set about programmes, not people.",
  '/kin/corporate/[page]': "NOT expanded here: a Karate India Network corporate service, served only on karate.net.in and listed in KIN's own sitemap from KIN_CORPORATE (src/data/kin/sections.ts).",
  '/kin/affiliation/[category]': "NOT expanded here: a Karate India Network affiliation category, served only on karate.net.in and listed in KIN's own sitemap from KIN_AFFILIATIONS.",
  '/kin/launch-and-growth/[area]': "NOT expanded here: a Karate India Network academy-development area, served only on karate.net.in and listed in KIN's own sitemap from KIN_GROWTH.",
  '/kin/education/[segment]': "NOT expanded here: Karate India Network's schools, colleges or universities page, served only on karate.net.in and listed in KIN's own sitemap from KIN_EDUCATION.",
  '/kin/partnerships/[type]': "NOT expanded here: a Karate India Network partnership type, served only on karate.net.in and listed in KIN's own sitemap from KIN_PARTNERSHIPS. No partner is named on these pages.",
  '/kin/we/[page]': "NOT expanded here: a Karate India Network institution page, served only on karate.net.in. KIN's own sitemap lists mission, principles and our work; governance and people stay out until the office confirms their facts (KIN_NOINDEX).",
  '/kin/security/services/[slug]': "NOT expanded here: a KIN Global Security service page, served only on karate.net.in and public only while a director's approval covers its words. Listed, once public and indexable, in KIN Global Security's own sitemap (/security-sitemap.xml), never in KIN's or MMAKF's.",
  '/kin/security/[segment]': "NOT expanded here: a KIN Global Security audience page, served only on karate.net.in and public only while approved and listing a public service. Listed, once public and indexable, in KIN Global Security's own sitemap (/security-sitemap.xml).",
  '/events/[code]': 'One page per event on the register from publication onwards (src/db/event-registrations.ts): what, when, where and registration. Expanded from the events the public can see; a draft is a 404 and is never listed.',
  '/support/c/[token]': 'NOT expanded: one guest’s support conversation, opened only with its secret link. Private by nature, served with noindex and no-store.',
  '/accreditation/[token]': 'NOT expanded: one person’s event credential, opened only with the unguessable token in its QR code (src/db/event-ops.ts). It names a person, so it is never listed and is served with noindex.',
  '/receipt/[no]': 'NOT expanded: the official receipt of one payment, opened only with the token issued with it (the link in the receipt email and WhatsApp message). Private by nature and served with noindex.',
  '/shop/order/[no]': 'NOT expanded: one buyer\'s order, opened only with the signed link from their checkout (src/lib/order-token.ts). It is private by nature and carries noindex.',
  '/shop/guides/[slug]': 'Expanded from publishedGuides() in src/db/shop-guides.ts: only the buying guides a named reviewer has approved, whose approved text is still the text in code. A guide awaiting review answers 404.',
  '/shop/country/[code]': 'Expanded from publishedCountries() in src/db/shop-international.ts: one page per country the office has published, after delivery and payment for it were confirmed. Each carries that country\'s own prices, currency, delivery and tax disclosure; an unpublished country answers 404, so there is no page for a market MMAKF does not serve.',
  '/shop/[category]': 'Expanded from SHOP_CATEGORIES in src/lib/shop-personalisation.ts: the four primary shop categories, each a page of real products with prices from the database (drizzle/0080).',
  '/shop/[category]/[slug]': 'Expanded from shopCategoryRoutes() in src/db/shop-categories.ts: every ACTIVE product of the four categories that has an address. Prices, contents and photographs come from the database; a product not yet orderable still has a full page saying what it is and what it costs.',
  '/styles/[slug]': 'Expanded from publishedStyleReviews() in src/db/styles.ts: every karate style profile (src/data/karate-styles.ts) that a named reviewer has approved and whose text has not changed since. An unreviewed profile answers 404 and is never advertised.',
  '/people/[slug]': 'Expanded from the leadership register. These profiles are published content and are already linked from /governance.',
  '/athlete/[id]': 'NOT expanded. The public register is a LOOKUP — one identifier, one person. Many of its subjects are children (docs/PRIVACY.md), and turning it into a bulk crawl of every athlete is a decision for the federation, not for this endpoint. The profiles remain reachable and linked from /athletes.',
  '/learn/[audience]': 'Expanded from AUDIENCES in src/data/audiences.ts. These are the six substantive pages describing what MMAKF does for schools, corporates, universities, government bodies, communities and individuals — they are how an institution finds the federation at all, and PART AN is explicit that discovery content must not sit behind a login or out of the index. The set is small, fixed and editorial, which is what makes expanding it safe: unlike /athlete/[id] there is no register of real people behind it.',
  '/documents/[code]': 'Expanded from the governance register (publishedDocuments() in src/db/public-documents.ts): every ACTIVE, PUBLIC document with a version IN FORCE today. A draft, a restricted paper or a lapsed version is never advertised, because the page answers 404 for each of them. /privacy follows the same rule: the sitemap lists it only while the privacy notice has a version in force.',
  '/enter/[code]': 'Expanded from entryOpenCatalogue() in src/db/competition.ts: the athlete registration page of every competition open for entries now (owner, 30 November 2026: one page to register). A competition not open answers with its status and is not listed.',
  '/compete/[code]': 'NOT expanded: the team-registration workspace of a club or a state for one competition. It is for signed-in team managers, shows a sign-in prompt to anyone else, and carries noindex; the competition itself is advertised through /competitions and /compete.',
  '/national-karate-league/[code]': 'Expanded from seriesEditions() in src/db/nkl.ts: every NKL edition whose event is public (published or later). An edition still in draft or review answers 404 and is never advertised, and each page states a venue, date or city as fact only once the office has marked it confirmed.',
  '/nkl/[year]': 'NOT expanded: the short address of an edition (/nkl/2027), a permanent redirect to its page /national-karate-league/<code>, which is listed itself.',
  '/nkl/[year]/[section]': 'NOT expanded: short addresses for the parts of an edition (/nkl/2027/register, /nkl/2027/categories), each a redirect to the page that does the job, or a noindex 404 where nothing is published yet (src/lib/nkl-campaign.ts NKL_SECTIONS).',
  '/nkl/[year]/poster.svg': 'NOT expanded: the printable poster of an edition, an image, not a page.',
  '/national-karate-league/[code]/sponsorship': 'Expanded from seriesEditions() in src/db/nkl.ts and the published sponsorship_packages of each edition (src/db/sponsors.ts): the sponsorship page of every public NKL edition that offers at least one package (owner, 3 December 2026). An edition with none answers 404 and is not listed.',
  '/national-karate-league/[code]/sponsorship/[slug]': 'Expanded from the published sponsorship_packages of every public NKL edition: one page per package, with what it includes, its price or "on request", how payment works and the application form. A hidden package answers 404 and is never advertised; a package held by a published sponsor still has its page, saying so.',
  '/karate/[state]': 'Expanded from statesWithClubs() in src/db/state-pages.ts: one page per state with at least one CURRENT affiliated dojo or club, built from the public register, which carries no address, telephone or email. A state with no current club has no page (404) and is never advertised: an empty state page is a thin page to a search engine and a broken promise to a parent.',
  '/knowledge/[slug]': 'Expanded from liveArticleSlugs() in src/db/knowledge.ts: every Knowledge Centre article whose approved copy is live. A draft, an article under review or a withdrawn one answers 404 and is never advertised; an article is live only after a second person reviewed it.',
  '/martial-arts/[slug]': 'Expanded from MARTIAL_ARTS in src/data/martial-arts.ts: a fixed set of original discipline guides with primary-source links. Search and filter query strings are navigation and are noindex; a guide is listed only while its editorial record exists.',
  '/kata/[slug]': 'Expanded from KATA in src/data/kata.ts. These are the twenty-six kata pages — the federation\'s most search-valuable technical content, and the reason a student looking up "Bassai Dai" finds MMAKF at all. They went unadvertised for as long as this route had no policy here: a dynamic route contributes nothing to the sitemap without one, which is the safe default and was the wrong outcome. The set is fixed, editorial and about the sport rather than about any person, which is what makes expanding it safe.',
  '/shotokan/techniques/[slug]': 'Expanded from TECHNIQUES in src/data/shotokan. These are the technique reference pages — substantive editorial content about public martial-arts knowledge, and exactly the kind of page §45 asks to be indexable. The set is small, fixed and editorial, with no register of real people behind it, which is what makes expanding it safe.',
  '/shotokan/kumite/[slug]': 'Expanded from SYSTEMS and CONCEPTS in src/data/shotokan, for the same reason as the technique pages: fixed, editorial, and about the sport rather than about any person.',
  '/clubs/[slug]': 'Expanded from the affiliation register, and ONLY from clubs that are currently affiliated AND carry a slug an administrator set — see publishableClubs() in src/db/clubs.ts. Both halves matter. Expanding lapsed clubs would put the federation\'s recommendation behind a charter that has expired; minting a slug from a name would publish a URL that moves the next time somebody corrects a spelling, breaking a link a parent had bookmarked. The federation\'s instruction is explicit: "DO NOT generate fake location pages. Only index real verified locations."',
  '/courses/programmes/[code]':
    'Expanded from the fee register\'s training and course fees (courseOffers in src/db/public-fees.ts): '
    + 'one page per programme with its fee, how it is taught and what it covers. Programme facts only — '
    + 'no person.',
  '/courses/levels/[slug]':
    'Expanded from LEVELS in src/data/academy-catalogue.ts: the twenty grades of the lifelong journey, '
    + 'White Belt to Judan. Fixed, editorial, about the art rather than any person — the same reasoning '
    + 'as the kata pages.',
  '/courses/schools/[slug]':
    'Expanded from SCHOOLS in src/data/academy-catalogue.ts: the academy\'s ten schools. A fixed, '
    + 'editorial set describing what the federation teaches.',
  '/courses/careers/[slug]':
    'Expanded from PATHWAYS in src/data/academy-catalogue.ts: the careers Karate leads to, each with '
    + 'MMAKF eligibility, external requirements and sourced income. Editorial, about roles, not people.',
  '/courses/[slug]':
    'Expanded from publicCatalogue() in src/db/course-catalogue.ts, which returns PUBLISHED '
    + 'courses only — the same read /courses/[slug] renders from (publicCourse() applies the '
    + 'identical status = \'published\' condition). A draft or withdrawn course therefore leaves '
    + 'the sitemap in the same query that stops its page rendering. A course page is editorial '
    + 'content about an offering, names no learner, and is exactly what a person searching for '
    + 'a karate or self-defence course should find.',
  '/careers/[slug]':
    'Expanded from careerSitemap() in src/db/recruitment.ts, and ONLY through the condition the page itself '
    + 'resolves through (careerVacancy(), both reading distributedWhere()): published, open, MMAKF\'s own, not paused '
    + 'and not on a compliance hold. That '
    + 'reuse is the safety property, on the identical reasoning to /shop/product/[ref]: one '
    + 'predicate decides both, so a draft, withdrawn, filled or closed post cannot be advertised '
    + 'into a page that then tells the reader it is not open. Expanding is the right answer here '
    + 'rather than the cautious one, because a vacancy is editorial content about a POST and not '
    + 'about any person, and somebody searching for coaching work at a national federation is '
    + 'exactly the reader this route exists for. The risk a job board carries is the stale listing, '
    + 'and the status filter is what answers it: a post closes and leaves the sitemap in the same '
    + 'query that stops it rendering. Each is dated by the post\'s own last change, never by the day the sitemap was read.',
  '/my/calendar/[secret].ics':
    'NOT expanded, and it also sits inside /my, which is a PRIVATE prefix — so this entry is belt '
    + 'and braces. The dynamic segment is a BEARER SECRET: expanding it would publish the very '
    + 'credential that reads one member diary. The route sets X-Robots-Tag: noindex on its own '
    + 'response and answers 404 for anything that does not resolve.',
  '/clubs/[slug]/schedule.ics': 'NOT expanded. A subscription feed is not a page, for the same reason /calendar.ics is excluded — the club page is what a reader should find, and it links to the feed.',
  '/pay/[token]': 'NOT expanded, and there is nothing to expand: each URL is one institution\'s invoice, and the token in it IS the authorisation — it is minted from 24 random bytes and handed to that institution alone. Listing these would publish every payment link the federation has issued. The page sets X-Robots-Tag: noindex on its own response for the same reason, so even a link shared by accident does not become a search result. Nothing links to it from the site; the federation sends it to the client that owes the money.',
  '/learn/applications/[ref]': 'NOT expanded, and never should be. Each URL is one institution\'s own submission, reachable only with the private token issued to it. Listing these would publish the reference numbers of every applicant.',
  '/shop/category/[...path]':
    'Expanded from publishableCategoryPaths() in src/db/marketplace-browse.ts — category paths '
    + 'carrying at least one item that satisfies publicListingPredicate(), plus their ancestors, '
    + 'and only nodes that are themselves active. The same predicate the grid, the counts and the '
    + 'product page resolve through, so an unapproved or quarantined item cannot pull a category '
    + 'into the sitemap that its own page would then render empty. The INNER JOIN is the point: an '
    + 'adopted taxonomy has twenty-six nodes on the day it is adopted and almost nothing filed '
    + 'under most of them, and advertising all twenty-six would put a set of thin doorway pages on '
    + 'the domain MMAKF itself publishes from. Those pages still answer 200 and stay linked '
    + 'from their parent — they are simply not advertised. Filtered and paginated variants are excluded by the '
    + 'page itself, which sets X-Robots-Tag: noindex whenever a filter or a page number is applied; '
    + 'the bare category URL is the one listed here. Capped at SITEMAP_CATEGORY_CAP, and the cap '
    + 'reports when it bites.',
  '/shop/product/[ref]':
    'Expanded from publishableListings() in src/db/marketplace.ts, and ONLY through publicListingPredicate() — the same five-condition predicate the shop index and the product page itself resolve through. That reuse is the safety property: a draft, rejected, quarantined or edited-since-approval item, or one whose seller is suspended or whose shop is closed, is absent from the sitemap for exactly the reason it 404s on the page, because one query decides both. Building this list from `select ref from listings` would invite a crawler to index every unapproved item in the marketplace under the federation\'s own domain, and Google would keep them. Capped at SITEMAP_LISTING_CAP and the cap reports when it bites.',
  '/shop/brand/[slug]': 'NOT expanded, and the page says why itself: listings.brandId is a CLAIM the seller made, not a verified authorisation, and the two are routinely different — a reseller may lawfully stock branded goods without being an authorised dealer. Every row on the page still comes through publicListingPredicate(), so nothing unapproved is shown; what would be wrong is the ADVERTISING. A federation-hosted URL at mmakf.in/shop/brand/<trademark>, offered to search engines by the federation itself, reads as the federation vouching for a relationship it has not checked, and a trademark holder is entitled to read it that way. It is also the thin-aggregation shape that /shop/seller/[slug] guards against by requiring at least one live listing, except that here the harm is not a weak page but a claim about somebody else. The pages stay reachable and linked from the listings that carry the brand, which is the same position /athlete/[id] holds: a lookup that works, not a bulk crawl the federation never decided to publish.',
  '/shop/seller/[slug]':
    'Expanded from publishableStorefronts() in src/db/marketplace.ts — sellers with a store slug an administrator set who carry at least one listing satisfying publicListingPredicate(). Approval and shop-open state are not re-stated here: they are two of that predicate\'s own five conditions, so a suspended seller and a closed shop leave the sitemap through the same query that empties their storefront. The inventory condition is an INNER JOIN onto listings rather than a status filter, because a storefront with nothing on it is a thin doorway page — a trading name, a tagline, and nothing a searcher wanted — and a domain full of them is penalised. The slug requirement matches publishableClubs(): a URL minted from a trading name moves the next time somebody corrects a spelling.',
};

// ── path rules ──────────────────────────────────────────────────────────────

/** True when a path is inside a private area. Compares SEGMENTS: a plain
 *  `startsWith('/admin')` would also swallow a future public /administration
 *  page, which would then be missing from search with nobody able to say why. */
export function isPrivatePath(p: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
}

/**
 * The <title> a search result can show in full. Pages build titles as
 * "Subject — Section — MMAKF"; past about 65 characters a result cuts them off,
 * usually through the subject. The live crawl of 11 November 2026 found 36
 * such titles, up to 98 characters. Shortened in order, stopping as soon as
 * the title fits: drop the middle sections, then a trailing parenthesis in
 * the subject, then the middle parts of a "·"-separated tail, and only then
 * cut the subject at a word. The full title still goes to og:title.
 */
export const TITLE_MAX = 65;
/** Split "A — B — C" into its sections, ignoring a dash inside parentheses. */
function titleSections(t: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && t.startsWith(' — ', i)) { parts.push(cur); cur = ''; i += 2; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}
export function seoTitle(title: string, max = TITLE_MAX): string {
  const t = title.trim();
  if (t.length <= max) return t;
  const parts = titleSections(t);
  let head = parts[0];
  let tail = parts.length > 1 ? parts[parts.length - 1] : '';
  const join = () => (tail ? `${head} — ${tail}` : head);
  if (parts.length > 2 && join().length <= max) return join();
  const bare = head.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (bare && bare !== head) { head = bare; if (join().length <= max) return join(); }
  const dots = tail.split(' · ');
  if (dots.length > 2) { tail = `${dots[0]} · ${dots[dots.length - 1]}`; if (join().length <= max) return join(); }
  if (tail && /MMAKF$/.test(tail) && `${head} — MMAKF`.length <= max) { tail = 'MMAKF'; return join(); }
  // Last resort: cut the whole title at a word, inside the limit.
  return `${join().slice(0, max - 1).replace(/[\s—·,:;]+\S*$/, '').trimEnd()}…`;
}

/** True when the route still contains an unfilled segment, `[slug]` or `[...rest]`. */
export function isDynamicRoute(route: string): boolean {
  return route.includes('[');
}

/**
 * A path under src/pages → the URL Astro serves for it, or null when Astro
 * makes no route from it at all (a leading underscore, an unknown extension).
 * `calendar.ics.ts` keeps its `.ics`, because that is genuinely part of the URL.
 */
export function routeFromPageFile(file: string): string | null {
  const rel = file.replace(/\\/g, '/').replace(/^\.?\//, '');
  if (!/\.(astro|md|mdx|ts|js)$/.test(rel)) return null;
  // Astro excludes any path segment beginning with an underscore.
  if (rel.split('/').some((seg) => seg.startsWith('_'))) return null;

  let route = '/' + rel.replace(/\.(astro|md|mdx|ts|js)$/, '');
  route = route.replace(/\/index$/, '');
  return route === '' ? '/' : route;
}

export type RouteKind = 'public' | 'private' | 'excluded' | 'dynamic' | 'unclassified';

/** Why a route is or is not advertised. The reason travels with the verdict so
 *  the endpoint can be debugged without reading this file. */
export function classifyRoute(route: string): { kind: RouteKind; reason: string } {
  // Karate India Network's route group: served on karate.net.in, with its own
  // sitemap (src/pages/kin/sitemap.xml.ts), and never part of MMAKF's.
  if (route === '/kin' || route.startsWith('/kin/')) {
    return { kind: 'excluded', reason: 'Karate India Network, served on karate.net.in with its own sitemap (src/lib/kin.ts).' };
  }
  if (isPrivatePath(route)) {
    return { kind: 'private', reason: 'Inside a private area; advertising the URL advertises the surface.' };
  }
  if (EXCLUSIONS[route]) return { kind: 'excluded', reason: EXCLUSIONS[route] };
  if (isDynamicRoute(route)) {
    return { kind: 'dynamic', reason: DYNAMIC_ROUTE_POLICY[route] ?? 'No expansion policy is recorded for this route, so it contributes no URLs.' };
  }

  const section = '/' + route.split('/')[1];
  if (route.split('/').length > 2 && !PUBLIC_SECTIONS.includes(section as any)) {
    return {
      kind: 'unclassified',
      reason: `Section ${section} is declared neither public nor private. Add it to PUBLIC_SECTIONS or PRIVATE_PREFIXES in src/lib/seo.ts — until then it is not advertised.`,
    };
  }
  return { kind: 'public', reason: 'A public page of the federation site.' };
}

// ── XML ─────────────────────────────────────────────────────────────────────

/** The five characters that end an XML document early if they travel raw. */
export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Paths → a sitemap document.
 *
 * No `lastmod`, no `changefreq`, no `priority`. Nothing in this system records
 * when a page's content last changed, so a lastmod could only be the time the
 * request was served — a measurement nobody took, restated to Google on every
 * fetch. Google ignores changefreq and priority outright. Omitting all three is
 * both more honest and no less effective.
 *
 * The private-path filter is repeated here on purpose. Classification is the
 * gate; this is the last thing standing between a mistake upstream and a
 * published admin URL.
 */
/**
 * `lastmod`, by path, only for pages whose change the system records (a
 * vacancy's updated_at). Nothing else is dated: a "today" regenerated on every
 * request is freshness nobody measured.
 */
export function renderSitemap(paths: string[], origin: string = SITE_ORIGIN, lastmod?: ReadonlyMap<string, string>): string {
  const base = origin.replace(/\/$/, '');
  const seen = new Set<string>();
  for (const p of paths) {
    if (!p || !p.startsWith('/') || isPrivatePath(p) || isDynamicRoute(p)) continue;
    seen.add(p);
  }
  const sorted = [...seen].sort();
  // Search engines accept at most 50,000 URLs in one sitemap. The article
  // reader advertises up to 45,000 of its own; this last guard keeps the full
  // document valid as the rest of the site grows.
  if (sorted.length > 50_000) console.warn(`[sitemap] ${sorted.length} public URLs qualify; this file advertises the first 50,000. Split the sitemap before publishing more.`);
  const locs = sorted
    .slice(0, 50_000)
    .map((p) => {
      const d = lastmod?.get(p);
      return `  <url><loc>${xmlEscape(base + p)}</loc>${d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `<lastmod>${d}</lastmod>` : ''}</url>`;
    })
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    locs +
    '\n</urlset>\n'
  );
}

// ── robots ──────────────────────────────────────────────────────────────────

/**
 * robots.txt.
 *
 * What this deliberately does NOT contain: a `Disallow: /` (which would remove
 * the federation from search entirely — the single most expensive typo
 * available here), and a `Crawl-delay`, which is an operational policy MMAKF
 * has never set and which Google ignores anyway.
 *
 * Disallow is not a security control — it is a request, and it publishes the
 * list of paths worth trying. It is used here only for paths already obvious
 * from the site's own footer, which links to /admin and /unit.
 */
/**
 * AI crawlers welcomed BY NAME, both the ones that read pages to answer a question
 * live (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, PerplexityBot…) and the
 * ones that teach models what MMAKF is (GPTBot, ClaudeBot, Google-Extended,
 * Applebot-Extended, CCBot…). The federation asked to be found in AI answers
 * (GEO), and being named is the clearest signal a crawler can be given.
 *
 * EACH GROUP CARRIES THE FULL DISALLOW LIST. A crawler that finds a group naming
 * it obeys THAT group and ignores `User-agent: *` entirely (RFC 9309 §2.2.1), so a
 * bare "User-agent: GPTBot / Allow: /" would open /admin and /my to it. The
 * groups are generated from one list of rules so they cannot drift.
 */
export const AI_CRAWLERS = [
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User',
  'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
  'PerplexityBot', 'Perplexity-User',
  'Google-Extended', 'Applebot-Extended', 'Bingbot',
  'CCBot', 'Meta-ExternalAgent', 'Amazonbot', 'DuckAssistBot', 'MistralAI-User',
] as const;

export function renderRobots(origin: string = SITE_ORIGIN): string {
  const base = origin.replace(/\/$/, '');
  const rules = [
    'Allow: /',
    ...[...PRIVATE_PREFIXES].map((p) => `Disallow: ${p}/`),
    'Disallow: /unit',
    'Disallow: /checkout',
    'Disallow: /application',
  ];
  const groups = ['*', ...AI_CRAWLERS].map((agent) => [`User-agent: ${agent}`, ...rules, ''].join('\n'));
  return [
    '# Modern Martial Arts Karate-Do Federation of India (MMAKF).',
    '# Search engines and AI answer engines are welcome on every public page.',
    `# A plain-text summary for language models: ${base}/llms.txt`,
    '',
    ...groups,
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

// ── structured data ─────────────────────────────────────────────────────────

export interface Graph {
  '@context'?: string;
  '@type': string;
  [k: string]: unknown;
}

const isHttpUrl = (u: unknown): u is string => {
  if (typeof u !== 'string' || !u.trim()) return false;
  try {
    const { protocol } = new URL(u);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

/** A path or an absolute URL → an absolute URL. Deliberately NOT written with
 *  `isHttpUrl`: that is a type guard, so the else-branch narrows to `never` and
 *  the compiler stops checking the interesting half of this function. */
const abs = (u: string, origin = SITE_ORIGIN): string =>
  /^https?:\/\//i.test(u) ? u : origin.replace(/\/$/, '') + (u.startsWith('/') ? u : '/' + u);

/**
 * The organisation, as a SportsOrganization.
 *
 * Every field is something the federation itself publishes: the name, the
 * founding year, the Patratu address, the office contact, and the channels
 * already recorded in the store. There is deliberately no `aggregateRating`
 * (there are no reviews — inventing one is a fabricated measurement AND a
 * documented Google penalty), no membership or staff count (the federation has
 * published no total), and no `award` at this level: honours on this platform
 * belong to PEOPLE and are recorded with the source they came from, on their
 * own profile. Attaching them to the organisation would strip the source.
 *
 * NOTE: src/layouts/Base.astro already emits this graph on every page. This
 * builder exists so there is one tested definition of it; see `notes` for the
 * exact edit that would make Base.astro call it instead of holding a copy.
 */
export function organizationGraph(opts: { sameAs?: string[] } = {}): Graph {
  const sameAs = (opts.sameAs ?? []).filter(isHttpUrl);
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsOrganization',
    name: 'Modern Martial Arts Karate-Do Federation of India',
    alternateName: [
      'MMAKF',
      'Modern Martial Arts Karate-Do Federation, Bharat',
    ],
    url: SITE_ORIGIN,
    // One definition of the crest path, from src/lib/brand.ts — the day the
    // transparent artwork lands, this follows without anyone remembering to.
    logo: CREST_ABSOLUTE,
    foundingDate: '1983',
    sport: 'Shotokan Karate',
    ...(sameAs.length ? { sameAs } : {}),
    address: {
      '@type': 'PostalAddress',
      streetAddress: 'MMAKF Headquarters, Patratu',
      addressLocality: 'Ramgarh District',
      addressRegion: 'Jharkhand',
      addressCountry: 'IN',
    },
    contactPoint: {
      '@type': 'ContactPoint',
      // NO TELEPHONE. The number that was here is Sensei's personal mobile, and
      // the federation asked twice for it to be removed. Structured data is MORE
      // exposed than a page, not less — a search engine republishes it into a
      // knowledge panel, which is far harder to withdraw than a web page.
      email: 'admin@mmakf.in',
      contactType: 'customer service',
    },
  };
}

export interface Crumb {
  name: string;
  url: string;
}

/**
 * A BreadcrumbList, or null.
 *
 * Null is the common case and it is the point. A breadcrumb describes a
 * HIERARCHY; a top-level page has none, and emitting `MMAKF > About` so the
 * page has one more block of markup than it did before is exactly the
 * "SEO spam" the federation asked not to become. Two or more levels, or
 * nothing.
 */
export function breadcrumbGraph(trail: Crumb[], origin: string = SITE_ORIGIN): Graph | null {
  const items = (trail ?? []).filter((c) => c && c.name && c.url);
  if (items.length < 2) return null;
  const full: Crumb[] = [{ name: 'MMAKF', url: '/' }, ...items];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: full.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: abs(c.url, origin),
    })),
  };
}

/**
 * A SportsEvent, or null.
 *
 * Null whenever the fixture lacks a parseable date, a name or a place. The seed
 * carries a District Championship at Ramgarh whose exact date is explicitly NOT
 * on the federation's record; a builder that filled that in with a plausible
 * day would send somebody to a venue on the wrong date, which is the worst
 * thing this site can do to anybody. No `offers` either — a fee this system has
 * not been told is not zero, it is unknown.
 */
export function eventGraph(e: any, origin: string = SITE_ORIGIN): Graph | null {
  if (!e) return null;
  const name = String(e.t ?? e.name ?? '').trim();
  const place = String(e.loc ?? '').trim();
  const d = eventDate(e);
  if (!name || !place || !d) return null;
  const startDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name,
    startDate,
    location: { '@type': 'Place', name: place },
    performer: competitorsGroup(name),
    organizer: {
      '@type': 'SportsOrganization',
      name: 'Modern Martial Arts Karate-Do Federation of India',
      url: origin.replace(/\/$/, ''),
    },
  };
}

/**
 * Who performs at a championship, for an Event's `performer`: the athletes who
 * compete in it, as one group. No athlete is named: entries include minors, and
 * the draw is not public before the event. (Search Console, 26 December 2026:
 * "Missing field 'performer'".)
 */
export function competitorsGroup(eventName: string): Graph {
  return { '@type': 'PerformingGroup', name: `Karate athletes competing in ${String(eventName ?? '').trim()}` };
}

/**
 * When an entry fee can be paid at the price an Offer shows, for its
 * `validFrom` and `validThrough`: from the later of the moment registration
 * opened and the first day of the price period in force (a period starts at
 * midnight IST, src/db/registration-pricing.ts), to the end of that period if
 * the price rises after it, or else to the close of registration, whichever
 * comes first. A time that is not on the record is left out, never guessed.
 * (Search Console, 26 December 2026: "Missing field 'validFrom' (in 'offers')".)
 */
export function offerWindow(input: {
  opensAt?: Date | string | null;
  periodStartsOn?: string | null;
  periodEndsOn?: string | null;
  rises?: boolean;
  closesAt?: Date | string | null;
}): { validFrom?: string; validThrough?: string } {
  const instant = (x: Date | string | null | undefined): Date | null => {
    if (x == null || x === '') return null;
    const d = x instanceof Date ? x : new Date(x);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const istDay = (x: string | null | undefined, time: string): Date | null =>
    x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? instant(`${x}T${time}+05:30`) : null;
  const starts = [instant(input.opensAt), istDay(input.periodStartsOn, '00:00:00.000')].filter((d): d is Date => d !== null);
  const ends = [input.rises ? istDay(input.periodEndsOn, '23:59:59.999') : null, instant(input.closesAt)].filter((d): d is Date => d !== null);
  const from = starts.length ? new Date(Math.max(...starts.map((d) => d.getTime()))) : null;
  const through = ends.length ? new Date(Math.min(...ends.map((d) => d.getTime()))) : null;
  return {
    ...(from ? { validFrom: from.toISOString() } : {}),
    ...(through && (!from || through.getTime() > from.getTime()) ? { validThrough: through.toISOString() } : {}),
  };
}

/**
 * A SportsActivityLocation for one affiliated unit, or null.
 *
 * THIS IS THE CAPABILITY THE FEDERATION ASKED FOR, AND TODAY IT PRODUCES
 * NOTHING. The unit register is empty, so no location markup is emitted and no
 * "karate classes in <city>" page exists to emit it on. That is the correct
 * output: a location page is legitimate only where a real dojo exists, and a
 * national footprint assembled from cities MMAKF does not operate in would be
 * the doorway-page pattern the federation explicitly refused.
 *
 * A unit that is not CURRENTLY affiliated returns null. /dojos lists lapsed
 * clubs on purpose, with their standing stated in words, because a parent needs
 * to see them — but telling a search engine that a lapsed club is an MMAKF
 * location states the opposite of what the page says.
 */
export function activityLocationGraph(
  unit: Pick<DirectoryEntry, 'name' | 'city' | 'state' | 'affiliated'>,
  origin: string = SITE_ORIGIN
): Graph | null {
  if (!unit || !unit.name || !unit.affiliated) return null;
  // Only the fields the register actually holds. It carries no street address
  // and no telephone number for a unit, so neither is invented here — and the
  // district is deliberately dropped rather than squeezed into addressRegion,
  // which means the state. A district printed as a state is a wrong address.
  const address: Record<string, unknown> = { '@type': 'PostalAddress', addressCountry: 'IN' };
  if (unit.city) address.addressLocality = unit.city;
  if (unit.state) address.addressRegion = unit.state;
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsActivityLocation',
    name: unit.name,
    sport: 'Shotokan Karate',
    address,
    parentOrganization: {
      '@type': 'SportsOrganization',
      name: 'Modern Martial Arts Karate-Do Federation of India',
      url: origin.replace(/\/$/, ''),
    },
  };
}

export interface FaqEntry {
  q: string;
  a: string;
}

/**
 * Answer prose → plain text.
 *
 * The FAQ answers are EDITABLE — /admin serves them from the store through a
 * textarea, so what arrives here is whatever an administrator last typed, and a
 * pasted `<a href>` or `<br>` would be republished as the answer's own TEXT: a
 * searcher reads the tags, and a link inside an answer is not a link in a rich
 * result anyway.
 *
 * The angle brackets left behind once the tags are gone are dropped as well,
 * because this graph is serialised into a `<script>` element: a stray
 * `</script>` inside an answer would end that element early and spill the rest
 * of the JSON onto the page. `&lt;` and `&gt;` are deliberately NOT decoded,
 * for the same reason — decoding them puts the brackets straight back.
 */
const plainText = (s: unknown): string =>
  String(s ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * An FAQPage, or null.
 *
 * Null whenever nothing survives — an empty list, or entries carrying only one
 * half of a pair. An FAQPage with an empty `mainEntity` tells a search engine
 * the page answers questions and then names none of them, which is markup
 * emitted because a page ought to have some: the thing this module refuses
 * everywhere else. /faq reads the same to a visitor with or without it.
 *
 * A half-filled pair is DROPPED rather than completed. A Question with no
 * acceptedAnswer is invalid markup, and an answer with no question would be an
 * answer the federation never gave to a question nobody asked.
 */
export function faqGraph(faqs: FaqEntry[]): Graph | null {
  const pairs = (faqs ?? [])
    .map((f) => ({ q: plainText(f?.q), a: plainText(f?.a) }))
    .filter((f) => f.q && f.a);
  if (!pairs.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: pairs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}

// ── page descriptions ───────────────────────────────────────────────────────

/**
 * A meta description built from the record the page is about, cut at a word.
 *
 * Both Shotokan detail routes built this from a TEMPLATE. The technique page
 * pasted the same tail onto forty-odd descriptions — mechanics, principles,
 * common errors, drills, application — and a crawler shown that many strings
 * that differ only in a name treats them as boilerplate and writes its own
 * snippet instead. The one sentence that tells those pages apart, the record's
 * own `summary`, was loaded in the same file and left unused.
 *
 * Two ways the obvious fix goes wrong, both closed here:
 *
 *  · `summary.slice(0, 150)` cuts mid-word and can leave the description
 *    ending on a comma. That is not an internal detail — it is the text a
 *    searcher reads. So the cut lands on a word boundary and dangling
 *    punctuation goes with it.
 *
 *  · A record with no summary must not put the word "undefined" in front of
 *    every reader. An absent summary means the name-and-gloss head IS the
 *    whole description, not a broken one.
 */
export function metaDescription(
  name: string,
  kanji: string | null | undefined,
  english: string,
  summary: string | null | undefined,
  limit = 155
): string {
  const head = `${name}${kanji ? ` ${kanji}` : ''}${english ? `, ${english}.` : '.'}`;
  const body = (summary ?? '').trim();
  const full = body ? `${head} ${body}` : head;
  if (full.length <= limit) return full;

  // One past the limit, so a boundary sitting exactly on it still counts.
  const over = full.slice(0, limit + 1);
  const space = over.lastIndexOf(' ');
  const cut = (space > 0 ? over.slice(0, space) : over.slice(0, limit))
    .replace(/[ ,;:–—-]+$/, '');
  // A cut that happens to land on a full stop already reads as finished.
  return /[.!?…]$/.test(cut) ? cut : cut + '…';
}

// ── Titles that answer the search (Search Console, 21 November 2026) ──────
//
// Sixteen months of Search Console: nearly all of MMAKF's search impressions
// come from the technical library. People type a technique's name the way it
// is said ("mawashi geri", "empi uchi", "sanbon kumite"), mostly on phones,
// from India and abroad, and the pages already sit on the first results page
// for many of those names, with almost no clicks. A title that read
// "Mawashi-geri (Roundhouse kick) — Shotokan technique — MMAKF" named the
// thing and promised nothing. These name it the way it is searched, say what it
// is in English, and say what the page does for the reader, within the length a
// results page shows.

/** Romaji particles kept in lower case inside a name: "Go no Sen". */
const ROMAJI_PARTICLES = new Set(['no']);
/** English words kept in lower case inside a title, unless they open it. */
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with']);

/** Capital first letter, after any opening quote or bracket: "figure → "Figure. */
const cap = (w: string) => w.replace(/^([^\p{L}]*)(\p{L})/u, (_m, lead: string, ch: string) => lead + ch.toUpperCase());

/** "Mawashi-geri" → "Mawashi Geri", "Go-no-sen" → "Go no Sen": a name as people type it. */
export function searchName(name: string): string {
  return name
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((w, i) => (i > 0 && ROMAJI_PARTICLES.has(w.toLowerCase()) ? w.toLowerCase() : cap(w)))
    .join(' ');
}

/** "Jab, leading-hand punch" → "Jab, Leading-Hand Punch". */
export function titleCase(text: string): string {
  return text
    .split(' ')
    .map((word, i) =>
      word
        .split('-')
        .map((part, j) => ((i > 0 || j > 0) && SMALL_WORDS.has(part.toLowerCase()) ? part.toLowerCase() : cap(part)))
        .join('-'))
    .join(' ');
}

/** The first candidate that fits a results page, or the last one shortened. */
export function firstFitting(candidates: string[], max = TITLE_MAX): string {
  return candidates.find((c) => c.length <= max) ?? seoTitle(candidates[candidates.length - 1], max);
}

/** Cut at a word inside `limit`, with no dangling punctuation. */
export function clipText(text: string, limit = 155): string {
  const full = text.replace(/\s+/g, ' ').trim();
  if (full.length <= limit) return full;
  const over = full.slice(0, limit + 1);
  const space = over.lastIndexOf(' ');
  const cut = (space > 0 ? over.slice(0, space) : over.slice(0, limit)).replace(/[ ,;:–—-]+$/, '');
  return /[.!?…]$/.test(cut) ? cut : cut + '…';
}

/** A technique page: "Mawashi Geri (Roundhouse Kick): How to Do It & Common Errors". */
export function techniqueTitle(t: { name: string; english: string; family?: string | null }): string {
  const n = searchName(t.name);
  const e = titleCase(t.english);
  // The first of several English names, when all of them will not fit.
  const e1 = titleCase(t.english.split(/,\s*/)[0]);
  const how = t.family === 'dachi' ? 'How to Stand' : 'How to Do It';
  return firstFitting([
    `${n} (${e}): ${how} & Common Errors`,
    `${n} (${e1}): ${how} & Common Errors`,
    `${n} (${e}): ${how}`,
    `${n} (${e1}): ${how}`,
    `${n} (${e})`,
    `${n} (${e1})`,
  ]);
}

/** A technique page's description: the promise first, then what tells this technique apart. */
export function techniqueDescription(t: { name: string; english: string; family?: string | null; summary?: string | null; errors: number }): string {
  const how = t.family === 'dachi' ? 'How to stand in' : 'How to do';
  const fixes = t.errors > 0 ? `, with ${t.errors} common error${t.errors === 1 ? '' : 's'} and how to fix ${t.errors === 1 ? 'it' : 'them'}` : '';
  return clipText(`${how} ${searchName(t.name)} (${t.english.toLowerCase()}) in Shotokan karate${fixes}. ${t.summary ?? ''}`);
}

/** A kumite exercise or principle: "Sanbon Kumite (Three-Step Sparring) in Shotokan Karate, Explained". */
export function kumiteTitle(r: { name: string; english: string }): string {
  const n = searchName(r.name);
  const e = titleCase(r.english);
  const e1 = titleCase(r.english.split(/,\s*/)[0]);
  return firstFitting([
    `${n} (${e}) in Shotokan Karate, Explained`,
    `${n} (${e1}) in Shotokan Karate, Explained`,
    `${n} (${e}): Explained`,
    `${n} (${e1}): Explained`,
    `${n} (${e})`,
    `${n} in Shotokan Kumite`,
  ]);
}

export function kumiteDescription(r: { name: string; english: string; summary?: string | null }, kind: 'system' | 'concept'): string {
  const lead = kind === 'system'
    ? `What ${searchName(r.name)} (${r.english.toLowerCase()}) is and how it is practised in Shotokan karate.`
    : `${searchName(r.name)} (${r.english.toLowerCase()}) in Shotokan kumite, explained.`;
  return clipText(`${lead} ${r.summary ?? ''}`);
}

/** A kata page: "Heian Godan Kata: Meaning, 23 Movements and What It Develops". */
export function kataTitle(k: { name: string; movements: number | null }): string {
  return firstFitting([
    `${k.name} Kata: Meaning${k.movements ? `, ${k.movements} Movements` : ''} and What It Develops`,
    `${k.name} Kata: Meaning${k.movements ? ` and ${k.movements} Movements` : ' and What It Develops'}`,
    `${k.name} Kata: Meaning`,
  ]);
}

export function kataDescription(k: { name: string; kanji: string | null; meaning: string; movements: number | null; kiai: readonly number[] | null }): string {
  const kiai = k.kiai && k.kiai.length
    ? ` with kiai on movement${k.kiai.length === 1 ? '' : 's'} ${k.kiai.length === 1 ? k.kiai[0] : `${k.kiai.slice(0, -1).join(', ')} and ${k.kiai[k.kiai.length - 1]}`}`
    : '';
  const form = k.movements ? `A ${k.movements}-movement Shotokan kata${kiai}` : `A Shotokan kata${kiai}`;
  return clipText(`${k.name}${k.kanji ? ` (${k.kanji})` : ''} means “${k.meaning}”. ${form}: what it develops, and the Japanese terms it uses, explained.`);
}

/**
 * A Product, or null.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY A SHOP NEEDS THIS AND WHY IT IS DANGEROUS
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Product markup is what puts a PRICE and an AVAILABILITY beside a result in
 * Google. It is also the one graph on this site where being wrong has an
 * immediate victim: a searcher who was shown "₹1,799 · In stock" and arrives to
 * find neither. Every field below is therefore read from the same rows the page
 * itself renders, and every one that is not on record is OMITTED rather than
 * guessed.
 *
 * WHAT IS DELIBERATELY NOT EMITTED:
 *
 *   · NO `aggregateRating` WITHOUT PUBLISHED REVIEWS. Google will show stars
 *     for it, and stars derived from nothing are a fabrication with a star
 *     rating on it. A count of zero omits the block entirely — it does not
 *     emit `ratingValue: 0`, which reads as one star.
 *
 *   · NO `sku` OR `gtin`. A listing carries a seller's own SKU on its VARIANTS
 *     and this graph describes the item; publishing one variant's SKU as the
 *     product's identifier would be wrong the moment a second variant exists.
 *
 *   · NO `priceValidUntil`. Nothing in the catalogue records one, and the
 *     plausible guess — a year out — is a commitment MMAKF never made.
 *
 *   · NO SELLER ADDRESS. The offer names the seller's trading name because a
 *     marketplace buyer is buying from them and is entitled to know; their
 *     address is not published on the product page and does not become public
 *     by travelling through a graph.
 *
 * AVAILABILITY IS THE REAL THING. `InStock` only when a live variant actually
 * carries stock — the same condition the page's own buy control resolves
 * through — and `OutOfStock` otherwise. There is no `PreOrder` because nothing
 * in this catalogue records one, and no `LimitedAvailability` because the "3
 * left" note on the page is a DISPLAY threshold rather than a stock state.
 */
export interface ProductGraphInput {
  name: string;
  description?: string | null;
  /** The canonical path of the item's own page, e.g. `/shop/product/MMAKF-LST-…`. */
  url: string;
  images?: (string | null | undefined)[];
  /** The LOWEST live variant price, in integer minor units. */
  priceMinor: number;
  currency?: string | null;
  inStock: boolean;
  brandName?: string | null;
  sellerName?: string | null;
  categoryName?: string | null;
  /** Published reviews only. Zero omits the rating block entirely. */
  reviewCount?: number;
  /** The mean over EVERY published review, in basis points (4.25 → 42500). */
  ratingAverageBps?: number | null;
}

export function productGraph(input: ProductGraphInput, origin: string = SITE_ORIGIN): Graph | null {
  const name = String(input?.name ?? '').trim();
  if (!name) return null;
  if (!Number.isInteger(input.priceMinor) || input.priceMinor < 0) return null;

  const currency = String(input.currency ?? 'INR').trim() || 'INR';
  const images = (input.images ?? [])
    .map((u) => String(u ?? '').trim())
    .filter(Boolean)
    .map((u) => abs(u, origin));

  const graph: Graph = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name,
    url: abs(input.url, origin),
    offers: {
      '@type': 'Offer',
      url: abs(input.url, origin),
      priceCurrency: currency,
      // MINOR UNITS TO A DECIMAL STRING, by string surgery rather than by
      // dividing. `179900 / 100` is 1799 and `10 / 100` is 0.1, which schema.org
      // consumers read as ten paise short of nothing; and a float division is
      // the one arithmetic on money this codebase refuses everywhere else.
      price: `${Math.floor(input.priceMinor / 100)}.${String(input.priceMinor % 100).padStart(2, '0')}`,
      availability: input.inStock
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
    },
  };

  const description = String(input.description ?? '').trim();
  if (description) graph.description = description;
  if (images.length) graph.image = images;

  const brand = String(input.brandName ?? '').trim();
  if (brand) graph.brand = { '@type': 'Brand', name: brand };

  const category = String(input.categoryName ?? '').trim();
  if (category) graph.category = category;

  const sellerName = String(input.sellerName ?? '').trim();
  if (sellerName) {
    (graph.offers as Record<string, unknown>).seller = {
      '@type': 'Organization',
      name: sellerName,
    };
  }

  // Only where reviews exist AND an average was computed over all of them.
  const count = Number(input.reviewCount ?? 0);
  if (count > 0 && input.ratingAverageBps != null) {
    graph.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: (input.ratingAverageBps / 10000).toFixed(2),
      reviewCount: count,
      bestRating: '5',
      worstRating: '1',
    };
  }

  return graph;
}

// ── the site, its prices and its courses ────────────────────────────────────

/** The organisation's node id. Base.astro gives its SportsOrganization this
 *  `@id`, so every offer, course and website graph points at ONE entity
 *  instead of describing a second organisation with the same name. */
export const ORG_ID = `${SITE_ORIGIN}/#organization`;

/** Integer paise → the decimal string schema.org expects. String surgery, not division. */
export function schemaPrice(paise: number): string {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

/**
 * The WebSite, with the search box a search engine may offer for it. Emitted on
 * the home page only: it describes the whole site, not any one page.
 */
export function websiteGraph(origin: string = SITE_ORIGIN): Graph {
  const base = origin.replace(/\/$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${base}/#website`,
    name: 'MMAKF — Modern Martial Arts Karate-Do Federation of India',
    alternateName: 'MMAKF',
    url: `${base}/`,
    inLanguage: 'en-IN',
    publisher: { '@id': `${base}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${base}/search?q={search_term_string}` },
      'query-input': 'required name=search_term_string',
    },
  };
}

export interface FeeOfferInput {
  name: string;
  pricePaise: number;
  /** Where the fee is paid: the fee list anchor, or the course page. */
  url: string;
  category?: string | null;
  perMonth?: boolean;
}

/**
 * The fees a visitor can pay today, as an OfferCatalog.
 *
 * PAYABLE FEES ONLY. A proposed fee is a figure the federation has not agreed;
 * marking it up as an Offer would tell every search engine it can be bought at
 * that price. Null when nothing is payable, rather than an empty catalogue.
 */
export function feeCatalogGraph(offers: FeeOfferInput[], origin: string = SITE_ORIGIN): Graph | null {
  const base = origin.replace(/\/$/, '');
  const items = (offers ?? []).filter((o) => o && String(o.name ?? '').trim() && Number.isInteger(o.pricePaise) && o.pricePaise > 0);
  if (!items.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'OfferCatalog',
    name: 'MMAKF fees',
    url: `${base}/fees`,
    numberOfItems: items.length,
    itemListElement: items.map((o) => {
      const price = schemaPrice(o.pricePaise);
      return {
        '@type': 'Offer',
        name: o.name.trim(),
        url: abs(o.url, base),
        price,
        priceCurrency: 'INR',
        availability: 'https://schema.org/InStock',
        ...(o.category ? { category: o.category } : {}),
        ...(o.perMonth
          ? { priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'INR', unitCode: 'MON', unitText: 'per month' } }
          : {}),
        seller: { '@id': `${base}/#organization` },
        itemOffered: { '@type': 'Service', name: o.name.trim(), provider: { '@id': `${base}/#organization` } },
      };
    }),
  };
}

export interface CourseGraphInput {
  name: string;
  description?: string | null;
  /** The course page's own path. */
  url: string;
  level?: string | null;
  hours?: number | null;
  certificate?: boolean;
  /** One entry per way of attending, with the fee IN FORCE (null when none is, which omits the offer). */
  ways: Array<{ attend: 'online' | 'in_person'; free: boolean; pricePaise: number | null }>;
  venue?: string | null;
  startsOn?: string | null;
}

/**
 * A Course, with an offer per way of attending and a CourseInstance per mode.
 * An offer is stated only where a fee is in force (or the course is free); a fee
 * still to be confirmed states no price at all.
 */
export function courseGraph(input: CourseGraphInput, origin: string = SITE_ORIGIN): Graph | null {
  const base = origin.replace(/\/$/, '');
  const name = plainText(input?.name);
  if (!name) return null;
  const url = abs(input.url, base);
  const description = plainText(input.description) || `${name}, a course of the Modern Martial Arts Karate-Do Federation of India.`;
  const workload = Number.isInteger(input.hours) && (input.hours as number) > 0 ? `PT${input.hours}H` : null;

  const offers = (input.ways ?? []).flatMap((w) => {
    if (w.free) return [{ '@type': 'Offer', category: 'Free', url }];
    if (!Number.isInteger(w.pricePaise) || (w.pricePaise as number) <= 0) return [];
    return [{
      '@type': 'Offer', category: 'Paid', url,
      ...(input.ways.length > 1 ? { name: w.attend === 'in_person' ? 'In person' : 'Online' } : {}),
      price: schemaPrice(w.pricePaise as number), priceCurrency: 'INR',
      availability: 'https://schema.org/InStock',
    }];
  });

  const instances = [...new Set((input.ways ?? []).map((w) => w.attend))].map((attend) => ({
    '@type': 'CourseInstance',
    courseMode: attend === 'in_person' ? 'Onsite' : 'Online',
    ...(workload ? { courseWorkload: workload } : {}),
    ...(attend === 'in_person' && plainText(input.venue) ? { location: { '@type': 'Place', name: plainText(input.venue) } } : {}),
    ...(input.startsOn && /^\d{4}-\d{2}-\d{2}$/.test(input.startsOn) ? { startDate: input.startsOn } : {}),
  }));

  return {
    '@context': 'https://schema.org',
    '@type': 'Course',
    name,
    description,
    url,
    inLanguage: 'en-IN',
    provider: { '@type': 'SportsOrganization', '@id': `${base}/#organization`, name: 'Modern Martial Arts Karate-Do Federation of India', url: base },
    ...(plainText(input.level) ? { educationalLevel: plainText(input.level) } : {}),
    ...(input.certificate ? { educationalCredentialAwarded: 'MMAKF certificate of completion' } : {}),
    ...(offers.length ? { offers } : {}),
    ...(instances.length ? { hasCourseInstance: instances } : {}),
  };
}

/** A list page's items, each pointing at its own page. Null for an empty list. */
export function itemListGraph(items: Array<{ name: string; url: string }>, origin: string = SITE_ORIGIN): Graph | null {
  const base = origin.replace(/\/$/, '');
  const rows = (items ?? []).filter((i) => i && plainText(i.name) && i.url);
  if (!rows.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: rows.map((i, n) => ({ '@type': 'ListItem', position: n + 1, name: plainText(i.name), url: abs(i.url, base) })),
  };
}
