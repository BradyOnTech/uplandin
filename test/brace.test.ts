import { describe, expect, it, vi, afterEach } from 'vitest';
import { getArea } from '../src/game/areas';
import { updateBirds, type Bird } from '../src/game/birds';
import { BraceLanes, braceRangeM } from '../src/game/braceLanes';
import { getBreed } from '../src/game/breeds';
import { Dog, type DogEnv } from '../src/game/dog';
import { HuntSimulation } from '../src/game/huntSimulation';
import { LandscapeModel } from '../src/game/landscape';
import { mulberry32 } from '../src/game/math';
import { createHunt, emptyDogWork } from '../src/game/state';
import { dogCommandFeedback, dogLiveCallout } from '../src/three/dogFeedback';
import { braceDogStatus } from '../src/three/dogLocator';
import { focusedFieldDog } from '../src/three/fieldDogFocus';

const TICK = 1000 / 30;
afterEach(() => vi.restoreAllMocks());

describe('two dogs share the ground', () => {
  it('gives each a side, and trades sides now and then with one passing in front', () => {
    const lanes = new BraceLanes(), hunting = ['quartering', 'quartering'] as const;
    expect(lanes.offset(0, 34).left).toBeCloseTo(-lanes.offset(1, 34).left, 6);
    expect(lanes.offset(0, 34).left).toBeGreaterThan(12);
    let closest = Infinity, crossedAt = 0;
    for (let ms = 0; ms < 70_000; ms += 100) {
      lanes.update(100, hunting);
      const a = { ...lanes.offset(0, 34) }, b = { ...lanes.offset(1, 34) };
      closest = Math.min(closest, Math.hypot(a.left - b.left, a.ahead - b.ahead));
      if (!crossedAt && a.left < 0) crossedAt = ms;
    }
    expect(crossedAt).toBeGreaterThan(40_000);
    expect(lanes.offset(0, 34).left).toBeLessThan(-12);
    expect(closest).toBeGreaterThan(5);
  });

  it('never pulls a dog off scent or a point to trade sides', () => {
    const lanes = new BraceLanes();
    for (let ms = 0; ms < 300_000; ms += 100) lanes.update(100, ['quartering', 'tracking']);
    expect(lanes.offset(0, 34).left).toBeGreaterThan(12);
    expect(braceRangeM(34, 1)).toBe(34);
  });

  it('passes over cover the other dog has checked or is working', () => {
    const area = getArea('quail-fields');
    const make = (x: number) => new Dog({ x, y: 300 }, { breed: getBreed('gsp'), level: 6 }, mulberry32(4), area.world);
    const a = make(300), b = make(304), hunter = { x: 302, y: 320 };
    const env = (mate: Dog): DogEnv => ({ hunterPos: hunter, workAnchor: { x: 302, y: 296 }, rangeRadius: 36, momentum: true, movementScale: .14,
      patches: area.patches, trails: area.trails, huntAreaId: 'quail-fields', huntStyle: 'quail', packmate: mate });
    let both = 0, together = 0;
    for (let i = 0; i < 30 * 60; i++) {
      hunter.y -= .02; a.update(TICK, [], env(b)); b.update(TICK, [], env(a));
      if (a.beat && b.beat) { both++; if (a.beat.key === b.beat.key) together++; }
    }
    expect(both).toBeGreaterThan(300);
    expect(together).toBe(0);
  });
});

/** Dog 0 holds a point 13 yd short of its bird; dog 1 hunts at `mate`. */
function pointed(mate: { x: number; y: number }, heading: number) {
  const area = getArea('quail-fields'), hunt = createHunt(area, mulberry32(11), { wind: 'calm', condition: 'mild' });
  const bird: Bird = { id: 9001, coveyId: 77, speciesId: 'bobwhite', pos: { x: 400, y: 300 }, state: 'hidden', runs: false,
    runEnergy: 2500, restingMs: 0, nerveMs: 900_000, approachRoll: .5 };
  hunt.birds = [bird]; hunt.hunterPos = { x: 330, y: 300 }; hunt.dogWork.push(emptyDogWork());
  const dogs = [{ x: 387, y: 300 }, mate].map(pos => new Dog({ ...pos }, { breed: getBreed('gsp'), level: 9 }, () => .999, area.world));
  dogs[0].state = 'pointing'; dogs[0].gait = 'still'; dogs[0].pointedBirdId = bird.id; dogs[0].heading = 0;
  dogs[1].state = 'quartering'; dogs[1].heading = heading;
  const sim = new HuntSimulation({ hunt, dogs, area, rng: () => .999, continuousEncounter: true });
  const motion = dogs.map(() => ({ momentum: true, movementScale: .14, rangeRadius: 36 }));
  const step = (extra = {}) => sim.update(TICK, { hunterPos: { ...hunt.hunterPos }, dogMotion: motion, ...extra });
  return { hunt, dogs, bird, step };
}
const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('backing in the open field', () => {
  it('sees the point, walks in behind it and stands, never nearer the birds than the dog that found them', () => {
    vi.spyOn(LandscapeModel.prototype, 'heightAtProperty').mockReturnValue(0);
    const f = pointed({ x: 368, y: 306 }, 0), start = between(f.dogs[0].pos, f.dogs[1].pos);
    let walked = false, nearest = Infinity;
    for (let i = 0; i < 30 * 12; i++) {
      f.step();
      if (f.dogs[1].state === 'honoring' && f.dogs[1].gait === 'track') walked = true;
      nearest = Math.min(nearest, between(f.dogs[1].pos, f.bird.pos));
    }
    expect(f.dogs[1].state).toBe('honoring'); expect(f.dogs[1].gait).toBe('still');
    expect(walked).toBe(true);
    expect(between(f.dogs[0].pos, f.dogs[1].pos)).toBeLessThan(start);
    expect(nearest).toBeGreaterThan(between(f.dogs[0].pos, f.bird.pos));
    expect(f.hunt.dogWork[1].backs).toBe(1);
  });

  it('cannot back a point it cannot see: over a rise, or too far off', () => {
    const height = vi.spyOn(LandscapeModel.prototype, 'heightAtProperty').mockImplementation((x: number) => x > 372 && x < 380 ? 3 : 0);
    const hidden = pointed({ x: 365, y: 300 }, 0);
    hidden.step({ commands: [{ kind: 'whoa', to: 1 }] }); // stood still, looking right at it
    hidden.dogs[1].state = 'quartering';
    for (let i = 0; i < 12; i++) hidden.step();
    expect(hidden.dogs[1].state).not.toBe('honoring');
    height.mockReturnValue(0);
    const far = pointed({ x: 310, y: 300 }, 0);
    for (let i = 0; i < 12; i++) far.step();
    expect(far.dogs[1].state).not.toBe('honoring');
  });

  it('stops easing in on whoa', () => {
    vi.spyOn(LandscapeModel.prototype, 'heightAtProperty').mockReturnValue(0);
    const f = pointed({ x: 360, y: 306 }, 0);
    for (let i = 0; i < 60 && f.dogs[1].state !== 'honoring'; i++) f.step();
    expect(f.dogs[1].state).toBe('honoring');
    f.step({ commands: [{ kind: 'whoa' }] });
    for (let i = 0; i < 30; i++) f.step(); // time to pull up
    const at = { ...f.dogs[1].pos };
    for (let i = 0; i < 60; i++) f.step();
    expect(between(at, f.dogs[1].pos)).toBeLessThan(.01);
  });
});

describe('talking to one dog of a brace', () => {
  it('gives a command and the whistle only to that dog', () => {
    const f = pointed({ x: 320, y: 340 }, 0);
    f.dogs[0].state = 'quartering'; f.dogs[0].pointedBirdId = null; f.bird.pos = { x: 900, y: 900 };
    const events = f.step({ commands: [{ kind: 'whoa', to: 1 }] });
    expect(events).toContainEqual({ type: 'command', kind: 'whoa', responses: ['stopped'], dogs: [1] });
    expect(f.dogs[1].state).toBe('whoa'); expect(f.dogs[0].state).toBe('quartering');
    f.step({ recall: true, recallTo: 1 });
    expect(['recalled', 'heel']).toContain(f.dogs[1].state); expect(f.dogs[0].state).toBe('quartering');
    f.dogs[1].state = 'heel'; // a second whistle sends just that one on
    f.step({ recall: true, recallTo: 1 });
    expect(f.dogs[1].state).not.toBe('heel'); expect(f.dogs[0].state).not.toBe('recalled');
  });

  it('names the dog on screen without giving away hidden work', () => {
    expect(dogCommandFeedback('whoa', ['stopped'], ['whoa'], ['Rex'], 'Rex')).toBe('Whoa, Rex · stops');
    expect(dogLiveCallout({ kind: 'command', command: 'whoa', responses: ['stopped'], states: ['whoa'], to: 'Rex' }, 'x', 0)).toBe('Whoa, Rex');
    expect(braceDogStatus('DOG ON POINT', 'Ada')).toBe('ADA ON POINT');
    expect(braceDogStatus('SCENT CHECK', 'Ada')).toBe('ADA · SCENT CHECK');
    const dogs = [{ state: 'quartering' as const, carryingBirdId: null }, { state: 'quartering' as const, carryingBirdId: null }];
    expect(focusedFieldDog(dogs, 1)).toBe(dogs[1]);
    expect(focusedFieldDog([{ ...dogs[0], state: 'pointing' }, dogs[1]], 1)?.state).toBe('pointing');
  });
});

it('birds run from whichever dog is nearest, not only the first', () => {
  const run = (mate: { x: number; y: number } | null) => {
    const bird = { id: 1, coveyId: 1, speciesId: 'ringneck', pos: { x: 300, y: 300 }, state: 'hidden', runs: true, runEnergy: 2500, restingMs: 0, nerveMs: 5000 } as Bird;
    for (let i = 0; i < 20; i++) updateBirds(TICK, [bird], { x: 100, y: 300 }, { packmates: mate ? [{ pos: mate, workedId: null }] : [] });
    return bird.pos.x;
  };
  expect(run(null)).toBe(300);
  expect(run({ x: 320, y: 300 })).toBeLessThan(300);
});
