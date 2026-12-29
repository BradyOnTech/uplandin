import * as THREE from 'three';
import { TAIL_JOINTS } from './generatedSpine';

/**
 * What trails behind the dog's own effort: the tail beyond its root, and the
 * hanging hair. Both are damped springs over the finished pose. Nothing here
 * moves a foot, the trunk or the mouth.
 */

/** Follows a point through the world: smoothed velocity and acceleration, with no fling from a relocation. */
class Trace {
  readonly velocity = new THREE.Vector3();
  readonly acceleration = new THREE.Vector3();
  private last = new THREE.Vector3();
  private now = new THREE.Vector3();
  private tracking = false;
  reset(): void { this.tracking = false; this.velocity.set(0, 0, 0); this.acceleration.set(0, 0, 0); }
  follow(at: THREE.Vector3, dt: number, most: number): void {
    if (!this.tracking || at.distanceToSquared(this.last) > 1) { this.reset(); this.last.copy(at); this.tracking = true; return; }
    if (dt <= 0) return;
    this.now.copy(at).sub(this.last).divideScalar(dt); this.last.copy(at);
    // The hunt moves in ticks; a little smoothing keeps their edges out of the spring.
    const ease = 1 - Math.exp(-dt / .022), x = this.velocity.x, y = this.velocity.y, z = this.velocity.z;
    this.velocity.lerp(this.now, ease);
    this.acceleration.set(this.velocity.x - x, this.velocity.y - y, this.velocity.z - z).divideScalar(dt).clampLength(0, most);
  }
}

/** Each link past the root: how fast it swings back (rad/s), how well it is damped, and how far it may bend (rad). */
const TAIL_LINKS = [
  { rate: 34, damp: .42, most: .42 },
  { rate: 25, damp: .36, most: .50 },
  { rate: 18, damp: .32, most: .58 },
] as const;
/** How hard the root's own acceleration throws the tail (1/m). */
const TAIL_THROW = 2.1;
/** The faint tremble at the end of a flag held on point (rad). */
const TREMBLE = .010;
const STEP_S = 1 / 240;

export class GeneratedTailFollow {
  private trace = new Trace();
  private heading = TAIL_LINKS.map(() => new THREE.Vector3(0, 0, -1));
  private rate = TAIL_LINKS.map(() => new THREE.Vector3());
  private root = new THREE.Vector3();
  private at = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private local = new THREE.Vector3();
  private back = new THREE.Vector3(0, 0, -1);
  private pull = new THREE.Vector3();
  private clock = 0;

  /** `hold` (0..1) stiffens the tail for a flag held still. */
  update(joints: Readonly<Record<string, THREE.Bone>>, dt: number, hold: number, reset = false, tremble = true): void {
    const base = joints.tail, seconds = Math.min(.05, Math.max(0, dt));
    base.updateWorldMatrix(true, false); base.getWorldPosition(this.at); base.getWorldQuaternion(this.turn);
    this.root.copy(this.back).applyQuaternion(this.turn);
    if (reset) { this.trace.reset(); this.clock = 0; }
    this.trace.follow(this.at, seconds, 45);
    this.clock += seconds;
    if (reset) for (let k = 0; k < TAIL_LINKS.length; k++) { this.heading[k].copy(this.root); this.rate[k].set(0, 0, 0); }
    else {
      const steps = Math.ceil(seconds / STEP_S), h = steps ? seconds / steps : 0, firm = 1 + 1.6 * hold;
      for (let n = 0; n < steps; n++) for (let k = 0; k < TAIL_LINKS.length; k++) {
        const link = TAIL_LINKS[k], ahead = k ? this.heading[k - 1] : this.root, d = this.heading[k], v = this.rate[k], w = link.rate * firm;
        this.pull.copy(ahead).sub(d).multiplyScalar(w * w).addScaledVector(this.trace.acceleration, -TAIL_THROW * (1 - .8 * hold));
        v.addScaledVector(this.pull, h).multiplyScalar(Math.exp(-2 * w * (link.damp + (1 - link.damp) * hold) * h));
        d.addScaledVector(v, h).normalize();
        const angle = d.angleTo(ahead);
        if (angle > link.most) { d.lerp(ahead, 1 - Math.sin(link.most) / Math.max(Math.sin(Math.min(angle, 1.5)), 1e-3)).normalize(); v.multiplyScalar(.6); }
      }
    }
    for (let k = 0; k < TAIL_LINKS.length; k++) {
      const joint = joints[TAIL_JOINTS[k + 1]];
      this.local.copy(this.heading[k]).applyQuaternion(this.turn.invert()); this.turn.invert();
      joint.quaternion.setFromUnitVectors(this.back, this.local.normalize());
      this.turn.multiply(joint.quaternion);
    }
    if (tremble && hold > .5) joints[TAIL_JOINTS[3]].rotation.x += Math.sin(this.clock * 38) * TREMBLE * (.6 + .4 * Math.sin(this.clock * 2.3)) * (hold * 2 - 1);
  }
}

/** The hair that hangs, by what carries it. The coat's shader reads one swing for each. */
export const HAIR_REGIONS = ['trunk', 'head', 'front-left', 'front-right', 'hind-left', 'hind-right', 'tail'] as const;
export type HairRegion = typeof HAIR_REGIONS[number];
export const hairRegionOf = (bone: string): number => {
  const leg = HAIR_REGIONS.findIndex(region => region.includes('-') && bone.startsWith(region));
  return leg >= 0 ? leg : bone.startsWith('tail') ? 6 : bone === 'head' || bone === 'jaw' || bone === 'neck' || bone.startsWith('ear') ? 1 : 0;
};
/** What the coat's shader takes each frame. */
export interface CoatMotion {
  breath: { value: number }; swing: { value: THREE.Vector3[] };
  /** Where the eyes look in the head (yaw toward +x, pitch up; rad) and how far the lids are down (0..1). */
  face: { value: THREE.Vector3 };
  /** Each leg's muscle (0 slack, 1 hard at work) and how far ahead of its joint the paw is (-1..1): fore left, fore right, hind left, hind right. */
  limb: { value: THREE.Vector2[] };
  /** Water in the coat (0..1), and how high up the dog it stands (m, bind pose). */
  water: { value: THREE.Vector2 };
}
export const createCoatMotion = (): CoatMotion => ({ breath: { value: 0 }, swing: { value: HAIR_REGIONS.map(() => new THREE.Vector3()) },
  face: { value: new THREE.Vector3() }, limb: { value: Array.from({ length: 4 }, () => new THREE.Vector2()) }, water: { value: new THREE.Vector2() } });

/** How fast a muscle takes up and lets go of its load (1/s). */
const TAKE_UP = 22, LET_GO = 11;
/**
 * The big muscles of shoulder and thigh, worked by what each leg is doing: hard
 * while its paw holds the ground and drives, half slack as it swings through.
 * The coat's shader swells them under the skin.
 */
export class GeneratedMuscles {
  private work = [0, 0, 0, 0];
  private paw = new THREE.Vector3();
  update(root: THREE.Object3D, joints: Readonly<Record<string, THREE.Bone>>, paws: readonly THREE.Object3D[], out: CoatMotion,
    dt: number, reset: boolean, moving: boolean, held: (leg: number) => boolean, effort: number, tense: number): void {
    for (let i = 0; i < 4; i++) {
      const upper = joints[LEGS[i]], limb = out.limb.value[i];
      paws[i].getWorldPosition(this.paw); root.worldToLocal(this.paw); const ahead = this.paw.z;
      upper.getWorldPosition(this.paw); root.worldToLocal(this.paw); const swing = THREE.MathUtils.clamp((ahead - this.paw.z) / .26, -1, 1);
      // A stance leg works hardest as the body passes over it and it pushes off.
      const target = moving ? held(i) ? (.55 + .45 * (1 - Math.abs(swing + .25))) * (.55 + .45 * effort) : .22 : .14 + .40 * tense;
      this.work[i] = reset ? target : THREE.MathUtils.lerp(this.work[i], target, 1 - Math.exp(-Math.max(0, dt) * (target > this.work[i] ? TAKE_UP : LET_GO)));
      limb.set(this.work[i], swing);
    }
  }
}
const LEGS = ['front-left', 'front-right', 'hind-left', 'hind-right'] as const;

/** Which joint carries each region's hair, about where (its frame), and how much of that joint's acceleration throws it. */
const HAIR: readonly { joint: string; at: readonly [number, number, number]; toss: number }[] = [
  { joint: 'body', at: [0, .37, .12], toss: .55 }, { joint: 'head', at: [0, -.10, .10], toss: .45 },
  { joint: 'front-left-lower', at: [0, -.10, 0], toss: .07 }, { joint: 'front-right-lower', at: [0, -.10, 0], toss: .07 },
  { joint: 'hind-left', at: [0, -.12, -.03], toss: .10 }, { joint: 'hind-right', at: [0, -.12, -.03], toss: .10 },
  { joint: 'tail-3', at: [0, 0, 0], toss: .22 },
];
/** Swings back at this rate (rad/s), damped by this much; streams back by this many metres for each m/s; and never further than this (m). */
const HAIR_RATE = 15, HAIR_DAMP = .34, HAIR_STREAM = .0021, HAIR_MOST = .034;

export class GeneratedHairSwing {
  private traces = HAIR.map(() => new Trace());
  private offset = HAIR.map(() => new THREE.Vector3());
  private rate = HAIR.map(() => new THREE.Vector3());
  private at = new THREE.Vector3();
  private pull = new THREE.Vector3();
  private turn = new THREE.Quaternion();

  update(joints: Readonly<Record<string, THREE.Bone>>, root: THREE.Object3D, out: CoatMotion, dt: number, reset = false): void {
    const seconds = Math.min(.05, Math.max(0, dt)), steps = Math.ceil(seconds / (STEP_S * 2)), h = steps ? seconds / steps : 0;
    root.getWorldQuaternion(this.turn).invert();
    for (let i = 0; i < HAIR.length; i++) {
      const { joint, at, toss } = HAIR[i], trace = this.traces[i], offset = this.offset[i], rate = this.rate[i];
      if (reset) { trace.reset(); offset.set(0, 0, 0); rate.set(0, 0, 0); }
      trace.follow(joints[joint].localToWorld(this.at.set(at[0], at[1], at[2])), seconds, 90);
      for (let n = 0; n < steps; n++) {
        this.pull.copy(trace.velocity).multiplyScalar(-HAIR_STREAM).sub(offset).multiplyScalar(HAIR_RATE * HAIR_RATE).addScaledVector(trace.acceleration, -toss);
        rate.addScaledVector(this.pull, h).multiplyScalar(Math.exp(-2 * HAIR_RATE * HAIR_DAMP * h));
        offset.addScaledVector(rate, h);
      }
      // Hair gives easily at first, then its own length holds it.
      const length = offset.length();
      out.swing.value[i].copy(offset).multiplyScalar(length > 1e-6 ? HAIR_MOST * Math.tanh(length / HAIR_MOST) / length : 0).applyQuaternion(this.turn);
    }
  }
}
