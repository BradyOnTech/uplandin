import { clamp, mulberry32 } from './math';
import { huntStreamSeed } from './huntSeed';
import type { HuntState } from './state';
import { windMults, type WindStrength } from './wind';

/**
 * A passing front: a forecasted wind turn inside an ordinary hunt. The day's
 * wind direction and strength stay in HuntState.wind / windStrength; this
 * record only carries the schedule and the active-field clock that drives it.
 * It is rolled from its own seed stream so birds, weather and the opening
 * wind stay exactly as they were.
 */
export const WIND_FRONT_STREAM = 0x66726f6e;
export const WIND_FRONT_CHANCE = 0.35;
export const WIND_FRONT_MIN_TURNS_AT_MS = 150_000;
export const WIND_FRONT_MAX_TURNS_AT_MS = 300_000;
export const WIND_FRONT_DURATION_MS = 45_000;
const WIND_FRONT_MIN_TURN_DEG = 75;
const WIND_FRONT_MAX_TURN_DEG = 135;
const TAU = Math.PI * 2;
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export interface WindFront {
  /** Direction the wind blows toward when the hunt opens, radians. */
  fromAngle: number;
  /** Direction the wind blows toward once the turn settles, radians. */
  toAngle: number;
  fromStrength: WindStrength;
  toStrength: WindStrength;
  /** Active field time, in ms, when the turn begins. */
  turnsAtMs: number;
  /** Duration of the eased direction change, in ms. */
  durationMs: number;
  /** Active field time advanced only by the shared hunt tick. */
  elapsedMs: number;
}

export type WindFrontPhase = 'waiting' | 'turning' | 'settled';

export interface WindFrontStatus {
  phase: WindFrontPhase;
  /** Time until the turn begins (waiting) or settles (turning); 0 once settled. */
  remainingMs: number;
  /** Current wind direction, eased through the turn. */
  angle: number;
  /** Current wind strength. */
  strength: WindStrength;
}

export function normalizeAngle(angle: number): number {
  const value = Number.isFinite(angle) ? angle : 0;
  return ((value % TAU) + TAU) % TAU;
}

/** Shortest signed arc from one direction to another, in (-PI, PI]. */
export function shortestAngleDelta(fromAngle: number, toAngle: number): number {
  let delta = normalizeAngle(toAngle) - normalizeAngle(fromAngle);
  if (delta > Math.PI) delta -= TAU;
  if (delta <= -Math.PI) delta += TAU;
  return delta;
}

function strongerStrength(strength: WindStrength): WindStrength {
  return strength === 'calm' ? 'breezy' : strength === 'breezy' ? 'strong' : 'strong';
}

/**
 * Roll one eligible day's front. The first draw decides whether the day turns,
 * so the roll is a minority of days and fully reproducible from the hunt seed.
 */
export function rollWindFront(seed: number, fromAngle: number, fromStrength: WindStrength): WindFront | null {
  const rng = mulberry32(huntStreamSeed(seed >>> 0, WIND_FRONT_STREAM));
  if (rng() >= WIND_FRONT_CHANCE) return null;
  const turnDeg = WIND_FRONT_MIN_TURN_DEG + rng() * (WIND_FRONT_MAX_TURN_DEG - WIND_FRONT_MIN_TURN_DEG);
  const sign = rng() < 0.5 ? -1 : 1;
  const delayMs = Math.round((WIND_FRONT_MIN_TURNS_AT_MS
    + rng() * (WIND_FRONT_MAX_TURNS_AT_MS - WIND_FRONT_MIN_TURNS_AT_MS)) / 1000) * 1000;
  const from = normalizeAngle(fromAngle);
  return {
    fromAngle: from,
    toAngle: normalizeAngle(from + sign * turnDeg * Math.PI / 180),
    fromStrength,
    toStrength: strongerStrength(fromStrength),
    turnsAtMs: delayMs,
    durationMs: WIND_FRONT_DURATION_MS,
    elapsedMs: 0,
  };
}

function windFrontAngleAt(front: WindFront, elapsedMs: number): number {
  const duration = Math.max(0, front.durationMs);
  const turnMs = elapsedMs - front.turnsAtMs;
  const progress = duration <= 0 ? 1 : clamp(turnMs / duration, 0, 1);
  if (progress >= 1) return normalizeAngle(front.toAngle);
  const eased = progress * progress * (3 - 2 * progress);
  return normalizeAngle(front.fromAngle + shortestAngleDelta(front.fromAngle, front.toAngle) * eased);
}

/** Snapshot of the front at an active-field time; no wall clock or RNG. */
export function windFrontStatus(front: WindFront, elapsedMs: number = front.elapsedMs): WindFrontStatus {
  const elapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  if (elapsed < front.turnsAtMs) {
    return { phase: 'waiting', remainingMs: front.turnsAtMs - elapsed, angle: normalizeAngle(front.fromAngle), strength: front.fromStrength };
  }
  const turnMs = elapsed - front.turnsAtMs;
  const duration = Math.max(0, front.durationMs);
  const progress = duration <= 0 ? 1 : clamp(turnMs / duration, 0, 1);
  if (progress >= 1) return { phase: 'settled', remainingMs: 0, angle: normalizeAngle(front.toAngle), strength: front.toStrength };
  return { phase: 'turning', remainingMs: Math.max(0, duration - turnMs), angle: windFrontAngleAt(front, elapsed), strength: front.toStrength };
}

/** True only on the tick that crosses a real strength change; lets the
 * simulation avoid building a held-bird set on every other fixed tick. */
export function windFrontStrengthChangeDue(front: WindFront, dtMs: number): boolean {
  if (front.fromStrength === front.toStrength) return false;
  const step = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
  if (step <= 0) return false;
  const previous = Number.isFinite(front.elapsedMs) ? Math.max(0, front.elapsedMs) : 0;
  return previous < front.turnsAtMs && previous + step >= front.turnsAtMs;
}

const EMPTY_HELD: ReadonlySet<number> = new Set();

/**
 * Advance one active simulation tick. The turn starts once, easing direction
 * over durationMs. When strength rises, hidden birds that are not currently
 * held on point take the same wind-nerve ratio as the spawn rule, once; no
 * bird is rerolled, moved, flushed or charged again on later ticks.
 */
export function advanceWindFront(hunt: HuntState, dtMs: number, heldBirdIds: ReadonlySet<number> = EMPTY_HELD): void {
  const front = hunt.windFront;
  if (!front || hunt.fieldSessionEnded) return;
  const step = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
  if (step <= 0) return;
  const previous = Number.isFinite(front.elapsedMs) ? Math.max(0, front.elapsedMs) : 0;
  const elapsed = previous + step;
  front.elapsedMs = elapsed;
  if (elapsed < front.turnsAtMs) return;
  if (previous < front.turnsAtMs) {
    if (front.fromStrength !== front.toStrength) {
      const ratio = windMults(front.toStrength).nerve / windMults(front.fromStrength).nerve;
      if (Number.isFinite(ratio) && ratio > 0) {
        for (const bird of hunt.birds) {
          if (bird.state !== 'hidden' || heldBirdIds.has(bird.id)) continue;
          if (Number.isFinite(bird.nerveMs) && bird.nerveMs > 0) bird.nerveMs *= ratio;
        }
      }
    }
  }
  hunt.windStrength = front.toStrength;
  const duration = Math.max(0, front.durationMs);
  hunt.wind = duration <= 0 || elapsed - front.turnsAtMs >= duration
    ? normalizeAngle(front.toAngle)
    : windFrontAngleAt(front, elapsed);
}

export function formatWindClock(ms: number): string {
  const total = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Compass bearing the wind blows toward, matching the survey map and HUD. */
export function windTowardCardinal(angle: number): string {
  const yaw = -angle - Math.PI / 2;
  const degrees = ((Math.round(-yaw * 180 / Math.PI) % 360) + 360) % 360;
  return CARDINALS[Math.round(degrees / 45) % CARDINALS.length];
}

export interface WindFrontHudView {
  text: string;
  title: string;
}

/** One status read for both the HUD wind text and its tooltip; null keeps the steady day. */
export function windFrontHudView(front: WindFront | undefined, elapsedMs: number, strength: WindStrength): WindFrontHudView | null {
  if (!front) return null;
  const status = windFrontStatus(front, elapsedMs);
  if (status.phase === 'settled') return null;
  if (status.phase === 'waiting') {
    const from = windTowardCardinal(front.fromAngle);
    const to = windTowardCardinal(front.toAngle);
    const clock = formatWindClock(status.remainingMs);
    const rising = front.toStrength !== front.fromStrength ? ` and rising to ${front.toStrength}` : '';
    return {
      text: `${strength.toUpperCase()} · ${to} ${clock}`,
      title: `Wind toward ${from} · ${strength}; turns ${to}${rising} in ${clock}`,
    };
  }
  const to = windTowardCardinal(front.toAngle);
  return { text: `TURNING ${to}`, title: `Wind turning toward ${to} · ${status.strength}` };
}

/** Survey map wind reading; steady days retain their exact existing wording. */
export function windMapText(state: Pick<HuntState, 'wind' | 'windStrength' | 'windFront'>): string {
  const base = `Wind toward ${windTowardCardinal(state.wind)} · ${state.windStrength}`;
  const front = state.windFront;
  if (!front) return base;
  const status = windFrontStatus(front, front.elapsedMs);
  if (status.phase === 'settled') return base;
  const to = windTowardCardinal(front.toAngle);
  if (status.phase === 'turning') return `Wind turning toward ${to} · ${status.strength}`;
  const rising = front.toStrength !== front.fromStrength ? `, ${front.toStrength}` : '';
  return `${base} · turns ${to}${rising} in ${formatWindClock(status.remainingMs)}`;
}
