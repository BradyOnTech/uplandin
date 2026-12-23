import { describe, expect, it } from 'vitest';
import { GeneratedVitality, VITALITY } from '../src/three/dogs/generatedVitality';

describe('dog breathing and exertion recovery', () => {
  it('breathes quietly at rest and stays bounded', () => {
    const v = new GeneratedVitality();
    let low = 0, high = 0;
    for (let i = 0; i < 600; i++) { v.update(1 / 60, 0, false, false); low = Math.min(low, v.heave); high = Math.max(high, v.heave); }
    expect(v.exertion).toBe(0);
    expect(high).toBeGreaterThan(VITALITY.restHeaveM * .8);
    expect(low).toBeLessThan(-VITALITY.restHeaveM * .8);
    expect(high).toBeLessThan(VITALITY.restHeaveM * 1.01);
    expect(v.pant).toBe(0);
  });

  it('builds effort in a sustained run, keeps only a small heave while moving, then settles over seconds', () => {
    const v = new GeneratedVitality();
    for (let i = 0; i < 180; i++) v.update(1 / 60, 5.4, true, false);
    expect(v.exertion).toBeGreaterThan(.8);
    const movingSwing = Math.max(...Array.from({ length: 120 }, () => { v.update(1 / 60, 5.4, true, false); return Math.abs(v.heave); }));
    expect(movingSwing).toBeLessThan(.002);
    // Stopped at the point: chest breathes visibly, jaw softens, both settle slowly.
    let low = 0, high = 0, maxPant = 0;
    for (let i = 0; i < 90; i++) { v.update(1 / 60, 0, false, false, false, 1); low = Math.min(low, v.heave); high = Math.max(high, v.heave); maxPant = Math.max(maxPant, v.pant); }
    expect(high - low).toBeGreaterThan(.006);
    expect(maxPant).toBeGreaterThan(.02);
    expect(maxPant).toBeLessThan(VITALITY.pantRad + 1e-6);
    expect(v.exertion).toBeGreaterThan(.3);
    for (let i = 0; i < 360; i++) v.update(1 / 60, 0, false, false, false, 1);
    expect(v.exertion).toBeLessThan(.12);
    expect(v.pant).toBeLessThan(.006);
  });

  it('never pants while carrying or under reduced motion, and resets cleanly on relocation', () => {
    const carry = new GeneratedVitality();
    for (let i = 0; i < 240; i++) carry.update(1 / 60, 5.2, true, false);
    for (let i = 0; i < 180; i++) carry.update(1 / 60, 0, false, false, false, 0);
    expect(carry.exertion).toBeGreaterThan(.3);
    expect(carry.pant).toBe(0);

    const reduced = new GeneratedVitality();
    for (let i = 0; i < 240; i++) { reduced.update(1 / 60, 5.2, true, false, true, 1); expect(Math.abs(reduced.heave)).toBeLessThan(VITALITY.maxHeaveM * VITALITY.reducedHeave + 1e-6); }
    for (let i = 0; i < 120; i++) { reduced.update(1 / 60, 0, false, false, true, 1); expect(reduced.pant).toBe(0); expect(Math.abs(reduced.heave)).toBeLessThan(VITALITY.maxHeaveM * VITALITY.reducedHeave + 1e-6); }

    const reset = new GeneratedVitality();
    for (let i = 0; i < 120; i++) reset.update(1 / 60, 5.4, true, false);
    reset.update(1 / 60, 0, false, true);
    expect(reset.exertion).toBe(0); expect(Math.abs(reset.heave)).toBeLessThan(.0002); expect(reset.pant).toBe(0);
    reset.reset();
    expect(reset.heave).toBe(0); expect(reset.phase).toBe(0);
    // A frozen frame cannot change the pose.
    reset.update(0, 4, true, false, false, 1);
    expect(reset.heave).toBe(0); expect(reset.exertion).toBe(0);
  });
});
