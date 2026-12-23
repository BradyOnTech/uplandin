import * as THREE from 'three';
import { expect, it } from 'vitest';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';

const VARIANTS = [
  ['liver-white', 'smooth'],
  ['orange-belton', 'faceted'],
  ['steel-gray', 'faceted'],
] as const;

it.each(VARIANTS)('offers and gives cleanly on flat and sloping ground (%s)', (coat, look) => {
  for (const slope of [-.16, 0, .16]) {
    const ground = (_x: number, z: number) => slope * z;
    const motion = new GeneratedFieldMotion('lite', ground, () => 0, coat, look);
    let z = 0;
    for (let f = 0; f < 75; f++) {
      z += 3.2 / 60;
      motion.update(0, z, 0, 1 / 60, true, false, { stage: 'carry', holdMs: 0, speciesId: 'chukar' });
    }
    // The dog squares up and plants before the 900 ms offer begins.
    for (let f = 0; f < 60; f++) motion.update(0, z, 0, 1 / 60, false, false, { stage: 'carry', holdMs: 0, speciesId: 'chukar' });
    const planted = motion.contactSnapshot().map(foot => new THREE.Vector3(...foot.actual));
    const mouth = () => motion.asset.joints.head.localToWorld(motion.mouthMotion.grip.clone());
    const carryMouth = mouth();
    let highest = carryMouth.y;
    for (let f = 1; f <= 54; f++) {
      motion.update(0, z, 0, 1 / 60, false, false, { stage: 'deliver', holdMs: f * 1000 / 60, speciesId: 'chukar' });
      highest = Math.max(highest, mouth().y);
      expect(motion.clamped).toBe(0);
      motion.contactSnapshot().forEach((foot, i) => {
        expect(new THREE.Vector3(...foot.actual).distanceTo(planted[i])).toBeLessThan(.002);
        if (foot.locked && !foot.step) expect(Math.abs(foot.groundGap)).toBeLessThan(.0002);
      });
    }
    // The offer lifts the bird visibly above the carried height and the give
    // lowers the head slightly toward the hand; neither moves the paws.
    expect(highest).toBeGreaterThan(carryMouth.y + .03);
    expect(mouth().y).toBeGreaterThan(carryMouth.y - .02);
    for (let f = 0; f < 60; f++) {
      const pace = 2 * THREE.MathUtils.smoothstep(f, 0, 24);
      z += pace / 60;
      motion.update(0, z, 0, 1 / 60, pace > .03, false);
      motion.contactSnapshot().forEach(foot => {
        if (foot.locked && !foot.step) expect(Math.abs(foot.groundGap)).toBeLessThan(.002);
      });
      // Let the first stride reorganize the square stand; after that every
      // trot frame is clamp-free and the head stays clear of the slope.
      if (f > 36) {
        expect(motion.clamped, `${coat} slope ${slope} release frame ${f}`).toBe(0);
        expect(mouth().y - ground(0, z)).toBeGreaterThan(.25);
      }
    }
    motion.dispose();
  }
});

it('shakes off the give without reduced motion and settles quietly with it', () => {
  const run = (reduced: boolean) => {
    const motion = new GeneratedFieldMotion('lite', () => 0, () => 0, 'liver-white', 'smooth', undefined, reduced);
    for (let f = 0; f < 18; f++) motion.update(0, f * .03, 0, 1 / 60, true, false, { stage: 'carry', holdMs: 0 });
    for (let f = 1; f <= 54; f++) motion.update(0, .54, 0, 1 / 60, false, false, { stage: 'deliver', holdMs: f * 1000 / 60 });
    const headYaw: number[] = [];
    for (let f = 0; f < 70; f++) {
      motion.update(0, .54 + (f + 1) * .02, 0, 1 / 60, true, false);
      headYaw.push(motion.asset.joints.head.rotation.y);
    }
    motion.dispose();
    return headYaw;
  };
  const full = run(false), calm = run(true);
  let peak = 0;
  for (let i = 0; i < 22; i++) peak = Math.max(peak, Math.abs(full[i] - calm[i]));
  expect(peak).toBeGreaterThan(.015);
  // Once the half-second settle is over, both editions carry the same head.
  for (let i = 55; i < 70; i++) expect(Math.abs(full[i] - calm[i])).toBeLessThan(.003);
});
