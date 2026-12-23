import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Dog } from '../src/game/dog';
import { getBreed } from '../src/game/breeds';
import { getArea, getDropPoint } from '../src/game/areas';
import type { Ctx } from '../src/three/engine';
import { GeneratedDogSystem } from '../src/three/subsystems/generatedDog';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  vi.stubGlobal('window', {});
  const area = getArea('quail-fields');
  const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed('gsp'), level: 8, ageMult: 1 }, () => .25);
  dog.heading = Math.PI / 2;
  const at = { x: 0, z: 0 };
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .05, 100);
  camera.position.set(.65, 1.08, 2.3); camera.lookAt(0, .55, 0); camera.updateMatrixWorld(true);
  const hunt = {
    areaConfig: () => area, dropPoint: () => getDropPoint(area), dog: () => dog, dogCount: () => 1,
    dogRenderWorld: (_: number, out: { x: number; z: number }) => Object.assign(out, at),
    dogRenderHeading: () => dog.heading, dogRenderTravelHeading: () => dog.heading,
    huntState: () => ({ birds: [{ id: 1, speciesId: 'bobwhite', state: 'retrieved' }] }), coverPatches: () => [],
  };
  const birds = { markingTarget: () => false, groundedTarget: () => false };
  const ctx = { scene: new THREE.Scene(), camera, quality: 'lite', fixedAlpha: 1, paused: false,
    events: new EventTarget(), timeOfDay: 'morning', time: 0, rng: () => .25,
    get: (id: string) => id === 'hunt3d' ? hunt : id === 'terrain' ? { heightAt: () => 0 } : id === 'birds' ? birds : null,
  } as unknown as Ctx;
  const renderer = new GeneratedDogSystem();
  renderer.init(ctx);
  const motion = (renderer as unknown as { motion: GeneratedFieldMotion }).motion;
  const attention = (renderer as unknown as { attention: { yaw: number; pitch: number } }).attention;
  let holdMs = 0;
  Object.assign(dog, { retrieveHoldTimeMs: () => holdMs, reservedRetrieveId: () => null, retrieveTargetId: null, carryingBirdId: null });
  return { dog, at, camera, ctx, renderer, motion, attention,
    step: () => renderer.update(ctx, 1 / 60),
    setHold: (ms: number) => { holdMs = ms; },
  };
}

describe('dog checks in with the handler around delivery', () => {
  it('lifts its eyes toward the handler during the offer without moving a planted paw', () => {
    const f = fixture();
    try {
      Object.assign(f.dog, { state: 'retrieving', gait: 'still', carryingBirdId: 1 });
      f.setHold(200);
      for (let i = 0; i < 45; i++) f.step();
      expect(f.motion.clamped).toBe(0);
      expect(f.attention.yaw).toBeGreaterThan(.08);
      expect(f.attention.yaw).toBeLessThanOrEqual(.65);
      expect(f.attention.pitch).toBeGreaterThan(.06);
      for (const foot of f.motion.contactSnapshot()) expect(Math.abs(foot.targetError)).toBeLessThan(.0001);
    } finally { f.renderer.dispose(); }
  });

  it('keeps one quiet over-the-shoulder glance as the dog casts away, then returns to its line', () => {
    const f = fixture();
    try {
      Object.assign(f.dog, { state: 'retrieving', gait: 'still', carryingBirdId: 1 });
      f.setHold(200);
      for (let i = 0; i < 30; i++) f.step();
      const offered = f.attention.yaw;
      expect(offered).toBeGreaterThan(.08);
      Object.assign(f.dog, { state: 'quartering', gait: 'run', carryingBirdId: null });
      f.setHold(0);
      for (let i = 0; i < 12; i++) { f.at.z += 5 / 60; f.step(); }
      expect(f.motion.settlingAfterGive).toBe(true);
      expect(f.attention.yaw).toBeGreaterThan(.05);
      // The settle is short: after it ends the head returns to the cast line.
      for (let i = 0; i < 90; i++) { f.at.z += 5 / 60; f.step(); }
      expect(f.motion.settlingAfterGive).toBe(false);
      expect(Math.abs(f.attention.yaw)).toBeLessThan(.06);
    } finally { f.renderer.dispose(); }
  });

  it('leaves a tracking dog with new scent to its scent work instead of glancing back', () => {
    const f = fixture();
    try {
      Object.assign(f.dog, { state: 'tracking', gait: 'still', carryingBirdId: null, scentStage: 'locating', scentProgress: .4 });
      for (let i = 0; i < 60; i++) f.step();
      expect(Math.abs(f.attention.yaw)).toBeLessThan(.01);
      expect(Math.abs(f.attention.pitch)).toBeLessThan(.01);
    } finally { f.renderer.dispose(); }
  });

  it('skips the post-give glance under reduced motion', () => {
    const f = fixture();
    try {
      Object.assign(f.dog, { state: 'retrieving', gait: 'still', carryingBirdId: 1 });
      f.setHold(200);
      for (let i = 0; i < 30; i++) f.step();
      f.motion.setReducedMotion(true);
      Object.assign(f.dog, { state: 'quartering', gait: 'run', carryingBirdId: null });
      f.setHold(0);
      for (let i = 0; i < 24; i++) { f.at.z += 5 / 60; f.step(); }
      expect(f.motion.settlingAfterGive).toBe(false);
      expect(Math.abs(f.attention.yaw)).toBeLessThan(.06);
    } finally { f.renderer.dispose(); }
  });
});

describe('breathing and effort settle on the real rig', () => {
  it('breathes harder after a sprint, keeps planted paws on the ground, and settles into a still point', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0);
    try {
      let z = 0;
      for (let i = 0; i < 180; i++) { z += 5.4 / 60; motion.update(0, z, 0, 1 / 60, true, false); }
      expect(motion.vitality.exertion).toBeGreaterThan(.8);
      let high = -Infinity, low = Infinity, pant = 0;
      for (let i = 0; i < 120; i++) {
        motion.update(0, z, 0, 1 / 60, false, true);
        expect(motion.clamped).toBe(0);
        for (const foot of motion.contactSnapshot()) {
          if (foot.locked && foot.step === 0) expect(Math.abs(foot.groundGap)).toBeLessThan(.0002);
        }
        const y = motion.asset.joints.body.position.y;
        high = Math.max(high, y); low = Math.min(low, y); pant = Math.max(pant, motion.asset.joints.jaw.rotation.x);
      }
      expect(high - low).toBeGreaterThan(.0035);
      expect(pant).toBeGreaterThan(.008);
      expect(pant).toBeLessThan(.06);
      for (let i = 0; i < 360; i++) motion.update(0, z, 0, 1 / 60, false, true);
      expect(motion.vitality.exertion).toBeLessThan(.2);
      expect(motion.asset.joints.jaw.rotation.x).toBeLessThan(.012);
    } finally { motion.dispose(); }
  });

  it('keeps panting and high-amplitude heave off under reduced motion, and clears effort on relocation', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0);
    try {
      let z = 0;
      for (let i = 0; i < 160; i++) { z += 5.4 / 60; motion.update(0, z, 0, 1 / 60, true, false); }
      motion.setReducedMotion(true);
      for (let i = 0; i < 90; i++) {
        motion.update(0, z, 0, 1 / 60, false, true);
        expect(motion.asset.joints.jaw.rotation.x).toBeLessThan(.001);
      }
      // After the point stance has settled, only the small reduced heave moves.
      let high = -Infinity, low = Infinity;
      for (let i = 0; i < 90; i++) {
        motion.update(0, z, 0, 1 / 60, false, true);
        const y = motion.asset.joints.body.position.y;
        high = Math.max(high, y); low = Math.min(low, y);
        expect(motion.asset.joints.jaw.rotation.x).toBeLessThan(.001);
      }
      expect(high - low).toBeLessThan(.0042);
      // A relocation resets the breath clock and effort without a snap.
      motion.update(8, z + 8, 0, 1 / 60, false, false);
      expect(motion.vitality.exertion).toBeLessThan(.02);
    } finally { motion.dispose(); }
  });
});
