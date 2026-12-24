// The browser half of the campaign's anonymous counts (src/db/campaigns.ts).
//
// Sends the action (a view of the hero, a click on Register, a share), the
// campaign tags of the address the visitor is on, where the page was reached
// from, and whether the screen is a phone's, a tablet's or a desk's. Nothing
// is stored on the device; no cookie; nothing that identifies anybody. Sends
// nothing when the browser asks not to be tracked (Global Privacy Control or
// Do Not Track), or when it is driven by a program (a test run, a crawler):
// the counts are of people.

const ENDPOINT = '/api/campaign/event';

function blocked(): boolean {
  try {
    return (navigator as any).webdriver === true || (navigator as any).globalPrivacyControl === true || navigator.doNotTrack === '1' || (window as any).doNotTrack === '1';
  } catch {
    return false;
  }
}

const device = () => (window.innerWidth < 700 ? 'mobile' : window.innerWidth < 1100 ? 'tablet' : 'desktop');

export function nklSend(action: string) {
  if (!action || blocked()) return;
  const q = new URLSearchParams(location.search);
  const body = JSON.stringify({
    action,
    utm: q.get('utm_source') || undefined,
    ref: q.get('ref') || undefined,
    referrer: document.referrer || '',
    device: device(),
  });
  try {
    if (!navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }))) {
      void fetch(ENDPOINT, { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {});
    }
  } catch { /* a count that fails is never the visitor's problem */ }
}

if (typeof window !== 'undefined' && !(window as any).__nklTrack) {
  (window as any).__nklTrack = true;
  document.addEventListener('click', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-nkl-track]') as HTMLElement | null;
    if (el?.dataset.nklTrack) nklSend(el.dataset.nklTrack);
  }, { capture: true });
  const seen = new WeakSet<Element>();
  const watch = () => {
    // A page counted once when it opens (the registration pages: starts).
    document.querySelectorAll<HTMLElement>('[data-nkl-page]').forEach((el) => nklSend(el.dataset.nklPage!));
    const els = document.querySelectorAll<HTMLElement>('[data-nkl-view]');
    if (!els.length) return;
    if (!('IntersectionObserver' in window)) { els.forEach((el) => nklSend(el.dataset.nklView!)); return; }
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting && !seen.has(en.target)) {
          seen.add(en.target);
          io.unobserve(en.target);
          nklSend((en.target as HTMLElement).dataset.nklView!);
        }
      }
    }, { threshold: 0.5 });
    els.forEach((el) => io.observe(el));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
}
