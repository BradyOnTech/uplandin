/**
 * Presentation-only flight phrasing shared by every bird (birds lane).
 *
 * All motion here reads the authoritative flight clock and fixed-tick bank;
 * nothing moves the shot centre, the flight line or a hit test. The rules:
 *
 * - **Escape effort.** A flushed bird beats with a broader, deeper wing arc
 *   through its first half second and settles into its cruise cadence, at the
 *   species' shown wingbeat rate (birdIdentity.ts: never faster than a
 *   four-frame beat at 30 fps).
 * - **Wing folding and angle.** The outer hand folds aft on the upstroke
 *   (the recovery morph on every wing) and the wing pitches around its span
 *   through the beat, showing the pale underside on the drive and the darker
 *   upper surface on the return. On a set-wing glide the hand stays open and
 *   the wings hold a shallow dihedral.
 * - **Weight transfer and banking.** The launch carries a little extra
 *   nose-up attitude that levels as the burst fades. In a turn both wings
 *   receive the same roll offset, lowering the inside wing and lifting the
 *   outside wing into the bank; the tail fans with the turn as a rudder.
 */

export interface FieldWingBeat {
  /** Symmetric flap angle: positive raises both wings. */
  angle: number;
  /** 0..1 outer-hand recovery fold (1 folded on the upstroke). */
  recovery: number;
  /** Wing pitch around its span axis, radians. */
  twist: number;
  /** 0..1 launch effort envelope (1 at the flush, fading through the burst). */
  effort: number;
}

/** Set-wing glide dihedral; kept at the previous value for parity. */
export const GLIDE_DIHEDRAL = 0.16;
/** Wing pitch through the beat (radians): the leading edge tips down on the
 * drive and up on the recovery, so the under/upper colours alternate. */
export const WING_TWIST_RAD = 0.22;
/** Share of the body bank carried by the wing pair, lowering the inside wing
 * and lifting the outside wing. */
export const BANK_ROLL_COUPLING = 0.42;
/** Extra nose-up attitude through the launch burst (radians). */
export const BURST_LIFT_RAD = 0.10;
/** Recovery fold on the upstroke: the hand opens through the drive. */
export const RECOVERY_OPEN = -0.12;
export const RECOVERY_FOLDED = 0.80;

const smoothstep = (value: number, low: number, high: number): number => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

/** Wingbeat clock for the shared launch phrasing: the species' shown rate,
 * with no launch frequency boost to disturb the cadence order. */
export function fieldBirdWingPhase(seconds: number, hz: number, phaseOffset = 0): number {
  const time = Math.max(0, seconds), rate = Math.max(1, hz);
  return rate * time * Math.PI * 2 + phaseOffset;
}

/**
 * Write the launch-burst wingbeat for species without their own authored
 * phrasing into `out` (the pooled slot's preallocated pose scratch).
 * `seconds` is the interpolation clock; `phaseOffset` keeps a covey out of
 * unison. The angle and hand-fold timing match the pheasant's authored read:
 * a broad drive, a narrow folded return, and a decaying launch envelope.
 */
export function measureFieldBirdWingbeat(out: FieldWingBeat, seconds: number, hz: number, climb: number, phaseOffset = 0, timber = false): FieldWingBeat {
  const time = Math.max(0, seconds);
  const phase = fieldBirdWingPhase(time, hz, phaseOffset);
  const burst = Math.exp(-time / 0.55);
  out.angle = 0.05 + Math.sin(phase) * (0.58 + Math.max(0, climb) * 0.28 + burst * 0.28 + (timber ? 0.06 : 0));
  out.recovery = smoothstep(Math.cos(phase), RECOVERY_OPEN, RECOVERY_FOLDED);
  out.twist = wingTwist(phase);
  out.effort = burst;
  return out;
}

/** Allocating form for pure tests and previews; the flight loop uses
 * measureFieldBirdWingbeat with its slot scratch. */
export function fieldBirdWingbeat(seconds: number, hz: number, climb: number, phaseOffset = 0, timber = false): FieldWingBeat {
  return measureFieldBirdWingbeat({ angle: 0, recovery: 0, twist: 0, effort: 0 }, seconds, hz, climb, phaseOffset, timber);
}

/** Pitch around the wing's span from its beat phase. */
export function wingTwist(phase: number, strength = 1): number {
  return -WING_TWIST_RAD * Math.cos(phase) * strength;
}

/** The wing pair's local Z angles: symmetric flap plus a common roll offset
 * so a banked bird's inside wing sits lower and its outside wing lifts. */
export function coupledWingZ(angle: number, bank: number): { left: number; right: number } {
  const roll = bank * BANK_ROLL_COUPLING;
  return { left: -angle + roll, right: angle + roll };
}

/** Nose-up attitude of the launch burst, levelling as the drive fades. */
export function burstLiftRad(seconds: number, gliding: boolean): number {
  if (gliding) return 0;
  return BURST_LIFT_RAD * Math.exp(-Math.max(0, seconds) / 0.42);
}

/** Tail fan 0..1: open on the vertical jump, closing as the bird levels to a
 * glide, and spreading again as it banks through a turn. `airMs` is the
 * simulation clock in milliseconds, matching the other tail-fan curves. */
export function flightTailFan(airMs: number, gliding: boolean, bank: number): number {
  const turn = 0.26 * Math.min(1, Math.abs(bank) / 0.35);
  if (gliding) return Math.max(0, Math.min(1, 0.30 + turn));
  const climb = 0.14 + 0.86 * Math.exp(-Math.max(0, airMs) / 720);
  return Math.max(0, Math.min(1, climb + turn));
}
