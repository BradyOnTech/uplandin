import { skillLevel, type DogDevelopment, type DogSkill } from './dogDevelopment';
import { searchCharacter, searchFatigue, SEARCH_FATIGUE, type DogSearchCharacter } from './dogSearch';
import { DogObstacleMotion, type DogObstacle } from './dogObstacles';
import { RUNNER_MAX_ENERGY, type Bird } from './birds';
import {
  breakChance as breedBreakChance,
  creepChance as breedCreepChance,
  noseMult,
  pointPressure as breedPointPressure,
  rangeHabit,
  rangeMult,
  speedMult,
  staminaMs as breedStaminaMs,
  windCraftTier,
  type BreedConfig,
} from './breeds';
import { FIELD_BOUNDS, type Rect } from './field';
import type { AreaTrail } from './areas';
import { clamp, dist, turnToward } from './math';
import type { RNG, Vec2 } from './types';
import { huntDoctrineForStyle, huntingDoctrine, type HuntStyle } from './huntDoctrine';
import { PROPERTY_PX_TO_M } from './worldUnits';

export type DogState =
  | 'marking'
  | 'quartering'
  | 'tracking'
  | 'pointing'
  | 'honoring'
  | 'retrieving'
  | 'recalled'
  | 'heel'
  | 'breaking'
  /** Stopped on the handler's "whoa"; stands until released or whistled in. */
  | 'whoa'
  /** Sent to "dead bird": hunting a fall it did not mark. */
  | 'seeking'
  /** A flushing dog driving in to put its birds up. */
  | 'flushing';

/**
 * What the handler can tell the dog. Every command is heard only within the
 * whistle's carry. Targets are property positions chosen by the adapter
 * (where the hunter is facing or looking).
 */
export type HandlerCommandKind = 'whoa' | 'release' | 'cast' | 'dead' | 'flush';
/** `to` is the one dog of a brace it is meant for; without it, every dog. */
export interface HandlerCommand {
  kind: HandlerCommandKind; target?: Vec2; to?: number;
  /** The bird a packmate is pointing, for the dog sent in to put it up. */
  birdId?: number;
}
/** The dog's answer, for handler feedback. */
export type CommandResponse = 'stopped' | 'steadied' | 'released' | 'relocating' | 'cast' | 'hunting-dead' | 'sent-in' | 'busy' | 'out-of-earshot';

/** Moments of dog work worth reporting after the hunt. */
export type DogLogKind = 'point' | 'back' | 'break' | 'bump' | 'creep' | 'relocated' | 'unproductive'
  | 'dead-found' | 'dead-lost' | 'command';
export interface DogLogEvent { kind: DogLogKind; command?: HandlerCommandKind; response?: CommandResponse; birdId?: number }

/** Field presentation gait — set each tick by `update`, read by FieldScene. */
export type DogGait = 'run' | 'trot' | 'track' | 'still';

/**
 * The readable beats between open search and a finished point. This stays
 * inside the shared simulation so 2D and 3D present the same dog, timing,
 * bird target and outcome instead of running separate animation scripts.
 */
export type DogScentStage = 'none' | 'checking' | 'locating' | 'stalking' | 'locking';

export interface ScentApproachStyle {
  checkMs: number;
  locateMs: number;
  locateArc: number;
  locateCycles: number;
  locatePace: number;
  stalkPace: number;
  lockMs: number;
}

export const DOG_SPEED = 75; // base px/s while quartering, before breed multipliers
export const TRACKING_SPEED = 90; // base px/s once it has the scent
export const SCENT_RADIUS = 45; // base scent range, before nose multipliers
export const POINT_RANGE = 12; // freezes into a point this close
export const QUARTER_RANGE = 130; // base hunter-anchored quartering radius, × Range multiplier
export const WHISTLE_RANGE = 250; // the whistle only carries this far
export const HONOR_SIGHT = 150; // a dog this close to a packmate's point sees it and should honor

/** In the open field a dog must see the point to honor it: this far (yd),
 * over the lie of the ground, and in front of it or close by. */
export const FIELD_HONOR_SIGHT = 60;
const HONOR_NOTICE_MS = 350;
const HONOR_NOTICE_NEAR = 12;
/** A backing dog eases in this near its packmate (yd) at a slow walk, for at
 * most this long, and never nearer the birds than the pointing dog. */
const BACK_NEAR = 11;
const BACK_PACE = 1.15 / PROPERTY_PX_TO_M;
const BACK_EASE_MS = 7000;
const BACK_BIRD_MARGIN = 2;
/** A flushing dog hunts this near the gun (yd), whatever the ground or the
 * dog-range setting: a bird it puts up must be a bird in range. */
export const FLUSHER_RANGE = 13;
/** It drives in on a bird only with the gun this near it (yd), and sits to
 * wait for the hunter otherwise, this long before it gives the bird up. */
export const FLUSHER_GUN_REACH = 12;
const FLUSHER_WAIT_MS = 14_000;
/** It hunts by quartering close under the gun, not by casting for body scent
 * across the wind, so on open ground it winds a bird from only this share of
 * a pointing dog's distance, and passes most of what a wide dog would find.
 * Rooting through heavy pheasant cover, it gives nothing away. */
const FLUSHER_OPEN_NOSE = .21;
/** Where it sits to wait (yd from the bird). */
const FLUSHER_SIT_OFF = 6;
/** How near it must get to a bird to put it up (yd). */
const FLUSH_CONTACT = 1.4;
/** A driving dog that cannot catch up with a runner leaves it after this. */
const FLUSH_DRIVE_MS = 9000;
/** It passes a dog on point this wide (yd). */
const POINT_BERTH = 2.4;
/** While a packmate points it sits off the hunter's side (yd across, and yd
 * ahead, in the hunter's view), but never up level with the point. */
const FLUSHER_SIDE = 1.9;
const FLUSHER_FORWARD = 2.3;
const FLUSHER_BEHIND_POINT = 1.5;
/** It takes the left, away from the gun, unless the right is this much nearer (yd). */
const FLUSHER_LEFT_BIAS = 3;
const FLUSHER_SIDE_SLACK = 1.4;
/** Two dogs hunting this close (yd) drift apart. */
const PACKMATE_ROOM = 10;

const WEAVE_AMPLITUDE = 0.7; // base radians of serpentine swing while quartering
const WEAVE_RATE = 2.2; // how fast the weave swings
const EDGE_MARGIN = 14;
const EDGE_TURN_RATE = 2.4; // rad/s pulled back toward the middle of the field
const AVOID_HUNTER_RADIUS = 28; // won't point a bird sitting right on the hunter
/** In the open 3D field the hunter walks with the dog, so it may work birds
 * much closer to the gun; the hunter's own disturbance still flushes the
 * ones he walks onto. */
const FIELD_AVOID_HUNTER_RADIUS = 14;
/** Live body scent in the open field. Bird dogs make game at tens of yards,
 * not a hundred: the full legacy reach turned every contact into a long
 * straight run at an unseen bird. */
export const FIELD_LIVE_SCENT_SCALE = .5;
/** Scent arrives on the wind in puffs. The reach swells and fades per bird
 * on a few-second cycle, so a dog can pass one bird close and wind another
 * from well out, and a faint contact can be lost and taken up again. */
const FIELD_SCENT_GUST_FLOOR = .6;
/** Base half-width, in radians, of the casts a field dog makes across a
 * scent cone while locating. */
const FIELD_CONE_ARC = .95;
/** A bird that has been running leaves foot scent along the ground: a dog
 * can road a running rooster from much further than it winds a sitting one. */
const FIELD_FOOT_SCENT = 1.8;
const RETRIEVE_RANGE = 6; // close enough to pick a downed bird up
const RETRIEVE_HOLD_MS = 700; // mouthing the bird takes a moment
const RETRIEVE_DELIVERY_HOLD_MS = 350; // settle at hand before casting off
/** A delivering dog keeps this far (property yards) from the handler's legs. */
const DELIVERY_CLEARANCE = .85 / PROPERTY_PX_TO_M;
const SEARCH_HOLD_MS = 2200; // extra time hunting for a fall it didn't mark
const RECALL_SPEED = 115; // px/s coming back to the whistle
const RECALL_ARRIVE = 10; // close enough to the hunter to count as arrived
const HEEL_FOLLOW = 14; // a heeled dog shadows the hunter this closely
const HEEL_RECOVER_MULT = 3; // stamina recovery rate at heel, × work drain
const BUMP_DISTANCE = 7; // creep this close and the bird is bumped
const CREEP_STEP_PX = 2;
const CREEP_INTERVAL_MS = 800;
/** A creep step is a slow walk at the bird the handler can see coming. */
const CREEP_STEP_MS = 1400;
const BREAKING_SPEED = 110;
const BREAKING_MS = 2500;
const BREAK_BUMP_RADIUS = 12;
const ANCHOR_TURN_RATE = 2.2; // rad/s pulled back toward the hunter past quartering range
const POINT_SETTLE_RANGE = POINT_RANGE + 1.5;
/** A running dog that first winds its bird within this many yards of its
 * point range slams into point instead of working up the cone. */
const SLAM_REACH = 5;
/** The skid out of a slam: momentum carries the dog on, decelerating, this long (ms). */
export const SLAM_SKID_MS = 340;
/** A dog travelling slower than 2.6 m/s can simply stop (yd/s). */
const SLAM_MIN_SPEED = 2.6 / PROPERTY_PX_TO_M;
/** Faster than 9 m/s is a relocation, not running (yd/s). */
const SLAM_MAX_SPEED = 9 / PROPERTY_PX_TO_M;
const SCENT_MEMORY_MULT = 1.35;
/** A dead or wounded bird gives far less scent than a live one sitting tight. */
export const DEAD_SCENT_MULT = 0.3;
/** How long a "this way" cast keeps the dog working the chosen ground. */
export const CAST_COMMAND_MS = 25_000;
const CAST_ARRIVE = 5;
/** How hard an open cast leans to the next objective against the gun's line. */
const OBJECTIVE_LEAN = 1.2;
/** How much harder it leans the further round behind that line the objective
 * lies. A hunter who watches his dog turns with it, so a weak lean lets the
 * dog lead them both away from the cover it means to reach. */
const OBJECTIVE_RECOVER = 1;
/** Yards of extra distance an objective costs per yard behind the gun, and
 * per yard back toward the truck. */
const OBJECTIVE_BEHIND = 1.5;
const OBJECTIVE_INWARD = 1;
/** How long a dog hunts dead where it was sent before giving up. */
export const SEEK_COMMAND_MS = 22_000;
/** How long a dog searches a marked fall that is no longer there (a runner). */
export const MARK_SEARCH_MS = 14_000;
/** Break odds at the flush for a dog the handler steadied with "whoa". */
export const STEADIED_BREAK_MULT = 0.35;

/**
 * Derive approach character from the breed facts we already tune. A steady,
 * mature dog takes a more deliberate check and settle; a loose, animated
 * searcher locates with quicker, wider casts. The interface stays small—new
 * breeds receive a coherent sequence from their existing profile.
 */
export function scentApproachStyle(breed: BreedConfig, level: number): ScentApproachStyle {
  const looseness = breed.motion.searchLooseness;
  const headFreedom = breed.motion.headFreedom;
  const maturity = clamp((level - 1) / 9, 0, 1);
  const steady = breed.stats.steadiness;
  return {
    checkMs: clamp(250 + steady * 28 + headFreedom * 45 - maturity * 45, 240, 440),
    locateMs: clamp(430 + (1 - looseness) * 300 + steady * 18 - maturity * 55, 420, 760),
    locateArc: 0.3 + looseness * 0.32,
    locateCycles: 1.05 + looseness * 0.75,
    locatePace: 0.46 + looseness * 0.12,
    stalkPace: 0.42 + (1 - looseness) * 0.12,
    lockMs: clamp(155 + steady * 27 - maturity * 25, 170, 300),
  };
}

// Cover work: a bird dog doesn't scramble open ground — it hunts objectives.
// Pick a likely patch, cast to it, work it until it feels checked, move on.
export const CAST_SPEED_MULT = 1.15; // purposeful trot on the way to cover
export const COVER_WORK_MS_PER_PX2 = 0.9; // base working time per px² of patch
export const COVER_WORK_MIN_MS = 2200;
export const COVER_WORK_MAX_MS = 10_000;
export const COVER_REVISIT_MS = 50_000; // a checked patch stays checked this long
const COVER_TURN_RATE = 3.2; // rad/s steering onto the cast line
const COVER_EDGE_MARGIN = 8; // stay inside the patch while working it
const COVER_GRACE = 9; // weave carrying the dog this far past the edge still counts as working
const COVER_WEAVE_MULT = 1.7; // busier, tighter serpentine inside cover
/** Perimeter lap speed while edge-working (fraction of perimeter per second). */
const COVER_EDGE_LAP_RATE = 0.35;
const LOCAL_COVER_BEAT = 12; // property yards: check a reachable part of a large stand
const PRAIRIE_COVER_BEAT = 32; // broad casts across reachable parts of a long grass stand
const QUAIL_COVER_BEAT = 20; // smaller plum-edge checks before moving to the next pocket
const CHUKAR_CONTOUR_BEAT = 32;
const CHUKAR_UPHILL_BEAT = 16; // longer along the bench than up the fall line
/** A cast that has stopped closing on its local beat for this long gives the
 * beat up: something (range, a property edge) is holding the dog off it. */
const LOCAL_CAST_STALL_MS = 6000;
const SEARCH_MOVE_ON = 8 / PROPERTY_PX_TO_M;
/** Field search locomotion: a running dog cannot pivot on the spot. It brakes
 * into a hard turn, sweeps through it on a finite radius and drives out. */
const SEARCH_LATERAL_ACCEL = 10; // m/s² — roughly a galloping dog's cornering grip
const SEARCH_BRAKE_FLOOR = 0.42; // slowest fraction of search pace in a hairpin
const SEARCH_DECEL_RATE = 3.2; // pace fraction per second when braking
const SEARCH_ACCEL_RATE = 1.35; // pace fraction per second when driving out
/** Field momentum (m/s², `DogEnv.momentum`): the hunt decides where the dog
 * goes and how fast; its body gets there like a running animal. */
const MOMENTUM_ACCEL = 7.5;
const MOMENTUM_BRAKE = 12;
/** Working scent the dog gathers and checks itself more gently. */
const MOMENTUM_WORK_ACCEL = 5;
const MOMENTUM_WORK_BRAKE = 7;
/** How hard it brakes for a place it means to stop at (a fall, the hand, a point). */
const MOMENTUM_ARRIVE = 6.5;
/** It walks the last of the way in at this pace (m/s) rather than creeping up on it for ever. */
const MOMENTUM_ARRIVE_FLOOR = .4;
/** Never coasts closer than this (m) to the handler's legs. */
const MOMENTUM_CLEARANCE = .8;
/** Scent of a bird this close (yd) to the one being worked is the same find: no fresh check. */
const SCENT_NEIGHBOUR = 10;
/** How long (ms) a dog keeps to its find with the scent gone, while a rock face has it go round. */
const ROUND_ROCK_MS = 14_000;
/** Handler travel must exceed this (property units) before it sets a new direction. */
const HANDLER_HEADING_SAMPLE = 2;
/**
 * How completely the dog checks cover before calling it empty, by level:
 * a first-season pup pops out of the ragweed early and leaves birds behind;
 * a finished dog combs it. Multiplies the patch's working time.
 */
export function coverThoroughness(level: number): number {
  return Math.min(1.25, 0.55 + 0.07 * level);
}

/**
 * Fraction of a patch's work budget spent on the perimeter before combing
 * the middle. Pups dive the core; finished dogs ring the edge first
 * (where runners hold and singles drop).
 * Level 1 → ~0; level 10 → ~0.45.
 */
export function coverEdgeFraction(level: number): number {
  return Math.min(0.48, Math.max(0, 0.05 * (level - 1)));
}

const rectCx = (r: Rect): number => r.x + r.w / 2;
const rectCy = (r: Rect): number => r.y + r.h / 2;
const rectContains = (r: Rect, p: Vec2): boolean =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** How much wider or tighter (-1..1) this half-swing of a cast is than the
 * last: fixed per swing, so it changes only as the dog crosses its line. */
export function castVariation(phase: number, salt: number): number {
  let h = Math.imul(Math.floor(phase / Math.PI) + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 13;
  return (h >>> 0) / 2147483647.5 - 1;
}

/** Positive distance from an interior point to the nearest side (0 on the edge). */
function distToRectEdge(r: Rect, p: Vec2): number {
  return Math.min(p.x - r.x, r.x + r.w - p.x, p.y - r.y, r.y + r.h - p.y);
}

/** Straight-line gap from a point to a rect; zero inside it. */
function distToRect(r: Rect, p: Vec2): number {
  return Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
}

function distanceToTrail(point: Vec2, trails: readonly AreaTrail[]): number {
  let nearest = Infinity;
  for (const trail of trails) {
    for (let i = 1; i < trail.points.length; i++) {
      const a = trail.points[i - 1], b = trail.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      nearest = Math.min(nearest, Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)));
    }
  }
  return nearest;
}

/**
 * Return the nearest point on an authored route. A route is a hunting aid,
 * not a teleport rail: the dog still aims for the cover patch, but a small
 * pull toward this point makes edge, wash, and contour work visible in its
 * cast instead of leaving the route as map-only decoration.
 */
function nearestTrailPoint(point: Vec2, trails: readonly AreaTrail[], maxDistance = 120): Vec2 | null {
  let nearest = Infinity;
  let result: Vec2 | null = null;
  for (const trail of trails) {
    for (let i = 1; i < trail.points.length; i++) {
      const a = trail.points[i - 1], b = trail.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared < 1e-6) continue;
      const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared, 0, 1);
      const candidate = { x: a.x + dx * t, y: a.y + dy * t };
      const distance = dist(point, candidate);
      if (distance < nearest) {
        nearest = distance;
        result = candidate;
      }
    }
  }
  return nearest <= maxDistance ? result : null;
}

/** How strongly a property's physical route should shape a dog cast. */
function routeCastPull(style: HuntStyle, areaId?: string): number {
  // Shared styles still need property-specific route commitment. A wide
  // prairie dog should use the wind lane as a destination, while a Valley
  // Oaks dog should keep crossing from one shade island to the next. These
  // values shape the cast only; the authored cover and the sim remain the
  // source of truth for where a bird can actually be found.
  switch (areaId) {
    case 'sharptail-prairie': return 0.42; // long wind lanes and shelterbelts
    case 'valley-oaks': return 0.56; // shade-to-shade oak skirts
    case 'grouse-woods': return 0.38; // the next timber opening
    case 'woodcock-bottoms': return 0.5; // wet alder chain
    case 'mearns-canyons': return 0.44; // oak draw and rim return
    case 'timberline-parks': return 0.4; // park edge and timber fingers
    default: break;
  }
  switch (style) {
    case 'pheasant': return 0.56; // cattail edge, fence, and water line
    case 'desert-wash': return 0.62; // shade-to-water wash chain
    case 'bench-covey': return 0.48; // broad contour flank
    case 'chukar': return 0.44; // switchbacks before the uphill shelf
    case 'woods':
    case 'bottoms':
    case 'canyon':
    case 'alpine-edge':
    case 'oak-savanna': return 0.3; // openings, fingers, and shade islands
    case 'open-covey': return 0.24; // long grass lanes and shelterbelts
    case 'quail': return 0.16; // a light pull keeps plum edges readable
    default: return 0;
  }
}

/** Point on the rectangle perimeter at normalized progress t ∈ [0,1). Clockwise from top-left. */
export function perimeterPoint(r: Rect, t: number): Vec2 {
  const peri = 2 * (r.w + r.h);
  let d = (((t % 1) + 1) % 1) * peri;
  if (d <= r.w) return { x: r.x + d, y: r.y };
  d -= r.w;
  if (d <= r.h) return { x: r.x + r.w, y: r.y + d };
  d -= r.h;
  if (d <= r.w) return { x: r.x + r.w - d, y: r.y + r.h };
  d -= r.w;
  return { x: r.x, y: r.y + r.h - d };
}

/** Nearest perimeter parameter t for a point (for starting edge work). */
export function nearestPerimeterT(r: Rect, p: Vec2): number {
  const peri = 2 * (r.w + r.h);
  if (peri <= 0) return 0;
  // Clamp to rect, then project to closest edge.
  const cx = clamp(p.x, r.x, r.x + r.w);
  const cy = clamp(p.y, r.y, r.y + r.h);
  const dTop = Math.abs(cy - r.y);
  const dBot = Math.abs(cy - (r.y + r.h));
  const dLeft = Math.abs(cx - r.x);
  const dRight = Math.abs(cx - (r.x + r.w));
  const m = Math.min(dTop, dBot, dLeft, dRight);
  let along = 0;
  if (m === dTop) along = cx - r.x;
  else if (m === dRight) along = r.w + (cy - r.y);
  else if (m === dBot) along = r.w + r.h + (r.x + r.w - cx);
  else along = r.w + r.h + r.w + (r.y + r.h - cy);
  return along / peri;
}

/**
 * Where the dog aims when casting to a patch.
 * Tier 0 / calm: geometric center (classic).
 * Wind-craft > 0: downwind side of the patch so the dog approaches from
 * leeward and works into the wind through the cover.
 * `windAngle` is the direction the wind blows TOWARD (screen radians).
 */
export function castAimPoint(
  patch: Rect,
  windAngle: number | undefined,
  craftTier: 0 | 1 | 2,
): Vec2 {
  const cx = rectCx(patch);
  const cy = rectCy(patch);
  if (craftTier === 0 || windAngle === undefined) return { x: cx, y: cy };
  const dx = Math.cos(windAngle);
  const dy = Math.sin(windAngle);
  const halfW = patch.w / 2;
  const halfH = patch.h / 2;
  // Ray from center in the wind direction until it hits the rect edge.
  const sx = Math.abs(dx) < 1e-6 ? Infinity : halfW / Math.abs(dx);
  const sy = Math.abs(dy) < 1e-6 ? Infinity : halfH / Math.abs(dy);
  const s = Math.min(sx, sy) * 0.82; // slightly inside the downwind edge
  return { x: cx + dx * s, y: cy + dy * s };
}

/** Environment the dog is hunting in for this tick. */
export interface DogEnv {
  /** Optional physical turn limit in radians/second for a fetch or return. */
  retrieveTurnRate?: number;
  /** Physical pickup and handoff distances in property yards; legacy defaults otherwise. */
  pickupRange?: number;
  deliveryRange?: number;
  deliveryHoldMs?: number;
  /** Optional post-give pause (ms) before casting off, while the bird is taken. */
  deliveryPauseMs?: number;
  /**
   * Where a carrying dog presents the bird: just in front of the handler,
   * where he can bend and take it. The dog comes round him to get there and
   * squares up to face him. Without it the dog delivers anywhere in range.
   */
  deliveryPos?: Vec2;
  recallArriveRange?: number;
  heelFollowRange?: number;
  obstacles?: readonly DogObstacle[];
  /** Where to steer for now on the way to a point, round long solid rock
   * (a canyon's rims). Absent where the land has none: steer straight. */
  navigate?: (from: Vec2, to: Vec2) => Vec2;
  hunterPos?: Vec2;
  /** Give the body momentum: the dog gathers speed, brakes, eases into a stop
   * and cannot reverse on the spot. Absent, travel answers each tick at once. */
  momentum?: boolean;
  /** Presentation-space pace multiplier; AI clocks still advance in real time. */
  movementScale?: number;
  /** Terrain travel ceiling in property units per second; AI clocks are unchanged. */
  maxTravelSpeed?: number;
  /** Optional working radius override in sim pixels. */
  rangeRadius?: number;
  /** Maximum road-in distance from the handler in property units; resumes inside 70%. */
  trackingRange?: number;
  /** Meaningful bird relocation from an established point, in property units. */
  pointRelocationRange?: number;
  /** Falls currently claimed by packmates; carried birds remain in the shared list. */
  reservedRetrieveIds?: readonly number[];
  /** Optional cast center, distinct from the hunter used by recall/scent rules. */
  workAnchor?: Vec2;
  /** Direction the wind blows TOWARD (radians, screen coords). Undefined = calm. */
  windAngle?: number;
  /** Wind-strength multiplier on scent reach (strong wind carries scent farther). */
  scentMult?: number;
  /** A whistle blast this tick. Never breaks a point or a retrieve. */
  recall?: boolean;
  holdForRaptor?: boolean;
  /** An exercise may require a release before an automatic retrieve. */
  waitForRetrieve?: boolean;
  guardRaptor?: Vec2;
  /** How far the recall carries; GPS+map gear recalls at any range. */
  whistleRange?: number;
  /** Where a packmate stands on point — a finished dog stops and backs. */
  honorPoint?: Vec2;
  /** The bird that packmate is pointing. Given in the open field, where a dog
   * backs only a point it can see, then eases in behind it. */
  honorBird?: Vec2;
  /** The pointing packmate is in plain sight over the ground between. */
  honorInView?: boolean;
  /** The other dog of a brace, so two dogs do not hunt the same ground. */
  packmate?: DogPackmate;
  /** Conditions multiplier on stamina drain (hot dry days burn the dog). */
  drainMult?: number;
  /** Conditions multiplier on unmarked-fall search time (snow helps, rain hurts). */
  searchMult?: number;
  /** Cover patches in this covert — the dog hunts these as objectives. */
  patches?: Rect[];
  /** Authored hunting lines used to choose the next cover objective. */
  trails?: readonly AreaTrail[];
  /** Shared ground score so the dog chooses habitat that fits this property. */
  coverAffinity?: (point: Vec2) => number;
  /** Whether a bird sits in the heavy cover a flushing dog is made for. */
  heavyCover?: (bird: Bird) => boolean;
  /** Property hunting language, supplied by the shared adapter. */
  huntStyle?: HuntStyle;
  /** Exact property id; removes ambiguity when several maps share a style. */
  huntAreaId?: string;
  /** Uphill direction in screen/property coordinates for ridge work. */
  slopeAngle?: number;
}

/** What a dog can know of the dog it is hunting with. */
export interface DogPackmate {
  readonly pos: Vec2;
  readonly state: DogState;
  /** The piece of cover it is making for or working. */
  readonly beat: { key: string; x: number; y: number } | null;
  hasChecked(key: string): boolean;
}

export interface DogProfile {
  breed: BreedConfig;
  level: number;
  development?: DogDevelopment;
  /** Age curve on the body (speed/stamina): growing pup <1, prime 1, old dog <1. The nose holds. */
  ageMult?: number;
}

/**
 * Base scent math: how far the dog smells a bird at dx, dy given wind.
 * +1 windDot = bird dead downwind (worst); -1 = dead upwind (best).
 */
export function scentRange(windAngle: number | undefined, dx: number, dy: number): number {
  if (windAngle === undefined) return SCENT_RADIUS;
  const d = Math.hypot(dx, dy);
  if (d === 0) return SCENT_RADIUS;
  const windDot = (dx * Math.cos(windAngle) + dy * Math.sin(windAngle)) / d;
  const mult = 1.125 - 0.775 * windDot; // 1.9x upwind .. 1.125x crosswind .. 0.35x downwind
  return SCENT_RADIUS * mult;
}

/**
 * Pure bird-dog AI. Behavior emerges from the breed/level profile: a level-1
 * Irish Setter and a level-10 Griffon are different animals. No Phaser in
 * here — feed it birds and a timestep, read back position and state.
 */
export class Dog {
  state: DogState = 'quartering';
  pointedBirdId: number | null = null;
  private pointOrigin: { id: number; x: number; y: number } | null = null;
  /** Base travel direction; the quartering weave oscillates around this. */
  heading: number;
  /** Set when the dog bumps a bird (creep or breaking); the scene flushes it wild. */
  bumpedBirdId: number | null = null;
  /** The bird it bumped is one it was working to put up: a flushing dog's job. */
  putUp = false;
  staminaMs: number;
  readonly maxStaminaMs: number;
  /** True after breaking chase: the next retrieve needs a search first. */
  needsSearch = false;
  /**
   * How the dog should animate this frame (run / cast-trot / track / still).
   * Pure presentation — does not affect sim math.
   */
  gait: DogGait = 'run';
  raptorDuty: 'approaching' | 'guarding' | null = null;
  /** True for a brief beat when scent first hits — head up, freeze a step. */
  scentCheck = false;
  /** Close-timber scent approach pauses until the handler can follow. */
  waitingForHandler = false;
  /** On point but breaking it to creep a step closer; whoa stops it. */
  creeping = false;
  /** Drives the field scent gusts; advances with simulated time only. */
  private scentClockMs = 0;
  /** Current shared search-to-point beat, consumed by both presentations. */
  scentStage: DogScentStage = 'none';
  /** Whoa'd on point or while backing: steadier when the birds go up. */
  steadied = false;
  /** Ground the handler cast the dog toward, while that cast lasts. */
  castTarget: Vec2 | null = null;
  /** Where the handler sent the dog to hunt dead. */
  seekTarget: Vec2 | null = null;
  /** Report-worthy work since the simulation last read it. */
  readonly log: DogLogEvent[] = [];
  /** Normalized progress through the current beat (distance-based for stalk). */
  scentProgress = 0;

  private rng: RNG;
  private weavePhase = 0;
  /** Applied continuous-field weave; changing search beats cannot snap it. */
  private localSearchWeave = 0;
  private retrieveTargetId: number | null = null;
  /** Bird reserved by this dog and visibly carried back to the handler. */
  carryingBirdId: number | null = null;
  private retrieveHoldMs = 0;
  private deliveryWaypoint: Vec2 = { x: 0, y: 0 };
  private deliveryPauseMsLeft = 0;
  private creepPlanned = false;
  private creepStepsLeft = 0;
  private creepTimerMs = 0;
  /** Distance left in the creep step under way. */
  private creepStepRemaining = 0;
  private breakMsLeft = 0;
  /** One honor roll per packmate point: a soft pup may steal it instead. */
  private honorRolled = false;
  private willHonor = false;
  private honorNoticeMs = 0;
  /** Time left to ease in behind the point it is backing. */
  private backInMsLeft = 0;
  private packmate: DogPackmate | null = null;
  /** Current cover objective: index into env.patches, or null (open-ground sweep). */
  private coverIdx: number | null = null;
  private coverWorkMsLeft = 0;
  /** ms remaining of perimeter-first work before interior comb. */
  private coverEdgeMsLeft = 0;
  /** Normalized progress around the patch perimeter while edge-working. */
  private coverEdgeT = 0;
  /** Patch index → ms until the dog considers it worth re-checking. */
  private checkedCovers = new Map<number, number>();
  private localCoverBeat: { key: string; rect: Rect; index: number } | null = null;
  private checkedLocalBeats = new Set<string>();
  /** Closest the cast has come to the current local beat, and how long it has gone without closing. */
  private localCastGap = Infinity;
  private localCastStallMs = 0;
  private checkedSearchPosition: Vec2 | null = null;
  private searchHunterCheckpoint: Vec2 | null = null;
  private stationarySearchMs = 0;
  private emptySearchMs = 0;
  /** Quiet search time since the last scent contact or handler direction. */
  private quietSearchMs = 0;
  /** Time left in a brief swing back toward the handler; not a point beat. */
  private checkInMsLeft = 0;
  /** A finite, scent-free local check has finished; this is not a point. */
  get searchAreaChecked(): boolean { return this.checkedSearchPosition !== null; }
  /** Brief handler check-in during quiet field search; never a point cue. */
  get checkingIn(): boolean { return this.state === 'quartering' && this.checkInMsLeft > 0; }
  /** The piece of cover this dog is making for or working. */
  get beat(): { key: string; x: number; y: number } | null {
    const beat = this.localCoverBeat;
    return beat ? { key: beat.key, x: rectCx(beat.rect), y: rectCy(beat.rect) } : null;
  }
  /** This dog has worked, or passed over, that piece of cover. */
  hasChecked(key: string): boolean { return this.checkedLocalBeats.has(key); }
  /** The hidden bird whose scent the dog is working, while it works it. */
  get workingBirdId(): number | null { return this.state === 'tracking' ? this.scentTargetId : this.flushTargetId; }
  /** How far out it hunts beside what its handler asks: its breed's habit. */
  get reach(): number { return rangeHabit(this.profile.breed); }
  /** This dog flushes its birds; it never points them. */
  get flusher(): boolean { return this.profile.breed.role === 'flusher'; }
  /** Sitting at the hunter's side by a point, to be sent in. */
  get readyToFlush(): boolean { return this.flusher && this.state === 'honoring'; }
  private flushTargetId: number | null = null;
  private flushMsLeft = 0;
  private flusherWaitMs = 0;
  private sideMoving = false;
  /** ms left of the first-scent freeze. */
  private scentStageMs = 0;
  private scentStageTotalMs = 0;
  private scentTargetId: number | null = null;
  private scentArcSign = 1;
  private scentSample: Vec2 | null = null;
  private scentCloseOrigin: Vec2 | null = null;
  private scentCastPhase = 0;
  private scentLocatedMs = 0;
  private scentLostMs = 0;
  private scentHandlerHoldMs = 0;
  /** The scent's strength as the dog feels it, smoothed over the gusts, and
   * whether it has come down to a careful trot on it. */
  private scentFirm = 0;
  private scentCareful = false;
  /** The slam's skid: time left, its length, the carried speed and line. */
  private slamMs = 0;
  private slamTotalMs = 0;
  private slamSpeed = 0;
  private slamHeading = 0;
  /** Actual travel over the last tick, measured from position (yd/s). */
  private travelSample: Vec2 | null = null;
  private recentSpeed = 0;
  private recentHeading = 0;
  private markingBirdIds: number[] = [];
  /** Actual field-search travel direction; lags `heading` through a turn. */
  private travelDir: number | null = null;
  /** Fraction of search pace currently carried (brakes into turns). */
  private travelPace = 1;
  /** The handler's recent direction of travel: the front the dog quarters. */
  private handlerHeading: number | null = null;
  private handlerSample: Vec2 | null = null;
  /** Side of the handler's line the previous cover beat lay on (-1, 0, 1). */
  private beatSide = 0;
  private castMsLeft = 0;
  private castArrived = false;
  /** On its way back round a rock face that had come between it and the handler. */
  private cutOff = false;
  private seekMsLeft = 0;
  private seekArrived = false;
  private seekPhase = 0;
  private seekElapsedMs = 0;
  /** A point that broke to follow its bird; resolves as relocated or unproductive. */
  private followingPointId: number | null = null;
  /** Searching a marked fall whose bird has moved. */
  private markSearchMs = 0;
  private creepLogged = false;
  /** Open-ground cast: which side of the handler's line the dog is casting to. */
  private castSide = 1;
  /** The next unchecked cover ahead, past range, that the open cast leans to. */
  private objective: { key: string; x: number; y: number } | null = null;
  private objectiveSearchMs = 0;
  /** Where the hunter was when the dog first looked past its range: the truck. */
  private huntOrigin: Vec2 | null = null;

  private readonly searchStyle: DogSearchCharacter;

  constructor(
    public pos: Vec2,
    public profile: DogProfile,
    rng: RNG = Math.random,
    public bounds: Rect = FIELD_BOUNDS,
  ) {
    this.heading = rng() * Math.PI * 2;
    this.rng = rng;
    this.maxStaminaMs = breedStaminaMs(profile.breed, this.skill('conditioning')) * (profile.ageMult ?? 1);
    this.staminaMs = this.maxStaminaMs;
    this.searchStyle = searchCharacter(profile, 1);
  }

  private skill(skill: DogSkill): number { return skillLevel(this.profile.development, skill, this.profile.level); }

  private get searchSpent(): number { return searchFatigue(this.staminaMs / this.maxStaminaMs); }
  private get searchCastWidth(): number {
    return this.searchStyle.castWidth - this.searchSpent * SEARCH_FATIGUE.castWidth;
  }
  private get searchCastAhead(): number {
    return this.searchStyle.castAhead - this.searchSpent * SEARCH_FATIGUE.castAhead;
  }
  private get searchCastTurn(): number {
    return this.searchStyle.castTurn - this.searchSpent * SEARCH_FATIGUE.castTurn;
  }
  private get searchWindLean(): number {
    return this.searchStyle.windLean * (1 - this.searchSpent * SEARCH_FATIGUE.windLean);
  }
  private get searchCheckInAfterMs(): number {
    return this.searchStyle.checkInAfterMs * (1 - this.searchSpent * SEARCH_FATIGUE.checkInSooner);
  }

  get scentLevel(): number { return this.skill('scent'); }

  get level(): number {
    return this.profile.level;
  }

  watchedBirdIds(): readonly number[] { return this.markingBirdIds; }
  /** A current recovery claim for coordinating packmates. */
  reservedRetrieveId(): number | null { return this.state === 'retrieving' ? this.retrieveTargetId : null; }

  /** Read-only pickup/delivery hold clock for pose presentation. */
  retrieveHoldTimeMs(): number { return this.retrieveHoldMs; }

  /** Through a slam into point: the skid's progress (0..1, then 1 while it
   * settles), or null when this lock was not a slam. */
  slamProgress(): number | null {
    if (this.scentStage !== 'locking' || this.slamTotalMs <= 0) return null;
    return 1 - this.slamMs / this.slamTotalMs;
  }

  /** Out of stamina: slower, duller nose, sloppier. */
  get winded(): boolean {
    return this.staminaMs <= 0;
  }

  /** Bird nerve drain multiplier while this dog is on point. */
  get pressure(): number {
    return breedPointPressure(this.profile.breed, this.skill('steadiness'));
  }

  /** How far from the hunter this dog works while quartering. */
  get rangeRadius(): number {
    return QUARTER_RANGE * rangeMult(this.profile.breed, this.skill('handling'));
  }

  private get fatigueMult(): number {
    return this.winded ? 0.6 : 1;
  }

  private get speed(): number {
    return DOG_SPEED * speedMult(this.profile.breed, this.skill('conditioning')) * this.fatigueMult * (this.profile.ageMult ?? 1);
  }

  private get trackSpeed(): number {
    return (
      TRACKING_SPEED * speedMult(this.profile.breed, this.skill('conditioning')) * this.fatigueMult * (this.profile.ageMult ?? 1)
    );
  }

  /** Apply the property's hunting tempo to search and scent work. Delivery,
   * recall, and a breaking chase keep their shared breed speeds so the
   * doctrine changes the feel of finding birds without making a retrieve
   * arbitrarily slow or fast.
   */
  private workingSpeed(env: DogEnv, base: number): number {
    return base * this.doctrineFor(env).dogPaceMult;
  }

  private get weave(): number {
    return WEAVE_AMPLITUDE * rangeMult(this.profile.breed, this.skill('handling'));
  }

  /** Scent reach in a direction, if the dog is old enough to use the wind. */
  private isFieldScent(env: DogEnv): boolean {
    return env.rangeRadius !== undefined && (env.movementScale ?? 1) < 1;
  }

  /** Live-bird scent reach: the open field's shorter body scent, carried in
   * gusts. Dead-bird scent and legacy scenes keep scentDistance. */
  private liveScentDistance(bird: Bird, env: DogEnv): number {
    const reach = this.scentDistance(bird.pos.x - this.pos.x, bird.pos.y - this.pos.y, env);
    if (!this.isFieldScent(env)) return reach;
    const t = this.scentClockMs / 1000, phase = bird.id * 2.39996;
    const gust = .5 + .5 * Math.sin(t * 1.9 + phase) * Math.sin(t * .73 + phase * 1.7);
    const running = bird.runs && (bird.restingMs > 0 || bird.runEnergy < RUNNER_MAX_ENERGY);
    const close = this.flusher && !env.heavyCover?.(bird) ? FLUSHER_OPEN_NOSE : 1;
    return reach * close * FIELD_LIVE_SCENT_SCALE * (running ? FIELD_FOOT_SCENT : 1) *
      (FIELD_SCENT_GUST_FLOOR + (1 - FIELD_SCENT_GUST_FLOOR) * gust);
  }

  private scentDistance(dx: number, dy: number, env: DogEnv): number {
    const windedNose = this.winded ? 0.8 : 1;
    const base =
      SCENT_RADIUS * noseMult(this.profile.breed, this.skill('scent')) * windedNose * (env.scentMult ?? 1);
    if (windCraftTier(this.skill('scent')) === 0) return base; // too young to work wind
    return (scentRange(env.windAngle, dx, dy) / SCENT_RADIUS) * base;
  }

  private obstacleMotion = new DogObstacleMotion();
  private obstacles: readonly DogObstacle[] = [];
  private maxTravel = Infinity;

  /** Momentum: the pace (yd/s) and line actually carried, where that left the
   * dog, and whether this tick's decision moved it. */
  private momentum = false;
  private tickDt = 0;
  private carry = 0;
  private moveDir = 0;
  private travelled = false;
  private undecidedTicks = 0;
  private restPos: Vec2 | null = null;

  update(dtMs: number, birds: Bird[], env: DogEnv = {}): void {
    this.momentum = !!env.momentum && dtMs > 0;
    if (!this.momentum) { this.carry = 0; this.decide(dtMs, birds, env); return; }
    this.tickDt = dtMs / 1000;
    // Set down somewhere else (the truck, a training stage), it starts at rest.
    if (!this.restPos || dist(this.restPos, this.pos) > .05) this.carry = 0;
    this.travelled = false;
    this.decide(dtMs, birds, env);
    if (this.travelled) this.undecidedTicks = 0; else this.coast(birds, env);
    if (this.restPos) { this.restPos.x = this.pos.x; this.restPos.y = this.pos.y; } else this.restPos = { ...this.pos };
  }

  /** A tick whose decision did not move the dog. One spent choosing the next
   * thing to do is run straight through; told to stop, the dog brakes. */
  private coast(birds: readonly Bird[], env: DogEnv): void {
    if (this.carry <= 0 || this.state === 'pointing') { this.carry = 0; return; }
    const dt = this.tickDt, stopping = this.gait === 'still' || this.undecidedTicks++ >= 2;
    const pace = stopping ? this.carry - MOMENTUM_BRAKE / PROPERTY_PX_TO_M * dt : this.carry;
    if (pace <= .1 / PROPERTY_PX_TO_M) { this.carry = 0; return; }
    // Winding a bird, it hooks round toward the scent as it pulls up.
    if (this.state === 'tracking') this.moveDir = turnToward(this.moveDir, this.heading, this.maxSwing(pace) * dt);
    const step = Math.min(pace * dt, this.maxTravel);
    const ahead = { x: this.pos.x + Math.cos(this.moveDir) * step, y: this.pos.y + Math.sin(this.moveDir) * step };
    const crowds = (at: Vec2, clearance: number) => {
      const next = dist(ahead, at);
      return next < clearance && next < dist(this.pos, at);
    };
    const working = this.scentTargetId === null ? undefined : birds.find(b => b.id === this.scentTargetId && b.state === 'hidden');
    if ((working && crowds(working.pos, POINT_SETTLE_RANGE - 1.5))
      || (env.hunterPos && crowds(env.hunterPos, MOMENTUM_CLEARANCE / PROPERTY_PX_TO_M))) { this.carry = 0; return; }
    this.place(this.moveDir, step);
    if (this.gait === 'still' && this.carry > 0) this.gait = 'trot';
  }

  /** The hardest a dog swings its line at this pace (rad/s). */
  private maxSwing(pace: number): number {
    return SEARCH_LATERAL_ACCEL / Math.max(pace * PROPERTY_PX_TO_M, .8);
  }

  private decide(dtMs: number, birds: Bird[], env: DogEnv): void {
    this.scentClockMs += dtMs;
    this.sampleTravel(dtMs);
    const wasWaitingForHandler = this.waitingForHandler;
    if (this.state !== 'quartering') {
      this.localSearchWeave = 0;
      // Leaving search resets its momentum: the next cast starts from a
      // standing or trotting dog, not at full running pace.
      this.travelDir = null;
      this.travelPace = SEARCH_BRAKE_FLOOR + .1;
      this.localCastGap = Infinity; this.localCastStallMs = 0;
      this.quietSearchMs = 0;
      this.checkInMsLeft = 0;
      this.deliveryPauseMsLeft = 0;
    }
    this.trackHandler(env.hunterPos);
    this.waitingForHandler = false;
    this.packmate = env.packmate ?? null;
    this.obstacles = env.obstacles ?? [];
    const dt = dtMs / 1000;
    this.maxTravel = env.maxTravelSpeed === undefined ? Infinity : Math.max(0, env.maxTravelSpeed) * dt;
    const movementDt = dt * (env.movementScale ?? 1);
    // Default presentation; branches below overwrite for cast/track/still.
    this.gait = 'run';
    this.scentCheck = false;

    this.raptorDuty = null;
    if (env.guardRaptor) {
      this.pointedBirdId = null; this.markingBirdIds = []; this.checkedSearchPosition = null;
      this.resetScentApproach();
      const d = dist(this.pos, env.guardRaptor);
      this.raptorDuty = d <= .45 / PROPERTY_PX_TO_M ? 'guarding' : 'approaching';
      this.state = this.raptorDuty === 'guarding' ? 'heel' : 'recalled';
      this.gait = this.raptorDuty === 'guarding' ? 'still' : 'trot';
      if (this.raptorDuty === 'approaching') {
        this.heading = Math.atan2(env.guardRaptor.y-this.pos.y,env.guardRaptor.x-this.pos.x);
        this.advance(this.heading, Math.min(d,RECALL_SPEED*movementDt), d);
      } else this.staminaMs = Math.min(this.maxStaminaMs,this.staminaMs+dtMs*HEEL_RECOVER_MULT);
      return;
    }
    if (env.holdForRaptor) {
      this.checkedSearchPosition = null;
      if (this.state !== 'heel' && this.state !== 'recalled') {
        this.state = 'recalled'; this.pointedBirdId = null;
        this.markingBirdIds = []; this.checkedSearchPosition = null;
        this.resetScentApproach();
      }
    }

    // The whistle only carries so far — a big-running dog can be out of earshot.
    const hearsWhistle = !env.hunterPos || dist(this.pos, env.hunterPos) <= (env.whistleRange ?? WHISTLE_RANGE);
    if (this.localPheasantSearch(env)) {
      const hunter = env.hunterPos;
      if (hunter && (!this.searchHunterCheckpoint || dist(hunter, this.searchHunterCheckpoint) >= 2)) {
        this.searchHunterCheckpoint = { ...hunter };
        this.stationarySearchMs = 0;
      } else if (this.state === 'quartering') this.stationarySearchMs += dtMs;
      else this.stationarySearchMs = 0;
      if (this.checkedSearchPosition) {
        if (env.recall && hearsWhistle) {
          // Q during an automatic return makes this a deliberate recall.
          // A subsequent walk must not silently cast that dog again.
          this.checkedSearchPosition = null;
        } else if ((hunter && dist(hunter, this.checkedSearchPosition) >= SEARCH_MOVE_ON)
          || this.nearestBirdWithin(birds, 'downed', Infinity, env.reservedRetrieveIds)
          || this.nearestHiddenBird(birds, env)) {
          // Automatic waiting keeps ordinary scent and retrieve priorities.
          this.checkedSearchPosition = null;
          this.state = 'quartering';
          this.emptySearchMs = this.stationarySearchMs = 0;
        }
      }
    }
    if (env.recall && hearsWhistle && (this.state === 'quartering' || this.state === 'tracking' || this.state === 'marking'
      || this.state === 'whoa' || this.state === 'seeking')) {
      if (this.state === 'marking') { this.markingBirdIds = []; this.needsSearch = true; }
      this.state = 'recalled';
      this.clearDirection();
      this.resetScentApproach();
      this.checkInMsLeft = 0;
      this.quietSearchMs = 0;
    }

    if (this.state === 'recalled') {
      this.gait = 'run';
      if (!env.hunterPos || dist(this.pos, env.hunterPos) <= (env.recallArriveRange ?? RECALL_ARRIVE)) {
        this.state = 'heel'; // waits at heel until cast off
        this.gait = 'still';
        return;
      }
      this.heading = this.bearing(env, env.hunterPos);
      this.advance(this.heading, RECALL_SPEED * movementDt,
        dist(this.pos, env.hunterPos) - (env.recallArriveRange ?? RECALL_ARRIVE) * .8);
      return;
    }

    if (this.state === 'heel') {
      this.gait = 'still';
      this.staminaMs = Math.min(this.maxStaminaMs, this.staminaMs + dtMs * HEEL_RECOVER_MULT);
      if (env.hunterPos && dist(this.pos, env.hunterPos) > (env.heelFollowRange ?? HEEL_FOLLOW)) {
        this.gait = 'trot';
        this.heading = this.bearing(env, env.hunterPos);
        const requested = RECALL_SPEED * 0.8 * movementDt;
        // In the continuous field, match a moving handler smoothly and
        // ease back into heel instead of sprinting across the stop radius.
        // The legacy screen-space follow retains its original step law.
        const step = env.heelFollowRange === undefined ? requested
          : Math.min(requested, Math.max(0, dist(this.pos, env.hunterPos) - env.heelFollowRange * .8) * (1 - Math.exp(-3 * dt)));
        this.advance(this.heading, step);
      }
      return;
    }

    if (this.state === 'whoa') {
      // Stands where it was stopped, facing its line, until released or
      // whistled in. It still watches a rise, which the flush handles.
      this.gait = 'still';
      this.staminaMs = Math.min(this.maxStaminaMs, this.staminaMs + dtMs);
      return;
    }

    if (this.state === 'marking') {
      this.gait = 'still';
      const airborne = birds.some(b => this.markingBirdIds.includes(b.id) &&
        (b.state === 'flushed' || (b.state === 'downed' && b.fallPending)));
      if (airborne || env.waitForRetrieve) return;
      this.markingBirdIds = [];
      this.state = 'quartering'; // The normal retrieve/search priorities resume below.
    }

    if (this.state === 'flushing') {
      if (this.driveIn(dtMs, birds, env)) return;
    } else this.flushTargetId = null;

    if (this.flusher && env.honorPoint && !birds.some(b => b.state === 'downed' && !b.fallPending)
      && (this.state === 'quartering' || this.state === 'tracking' || this.state === 'honoring')) {
      // A bird dog has them: the flushing dog comes in to the gun, sits, and
      // walks up at the hunter's side until sent.
      if (this.state !== 'honoring') { this.state = 'honoring'; this.resetScentApproach(); this.clearDirection(); }
      this.waitAtSide(dt, movementDt, env.honorPoint, env);
      return;
    }

    // Backing a packmate's point: stand and face it until the point
    // resolves — unless there's a bird down to fetch.
    if (this.state === 'honoring') {
      this.gait = 'still';
      const hasDowned = birds.some((b) => b.state === 'downed' && !b.fallPending);
      if (!env.honorPoint || hasDowned) {
        this.state = 'quartering'; // resume below (retrieve wins if a bird is down)
      } else {
        this.heading = Math.atan2(env.honorPoint.y - this.pos.y, env.honorPoint.x - this.pos.x);
        this.easeIntoBack(dtMs, env.honorPoint, env.honorBird);
        return;
      }
    }
    if (!env.honorPoint) {
      this.honorNoticeMs = 0;
      this.honorRolled = false;
      this.willHonor = false;
    }

    if (this.state === 'breaking') {
      this.gait = 'run';
      this.work(dtMs * (env.drainMult ?? 1));
      this.breakMsLeft -= dtMs;
      if (this.breakMsLeft <= 0) {
        this.state = 'quartering';
        return;
      }
      this.steerOffEdges(movementDt);
      this.advance(this.heading, BREAKING_SPEED * movementDt);
      // A chasing dog bumps everything it runs past.
      const bumped = this.nearestBirdWithin(birds, 'hidden', BREAK_BUMP_RADIUS);
      if (bumped) { this.bumpedBirdId = bumped.id; this.log.push({ kind: 'bump', birdId: bumped.id }); }
      return;
    }

    if (this.state === 'pointing') {
      this.gait = 'still';
      const pointed = birds.find((b) => b.id === this.pointedBirdId);
      if (!pointed || pointed.state !== 'hidden') {
        // Bird flushed or collected — cast off and hunt again.
        this.state = 'quartering';
        this.pointedBirdId = null;
        this.resetCreep();
        this.resetScentApproach();
      } else if (dist(this.pos, pointed.pos) > POINT_RANGE * 2 ||
        (pointed.speciesId === 'ringneck' && env.pointRelocationRange !== undefined &&
          this.pointOrigin?.id === pointed.id && dist(this.pointOrigin, pointed.pos) > env.pointRelocationRange)) {
        // A running bird broke the point — road it. Meaningful displacement
        // also breaks a stale point before the bird leaves the distance ring.
        this.state = 'tracking';
        this.followingPointId = pointed.id;
        this.pointedBirdId = null;
        this.resetCreep();
        this.beginScentApproach(pointed, 'stalking');
        this.gait = 'track';
      } else {
        this.creep(dtMs, pointed);
      }
      return;
    }

    if (this.state === 'retrieving') {
      const target = birds.find((b) => b.id === this.retrieveTargetId);
      if (!target || target.fallPending || (target.state !== 'downed' && target.state !== 'carried') ||
        (target.state === 'carried' && this.carryingBirdId !== target.id)) {
        this.state = 'quartering';
        this.retrieveTargetId = null;
        this.carryingBirdId = null;
        this.retrieveHoldMs = 0;
        return;
      }

      if (target.state === 'downed') {
        // A dog goes where it saw the bird fall. Only once it winds the bird
        // itself does it follow a wounded runner that has left the mark.
        const winded = dist(this.pos, target.pos) <= this.deadScentRange(env);
        if (winded && target.marked === false) target.marked = true;
        const goal = winded || !target.fallPos ? target.pos : target.fallPos;
        const reach = env.pickupRange ?? RETRIEVE_RANGE;
        if (goal !== target.pos && dist(this.pos, goal) <= (this.markSearchMs > 0 ? 16 : Math.max(reach, 3))) {
          // At the mark with no bird: circle it, nose down, for a while.
          this.markSearchMs += dtMs;
          this.gait = 'trot';
          this.retrieveHoldMs = 0;
          if (this.markSearchMs >= MARK_SEARCH_MS * (env.searchMult ?? 1)) {
            target.lost = true; target.marked = false;
            this.log.push({ kind: 'dead-lost', birdId: target.id });
            this.state = 'quartering';
            this.retrieveTargetId = null;
            this.markSearchMs = 0;
            return;
          }
          this.seekPhase += dt * 1.8;
          const radius = 2 + Math.min(9, this.markSearchMs / 1000 * .9);
          const aim = { x: goal.x + Math.cos(this.seekPhase) * radius, y: goal.y + Math.sin(this.seekPhase) * radius };
          this.heading = turnToward(this.heading, Math.atan2(aim.y - this.pos.y, aim.x - this.pos.x), 4 * dt);
          this.advance(this.heading, this.trackSpeed * .7 * movementDt);
        } else if (dist(this.pos, target.pos) > reach) {
          this.gait = 'trot';
          this.retrieveHoldMs = 0;
          this.advanceRetrieve(goal, goal === target.pos ? reach : 1, this.trackSpeed * movementDt, dt, env);
        } else {
          this.markSearchMs = 0;
          this.gait = 'still';
          this.retrieveHoldMs += dtMs;
          const holdNeeded = RETRIEVE_HOLD_MS +
            (this.needsSearch ? SEARCH_HOLD_MS * (env.searchMult ?? 1) : 0);
          if (this.retrieveHoldMs >= holdNeeded * (this.profile.development ? 1.35 - .35 * (this.skill('retrieving') - 1) / 9 : 1)) {
            this.needsSearch = false;
            this.retrieveHoldMs = 0;
            // Direct Dog users without a handler preserve the old fetch-only
            // contract. Both shipped hunt adapters always provide hunterPos
            // and therefore run the complete carry-and-deliver sequence.
            if (!env.hunterPos) {
              target.state = 'retrieved';
              this.state = 'quartering';
              this.retrieveTargetId = null;
            } else {
              target.state = 'carried';
              this.carryingBirdId = target.id;
              target.pos.x = this.pos.x;
              target.pos.y = this.pos.y;
            }
          }
        }
        return;
      }

      // The bird stays authoritative and reserved while carried. Updating
      // its shared position lets both renderers put the fall in the mouth.
      target.pos.x = this.pos.x;
      target.pos.y = this.pos.y;
      const spot = env.deliveryPos ?? env.hunterPos;
      if (!env.hunterPos || !spot || dist(this.pos, spot) <= (env.deliveryRange ?? RETRIEVE_RANGE)) {
        this.gait = 'still';
        // Presenting: square up to the handler first, then hold the bird up
        // for him to take.
        let squared = true;
        if (env.hunterPos && env.deliveryPos) {
          const face = Math.atan2(env.hunterPos.y - this.pos.y, env.hunterPos.x - this.pos.x);
          this.heading = turnToward(this.heading, face, 7 * dt);
          squared = Math.cos(this.heading - face) > .94;
        }
        this.retrieveHoldMs = squared ? this.retrieveHoldMs + dtMs : 0;
        if (this.retrieveHoldMs >= (env.deliveryHoldMs ?? RETRIEVE_DELIVERY_HOLD_MS)) {
          target.state = 'retrieved';
          target.pos.x = env.hunterPos?.x ?? this.pos.x;
          target.pos.y = env.hunterPos?.y ?? this.pos.y;
          this.state = 'quartering';
          this.retrieveTargetId = null;
          this.carryingBirdId = null;
          this.retrieveHoldMs = 0;
          this.deliveryPauseMsLeft = env.deliveryPauseMs ?? 0;
        }
      } else {
        this.gait = 'trot';
        this.retrieveHoldMs = 0;
        const approach = env.deliveryPos ? this.deliveryApproach(spot, env.hunterPos) : spot;
        this.advanceRetrieve(approach, approach === spot ? env.deliveryRange ?? RETRIEVE_RANGE : DELIVERY_CLEARANCE * .5,
          this.trackSpeed * 0.85 * movementDt, dt, env);
        target.pos.x = this.pos.x;
        target.pos.y = this.pos.y;
      }
      return;
    }

    // A bird on the ground outranks fresh scent: fetch it first. The dog
    // knows the falls it marked; any other it has to wind for itself.
    const downed = env.waitForRetrieve ? null : this.fallToFetch(birds, env);
    if (downed) {
      if (this.state === 'seeking' || downed.marked === false) this.log.push({ kind: 'dead-found', birdId: downed.id });
      if (downed.marked === false) downed.marked = true;
      downed.lost = false;
      this.state = 'retrieving';
      this.seekTarget = null;
      this.resetScentApproach();
      this.checkInMsLeft = 0;
      this.quietSearchMs = 0;
      this.retrieveTargetId = downed.id;
      this.carryingBirdId = null;
      this.retrieveHoldMs = 0;
      this.markSearchMs = 0;
      return;
    }

    if (this.state === 'seeking' && this.seekTarget) {
      // "Dead bird": get to where the handler sent it, then hunt out from
      // there in widening, nose-down circles until the time runs out.
      this.seekMsLeft -= dtMs;
      this.work(dtMs * (env.drainMult ?? 1));
      const target = this.seekTarget;
      if (!this.seekArrived && dist(this.pos, target) <= 3) this.seekArrived = true;
      if (this.seekMsLeft <= 0) {
        if (birds.some(b => b.state === 'downed' && !b.fallPending && b.marked === false)) this.log.push({ kind: 'dead-lost' });
        this.seekTarget = null;
        this.state = 'quartering';
        return;
      }
      if (!this.seekArrived) {
        this.gait = 'run';
        const toward = env.navigate ? env.navigate(this.pos, target) : target;
        this.heading = turnToward(this.heading, Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x), 5 * dt);
        this.advance(this.heading, Math.min(dist(this.pos, target), this.trackSpeed * movementDt));
        return;
      }
      this.seekElapsedMs += dtMs;
      this.seekPhase += dt * 1.6;
      const radius = 2 + Math.min(12, this.seekElapsedMs / 1000 * .8);
      const aim = { x: target.x + Math.cos(this.seekPhase) * radius, y: target.y + Math.sin(this.seekPhase) * radius };
      this.gait = 'trot';
      this.heading = turnToward(this.heading, Math.atan2(aim.y - this.pos.y, aim.x - this.pos.x), 4 * dt);
      this.advance(this.heading, this.trackSpeed * .75 * movementDt);
      return;
    }

    // A packmate is on point within sight: a finished dog stops and backs.
    // Soft young dogs may fail the roll and keep hunting — stealing the
    // point, with all the bumping that invites.
    if (!this.flusher && env.honorPoint && this.seesPoint(dtMs, env.honorPoint, env)) {
      if (!this.honorRolled) {
        this.honorRolled = true;
        this.willHonor = this.rng() >= breedBreakChance(this.profile.breed, this.skill('steadiness'));
      }
      if (this.willHonor) {
        this.log.push({ kind: 'back' });
        this.state = 'honoring';
        this.backInMsLeft = env.honorBird ? BACK_EASE_MS : 0;
        this.resetScentApproach();
        this.pointedBirdId = null;
        this.heading = Math.atan2(env.honorPoint.y - this.pos.y, env.honorPoint.x - this.pos.x);
        return;
      }
    }

    // After the give the dog stays at the delivery spot while the hunter
    // takes and admires the bird, rather than bolting through his feet.
    if (this.deliveryPauseMsLeft > 0) {
      this.deliveryPauseMsLeft = Math.max(0, this.deliveryPauseMsLeft - Math.max(0, dtMs));
      this.gait = 'still';
      return;
    }
    const fieldScent = env.rangeRadius !== undefined && (env.movementScale ?? 1) < 1;
    const smelledBird = this.nearestHiddenBird(birds, env);
    // Legacy approaches retain their forgiving scent margin. In the field,
    // losing the live cone starts a bounded check of its last sampled place.
    const rememberedBird = this.scentTargetId === null
      ? null
      : birds.find((candidate) => candidate.id === this.scentTargetId && candidate.state === 'hidden') ?? null;
    const rememberedInRange = rememberedBird !== null &&
      dist(this.pos, rememberedBird.pos) <=
        (fieldScent ? this.liveScentDistance(rememberedBird, env)
          : this.scentDistance(rememberedBird.pos.x - this.pos.x, rememberedBird.pos.y - this.pos.y, env) * SCENT_MEMORY_MULT);
    const bird = rememberedInRange ? rememberedBird : smelledBird;
    if (fieldScent && !bird && rememberedBird && this.scentSample && this.state === 'tracking'
      && this.checkLostFieldScent(dtMs, movementDt, env, wasWaitingForHandler)) return;
    if (bird) {
      this.quietSearchMs = 0;
      this.checkInMsLeft = 0;
      if (env.momentum && this.state === 'tracking' && this.scentStage !== 'none' && this.scentTargetId !== null
        && this.scentTargetId !== bird.id && this.scentSample && dist(this.scentSample, bird.pos) <= SCENT_NEIGHBOUR) {
        // A gust brings another bird of the same covey: still the same find,
        // so the dog works on up the scent instead of stopping dead again.
        this.scentTargetId = bird.id;
      }
      if (this.state !== 'tracking' || this.scentTargetId !== bird.id || this.scentStage === 'none') {
        if (fieldScent && this.slamsInto(bird, env, wasWaitingForHandler)) this.beginSlam(bird);
        else this.beginScentApproach(bird, 'checking');
      }
      this.state = 'tracking';
      this.work(dtMs * (env.drainMult ?? 1));
      const style = scentApproachStyle(this.profile.breed, this.skill('scent'));
      const toward = env.navigate ? env.navigate(this.pos, bird.pos) : bird.pos;
      // A rock face stands between: it goes round with a purpose, not casting.
      const round = toward !== bird.pos;
      const direct = Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
      const birdDistance = dist(this.pos, bird.pos);
      if (fieldScent) {
        // Only a source still inside the live wind cone updates this sample.
        // Memory retains a place to check, never a moving bird's unseen position.
        if (!this.scentSample) this.scentSample = { ...bird.pos };
        else { this.scentSample.x = bird.pos.x; this.scentSample.y = bird.pos.y; }
        this.scentLostMs = 0;
        if ((this.scentStage === 'stalking' || this.scentStage === 'locking') &&
          (birdDistance > POINT_SETTLE_RANGE + 8 ||
            (!this.flusher && this.scentCloseOrigin && dist(this.scentCloseOrigin, bird.pos) > 3))) {
          this.startScentStage('locating', style.locateMs);
        }
      }
      // Handler range must also constrain a long scent road-in.
      // Retain the scent and its current beat rather than abandon game or
      // declare a point early. Hysteresis avoids repeated stop/start steps.
      const trackingLimit = this.scentHandlerLimit(env, wasWaitingForHandler);
      if (env.hunterPos && birdDistance > POINT_SETTLE_RANGE &&
        dist(this.pos, env.hunterPos) > trackingLimit) {
        this.waitingForHandler = true;
        this.heading = turnToward(this.heading, direct, 4 * dt);
        this.gait = 'still';
        return;
      }

      if (this.scentStage === 'checking') {
        // First contact: freeze a beat and face the scent cone. The original
        // scentCheck flag remains for audio and existing 2D art.
        this.heading = turnToward(this.heading, direct, 6 * dt);
        this.tickTimedScentStage(dtMs);
        this.scentCheck = true;
        this.gait = 'still';
        if (this.scentStageMs > 0) return;
        this.startScentStage('locating', style.locateMs);
        return;
      }

      if (this.scentStage === 'locating') {
        if (fieldScent) {
          // A long wind-borne road-in is active locating, not a half-second
          // animation followed by tens of metres of straight slow stalking.
          const reach = this.liveScentDistance(bird, env);
          const confidence = clamp((reach - birdDistance) / Math.max(1, reach - POINT_SETTLE_RANGE), 0, 1);
          this.scentLocatedMs += dtMs;
          this.scentProgress = confidence;
          // A steady field dog can hold off the final pressure while its
          // handler closes. This finite window is not a point and does not
          // refill when a runner briefly reopens the same scent approach.
          const handlerReady = !env.hunterPos || dist(this.pos, env.hunterPos) <= this.effectiveRangeRadius(env);
          if (birdDistance <= POINT_SETTLE_RANGE + 5 && !handlerReady && this.scentHandlerHoldMs < 8000) {
            this.scentHandlerHoldMs += dtMs;
            this.waitingForHandler = true;
            this.gait = 'still';
            this.heading = turnToward(this.heading, direct, 4 * dt);
            return;
          }
          const maturity = clamp((this.skill('scent') - 1) / 9, 0, 1);
          // No two casts are alike: a wide one takes longer than a short one.
          const cast = env.momentum ? 1 + .38 * castVariation(this.scentCastPhase, bird.id) : 1;
          this.scentCastPhase += dt * Math.PI * 2 / (2.6 + this.profile.breed.motion.searchLooseness * .8 - maturity * .4) / cast;
          const close = clamp((birdDistance - POINT_SETTLE_RANGE - 5) / 25, 0, 1);
          // Working the cone: the dog casts back and forth across the wind
          // to find the edges of the scent and moves up it, rather than
          // running a straight line at a bird it cannot see. Casts are wide
          // while the scent is faint and narrow as it firms up; a mature
          // dog wastes fewer steps.
          const faint = 1 - confidence;
          const arc = (FIELD_CONE_ARC + style.locateArc * .5) * (.55 + faint * .75) * (.3 + close * .7) * (1.1 - maturity * .2);
          const cross = env.windAngle === undefined ? 0 : Math.sin(env.windAngle - direct);
          const offset = Math.sin(this.scentCastPhase) * arc * cast * this.scentArcSign + cross * arc * .25;
          this.heading = turnToward(this.heading, round ? direct : direct + offset, (round ? 4.5 : 3.2) * dt);
          // Birdy: the dog stays up on its feet through the first, faint part
          // of the cone and comes down to a careful trot as the scent firms.
          // With momentum it settles from one to the other once: a gust that
          // brushes the line does not flip it back and forth.
          if (env.momentum) {
            this.scentFirm += (confidence - this.scentFirm) * (1 - Math.exp(-dt / .5));
            this.scentCareful = this.scentFirm > (this.scentCareful ? .3 : .5);
          } else this.scentCareful = confidence >= .45;
          this.gait = this.scentCareful ? 'trot' : 'run';
          const pace = round ? 1 : (.5 + close * (.1 + maturity * .04)) * (this.scentCareful ? 1.6 : 1);
          this.advanceTowardPoint(this.heading, birdDistance, this.workingSpeed(env, this.trackSpeed) * pace * movementDt);
          if (dist(this.pos, bird.pos) <= POINT_SETTLE_RANGE + 5 && this.scentLocatedMs >= style.locateMs &&
            (handlerReady || this.scentHandlerHoldMs >= 8000)) {
            this.scentCloseOrigin = { ...bird.pos };
            this.startScentStage('stalking', 0);
          }
          return;
        }
        // Tightening lateral casts identify the exact source instead of a
        // straight-line charge. The arc collapses as confidence builds.
        this.tickTimedScentStage(dtMs);
        const tighten = 1 - this.scentProgress;
        const wave = Math.sin(this.scentProgress * Math.PI * 2 * style.locateCycles);
        const offset = wave * style.locateArc * tighten * this.scentArcSign;
        this.heading = turnToward(this.heading, direct + offset, 4.8 * dt);
        this.gait = 'trot';
        this.advanceTowardPoint(this.heading, birdDistance, this.workingSpeed(env, this.trackSpeed) * style.locatePace * movementDt);
        if (this.scentStageMs <= 0 || dist(this.pos, bird.pos) <= POINT_SETTLE_RANGE + 5) {
          this.startScentStage('stalking', 0);
        }
        return;
      }

      if (this.scentStage === 'stalking') {
        // Low, increasingly careful road-in. Progress is distance-based so
        // movementScale can slow 3D presentation without desynchronizing it.
        const d = dist(this.pos, bird.pos);
        this.scentProgress = clamp(1 - (d - POINT_SETTLE_RANGE) / (fieldScent ? 5 : Math.max(1, SCENT_RADIUS - POINT_SETTLE_RANGE)), 0, 1);
        if (this.flusher) {
          // No point from this one. With the gun up it goes straight in; with
          // the hunter too far back it works in close, then sits on the scent till
          // he comes.
          const inReach = !env.hunterPos || dist(bird.pos, env.hunterPos) <= FLUSHER_GUN_REACH;
          if (!inReach && this.flusherWaitMs < FLUSHER_WAIT_MS) {
            this.flusherWaitMs += dtMs;
            this.heading = turnToward(this.heading, direct, 4 * dt);
            if (d > FLUSHER_SIT_OFF) {
              this.gait = 'track';
              this.advance(this.heading, Math.min(d - FLUSHER_SIT_OFF, this.workingSpeed(env, this.trackSpeed) * style.stalkPace * movementDt), d - FLUSHER_SIT_OFF);
              return;
            }
            this.waitingForHandler = true;
            this.gait = 'still';
            return;
          }
          this.beginFlush(bird.id);
          return;
        }
        this.heading = turnToward(this.heading, direct, (2.8 + this.scentProgress * 2.2) * dt);
        this.gait = 'track';
        this.advanceTowardPoint(this.heading, d, this.workingSpeed(env, this.trackSpeed) * style.stalkPace * movementDt);
        if (dist(this.pos, bird.pos) <= POINT_SETTLE_RANGE + 1e-6) {
          this.startScentStage('locking', style.lockMs);
          this.gait = 'still';
        }
        return;
      }

      if (this.scentStage === 'locking') {
        // Settle the body and lift the pointing forefoot before declaring the
        // point. Bird nerve does not begin draining until this finishes.
        // Out of a slam the dog first skids on along its line of travel,
        // whipping round to the scent as it slides to a stop.
        if (this.slamMs > 0) this.skid(dtMs, bird);
        this.heading = turnToward(this.heading, direct, (this.slamMs > 0 ? 11 : 7) * dt);
        this.tickTimedScentStage(dtMs);
        this.gait = 'still';
        if (this.scentStageMs <= 0) {
          this.resetScentApproach();
          this.heading = direct;
          this.state = 'pointing';
          this.log.push({ kind: this.followingPointId === bird.id ? 'relocated' : 'point', birdId: bird.id });
          this.followingPointId = null;
          this.steadied = false;
          this.creepLogged = false;
          this.clearDirection();
          this.pointedBirdId = bird.id;
          this.pointOrigin = { id: bird.id, x: bird.pos.x, y: bird.pos.y };
          this.gait = 'still';
        }
        return;
      }
    }
    this.resetScentApproach();
    if (this.followingPointId !== null) {
      // The bird it pointed has slipped away without being produced.
      if (birds.some(candidate => candidate.id === this.followingPointId && candidate.state === 'hidden')) {
        this.log.push({ kind: 'unproductive', birdId: this.followingPointId });
      }
      this.followingPointId = null;
    }

    // Quartering: hunt objectives, not open ground. With cover in reach the
    // dog casts to a patch and works it until it feels checked; only a
    // covert with nothing left to check gets the plain serpentine sweep.
    this.state = 'quartering';
    this.work(dtMs * (env.drainMult ?? 1));
    this.tickCoverMemory(dtMs);
    if (this.castTarget) {
      this.castMsLeft -= dtMs;
      this.quietSearchMs = 0;
      this.checkInMsLeft = 0;
      if (this.castMsLeft <= 0) this.castTarget = null;
    }
    if (this.castTarget && !this.castArrived) {
      if (dist(this.pos, this.castTarget) <= CAST_ARRIVE) {
        this.castArrived = true;
        this.localCoverBeat = null; this.coverIdx = null;
      } else {
        // "This way": a straight, driving cast to the ground the handler
        // pointed at. Scent still interrupts it above.
        this.gait = 'run';
        const aim = this.bearing(env, this.castTarget);
        this.heading = turnToward(this.heading, aim, COVER_TURN_RATE * 1.5 * dt);
        this.steerOffEdges(dt);
        this.advanceSearch(0, this.workingSpeed(env, this.speed) * CAST_SPEED_MULT * movementDt, dt,
          !!(this.localPheasantSearch(env) || this.localPrairieSearch(env) || this.localUplandSearch(env)));
        return;
      }
    }
    // Once there, the cast ground is the dog's working centre until it expires.
    if (this.castTarget) env = { ...env, workAnchor: this.castTarget };
    const continuousSearch = !!(this.localPheasantSearch(env) || this.localPrairieSearch(env) || this.localUplandSearch(env));
    if (!this.castTarget && this.regroup(env, movementDt, dt)) return;
    // Quiet field search: the dog counts time without game or handler
    // direction. A cast the handler gave suppresses the check-in.
    if (!this.castTarget) this.quietSearchMs += dtMs;
    if (this.checkInMsLeft > 0) {
      this.advanceCheckIn(dtMs, movementDt, env, continuousSearch);
      return;
    }
    if (!this.castTarget && this.isFieldScent(env) && env.hunterPos
      && this.localCoverBeat === null && this.coverIdx === null
      && this.quietSearchMs >= this.searchCheckInAfterMs
      && dist(this.pos, env.hunterPos) > this.effectiveRangeRadius(env) * .55) {
      this.beginCheckIn();
      if (this.checkInMsLeft > 0) {
        this.advanceCheckIn(dtMs, movementDt, env, continuousSearch);
        return;
      }
    }
    const patch = this.chooseCover(env);
    const localBeat = this.localCoverBeat !== null;
    const workDt = localBeat ? dt : movementDt;
    const grace = localBeat ? 1.5 : COVER_GRACE;
    this.emptySearchMs = patch ? 0 : this.emptySearchMs + dtMs;
    if (this.localPheasantSearch(env) && env.hunterPos && this.stationarySearchMs >= 30_000
      && ((!patch && this.emptySearchMs >= 12_000) || this.stationarySearchMs >= 75_000)) {
      this.checkedSearchPosition = { ...env.hunterPos };
      this.localCoverBeat = null; this.coverIdx = null;
      this.state = 'recalled';
      this.gait = 'run';
      return;
    }

    // Working keeps a grace margin: the serpentine naturally swings a body
    // length past the edge, and flapping back to "casting" there would
    // stall the work clock and jitter the dog.
    const working =
      patch &&
      rectContains(
        { x: patch.x - grace, y: patch.y - grace, w: patch.w + grace * 2, h: patch.h + grace * 2 },
        this.pos,
      );

    if (patch && !working) {
      if (localBeat) {
        // A dog that has stopped closing on a small local beat is being held
        // off it (range, a property edge). Left alone it circles the beat for
        // as long as the handler stands watching, so pass it over.
        const gap = distToRect(patch, this.pos);
        if (gap < this.localCastGap - 1) {
          this.localCastGap = gap; this.localCastStallMs = 0;
        } else if ((this.localCastStallMs += dtMs) >= LOCAL_CAST_STALL_MS) {
          this.finishLocalBeat();
          return;
        }
      }
      // Casting: purposeful trot to the aim point (center, or downwind edge
      // when the dog knows wind), only a hint of weave.
      this.gait = 'trot';
      this.weavePhase += workDt * WEAVE_RATE;
      const upland = this.localUplandSearch(env);
      const aimPt = upland ? this.uplandCastAim(patch, env)
        : castAimPoint(patch, env.windAngle, this.localPheasantSearch(env) ? 0 : windCraftTier(this.skill('scent')));
      // Route-aware casting is what turns the authored lines into dog work.
      // Pheasant, desert, bench, and ridge dogs should arrive at the cover
      // from the physical edge they are meant to hunt; the softer pull on
      // woods and open country preserves natural casts when a patch sits
      // beside, rather than directly on, a route.
      const routePull = localBeat && !upland ? 0 : routeCastPull(this.doctrineFor(env).style, env.huntAreaId);
      if (routePull > 0 && env.trails && env.trails.length > 0) {
        const routePoint = nearestTrailPoint(
          { x: rectCx(patch), y: rectCy(patch) },
          env.trails,
        );
        if (routePoint) {
          // The pull may bend the cast, never carry its end outside the box
          // the dog must enter to start working (a local beat's is tight).
          aimPt.x = clamp(aimPt.x * (1 - routePull) + routePoint.x * routePull,
            patch.x - grace, patch.x + patch.w + grace);
          aimPt.y = clamp(aimPt.y * (1 - routePull) + routePoint.y * routePull,
            patch.y - grace, patch.y + patch.h + grace);
        }
      }
      const aim = Math.atan2(aimPt.y - this.pos.y, aimPt.x - this.pos.x);
      this.heading = turnToward(this.heading, aim, COVER_TURN_RATE * workDt);
      // Range correction answers real time so a presentation pace scale
      // cannot also make the dog take seconds to turn back into view.
      this.steerToAnchor(dt, env.workAnchor ?? env.hunterPos, this.effectiveRangeRadius(env));
      this.advanceSearch(
        Math.sin(this.weavePhase) * 0.15,
        this.workingSpeed(env, this.speed) * CAST_SPEED_MULT * movementDt,
        dt, continuousSearch,
      );
      return;
    }

    if (patch && working) {
      // Working the cover: finished dogs ring the perimeter first (edge
      // phase), then comb the interior; pups skip straight to the comb.
      // Birds interrupt this at any moment (above).
      this.gait = 'run';
      this.localCastGap = Infinity; this.localCastStallMs = 0;
      this.coverWorkMsLeft -= dtMs;
      if (this.coverWorkMsLeft <= 0) {
        if (this.localCoverBeat) this.finishLocalBeat();
        else this.checkedCovers.set(this.coverIdx!, COVER_REVISIT_MS);
        this.coverIdx = null;
        this.coverEdgeMsLeft = 0;
        return;
      }
      if (this.coverEdgeMsLeft > 0) {
        this.coverEdgeMsLeft -= dtMs;
        // Snap to the rim first, then lap: birds sit edges, so stay on them.
        const onRim = distToRectEdge(patch, this.pos) <= (localBeat ? 2 : COVER_EDGE_MARGIN + 2);
        if (!onRim) {
          this.coverEdgeT = nearestPerimeterT(patch, this.pos);
        } else {
          this.coverEdgeT = (this.coverEdgeT + workDt * (localBeat ? .12 : COVER_EDGE_LAP_RATE)) % 1;
        }
        const edgePt = perimeterPoint(patch, this.coverEdgeT);
        const aim = Math.atan2(edgePt.y - this.pos.y, edgePt.x - this.pos.x);
        this.heading = turnToward(this.heading, aim, COVER_TURN_RATE * 2.4 * workDt);
        this.steerToAnchor(dt, env.workAnchor ?? env.hunterPos, this.effectiveRangeRadius(env));
        this.advanceSearch(0, this.workingSpeed(env, this.speed) * (onRim ? 1 : 1.15) * movementDt, dt, continuousSearch);
        return;
      }
      // Interior comb: tight serpentine with a soft pull toward the core
      // (pups spend almost all their budget here).
      const comb = env.momentum ? 1 + .34 * castVariation(this.weavePhase, 7) : 1;
      this.weavePhase += workDt * WEAVE_RATE * COVER_WEAVE_MULT / comb;
      const toCore = Math.atan2(rectCy(patch) - this.pos.y, rectCx(patch) - this.pos.x);
      this.heading = turnToward(this.heading, toCore, 0.9 * workDt);
      this.steerInsideRect(workDt, patch, localBeat ? Math.min(2, patch.w * .2, patch.h * .2) : COVER_EDGE_MARGIN);
      this.steerToAnchor(dt, env.workAnchor ?? env.hunterPos, this.effectiveRangeRadius(env));
      this.advanceSearch(Math.sin(this.weavePhase) * this.weave * comb, this.workingSpeed(env, this.speed) * movementDt, dt, continuousSearch);
      return;
    }

    // No cover worth checking: the classic open-ground sweep. In the field,
    // with a walking handler, it becomes a quartering pattern: long casts
    // across the handler's front, turning at the edge of range and swinging
    // back through the line ahead of the gun.
    this.gait = 'run';
    this.weavePhase += movementDt * WEAVE_RATE;
    const quarterAnchor = env.workAnchor ?? env.hunterPos;
    if (continuousSearch && quarterAnchor && this.handlerHeading !== null) {
      const range = this.effectiveRangeRadius(env);
      let fx = Math.cos(this.handlerHeading), fy = Math.sin(this.handlerHeading);
      // On a big ground the cast leans on toward the next cover ahead, so a
      // hunter who only follows the dog is led to it rather than round the
      // open ground by the truck. The sweep stays within range of the gun.
      const objective = this.nextObjective(env, quarterAnchor, range, dtMs);
      if (objective) {
        const ox = objective.x - quarterAnchor.x, oy = objective.y - quarterAnchor.y, od = Math.hypot(ox, oy) || 1;
        const lean = OBJECTIVE_LEAN + OBJECTIVE_RECOVER * Math.max(0, -(ox * fx + oy * fy) / od);
        fx += ox / od * lean; fy += oy / od * lean;
        const fl = Math.hypot(fx, fy) || 1;
        fx /= fl; fy /= fl;
      }
      const lateral = fx * (this.pos.y - quarterAnchor.y) - fy * (this.pos.x - quarterAnchor.x);
      // Leaning to an objective, the casts run further out and narrower.
      // In the open field the breed/progress search character sets the arc;
      // a close youngster turns back sooner, a wide veteran reaches further.
      const fieldSearch = this.isFieldScent(env);
      const ahead = objective ? .7 : fieldSearch ? this.searchCastAhead : .5;
      const wide = objective ? .6 : fieldSearch ? this.searchCastWidth : .8;
      const turnAt = objective ? .47 : fieldSearch ? this.searchCastTurn : .62;
      if (lateral * this.castSide > range * turnAt) this.castSide = -this.castSide;
      let tx = quarterAnchor.x + fx * range * ahead - fy * this.castSide * range * wide;
      let ty = quarterAnchor.y + fy * range * ahead + fx * this.castSide * range * wide;
      // A wind-craft dog leans the cast toward the upwind side of the gun's
      // line, where its nose carries farther, but never gives up ground
      // behind the hunter to do it.
      const windLean = fieldSearch ? this.searchWindLean : 0;
      if (windLean > 0 && env.windAngle !== undefined) {
        const uwx = -Math.cos(env.windAngle), uwy = -Math.sin(env.windAngle);
        const upFwd = Math.max(0, uwx * fx + uwy * fy);
        const upLat = uwx * -fy + uwy * fx;
        tx += (fx * upFwd - fy * upLat) * range * windLean;
        ty += (fy * upFwd + fx * upLat) * range * windLean;
      }
      this.heading = turnToward(this.heading, Math.atan2(ty - this.pos.y, tx - this.pos.x), 2.4 * dt);
      this.steerOffEdges(dt);
      this.steerToAnchor(dt, quarterAnchor, range);
      this.advanceSearch(Math.sin(this.weavePhase) * this.weave * .3, this.workingSpeed(env, this.speed) * movementDt, dt, continuousSearch);
      return;
    }
    // World travel is scaled, but an approaching property edge still needs
    // a real-time turn; scaled steering left recast dogs sliding at the clamp.
    this.steerOffEdges(continuousSearch ? dt : movementDt);
    this.steerToAnchor(dt, env.workAnchor ?? env.hunterPos, this.effectiveRangeRadius(env));
    const weave = Math.sin(this.weavePhase) * this.weave;
    this.advanceSearch(weave, this.workingSpeed(env, this.speed) * movementDt, dt, continuousSearch);
  }

  /**
   * The handler speaks. Every command carries only as far as the whistle.
   * Retrieves are never interrupted; a point can be steadied or released to
   * relocate; a breaking dog can be stopped.
   */
  command(cmd: HandlerCommand, birds: readonly Bird[], hunterPos?: Vec2, hearing = WHISTLE_RANGE): CommandResponse {
    const response = hunterPos && dist(this.pos, hunterPos) > hearing ? 'out-of-earshot' : this.obey(cmd, birds);
    this.log.push({ kind: 'command', command: cmd.kind, response });
    return response;
  }

  private obey(cmd: HandlerCommand, birds: readonly Bird[]): CommandResponse {
    const s = this.state;
    if (s === 'retrieving' || this.raptorDuty) return 'busy';
    switch (cmd.kind) {
      case 'flush': {
        // "Get 'em up": in on the bird a packmate holds, or the one it has
        // the scent of itself.
        const id = cmd.birdId ?? (s === 'tracking' ? this.scentTargetId : null);
        if (!this.flusher || id === null || s === 'flushing' || s === 'breaking' || s === 'seeking'
          || !birds.some(bird => bird.id === id && bird.state === 'hidden')) return 'busy';
        this.markingBirdIds = [];
        this.clearDirection();
        this.beginFlush(id);
        return 'sent-in';
      }
      case 'whoa':
        if (s === 'pointing' || s === 'honoring') {
          // Steady on point: no more creeping, and a better chance to stand the flush.
          this.steadied = true;
          this.backInMsLeft = 0;
          this.creepPlanned = true; this.creepStepsLeft = 0;
          this.stopCreepStep();
          return 'steadied';
        }
        if (s === 'heel' || s === 'recalled') return 'busy';
        if (s === 'whoa') return 'stopped';
        this.state = 'whoa';
        this.pointedBirdId = null;
        this.markingBirdIds = [];
        this.clearDirection();
        this.resetScentApproach();
        this.checkInMsLeft = 0;
        this.quietSearchMs = 0;
        this.gait = 'still';
        return 'stopped';
      case 'release': {
        this.checkInMsLeft = 0;
        this.quietSearchMs = 0;
        if (s === 'whoa' || s === 'marking') { this.state = 'quartering'; this.markingBirdIds = []; return 'released'; }
        if (s === 'heel') { this.castOff(); return 'released'; }
        if (s === 'pointing') {
          // Relocate: break the point and road in on the bird, wherever it went.
          const bird = birds.find(candidate => candidate.id === this.pointedBirdId);
          if (!bird || bird.state !== 'hidden') return 'busy';
          this.state = 'tracking';
          this.followingPointId = bird.id;
          this.pointedBirdId = null;
          this.steadied = false;
          this.resetCreep();
          this.beginScentApproach(bird, 'stalking');
          return 'relocating';
        }
        return 'busy';
      }
      case 'cast':
        if (!cmd.target || !['quartering', 'heel', 'whoa', 'marking', 'recalled', 'seeking'].includes(s)) return 'busy';
        if (s === 'heel') this.castOff();
        this.state = 'quartering';
        this.markingBirdIds = []; this.seekTarget = null;
        this.castTarget = { ...cmd.target };
        this.castMsLeft = CAST_COMMAND_MS;
        this.castArrived = false;
        this.localCoverBeat = null; this.coverIdx = null;
        this.checkedSearchPosition = null;
        this.checkInMsLeft = 0;
        this.quietSearchMs = 0;
        return 'cast';
      case 'dead':
        if (!cmd.target || !['quartering', 'tracking', 'heel', 'whoa', 'marking', 'recalled', 'seeking'].includes(s)) return 'busy';
        this.state = 'seeking';
        this.markingBirdIds = []; this.castTarget = null;
        this.resetScentApproach();
        this.seekTarget = { ...cmd.target };
        this.seekMsLeft = SEEK_COMMAND_MS * (this.profile.development ? .75 + .5 * (this.skill('retrieving') - 1) / 9 : 1);
        this.seekArrived = false;
        this.seekElapsedMs = 0;
        this.checkedSearchPosition = null;
        this.checkInMsLeft = 0;
        this.quietSearchMs = 0;
        return 'hunting-dead';
    }
  }

  /** Drop any handler-given direction (a cast or a dead-bird send). */
  private clearDirection(): void {
    this.castTarget = null; this.castMsLeft = 0; this.castArrived = false;
    this.seekTarget = null; this.seekMsLeft = 0;
  }

  /** How close a dog must get to wind a dead or wounded bird. */
  private deadScentRange(env: DogEnv): number {
    return SCENT_RADIUS * noseMult(this.profile.breed, this.skill('scent')) * DEAD_SCENT_MULT
      * (env.scentMult ?? 1) * (this.state === 'seeking' ? 1.4 : 1);
  }

  /** The nearest fall this dog knows about or can smell right now. */
  private fallToFetch(birds: Bird[], env: DogEnv): Bird | null {
    let best: Bird | null = null, bestDistance = Infinity;
    const scent = this.deadScentRange(env);
    for (const bird of birds) {
      if (bird.state !== 'downed' || bird.fallPending || env.reservedRetrieveIds?.includes(bird.id)) continue;
      const d = dist(this.pos, bird.pos);
      const known = bird.marked !== false && !bird.lost;
      if (!known && d > scent) continue;
      const toward = known && bird.fallPos && d > scent ? dist(this.pos, bird.fallPos) : d;
      if (toward < bestDistance) { best = bird; bestDistance = toward; }
    }
    return best;
  }

  private advanceSearch(weave: number, distance: number, dt: number, continuous: boolean): void {
    // Rim work uses no weave, while the interior comb may enter with its
    // sinusoid already near a peak. Ease that directional offset in both
    // directions; the existing cast/edge/anchor steering owns base heading.
    // Legacy screen-space search keeps its exact instantaneous weave law.
    this.localSearchWeave = continuous
      ? turnToward(this.localSearchWeave, weave, COVER_TURN_RATE * dt)
      : weave;
    this.steerFromPackmate(dt);
    const desired = this.heading + this.localSearchWeave;
    if (!continuous || dt <= 0) {
      this.travelDir = null;
      this.advance(desired, distance);
      return;
    }
    // Field search momentum. Steering still chooses where the dog wants to
    // go; the body gets there like a running animal: it brakes in proportion
    // to how hard it must turn, the turn radius widens with speed, and it
    // accelerates out of the turn instead of snapping to a new line.
    if (this.travelDir === null) {
      // Momentum carries on from whatever the dog was already doing.
      this.travelDir = this.carry > 0 ? this.moveDir : desired;
      if (this.momentum && distance > 0) this.travelPace = clamp(this.carry * dt / distance, .3, 1);
    }
    const error = Math.abs(Math.atan2(Math.sin(desired - this.travelDir), Math.cos(desired - this.travelDir)));
    const brake = clamp(1 - (error - .35) / 1.9, SEARCH_BRAKE_FLOOR, 1);
    const paceRate = brake < this.travelPace ? SEARCH_DECEL_RATE : SEARCH_ACCEL_RATE;
    this.travelPace = this.travelPace + clamp(brake - this.travelPace, -paceRate * dt, paceRate * dt);
    const travel = distance * this.travelPace;
    const speedMs = travel / dt * PROPERTY_PX_TO_M;
    const maxTurn = SEARCH_LATERAL_ACCEL / Math.max(speedMs, .8) * dt;
    this.travelDir = turnToward(this.travelDir, desired, maxTurn);
    const before = this.heading;
    this.advance(this.travelDir, travel);
    // An obstacle detour bends the actual path as well as the steering line.
    this.travelDir = this.momentum && this.carry > 0 ? this.moveDir : this.travelDir + this.heading - before;
  }

  /** Follow the handler's direction of travel from sampled positions. */
  private trackHandler(hunter: Vec2 | undefined): void {
    if (!hunter) return;
    if (!this.handlerSample) { this.handlerSample = { ...hunter }; return; }
    const dx = hunter.x - this.handlerSample.x, dy = hunter.y - this.handlerSample.y;
    if (Math.hypot(dx, dy) < HANDLER_HEADING_SAMPLE) return;
    this.handlerHeading = Math.atan2(dy, dx);
    this.handlerSample = { ...hunter };
  }

  /**
   * Public-ground preference that turns successive cover checks into
   * quartering: favour ground ahead of the handler's line of travel and
   * swing to the other side of that line after each beat. It never reads
   * hidden birds; it only orders reachable habitat.
   */
  private laneCost(center: Vec2, anchor: Vec2, size: number, behindWeight = 1.1): number {
    if (this.handlerHeading === null) return 0;
    const fx = Math.cos(this.handlerHeading), fy = Math.sin(this.handlerHeading);
    const dx = center.x - anchor.x, dy = center.y - anchor.y;
    const forward = dx * fx + dy * fy, lateral = fx * dy - fy * dx;
    let cost = 0;
    // Heavier weights (pheasant) also drop the slack, so a beat level with
    // the gun loses to one out in front of it.
    const slack = behindWeight > 2 ? 0 : size * .5;
    if (forward < -slack) cost += (-forward - slack) * behindWeight;
    if (this.beatSide !== 0 && Math.sign(lateral) === this.beatSide && Math.abs(lateral) > size * .5) cost += size * 1.2;
    return cost;
  }

  private rememberBeatSide(center: Vec2, anchor: Vec2 | undefined, size: number): void {
    if (this.handlerHeading === null || !anchor) { this.beatSide = 0; return; }
    const fx = Math.cos(this.handlerHeading), fy = Math.sin(this.handlerHeading);
    const lateral = fx * (center.y - anchor.y) - fy * (center.x - anchor.x);
    this.beatSide = Math.abs(lateral) > size * .5 ? Math.sign(lateral) : 0;
  }

  /** Measure the last tick's actual travel; a relocation is not running. */
  private sampleTravel(dtMs: number): void {
    const sample = this.travelSample;
    if (sample && dtMs > 0) {
      const dx = this.pos.x - sample.x, dy = this.pos.y - sample.y, moved = Math.hypot(dx, dy);
      const speed = moved / (dtMs / 1000);
      this.recentSpeed = speed > SLAM_MAX_SPEED ? 0 : speed;
      if (moved > 1e-6) this.recentHeading = Math.atan2(dy, dx);
      sample.x = this.pos.x; sample.y = this.pos.y;
    } else this.travelSample = { x: this.pos.x, y: this.pos.y };
  }

  /** A running dog hitting strong scent close to its bird stops dead,
   * unless it is so far out that it must first wait for its handler. */
  private slamsInto(bird: Bird, env: DogEnv, wasWaiting: boolean): boolean {
    return !this.flusher && this.state === 'quartering' && this.recentSpeed >= SLAM_MIN_SPEED
      && dist(this.pos, bird.pos) <= POINT_SETTLE_RANGE + SLAM_REACH
      && !(env.hunterPos && dist(this.pos, env.hunterPos) > this.scentHandlerLimit(env, wasWaiting));
  }

  private beginSlam(bird: Bird): void {
    const style = scentApproachStyle(this.profile.breed, this.skill('scent'));
    this.beginScentApproach(bird, 'locking');
    // The lock is the skid plus the usual settle before the point is made.
    this.startScentStage('locking', SLAM_SKID_MS + style.lockMs);
    this.slamMs = this.slamTotalMs = SLAM_SKID_MS;
    this.slamSpeed = this.recentSpeed;
    this.slamHeading = this.recentHeading;
  }

  /** Slide on, decelerating evenly to a stop, never onto the bird. */
  private skid(dtMs: number, bird: Bird): void {
    const before = this.slamMs;
    this.slamMs = Math.max(0, this.slamMs - dtMs);
    const mean = (before + this.slamMs) / 2 / this.slamTotalMs;
    let step = this.slamSpeed * mean * dtMs / 1000;
    const ahead = { x: this.pos.x + Math.cos(this.slamHeading) * step, y: this.pos.y + Math.sin(this.slamHeading) * step };
    const floor = Math.min(dist(this.pos, bird.pos), POINT_SETTLE_RANGE - 1.5);
    if (dist(ahead, bird.pos) < floor) step = 0;
    if (!this.momentum) { if (step > 0) this.advance(this.slamHeading, step); return; }
    this.travelled = true;
    if (step > 0) this.place(this.slamHeading, Math.min(step, this.maxTravel));
    if (step <= 0 || this.slamMs <= 0) this.carry = 0;
  }

  private beginScentApproach(bird: Bird, stage: Exclude<DogScentStage, 'none'>): void {
    const style = scentApproachStyle(this.profile.breed, this.skill('scent'));
    this.scentTargetId = bird.id;
    this.scentSample = null;
    this.scentCloseOrigin = stage === 'stalking' ? { ...bird.pos } : null;
    this.scentCastPhase = 0;
    this.scentFirm = 0; this.scentCareful = false;
    this.scentLostMs = 0;
    this.scentHandlerHoldMs = 0;
    // Alternate the opening cast without consuming the gameplay RNG stream
    // used by creep, break and honor rolls.
    this.scentArcSign *= -1;
    const duration = stage === 'checking'
      ? style.checkMs
      : stage === 'locating'
        ? style.locateMs
        : stage === 'locking'
          ? style.lockMs
          : 0;
    this.startScentStage(stage, duration);
  }

  private startScentStage(stage: Exclude<DogScentStage, 'none'>, durationMs: number): void {
    this.slamMs = this.slamTotalMs = 0;
    this.scentStage = stage;
    this.scentStageMs = durationMs;
    this.scentStageTotalMs = durationMs;
    this.scentProgress = 0;
    if (stage === 'locating') this.scentLocatedMs = 0;
  }

  /** A finite check of the last sampled cone, not tracking through lost scent. */
  private checkLostFieldScent(dtMs: number, movementDt: number, env: DogEnv, wasWaiting: boolean): boolean {
    const sample = this.scentSample!;
    this.scentLostMs += dtMs;
    // Going round a rock face it has to leave the scent to get to it.
    const toward = env.navigate ? env.navigate(this.pos, sample) : sample, round = toward !== sample;
    const duration = round ? ROUND_ROCK_MS : 1400 + this.profile.breed.motion.searchLooseness * 500;
    if (this.scentLostMs >= duration) return false;
    this.scentStage = 'locating';
    this.scentProgress = 0;
    this.scentCloseOrigin = null;
    this.scentLocatedMs = 0;
    this.scentCastPhase += dtMs / 1000 * Math.PI;
    this.work(dtMs * (env.drainMult ?? 1));
    const direct = Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
    const offset = round ? 0 : Math.sin(this.scentCastPhase) * .8 * this.scentArcSign;
    this.heading = turnToward(this.heading, direct + offset, 3.6 * dtMs / 1000);
    if (env.hunterPos && dist(this.pos, env.hunterPos) > this.scentHandlerLimit(env, wasWaiting)) {
      this.waitingForHandler = true;
      this.gait = 'still';
      return true;
    }
    this.gait = 'trot';
    this.advanceTowardPoint(this.heading, dist(this.pos, sample), this.workingSpeed(env, this.trackSpeed) * (round ? 1 : .6) * movementDt);
    return true;
  }

  private scentHandlerLimit(env: DogEnv, wasWaiting: boolean): number {
    const style = this.doctrineFor(env).style;
    return env.trackingRange !== undefined
      ? env.trackingRange * (wasWaiting ? .7 : 1)
      : (style === 'woods' || style === 'bottoms') && env.rangeRadius !== undefined
        ? this.effectiveRangeRadius(env) * (wasWaiting ? 1.2 : 1.6)
        : env.rangeRadius !== undefined && (env.movementScale ?? 1) < 1
          ? this.effectiveRangeRadius(env) * (wasWaiting ? 1.3 : 1.6)
          : Infinity;
  }

  private tickTimedScentStage(dtMs: number): void {
    this.scentStageMs = Math.max(0, this.scentStageMs - dtMs);
    this.scentProgress = this.scentStageTotalMs <= 0
      ? 1
      : clamp(1 - this.scentStageMs / this.scentStageTotalMs, 0, 1);
  }

  private resetScentApproach(): void {
    this.slamMs = this.slamTotalMs = 0;
    this.scentStage = 'none';
    this.scentProgress = 0;
    this.scentStageMs = 0;
    this.scentStageTotalMs = 0;
    this.scentTargetId = null;
    this.scentSample = this.scentCloseOrigin = null;
    this.scentCastPhase = this.scentLocatedMs = this.scentLostMs = this.scentHandlerHoldMs = 0;
    this.scentCheck = false;
  }

  /**
   * Come round the handler, never through him, to the spot in front of him:
   * if the straight line passes close by his legs, make for his side first,
   * on whichever side the dog already is.
   */
  private deliveryApproach(spot: Vec2, hunter: Vec2): Vec2 {
    const sx = spot.x - this.pos.x, sy = spot.y - this.pos.y, length2 = sx * sx + sy * sy;
    if (length2 < 1e-6) return spot;
    const t = clamp(((hunter.x - this.pos.x) * sx + (hunter.y - this.pos.y) * sy) / length2, 0, 1);
    const cx = this.pos.x + sx * t - hunter.x, cy = this.pos.y + sy * t - hunter.y;
    if (t <= 0 || t >= 1 || cx * cx + cy * cy >= DELIVERY_CLEARANCE * DELIVERY_CLEARANCE) return spot;
    const fx = spot.x - hunter.x, fy = spot.y - hunter.y, length = Math.hypot(fx, fy) || 1;
    const px = -fy / length, py = fx / length;
    const side = Math.sign((this.pos.x - hunter.x) * px + (this.pos.y - hunter.y) * py) || 1;
    // Beside him and a little ahead: from there the line to the spot is clear.
    this.deliveryWaypoint.x = hunter.x + (px * side * 1.3 + fx / length * .9) * DELIVERY_CLEARANCE;
    this.deliveryWaypoint.y = hunter.y + (py * side * 1.3 + fy / length * .9) * DELIVERY_CLEARANCE;
    // Already beside him (tight ground by a rim can leave the line to the
    // spot brushing his legs from there): go straight to the spot.
    if (dist(this.pos, this.deliveryWaypoint) < DELIVERY_CLEARANCE * .6) return spot;
    return this.deliveryWaypoint;
  }

  /** Advance without crossing the distance where the dog must settle. */
  private advanceRetrieve(target: Vec2, range: number, requested: number, dt: number, env: DogEnv): void {
    // Round the rock to a fall or the handler on the far side of a rim.
    const toward = env.navigate ? env.navigate(this.pos, target) : target;
    const desired = Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
    this.heading = turnToward(this.heading, desired, (env.retrieveTurnRate ?? Infinity) * dt);
    const alignment = Math.cos(desired - this.heading);
    // Turn before travelling after pickup; don't skate backwards through a U-turn.
    // With momentum it walks a tight turn instead, as a dog does with a bird.
    if (!this.momentum && alignment < .5) { this.gait = 'still'; return; }
    const available = Math.max(0, dist(this.pos, target) - range * .8);
    this.advance(this.heading, Math.min(available, requested) * Math.max(this.momentum ? .2 : 0, alignment), available);
  }

  private advanceTowardPoint(heading: number, distance: number, requested: number): void {
    const available = Math.max(0, distance - POINT_SETTLE_RANGE);
    this.advance(heading, Math.min(requested, available), available);
  }

  /** Checked patches become interesting again as their cooldown runs out. */
  private tickCoverMemory(dtMs: number): void {
    for (const [idx, ms] of this.checkedCovers) {
      if (ms - dtMs <= 0) this.checkedCovers.delete(idx);
      else this.checkedCovers.set(idx, ms - dtMs);
    }
  }

  /**
   * The current cover objective, picking a new one when free: the nearest
   * unchecked patch that stays inside the dog's range of the hunter. The
   * pick sets the working clock — patch size × level thoroughness, so a
   * pup calls a big CRP field checked long before it is.
   */
  private chooseCover(env: DogEnv): Rect | null {
    if (this.localPheasantSearch(env) || this.localPrairieSearch(env) || this.localUplandSearch(env)) return this.chooseLocalCoverBeat(env);
    const patches = env.patches ?? [];
    const anchor = env.workAnchor ?? env.hunterPos;
    const doctrine = this.doctrineFor(env);
    const styleRange = this.effectiveRangeRadius(env);
    // Drop the objective if the hunter has moved on past range of it.
    if (
      this.coverIdx !== null &&
      anchor &&
      dist({ x: rectCx(patches[this.coverIdx]), y: rectCy(patches[this.coverIdx]) }, anchor) >
        styleRange * 1.2
    ) {
      this.coverIdx = null;
    }
    if (this.coverIdx !== null) return patches[this.coverIdx] ?? null;

    let best: number | null = null;
    let bestDist = Infinity;
    const routeWeight = doctrine.style === 'pheasant' ? .62
      : doctrine.style === 'chukar' || doctrine.style === 'bench-covey' ? .74
        : doctrine.style === 'woods' || doctrine.style === 'bottoms' || doctrine.style === 'canyon' ? .82
          : doctrine.style === 'desert-wash' ? .68 : .38;
    const habitatWeight = doctrine.style === 'woods' || doctrine.style === 'bottoms' || doctrine.style === 'canyon'
      ? 46
      : doctrine.style === 'chukar' || doctrine.style === 'bench-covey' || doctrine.style === 'alpine-edge'
        ? 38
        : doctrine.style === 'pheasant' || doctrine.style === 'desert-wash' || doctrine.style === 'oak-savanna'
          ? 30 : 22;
    for (let i = 0; i < patches.length; i++) {
      if (this.checkedCovers.has(i)) continue;
      const c = { x: rectCx(patches[i]), y: rectCy(patches[i]) };
      if (anchor && dist(c, anchor) > styleRange) continue;
      const routeDistance = env.trails && env.trails.length > 0
        ? distanceToTrail(c, env.trails)
        : 0;
      const habitat = env.coverAffinity?.(c) ?? .5;
      const d = dist(this.pos, c) + routeDistance * routeWeight + (1 - habitat) * habitatWeight
        + (anchor && env.rangeRadius !== undefined ? this.laneCost(c, anchor, Math.max(patches[i].w, patches[i].h, 12)) : 0)
        + this.packmateCost(c, 12);
      if (d < bestDist) {
        best = i;
        bestDist = d;
      }
    }
    if (best === null) return null;
    this.coverIdx = best;
    const p = patches[best];
    if (env.rangeRadius !== undefined) this.rememberBeatSide({ x: rectCx(p), y: rectCy(p) }, anchor, Math.max(p.w, p.h, 12));
    const total =
      clamp(p.w * p.h * COVER_WORK_MS_PER_PX2, COVER_WORK_MIN_MS, COVER_WORK_MAX_MS) *
      coverThoroughness(this.skill('scent')) *
      doctrine.coverWorkMult *
      (0.85 + this.rng() * 0.3);
    this.coverWorkMsLeft = total;
    // Pheasants are a rim-and-run problem: spend a deliberate opening lap on
    // the outside before combing the core. Chukar get a shorter contour lap;
    // quail retain the established level-based recipe.
    this.coverEdgeMsLeft = total * Math.min(0.78, coverEdgeFraction(this.skill('scent')) + doctrine.dogEdgeBias);
    this.coverEdgeT = nearestPerimeterT(p, this.pos);
    // Face the cast aim immediately so approach heading matches the objective
    // (center for pups/calm; downwind flank when wind-craft applies).
    const aim = castAimPoint(p, env.windAngle, windCraftTier(this.skill('scent')));
    if ((env.huntStyle === 'chukar' || env.huntStyle === 'alpine-edge') && env.slopeAngle !== undefined) {
      const center = { x: rectCx(p), y: rectCy(p) };
      const uphillReach = Math.min(p.w, p.h) * 0.34;
      const uphill = {
        x: center.x + Math.cos(env.slopeAngle) * uphillReach,
        y: center.y + Math.sin(env.slopeAngle) * uphillReach,
      };
      aim.x = aim.x * 0.52 + uphill.x * 0.48;
      aim.y = aim.y * 0.52 + uphill.y * 0.48;
    }
    this.heading = Math.atan2(aim.y - this.pos.y, aim.x - this.pos.x);
    return p;
  }

  private localPheasantSearch(env: DogEnv): boolean {
    return env.rangeRadius !== undefined && this.doctrineFor(env).style === 'pheasant';
  }

  private localPrairieSearch(env: DogEnv): boolean {
    return env.rangeRadius !== undefined && env.huntAreaId === 'sharptail-prairie';
  }

  private localUplandSearch(env: DogEnv): 'quail' | 'chukar' | null {
    if (env.rangeRadius === undefined) return null;
    return env.huntAreaId === 'quail-fields' ? 'quail' : env.huntAreaId === 'chukar-ridge' ? 'chukar' : null;
  }

  /** Retain the ridge dog's high-side approach inside its reachable sector.
   * Quail keep their existing downwind entry into a smaller plum-edge beat. */
  private uplandCastAim(patch: Rect, env: DogEnv): Vec2 {
    const aim = castAimPoint(patch, env.windAngle, windCraftTier(this.skill('scent')));
    if (this.localUplandSearch(env) === 'chukar' && env.slopeAngle !== undefined) {
      const reach = Math.min(patch.w, patch.h) * .34;
      aim.x = aim.x * .52 + (rectCx(patch) + Math.cos(env.slopeAngle) * reach) * .48;
      aim.y = aim.y * .52 + (rectCy(patch) + Math.sin(env.slopeAngle) * reach) * .48;
    }
    return aim;
  }

  /**
   * The next unchecked cover past the dog's range: what an objective-hunting
   * dog makes for once everything in range is checked. It is reachable
   * habitat only, never a hidden bird, and is held until it is checked or
   * comes into range. It lies ahead of the gun or level with him, or else
   * further out from where the hunt began: a hunter who only follows the
   * dog turns wherever the dog last went, so his line alone would let the
   * pair drift back to the fence by the truck. Of those, the nearest wins,
   * and one that leads out from the truck is favoured over one behind the
   * gun. Grounds without an objective reach have none.
   */
  private nextObjective(env: DogEnv, anchor: Vec2, range: number, dtMs: number): Vec2 | null {
    const reach = this.doctrineFor(env).dogObjectiveReach ?? 0;
    if (reach <= range) return null;
    if (env.hunterPos) this.huntOrigin ??= { ...env.hunterPos };
    const origin = this.huntOrigin, outFrom = origin ? dist(anchor, origin) : 0;
    const forward = (p: Vec2) => this.handlerHeading === null || !env.hunterPos ? 0
      : (p.x - env.hunterPos.x) * Math.cos(this.handlerHeading) + (p.y - env.hunterPos.y) * Math.sin(this.handlerHeading);
    const outward = (p: Vec2) => origin ? dist(p, origin) - outFrom : 0;
    const ahead = (p: Vec2) => forward(p) >= -range * .1 || outward(p) >= range * .5;
    const held = this.objective;
    if (held && !this.checkedLocalBeats.has(held.key) && ahead(held)) {
      const d = dist(held, anchor);
      if (d <= reach && d >= range * .5) return held;
    }
    this.objective = null;
    if ((this.objectiveSearchMs -= dtMs) > 0) return null;
    this.objectiveSearchMs = 1000;
    const { w: beatWidth, h: beatHeight } = this.localBeatSize(env);
    const habitatWeight = this.localUplandSearch(env) === 'chukar' ? 38 : 22;
    const routeWeight = this.localUplandSearch(env) === 'chukar' ? .74 : .38;
    let best: { key: string; x: number; y: number } | null = null, bestScore = Infinity;
    for (const patch of env.patches ?? []) {
      const left = Math.max(patch.x, anchor.x - reach), right = Math.min(patch.x + patch.w, anchor.x + reach);
      const top = Math.max(patch.y, anchor.y - reach), bottom = Math.min(patch.y + patch.h, anchor.y + reach);
      if (left >= right || top >= bottom) continue;
      for (let gx = Math.floor(left / beatWidth); gx <= Math.floor(right / beatWidth); gx++) {
        for (let gy = Math.floor(top / beatHeight); gy <= Math.floor(bottom / beatHeight); gy++) {
          const key = `${gx}:${gy}`;
          if (this.checkedLocalBeats.has(key) || this.packmate?.hasChecked(key) || this.packmate?.beat?.key === key) continue;
          const x = Math.max(patch.x, gx * beatWidth), y = Math.max(patch.y, gy * beatHeight);
          const w = Math.min(patch.x + patch.w, (gx + 1) * beatWidth) - x, h = Math.min(patch.y + patch.h, (gy + 1) * beatHeight) - y;
          if (w < 1 || h < 1) continue;
          const center = { x: x + w / 2, y: y + h / 2 }, d = dist(center, anchor);
          // In range is the ordinary beat choice's; past the reach is too far.
          if (d < range - .5 || d > reach) continue;
          if (!ahead(center)) continue;
          const score = d + (env.trails?.length ? distanceToTrail(center, env.trails) * routeWeight : 0)
            + (1 - (env.coverAffinity?.(center) ?? .5)) * habitatWeight
            + Math.max(0, -forward(center)) * OBJECTIVE_BEHIND + Math.max(0, -outward(center)) * OBJECTIVE_INWARD;
          if (score < bestScore) { bestScore = score; best = { key, ...center }; }
        }
      }
    }
    this.objective = best;
    return best;
  }

  /** The size of one local beat on this ground, yards. */
  private localBeatSize(env: DogEnv): { w: number; h: number } {
    const upland = this.localUplandSearch(env);
    const beatSize = this.localPrairieSearch(env) ? PRAIRIE_COVER_BEAT : upland === 'quail' ? QUAIL_COVER_BEAT : LOCAL_COVER_BEAT;
    if (upland !== 'chukar') return { w: beatSize, h: beatSize };
    const uphillX = Math.abs(Math.cos(env.slopeAngle ?? -Math.PI / 2)) > Math.abs(Math.sin(env.slopeAngle ?? -Math.PI / 2));
    return uphillX ? { w: CHUKAR_UPHILL_BEAT, h: CHUKAR_CONTOUR_BEAT } : { w: CHUKAR_CONTOUR_BEAT, h: CHUKAR_UPHILL_BEAT };
  }

  /** The current local beat is done with: worked through, or passed over. */
  private finishLocalBeat(): void {
    this.checkedLocalBeats.add(this.localCoverBeat!.key);
    if (this.checkedLocalBeats.size > 256) this.checkedLocalBeats.delete(this.checkedLocalBeats.values().next().value!);
    this.localCoverBeat = null; this.coverIdx = null;
  }

  /** Search reachable pieces of the habitat union, never concealed birds.
   * Whole-patch centers can lie hundreds of yards beyond a nearby edge. */
  private chooseLocalCoverBeat(env: DogEnv): Rect | null {
    const anchor = env.workAnchor ?? env.hunterPos;
    if (!anchor) return null;
    const range = this.effectiveRangeRadius(env);
    // Long stands and benches can extend beyond the working radius. Keep
    // checked ground local as the handler advances: small Quail pockets,
    // broad prairie casts, or shallow strips across a Chukar contour.
    const prairie = this.localPrairieSearch(env);
    const upland = this.localUplandSearch(env);
    const beatSize = prairie ? PRAIRIE_COVER_BEAT : upland === 'quail' ? QUAIL_COVER_BEAT : LOCAL_COVER_BEAT;
    const uphillX = upland === 'chukar' && Math.abs(Math.cos(env.slopeAngle ?? -Math.PI / 2)) > Math.abs(Math.sin(env.slopeAngle ?? -Math.PI / 2));
    const beatWidth = upland === 'chukar' ? uphillX ? CHUKAR_UPHILL_BEAT : CHUKAR_CONTOUR_BEAT : beatSize;
    const beatHeight = upland === 'chukar' ? uphillX ? CHUKAR_CONTOUR_BEAT : CHUKAR_UPHILL_BEAT : beatSize;
    const pheasant = this.localPheasantSearch(env);
    if (this.localCoverBeat) {
      const r = this.localCoverBeat.rect;
      // A pheasant dog works the cover ahead of the gun: a beat the walking
      // handler has left behind is dropped rather than finished.
      // Every field dog drops a beat once the gun has walked past it; the
      // pheasant dog, working tight edges, lets go sooner.
      const leftBehind = this.handlerHeading !== null && env.hunterPos
        && (rectCx(r) - env.hunterPos.x) * Math.cos(this.handlerHeading) + (rectCy(r) - env.hunterPos.y) * Math.sin(this.handlerHeading)
          < -(pheasant ? LOCAL_COVER_BEAT * .5 : Math.max(beatWidth, beatHeight) * .6);
      if (!leftBehind && dist({ x: rectCx(r), y: rectCy(r) }, anchor) <= range * 1.15) return r;
      this.localCoverBeat = null; this.coverIdx = null;
    }
    let best: { key: string; rect: Rect; index: number } | null = null;
    let bestScore = Infinity;
    const routeWeight = upland === 'chukar' ? .74 : prairie || upland === 'quail' ? .38 : .62;
    const habitatWeight = upland === 'chukar' ? 38 : prairie || upland === 'quail' ? 22 : 30;
    for (const [index, patch] of (env.patches ?? []).entries()) {
      const left = Math.max(patch.x, anchor.x - range), right = Math.min(patch.x + patch.w, anchor.x + range);
      const top = Math.max(patch.y, anchor.y - range), bottom = Math.min(patch.y + patch.h, anchor.y + range);
      if (left >= right || top >= bottom) continue;
      for (let gx = Math.floor(left / beatWidth); gx <= Math.floor(right / beatWidth); gx++) {
        for (let gy = Math.floor(top / beatHeight); gy <= Math.floor(bottom / beatHeight); gy++) {
          const key = `${gx}:${gy}`;
          if (this.checkedLocalBeats.has(key) || this.packmate?.hasChecked(key) || this.packmate?.beat?.key === key) continue;
          const x = Math.max(patch.x, gx * beatWidth), y = Math.max(patch.y, gy * beatHeight);
          const w = Math.min(patch.x + patch.w, (gx + 1) * beatWidth) - x;
          const h = Math.min(patch.y + patch.h, (gy + 1) * beatHeight) - y;
          if (w < 1 || h < 1) continue;
          const center = { x: x + w / 2, y: y + h / 2 };
          if (dist(center, anchor) > range - .5) continue;
          // A wide-ranging dog still hunts the ground in front of the gun:
          // cover level with or behind the handler is not a new objective.
          if (this.handlerHeading !== null && env.hunterPos && !pheasant &&
            (center.x - env.hunterPos.x) * Math.cos(this.handlerHeading) + (center.y - env.hunterPos.y) * Math.sin(this.handlerHeading)
              < -Math.max(beatWidth, beatHeight) * .25) continue;
          const score = dist(this.pos, center) + (env.trails?.length ? distanceToTrail(center, env.trails) * routeWeight : 0)
            + (1 - (env.coverAffinity?.(center) ?? .5)) * habitatWeight
            + this.laneCost(center, anchor, Math.max(beatWidth, beatHeight), pheasant ? 3.2 : 1.1)
            + this.packmateCost(center, Math.max(beatWidth, beatHeight));
          if (score < bestScore) { bestScore = score; best = { key, rect: { x, y, w, h }, index }; }
        }
      }
    }
    if (!best) { this.coverIdx = null; return null; }
    this.localCoverBeat = best; this.coverIdx = best.index;
    this.localCastGap = Infinity; this.localCastStallMs = 0;
    this.rememberBeatSide({ x: rectCx(best.rect), y: rectCy(best.rect) }, anchor, Math.max(beatWidth, beatHeight));
    this.coverWorkMsLeft = upland
      ? clamp(best.rect.w * best.rect.h * COVER_WORK_MS_PER_PX2, COVER_WORK_MIN_MS, COVER_WORK_MAX_MS)
        * coverThoroughness(this.skill('scent')) * this.doctrineFor(env).coverWorkMult
      : prairie
        ? clamp(Math.max(best.rect.w, best.rect.h) * 350, 3500, 10000) * coverThoroughness(this.skill('scent')) * this.doctrineFor(env).coverWorkMult
        : clamp(Math.max(best.rect.w, best.rect.h) * 550, 3200, 8000) * coverThoroughness(this.skill('scent'));
    this.coverEdgeMsLeft = this.coverWorkMsLeft * Math.min(.78, coverEdgeFraction(this.skill('scent')) + this.doctrineFor(env).dogEdgeBias);
    this.coverEdgeT = nearestPerimeterT(best.rect, this.pos);
    // Selecting a new beat changes the objective, not the dog's velocity.
    // The active cast/edge steering above turns into it over real time;
    // resetting heading here reversed a running dog in one fixed tick.
    return best.rect;
  }

  /**
   * Resolve the property doctrine at the movement seam. The adapter may
   * supply a presentation-space range, but the property still owns how far
   * a dog is expected to cast before checking back with the hunter.
   */
  private doctrineFor(env: DogEnv) {
    return env.huntAreaId
      ? huntingDoctrine(env.huntAreaId)
      : huntDoctrineForStyle(env.huntStyle);
  }

  /** Which way to set off for a place: round the rock when it stands between. */
  private bearing(env: DogEnv, to: Vec2): number {
    const toward = env.navigate ? env.navigate(this.pos, to) : to;
    return Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
  }

  /**
   * A dog hunting along the far side of a rim is pulled toward its handler
   * and held off by the rock, and would keep him company from there for
   * minutes. Past its range with rock between, it breaks off and comes round.
   */
  private regroup(env: DogEnv, movementDt: number, dt: number): boolean {
    const { hunterPos } = env;
    if (!env.navigate || !hunterPos) return false;
    const away = dist(this.pos, hunterPos), range = this.effectiveRangeRadius(env);
    if (away <= range * (this.cutOff ? .7 : 1.1)) { this.cutOff = false; return false; }
    const toward = env.navigate(this.pos, hunterPos);
    if (toward === hunterPos) { this.cutOff = false; return false; }
    if (!this.cutOff) { this.cutOff = true; this.localCoverBeat = null; this.coverIdx = null; }
    this.gait = 'run';
    this.heading = turnToward(this.heading, Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x), 4 * dt);
    this.advance(this.heading, this.workingSpeed(env, this.speed) * CAST_SPEED_MULT * movementDt);
    return true;
  }

  private effectiveRangeRadius(env: DogEnv): number {
    const proficiency = env.rangeRadius !== undefined && this.profile.development
      ? rangeMult(this.profile.breed, this.skill('handling')) / rangeMult(this.profile.breed, 10) : 1;
    if (this.flusher && env.rangeRadius !== undefined) return FLUSHER_RANGE;
    const habit = env.rangeRadius !== undefined ? this.reach : 1;
    return (env.rangeRadius ?? this.rangeRadius) * habit * proficiency * this.doctrineFor(env).dogRangeMult;
  }

  /** While working cover, bounce off the patch edges instead of the field's. */
  private steerInsideRect(dt: number, r: Rect, margin = COVER_EDGE_MARGIN): void {
    let tx = 0;
    let ty = 0;
    if (this.pos.x < r.x + margin) tx = 1;
    else if (this.pos.x > r.x + r.w - margin) tx = -1;
    if (this.pos.y < r.y + margin) ty = 1;
    else if (this.pos.y > r.y + r.h - margin) ty = -1;
    if (tx === 0 && ty === 0) return;
    const toward = Math.atan2(ty || Math.sin(this.heading) * 0.2, tx || Math.cos(this.heading) * 0.2);
    this.heading = turnToward(this.heading, toward, EDGE_TURN_RATE * 1.4 * dt);
  }

  /** Past its Range from the hunter, the dog swings back — harder the farther it is. */
  private steerToAnchor(dt: number, anchor?: Vec2, rangeRadius = this.rangeRadius): void {
    if (!anchor) return;
    const d = dist(this.pos, anchor);
    if (d <= rangeRadius) return;
    const toward = Math.atan2(anchor.y - this.pos.y, anchor.x - this.pos.x);
    const urgency = Math.min(2.5, 1 + (d - rangeRadius) / 50);
    this.heading = turnToward(this.heading, toward, ANCHOR_TURN_RATE * urgency * dt);
  }

  /**
   * A covey rose: steady dogs stand through it and mark the fall; soft dogs
   * break chase (and won't have marked anything). Returns true if it broke.
   */
  onFlush(rng: RNG, toward: Vec2, watchBirdIds?: readonly number[]): boolean {
    this.checkInMsLeft = 0;
    this.quietSearchMs = 0;
    if (watchBirdIds && this.state === 'breaking') return true;
    if (watchBirdIds && ['retrieving', 'recalled', 'heel', 'seeking'].includes(this.state) && !this.searchAreaChecked) return false;
    if (this.searchAreaChecked && (this.state === 'recalled' || this.state === 'heel')) this.state = 'quartering';
    this.checkedSearchPosition = null;
    // A dog the handler steadied — whoa'd on point, backing, or stopped — is
    // far more likely to stand through the rise than one left to itself.
    const steady = this.steadied || this.state === 'whoa' ? STEADIED_BREAK_MULT : 1;
    this.steadied = false;
    if (rng() >= breedBreakChance(this.profile.breed, this.skill('steadiness')) * steady) {
      // A neighboring rise does not resolve this dog's separate point.
      // Keep the nose line and target until its own bird moves or flushes.
      // An unsteady dog can still break through the same steadiness roll.
      if (watchBirdIds?.length && this.state === 'pointing' && this.pointedBirdId !== null
        && !watchBirdIds.includes(this.pointedBirdId)) return false;
      if (watchBirdIds?.length && this.state !== 'retrieving' && this.state !== 'recalled' && this.state !== 'heel') {
        this.state = 'marking'; this.gait = 'still';
        this.markingBirdIds = [...new Set([...this.markingBirdIds, ...watchBirdIds])];
        this.pointedBirdId = null;
        this.resetScentApproach(); this.resetCreep();
        this.heading = Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
        this.needsSearch = false;
      }
      return false;
    }
    this.markingBirdIds = [];
    this.log.push({ kind: 'break' });
    this.clearDirection();
    this.state = 'breaking';
    this.breakMsLeft = BREAKING_MS;
    this.heading = Math.atan2(toward.y - this.pos.y, toward.x - this.pos.x);
    this.needsSearch = true;
    return true;
  }

  /** Release a heeled dog to hunt again. */
  castOff(): void {
    if (this.state === 'heel') {
      this.state = 'quartering'; this.checkedSearchPosition = null;
      this.emptySearchMs = this.stationarySearchMs = 0;
      this.quietSearchMs = 0;
      this.checkInMsLeft = 0;
    }
  }

  /** Start a brief quiet-terrain swing back toward the handler. */
  private beginCheckIn(): void {
    this.checkInMsLeft = this.searchStyle.checkInMaxMs;
  }

  /** Swing in toward the gun's front, then recast on the other side. Never a
   * point pose or a stopped-bell cue: the dog stays in quartering, running. */
  private advanceCheckIn(dtMs: number, movementDt: number, env: DogEnv, continuousSearch: boolean): void {
    const hunter = env.hunterPos;
    if (!hunter) { this.endCheckIn(); return; }
    this.checkInMsLeft -= dtMs;
    const dt = dtMs / 1000;
    const range = this.effectiveRangeRadius(env);
    const near = range * this.searchStyle.checkInNear;
    if (this.checkInMsLeft <= 0 || dist(this.pos, hunter) <= near) {
      this.endCheckIn();
      return;
    }
    // Cut back toward the gun's front on the side the dog is already on,
    // keeping most of its forward ground so the check-in reads clearly without
    // abandoning the cast. A stationary handler simply draws it in briefly.
    let tx = hunter.x, ty = hunter.y;
    if (this.handlerHeading !== null) {
      const fx = Math.cos(this.handlerHeading), fy = Math.sin(this.handlerHeading);
      const dx = this.pos.x - hunter.x, dy = this.pos.y - hunter.y;
      const forward = Math.max(0, dx * fx + dy * fy);
      const side = Math.sign(fx * dy - fy * dx) || this.castSide;
      const ahead = Math.max(range * .45, forward * .75);
      tx = hunter.x + fx * ahead - fy * side * range * .08;
      ty = hunter.y + fy * ahead + fx * side * range * .08;
    }
    this.heading = turnToward(this.heading, Math.atan2(ty - this.pos.y, tx - this.pos.x), 2.8 * dt);
    this.steerOffEdges(dt);
    this.gait = 'run';
    this.advanceSearch(0, this.workingSpeed(env, this.speed) * .95 * movementDt, dt, continuousSearch);
    if (dist(this.pos, hunter) <= near) this.endCheckIn();
  }

  private endCheckIn(): void {
    this.checkInMsLeft = 0;
    this.quietSearchMs = 0;
    this.castSide = -this.castSide;
  }

  /** Whether the dog has caught sight of its packmate on point. The old 2D
   * field has no lie of the land: there, near enough is seen. */
  private seesPoint(dtMs: number, point: Vec2, env: DogEnv): boolean {
    const d = dist(this.pos, point);
    if (!env.honorBird) return d <= HONOR_SIGHT;
    const off = Math.atan2(point.y - this.pos.y, point.x - this.pos.x) - this.heading;
    const inView = env.honorInView !== false && d <= FIELD_HONOR_SIGHT
      && (d <= HONOR_NOTICE_NEAR || Math.cos(off) > -.35);
    this.honorNoticeMs = inView ? this.honorNoticeMs + dtMs : 0;
    return this.honorNoticeMs >= HONOR_NOTICE_MS;
  }

  /** Having seen the point, the dog pulls up and walks in behind its packmate,
   * then stands. It stops short rather than get nearer the birds than the dog
   * that found them, and whoa stops it where it is. */
  private easeIntoBack(dtMs: number, point: Vec2, bird: Vec2 | undefined): void {
    if (!bird || !this.momentum || this.backInMsLeft <= 0) return;
    this.backInMsLeft -= dtMs;
    const step = BACK_PACE * dtMs / 1000;
    const next = { x: this.pos.x + Math.cos(this.heading) * step, y: this.pos.y + Math.sin(this.heading) * step };
    if (dist(next, point) < BACK_NEAR || dist(next, bird) < dist(point, bird) + BACK_BIRD_MARGIN) { this.backInMsLeft = 0; return; }
    this.gait = 'track';
    this.advance(this.heading, step);
  }

  private beginFlush(birdId: number): void {
    this.resetScentApproach();
    this.state = 'flushing';
    this.gait = 'run';
    this.flushTargetId = birdId;
    this.flushMsLeft = FLUSH_DRIVE_MS;
    this.flusherWaitMs = 0;
  }

  /** Straight in, hard, round the dog that has them pointed. Returns false
   * once there is nothing left to put up. */
  private driveIn(dtMs: number, birds: readonly Bird[], env: DogEnv): boolean {
    const bird = birds.find(b => b.id === this.flushTargetId);
    this.flushMsLeft -= dtMs;
    if (!bird || bird.state !== 'hidden' || this.flushMsLeft <= 0) {
      this.flushTargetId = null; this.state = 'quartering';
      return false;
    }
    const dt = dtMs / 1000, d = dist(this.pos, bird.pos);
    this.work(dtMs * (env.drainMult ?? 1));
    if (d <= FLUSH_CONTACT) { this.bumpedBirdId = bird.id; this.putUp = true; this.gait = 'run'; return true; }
    let aim: Vec2 = env.navigate ? env.navigate(this.pos, bird.pos) : bird.pos;
    const mate = env.honorPoint;
    if (mate) {
      const ux = (aim.x - this.pos.x) / (d || 1), uy = (aim.y - this.pos.y) / (d || 1);
      const along = (mate.x - this.pos.x) * ux + (mate.y - this.pos.y) * uy;
      const side = (mate.x - this.pos.x) * uy - (mate.y - this.pos.y) * ux;
      if (along > -.5 && along < d && Math.abs(side) < POINT_BERTH) {
        const away = side >= 0 ? 1 : -1;
        aim = { x: mate.x - uy * away * POINT_BERTH, y: mate.y + ux * away * POINT_BERTH };
      }
    }
    this.gait = 'run';
    this.heading = turnToward(this.heading, Math.atan2(aim.y - this.pos.y, aim.x - this.pos.x), 7 * dt);
    this.advance(this.heading, Math.min(this.trackSpeed * dt * (env.movementScale ?? 1), Math.max(d - FLUSH_CONTACT * .6, .05)));
    return true;
  }

  /** Come in to the hunter's side, off the line to the point, and sit there. */
  private waitAtSide(dt: number, movementDt: number, point: Vec2, env: DogEnv): void {
    const facePoint = Math.atan2(point.y - this.pos.y, point.x - this.pos.x), hunter = env.hunterPos;
    this.gait = 'still';
    this.staminaMs = Math.min(this.maxStaminaMs, this.staminaMs + dt * 1000);
    if (hunter) {
      const far = dist(hunter, point) || 1, ux = (point.x - hunter.x) / far, uy = (point.y - hunter.y) / far;
      const ahead = clamp(far - FLUSHER_BEHIND_POINT, 0, FLUSHER_FORWARD);
      // Property y runs south, so the hunter's left is (uy, -ux).
      const beside = (left: number) => ({ x: hunter.x + ux * ahead + uy * left * FLUSHER_SIDE, y: hunter.y + uy * ahead - ux * left * FLUSHER_SIDE });
      const left = beside(1), right = beside(-1), spot = dist(this.pos, right) + FLUSHER_LEFT_BIAS < dist(this.pos, left) ? right : left;
      const off = dist(this.pos, spot);
      if (off > (this.sideMoving ? .35 : FLUSHER_SIDE_SLACK)) {
        this.sideMoving = true;
        this.gait = off > 5 ? 'run' : 'trot';
        this.heading = turnToward(this.heading, Math.atan2(spot.y - this.pos.y, spot.x - this.pos.x), 8 * dt);
        this.advance(this.heading, Math.min(off, RECALL_SPEED * movementDt), off);
        return;
      }
    }
    this.sideMoving = false;
    this.heading = turnToward(this.heading, facePoint, 5 * dt);
  }

  /** Hunting shoulder to shoulder finds nothing twice: the two drift apart. */
  private steerFromPackmate(dt: number): void {
    const mate = this.packmate;
    if (!mate || mate.state !== 'quartering' || this.state !== 'quartering') return;
    const d = dist(this.pos, mate.pos);
    if (d >= PACKMATE_ROOM || d < 1e-3) return;
    this.heading = turnToward(this.heading, Math.atan2(this.pos.y - mate.pos.y, this.pos.x - mate.pos.x), 1.8 * (1 - d / PACKMATE_ROOM) * dt);
  }

  /** What a piece of cover costs for lying where the packmate is hunting. */
  private packmateCost(center: Vec2, size: number): number {
    const mate = this.packmate;
    if (!mate) return 0;
    const reach = size * 1.6;
    return Math.max(0, reach - dist(center, mate.beat ?? mate.pos)) * 1.2;
  }

  /** A young dog on point may creep forward — and bump the bird. */
  private creep(dtMs: number, pointed: Bird): void {
    if (!this.creepPlanned) {
      this.creepPlanned = true;
      if (this.rng() < breedCreepChance(this.profile.breed, this.skill('steadiness'))) {
        this.creepStepsLeft = 1 + Math.floor(this.rng() * 3);
        this.creepTimerMs = CREEP_INTERVAL_MS;
      }
      return;
    }
    if (this.creepStepsLeft > 0 && !this.creepLogged && this.creepTimerMs - dtMs <= 0) {
      this.creepLogged = true;
      this.log.push({ kind: 'creep', birdId: pointed.id });
    }
    if (this.creepStepRemaining > 0) {
      // Mid-step: the pup breaks its point and walks at the bird, then
      // freezes again. Slow enough that the handler can whoa it.
      this.heading = Math.atan2(pointed.pos.y - this.pos.y, pointed.pos.x - this.pos.x);
      const step = Math.min(this.creepStepRemaining, CREEP_STEP_PX * dtMs / CREEP_STEP_MS);
      this.advance(this.heading, step);
      this.creepStepRemaining -= step;
      this.creeping = this.creepStepRemaining > 1e-9;
      if (!this.creeping) this.creepStepRemaining = 0;
      this.gait = this.creeping ? 'track' : 'still';
      if (dist(this.pos, pointed.pos) <= BUMP_DISTANCE) {
        this.bumpedBirdId = pointed.id;
        this.log.push({ kind: 'bump', birdId: pointed.id });
        this.creepStepsLeft = 0;
        this.stopCreepStep();
      }
      return;
    }
    if (this.creepStepsLeft === 0) return;
    this.creepTimerMs -= dtMs;
    if (this.creepTimerMs > 0) return;
    this.creepTimerMs = CREEP_INTERVAL_MS;
    this.creepStepsLeft--;
    this.creepStepRemaining = CREEP_STEP_PX;
    this.creeping = true;
  }

  private stopCreepStep(): void {
    this.creepStepRemaining = 0;
    this.creeping = false;
  }

  private resetCreep(): void {
    this.creepPlanned = false;
    this.creepStepsLeft = 0;
    this.creepTimerMs = 0;
    this.stopCreepStep();
  }

  /** Active work drains the stamina pool. */
  private work(dtMs: number): void {
    this.staminaMs = Math.max(0, this.staminaMs - dtMs);
  }

  private nearestHiddenBird(birds: Bird[], env: DogEnv): Bird | null {
    let best: Bird | null = null;
    let bestRange = Infinity;
    for (const b of birds) {
      if (b.state !== 'hidden') continue;
      if (env.hunterPos && !this.flusher && dist(b.pos, env.hunterPos) <= (this.isFieldScent(env) ? FIELD_AVOID_HUNTER_RADIUS : AVOID_HUNTER_RADIUS)) continue;
      const d = dist(this.pos, b.pos);
      const range = this.liveScentDistance(b, env);
      if (d <= range && d < bestRange) {
        best = b;
        bestRange = d;
      }
    }
    return best;
  }

  private nearestBird(birds: Bird[], state: Bird['state']): Bird | null {
    return this.nearestBirdWithin(birds, state, Infinity);
  }

  private nearestBirdWithin(birds: Bird[], state: Bird['state'], radius: number, excluded?: readonly number[]): Bird | null {
    let best: Bird | null = null;
    let bestDist = radius;
    for (const b of birds) {
      if (b.state !== state || (state === 'downed' && b.fallPending) || excluded?.includes(b.id)) continue;
      const d = dist(this.pos, b.pos);
      if (d < bestDist) {
        best = b;
        bestDist = d;
      }
    }
    return best;
  }

  private steerOffEdges(dt: number): void {
    const { x, y } = this.pos;
    let dx = 0;
    let dy = 0;
    if (x < this.bounds.x + EDGE_MARGIN) dx += 1;
    if (x > this.bounds.x + this.bounds.w - EDGE_MARGIN) dx -= 1;
    if (y < this.bounds.y + EDGE_MARGIN) dy += 1;
    if (y > this.bounds.y + this.bounds.h - EDGE_MARGIN) dy -= 1;
    if (dx !== 0 || dy !== 0) {
      this.heading = turnToward(this.heading, Math.atan2(dy, dx), EDGE_TURN_RATE * dt);
    }
  }

  /** Travel this tick. `stopIn` is how far off the dog means to stop, if it does. */
  private advance(heading: number, distance: number, stopIn = Infinity): void {
    if (!this.momentum) { this.place(heading, Math.min(distance, this.maxTravel)); return; }
    this.travelled = true;
    const dt = this.tickDt, m = 1 / PROPERTY_PX_TO_M;
    const working = this.state === 'tracking' || this.state === 'pointing';
    let want = distance / dt;
    if (stopIn < Infinity) want = Math.min(want, Math.max(MOMENTUM_ARRIVE_FLOOR * m, Math.sqrt(2 * MOMENTUM_ARRIVE * m * Math.max(0, stopIn))));
    let line = heading;
    if (this.carry > .3 * m) {
      // It cannot turn on the spot at a run: it checks itself, hard for a
      // reversal, and comes round on the tightest curve that pace allows.
      const off = Math.abs(Math.atan2(Math.sin(heading - this.moveDir), Math.cos(heading - this.moveDir)));
      want *= clamp(1 - (off - .5) / 1.6, .2, 1);
      line = turnToward(this.moveDir, heading, this.maxSwing(this.carry) * dt);
    }
    const pace = clamp(want, this.carry - (working ? MOMENTUM_WORK_BRAKE : MOMENTUM_BRAKE) * m * dt,
      this.carry + (working ? MOMENTUM_WORK_ACCEL : MOMENTUM_ACCEL) * m * dt);
    this.place(line, Math.min(pace * dt, stopIn, this.maxTravel));
  }

  /** Put the dog this far along this line, round anything solid. */
  private place(heading: number, distance: number): void {
    const from = this.momentum ? { ...this.pos } : null;
    const travel = this.shift(heading, distance);
    if (!from) return;
    this.carry = dist(from, this.pos) / this.tickDt;
    this.moveDir = travel;
  }

  private shift(heading: number, distance: number): number {
    if (this.obstacles.length) {
      // The travel direction may include a temporary quartering weave.
      // Feed back only an obstacle's detour, not that weave: accumulating
      // it into the base heading each frame makes an unobstructed dog circle.
      const travel = this.obstacleMotion.move(this.pos, heading, distance, this.obstacles);
      this.heading += travel - heading;
      this.pos.x = clamp(this.pos.x, this.bounds.x + 4, this.bounds.x + this.bounds.w - 4);
      this.pos.y = clamp(this.pos.y, this.bounds.y + 4, this.bounds.y + this.bounds.h - 4);
      return travel;
    }
    this.pos = {
      x: clamp(this.pos.x + Math.cos(heading) * distance, this.bounds.x + 4, this.bounds.x + this.bounds.w - 4),
      y: clamp(this.pos.y + Math.sin(heading) * distance, this.bounds.y + 4, this.bounds.y + this.bounds.h - 4),
    };
    return heading;
  }
}
