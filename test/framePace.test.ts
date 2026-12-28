import { describe, expect, it } from 'vitest';
import { FrameCap, ResolutionGovernor, SCALE_STEPS } from '../src/three/framePace';

/** Play `seconds` on a pretend phone; `cost` is a frame's time (ms) at a scale. */
function play(governor: ResolutionGovernor, seconds: number, cost: (scale: number, at: number) => number) {
  let at = 0, frames = 0, changes = 0;
  while (at < seconds * 1000) {
    const ms = Math.max(1000 / 60, cost(governor.scale, at / 1000));
    at += ms; frames++;
    if (governor.record(ms) !== null) changes++;
  }
  return { fps: frames / seconds, changes, scale: governor.scale };
}
const pixels = (fixed: number, fill: number) => (scale: number) => fixed + fill * scale * scale;
const floor = SCALE_STEPS[SCALE_STEPS.length - 1];

describe('resolution governor', () => {
  it('leaves a phone that keeps up at full sharpness', () => {
    expect(play(new ResolutionGovernor(), 300, pixels(5, 9))).toMatchObject({ scale: 1, changes: 0 });
  });
  it('gives a slower phone just enough to reach sixty, then rarely moves', () => {
    const governor = new ResolutionGovernor(), before = 1000 / 24;
    play(governor, 20, pixels(6, 18));
    expect(governor.scale).toBeLessThan(1); expect(governor.scale).toBeGreaterThan(floor);
    const later = play(governor, 300, pixels(6, 18));
    // At .8 this phone takes 17.5 ms a frame: 57 a second is all it has.
    expect(later.fps).toBeGreaterThan(56); expect(later.fps).toBeGreaterThan(before); expect(later.changes).toBeLessThan(14);
  });
  it('keeps the floor on a phone that is still late there, if it bought frames', () => {
    const governor = new ResolutionGovernor(); play(governor, 30, pixels(10, 40));
    expect(governor.scale).toBe(floor);
  });
  it('does not blur the picture for a phone held at thirty, or short of processor', () => {
    for (const cost of [() => 1000 / 30, pixels(27, .5)]) {
      const governor = new ResolutionGovernor(); play(governor, 30, cost);
      expect(governor.scale).toBe(1);
      let soft = 0, at = 0; // and seldom goes back to check
      while (at < 600_000) { const ms = cost(governor.scale); at += ms; governor.record(ms); if (governor.scale < 1) soft += ms; }
      expect(soft / at).toBeLessThan(.1);
    }
  });
  it('follows a phone down as it heats and back up as it cools', () => {
    const governor = new ResolutionGovernor();
    play(governor, 60, pixels(6, 9)); expect(governor.scale).toBe(1);
    play(governor, 30, pixels(8, 16)); expect(governor.scale).toBeLessThan(1);
    play(governor, 240, pixels(5, 8)); expect(governor.scale).toBe(1);
  });
  it('ignores loading hitches and a pause', () => {
    const governor = new ResolutionGovernor();
    for (let i = 0; i < 40; i++) { for (let k = 0; k < 60; k++) governor.record(1000 / 60); governor.record(900); governor.breakContinuity(); }
    expect(governor.scale).toBe(1);
  });
});

describe('frame cap', () => {
  const drawn = (hz: number, jitter = 0) => {
    const cap = new FrameCap(); let now = 0, count = 0;
    for (let i = 0; i < hz * 10; i++) { now += 1000 / hz + (i % 2 ? jitter : -jitter); if (!cap.skip(now) && i >= hz * 2) count++; }
    return count / 8;
  };
  it('draws every refresh up to a hundred hertz, and half of a faster screen', () => {
    expect(drawn(60)).toBe(60); expect(drawn(60, 3)).toBe(60); expect(drawn(90)).toBe(90);
    expect(drawn(120)).toBeCloseTo(60, 0); expect(drawn(120, 1)).toBeCloseTo(60, 0);
  });
  it('passes nothing up once a fast screen is already running late', () => {
    const cap = new FrameCap(); let now = 0, skipped = 0;
    for (let i = 0; i < 400; i++) { now += 20; if (cap.skip(now)) skipped++; }
    expect(skipped).toBe(0);
  });
});
