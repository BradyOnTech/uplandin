import * as THREE from 'three';
import { applyFeatherSpriteShader } from './featherSprites';

/**
 * Body feathers knocked loose by a hit (October 2026, refined for the
 * 2026-12-20 AAA pass). Each one bursts off the bird, loses its speed to the
 * air within a moment, then rocks side to edge as it flutters and sails down
 * with the wind at under a metre a second. Feathers that reach the ground lie
 * turned flat in the light of the ground they landed on, marking the spot,
 * then fade. Stepped on the fixed tick, so captures and live play agree. One
 * draw call for every feather in the field.
 */
export interface FeatherColors { colors: readonly THREE.Color[] }

export interface FeatherDriftOptions {
  /** Fewer, calmer feathers and weaker rocking; counts stay legible. */
  reducedMotion?: boolean;
  /** Lightweight tier: fewer feathers, each a touch larger. */
  lite?: boolean;
}

const hex = (value: number) => new THREE.Color(value);
/** Loose-feather tones per species: the body, not the wing coverts. */
export const FEATHER_TONES: Record<string, readonly THREE.Color[]> = {
  'ringneck:rooster': [hex(0x9a4a22), hex(0xc4954a), hex(0x3a2a1e), hex(0xd2b27a), hex(0x6d7d76)],
  'ringneck:hen': [hex(0xc2a275), hex(0x8a6a46), hex(0x5a4430), hex(0xdcc49a)],
  hun: [hex(0x9a9488), hex(0xa0582c), hex(0xc8b490), hex(0x6a645c)],
  sharptail: [hex(0xd8ccb0), hex(0x7a5e40), hex(0xe8e2d4), hex(0x5a4632)],
  'prairie-chicken': [hex(0xc8b08a), hex(0x6e5236), hex(0xe2d6bc)],
  bobwhite: [hex(0x7a5236), hex(0xc8a878), hex(0xe8e0cc), hex(0x4a3424)],
  chukar: [hex(0xa8a49c), hex(0xc8b28a), hex(0x4a3a2e), hex(0xe2dccf)],
};
const DEFAULT_TONES = [hex(0xd2c29a), hex(0x8e7250), hex(0x5a4632)];

export function featherTones(speciesId: string, sex?: 'hen' | 'rooster'): readonly THREE.Color[] {
  return FEATHER_TONES[`${speciesId}:${sex ?? 'rooster'}`] ?? FEATHER_TONES[speciesId] ?? DEFAULT_TONES;
}

/** Seconds a feather lies on the ground before it starts to fade, and the fade. */
const REST_S = 2.6, FADE_S = 1.4, MAX_LIFE_S = 9;
const TAU = Math.PI * 2;

export class FeatherDrift {
  readonly points: THREE.Points;
  private readonly position: Float32Array;
  private readonly color: Float32Array;
  private readonly alpha: Float32Array;
  private readonly size: Float32Array;
  private readonly turn: Float32Array;
  private readonly roll: Float32Array;
  private readonly shade: Float32Array;
  private readonly velocity: Float32Array;
  /** Per feather: flutter phase, flutter rate (rad/s), sway (m/s), fall speed (m/s). */
  private readonly flutter: Float32Array;
  /** Per feather: base turn, rock rate (rad/s), rock phase, airborne shade. */
  private readonly base: Float32Array;
  private readonly age: Float32Array;
  private readonly restAge: Float32Array;
  private next = 0;
  private live = 0;
  private reducedMotion: boolean;
  private readonly lite: boolean;
  private readonly attrs: THREE.BufferAttribute[];

  constructor(readonly capacity = 96, options: FeatherDriftOptions = {}) {
    this.reducedMotion = !!options.reducedMotion;
    this.lite = !!options.lite;
    this.position = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 3);
    this.alpha = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.turn = new Float32Array(capacity);
    this.roll = new Float32Array(capacity).fill(1);
    this.shade = new Float32Array(capacity);
    this.velocity = new Float32Array(capacity * 3);
    this.flutter = new Float32Array(capacity * 4);
    this.base = new Float32Array(capacity * 4);
    this.age = new Float32Array(capacity).fill(-1);
    this.restAge = new Float32Array(capacity).fill(-1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('featherAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('featherSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('featherTurn', new THREE.BufferAttribute(this.turn, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('featherRoll', new THREE.BufferAttribute(this.roll, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('featherShade', new THREE.BufferAttribute(this.shade, 1).setUsage(THREE.DynamicDrawUsage));
    this.attrs = ['position', 'color', 'featherAlpha', 'featherSize', 'featherTurn', 'featherRoll', 'featherShade']
      .map(name => geometry.getAttribute(name) as THREE.BufferAttribute);
    const material = new THREE.PointsMaterial({ size: 1, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false });
    applyFeatherSpriteShader(material);
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.name = 'Loose feathers';
  }

  /** Feathers in the air or on the ground. */
  get count(): number { return this.live; }

  /** Knock `count` feathers loose at a hit, carrying a little of the bird's speed.
   *  `minSizeM` keeps every feather at least ~5.5 px across at this range. */
  emit(at: { x: number; y: number; z: number }, birdVelocity: { x: number; y: number; z: number }, count: number,
    tones: readonly THREE.Color[], rng: () => number, minSizeM = 0): void {
    const requested = Math.max(0, Math.floor(count));
    const scaled = this.reducedMotion ? Math.ceil(requested * .5) : this.lite ? Math.ceil(requested * .68) : requested;
    const n = requested > 0 ? Math.max(1, scaled) : 0;
    const sizeK = this.lite || this.reducedMotion ? 1.12 : 1;
    const minSize = Math.max(0, minSizeM) * sizeK;
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % this.capacity;
      if (this.age[i] < 0) this.live++;
      const j = i * 3, f = i * 4, b = i * 4;
      this.position[j] = at.x + (rng() - .5) * .34;
      this.position[j + 1] = at.y + (rng() - .5) * .22;
      this.position[j + 2] = at.z + (rng() - .5) * .34;
      const azimuth = rng() * Math.PI * 2, burst = .6 + rng() * 1.6;
      this.velocity[j] = Math.cos(azimuth) * burst + birdVelocity.x * .18;
      this.velocity[j + 1] = .3 + rng() * 1.1 + Math.max(0, birdVelocity.y) * .1;
      this.velocity[j + 2] = Math.sin(azimuth) * burst + birdVelocity.z * .18;
      const tone = tones[Math.floor(rng() * tones.length) % tones.length];
      this.color[j] = tone.r; this.color[j + 1] = tone.g; this.color[j + 2] = tone.b;
      this.size[i] = Math.max((.085 + rng() * .075) * sizeK, minSize);
      this.alpha[i] = 1;
      this.flutter[f] = rng() * TAU;
      this.flutter[f + 1] = (3.5 + rng() * 4) * (this.reducedMotion ? .45 : 1);
      this.flutter[f + 2] = (.22 + rng() * .3) * (this.reducedMotion ? .5 : 1);
      this.flutter[f + 3] = .45 + rng() * .5;
      this.base[b] = rng() * TAU;
      this.base[b + 1] = (2.4 + rng() * 2.8) * (this.reducedMotion ? .35 : 1);
      this.base[b + 2] = rng() * TAU;
      this.base[b + 3] = .84 + rng() * .24;
      this.age[i] = 0; this.restAge[i] = -1;
      this.pose(i);
    }
    this.points.visible = this.live > 0;
    this.touch();
  }

  /**
   * Lay out one feather's current turn/roll/shade. While airborne the vane
   * rocks between face-on and edge-on and catches a little more/less light;
   * on the ground it lies flat in a dimmer, grounded light.
   */
  private pose(i: number): void {
    const b = i * 4, t = Math.max(0, this.age[i]);
    const rock = this.base[b + 2] + t * this.base[b + 1];
    if (this.restAge[i] >= 0) {
      this.roll[i] += (1 - this.roll[i]) * .34;
      this.shade[i] = this.base[b + 3] * .68;
      return;
    }
    const flutterPhase = this.flutter[i * 4];
    const motion = this.reducedMotion ? .2 : 1;
    this.turn[i] = this.base[b] + (Math.sin(flutterPhase) * .8 + Math.sin(rock * .7) * .17) * motion;
    const face = Math.abs(Math.cos(rock));
    this.roll[i] = this.reducedMotion ? .58 + .42 * face : .22 + .78 * face;
    this.shade[i] = this.base[b + 3] * (.91 + .09 * Math.cos(flutterPhase * 1.3));
  }

  /** One fixed tick: drag, flutter, wind drift; landing and fading. */
  step(dt: number, groundAt: (x: number, z: number) => number, wind: { x: number; z: number }): void {
    if (this.live === 0) return;
    const drag = Math.exp(-2.4 * dt), settle = 1 - Math.exp(-2 * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.age[i] < 0) continue;
      this.age[i] += dt;
      const j = i * 3, f = i * 4;
      if (this.restAge[i] >= 0) {
        this.restAge[i] += dt;
        this.alpha[i] = 1 - Math.min(1, Math.max(0, (this.restAge[i] - REST_S) / FADE_S));
      } else {
        this.velocity[j] *= drag; this.velocity[j + 2] *= drag;
        this.velocity[j + 1] += (-this.flutter[f + 3] - this.velocity[j + 1]) * settle;
        this.flutter[f] += this.flutter[f + 1] * dt;
        const sway = this.flutter[f + 2];
        this.position[j] += (this.velocity[j] + Math.cos(this.flutter[f]) * sway + wind.x) * dt;
        this.position[j + 1] += (this.velocity[j + 1] + Math.sin(this.flutter[f] * 2) * sway * .35) * dt;
        this.position[j + 2] += (this.velocity[j + 2] + Math.sin(this.flutter[f] * .7) * sway + wind.z) * dt;
        const ground = groundAt(this.position[j], this.position[j + 2]) + .02;
        if (this.position[j + 1] <= ground) { this.position[j + 1] = ground; this.restAge[i] = 0; }
      }
      this.pose(i);
      if (this.alpha[i] <= 0 || this.age[i] > MAX_LIFE_S) {
        this.age[i] = -1; this.restAge[i] = -1; this.alpha[i] = 0; this.live--;
      }
    }
    this.points.visible = this.live > 0;
    this.touch();
  }

  /** Clear every feather (a new hunt, or tests). */
  clear(): void {
    this.age.fill(-1); this.restAge.fill(-1); this.alpha.fill(0); this.turn.fill(0); this.roll.fill(1); this.shade.fill(1);
    this.live = 0; this.next = 0;
    this.points.visible = false; this.touch();
  }

  /** Follow a live preference change: calm or restore airborne feathers
   * without resetting age, position or the current rocking phase. */
  setReducedMotion(reduced: boolean): void {
    const next = !!reduced;
    if (this.reducedMotion === next) return;
    this.reducedMotion = next;
    const flutterRate = next ? .45 : 1 / .45, sway = next ? .5 : 1 / .5, rockRate = next ? .35 : 1 / .35;
    for (let i = 0; i < this.capacity; i++) {
      if (this.age[i] < 0 || this.restAge[i] >= 0) continue;
      const t = Math.max(0, this.age[i]), f = i * 4, b = i * 4;
      const oldFlutter = this.flutter[f + 1], newFlutter = oldFlutter * flutterRate;
      this.flutter[f] += t * (oldFlutter - newFlutter);
      this.flutter[f + 1] = newFlutter;
      this.flutter[f + 2] *= sway;
      const oldRock = this.base[b + 1], newRock = oldRock * rockRate;
      this.base[b + 2] += t * (oldRock - newRock);
      this.base[b + 1] = newRock;
      this.pose(i);
    }
    this.touch();
  }

  /** Read-only view for tests and telemetry. */
  feather(i: number): { x: number; y: number; z: number; alpha: number; landed: boolean;
    turn: number; roll: number; shade: number; size: number } | null {
    if (this.age[i] < 0) return null;
    return { x: this.position[i * 3], y: this.position[i * 3 + 1], z: this.position[i * 3 + 2], alpha: this.alpha[i],
      landed: this.restAge[i] >= 0, turn: this.turn[i], roll: this.roll[i], shade: this.shade[i], size: this.size[i] };
  }

  dispose(): void {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }

  private touch(): void {
    for (const attr of this.attrs) attr.needsUpdate = true;
  }
}
