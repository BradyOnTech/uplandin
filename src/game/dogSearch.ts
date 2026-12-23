import { windCraftTier, type BreedConfig } from './breeds';
import { skillLevel, type DogDevelopment } from './dogDevelopment';
import { clamp } from './math';

/**
 * Search character derived from facts the dog already owns: breed search
 * looseness and range, the handling and scent proficiency earned through
 * training, and the current stamina pool. Nothing here reads birds, wind
 * direction, a map seed, or a new saved field.
 */
export interface DogSearchProfile {
  breed: BreedConfig;
  level: number;
  development?: DogDevelopment;
}

export interface DogSearchCharacter {
  /** 0 = close, biddable youngster; 1 = independent, wide-running veteran. */
  independence: number;
  /** Lateral cast half-width as a fraction of working range. */
  castWidth: number;
  /** Forward cast reach as a fraction of working range. */
  castAhead: number;
  /** Lateral fraction of range where an open cast turns back. */
  castTurn: number;
  /** Quiet-search time before the dog swings back toward the handler. */
  checkInAfterMs: number;
  /** Longest a check-in swing may take before the dog recasts. */
  checkInMaxMs: number;
  /** How close the check-in brings the dog to the handler, × range. */
  checkInNear: number;
  /** Fraction of range to lean an open cast upwind; 0 without wind craft. */
  windLean: number;
  /** 0 fresh .. 1 spent, from the existing stamina pool. */
  fatigue: number;
}

/** How a spent dog shortens its search; shared by the pure profile and Dog. */
export const SEARCH_FATIGUE = {
  castWidth: .06,
  castAhead: .04,
  castTurn: .03,
  checkInSooner: .25,
  windLean: .4,
} as const;

/** 0 while the dog still has most of its reserve, 1 at empty. */
export function searchFatigue(staminaFraction: number): number {
  return clamp((.35 - staminaFraction) / .35, 0, 1);
}

export function searchCharacter(
  profile: DogSearchProfile,
  staminaFraction = 1,
): DogSearchCharacter {
  const { breed, level, development } = profile;
  const looseness = clamp((breed.motion.searchLooseness - .35) / .65, 0, 1);
  const rangeRating = clamp((breed.stats.range - 2) / 3, 0, 1);
  const handling = clamp((skillLevel(development, 'handling', level) - 1) / 9, 0, 1);
  const scent = clamp((skillLevel(development, 'scent', level) - 1) / 9, 0, 1);
  const independence = clamp(.38 * looseness + .34 * rangeRating + .28 * handling, 0, 1);
  const fatigue = searchFatigue(staminaFraction);
  const craft = windCraftTier(skillLevel(development, 'scent', level));
  const windBase = craft === 0 ? 0 : craft === 1 ? .075 + .03 * scent : .12 + .03 * scent;
  return {
    independence,
    castWidth: clamp(.80 + independence * .08 - fatigue * SEARCH_FATIGUE.castWidth, .74, .95),
    castAhead: clamp(.50 + independence * .07 - fatigue * SEARCH_FATIGUE.castAhead, .42, .64),
    castTurn: clamp(.62 + independence * .04 - fatigue * SEARCH_FATIGUE.castTurn, .54, .72),
    checkInAfterMs: (18_000 + independence * 18_000) * (1 - fatigue * SEARCH_FATIGUE.checkInSooner),
    checkInMaxMs: 1_500 + (1 - independence) * 900,
    checkInNear: .50 - independence * .08,
    windLean: windBase * (.7 + .3 * independence) * (1 - fatigue * SEARCH_FATIGUE.windLean),
    fatigue,
  };
}
