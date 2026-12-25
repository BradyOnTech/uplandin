import { describe, expect, it } from 'vitest';
import { AREAS } from '../src/game/areas';
import { FLOOR_VARIANTS, floorClear, floorPieceGeometry, floorSite, NEAR_FLOOR, NEAR_FLOOR_STYLES, NEAR_FLOOR_TALLEST, type FloorPiece } from '../src/three/groundKit/nearFloor';

const area = (id: string) => AREAS.find(a => a.id === id)!;
const sites = (id: string, step: number, n = 120) => {
  const out = [];
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const s = floorSite(NEAR_FLOOR_STYLES[id]!, ix, iy, step); if (s) out.push(s); }
  return out;
};

describe('the ground between the plants', () => {
  it('lies too low to hide a bird', () => {
    for (const id of Object.keys(NEAR_FLOOR_STYLES)) for (const site of sites(id, NEAR_FLOOR.high.step)) expect(site.height).toBeLessThanOrEqual(NEAR_FLOOR_TALLEST);
    // A bobwhite, the smallest bird here, is about 25 cm long and stands near 20.
    expect(NEAR_FLOOR_TALLEST).toBeLessThanOrEqual(.15);
    for (const piece of ['wisp', 'leaves', 'straw', 'stone'] as FloorPiece[]) for (let v = 0; v < FLOOR_VARIANTS; v++) {
      const g = floorPieceGeometry(piece, 'high', v); g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeLessThanOrEqual(1.05);
      expect(Array.from(g.getAttribute('normal').array).every(Number.isFinite)).toBe(true);
    }
  });

  it('is the same every time, gathers in drifts and thins out on lite', () => {
    const high = sites('quail-fields', NEAR_FLOOR.high.step), again = sites('quail-fields', NEAR_FLOOR.high.step);
    expect(again).toEqual(high);
    expect(new Set(high.map(s => s.piece)).size).toBe(4);
    const perSquareYard = (step: number) => sites('quail-fields', step).length / (120 * step) ** 2;
    expect(perSquareYard(NEAR_FLOOR.lite.step)).toBeLessThan(perSquareYard(NEAR_FLOOR.high.step) * .7);
  });

  it('leaves the wheel tracks open', () => {
    for (const id of Object.keys(NEAR_FLOOR_STYLES)) {
      const a = area(id), [p, q] = a.trails[0].points;
      expect(floorClear(a, (p.x + q.x) / 2, (p.y + q.y) / 2), id).toBe(false);
    }
  });
});
