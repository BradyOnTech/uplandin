import * as THREE from 'three';
import type { ModeledBreedId } from '../../game/dogCoats';

/**
 * A panting dog's tongue. The sculpted mouth has one lying in the jaw; this is
 * the part that comes out over the front teeth and hangs, longer the hotter
 * the dog, lifting with each breath and lolling to one side.
 *
 * It is a small strip of its own on the dog's skeleton, wearing the coat's own
 * material (which knows a wet mouth), drawn only while it is out.
 */
const RINGS = 18, AROUND = 12;
/** In the jaw's frame (height, reach): where it rises out of the sculpted tongue, and where it clears the front teeth and the lip. */
const ROOT = new THREE.Vector3(0, -.0290, .072), LIP: Record<ModeledBreedId, readonly [number, number]> = { gsp: [-.0225, .1310], 'english-setter': [-.0225, .1465], griffon: [-.0225, .1410], 'english-cocker': [-.0225, .1250], 'english-pointer': [-.0225, .1385], vizsla: [-.0225, .1325], 'american-brittany': [-.0225, .1225] };

export interface DogTongue {
  readonly mesh: THREE.SkinnedMesh;
  /** `out` 0..1; `breath` its beat (rad); `down` the way it hangs, in the jaw's frame. */
  update(out: number, breath: number, down: THREE.Vector3): void;
  dispose(): void;
}

export function createTongue(breed: ModeledBreedId, jaw: THREE.Bone, jawIndex: number, skeleton: THREE.Skeleton, material: THREE.Material, skin: THREE.SkinnedMesh, reach: (z: number) => number = z => z): DogTongue {
  const count = (RINGS + 1) * AROUND + 2, position = new Float32Array(count * 3), normal = new Float32Array(count * 3), index: number[] = [];
  for (let r = 0; r < RINGS; r++) for (let k = 0; k < AROUND; k++) {
    const a = r * AROUND + k, b = r * AROUND + (k + 1) % AROUND; index.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
  }
  const back = count - 2, tip = count - 1;
  for (let k = 0; k < AROUND; k++) { const n = (k + 1) % AROUND; index.push(back, n, k, tip, RINGS * AROUND + k, RINGS * AROUND + n); }
  const geometry = new THREE.BufferGeometry(), fill = (size: number, ...value: number[]) => { const a = new Float32Array(count * size); for (let i = 0; i < a.length; i++) a[i] = value[i % size]; return new THREE.BufferAttribute(a, size); };
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('coatBind', geometry.getAttribute('position'));
  // Wet mouth all over; no hair, no relief (a corner of the atlas is always blank).
  geometry.setAttribute('coatLie', fill(3, 0, 0, 1)); geometry.setAttribute('coatSurface', fill(4, 0, 0, 1, 0)); geometry.setAttribute('coatShade', fill(4, .95, 0, 0, 0));
  geometry.setAttribute('coatTangent', fill(4, 1, 0, 0, 1)); geometry.setAttribute('coatUv', fill(2, .0004, .0004));
  geometry.setAttribute('skinWeight', fill(4, 1, 0, 0, 0)); geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(count * 4).map((_, i) => i % 4 ? 0 : jawIndex), 4));
  geometry.setIndex(index);
  const mesh = new THREE.SkinnedMesh(geometry, material); mesh.name = 'dog-tongue'; mesh.visible = false; mesh.castShadow = false;
  mesh.bind(skeleton, skin.bindMatrix); mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-.8, -.4, -1), new THREE.Vector3(.8, 1.3, 1)); mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .4, 0), 1.6);
  // The strip is worked out in the jaw's own frame; its bind pose puts that in the dog's.
  const inverse = skeleton.boneInverses[jawIndex], home = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(inverse).invert());
  const lipY = LIP[breed][0], lipZ = reach(LIP[breed][1]), at = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), hang = new THREE.Vector3(), forward = new THREE.Vector3(), v = new THREE.Vector3();
  let shown = -1;
  return {
    mesh,
    update(out, breath, down) {
      mesh.visible = out > .03;
      if (!mesh.visible) { shown = -1; return; }
      const lift = .5 + .5 * Math.sin(breath), long = THREE.MathUtils.lerp(.010, .060, out) * (1 + .10 * lift);
      if (Math.abs(shown - out * 7 - lift) < 1e-4) return; shown = out * 7 + lift;
      const floor = Math.hypot(lipY - ROOT.y, lipZ - ROOT.z), total = floor + long;
      // It lolls off to one side and curls a little at its end.
      hang.copy(down).addScaledVector(v.set(1, 0, 0), .30 * out).normalize(); forward.set(0, lipY - ROOT.y, lipZ - ROOT.z).normalize();
      at.copy(ROOT);
      for (let r = 0; r <= RINGS; r++) {
        // Rings crowd toward the end, which is round.
        const s = total * Math.sin(r / RINGS * Math.PI / 2), step = r ? s - total * Math.sin((r - 1) / RINGS * Math.PI / 2) : 0, over = THREE.MathUtils.smoothstep(s, floor - .006, floor + .018);
        way.copy(forward).lerp(hang, over * .97).addScaledVector(v.set(0, 0, 1), over * (.10 + .10 * lift) * THREE.MathUtils.smoothstep(s, floor + .01, total)).normalize();
        at.addScaledVector(way, step);
        side.set(1, 0, 0).addScaledVector(way, -way.x).normalize(); up.crossVectors(way, side).normalize();
        const past = Math.max(0, (s - floor) / long), wide = (.0118 + .0042 * THREE.MathUtils.smoothstep(past, 0, .5)) * Math.sqrt(Math.max(0, 1 - Math.pow(past, 5))) + .0004, thick = .0036 * (1 - .35 * past) * Math.min(1, wide / .009);
        for (let k = 0; k < AROUND; k++) {
          const a = k / AROUND * Math.PI * 2, c = Math.cos(a), h = Math.sin(a), i = (r * AROUND + k) * 3;
          // A groove down its middle, its edges turned up a little.
          const groove = h > 0 ? -.0016 * Math.exp(-((c / .28) ** 2)) * (1 - past * .6) : 0, cup = .0022 * c * c;
          position[i] = home.x + at.x + side.x * c * wide + up.x * (h * thick + groove + cup); position[i + 1] = home.y + at.y + side.y * c * wide + up.y * (h * thick + groove + cup); position[i + 2] = home.z + at.z + side.z * c * wide + up.z * (h * thick + groove + cup);
          v.copy(side).multiplyScalar(c * thick / wide - (h > 0 ? c * .5 : 0)).addScaledVector(up, h).normalize(); normal[i] = v.x; normal[i + 1] = v.y; normal[i + 2] = v.z;
        }
        if (r === 0) { position.set([home.x + at.x, home.y + at.y, home.z + at.z], back * 3); normal.set([-way.x, -way.y, -way.z], back * 3); }
        if (r === RINGS) { position.set([home.x + at.x, home.y + at.y, home.z + at.z], tip * 3); normal.set([way.x, way.y, way.z], tip * 3); }
      }
      geometry.getAttribute('position').needsUpdate = true; geometry.getAttribute('normal').needsUpdate = true;
    },
    dispose() { geometry.dispose(); mesh.removeFromParent(); },
  };
}
