import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import type { Bird } from '../src/game/birds';
import { getBreed } from '../src/game/breeds';
import { Dog, type DogEnv } from '../src/game/dog';
import { developDog, developmentForLevel, SKILL_XP_CAP } from '../src/game/dogDevelopment';
import { searchCharacter, searchFatigue } from '../src/game/dogSearch';
import { DOG_RANGES } from '../src/game/dogRange';
import { mulberry32 } from '../src/game/math';
import { PROPERTY_PX_TO_M as M } from '../src/game/worldUnits';

const DT = 1000 / 30;
const area = getArea('quail-fields');
const RANGE_M = DOG_RANGES.medium.radiusM;
const AHEAD_M = DOG_RANGES.medium.aheadM;

function openField(breedId: string, level: number, options: {
  development?: ReturnType<typeof developmentForLevel>;
  windAngle?: number;
  movingHunter?: boolean;
} = {}) {
  const hunter = { x: 300, y: 300 };
  const start = { x: hunter.x + 5 / M, y: hunter.y - 2 / M };
  const dog = new Dog(start, { breed: getBreed(breedId), level, development: options.development },
    mulberry32(0xd0663d), area.world);
  dog.state = 'quartering';
  dog.heading = 0;
  const env: DogEnv = {
    huntAreaId: area.id,
    hunterPos: hunter,
    workAnchor: { x: hunter.x + AHEAD_M / M, y: hunter.y },
    rangeRadius: RANGE_M / M,
    movementScale: .05,
    windAngle: options.windAngle,
    patches: [],
    trails: [],
  };
  const samples: Array<{ t: number; x: number; y: number; checkingIn: boolean; state: string; gait: string;
    scentStage: string; scentCheck: boolean; pointedBirdId: number | null; dist: number; lateral: number; fwd: number }> = [];
  let checkIns = 0, wasCheckingIn = false;
  const tick = (birds: Bird[] = []) => {
    if (options.movingHunter !== false) {
      hunter.x += 1.5 / 30 / M;
      env.workAnchor!.x = hunter.x + AHEAD_M / M;
    }
    dog.update(DT, birds, env);
    const dx = dog.pos.x - hunter.x, dy = dog.pos.y - hunter.y;
    if (dog.checkingIn && !wasCheckingIn) checkIns++;
    wasCheckingIn = dog.checkingIn;
    samples.push({ t: samples.length * DT / 1000, x: dog.pos.x, y: dog.pos.y,
      checkingIn: dog.checkingIn, state: dog.state, gait: dog.gait, scentStage: dog.scentStage,
      scentCheck: dog.scentCheck, pointedBirdId: dog.pointedBirdId,
      dist: Math.hypot(dx, dy) * M, lateral: dy * M, fwd: dx * M });
  };
  const run = (seconds: number, birds: Bird[] = []) => {
    for (let i = 0; i < seconds * 30; i++) tick(birds);
  };
  return { dog, env, hunter, samples, tick, run, checkIns: () => checkIns };
}

function hiddenBird(x: number, y: number): Bird {
  return { id: 99, coveyId: 99, speciesId: 'bobwhite', pos: { x, y }, state: 'hidden',
    runs: false, runEnergy: 0, restingMs: 0, nerveMs: 60000 };
}

describe('dog search character', () => {
  it('derives a close youngster and an independent veteran from existing breed and progress traits', () => {
    const closeYoung = searchCharacter({ breed: getBreed('griffon'), level: 1 });
    const allRound = searchCharacter({ breed: getBreed('gsp'), level: 8 });
    const wideVeteran = searchCharacter({ breed: getBreed('english-pointer'), level: 8 });

    expect(closeYoung.independence).toBeLessThan(allRound.independence);
    expect(allRound.independence).toBeLessThan(wideVeteran.independence);
    expect(closeYoung.castWidth).toBeLessThan(allRound.castWidth);
    expect(allRound.castWidth).toBeLessThan(wideVeteran.castWidth);
    expect(closeYoung.castAhead).toBeLessThan(wideVeteran.castAhead);
    expect(closeYoung.checkInAfterMs).toBeLessThan(allRound.checkInAfterMs);
    expect(allRound.checkInAfterMs).toBeLessThan(wideVeteran.checkInAfterMs);
    expect(closeYoung.checkInNear).toBeGreaterThan(wideVeteran.checkInNear);
    expect(closeYoung.windLean).toBe(0);
    expect(allRound.windLean).toBeGreaterThan(0);
  });

  it('grounds handling progress and wind craft in the dog’s actual development', () => {
    const breed = getBreed('gsp');
    const fresh = searchCharacter({ breed, level: 1, development: developmentForLevel(1) });
    const handled = searchCharacter({
      breed, level: 1, development: developDog(developmentForLevel(1), { handling: SKILL_XP_CAP }).development,
    });
    expect(handled.independence).toBeGreaterThan(fresh.independence);
    expect(handled.castWidth).toBeGreaterThan(fresh.castWidth);
    expect(handled.checkInAfterMs).toBeGreaterThan(fresh.checkInAfterMs);
    // Scent progress unlocks wind craft; no separate saved personality field.
    const young = searchCharacter({ breed, level: 1, development: developmentForLevel(1) });
    const crafty = searchCharacter({ breed, level: 8, development: developmentForLevel(8) });
    expect(young.windLean).toBe(0);
    expect(crafty.windLean).toBeGreaterThan(0);
  });

  it('lets a spent dog shorten its casts and check in sooner without touching fresh dogs', () => {
    const breed = getBreed('gsp');
    const fresh = searchCharacter({ breed, level: 8 }, 1);
    const spent = searchCharacter({ breed, level: 8 }, 0);
    expect(fresh.fatigue).toBe(0);
    expect(spent.fatigue).toBe(1);
    expect(searchFatigue(.8)).toBe(0);
    expect(searchFatigue(.1)).toBeGreaterThan(0);
    expect(spent.castWidth).toBeLessThan(fresh.castWidth);
    expect(spent.castAhead).toBeLessThan(fresh.castAhead);
    expect(spent.checkInAfterMs).toBeLessThan(fresh.checkInAfterMs);
    expect(spent.windLean).toBeLessThan(fresh.windLean);
  });
});

describe('field search arcs and check-ins', () => {
  it('gives an independent veteran wider open casts than a close youngster at the same working range', () => {
    const development = developmentForLevel(10);
    const close = openField('griffon', 10, { development });
    const independent = openField('english-pointer', 10, { development });
    close.run(40);
    independent.run(40);
    const span = (rows: typeof close.samples) => Math.max(...rows.map(s => s.lateral)) - Math.min(...rows.map(s => s.lateral));
    const meanAbsLat = (rows: typeof close.samples) => rows.reduce((sum, s) => sum + Math.abs(s.lateral), 0) / rows.length;
    expect(span(independent.samples)).toBeGreaterThan(span(close.samples));
    expect(meanAbsLat(independent.samples)).toBeGreaterThan(meanAbsLat(close.samples));
  });

  it('makes a close youngster swing back toward the handler in quiet terrain, then recast, without a point pose', () => {
    const close = openField('griffon', 1);
    close.run(30);
    expect(close.checkIns()).toBeGreaterThan(0);
    const first = close.samples.findIndex(s => s.checkingIn);
    expect(first).toBeGreaterThan(0);
    const during = close.samples.slice(first, first + 90).filter(s => s.checkingIn);
    expect(during.length).toBeGreaterThan(0);
    for (const s of during) {
      expect(s.state).toBe('quartering');
      expect(s.gait).toBe('run');
      expect(s.scentStage).toBe('none');
      expect(s.scentCheck).toBe(false);
      expect(s.pointedBirdId).toBeNull();
    }
    // It closes toward the gun during the check-in, then works back out.
    const before = close.samples[first - 1], end = during.at(-1)!;
    expect(end.dist).toBeLessThan(before.dist);
    const after = close.samples.slice(first + 90).find(s => !s.checkingIn);
    expect(after).toBeDefined();
    expect(Math.max(...close.samples.slice(first + 90).map(s => s.dist))).toBeGreaterThan(end.dist);
    // A wide veteran checks back much less often over the same quiet spell.
    const veteran = openField('english-pointer', 8);
    veteran.run(30);
    expect(close.checkIns()).toBeGreaterThan(veteran.checkIns());
  });

  it('keeps quiet check-ins out of legacy screen-space search and handler-directed casts', () => {
    const legacy = openField('griffon', 1);
    legacy.env.rangeRadius = undefined;
    legacy.env.movementScale = undefined;
    legacy.run(30);
    expect(legacy.checkIns()).toBe(0);

    const cast = openField('griffon', 1);
    cast.dog.command({ kind: 'cast', target: { x: cast.hunter.x + 20 / M, y: cast.hunter.y } }, [], cast.hunter);
    cast.run(20);
    expect(cast.checkIns()).toBe(0);
  });

  it('leans a wind-craft veteran’s open cast upwind, while a tier-0 youngster ignores the wind', () => {
    const veteranSouth = openField('english-pointer', 10, { windAngle: Math.PI / 2, movingHunter: false });
    const veteranNorth = openField('english-pointer', 10, { windAngle: -Math.PI / 2, movingHunter: false });
    // Give the stationary handler a known heading so the open sweep runs.
    for (const f of [veteranSouth, veteranNorth]) {
      f.dog.update(DT, [], { ...f.env, hunterPos: { ...f.hunter } });
      f.env.hunterPos!.x += 2.1; f.env.workAnchor!.x += 2.1;
      f.tick();
      f.env.hunterPos!.x -= 2.1; f.env.workAnchor!.x -= 2.1;
      f.run(18);
    }
    const meanLateral = (rows: typeof veteranSouth.samples) => rows.reduce((sum, s) => sum + s.lateral, 0) / rows.length;
    // Wind toward +y puts the upwind side north (−y); the opposite wind mirrors it.
    expect(meanLateral(veteranSouth.samples)).toBeLessThan(meanLateral(veteranNorth.samples) - .25);

    const youngSouth = openField('griffon', 1, { windAngle: Math.PI / 2 });
    const youngNorth = openField('griffon', 1, { windAngle: -Math.PI / 2 });
    youngSouth.run(18);
    youngNorth.run(18);
    expect(youngSouth.samples.map(s => [s.x, s.y])).toEqual(youngNorth.samples.map(s => [s.x, s.y]));
  });

  it('never reads a distant concealed bird while searching or checking in', () => {
    const empty = openField('griffon', 1);
    const occupied = openField('griffon', 1);
    const distant = hiddenBird(1400, 900);
    empty.run(30);
    occupied.run(30, [distant]);
    expect(occupied.samples.map(s => [s.x, s.y, s.checkingIn]))
      .toEqual(empty.samples.map(s => [s.x, s.y, s.checkingIn]));
    expect(distant.state).toBe('hidden');
  });

  it('hands a quiet check-in back to a handler cast or a downed bird without dropping the bird', () => {
    const cast = openField('griffon', 1);
    while (!cast.dog.checkingIn && cast.samples.length < 30 * 30) cast.tick();
    expect(cast.dog.checkingIn).toBe(true);
    expect(cast.dog.command({ kind: 'cast', target: { x: cast.hunter.x + 20 / M, y: cast.hunter.y } }, [], cast.hunter)).toBe('cast');
    expect(cast.dog.checkingIn).toBe(false);
    cast.tick();
    expect(cast.dog.checkingIn).toBe(false);

    const fall = openField('griffon', 1);
    while (!fall.dog.checkingIn && fall.samples.length < 30 * 30) fall.tick();
    const downed: Bird = { ...hiddenBird(fall.dog.pos.x + 2, fall.dog.pos.y), id: 7, state: 'downed',
      marked: true, fallPos: { x: fall.dog.pos.x + 2, y: fall.dog.pos.y } };
    fall.tick([downed]);
    expect(fall.dog.state).toBe('retrieving');
    expect(fall.dog.checkingIn).toBe(false);
  });

  it('cancels a check-in for scent, recall and whoa, and repeats identically from the same seed', () => {
    const a = openField('griffon', 1), b = openField('griffon', 1);
    a.run(15); b.run(15);
    expect(a.samples.map(s => [s.x, s.y, s.checkingIn])).toEqual(b.samples.map(s => [s.x, s.y, s.checkingIn]));
    const checking = openField('griffon', 1);
    while (!checking.dog.checkingIn && checking.samples.length < 30 * 30) checking.tick();
    expect(checking.dog.checkingIn).toBe(true);
    // A real scent contact takes priority over the swing back.
    const awayX = checking.dog.pos.x - checking.hunter.x, awayY = checking.dog.pos.y - checking.hunter.y;
    const awayLen = Math.hypot(awayX, awayY) || 1;
    const bird = hiddenBird(checking.dog.pos.x + awayX / awayLen * 10,
      checking.dog.pos.y + awayY / awayLen * 10);
    checking.tick([bird]);
    expect(checking.dog.state).toBe('tracking');
    expect(checking.dog.checkingIn).toBe(false);

    const recalled = openField('griffon', 1);
    while (!recalled.dog.checkingIn && recalled.samples.length < 30 * 30) recalled.tick();
    recalled.env.recall = true;
    recalled.tick();
    expect(recalled.dog.state).toBe('recalled');
    expect(recalled.dog.checkingIn).toBe(false);

    const stopped = openField('griffon', 1);
    while (!stopped.dog.checkingIn && stopped.samples.length < 30 * 30) stopped.tick();
    expect(stopped.dog.command({ kind: 'whoa' }, [], stopped.hunter)).toBe('stopped');
    stopped.tick();
    expect(stopped.dog.state).toBe('whoa');
    expect(stopped.dog.checkingIn).toBe(false);
  });
});
