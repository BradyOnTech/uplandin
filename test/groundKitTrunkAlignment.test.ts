import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx } from '../src/three/engine';
import { groundKitTrunks, groundKitWoody, siteWoody } from '../src/three/groundKit/groundKit';
import { coverMapFor } from '../src/three/groundKit/coverRecipes';
import { fallbackWoodyAsset, type WoodyDetail, type WoodySpecies } from '../src/three/groundKit/woodyKit';
import { PlayerSystem } from '../src/three/subsystems/player';
import { QuailEnvironmentSystem, trunksBlock } from '../src/three/subsystems/quailEnvironment';

vi.mock('../src/audio', () => ({ unlockAudio: vi.fn(), playFootstep: vi.fn() }));

const DETAILS: readonly WoodyDetail[] = ['high', 'lite', 'far'];
const TREE_SPECIES: readonly WoodySpecies[] = ['cottonwood', 'elm', 'hackberry', 'mesquite'];
const insideWorld = (landscape: LandscapeModel, x: number, y: number) => {
  const world = landscape.area.world;
  return x >= world.x && y >= world.y && x <= world.x + world.w && y <= world.y + world.h;
};

function treeRows(landscape: LandscapeModel, areaId: string) {
  const woody = groundKitWoody(areaId), map = coverMapFor(landscape);
  const groups = new Set(woody?.trees ?? []);
  const trunks = groundKitTrunks(landscape);
  const expected = (map?.sites ?? []).filter(site => groups.has(site.group) && insideWorld(landscape, site.x, site.y) && siteWoody(site, woody!));
  expect(trunks.length, `${areaId} trunk registrations match planted tree sites`).toBe(expected.length);
  return expected.map((site, index) => ({
    site,
    plant: siteWoody(site, woody!)!,
    trunk: trunks[index],
    at: landscape.propertyToWorld(site.x, site.y, { x: 0, z: 0 }),
    ground: landscape.heightAtProperty(site.x, site.y),
  }));
}

interface WoodSource { authoredHeight: number; wood: THREE.Vector3[] }
const woodCache = new Map<string, Promise<WoodSource>>();
function woodSource(species: WoodySpecies, detail: WoodyDetail): Promise<WoodSource> {
  const key = `${species}-${detail}`;
  let pending = woodCache.get(key);
  if (!pending) {
    pending = new Promise<WoodSource>((resolve, reject) => {
      const file = readFileSync(new URL(`../public/models/woody-kit/${key}.glb`, import.meta.url));
      const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
      new GLTFLoader().parse(data, '', (gltf: { scene: THREE.Object3D }) => {
        gltf.scene.updateMatrixWorld(true);
        let authoredHeight = 0;
        const wood: THREE.Vector3[] = [];
        gltf.scene.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const position = node.geometry.getAttribute('position');
          const isWood = /wood/i.test(node.name) || /wood/i.test(node.parent?.name ?? '');
          for (let i = 0; i < position.count; i++) {
            const vertex = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
            authoredHeight = Math.max(authoredHeight, vertex.y);
            if (isWood) wood.push(vertex);
          }
        });
        resolve({ authoredHeight, wood });
      }, reject);
    });
    woodCache.set(key, pending);
  }
  return pending;
}

function trunkBottomInradius(geometry: THREE.BufferGeometry): { radius: number; inradius: number; top: number } {
  const position = geometry.getAttribute('position');
  const bottom = new Map<string, { x: number; z: number }>();
  let radius = 0, top = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), r = Math.hypot(x, z);
    if (y <= .05 && r > 1e-4) {
      radius = Math.max(radius, r);
      bottom.set(`${Math.atan2(z, x).toFixed(5)}`, { x, z });
    }
  }
  const points = [...bottom.values()].sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));
  let inradius = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    inradius = Math.min(inradius, Math.abs(a.x * dz - a.z * dx) / length);
  }
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (Math.abs(Math.hypot(x, z) - radius) < 1e-4) top = Math.max(top, y);
  }
  return { radius, inradius, top };
}

describe('ground-kit trunk registrations, visible geometry and collision response', () => {
  beforeAll(() => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { getElementById: () => null }));
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('HTMLElement', class {});
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  it('registers one solid per planted Quail tree and none on Sharptail from actual map data', () => {
    for (const areaId of ['quail-fields', 'sharptail-prairie']) {
      const landscape = new LandscapeModel(getArea(areaId));
      const rows = treeRows(landscape, areaId);
      if (areaId === 'quail-fields') expect(rows.length).toBeGreaterThan(0);
      const unique = new Set(rows.map(row => `${row.trunk.x.toFixed(4)},${row.trunk.z.toFixed(4)}`));
      expect(unique.size, `${areaId} unique trunk positions`).toBe(rows.length);
      for (const { site, plant, trunk, at, ground } of rows) {
        expect(trunk.x).toBeCloseTo(at.x, 6);
        expect(trunk.z).toBeCloseTo(at.z, 6);
        expect(trunk.ground).toBeCloseTo(ground, 6);
        expect(trunk.top).toBeCloseTo(ground + plant.height * .35, 6);
        expect(trunk.radius).toBeGreaterThan(.1);
        expect(trunk.radius).toBeLessThan(.7);
        expect(site.x).toBeGreaterThanOrEqual(landscape.area.world.x);
      }
    }
  });

  it('plants visible actual woody-kit wood across every registered Quail trunk footprint', async () => {
    const landscape = new LandscapeModel(getArea('quail-fields'));
    const rows = treeRows(landscape, 'quail-fields');
    const references: Partial<Record<WoodySpecies, number>> = {};
    for (const species of TREE_SPECIES) {
      const sources = await Promise.all(DETAILS.map(detail => woodSource(species, detail)));
      references[species] = Math.max(...sources.map(source => source.authoredHeight));
    }
    for (const { plant, trunk } of rows) {
      const reference = references[plant.species]!;
      for (const detail of DETAILS) {
        const source = await woodSource(plant.species, detail);
        const base = plant.height / reference;
        const sliceTop = plant.height * .35 + .12;
        const radii: number[] = [];
        for (const vertex of source.wood) {
          const y = vertex.y * base;
          if (y < -.12 || y > sliceTop) continue;
          radii.push(Math.hypot(vertex.x * base * plant.aspect, vertex.z * base * plant.depth));
        }
        expect(radii.length, `${plant.species}-${detail} wood in lower trunk slice`).toBeGreaterThan(0);
        expect(Math.min(...radii), `${plant.species}-${detail} wood reaches the trunk axis`).toBeLessThanOrEqual(trunk.radius);
        expect(Math.max(...radii), `${plant.species}-${detail} wood spans the solid radius`).toBeGreaterThanOrEqual(trunk.radius);
      }
    }
  }, 60_000);

  it('falls back to a trunk silhouette whose footprint contains every registered solid', () => {
    const landscape = new LandscapeModel(getArea('quail-fields'));
    const rows = treeRows(landscape, 'quail-fields');
    const shapes = new Map<string, ReturnType<typeof trunkBottomInradius>>();
    for (const detail of DETAILS) {
      for (const species of TREE_SPECIES) {
        shapes.set(`${species}-${detail}`, trunkBottomInradius(fallbackWoodyAsset(species, detail).geometry));
      }
    }
    for (const { plant, trunk } of rows) {
      const topFraction = (trunk.top - trunk.ground) / plant.height;
      for (const detail of DETAILS) {
        const shape = shapes.get(`${plant.species}-${detail}`)!;
        const covered = shape.inradius * plant.height * Math.min(plant.aspect, plant.depth);
        expect(covered, `${plant.species}-${detail} fallback footprint covers solid`).toBeGreaterThanOrEqual(trunk.radius - 1e-6);
        expect(shape.top, `${plant.species}-${detail} fallback trunk reaches solid top`).toBeGreaterThanOrEqual(topFraction);
      }
    }
  });

  it('answers player and shot collision on every Quail trunk without invisible blockers', async () => {
    const landscape = new LandscapeModel(getArea('quail-fields'));
    const trunks = groundKitTrunks(landscape);
    expect(trunks.length).toBeGreaterThan(0);
    const ctx = {
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), quality: 'lite', time: 0, paused: true,
      events: new EventTarget(), renderer: { domElement: new EventTarget() }, get: () => { throw new Error('unused'); },
    } as unknown as Ctx;
    const environment = new QuailEnvironmentSystem(landscape, undefined, { kit: true });
    environment.init(ctx);
    const circles = environment.collisionCircles();
    const playerCtx = {
      ...ctx, paused: false, events: new EventTarget(),
      get: (id: string) => {
        if (id === 'quail-environment') return environment;
        if (id === 'landmarks') return { collisionCircles: () => [] };
        if (id === 'terrain') return { heightAt: (x: number, z: number) => landscape.heightAtWorld(x, z) };
        if (id === 'hunt3d') return { coverPatches: () => [] };
        throw new Error(id);
      },
    } as unknown as Ctx;
    const player = new PlayerSystem(landscape);
    player.init(playerCtx);
    const bounds = landscape.worldBounds();
    const inPlayableBounds = (x: number, z: number) =>
      x >= bounds.minX + 1.5 && x <= bounds.maxX - 1.5 && z >= bounds.minZ + 1.5 && z <= bounds.maxZ - 1.5;
    window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
    try {
      for (const trunk of trunks) {
        const solidRadius = Math.max(.16, trunk.radius), midY = (trunk.ground + trunk.top) / 2;
        expect(circles.some(circle => Math.abs(circle.x - trunk.x) < 1e-6
          && Math.abs(circle.z - trunk.z) < 1e-6 && Math.abs(circle.radius - solidRadius) < 1e-6), 'player circle').toBe(true);
        expect(environment.blocksShot({ x: trunk.x - 2, y: midY, z: trunk.z }, { x: trunk.x + 2, y: midY, z: trunk.z }), 'shot blocks').toBe(true);
        expect(trunksBlock([trunk], { x: trunk.x - 2, y: midY, z: trunk.z + trunk.radius + .05 },
          { x: trunk.x + 2, y: midY, z: trunk.z + trunk.radius + .05 }), 'shot beside trunk').toBe(false);
        expect(trunksBlock([trunk], { x: trunk.x - 2, y: trunk.top + .05, z: trunk.z },
          { x: trunk.x + 2, y: trunk.top + .05, z: trunk.z }), 'shot above trunk').toBe(false);

        const expanded = solidRadius + .32;
        const direction = [[1, 0], [0, 1], [-1, 0], [0, -1]].find(([dx, dz]) => {
          const sx = trunk.x + dx * (expanded + .12), sz = trunk.z + dz * (expanded + .12);
          return inPlayableBounds(sx, sz) && circles.every(circle => (circle.x === trunk.x && circle.z === trunk.z)
            || Math.hypot(sx - circle.x, sz - circle.z) > circle.radius + .32 + .03);
        });
        expect(direction, 'clear approach to trunk').toBeDefined();
        const [dx, dz] = direction!;
        const startX = trunk.x + dx * (expanded + .12), startZ = trunk.z + dz * (expanded + .12);
        player.setPose(playerCtx, startX, startZ, Math.atan2(dx, dz) * 180 / Math.PI);
        player.update(playerCtx, .1);
        const distance = Math.hypot(ctx.camera.position.x - trunk.x, ctx.camera.position.z - trunk.z);
        const startDistance = Math.hypot(startX - trunk.x, startZ - trunk.z);
        expect(distance, 'player stopped at trunk').toBeGreaterThanOrEqual(expanded - 1e-4);
        expect(distance, 'player moved toward trunk').toBeLessThan(startDistance);
      }
    } finally {
      window.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
      player.dispose();
      environment.dispose(ctx);
    }
  }, 60_000);
});
