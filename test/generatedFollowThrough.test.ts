import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MODELED_BREED_IDS } from '../src/game/dogCoats';
import { loosenHair, parseDogSculpt } from '../src/three/dogs/dogSculpt';
import { DEFAULT_DOG_STYLE } from '../src/three/dogs/dogStyle';
import { createCoatMotion, GeneratedHairSwing, HAIR_REGIONS } from '../src/three/dogs/generatedFollowThrough';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';
import { createGeneratedGsp, generatedCoatFor } from '../src/three/dogs/generatedGsp';
import { TAIL_JOINTS } from '../src/three/dogs/generatedSpine';

const file = (breed: string) => {
  const bytes = readFileSync(new URL(`../src/three/assets/dog-${breed}.bin`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const FOLLOWERS = TAIL_JOINTS.slice(1);

describe.each(MODELED_BREED_IDS)('the jointed %s', breed => {
  const sculpt = parseDogSculpt(file(breed));
  it.each(['high', 'lite'] as const)('spreads the %s skin along its back, tail and ears without moving it or parting a seam', detail => {
    const dog = createGeneratedGsp(detail, true, generatedCoatFor(breed, undefined), DEFAULT_DOG_STYLE[breed]);
    expect(dog.wearSculpt(sculpt)).toBe(true); dog.root.updateMatrixWorld(true); dog.skeleton.update();
    const { geometry } = dog.skin, at = geometry.getAttribute('position'), index = geometry.getAttribute('skinIndex').array, weight = geometry.getAttribute('skinWeight').array, p = new THREE.Vector3(), q = new THREE.Vector3();
    const held = new Map<string, number>(), names = dog.skeleton.bones.map(bone => bone.name); let moved = 0;
    for (let i = 0; i < at.count; i++) {
      let sum = 0; for (let k = 0; k < 4; k++) { sum += weight[i * 4 + k]; held.set(names[index[i * 4 + k]], (held.get(names[index[i * 4 + k]]) ?? 0) + weight[i * 4 + k]); }
      if (sum !== 255) throw new Error(`Weights at ${i} come to ${sum}`);
      moved = Math.max(moved, dog.skin.applyBoneTransform(i, p.fromBufferAttribute(at, i)).distanceTo(q.fromBufferAttribute(at, i)));
    }
    expect(moved).toBeLessThan(1e-6);
    for (const name of ['spine', 'loin', 'pelvis', ...TAIL_JOINTS, 'ear-left-tip', 'ear-right-tip']) expect(held.get(name) ?? 0, name).toBeGreaterThan(255 * (name.startsWith('tail') && breed === 'american-brittany' ? 7 : 10)); // A Brittany's tail is short.
    // Bent hard everywhere at once, points that share a place in the bind pose stay together.
    for (const name of ['spine', 'loin', 'pelvis']) dog.joints[name].rotation.set(-.18, .15, .05);
    for (const name of FOLLOWERS) dog.joints[name].rotation.set(.3, .3, 0);
    dog.root.updateMatrixWorld(true); dog.skeleton.update();
    const seen = new Map<string, THREE.Vector3>(); let parted = 0;
    for (let i = 0; i < at.count; i++) {
      const key = [at.getX(i), at.getY(i), at.getZ(i)].map(v => v.toFixed(6)).join(); dog.skin.applyBoneTransform(i, p.fromBufferAttribute(at, i));
      const other = seen.get(key); if (other) parted = Math.max(parted, other.distanceTo(p)); else seen.set(key, p.clone());
    }
    expect(parted).toBeLessThan(.003);
    dog.dispose();
  });

  it.each(['high', 'lite'] as const)('can be put on a %s dog already running in the field without throwing anything off its bones', detail => {
    // The file often arrives after the dog has set off. Dressed there or dressed at rest, it must come to the same dog.
    const at = (early: boolean) => {
      const motion = new GeneratedFieldMotion(detail, () => 6, () => 0, generatedCoatFor(breed, undefined), DEFAULT_DOG_STYLE[breed]); if (early) expect(motion.asset.wearSculpt(sculpt)).toBe(true);
      for (let i = 1; i <= 40; i++) motion.update(120, 40 + i * .08, 0, 1 / 60, true, false, undefined, undefined, 4.8);
      if (!early) expect(motion.asset.wearSculpt(sculpt)).toBe(true);
      motion.asset.root.updateMatrixWorld(true); motion.asset.skeleton.update(); const places: THREE.Vector3[] = [];
      motion.asset.root.traverse(o => { if (!(o instanceof THREE.SkinnedMesh)) return; const position = o.geometry.getAttribute('position'); for (let i = 0; i < position.count; i += 97) places.push(o.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(position, i)).applyMatrix4(o.matrixWorld)); });
      const root = motion.asset.root.position.clone(); motion.dispose(); return { places, root };
    };
    const early = at(true), late = at(false); expect(late.places.length).toBe(early.places.length); expect(late.places.length).toBeGreaterThan(50);
    for (const [i, place] of late.places.entries()) { expect(place.distanceTo(early.places[i])).toBeLessThan(.03); expect(place.distanceTo(late.root)).toBeLessThan(1.4); }
  });

  it('knows which hair hangs, and what carries it', () => {
    loosenHair(sculpt, 'lite');
    // Hair is sculpted into the skin, laid over it in ribbons, or both.
    const { geometry, cards } = sculpt.levels.lite, regions = new Set<number>(); let loose = 0;
    for (const hair of [geometry, cards]) {
      if (!hair) continue;
      const surface = hair.getAttribute('coatSurface').array, shade = hair.getAttribute('coatShade').array;
      for (let i = 0; i < surface.length / 4; i++) {
        if (surface[i * 4 + 3] < 128) { expect(shade[i * 4 + 1]).toBe(0); continue; }
        // Only hair that hangs loose is asked what carries it.
        if (shade[i * 4 + 1]) expect(shade[i * 4 + 2]).toBeLessThan(HAIR_REGIONS.length);
        if (shade[i * 4 + 1] > 100) { loose++; regions.add(shade[i * 4 + 2]); }
      }
    }
    if (['gsp', 'english-pointer', 'vizsla'].includes(breed)) expect(loose).toBe(0);
    else { expect(loose).toBeGreaterThan(60); expect(regions.has(breed === 'griffon' ? 1 : 6)).toBe(true); }
  });
});

/** Gallop, turn, slow, stop and point; reports every frame. */
function outing(rate: number, onFrame: (motion: GeneratedFieldMotion, t: number) => void, coat: 'liver-white' | 'orange-belton' = 'orange-belton') {
  const motion = new GeneratedFieldMotion('lite', () => 0, () => 0, coat), dt = 1 / rate; let x = 0, z = 0, yaw = 0;
  for (let f = 0; f < 6 * rate; f++) {
    const t = f * dt, speed = t < 1 ? 1 + 5 * t : t < 3 ? 6 : Math.max(0, 6 - (t - 3) * 8), point = t > 4;
    yaw += (t > 1.5 && t < 2.5 ? 1.5 : 0) * dt; x += Math.sin(yaw) * speed * dt; z += Math.cos(yaw) * speed * dt;
    motion.update(x, z, yaw, dt, speed > .06 && !point, point, undefined, undefined, speed); onFrame(motion, t);
  }
  return motion;
}

describe('follow-through', () => {
  it('bends the back at every link, most of it in the gallop, and never the ribcage\'s own share alone', () => {
    const most = { spine: 0, loin: 0, pelvis: 0 };
    outing(60, motion => { for (const name of Object.keys(most) as (keyof typeof most)[]) most[name] = Math.max(most[name], Math.abs(motion.asset.joints[name].rotation.x)); }).dispose();
    expect(most.spine).toBeGreaterThan(.09); expect(most.loin).toBeGreaterThan(most.spine); expect(most.pelvis).toBeGreaterThan(.11);
  });

  it('lets the tail trail and whip on the run, then stand still on point', () => {
    let run = 0, still = 0; const last = new THREE.Quaternion(); let first = true;
    outing(60, (motion, t) => {
      const bend = FOLLOWERS.reduce((sum, name) => sum + 2 * Math.acos(Math.min(1, motion.asset.joints[name].quaternion.w)), 0);
      if (t > 1 && t < 3) run = Math.max(run, bend);
      if (t > 5.2) { const tip = motion.asset.joints['tail-4'].getWorldQuaternion(new THREE.Quaternion()); if (!first) still = Math.max(still, tip.angleTo(last)); last.copy(tip); first = false; expect(bend).toBeLessThan(.08); }
    }).dispose();
    expect(run).toBeGreaterThan(.3); expect(run).toBeLessThan(1.5);
    expect(still).toBeLessThan(.012);
  });

  it.each([30, 60, 144])('never snaps a joint through starts, turns, stops and the point at %s frames a second', rate => {
    const before = new Map<string, THREE.Quaternion>(), worst = { trunk: 0, tail: 0 };
    outing(rate, motion => {
      for (const joint of ['body', 'spine', 'loin', 'pelvis', 'neck', 'head', ...FOLLOWERS]) {
        const now = motion.asset.joints[joint].quaternion, was = before.get(joint), part = joint.startsWith('tail') ? 'tail' : 'trunk';
        if (was) { worst[part] = Math.max(worst[part], was.angleTo(now) * rate); was.copy(now); } else before.set(joint, now.clone());
      }
    }).dispose();
    // Radians a second: a whipping tail is the fastest thing on a dog.
    expect(worst.trunk).toBeLessThan(9); expect(worst.tail).toBeLessThan(18);
  });

  it('looks the same whatever the frame rate', () => {
    const tips = [60, 144].map(rate => { const out: number[] = []; outing(rate, (motion, t) => { if (t > 2.6 && t < 2.6 + 1 / rate) out.push(...motion.asset.joints['tail-4'].getWorldPosition(new THREE.Vector3()).toArray()); }).dispose(); return out.slice(0, 3); });
    expect(Math.hypot(...tips[0].map((v, i) => v - tips[1][i]))).toBeLessThan(.12);
  });

  it('swings hanging hair within its length, brings it to rest, and is not flung by a relocation', () => {
    const dog = createGeneratedGsp('lite', true, 'orange-belton'), hair = new GeneratedHairSwing(), out = createCoatMotion(), longest = () => Math.max(...out.swing.value.map(v => v.length()));
    let most = 0;
    for (let f = 0; f < 120; f++) { dog.root.position.z += 6 / 60; dog.setLocomotion('gallop', f / 18); hair.update(dog.joints, dog.root, out, 1 / 60, f === 0); most = Math.max(most, longest()); }
    expect(most).toBeGreaterThan(.01); expect(most).toBeLessThan(.0341);
    // It streams back behind the run.
    expect(out.swing.value[0].z).toBeLessThan(0);
    dog.setPose('stand'); for (let f = 0; f < 120; f++) hair.update(dog.joints, dog.root, out, 1 / 60);
    expect(longest()).toBeLessThan(1e-4);
    dog.root.position.x += 40; dog.root.updateMatrixWorld(true); hair.update(dog.joints, dog.root, out, 1 / 60);
    expect(longest()).toBeLessThan(1e-4);
    dog.dispose();
  });

  it('works the flanks hard after a run and quietly at rest', () => {
    let blown = 0, rested = 0;
    const fresh = new GeneratedFieldMotion('lite', () => 0); let z = 0;
    for (let f = 0; f < 240; f++) { fresh.update(0, 0, 0, 1 / 60, false, false); rested = Math.max(rested, Math.abs(fresh.vitality.flank)); }
    for (let f = 0; f < 300; f++) { z += .1; fresh.update(0, z, 0, 1 / 60, true, false, undefined, undefined, 6); }
    for (let f = 0; f < 60; f++) { fresh.update(0, z, 0, 1 / 60, false, true); blown = Math.max(blown, Math.abs(fresh.vitality.flank)); }
    expect(blown).toBeGreaterThan(rested * 2); fresh.dispose();
  });
});

describe('taking a bird', () => {
  it('bows to it instead of stretching its neck, and rises again without a jump', () => {
    for (const slope of [-.15, 0, .3]) for (const distance of [.52, .65]) {
      const motion = new GeneratedFieldMotion('lite', (_x, z) => slope * z), rest = motion.asset.joints.neck.position.clone(), target = { x: 0, y: slope * distance + .06, z: distance };
      for (let f = 0; f < 45; f++) motion.update(0, 0, 0, 1 / 60, false, false);
      const shoulder = () => motion.asset.joints['front-left'].getWorldPosition(new THREE.Vector3()).y, hip = () => motion.asset.joints['hind-left'].getWorldPosition(new THREE.Vector3()).y, before = [shoulder(), hip()];
      for (let f = 1; f <= 42; f++) { motion.update(0, 0, 0, 1 / 60, false, false, { stage: 'pickup', holdMs: f * 1000 / 60, target }); expect(motion.asset.joints.neck.position.distanceTo(rest)).toBeLessThan(.05); }
      expect(before[0] - shoulder()).toBeGreaterThan(slope > 0 ? .05 : .10); expect(before[0] - shoulder()).toBeGreaterThan(before[1] - hip() + .02);
      const last = motion.asset.joints.head.getWorldPosition(new THREE.Vector3());
      for (let f = 0; f < 40; f++) { motion.update(0, 0, 0, 1 / 60, false, false, { stage: 'carry', holdMs: 0 }); const now = motion.asset.joints.head.getWorldPosition(new THREE.Vector3()); expect(now.distanceTo(last)).toBeLessThan(.09); last.copy(now); }
      motion.dispose();
    }
  });

  it.each(MODELED_BREED_IDS)('keeps the corner of the %s\'s lips together with its mouth open', breed => {
    const dog = createGeneratedGsp('high', true, generatedCoatFor(breed, undefined), DEFAULT_DOG_STYLE[breed]); dog.wearSculpt(parseDogSculpt(file(breed)));
    const { geometry } = dog.skin, at = geometry.getAttribute('position'), index = geometry.getAttribute('skinIndex').array, weight = geometry.getAttribute('skinWeight').array, jaw = dog.skeleton.bones.indexOf(dog.joints.jaw);
    dog.joints.jaw.rotation.x = .6; dog.root.updateMatrixWorld(true); dog.skeleton.update();
    // The part of the jaw's swing each band of the mouth takes, front and back.
    const share = (low: number, high: number) => { let shared = 0; for (let i = 0; i < at.count; i++) { const z = (at.getZ(i) - .33125) / 1.15; if (z < low || z > high) continue; for (let k = 0; k < 4; k++) if (index[i * 4 + k] === jaw && weight[i * 4 + k] > 60 && weight[i * 4 + k] < 195) shared++; } return shared; };
    expect(share(.03, .08)).toBeGreaterThan(80); expect(share(.115, .2)).toBe(0);
    dog.dispose();
  });
});
