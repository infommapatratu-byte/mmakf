// Keyboard users reach every region that scrolls (WCAG 2.1.1; axe rule
// "scrollable-region-focusable"). A wide table on a phone scrolls sideways
// inside its wrapper; without focus, someone using a keyboard can never see
// its right-hand columns. Any element that actually scrolls and has nothing
// focusable inside it is made focusable, and named for screen readers after
// its caption or the heading just before it. Run on load and when the window
// changes size, since whether a table scrolls depends on the screen.

const CANDIDATES = 'div, section, figure, pre, ul, ol, nav, aside';

function nameFor(el: HTMLElement): string {
  const caption = el.querySelector('caption, figcaption')?.textContent?.trim();
  if (caption) return caption.slice(0, 80);
  let prev = el.previousElementSibling;
  for (let i = 0; prev && i < 3; i++, prev = prev.previousElementSibling) {
    if (/^H[1-6]$/.test(prev.tagName)) return (prev.textContent || '').trim().slice(0, 80);
  }
  const heading = el.closest('section')?.querySelector('h1, h2, h3')?.textContent?.trim();
  return heading ? `${heading.slice(0, 70)} (scrolls)` : 'Scrolling content';
}

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), iframe, summary';

export function markScrollRegions(root: ParentNode = document): number {
  let marked = 0;
  root.querySelectorAll<HTMLElement>(CANDIDATES).forEach((el) => {
    if (el.dataset.scrollRegion === 'own') return;
    const wide = el.scrollWidth > el.clientWidth + 1;
    const tall = el.scrollHeight > el.clientHeight + 1;
    if (!wide && !tall) {
      if (el.dataset.scrollRegion === 'auto') { el.removeAttribute('tabindex'); delete el.dataset.scrollRegion; }
      return;
    }
    const cs = getComputedStyle(el);
    const scrolls = (wide && /auto|scroll/.test(cs.overflowX)) || (tall && /auto|scroll/.test(cs.overflowY));
    if (!scrolls || el.hasAttribute('tabindex') || el.querySelector(FOCUSABLE)) return;
    el.setAttribute('tabindex', '0');
    el.dataset.scrollRegion = 'auto';
    // A list that scrolls stays a list: role="region" on a <ul>/<ol> would take
    // its items out of it (axe "listitem"). It is focusable and named all the same.
    if (!el.getAttribute('role') && !/^(UL|OL)$/.test(el.tagName)) el.setAttribute('role', 'region');
    if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) el.setAttribute('aria-label', nameFor(el));
    marked++;
  });
  return marked;
}

let pending = 0;
const later = () => { window.clearTimeout(pending); pending = window.setTimeout(() => markScrollRegions(), 250); };
if (document.readyState === 'complete') markScrollRegions();
else window.addEventListener('load', () => markScrollRegions(), { once: true });
window.addEventListener('resize', later);
