import * as THREE from 'three';

/**
 * The water a dog throws off when it shakes: drops flung outward from whichever
 * part of it is swinging, drawn out along their flight, falling and gone within
 * a second. They are small solid shapes in the scene's own light, so they shine
 * in the sun and go dull in the shade as the dog does. Built the first time it
 * is wanted, which on dry ground is never.
 */
const DROPS = 460, GRAVITY = 9.8, LIFE = .85;
/** Drops thrown in a second at the height of a soaking dog's shake, and how long a flight each is drawn over (s). */
const THROWN = 820, STREAK_S = .0055;

export class GeneratedSpray {
  private mesh?: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private at = new Float32Array(DROPS * 3);
  private speed = new Float32Array(DROPS * 3);
  private left = new Float32Array(DROPS);
  private size = new Float32Array(DROPS);
  private next = 0;
  private owed = 0;
  private seed = 0x3779b97f;
  private from = new THREE.Vector3();
  private way = new THREE.Vector3();
  private scale = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private matrix = new THREE.Matrix4();
  private along = new THREE.Vector3(0, 1, 0);
  constructor(private scene: THREE.Object3D) {}
  private random() { this.seed = Math.imul(this.seed ^ this.seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((this.seed ^ this.seed >>> 14) >>> 0) / 4294967296; }
  /** How many drops are in the air. */
  get flying(): number { return this.mesh?.visible ? this.mesh.count : 0; }

  /** `force` (0..1) of the shake now, on a coat this `wet`; `parts` are the joints that throw. */
  update(dt: number, force: number, wet: number, parts: readonly THREE.Object3D[], ground: number): void {
    const flinging = force > .15 && wet > .08;
    if (!this.mesh) { if (!flinging) return; this.build(); }
    const mesh = this.mesh!, seconds = Math.min(.05, Math.max(0, dt));
    if (flinging) {
      this.owed += seconds * THROWN * force * wet;
      for (; this.owed >= 1; this.owed--) {
        // Square to the part it leaves, for the coat spins about the dog's own length; and now and then a fat one.
        const i = this.next, part = parts[Math.floor(this.random() * parts.length)], turn = this.random() * Math.PI * 2, out = 1.0 + 2.1 * this.random(), up = .3 + 2.4 * this.random();
        this.next = (this.next + 1) % DROPS; part.getWorldPosition(this.from);
        this.at[i * 3] = this.from.x + Math.cos(turn) * .10; this.at[i * 3 + 1] = this.from.y + (this.random() - .3) * .13; this.at[i * 3 + 2] = this.from.z + Math.sin(turn) * .10;
        this.speed[i * 3] = Math.cos(turn) * out; this.speed[i * 3 + 1] = up; this.speed[i * 3 + 2] = Math.sin(turn) * out;
        this.left[i] = LIFE * (.6 + .4 * this.random()); this.size[i] = .0021 + .0044 * this.random() ** 4;
      }
    }
    let live = 0;
    for (let i = 0; i < DROPS; i++) {
      if (this.left[i] <= 0) continue;
      this.left[i] -= seconds; this.speed[i * 3 + 1] -= GRAVITY * seconds;
      for (let k = 0; k < 3; k++) this.at[i * 3 + k] += this.speed[i * 3 + k] * seconds;
      if (this.left[i] <= 0 || this.at[i * 3 + 1] < ground) { this.left[i] = 0; continue; }
      const fast = this.way.fromArray(this.speed, i * 3).length(), size = this.size[i] * Math.min(1, this.left[i] / .15);
      this.turn.setFromUnitVectors(this.along, this.way.divideScalar(Math.max(fast, 1e-6))); this.scale.set(size, size + fast * STREAK_S * .5, size);
      mesh.setMatrixAt(live++, this.matrix.compose(this.from.fromArray(this.at, i * 3), this.turn, this.scale));
    }
    mesh.visible = live > 0; mesh.count = live; if (live) mesh.instanceMatrix.needsUpdate = true;
  }
  private build(): void {
    // A pale sky colour with some light of its own, as clear water gathers it from all round.
    const material = new THREE.MeshLambertMaterial({ color: 0xe6eff5, emissive: 0x8fa6b5, emissiveIntensity: .22, transparent: true, opacity: .72, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), material, DROPS); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.name = 'dog-spray'; this.mesh.frustumCulled = false; this.mesh.visible = false; this.scene.add(this.mesh);
  }
  dispose(): void { if (!this.mesh) return; this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); this.mesh.removeFromParent(); this.mesh = undefined; }
}
