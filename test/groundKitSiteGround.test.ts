import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import type { Quality } from '../src/three/engine';
import { denseChunkGround, lazyChunkGround } from '../src/three/groundKit/chunkGround';
import { coverMapFor } from '../src/three/groundKit/coverRecipes';
import { CoverSiteIndex, type CoverSite } from '../src/three/groundKit/coverMap';
import { groundKitWoody, siteWoody, type GroundWoody } from '../src/three/groundKit/groundKit';
import { GroundKitSystem } from '../src/three/groundKit/groundKitSystem';
import { MergedSink } from '../src/three/groundKit/kitLayer';
import { woodyKey, type WoodyDetail, type WoodyKit } from '../src/three/groundKit/woodyKit';

afterEach(() => vi.restoreAllMocks());

const QUAIL = getArea('quail-fields');
const insideWorld = (landscape: LandscapeModel, site: { x: number; y: number }): boolean => {
  const world = landscape.area.world;
  return site.x >= world.x && site.y >= world.y && site.x <= world.x + world.w && site.y <= world.y + world.h;
};

describe('sparse lone-site ground sampling', () => {
  it('samples only required vertices for far-tree sites instead of the full 257x257 grid', () => {
    const probes = [[160.31, 240.47], [161.92, 242.16], [910.12, 515.63]] as const;
    const lazyLandscape = new LandscapeModel(QUAIL, 'south-gate');
    const lazyCalls = vi.spyOn(lazyLandscape, 'heightAtProperty');
    const lazy = lazyChunkGround(lazyLandscape, 'lite', 0, 0, 1024);
    for (const [x, y] of probes) expect(Number.isFinite(lazy(x, y))).toBe(true);
    const lazySampleCalls = lazyCalls.mock.calls.length;
    const beforeRepeat = lazySampleCalls;
    lazy(probes[0][0], probes[0][1]);
    expect(lazyCalls.mock.calls.length).toBe(beforeRepeat);

    const denseLandscape = new LandscapeModel(QUAIL, 'south-gate');
    const denseCalls = vi.spyOn(denseLandscape, 'heightAtProperty');
    const dense = denseChunkGround(denseLandscape, 'lite', 0, 0, 1024);
    const denseSampleCalls = denseCalls.mock.calls.length;
    expect(probes.length).toBe(3);
    expect(denseSampleCalls).toBeGreaterThanOrEqual((Math.ceil(1024 / 4) + 1) ** 2);
    expect(lazySampleCalls).toBeLessThan(120);
    expect(dense(probes[0][0], probes[0][1])).toBe(lazy(probes[0][0], probes[0][1]));
  });

  it('keeps bit-identical heights across High/Lite, terrain seeds, drops, chunk seams and bounds', () => {
    const woody = groundKitWoody('quail-fields')!;
    const trees = new Set(woody.trees ?? []);
    for (const quality of ['high', 'lite'] as const) {
      for (const drop of QUAIL.dropPoints.slice(0, 2)) {
        const landscape = new LandscapeModel(QUAIL, drop.id);
        const sites = (coverMapFor(landscape)?.sites ?? []).filter(site => trees.has(site.group));
        expect(sites.length).toBeGreaterThan(50);
        for (const [x0, y0, size] of [[0, 0, 1024], [1024, 0, 1024], [0, 0, 32], [512, 320, 256]] as const) {
          const dense = denseChunkGround(landscape, quality, x0, y0, size), lazy = lazyChunkGround(landscape, quality, x0, y0, size);
          const probes: { x: number; y: number }[] = sites.filter(site => site.x >= x0 && site.x < x0 + size && site.y >= y0 && site.y < y0 + size).slice(0, 12);
          probes.push(
            { x: x0, y: y0 }, { x: x0 + size - 1e-6, y: y0 + size - 1e-6 },
            { x: x0 + size + 3, y: y0 - 4 }, { x: x0 + size / 2, y: y0 + size / 2 },
          );
          for (const { x, y } of probes) {
            const a = dense(x, y), b = lazy(x, y);
            expect(Object.is(a, b), `${quality} ${drop.id} ${x0},${y0} ${size} at ${x},${y}: ${a} !== ${b}`).toBe(true);
          }
        }
      }
    }
    // Other ground recipes use different High/Lite terrain divisions; keep
    // the same bit parity there as well.
    for (const areaId of ['sharptail-prairie', 'pheasant-coverts']) for (const quality of ['high', 'lite'] as const) {
      const landscape = new LandscapeModel(getArea(areaId));
      const bounds = landscape.area.world;
      for (const [x0, y0, size] of [[bounds.x, bounds.y, 256], [bounds.x + bounds.w / 2, bounds.y + bounds.h / 2, 384]] as const) {
        const dense = denseChunkGround(landscape, quality, x0, y0, size), lazy = lazyChunkGround(landscape, quality, x0, y0, size);
        const probes = [
          { x: x0 + .37, y: y0 + .61 }, { x: x0 + size - .29, y: y0 + size - .73 },
          { x: x0 + size + 2.5, y: y0 - 3.5 }, { x: x0 + size / 2, y: y0 + size / 2 },
        ];
        for (const { x, y } of probes) expect(Object.is(lazy(x, y), dense(x, y)), `${areaId} ${quality} at ${x},${y}`).toBe(true);
      }
    }
  });

  it('fills actual Quail far-tree sites with the same deterministic matrices as the dense grid', () => {
    const woody = groundKitWoody('quail-fields')!;
    const trees = new Set(woody.trees ?? []);
    const species = [...new Set([...Object.values(woody.shrubs), ...Object.values(woody.sites ?? {})].flatMap(group => group.map(entry => entry.species)))];
    const assets: WoodyKit = new Map();
    for (const name of species) {
      const geometry = new THREE.BufferGeometry();
      assets.set(woodyKey(name, 'far'), { geometry, height: 1 });
    }
    const outside: CoverSite = { x: 1205, y: 100, group: woody.trees![0] };
    try {
      for (const quality of ['high', 'lite'] as Quality[]) {
        const landscape = new LandscapeModel(QUAIL, 'south-gate');
        const sites = new CoverSiteIndex([...(coverMapFor(landscape)?.sites ?? []), outside]);
        for (const [x0, y0, size] of [[0, 0, 1024], [1024, 0, 1024]] as const) {
          const system = new GroundKitSystem(landscape) as unknown as {
            quality: Quality; woody: WoodyKit;
            fillSites(x0: number, y0: number, size: number, sink: MergedSink, woody: GroundWoody, sites: CoverSiteIndex,
              detail: WoodyDetail, keep: (group: number) => boolean): void;
          };
          system.quality = quality; system.woody = assets;
          const captured: { matrix: number[]; height: number; geometry: THREE.BufferGeometry }[] = [];
          const sink = {
            push(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, _color: THREE.Color, height: number) {
              captured.push({ geometry, matrix: matrix.toArray(), height });
            },
          } as unknown as MergedSink;
          system.fillSites(x0, y0, size, sink, woody, sites, 'far', group => trees.has(group));

          const dense = denseChunkGround(landscape, quality, x0, y0, size);
          const expected: { matrix: number[]; height: number; geometry: THREE.BufferGeometry; fallback: boolean }[] = [];
          for (const site of sites.within(x0, y0, size)) {
            if (!trees.has(site.group)) continue;
            const plant = siteWoody(site, woody);
            if (!plant) continue;
            const asset = assets.get(woodyKey(plant.species, 'far'));
            if (!asset) continue;
            const at = landscape.propertyToWorld(site.x, site.y, { x: 0, z: 0 });
            const inside = insideWorld(landscape, site);
            const y = inside ? dense(site.x, site.y) - .08 : landscape.heightAtProperty(site.x, site.y) - .35;
            const matrix = new THREE.Matrix4().compose(
              new THREE.Vector3(at.x, y, at.z),
              new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), plant.yaw),
              new THREE.Vector3(plant.height * plant.aspect, plant.height, plant.height * plant.depth),
            ).toArray();
            expected.push({ matrix, height: plant.height, geometry: asset.geometry, fallback: !inside });
          }
          expect(expected.length, `${quality} chunk ${x0},${y0} has sites`).toBeGreaterThan(0);
          expect(expected.some(site => site.fallback), `${quality} chunk includes past-fence fallback`).toBe(true);
          expect(captured.length).toBe(expected.length);
          for (let i = 0; i < expected.length; i++) {
            expect(captured[i].matrix).toEqual(expected[i].matrix);
            expect(captured[i].height).toBe(expected[i].height);
            expect(captured[i].geometry).toBe(expected[i].geometry);
          }
        }
      }
    } finally {
      for (const asset of assets.values()) asset.geometry.dispose();
    }
  });
});
