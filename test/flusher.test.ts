import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import type { Bird } from '../src/game/birds';
import { getBreed, isFlusher, POINTING_BREEDS } from '../src/game/breeds';
import { awaitsFirstPoint, type KennelDog } from '../src/game/career';
import { Dog, FLUSHER_RANGE, type DogEnv } from '../src/game/dog';
import { developmentFromHunt } from '../src/game/dogDevelopment';
import { dogFinds, dogReport } from '../src/game/dogReport';
import { buildFieldStory } from '../src/game/fieldStory';
import { resolveThreeHuntProfile } from '../src/game/gameplayMode';
import { HuntSimulation, type HuntSimulationEvent } from '../src/game/huntSimulation';
import { mulberry32 } from '../src/game/math';
import { createHunt, emptyDogWork } from '../src/game/state';
import { dogWorkLabel } from '../src/three/dogLocator';
import { focusedFieldDog } from '../src/three/fieldDogFocus';

const area = getArea('quail-fields');
const covey = (at = { x: 300, y: 300 }, speciesId = 'bobwhite', id = 9001): Bird => ({
  id, coveyId: 77, speciesId, pos: { ...at }, state: 'hidden', runs: false, runEnergy: 2500, restingMs: 0, nerveMs: 600_000,
});

/** A setter on point with the hunter just behind it, and a cocker out to one side. */
function braceAtPoint() {
  const hunt = createHunt(area, mulberry32(11), { wind: 'calm', condition: 'mild' }), bird = covey();
  hunt.birds = [bird]; hunt.hunterPos = { x: 284, y: 300 };
  const dog = (breed: string, x: number, y: number, seed: number) => new Dog({ x, y }, { breed: getBreed(breed), level: 8 }, mulberry32(seed), area.world);
  const setter = dog('english-setter', 288, 300, 12), cocker = dog('english-cocker', 282, 309, 14);
  setter.state = 'pointing'; setter.gait = 'still'; setter.pointedBirdId = bird.id; setter.steadied = true;
  cocker.state = 'quartering';
  const simulation = new HuntSimulation({ hunt, dogs: [setter, cocker], area, rng: mulberry32(13), continuousEncounter: true });
  const motion = { momentum: true, movementScale: .06, effortScale: .05, rangeRadius: 40 };
  const run = (seconds: number, commands: { kind: 'release' | 'flush' }[] = []): HuntSimulationEvent[] => {
    const events: HuntSimulationEvent[] = [];
    for (let i = 0; i < seconds * 30; i++) events.push(...simulation.update(1000 / 30, { hunterPos: { ...hunt.hunterPos }, recall: false, dogMotion: [motion, motion], commands: i ? [] : commands } as never));
    return events;
  };
  return { hunt, bird, setter, cocker, simulation, run };
}

describe('the flushing dog', () => {
  it('comes in and sits by the hunter while another dog has a point', () => {
    const f = braceAtPoint(); f.run(4);
    expect(f.cocker.readyToFlush).toBe(true);
    expect(f.cocker.gait).toBe('still');
    expect(Math.hypot(f.cocker.pos.x - f.hunt.hunterPos.x, f.cocker.pos.y - f.hunt.hunterPos.y)).toBeLessThan(4);
    expect(f.bird.state).toBe('hidden');
    expect(f.setter.state).toBe('pointing');
  });

  it.each(['release', 'flush'] as const)('goes in on "%s" and puts up the bird the pointing dog holds', kind => {
    const f = braceAtPoint(); f.run(4);
    const events = f.run(8, [{ kind }]);
    expect(events.find(event => event.type === 'command')).toMatchObject({ kind: 'flush', responses: ['sent-in'], dogs: [1] });
    expect(events.find(event => event.type === 'covey-flushed')).toMatchObject({ cause: 'flusher', pointingSlot: 0, flushingSlot: 1, pointCredit: true });
    expect(f.hunt.dogWork[1]).toMatchObject({ flushes: 1, sentIn: 1 });
    expect(f.hunt.dogWork[0]).toMatchObject({ pointFlushes: 1 });
    expect(f.hunt.dogWork[0].flushes).toBeUndefined();
  });

  it('winds far less than a pointing dog on open ground, and the same in heavy pheasant cover', () => {
    const at = { x: 300, y: 300 }, bird = covey({ x: 310, y: 300 }, 'ringneck');
    const env = { wind: 0, scentMult: 1, movementScale: .06, rangeRadius: 40 } as unknown as DogEnv;
    const reach = (breed: string, extra: Partial<DogEnv> = {}) => {
      // The same nose on both, so only the way each hunts tells.
      const dog = new Dog(at, { breed: { ...getBreed(breed), stats: getBreed('english-setter').stats, xpRate: 1 }, level: 8 }, mulberry32(3), area.world);
      return (dog as unknown as { liveScentDistance(b: Bird, e: DogEnv): number }).liveScentDistance(bird, { ...env, ...extra });
    };
    expect(reach('english-cocker')).toBeLessThan(reach('english-setter') * .3);
    expect(reach('english-cocker', { heavyCover: () => true })).toBeCloseTo(reach('english-setter'), 5);
  });

  it('counts only pheasants inside a broad stand as heavy cover', () => {
    const land = getArea('pheasant-coverts'), hunt = createHunt(land, mulberry32(5));
    const simulation = new HuntSimulation({ hunt, dogs: [], area: land, continuousEncounter: true }) as unknown as { inHeavyCover(b: Bird): boolean };
    const broad = land.patches.find(p => Math.min(p.w, p.h) >= 18)!, thin = land.patches.find(p => Math.min(p.w, p.h) < 18);
    const middle = (p: { x: number; y: number; w: number; h: number }) => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
    expect(simulation.inHeavyCover(covey(middle(broad), 'ringneck'))).toBe(true);
    expect(simulation.inHeavyCover(covey(middle(broad), 'bobwhite'))).toBe(false);
    if (thin && !land.patches.some(p => Math.min(p.w, p.h) >= 18 && middle(thin).x >= p.x && middle(thin).x <= p.x + p.w && middle(thin).y >= p.y && middle(thin).y <= p.y + p.h))
      expect(simulation.inHeavyCover(covey(middle(thin), 'ringneck'))).toBe(false);
  });

  it('hunts within gun range whatever the dog-range setting', () => {
    const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed('english-cocker'), level: 8 }, mulberry32(3));
    const range = (rangeRadius: number) => (dog as unknown as { effectiveRangeRadius(e: DogEnv): number }).effectiveRangeRadius({ rangeRadius } as DogEnv);
    expect(range(30)).toBe(FLUSHER_RANGE);
    expect(range(120)).toBe(FLUSHER_RANGE);
  });

  it('is reported by its flushes and never told off for having no points', () => {
    const work = { ...emptyDogWork(), flushes: 3, sentIn: 2, retrieves: 1 }, report = dogReport('Pip', work);
    expect(report.stats.map(stat => [stat.label, stat.value])).toEqual([['Flushes', 3], ['Sent in', 2], ['Retrieves', 1]]);
    expect(report.notes.join(' ')).not.toMatch(/No points/);
    expect(dogFinds(work)).toBe(3);
    expect(developmentFromHunt(work)).toMatchObject({ scent: 7.5, steadiness: 6 });
    expect(dogReport('Pip', { ...emptyDogWork(), flushes: 0 }).notes[0]).toMatch(/Nothing in the cover/);
  });

  it('is named in the field story for what it put up', () => {
    const f = braceAtPoint(); f.run(4); f.run(8, [{ kind: 'flush' }]);
    expect(buildFieldStory(f.hunt, { dogNames: ['Ada', 'Pip'] }).lines[0]).toMatch(/Ada held .* and Pip put it up/);
  });

  it('awaits no first point and is kept out of drills built on one', () => {
    expect(awaitsFirstPoint({ id: 'd1', name: 'Pip', breedId: 'english-cocker', xp: 0, level: 1, bornSeason: 1 } as KennelDog)).toBe(false);
    expect(POINTING_BREEDS.some(breed => isFlusher(breed.id))).toBe(false);
    expect(resolveThreeHuntProfile('?training=planted-birds&mode=quick&breed=english-cocker', null).breedId).toBe('gsp');
  });

  it('is described by its own work, and followed only when nothing is on point', () => {
    const dog = { scentStage: 'none' as const, carryingBirdId: null, flusher: true };
    expect(dogWorkLabel({ ...dog, state: 'honoring' })).toBe('DOG AT YOUR SIDE');
    expect(dogWorkLabel({ ...dog, state: 'flushing' })).toBe('DOG GOING IN');
    expect(dogWorkLabel({ ...dog, state: 'tracking' })).toBe('DOG MAKING GAME');
    const point = { state: 'pointing' as const, carryingBirdId: null }, going = { state: 'flushing' as const, carryingBirdId: null }, search = { state: 'quartering' as const, carryingBirdId: null };
    expect(focusedFieldDog([going, point])).toBe(point);
    expect(focusedFieldDog([search, going])).toBe(going);
  });
});
