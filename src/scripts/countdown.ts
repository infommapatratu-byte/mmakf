// Live countdowns for registration deadlines and price changes.
//
// <time data-countdown="2026-12-15T18:29:59.999Z" data-countdown-done="Closed">…</time>
// The server renders the starting text, so the page reads correctly without
// script; this keeps it current. Updated every 30 seconds — a minute's
// precision is all a deadline needs — and never announced to screen readers,
// which would otherwise be read the changing text over and over.

export function countdownText(ms: number): string {
  if (ms <= 0) return '';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (d >= 2) return `${part(d, 'day')} ${part(h, 'hour')}`;
  if (d === 1) return `1 day ${part(h, 'hour')}`;
  if (h >= 1) return `${part(h, 'hour')} ${part(min, 'minute')}`;
  return part(Math.max(1, min), 'minute');
}

export function startCountdowns(root: ParentNode = document): void {
  const els = Array.from(root.querySelectorAll<HTMLElement>('[data-countdown]'));
  if (!els.length) return;
  const tick = () => {
    const now = Date.now();
    for (const el of els) {
      const at = Date.parse(el.dataset.countdown ?? '');
      if (!Number.isFinite(at)) continue;
      const left = at - now;
      el.textContent = left > 0 ? countdownText(left) : (el.dataset.countdownDone ?? 'now');
    }
  };
  tick();
  setInterval(tick, 30_000);
}
