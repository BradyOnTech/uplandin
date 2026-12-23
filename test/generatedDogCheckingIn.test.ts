import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Dog } from '../src/game/dog';
import { getBreed } from '../src/game/breeds';
import { getArea, getDropPoint } from '../src/game/areas';
import type { Ctx } from '../src/three/engine';
import { GeneratedDogSystem } from '../src/three/subsystems/generatedDog';
import type { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';

afterEach(() => vi.unstubAllGlobals());

function fixture(cameraPosition: [number, number, number] = [2.3, 1.08, -1.4]) {
  vi.stubGlobal('window', {});
  const area = getArea('quail-fields');
  const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed('gsp'), level: 8, ageMult: 1 }, () => .25);
  dog.heading = Math.PI / 2;
  // Start the handler some distance behind and to the right of the dog's forward +z line.
  const at = { x: 0, z: 0 };
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .05, 100);
  camera.position.set(...cameraPosition); camera.lookAt(0, .55, 0); camera.updateMatrixWorld(true);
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
  Object.assign(dog, { state: 'quartering', gait: 'run', scentStage: 'none', scentProgress: 0,
    waitingForHandler: false, carryingBirdId: null });
  Object.assign(dog, { retrieveHoldTimeMs: () => 0, reservedRetrieveId: () => null, retrieveTargetId: null });
  (dog as unknown as { checkInMsLeft: number }).checkInMsLeft = 0;
  (dog as unknown as { quietSearchMs: number }).quietSearchMs = 0;
  const renderer = new GeneratedDogSystem();
  renderer.init(ctx);
  const motion = (renderer as unknown as { motion: GeneratedFieldMotion }).motion;
  const attention = (renderer as unknown as { attention: { yaw: number; pitch: number } }).attention;
  const step = (move = true) => { if (move) at.z += .02; renderer.update(ctx, 1 / 60); };
  const setCheckingIn = (on: boolean) => {
    (dog as unknown as { checkInMsLeft: number }).checkInMsLeft = on ? 2000 : 0;
  };
  return { dog, at, camera, ctx, renderer, motion, attention, step, setCheckingIn };
}

describe('checking-in glance at the handler', () => {
  it('eases a restrained glance toward the real handler while the dog keeps trotting and casting', () => {
    const f = fixture([2.3, 1.08, -1.4]);
    try {
      for (let i = 0; i < 40; i++) f.step();
      expect(f.motion.moving).toBe(true);
      expect(Math.abs(f.attention.yaw)).toBeLessThan(.001);
      const feetBefore = f.motion.contactSnapshot().map(foot => [...foot.actual]);
      const zBefore = f.at.z;

      f.setCheckingIn(true);
      expect(f.dog.checkingIn).toBe(true);
      let previous = f.attention.yaw, largestStep = 0, highest = 0;
      for (let i = 0; i < 36; i++) {
        f.step();
        const yaw = f.attention.yaw;
        largestStep = Math.max(largestStep, Math.abs(yaw - previous));
        highest = Math.max(highest, Math.abs(yaw));
        previous = yaw;
        expect(f.dog.state).toBe('quartering');
        expect(f.motion.moving).toBe(true);
        expect(f.dog.checkingIn).toBe(true);
      }
      expect(f.attention.yaw).toBeGreaterThan(.15);
      expect(highest).toBeLessThanOrEqual(.42 + 1e-6);
      expect(Math.abs(f.attention.pitch)).toBeLessThanOrEqual(.20 + 1e-6);
      expect(largestStep).toBeLessThan(.07);
      expect(f.motion.vitality.pant).toBe(0);
      // Moving feet and travel continue; the glance is presentation only.
      expect(f.at.z).toBeGreaterThan(zBefore + .5);
      const feetAfter = f.motion.contactSnapshot().map(foot => foot.actual);
      expect(feetAfter.filter((foot, i) => Math.hypot(foot[0] - feetBefore[i][0], foot[2] - feetBefore[i][2]) > .02).length).toBeGreaterThan(1);
      expect(f.motion.clamped).toBe(0);

      // Release eases back to the cast line instead of snapping.
      f.setCheckingIn(false);
      expect(f.dog.checkingIn).toBe(false);
      f.step();
      expect(Math.abs(f.attention.yaw)).toBeGreaterThan(.15);
      let previousRelease = f.attention.yaw, releaseStep = 0;
      for (let i = 0; i < 90; i++) {
        f.step();
        releaseStep = Math.max(releaseStep, Math.abs(f.attention.yaw - previousRelease));
        previousRelease = f.attention.yaw;
        expect(f.motion.moving).toBe(true);
      }
      expect(releaseStep).toBeLessThan(.07);
      expect(Math.abs(f.attention.yaw)).toBeLessThan(.01);
      expect(f.motion.moving).toBe(true);
    } finally { f.renderer.dispose(); }
  });

  it('bounds and smooths the world-relative angle for a handler behind, on either side', () => {
    const cases: Array<{ camera: [number, number, number]; sign: number }> = [
      { camera: [0, 1.08, -2.5], sign: 0 },
      { camera: [.9, 1.08, -2.4], sign: 1 },
      { camera: [-.9, 1.08, -2.4], sign: -1 },
    ];
    for (const c of cases) {
      const f = fixture(c.camera);
      try {
        for (let i = 0; i < 20; i++) f.step();
        f.setCheckingIn(true);
        let previous = f.attention.yaw, largestStep = 0;
        for (let i = 0; i < 42; i++) {
          f.step();
          largestStep = Math.max(largestStep, Math.abs(f.attention.yaw - previous));
          previous = f.attention.yaw;
        }
        expect(Number.isFinite(f.attention.yaw)).toBe(true);
        expect(Math.abs(f.attention.yaw)).toBeLessThanOrEqual(.42 + 1e-6);
        expect(largestStep).toBeLessThan(.07);
        if (c.sign > 0) expect(f.attention.yaw).toBeGreaterThan(.08);
        else if (c.sign < 0) expect(f.attention.yaw).toBeLessThan(-.08);
        else expect(Math.abs(f.attention.yaw)).toBeLessThan(.02);
      } finally { f.renderer.dispose(); }
    }
  });

  it('never overrides other objectives, points, handoff or post-give, and respects reduced motion', () => {
    // Non-quartering states keep checkingIn false even if its timer lingers.
    for (const state of ['tracking', 'pointing', 'seeking', 'heel', 'recalled', 'whoa'] as const) {
      const f = fixture([2.3, 1.08, -1.4]);
      try {
        f.dog.state = state;
        (f.dog as unknown as { checkInMsLeft: number }).checkInMsLeft = 2000;
        expect(f.dog.checkingIn).toBe(false);
        for (let i = 0; i < 36; i++) f.step();
        expect(Math.abs(f.attention.yaw)).toBeLessThan(.01);
      } finally { f.renderer.dispose(); }
    }

    // Reduced motion keeps the dog focused on casting.
    {
      const f = fixture([2.3, 1.08, -1.4]);
      try {
        for (let i = 0; i < 20; i++) f.step();
        f.motion.setReducedMotion(true);
        f.setCheckingIn(true);
        expect(f.dog.checkingIn).toBe(true);
        for (let i = 0; i < 60; i++) f.step();
        expect(Math.abs(f.attention.yaw)).toBeLessThan(.01);
      } finally { f.renderer.dispose(); }
    }

    // A real handoff/post-give glance keeps its wider authored bounds and is
    // not replaced by a check-in that starts during the settle.
    {
      const f = fixture([2.5, 1.08, .2]);
      try {
        Object.assign(f.dog, { state: 'retrieving', gait: 'still', carryingBirdId: 1 });
        Object.assign(f.dog, { retrieveHoldTimeMs: () => 200 });
        for (let i = 0; i < 30; i++) f.step(false);
        expect(f.attention.yaw).toBeGreaterThan(.08);
        Object.assign(f.dog, { state: 'quartering', gait: 'run', carryingBirdId: null });
        Object.assign(f.dog, { retrieveHoldTimeMs: () => 0 });
        f.setCheckingIn(true);
        let sawSettling = false;
        for (let i = 0; i < 24; i++) {
          f.step();
          if (f.motion.settlingAfterGive) sawSettling = true;
        }
        expect(sawSettling).toBe(true);
        expect(f.attention.yaw).toBeGreaterThan(.5);
      } finally { f.renderer.dispose(); }
    }
  });
});
