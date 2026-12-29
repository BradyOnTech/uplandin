import * as THREE from 'three';
import type { GallopLead, LocomotionGait } from './locomotion';
import type { createGeneratedGsp } from './generatedGsp';
import { CURVE_SHARE, ROLL_SHARE, SPINE_SHARE } from './generatedSpine';

const TAU = Math.PI * 2;
/** How far the trunk rises for each radian the back rounds (m). */
const ARCH_LIFT = .15;
/** The ribcage pivot the trunk rocks about (body frame). */
const PIVOT = new THREE.Vector3(0, .51, 0);

/** One instant of the trunk's motion over the stride. */
export interface GaitBodyPose {
  /** Whole-trunk pitch, nose up positive (rad). */
  pitch: number;
  /** Trunk rise above its supported height (m). */
  heave: number;
  /** Flexion of the whole back, gathered positive (rad): the croup tucks under. */
  loin: number;
  /** Hip roll against the ribcage (rad). */
  hipRoll: number;
  /** Hips turned against the ribcage (rad): the back's side-to-side wave. */
  sway: number;
  /** The ribcage's own turn and roll (rad), and how far it leans over its support (m, +x). */
  yaw: number; roll: number; shift: number;
  /** Neck nod, down positive (rad): what the head does with each footfall. */
  nod: number;
  /** Tail carried up (+) or down with the stride (rad). */
  tail: number;
}
const KEYS = ['pitch', 'heave', 'loin', 'hipRoll', 'sway', 'yaw', 'roll', 'shift', 'nod', 'tail'] as const;

export function createGaitBodyPose(): GaitBodyPose { return { pitch: 0, heave: 0, loin: 0, hipRoll: 0, sway: 0, yaw: 0, roll: 0, shift: 0, nod: 0, tail: 0 }; }

function pulse(cycle: number, center: number, halfWidth: number): number {
  let d = Math.abs((((cycle - center) % 1) + 1) % 1);
  d = Math.min(d, 1 - d);
  const x = Math.max(0, 1 - d / halfWidth);
  return x * x * (3 - 2 * x);
}

/**
 * The trunk over one stride of each footfall law, timed to the generated
 * dog's contact schedule (locomotion.ts and generatedGsp.ts):
 * - walk: two restrained rises a stride and a swaying pelvis;
 * - trot: a springing topline that gives under each diagonal and lifts in its short suspension;
 * - canter: the rocking-horse gait, nose up on the hinds and down onto the lead fore;
 * - gallop: the forehand rides up on the hind drive into the long extended
 *   flight, the chest drops to catch on the fores, the loin stretches out and
 *   gathers under again in the short gathered flight;
 * - bound: the loin bends and opens round the leap (the leap itself is ballistic, elsewhere).
 * `vigor` scales the sagittal action (the breed's vertical motion and the
 * stride's own variation). Allocation-free.
 */
export function writeGaitBodyPose(gait: LocomotionGait, cycle: number, lead: GallopLead, vigor: number, out: GaitBodyPose): GaitBodyPose {
  const c = ((cycle % 1) + 1) % 1, side = lead === 'left' ? 1 : -1;
  // A wave that peaks at `at`, once or twice a stride. Paws 0 and 2 are on -x.
  const once = (at: number) => Math.cos(TAU * (c - at)), twice = (at: number) => Math.cos(2 * TAU * (c - at));
  if (gait === 'walk') {
    // Hind -x lands at 0, fore -x at .25, hind +x at .5, fore +x at .75. The
    // hip over a standing leg rides high and turns forward as its paw lands;
    // the shoulders answer a quarter stride later, so the back snakes. The
    // head dips as each forepaw takes the weight.
    out.pitch = .012 * twice(.125) * vigor;
    out.heave = .007 * twice(0) * vigor;
    out.loin = .030 * twice(.11) * vigor;
    out.roll = -.026 * once(.55); out.hipRoll = -.058 * once(.32) - out.roll;
    out.yaw = .026 * once(.25); out.sway = .070 * once(0) - out.yaw;
    out.shift = -.008 * once(.44);
    out.nod = .050 * twice(.33) * vigor;
    out.tail = .035 * twice(.10);
  } else if (gait === 'trot') {
    // Diagonals touch at 0 and .5 with a .43 duty: the two short flights centre on .465 and .965.
    // The back gives as a diagonal takes the weight and springs it up again:
    // the loin sinks at mid stance and rounds as the hind of each pair drives.
    out.pitch = .018 * twice(.125) * vigor;
    out.heave = .024 * twice(.465) * vigor;
    out.loin = (.050 * twice(.02) + .010 * twice(.29)) * vigor;
    out.roll = -.016 * once(.21); out.hipRoll = .034 * once(.21) - out.roll;
    out.yaw = .024 * once(0); out.sway = -.048 * once(0) - out.yaw;
    out.shift = 0;
    out.nod = .030 * twice(.20) * vigor;
    out.tail = .060 * twice(.06);
  } else if (gait === 'canter') {
    // Trailing hind at 0, the diagonal at .27, the lead fore at .54; one flight from about .86.
    out.pitch = .092 * once(.2) * vigor;
    out.heave = .030 * once(.93) * vigor;
    out.loin = (.24 * pulse(c, .93, .24) - .14 * pulse(c, .47, .20)) * vigor;
    out.hipRoll = side * .03 * Math.sin(TAU * c); out.roll = -side * .02 * once(.40);
    out.yaw = side * .030 * once(.54); out.sway = -side * .045 * once(.1);
    out.shift = 0;
    out.nod = .085 * once(.62) * vigor;
    out.tail = .10 * once(.70) * vigor;
  } else if (gait === 'gallop') {
    // Hinds support from 0 to about .29, fores from .5 to about .79: the
    // long extended flight centres near .40, the short gathered one near .9.
    // The croup rides high over the landing fores, which leaves the hinds room to swing through.
    out.pitch = .092 * once(.26) * vigor;
    out.heave = .042 * (twice(.40) + .3 * once(.40)) / 1.3 * vigor;
    // The whole back rounds under in the short flight and opens out through
    // the long one; the stretch waits for the hinds to leave the ground (.29).
    out.loin = (.46 * pulse(c, .90, .25) - .27 * pulse(c, .47, .21)) * vigor;
    out.hipRoll = side * .03 * Math.sin(TAU * c); out.roll = -side * .024 * once(.64);
    out.yaw = side * .022 * once(.58); out.sway = -side * .035 * once(.04);
    out.shift = 0;
    // The neck reaches out and down to the fores' landing and comes up with the gather.
    out.nod = .115 * once(.52) * vigor;
    out.tail = .15 * once(.66) * vigor;
  } else {
    // The bound starts at the drive: the loin opens through the leap and
    // bends hard as the hinds come under to drive again.
    out.pitch = out.heave = out.hipRoll = out.sway = out.yaw = out.roll = out.shift = 0;
    out.loin = (.34 * pulse(c, .9, .24) - .22 * pulse(c, .3, .27)) * vigor;
    out.nod = .06 * once(.95) * vigor;
    out.tail = .16 * once(.75) * vigor;
  }
  return out;
}

/**
 * Applies the stride's trunk motion over the generated rig, after the field
 * motion has chosen its world-space foot targets and before the legs are
 * solved to them: planted paws stay put while the trunk rocks, rises and
 * bends over them. Gait changes and starts and stops crossfade, so a
 * threshold never snaps the back.
 */
export class GeneratedGaitBody {
  readonly pose = createGaitBodyPose();
  private from = createGaitBodyPose();
  private target = createGaitBodyPose();
  private blend = 1;
  private presence = 0;
  private gait: LocomotionGait | null = null;
  private before = new THREE.Vector3();
  private after = new THREE.Vector3();

  reset(): void {
    this.presence = 0; this.blend = 1; this.gait = null;
    Object.assign(this.pose, createGaitBodyPose());
  }

  /** The motion this frame; `apply` puts it on the rig. */
  update(gait: LocomotionGait, cycle: number, lead: GallopLead, vigor: number, moving: boolean, dt: number, reset: boolean): GaitBodyPose {
    if (reset) this.reset();
    const seconds = Math.max(0, dt);
    if (this.gait !== null && gait !== this.gait) { Object.assign(this.from, this.pose); this.blend = 0; }
    this.gait = gait;
    this.presence = reset ? (moving ? 1 : 0) : THREE.MathUtils.clamp(this.presence + (moving ? 1 : -1) * seconds / .22, 0, 1);
    writeGaitBodyPose(gait, cycle, lead, vigor, this.target);
    this.blend = Math.min(1, this.blend + seconds / .24);
    const k = this.blend * this.blend * (3 - 2 * this.blend), w = this.presence * this.presence * (3 - 2 * this.presence);
    for (const key of KEYS)
      this.pose[key] = THREE.MathUtils.lerp(this.from[key], this.target[key], k) * w;
    return this.pose;
  }

  /**
   * A dog at ease is never quite still: it eases its weight from one side to
   * the other and lets a hip drop. Two slow beats that never meet keep it from
   * reading as a loop. The planted paws stay where they are.
   */
  ease(asset: ReturnType<typeof createGeneratedGsp>, weight: number, seconds: number): void {
    if (weight <= 0) return;
    const { body, spine, loin, pelvis } = asset.joints, over = (Math.sin(seconds * .61) + .6 * Math.sin(seconds * 1.03 + 1.7)) / 1.6 * weight, back = Math.sin(seconds * .37 + .8) * weight;
    body.position.x += .013 * over; body.position.z += .008 * back; body.rotation.z += .012 * over;
    spine.rotation.y += .020 * over; loin.rotation.y += .022 * over; loin.rotation.z -= .020 * over; pelvis.rotation.z -= .038 * over;
  }

  /** Move the trunk about the ribcage and lift it, and bend the back behind
   * it; `curve` turns the hips round a turn. Returns the height it added to
   * the body (m). */
  apply(asset: ReturnType<typeof createGeneratedGsp>, curve = 0): number {
    const { body, spine, loin, pelvis } = asset.joints, { pose } = this;
    this.before.copy(PIVOT).applyQuaternion(body.quaternion);
    body.rotation.x -= pose.pitch; body.rotation.y += pose.yaw; body.rotation.z += pose.roll;
    this.after.copy(PIVOT).applyQuaternion(body.quaternion);
    this.before.sub(this.after);
    body.position.add(this.before);
    // A rounded back rides high: it arches up over the hips it tucks, so the
    // gathered hind legs keep room to fold and the stifles stay under the loin.
    const lift = pose.heave + ARCH_LIFT * Math.max(0, pose.loin);
    body.position.x += pose.shift; body.position.y += lift;
    // Gathering rounds the back: each link tucks a little more under the last.
    const turn = curve + pose.sway;
    for (const [link, name] of [[spine, 'spine'], [loin, 'loin'], [pelvis, 'pelvis']] as const)
      link.rotation.set(-pose.loin * SPINE_SHARE[name], turn * CURVE_SHARE[name], pose.hipRoll * ROLL_SHARE[name]);
    return this.before.y + lift;
  }
}
