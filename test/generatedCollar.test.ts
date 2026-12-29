import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGeneratedGsp } from '../src/three/dogs/generatedGsp';
import { BLAZE_ORANGE, CollarBell } from '../src/three/dogs/generatedCollar';

/** Skinned (posed) vertex positions of a mesh on the CPU. */
function skinned(mesh: THREE.SkinnedMesh): THREE.Vector3[] {
  mesh.skeleton.update();
  const position = mesh.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(position, i)));
}

/** Farthest any collar vertex sits from the skin surface (its triangles). */
function worstGap(collar: THREE.Vector3[], skin: THREE.Triangle[]): number {
  const closest = new THREE.Vector3();
  return collar.reduce((worst, c) => Math.max(worst,
    skin.reduce((best, triangle) => Math.min(best, triangle.closestPointToPoint(c, closest).distanceTo(c)), Infinity)), 0);
}

const BREEDS = [['gsp', 'liver-white'], ['english-setter', 'orange-belton'], ['griffon', 'steel-gray']] as const;

describe('the field collar', () => {
  for (const [breed, coat] of BREEDS) for (const detail of ['high', 'lite'] as const) it(`fits a ${detail} ${breed} and rides its neck`, () => {
    const dog = createGeneratedGsp(detail, false, coat);
    try {
      expect(dog.root.userData.breedId).toBe(breed);
      // The body keeps its single skin and material; the collar is its own band.
      expect(dog.stats.meshes).toBe(1); expect(dog.stats.materials).toBe(1);
      expect(dog.collarStats.triangles).toBeGreaterThan(0);
      expect(dog.collarStats.triangles).toBeLessThanOrEqual(200);
      expect(dog.collar.skeleton).toBe(dog.skeleton);
      expect((dog.collar.material as THREE.MeshLambertMaterial).color.getHex()).toBe(BLAZE_ORANGE);

      // Snug on the neck standing, and still snug with the head right down
      // at a pickup: the band follows the skin rather than floating off it.
      // Neck skin triangles are chosen by bind position, so it is the same skin in every pose.
      const bind = dog.skin.geometry.getAttribute('position'), neckTriangles: number[] = [];
      const inNeck = (i: number) => bind.getZ(i) > .2 && bind.getZ(i) < .45 && bind.getY(i) > .5;
      for (let i = 0; i + 2 < bind.count; i += 3) if (inNeck(i) && inNeck(i + 1) && inNeck(i + 2)) neckTriangles.push(i);
      const neckSkin = () => { const posed = skinned(dog.skin); return neckTriangles.map(i => new THREE.Triangle(posed[i], posed[i + 1], posed[i + 2])); };
      dog.setPose('stand'); dog.root.updateMatrixWorld(true);
      expect(worstGap(skinned(dog.collar), neckSkin())).toBeLessThan(.015);
      dog.joints.neck.rotation.x += 1.25; dog.root.updateMatrixWorld(true);
      expect(worstGap(skinned(dog.collar), neckSkin())).toBeLessThan(.015);
    } finally { dog.dispose(); }
  });

  for (const [breed, coat] of BREEDS) for (const look of ['smooth', 'faceted'] as const) it(`keeps the ${look} ${breed} collar clear of the hanging ears`, () => {
    const dog = createGeneratedGsp('high', false, coat, look);
    try {
      const geo = dog.skin.geometry, pos = geo.getAttribute('position'), idx = geo.getAttribute('skinIndex'), wt = geo.getAttribute('skinWeight');
      const earBones = ['ear-left', 'ear-right'].map(name => dog.skeleton.bones.indexOf(dog.joints[name]));
      const earAt = new Int8Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        let l = 0, r = 0;
        for (let c = 0; c < 4; c++) {
          if (idx.array[i * 4 + c] === earBones[0]) l += wt.array[i * 4 + c];
          else if (idx.array[i * 4 + c] === earBones[1]) r += wt.array[i * 4 + c];
        }
        if (Math.max(l, r) > .5) earAt[i] = r >= l ? 1 : -1;
      }
      const earTris: number[][] = [], collarTris: number[][] = [];
      for (let t = 0; t < pos.count; t += 3) if (earAt[t] && earAt[t] === earAt[t + 1] && earAt[t + 1] === earAt[t + 2]) earTris.push([t, t + 1, t + 2]);
      const index = dog.collar.geometry.index!;
      for (let i = 0; i < index.count; i += 3) collarTris.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
      const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), dir = new THREE.Vector3(), h = new THREE.Vector3(), s = new THREE.Vector3(), qv = new THREE.Vector3();
      const edgeHits = (p: THREE.Vector3, q: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
        e1.subVectors(b, a); e2.subVectors(c, a); dir.subVectors(q, p); h.crossVectors(dir, e2);
        const det = e1.dot(h); if (Math.abs(det) < 1e-10) return false;
        const inv = 1 / det; s.subVectors(p, a); const u = inv * s.dot(h); if (u < 0 || u > 1) return false;
        qv.crossVectors(s, e1); const v = inv * dir.dot(qv); if (v < 0 || u + v > 1) return false;
        const t = inv * e2.dot(qv); return t >= -1e-6 && t <= 1 + 1e-6;
      };
      const crosses = (a: THREE.Vector3[], b: THREE.Vector3[]) =>
        edgeHits(a[0], a[1], b[0], b[1], b[2]) || edgeHits(a[1], a[2], b[0], b[1], b[2]) || edgeHits(a[2], a[0], b[0], b[1], b[2])
        || edgeHits(b[0], b[1], a[0], a[1], a[2]) || edgeHits(b[1], b[2], a[0], a[1], a[2]) || edgeHits(b[2], b[0], a[0], a[1], a[2]);
      for (const pose of ['stand', 'point'] as const) {
        dog.setPose(pose); dog.root.updateMatrixWorld(true); dog.skeleton.update();
        const skin = skinned(dog.skin), collar = skinned(dog.collar);
        const ears = earTris.map(t => { const pts = t.map(i => skin[i]); return { pts, box: new THREE.Box3().setFromPoints(pts) }; });
        let overlaps = 0;
        for (const t of collarTris) {
          const pts = t.map(i => collar[i]), box = new THREE.Box3().setFromPoints(pts);
          for (const ear of ears) if (box.intersectsBox(ear.box) && crosses(pts, ear.pts)) { overlaps++; break; }
        }
        expect(overlaps).toBe(0);
      }
    } finally { dog.dispose(); }
  });
});

describe('the bell', () => {
  const rig = () => { const neck = new THREE.Bone(), bell = new THREE.Object3D(); bell.position.set(0, -.1, 0); neck.add(bell); return { neck, bell, swing: new CollarBell() }; };
  const lean = (bell: THREE.Object3D) => { const down = new THREE.Vector3(0, -1, 0).applyQuaternion(bell.getWorldQuaternion(new THREE.Quaternion())); return Math.atan2(down.z, -down.y); };
  it('hangs plumb whichever way the neck is carried', () => {
    const { neck, bell, swing } = rig(); neck.rotation.x = 1.1;
    for (let i = 0; i < 180; i++) { neck.updateMatrixWorld(true); swing.update(bell, 1 / 60, i === 0); }
    expect(Math.abs(lean(bell))).toBeLessThan(.02);
  });
  it('is left behind when the dog drives off, and comes to rest again', () => {
    for (const rate of [30, 60, 144]) {
      const { neck, bell, swing } = rig(); let back = 0;
      for (let i = 0; i < rate * 4; i++) { const t = i / rate; neck.position.z = t < 1 ? 0 : t < 1.5 ? 6 * (t - 1) ** 2 : 1.5 + 6 * (t - 1.5); swing.update(bell, 1 / rate, i === 0); back = Math.min(back, lean(bell)); }
      expect(back, `${rate} fps`).toBeLessThan(-.4); expect(back, `${rate} fps`).toBeGreaterThan(-2.2); expect(Math.abs(lean(bell)), `${rate} fps`).toBeLessThan(.05);
    }
  });
});
