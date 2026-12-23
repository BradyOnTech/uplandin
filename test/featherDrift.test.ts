import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/game/math';
import { FeatherDrift, featherTones, FEATHER_TONES } from '../src/three/featherDrift';

const calm = { x: 0, z: 0 }, flat = () => 0;
const airborne = (drift: FeatherDrift) => {
  const out = [];
  for (let i = 0; i < drift.capacity; i++) { const f = drift.feather(i); if (f && !f.landed) out.push(f); }
  return out;
};

describe('loose feathers', () => {
  it('bursts off the bird, then flutters down slowly and lands near the hit', () => {
    const drift = new FeatherDrift(32);
    drift.emit({ x: 0, y: 8, z: 0 }, { x: 12, y: 2, z: 0 }, 12, featherTones('ringneck', 'rooster'), mulberry32(1));
    expect(drift.count).toBe(12); expect(drift.points.visible).toBe(true);
    const heights = () => airborne(drift).map(f => f.y);
    for (let i = 0; i < 45; i++) drift.step(1 / 30, flat, calm);
    const before = heights();
    drift.step(1, flat, calm);
    // Past the burst, every airborne feather sinks at under a metre a second.
    const after = heights();
    expect(after.length).toBeGreaterThan(0);
    for (let i = 0; i < after.length; i++) expect(before[i] - after[i]).toBeLessThan(1.1);
    for (let i = 0; i < 400; i++) drift.step(1 / 30, flat, calm);
    for (let i = 0; i < 32; i++) {
      const f = drift.feather(i);
      if (!f) continue;
      expect(f.landed).toBe(true); expect(f.y).toBeCloseTo(.02);
      // Carried a little way along the bird's line and scattered, not flung.
      expect(Math.hypot(f.x, f.z)).toBeLessThan(9);
    }
  });

  it('lies on the ground a while, then fades out and frees its slot', () => {
    const drift = new FeatherDrift(16);
    drift.emit({ x: 0, y: .3, z: 0 }, { x: 0, y: 0, z: 0 }, 6, featherTones('bobwhite'), mulberry32(2));
    for (let i = 0; i < 60; i++) drift.step(1 / 30, flat, calm);
    expect(drift.count).toBe(6);
    expect(drift.feather(0)!.alpha).toBe(1);
    for (let i = 0; i < 30 * 5; i++) drift.step(1 / 30, flat, calm);
    expect(drift.count).toBe(0); expect(drift.points.visible).toBe(false);
  });

  it('drifts downwind', () => {
    const run = (wind: { x: number; z: number }) => {
      const drift = new FeatherDrift(16);
      drift.emit({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, 10, featherTones('chukar'), mulberry32(4));
      for (let i = 0; i < 90; i++) drift.step(1 / 30, flat, wind);
      const xs = airborne(drift).map(f => f.x);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    expect(run({ x: .55, z: 0 }) - run(calm)).toBeGreaterThan(1);
  });

  it('reuses the oldest feathers past capacity and colours them by species', () => {
    const drift = new FeatherDrift(20);
    for (let k = 0; k < 3; k++) drift.emit({ x: 0, y: 5, z: 0 }, { x: 0, y: 0, z: 0 }, 9, featherTones('hun'), mulberry32(k));
    expect(drift.count).toBe(20);
    expect(featherTones('ringneck', 'hen')).toBe(FEATHER_TONES['ringneck:hen']);
    expect(featherTones('sharptail')).toBe(FEATHER_TONES.sharptail);
    expect(featherTones('woodcock').length).toBeGreaterThan(0);
    drift.clear(); expect(drift.count).toBe(0);
    drift.dispose();
  });

  it('rocks tapered vane attributes while airborne and lies flat in grounded light', () => {
    const drift = new FeatherDrift(16);
    const geometry = drift.points.geometry;
    for (const name of ['featherTurn', 'featherRoll', 'featherShade', 'featherSize', 'featherAlpha']) {
      expect(geometry.getAttribute(name), name).toBeTruthy();
    }
    drift.emit({ x: 0, y: 8, z: 0 }, { x: 4, y: 0, z: -2 }, 8, featherTones('bobwhite'), mulberry32(7));
    const rolls: number[] = [], turns: number[] = [];
    for (let i = 0; i < 30; i++) {
      drift.step(1 / 30, flat, calm);
      const f = drift.feather(0)!;
      expect(Number.isFinite(f.turn) && Number.isFinite(f.roll) && Number.isFinite(f.shade)).toBe(true);
      expect(f.roll).toBeGreaterThanOrEqual(.22); expect(f.roll).toBeLessThanOrEqual(1);
      expect(f.shade).toBeGreaterThan(.5); expect(f.shade).toBeLessThan(1.25);
      rolls.push(f.roll); turns.push(f.turn);
    }
    // Rocking turns the vane edge-on and back, and swings its in-plane angle.
    expect(Math.max(...rolls) - Math.min(...rolls)).toBeGreaterThan(.45);
    expect(Math.max(...turns) - Math.min(...turns)).toBeGreaterThan(.6);
    // Once down: flat facing, dimmer grounded light, then the usual fade.
    const grounded = new FeatherDrift(8);
    grounded.emit({ x: 0, y: .28, z: 0 }, { x: 0, y: 0, z: 0 }, 4, featherTones('bobwhite'), mulberry32(11));
    let landedAt = -1;
    for (let i = 0; i < 240; i++) {
      grounded.step(1 / 30, flat, calm);
      if (grounded.feather(0)!.landed && landedAt < 0) landedAt = i;
      if (landedAt >= 0 && i >= landedAt + 40) break;
    }
    expect(landedAt).toBeGreaterThanOrEqual(0);
    const lying = grounded.feather(0)!;
    expect(lying.landed).toBe(true);
    expect(lying.roll).toBeGreaterThan(.95);
    expect(lying.shade).toBeLessThan(.8);
    expect(lying.alpha).toBe(1);
    for (let i = 0; i < 60; i++) grounded.step(1 / 30, flat, calm);
    expect(grounded.feather(0)!.alpha).toBeLessThan(1);
    expect(grounded.feather(0)!.alpha).toBeGreaterThan(0);
    grounded.dispose();
  });

  it('restrains count and rocking for Lite and reduced motion without changing defaults', () => {
    const burst = (options?: { lite?: boolean; reducedMotion?: boolean }) => {
      const drift = new FeatherDrift(32, options);
      drift.emit({ x: 0, y: 9, z: 0 }, { x: 4, y: 0, z: 0 }, 12, featherTones('ringneck', 'rooster'), mulberry32(5));
      const turns: number[] = [];
      for (let i = 0; i < 30; i++) { drift.step(1 / 30, flat, calm); turns.push(drift.feather(0)!.turn); }
      const count = drift.count;
      drift.dispose();
      return { count, swing: Math.max(...turns) - Math.min(...turns) };
    };
    const normal = burst();
    const lite = burst({ lite: true });
    const reduced = burst({ reducedMotion: true });
    expect(normal.count).toBe(12);
    expect(lite.count).toBe(9);
    expect(reduced.count).toBe(6);
    // Fewer feathers, each bigger, but calmer rocking under reduced motion.
    expect(reduced.swing).toBeLessThan(normal.swing * .5);
    // Range-aware lower bound keeps every loose feather at least ~5.5 px on
    // a 720p frame, with Lite / reduced motion slightly larger for fewer bits.
    const far = new FeatherDrift(8, { lite: true });
    far.emit({ x: 0, y: 20, z: -33 }, { x: 0, y: 0, z: 0 }, 8, featherTones('bobwhite'), mulberry32(2), 5.5 * 33 / 360);
    expect(far.feather(0)!.size).toBeGreaterThanOrEqual(.5);
    expect(far.feather(0)!.size).toBeGreaterThan(.5); // Lite's 1.12× legibility size
    far.dispose();
  });
});
