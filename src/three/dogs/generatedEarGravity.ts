import * as THREE from 'three';

/**
 * Presentation-only ear leather after the final head pose. The leather hangs
 * toward gravity, but it is a damped spring rather than a rigid follower:
 * it lags the head's own acceleration, so ears lift and swing with each
 * stride, flop through a hard stop or turn and settle when the dog stands.
 * The lower half of each ear trails the upper, and both lift outward when the
 * head drops away beneath them. The dog's own muscles work only the root: they
 * prick it up and forward, or lay it back.
 */
export class GeneratedEarGravity {
  private rotation = new THREE.Quaternion();
  private desired = new THREE.Quaternion();
  private inverseHead = new THREE.Quaternion();
  private down = new THREE.Vector3();
  private restDown = new THREE.Vector3(0, -1, 0);
  private identity = new THREE.Quaternion();
  private hang = new THREE.Vector3(0, -1, 0);
  private hangVelocity = new THREE.Vector3();
  private headPosition = new THREE.Vector3();
  private lastHead = new THREE.Vector3();
  private headVelocity = new THREE.Vector3();
  private lastHeadVelocity = new THREE.Vector3();
  private acceleration = new THREE.Vector3();
  private force = new THREE.Vector3();
  private tracking = false;
  /** The lower halves: each hangs on its own softer spring, so the two ears never match. */
  private tips = [{ hang: new THREE.Vector3(0, -1, 0), rate: new THREE.Vector3(), stiffness: 118, damping: 7.5 }, { hang: new THREE.Vector3(0, -1, 0), rate: new THREE.Vector3(), stiffness: 136, damping: 8.5 }];
  private pull = new THREE.Vector3();
  private lift = 0;
  private liftRate = 0;
  private upper = new THREE.Quaternion();
  private spread = new THREE.Quaternion();
  private away = new THREE.Vector3(0, 0, 1);
  private set = new THREE.Quaternion();
  private setTurn = new THREE.Euler();
  /** The head's inverse turn when the leather was last hung, and what the glance has added since. */
  private hung = new THREE.Quaternion();
  private glance = new THREE.Quaternion();
  private raised = { left: 0, right: 0 };
  private thrown = 0;

  /** Ear-leather stiffness (1/s²), damping (1/s) and inertia response. */
  static readonly STIFFNESS = 260;
  static readonly DAMPING = 17;
  static readonly INERTIA = .32;

  /** A cocker's long, heavy leathers lie in against the cheek and barely lift when it listens. */
  constructor(private readonly heavy = false) {}

  /** `prick` is how far each ear is raised (1) or laid back (-1); `fling` (0..1) throws both out from a shaken head. */
  update(joints: Record<string, THREE.Bone>, dt: number, reset = false, prick?: Readonly<{ left: number; right: number }>, fling = 0): void {
    const head = joints.head;
    head.updateWorldMatrix(true, false);
    head.getWorldQuaternion(this.inverseHead).invert();
    head.getWorldPosition(this.headPosition);
    const seconds = Math.min(.05, Math.max(0, dt));
    if (reset || !this.tracking || seconds === 0) {
      this.headVelocity.set(0, 0, 0); this.lastHeadVelocity.set(0, 0, 0); this.acceleration.set(0, 0, 0);
    } else {
      this.headVelocity.copy(this.headPosition).sub(this.lastHead).divideScalar(seconds);
      this.acceleration.copy(this.headVelocity).sub(this.lastHeadVelocity).divideScalar(seconds);
      // A relocation or a single noisy frame must not fling the leather.
      if (this.acceleration.length() > 40) this.acceleration.setLength(40);
      this.lastHeadVelocity.copy(this.headVelocity);
    }
    this.lastHead.copy(this.headPosition); this.tracking = true;
    // Apparent gravity in the head frame: the leather swings opposite the
    // head's acceleration, as loose ears do on a running dog.
    this.force.set(0, -9.8, 0).addScaledVector(this.acceleration, -GeneratedEarGravity.INERTIA);
    this.down.copy(this.force).applyQuaternion(this.inverseHead).normalize();
    if (reset) {
      this.hang.copy(this.down); this.hangVelocity.set(0, 0, 0); this.lift = this.liftRate = 0;
      for (const tip of this.tips) { tip.hang.copy(this.down); tip.rate.set(0, 0, 0); }
    } else {
      // Two sub-steps keep the spring stable at a 30 Hz presentation rate.
      const step = seconds / 2;
      for (let k = 0; k < 2; k++) {
        this.hangVelocity.addScaledVector(this.pull.copy(this.down).sub(this.hang), GeneratedEarGravity.STIFFNESS * step)
          .multiplyScalar(Math.exp(-GeneratedEarGravity.DAMPING * step));
        this.hang.addScaledVector(this.hangVelocity, step).normalize();
        for (const tip of this.tips) {
          tip.rate.addScaledVector(this.pull.copy(this.down).sub(tip.hang), tip.stiffness * step).multiplyScalar(Math.exp(-tip.damping * step));
          tip.hang.addScaledVector(tip.rate, step).normalize();
        }
        // Half weightless as the head drops, the leather opens away from the cheek.
        const weightless = THREE.MathUtils.clamp((-this.acceleration.y - 3) * .035, 0, .5);
        this.liftRate = (this.liftRate + (weightless - this.lift) * 210 * step) * Math.exp(-15 * step); this.lift += this.liftRate * step;
      }
    }
    this.raised.left = prick?.left ?? 0; this.raised.right = prick?.right ?? 0; this.thrown = fling;
    this.hung.copy(this.inverseHead); this.glance.identity();
    this.place(joints);
  }

  /** The dog has looked round since its ears were hung: they still hang to the ground, not with the skull. */
  rehang(joints: Record<string, THREE.Bone>): void {
    if (!this.tracking) return;
    joints.head.updateWorldMatrix(true, false);
    joints.head.getWorldQuaternion(this.inverseHead).invert();
    this.glance.copy(this.inverseHead).multiply(this.upper.copy(this.hung).invert());
    this.place(joints);
  }

  private place(joints: Record<string, THREE.Bone>): void {
    this.desired.setFromUnitVectors(this.restDown, this.pull.copy(this.hang).applyQuaternion(this.glance));
    // Limit the hinge to about 87 degrees: leather can hang during a deep
    // pickup without inverting through its temple attachment at extreme poses.
    const angle = this.identity.angleTo(this.desired);
    if (angle > 1.52) this.desired.slerp(this.identity, 1 - 1.52 / angle);
    this.rotation.copy(this.desired);
    // How far the head looks round to its own right, from the trunk.
    const turned = this.heavy ? this.pull.set(0, 0, 1).applyQuaternion(this.upper.copy(this.inverseHead).invert()).applyQuaternion(joints.body.getWorldQuaternion(this.upper).invert()).x : 0;
    for (const [i, side] of (['left', 'right'] as const).entries()) {
      const hand = side === 'left' ? -1 : 1, up = this.raised[side] * (this.heavy ? .4 : 1);
      // Turned to a shoulder, the neck holds that side's leather off.
      const lie = this.heavy ? THREE.MathUtils.lerp(-.15, .09, THREE.MathUtils.smoothstep(turned * hand, .08, .6)) : 0;
      const ear = joints[`ear-${side}`], tip = this.tips[i], out = (Math.max(0, this.lift) + this.thrown * 1.05 + lie) * hand;
      ear.quaternion.copy(this.rotation).premultiply(this.spread.setFromAxisAngle(this.away, out));
      // Up at the root: the leather swings forward along the cheek and stands off a little. Back: it folds against the neck.
      if (up !== 0) ear.quaternion.premultiply(this.set.setFromEuler(this.setTurn.set(-.30 * up, -.34 * up * hand, (up > 0 ? .16 : .05) * up * hand)));
      // The tip's own hang, seen from the half above it, bent no further than leather folds.
      this.desired.setFromUnitVectors(this.restDown, this.pull.copy(tip.hang).applyQuaternion(this.glance).applyQuaternion(this.upper.copy(this.rotation).invert()));
      const bent = this.identity.angleTo(this.desired);
      if (bent > .85) this.desired.slerp(this.identity, 1 - .85 / bent);
      joints[`ear-${side}-tip`].quaternion.copy(this.desired).multiply(this.spread.setFromAxisAngle(this.away, out * .6));
    }
  }
}
