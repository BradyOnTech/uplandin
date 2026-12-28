/**
 * Keeping a phone smooth and cool. Two small governors with no renderer in
 * them, so both can be tested against pretend phones:
 *
 * `FrameCap` draws at most about sixty frames a second. A 120 Hz screen would
 * otherwise ask for twice the work, and turn it into heat.
 *
 * `ResolutionGovernor` trades sharpness for smoothness, and only when that is
 * a trade the phone can make. It takes a step down when frames run late, a
 * step back up once they have been on time for a good while, and undoes the
 * lot when fewer pixels bring no more frames: a phone in low-power mode is
 * held at thirty by its browser, and one short of processor time gains
 * nothing from a softer picture.
 */

/** Screens faster than this (ms a refresh) are drawn every other refresh. */
const FAST_REFRESH_MS = 9.5;

export class FrameCap {
  private last = -1;
  private refresh = 1000 / 60;
  private skipped = false;
  /** True when this refresh should pass without a frame. */
  skip(now: number): boolean {
    const interval = this.last < 0 ? 0 : now - this.last;
    this.last = now;
    if (interval > 0 && interval < 50) this.refresh += (interval - this.refresh) * .06;
    this.skipped = !this.skipped && this.refresh < FAST_REFRESH_MS && interval < FAST_REFRESH_MS + 2;
    return this.skipped;
  }
}

/** Shares of the tier's full resolution along each side. The last is about
 * one drawn pixel to a CSS pixel on a phone held sideways. */
export const SCALE_STEPS = [1, .9, .8, .7, .62] as const;
/** A window's mean frame above this is late for sixty a second. */
export const LATE_MS = 18;
const ON_TIME_MS = 17.2;
const WINDOW_MS = 1500;
/** Longer than this is a hitch (loading, a compile), not the phone's pace. */
const HITCH_MS = 100;
/** Fewer pixels must buy at least this much, or they are given back. */
const WORTH_IT = .92;

export class ResolutionGovernor {
  private step = 0;
  private sum = 0;
  private frames = 0;
  private late = 0;
  private easy = 0;
  /** Windows to wait on time before trying a step up; trebles on a failure. */
  private patience = 8;
  private rest = 0;
  private restFor = 40;
  /** The step and pace this descent began from, while it is still on trial. */
  private descent: { step: number; pace: number } | null = null;
  private climbed = 0;
  private settling = true;

  get scale(): number { return SCALE_STEPS[this.step]; }

  /** A pause or a hidden tab: what was measured no longer joins up. */
  breakContinuity(): void { this.sum = this.frames = 0; this.settling = true; }

  /** Feed one frame's interval; returns the new scale when it changes. */
  record(interval: number): number | null {
    if (!(interval > 0) || interval > HITCH_MS) return null;
    this.sum += interval; this.frames++;
    if (this.sum < WINDOW_MS || this.frames < 15) return null;
    const pace = this.sum / this.frames;
    this.sum = this.frames = 0;
    // The first window after a change or a pause carries its own hiccups.
    if (this.settling) { this.settling = false; return null; }
    return this.judge(pace);
  }

  private judge(pace: number): number | null {
    if (this.climbed > 0) this.climbed--;
    if (this.rest > 0) { this.rest--; return null; }
    if (pace > LATE_MS) {
      this.easy = 0;
      // One late window is enough to undo a step up just taken.
      if (++this.late < 2 && !this.descent && this.climbed === 0) return null;
      this.late = 0;
      if (this.climbed > 0) { this.patience = Math.min(128, this.patience * 3); this.climbed = 0; }
      if (!this.descent) this.descent = { step: this.step, pace };
      if (this.step < SCALE_STEPS.length - 1) return this.go(this.step + 1);
      // At the floor and still late. Keep it only if it was worth having.
      const { step, pace: before } = this.descent;
      this.descent = null;
      this.rest = this.restFor;
      this.restFor = Math.min(400, this.restFor * 2);
      return pace > before * WORTH_IT && step !== this.step ? this.go(step) : null;
    }
    this.late = 0; this.descent = null;
    if (pace > ON_TIME_MS || this.step === 0) { this.easy = 0; return null; }
    if (++this.easy < this.patience) return null;
    this.easy = 0; this.climbed = 4;
    return this.go(this.step - 1);
  }

  private go(step: number): number {
    this.step = step; this.settling = true;
    return this.scale;
  }
}
