import * as THREE from 'three';
import type { CircleObstacle } from '../game/obstacleIndex';

/**
 * The view that goes with the hawk. It rides behind and a little above the
 * bird, on the line from the quarry through the hawk so both stay in frame,
 * and looks down on the pair once they are bound. It never touches the hunter:
 * the falconry system copies the result into its own camera (viewCamera.ts).
 *
 * Every offset is measured from the hawk as it is drawn this frame, and only
 * the offsets are eased. The hawk therefore holds its place in the frame at
 * any speed, and the land moves past it instead of the hawk jittering.
 */
export interface FlightViewSubject {
  /** The hawk as drawn this frame, metres. */
  x: number; y: number; z: number;
  /** World angle of travel: +X is 0, +Z a quarter turn. */
  heading: number;
  /** The committed quarry as drawn this frame, or null on the way back. */
  quarry: { x: number; y: number; z: number } | null;
  /** The pair is bound: hold the shot on them. */
  bound: boolean;
}
export interface FlightViewWorld {
  ground(x: number, z: number): number;
  /** How far above the ground the eye must stay here to clear what grows. */
  clearance(x: number, z: number): number;
  /** Trunks, posts and buildings near a point, x and z as x and y. */
  solids(x: number, z: number, reach: number): readonly CircleObstacle[];
}
export const FLIGHT_VIEW = {
  chase: { back: 2.35, up: .72, side: .42, fov: 64 },
  bound: { back: 2.1, up: .5, side: 0, fov: 48 },
  /** Coming down, the view swings this far round to see the pair side on. */
  boundSwing: 1.05,
  /** Turning to a new line, per second; a jinking bird must not whip the view. */
  turn: 2.6, steadyTurn: 1.5,
  /** Room the eye keeps from a trunk or a post, beyond its own radius. */
  berth: 1.5,
  /** How far before and after it the eye starts to move over. */
  early: 4.5,
  /** The most the eye is ever pushed sideways or upward, metres a second. */
  push: 6,
  /** The hawk never sits farther than this from the middle, as a share of the
   * half frame, whatever the quarry does. */
  hold: .55,
} as const;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class FlightCamera {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  fov: number = FLIGHT_VIEW.chase.fov;
  private azimuth = 0;
  private swing: number = FLIGHT_VIEW.boundSwing;
  private back = 0; private up = 0; private side = 0;
  private lift = 0;
  private readonly aside = new THREE.Vector2();
  private readonly aim = new THREE.Vector3();
  private readonly aimOffset = new THREE.Vector3();
  private readonly toHawk = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly skyward = new THREE.Vector3(0, 1, 0);
  private fresh = true;

  /** Take the subject's line at once on the next step, rather than easing to it. */
  reset(): void { this.fresh = true; }

  step(subject: FlightViewSubject, world: FlightViewWorld, dt: number, steady = false, aspect = 16 / 9): void {
    const shot = subject.bound ? FLIGHT_VIEW.bound : FLIGHT_VIEW.chase, fresh = this.fresh;
    this.fresh = false;
    const quarry = subject.quarry;
    let line = subject.heading;
    if (quarry && !subject.bound) {
      const dx = quarry.x - subject.x, dz = quarry.z - subject.z, range = Math.hypot(dx, dz);
      // Close in, the bearing to the quarry swings wildly; travel is steadier.
      const toQuarry = wrap(Math.atan2(dz, dx) - line);
      if (Math.abs(toQuarry) < 2) line += toQuarry * THREE.MathUtils.smoothstep(range, 1.5, 7) * .8;
    }
    if (!subject.bound) this.swing = FLIGHT_VIEW.boundSwing;
    if (fresh) {
      this.azimuth = line + (subject.bound ? FLIGHT_VIEW.boundSwing : 0); this.swing = 0; this.back = shot.back; this.up = shot.up; this.side = shot.side; this.fov = shot.fov;
      this.lift = 0; this.aside.set(0, 0);
    } else if (subject.bound) {
      // Bound: swing round to see it side on, then drift slowly about the pair.
      if (!steady) { const swing = this.swing * ease(1.5, dt); this.swing -= swing; this.azimuth += swing + .1 * dt; }
    } else this.azimuth += wrap(line - this.azimuth) * ease(steady ? FLIGHT_VIEW.steadyTurn : FLIGHT_VIEW.turn, dt);
    const settle = fresh ? 1 : ease(2.4, dt);
    this.back += (shot.back - this.back) * settle;
    this.up += (shot.up - this.up) * settle;
    this.side += (shot.side - this.side) * settle;
    this.fov += (shot.fov - this.fov) * settle;

    const cos = Math.cos(this.azimuth), sin = Math.sin(this.azimuth);
    // Right of travel is a quarter turn on from it.
    let x = subject.x - cos * this.back - sin * this.side, z = subject.z - sin * this.back + cos * this.side;

    // Slide past a trunk in the way, to whichever side is already nearer.
    let pushX = 0, pushZ = 0;
    const leaning = this.aside.y * cos - this.aside.x * sin;
    for (const solid of world.solids(x, z, FLIGHT_VIEW.berth + FLIGHT_VIEW.early)) {
      const reach = solid.radius + FLIGHT_VIEW.berth, ox = x - solid.x, oz = z - solid.y;
      const across = -ox * sin + oz * cos, along = ox * cos + oz * sin;
      if (Math.abs(along) >= reach + FLIGHT_VIEW.early || Math.abs(across) >= reach) continue;
      const push = (reach - Math.abs(across)) * (1 - THREE.MathUtils.smoothstep(Math.abs(along), reach * .6, reach + FLIGHT_VIEW.early)) 
        // Dead ahead there is no nearer side: keep to the one already taken.
        * Math.sign((Math.abs(across) < .45 && Math.abs(leaning) > .02 ? leaning : across) || 1);
      if (Math.abs(push) > Math.hypot(pushX, pushZ)) { pushX = -sin * push; pushZ = cos * push; }
    }
    const slide = fresh ? 1 : ease(9, dt), most = fresh ? Infinity : FLIGHT_VIEW.push * dt;
    const slideX = (pushX - this.aside.x) * slide, slideZ = (pushZ - this.aside.y) * slide;
    const slow = Math.min(1, most / (Math.hypot(slideX, slideZ) || 1));
    this.aside.x += slideX * slow; this.aside.y += slideZ * slow;
    x += this.aside.x; z += this.aside.y;

    // Over the ground and what stands on it. Rise promptly, come down gently.
    const want = subject.y + this.up, 
      // The stems lie flat round a bound pair and part round the eye, so it can come lower.
      floor = world.ground(x, z) + world.clearance(x, z) * (subject.bound ? .55 : 1);
    const lift = Math.max(0, floor - want);
    this.lift += Math.min(most, (lift - this.lift) * (fresh ? 1 : ease(lift > this.lift ? 9 : 2, dt)));
    const y = Math.max(want + this.lift, world.ground(x, z) + .35);
    this.position.set(x, y, z);

    // Lead the eye from the hawk toward the bird it is chasing.
    const lead = this.aim.set(0, .1, 0);
    if (subject.bound) lead.set(0, -.05, 0);
    else if (quarry) {
      const dx = quarry.x - subject.x, dy = quarry.y - subject.y, dz = quarry.z - subject.z, range = Math.hypot(dx, dy, dz) || 1;
      const reach = Math.min(range * .5, 7);
      lead.set(dx / range * reach, dy / range * reach + .1, dz / range * reach);
    } else lead.set(cos * 4, .1, sin * 4);
    this.aimOffset.lerp(lead, fresh ? 1 : ease(steady ? 2.2 : 4, dt));
    this.aim.set(subject.x, subject.y, subject.z).add(this.aimOffset);
    // A bird breaking hard to one side draws the eye only so far off the hawk.
    const toHawk = this.toHawk.set(subject.x, subject.y, subject.z).sub(this.position), toAim = this.aim.sub(this.position).normalize();
    const range = toHawk.length();
    if (range > .01) {
      toHawk.divideScalar(range);
      const half = Math.tan(THREE.MathUtils.degToRad(this.fov / 2)), most = Math.atan(half * Math.min(1, aspect) * FLIGHT_VIEW.hold);
      const off = Math.acos(THREE.MathUtils.clamp(toHawk.dot(toAim), -1, 1));
      if (off > most) {
        // Rotate from the hawk toward the aim by the angle allowed.
        toAim.addScaledVector(toHawk, -toHawk.dot(toAim));
        if (toAim.lengthSq() > 1e-8) toAim.normalize().multiplyScalar(Math.sin(most)).addScaledVector(toHawk, Math.cos(most));
        else toAim.copy(toHawk);
      }
    }
    this.aim.add(this.position);
    this.matrix.lookAt(this.position, this.aim, this.skyward);
    this.quaternion.setFromRotationMatrix(this.matrix);
  }
}
