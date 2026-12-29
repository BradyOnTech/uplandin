/**
 * Quiet breathing and post-run recovery for the live dog rig. The shared
 * hunt still owns every decision and movement; this only lets the chest rise
 * under effort and settle afterward. Deterministic, allocation-free, and
 * deliberately restrained so a locked point stays still while the body
 * breathes and a hard cast leaves a brief pant that settles on its own.
 */
export const VITALITY = {
  /** Breaths per second at rest (about 20/min). */
  restBreathHz: .33,
  /** Additional breaths per second at full exertion. */
  effortBreathHz: 1.52,
  /** Torso rise/fall at rest and at full exertion (m). */
  restHeaveM: .0017,
  maxHeaveM: .0052,
  /** How far the flanks fill at rest and at full exertion (m). */
  restFlankM: .0024,
  maxFlankM: .0085,
  /** Fraction of the heave kept while the dog is travelling. */
  movingHeave: .16,
  /** Fraction kept under prefers-reduced-motion. */
  reducedHeave: .45,
  /** Rate (1/s) at which effort builds while running and decays after stopping. */
  effortRise: 1.35,
  effortFall: .38,
  /** Jaw opening at a tired point (rad), before the soft pant oscillator. */
  pantRad: .045,
} as const;

const TAU = Math.PI * 2;

export class GeneratedVitality {
  /** 0 at rest, rising toward 1 at a sustained run and decaying after stopping. */
  exertion = 0;
  /** Signed torso heave (m). Apply before the foot solve so planted paws stay put. */
  heave = 0;
  /** How far the flanks stand out with the breath (m); the coat's shader reads it. */
  flank = 0;
  /** Small jaw opening (rad) for a dog still catching its breath on a point. */
  pant = 0;
  /** Breath phase in radians (wrapped). */
  phase = 0;
  private pantPhase = 0;

  reset(): void {
    this.exertion = 0; this.heave = 0; this.flank = 0; this.pant = 0; this.phase = 0; this.pantPhase = 0;
  }

  /**
   * Advance vital signs for one rendered step. No object is created and no
   * state outside this instance is read. `point` is the live point presence
   * (0..1); panting is tied to standing on a point so a moving dog never
   * flaps its jaw through a carry. Reduced motion lowers the heave and turns
   * the jaw extra off.
   */
  update(dt: number, speed: number, moving: boolean, reset: boolean,
    reducedMotion = false, point = 0): void {
    if (reset) this.reset();
    const seconds = Math.max(0, dt);
    if (seconds === 0) return;
    // A dog moving through cover builds exertion with actual pace; after it
    // stops, effort decays over several seconds instead of switching off.
    const target = moving ? Math.min(1, Math.max(0, (speed - .25) / 5)) : 0;
    const rate = target > this.exertion ? VITALITY.effortRise : VITALITY.effortFall;
    this.exertion += (target - this.exertion) * (1 - Math.exp(-seconds * rate));
    if (this.exertion < .0005) this.exertion = 0;
    const effort = Math.pow(this.exertion, 1.05);
    this.phase += seconds * TAU * (VITALITY.restBreathHz + VITALITY.effortBreathHz * effort);
    if (this.phase >= TAU) this.phase -= Math.floor(this.phase / TAU) * TAU;
    this.pantPhase += seconds * TAU * (1.05 + 1.45 * effort);
    if (this.pantPhase >= TAU) this.pantPhase -= Math.floor(this.pantPhase / TAU) * TAU;
    const amplitude = (VITALITY.restHeaveM + (VITALITY.maxHeaveM - VITALITY.restHeaveM) * effort)
      * (moving ? VITALITY.movingHeave : 1) * (reducedMotion ? VITALITY.reducedHeave : 1);
    this.heave = Math.sin(this.phase) * amplitude;
    // The flanks go on working through a run, where the stride hides them, and are plainest as it pulls up.
    this.flank = Math.sin(this.phase + .4) * (VITALITY.restFlankM + (VITALITY.maxFlankM - VITALITY.restFlankM) * effort) * (moving ? .6 : 1) * (reducedMotion ? VITALITY.reducedHeave : 1);
    // Panting belongs to a stationary, steady point after real exertion. It
    // stays quieter than the breath and closes as effort decays.
    const steady = reducedMotion ? 0 : Math.min(1, Math.max(0, point));
    this.pant = steady * effort * VITALITY.pantRad * (.6 + .4 * Math.sin(this.pantPhase));
  }
}
