import { TrainingSession, parseTraining, settleTraining, type TrainingAward } from '../../game/training';
import { developmentForLevel } from '../../game/dogDevelopment';
import type { Month, SeasonDate } from '../../game/season';
import { bagCount, bagRuleFor, limitedOut, limitFilled, limitsApply } from '../../game/bagLimits';
import * as THREE from 'three';
import type { SlopeApproach } from '../../game/fieldcraft';
import { isFalconryPractice, FALCONRY_PRACTICE } from '../../game/falconryPractice';
import { GoshawkFlight } from '../../game/falconry';
import { ShallowWater } from '../../game/shallowWater';
import { HANDOFF_PRESENT } from '../handoff';
import { quailGroundPropObstacles } from './quailGroundProps';
import { groundKitTrunks } from '../groundKit/groundKit';
import { LandformNav } from '../../game/landformNav';
import { getDropPoint, type AreaConfig, type DropPoint } from '../../game/areas';
import { playWhistle } from '../../audio';
import { circleBack } from '../../game/birds';
import { BREEDS, getBreed, type BreedMotion } from '../../game/breeds';
import { awaitsFirstPoint, inLastSeason, isRecordId, loadCareer, newRecordId, readCareerState, saveCareerResult, type Career, type KennelDog } from '../../game/career';
import { attachHuntPhoto, type CareerJournalEntry } from '../../game/huntJournal';
import { resolveCareerSaveFailure, sameJournalHunt, sameJournalHuntWork, showCareerSaveFailure } from '../careerRecovery';
import { HOME_HUNT_WEEKS, SEASON_WEEKS, TRIP_HUNT_WEEKS } from '../../game/season';
import { regionOfArea } from '../../game/regions';
import { Dog, type CommandResponse, type DogGait, type DogState, type HandlerCommand, type HandlerCommandKind } from '../../game/dog';
import {
  DOG_CALLOUT_MS,
  MILESTONE_CALLOUT_MS,
  UNMARKED_FALL_NOTICE,
  UNMARKED_FALL_PROMPT,
  deadBirdCommandAvailable,
  dogCommandFeedback,
  dogNoteFeedback,
  type DogFeedbackEvent,
  type DogFeedbackMeta,
} from '../dogFeedback';
import { conditionMults, type Condition } from '../../game/conditions';
import { createThreeHuntSetup } from '../../game/gameplayMode';
import type { HuntChallenge } from '../../game/huntChallenge';
import { REVIEW_HUNT_SEED, huntStreamSeed, parseHuntSeed } from '../../game/huntSeed';
import { EncounterPace } from '../../game/encounterPace';
import { settleCareerHunt, type CareerHuntResult } from '../../game/huntResults';
import {
  HuntSimulation,
  HUNT_SHOT_RANGE,
  isSpatialEncounterArea,
  type HuntDogMotion,
  type RiseResolution,
  type HuntSimulationEvent,
} from '../../game/huntSimulation';
import { dist, mulberry32 } from '../../game/math';
import { LandscapeModel, PROPERTY_PX_TO_M, type GroundSample } from '../../game/landscape';
import type { HuntState } from '../../game/state';
import type { HuntTime } from '../../game/timeOfDay';
import type { Vec2 } from '../../game/types';
import { endFieldSession, endHuntEarly } from '../../game/state';
import { windMults } from '../../game/wind';
import { huntingDoctrine } from '../../game/huntDoctrine';
import { getSpecies } from '../../game/species';
import { BraceLanes, braceRangeM, type LaneOffset } from '../../game/braceLanes';
import { DEFAULT_DOG_RANGE, DOG_RANGES, type DogRange } from '../../game/dogRange';
import { effectiveGearTier } from '../../game/huntAssists';
import { huntAssists, onHuntAssists } from '../assistsRuntime';
import type { Ctx, Subsystem } from '../engine';
import { huntPaceMultiplier } from '../dogs/huntMotion';
import type { BirdsSystem } from './birds';
import type { PlayerSystem } from './player';
import { deriveQuailParkingPose } from './quailEntrances';

/*
 * HUNT3D subsystem: the bridge that makes this world THE GAME's world.
 *
 * It owns exactly three things:
 *  1. The authoritative sim instance — createHunt on the selected property
 *     with a reproducible per-visit seed, consumed through the same call
 *     surfaces the 2D FieldScene used (createHunt, dog.update, updateBirds).
 *  2. The sim-px <-> world-meters mapping. 1 sim px = 1 yard = 0.9144 m,
 *     the selected drop pinned to the local render anchor, sim +x -> world
 *     +x, sim +y (screen down) -> world +z. The LandscapeModel keeps those
 *     local coordinates registered to one stable named property.
 *  3. Advancing the sim at the fixed 30 Hz step: player camera position
 *     maps to sim hunterPos, then updateBirds + dog.update run exactly as
 *     FieldScene ran them. The sim dog's position/state/gait are the source
 *     of truth the dog subsystem renders next phase.
 *
 * It renders NOTHING (zero draw calls, zero scene objects). Other
 * subsystems reach it via ctx.get('hunt3d'); grass reads coverPatches()
 * so the field's visible cover is where the birds actually hide.
 *
 * Capture determinism: with ?capture=1 the sim does NOT free-run on the
 * engine loop — the harness advances it explicitly via step() (exposed as
 * __api3d.stepSim), so a captured dog pose is a pure function of the seed.
 */

/** Independent stream for the dog's own dice (creep/honor/work rolls). */
const DOG_SEED = 0xd0663d;

/** Standalone review fallback; launched hunts use the shared selected dog. */
const DEFAULT_DOG_BREED = 'english-setter';

/** Live onboarding: begin close enough to read the dog, clear of the gun. */
const LIVE_DOG_AHEAD_M = 5;
const LIVE_DOG_LEFT_M = 2;
const LIVE_DOG_RELEASE_MOVE_PX = 1;
/** A retrieving dog presents the bird within a bounded hand-reach distance
 * (m) in front of the hunter, so the offered mouth/palm read close and the
 * sleeve need not stretch across the field. Near a rock or the parcel edge
 * it falls back through progressively closer and angled spots inside bounds. */
export const DELIVERY_AHEAD_M = HANDOFF_PRESENT.aheadM;
const DELIVERY_BOUNDS_INSET_PX = 5;
const DELIVERY_FALLBACKS: readonly (readonly [aheadM: number, sideM: number])[] = [
  [DELIVERY_AHEAD_M, 0], [1.0, 0],
  [1.25, 1.0], [1.25, -1.0],
  [1.1, .65], [1.1, -.65], [-1.2, 0],
];
/** Choose the presentation spot for a returning dog without putting it in
 * rock, outside its keep-in, or underfoot. Pure so framing can be tested. */
export function planDeliverySpot(
  hunter: Readonly<Vec2>,
  forwardX: number,
  forwardZ: number,
  world: Readonly<{ x: number; y: number; w: number; h: number }>,
  blocked: (x: number, y: number) => boolean,
  out: Vec2 = { x: 0, y: 0 },
): Vec2 {
  const length = Math.hypot(forwardX, forwardZ) || 1;
  const fx = forwardX / length, fz = forwardZ / length;
  const minX = world.x + DELIVERY_BOUNDS_INSET_PX, maxX = world.x + world.w - DELIVERY_BOUNDS_INSET_PX;
  const minY = world.y + DELIVERY_BOUNDS_INSET_PX, maxY = world.y + world.h - DELIVERY_BOUNDS_INSET_PX;
  for (const [ahead, side] of DELIVERY_FALLBACKS) {
    const x = hunter.x + (fx * ahead - fz * side) / PROPERTY_PX_TO_M;
    const y = hunter.y + (fz * ahead + fx * side) / PROPERTY_PX_TO_M;
    if (x < minX || x > maxX || y < minY || y > maxY || blocked(x, y)) continue;
    out.x = x; out.y = y;
    return out;
  }
  out.x = hunter.x; out.y = hunter.y;
  return out;
}
/** 2D's 75 px/s reads as 69 m/s under the 3D yard mapping. */
const LIVE_DOG_MOVEMENT_SCALE = 0.05;
// The short 2D work clock must make the same transition as field travel.
// Otherwise a dog exhausts its entire reserve after only a small part of
// one property, then loses 40% of its search and retrieve pace at once.
const LIVE_DOG_EFFORT_SCALE = LIVE_DOG_MOVEMENT_SCALE;
/** Enough catch-up capacity to follow the player's 4.18 m/s dry sprint. */
const LIVE_DOG_HEEL_SCALE = 0.07;
/** A flushing dog driving in on its bird, flat out over a few yards. */
const LIVE_DOG_FLUSH_SCALE = 0.066;
/** A flusher quarters this near in front of the gun (m). */
const FLUSHER_AHEAD_M = 5;
/** The hunter is close enough to the point to send the flusher in (m). */
const SEND_IN_M = 13;
/**
 * The 2D sim speed was authored in screen pixels. Held trots and
 * low scent work need separate world-space scales. An active cover-bound
 * cast is resolved below by intent, not the legacy "trot" label. Behavior
 * timing and the authoritative state machine remain unchanged.
 */
const LIVE_DOG_TROT_SCALE = 0.025;
/** A marked fetch needs purposeful travel, including the carried return. */
const LIVE_DOG_RETRIEVE_SCALE = 0.05;
const LIVE_DOG_TRACK_SCALE = 0.014;
// The shared scent approach already applies a controlled stalk pace. Boost
// only that approach before its own pace factor; ordinary low tracking keeps
// the original scale and the gait-scale ordering remains meaningful.
const LIVE_DOG_STALK_SCALE = 0.05;

export function liveMovementScaleForGait(gait: DogGait): number {
  if (gait === 'run') return LIVE_DOG_MOVEMENT_SCALE;
  if (gait === 'track') return LIVE_DOG_TRACK_SCALE;
  // A still pose can transition into a trot on this tick; a nonzero value
  // avoids adding an artificial one-tick pause to that transition.
  return LIVE_DOG_TROT_SCALE;
}

export function liveMovementScaleForDog(
  gait: DogGait,
  state: DogState,
  motion: BreedMotion,
  pacePhase: number,
): number {
  const activelySearching = state === 'quartering' && (gait === 'run' || gait === 'trot');
  // A purposeful cast must gain on a sprinting handler. Treating the sim's
  // cast label as a gentle trot halved translation to about 3 m/s. The shared
  // CAST_SPEED_MULT now supplies its modest lead over controlled cover work;
  // renderers select canter/gallop from actual displacement, not this label.
  const base = state === 'heel' || (state === 'honoring' && gait !== 'still') ? LIVE_DOG_HEEL_SCALE
    : state === 'flushing' ? LIVE_DOG_FLUSH_SCALE
    : state === 'retrieving' ? LIVE_DOG_RETRIEVE_SCALE : activelySearching ? LIVE_DOG_MOVEMENT_SCALE
    : state === 'tracking' && gait === 'track' ? LIVE_DOG_STALK_SCALE
    : liveMovementScaleForGait(gait);
  return base * huntPaceMultiplier(motion, pacePhase, activelySearching);
}

export function liveDogBreedId(search: string): string {
  const requested = new URLSearchParams(search).get('breed');
  return requested && BREEDS.some((breed) => breed.id === requested) ? requested : DEFAULT_DOG_BREED;
}
/** "This way" sends the dog this far out along the hunter's facing. */
const CAST_DISTANCE_M = 30;
/** A cast reaches as far as the hunter looks at the ground, to this far: a marked bird down across the draw. */
const CAST_REACH_M = 200;
/** A miss sets down at least this far (yd) from the rimrock: a dog's reach. */
const ROCK_MARGIN_YD = 1.6;
/** "Dead bird" reaches this far along the look ray. */
const DEAD_BIRD_REACH_M = 70;
/** A fall lands at least this far (yd) inside the fence: past the dog's own
 * 4 yd keep-in, with room to stand over the bird. */
const FALL_FENCE_INSET = 6;
const shortBreedName = (id: string) => ({ gsp: 'GSP', 'english-setter': 'Setter', griffon: 'Griffon', 'english-cocker': 'Cocker', 'english-pointer': 'Pointer', 'american-brittany': 'Brittany' } as Record<string, string>)[id] ?? getBreed(id).name;
const LIVE_DOG_INTRO_ANGLE = -1.15;

/** Sim tick budget (ms). The sim is tiny; blowing this means a bug. */
const SIM_MS_BUDGET = 2;

/** FieldScene's walk-in trigger: hunter this close to a pointed bird
 *  flushes the covey (checkFlush's own gate — sim px). */
const FLUSH_RADIUS_PX = 22;
/** FieldScene's HUNTER_SPEED (sim px/s): triggerFlush walks in honestly. */
const HUNTER_SPEED_PX = 55;
/** Guard on the walk-in (30 Hz ticks): far past any legal point range. */
const WALK_IN_MAX_TICKS = 2400;
/** Independent stream for the flush dice the 2D flow rolled on
 *  Math.random (Dog.onFlush steadiness) — capture must not re-roll. */
const FLUSH_SEED = 0xf1a5e5;

/** An axis-aligned cover patch in world meters (center + half extents). */
export interface WorldPatch {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
}

export class Hunt3DSystem implements Subsystem {
  readonly id = 'hunt3d';

  training: TrainingSession | null = null;
  private trainingAward: TrainingAward | null = null;
  private trainingStarted: SeasonDate | null = null;
  private area!: AreaConfig;
  private hunt!: HuntState;
  private simDogs: Dog[] = [];
  private patchesW: WorldPatch[] = [];
  private coordWorld = { x: 0, z: 0 };
  /** capture mode: sim advances only through step(). */
  private frozen = false;
  /** The authored 2D spawn is ~250 m from the 3D camera start; sync once. */
  private liveSpawnSynced = false;
  private liveIntroHolding = false;
  private liveIntroHunter: Vec2 = { x: 0, y: 0 };
  /** Where each dog's hunting centres: a brace splits the ground between them. */
  private liveDogAnchors: Vec2[] = [];
  private lanes = new BraceLanes();
  private readonly laneOffset: LaneOffset = { left: 0, ahead: 0 };
  private deliverySpot: Vec2 = { x: 0, y: 0 };
  private simulation!: HuntSimulation;
  private lookDirection = new THREE.Vector3();
  /** Adapter-only pace/range mapping passed through the shared sim seam. */
  private liveDogMotions: HuntDogMotion[] = [];
  private dogWater?: ShallowWater;
  private waterPosition = { x: 0, z: 0 };
  private dogObstaclesSynced = false;
  private simMsLast = 0;
  private simMsMax = 0;
  private simMsTotal = 0;
  private simTicks = 0;
  private budgetWarned = false;
  /** Brings a far covey into the cover ahead when the hunt has gone quiet (encounterPace.ts). */
  private pace: EncounterPace | null = null;
  /** Flush dice (Dog.onFlush steadiness roll) — own deterministic stream. */
  private flushRng: () => number = mulberry32(FLUSH_SEED);
  /** The most recent covey rise: ids + the walk-in distance that earned it. */
  private lastFlush: { ids: number[]; distPx: number } | null = null;
  /** Adjacent authoritative snapshots for smooth render interpolation. */
  private dogSnapshots: Array<{
    prevX: number;
    prevY: number;
    prevHeading: number;
    prevTravelHeading: number;
    currX: number;
    currY: number;
    currHeading: number;
    currTravelHeading: number;
    ready: boolean;
  }> = [];
  /** Slow deterministic acceleration/deceleration while actively searching. */
  private pacePhases: number[] = [];
  /** A verified settlement writes once; a failed one stays retryable from the
   * latest stored career, so retrying never duplicates the day's award. */
  private careerDogIds: Array<string | null> = [];
  private careerResult: CareerHuntResult | null = null;
  private careerSaved = false;
  private careerSavePending = false;
  private careerPendingExportable = false;
  private trainingSaved = false;
  private trainingSavePending = false;
  private trainingPendingExportable = false;
  /** The readable career as it stood when this hunt/training launched. Used
   * only to offer a pending copy if storage later becomes unreadable. */
  private careerBaseSnapshot: Career | null = null;
  /** Stable local career-instance token and this hunt's settlement token,
   * assigned outside simulation rules. Legacy saves may lack an instance id. */
  private careerLaunchInstanceId: string | null = null;
  private careerSettlementId = newRecordId();
  /** Tailgate print waiting for its settled hunt to land, or for a separate
   * photo retry once the hunt itself is already saved. */
  private pendingPhoto: { huntNumber: number; settlementId?: string; expected: CareerJournalEntry; print: string } | null = null;
  private lastHuntFailureDetail = 'It’s still here in this window. Try again before closing the game.';
  private gearTier = 0;
  private dogRange: DogRange = DEFAULT_DOG_RANGE;
  private assistsAbort: AbortController | null = null;
  private pointRevisions: number[] = [];
  /** Career dogs, by slot, that have yet to point a bird for this hunter. */
  private firstPointPending: boolean[] = [];
  /** Said as the dogs leave the truck: an old dog's last season. */
  private releaseMilestone: string | null = null;
  private seedValue?: number;
  private activeChallenge: HuntChallenge = 'balanced';
  falconry: GoshawkFlight | null = null;
  /** Call names for feedback; career dogs by name, Quick dogs by breed. */
  private dogNames: string[] = [];
  /** The one dog of a brace the handler is talking to, or null for both. */
  private addressed: number | null = null;
  private ctxRef: Ctx | null = null;
  private hasSolids = false;
  /** The last cast went to a mark (birds.aimedMark), for its feedback. */
  private castToMark = false;
  private runnerChecked = new Map<number, Vec2>();
  private monthValue: Month = 'October';
  /** Unmarked-fall callout state: one neutral notice and one actionable prompt
   * per outstanding episode, never auto-sent or repeated. */
  private unmarkedFalls = new Set<number>();
  private unmarkedFallEpisode: { noticeShown: boolean; promptShown: boolean } | null = null;
  private feedbackClockMs = 0;
  private calloutBusyUntilMs = 0;
  private feedbackAbort: AbortController | null = null;

  constructor(private readonly landscape: LandscapeModel) {}

  /** Pause can change the next hunt's URL without changing this simulation. */
  getActiveChallenge(): HuntChallenge { return this.activeChallenge; }

  init(ctx: Ctx): void {
    this.pointRevisions = [];
    this.feedbackAbort?.abort();
    this.feedbackAbort = new AbortController();
    this.feedbackClockMs = 0;
    this.calloutBusyUntilMs = 0;
    this.clearUnmarkedFallFeedback();
    this.frozen = new URLSearchParams(location.search).has('capture');

    const search = new URLSearchParams(location.search);
    if (this.landscape.area.id === 'quail-fields' && parseHuntSeed(search.toString()) === undefined) search.set('seed', String(REVIEW_HUNT_SEED));
    const setup = createThreeHuntSetup(search.toString(), mulberry32(REVIEW_HUNT_SEED));
    this.activeChallenge = setup.challenge;
    this.seedValue = setup.seed;
    this.flushRng = mulberry32(setup.seed === undefined ? FLUSH_SEED : huntStreamSeed(setup.seed, FLUSH_SEED));
    // Tracking gear and dog range are the hunter's assists; a career hunter
    // can leave earned gear at home but not carry more than they have.
    const earnedTier = setup.launch?.kind === 'career' ? setup.gearTier : null;
    const assists = huntAssists();
    this.gearTier = effectiveGearTier(assists, earnedTier);
    this.dogRange = assists.dogRange;
    this.assistsAbort?.abort();
    this.assistsAbort = new AbortController();
    onHuntAssists(next => {
      this.gearTier = effectiveGearTier(next, earnedTier);
      this.dogRange = next.dogRange;
      for (const motion of this.liveDogMotions) motion.rangeRadius = this.dogRadius();
    }, this.assistsAbort.signal);
    this.ctxRef = ctx;
    if (typeof ctx.events?.addEventListener === 'function') {
      const signal = this.feedbackAbort.signal;
      const noteCallout = (event: Event) => this.noteCallout((event as DogFeedbackEvent).dogFeedback);
      ctx.events.addEventListener('dog-feedback', noteCallout, { signal });
      ctx.events.addEventListener('hunt-action', event => { if (!ctx.paused && (event as CustomEvent).detail === 'address') this.addressNext(); }, { signal });
      ctx.events.addEventListener('hunt-milestone', noteCallout, { signal });
      ctx.events.addEventListener('pause', ((event: Event) => {
        if ((event as CustomEvent<boolean>).detail === false) return;
        this.clearUnmarkedFallFeedback();
        this.calloutBusyUntilMs = 0;
      }) as EventListener, { signal });
      ctx.events.addEventListener('hunt-complete', () => this.clearUnmarkedFallFeedback(), { signal });
    }
    this.dogNames = [setup.kennelDog?.name ?? shortBreedName(setup.breed.id), ...(setup.brace ? [setup.brace.kennelDog?.name ?? shortBreedName(setup.brace.breedId)] : [])];
    this.careerDogIds = setup.launch?.kind === 'career'
      ? [setup.kennelDog?.id ?? null, setup.brace?.kennelDog?.id ?? null]
      : [];
    this.careerBaseSnapshot = null;
    this.careerLaunchInstanceId = null;
    this.careerSettlementId = newRecordId();
    if (setup.launch?.kind === 'career') {
      const launchState = readCareerState();
      if (launchState.status === 'ok') {
        const instanceId = isRecordId(launchState.career.instanceId) ? launchState.career.instanceId : newRecordId();
        this.careerLaunchInstanceId = instanceId;
        this.careerBaseSnapshot = { ...launchState.career, instanceId };
      }
    }
    this.firstPointPending = !parseTraining(location.search) && setup.launch?.kind === 'career'
      ? [setup.kennelDog, setup.brace?.kennelDog ?? null].map(dog => !!dog && awaitsFirstPoint(dog))
      : [];
    this.releaseMilestone = !parseTraining(location.search) && setup.launch?.kind === 'career' ? lastSeasonLine(setup.area.id, [setup.kennelDog, setup.brace?.kennelDog ?? null]) : null;
    this.area = setup.area;
    this.hunt = setup.hunt;
    this.monthValue = setup.month;
    this.falconry = this.hunt.huntingMethod === 'goshawk' ? new GoshawkFlight() : null;
    const drop = getDropPoint(this.area, this.hunt.dropPointId);
    if (this.landscape.area.id !== this.area.id || this.landscape.dropPoint.id !== drop.id) {
      throw new Error(
        `hunt3d landscape mismatch: expected ${this.area.id}/${drop.id}, got `
        + `${this.landscape.area.id}/${this.landscape.dropPoint.id}`,
      );
    }
    ctx.get<PlayerSystem>('player').setHuntHeading(ctx, drop.heading);
    if (isFalconryPractice(location.search)) {
      const { hunter, quarry } = FALCONRY_PRACTICE;
      ctx.get<PlayerSystem>('player').setPose(ctx, hunter.x, hunter.z, Math.atan2(hunter.x-quarry.x, hunter.z-quarry.z)*180/Math.PI, -8);
    }
    const dogProfiles = [
      { breed: setup.breed, level: setup.level, ageMultiplier: setup.ageMultiplier, development: setup.kennelDog?.development },
      ...(setup.brace
        ? [{
            breed: getBreed(setup.brace.breedId),
            level: setup.brace.level,
            ageMultiplier: setup.brace.ageMultiplier,
            development: setup.brace.kennelDog?.development,
          }]
        : []),
    ];
    this.simDogs = dogProfiles.map((profile, slot) =>
      new Dog(
        { ...this.hunt.dogsPos[slot] },
        { breed: profile.breed, level: profile.level, ageMult: profile.ageMultiplier, development: profile.development },
        mulberry32((DOG_SEED + slot * 0x9e3779b9) >>> 0),
        this.area.world,
      ),
    );
    this.dogSnapshots = this.simDogs.map((dog) => ({
      prevX: dog.pos.x,
      prevY: dog.pos.y,
      prevHeading: dog.heading,
      prevTravelHeading: dog.heading,
      currX: dog.pos.x,
      currY: dog.pos.y,
      currHeading: dog.heading,
      currTravelHeading: dog.heading,
      ready: false,
    }));
    this.pacePhases = this.simDogs.map(() => 0);
    // Props and the ground kit's tree trunks stop the dog as they stop the
    // hunter: a dog runs round a mesquite or a creek cottonwood, not through it.
    const propObstacles = [...[...quailGroundPropObstacles(this.landscape), ...groundKitTrunks(this.landscape)].map(o => {
      const p = this.landscape.worldToProperty(o.x,o.z,{x:0,y:0});
      return {x:p.x,y:p.y,radius:o.radius / PROPERTY_PX_TO_M};
    }), ...this.landscape.solidBlockers()];
    this.hasSolids = this.landscape.solidBlockers().length > 0;
    this.dogWater = new ShallowWater(this.landscape);
    const solids = this.landscape.solidBlockers();
    this.liveDogAnchors = this.simDogs.map(() => ({ x: 0, y: 0 }));
    this.lanes = new BraceLanes();
    this.liveDogMotions = this.simDogs.map((dog, slot) => ({
      obstacles: propObstacles,
      // A dog finds its way round a canyon's rims to a fall or a bird.
      ...(solids.length ? (() => { const nav = new LandformNav(solids); return { navigate: (from: Vec2, to: Vec2) => nav.steer(from, to) }; })() : {}),
      retrieveTurnRate: 5,
      momentum: true,
      effortScale: LIVE_DOG_EFFORT_SCALE,
      movementScale: liveMovementScaleForGait(dog.gait),
      rangeRadius: this.dogRadius(),
      workAnchor: this.liveDogAnchors[slot],
    }));
    this.dogObstaclesSynced = false;
    this.simulation = new HuntSimulation({
      challenge: setup.challenge,
      continuousEncounter: isSpatialEncounterArea(this.area.id),
      hunt: this.hunt,
      dogs: this.simDogs,
      area: this.area,
      rng: this.flushRng,
    });
    // Published and staged hunts keep every bird where it was laid.
    const { launch } = setup;
    if (launch && !('card' in launch && launch.card) && !isFalconryPractice(location.search) && !parseTraining(location.search)) {
      this.pace = new EncounterPace(this.landscape, launch.kind, setup.challenge, mulberry32(huntStreamSeed(setup.seed ?? FLUSH_SEED, 0x9ace)));
    }

    const trainingConfig = parseTraining(location.search);
    if (trainingConfig) {
      this.training = new TrainingSession(trainingConfig, this.area, globalThis.crypto?.randomUUID?.() ?? `training-${Date.now()}-${Math.random()}`);
      this.trainingStarted = { ...loadCareer().date };
      this.applyTrainingStage(ctx);
    }

    this.addressed = null;
    this.showAddressed();

    // Cover patches in world meters, once.
    for (const p of this.area.patches) {
      this.landscape.propertyToWorld(p.x + p.w / 2, p.y + p.h / 2, this.coordWorld);
      this.patchesW.push({
        cx: this.coordWorld.x,
        cz: this.coordWorld.z,
        hx: (p.w / 2) * PROPERTY_PX_TO_M,
        hz: (p.h / 2) * PROPERTY_PX_TO_M,
      });
    }
  }

  fixedUpdate(ctx: Ctx, dtMs: number): void {
    if (this.frozen) return;
    this.advance(ctx, dtMs);
  }

  private advance(ctx: Ctx, dtMs: number): void {
    if (this.hunt.fieldSessionEnded || (this.training && this.training.snapshot().phase !== 'working')) return;
    // The 2D scene cut held field time while the rise played. In open-world
    // 3D we keep the camera free but hold the dog/scent simulation so the
    // point does not dissolve into a new search under airborne birds.
    if (
      !isSpatialEncounterArea(this.area.id) && this.lastFlush &&
      ctx.get<BirdsSystem>('birds').isRiseActive()
    ) {
      this.worldToSim(ctx.camera.position.x, ctx.camera.position.z, this.hunt.hunterPos);
      return;
    }
    this.tick(ctx, dtMs);
  }

  /** Simulation ticks run so far: lets a renderer measure frozen capture time. */
  tickCount(): number { return this.simTicks; }

  /** Capture harness: advance the frozen sim by exact 30 Hz ticks. */
  step(ctx: Ctx, ticks: number): void {
    for (let i = 0; i < ticks; i++) this.advance(ctx, 1000 / 30);
  }

  /** The arrival presentation hands grounded dogs back before the first live
   * tick. Snap both interpolation endpoints; never run the hunt during release. */
  releaseFromTruck(ctx: Ctx, positions: readonly { x: number; z: number; heading: number }[]): boolean {
    if (this.training || this.liveSpawnSynced || this.frozen || positions.length !== this.simDogs.length) return false;
    if (positions.some(p => !Number.isFinite(p.x + p.z + p.heading))) return false;
    this.worldToSim(ctx.camera.position.x, ctx.camera.position.z, this.hunt.hunterPos);
    this.liveIntroHunter.x = this.hunt.hunterPos.x;
    this.liveIntroHunter.y = this.hunt.hunterPos.y;
    this.simDogs.forEach((dog, slot) => {
      this.worldToSim(positions[slot].x, positions[slot].z, dog.pos);
      dog.state = 'heel'; dog.gait = 'still'; dog.heading = positions[slot].heading;
      const snapshot = this.dogSnapshots[slot];
      snapshot.prevX = snapshot.currX = dog.pos.x;
      snapshot.prevY = snapshot.currY = dog.pos.y;
      snapshot.prevHeading = snapshot.currHeading = dog.heading;
      snapshot.prevTravelHeading = snapshot.currTravelHeading = dog.heading;
      snapshot.ready = true;
      this.hunt.dogsPos[slot].x = dog.pos.x;
      this.hunt.dogsPos[slot].y = dog.pos.y;
    });
    this.liveSpawnSynced = true;
    this.liveIntroHolding = true;
    if (this.releaseMilestone) { this.milestone(this.releaseMilestone); this.releaseMilestone = null; }
    return true;
  }

  /** Only pointing dogs share the ground out front; a flusher works at the hunter's feet. */
  private dogRadius(): number {
    return braceRangeM(DOG_RANGES[this.dogRange].radiusM, this.simDogs.filter(dog => !dog.flusher).length) / PROPERTY_PX_TO_M;
  }

  private tick(ctx: Ctx, dtMs: number): void {
    const t0 = performance.now();
    this.feedbackClockMs += Math.max(0, dtMs);
    this.syncDogObstacles(ctx);
    // Keep the previous authoritative hunter position until the simulation
    // consumes this movement. Aliasing it here disables walking disturbances.
    const hunterPos = this.worldToSim(ctx.camera.position.x, ctx.camera.position.z, { x: 0, y: 0 });
    const yaw = ctx.camera.rotation.y;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const range = DOG_RANGES[this.dogRange], split = this.simDogs.length > 1 && !this.training && !this.simDogs.some(dog => dog.flusher);
    if (split) this.lanes.update(dtMs, this.simDogs.map(dog => dog.state));
    for (let slot = 0; slot < this.liveDogAnchors.length; slot++) {
      const lane = split ? this.lanes.offset(slot, range.radiusM, this.laneOffset) : null;
      const ahead = (this.simDogs[slot]?.flusher ? FLUSHER_AHEAD_M : range.aheadM * (this.simDogs[slot]?.reach ?? 1)) + (lane?.ahead ?? 0), left = lane?.left ?? 0, anchor = this.liveDogAnchors[slot];
      // The hunter's left is (-cos yaw, sin yaw).
      anchor.x = hunterPos.x + (forwardX * ahead - Math.cos(yaw) * left) / PROPERTY_PX_TO_M;
      anchor.y = hunterPos.y + (forwardZ * ahead + Math.sin(yaw) * left) / PROPERTY_PX_TO_M;
    }
    // A retrieve is presented a stride in front of the hunter, where he looks:
    // the whole dog stays in the ordinary view instead of cropping at his feet.
    planDeliverySpot(hunterPos, forwardX, forwardZ, this.area.world,
      (x, y) => this.hasSolids && this.landscape.solidAtProperty(x, y, 1.6), this.deliverySpot);

    // The 2D area's hunter/dog spawn lives near its bottom edge, while the
    // 3D player deliberately starts near the field center. Without this
    // one-time bridge the dog begins ~250 m away: technically in the
    // camera frustum, but sub-pixel and buried in grass. Place it five
    // meters ahead and two meters screen-left on the first LIVE tick.
    // The explicit practice drill starts it 16 meters ahead, already in scent.
    // Recording uses the same placement. Only its clock is controlled by
    // the harness; hidden alternative mechanics invalidate gameplay evidence.
    let snappedSpawn = false;
    if (!this.liveSpawnSynced) {
      const ahead = isFalconryPractice(location.search) ? 16 : LIVE_DOG_AHEAD_M;
      const leftX = -Math.cos(yaw);
      const leftZ = Math.sin(yaw);
      for (let slot = 0; slot < this.simDogs.length; slot++) {
        const dog = this.simDogs[slot];
        const side = slot === 0 ? 1 : -1;
        dog.pos.x = hunterPos.x +
          (forwardX * ahead + leftX * LIVE_DOG_LEFT_M * side) / PROPERTY_PX_TO_M;
        dog.pos.y = hunterPos.y +
          (forwardZ * ahead + leftZ * LIVE_DOG_LEFT_M * side) / PROPERTY_PX_TO_M;
        dog.state = 'heel';
        dog.gait = 'still';
        // Stand three-quarter at heel so the marked head/ear is readable,
        // rather than presenting a featureless white rump to the player.
        dog.heading = Math.atan2(forwardZ, forwardX) + LIVE_DOG_INTRO_ANGLE * side;
      }
      this.liveIntroHolding = !isFalconryPractice(location.search);
      if (!this.liveIntroHolding) for (const dog of this.simDogs) dog.castOff();
      this.liveIntroHunter.x = hunterPos.x;
      this.liveIntroHunter.y = hunterPos.y;
      this.liveSpawnSynced = true;
      snappedSpawn = true;
    }
    if (this.liveIntroHolding) {
      const playerStartedWalking =
        dist(hunterPos, this.liveIntroHunter) >= LIVE_DOG_RELEASE_MOVE_PX;
      if (playerStartedWalking) {
        for (const dog of this.simDogs) dog.castOff();
        this.liveIntroHolding = false;
      }
    }

    // Preserve the previous authoritative snapshot before the sim writes
    // the next one. The first live placement snaps both ends so the dog
    // cannot interpolate in from its distant authored 2D spawn.
    if (!snappedSpawn) {
      for (const snapshot of this.dogSnapshots) {
        if (!snapshot.ready) continue;
        snapshot.prevX = snapshot.currX;
        snapshot.prevY = snapshot.currY;
        snapshot.prevHeading = snapshot.currHeading;
        snapshot.prevTravelHeading = snapshot.currTravelHeading;
      }
    }

    // Exactly the FieldScene consumption order: birds move, then the dog.
    // The breed's gameplay speed is already inside Dog; this low-frequency
    // multiplier supplies acceleration/deceleration within a cast rather
    // than making a hunting dog run at one mechanical velocity forever.
    for (let slot = 0; slot < this.simDogs.length; slot++) {
      const dog = this.simDogs[slot];
      this.landscape.propertyToWorld(dog.pos.x, dog.pos.y, this.waterPosition);
      const depth = this.dogWater?.depthAtWorld(this.waterPosition.x, this.waterPosition.z) ?? 0;
      const wet = Math.max(0, Math.min(1, (depth - .08) / .4));
      this.liveDogMotions[slot].maxTravelSpeed = depth > .08
        ? (4.5 - 3.1 * wet * wet * (3 - 2 * wet)) / PROPERTY_PX_TO_M : undefined;
      this.pacePhases[slot] += (dtMs / 1000) * Math.PI * 2 * dog.profile.breed.motion.surgeHz;
      this.liveDogMotions[slot].movementScale = liveMovementScaleForDog(
        dog.gait,
        dog.state,
        dog.profile.breed.motion,
        this.pacePhases[slot],
      );
    }
    const player = ctx.get<PlayerSystem>('player');
    const recall = player.consumeRecall();
    if (recall) playWhistle('recall');
    // Every command goes out on the whistle, whether or not the dog is in its carry.
    const given = this.falconry ? [] : (player.consumeCommands?.() ?? []);
    for (const kind of given) playWhistle(kind === 'flush' ? 'release' : kind);
    const commands = given.map(kind => ({ ...this.commandFor(ctx, kind), ...(this.addressed === null || kind === 'flush' ? {} : { to: this.addressed }) }));
    const guard = this.falconry?.guardPoint();
    const events = this.simulation.update(dtMs, {
      hunterPos: hunterPos,
      deliveryPos: this.falconry ? undefined : this.deliverySpot,
      deliveryPauseMs: this.falconry ? undefined : HANDOFF_PRESENT.pauseS * 1000,
      hunterRunning: player.isRunning(),
      recall,
      recallTo: this.addressed ?? undefined,
      holdDogs: this.falconry?.holdsDog,
      guardRaptor: guard ? this.worldToSim(guard.x,guard.z,{x:0,y:0}) : undefined,
      whistleRange: this.gearTier >= 3 ? Infinity : undefined,
      dogMotion: this.liveDogMotions,
      commands,
      waitForRetrieve: this.training?.waitingRetrieve,
      workPatches: this.training?.stage.patches,
      practice: !!this.training,
    });
    this.pace?.update(dtMs, { hunter: hunterPos, birds: this.hunt.birds, dogs: this.simDogs, wind: this.hunt.wind, events,
      watched: ctx.get<BirdsSystem>('birds').sightings?.().birds.map(bird => bird.simId) });
    if (this.training?.needsDistraction()) {
      const bird = this.hunt.birds.find(b => b.state === 'hidden');
      if (bird) { const distraction = this.simulation.flushBird(bird.id, 'startle', null); if (distraction) events.push(distraction); }
    }
    this.training?.update(dtMs, this.hunt, this.simDogs, events);
    // Birds on the ground never stand inside the rimrock: a runner that
    // reaches a rim is held below it, where the dog can follow.
    if (this.hasSolids) for (const bird of this.hunt.birds) {
      // Only a runner moves on the ground; check it only when it has.
      if (bird.state !== 'hidden' || !bird.runs) continue;
      const last = this.runnerChecked.get(bird.id);
      if (last && last.x === bird.pos.x && last.y === bird.pos.y) continue;
      this.landscape.openPropertyNear(bird.pos.x, bird.pos.y, bird.pos);
      this.runnerChecked.set(bird.id, { x: bird.pos.x, y: bird.pos.y });
    }
    this.recordEvents(events);
    this.pumpUnmarkedFallFeedback();
    for (let slot = 0; slot < this.simDogs.length; slot++) {
      const dog = this.simDogs[slot];
      const snapshot = this.dogSnapshots[slot];
      const dx = dog.pos.x - snapshot.currX, dy = dog.pos.y - snapshot.currY;
      if (!snapshot.ready || snappedSpawn) snapshot.currTravelHeading = dog.heading;
      else if (dx * dx + dy * dy > 0.000001) snapshot.currTravelHeading = Math.atan2(dy, dx);
      snapshot.currX = dog.pos.x;
      snapshot.currY = dog.pos.y;
      snapshot.currHeading = dog.heading;
      if (!snapshot.ready || snappedSpawn) {
        snapshot.prevX = snapshot.currX;
        snapshot.prevY = snapshot.currY;
        snapshot.prevHeading = snapshot.currHeading;
        snapshot.prevTravelHeading = snapshot.currTravelHeading;
        snapshot.ready = true;
      }
      this.hunt.dogsPos[slot].x = dog.pos.x;
      this.hunt.dogsPos[slot].y = dog.pos.y;
    }

    const ms = performance.now() - t0;
    this.simMsLast = ms;
    this.simMsTotal += ms;
    this.simTicks++;
    if (ms > this.simMsMax) this.simMsMax = ms;
    if (ms > SIM_MS_BUDGET && !this.budgetWarned) {
      this.budgetWarned = true;
      console.warn(`hunt3d: sim tick ${ms.toFixed(2)}ms exceeds ${SIM_MS_BUDGET}ms budget`);
    }
  }

  /**
   * Visual property systems initialize after the hunt bridge, so their
   * collision circles are not available when the dog motion arrays are first
   * created. Pull the finished world obstacles once before the first live
   * tick and convert them into the simulation's property-pixel space. This
   * keeps a Chukar dog from pathing through the same rocks the hunter cannot
   * walk through, without coupling Dog to a renderer subsystem.
   */
  private syncDogObstacles(ctx: Ctx): void {
    if (this.dogObstaclesSynced) return;
    const converted: { x: number; y: number; radius: number }[] = [];
    const base = this.liveDogMotions[0]?.obstacles ?? [];
    for (const obstacle of base) converted.push({ ...obstacle });
    for (const id of ['chukar-environment', 'property-habitat', 'woodcock-wet-bottoms', 'landmarks', 'flora', 'sharptail-ranch']) {
      let provider: { collisionCircles?: () => readonly { x: number; z: number; radius: number }[] };
      try { provider = ctx.get(id) as typeof provider; } catch { continue; }
      for (const circle of provider.collisionCircles?.() ?? []) {
        const property = this.worldToSim(circle.x, circle.z, { x: 0, y: 0 });
        converted.push({ x: property.x, y: property.y, radius: circle.radius / PROPERTY_PX_TO_M });
      }
    }
    for (const motion of this.liveDogMotions) motion.obstacles = converted;
    this.dogObstaclesSynced = true;
  }

  /** A command's target: where the hunter faces (cast) or looks (dead bird). */
  private commandFor(ctx: Ctx, kind: HandlerCommandKind): HandlerCommand {
    if (kind === 'whoa' || kind === 'release' || kind === 'flush') return { kind };
    const cam = ctx.camera.position, dir = ctx.camera.getWorldDirection(this.lookDirection);
    let x = cam.x, z = cam.z;
    if (kind === 'cast') {
      // "This way": to the bird he marked down, if he faces his mark; else as
      // far as he is looking, if he is looking at the ground he wants worked,
      // else a fair cast out.
      let birds: { aimedMark?(x: number, z: number, facing: number, reach: number): { x: number; z: number } | null } | undefined;
      try { birds = ctx.get<Subsystem & NonNullable<typeof birds>>('birds'); } catch { birds = undefined; }
      const mark = birds?.aimedMark?.(cam.x, cam.z, Math.atan2(dir.z, dir.x), CAST_REACH_M) ?? null;
      this.castToMark = !!mark;
      if (mark) return { kind, target: this.worldToSim(mark.x, mark.z, { x: 0, y: 0 }) };
      const terrain = ctx.get<Subsystem & { heightAt(x: number, z: number): number }>('terrain');
      const flat = Math.hypot(dir.x, dir.z) || 1;
      let reach = CAST_DISTANCE_M;
      if (dir.y < 0) for (let t = CAST_DISTANCE_M; t <= CAST_REACH_M; t += 1) {
        if (cam.y + dir.y * t <= terrain.heightAt(cam.x + dir.x * t, cam.z + dir.z * t)) { reach = Math.hypot(dir.x * t, dir.z * t); break; }
      }
      x += dir.x / flat * reach; z += dir.z / flat * reach;
    } else {
      // March the look ray until it meets the ground; looking up sends the
      // dog a fair distance out along the line instead.
      let hit = false;
      const terrain = ctx.get<Subsystem & { heightAt(x: number, z: number): number }>('terrain');
      for (let t = 2; t <= DEAD_BIRD_REACH_M; t += .5) {
        const px = cam.x + dir.x * t, py = cam.y + dir.y * t, pz = cam.z + dir.z * t;
        if (py <= terrain.heightAt(px, pz)) { x = px; z = pz; hit = true; break; }
      }
      if (!hit) { const flat = Math.hypot(dir.x, dir.z) || 1; x += dir.x / flat * 20; z += dir.z / flat * 20; }
    }
    return { kind, target: this.worldToSim(x, z, { x: 0, y: 0 }) };
  }

  private applyTrainingStage(ctx: Ctx): void {
    const session = this.training; if (!session) return;
    const stage = session.stage;
    this.hunt.birds = stage.birds;
    this.hunt.hunterPos = { ...stage.hunter };
    this.hunt.dogsPos = stage.dogs.map(p => ({ ...p }));
    this.hunt.dogWork = this.simDogs.map(() => ({ pointFlushes: 0, retrieves: 0, downedOverPoint: 0 }));
    this.simDogs = this.simDogs.map((old, slot) => {
      const dog = new Dog({ ...stage.dogs[slot] }, { ...old.profile, development: old.profile.development ?? developmentForLevel(old.level) }, mulberry32((session.config.seed + session.results.length * 7919 + slot * 101) >>> 0), this.area.world);
      dog.heading = stage.heading;
      if (stage.drill === 'marked-retrieve' || stage.drill === 'hunt-dead') { dog.state = stage.drill === 'marked-retrieve' ? 'whoa' : 'heel'; dog.gait = 'still'; }
      if (stage.drill === 'honoring' && slot === 1) { dog.state = 'pointing'; dog.pointedBirdId = stage.birds[0].id; dog.steadied = true; }
      return dog;
    });
    this.dogSnapshots = this.simDogs.map(dog => ({ prevX: dog.pos.x, prevY: dog.pos.y, currX: dog.pos.x, currY: dog.pos.y,
      prevHeading: dog.heading, currHeading: dog.heading, prevTravelHeading: dog.heading, currTravelHeading: dog.heading, ready: true }));
    this.simulation = new HuntSimulation({ hunt: this.hunt, dogs: this.simDogs, area: this.area, continuousEncounter: true, rng: this.flushRng });
    const hunter = this.simToWorld(stage.hunter.x, stage.hunter.y, { x: 0, z: 0 });
    ctx.get<PlayerSystem>('player').setPose(ctx, hunter.x, hunter.z, 0, -5);
    this.liveSpawnSynced = true; this.liveIntroHolding = false;
    this.lastFlush = null;
    ctx.events.dispatchEvent(new Event('training-stage'));
  }

  trainingAction(ctx: Ctx): void {
    const session = this.training; if (!session || ctx.paused) return;
    const action = session.snapshot().action;
    if (action === 'next' && session.next()) this.applyTrainingStage(ctx);
    else if (action === 'throw') session.throwBumper(this.simDogs[0], this.hunt.birds, this.flushRng);
    else if (action === 'send') ctx.events.dispatchEvent(new CustomEvent('hunt-action', { detail: 'release' }));
  }

  /** Pending copy computed from the readable career present at launch, used
   * only if storage becomes unreadable before settlement can write. */
  private fallbackTrainingAward(): TrainingAward | null {
    if (this.trainingAward) return this.trainingAward;
    if (!this.training || !this.trainingStarted) return null;
    const id = this.careerDogIds[0], base = this.careerBaseSnapshot;
    if (!id || !base || !base.kennel.some(dog => dog.id === id)) return null;
    this.trainingAward = settleTraining(base, id, this.training.result(), this.trainingStarted);
    this.trainingPendingExportable = true;
    return this.trainingAward;
  }

  private trainingOutcomeMatches(intended: TrainingAward, fresh: TrainingAward): boolean {
    const skills = (award: TrainingAward) => Object.values(award.gained).reduce((sum, value) => sum + (value ?? 0), 0);
    return intended.dogXp === fresh.dogXp && Math.abs(skills(intended) - skills(fresh)) < 1e-9;
  }

  private showTrainingSaveFailure(detail: string, award: TrainingAward | null): void {
    showCareerSaveFailure({
      message: 'Your training didn’t save.',
      detail,
      successMessage: 'Saved. Your training is in the kennel record.',
      retry: () => this.retryTrainingSave(),
      pendingCareer: award && this.trainingPendingExportable ? award.career : undefined,
    });
  }

  /** Recompute and persist a career training award from the latest readable
   * career. The session id makes retries idempotent; an unreadable career is
   * never overwritten and a write that already landed is not credited twice. */
  private retryTrainingSave(): boolean {
    if (this.trainingSaved) return true;
    if (!this.training || this.training.config.mode !== 'career' || !this.trainingStarted) return false;
    const id = this.careerDogIds[0]; if (!id) return false;
    const result = this.training.result();
    const state = readCareerState();
    if (state.status === 'ok') {
      const dog = this.launchedDogIn(state.career, 0);
      if (!dog) {
        const fallback = this.fallbackTrainingAward();
        this.trainingSavePending = true;
        this.showTrainingSaveFailure('The saved career changed and doesn’t have this session’s dog, so nothing was overwritten. Try again if the right career returns, or save a copy before closing.', fallback);
        return false;
      }
      if (!this.careerDescendsFromLaunch(state.career)) {
        const fallback = this.fallbackTrainingAward();
        this.trainingSavePending = true;
        this.showTrainingSaveFailure('The saved career changed since this session started, so nothing was overwritten. Try again if the right career returns, or save a copy before closing.', fallback);
        return false;
      }
      const alreadyCredited = dog.training?.sessionIds?.includes(result.sessionId) ?? false;
      if (alreadyCredited && this.trainingAward) {
        this.trainingSaved = true;
        const wasPending = this.trainingSavePending;
        this.trainingSavePending = false;
        if (wasPending) resolveCareerSaveFailure('Saved. Your training is in the kennel record.');
        return true;
      }
      const intended = this.trainingAward;
      const fresh = settleTraining(state.career, id, result, this.trainingStarted);
      const creditedSession = fresh.career.kennel.find(candidate => candidate.id === id)?.training?.sessionIds?.includes(result.sessionId) ?? false;
      if (!creditedSession || (intended && !this.trainingOutcomeMatches(intended, fresh))) {
        // Another tab moved the calendar or spent this week's training budget.
        // Never save an unchanged/stale reward or imply the session was added.
        const pending = intended ?? this.fallbackTrainingAward();
        this.trainingSavePending = true;
        this.showTrainingSaveFailure('Another tab changed the calendar or used this week’s training time, so nothing was overwritten. This session can’t be added on top of that training record; save a copy of the original session before closing.', pending);
        return false;
      }
      const stamped = this.withLaunchIdentity(fresh.career);
      const award = stamped === fresh.career ? fresh : { ...fresh, career: stamped };
      this.trainingAward = award;
      this.trainingPendingExportable = true;
      const write = saveCareerResult(award.career);
      if (write.ok) {
        this.trainingSaved = true;
        const wasPending = this.trainingSavePending;
        this.trainingSavePending = false;
        if (wasPending) resolveCareerSaveFailure('Saved. Your training is in the kennel record.');
        return true;
      }
      this.trainingSavePending = true;
      this.showTrainingSaveFailure('It’s still here in this window. Try again before closing the game.', award);
      return false;
    }
    // Corrupt, blocked or vanished storage: never write a fallback over unknown
    // data. Offer the safe launch snapshot as a copy and stay retryable.
    this.trainingSavePending = true;
    const fallback = this.fallbackTrainingAward();
    this.showTrainingSaveFailure(state.status === 'corrupt'
      ? 'The saved career here can’t be read, so nothing was overwritten. This session is still here in this window — save a copy before closing, or try again if it becomes readable.'
      : 'The saved career couldn’t be reached, so nothing was overwritten. This session is still here in this window — save a copy before closing, or try again.',
    fallback);
    return false;
  }

  settleTraining(): TrainingAward | null {
    if (!this.training || this.training.config.mode !== 'career' || !this.trainingStarted) return null;
    if (this.trainingSaved) return this.trainingAward;
    const id = this.careerDogIds[0]; if (!id) return null;
    this.retryTrainingSave();
    return this.trainingAward;
  }

  private say(text: string, meta?: DogFeedbackMeta): void {
    const event = new CustomEvent<string>('dog-feedback', { detail: text }) as DogFeedbackEvent;
    if (meta) event.dogFeedback = meta;
    this.noteCallout(meta);
    this.ctxRef?.events?.dispatchEvent(event);
  }

  /** A moment in a dog's life, held a little longer than everyday feedback. */
  private milestone(text: string, meta?: DogFeedbackMeta): void {
    const event = new CustomEvent<string>('hunt-milestone', { detail: text }) as DogFeedbackEvent;
    if (meta) event.dogFeedback = meta;
    this.noteCallout(meta);
    this.ctxRef?.events?.dispatchEvent(event);
  }

  /** Keep unmarked-fall prompts out of the way of higher-priority callouts. */
  private noteCallout(meta?: DogFeedbackMeta): void {
    const duration = meta?.kind === 'milestone' ? MILESTONE_CALLOUT_MS : DOG_CALLOUT_MS;
    this.calloutBusyUntilMs = Math.max(this.calloutBusyUntilMs, this.feedbackClockMs + duration);
  }

  private unmarkedFallFeedbackEnabled(): boolean {
    return !this.training && !this.falconry && !this.hunt.fieldSessionEnded
      && isSpatialEncounterArea(this.area.id);
  }

  private clearUnmarkedFallFeedback(): void {
    this.unmarkedFalls.clear();
    this.unmarkedFallEpisode = null;
  }

  /** Drop recovered, marked, lost or no-longer-downed falls from the episode. */
  private pruneUnmarkedFalls(): void {
    if (this.unmarkedFalls.size === 0) {
      this.unmarkedFallEpisode = null;
      return;
    }
    if (!this.unmarkedFallFeedbackEnabled()) {
      this.clearUnmarkedFallFeedback();
      return;
    }
    for (const id of [...this.unmarkedFalls]) {
      const bird = this.simulation.bird(id);
      if (!bird || bird.state !== 'downed' || bird.fallPending || bird.marked !== false || bird.lost) {
        this.unmarkedFalls.delete(id);
      }
    }
    if (this.unmarkedFalls.size === 0) this.unmarkedFallEpisode = null;
  }

  private birdsRiseActive(): boolean {
    try {
      const birds = this.ctxRef?.get<BirdsSystem>('birds');
      if (birds && typeof birds.isRiseActive === 'function') return birds.isRiseActive();
    } catch { /* not every harness registers the presentation birds system */ }
    return this.hunt.birds.some(bird => bird.state === 'flushed');
  }

  /** Use the same availability contract as Dog.command/obey, plus wait for a
   * settled sky and a free dog so the prompt never sends the handler blind. */
  private canPromptUnmarkedFall(): boolean {
    if (!this.unmarkedFallFeedbackEnabled() || this.simDogs.length === 0) return false;
    if (this.hunt.birds.some(bird => bird.state === 'downed' && bird.fallPending)) return false;
    if (this.birdsRiseActive()) return false;
    return this.simDogs.every(dog => dog.state !== 'seeking'
      && deadBirdCommandAvailable(dog, this.hunt.hunterPos, this.gearTier));
  }

  private pumpUnmarkedFallFeedback(): void {
    this.pruneUnmarkedFalls();
    const episode = this.unmarkedFallEpisode;
    if (!episode || this.unmarkedFalls.size === 0) return;
    if (this.feedbackClockMs < this.calloutBusyUntilMs) return;
    if (!episode.noticeShown) {
      this.say(UNMARKED_FALL_NOTICE, { kind: 'unmarked-fall', stage: 'notice' });
      episode.noticeShown = true;
      return;
    }
    if (episode.promptShown || !this.canPromptUnmarkedFall()) return;
    this.say(UNMARKED_FALL_PROMPT, { kind: 'unmarked-fall', stage: 'ready' });
    episode.promptShown = true;
  }

  private trackUnmarkedFall(birdId: number): void {
    if (!this.unmarkedFallFeedbackEnabled()) return;
    this.pruneUnmarkedFalls();
    this.unmarkedFalls.add(birdId);
    if (!this.unmarkedFallEpisode) this.unmarkedFallEpisode = { noticeShown: false, promptShown: false };
    this.pumpUnmarkedFallFeedback();
  }

  private recordEvents(events: readonly HuntSimulationEvent[]): void {
    for (const event of events) {
      if (event.type === 'command') {
        if (event.kind === 'dead' && event.responses.some(response => response === 'hunting-dead')) {
          this.clearUnmarkedFallFeedback();
        }
        const states = event.dogs.map(slot => this.simDogs[slot].state), names = event.dogs.map(slot => this.dogNames[slot]);
        const to = this.addressed === null || event.kind === 'flush' ? undefined : this.dogNames[this.addressed];
        const said = dogCommandFeedback(event.kind, event.responses as CommandResponse[], states, names, to);
        // A cast to his mark says where it went.
        this.say(event.kind === 'cast' && this.castToMark ? said.replace(/ casts? out/, match => `${match.replace(' out', '')} to your mark`) : said,
          { kind: 'command', command: event.kind, responses: [...event.responses], states, ...(to ? { to } : {}) });
        continue;
      }
      if (event.type === 'dog-note') {
        if (event.kind === 'dead-found' || event.kind === 'dead-lost') this.clearUnmarkedFallFeedback();
        const text = dogNoteFeedback(event.kind, this.dogNames[event.dogIndex] ?? 'Dog');
        if (text) this.say(text, { kind: 'note', note: event.kind });
        continue;
      }
      if (event.type === 'dog-pointed') {
        this.pointRevisions[event.dogIndex] = (this.pointRevisions[event.dogIndex] ?? 0) + 1;
        if (this.firstPointPending[event.dogIndex]) {
          // A pup's first point is a day the hunter remembers.
          this.firstPointPending[event.dogIndex] = false;
          this.milestone(`${this.dogNames[event.dogIndex] ?? 'The pup'}'s first point`, { kind: 'milestone', milestone: 'first-point' });
        }
        continue;
      }
      if (event.type !== 'covey-flushed') continue;
      const doctrine = huntingDoctrine(this.area.id);
      // Continuous world rises must stay visible before a circle-back is
      // resolved. The scene-cut adapter can settle one immediately, while a
      // spatial property hands the event to finishRise() after the flight.
      if (!isSpatialEncounterArea(this.area.id) && doctrine.circleBack && event.hunterDistance > HUNT_SHOT_RANGE) {
        const relanded = circleBack(
          this.hunt.birds,
          event.birdIds,
          this.area.world,
          this.flushRng,
          windMults(this.hunt.windStrength).nerve * conditionMults(this.hunt.condition).nerve,
          {
            returnTrail: this.area.trails.find((trail) => trail.id === 'circleback-return'),
            patches: this.area.patches,
          },
        );
        if (relanded.length === 0) {
          for (const birdId of event.birdIds) this.simulation.resolveBird(birdId, 'escaped');
        }
        this.simulation.finishRise({ relight: false, birdId: event.birdId });
        continue;
      }
      this.lastFlush = { ids: event.birdIds, distPx: event.hunterDistance };
    }
  }

  /* ------------------------ flush-trigger plumbing --------------------- */

  /**
   * Deterministically WALK THE MAPPED HUNTER IN on the pointed bird and
   * flush the covey under the sim's own checkFlush conditions (FieldScene:
   * dog pointing + pointed bird still hidden + hunter within FLUSH_RADIUS).
   * The camera IS the mapped hunter, so the walk moves the camera along
   * the hunter->bird line at HUNTER_SPEED, ticking the sim at 30 Hz — a
   * pure function of the seed. On arrival the flush goes through the same
   * call surfaces the 2D game used: flushCovey + Dog.onFlush (steady dogs
   * stand; the roll comes from a fixed local stream).
   *
   * Returns the risen bird ids + the walk-in distance (flushBias's input),
   * or null if there is no live point (or the point broke on the way in).
   */
  triggerFlush(ctx: Ctx): { ids: number[]; distPx: number } | null {
    const pointingSlot = this.simDogs.findIndex((dog) => dog.state === 'pointing' && dog.pointedBirdId !== null);
    if (pointingSlot < 0) return null;
    const pointingDog = this.simDogs[pointingSlot];
    const birds = this.hunt.birds;
    let bird: (typeof birds)[number] | undefined;
    for (const b of birds) {
      if (b.id === pointingDog.pointedBirdId) {
        bird = b;
        break;
      }
    }
    if (!bird || bird.state !== 'hidden') return null;

    const previousFlush = this.lastFlush;
    const stepPx = HUNTER_SPEED_PX / 30;
    let guard = 0;
    while (dist(this.hunt.hunterPos, bird.pos) > FLUSH_RADIUS_PX && guard++ < WALK_IN_MAX_TICKS) {
      const dx = bird.pos.x - this.hunt.hunterPos.x;
      const dy = bird.pos.y - this.hunt.hunterPos.y;
      const d = Math.hypot(dx, dy) || 1;
      const nx = this.hunt.hunterPos.x + (dx / d) * stepPx;
      const ny = this.hunt.hunterPos.y + (dy / d) * stepPx;
      // Move the camera (the mapped hunter); tick() reads it back into
      // hunterPos — the exact FieldScene consumption order still runs. His
      // eye keeps its height over the ground: on a canyon the walk-in climbs
      // or drops metres, and the birds plan their lines from that eye.
      this.simToWorld(nx, ny, this.coordWorld);
      const ground = this.landscape.heightAtWorld(ctx.camera.position.x, ctx.camera.position.z);
      ctx.camera.position.x = this.coordWorld.x;
      ctx.camera.position.z = this.coordWorld.z;
      ctx.camera.position.y += this.landscape.heightAtWorld(this.coordWorld.x, this.coordWorld.z) - ground;
      this.tick(ctx, 1000 / 30);
      if (this.lastFlush !== previousFlush) return this.lastFlush;
      if (pointingDog.state !== 'pointing' || bird.state !== 'hidden') return null;
    }
    if (dist(this.hunt.hunterPos, bird.pos) > FLUSH_RADIUS_PX) return null;
    const event = this.simulation.flushBird(bird.id, 'proximity', pointingSlot);
    if (event) this.recordEvents([event]);
    return this.lastFlush;
  }

  /** Resolve a 3D presentation outcome through the shared simulation. */
  resolveBird(birdId: number, outcome: 'downed' | 'escaped', landing?: { x: number; z: number }, options: { wounded?: boolean } = {}): boolean {
    const position = landing ? this.worldToSim(landing.x, landing.z, { x: 0, y: 0 }) : undefined;
    // A miss that sets down against the rimrock sits beside it, where the dog can reach it.
    if (position && this.hasSolids) this.landscape.openPropertyNear(position.x, position.y, position);
    const resolved = this.simulation.resolveBird(birdId, outcome, position, options);
    if (resolved && outcome === 'downed' && isSpatialEncounterArea(this.area.id)) this.simulation.bird(birdId)!.fallPending = true;
    if (resolved && outcome === 'downed') this.announceBag(birdId);
    return resolved;
  }

  /** A bird that fills a limit, or goes over it, is the hunter's to know about. */
  private announceBag(birdId: number): void {
    const bird = this.simulation.bird(birdId);
    if (!bird || bird.sex === 'hen' || !limitsApply(this.hunt)) return;
    const limit = bagRuleFor(this.hunt.areaId, bird.speciesId);
    if (!limit) return;
    const count = bagCount(this.hunt, limit);
    if (count > limit.limit) this.say(`Over the limit · ${count} ${limit.label} on a limit of ${limit.limit}`);
    else if (limitedOut(this.hunt)) this.say('Limited out · unload and walk back to the truck');
    else if (count === limit.limit) this.say(`That's your limit of ${limit.label} · hold fire on the next`);
  }

  /** A second shot anchors a hit bird still in the air (it won't run). */
  anchorBird(birdId: number): boolean { return this.simulation.anchorBird(birdId); }

  bindQuarryWorld(id: number, x: number, z: number): boolean {
    return this.simulation.bindQuarry(id, this.worldToSim(x,z,{x:0,y:0}));
  }

  settleQuarryWorld(id: number, x: number, z: number): boolean {
    return this.simulation.settleQuarry(id, this.worldToSim(x, z, { x: 0, y: 0 }));
  }

  /** The nearest ground to (x, z) the handler can walk to: inside the fence
   * and off the rock, where a hawk on its quarry can be picked up. */
  hawkGround(x: number, z: number): { x: number; z: number } {
    const at = this.worldToSim(x, z, { x: 0, y: 0 }), world = this.area.world, inset = FALL_FENCE_INSET;
    const inside = { x: Math.min(Math.max(at.x, world.x + inset), world.x + world.w - inset),
      y: Math.min(Math.max(at.y, world.y + inset), world.y + world.h - inset) };
    const open = this.landscape.openPropertyNear(inside.x, inside.y, { x: 0, y: 0 });
    return open.x === at.x && open.y === at.y ? { x, z } : this.simToWorld(open.x, open.y, { x: 0, z: 0 });
  }

  recoverQuarry(id: number): boolean { return this.simulation.recoverQuarry(id); }

  /** Convert a presentation-space ground contact into the shared fall. */
  recordFallWorld(birdId: number, worldX: number, worldZ: number): boolean {
    const contact = this.worldToSim(worldX, worldZ, { x: 0, y: 0 });
    // A bird shot flying out over the fence drops just inside it, where the
    // dog can fetch it: the dog never leaves the property (it keeps 4 yd in).
    const world = this.area.world, inset = FALL_FENCE_INSET;
    contact.x = Math.min(Math.max(contact.x, world.x + inset), world.x + world.w - inset);
    contact.y = Math.min(Math.max(contact.y, world.y + inset), world.y + world.h - inset);
    // A bird that comes down on the rimrock tumbles off it.
    const position = this.landscape.openPropertyNear(contact.x, contact.y, { x: 0, y: 0 });
    const recorded = this.simulation.recordFall(birdId, position);
    const bird = this.simulation.bird(birdId);
    if (recorded && bird?.marked === false) this.trackUnmarkedFall(birdId);
    else if (recorded && bird?.wounded) this.say('Wounded bird down · it will run');
    return recorded;
  }

  /** An unsafe shot counts against the hunter; the gun judges it. */
  recordShotSafety(kind: 'low' | 'dog-in-line'): void {
    this.simulation.recordShotSafety(kind);
  }

  /** The light changed before walking out; waiting birds take the new hour. */
  retime(time: HuntTime): void {
    this.simulation.retime(time);
  }

  /** A miss taken into a low sun; field notes teach the walk-in. */
  recordSunMiss(): void {
    this.simulation.recordSunMiss();
  }

  finishRise(): RiseResolution | null {
    // The simulation owns per-rise settlement, including the Hun circle-back
    // rule. Drain every active rise because the spatial presentation may have
    // staged a second covey before the first one left the sky.
    let result: RiseResolution | null = null;
    for (let next = this.simulation.finishRise(); next; next = this.simulation.finishRise()) result = next;
    if (result) this.lastFlush = null;
    return result;
  }

  /** Close a world-space field session without inventing escapes from untouched cover. */
  endHunt(): number {
    this.clearUnmarkedFallFeedback();
    if (this.training) { this.training.end(); return 0; }
    if (this.falconry && !this.falconry.canEnd) return 0;
    if (isSpatialEncounterArea(this.area.id)) {
      // Ending with birds still down loses them; they count in the report.
      endFieldSession(this.hunt, { abandonDowned: true });
      return 0;
    }
    return endHuntEarly(this.hunt);
  }

  /** Pending copy computed from the readable career present at launch, used
   * only if storage becomes unreadable before settlement can write. */
  private fallbackHuntResult(): CareerHuntResult | null {
    if (this.careerResult) return this.careerResult;
    const base = this.careerBaseSnapshot;
    if (!base) return null;
    const dogs = this.careerDogIds.map((id) =>
      id ? base.kennel.find((candidate) => candidate.id === id) ?? null : null,
    );
    if (!dogs[0]) return null;
    this.careerResult = settleCareerHunt(base, this.hunt, dogs, this.careerSettlementId);
    this.careerResult = { ...this.careerResult, career: this.withLaunchIdentity(this.careerResult.career) };
    this.careerPendingExportable = true;
    return this.careerResult;
  }

  /** The launched dog in a current career, refusing a same-id stranger from a
   * different kennel/career that happens to reuse the generic `dog-1` id. */
  private launchedDogIn(career: Career, slot: number): KennelDog | null {
    const id = this.careerDogIds[slot];
    if (!id) return null;
    const dog = career.kennel.find(candidate => candidate.id === id);
    if (!dog) return null;
    const original = this.careerBaseSnapshot?.kennel.find(candidate => candidate.id === id);
    if (original && (original.name !== dog.name || original.breedId !== dog.breedId || original.bornSeason !== dog.bornSeason)) return null;
    return dog;
  }

  /** A legacy id-less career edited in the pause menu (currently only the
   * equipped shotgun) is bound to this hunt's launch instance before saving.
   * Anything else differing from launch is left unstamped and stays uncertain. */
  prepareCareerSelfEdit(career: Career): Career {
    if (isRecordId(career.instanceId) || !this.careerLaunchInstanceId || !this.careerBaseSnapshot) return career;
    const comparable = (value: Career) => {
      const { instanceId: _instanceId, hunter, ...rest } = value;
      const { shotgunId: _shotgunId, ...hunterRest } = hunter;
      return JSON.stringify({ ...rest, hunter: hunterRest });
    };
    return comparable(career) === comparable(this.careerBaseSnapshot)
      ? { ...career, instanceId: this.careerLaunchInstanceId } : career;
  }

  private withLaunchIdentity(career: Career): Career {
    const id = this.careerLaunchInstanceId;
    if (!id || career.instanceId === id) return career;
    if (career.instanceId && career.instanceId !== id) return career;
    return { ...career, instanceId: id };
  }

  /** A recovered career may be merged with only when it is plainly the same
   * kennel's career, at the same or later point than launch. A reset, imported
   * or independently replaced career is left untouched and offered as a copy. */
  private careerDescendsFromLaunch(current: Career): boolean {
    const base = this.careerBaseSnapshot;
    if (!base) return true;
    // Distinct new-career identities reject even a zero-progress reset with
    // identical dog name/breed/week.
    if (this.careerLaunchInstanceId && isRecordId(current.instanceId) && current.instanceId !== this.careerLaunchInstanceId) return false;
    if (!isRecordId(current.instanceId)) {
      // A legacy career with no id can be merged only while it is still the
      // exact launch snapshot. Any changed id-less career is uncertain (could
      // be a reset or another profile), so never merge blindly; offer a copy.
      const withoutIdentity = (career: Career) => {
        const { instanceId: _ignored, ...rest } = career;
        return JSON.stringify(rest);
      };
      return withoutIdentity(current) === withoutIdentity(base);
    }
    if (current.hunts < base.hunts || current.downed < base.downed || current.escaped < base.escaped) return false;
    if (current.date.season < base.date.season
      || (current.date.season === base.date.season && current.date.week < base.date.week)) return false;
    if (current.hunter.level < base.hunter.level || current.hunter.xp < base.hunter.xp) return false;
    if (!base.regionsUnlocked.every(id => current.regionsUnlocked.includes(id))) return false;
    for (const [areaId, before] of Object.entries(base.areas)) {
      const now = current.areas[areaId];
      if (!now || now.hunts < before.hunts || now.downed < before.downed
        || now.escaped < before.escaped || now.best < before.best) return false;
    }
    for (const dog of base.kennel) {
      const now = current.kennel.find(candidate => candidate.id === dog.id);
      if (!now || now.name !== dog.name || now.breedId !== dog.breedId || now.bornSeason !== dog.bornSeason) return false;
      if (now.level < dog.level || now.xp < dog.xp) return false;
      if (dog.retiredSeason !== undefined && now.retiredSeason !== dog.retiredSeason) return false;
    }
    // Any still-retained launch journal entry must describe the same hunt.
    const currentJournal = current.recentHunts ?? [];
    const oldestKept = currentJournal.length ? Math.min(...currentJournal.map(row => row.huntNumber)) : current.hunts + 1;
    for (const entry of base.recentHunts ?? []) {
      if (entry.huntNumber < oldestKept) continue;
      const now = currentJournal.find(row => row.huntNumber === entry.huntNumber);
      if (!now || !sameJournalHunt(now, entry)) return false;
    }
    return true;
  }

  /** True only when this precise settlement already sits in the career: by
   * stable settlement id for new records, or exact content for legacy ones. */
  private huntSettlementCredited(career: Career, pending: CareerHuntResult): boolean {
    const entry = pending.career.recentHunts?.find(row => row.huntNumber === pending.career.hunts);
    if (!entry) return false;
    if (isRecordId(entry.id)) return !!career.recentHunts?.some(row => row.id === entry.id);
    const stored = career.recentHunts?.find(row => row.huntNumber === entry.huntNumber);
    return !!stored && !isRecordId(stored.id) && sameJournalHunt(stored, entry) && career.hunts >= pending.career.hunts;
  }

  private pendingPhotoTarget(career: Career): CareerJournalEntry | undefined {
    const pending = this.pendingPhoto;
    if (!pending) return undefined;
    if (isRecordId(pending.settlementId)) return career.recentHunts?.find(row => row.id === pending.settlementId);
    return career.recentHunts?.find(row => sameJournalHuntWork(row, pending.expected));
  }

  private attachPendingPhotoTo(career: Career): { career: Career; attached: boolean } {
    const pending = this.pendingPhoto;
    if (!pending) return { career, attached: false };
    const entry = this.pendingPhotoTarget(career);
    if (!entry) return { career, attached: false };
    const updated = attachHuntPhoto(career, entry.huntNumber, pending.print);
    return updated === career ? { career, attached: false } : { career: updated, attached: true };
  }

  private pendingPhotoCopy(): Career | undefined {
    if (!this.pendingPhoto) return undefined;
    const state = readCareerState();
    if (state.status !== 'ok') return undefined;
    const { career, attached } = this.attachPendingPhotoTo(state.career);
    return attached ? this.withLaunchIdentity(career) : undefined;
  }

  private showPhotoSaveFailure(detail: string): void {
    showCareerSaveFailure({
      message: 'Your field photo didn’t save.',
      detail,
      successMessage: 'Saved. Your field photo is in the journal.',
      retry: () => this.retryPendingPhoto(),
      pendingCareer: this.pendingPhotoCopy(),
    });
  }

  /** Write the retained print onto the latest stored career, never recomputing
   * the hunt's awards and never replacing a different recorded hunt. */
  private persistPendingPhoto(): boolean {
    const pending = this.pendingPhoto;
    if (!pending) return true;
    const state = readCareerState();
    if (state.status !== 'ok') return false;
    const entry = this.pendingPhotoTarget(state.career);
    if (!entry) return false;
    if (entry.photo === pending.print) return true;
    const updated = this.withLaunchIdentity(attachHuntPhoto(state.career, entry.huntNumber, pending.print));
    if (updated === state.career) return false;
    return saveCareerResult(updated).ok;
  }

  private retryPendingPhoto(): boolean {
    if (!this.pendingPhoto) return true;
    if (!this.careerSaved) return this.retryCareerSave();
    if (this.persistPendingPhoto()) {
      this.pendingPhoto = null;
      return true;
    }
    this.showPhotoSaveFailure('Your hunt is saved. The photo is still here in this window — try again before closing, or save a copy.');
    return false;
  }

  private showHuntSaveFailure(detail: string, pendingCareer: Career | undefined): void {
    this.lastHuntFailureDetail = detail;
    showCareerSaveFailure({
      message: 'Your hunt didn’t save.',
      detail,
      successMessage: this.pendingPhoto
        ? 'Saved. Your hunt and field photo are in the field journal.'
        : 'Saved. Your hunt is in the field journal.',
      retry: () => this.retryCareerSave(),
      pendingCareer,
    });
  }

  /** Recompute and persist one completed career hunt from the latest readable
   * career. A failed attempt stays retryable without double-awarding, a write
   * that already landed is recognized instead of counted again, and an
   * unreadable career is never overwritten with a stale fallback. */
  private retryCareerSave(): boolean {
    if (this.careerSaved) return true;
    if (this.training) return false;
    if (this.careerDogIds.length === 0 || this.careerDogIds.every((id) => id === null)) return false;
    const state = readCareerState();
    if (state.status === 'ok') {
      const dogs = this.careerDogIds.map((_id, slot) => this.launchedDogIn(state.career, slot));
      if (!dogs[0]) {
        const fallback = this.fallbackHuntResult();
        this.careerSavePending = true;
        this.showHuntSaveFailure('The saved career changed and doesn’t have this hunt’s dog, so nothing was overwritten. Try again if the right career returns, or save a copy before closing.',
          fallback && this.careerPendingExportable ? fallback.career : undefined);
        return false;
      }
      if (!this.careerDescendsFromLaunch(state.career)) {
        const fallback = this.fallbackHuntResult();
        this.careerSavePending = true;
        this.showHuntSaveFailure('The saved career changed since this hunt started, so nothing was overwritten. Try again if the right career returns, or save a copy before closing.',
          fallback && this.careerPendingExportable ? fallback.career : undefined);
        return false;
      }
      if (this.careerResult && this.huntSettlementCredited(state.career, this.careerResult)) {
        // Ambiguous write or another tab already stored this exact hunt.
        this.careerSaved = true;
        const wasPending = this.careerSavePending;
        const hadPhoto = !!this.pendingPhoto;
        this.careerSavePending = false;
        let photoFailed = false;
        if (this.pendingPhoto && !this.persistPendingPhoto()) photoFailed = true;
        else if (this.pendingPhoto) this.pendingPhoto = null;
        if (photoFailed) {
          this.showPhotoSaveFailure('Your hunt is saved. The photo is still here in this window — try again before closing, or save a copy.');
        } else if (wasPending) {
          resolveCareerSaveFailure(hadPhoto ? 'Saved. Your hunt and field photo are in the field journal.' : 'Saved. Your hunt is in the field journal.');
        }
        return true;
      }
      let result = settleCareerHunt(state.career, this.hunt, dogs, this.careerSettlementId);
      result = { ...result, career: this.withLaunchIdentity(result.career) };
      let photoAttached = false;
      if (this.pendingPhoto) {
        const attached = this.attachPendingPhotoTo(result.career);
        if (attached.attached) { result = { ...result, career: attached.career }; photoAttached = true; }
      }
      this.careerResult = result;
      this.careerPendingExportable = true;
      const write = saveCareerResult(result.career);
      if (write.ok) {
        this.careerSaved = true;
        const wasPending = this.careerSavePending;
        this.careerSavePending = false;
        if (photoAttached) this.pendingPhoto = null;
        let photoFailed = false;
        if (this.pendingPhoto && !this.persistPendingPhoto()) photoFailed = true;
        else if (this.pendingPhoto) this.pendingPhoto = null;
        if (photoFailed) {
          this.showPhotoSaveFailure('Your hunt is saved. The photo is still here in this window — try again before closing, or save a copy.');
        } else if (wasPending) {
          resolveCareerSaveFailure(photoAttached ? 'Saved. Your hunt and field photo are in the field journal.' : 'Saved. Your hunt is in the field journal.');
        }
        return true;
      }
      this.careerSavePending = true;
      this.showHuntSaveFailure('It’s still here in this window. Try again before closing the game.', result.career);
      return false;
    }
    // Corrupt, blocked or vanished storage: never write a fallback over unknown
    // data. Offer the safe launch snapshot as a copy and stay retryable.
    this.careerSavePending = true;
    const fallback = this.fallbackHuntResult();
    this.showHuntSaveFailure(state.status === 'corrupt'
      ? 'The saved career here can’t be read, so nothing was overwritten. Your hunt is still here in this window — save a copy before closing, or try again if it becomes readable.'
      : 'The saved career couldn’t be reached, so nothing was overwritten. Your hunt is still here in this window — save a copy before closing, or try again.',
    fallback && this.careerPendingExportable ? fallback.career : undefined);
    return false;
  }

  /** Persist one completed 3D career hunt through the shared result module. */
  settleCareer(): CareerHuntResult | null {
    if (this.training) return null;
    if (this.careerSaved) return this.careerResult;
    if (this.careerDogIds.length === 0 || this.careerDogIds.every((id) => id === null)) return null;
    this.retryCareerSave();
    return this.careerResult;
  }

  /** Retain the tailgate print until the settled hunt is safely stored, then
   * attach it to that exact latest record without recomputing the settlement. */
  attachTailgatePhoto(print: string): boolean {
    if (this.training) return false;
    if (!this.careerResult) this.settleCareer();
    const result = this.careerResult;
    if (!result) return false;
    const huntNumber = result.career.hunts;
    const entry = result.career.recentHunts?.find(row => row.huntNumber === huntNumber
      && (!isRecordId(this.careerSettlementId) || row.id === this.careerSettlementId));
    if (!entry) return false;
    this.pendingPhoto = { huntNumber, ...(isRecordId(entry.id) ? { settlementId: entry.id } : {}), expected: { ...entry }, print };
    if (this.careerSaved) {
      if (this.persistPendingPhoto()) { this.pendingPhoto = null; return true; }
      this.showPhotoSaveFailure('Your hunt is saved. The photo is still here in this window — try again before closing, or save a copy.');
      return false;
    }
    // Settlement is still pending: carry the print with the pending career so
    // one retry saves both, and refresh the notice's copy and message.
    const withPhoto = attachHuntPhoto(result.career, huntNumber, print);
    if (withPhoto !== result.career) this.careerResult = { ...result, career: withPhoto };
    if (this.careerSavePending) {
      this.showHuntSaveFailure(this.lastHuntFailureDetail, this.careerResult!.career);
    }
    return false;
  }

  /** Per-bird launch metadata survives a newer overlapping covey rise. */
  riseSlopeApproach(birdId: number): SlopeApproach | null {
    return this.simulation.riseSlopeApproach(birdId);
  }

  /** The most recent rise (birds subsystem feeds flushBias from this). */
  lastFlushInfo(): { ids: number[]; distPx: number } | null {
    return this.lastFlush;
  }

  /**
   * A species-aware rise label keeps the hunt language honest in the HUD.
   * A pheasant or grouse is a single-bird flush even if setup placed another
   * bird in the same pocket; quail, Huns, and chukar announce the covey break
   * that the player should read and shoot through.
   */
  riseLabel(): string | null {
    const info = this.lastFlush;
    if (!info || info.ids.length === 0) return null;
    const bird = info.ids
      .map((id) => this.hunt.birds.find((candidate) => candidate.id === id))
      .find((candidate) => candidate !== undefined);
    if (!bird) return null;
    const species = getSpecies(bird.speciesId);
    const hensOnly = info.ids.every(id => {
      const candidate = this.hunt.birds.find(entry => entry.id === id);
      return candidate?.speciesId === 'ringneck' && candidate.sex === 'hen';
    });
    if (hensOnly) return 'HEN FLUSH · HOLD FIRE';
    const shortName = species.id === 'ringneck'
      ? bird.sex === 'hen' ? 'HEN' : 'ROOSTER'
      : species.name.toUpperCase();
    const label = species.flushAsCovey && info.ids.length > 1
      ? `${shortName} COVEY RISE`
      : `${shortName} FLUSH`;
    // Nothing in this rise can legally go in the bag today.
    const filled = info.ids.every(id => {
      const candidate = this.hunt.birds.find(entry => entry.id === id);
      return !candidate || (candidate.speciesId === 'ringneck' && candidate.sex === 'hen') || limitFilled(this.hunt, candidate.speciesId);
    });
    return filled ? `${label} · LIMIT FILLED` : label;
  }

  /* ------------------------- read-only surface ------------------------- */

  /** CAPTURE ONLY: stand a dog on point at a world spot, for a picture. The
   * sim must stay stopped after: it would find no bird there and move on. */
  stagePoint(x: number, z: number, heading: number, slot = 0): void {
    const dog = this.dog(slot), snapshot = this.dogSnapshots[slot];
    this.worldToSim(x, z, dog.pos);
    dog.state = 'pointing'; dog.gait = 'still'; dog.heading = heading; dog.pointedBirdId = null;
    snapshot.prevX = snapshot.currX = dog.pos.x; snapshot.prevY = snapshot.currY = dog.pos.y;
    snapshot.prevHeading = snapshot.currHeading = snapshot.prevTravelHeading = snapshot.currTravelHeading = heading;
    snapshot.ready = true;
  }

  /** The authoritative hunt. Presentation reads it; only the sim writes. */
  huntState(): HuntState {
    return this.hunt;
  }

  seed(): number | undefined { return this.seedValue; }

  /** Selected tracking gear, shared by field presentation and recall rules. */
  trackingGearTier(): number { return this.gearTier; }

  /** Point and flush can occur between rendered frames. Monotonic per-dog
   * revisions preserve that observed state transition without a bird marker. */
  dogPointRevision(slot = 0): number { return this.pointRevisions[slot] ?? 0; }

  areaConfig(): AreaConfig {
    return this.area;
  }

  condition(): Condition {
    return this.hunt.condition;
  }

  /** The month the field is dressed for (fieldConditions.ts). */
  month(): Month {
    return this.monthValue;
  }

  dropPoint(): DropPoint {
    return getDropPoint(this.area, this.hunt.dropPointId);
  }

  /** Presentation target shared by the parked truck and HUD; no sim anchor moves. */
  truckWorld<T extends { x: number; z: number }>(out: T): T {
    const drop = this.dropPoint();
    const parking = deriveQuailParkingPose(this.area, drop.id);
    if (parking) return this.simToWorld(parking.position.x, parking.position.y, out);
    return this.simToWorld(
      drop.position.x - Math.cos(drop.heading) * 6,
      drop.position.y - Math.sin(drop.heading) * 6,
      out,
    );
  }

  /** The sim dog — position/state/gait are truth for the dog renderer. */
  dog(slot = 0): Dog {
    const dog = this.simDogs[slot];
    if (!dog) throw new Error(`hunt3d: dog slot ${slot} is not active`);
    return dog;
  }

  dogCount(): number {
    return this.simDogs.length;
  }

  /** The flushing dog that sits ready while another holds a point near this spot, by name. */
  sendInOffer(at: { x: number; z: number }): string | null {
    if (this.training || this.falconry) return null;
    const ready = this.simDogs.findIndex(dog => dog.readyToFlush);
    if (ready < 0) return null;
    const near = this.simDogs.some((dog, slot) => {
      if (dog.state !== 'pointing' || dog.pointedBirdId === null) return false;
      const point = this.dogWorld(this.sendInSpot, slot);
      return Math.hypot(point.x - at.x, point.z - at.z) <= SEND_IN_M;
    });
    return near ? this.dogNames[ready] ?? 'the dog' : null;
  }
  private sendInSpot = new THREE.Vector3();

  /** Which dog of a brace commands go to; null is both. */
  addressedDog(): number | null { return this.addressed; }

  /** Both, then each dog in turn, then both again. */
  private addressNext(): void {
    if (this.simDogs.length < 2 || this.training || this.falconry) return;
    this.addressed = this.addressed === null ? 0 : this.addressed + 1 < this.simDogs.length ? this.addressed + 1 : null;
    this.showAddressed();
    this.say(this.addressed === null ? `Talking to ${this.dogNames.join(' and ')}` : `Talking to ${this.dogNames[this.addressed]}`);
  }

  private showAddressed(): void {
    const button = globalThis.document?.querySelector?.<HTMLElement>('#dog-commands [data-action="address"]');
    if (!button) return;
    button.hidden = this.simDogs.length < 2 || !!this.training;
    button.textContent = this.addressed === null ? 'Both dogs' : this.dogNames[this.addressed];
  }

  /** Career dogs by name; Quick dogs by breed. */
  dogName(slot = 0): string { return this.dogNames[slot] ?? 'Dog'; }

  /** Is this world point in the rimrock, or too tight against it for a dog? */
  rockAtWorld(x: number, z: number): boolean {
    if (!this.hasSolids) return false;
    const at = this.worldToSim(x, z, { x: 0, y: 0 });
    return this.landscape.solidAtProperty(at.x, at.y, ROCK_MARGIN_YD);
  }

  /** The ground under a world point (moisture, vegetation, rock): what a
   * falling bird strikes and where a miss may set down. */
  surfaceAtWorld(x: number, z: number, out: GroundSample): GroundSample {
    return this.landscape.surfaceAtWorld(x, z, out);
  }

  /** Every cover patch of the covert, in world meters (axis-aligned). */
  coverPatches(): readonly WorldPatch[] {
    return this.patchesW;
  }

  /** Sim px -> world meters. Writes x/z into `out`, returns it. */
  simToWorld<T extends { x: number; z: number }>(sx: number, sy: number, out: T): T {
    return this.landscape.propertyToWorld(sx, sy, out);
  }

  /** World meters -> sim px. Writes x/y into `out`, returns it. */
  worldToSim(wx: number, wz: number, out: Vec2): Vec2 {
    return this.landscape.worldToProperty(wx, wz, out);
  }

  /** The sim dog's position in world meters. Writes into `out`. */
  dogWorld<T extends { x: number; z: number }>(out: T, slot = 0): T {
    const dog = this.dog(slot);
    return this.simToWorld(dog.pos.x, dog.pos.y, out);
  }

  /** Previous/current fixed snapshots interpolated for render presentation. */
  dogRenderWorld<T extends { x: number; z: number }>(alpha: number, out: T, slot = 0): T {
    const snapshot = this.dogSnapshots[slot];
    if (!snapshot) throw new Error(`hunt3d: dog snapshot ${slot} is not active`);
    const t = Math.max(0, Math.min(1, alpha));
    const sx = snapshot.prevX + (snapshot.currX - snapshot.prevX) * t;
    const sy = snapshot.prevY + (snapshot.currY - snapshot.prevY) * t;
    return this.simToWorld(sx, sy, out);
  }

  /** Heading shares position's fixed snapshots; wrap through the shorter turn. */
  dogRenderHeading(alpha: number, slot = 0): number {
    const snapshot = this.dogSnapshots[slot];
    if (!snapshot) throw new Error(`hunt3d: dog snapshot ${slot} is not active`);
    const delta = Math.atan2(Math.sin(snapshot.currHeading - snapshot.prevHeading), Math.cos(snapshot.currHeading - snapshot.prevHeading));
    return snapshot.prevHeading + delta * Math.max(0, Math.min(1, alpha));
  }

  /** Actual movement includes the weave around the dog's base scent heading. */
  dogRenderTravelHeading(alpha: number, slot = 0): number {
    const snapshot = this.dogSnapshots[slot];
    if (!snapshot) throw new Error(`hunt3d: dog snapshot ${slot} is not active`);
    const delta = Math.atan2(Math.sin(snapshot.currTravelHeading - snapshot.prevTravelHeading), Math.cos(snapshot.currTravelHeading - snapshot.prevTravelHeading));
    return snapshot.prevTravelHeading + delta * Math.max(0, Math.min(1, alpha));
  }

  /** Sim tick cost (ms): last / worst / mean. Capture prints these. */
  simMs(): { last: number; max: number; avg: number } {
    return {
      last: this.simMsLast,
      max: this.simMsMax,
      avg: this.simTicks > 0 ? this.simMsTotal / this.simTicks : 0,
    };
  }
}

/** An old dog in its named last season: the weeks left, or its last hunt. */
function lastSeasonLine(areaId: string, dogs: readonly (KennelDog | null)[]): string | null {
  const career = loadCareer(), dog = dogs.find(candidate => candidate && inLastSeason(career, candidate));
  if (!dog) return null;
  const left = SEASON_WEEKS - career.date.week;
  const cost = regionOfArea(areaId).id === career.homeRegionId ? HOME_HUNT_WEEKS : TRIP_HUNT_WEEKS;
  return left <= cost ? `${dog.name}'s last hunt` : `${dog.name}'s last season · ${left} weeks left`;
}
