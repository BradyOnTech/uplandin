import * as THREE from 'three';
import type { Hunt3DSystem } from './hunt3d';
import { playBirdCall, playBirdFlock, playDogBreath, playDogCollar, playDogMovement, playHandoff, playFarSound, playHeartbeat, playHullDrop, prepareBirdSounds,
  prepareDogSounds, prepareFarSounds, prepareStepSounds, setFieldTension, startFieldAmbience, type BirdSound, type DogCollarSound,
  type HandoffSound, type SoundDirection } from '../../audio';
import { FAR_SOUND_GAIN, farSoundWait, nextFarSound } from '../fieldSoundscape';
import type { Condition } from '../../game/conditions';
import type { Month } from '../../game/season';
import { DogBreathing, type DogLife } from '../sound/dogSounds';
import { hullSurface } from '../sound/gunFoley';
import { DOG_MOVE_STRIDE, stepSurface } from '../sound/stepSounds';
import type { GroundSample } from '../../game/landscape';
import { AMBIENT_BIRD_GAIN, CoveyCalls, CoveyGathering, groundBirdWait, groundSpace, nextGroundBird, QUARRY_CALL_GAIN, QUARRY_VOICES,
  type HeardBird } from '../sound/fieldBirds';
import { getArea } from '../../game/areas';
import { mulberry32 } from '../../game/math';
import type { Ctx, Subsystem } from '../engine';
import { DogCollarCadence, dogBellInterval, dogCollarGain, dogCollarMode, dogHandoffGain, type DogCollarCue } from '../dogCollarAudio';
import type { TerrainSystem } from './terrain';
import { viewCamera } from '../viewCamera';
interface Collar {
  x: number; z: number; quietFor: number; positioned: boolean;
  cadence: DogCollarCadence; kind: DogCollarCue | null; sound?: DogCollarSound;
  soundKind?: DogCollarCue;
}
export class FieldAudioSystem implements Subsystem {
  readonly id = 'field-audio';
  private ambience: ReturnType<typeof startFieldAmbience> = null;
  /** The land's own birds, and the quarry's voices (sound/fieldBirds.ts). */
  private readonly random: () => number;
  private nextBird = Infinity;
  /** The working country beyond the property, on its own stream so the birds keep theirs. */
  private readonly farRandom: () => number;
  private nextFar = Infinity;
  private listenAgain = 0;
  private readonly gathering: CoveyGathering;
  private readonly coveyCalls: CoveyCalls;
  private birdSounds = new Set<BirdSound>();
  private birdPosition = { x: 0, z: 0 };
  private birdOffset = new THREE.Vector3();
  /** Each dog's breathing, heard close by. */
  private breathing = new Map<number, DogBreathing>();
  private breathOffset = new THREE.Vector3();
  private abort = new AbortController();
  private capture = false;
  private disposed = false;
  private hidden = false;
  private dogs = new Map<number, { x: number; z: number; distance: number }>();
  private dogGround: GroundSample = { height: 0, slope: 0, gradeX: 0, gradeZ: 0, rockiness: 0, vegetation: 0, moisture: 0 };
  private collars = new Map<number, Collar>();
  /** Each dog's last carried bird id (or null): detects a real take once. */
  private carried = new Map<number, number | null>();
  private handoffs = new Set<HandoffSound>();
  private terrain!: TerrainSystem;
  private hunt!: Hunt3DSystem;
  private pointRevisions = new Map<number, number>();
  private dogPosition = { x: 0, z: 0 };
  private forward = new THREE.Vector3();
  private collarOffset = new THREE.Vector3();
  private listenerInverse = new THREE.Quaternion();
  /** Walking in on a point: 0 far off, 1 with the dog at your feet. */
  private tension = 0;
  /** `life` tells what each drawn dog is doing with its mouth and its coat, so what is heard is what is seen. */
  constructor(private readonly areaId?: string, private readonly life?: (slot: number) => DogLife | null) {
    let seed = 0x7f4a7c15;
    for (const char of areaId ?? '') seed = Math.imul(seed ^ char.charCodeAt(0), 0x01000193) >>> 0;
    this.random = mulberry32(seed);
    this.farRandom = mulberry32(seed ^ 0x5bd1e995);
    this.gathering = new CoveyGathering(this.random);
    this.coveyCalls = new CoveyCalls(this.random);
  }
  init(ctx: Ctx): void {
    this.terrain = ctx.get<TerrainSystem>('terrain');
    this.hunt = ctx.get<Hunt3DSystem>('hunt3d');
    this.syncPointRevisions();
    this.capture = new URLSearchParams(location.search).has('capture');
    const signal = this.abort.signal;
    ctx.events.addEventListener('pause', ((e: CustomEvent) => {
      this.dogs.clear();
      this.suspendCollars(); this.silenceBirds(); this.suspendHandoff();
      this.ambience?.setPaused(e.detail || this.hidden);
    }) as EventListener, { signal });
    if (typeof document !== 'undefined') {
      this.hidden = document.hidden;
      document.addEventListener('visibilitychange', () => {
        this.hidden = document.hidden; this.dogs.clear(); this.suspendCollars(); this.silenceBirds(); this.suspendHandoff();
        this.ambience?.setPaused(this.hidden || ctx.paused);
      }, { signal });
    }
    // Release the buffers when leaving, but keep listeners alive for a
    // browser back/forward-cache restore; the next active frame restarts once.
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => {
      this.dogs.clear(); this.suspendCollars(); this.silenceBirds(); this.suspendHandoff(); this.ambience?.stop(); this.ambience = null;
    }, { signal });
    // The first bird calls a little sooner than the rest.
    this.nextBird = ctx.time + groundBirdWait(this.areaId, ctx.timeOfDay, this.random, this.month(this.hunt)) * .5;
    this.nextFar = ctx.time + farSoundWait(this.areaId, this.farRandom) * .4;
    if (!this.capture) {
      prepareBirdSounds(this.areaId, this.areaId ? getArea(this.areaId).speciesMix.map(share => share.speciesId) : []);
      prepareFarSounds(this.areaId);
      prepareDogSounds(this.hunt.dogCount());
      prepareStepSounds();
    }
    ctx.events.addEventListener('hull-landed', ((e: CustomEvent<{ x: number; y: number; z: number; speed: number }>) =>
      this.hullLanded(ctx, e.detail)) as EventListener, { signal });
    // A bird going up at the hunter's feet: the pulse jumps.
    ctx.events.addEventListener('close-flush', ((e: CustomEvent<{ intensity: number }>) => {
      if (!this.capture && !this.hidden && !ctx.paused) playHeartbeat(e.detail.intensity);
      this.tension = 0; this.applyTension();
    }) as EventListener, { signal });
  }
  /** A fired hull touching down: a clink on the rimrock, a tick in the grass. */
  private hullLanded(ctx: Ctx, landing: { x: number; y: number; z: number; speed: number }): void {
    if (this.capture || this.hidden || ctx.paused) return;
    const dx = landing.x - viewCamera(ctx).position.x, dz = landing.z - viewCamera(ctx).position.z;
    const flat = Math.hypot(dx, dz), distance = Math.hypot(flat, landing.y - viewCamera(ctx).position.y);
    if (!(distance < 25)) return;
    viewCamera(ctx).getWorldDirection(this.forward);
    const horizontal = Math.hypot(this.forward.x, this.forward.z);
    const pan = flat > .05 && horizontal > .01 ? (-this.forward.z * dx + this.forward.x * dz) / (flat * horizontal) : 0;
    playHullDrop(hullSurface(this.areaId), Math.min(1, landing.speed / 4.5) / (1 + distance / 3), pan * .8);
  }
  private applyTension(): void {
    this.ambience?.setTension?.(this.tension);
    setFieldTension(this.tension);
  }
  /**
   * The dog going from carrying a bird to having it taken is the real handoff.
   * First sight seeds each slot, so a loaded/replayed hunt and a stale retrieve
   * stay silent; a carry cleared without the bird becoming retrieved (dropped,
   * escaped, recalled) is not a take. One cue per dog and bird supports a brace.
   */
  private updateHandoff(ctx: Ctx, hunt: Hunt3DSystem): void {
    const count = hunt.dogCount();
    if (this.carried.size > count) for (const slot of this.carried.keys()) if (slot >= count) this.carried.delete(slot);
    for (let slot = 0; slot < count; slot++) {
      const now = hunt.dog(slot).carryingBirdId;
      if (!this.carried.has(slot)) { this.carried.set(slot, now); continue; }
      const before = this.carried.get(slot) ?? null;
      if (before === now) continue;
      this.carried.set(slot, now);
      if (before === null || now !== null) continue;
      const bird = hunt.huntState().birds.find(candidate => candidate.id === before);
      if (!bird || bird.state !== 'retrieved') continue;
      const position = hunt.dogWorld(this.dogPosition, slot);
      this.collarOffset.set(position.x, this.terrain.heightAt(position.x, position.z) + .55, position.z).sub(viewCamera(ctx).position);
      const distance = this.collarOffset.length();
      this.collarOffset.applyQuaternion(this.listenerInverse);
      const sound = playHandoff(dogHandoffGain(distance), { x: this.collarOffset.x, y: this.collarOffset.y, z: this.collarOffset.z }, slot);
      if (sound?.active) this.handoffs.add(sound);
    }
  }
  /** How close the hunter is to a standing point, 0..1. */
  private pointTension(ctx: Ctx, hunt: Hunt3DSystem): number {
    let tension = 0;
    for (let slot = 0; slot < hunt.dogCount(); slot++) {
      if (hunt.dog(slot).state !== 'pointing') continue;
      const dog = hunt.dogWorld(this.dogPosition, slot);
      const distance = Math.hypot(dog.x - ctx.camera.position.x, dog.z - ctx.camera.position.z);
      const t = Math.min(1, Math.max(0, (45 - distance) / 35));
      tension = Math.max(tension, t * t * (3 - 2 * t));
    }
    return tension;
  }
  update(ctx: Ctx, dt = 1 / 60): void {
    if (this.capture || this.disposed || this.hidden || ctx.paused || !(dt > 0)) return;
    this.ambience ??= startFieldAmbience(this.areaId);
    const hunt = ctx.get<Hunt3DSystem>('hunt3d');
    this.ambience?.setWind?.(hunt.huntState().windStrength);
    // The day before the hour: a January evening never makes crickets.
    this.ambience?.setConditions?.(this.condition(hunt), this.month(hunt));
    this.ambience?.setHour?.(ctx.timeOfDay);
    const target = this.pointTension(ctx, hunt);
    this.tension += (target - this.tension) * Math.min(1, dt * (target > this.tension ? 1.5 : 4));
    this.applyTension();
    viewCamera(ctx).getWorldDirection(this.forward);
    viewCamera(ctx).getWorldQuaternion(this.listenerInverse).invert();
    if (this.handoffs.size > 0) for (const sound of this.handoffs) if (!sound.active) this.handoffs.delete(sound);
    this.updateHandoff(ctx, hunt);
    for (let slot = 0; slot < hunt.dogCount(); slot++) {
      const position = hunt.dogWorld(this.dogPosition, slot);
      this.updateCollar(ctx, hunt, slot, position, dt);
      this.updateBreath(ctx, hunt, slot, position, dt);
      const previous = this.dogs.get(slot);
      if (!previous) { this.dogs.set(slot, { ...position, distance: 0 }); continue; }
      const moved = Math.hypot(position.x-previous.x, position.z-previous.z);
      previous.x = position.x; previous.z = position.z;
      if (moved > 8) { previous.distance = 0; continue; } // Relocation is not a footfall.
      const gait = hunt.dog(slot).gait;
      if (gait === 'still') { previous.distance = 0; continue; }
      const stride = DOG_MOVE_STRIDE[gait];
      previous.distance += moved;
      if (previous.distance < stride) continue;
      previous.distance %= stride;
      const dx = position.x-viewCamera(ctx).position.x, dz = position.z-viewCamera(ctx).position.z;
      const distance = Math.hypot(dx, dz);
      if (distance >= 18) continue;
      const cover = (hunt.coverPatches?.() ?? []).some(p => Math.abs(position.x-p.cx)<p.hx && Math.abs(position.z-p.cz)<p.hz);
      const ground = hunt.surfaceAtWorld?.(position.x, position.z, this.dogGround);
      const surface = ground ? stepSurface(ground, cover, 0) : cover ? 'cover' : 'grass';
      const horizontal = Math.hypot(this.forward.x, this.forward.z);
      const pan = distance > .01 && horizontal > .01
        ? (-this.forward.z*dx+this.forward.x*dz)/(distance*horizontal) : 0;
      playDogMovement(surface, gait, .09*(1-distance/18)**2, pan);
    }
    for (const [slot, collar] of this.collars) if (slot >= hunt.dogCount()) {
      collar.sound?.stop(); this.collars.delete(slot);
    }
    // The land's birds hush while the hunter walks in on a point.
    if (ctx.time > this.nextBird) {
      if (this.tension < .2) this.groundBird(ctx, this.month(hunt));
      this.nextBird = ctx.time + groundBirdWait(this.areaId, ctx.timeOfDay, this.random, this.month(hunt));
    }
    if (ctx.time > this.nextFar) {
      if (this.tension < .2) this.farSound(ctx, hunt);
      this.nextFar = ctx.time + farSoundWait(this.areaId, this.farRandom);
    }
    if (ctx.time >= this.listenAgain) { this.listenAgain = ctx.time + 1; this.quarryCall(ctx, hunt); }
  }

  /** Listener-relative direction to a bearing (clockwise from -Z) and elevation. */
  private bearingDirection(bearing: number, elevation: number): SoundDirection {
    const flat = Math.cos(elevation);
    this.birdOffset.set(Math.sin(bearing) * flat, Math.sin(elevation), -Math.cos(bearing) * flat).applyQuaternion(this.listenerInverse);
    return { x: this.birdOffset.x, y: this.birdOffset.y, z: this.birdOffset.z };
  }
  private keep(sound: BirdSound | undefined): void {
    for (const old of this.birdSounds) if (!old.active) this.birdSounds.delete(old);
    if (sound) this.birdSounds.add(sound);
  }
  /** The day's weather and month, as the hunt was set up. */
  private condition(hunt: Hunt3DSystem): Condition { return hunt.condition?.() ?? 'mild'; }
  private month(hunt: Hunt3DSystem): Month { return hunt.month?.() ?? 'October'; }
  /** A far sound from the working country: low on the horizon, never close. A
   * strong wind or rain carries less of it to the hunter. */
  private farSound(ctx: Ctx, hunt: Hunt3DSystem): void {
    const pick = nextFarSound(this.areaId, ctx.timeOfDay, this.month(hunt), this.farRandom);
    if (!pick) return;
    const condition = this.condition(hunt), masked = (hunt.huntState().windStrength === 'strong' ? .6 : 1) * (condition === 'rain' ? .55 : condition === 'snow' ? .75 : 1);
    this.keep(playFarSound(pick.sound.kind, { distance: pick.distance, direction: this.bearingDirection(pick.bearing, .01),
      space: groundSpace(this.areaId), gain: pick.sound.gain * FAR_SOUND_GAIN * masked }));
  }
  /** One of the land's own birds: from the cover around, or crossing the sky. */
  private groundBird(ctx: Ctx, month: Month): void {
    const pick = nextGroundBird(this.areaId, ctx.timeOfDay, this.random, month);
    if (!pick) return;
    const { bird } = pick, height = bird.overhead ? .45 + this.random() * .45 : .03;
    const turn = (this.random() < .5 ? -1 : 1) * (.7 + this.random() * .6);
    const placement = { distance: pick.distance, direction: this.bearingDirection(pick.bearing, height),
      to: bird.overhead ? this.bearingDirection(pick.bearing + turn, height * .8) : undefined,
      space: groundSpace(this.areaId), gain: bird.gain * AMBIENT_BIRD_GAIN };
    this.keep('flock' in bird ? playBirdFlock(bird.flock, placement, pick.seed) : playBirdCall(bird.call, placement));
  }
  /** The quarry, heard only from real birds: a scattered covey gathering, an unfound covey calling. */
  private quarryCall(ctx: Ctx, hunt: Hunt3DSystem): void {
    const singles: HeardBird[] = [], coveys = new Map<number, HeardBird>(), camera = viewCamera(ctx).position;
    for (const bird of hunt.huntState().birds) {
      if (bird.state !== 'hidden' || !QUARRY_VOICES[bird.speciesId]) continue;
      hunt.simToWorld(bird.pos.x, bird.pos.y, this.birdPosition);
      // Singles gather as the covey they were scattered from, each calling from where it went down.
      const heard = { id: bird.id, coveyId: bird.single ? bird.scatteredFrom ?? bird.coveyId : bird.coveyId, speciesId: bird.speciesId, x: this.birdPosition.x, z: this.birdPosition.z,
        distance: Math.hypot(this.birdPosition.x - camera.x, this.birdPosition.z - camera.z) };
      if (bird.single || bird.heldSingle) singles.push(heard);
      else if (!coveys.has(bird.coveyId)) coveys.set(bird.coveyId, heard);
    }
    const call = this.gathering.update(ctx.time, singles) ?? this.coveyCalls.update(ctx.time, ctx.timeOfDay, [...coveys.values()]);
    if (!call || this.tension >= .2) return;
    this.birdOffset.set(call.x, this.terrain.heightAt(call.x, call.z) + .2, call.z).sub(camera).applyQuaternion(this.listenerInverse);
    this.keep(playBirdCall(call.call, { distance: call.distance, direction: { x: this.birdOffset.x, y: this.birdOffset.y, z: this.birdOffset.z },
      space: groundSpace(this.areaId), gain: QUARRY_CALL_GAIN }));
  }
  /** Panting that quickens with work, a nose on scent, a held breath on point. */
  private updateBreath(ctx: Ctx, hunt: Hunt3DSystem, slot: number, position: { x: number; z: number }, dt: number): void {
    let breath = this.breathing.get(slot);
    if (!breath) { breath = new DogBreathing(); this.breathing.set(slot, breath); }
    this.breathOffset.set(position.x, this.terrain.heightAt(position.x, position.z) + .5, position.z).sub(viewCamera(ctx).position);
    const dog = hunt.dog(slot);
    const heard = breath.advance(dt, dog, this.breathOffset.length(), this.life?.(slot) ?? undefined);
    if (!heard) return;
    this.breathOffset.applyQuaternion(this.listenerInverse);
    const carrying = dog.state === 'retrieving' && dog.carryingBirdId !== null;
    playDogBreath(heard.cue, heard.level, { x: this.breathOffset.x, y: this.breathOffset.y, z: this.breathOffset.z }, carrying);
  }
  private silenceBirds(): void {
    for (const sound of this.birdSounds) sound.stop();
    this.birdSounds.clear();
  }
  private suspendHandoff(): void {
    for (const sound of this.handoffs) sound.stop();
    this.handoffs.clear();
    this.carried.clear();
  }
  private updateCollar(ctx: Ctx, hunt: Hunt3DSystem, slot: number, position: { x: number; z: number }, dt: number): void {
    let collar = this.collars.get(slot);
    if (!collar) {
      collar = { ...position, positioned: false, quietFor: Infinity, cadence: new DogCollarCadence(), kind: null };
      this.collars.set(slot, collar);
    }
    const moved = collar.positioned ? Math.hypot(position.x - collar.x, position.z - collar.z) : 0;
    collar.x = position.x; collar.z = position.z; collar.positioned = true;
    // Fixed simulation positions can repeat over several render frames. Keep
    // the physical movement indication across those frames, not across stops.
    collar.quietFor = moved > .005 && moved < 8 ? 0 : collar.quietFor + dt;
    const dog = hunt.dog(slot);
    const gearTier = hunt.trackingGearTier(), revision = hunt.dogPointRevision(slot);
    const pointed = revision > (this.pointRevisions.get(slot) ?? revision);
    this.pointRevisions.set(slot, revision);
    const kind = dogCollarMode(dog.state, dog.gait, gearTier, collar.quietFor < .12);
    // A real, brief point may have already become a rise by this render. Its
    // short locate tone may finish, but an old movement bell stops on point.
    if ((kind !== collar.kind && collar.soundKind !== 'beeper') || moved >= 8) { collar.sound?.stop(); collar.sound = undefined; }
    collar.kind = kind;
    this.collarOffset.set(position.x, this.terrain.heightAt(position.x, position.z) + .65, position.z).sub(viewCamera(ctx).position);
    const distance = this.collarOffset.length();
    this.collarOffset.applyQuaternion(this.listenerInverse);
    if (collar.soundKind && collar.sound?.active) collar.sound.updateSpatial(dogCollarGain(collar.soundKind, distance), this.collarOffset);
    if (moved >= 8) { collar.cadence.suspend(); return; }
    const cue = collar.cadence.advance(dt, kind, gearTier >= 1 && pointed, dogBellInterval(dog.state, dog.gait, dog.scentStage));
    if (cue) {
      collar.sound?.stop();
      collar.sound = playDogCollar(cue, dogCollarGain(cue, distance), this.collarOffset, slot);
      collar.soundKind = cue;
    }
  }
  private suspendCollars(): void {
    this.syncPointRevisions();
    for (const collar of this.collars.values()) {
      collar.sound?.stop(); collar.sound = undefined;
      collar.cadence.suspend(); collar.positioned = false; collar.quietFor = Infinity;
    }
  }
  private syncPointRevisions(): void {
    for (let slot = 0; slot < this.hunt.dogCount(); slot++) this.pointRevisions.set(slot, this.hunt.dogPointRevision(slot));
  }
  dispose(): void {
    this.disposed = true; this.dogs.clear(); this.suspendCollars(); this.silenceBirds(); this.suspendHandoff(); this.collars.clear();
    this.abort.abort(); this.ambience?.stop(); this.ambience = null;
    setFieldTension(0);
  }
}
