import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import { mulberry32 } from '../src/game/math';
import { getSpecies, SPECIES } from '../src/game/species';
import { MAX_SHOWN_WING_HZ, shownWingHz } from '../src/three/birdIdentity';
import {
  BANK_ROLL_COUPLING, burstLiftRad, coupledWingZ, fieldBirdWingPhase, fieldBirdWingbeat, flightTailFan,
  GLIDE_DIHEDRAL, measureFieldBirdWingbeat, WING_TWIST_RAD, wingTwist,
} from '../src/three/birdFlightMotion';
import { measureSharptailWingbeat, sharptailWingbeat } from '../src/three/sharptailPresentation';
import { BirdsSystem } from '../src/three/subsystems/birds';
import type { Ctx } from '../src/three/engine';

afterEach(() => vi.unstubAllGlobals());

describe('shared bird flight phrasing', () => {
  const covered = SPECIES.filter(s => !['ringneck', 'sharptail'].includes(s.id));

  it('never lets the launch cadence outrun the display cap', () => {
    for (const species of SPECIES) {
      const hz = shownWingHz(species.flight.flapRate ?? 14);
      expect(hz).toBeGreaterThanOrEqual(4);
      expect(hz).toBeLessThanOrEqual(MAX_SHOWN_WING_HZ);
      for (const t of [0, 0.05, 0.2, 0.6, 1.6, 4]) {
        const dt = 1e-5;
        const rate = (fieldBirdWingPhase(t + dt, hz, 0.7) - fieldBirdWingPhase(t, hz, 0.7)) / dt / (Math.PI * 2);
        expect(rate).toBeLessThanOrEqual(MAX_SHOWN_WING_HZ + 0.001);
      }
    }
  });

  it('opens the wings through the power drive and folds the hand on the recovery', () => {
    for (const species of covered) {
      const hz = shownWingHz(species.flight.flapRate ?? 14);
      const climb = species.flight.climb;
      let highRecovery = 0, lowRecovery = 0, maxAngle = -Infinity, minAngle = Infinity;
      for (let ms = 0; ms <= 2000; ms += 6) {
        const beat = fieldBirdWingbeat(ms / 1000, hz, climb, 0.7);
        expect(beat.recovery).toBeGreaterThanOrEqual(0);
        expect(beat.recovery).toBeLessThanOrEqual(1);
        expect(Number.isFinite(beat.angle)).toBe(true);
        expect(Math.abs(beat.twist)).toBeLessThanOrEqual(WING_TWIST_RAD + 1e-9);
        maxAngle = Math.max(maxAngle, beat.angle);
        minAngle = Math.min(minAngle, beat.angle);
        if (beat.recovery > 0.85) highRecovery++;
        if (beat.recovery < 0.08) lowRecovery++;
      }
      expect(highRecovery).toBeGreaterThan(0);
      expect(lowRecovery).toBeGreaterThan(0);
      // The old rigid-flap envelope (.58 + climb * .28) is preserved and the
      // launch burst briefly drives it further.
      expect(maxAngle).toBeGreaterThan(0.65);
      expect(minAngle).toBeLessThan(-0.5);
    }
  });

  it('carries a burst envelope that only affects the visible attitude', () => {
    const fresh = fieldBirdWingbeat(0, 6.5, .6), later = fieldBirdWingbeat(2, 6.5, .6);
    expect(fresh.effort).toBeGreaterThan(.95);
    expect(later.effort).toBeLessThan(.06);
    expect(fresh.recovery).toBeGreaterThan(.6);
    expect(burstLiftRad(0.05, false)).toBeGreaterThan(burstLiftRad(1.2, false));
    expect(burstLiftRad(1.2, false)).toBeGreaterThan(0);
    expect(burstLiftRad(0.05, true)).toBe(0);
  });

  it('pitches the wing chord through the beat and opposes the two half-strokes', () => {
    expect(wingTwist(0)).toBeCloseTo(-WING_TWIST_RAD, 12);
    expect(wingTwist(Math.PI)).toBeCloseTo(WING_TWIST_RAD, 12);
    // Feathering fades with a gliding bird's power weighting.
    expect(wingTwist(0, .25)).toBeCloseTo(-WING_TWIST_RAD * .25, 12);
  });

  it('fills the pooled wing scratches in place while keeping the public wrappers allocating', () => {
    const field = { angle: 0, recovery: 0, twist: 0, effort: 0 };
    expect(measureFieldBirdWingbeat(field, .4, 6.4, .6, .7, true)).toBe(field);
    expect(field).toEqual(fieldBirdWingbeat(.4, 6.4, .6, .7, true));
    const sharp = { angle: 0, recovery: 0, twist: 0 };
    expect(measureSharptailWingbeat(sharp, 1.2, 6.3, .735, .8)).toBe(sharp);
    expect(sharp).toEqual(sharptailWingbeat(1.2, 6.3, .735, .8));
  });

  it('banks as one pair while keeping the symmetric glide dihedral exact at bank zero', () => {
    expect(coupledWingZ(GLIDE_DIHEDRAL, 0)).toEqual({ left: -GLIDE_DIHEDRAL, right: GLIDE_DIHEDRAL });
    const flat = coupledWingZ(.4, 0), leftTurn = coupledWingZ(.4, .35), rightTurn = coupledWingZ(.4, -.35);
    // A positive bank is a left bank: outside (right) wing lifts and inside
    // (left) wing drops; the opposite bank mirrors it.
    expect(leftTurn.right - flat.right).toBeCloseTo(BANK_ROLL_COUPLING * .35, 12);
    expect(leftTurn.left - flat.left).toBeCloseTo(BANK_ROLL_COUPLING * .35, 12);
    expect(leftTurn.right).toBeGreaterThan(leftTurn.left);
    expect(rightTurn.right).toBeLessThan(flat.right);
    expect(rightTurn.left).toBeLessThan(flat.left);
  });

  it('fans the tail on the jump, closes it toward a glide and spreads it in a turn', () => {
    expect(flightTailFan(0, false, 0)).toBe(1);
    expect(flightTailFan(120, false, 0)).toBeGreaterThan(.75);
    expect(flightTailFan(1600, false, 0)).toBeLessThan(.35);
    expect(flightTailFan(1600, true, 0)).toBeCloseTo(.30, 9);
    expect(flightTailFan(1600, false, .35)).toBeGreaterThan(flightTailFan(1600, false, 0));
    expect(flightTailFan(0, false, .35)).toBeLessThanOrEqual(1);
    expect(flightTailFan(0, false, -.35)).toBe(1);
  });
});

function fixture(speciesId: string) {
  vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('location', { search: '' });
  const system = new BirdsSystem();
  const internal = system as unknown as {
    mat: THREE.Material; hunt: unknown; terrain: unknown; frozen: boolean; riseRng: () => number;
    slots: { simId: number; species: ReturnType<typeof getSpecies>; status: string; x: number; y: number; z: number;
      vxW: number; vyW: number; vzW: number; airMs: number; previousAirMs: number; wobblePh: number; gliding: boolean;
      bank?: number; wingL: THREE.Group; wingR: THREE.Group; wingLMesh: THREE.Mesh; wingRMesh: THREE.Mesh;
      body: THREE.Mesh; root: THREE.Group }[];
    buildPool(ctx: Ctx): void; tickBirds(dtMs: number): void;
  };
  const area = getArea(speciesId === 'bobwhite' ? 'quail-fields' : 'chukar-ridge'), scene = new THREE.Scene();
  const birds = [{ id: 1, coveyId: 1, speciesId, state: 'flushed', pos: { x: 20, y: 30 } }];
  internal.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  internal.hunt = { areaConfig: () => area, huntState: () => ({ birds, hunterPos: { x: 0, y: 0 }, wind: 0 }), riseSlopeApproach: () => null,
    simToWorld: (x: number, y: number, out: { x: number; z: number }) => Object.assign(out, { x, z: y }), coverPatches: () => [] };
  internal.terrain = { heightAt: () => 0 };
  internal.frozen = true; internal.riseRng = mulberry32(517);
  const ctx = { scene, fixedAlpha: 1, camera: new THREE.PerspectiveCamera() } as unknown as Ctx;
  internal.buildPool(ctx);
  internal.tickBirds(1000 / 30);
  internal.frozen = false;
  const slot = internal.slots.find(candidate => candidate.simId === 1)!;
  // A one-bird covey may still be on its (zero) launch delay; pose it as a
  // live flier for the render checks without changing any physical field.
  slot.status = 'flying';
  return { system, internal, ctx, slot };
}

describe('pooled bird flight presentation', () => {
  it.each(['bobwhite', 'chukar', 'california-quail', 'ruffed-grouse'])('fans the %s body tail and folds its hand through the beat without moving the shot centre', species => {
    const f = fixture(species), slot = f.slot;
    slot.airMs = 100; slot.previousAirMs = 100 - 1000 / 30; slot.gliding = false;
    const physical = [slot.x, slot.y, slot.z, slot.vxW, slot.vyW, slot.vzW, slot.airMs];
    f.system.update(f.ctx, 1 / 60);
    const bodyFan = slot.body.morphTargetDictionary?.['tail-fan'];
    expect(bodyFan).toBeDefined();
    expect(slot.body.morphTargetInfluences![bodyFan!]).toBeGreaterThan(.75);
    expect(slot.wingLMesh.morphTargetDictionary?.['recovery-fold']).toBe(0);
    expect(slot.wingRMesh.morphTargetDictionary?.['recovery-fold']).toBe(0);
    expect(slot.wingR.rotation.order).toBe('ZXY');
    expect(slot.root.position.toArray()).toEqual([slot.x, slot.y, slot.z]);
    expect([slot.x, slot.y, slot.z, slot.vxW, slot.vyW, slot.vzW, slot.airMs]).toEqual(physical);

    // Later in the glide the tail closes to its set-wing fan and the hand
    // opens; banking adds the rudder spread without changing the budget.
    const glide = fixture(species);
    glide.slot.airMs = 2200; glide.slot.previousAirMs = 2200 - 1000 / 30; glide.slot.gliding = true;
    glide.system.update(glide.ctx, 1 / 60);
    const glideBodyFan = glide.slot.body.morphTargetInfluences![glide.slot.body.morphTargetDictionary!['tail-fan']!];
    expect(glideBodyFan).toBeCloseTo(.30, 6);
    expect(glide.slot.wingRMesh.morphTargetInfluences![0]).toBe(0);
    expect(glide.slot.wingR.rotation.z).toBe(.16);
    expect(glide.slot.wingL.rotation.z).toBe(-.16);
    glide.slot.bank = .3; glide.system.update(glide.ctx, 1 / 60);
    expect(glide.slot.wingR.rotation.z).toBeGreaterThan(.16);
    expect(glide.slot.body.morphTargetInfluences![glide.slot.body.morphTargetDictionary!['tail-fan']!]).toBeGreaterThan(glideBodyFan);

    f.system.dispose(f.ctx); glide.system.dispose(glide.ctx);
  });
});
