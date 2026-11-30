// Request middleware — cross-site request forgery defence (§53).
//
// Before this, `SameSite=Lax` was the only CSRF control on the whole site. Lax
// is site-scoped, not origin-scoped: any subdomain of mmakf.in — including one
// an attacker gets control of — could drive authenticated writes to the admin
// API using the office's own session cookie. And `/api/data/[key]` parsed
// `request.json()` without checking Content-Type, so a cross-site form posted
// with `enctype="text/plain"` was accepted as JSON.
//
// Two checks on every state-changing request:
//
//   1. ORIGIN. `Sec-Fetch-Site: same-origin` is trusted where the browser sends
//      it (it cannot be set by script). Otherwise the `Origin` header must match
//      the host we were reached on. A request with neither is refused rather
//      than waved through, because "no Origin" is exactly what a forged
//      cross-site form produces.
//
//   2. CONTENT TYPE. JSON endpoints must be sent `application/json`, which a
//      simple cross-site form cannot produce without triggering a CORS
//      preflight that we never answer.
//
// Webhooks are exempt from the Origin check and authenticated by signature
// instead: they are server-to-server and legitimately carry no Origin. They are
// listed explicitly, so exemption is never accidental.

import { defineMiddleware } from 'astro:middleware';
import { isSameOrigin, isJsonContentType } from '@/lib/origin';
import { surfaceForHost, rewriteTarget, type Surface } from '@/lib/surface';
import { ALIAS_HOSTS } from '@/lib/domains';
import { hasSessionCookie } from '@/lib/session-cookie';

declare global {
  namespace App {
    interface Locals {
      surface: Surface;
    }
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Paths authenticated by cryptographic signature, not by origin.
 *
 * Listed as EXACT paths, and each one has to be added deliberately. The match
 * below is `===` or a `/`-delimited prefix, so a provider-specific route that
 * sits beside an existing entry rather than under it — as
 * /api/payments/razorpay/webhook does — is NOT covered by that entry and would
 * otherwise be refused for having no Origin, which is exactly what a
 * server-to-server delivery looks like.
 */
const SIGNATURE_AUTHENTICATED = [
  '/api/payments/webhook',
  '/api/payments/razorpay/webhook',
  // Meta's WhatsApp Cloud API: X-Hub-Signature-256 under WHATSAPP_APP_SECRET,
  // checked over the raw body in src/pages/api/whatsapp/webhook.ts.
  '/api/whatsapp/webhook',
];

function deny(reason: string): Response {
  // Deliberately terse: an attacker learns nothing, and the reason is logged
  // server-side for the operator.
  console.warn(`[csrf] refused: ${reason}`);
  return new Response(JSON.stringify({ error: 'Request refused' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}


export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url } = context;

  // ── A deployment address is never where anyone should be ─────────────────
  //
  // Every Vercel deployment also answers on its own *.vercel.app address. The
  // site refuses sign-ins and form posts from those hosts (the Origin
  // allow-list names the federation's own domains only), and an old
  // deployment's address keeps serving that old code for ever. An office user
  // opened one from the Vercel dashboard and could not sign in at all, with
  // nothing on the page saying why. So a page request on a *.vercel.app host is
  // sent to the same path on www.mmakf.in. API and cron calls are left alone,
  // so health checks and scheduled jobs on a deployment URL still answer.
  //
  // The federation's other domain names do the same (owner, 30 November 2026:
  // "we are adding karate.net.in, the SEO and all should come in this as
  // well"). karate.net.in served every page, but its sign-ins and forms were
  // refused by the same Origin allow-list, and each page told search engines
  // its address was www.mmakf.in. One permanent redirect per path sends the
  // visitor, and the domain's search standing, to the one canonical address.
  const forwardedHost = (request.headers.get('x-forwarded-host') || url.hostname || '').split(',')[0].trim().toLowerCase();
  if (
    (forwardedHost.endsWith('.vercel.app') || ALIAS_HOSTS.has(forwardedHost)) &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    !url.pathname.startsWith('/api/') &&
    !url.pathname.startsWith('/_')
  ) {
    return new Response(null, {
      status: 308,
      headers: { Location: `https://www.mmakf.in${url.pathname}${url.search}`, 'Cache-Control': 'no-store' },
    });
  }

  // ── Which of the three surfaces was asked for ────────────────────────────
  //
  // Decided from the Host header and put on locals, so a page never has to
  // parse the host itself. See src/lib/surface.ts for why the three hosts share
  // one application rather than being three deployments.
  // THE HOST THE VISITOR TYPED, NOT THE ONE THE FUNCTION WAS INVOKED ON.
  //
  // A LIVE BUG. learn.mmakf.in and admin.mmakf.in resolved, returned 200, and
  // served the PUBLIC HOMEPAGE — because behind Vercel's proxy `url.host` is
  // the internal invocation host, so surfaceForHost() saw something that was on
  // no list and fell back to 'public' for every request on every subdomain. The
  // surface router had never actually run in production.
  //
  // `x-forwarded-host` is set by the edge and is the public name.
  //
  // IT IS USED FOR ROUTING ONLY, NEVER FOR THE CSRF COMPARISON BELOW. The
  // header is forgeable by anything speaking directly to the origin, and
  // deciding "is this request same-origin?" from a value the caller supplies
  // would answer the question with the attacker's own input. Choosing which
  // navigation to render from it is harmless: the worst a forged value achieves
  // is the wrong menu, and every page re-checks its own authority regardless.
  const publicHost = request.headers.get('x-forwarded-host') || url.host;
  const surface = surfaceForHost(publicHost);
  context.locals.surface = surface;

  const target = rewriteTarget(surface, url.pathname);

  // THE REWRITE HAPPENS LAST, AND ONLY THROUGH HERE.
  //
  // It is tempting to rewrite at the top of this function and return. Do not:
  // whether Astro re-runs middleware for a rewritten route is a framework
  // detail, and if it does not, an early return would carry every POST to
  // learn.mmakf.in and admin.mmakf.in straight past the CSRF checks below.
  // That is a silent hole that only opens on two of the three hosts, which is
  // the hardest kind to notice.
  //
  // Deferring it means the checks run first, unconditionally, on every host.
  // Re-entry is harmless either way because rewriteTarget() is idempotent — an
  // already-prefixed path returns null.
  //
  // A PAGE RENDERED FOR A SIGNED-IN PERSON IS NEVER SHARED. The masthead now
  // carries the account's name and areas (src/layouts/Base.astro), so a CDN
  // that cached such a page would hand one member's menu to the next visitor.
  // No HTML page sets public caching today; this makes sure none can for a
  // signed-in request, whatever a page sets in future.
  const signedIn = hasSessionCookie(request.headers.get('cookie'));
  const proceed = async () => {
    const res = await (target ? context.rewrite(target + url.search) : next());
    if (signedIn && (res.headers.get('content-type') || '').includes('text/html')) {
      try { res.headers.set('Cache-Control', 'private, no-store'); } catch { /* immutable (a redirect) */ }
    }
    return res;
  };

  if (!MUTATING.has(request.method)) return proceed();

  const path = url.pathname;

  if (SIGNATURE_AUTHENTICATED.some((p) => path === p || path.startsWith(`${p}/`))) {
    return proceed();
  }

  // `url.host` is the INTERNAL invocation host behind Vercel's proxy — the same
  // fact recorded above, which is why `publicHost` exists for routing.
  //
  // It is passed here deliberately and it is no longer load-bearing. The check
  // decides from `Origin` / `Sec-Fetch-Site`, which the browser sets and script
  // cannot forge, and tests the INITIATOR against the federation's own host
  // allowlist. The host below is an exact-match shortcut only.
  //
  // That distinction is the fix for a live bug: the previous version required
  // the RECEIVING host to be on the allowlist too, so behind the proxy the
  // `same-site` branch could never be satisfied and every POST that crossed the
  // apex-to-www redirect — every form submitted from mmakf.in rather than
  // www.mmakf.in — was refused with "Cross-site POST form submissions are
  // forbidden". It went unnoticed because the unit tests pass a public hostname
  // that this caller never supplies.
  //
  // `x-forwarded-host` is still NOT used here. It is forgeable by anything
  // speaking directly to the origin, and the allowlist already does the work
  // that a receiving-host check was pretending to.
  if (!isSameOrigin(request.headers, url.host)) {
    return deny(`cross-origin ${request.method} ${path}`);
  }

  if (path.startsWith('/api/')) {
    const contentType = request.headers.get('content-type') || '';
    // A POST with NO BODY carries nothing to parse, so the text/plain-as-JSON
    // forgery this check exists for cannot happen through it; the Origin check
    // above still applies. Without this, every "Sign out" — a bare
    // fetch('/api/auth/logout', { method: 'POST' }) — was refused with 403 and
    // left the session cookie in place (production logs, 2026-11-06).
    const bodiless = !contentType
      && (request.headers.get('content-length') ?? '0') === '0'
      && !request.headers.get('transfer-encoding');
    if (!bodiless && !isJsonContentType(contentType)) {
      return deny(`non-JSON content type "${contentType}" on ${path}`);
    }
  }

  return proceed();
});
