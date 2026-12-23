import { describe, expect, it, vi } from 'vitest';

vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    loadAsync(url: string) { return Promise.reject(new Error(`offline: ${url}`)); }
  },
}));

import {
  fallbackWoodyAsset, loadWoodyKit, woodyKey,
  type WoodyDetail, type WoodySpecies,
} from '../src/three/groundKit/woodyKit';

const species: WoodySpecies[] = [
  'buckbrush', 'chokecherry', 'buffaloberry', 'wild-rose', 'sand-plum', 'shinnery', 'sand-sage',
  'mesquite', 'hackberry', 'elm', 'cottonwood',
];
const details: WoodyDetail[] = ['high', 'lite', 'far'];

describe('woody kit fallback silhouettes', () => {
  it('are deterministic, grounded and unit-height with paint and normals', () => {
    for (const name of species) {
      for (const detail of details) {
        const first = fallbackWoodyAsset(name, detail), second = fallbackWoodyAsset(name, detail);
        const geometry = first.geometry, position = geometry.getAttribute('position');
        expect(position.count, `${name}-${detail}`).toBeGreaterThan(0);
        expect(geometry.getAttribute('normal').count).toBe(position.count);
        expect(geometry.getAttribute('color').count).toBe(position.count);
        expect(geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(-1e-4);
        expect(geometry.boundingBox!.min.y).toBeLessThan(.02);
        expect(geometry.boundingBox!.max.y).toBeCloseTo(1, 4);
        expect(Array.from(position.array)).toEqual(Array.from(second.geometry.getAttribute('position').array));
        geometry.dispose(); second.geometry.dispose();
      }
    }
  });

  it('keeps every Quail tree trunk visible across its solid radius and below the crown', () => {
    const ratios: Partial<Record<WoodySpecies, number>> = { cottonwood: .03, elm: .026, hackberry: .03, mesquite: .07 };
    for (const [name, ratio] of Object.entries(ratios) as [WoodySpecies, number][]) {
      for (const detail of ['high', 'lite', 'far'] as const) {
        const { geometry } = fallbackWoodyAsset(name, detail), position = geometry.getAttribute('position');
        let bottomRadius = 0, crownTop = 0;
        for (let i = 0; i < position.count; i++) {
          const x = position.getX(i), y = position.getY(i), z = position.getZ(i), radius = Math.hypot(x, z);
          if (y <= .03) bottomRadius = Math.max(bottomRadius, radius);
          crownTop = Math.max(crownTop, y);
        }
        expect(bottomRadius, `${name}-${detail} trunk radius`).toBeGreaterThan(ratio);
        expect(bottomRadius, `${name}-${detail} trunk radius`).toBeLessThan(ratio * 1.5);
        let trunkTop = 0;
        for (let i = 0; i < position.count; i++) {
          const radius = Math.hypot(position.getX(i), position.getZ(i));
          if (Math.abs(radius - bottomRadius) < 1e-4) trunkTop = Math.max(trunkTop, position.getY(i));
        }
        // Ground-kit solids extend to 35% of the planted height; the fallback
        // trunk stays visible above that and carries a crown to full height.
        expect(trunkTop, `${name}-${detail} trunk height`).toBeGreaterThan(.43);
        expect(crownTop, `${name}-${detail} crown`).toBeCloseTo(1, 4);
        geometry.dispose();
      }
    }
  });
});

describe('loadWoodyKit under failed GLB fetches', () => {
  it('resolves every requested species as a visible fallback instead of omitting brush', async () => {
    const onFallback = vi.fn();
    const kit = await loadWoodyKit(species, details, { onFallback });
    expect(kit.size).toBe(species.length * details.length);
    for (const name of species) for (const detail of details) {
      const asset = kit.get(woodyKey(name, detail));
      expect(asset, `${name}-${detail}`).toBeDefined();
      expect(asset!.geometry.getAttribute('position').count).toBeGreaterThan(0);
      expect(asset!.geometry.getAttribute('color').count).toBe(asset!.geometry.getAttribute('position').count);
      expect(asset!.height).toBe(1);
      expect(asset!.geometry.boundingBox!.max.y).toBeCloseTo(1, 4);
    }
    expect(onFallback).toHaveBeenCalledTimes(1);
    const [failed, error] = onFallback.mock.calls[0];
    expect(failed).toEqual(species);
    expect(String(error)).toContain('offline:');
    for (const asset of kit.values()) asset.geometry.dispose();
  });
});
