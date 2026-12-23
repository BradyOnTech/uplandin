import * as THREE from 'three';
import { expect, it } from 'vitest';
import { HANDOFF, HANDOFF_PRESENT, handoffAspectScale, handoffBeat, handoffShortViewport, LIFT_CONTACT_SHARE, oneHanded, RECEIVE_HAND, RECEIVE_HAND_SHORT, ADMIRE_HAND, ADMIRE_HAND_SHORT } from '../src/three/handoff';
import { BirdsSystem } from '../src/three/subsystems/birds';

it('keeps the handoff beats, reach and camera-independent poses at arm length', () => {
  expect(HANDOFF.reachS + HANDOFF.liftS + HANDOFF.admireS + HANDOFF.stowS + HANDOFF.returnS).toBeCloseTo(3.2, 10);
  // Bounded close delivery presentation and post-give pause for the take.
  expect(HANDOFF_PRESENT.aheadM).toBeGreaterThan(.9);
  expect(HANDOFF_PRESENT.aheadM).toBeLessThan(1.4);
  expect(HANDOFF_PRESENT.pauseS).toBeCloseTo(HANDOFF.liftS + HANDOFF.admireS, 10);
  expect(HANDOFF.reachM).toBeGreaterThanOrEqual(2.2 + .3);
  expect(LIFT_CONTACT_SHARE).toBeGreaterThan(.7);
  expect(LIFT_CONTACT_SHARE).toBeLessThan(1);
  expect(handoffShortViewport(390)).toBe(true);
  expect(handoffShortViewport(480)).toBe(true);
  expect(handoffShortViewport(720)).toBe(false);
  expect(handoffShortViewport(0)).toBe(false);
  expect(handoffBeat(0, null)).toEqual({ phase: 'reach', k: 0 });
  expect(handoffBeat(HANDOFF.reachS, null)).toEqual({ phase: 'wait', k: 1 });
  expect(handoffBeat(HANDOFF.reachS + .25, HANDOFF.reachS + .25)).toEqual({ phase: 'lift', k: 0 });
  expect(handoffBeat(HANDOFF.reachS + .25 + HANDOFF.liftS, HANDOFF.reachS + .25)).toEqual({ phase: 'admire', k: 0 });
  expect(handoffBeat(10, HANDOFF.reachS)).toEqual({ phase: 'done', k: 1 });
  expect(oneHanded({ phase: 'reach', k: 0 })).toBe(0);
  expect(oneHanded({ phase: 'reach', k: 1 })).toBe(1);
  expect(oneHanded({ phase: 'return', k: 1 })).toBe(0);
  // Both the receiving palm and the admired bird stay inside a 16:9 and
  // portrait phone view, and within a plausible arm's reach of the eye.
  for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [667, 375]]) {
    const aspect = width / height, narrow = handoffAspectScale(aspect), short = handoffShortViewport(height);
    const camera = new THREE.PerspectiveCamera(70, aspect, .05, 1000);
    camera.updateMatrixWorld(true);
    const poses = short ? [RECEIVE_HAND_SHORT, ADMIRE_HAND_SHORT] : [RECEIVE_HAND, ADMIRE_HAND];
    for (const pose of poses) {
      expect(pose.position.length()).toBeLessThan(.9);
      const ndc = pose.position.clone().setX(pose.position.x * narrow).project(camera);
      expect(Math.abs(ndc.x)).toBeLessThan(.85);
      expect(Math.abs(ndc.y)).toBeLessThan(.9);
      if (short) {
        // The short composition keeps the open palm and held bird clear of
        // the lower edge (and the bird above the hand / HUD zone).
        expect(ndc.y).toBeGreaterThan(-.56);
        if (pose === ADMIRE_HAND_SHORT) expect(ndc.y).toBeGreaterThan(-.33);
      }
    }
  }
});

it('holds a taken bird from its exact carried orientation without compounding frame deltas', () => {
  const slot = { simId: 7, status: 'grounded', root: new THREE.Object3D() } as {
    simId: number; status: string; root: THREE.Object3D; inHand?: { fromQuaternion: THREE.Quaternion; blend: number };
  };
  const start = new THREE.Quaternion().setFromEuler(new THREE.Euler(.10, 2.2, .24, 'YXZ'));
  slot.root.position.set(.02, .72, -1.8); slot.root.quaternion.copy(start);
  const fake = { slots: [slot] } as unknown as BirdsSystem;
  const targetPosition = new THREE.Vector3(-.1, 1.2, -.7);
  const targetQuaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(.45, -.25, .05, 'YXZ'));
  BirdsSystem.prototype.holdInHand.call(fake, 7, targetPosition, targetQuaternion, .25);
  const first = slot.inHand!;
  expect(first.fromQuaternion.angleTo(start)).toBe(0);
  expect(first.blend).toBe(.25);
  BirdsSystem.prototype.holdInHand.call(fake, 7, targetPosition.clone().setY(1.25), targetQuaternion, .8);
  expect(slot.inHand!.fromQuaternion.angleTo(start)).toBe(0);
  expect(slot.inHand!.blend).toBe(.8);
  BirdsSystem.prototype.claimForHand.call(fake, 7, true);
  BirdsSystem.prototype.releaseFromHand.call(fake, 7);
  expect(slot.inHand).toBeUndefined();
});
