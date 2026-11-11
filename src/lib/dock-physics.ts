// Geometry and motion for the floating dock (src/components/FloatingDock.astro).
//
// Pure functions, no DOM, so every rule here is unit-tested
// (tests/floating-dock.test.ts): where the dot may sit, where it snaps, how
// far it gives past an edge, what is remembered between visits, and the
// spring that moves it. No animation library: a damped spring is a few
// lines, and the dock must not slow a page down.

export const DOCK_PREF_KEY = 'mmakf.dock';
export const DOCK_PREF_VERSION = 1;

export type DockSide = 'left' | 'right';

/** What is remembered: which edge, and how far down the usable height (0 top, 1 bottom). */
export interface DockPref {
  v: typeof DOCK_PREF_VERSION;
  side: DockSide;
  y: number;
}

export const DEFAULT_PREF: DockPref = { v: DOCK_PREF_VERSION, side: 'right', y: 1 };

/** A saved preference, or the default when it is missing, of another version or out of range. */
export function readDockPref(raw: string | null | undefined): DockPref {
  if (raw) {
    try {
      const p = JSON.parse(raw);
      if (p && p.v === DOCK_PREF_VERSION && (p.side === 'left' || p.side === 'right') && typeof p.y === 'number' && Number.isFinite(p.y)) {
        return { v: DOCK_PREF_VERSION, side: p.side, y: Math.min(1, Math.max(0, p.y)) };
      }
    } catch {
      // A corrupt value is replaced, never trusted.
    }
  }
  return { ...DEFAULT_PREF };
}

export function writeDockPref(p: DockPref): string {
  return JSON.stringify({ v: DOCK_PREF_VERSION, side: p.side, y: Math.round(Math.min(1, Math.max(0, p.y)) * 1000) / 1000 });
}

export interface Viewport {
  width: number;
  height: number;
  insets: { top: number; right: number; bottom: number; left: number };
}

export interface Bounds { minX: number; maxX: number; minY: number; maxY: number }

/** Space kept clear: from the side edges, below the site header, above the bottom edge. */
export const EDGE_GAP = 14;
export const TOP_CLEARANCE = 76;
export const BOTTOM_GAP = 18;

/** Where the dot's top-left corner may rest, inside the safe area. */
export function dockBounds(vp: Viewport, size: number): Bounds {
  const minX = EDGE_GAP + vp.insets.left;
  const maxX = Math.max(minX, vp.width - size - EDGE_GAP - vp.insets.right);
  const minY = TOP_CLEARANCE + vp.insets.top;
  const maxY = Math.max(minY, vp.height - size - BOTTOM_GAP - vp.insets.bottom);
  return { minX, maxX, minY, maxY };
}

/** The resting position for a preference in this viewport. Always inside the bounds. */
export function positionFor(pref: DockPref, vp: Viewport, size: number): { x: number; y: number } {
  const b = dockBounds(vp, size);
  return { x: pref.side === 'left' ? b.minX : b.maxX, y: b.minY + (b.maxY - b.minY) * pref.y };
}

/** The preference a released dot snaps to: the nearer side edge, at its height. */
export function prefFor(x: number, y: number, vp: Viewport, size: number): DockPref {
  const b = dockBounds(vp, size);
  const side: DockSide = x + size / 2 < vp.width / 2 ? 'left' : 'right';
  const span = b.maxY - b.minY;
  return { v: DOCK_PREF_VERSION, side, y: span > 0 ? Math.min(1, Math.max(0, (y - b.minY) / span)) : 1 };
}

/** How far the dot follows the finger past an edge: less and less, never more than `dimension`. */
export function rubberBand(overshoot: number, dimension: number, c = 0.55): number {
  if (overshoot <= 0) return 0;
  return (1 - 1 / ((overshoot * c) / dimension + 1)) * dimension;
}

export function elasticClamp(value: number, min: number, max: number, dimension: number): number {
  if (value < min) return min - rubberBand(min - value, dimension);
  if (value > max) return max + rubberBand(value - max, dimension);
  return value;
}

/** A press becomes a drag only after this many pixels, so a tap is never a drag. */
export const DRAG_THRESHOLD = 6;
export function isDrag(dx: number, dy: number, threshold = DRAG_THRESHOLD): boolean {
  return Math.hypot(dx, dy) > threshold;
}

export interface SpringConfig { stiffness: number; damping: number; mass: number }

/**
 * The springs, tuned by eye against the brief's animation frames:
 * opening overshoots a little and settles (damping ratio about 0.7), closing
 * barely overshoots, snapping lands with a small give.
 */
export const SPRINGS = {
  open: { stiffness: 260, damping: 22, mass: 1 },
  close: { stiffness: 340, damping: 34, mass: 1 },
  snap: { stiffness: 300, damping: 24, mass: 1 },
} satisfies Record<string, SpringConfig>;

/** One step of a damped spring (semi-implicit Euler, stable at frame rates). */
export function springStep(x: number, v: number, target: number, cfg: SpringConfig, dt: number): [number, number] {
  const force = -cfg.stiffness * (x - target) - cfg.damping * v;
  const nv = v + (force / cfg.mass) * dt;
  return [x + nv * dt, nv];
}

export function springSettled(x: number, v: number, target: number, eps = 0.001): boolean {
  return Math.abs(x - target) < eps && Math.abs(v) < eps * 10;
}

/**
 * The outline as the dot becomes the panel: four corner radii in pixels
 * (top-left, top-right, bottom-right, bottom-left). At 0 it is a circle the
 * size of the dot; at 1 it is the panel's soft, slightly irregular corners;
 * in between each corner bulges by a different amount, which is what makes it
 * read as rubber rather than a box being scaled.
 */
export const PANEL_RADII: [number, number, number, number] = [30, 36, 29, 33];
const WOBBLE: [number, number, number, number] = [16, -9, 13, -7];
export function morphRadii(p: number, dot: number, settled = PANEL_RADII): number[] {
  const t = Math.max(0, Math.min(1.25, p));
  const bulge = Math.sin(Math.min(1, t) * Math.PI);
  return settled.map((r, i) => Math.max(8, dot / 2 + (r - dot / 2) * t + WOBBLE[i] * bulge));
}

/** Squash and stretch from the spring's speed: longer along the travel, narrower across it. */
export function stretchFromVelocity(v: number, k = 0.012, max = 0.08): { sx: number; sy: number } {
  const s = Math.max(-max, Math.min(max, v * k));
  return { sx: 1 - s / 2, sy: 1 + s };
}

/** The panel opens towards the larger free space, upwards when it fits. */
export function expandDirection(dotY: number, size: number, panelH: number, vp: Viewport): 'up' | 'down' {
  const above = dotY + size - (TOP_CLEARANCE + vp.insets.top);
  const below = vp.height - vp.insets.bottom - dotY;
  if (above >= panelH) return 'up';
  if (below >= panelH) return 'down';
  return above >= below ? 'up' : 'down';
}

/**
 * The nearest height to `home` where the dot covers nothing it must not
 * (a button, a form field, the basket bar), searching up first, then down.
 * Returns `home` when it is already clear or nothing nearby is.
 */
export function nearestFreeY(home: number, b: Bounds, isFree: (y: number) => boolean, step = 16, reach = 400): number {
  if (isFree(home)) return home;
  for (let d = step; d <= reach; d += step) {
    if (home - d >= b.minY && isFree(home - d)) return home - d;
    if (home + d <= b.maxY && isFree(home + d)) return home + d;
  }
  return home;
}
