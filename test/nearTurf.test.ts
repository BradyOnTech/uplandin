import { describe, expect, it } from 'vitest';
import { NEAR_TURF, RIDGE_BUNCHES, ridgeBunch, TURF_STYLES, TURF_TALLEST, turfGeometry, turfSite } from '../src/three/groundKit/nearTurf';

const count = (id: string, step: number) => { let n = 0; const side = Math.round(24 / step);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (turfSite(TURF_STYLES[id]!, x + 700, y + 300, step)) n++; return n; };

describe('near turf', () => {
  it('stays shin-low on every ground, so it never hides what the ground showed', () => {
    for (const [id, style] of Object.entries(TURF_STYLES)) {
      expect(style!.height[1], id).toBeLessThanOrEqual(TURF_TALLEST);
      for (let i = 0; i < 4000; i++) { const site = turfSite(style!, i % 80, Math.floor(i / 80), .21); if (site) expect(site.height).toBeLessThanOrEqual(style!.height[1]); }
    }
    for (const { blades } of Object.values(NEAR_TURF)) {
      const geometry = turfGeometry(blades); geometry.computeBoundingBox();
      expect(geometry.boundingBox!.max.y).toBeLessThan(1.15); expect(geometry.boundingBox!.min.y).toBeGreaterThan(-.1);
      expect(geometry.getAttribute('position').count).toBe(blades * 9);
    }
  });
  it('grows the same grass in the same place every time, thickest on the prairie', () => {
    const style = TURF_STYLES['quail-fields']!;
    expect(turfSite(style, 41, 17, .21)).toEqual(turfSite(style, 41, 17, .21));
    expect(count('sharptail-prairie', .21)).toBeGreaterThan(count('quail-fields', .21) * 1.2);
  });
  it('stands the ridge\'s bunchgrass shin-high where the ground grows it, and nowhere else', () => {
    const { step } = RIDGE_BUNCHES.lite; let grown = 0;
    for (let i = 0; i < 4000; i++) {
      const at = [i % 80, Math.floor(i / 80), step] as const, site = ridgeBunch(...at, () => 1);
      expect(ridgeBunch(...at, () => 0)).toBeNull(); expect(ridgeBunch(...at, () => 1)).toEqual(site);
      if (site) { grown++; expect(site.height).toBeLessThanOrEqual(.46); expect(site.height).toBeGreaterThan(.15); }
    }
    expect(grown / 4000).toBeGreaterThan(.4); expect(grown / 4000).toBeLessThan(.95);
  });
  it('costs the lightweight tier a fraction of the near triangles', () => {
    const cost = (q: 'high' | 'lite') => { const t = NEAR_TURF[q]; return Math.PI * t.band.out[1] ** 2 / t.step ** 2 * t.blades * 3; };
    // Enough blades that a phone's ground reads as grass, not paint.
    expect(cost('lite')).toBeLessThan(cost('high') * .22); expect(cost('high')).toBeLessThan(900_000);
  });
});
