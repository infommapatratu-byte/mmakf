// Karate India Network's employees use their own name@karate.net.in address
// (owner, 24 December 2026: "all name@karate.net.in for employee of kin").
// KIN's staff roles (the desk at karate.net.in/admin) and its security
// directory (karate.net.in/security/admin) are given only to accounts whose
// email is on that domain, which KIN controls: when someone leaves, closing
// their mailbox also stops any password link reaching them.
//
// KIN_STAFF_EMAIL_DOMAIN names another domain, or several separated by commas,
// should that ever change. A value that is not a domain is ignored, so a typo
// never switches the rule off.
//
// No imports and no path aliases: owner-run scripts load this file with Node's
// type stripping (scripts/gsec-bootstrap.ts, scripts/create-user.ts).

export const KIN_STAFF_EMAIL_DOMAIN = 'karate.net.in';

/** The roles that make someone Karate India Network staff in the shared access model (src/lib/rbac.ts). */
export const KIN_STAFF_ROLES: readonly string[] = ['KIN_ADMIN', 'KIN_STAFF'];
export const isKinStaffRole = (role: unknown) => KIN_STAFF_ROLES.includes(String(role ?? ''));

type Env = Record<string, string | undefined>;
const envOf = (): Env => (typeof process !== 'undefined' && process.env ? process.env : {});

/** The domains staff addresses may be on, lower case; karate.net.in unless KIN_STAFF_EMAIL_DOMAIN names others. */
export function kinStaffDomains(env: Env = envOf()): string[] {
  const named = String(env.KIN_STAFF_EMAIL_DOMAIN ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter((d) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d));
  return named.length ? [...new Set(named)] : [KIN_STAFF_EMAIL_DOMAIN];
}

/** Whether this is an address on KIN's own domain: exactly name@karate.net.in, in any case; no subdomain, no look-alike. */
export function isKinStaffEmail(email: unknown, env: Env = envOf()): boolean {
  const e = String(email ?? '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1 || at !== e.indexOf('@')) return false;
  if (!/^[a-z0-9._%+-]+$/.test(e.slice(0, at))) return false;
  return kinStaffDomains(env).includes(e.slice(at + 1));
}

/**
 * Whether an account is Karate India Network's rather than MMAKF's, for the
 * words and the mailbox of its sign-in details: it holds a KIN role, or it
 * holds no role and its email is on KIN's domain (a KIN employee's account).
 */
export function isKinAccount(role: unknown, email: unknown, env: Env = envOf()): boolean {
  return isKinStaffRole(role) || (!role && isKinStaffEmail(email, env));
}

/** How the rule reads to a person: "name@karate.net.in" (or each domain named, joined by "or"). */
export function kinStaffAddress(env: Env = envOf()): string {
  return kinStaffDomains(env).map((d) => `name@${d}`).join(' or ');
}
