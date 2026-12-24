// The floating dock (brief of 11 November 2026): the gold dot that replaced
// the fixed bottom bar. Its geometry and motion are pure functions; its
// markup carries the semantics a screen reader and a keyboard need.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  readDockPref, writeDockPref, DEFAULT_PREF, dockBounds, positionFor, prefFor, rubberBand, elasticClamp, isDrag,
  springStep, springSettled, SPRINGS, morphRadii, stretchFromVelocity, expandDirection, nearestFreeY, PANEL_RADII,
  type Viewport,
} from '../src/lib/dock-physics';

const phone: Viewport = { width: 390, height: 844, insets: { top: 47, right: 0, bottom: 34, left: 0 } };
const S = 58;

describe('the remembered position', () => {
  it('reads only a valid, current preference; anything else is the default', () => {
    expect(readDockPref(null)).toEqual(DEFAULT_PREF);
    expect(readDockPref('not json')).toEqual(DEFAULT_PREF);
    expect(readDockPref('{"v":2,"side":"left","y":0.5}')).toEqual(DEFAULT_PREF);
    expect(readDockPref('{"v":1,"side":"top","y":0.5}')).toEqual(DEFAULT_PREF);
    expect(readDockPref('{"v":1,"side":"left","y":"0.5"}')).toEqual(DEFAULT_PREF);
    expect(readDockPref('{"v":1,"side":"left","y":7}')).toEqual({ v: 1, side: 'left', y: 1 });
    expect(readDockPref('{"v":1,"side":"left","y":-3}')).toEqual({ v: 1, side: 'left', y: 0 });
    expect(readDockPref(writeDockPref({ v: 1, side: 'left', y: 0.4567 }))).toEqual({ v: 1, side: 'left', y: 0.457 });
  });
});

describe('where the dot rests', () => {
  it('stays inside the safe area, clear of the header, on either edge', () => {
    const b = dockBounds(phone, S);
    expect(b.minX).toBeGreaterThanOrEqual(0);
    expect(b.maxX + S).toBeLessThanOrEqual(phone.width);
    expect(b.minY).toBeGreaterThanOrEqual(phone.insets.top + 60);
    expect(b.maxY + S).toBeLessThanOrEqual(phone.height - phone.insets.bottom);
    expect(positionFor({ v: 1, side: 'right', y: 1 }, phone, S)).toEqual({ x: b.maxX, y: b.maxY });
    expect(positionFor({ v: 1, side: 'left', y: 0 }, phone, S)).toEqual({ x: b.minX, y: b.minY });
  });

  it('snaps to the nearer side and keeps its height through a resize', () => {
    const p = prefFor(80, 400, phone, S);
    expect(p.side).toBe('left');
    expect(prefFor(300, 400, phone, S).side).toBe('right');
    const landscape: Viewport = { width: 844, height: 390, insets: { top: 0, right: 47, bottom: 21, left: 47 } };
    const there = positionFor(p, landscape, S);
    const lb = dockBounds(landscape, S);
    expect(there.x).toBe(lb.minX);
    expect(there.y).toBeGreaterThanOrEqual(lb.minY);
    expect(there.y).toBeLessThanOrEqual(lb.maxY);
  });

  it('a tiny viewport still yields a valid position', () => {
    const tiny: Viewport = { width: 60, height: 100, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
    const b = dockBounds(tiny, S);
    expect(b.maxX).toBeGreaterThanOrEqual(b.minX);
    expect(b.maxY).toBeGreaterThanOrEqual(b.minY);
  });
});

describe('dragging', () => {
  it('a tap is never a drag', () => {
    expect(isDrag(3, 4)).toBe(false);
    expect(isDrag(5, 5)).toBe(true);
  });

  it('gives less and less past an edge, and never more than the limit', () => {
    expect(rubberBand(0, 100)).toBe(0);
    const a = rubberBand(50, 100);
    const b = rubberBand(200, 100);
    const c = rubberBand(5000, 100);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(150);
    expect(c).toBeLessThan(100);
    expect(elasticClamp(50, 0, 100, 100)).toBe(50);
    expect(elasticClamp(-50, 0, 100, 100)).toBeGreaterThan(-50);
    expect(elasticClamp(-50, 0, 100, 100)).toBeLessThan(0);
  });
});

describe('the springs', () => {
  const simulate = (cfg: typeof SPRINGS.open, to = 1) => {
    let x = 0, v = 0, peak = 0, steps = 0;
    while (!springSettled(x, v, to) && steps < 2000) { [x, v] = springStep(x, v, to, cfg, 1 / 120); peak = Math.max(peak, x); steps++; }
    return { x, peak, seconds: steps / 120 };
  };
  it('opening overshoots a little and settles; closing barely overshoots; all settle within a second and a half', () => {
    const open = simulate(SPRINGS.open);
    expect(open.x).toBeCloseTo(1, 2);
    expect(open.peak).toBeGreaterThan(1.02);
    expect(open.peak).toBeLessThan(1.15);
    expect(open.seconds).toBeLessThan(1.5);
    const close = simulate(SPRINGS.close);
    expect(close.peak).toBeLessThan(1.05);
    expect(close.seconds).toBeLessThan(1.5);
    expect(simulate(SPRINGS.snap).seconds).toBeLessThan(1.5);
  });
});

describe('the morph', () => {
  it('starts as the dot, ends as the panel, and bulges unevenly between', () => {
    expect(morphRadii(0, S).every((r) => Math.abs(r - S / 2) < 0.001)).toBe(true);
    expect(morphRadii(1, S).map((r) => Math.round(r))).toEqual(PANEL_RADII.map((r) => Math.round(r)));
    const mid = morphRadii(0.5, S);
    expect(new Set(mid.map((r) => Math.round(r))).size).toBeGreaterThan(2);
    expect(mid.every((r) => r >= 8)).toBe(true);
  });
  it('stretches along the travel and is bounded', () => {
    const { sx, sy } = stretchFromVelocity(3);
    expect(sy).toBeGreaterThan(1);
    expect(sx).toBeLessThan(1);
    expect(stretchFromVelocity(1e6).sy).toBeLessThanOrEqual(1.08);
    expect(stretchFromVelocity(0)).toEqual({ sx: 1, sy: 1 });
  });
  it('opens upwards from the bottom of the screen and downwards near the top', () => {
    expect(expandDirection(700, S, 330, phone)).toBe('up');
    expect(expandDirection(140, S, 330, phone)).toBe('down');
  });
});

describe('staying out of the way', () => {
  it('finds the nearest clear height, preferring upwards', () => {
    const b = dockBounds(phone, S);
    const blocked = (y: number) => y > 600;
    expect(nearestFreeY(700, b, (y) => !blocked(y))).toBe(588);
    expect(nearestFreeY(500, b, (y) => !blocked(y))).toBe(500);
    expect(nearestFreeY(700, b, () => false)).toBe(700);
  });
});

describe('the markup', () => {
  const dock = readFileSync('src/components/FloatingDock.astro', 'utf8');
  const base = readFileSync('src/layouts/Base.astro', 'utf8');

  it('replaces the bottom bar and the separate WhatsApp button', () => {
    expect(base).not.toContain('class="tabbar"');
    expect(base).not.toContain('class="wa-fab"');
    expect(base).toContain("import FloatingDock from '@/components/FloatingDock.astro';");
  });

  it('is a real disclosure: a labelled button that controls the menu, which is hidden when closed', () => {
    expect(dock).toContain('aria-expanded="false" aria-controls="dock-panel" aria-label="Open the MMAKF menu"');
    expect(dock).toContain('<nav class="dock-panel" id="dock-panel" aria-label="MMAKF quick menu" data-dock-panel hidden>');
    expect(dock).toContain("orb.setAttribute('aria-expanded', 'true')");
    expect(dock).toContain("if (e.key === 'Escape')");
    expect(dock).toContain("aria-current={it.on ? 'page' : undefined}");
  });

  it('offers the six destinations by their existing routes, and contact', () => {
    for (const href of ['/courses', '/shop', '/fees', '/clubs', '/my', '/events']) expect(dock).toContain(`href: '${href}'`);
    expect(dock).toContain('href="/contact"');
  });

  it('can be moved without dragging, respects reduced motion, and is not a dead control without JavaScript', () => {
    expect(dock).toContain('data-dock-move');
    expect(dock).toContain('@media (prefers-reduced-motion: reduce)');
    expect(dock).toContain("window.matchMedia('(prefers-reduced-motion: reduce)')");
    expect(dock).toMatch(/\.dock \{[\s\S]*?visibility: hidden;/);
    expect(dock).toContain('.dock[data-ready] { visibility: visible; opacity: 1; }');
  });

  it('keeps clear of the shop basket and remembers its place safely', () => {
    expect(readFileSync('src/pages/shop.astro', 'utf8')).toContain('data-dock-avoid');
    // The dot's rim counts, not only its box's corners.
    expect(readFileSync('src/components/FloatingDock.astro', 'utf8')).toContain('[x + s / 2, atY + s - 1]');
    expect(dock).toContain('try { return readDockPref(window.localStorage.getItem(DOCK_PREF_KEY)); } catch { return readDockPref(null); }');
  });

  it('uses no animation library', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const lib of ['framer-motion', 'motion', 'gsap', 'animejs', 'react-spring']) expect(deps[lib], lib).toBeUndefined();
  });
});
