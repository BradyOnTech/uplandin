import type { AreaConfig } from './areas';
import type { Bird } from './birds';
import { scentRange, type Dog } from './dog';
import type { Rect } from './field';
import type { HuntChallenge } from './huntChallenge';
import type { HuntSimulationEvent } from './huntSimulation';
import { huntHabitatAffinity, huntingDoctrine } from './huntDoctrine';
import type { GroundSample, LandscapeModel } from './landscape';
import { clamp, dist } from './math';
import type { RNG, Vec2 } from './types';

/**
 * Keeps a hunt from turning into a walk.
 *
 * A ground holds about ten coveys over two hundred acres, and a hunter can
 * walk a long way between them: in simulated hunts on Cattail Coverts the
 * first bird took five minutes on average, and some hunters met none in eight.
 * More birds is not the answer (the field would feel stocked). Instead, when
 * a hunt has gone quiet, one covey nobody has seen or winded, a long way off,
 * is living in the cover the hunter is walking toward instead. The day's
 * birds are the same birds; the dog still has to find them, the hunter still
 * has to walk in, and once the ground is hunted out it is hunted out.
 */

/** Seconds of quiet hunting before a covey is brought in: at the start, and between finds. */
interface Quiet { first: number; between: number }
const QUIET: Record<'quick' | 'career', Quiet> = { quick: { first: 12, between: 45 }, career: { first: 40, between: 80 } };
const CHALLENGE: Record<HuntChallenge, number> = { relaxed: .8, balanced: 1, wild: 1.6, loaded: .6 };
/** A flushing dog works at the hunter's feet and finds fewer birds than a pointing dog. */
const FLUSHER_QUIET = 1.8;
/** Between tries, and before a covey the hunter turned away from may be moved again (s). */
const RETRY_S = 1, AGAIN_S = 22;

/** Property yards. A covey comes no nearer the hunter than this, or farther. */
const NEAR = 46, FAR = 74, FARTHEST = 105;
/** Due this long (s) with no good cover close ahead, farther cover will do. */
const SETTLE_S = 8;
/** And due this long (s), poorer ground will do, still dry and off the rock: bare
 * slopes and big flats hold a bird now and then, and nobody should cross one for minutes. */
const POOR_S = 20, POOR_LIVABLE = .06;
/** Nor this near a dog: it should wind the birds, not find them underfoot. */
const DOG_CLEAR = 32;
/** Only a covey this far from the hunter, and from every dog, is moved. */
const UNSEEN = 115, UNWINDED = 85;
const TRIES = 60;
/** What a yard off the hunter's line costs: a dog quarters a strip, and passes what lies wide of it. */
const OFF_LINE = .9;
/** Half the ground a covey sits on in the open, and how good that ground must be. */
const OPEN_SIT = 7, LIVABLE = .2;
/** The hunter's course is where he has been heading over about this long (s). */
const COURSE_S = 6;
const STILL_S = 6;

export interface PaceInput {
  hunter: Vec2;
  birds: Bird[];
  dogs: readonly Dog[];
  /** The way the wind blows toward. */
  wind: number;
  events: readonly HuntSimulationEvent[];
  /** Hidden birds the hunter can see just now: never moved. */
  watched?: readonly number[];
}

export class EncounterPace {
  private quietS: number;
  private retryS = 0;
  private readonly quiet: Quiet;
  private readonly last: Vec2 = { x: NaN, y: NaN };
  private readonly course: Vec2 = { x: 0, y: 0 };
  private stillS = 0;
  private readonly surface: GroundSample = { height: 0, slope: 0, gradeX: 0, gradeZ: 0, rockiness: 0, vegetation: 0, moisture: 0 };
  /** Coveys brought in this hunt, for tests and review. */
  moved = 0;

  constructor(private readonly landscape: LandscapeModel, kind: 'quick' | 'career', challenge: HuntChallenge, private readonly rng: RNG) {
    const scale = CHALLENGE[challenge];
    this.quiet = { first: QUIET[kind].first * scale, between: QUIET[kind].between * scale };
    this.quietS = this.quiet.between - this.quiet.first;
  }

  update(dtMs: number, input: PaceInput): void {
    const dt = dtMs / 1000, { hunter, dogs, events } = input;
    if (!Number.isNaN(this.last.x)) {
      const dx = hunter.x - this.last.x, dy = hunter.y - this.last.y, k = 1 - Math.exp(-dt / COURSE_S);
      this.stillS = Math.hypot(dx, dy) > .01 ? 0 : this.stillS + dt;
      this.course.x += (dx / dt - this.course.x) * k; this.course.y += (dy / dt - this.course.y) * k;
    }
    this.last.x = hunter.x; this.last.y = hunter.y;
    if (events.some(event => event.type === 'covey-flushed' || event.type === 'dog-pointed' || event.type === 'bird-retrieved')) { this.quietS = 0; return; }
    // Scent, a point, a fall or a retrieve is the hunt happening; standing still is the hunter's choice.
    if (dogs.some(dog => dog.state !== 'quartering' && dog.state !== 'heel' && dog.state !== 'whoa')) return;
    if (this.stillS > STILL_S) return;
    this.quietS += dt * (dogs.some(dog => !dog.flusher) ? 1 : 1 / FLUSHER_QUIET);
    if (this.quietS < this.quiet.between || (this.retryS -= dt) > 0) return;
    this.retryS = RETRY_S;
    if (this.bringOne(input)) { this.quietS = this.quiet.between - AGAIN_S; this.moved++; }
  }

  private bringOne(input: PaceInput): boolean {
    const { hunter, dogs } = input, covey = this.farCovey(input);
    if (!covey) return false;
    const speed = Math.hypot(this.course.x, this.course.y);
    if (speed < .15) return false;
    const spot = this.spotAhead(hunter, Math.atan2(this.course.y, this.course.x), dogs, input.wind, this.quietS - this.quiet.between);
    if (!spot) return false;
    const cx = covey.reduce((sum, bird) => sum + bird.pos.x, 0) / covey.length, cy = covey.reduce((sum, bird) => sum + bird.pos.y, 0) / covey.length;
    const { patch } = spot, inset = Math.min(4, patch.w * .24, patch.h * .24);
    for (const bird of covey) {
      bird.pos.x = clamp(spot.at.x + bird.pos.x - cx, patch.x + inset, patch.x + patch.w - inset);
      bird.pos.y = clamp(spot.at.y + bird.pos.y - cy, patch.y + inset, patch.y + patch.h - inset);
    }
    return true;
  }

  /** Stubble, a fence edge or open bunchgrass: dry ground its birds use, though no
   * mapped block of cover stands there. */
  private livable(at: Vec2, least: number): boolean {
    const ground = this.landscape.surfaceAtProperty(at.x, at.y, this.surface);
    return ground.moisture < .45 && huntHabitatAffinity(huntingDoctrine(this.landscape.area.id), ground) > least;
  }

  /** The covey least likely to be met where it is: whole, unseen and unwinded. */
  private farCovey({ hunter, birds, dogs, watched }: PaceInput): Bird[] | null {
    const coveys = new Map<number, Bird[]>(), broken = new Set<number>();
    for (const bird of birds) {
      // Birds a hunter marked down or left behind stay where he believes they are.
      if (bird.state !== 'hidden' || bird.single || bird.heldSingle || bird.circled || watched?.includes(bird.id)) { broken.add(bird.coveyId); continue; }
      const covey = coveys.get(bird.coveyId);
      if (covey) covey.push(bird); else coveys.set(bird.coveyId, [bird]);
    }
    let best: Bird[] | null = null, bestScore = -Infinity;
    for (const [id, covey] of coveys) {
      if (broken.has(id)) continue;
      const away = Math.min(...covey.map(bird => dist(bird.pos, hunter)));
      if (away < UNSEEN || covey.some(bird => dogs.some(dog => dog.workingBirdId === bird.id || dist(dog.pos, bird.pos) < UNWINDED))) continue;
      // The farther the better, but not always the farthest: a mixed ground should show its mix.
      const score = Math.min(away, 500) + this.rng() * 400;
      if (score > bestScore) { best = covey; bestScore = score; }
    }
    return best;
  }

  /** Good cover in the way he is going, on the dog's upwind side when there is a choice. */
  private spotAhead(hunter: Vec2, course: number, dogs: readonly Dog[], wind: number, overdueS: number): { at: Vec2; patch: Rect } | null {
    const { area } = this.landscape, { world } = area, settle = overdueS > SETTLE_S, least = overdueS > POOR_S ? POOR_LIVABLE : LIVABLE;
    for (const [spread, far] of [[.6, FAR], [1.1, FAR], ...(settle ? [[1.5, FARTHEST], [2.4, FAR]] as const : [])] as const) {
      let best: { at: Vec2; patch: Rect } | null = null, bestScore = -Infinity;
      for (let i = 0; i < TRIES; i++) {
        const angle = course + (this.rng() - .5) * 2 * spread, reach = NEAR + this.rng() * (far - NEAR);
        const at = { x: hunter.x + Math.cos(angle) * reach, y: hunter.y + Math.sin(angle) * reach };
        if (at.x < world.x + 12 || at.y < world.y + 12 || at.x > world.x + world.w - 12 || at.y > world.y + world.h - 12) continue;
        const patch = coverAt(area, at) ?? (settle && this.livable(at, least) ? { x: at.x - OPEN_SIT, y: at.y - OPEN_SIT, w: OPEN_SIT * 2, h: OPEN_SIT * 2 } : null);
        if (!patch || this.landscape.solidAtProperty(at.x, at.y, 1.5)) continue;
        if (area.dropPoints.some(drop => dist(drop.position, at) < drop.safetyRadius + 8)) continue;
        if (dogs.some(dog => dist(dog.pos, at) < DOG_CLEAR)) continue;
        const lead = dogs[0].pos, scent = scentRange(wind, at.x - lead.x, at.y - lead.y);
        // Walking with the wind the birds ahead are downwind, and a dog only winds
        // them by crossing close: then they lie nearer, and nearer his line.
        const score = scent * .5 - Math.abs(Math.sin(angle - course)) * reach * OFF_LINE - reach * .35 + this.rng() * 12 + (patch.w > OPEN_SIT * 2 ? 15 : 0);
        if (score > bestScore) { best = { at, patch }; bestScore = score; }
      }
      if (best) return best;
    }
    return null;
  }
}

function coverAt(area: AreaConfig, at: Vec2): Rect | null {
  for (const patch of area.patches) if (at.x > patch.x + 2 && at.y > patch.y + 2 && at.x < patch.x + patch.w - 2 && at.y < patch.y + patch.h - 2) return patch;
  return null;
}
