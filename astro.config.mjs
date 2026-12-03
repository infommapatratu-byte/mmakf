import { defineConfig, passthroughImageService } from 'astro/config';
import vercel from '@astrojs/vercel';
import { buildLock } from './scripts/build-lock-core.mjs';

// MMAKF — Astro config. Server-rendered for /api routes and admin auth.
export default defineConfig({
  output: 'server',
  adapter: vercel({
    webAnalytics: { enabled: true },
    // A ceiling, not a target: nothing here legitimately runs a minute, and a
    // request that hangs on the database should cost 60 s, not Vercel's 300.
    maxDuration: 60,
  }),

  // ONE BUILD AT A TIME AGAINST THIS CHECKOUT.
  //
  // Several `astro build` processes were running here at once — parallel
  // agents, a second terminal, a watch task; five were measured simultaneously.
  // They share dist/ and .vercel/output/, and the loser fails in whichever way
  // the collision landed, never naming the cause:
  //
  //   Cannot find module 'dist/server/chunks/astro/server_BNNY-17X.mjs'
  //   EEXIST: file already exists, mkdir '.vercel/output/server'
  //   EBUSY: resource busy or locked, open 'dist/server/pages/api/export/…'
  //
  // Each reads as a broken build. Cleaning and rebuilding reproduces it,
  // because the other build is still running — so the obvious response
  // confirms the wrong diagnosis. Hours go into a source bug that is not there.
  //
  // IT IS AN INTEGRATION AND NOT AN npm HOOK because `npx astro build` does not
  // run npm lifecycle scripts, and that was the exact invocation colliding
  // here. A lock in `prebuild` is bypassed by the thing it needs to stop.
  // scripts/clean-vercel-output.mjs handles the adapter's own missing
  // `recursive: true`; this handles the second builder.
  integrations: [buildLock()],
  // Overridable so a BUILD can be given its own cache directory.
  //
  // ─────────────────────────────────────────────────────────────────────────
  // WHAT THIS DOES NOT DO, WHICH IS WHAT IT USED TO CLAIM
  // ─────────────────────────────────────────────────────────────────────────
  //
  // This option used to carry a comment saying it gave each of the test suites
  // that boot `astro dev` its own content store, "rather than serialising the
  // suites around it". THAT WAS NEVER TRUE, and three suites passed a distinct
  // ASTRO_CACHE_DIR for months on the strength of it.
  //
  // Astro resolves the store's location differently in dev and in build:
  //
  //   node_modules/astro/dist/content/content-layer.js
  //     new URL(DATA_STORE_FILE, isDev ? settings.dotAstroDir : config.cacheDir)
  //
  //   node_modules/astro/dist/core/config/settings.js
  //     const dotAstroDir = new URL(".astro/", config.root);
  //
  // In DEV the store goes to <root>/.astro/ and `cacheDir` is not consulted at
  // all. So every dev server shared one data-store.json, wrote it by renaming a
  // .tmp over it, and raced — the loser dying with EPERM on Windows. Because a
  // failed beforeAll makes vitest SKIP a file's tests rather than fail them,
  // that surfaced as "3357 passed | 144 skipped": a green-looking run that had
  // verified nothing.
  //
  // The suites are now serialised by an explicit lock — tests/helpers/astro-dev.ts
  // — which is what the comment above wrongly claimed was unnecessary.
  cacheDir: process.env.ASTRO_CACHE_DIR || undefined,
  site: 'https://www.mmakf.in',

  // WHICH HOSTS ASTRO MAY BELIEVE.
  //
  // With no `allowedDomains`, Astro's Node adapter trusts neither the Host nor
  // the X-Forwarded-Host header and builds every request URL as
  // `https://localhost/...`. Two things followed, both observed on the live site:
  //
  //   1. Astro's own CSRF check (`security.checkOrigin`, on by default) compares
  //      the browser's Origin (https://www.mmakf.in) with that URL
  //      (https://localhost) and refuses every plain form POST: "Cross-site POST
  //      form submissions are forbidden". A visitor with JavaScript off, or an
  //      older browser, could not submit the registration or enquiry forms.
  //      This was misattributed in docs/RUNBOOK.md to a Vercel edge setting.
  //   2. Anything built from Astro.url.origin was wrong: members were shown
  //      https://localhost/my/calendar/<secret>.ics.
  //
  // Listing the hosts this site really answers on makes Astro take the public
  // host from the request. The apex needs its own entry because `**.` requires at
  // least one subdomain label. `**.vercel.app` covers the project's own alias and
  // deployment URLs; src/middleware.ts still enforces its own initiator allow-list
  // on every mutating request, so this does not widen who may POST.
  security: {
    allowedDomains: [
      { protocol: 'https', hostname: 'mmakf.in' },
      { protocol: 'https', hostname: '**.mmakf.in' },
      { protocol: 'https', hostname: '**.vercel.app' },
      // Karate India Network (src/lib/kin.ts): its forms post to karate.net.in.
      { protocol: 'https', hostname: 'karate.net.in' },
      { protocol: 'https', hostname: '**.karate.net.in' },
    ],
  },

  compressHTML: true,
  // NO IMAGE TRANSCODING ON THE SERVER (QA, 28 November 2026). No page uses
  // astro:assets — every picture is a plain <img> with its own small copies —
  // but an SSR build still answers /_image and transcodes with sharp, AVIF
  // included, which is where Astro's critical advisory sits (fixed only in
  // Astro 7.2.8). The passthrough service serves an image unchanged, so that
  // code never runs.
  image: { service: passthroughImageService() },
  // NOT prefetchAll. Every page is rendered on the server and reads the
  // database, and 'viewport' prefetched every link that scrolled into view —
  // about 60 on the homepage and the admin screens — so one visitor cost some
  // sixty function runs and sixty rounds of queries. That was the slowness and
  // the Vercel/Supabase bill. A link opts in with data-astro-prefetch.
  prefetch: { prefetchAll: false, defaultStrategy: 'hover' },

  // THE BUILD'S NAME. scripts/deploy.ps1 passes the commit it deployed as
  // MMAKF_COMMIT; a local build gets a timestamp. Base.astro registers the
  // service worker as /sw.js?v=<this>, so each deployment installs a fresh
  // worker whose caches replace the previous build's.
  vite: {
    define: {
      __MMAKF_BUILD__: JSON.stringify(process.env.MMAKF_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || `local-${Date.now().toString(36)}`),
    },
  },
});
