import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFalconryGlove, createGoshawk } from '../src/three/assets/goshawk';
import { buildPlainsTree, buildRedCedar, cedarFronds, leafSprays, roundCrown } from '../src/three/assets/plainsTree';
import { NearSprays } from '../src/three/subsystems/nearSprays';

const triangles = (g: THREE.BufferGeometry) => (g.index?.count ?? g.attributes.position.count) / 3;
function sound(g: THREE.BufferGeometry): void {
  for (const name of Object.keys(g.attributes)) expect(Array.from(g.attributes[name].array).every(Number.isFinite), name).toBe(true);
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i += 7) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 2);
}
function census(root: THREE.Object3D): { meshes: number; tris: number } {
  let meshes = 0, tris = 0;
  root.traverse(o => { if (o instanceof THREE.Mesh) { meshes++; tris += triangles(o.geometry); sound(o.geometry); } });
  return { meshes, tris };
}

describe('the hawk and the fist', () => {
  it('stays a light model with sound surfaces', () => {
    const hawk = createGoshawk(), { meshes, tris } = census(hawk.root);
    expect(meshes).toBeLessThanOrEqual(18); expect(tris).toBeLessThan(40_000);
    hawk.dispose();
  });
  it('stands on the glove and keeps its size on the fist', () => {
    const hawk = createGoshawk(), glove = createFalconryGlove();
    for (let i = 0; i < 60; i++) hawk.pose(i / 60, false, false, 0, 1 / 60);
    const box = new THREE.Box3().setFromObject(hawk.root), size = box.getSize(new THREE.Vector3());
    expect(size.y).toBeGreaterThan(.45); expect(size.y).toBeLessThan(.75);
    // The top of the hand is where the feet are, not above the ankles nor below the toes.
    const down = new THREE.Raycaster(new THREE.Vector3(0, .5, 0), new THREE.Vector3(0, -1, 0)), hit = down.intersectObject(glove.root, true)[0];
    expect(hit.point.y).toBeGreaterThan(.015); expect(hit.point.y).toBeLessThan(.045);
    const { meshes, tris } = census(glove.root);
    expect(meshes).toBe(3); expect(tris).toBeLessThan(12_000);
    hawk.dispose(); glove.dispose();
  });
});

describe('trees beside the eye', () => {
  const tree = () => { const t = buildPlainsTree('elm', 11); roundCrown(t); return t; };
  it('knows the mass each crown face belongs to', () => {
    const t = tree(), at = t.foliage.attributes.massAt;
    expect(at.count).toBe(t.foliage.attributes.position.count); sound(t.foliage);
  });
  it('grows leaves that repeat and stay in budget', () => {
    const a = leafSprays(tree(), 5, 10, 46, .36), b = leafSprays(tree(), 5, 10, 46, .36);
    sound(a); expect(a.attributes.sprayRoot.count).toBe(a.attributes.position.count);
    expect(Array.from(a.attributes.position.array)).toEqual(Array.from(b.attributes.position.array));
    expect(triangles(a)).toBeGreaterThan(300); expect(triangles(a)).toBeLessThan(8_000);
  });
  it('clothes a cedar in fronds that stay on its spire', () => {
    const spire = buildRedCedar(21), fronds = cedarFronds(21, 640);
    sound(spire); sound(fronds);
    expect(spire.attributes.sprayRoot.count).toBe(spire.attributes.position.count);
    expect(triangles(spire)).toBeLessThan(700); expect(triangles(fronds)).toBe(640 * 5);
    const p = fronds.attributes.position;
    for (let i = 0; i < p.count; i++) { expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThan(1.7); expect(p.getY(i)).toBeLessThan(1.15); expect(p.getY(i)).toBeGreaterThan(-.1); }
  });
  it('draws only the trees near the eye, and refills as it moves', () => {
    const trees = Array.from({ length: 20 }, (_, i) => new THREE.Matrix4().makeTranslation(i * 10, 0, 0));
    const near = new NearSprays(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), trees, 22, 'test');
    expect(near.mesh.visible).toBe(false);
    near.update(new THREE.Vector3(0, 1.6, 0)); expect(near.mesh.count).toBe(3); expect(near.mesh.visible).toBe(true);
    near.update(new THREE.Vector3(1, 1.6, 0)); expect(near.mesh.count).toBe(3);
    near.update(new THREE.Vector3(100, 1.6, 0)); expect(near.mesh.count).toBe(5);
    near.update(new THREE.Vector3(900, 1.6, 0)); expect(near.mesh.visible).toBe(false);
  });
});
