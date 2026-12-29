import type { DogState } from './dog';

/**
 * How two dogs share the ground in front of the gun. Each works a side of
 * the hunter's line, and every so often they cross and trade sides, one
 * passing in front of the other. Both used to be cast round the one spot, so
 * a second dog mostly hunted ground the first had just covered.
 */
const LANE_SHARE = .58; // how far to each side, as a share of the dogs' range
const LANE_RANGE = .9; // each dog's own range, as a share of a single dog's
const SWAP_AFTER_MS = 48_000;
const SWAP_MS = 7_000;
const CROSS_STAGGER_M = 7; // how far apart, in and out, they pass

export interface LaneOffset {
  /** Metres to the hunter's left (right is negative) and out in front. */
  left: number;
  ahead: number;
}

export class BraceLanes {
  /** 0 with each dog on the side it began, 1 once they have traded. */
  private crossed = 0;
  private target = 0;
  private workedMs = 0;

  /** Dogs trade sides only while both are free to run: a dog on scent or
   * point is never pulled off it, and a crossing under way waits. */
  update(dtMs: number, states: readonly DogState[]): void {
    if (dtMs <= 0 || states.length < 2 || states.some(state => state !== 'quartering')) return;
    if (this.crossed === this.target) {
      this.workedMs += dtMs;
      if (this.workedMs >= SWAP_AFTER_MS) { this.workedMs = 0; this.target = 1 - this.target; }
      return;
    }
    const step = dtMs / SWAP_MS;
    this.crossed = this.target > this.crossed ? Math.min(this.target, this.crossed + step) : Math.max(this.target, this.crossed - step);
  }

  get crossing(): boolean { return this.crossed !== this.target; }

  offset(slot: number, radiusM: number, out: LaneOffset = { left: 0, ahead: 0 }): LaneOffset {
    const eased = this.crossed * this.crossed * (3 - 2 * this.crossed);
    const side = (slot === 0 ? 1 : -1) * (1 - 2 * eased);
    out.left = side * radiusM * LANE_SHARE;
    out.ahead = (slot === 0 ? 1 : -1) * (1 - Math.abs(side)) * CROSS_STAGGER_M / 2;
    return out;
  }
}

/** A dog in a brace keeps nearer its own side than a dog hunting alone. */
export const braceRangeM = (radiusM: number, dogs: number): number => dogs > 1 ? radiusM * LANE_RANGE : radiusM;
