import type { Condition } from './conditions';
import { clamp, mulberry32 } from './math';
import { dayCharacterStreamSeed, huntStreamSeed } from './huntSeed';
import type { SpeciesConfig } from './species';
import type { WindStrength } from './wind';

/**
 * A hunt day's field character: how boldly the birds sit and how tightly
 * their coveys hold together. It is deliberately separate from the day's
 * wind, weather, hour and property rules — those already own pressure, scent
 * and cover. The character only chooses where inside each species' existing
 * ranges its birds and coveys lie today.
 *
 * The hour is intentionally not an input: the arrival screen can re-time a
 * hunt before it begins (HuntSimulation.retime rescales nerve only), so the
 * baked population must be identical whether the hour was chosen directly or
 * changed at the tailgate.
 *
 * Positive `hold`: steadier birds, fewer runners, longer individual nerve.
 * Negative `hold`: more runners and shorter individual nerve.
 * Positive `pack`: larger, tighter coveys.
 * Negative `pack`: smaller, looser coveys spread over more cover.
 */
export interface DayCharacter {
  readonly hold: number;
  readonly pack: number;
}

export interface DayContext {
  /** Ground identity gives the same URL seed its own read on each property. */
  areaId?: string;
  windStrength?: WindStrength;
  condition?: Condition;
}

export const NEUTRAL_DAY: DayCharacter = Object.freeze({ hold: 0, pack: 0 });

/** How far existing per-bird rolls can bend inside a species' authored range. */
const NERVE_CURVE = 2.2;
const PACK_CURVE = 1.6;
/** A packed day's covey stays inside this share of the species' authored jitter. */
const PACK_SCATTER = .3;
/** Relative shift in the runner share at the extremes of `hold`. */
const RUNNER_SENSITIVITY = .2;

/** Weather already moves nerve and placement. It only leans covey packing
 * here: cold or wet days bunch birds, hot days loosen them. The hour is
 * omitted so tailgate re-timing never re-rolls the seeded population. */
const CONDITION_PACK: Record<Condition, number> = { mild: 0, frost: .08, rain: .06, snow: .12, hot: -.1 };
const WIND_PACK: Record<WindStrength, number> = { calm: 0, breezy: .02, strong: .05 };

/** String hash for stable per-property salts, independent of object identity. */
function groundSalt(areaId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < areaId.length; i++) hash = Math.imul(hash ^ areaId.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

/** A signed magnitude that never sits in a dead neutral band. */
function signedMagnitude(rng: () => number): number {
  const magnitude = .22 + .78 * rng();
  return (rng() < .5 ? -1 : 1) * magnitude;
}

/**
 * Derive a deterministic day character from the hunt seed's independent
 * stream, the ground and the already rolled day. It consumes no hunt RNG,
 * rerolls no weather and never reads player actions or bird positions.
 */
export function planDayCharacter(seed: number, context: DayContext = {}): DayCharacter {
  const rng = mulberry32(huntStreamSeed(dayCharacterStreamSeed(seed), groundSalt(context.areaId ?? '')));
  const hold = signedMagnitude(rng);
  const seedPack = signedMagnitude(rng);
  const contextPack = (context.condition ? CONDITION_PACK[context.condition] : 0)
    + (context.windStrength ? WIND_PACK[context.windStrength] : 0);
  return { hold, pack: clamp(seedPack + contextPack, -1, 1) };
}

/** Monotonic within-range bias: `bias > 0` moves a 0..1 roll upward,
 * `bias < 0` downward, and zero leaves the seed's roll untouched. */
export function skewRoll(unit: number, bias: number, curve: number): number {
  const u = clamp(unit, 0, 1), b = clamp(bias, -1, 1);
  if (b === 0 || u === 0 || u === 1) return u;
  const exponent = 1 + Math.abs(b) * curve;
  return b > 0 ? 1 - Math.pow(1 - u, exponent) : Math.pow(u, exponent);
}

/** Map a seed's individual nerve roll into its authored species range. */
export function dayNerveRoll(unit: number, hold: number): number {
  return skewRoll(unit, hold, NERVE_CURVE);
}

/** Map a seed's covey-size roll into its authored species range. */
export function daySizeRoll(unit: number, pack: number): number {
  return skewRoll(unit, pack, PACK_CURVE);
}

/** Coveys on a packed day hold a smaller footprint; loose days keep the
 * species' full authored scatter and never exceed it. */
export function dayScatterScale(pack: number): number {
  return 1 - Math.max(0, clamp(pack, -1, 1)) * PACK_SCATTER;
}

/** The species' existing runner share, nudged but still inside 0..1. */
export function dayRunnerChance(baseChance: number, hold: number): number {
  return clamp(baseChance * (1 - clamp(hold, -1, 1) * RUNNER_SENSITIVITY), 0, 1);
}

/** Expected covey size under the same size roll `spawnBirds` uses, so a day's
 * changed covey sizes do not silently starve or overstock a species in a
 * mixed property. */
export function expectedCoveySize(species: Pick<SpeciesConfig, 'coveyMin' | 'coveyMax'>, pack: number): number {
  const { coveyMin: min, coveyMax: max } = species;
  if (max <= min) return min;
  const b = clamp(pack, -1, 1);
  if (b === 0) return (min + max) / 2;
  const steps = max - min + 1, exponent = 1 + Math.abs(b) * PACK_CURVE;
  let mean = min;
  for (let i = 1; i < steps; i++) {
    const x = i / steps;
    // P(U' >= x) for U' = 1 - (1-U)^k (packed) or U^k (loose).
    const cdf = b > 0 ? 1 - Math.pow(1 - x, 1 / exponent) : Math.pow(x, 1 / exponent);
    mean += 1 - cdf;
  }
  return mean;
}
