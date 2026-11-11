# Search, GEO and all-styles karate: status

The search brief of 11 November 2026 (SEO, GEO/AEO, local, international and
all-styles karate) is being built in phases. This file records what is done,
with its evidence, and exactly what remains. Nothing here is deployed until
the owner runs the migrations and deploys.

## Phase 1: done (commit after 248ef9d)

| Item | Where | Evidence |
|---|---|---|
| All-styles directory `/styles`, 20 style profiles, overview of the traditions | `src/data/karate-styles.ts`, `src/pages/styles/` | `tests/karate-styles.test.ts` |
| Human approval before any profile is public; reviewer name and qualification shown; any text change withdraws it | `src/db/styles.ts`, `drizzle/0078`, `/admin/styles` | approval-flow test; local browser run |
| Profiles say what they are: general education, sources listed, drafted with AI assistance, MMAKF teaches Shotokan only | `src/pages/styles/[slug].astro` | test: MMAKF named only in the `mmakf` field |
| Structured data: Article + WebPage (`reviewedBy`, `lastReviewed`) + BreadcrumbList; ItemList on `/styles` | style pages | parsed in the local browser run |
| Reachable: menu, footer, admin menu, sitemap (approved only), llms.txt, links from `/shotokan` and `/knowledge` | `surface.ts`, `Base.astro`, `sitemap.xml.ts`, `llms.txt.ts` | wiring test |
| Titles cut to 65 characters, keeping the subject (36 live titles were longer, up to 98) | `seoTitle()` in `src/lib/seo.ts` | applied to all 240 live titles: 0 over 65, 0 duplicates |
| Excluded routes, error responses and previews carry noindex (every page said "index" before) | `Base.astro` | local browser run |
| `/scoreboard` out of the sitemap and the index | `EXCLUSIONS` | `tests/seo.test.ts` |
| Google and Bing verification tags from `GOOGLE_SITE_VERIFICATION` / `BING_SITE_VERIFICATION` | `Base.astro` | local browser run |
| "WKF international pathway" removed from the site-wide description | `Base.astro` | test |

Already in place before this brief: canonical URLs, generated sitemap with a
route policy, robots.txt, llms.txt, IndexNow on deploy, BreadcrumbList and
Organization markup, per-state club pages (`/karate/[state]`, built only from
the affiliation register), Knowledge Centre with authors, references and
review, Vercel Web Analytics (`astro.config.mjs`).

## Waiting on people

- **Approve the style profiles** at `/admin/styles` (publishing role). Until
  then `/styles` lists the names only, marked "Profile in review". Short
  profiles (marked so) need a teacher of that style to extend them.
- **Search Console and Bing Webmaster Tools**: create the properties, put the
  verification codes in the Vercel project as `GOOGLE_SITE_VERIFICATION` and
  `BING_SITE_VERIFICATION`, redeploy, verify, submit `/sitemap.xml`.
- **Organisation identity**: registered legal name, registration number and
  address (audit ISS-09), official social profiles for `sameAs`.

## Phase 2: next

1. Keyword-to-page map in code with a test that each head term has exactly
   one primary page (prevents cannibalisation). Search volumes need Search
   Console or a keyword tool; none are invented.
2. Location classification on `/karate/[state]`: active centre, affiliated
   club, institutional partner, event location, service area, planned. Only
   from the affiliation register; nothing prospective shown as active.
3. VideoObject markup and transcripts for the federation's own videos.
4. Image audit: alt text, sizes and modern formats across public pages.
5. Content clusters: link each cornerstone page (kata, kumite, kihon,
   grading, children, women's self-defence, corporate, institutions) to its
   courses, articles and enquiry route.

## Phase 3 and after

- Multilingual pages (Hindi first) only with reviewed translations, with
  hreflang and per-language canonicals.
- International pages only where MMAKF has real activity.
- An SEO admin view (URL inventory, titles, redirects, broken links) built on
  the existing route classifier rather than a separate system.
- Core Web Vitals from field data once Search Console is connected.
