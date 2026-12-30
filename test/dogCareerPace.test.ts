import { describe, expect, it } from 'vitest';
import { getBreed, levelForXp } from '../src/game/breeds';
import { DOG_SKILLS, developDog, developmentForLevel, developmentFromHunt, skillLevel, type DogDevelopment } from '../src/game/dogDevelopment';
import { SEASON_WEEKS } from '../src/game/season';
import { TRAINING_WEEKLY_SKILL_XP } from '../src/game/training';
import type { DogWork } from '../src/game/state';

/** A good hunt, and a season of them: some at home, some a two-week trip. */
const HUNT = { pointFlushes: 4, points: 4, flushes: 0, retrieves: 3, downedOverPoint: 3, commands: 8, activeWorkMs: 15 * 60_000 } as unknown as DogWork, HUNTS = 15;

/** Every skill's level at the end of each of a dog's seasons, slowest first. */
function seasons(breedId: string, count: number, training = 0): number[][] {
  let development: DogDevelopment = developmentForLevel(1); const rate = getBreed(breedId).xpRate, ends: number[][] = [];
  for (let s = 0; s < count; s++) {
    for (let h = 0; h < HUNTS; h++) development = developDog(development, developmentFromHunt(HUNT), rate).development;
    if (training) development = developDog(development, Object.fromEntries(DOG_SKILLS.map(k => [k, training * SEASON_WEEKS / DOG_SKILLS.length]))).development;
    ends.push(DOG_SKILLS.map(k => skillLevel(development, k, 1)).sort((a, b) => a - b));
  }
  return ends;
}

describe('a dog\'s career', () => {
  it('is green its first season, solid its second and finished about its fourth', () => {
    const [first, second, third, fourth] = seasons('gsp', 4);
    expect(first[0]).toBeGreaterThan(3); expect(first.at(-1)).toBeLessThan(5.6);
    expect(second[0]).toBeGreaterThan(5); expect(second.at(-1)).toBeLessThan(8.2);
    expect(third[0]).toBeGreaterThan(7); expect(third[0]).toBeLessThan(9);
    expect(fourth[0]).toBeGreaterThan(9);
  });

  it('brings its skills on together', () => {
    for (const end of seasons('gsp', 3)) expect(end.at(-1)! - end[0]).toBeLessThan(2);
  });

  it('is helped by training every week, not finished by it', () => {
    const plain = seasons('gsp', 2), trained = seasons('gsp', 2, TRAINING_WEEKLY_SKILL_XP);
    expect(trained[0][0]).toBeGreaterThan(plain[0][0] + .4); expect(trained[0].at(-1)).toBeLessThan(6.5); expect(trained[1][0]).toBeLessThan(9);
  });

  it('still tells a quick learner from a slow one', () => {
    expect(seasons('griffon', 1)[0][0]).not.toBe(seasons('english-cocker', 1)[0][0]);
  });

  it('never shows an overall level ahead of its skills', () => {
    const perHunt = 2 * HUNT.pointFlushes + HUNT.retrieves + 3 * HUNT.downedOverPoint;
    seasons('gsp', 4).forEach((end, i) => expect(levelForXp(perHunt * HUNTS * (i + 1))).toBeLessThanOrEqual(Math.ceil(end[0])));
  });

  it('puts a dog given at a level at that level', () => {
    for (let level = 1; level <= 10; level++) for (const k of DOG_SKILLS) expect(skillLevel(developmentForLevel(level), k, 1)).toBeCloseTo(level, 6);
  });
});
