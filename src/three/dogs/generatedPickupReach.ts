import * as THREE from 'three';
import type { createGeneratedGsp } from './generatedGsp';

/**
 * Taking a bird off the ground. The spatial dog stops a short step behind its
 * fall, so it bows: the chest goes down between folding forelegs while the
 * hips stay high, the weight comes forward, and the neck and head bend down to
 * the bird as two links of fixed length. Planted paws and the simulation's
 * position stay authoritative.
 */

/** Where the hips turn as the chest goes down (body frame), and where the neck leaves the chest. */
const HIP = new THREE.Vector3(0, .50, -.26), NECK = new THREE.Vector3(0, .51, .245);
/** The deepest bow (rad), and the furthest the weight comes forward (m). */
const BOW_MOST = .66, LEAN_MOST = .29;
/** Rather than bow deeper than this for a bird down a slope (rad), the dog steps in to it, up to this far (m). */
const BOW_EASY = .50;
export const STEP_MOST = .26;
/** Neck and head reach this far without going stiff (m), and the neck likes to stand this far behind the bird (m). */
const EASY_REACH = .325, STAND_OFF = .235;
/** Give left in the neck for the last centimetres (m). */
const STRETCH_MOST = .045;

export class GeneratedPickupReach {
  /** This frame's bow (rad) and forward lean (m), before the pickup's own ease. */
  bow = 0;
  lean = 0;
  /** How far it should step in first (m), so it need not lie down to reach. */
  step = 0;
  private offset = new THREE.Vector3();
  private desired = new THREE.Vector3();
  private mouth = new THREE.Vector3();
  private target = new THREE.Vector3();
  private origin = new THREE.Vector3();
  private at = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private pitched = new THREE.Quaternion();
  /** The last bend toward a bird, so the dog rises out of it once the bird is up. */
  private bentNeck = new THREE.Quaternion();
  private bentHead = new THREE.Quaternion();
  private across = new THREE.Vector3(1, 0, 0);
  private up = new THREE.Vector3(0, 1, 0);

  /** How deep to bow for a bird here (the dog's own frame), from the trunk's present posture. A step once `taken` is kept: getting down to the bird is no reason to back off it. */
  plan(body: THREE.Object3D, target: THREE.Vector3, taken = 0): void {
    const reach = (bow: number): number => {
      this.pitched.setFromAxisAngle(this.across, bow);
      // The hips stay where the posture put them; the chest swings down from there.
      this.origin.copy(HIP).applyQuaternion(body.quaternion).add(body.position);
      this.at.copy(NECK).sub(HIP).applyQuaternion(this.pitched).applyQuaternion(body.quaternion).add(this.origin);
      const ahead = target.z - this.step - this.at.z;
      // Close in it can stand right over the bird.
      this.lean = THREE.MathUtils.clamp(ahead - STAND_OFF * (1 - .5 * this.step / STEP_MOST), 0, LEAN_MOST);
      return Math.hypot(target.x - this.at.x, target.y - this.at.y, ahead - this.lean);
    };
    this.step = taken;
    if (taken < STEP_MOST && reach(BOW_EASY) > EASY_REACH) {
      let near = taken, far = STEP_MOST; this.step = far;
      if (reach(BOW_EASY) <= EASY_REACH) for (let i = 0; i < 10; i++) { this.step = (near + far) / 2; if (reach(BOW_EASY) > EASY_REACH) near = this.step; else far = this.step; }
      this.step = far;
    }
    let low = .12, high = BOW_MOST;
    if (reach(low) <= EASY_REACH) high = low;
    else if (reach(high) >= EASY_REACH) low = high;
    for (let i = 0; i < 12 && high - low > 1e-4; i++) { const middle = (low + high) / 2; if (reach(middle) > EASY_REACH) low = middle; else high = middle; }
    this.bow = high; reach(high);
  }

  /** Put the planned bow on the trunk, `presence` (0..1) of the way. Returns the height it added to the body (m). */
  apply(body: THREE.Object3D, presence: number): number {
    if (presence <= 0) return 0;
    this.origin.copy(HIP).applyQuaternion(body.quaternion);
    body.quaternion.multiply(this.pitched.setFromAxisAngle(this.across, this.bow * presence));
    this.origin.sub(this.at.copy(HIP).applyQuaternion(body.quaternion));
    body.position.add(this.origin); body.position.z += this.lean * presence;
    return this.origin.y;
  }

  /** Bend the neck and head to the bird over the finished trunk. */
  update(asset: Pick<ReturnType<typeof createGeneratedGsp>, 'joints'>, grip: THREE.Vector3,
    target: Readonly<{ x: number; y: number; z: number }> | undefined, presence: number,
    holdMs: number, dt: number, reset = false): void {
    const { neck, head } = asset.joints;
    if (reset) this.offset.set(0, 0, 0);
    this.desired.set(0, 0, 0);
    if (target && presence > 0) {
      neck.parent!.updateWorldMatrix(true, false);
      this.target.set(target.x, target.y, target.z);
      // Approach over the breast, then settle the bite. This small arc keeps
      // the rotating nose/jaw clear of rising ground before the grip closes.
      this.target.y += .025 * THREE.MathUtils.smoothstep(holdMs, 120, 250) * (1 - THREE.MathUtils.smoothstep(holdMs, 350, 650));
      neck.parent!.worldToLocal(this.target);
      this.at.copy(this.target).sub(neck.position);
      // The bend lies in one upright plane through the neck and the bird.
      const yaw = THREE.MathUtils.clamp(Math.atan2(this.at.x, this.at.z), -.6, .6), flat = Math.hypot(this.at.x, this.at.z);
      const a = Math.hypot(head.position.y, head.position.z), b = Math.hypot(grip.y, grip.z), d = THREE.MathUtils.clamp(Math.hypot(flat, this.at.y), Math.abs(a - b) + .001, a + b - .0005);
      // Angles down from straight ahead. The poll bends upward, never below the line to the bird.
      const line = Math.atan2(-this.at.y, flat), open = Math.acos(THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
      const neckDown = line - open, inner = Math.acos(THREE.MathUtils.clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1)), headDown = neckDown + Math.PI - inner;
      const neckPitch = neckDown + Math.atan2(head.position.y, head.position.z), headPitch = headDown + Math.atan2(grip.y, grip.z) - neckPitch;
      this.turn.setFromAxisAngle(this.up, yaw).multiply(this.pitched.setFromAxisAngle(this.across, neckPitch)); this.bentNeck.copy(this.turn);
      this.bentHead.setFromAxisAngle(this.across, headPitch);
      neck.quaternion.slerp(this.bentNeck, presence); head.quaternion.slerp(this.bentHead, presence);
      neck.updateWorldMatrix(true, true);
      this.mouth.copy(grip); head.localToWorld(this.mouth); neck.parent!.worldToLocal(this.mouth);
      this.desired.subVectors(this.target, this.mouth).clampLength(0, STRETCH_MOST).multiplyScalar(THREE.MathUtils.smoothstep(holdMs, 260, 520));
    } else if (presence > .001) { neck.quaternion.slerp(this.bentNeck, presence); head.quaternion.slerp(this.bentHead, presence); }
    // Lift out more slowly than contact settles in, so ownership changing
    // does not simultaneously retract the reach and jerk the head upright.
    this.offset.lerp(this.desired, 1 - Math.exp(-Math.max(0, dt) * (target ? 24 : 8)));
    neck.position.add(this.offset);
  }

  reset(): void { this.offset.set(0, 0, 0); this.bow = this.lean = this.step = 0; }
}
