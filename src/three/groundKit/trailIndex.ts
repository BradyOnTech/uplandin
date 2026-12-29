import type { AreaConfig } from '../../game/areas';
import { PROPERTY_PX_TO_M } from '../../game/worldUnits';

type Segment = { a: { x: number; y: number }; b: { x: number; y: number } };
type Trails = AreaConfig['trails'];

/** How far off (metres) a trail can be asked about here. */
export const TRAIL_REACH_M = 4;
/** Lookup cell, property yards. */
const CELL = 16;
const cellKey = (cx: number, cy: number) => (cx + 4096) * 8192 + cy + 4096;
const indexes = new WeakMap<Trails, Map<number, Segment[]>>();

function indexOf(trails: Trails): Map<number, Segment[]> {
  let cells = indexes.get(trails);
  if (cells) return cells;
  indexes.set(trails, cells = new Map());
  const reach = TRAIL_REACH_M / PROPERTY_PX_TO_M + .01, at = (value: number) => Math.floor(value / CELL);
  for (const trail of trails) for (let i = 1; i < trail.points.length; i++) {
    const a = trail.points[i - 1], b = trail.points[i];
    for (let cx = at(Math.min(a.x, b.x) - reach); cx <= at(Math.max(a.x, b.x) + reach); cx++)
      for (let cy = at(Math.min(a.y, b.y) - reach); cy <= at(Math.max(a.y, b.y) + reach); cy++) {
        const key = cellKey(cx, cy), held = cells.get(key);
        if (held) held.push({ a, b }); else cells.set(key, [{ a, b }]);
      }
  }
  return cells;
}

/**
 * Whether a trail passes within `metres` (up to TRAIL_REACH_M) of a spot,
 * asked of the few segments nearby. Chukar's contour trails hold hundreds,
 * and every tuft, bush and stone asks as the ground grows in: walking the lot
 * for each made the picture stumble every few steps.
 */
export function trailWithin(trails: Trails, x: number, y: number, metres: number): boolean {
  for (const { a, b } of indexOf(trails).get(cellKey(Math.floor(x / CELL), Math.floor(y / CELL))) ?? []) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) * PROPERTY_PX_TO_M < metres) return true;
  }
  return false;
}
