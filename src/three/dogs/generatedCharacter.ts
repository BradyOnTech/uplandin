import * as THREE from 'three';
import type { ModeledBreedId } from '../../game/dogCoats';
import type { GeneratedFieldPerformance } from './generatedScentMotion';

/**
 * What the dog shows of itself between the big actions: where it looks and
 * when it blinks, what its ears, mouth and nose are doing, when it checks on
 * its handler, shakes itself off or wags at a kind word, and how it stands on
 * this particular point.
 *
 * It reads only what the shared hunt already tells the presentation, and it
 * decides nothing: no foot, bird or outcome hangs on it. It is deterministic,
 * so a replayed hunt shows the same dog, and it allocates nothing a frame.
 */
export interface CharacterInput {
  performance: GeneratedFieldPerformance;
  moving: boolean;
  /** Pace over the ground (m/s). */
  speed: number;
  /** How far into its point the dog is (0..1). */
  presence: number;
  /** A bird is in its mouth, or it is reaching for one. */
  mouthFull: boolean;
  /** 0 fresh, 1 at a sustained run (generatedVitality.ts). */
  exertion: number;
  /** Depth of the water it stands in (m). */
  depth: number;
  /** Roading foot scent: the nose stays down to it. */
  roading: boolean;
  /** Stopped on "whoa" rather than waiting for a slow handler. */
  whoa: boolean;
  /** Nothing asked of it: it may stand easy. */
  idle: boolean;
}

/** How readily each breed drops its nose, and how low it sets on a close bird (m). */
const BREED: Record<ModeledBreedId, { ground: number; low: number; pawUp: number; twist: number }> = {
  // The pointer: tall and hard, a forepaw up nearly every time.
  gsp: { ground: .65, low: .055, pawUp: .88, twist: .85 },
  // The setter "sets": it sinks toward a close bird, its paws more often down.
  'english-setter': { ground: .45, low: .100, pawUp: .72, twist: 1 },
  // The griffon stands foursquare and works the ground.
  griffon: { ground: 1, low: .040, pawUp: .64, twist: .65 },
  // The cocker never points; its nose is hardly ever off the ground.
  'english-cocker': { ground: 1, low: .040, pawUp: 0, twist: .65 },
  // The pointer hunts the wind, not the ground, and stands as tall as it can.
  'english-pointer': { ground: .30, low: .030, pawUp: .80, twist: 1 },
  // The Vizsla drops its head and creeps in low.
  vizsla: { ground: .75, low: .085, pawUp: .82, twist: .90 },
  // The Brittany stops where it is, whichever way it happens to be facing.
  'american-brittany': { ground: .80, low: .050, pawUp: .58, twist: 1.1 },
};

/** Lifted forepaw (0 left, 1 right, -1 neither) and what makes this point its own. */
export interface PointStyle {
  paw: -1 | 0 | 1;
  /** How far it sinks for a bird right under its nose (m), and its habit today (-1..1 of a little). */
  low: number;
  /** Tail carried higher or lower than the breed's own (rad). */
  tail: number;
  /** The share of the turn to the scent taken by the head and neck. */
  twist: number;
  /** Nose higher or lower (rad). */
  nose: number;
}

const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;
const toward = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-dt * rate));

/** A shake runs from the head to the tail; each part starts this much later (s) and lasts this long. */
export const SHAKE = { head: 0, chest: .10, hips: .24, tail: .36, length: 1.05 } as const;
export const SHAKE_S = SHAKE.tail + SHAKE.length;
const TAU = Math.PI * 2;

export class GeneratedCharacter {
  /** Lids: 0 wide open, 1 shut. */
  lids = 0;
  /** Where the eyes rest in the head when nothing holds them (rad; yaw to the dog's +x, pitch up). */
  readonly wander = { yaw: 0, pitch: 0 };
  /** Ears: 0 hanging, 1 pricked, below 0 laid back. */
  readonly ears = { left: 0, right: 0 };
  /** Mouth open to pant (rad), and how far the tongue is out (0..1). */
  jaw = 0;
  tongue = 0;
  /** The breath the tongue rides on (rad, wrapped). */
  breath = 0;
  /** Nose to the ground (0..1), and the quick nod of its sniffing (rad). */
  nose = 0;
  sniff = 0;
  /** Head cocked to one side (rad). */
  tilt = 0;
  /** It wants to look at its handler: with its head, or on point only with its eyes. */
  lookBack = false;
  eyesBack = false;
  /** Pleased with itself, dying away over a few seconds (0..1). */
  pleased = 0;
  wagPhase = 0;
  /** Water in the coat (0..1). */
  wet = 0;
  /** How hot the dog has run: rises over a cast, cools over a minute. */
  heat = 0;
  /** Seconds into a shake, or -1, and its strength. */
  shakeAge = -1;
  shakeForce = 0;
  /** Counts shakes begun, for whoever sounds or splashes them. */
  shakes = 0;
  point: PointStyle;
  private breed: ModeledBreedId;
  private points = 0;
  private seed = 0x51ed270b;
  private reduced = false;
  private stillFor = 0;
  private pointFor = 0;
  private landFor = 9;
  private blinkIn = 2.4;
  private blinkAge = -1;
  private darkAgain = false;
  private glanceIn = 1;
  private noseIn = 5;
  private noseFor = 0;
  private noseDepth = 0;
  private backIn = 2;
  private backFor = 0;
  private shakeIn = 14;
  private release = -1;
  private twitchIn = 4;
  private twitch = 0;
  private twitchLeft = true;
  private tilted = 0;
  /** A kind word is still sinking in: the wag swells rather than starting mid-swing. */
  private patted = false;
  private open = 0;

  constructor(breed: ModeledBreedId) { this.breed = breed; this.point = this.classic(); }

  /** Deterministic: a replay blinks and looks round the same way. */
  private random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  private between(low: number, high: number) { return low + (high - low) * this.random(); }

  private classic(): PointStyle { return { paw: 0, low: BREED[this.breed].low, tail: 0, twist: BREED[this.breed].twist, nose: 0 }; }

  /**
   * Called as the dog starts into a point. Its first of the day is the
   * breed's own classic; after that no two are quite alike. A dog that slams
   * in off a run stops on the feet it has.
   */
  choosePoint(slam: boolean, near: number): PointStyle {
    const breed = BREED[this.breed];
    if (this.points++ === 0) { this.point = this.classic(); return this.point; }
    // The raised paw is the picture of a point. Right on top of the bird it is a little less ready to lift a foot.
    const up = this.random() < breed.pawUp * (slam ? .85 : 1) * (1 - .30 * near);
    this.point = {
      paw: up ? this.random() < .62 ? 0 : 1 : -1,
      low: breed.low * this.between(.75, 1.25),
      tail: this.between(-.10, .10) * (this.breed === 'english-setter' ? 1.4 : 1),
      twist: breed.twist,
      nose: this.between(-.05, .05),
    };
    return this.point;
  }

  /** "Good dog." */
  praise(): void { this.patted = true; this.backFor = Math.max(this.backFor, 2.2); this.lookBack = true; }

  setReducedMotion(reduced: boolean): void { this.reduced = reduced; if (reduced) this.shakeAge = -1; }

  reset(): void {
    this.patted = false;
    this.lids = this.jaw = this.tongue = this.breath = this.nose = this.sniff = this.tilt = this.pleased = this.wet = this.heat = this.open = 0;
    this.wander.yaw = this.wander.pitch = this.ears.left = this.ears.right = 0;
    this.lookBack = this.eyesBack = false; this.shakeAge = -1; this.stillFor = this.pointFor = 0; this.release = -1; this.noseFor = this.backFor = 0;
  }

  /** The strength of the shake at one part of the dog, -1..1 as it swings. */
  shakeAt(delay: number): number {
    if (this.shakeAge < 0) return 0;
    const t = this.shakeAge - delay;
    if (t <= 0 || t >= SHAKE.length) return 0;
    // It starts slow, whips through its middle and runs down.
    const swell = Math.sin(Math.PI * Math.pow(t / SHAKE.length, .8));
    return this.shakeForce * swell * Math.sin(TAU * (5.4 * t - .7 * t * t));
  }
  /** How hard it is shaking anywhere (0..1). */
  get shaking(): number { return this.shakeAge < 0 ? 0 : this.shakeForce * Math.sin(Math.PI * clamp(this.shakeAge / SHAKE_S, 0, 1)); }

  update(dt: number, on: CharacterInput): void {
    const seconds = Math.max(0, dt);
    if (seconds === 0) return;
    const { performance, moving, presence } = on, pointing = presence > .5;
    const scenting = performance === 'checking' || performance === 'locating' || performance === 'stalking' || performance === 'locking';
    this.stillFor = moving ? 0 : this.stillFor + seconds;
    // A long point holds a dog wound up; let go of it, it shakes the strain off.
    if (pointing) this.pointFor += seconds;
    else if (this.pointFor > 0) { this.release = this.pointFor > 5 && !this.reduced ? 0 : -1; this.pointFor = 0; }
    if (this.patted) { this.pleased = Math.min(1, this.pleased + seconds / .45); this.patted = this.pleased < 1; }
    else this.pleased = Math.max(0, this.pleased - seconds / 3.2);
    this.wagPhase += seconds * (9 + 4 * this.pleased);

    this.shake(seconds, on, scenting || pointing);
    this.lookAround(seconds, on, scenting, pointing);
    this.workNose(seconds, on, scenting);
    this.pant(seconds, on, scenting || presence > .15);
    this.listen(seconds, performance, moving, pointing);
    this.blink(seconds, performance, pointing);
  }

  private shake(dt: number, on: CharacterInput, busy: boolean): void {
    if (on.depth > .12) { this.wet = Math.min(1, this.wet + dt * (on.depth > .3 ? 2.5 : .7)); this.landFor = 0; }
    else { this.landFor += dt; this.wet = Math.max(0, this.wet - dt * .012); }
    const free = !busy && !on.mouthFull && on.depth < .05;
    if (this.shakeAge >= 0) {
      // Birds are more interesting than a dry coat.
      if (!free) this.shakeForce = Math.max(0, this.shakeForce - dt / .12);
      this.shakeAge += dt;
      if (this.wet > 0) this.wet = Math.max(0, this.wet - dt * .42 * this.shakeForce);
      if (this.shakeAge >= SHAKE_S || this.shakeForce <= 0) this.shakeAge = -1;
      return;
    }
    if (this.reduced || !free) { if (busy) this.release = -1; return; }
    if (this.release >= 0) this.release += dt;
    if (this.wet > .30 && (on.moving ? this.landFor > 1.1 : this.landFor > .35)) this.startShake(on.moving ? .75 : 1);
    else if (this.release > .7) this.startShake(on.moving ? .5 : .85);
    else if (on.idle && this.stillFor > 3 && (this.shakeIn -= dt) <= 0) { this.shakeIn = this.between(26, 60); this.startShake(this.between(.65, 1)); }
  }
  private startShake(force: number): void { this.shakeAge = 0; this.shakeForce = force; this.shakes++; this.release = -1; }

  private lookAround(dt: number, on: CharacterInput, scenting: boolean, pointing: boolean): void {
    // Who it looks to: a waiting dog keeps asking where you have got to; one
    // at your side looks up now and then. On point only the eyes dare move.
    const asks = !on.moving && !on.mouthFull && !scenting && (performanceAsks(on) || this.pleased > 0);
    if (!asks) { this.lookBack = false; this.backFor = 0; if (!pointing) { this.backIn = Math.min(this.backIn, 1.2); this.eyesBack = false; } }
    if (asks || pointing) {
      if (this.backFor > 0) { this.backFor -= dt; if (this.backFor <= 0) { this.lookBack = this.eyesBack = false; this.tilted = 0; } }
      else if ((this.backIn -= dt) <= 0) {
        if (pointing) { this.eyesBack = this.pointFor > 2.5; this.backFor = this.between(.55, 1.05); this.backIn = this.between(4.5, 10); }
        else {
          this.lookBack = true;
          this.backFor = on.whoa ? this.between(2.5, 5) : this.between(1.1, 2.6);
          this.backIn = on.whoa ? this.between(.8, 1.8) : performanceAsks(on) && on.idle ? this.between(2.5, 7) : this.between(1.4, 3.2);
          // Now and then it wonders about you.
          if (this.random() < .32) this.tilted = (this.random() < .5 ? -1 : 1) * this.between(.16, .28);
        }
      }
    }
    this.tilt = toward(this.tilt, this.lookBack && !this.reduced ? this.tilted : 0, 7, dt);
    // Between times the eyes drift and settle in small quick moves.
    if ((this.glanceIn -= dt) <= 0) {
      const free = pointing ? .02 : on.moving ? .10 : scenting ? .06 : .30;
      const yaw = this.random() < .35 ? 0 : (this.random() * 2 - 1) * free;
      if (Math.abs(yaw - this.wander.yaw) > .24) this.blinkIn = Math.min(this.blinkIn, .02);
      this.wander.yaw = yaw; this.wander.pitch = (this.random() - .45) * free * .5;
      this.glanceIn = pointing ? this.between(.5, 1.4) : this.between(.35, 2.4);
    }
  }

  private workNose(dt: number, on: CharacterInput, scenting: boolean): void {
    const ground = BREED[this.breed].ground, nosing = on.performance === 'search' && on.moving && on.speed < 2.8, easy = on.idle && this.stillFor > 2.5 && !this.lookBack;
    let depth = 0;
    if (on.mouthFull || this.shakeAge >= 0 || on.depth > .2) this.noseFor = 0;
    else if (on.roading && on.performance === 'locating') depth = .55 + .45 * ground;
    else if (nosing || easy) {
      if (this.noseFor > 0) { this.noseFor -= dt; depth = this.noseDepth; }
      else if ((this.noseIn -= dt) <= 0) {
        this.noseIn = easy ? this.between(7, 18) : this.between(3.5, 11) / (.5 + ground);
        this.noseFor = easy ? this.between(1.4, 3) : this.between(.8, 2); this.noseDepth = clamp((.5 + .5 * ground) * this.between(.8, 1.15), 0, 1);
      }
    } else this.noseFor = 0;
    this.nose = toward(this.nose, depth, depth > this.nose ? 5.5 : 7.5, dt);
    if (this.nose < .0005) this.nose = 0;
    // Drawing scent in: fast, shallow, and never quite even.
    this.breath = (this.breath + dt * TAU * (on.moving ? 3.1 : 3.4 + 1.1 * this.heat)) % TAU;
    const draw = Math.max(this.nose, scenting ? on.performance === 'locking' ? .15 : .5 : 0);
    this.sniff = this.reduced ? 0 : draw * .020 * Math.sin(this.breath * 2);
  }

  private pant(dt: number, on: CharacterInput, busy: boolean): void {
    this.heat = clamp(this.heat + dt * (on.exertion > .35 ? .085 * on.exertion : on.moving ? -.012 : -.026), 0, 1);
    // Scent shuts a panting dog's mouth at once: it breathes through its nose
    // to smell. A handler who watches for it knows before the point does.
    const shut = busy || on.mouthFull || on.depth > .3 || this.nose > .3 || this.shakeAge >= 0;
    const wants = shut ? 0 : smooth(this.heat, .12, .46) * (on.moving ? .72 : 1);
    this.open = toward(this.open, wants, wants < this.open ? 13 : 2.4, dt);
    if (this.open < .002) this.open = 0;
    const beat = this.reduced ? 0 : Math.sin(this.breath);
    this.jaw = this.open * (.27 + .055 * beat);
    this.tongue = smooth(this.open, .25, .95);
  }

  private listen(dt: number, performance: GeneratedFieldPerformance, moving: boolean, pointing: boolean): void {
    let up = pointing ? .75 : ALERT[performance] ?? .1;
    if (this.lookBack) up = Math.max(up, .45);
    // A pleased dog lays them back; a hot one lets them go.
    up = lerp(up, -.55, smooth(this.pleased, .1, .6)); up -= .25 * this.open;
    if (!moving && !pointing && !this.reduced && (this.twitchIn -= dt) <= 0) { this.twitchIn = this.between(2.5, 9); this.twitch = 1; this.twitchLeft = this.random() < .5; }
    this.twitch = Math.max(0, this.twitch - dt / .22);
    const flick = .55 * Math.sin(Math.PI * this.twitch);
    this.ears.left = toward(this.ears.left, up + (this.twitchLeft ? flick : 0), 11, dt); this.ears.right = toward(this.ears.right, up + (this.twitchLeft ? 0 : flick), 11, dt);
  }

  private blink(dt: number, performance: GeneratedFieldPerformance, pointing: boolean): void {
    let rest = pointing || performance === 'marking' || performance === 'checking' ? 0 : performance === 'neutral' ? .14 : .07;
    rest = Math.max(rest, .26 * this.open, .24 * this.nose, .48 * smooth(this.pleased, .1, .7));
    if (this.blinkAge < 0 && (this.blinkIn -= dt) <= 0) {
      this.blinkAge = 0; const twice = !this.darkAgain && this.random() < .16; this.darkAgain = twice;
      this.blinkIn = twice ? .10 : pointing ? this.between(8, 15) : this.between(1.8, 6);
    }
    let shut = 0;
    if (this.blinkAge >= 0) {
      this.blinkAge += dt;
      // Down fast, up slower.
      shut = this.blinkAge < .06 ? smooth(this.blinkAge, 0, .06) : 1 - smooth(this.blinkAge, .085, .20);
      if (this.blinkAge > .20) this.blinkAge = -1;
    }
    // A shaking dog screws its eyes shut.
    if (this.shakeAge >= 0) shut = Math.max(shut, smooth(this.shaking, .05, .3));
    this.lids = Math.max(toward(Math.min(this.lids, 1), rest, 6, dt) * (shut > 0 ? 0 : 1), rest * .6, shut);
  }
}

/** Standing with nothing of its own to do, the dog looks to its handler. */
const performanceAsks = (on: CharacterInput) => on.performance === 'waiting' || on.performance === 'neutral' && on.idle;

/** How far each kind of work pricks the ears. */
const ALERT: Partial<Record<GeneratedFieldPerformance, number>> = { checking: 1, marking: 1, locking: .9, stalking: .8, locating: .55, waiting: .55, point: .75, search: .18, neutral: .08 };
