import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import type { Bird } from '../src/game/birds';
import type { Dog } from '../src/game/dog';
import { EncounterPace, type PaceInput } from '../src/game/encounterPace';
import type { HuntSimulationEvent } from '../src/game/huntSimulation';
import { LandscapeModel } from '../src/game/landscape';
import { dist, mulberry32 } from '../src/game/math';

const area = getArea('pheasant-coverts'), landscape = new LandscapeModel(area);
const drop = area.dropPoints[0], DT = 1000 / 30;
let id = 1;
const bird = (coveyId: number, x: number, y: number, more: Partial<Bird> = {}): Bird => ({ id: id++, coveyId, speciesId: 'ringneck', pos: { x, y }, state: 'hidden',
  runs: false, runEnergy: 0, restingMs: 0, nerveMs: 1e6, ...more });

/** Walk from the truck across the property with a dog just ahead, for `seconds`. */
function walk(birds: Bird[], seconds: number, options: { flusher?: boolean; state?: string; still?: boolean; kind?: 'quick' | 'career'; watched?: number[]; each?: (at: number, hunter: { x: number; y: number }) => HuntSimulationEvent[] } = {}) {
  const pace = new EncounterPace(landscape, options.kind ?? 'quick', 'balanced', mulberry32(7));
  const middle = { x: area.world.x + area.world.w / 2, y: area.world.y + area.world.h / 2 };
  const heading = Math.atan2(middle.y - drop.position.y, middle.x - drop.position.x), hunter = { ...drop.position };
  const dog = { pos: { ...hunter }, state: options.state ?? 'quartering', flusher: options.flusher ?? false, workingBirdId: null };
  let first = Infinity;
  for (let at = 0; at < seconds; at += DT / 1000) {
    if (!options.still) { hunter.x += Math.cos(heading) * 2.4 / 30; hunter.y += Math.sin(heading) * 2.4 / 30; }
    dog.pos.x = hunter.x + Math.cos(heading) * 25; dog.pos.y = hunter.y + Math.sin(heading) * 25;
    const input: PaceInput = { hunter: { ...hunter }, birds, dogs: [dog as unknown as Dog], wind: 0, events: options.each?.(at, hunter) ?? [], watched: options.watched };
    const before = pace.moved; pace.update(DT, input);
    if (pace.moved > before && first === Infinity) first = at;
  }
  return { moved: pace.moved, first, hunter, heading, dog };
}
const far = () => { const w = area.world; return [bird(1, w.x + w.w - 30, w.y + 30), bird(1, w.x + w.w - 26, w.y + 34)]; };

describe('encounter pace', () => {
  it('brings a far covey into cover ahead when the hunt is quiet', () => {
    const birds = far(), start = birds.map(b => ({ ...b.pos })), { moved, first, hunter, heading, dog } = walk(birds, 24);
    expect(moved).toBe(1); expect(first).toBeLessThan(24);
    for (const [i, b] of birds.entries()) {
      expect(b.pos).not.toEqual(start[i]);
      expect(dist(b.pos, hunter)).toBeLessThan(110); expect(dist(b.pos, dog.pos)).toBeGreaterThan(10);
      expect(Math.cos(Math.atan2(b.pos.y - hunter.y, b.pos.x - hunter.x) - heading)).toBeGreaterThan(-.8);
      expect(landscape.solidAtProperty(b.pos.x, b.pos.y)).toBe(false);
    }
  });
  it('never makes birds, and has none to bring once the ground is hunted out', () => {
    const birds = far(); walk(birds, 120); expect(birds).toHaveLength(2);
    expect(walk(far().map(b => ({ ...b, state: 'escaped' as const })), 60).moved).toBe(0);
  });
  it('leaves birds he has marked down, can see, or whose covey was broken', () => {
    for (const more of [{ single: true }, { heldSingle: true }, { circled: true }]) expect(walk(far().map(b => ({ ...b, ...more })), 60).moved).toBe(0);
    const seen = far(); expect(walk(seen, 60, { watched: [seen[0].id] }).moved).toBe(0);
  });
  it('waits while the dog is on birds, and while the hunter stands still', () => {
    for (const state of ['tracking', 'pointing', 'retrieving']) expect(walk(far(), 60, { state }).moved).toBe(0);
    expect(walk(far(), 60, { still: true }).moved).toBe(0);
  });
  it('gives a find room before the next one, and more of it in a career', () => {
    const flush = (at: number) => at < DT / 1000 ? [{ type: 'covey-flushed' } as HuntSimulationEvent] : [];
    const quick = walk(far(), 140, { each: flush }).first, career = walk(far(), 140, { each: flush, kind: 'career' }).first;
    expect(quick).toBeGreaterThan(40); expect(career).toBeGreaterThan(quick + 20);
  });
  it('brings a flushing dog fewer birds', () => {
    const flush = (at: number) => at < DT / 1000 ? [{ type: 'covey-flushed' } as HuntSimulationEvent] : [];
    expect(walk(far(), 140, { flusher: true, each: flush }).first).toBeGreaterThan(walk(far(), 140, { each: flush }).first * 1.5);
  });
});
