// The browser half of the shop's anonymous statistics (src/db/shop-analytics.ts).
//
// Sends nothing that identifies anybody: the event, the product, the search
// words, and where this page was reached from. Nothing is stored on the device
// for it. It sends NOTHING at all when the visitor has turned statistics off on
// /shop (the "private" switch, which also stops "recently viewed" and search
// history), or when the browser sends Global Privacy Control or Do Not Track.

const PRIVATE_KEY = 'mmakf.shop.private.v1';

export function shopPrivate(): boolean {
  try {
    if ((navigator as any).globalPrivacyControl === true) return true;
    if (navigator.doNotTrack === '1' || (window as any).doNotTrack === '1') return true;
    return localStorage.getItem(PRIVATE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setShopPrivate(on: boolean) {
  try {
    if (on) {
      localStorage.setItem(PRIVATE_KEY, '1');
      // Turning it on also forgets what this browser remembered.
      for (const k of ['mmakf.shop.recent.v1', 'mmakf.shop.searches.v1', 'mmakf.shop.interest.v1']) localStorage.removeItem(k);
    } else {
      localStorage.removeItem(PRIVATE_KEY);
    }
  } catch { /* storage unavailable */ }
}

let queue: Array<Record<string, unknown>> = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  if (!queue.length) return;
  const body = JSON.stringify({
    events: queue.splice(0, 20),
    ref: document.referrer || '',
    utm: new URLSearchParams(location.search).get('utm_source') || undefined,
  });
  try {
    const blob = new Blob([body], { type: 'application/json' });
    if (!navigator.sendBeacon?.('/api/shop/event', blob)) {
      void fetch('/api/shop/event', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
    }
  } catch { /* never the visitor's problem */ }
}

/** Record one anonymous event; batched and sent shortly after, or when the page is hidden. */
export function track(event: string, data: { productId?: number; query?: string; value?: string } = {}) {
  if (shopPrivate()) return;
  const landing = !document.referrer || !document.referrer.startsWith(location.origin) ? location.pathname : undefined;
  queue.push({ event, ...data, ...(landing ? { landing } : {}) });
  if (!timer) timer = setTimeout(flush, 1500);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}
