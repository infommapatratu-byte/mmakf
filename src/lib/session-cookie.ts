// Does this request carry a session cookie at all?
//
// A string test, no signature check and no database: it answers only "is there
// anything worth resolving?", so the anonymous public — nearly all the traffic —
// never pays for identify(). Whether the cookie is GENUINE is still decided by
// identify() in src/lib/session.ts, as everywhere else.

export function hasSessionCookie(cookieHeader: string | null | undefined): boolean {
  return !!cookieHeader && /(?:^|;\s*)mmakf_(?:user|admin|unit)=[^;\s]/.test(cookieHeader);
}
