/**
 * Keeping a phone, or a computer with a small graphics chip, smooth and
 * cool. Three small governors with no renderer in them, so all can be tested
 * against pretend devices:
 *
 * `FrameCap` draws at most about sixty frames a second. A 120 Hz screen would
 * otherwise ask for twice the work, and turn it into heat. Told to, it draws
 * a steady thirty instead.
 *
 * `ResolutionGovernor` trades sharpness for smoothness, and only when that is
 * a trade the phone can make. It takes a step down when frames run late, a
 * step back up once they have been on time for a good while, and undoes the
 * lot when fewer pixels bring no more frames: a phone in low-power mode is
 * held at thirty by its browser, and one short of processor time gains
 * nothing from a softer picture.
 *
 * A phone that cannot near sixty even at its softest is held to a steady
 * thirty. An iPhone 15 (January 2027) worked flat out for half a minute, then
 * slowed its own chip to a third and stayed there, at twenty to twenty-five
 * uneven frames a second, until it was given a moment's rest. Thirty leaves it
 * that rest in every frame. Sixty is tried again now and then.
 *
 * `FrameQueue` never lets the game run ahead of the graphics chip. A browser
 * will take frames faster than a slow chip can draw them: they pile up, the
 * picture answers the mouse later and later, and then everything stops while
 * the pile is drawn. On an Intel laptop that was a freeze of up to a second
 * and a half. It also hid the slowness from the governor above, which saw
 * only frames handed over on time.
 *
 * It is only as good as the browser's word that a frame is finished. Where
 * that word never comes, waiting for it would hold the game to two frames a
 * second, so the queue stops asking after a few that go unanswered. Safari is
 * not asked at all (`keepsItsOwnQueue`): it already holds a page back when the
 * chip is behind, each question there stops the game until the browser's
 * graphics process has caught up, and the flush a fence needs makes an iPhone's
 * chip write the whole unfinished picture out to memory and read it back.
 */

/** Screens faster than this (ms a refresh) are drawn every other refresh. */
const FAST_REFRESH_MS = 9.5;
const THIRTY_MS = 1000 / 30;

export class FrameCap {
  private last = -1;
  private refresh = 1000 / 60;
  private skipped = false;
  private drawn = -1;
  /** True when this refresh should pass without a frame. */
  skip(now: number, thirty = false): boolean {
    const skip = this.passes(now, thirty);
    if (!skip) this.drawn = now;
    return skip;
  }
  private passes(now: number, thirty: boolean): boolean {
    const interval = this.last < 0 ? 0 : now - this.last;
    this.last = now;
    if (interval > 0 && interval < 50) this.refresh += (interval - this.refresh) * .06;
    // The refresh nearest a thirtieth of a second after the last frame. One
    // that comes late, or a browser that gives only thirty, is never passed up.
    if (thirty) { this.skipped = false; return now - this.drawn + this.refresh / 2 < THIRTY_MS; }
    this.skipped = !this.skipped && this.refresh < FAST_REFRESH_MS && interval < FAST_REFRESH_MS + 2;
    return this.skipped;
  }
}

/** One frame being drawn and one waiting keeps the chip busy; a third would
 * only make the picture older. */
const MOST_WAITING = 2;
/** A frame unfinished after this long (ms) is taken as lost. */
const LOST_MS = 1000;
/** After this many lost in a row the browser's answers are not to be trusted. */
const MOST_LOST = 2;

/** Safari, and every browser on an iPhone or iPad (all are Safari underneath). */
export function keepsItsOwnQueue(agent = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /AppleWebKit\//.test(agent) && !/Chrome\/|Chromium\//.test(agent);
}
type Fences = Pick<WebGL2RenderingContext, 'fenceSync' | 'getSyncParameter' | 'deleteSync' | 'flush' | 'isContextLost'
  | 'SYNC_GPU_COMMANDS_COMPLETE' | 'SYNC_STATUS' | 'SIGNALED'>;

export class FrameQueue {
  private readonly waiting: { fence: WebGLSync; at: number }[] = [];
  private lost = 0;
  constructor(private readonly gl: Fences) {}

  /** True when the chip is still behind, and this refresh should pass. */
  full(now: number): boolean {
    const { gl, waiting } = this;
    if (gl.isContextLost()) { waiting.length = 0; return false; }
    while (waiting.length) {
      if (gl.getSyncParameter(waiting[0].fence, gl.SYNC_STATUS) === gl.SIGNALED) this.lost = 0;
      else if (now - waiting[0].at > LOST_MS) this.lost++;
      else break;
      gl.deleteSync(waiting.shift()!.fence);
    }
    if (this.silent) for (const { fence } of waiting.splice(0)) gl.deleteSync(fence);
    return waiting.length >= MOST_WAITING;
  }

  /** The browser does not say when frames are finished: draw without asking. */
  get silent(): boolean { return this.lost >= MOST_LOST; }

  /** A frame has just been handed over. */
  sent(now: number): void {
    if (this.silent) return;
    const { gl } = this, fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    // Without the flush a fence can sit unsent, and never report.
    if (fence) { this.waiting.push({ fence, at: now }); gl.flush(); }
  }
}

/** Shares of the tier's full resolution along each side. The last is about
 * one drawn pixel to a CSS pixel on a phone held sideways. */
export const SCALE_STEPS = [1, .9, .8, .7, .62] as const;
/** A window's mean frame above this is late for sixty a second. */
export const LATE_MS = 18;
const ON_TIME_MS = 17.2;
const WINDOW_MS = 1500;
/** Longer than this is a hitch (loading, a compile), not the device's pace,
 * unless several come in a row: then it is the pace. */
const HITCH_MS = 100;
const HITCHES_IN_A_ROW = 4;
/** One freeze is a hitch; this many inside this long (ms) are a chip whose
 * work piles up until everything stops for it. Between them every frame is on
 * time, so the pace alone never tells. */
const JAMS = 3, JAM_MS = 12_000, JAM_OVER_MS = 60;
/** Fewer pixels must buy at least this much, or they are given back. */
const WORTH_IT = .92;
/** A phone slower than this at its softest is better off at a steady thirty. */
const FAR_OFF_MS = 23;
/** Windows at thirty before sixty is tried again (half a minute), and the most. */
const THIRTY_FOR = 20, THIRTY_MOST = 160;
/** Sixty kept up this many windows (two minutes) has been won back. */
const WON_BACK = 80;
/** Held at thirty by the browser itself (low-power mode): every frame just so. */
const heldByBrowser = (pace: number) => Math.abs(pace - THIRTY_MS) < 1;

/** Where a phone begins: it reaches full sharpness in half a minute if it has
 * the room, and is spared a slow, hot start if it has not. */
export const PHONE_START = 2;

export class ResolutionGovernor {
  /** Full sharpness has been tried; until then it is not known to cost anything. */
  private tried: boolean;
  constructor(private step = 0, private readonly phone = step > 0) { this.tried = step === 0; }
  /** Draw thirty frames a second, not sixty. */
  thirty = false;
  private thirtyFor = THIRTY_FOR;
  /** Windows since the pace last changed between thirty and sixty. */
  private paced = 0;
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
  private hitches = 0;
  private clock = 0;
  private readonly jams: number[] = [];

  get scale(): number { return SCALE_STEPS[this.step]; }

  /** A pause or a hidden tab: what was measured no longer joins up. */
  breakContinuity(): void { this.sum = this.frames = 0; this.settling = true; this.jams.length = 0; }

  /** Feed one frame's interval; returns the new scale when it changes. */
  record(interval: number): number | null {
    if (!(interval > 0)) return null;
    this.hitches = interval > HITCH_MS ? this.hitches + 1 : 0;
    this.clock += interval;
    if (interval > JAM_OVER_MS && this.hitches < 2 && !this.settling) {
      this.jams.push(this.clock);
      while (this.clock - this.jams[0] > JAM_MS) this.jams.shift();
      if (this.jams.length >= JAMS && this.step < SCALE_STEPS.length - 1) {
        this.jams.length = 0; this.sum = this.frames = 0; this.easy = 0;
        this.patience = Math.min(128, Math.max(16, this.patience * 2));
        return this.go(this.step + 1);
      }
    }
    if (this.hitches > 0 && this.hitches < HITCHES_IN_A_ROW) return null;
    this.sum += interval; this.frames++;
    if (this.sum < WINDOW_MS || this.frames < 15) return null;
    const pace = this.sum / this.frames;
    this.sum = this.frames = 0;
    // The first window after a change or a pause carries its own hiccups.
    if (this.settling) { this.settling = false; return null; }
    return this.judge(pace);
  }

  private judge(pace: number): number | null {
    this.paced++;
    if (this.thirty) return this.judgeThirty(pace);
    if (this.paced === WON_BACK) this.thirtyFor = THIRTY_FOR;
    if (this.climbed > 0) this.climbed--;
    if (this.phone && this.step === SCALE_STEPS.length - 1 && pace > FAR_OFF_MS && !heldByBrowser(pace)) {
      // Sixty on trial gets one chance; a phone just set down in a field, two.
      if (++this.late < 2 && this.thirtyFor === THIRTY_FOR) return null;
      return this.holdThirty();
    }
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
      // A phone that is truly slow is not given the most to draw.
      const back = this.tried || this.phone && !heldByBrowser(pace) ? step : 0;
      return pace > before * WORTH_IT && back !== this.step ? this.go(back) : null;
    }
    this.late = 0; this.descent = null;
    if (pace > ON_TIME_MS || this.step === 0) { this.easy = 0; return null; }
    if (++this.easy < this.patience) return null;
    this.easy = 0; this.climbed = 4;
    return this.go(this.step - 1);
  }

  private holdThirty(): null {
    this.thirty = true; this.paced = this.late = this.easy = this.rest = 0; this.descent = null; this.settling = true;
    return null;
  }

  private judgeThirty(pace: number): number | null {
    if (this.paced >= this.thirtyFor) {
      this.thirty = false; this.paced = this.late = this.easy = 0; this.settling = true;
      this.thirtyFor = Math.min(THIRTY_MOST, this.thirtyFor * 2);
      return this.step < SCALE_STEPS.length - 1 ? this.go(SCALE_STEPS.length - 1) : null;
    }
    // There is room for a sharper picture, but not for the sharpest: the rest is the point.
    if (pace > THIRTY_MS + 2) {
      this.easy = -THIRTY_FOR;
      return this.step < SCALE_STEPS.length - 1 ? this.go(this.step + 1) : null;
    }
    return ++this.easy >= 4 && this.step > PHONE_START ? (this.easy = 0, this.go(this.step - 1)) : null;
  }

  private go(step: number): number {
    this.step = step; this.settling = true; this.tried ||= step === 0;
    return this.scale;
  }
}
