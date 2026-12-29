import { areaBirdCount, getDropPoint, type AreaConfig } from './areas';
import { spawnBirds, type Bird } from './birds';
import { conditionMults, rollCondition, type Condition } from './conditions';
import { planDayCharacter } from './dayCharacter';
import { timeNerveMult, type HuntTime } from './timeOfDay';
import type { WindFront } from './windFront';
import type { QuickConfig } from './quick';
import type { SpeciesShare } from './species';
import type { RNG, Vec2 } from './types';
import { rollWindStrength, windMults, type WindStrength } from './wind';

/**
 * Everything that needs to survive a scene transition. Plain data, passed
 * from FieldScene to FlushScene and back via Phaser's scene-start payload.
 */
/** One dog's work for the hunt, converted to its XP at the summary. */
export interface DogWork {
  /** Actual active simulation time, excluding pauses and rest. */
  activeWorkMs?: number;
  pointFlushes: number;
  retrieves: number;
  downedOverPoint: number;
  /** Points established, including ones that did not produce a bird. */
  points?: number;
  /** Rises a flushing dog put up over the gun; only a flushing dog has them. */
  flushes?: number;
  /** Of those, the ones it was sent in on over another dog's point. */
  sentIn?: number;
  /** Birds downed from its rises. */
  downedOverFlush?: number;
  /** Packmate points backed. */
  backs?: number;
  /** Flushes the dog broke on and chased. */
  breaks?: number;
  /** Birds the dog bumped into the air itself. */
  bumps?: number;
  /** Points on which it crept in. */
  creeps?: number;
  /** Runners followed and pointed again. */
  relocations?: number;
  /** Points that ended with the bird slipping away unproduced. */
  unproductive?: number;
  /** Falls it did not mark, found by nose or on a dead-bird send. */
  deadFinds?: number;
  /** Times it hunted dead and came up empty. */
  deadMisses?: number;
  /** Commands obeyed, and commands it could not hear. */
  commands?: number;
  unheard?: number;
  /** Times the handler steadied it with whoa. */
  whoas?: number;
}

export function emptyDogWork(): DogWork {
  return { pointFlushes: 0, retrieves: 0, downedOverPoint: 0, points: 0, backs: 0, breaks: 0, bumps: 0, creeps: 0,
    relocations: 0, unproductive: 0, deadFinds: 0, deadMisses: 0, commands: 0, unheard: 0, whoas: 0 };
}

/** Shots the handler should not have taken. */
export interface ShotSafety {
  /** Fired at a bird skimming the cover, where a dog may be working. */
  lowShots: number;
  /** Fired with a dog in or near the line of the shot. */
  dogInLine: number;
}

/** One rise as it happened, kept for the field note rather than rule decisions. */
export interface FieldRiseObservation {
  speciesId: string;
  /** Birds that actually left the cover in this rise. */
  birdsUp: number;
  /** The rise was credited to a pointing dog. */
  pointed: boolean;
  /** Slot that owned the credited point; absent on older observations. */
  pointingSlot?: number | null;
  /** Slot of the flushing dog that put them up, when one did. */
  flushingSlot?: number | null;
  /** Where the rise began, in property coordinates. */
  pos: Vec2;
  cause?: string;
}

/** Observed moments the post-hunt note may speak from. Optional for old fixtures. */
export interface FieldObservations {
  rises?: FieldRiseObservation[];
  /** Shells fired; absent when the renderer does not record shots. */
  shotsFired?: number;
}

export interface HuntState {
  huntingMethod?: 'shotgun' | 'goshawk';
  areaId: string;
  dropPointId: string;
  birds: Bird[];
  /** Start/current positions per dog slot (a brace is two dogs). */
  dogsPos: Vec2[];
  hunterPos: Vec2;
  /** Direction the wind blows toward (radians, screen coords); eased by a passing front when present. */
  wind: number;
  windStrength: WindStrength;
  /** Forecasted passing front for ordinary eligible hunts; current wind stays canonical. */
  windFront?: WindFront;
  /** The day's weather — frost mornings are the good days. */
  condition: Condition;
  /** The hour afield; early birds sit tight near the roost. */
  timeOfDay?: HuntTime;
  /** Shots missed into a low sun — the walk-in put the flush in the glare. */
  sunMisses?: number;
  downed: number;
  escaped: number;
  /** Explicit field-session closure; untouched birds remain in their cover. */
  fieldSessionEnded?: boolean;
  /** Flushes where two birds fell — the classic double, bonus hunter XP. */
  doubles: number;
  /** Protected hens downed — each one fines the hunter's XP. */
  henDowns: number;
  /** The shotgun carried this hunt. */
  gunId: string;
  /** Per-dog work tallies, indexed by dog slot. */
  dogWork: DogWork[];
  /** Unsafe shots this hunt. Absent on saves and scenes that do not track them. */
  safety?: ShotSafety;
  /** Downed birds never brought to hand when the field session ended. */
  lostBirds?: number;
  /** Birds downed past the day's limit (bagLimits.ts). */
  overLimit?: number;
  /** A preserve day on released birds (the Loaded field): no daily limit. */
  preserve?: boolean;
  /** Set on Quick Hunt runs: the picked setup. Career is never touched. */
  quick?: QuickConfig;
  /** Actual rises and shots seen this hunt, for the field note. */
  fieldObservations?: FieldObservations;
}

export interface HuntOptions {
  birdCount?: number;
  birdRng?: RNG;
  coveyAnchors?: readonly Vec2[];
  /** Explicit 3D challenge tuning; legacy callers retain their current balance. */
  stockingMult?: number;
  encounterNerveMult?: number;
  dropPointId?: string;
  wind?: WindStrength;
  gunId?: string;
  condition?: Condition;
  /** Seasonal climate lean; defaults to the area's flat bias. */
  conditionBias?: Condition;
  /** The hour afield; dawn and morning birds hold tighter. */
  timeOfDay?: HuntTime;
  /** Season-filtered species mix (openers); defaults to the whole area mix. */
  mix?: SpeciesShare[];
  /** Share of naive young-of-year birds (early season). */
  youngShare?: number;
  /** Educated-survivor nerve multiplier (late season). */
  educatedMult?: number;
  /** Plan covey species so a mixed property shows its whole mix. */
  mixedCoveys?: boolean;
  /** Hunt seed for the independent day-character stream. Omitted keeps the
   * neutral day so direct callers and scripted Training/Card routes retain
   * their existing spawns. */
  daySeed?: number;
}

/** The hunt's day: the wind's strength, then the condition, rolled from the
 * hunt's stream in that order. A fixed one is kept and rolls nothing, so a
 * caller can roll the day first (to place birds for it) and pass it in. */
export function rollHuntDay(
  area: AreaConfig,
  rng: RNG,
  opts: Pick<HuntOptions, 'wind' | 'condition' | 'conditionBias'> = {},
): { wind: WindStrength; condition: Condition } {
  const wind = opts.wind ?? rollWindStrength(rng);
  return { wind, condition: opts.condition ?? rollCondition(rng, opts.conditionBias ?? area.conditionBias) };
}

export function createHunt(area: AreaConfig, rng: RNG = Math.random, opts: HuntOptions = {}): HuntState {
  const w = area.world;
  const { wind: windStrength, condition } = rollHuntDay(area, rng, opts);
  const dayCharacter = opts.daySeed === undefined ? undefined : planDayCharacter(opts.daySeed, {
    areaId: area.id, windStrength, condition,
  });
  const drop = getDropPoint(area, opts.dropPointId);
  const side = { x: -Math.sin(drop.heading), y: Math.cos(drop.heading) };
  const forward = { x: Math.cos(drop.heading), y: Math.sin(drop.heading) };
  const openingTarget = {
    x: drop.position.x + forward.x * 62,
    y: drop.position.y + forward.y * 62,
  };
  const openingPatch = area.patches.reduce((best, patch) => {
    const distance = Math.hypot(patch.x + patch.w / 2 - openingTarget.x, patch.y + patch.h / 2 - openingTarget.y);
    return distance < best.distance ? { patch, distance } : best;
  }, { patch: area.patches[0], distance: Infinity }).patch;
  const openingAnchor = openingPatch
    ? {
        x: Math.max(openingPatch.x + 6, Math.min(openingPatch.x + openingPatch.w - 6, openingTarget.x)),
        y: Math.max(openingPatch.y + 6, Math.min(openingPatch.y + openingPatch.h - 6, openingTarget.y)),
      }
    : openingTarget;
  return {
    areaId: area.id,
    dropPointId: drop.id,
    birds: spawnBirds(
      {
        patches: area.patches,
        birdCount: Math.max(3, Math.round((opts.birdCount ?? areaBirdCount(area)) * (opts.stockingMult ?? 1))),
        speciesMix: opts.mix && opts.mix.length > 0 ? opts.mix : area.speciesMix,
        bounds: w,
        nerveMult: windMults(windStrength).nerve * conditionMults(condition).nerve * (opts.timeOfDay ? timeNerveMult(opts.timeOfDay) : 1) * (opts.educatedMult ?? 1) * (opts.encounterNerveMult ?? 1),
        youngShare: opts.youngShare,
        exclusionZones: area.dropPoints.map((point) => ({ center: point.position, radius: point.safetyRadius })),
        openingAnchor,
        coveyAnchors: opts.coveyAnchors,
        mixedCoveys: opts.mixedCoveys,
        dayCharacter,
      },
      opts.birdRng ?? rng,
    ),
    dogsPos: [
      { x: drop.position.x + forward.x * 8 + side.x * 5, y: drop.position.y + forward.y * 8 + side.y * 5 },
      { x: drop.position.x + forward.x * 8 - side.x * 5, y: drop.position.y + forward.y * 8 - side.y * 5 },
    ],
    hunterPos: { ...drop.position },
    wind: rng() * Math.PI * 2,
    windStrength,
    condition,
    ...(opts.timeOfDay ? { timeOfDay: opts.timeOfDay } : {}),
    downed: 0,
    escaped: 0,
    doubles: 0,
    henDowns: 0,
    gunId: opts.gunId ?? 'remington-870',
    dogWork: [emptyDogWork(), emptyDogWork()],
  };
}

export function birdsRemaining(hunt: HuntState): number {
  return hunt.birds.filter((b) => b.state === 'hidden').length;
}

/** A hunt is over once every bird is lost or delivered to hand. */
export function huntComplete(hunt: HuntState): boolean {
  return hunt.birds.every((b) => b.state === 'escaped' || b.state === 'retrieved' ||
    (hunt.fieldSessionEnded === true && (b.state === 'hidden' || (b.state === 'downed' && b.lost === true))));
}

/**
 * Player elects to quit the field early: every still-hidden or mid-flush bird
 * becomes escaped (and counts as lost). Mutates `hunt` in place and returns
 * how many birds were written off. Already downed/carried/retrieved birds are kept.
 */
export function endHuntEarly(hunt: HuntState): number {
  let writtenOff = 0;
  for (const bird of hunt.birds) {
    if (bird.state === 'hidden' || bird.state === 'flushed') {
      bird.state = 'escaped';
      writtenOff++;
    }
  }
  hunt.escaped += writtenOff;
  return writtenOff;
}

/** End a continuous field session only once flight and recovery are resolved.
 * Hidden birds are neither a target quota nor escapes. Legacy scene-based
 * hunts retain endHuntEarly; this policy is selected by the 3D adapter.
 */
export function endFieldSession(hunt: HuntState, options: { abandonDowned?: boolean } = {}): boolean {
  const blocking = (bird: HuntState['birds'][number]) => bird.state === 'flushed' || bird.state === 'carried' || bird.state === 'held'
    || (bird.state === 'downed' && (bird.fallPending || !options.abandonDowned));
  if (hunt.birds.some(blocking)) return false;
  // Leaving the field with birds still down loses them for good.
  for (const bird of hunt.birds) {
    if (bird.state !== 'downed') continue;
    bird.lost = true;
    hunt.lostBirds = (hunt.lostBirds ?? 0) + 1;
  }
  hunt.fieldSessionEnded = true;
  return true;
}
