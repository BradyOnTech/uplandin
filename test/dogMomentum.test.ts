import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { castVariation, Dog, type DogEnv } from '../src/game/dog';
import { getBreed } from '../src/game/breeds';
import type { Bird } from '../src/game/birds';
import { PROPERTY_PX_TO_M as M } from '../src/game/worldUnits';
import { createLocomotionPose, pasternLean, swingSolePitch, writeLocomotionPose, type LocomotionGait } from '../src/three/dogs/locomotion';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';

const DT = 1000 / 30;
/** The hardest a tick may change the dog's pace: a full brake at 30 Hz (m/s). */
const HARDEST = 12 / 30 + .02;
const bird = (id: number, x: number, y: number): Bird => ({
  id, coveyId: 7, speciesId: 'bobwhite', pos: { x, y }, state: 'hidden', runs: false, runEnergy: 0, restingMs: 0, nerveMs: 30000,
});
const newDog = (rng = () => .5) => new Dog({ x: 300, y: 300 }, { breed: getBreed('gsp'), level: 6 }, rng, { x: 0, y: 0, w: 2000, h: 2000 });
const field = (momentum = true): DogEnv => ({ rangeRadius: 60 / M, movementScale: .05, hunterPos: { x: 300, y: 300 }, momentum });

/** Pace (m/s) of each tick. */
function paces(dog: Dog, env: DogEnv, ticks: number, birds: Bird[] = [], each?: () => void): number[] {
  const out: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const before = { ...dog.pos };
    dog.update(DT, birds, env);
    out.push(Math.hypot(dog.pos.x - before.x, dog.pos.y - before.y) * M * 30);
    each?.();
  }
  return out;
}
const biggestJump = (pace: number[]) => pace.reduce((worst, p, i) => i ? Math.max(worst, Math.abs(p - pace[i - 1])) : worst, 0);

describe('field momentum', () => {
  it('searches without freezing for a tick or jumping between paces', () => {
    const dog = newDog(), env = field();
    env.patches = [{ x: 320, y: 280, w: 30, h: 30 }, { x: 360, y: 320, w: 30, h: 26 }, { x: 330, y: 340, w: 24, h: 24 }];
    const pace = paces(dog, env, 1800).slice(30);
    expect(biggestJump(pace)).toBeLessThan(HARDEST);
    expect(pace.filter((p, i) => i && i < pace.length - 1 && p < .2 && pace[i - 1] > 1 && pace[i + 1] > 1)).toEqual([]);
    expect(Math.max(...pace)).toBeGreaterThan(3);
  });

  it('eases into the handler on recall and stops short of his legs', () => {
    const dog = newDog(), env = field();
    paces(dog, env, 200);
    env.hunterPos = { x: dog.pos.x + 30, y: dog.pos.y };
    const pace = paces(dog, { ...env, recall: true }, 400);
    expect(pace.at(-1)).toBe(0);
    expect(biggestJump(pace)).toBeLessThan(HARDEST);
    expect(Math.hypot(dog.pos.x - env.hunterPos.x, dog.pos.y - env.hunterPos.y) * M).toBeGreaterThan(.75);
  });

  it('pulls up on first scent over several strides rather than in one tick', () => {
    const run = (momentum: boolean) => {
      const dog = newDog(), env = field(momentum);
      let before = { ...dog.pos };
      for (let i = 0; i < 400; i++) { before = { ...dog.pos }; dog.update(DT, [], env); if (i > 45 && Math.hypot(dog.pos.x - before.x, dog.pos.y - before.y) * M * 30 > 3.4) break; }
      const heading = Math.atan2(dog.pos.y - before.y, dog.pos.x - before.x);
      env.windAngle = heading + Math.PI;
      const pace = [Math.hypot(dog.pos.x - before.x, dog.pos.y - before.y) * M * 30,
        ...paces(dog, env, 90, [bird(7, dog.pos.x + Math.cos(heading) * 24, dog.pos.y + Math.sin(heading) * 24)])];
      expect(dog.state).not.toBe('quartering');
      return biggestJump(pace);
    };
    expect(run(true)).toBeLessThan(HARDEST);
    // The 2D game keeps the old law: it answers each tick at once.
    expect(run(false)).toBeGreaterThan(2);
  });

  it('works on when a gust brings another bird of the same covey', () => {
    const dog = newDog(), env = field();
    paces(dog, env, 120);
    env.hunterPos = { ...dog.pos };
    const a = bird(7, dog.pos.x + 22, dog.pos.y), b = bird(8, dog.pos.x + 24, dog.pos.y + 3);
    env.windAngle = Math.PI;
    for (let i = 0; i < 300 && dog.scentStage !== 'locating'; i++) dog.update(DT, [a], env);
    expect(dog.scentStage).toBe('locating');
    a.state = 'flushed';
    const stages = new Set<string>();
    paces(dog, env, 30, [a, b], () => stages.add(dog.scentStage));
    expect(stages.has('checking')).toBe(false);
  });

  it('varies each cast but holds it steady within a swing', () => {
    const swings = Array.from({ length: 60 }, (_, i) => castVariation((i + .5) * Math.PI, 7));
    expect(new Set(swings).size).toBe(60);
    expect(Math.max(...swings)).toBeGreaterThan(.6);
    expect(Math.min(...swings)).toBeLessThan(-.6);
    for (const s of swings) expect(Math.abs(s)).toBeLessThanOrEqual(1);
    expect(castVariation(.1, 7)).toBe(castVariation(3.1, 7));
  });
});

describe('the moving body', () => {
  it.each(['walk', 'trot', 'canter', 'gallop'] as LocomotionGait[])('folds the paws through a %s without a snap', gait => {
    const at = (cycle: number) => writeLocomotionPose(gait, cycle, 'left', createLocomotionPose()).feet.map((foot, i) => {
      const lean = pasternLean(gait, i, foot);
      return { lean, sole: swingSolePitch(lean, foot), foot };
    });
    let previous = at(0), folded = 0;
    for (let c = 1; c <= 2000; c++) {
      const now = at((c / 2000) % 1);
      now.forEach((p, i) => {
        expect(Math.abs(p.lean - previous[i].lean)).toBeLessThan(.06);
        // On the ground the sole lies flat, whatever the wrist above it does.
        if (p.foot.contact !== 'swing') expect(p.sole).toBe(0);
        folded = Math.max(folded, p.lean);
      });
      previous = now;
    }
    expect(folded).toBeGreaterThan(.3);
  });

  it('drops its forehand to brake and lifts it to drive off', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0);
    const pitch: number[] = [];
    let z = 0;
    const speedAt = (t: number) => t < 3 ? 2 : t < 3.6 ? 2 + (t - 3) * 6 : t < 6 ? 5.6 : t < 6.4 ? 5.6 - (t - 6) * 9 : 2;
    // Average whole strides away, so the gait's own rock cancels out.
    const mean = (from: number, to: number) => { const p = pitch.slice(from * 60, to * 60); return p.reduce((a, b) => a + b, 0) / p.length; };
    for (let f = 0; f < 540; f++) {
      const speed = speedAt(f / 60); z += speed / 60;
      motion.update(0, z, 0, 1 / 60, true, false);
      pitch.push(motion.asset.joints.body.rotation.x);
    }
    expect(mean(6.1, 6.5)).toBeGreaterThan(mean(4.5, 5.9) + .03);
    expect(mean(3.1, 3.7)).toBeLessThan(mean(1.5, 2.9) - .02);
    motion.dispose();
  });

  it.each([-.62, -.4, .4, .62])('keeps its legs under it running a %f grade', slope => {
    const motion = new GeneratedFieldMotion('lite', (_x, z) => slope * z), at = new THREE.Vector3();
    let z = 0, highest = 0;
    for (let f = 0; f < 360; f++) {
      z += 4.2 / 60; motion.update(0, z, 0, 1 / 60, true, false);
      motion.asset.root.updateMatrixWorld(true);
      if (f > 60) motion.asset.paws.forEach(paw => {
        motion.asset.joints.body.worldToLocal(paw.getWorldPosition(at));
        highest = Math.max(highest, at.y);
      });
    }
    // Hips and shoulders stand .515 m up: a paw folds to little over half that.
    expect(highest).toBeLessThan(.28);
    motion.dispose();
  });
});
