import type { DogScentStage, DogState } from '../game/dog';
import type { AreaTrail } from '../game/areas';
import type { Vec2 } from '../game/types';
import { PROPERTY_PX_TO_M } from '../game/worldUnits';
import { dogRelativeBearing, dogWorkLabel, fieldCompassHeading, pointApproachCue } from './dogLocator';

/**
 * Rules-to-display for the live field kit. Pure functions only: no DOM,
 * storage, simulation writes or bird data. The HUD adapter paints these
 * values; tests pin the gear gating and priority order here.
 */

export interface HeadingView {
  cardinal: string;
  degrees: number;
  label: string;
  /** Screen rotation for a north-pointing dial needle (0 = up). */
  needleDeg: number;
  ariaLabel: string;
}

export function headingView(cameraYaw: number): HeadingView {
  const compass = fieldCompassHeading(cameraYaw);
  const label = `${compass.cardinal} ${String(compass.degrees).padStart(3, '0')}°`;
  const yawDegrees = cameraYaw * 180 / Math.PI;
  const needleDeg = ((yawDegrees % 360) + 360) % 360;
  return { ...compass, label, needleDeg, ariaLabel: `Heading ${label}` };
}

/** Screen rotation for an up-pointing wind arrow from the wind's world bearing. */
export function windArrowDeg(wind: number, cameraYaw: number): number {
  const degrees = dogRelativeBearing(Math.cos(wind), Math.sin(wind), cameraYaw) * 180 / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** Rotate the long way around only when it is genuinely shorter. */
export function nearestRotation(current: number, target: number): number {
  if (!Number.isFinite(current)) return target;
  const delta = ((target - current + 540) % 360) - 180;
  return current + delta;
}

export type HudAlert = '' | 'rise' | 'aim';

/** Rise or the raised gun clears the field kit; only the compact status stays. */
export function hudAlert(rise: boolean, mounted: boolean): HudAlert {
  return rise ? 'rise' : mounted ? 'aim' : '';
}

export interface LocatorDog {
  state: DogState;
  scentStage: DogScentStage;
  carryingBirdId: number | null;
  waitingForHandler?: boolean;
  searchAreaChecked?: boolean;
  /** A flushing dog: it gives no point. */
  flusher?: boolean;
  raptorDuty?: 'guarding' | 'approaching' | null;
}

export interface LocatorView {
  visible: boolean;
  beeperOnly: boolean;
  onPoint: boolean;
  status: string;
  distance: string;
  angleDeg: number | null;
}

/**
 * Gear contract: Bell (0) never gets a visual locator. Beeper (1) appears only
 * for a finished point, with neither bearing nor distance. GPS (2) and GPS+map
 * (3) carry work, range and bearing. No information crosses tiers.
 */
export function locatorView(input: {
  tier: number;
  dog?: LocatorDog | null;
  areaId?: string;
  rangeM?: number;
  bearingRad?: number;
}): LocatorView {
  const { tier, dog } = input;
  if (!dog || tier < 2) {
    if (tier === 1 && dog?.state === 'pointing') return {
      visible: true, beeperOnly: true, onPoint: true, status: 'BEEPER · ON POINT', distance: '', angleDeg: null,
    };
    return { visible: false, beeperOnly: tier === 1, onPoint: false, status: '', distance: '', angleDeg: null };
  }
  const status = dog.raptorDuty === 'guarding' ? 'DOG GUARDING HAWK'
    : dog.raptorDuty === 'approaching' ? 'DOG GOING TO HAWK'
      : dogWorkLabel(dog, input.areaId ?? '');
  const rangeM = Number.isFinite(input.rangeM) ? Math.max(0, input.rangeM ?? 0) : 0;
  const bearing = Number.isFinite(input.bearingRad) ? input.bearingRad ?? 0 : 0;
  return {
    visible: true,
    beeperOnly: false,
    onPoint: dog.state === 'pointing',
    status,
    distance: `${Math.round(rangeM / .9144)} YD`,
    angleDeg: Math.round(bearing * 180 / Math.PI),
  };
}

export interface TallyInput {
  training?: { round: number; roundCount: number } | null;
  falconry?: { recovered: number; flights: number; catches: number } | null;
  retrieved: number;
  downOnGround: number;
  shells: number;
  capacity: number;
}

/** Exact tally copy shared by live field, tests and QA selectors. When the
 * status line already carries the shell count, pass showShells=false so the
 * HUD keeps one count. */
export function hudTally(i: TallyInput, showShells = true): string {
  if (i.training) return `TRAINING · REP ${i.training.round}/${i.training.roundCount}`;
  if (i.falconry) return `Bag ${i.falconry.recovered} · Flights ${i.falconry.flights} · Catches ${i.falconry.catches}`;
  // Only what there is to say: an empty bag and no birds down go without saying.
  return [i.retrieved > 0 && `Bag ${i.retrieved}`, i.downOnGround > 0 && `Down ${i.downOnGround}`,
    showShells && `Shells ${i.shells}/${i.capacity}`].filter(Boolean).join(' · ');
}

export interface PhaseInput {
  training?: { drill?: string; rise?: boolean } | null;
  falconry?: { phase?: string; canEnd?: boolean } | null;
  rise: boolean;
  riseLabel: string | null;
  reloading: boolean;
  shells: number;
  capacity: number;
  dog?: LocatorDog | null;
  rangeM: number;
  running: boolean;
  tier: number;
  areaId: string;
  touch: boolean;
  trackingCue: string | null;
  deliveryNotice: boolean;
  doubles: number;
  /** The dog is within handoff reach; the locator is hidden for the handoff beat. */
  handoff?: boolean;
  /** A visible guide line already carries the empty-gun reload prompt. */
  reloadCoach?: boolean;
}

function sentenceCase(text: string): string {
  const trimmed = text.trim().toLowerCase();
  return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : '';
}

/** A phase action is the part after the dog state: "DOG CLOSING · CLOSE THE GAP"
 * becomes "Close the gap". A cue with no action adds nothing to the locator. */
function cueAction(cue: string | null): string {
  if (!cue) return '';
  const separator = cue.indexOf('·');
  if (separator < 0) return '';
  return sentenceCase(cue.slice(separator + 1));
}

function risePhaseLabel(label: string | null): string {
  return sentenceCase((label ?? 'BIRD FLUSH').replace(/covey rise/i, 'covey up'));
}

/** Whether the locator already speaks the dog's state for this kit. Bell (0)
 * never does; Beeper (1) only on a point; GPS (2+) always. */
function locatorOwnsDogState(i: PhaseInput): boolean {
  if (!i.dog) return false;
  if (i.tier >= 2) return true;
  return i.tier === 1 && i.dog.state === 'pointing';
}

/** The dog-work branch either returns an action the locator does not say, or
 * an empty phase line because the locator owns that state. */
function dogWorkPhase(i: PhaseInput): string | null {
  const dog = i.dog;
  if (!dog) return null;
  if (i.tier === 1 && dog.state === 'pointing') return '';
  if (i.tier < 2) return null;
  if (dog.state === 'whoa') return i.touch ? 'Hunt on to release' : 'X hunt on · Q whistle in';
  if (dog.state === 'seeking') return '';
  if (dog.state === 'retrieving') {
    if (dog.carryingBirdId === null) return '';
    return i.handoff ? 'Dog returning with bird' : '';
  }
  if (dog.state === 'pointing') return cueAction(pointApproachCue(i.rangeM, i.running, i.areaId));
  if (dog.state === 'tracking') {
    const action = cueAction(i.trackingCue);
    return action || null;
  }
  return null;
}

/**
 * One quiet state line, highest priority first: practice/ hawk duties, reload,
 * rise, gear-permitted dog work, delivery, empty gun, doubles, then hunting.
 * Bell-only (tier 0) never reports point, scent or recovery work it cannot
 * hear; beeper (tier 1) reports only the point it sounds. When the locator is
 * visible it owns the dog's state, so the status line carries only an action
 * the locator does not say, and stays empty when there is nothing to add.
 * When a visible guide line carries the reload prompt (reloadCoach), the
 * empty-gun fallback stays silent so the strip does not repeat the instruction.
 */
export function hudPhase(i: PhaseInput): string {
  if (i.training?.drill === 'honoring') return 'MENTOR ON POINT · HOLD YOUR DOG’S BACK';
  if (i.training?.rise) return 'PRACTICE BIRD RISE · KEEP THE DOG STEADY';
  const hawk = i.falconry;
  if (hawk) {
    if (hawk.phase === 'fist') return i.dog?.state === 'pointing' ? 'DOG ON POINT · WALK IN FOR THE FLUSH'
      : i.dog?.state === 'heel' ? 'HAWK ON FIST · Q SENDS DOG HUNTING' : 'HAWK ON FIST · WORKING COVER';
    if (hawk.phase === 'on-quarry' || hawk.phase === 'settling') return 'HAWK HAS QUARRY · WALK IN';
    if (hawk.phase === 'picking-up') return 'PICKING UP ONTO THE FIST';
    if (hawk.phase === 'returning') return 'HAWK RETURNING';
    return 'GOSHAWK IN PURSUIT';
  }
  if (i.reloading) return `Reloading · ${i.shells}/${i.capacity}`;
  if (i.rise) return `${risePhaseLabel(i.riseLabel)} · ${i.shells}/${i.capacity}${i.shells === 0 ? (i.touch ? ' · reload' : ' · R reload') : ''}`;
  const dogPhase = dogWorkPhase(i);
  if (dogPhase !== null) return dogPhase;
  if (i.deliveryNotice) return 'Bird brought to hand';
  if (i.shells === 0 && !i.reloadCoach) return `Shells 0/${i.capacity} · ${i.touch ? 'reload' : 'R reload'}`;
  if (i.doubles > 0) return `${i.doubles} double${i.doubles > 1 ? 's' : ''} · hunting`;
  return locatorOwnsDogState(i) ? '' : 'Hunting';
}

/** Whether the status line itself carries the shell count, mirroring
 * hudPhase's priority so the live HUD can keep exactly one count visible. */
export function hudPhaseCarriesShells(i: PhaseInput): boolean {
  if (i.training?.drill === 'honoring') return false;
  if (i.training?.rise) return false;
  if (i.falconry) return false;
  if (i.reloading) return true;
  if (i.rise) return true;
  if (dogWorkPhase(i) !== null) return false;
  if (i.deliveryNotice) return false;
  return i.shells === 0 && !i.reloadCoach;
}

/** Carrying a recovered bird to hand: keep only the partner line and phase. */
export function hudHandoff(dog?: { state: DogState; carryingBirdId: number | null } | null): boolean {
  return !!dog && dog.state === 'retrieving' && dog.carryingBirdId !== null;
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 1e-6 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0;
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

/** Distance in metres from a property position to the nearest public trail. */
export function nearestPublicTrailM(trails: readonly AreaTrail[], propertyPoint: Vec2): number {
  let nearest = Infinity;
  for (const trail of trails) {
    for (let index = 1; index < trail.points.length; index++) {
      nearest = Math.min(nearest, distanceToSegment(propertyPoint, trail.points[index - 1], trail.points[index]));
    }
  }
  return Number.isFinite(nearest) ? nearest * PROPERTY_PX_TO_M : Infinity;
}
