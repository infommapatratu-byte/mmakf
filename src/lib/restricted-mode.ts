// Emergency restricted-operation mode (security phase 2).
//
// For an incident in progress: a super administrator switches it on in
// /admin/security (with a fresh two-step code), and every request that would
// CHANGE something is refused — forms, sign-ups, checkouts, admin writes —
// while every page still reads normally, so the public site stays up. What
// stays open: signing in and out, two-step set-up, the security centre (to
// switch it off again), and the payment provider's signed webhooks and the
// scheduled jobs, which the middleware lets through before this check, so a
// payment already made is still recorded.
//
// The state is the latest restricted_mode_on / _off event in security_events,
// so switching it is itself on the record. It is read only for mutating
// requests and cached for twenty seconds per server instance; if the
// database cannot be read, the last known state stands (off when none).
const TTL_MS = 20_000;
let cache: { on: boolean; at: number } | null = null;

/** Paths that stay open while restricted: getting in, getting out, and the switch itself. */
export const RESTRICTED_EXEMPT = ['/api/auth/login', '/api/auth/logout', '/api/auth/mfa', '/admin/security'];

export function isRestrictedExempt(path: string): boolean {
  return RESTRICTED_EXEMPT.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`));
}

export async function restrictedModeOn(now = Date.now()): Promise<boolean> {
  if (cache && now - cache.at < TTL_MS) return cache.on;
  try {
    const { isConfigured, db } = await import('@/db');
    if (!isConfigured()) return false;
    const { latestRestrictedState } = await import('@/db/security-events');
    const on = await latestRestrictedState(db());
    cache = { on, at: now };
    return on;
  } catch (err) {
    console.error('[restricted-mode] could not read the switch', err);
    return cache?.on ?? false;
  }
}

/** Forget the cached state (after switching it here), so this instance acts at once. */
export function forgetRestrictedState(): void { cache = null; }

export function restrictedResponse(path: string): Response {
  const message = 'MMAKF is in restricted mode for a short while to protect accounts and records. Reading pages works; changes are paused. Please try again later.';
  if (path.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: message, code: 'restricted_mode' }), {
      status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '600' },
    });
  }
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Temporarily restricted</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px;line-height:1.6"><h1>Temporarily restricted</h1><p>${message}</p><p><a href="/">Back to the site</a></p></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '600' } });
}
