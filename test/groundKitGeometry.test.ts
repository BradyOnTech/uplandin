import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import {
  cattailStandGeometry, kitCulmGeometry, kitMassGeometry, kitMatGeometry, kitStandGeometry, kitTuftGeometry,
  meadowCulmGeometry, meadowMassGeometry, meadowTuftGeometry,
} from '../src/three/groundKit/kitGeometry';
import { lattice } from '../src/three/groundKit/groundKitSystem';

const triangles = (g: THREE.BufferGeometry) => g.getAttribute('position').count / 3;
const heights = (g: THREE.BufferGeometry) => {
  const p = g.getAttribute('position');
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < p.count; i++) { min = Math.min(min, p.getY(i)); max = Math.max(max, p.getY(i)); }
  return { min, max };
};

describe('ground kit geometry', () => {
  // Unit height, so instances scale to the cover map's crown height and
  // position.y doubles as the wind bend weight.
  const pieces: [string, THREE.BufferGeometry, number][] = [
    ['tuft', kitTuftGeometry(7), 40], ['mat', kitMatGeometry(6), 26], ['culm', kitCulmGeometry(3), 8],
    ['mass', kitMassGeometry(6), 48], ['tall mass', kitMassGeometry(7), 56],
    ['stand', kitStandGeometry(12, 8), 140], ['lite stand', kitStandGeometry(7, 5), 100],
    ['cattail', cattailStandGeometry(4), 72], ['lite cattail', cattailStandGeometry(3), 56],
    ['meadow tuft', meadowTuftGeometry(8), 40], ['meadow mass', meadowMassGeometry(6), 64],
    ['meadow culm', meadowCulmGeometry(3), 40],
  ];
  for (const [name, geometry, budget] of pieces) {
    it(`keeps the ${name} at unit height, rooted, within ${budget} triangles`, () => {
      const { min, max } = heights(geometry);
      expect(min).toBeGreaterThanOrEqual(-.06);
      expect(min).toBeLessThan(.01);
      expect(max).toBeGreaterThan(.6);
      expect(max).toBeLessThan(1.35);
      expect(triangles(geometry)).toBeLessThanOrEqual(budget);
      geometry.dispose();
    });
  }

  it('keeps tall CRP stands open at dog height, with pale panicles above the gap', () => {
    for (const [name, geometry, openTop] of [['stand', kitStandGeometry(12, 8), .62], ['cattail margin', cattailStandGeometry(4), .66]] as const) {
      const p = geometry.getAttribute('position'), c = geometry.getAttribute('color');
      let open = 0, above = 0, warm = 0, total = p.count / 3;
      for (let i = 0; i < p.count; i += 3) {
        const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        if (y > .24 && y < openTop) open++;
        if (y > openTop && y < 1.2) above++;
        for (let k = 0; k < 3; k++) if (c.getX(i + k) > c.getY(i + k) * 1.02) warm++;
      }
      expect(total).toBeGreaterThan(30);
      // The low-mid band is air and thin stems, never a solid wall; heads
      // and panicles sit clearly above it.
      expect(open / total).toBeLessThan(.72);
      expect(above).toBeGreaterThan(10);
      // Warm seed heads are vertex-tinted, so they read against cool stems
      // and the swale's own community colour.
      expect(warm).toBeGreaterThan(12);
      expect(geometry.userData.openBand?.[1]).toBe(openTop);
      geometry.dispose();
    }
  });

  it('gives each CRP sub-clump a dark low tussock skirt and pale lifted panicles', () => {
    for (const [geometry, skirt, low, peak] of [[kitStandGeometry(12, 8), 18, 40, 2.5], [kitStandGeometry(7, 5), 12, 30, 2.5]] as const) {
      const p = geometry.getAttribute('position'), c = geometry.getAttribute('color');
      let lowTris = 0, bright = 0, darkRoots = 0;
      for (let i = 0; i < p.count; i += 3) {
        const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        if (y < .24) lowTris++;
        for (let k = 0; k < 3; k++) {
          bright = Math.max(bright, c.getX(i + k));
          if (p.getY(i + k) < .08 && c.getX(i + k) < .65) darkRoots++;
        }
      }
      expect(geometry.userData.skirt).toBe(skirt);
      // Tussock skirts and dark roots sit below the .24 dog band; pale
      // panicles carry above it.
      expect(lowTris).toBeGreaterThanOrEqual(low);
      expect(darkRoots).toBeGreaterThan(30);
      expect(bright).toBeGreaterThan(peak);
      geometry.dispose();
    }
  });

  it('roots meadow bunchgrass in narrow tufts and carries lifted seed panicles', () => {
    const tuft = meadowTuftGeometry(8), mass = meadowMassGeometry(6), culm = meadowCulmGeometry(3);
    for (const geometry of [tuft, mass, culm]) {
      const box = geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox!);
      expect(box.min.y).toBeGreaterThanOrEqual(-.06);
      expect(box.max.y).toBeGreaterThan(.75);
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z)).toBeLessThan(2.2);
      geometry.dispose();
    }
    // Culm spikelets are lighter than their stems (pale little-bluestem seed).
    const color = culm.getAttribute('color');
    let peak = 0, root = 1;
    for (let i = 0; i < color.count; i++) { peak = Math.max(peak, color.getX(i)); root = Math.min(root, color.getX(i)); }
    expect(peak).toBeGreaterThan(1.05);
    expect(root).toBeLessThan(.8);
    culm.dispose();
  });

  it('gives each chunk an exact share of the planting lattice', () => {
    const seen = new Set<string>();
    let total = 0;
    for (const x0 of [0, 12, 24]) for (const y0 of [0, 12]) for (const [ix, iy] of lattice(x0, y0, 12, .62)) {
      const key = `${ix},${iy}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key); total++;
    }
    expect(total).toBe(Math.ceil(36 / .62) * Math.ceil(24 / .62));
  });
});
