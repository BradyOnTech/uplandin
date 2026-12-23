import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { chukarRimModules, type ChukarRimModule } from '../src/game/chukarCanyon';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx, Quality } from '../src/three/engine';
import { terrainBlocksShot } from '../src/three/shotVisibility';
import { ChukarEnvironmentSystem } from '../src/three/subsystems/chukarEnvironment';

const landscape = new LandscapeModel(getArea('chukar-ridge'));
const modules = chukarRimModules();
const heightAt = (x: number, z: number) => landscape.heightAtWorld(x, z);
const RIM_ROCK = /^Chukar (rim slabs|rim columns)/;

interface View {
  ctx: Ctx; scene: THREE.Scene; camera: THREE.PerspectiveCamera; env: ChukarEnvironmentSystem;
}

function rimRockMeshes(scene: THREE.Scene): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && RIM_ROCK.test(mesh.name) && mesh.visible && (!(mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.InstancedMesh).count > 0)) meshes.push(mesh);
  });
  return meshes;
}

/** The ray's first rendered rim-rock surface (same visibility/front-face rules as the render). */
function visibleRockHit(scene: THREE.Scene, origin: THREE.Vector3, target: THREE.Vector3): THREE.Intersection | null {
  const direction = target.clone().sub(origin), distance = direction.length();
  if (distance < .001) return null;
  const ray = new THREE.Raycaster(origin, direction.divideScalar(distance), 0, distance - .001);
  return ray.intersectObjects(rimRockMeshes(scene), false)[0] ?? null;
}

function meshIntersected(mesh: THREE.Mesh, origin: THREE.Vector3, target: THREE.Vector3): boolean {
  const direction = target.clone().sub(origin), distance = direction.length();
  if (distance < .001) return false;
  mesh.updateWorldMatrix(true, false);
  const ray = new THREE.Raycaster(origin, direction.divideScalar(distance), 0, distance - .001);
  return ray.intersectObject(mesh, false).length > 0;
}

function moduleWorld(module: ChukarRimModule): THREE.Vector3 {
  const world = landscape.propertyToWorld(module.x, module.y, { x: 0, z: 0 });
  return new THREE.Vector3(world.x, landscape.heightAtWorld(world.x, world.z), world.z);
}

function eyeNear(module: ChukarRimModule, distance = 34): THREE.Vector3 {
  const world = moduleWorld(module);
  const x = world.x + module.nx * distance, z = world.z + module.ny * distance;
  return new THREE.Vector3(x, landscape.heightAtWorld(x, z) + 1.7, z);
}

async function openView(quality: Quality, cameraPosition: THREE.Vector3): Promise<View> {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 16 / 9, .05, 2000);
  camera.position.copy(cameraPosition); camera.updateMatrixWorld(true);
  const ctx = { scene, camera, quality, time: 0, timeOfDay: 'morning', paused: true,
    events: new EventTarget(), renderer: { domElement: new EventTarget() } } as unknown as Ctx;
  const env = new ChukarEnvironmentSystem(landscape);
  await env.init(ctx);
  camera.updateMatrixWorld(true); scene.updateMatrixWorld(true);
  return { ctx, scene, camera, env };
}

function moveView(view: View, position: THREE.Vector3): void {
  view.camera.position.copy(position); view.camera.updateMatrixWorld(true);
  view.env.update(view.ctx, 0);
  view.camera.updateMatrixWorld(true); view.scene.updateMatrixWorld(true);
}

function productBlocks(view: View, origin: THREE.Vector3, target: THREE.Vector3): boolean {
  // The same terrain + Chukar legs the product gun uses for shot visibility.
  return terrainBlocksShot(origin, target, heightAt) || view.env.blocksShot(origin, target);
}

interface OutcropPair {
  origin: THREE.Vector3; hit: THREE.Vector3; beyond: THREE.Vector3; clear: THREE.Vector3;
  nearMesh: string; farInRay: boolean;
}

/** Find a player-eye ray that first meets a rendered near column, a paired
 * point behind that rock, and a paired point in clear air above its top. */
function findOutcropPair(view: View, module: ChukarRimModule, requireFarClear = false): OutcropPair | null {
  const world = moduleWorld(module), camera = view.camera, scene = view.scene;
  const far = scene.getObjectByName('Chukar rim slabs (far)') as THREE.InstancedMesh;
  const near = [0, 1, 2].map(v => scene.getObjectByName(`Chukar rim columns ${v}`) as THREE.InstancedMesh).filter(mesh => mesh.count > 0);
  const candidates: { point: THREE.Vector3; mesh: string }[] = [];
  for (const mesh of near) {
    const positions = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
    const faces = index ? index.count / 3 : positions.count / 3;
    const instance = new THREE.Matrix4(), matrix = new THREE.Matrix4();
    mesh.updateWorldMatrix(true, false);
    for (let n = 0; n < mesh.count; n++) {
      mesh.getMatrixAt(n, instance); matrix.multiplyMatrices(mesh.matrixWorld, instance);
      if (Math.hypot(matrix.elements[12] - world.x, matrix.elements[14] - world.z) > 7) continue;
      for (let face = 0; face < faces; face++) {
        const vertices = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(positions, index ? index.getX(face * 3 + k) : face * 3 + k).applyMatrix4(matrix));
        const centre = vertices[0].clone().add(vertices[1]).add(vertices[2]).multiplyScalar(1 / 3);
        const distance = centre.distanceTo(camera.position);
        if (distance < 8 || distance > 50 || centre.y < heightAt(centre.x, centre.z) + 1) continue;
        if (terrainBlocksShot(camera.position, centre, heightAt)) continue;
        const hit = visibleRockHit(scene, camera.position, centre);
        if (!hit || !hit.object.name.startsWith('Chukar rim columns') || hit.distance > distance + .05) continue;
        candidates.push({ point: hit.point.clone(), mesh: hit.object.name });
      }
    }
  }
  candidates.sort((a, b) => b.point.y - a.point.y);
  for (const candidate of candidates.slice(0, 8)) {
    const direction = candidate.point.clone().sub(camera.position).normalize();
    const beyond = camera.position.clone().addScaledVector(direction, candidate.point.distanceTo(camera.position) + .5);
    if (terrainBlocksShot(camera.position, beyond, heightAt) || !view.env.blocksShot(camera.position, beyond)) continue;
    const seen = visibleRockHit(scene, camera.position, beyond);
    if (!seen || !seen.object.name.startsWith('Chukar rim columns')) continue;
    const farInRay = meshIntersected(far, camera.position, beyond);
    if (requireFarClear && farInRay) continue;
    for (let dy = .2; dy <= 2.5; dy += .1) {
      const clear = candidate.point.clone(); clear.y += dy;
      if (terrainBlocksShot(camera.position, clear, heightAt)) continue;
      if (view.env.blocksShot(camera.position, clear)) continue;
      if (visibleRockHit(scene, camera.position, clear)) continue;
      return { origin: camera.position.clone(), hit: candidate.point, beyond, clear, nearMesh: seen.object.name, farInRay };
    }
  }
  return null;
}

/** A horizontal tangent ray through the open air of a weathered rim gap,
 * staying below the nominal full rim face top. */
function findClearGap(view: View, module: ChukarRimModule): { origin: THREE.Vector3; target: THREE.Vector3; y: number } | null {
  const world = moduleWorld(module), tx = -module.ny, tz = module.nx;
  let terrainMax = -Infinity;
  for (let d = -2; d <= 2.001; d += .25) terrainMax = Math.max(terrainMax, heightAt(world.x + tx * d, world.z + tz * d));
  const limit = Math.min(module.top - .75, terrainMax + 2.5);
  for (let y = terrainMax + .15; y <= limit; y += .1) {
    const origin = new THREE.Vector3(world.x - tx * 2, y, world.z - tz * 2);
    const target = new THREE.Vector3(world.x + tx * 2, y, world.z + tz * 2);
    if (terrainBlocksShot(origin, target, heightAt)) continue;
    if (view.env.blocksShot(origin, target)) continue;
    if (visibleRockHit(view.scene, origin, target)) continue;
    return { origin, target, y };
  }
  return null;
}

function eligible(rim: ChukarRimModule['rim']): ChukarRimModule[] {
  return modules.filter(module => module.rim === rim && module.decay <= .15).slice(0, 8);
}

describe('Chukar visible-shot correspondence', () => {
  it.each(['high', 'lite'] as const)('pairs visible outcrop hits with clear air on upper and lower rims (%s)', async quality => {
    const lowerModules = eligible('lower-rim'), upperModules = eligible('upper-rim');
    const view = await openView(quality, eyeNear(lowerModules[0]));
    try {
      for (const [rim, list] of [['lower-rim', lowerModules], ['upper-rim', upperModules]] as const) {
        let pair: OutcropPair | null = null, pairModule: ChukarRimModule | null = null;
        for (const module of list) {
          moveView(view, eyeNear(module));
          pair = findOutcropPair(view, module);
          if (pair) { pairModule = module; break; }
        }
        expect(pair, `${quality} ${rim} visible near outcrop`).not.toBeNull();
        expect(pair!.nearMesh.startsWith('Chukar rim columns')).toBe(true);
        expect(terrainBlocksShot(pair!.origin, pair!.beyond, heightAt)).toBe(false);
        expect(view.env.blocksShot(pair!.origin, pair!.beyond)).toBe(true);
        expect(visibleRockHit(view.scene, pair!.origin, pair!.beyond)?.object.name).toMatch(/^Chukar rim columns/);
        expect(productBlocks(view, pair!.origin, pair!.beyond)).toBe(true);
        // Paired clear ray just above the same visible column's top.
        expect(terrainBlocksShot(pair!.origin, pair!.clear, heightAt)).toBe(false);
        expect(view.env.blocksShot(pair!.origin, pair!.clear)).toBe(false);
        expect(visibleRockHit(view.scene, pair!.origin, pair!.clear)).toBeNull();
        expect(productBlocks(view, pair!.origin, pair!.clear)).toBe(false);

        // Weathered gap rays: no visible rock, no product blockage, yet
        // still inside the nominal full-height rim face below module.top.
        let gap: ReturnType<typeof findClearGap> = null, gapModule: ChukarRimModule | null = null;
        const order = pairModule ? [pairModule, ...list.filter(m => m !== pairModule)] : list;
        for (const module of order) {
          if (module !== pairModule) moveView(view, eyeNear(module));
          gap = findClearGap(view, module);
          if (gap) { gapModule = module; break; }
        }
        expect(gap, `${quality} ${rim} weathered open-air gap`).not.toBeNull();
        expect(gap!.y).toBeLessThan(gapModule!.top - .75);
        expect(terrainBlocksShot(gap!.origin, gap!.target, heightAt)).toBe(false);
        expect(view.env.blocksShot(gap!.origin, gap!.target)).toBe(false);
        expect(visibleRockHit(view.scene, gap!.origin, gap!.target)).toBeNull();
        expect(productBlocks(view, gap!.origin, gap!.target)).toBe(false);
      }
    } finally {
      view.env.dispose(view.ctx);
    }
  }, 60_000);

  it.each(['high', 'lite'] as const)('keeps near/far rim LOD and real terrain shot blocking paired (%s)', async quality => {
    const lower = eligible('lower-rim'), upper = eligible('upper-rim'), first = lower[0];
    const view = await openView(quality, eyeNear(first));
    try {
      // Near LOD: a visible near column above the far shoulder blocks a shot.
      let pair: OutcropPair | null = null, pairModule: ChukarRimModule | null = null;
      for (const module of lower) {
        moveView(view, eyeNear(module));
        pair = findOutcropPair(view, module, true);
        if (pair) { pairModule = module; break; }
      }
      expect(pair, `${quality} near-only visible column`).not.toBeNull();
      expect(pair!.farInRay).toBe(false);
      expect(view.env.blocksShot(pair!.origin, pair!.beyond)).toBe(true);
      expect(visibleRockHit(view.scene, pair!.origin, pair!.beyond)?.object.name).toMatch(/^Chukar rim columns/);

      // Move the viewer outside near-instance range: the near column is no
      // longer rendered, so the same ray must clear and still match reality.
      const bounds = landscape.worldBounds(), centerX = (bounds.minX + bounds.maxX) / 2, centerZ = (bounds.minZ + bounds.maxZ) / 2;
      moveView(view, new THREE.Vector3(centerX, heightAt(centerX, centerZ) + 1.7, centerZ));
      const far = view.scene.getObjectByName('Chukar rim slabs (far)') as THREE.InstancedMesh;
      const nearAtModule = [0, 1, 2].some(v => {
        const mesh = view.scene.getObjectByName(`Chukar rim columns ${v}`) as THREE.InstancedMesh;
        const matrix = new THREE.Matrix4(), instance = new THREE.Matrix4(), world = moduleWorld(pairModule!);
        mesh.updateWorldMatrix(true, false);
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, instance); matrix.multiplyMatrices(mesh.matrixWorld, instance);
          if (Math.hypot(matrix.elements[12] - world.x, matrix.elements[14] - world.z) < 7) return true;
        }
        return false;
      });
      expect(nearAtModule).toBe(false);
      expect(view.env.blocksShot(pair!.origin, pair!.beyond)).toBe(false);
      expect(visibleRockHit(view.scene, pair!.origin, pair!.beyond)).toBeNull();
      expect(productBlocks(view, pair!.origin, pair!.beyond)).toBe(false);

      // Far LOD: an actual visible far-slab face still blocks.
      let farPair: { origin: THREE.Vector3; target: THREE.Vector3; before: THREE.Vector3 } | null = null;
      const world = moduleWorld(pairModule!), instance = new THREE.Matrix4(), matrix = new THREE.Matrix4();
      const positions = far.geometry.getAttribute('position'), index = far.geometry.index, faces = index ? index.count / 3 : positions.count / 3;
      far.updateWorldMatrix(true, false);
      for (let n = 0; n < far.count && !farPair; n++) {
        far.getMatrixAt(n, instance); matrix.multiplyMatrices(far.matrixWorld, instance);
        if (Math.hypot(matrix.elements[12] - world.x, matrix.elements[14] - world.z) > 7) continue;
        for (let face = 0; face < faces && !farPair; face++) {
          const vertices = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(positions, index ? index.getX(face * 3 + k) : face * 3 + k).applyMatrix4(matrix));
          const centre = vertices[0].clone().add(vertices[1]).add(vertices[2]).multiplyScalar(1 / 3);
          if (centre.y < heightAt(centre.x, centre.z) + .5) continue;
          const normal = vertices[1].clone().sub(vertices[0]).cross(vertices[2].clone().sub(vertices[0]));
          if (normal.length() < .001) continue;
          normal.normalize();
          const origin = centre.clone().addScaledVector(normal, .35), target = centre.clone().addScaledVector(normal, -.35);
          if (terrainBlocksShot(origin, target, heightAt)) continue;
          const seen = visibleRockHit(view.scene, origin, target);
          if (!seen || !seen.object.name.startsWith('Chukar rim slabs') || !view.env.blocksShot(origin, target)) continue;
          farPair = { origin, target, before: origin.clone().lerp(target, .15) };
        }
      }
      expect(farPair, `${quality} visible far slab face`).not.toBeNull();
      expect(terrainBlocksShot(farPair!.origin, farPair!.target, heightAt)).toBe(false);
      expect(view.env.blocksShot(farPair!.origin, farPair!.target)).toBe(true);
      expect(visibleRockHit(view.scene, farPair!.origin, farPair!.target)?.object.name).toMatch(/^Chukar rim slabs/);
      expect(productBlocks(view, farPair!.origin, farPair!.target)).toBe(true);
      expect(view.env.blocksShot(farPair!.origin, farPair!.before)).toBe(false);
      expect(visibleRockHit(view.scene, farPair!.origin, farPair!.before)).toBeNull();
      expect(productBlocks(view, farPair!.origin, farPair!.before)).toBe(false);

      // Real terrain blocks a wall-crossing shot between two above-ground
      // endpoints; raising both endpoints clears it without rimrock hits.
      for (const module of [lower[0], upper[0]]) {
        const centre = moduleWorld(module), nx = module.nx, nz = module.ny;
        const p0 = new THREE.Vector3(centre.x + nx * 10, 0, centre.z + nz * 10);
        const p1 = new THREE.Vector3(centre.x - nx * 10, 0, centre.z - nz * 10);
        p0.y = heightAt(p0.x, p0.z) + 1.7; p1.y = heightAt(p1.x, p1.z) + 1.7;
        expect(p0.y).toBeGreaterThan(heightAt(p0.x, p0.z) + .5);
        expect(p1.y).toBeGreaterThan(heightAt(p1.x, p1.z) + .5);
        expect(terrainBlocksShot(p0, p1, heightAt)).toBe(true);
        expect(productBlocks(view, p0, p1)).toBe(true);
        const highA = p0.clone(); highA.y += 20;
        const highB = p1.clone(); highB.y += 20;
        expect(terrainBlocksShot(highA, highB, heightAt)).toBe(false);
        expect(view.env.blocksShot(highA, highB)).toBe(false);
        expect(visibleRockHit(view.scene, highA, highB)).toBeNull();
        expect(productBlocks(view, highA, highB)).toBe(false);
      }
    } finally {
      view.env.dispose(view.ctx);
    }
  }, 60_000);
});
