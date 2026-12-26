// KIN Global Security: where it lives and whose it is, read from configuration
// so that moving it to its own domain later is a change of settings, not code
// (owner's directive, 24 December 2026, Sections 06 and 37).
//
// Today it is www.karate.net.in/security. Every link the security area writes
// goes through gsecPath() or gsecHref(), never a hand-written domain.

export interface GsecConfig {
  /** Scheme and host, no path, no trailing slash. */
  origin: string;
  /** '' for the root of its own domain, else '/security' style: one or more lowercase segments. */
  basePath: string;
  brand: string;
  /** The operating legal entity, once the owner records it; null means "to be confirmed". */
  legalEntity: string | null;
  /** Its own sending address, once configured; null means the security area sends no email. */
  emailFrom: string | null;
}

const DEFAULTS = { origin: 'https://www.karate.net.in', basePath: '/security', brand: 'KIN Global Security' };

function cleanOrigin(v: string | undefined): string {
  const raw = (v ?? '').trim();
  if (!raw) return DEFAULTS.origin;
  let u: URL;
  try { u = new URL(raw); } catch { return DEFAULTS.origin; }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return DEFAULTS.origin;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) return DEFAULTS.origin;
  return u.origin;
}

function cleanBase(v: string | undefined): string {
  if (v === undefined) return DEFAULTS.basePath;
  const raw = v.trim();
  if (raw === '' || raw === '/') return '';
  return /^(\/[a-z0-9-]+)+$/.test(raw) ? raw : DEFAULTS.basePath;
}

const text = (v: string | undefined, max: number) => {
  const t = (v ?? '').trim();
  return t && t.length <= max && !/[\u0000-\u001f<>]/.test(t) ? t : null;
};

export function gsecConfig(env: Record<string, string | undefined> = process.env): GsecConfig {
  const email = text(env.GSEC_EMAIL_FROM, 200);
  return {
    origin: cleanOrigin(env.GSEC_ORIGIN),
    basePath: cleanBase(env.GSEC_BASE_PATH),
    brand: text(env.GSEC_BRAND, 80) ?? DEFAULTS.brand,
    legalEntity: text(env.GSEC_LEGAL_ENTITY, 200),
    emailFrom: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$|<[^\s@]+@[^\s@]+\.[^\s@]+>$/.test(email) ? email : null,
  };
}

/**
 * Whether KIN Global Security is kept apart from Karate India Network's own
 * office. Not yet (owner, 26 December 2026: one sign-in for now, separate
 * whenever we want): until GSEC_SEPARATE is set to yes, a security director
 * also answers KIN's enquiries on its desk (src/pages/kin/admin/index.astro).
 * Setting it ends that, and nothing else changes.
 */
export const gsecSeparate = (env: Record<string, string | undefined> = process.env): boolean => /^(1|yes|true)$/i.test((env.GSEC_SEPARATE ?? '').trim());

export class GsecPathError extends Error {}

/** The address of a security page as the visitor sees it: '/security/admin' today, '/admin' on its own domain. */
export function gsecPath(path = '/', cfg: GsecConfig = gsecConfig()): string {
  // Only a plain absolute path: no scheme, no second slash (which would leave the site), no climbing.
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || /(^|\/)\.\.?(\/|$|\?|#)/.test(path)) {
    throw new GsecPathError(`Not a security path: ${path}`);
  }
  if (path === '/') return cfg.basePath || '/';
  return `${cfg.basePath}${path}`;
}

/** The absolute address, for canonical links, sitemaps and email. */
export function gsecHref(path = '/', cfg: GsecConfig = gsecConfig()): string {
  return `${cfg.origin}${gsecPath(path, cfg)}`;
}
