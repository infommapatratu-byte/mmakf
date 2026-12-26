// Karate India Network (KIN): the second institution served from this
// deployment, on karate.net.in (owner, 3 December 2026: "Build and deploy the
// complete Karate India Network website at https://karate.net.in within the
// existing MMAKF source-code repository, database, hosting infrastructure and
// Vercel project ... Do not redirect karate.net.in to mmakf.in ... Do not
// display MMAKF branding when visiting karate.net.in").
//
// HOW IT IS SERVED. One deployment, two institutions, chosen by host:
//   · karate.net.in and www.karate.net.in: every page path is rewritten to the
//     route group src/pages/kin/** (src/middleware.ts), so karate.net.in/course
//     renders src/pages/kin/course/index.astro, with its own layout, header,
//     footer, design system, metadata, sitemap, robots.txt and llms.txt;
//   · mmakf.in and www.mmakf.in: unchanged; a request for /kin/** there is sent
//     to the same page on karate.net.in, so the internal path never shows and
//     no KIN page is served under MMAKF's name.
// Shared plumbing (/api/*, /_astro/*, static files) is served alike on both.
//
// Pure: no database, no request. The middleware, the KIN layout and the tests
// read it.

/** The canonical KIN origin. Vercel sends the apex karate.net.in to www. */
export const KIN_ORIGIN = 'https://www.karate.net.in';

/** The KIN route group inside src/pages. */
export const KIN_PREFIX = '/kin';

/** Whole hosts, never a rule about a label (see src/lib/surface.ts for why). */
export const KIN_HOSTS = new Set([
  'karate.net.in',
  'www.karate.net.in',
  // Development and the local preview.
  'kin.localhost',
  'kin.127.0.0.1.nip.io',
]);

/** True when the visitor asked for Karate India Network. */
export function isKinHost(host: string | null | undefined): boolean {
  const h = String(host ?? '').toLowerCase().trim().split(',')[0].trim().split(':')[0].replace(/\.$/, '');
  return KIN_HOSTS.has(h);
}

// The dynamic files each institution answers for itself; /security-sitemap.xml is
// KIN Global Security's own (src/pages/kin/security-sitemap.xml.ts).
const KIN_FILES = new Set(['/robots.txt', '/sitemap.xml', '/llms.txt', '/security-sitemap.xml']);
const NEVER_REWRITE = ['/api/', '/_astro/', '/_image', '/_actions/', '/_vercel/', '/_server-islands/'];

/**
 * The internal route for a KIN request, or null to leave it as it is.
 * Idempotent: a path already inside the route group is left alone.
 */
export function kinRewrite(pathname: string): string | null {
  if (pathname === KIN_PREFIX || pathname.startsWith(`${KIN_PREFIX}/`)) return null;
  if (KIN_FILES.has(pathname)) return `${KIN_PREFIX}${pathname}`;
  if (NEVER_REWRITE.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p))) return null;
  // Anything else with a file extension is a static file, the same on both hosts.
  if (/\.[a-z0-9]+$/i.test(pathname)) return null;
  return `${KIN_PREFIX}${pathname === '/' ? '' : pathname}`;
}

/** "/kin/course/individual" → "/course/individual": the address a visitor sees. */
export function kinPublicPath(internalPath: string): string {
  if (internalPath === KIN_PREFIX) return '/';
  if (internalPath.startsWith(`${KIN_PREFIX}/`)) return internalPath.slice(KIN_PREFIX.length) || '/';
  return internalPath;
}

/** Where a request for /kin/** on an MMAKF host is sent. */
export function kinRedirectFromMmakf(pathname: string, search = ''): string {
  return `${KIN_ORIGIN}${kinPublicPath(pathname)}${search}`;
}

/** The institution, as it presents itself. Only what the owner supplied. */
export const KIN = {
  name: 'Karate India Network',
  short: 'Karate India',
  website: 'https://karate.net.in',
  email: 'connect@karate.net.in',
  headline: 'Karate India. Move forward.',
  principle: 'Develop the practitioner. Strengthen the academy. Connect the community. Build the institution.',
  positioning: 'Karate India Network is an institution dedicated to the development, organisation and advancement of Karate in India through education, professional development, institutional programmes, affiliation, corporate engagement, competition, research and community development.',
  logo: '/media/kin/k-logo.png',
  icon192: '/media/kin/k-icon-192.png',
  icon512: '/media/kin/k-icon-512.png',
  icon32: '/media/kin/k-icon-32.png',
  shareImage: `${KIN_ORIGIN}/media/kin/kin-share.png`,
} as const;
