import { describe, expect, it } from 'vitest';
import { AREAS, getArea } from '../src/game/areas';
import { spawnBirds, resetBirdIdsForTest, RUNNER_NERVE_FACTOR, YOUNG_NERVE_MULT } from '../src/game/birds';
import { getBreed } from '../src/game/breeds';
import { chukarSolidAt } from '../src/game/chukarCanyon';
import {
  dayNerveRoll,
  dayRunnerChance,
  dayScatterScale,
  daySizeRoll,
  expectedCoveySize,
  NEUTRAL_DAY,
  planDayCharacter,
  type DayCharacter,
} from '../src/game/dayCharacter';
import { Dog } from '../src/game/dog';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { HuntSimulation } from '../src/game/huntSimulation';
import { LandscapeModel } from '../src/game/landscape';
import { dist, mulberry32 } from '../src/game/math';
import { getSpecies } from '../src/game/species';
import { createHunt, type HuntState } from '../src/game/state';
import { timeNerveMult } from '../src/game/timeOfDay';

function lcg(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function byCovey<T extends { coveyId: number }>(birds: T[]): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const bird of birds) groups.set(bird.coveyId, [...(groups.get(bird.coveyId) ?? []), bird]);
  return groups;
}

function coveyShape(birds: ReturnType<typeof spawnBirds>) {
  const groups = [...byCovey(birds).values()];
  let widest = 0;
  for (const members of groups) for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
    widest = Math.max(widest, dist(members[i].pos, members[j].pos));
  }
  return {
    coveys: groups.length,
    meanSize: birds.length / groups.length,
    widest,
    sizes: groups.map(members => members.length),
  };
}

function baseNerve(bird: ReturnType<typeof spawnBirds>[number]): number {
  return bird.nerveMs / (bird.runs ? RUNNER_NERVE_FACTOR : 1) / (bird.young ? YOUNG_NERVE_MULT : 1);
}

function birdIdentity(birds: HuntState['birds']) {
  return birds.map(bird => ({
    id: bird.id, coveyId: bird.coveyId, speciesId: bird.speciesId, pos: bird.pos, state: bird.state,
    sex: bird.sex, young: bird.young, runs: bird.runs, runEnergy: bird.runEnergy, restingMs: bird.restingMs,
    approachRoll: bird.approachRoll,
  }));
}

describe('deterministic day character', () => {
  it('derives a stable, ground-specific field character from weather and wind, never the hour', () => {
    const plain = { areaId: 'quail-fields', windStrength: 'calm' as const, condition: 'mild' as const };
    const first = planDayCharacter(41, plain);
    expect(planDayCharacter(41, plain)).toEqual(first);
    expect(planDayCharacter(41, { ...plain, areaId: 'pheasant-coverts' })).not.toEqual(first);

    const seen = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) {
      const plan = planDayCharacter(seed, plain);
      expect(plan.hold).toBeGreaterThanOrEqual(-1);
      expect(plan.hold).toBeLessThanOrEqual(1);
      expect(plan.pack).toBeGreaterThanOrEqual(-1);
      expect(plan.pack).toBeLessThanOrEqual(1);
      expect(Math.abs(plan.hold)).toBeGreaterThanOrEqual(.22 - 1e-12);
      seen.add(`${plan.hold.toFixed(4)},${plan.pack.toFixed(4)}`);
    }
    expect(seen.size).toBe(80);

    const frostCalm = { ...plain, windStrength: 'calm' as const, condition: 'frost' as const };
    const hotStrong = { ...plain, windStrength: 'strong' as const, condition: 'hot' as const };
    let frostPack = 0, hotPack = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const frost = planDayCharacter(seed, frostCalm), hot = planDayCharacter(seed, hotStrong);
      // Individual hold is the same stream regardless of weather; weather
      // and wind only lean the covey packing, never re-roll the seed's hold.
      expect(hot.hold).toBe(frost.hold);
      frostPack += frost.pack;
      hotPack += hot.pack;
    }
    expect(frostPack / 80).toBeGreaterThan(hotPack / 80 + .06);
  });

  it('bends only within each species existing ranges and keeps neutral rolls exact', () => {
    for (const hold of [-1, -.6, 0, .6, 1]) {
      const samples = Array.from({ length: 41 }, (_, i) => i / 40);
      const rolled = samples.map(u => dayNerveRoll(u, hold));
      for (let i = 1; i < rolled.length; i++) expect(rolled[i]).toBeGreaterThanOrEqual(rolled[i - 1]);
      expect(rolled[0]).toBe(0);
      expect(rolled[40]).toBe(1);
      if (hold === 0) expect(rolled).toEqual(samples);
    }
    const mean = (bias: number, fn: (u: number, b: number) => number) =>
      Array.from({ length: 101 }, (_, i) => fn(i / 100, bias)).reduce((a, b) => a + b, 0) / 101;
    expect(mean(1, dayNerveRoll)).toBeGreaterThan(mean(0, dayNerveRoll) + .12);
    expect(mean(-1, dayNerveRoll)).toBeLessThan(mean(0, dayNerveRoll) - .12);
    expect(mean(1, daySizeRoll)).toBeGreaterThan(mean(0, daySizeRoll) + .12);
    expect(mean(-1, daySizeRoll)).toBeLessThan(mean(0, daySizeRoll) - .12);

    expect(dayScatterScale(-1)).toBe(1);
    expect(dayScatterScale(0)).toBe(1);
    expect(dayScatterScale(1)).toBeCloseTo(.7, 10);

    for (const base of [0, .05, .2, .75, .8, 1]) {
      let previous = Infinity;
      for (const hold of [-1, -.5, 0, .5, 1]) {
        const chance = dayRunnerChance(base, hold);
        expect(chance).toBeGreaterThanOrEqual(0);
        expect(chance).toBeLessThanOrEqual(1);
        expect(chance).toBeLessThanOrEqual(previous);
        previous = chance;
      }
      expect(dayRunnerChance(base, 0)).toBe(base);
    }

    for (const id of ['bobwhite', 'ringneck', 'woodcock', 'chukar', 'california-quail']) {
      const species = getSpecies(id);
      const neutral = expectedCoveySize(species, 0);
      expect(neutral).toBe((species.coveyMin + species.coveyMax) / 2);
      const packed = expectedCoveySize(species, 1), loose = expectedCoveySize(species, -1);
      if (species.coveyMax > species.coveyMin) {
        expect(packed).toBeGreaterThan(neutral);
        expect(loose).toBeLessThan(neutral);
      } else {
        expect(packed).toBe(neutral);
        expect(loose).toBe(neutral);
      }
      for (const value of [packed, neutral, loose]) {
        expect(value).toBeGreaterThanOrEqual(species.coveyMin);
        expect(value).toBeLessThanOrEqual(species.coveyMax);
      }
    }
    expect(expectedCoveySize(getSpecies('woodcock'), 1)).toBe(1);
  });

  it('keeps the neutral day byte-for-byte identical to the legacy spawn rules', () => {
    const cfg = {
      patches: [{ x: 20, y: 20, w: 400, h: 300 }], birdCount: 42,
      speciesMix: [{ speciesId: 'bobwhite', weight: .6 }, { speciesId: 'ringneck', weight: .4 }],
      mixedCoveys: true, nerveMult: .9,
    };
    resetBirdIdsForTest();
    const legacy = spawnBirds(cfg, lcg(31));
    resetBirdIdsForTest();
    expect(spawnBirds({ ...cfg, dayCharacter: NEUTRAL_DAY }, lcg(31))).toEqual(legacy);
    resetBirdIdsForTest();
    expect(spawnBirds({ ...cfg, dayCharacter: { hold: 0, pack: 0 } }, lcg(31))).toEqual(legacy);
  });

  it('shifts hold and run within species ranges without moving a single bird', () => {
    const cfg = {
      patches: [{ x: 0, y: 0, w: 600, h: 500 }], birdCount: 240,
      speciesMix: [{ speciesId: 'ringneck', weight: 1 }],
    };
    const run = (hold: number) => {
      resetBirdIdsForTest();
      return spawnBirds({ ...cfg, dayCharacter: { hold, pack: 0 } }, lcg(77));
    };
    const settled = run(1), neutral = run(0), restless = run(-1);
    const shape = (birds: typeof settled) => birds.map(bird => ({
      id: bird.id, coveyId: bird.coveyId, pos: bird.pos, young: bird.young, sex: bird.sex,
    }));
    // Hold only bends individual thresholds, never the population stream or layout.
    expect(shape(settled)).toEqual(shape(neutral));
    expect(shape(restless)).toEqual(shape(neutral));
    // The raw approach/covey-disposition roll stays independent of hold.
    const approachRolls = (birds: typeof settled) => birds.map(bird => bird.approachRoll);
    expect(approachRolls(settled)).toEqual(approachRolls(neutral));
    expect(approachRolls(restless)).toEqual(approachRolls(neutral));

    const share = (birds: typeof settled) => birds.filter(bird => bird.runs).length / birds.length;
    expect(share(settled)).toBeLessThan(share(neutral) - .05);
    expect(share(restless)).toBeGreaterThan(share(neutral) + .05);
    expect(settled.filter(bird => bird.runs).every(bird => neutral.find(candidate => candidate.id === bird.id)!.runs)).toBe(true);
    expect(neutral.filter(bird => bird.runs).every(bird => restless.find(candidate => candidate.id === bird.id)!.runs)).toBe(true);

    const average = (birds: typeof settled) => birds.reduce((sum, bird) => sum + baseNerve(bird), 0) / birds.length;
    expect(average(settled)).toBeGreaterThan(average(neutral) * 1.08);
    expect(average(restless)).toBeLessThan(average(neutral) * .92);
    settled.forEach((bird, i) => {
      expect(baseNerve(bird)).toBeGreaterThanOrEqual(baseNerve(neutral[i]));
      expect(baseNerve(neutral[i])).toBeGreaterThanOrEqual(baseNerve(restless[i]));
      const species = getSpecies('ringneck');
      expect(baseNerve(bird)).toBeGreaterThanOrEqual(species.nerveMinMs - 1e-6);
      expect(baseNerve(bird)).toBeLessThanOrEqual(species.nerveMaxMs + 1e-6);
    });
    expect(settled.some((bird, i) => baseNerve(bird) > baseNerve(neutral[i]))).toBe(true);
    expect(restless.some((bird, i) => baseNerve(bird) < baseNerve(neutral[i]))).toBe(true);
  });

  it('packs and loosens coveys only within each species authored size and radius', () => {
    const species = getSpecies('bobwhite');
    const cfg = {
      patches: [{ x: 0, y: 0, w: 600, h: 500 }], birdCount: 180,
      speciesMix: [{ speciesId: 'bobwhite', weight: 1 }],
    };
    const run = (pack: number): DayCharacter => ({ hold: 0, pack });
    const spawn = (pack: number) => {
      resetBirdIdsForTest();
      return spawnBirds({ ...cfg, dayCharacter: run(pack) }, lcg(13));
    };
    const packed = spawn(1), neutral = spawn(0), loose = spawn(-1);
    const packedShape = coveyShape(packed), neutralShape = coveyShape(neutral), looseShape = coveyShape(loose);
    expect(packedShape.meanSize).toBeGreaterThan(neutralShape.meanSize + .4);
    expect(looseShape.meanSize).toBeLessThan(neutralShape.meanSize - .4);
    expect(packedShape.coveys).toBeLessThan(neutralShape.coveys);
    expect(looseShape.coveys).toBeGreaterThan(neutralShape.coveys);
    expect(packedShape.widest).toBeLessThanOrEqual(neutralShape.widest + 1e-9);
    expect(packedShape.widest).toBeGreaterThanOrEqual(neutralShape.widest * .55);
    expect(looseShape.widest).toBeLessThanOrEqual((species.coveyJitter ?? 10) * 2 + 1e-6);

    for (const birds of [packed, neutral, loose]) {
      for (const members of byCovey(birds).values()) {
        expect(members.length).toBeGreaterThanOrEqual(1);
        expect(members.length).toBeLessThanOrEqual(species.coveyMax);
        for (const bird of members) {
          expect(bird.pos.x).toBeGreaterThanOrEqual(0);
          expect(bird.pos.x).toBeLessThanOrEqual(600);
          expect(bird.pos.y).toBeGreaterThanOrEqual(0);
          expect(bird.pos.y).toBeLessThanOrEqual(500);
        }
      }
    }
  });

  it('preserves mixed-property species shares while covey sizes move', () => {
    const cfg = {
      patches: [{ x: 0, y: 0, w: 800, h: 600 }], birdCount: 360,
      speciesMix: [{ speciesId: 'ringneck', weight: .8 }, { speciesId: 'hun', weight: .2 }],
    };
    for (const pack of [-1, 0, 1]) {
      resetBirdIdsForTest();
      const birds = spawnBirds({ ...cfg, dayCharacter: { hold: 0, pack } }, lcg(51));
      expect(birds).toHaveLength(360);
      const ringnecks = birds.filter(bird => bird.speciesId === 'ringneck').length / birds.length;
      expect(ringnecks).toBeGreaterThan(.65);
      expect(ringnecks).toBeLessThan(.93);
      expect(new Set(birds.map(bird => bird.speciesId))).toEqual(new Set(['ringneck', 'hun']));
    }
  });
});

describe('day character integration', () => {
  const memoryStorage = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    };
  };
  const setup = (search: string) => createThreeHuntSetup(search, () => {
    throw new Error('An explicit seed must not consume caller randomness');
  }, memoryStorage() as never);

  it('routes an independent seed stream through normal 3D setup and uses the day actually rolled', () => {
    const area = getArea('quail-fields');
    const options = { wind: 'calm' as const, condition: 'mild' as const };
    resetBirdIdsForTest();
    const a = createHunt(area, mulberry32(7), { ...options, birdRng: mulberry32(11), daySeed: 41 });
    resetBirdIdsForTest();
    const b = createHunt(area, mulberry32(7), { ...options, birdRng: mulberry32(11), daySeed: 41 });
    resetBirdIdsForTest();
    const neutral = createHunt(area, mulberry32(7), { ...options, birdRng: mulberry32(11) });
    expect(a.birds).toEqual(b.birds);
    expect(a.wind).toBe(neutral.wind);
    expect(a.windStrength).toBe(neutral.windStrength);
    expect(a.condition).toBe(neutral.condition);
    expect(a.birds).toHaveLength(neutral.birds.length);
    expect(a.birds.map(bird => bird.speciesId)).toEqual(neutral.birds.map(bird => bird.speciesId));
    expect(a.birds).not.toEqual(neutral.birds);

    resetBirdIdsForTest();
    const setupA = setup('?area=quail-fields&seed=41');
    resetBirdIdsForTest();
    const setupB = setup('?area=quail-fields&seed=41');
    expect(setupA.hunt.birds).toEqual(setupB.hunt.birds);
    expect(setupA.hunt.wind).toBe(setupB.hunt.wind);
    resetBirdIdsForTest();
    expect(setupA.hunt.birds).not.toEqual(setup('?area=quail-fields&seed=42').hunt.birds);
  }, 30_000);

  it('keeps the seeded population identical when the tailgate changes the hour', () => {
    for (const [areaId, seed] of [['pheasant-coverts', 41], ['sharptail-prairie', 17]] as const) {
      resetBirdIdsForTest();
      const dawn = setup(`?area=${areaId}&seed=${seed}&tod=dawn`).hunt;
      resetBirdIdsForTest();
      const noon = setup(`?area=${areaId}&seed=${seed}&tod=noon`).hunt;
      expect(dawn.timeOfDay).toBe('dawn');
      expect(noon.timeOfDay).toBe('noon');
      // Direct launch at either hour bakes the same day character and birds;
      // only the hour's live nerve multiplier differs.
      expect(birdIdentity(dawn.birds)).toEqual(birdIdentity(noon.birds));
      expect(new Set(dawn.birds.map(bird => bird.coveyId)).size)
        .toBe(new Set(noon.birds.map(bird => bird.coveyId)).size);
      dawn.birds.forEach((bird, i) => expect(bird.nerveMs).toBeCloseTo(noon.birds[i].nerveMs * timeNerveMult('dawn'), 6));

      // Arrival re-timing runs through the real simulation seam and must land
      // on the exact same population and nerve as launching directly at noon.
      const area = getArea(areaId);
      const dog = new Dog({ x: 100, y: 100 }, { breed: getBreed('gsp'), level: 6 }, mulberry32(5), area.world);
      const sim = new HuntSimulation({ hunt: dawn, dogs: [dog], area, rng: mulberry32(6), continuousEncounter: true });
      sim.retime('noon');
      expect(dawn.timeOfDay).toBe('noon');
      expect(birdIdentity(dawn.birds)).toEqual(birdIdentity(noon.birds));
      expect(new Set(dawn.birds.map(bird => bird.coveyId)).size)
        .toBe(new Set(noon.birds.map(bird => bird.coveyId)).size);
      dawn.birds.forEach((bird, i) => expect(bird.nerveMs).toBeCloseTo(noon.birds[i].nerveMs, 6));
    }
  }, 30_000);

  it('samples every ground across seeds with supported coveys, placements and real day variation', () => {
    const seeds = [2, 7, 19, 43, 101, 211, 503, 907];
    for (const area of AREAS) {
      let expectedCount = 0;
      const plans: DayCharacter[] = [];
      const metrics: string[] = [];
      for (const seed of seeds) {
        const result = setup(`?area=${area.id}&seed=${seed}`);
        const hunt = result.hunt;
        if (!expectedCount) expectedCount = hunt.birds.length;
        expect(hunt.birds.length).toBe(expectedCount);
        expect(hunt.birds.length).toBeGreaterThan(0);
        const plan = planDayCharacter(seed, {
          areaId: area.id, windStrength: hunt.windStrength, condition: hunt.condition,
        });
        plans.push(plan);
        expect(Number.isFinite(plan.hold) && Number.isFinite(plan.pack)).toBe(true);

        const groups = byCovey(hunt.birds);
        let runners = 0, nerveSum = 0;
        for (const bird of hunt.birds) {
          expect(Number.isFinite(bird.pos.x) && Number.isFinite(bird.pos.y)).toBe(true);
          expect(bird.pos.x).toBeGreaterThanOrEqual(area.world.x);
          expect(bird.pos.x).toBeLessThanOrEqual(area.world.x + area.world.w);
          expect(bird.pos.y).toBeGreaterThanOrEqual(area.world.y);
          expect(bird.pos.y).toBeLessThanOrEqual(area.world.y + area.world.h);
          for (const drop of area.dropPoints) {
            expect(dist(bird.pos, drop.position)).toBeGreaterThanOrEqual(drop.safetyRadius - 1e-6);
          }
          if (area.id === 'chukar-ridge') expect(chukarSolidAt(bird.pos.x, bird.pos.y)).toBe(false);
          else if (area.patches.length > 0) {
            expect(area.patches.some(patch => bird.pos.x >= patch.x - 1e-6 && bird.pos.x <= patch.x + patch.w + 1e-6
              && bird.pos.y >= patch.y - 1e-6 && bird.pos.y <= patch.y + patch.h + 1e-6), `${area.id} ${seed} bird ${bird.id}`).toBe(true);
          }
          runners += bird.runs ? 1 : 0;
          nerveSum += bird.nerveMs;
        }
        for (const members of groups.values()) {
          const species = getSpecies(members[0].speciesId);
          expect(new Set(members.map(bird => bird.speciesId)).size).toBe(1);
          expect(members.length).toBeLessThanOrEqual(species.coveyMax);
          expect(members.length).toBeGreaterThanOrEqual(1);
          let pair = 0;
          for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
            pair = Math.max(pair, dist(members[i].pos, members[j].pos));
          }
          // Natural, unobstructed coveys keep the species' authored diameter.
          // On Chukar Ridge only, createThreeHuntSetup can slide a bird off
          // rimrock after spawning: LandscapeModel.openPropertyNear searches
          // r = 1..14 yards, so two settled birds can add at most 28 yards.
          // The probe separately proves the exact Chukar seed 2/covey 22 case
          // by measuring pre/post-resolution displacement against this seam.
          const naturalLimit = (species.coveyJitter ?? 10) * 2 + 1e-6;
          const settledLimit = area.id === 'chukar-ridge' ? naturalLimit + 28 : naturalLimit;
          expect(pair, `${area.id} ${seed} ${species.id} covey ${members[0].coveyId} pair ${pair} jitter ${species.coveyJitter}`)
            .toBeLessThanOrEqual(settledLimit);
        }
        metrics.push(`${plan.hold > 0 ? 'H' : 'R'}${plan.pack > 0 ? 'P' : 'L'}:${(runners / hunt.birds.length).toFixed(2)}:${groups.size}:${(nerveSum / hunt.birds.length).toFixed(1)}`);
      }
      const holds = plans.map(plan => plan.hold), packs = plans.map(plan => plan.pack);
      expect(Math.max(...holds) - Math.min(...holds)).toBeGreaterThan(.3);
      expect(Math.max(...packs) - Math.min(...packs)).toBeGreaterThan(.3);
      expect(new Set(metrics).size).toBeGreaterThan(1);
    }
  }, 45_000);

  it('proves the Chukar covey-spread margin is rimrock settling, not a looser covey', () => {
    resetBirdIdsForTest();
    const { area, hunt } = setup('?area=chukar-ridge&seed=2');
    const members = hunt.birds.filter(bird => bird.coveyId === 22);
    expect(members.length).toBeGreaterThan(1);
    expect(new Set(members.map(bird => bird.speciesId))).toEqual(new Set(['chukar']));
    expect(members.length).toBeLessThanOrEqual(getSpecies('chukar').coveyMax);
    let pair = 0;
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      pair = Math.max(pair, dist(members[i].pos, members[j].pos));
    }
    // 30.052553... is 0.052553... beyond the authored 15-yard-radius covey
    // diameter. The probe measures the same seeded spawn before and after
    // LandscapeModel.openPropertyNear (max 14 yards) and proves the move off
    // rimrock accounts for it; the valid-habitat and membership checks here
    // ensure the margin is not used to tolerate scattered or embedded coveys.
    expect(pair).toBeGreaterThan(30);
    expect(pair).toBeLessThanOrEqual(30 + 28 + 1e-6);
    const landscape = new LandscapeModel(area);
    expect(members.some(bird => landscape.solidAtProperty(bird.pos.x, bird.pos.y, 14))).toBe(true);
    for (const bird of hunt.birds) {
      expect(landscape.solidAtProperty(bird.pos.x, bird.pos.y), `bird ${bird.id} in rimrock`).toBe(false);
      expect(chukarSolidAt(bird.pos.x, bird.pos.y)).toBe(false);
    }
  }, 30_000);

  it('keeps fixed Training and Authored Home Place spawns out of the day character', () => {
    const card = setup('?play=quick&card=home-place');
    expect(card.seed).toBe(3520);
    expect(card.hunt.birds).toHaveLength(20);
    expect(new Set(card.hunt.birds.map(bird => bird.coveyId)).size).toBe(13);
    const training = setup('?play=quick&training=marked-retrieve&seed=7');
    expect(training.hunt.birds.every(bird => bird.speciesId === 'training-pigeon')).toBe(true);
    // Stocking and challenge counts stay separate from the day's field character.
    const balanced = setup('?area=quail-fields&seed=5&challenge=balanced');
    const relaxed = setup('?area=quail-fields&seed=5&challenge=relaxed');
    const wild = setup('?area=quail-fields&seed=5&challenge=wild');
    expect(relaxed.hunt.birds.length).toBe(Math.round(balanced.hunt.birds.length * 1.6));
    expect(wild.hunt.birds.length).toBe(Math.round(balanced.hunt.birds.length * .85));
    const common = Math.min(relaxed.hunt.birds.length, balanced.hunt.birds.length, wild.hunt.birds.length);
    for (let i = 0; i < common; i++) {
      expect(relaxed.hunt.birds[i].pos).toEqual(balanced.hunt.birds[i].pos);
      expect(wild.hunt.birds[i].pos).toEqual(balanced.hunt.birds[i].pos);
    }
  }, 30_000);
});
