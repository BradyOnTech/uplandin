import { huntAssists } from '../assistsRuntime';
import type { WetBottomsSystem } from './wetBottoms';
import * as THREE from 'three';
import { playShot, unlockAudio, playActionClick, prepareGunSounds } from '../../audio';
import { GUNS, chokeForShot, getGun, type GunConfig } from '../../game/guns';
import { ShotFx, anchorCall, boresFor, shotCall } from '../shotFx';
import type { Ctx, Subsystem } from '../engine';
import type { BirdsSystem } from './birds';
import type { Hunt3DSystem } from './hunt3d';
import type { TerrainSystem } from './terrain';
import type { PropertyHabitatSystem } from './propertyHabitat';
import type { LandmarksSystem } from './landmarks';
import { terrainBlocksShot } from '../shotVisibility';
import { SHOT_RANGE_M, TravellingShot, WOUND_RANGE_M } from '../shotPattern';
import { GLARE_MISS_THRESHOLD } from '../sunGlare';
import type { SunGlareSystem } from './sunGlareVeil';
import { shotSightPicture, shotAssistancePreference } from '../inputMode';
import { lookCloserGunDrop } from '../lookCloser';
import { cameraFieldFov, onCameraComfortChange, reducedMotionActive, smoothFieldFov, walkingFovPreference, type WalkingFovMode } from '../cameraComfort';
import type { PlayerSystem } from './player';
import { resolveShotAssistance, type ShotAssistanceProfile, type ShotTriggerSource } from '../shotAssistance';
import { exemptHeld } from '../fieldConditions';
import { loadGloves } from '../assets/gloves';
import { GunSky } from '../assets/gunFinish';
import type { SkySystem } from './sky';
import { createSportingShotgun, type ChamberState, type HullExit, type SportingShotgun } from '../assets/shotgun';
import { DOUBLE_EJECT_S, DOUBLE_SEATED, doubleLoading, gunMechanism, reloadPose, shotgunCycleCues, shotgunReloadCues, TUBE_LOADING,
  type ShotgunActionCue, type ShotgunMechanism } from '../shotgunActionTiming';
import { gunFeel, type GunFeel } from '../../game/gunFeel';
import { recordHuntShot, trackHuntShots } from '../../game/fieldStory';
import { SpentHulls } from '../spentHulls';
import { ADMIRE_HAND, ADMIRE_HAND_SHORT, HANDOFF, handoffAspectScale, handoffBeat, handoffShortViewport, LIFT_CONTACT_SHARE, oneHanded, ONE_HAND_GUN, RECEIVE_HAND, RECEIVE_HAND_SHORT, STOW_HAND, type HandoffPhase } from '../handoff';
import { dogRendererId } from '../dogs/rendererId';
import '../shotFeedback.css';
import { LOADED_CUE, LOADED_CUE_HOLD_S, RELOAD_CUE, shotCue, triggerCue, type ShotCueInput, type ShotFeedbackTone } from '../shotFeedback';

/** First-person sporting gun and hands. Every equipped action uses its own
 * articulated viewmodel, with a common bead position and mount.
 *
 * Inputs express mount/trigger/reload intent. Ammunition, cooldown and the
 * travelling shot remain here, with shot targets swept on the bird clock.
 * Cosmetic motion follows the render clock: distance-driven carry, an eased
 * shoulder mount, and a frame-rate-independent damped recoil spring. At a
 * settled sporting mount, the front bead lies on the camera's shot ray.
 */

// Mount time comes from each gun's weight and balance (`gunFeel`): the
// cheek-weld rise stays inside the 150-250 ms law for every gun.
/** Opening the action plus loading each missing shell. */
export const RELOAD_OPEN_S = 0.55;
export const RELOAD_PER_SHELL_S = 0.38;
/** Recoil spring: stiffness/damping (underdamped — kick then recover). */
const RECOIL_K = 180;
const RECOIL_C = 16;
/** Kick impulse: rearward m/s and muzzle-up rad/s at strength 1. */
const KICK_Z = 0.85;
const KICK_PITCH = 2.4;
/** Walk bob: meters of ground per bob cycle, and amplitudes. */
const STRIDE_M = 1.7;
/** Sway clamp (rad) — the "never swing" ceiling on view lag. */
const SWAY_MAX = 0.028;
// The production slice stays compact in the lower-right at normal FOV70.
// At a settled mount the bead is geometrically on the camera's shot ray.
const SPORT_CARRY_POS = new THREE.Vector3(.19, -.285, -.50);
const SPORT_CARRY_ROT = new THREE.Vector3(-.08, -.12, -.10);
const SPORT_MOUNT_ROT = new THREE.Vector3(.085, 0, 0);
const SPORT_MOUNT_POS = new THREE.Vector3(0, -(.030 * Math.cos(.085) + .766 * Math.sin(.085)), -.34);
// Ready: walking in on a point, the gun comes up in both hands, butt low at
// the hip and the muzzle high, just right of the line of sight, so the dog
// and the cover ahead stay in clear view; the mount is a short swing of the
// muzzle down to the bird.
const SPORT_READY_POS = new THREE.Vector3(.25, -.31, -.34);
const SPORT_READY_ROT = new THREE.Vector3(.50, .08, -.18);
/** A dog on point this close (m) brings the gun to the ready. */
const READY_POINT_M = 45;
/** So does a bird in the air this close (m). */
const READY_FLIGHT_M = 70;
/** From the ready the mount is this much shorter. */
const READY_MOUNT = .3;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const CALLOUT_TONES: readonly ShotFeedbackTone[] = ['miss', 'wound', 'hit', 'hint', 'raise', 'reload', 'loaded'];

interface ShotRequest {
  readonly source: ShotTriggerSource;
  readonly assistance: Readonly<ShotAssistanceProfile>;
}

/** exp-smoothing toward a target; snap = capture determinism. */
function approach(cur: number, target: number, rate: number, dt: number, snap: boolean): number {
  if (snap) return target;
  return target + (cur - target) * Math.exp(-rate * dt);
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Smoothstep ease for the mount timeline. */
function ease(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

export class GunSystem implements Subsystem {
  readonly id = 'gun';

  private hunt!: Hunt3DSystem;
  private birds!: BirdsSystem;
  private terrain!: TerrainSystem;
  private dogProbe = { x: 0, z: 0 };
  private gun!: GunConfig;
  private sporting?: SportingShotgun;
  private skyMirror: GunSky | null = null;
  private skyTexture: THREE.Texture | null = null;
  private skySeen = -1;
  private mirrored: THREE.Object3D | null = null;
  /** Staged visual inspection only; never changes ammo or reload timing. */
  private visualReloadPreview: number | null = null;
  private root = new THREE.Group();
  setArrivalHidden(hidden: boolean): void { this.root.visible = !hidden; }
  private rig = new THREE.Group();
  private frozen = false;

  /** Aim intent (RMB / staged). The one input the states hang off. */
  private aim = false;
  private pendingTrigger: { until: number; request: ShotRequest } | null = null;
  /** Mount timeline 0..1 (linear; pose uses ease()). */
  private mountT = 0;
  private keyboardAim = false;
  private touchHeld = false;
  /** Aim was released and the gun is still coming down: a click may teach, never fire. */
  private lowering = false;
  private touchLowerAt: number | null = null;
  private touchStatus = '';
  private closerSight = false;
  /** Walking FOV trial (wide 70° default, optional trial 63°). */
  private walkingFov: WalkingFovMode = 'wide';
  /** Reduced-motion optics: ease against sudden zoom steps, never at the cost of wide default. */
  private comfortFov = 70;
  private hasComfortFov = false;
  /** Sight-picture settle clock, armed when the mount completes. */
  private settleAge = 10;
  private wasMounted = false;

  // Recoil spring state — THE HOOK the fx round drives via kick().
  private recZ = 0;
  private recVZ = 0;
  private recP = 0;
  private recVP = 0;
  /** Read-only surface for fx/hud: rearward meters + muzzle-up radians. */
  private recOut = { z: 0, pitch: 0 };

  // Walk bob / breath / sway state.
  private stridePhase = 0;
  private speedK = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private lastCamYaw = 0;
  private hasLastYaw = false;
  private shells = 0;
  private stowedShells = new Map<string, number>();
  private lastShotMs = -Infinity;
  private cycleElapsed = Infinity;
  private reloadElapsed = 0;
  private reloadDuration = 0;
  private keydownHandler?: (event: KeyboardEvent) => void;
  private inputAbort = new AbortController();
  private reticle: HTMLElement | null = null;
  private hitMarker: HTMLElement | null = null;
  private hitMarkerUntil = 0;
  /** How this gun's weight and balance move it. Never delays the aim. */
  private feel: GunFeel = gunFeel(GUNS[0]);
  private hulls: SpentHulls | null = null;
  private hullExit: HullExit = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), outward: new THREE.Vector3() };
  private groundAt = (x: number, z: number) => this.terrain.heightAt(x, z);
  private events: EventTarget | null = null;
  /** A hull hitting the ground is the field's sound to make (fieldAudio.ts). */
  private hullLanded = (x: number, y: number, z: number, speed: number) =>
    this.events?.dispatchEvent(new CustomEvent('hull-landed', { detail: { x, y, z, speed } }));
  /** Ready carry 0..1: the gun comes up while the hunter walks in on a point. */
  private readyK = 0;
  /** Capture staging only: holds the ready instead of reading the hunt. */
  private readyOverride: number | null = null;
  /** Safety catch, 0 on .. 1 off. */
  private safetyOff = 0;
  /** Shells missing when this reload began, and how many it will insert. */
  private reloadCount = 0;
  private reloadLoading = 0;
  private reloadCredited = 0;
  /** A double's barrels in firing order, and as they stood when it opened. */
  private barrels: ChamberState[] = [];
  private reloadChambers: ChamberState[] | null = null;
  /** Seconds until the Auto-5's barrel runs home after a shot. */
  private shuffleIn = Infinity;
  private reducedMotion = false;
  private camVelocity = new THREE.Vector3();
  /** Hulls leave the action on the same beat as its sound. */
  private ejectPending = false;
  /** Delivery to hand: a dog presenting a bird, the free hand taking it. */
  private handoff: { simId: number; slot: number; t: number; releasedAt: number | null; takeFrom: THREE.Vector3;
    stowed: boolean } | null = null;
  private handBeat: { phase: HandoffPhase; k: number } = { phase: 'done', k: 1 };
  /** Capture staging only: holds the hand-off clock at a chosen time. */
  private handoffClock: number | null = null;
  private handPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), open: true };
  private handMouth = new THREE.Vector3();
  private handA = new THREE.Vector3();
  private handB = new THREE.Vector3();
  private handQ = new THREE.Quaternion();
  private handQ2 = new THREE.Quaternion();
  private handM = new THREE.Matrix4();
  /** World-space hand pose at the offered mouth, saved each wait frame. */
  private handOfferPosition = new THREE.Vector3();
  private handOfferQuaternion = new THREE.Quaternion();
  /** World-space hand pose when the give begins; carried back to admire. */
  private handReleasePosition = new THREE.Vector3();
  private handReleaseQuaternion = new THREE.Quaternion();
  private handAdmirePosition = new THREE.Vector3();
  private handAdmireQuaternion = new THREE.Quaternion();
  private handWorldPosition = new THREE.Vector3();
  private handWorldQuaternion = new THREE.Quaternion();
  private handRootInverse = new THREE.Matrix4();
  private handRootQuaternion = new THREE.Quaternion();
  private handRootQuaternionInverse = new THREE.Quaternion();
  private handLiftReady = false;
  private handKeys = {
    restPosition: new THREE.Vector3(), restQuaternion: new THREE.Quaternion(),
    offerPosition: new THREE.Vector3(), receiveQuaternion: new THREE.Quaternion(),
    admirePosition: new THREE.Vector3(), admireQuaternion: new THREE.Quaternion(),
    stowPosition: new THREE.Vector3(), stowQuaternion: new THREE.Quaternion(),
  };
  private onCue = (event: ShotgunActionCue) => { playActionClick(event, this.mechanism()); if (event === 'eject') this.ejectPending = true; };
  private mechanism(): ShotgunMechanism { return gunMechanism(this.gun.id); }
  private fx: ShotFx | null = null;
  private shotCallout: HTMLElement | null = null;
  private shotCalloutUntil = 0;
  private shotCalloutTone: ShotFeedbackTone | null = null;
  private shots: { pattern: TravellingShot; presentationPhase: number; intoSun: boolean;
    visible: (target: { x: number; y: number; z: number }) => boolean }[] = [];

  // Preallocated scratch.
  private prevCam = new THREE.Vector3();
  private hasPrev = false;
  private fwd = new THREE.Vector3();

  init(ctx: Ctx): void {
    const syncSight = () => {
      this.closerSight = shotSightPicture(!!document.body?.classList.contains('touch-controls-active')) === 'closer';
    };
    syncSight();
    this.frozen = new URLSearchParams(location.search).has('capture');
    this.hunt = ctx.get<Hunt3DSystem>('hunt3d');
    this.birds = ctx.get<BirdsSystem>('birds');
    this.terrain = ctx.get<TerrainSystem>('terrain');
    this.gun = getGun(this.hunt.huntState().gunId);
    this.feel = gunFeel(this.gun);
    this.shells = this.gun.shells;
    this.syncBarrels();
    if (this.hunt.falconry) return;
    trackHuntShots(this.hunt.huntState());
    this.reducedMotion = reducedMotionActive();
    this.walkingFov = walkingFovPreference();
    const syncComfort = () => {
      const reduced = reducedMotionActive();
      if (reduced !== this.reducedMotion) {
        this.hasComfortFov = false;
        this.comfortFov = ctx.camera.fov;
        this.reducedMotion = reduced;
      }
      this.walkingFov = walkingFovPreference();
    };
    this.reticle = document.getElementById('reticle');
    this.shotCallout = document.getElementById('shot-callout');
    this.shotCallout?.classList?.add('shot-cue');

    this.sporting = this.createViewmodel(this.gun);
    this.rig.add(this.sporting.root);
    this.rig.scale.setScalar(1);
    this.root.add(this.rig);
    ctx.scene.add(this.root);
    this.hulls = new SpentHulls();
    ctx.scene.add(this.hulls.mesh);
    this.events = ctx.events;
    // Made in idle moments now, so the first shot never waits on its sound.
    if (!this.frozen) prepareGunSounds(this.gun.id, this.hunt.areaConfig?.().id);
    this.hitMarker = document.getElementById('hit-marker');
    this.hitMarker?.classList?.add('shot-hit-marker');
    if (!this.frozen) this.fx = new ShotFx(ctx.scene, this.sporting.root, this.sporting.bead);

    if (!this.frozen) {
      const signal = this.inputAbort.signal;
      ctx.events.addEventListener('touch-sight-change', syncSight, { signal });
      ctx.events.addEventListener('input-reset', syncSight, { signal });
      const stopComfort = onCameraComfortChange(syncComfort);
      signal.addEventListener('abort', stopComfort, { once: true });
      window.addEventListener('mousedown', (e) => {
        if (document.body?.classList.contains('touch-controls-active')) return;
        const canvas = ctx.renderer.domElement;
        // A click outside the locked canvas (or on the canvas before pointer
        // lock is acquired) belongs to the browser/lock gesture, never a shot.
        if (ctx.paused || (e.target !== canvas && document.pointerLockElement !== canvas)) return;
        const locked = document.pointerLockElement === canvas;
        if (e.button === 2) { this.aim = true; this.clearTriggerHint(); this.cutReload(); }
        // In trackpad drag-look mode, a latched keyboard aim leaves the
        // primary button free for looking. Space is the trigger.
        else if (e.button === 0) {
          if (this.keyboardAim && !locked) return;
          if (this.isReloading()) { this.showTriggerFeedback(ctx, 'mouse', locked); return; }
          if (this.mountT > 0.7 && !this.lowering) {
            this.pendingTrigger = null;
            this.requestFire(ctx, 'mouse');
          } else {
            // Lowered (or still rising / coming down) click: teach the live
            // mouse bindings without firing, queueing a shot, or raising the
            // gun. The pointer-lock guard keeps an unlocked click silent.
            this.showTriggerFeedback(ctx, 'mouse', locked);
          }
        }
      }, { signal });
      window.addEventListener('mouseup', (e) => {
        if (document.body?.classList.contains('touch-controls-active')) return;
        if (e.button === 2) {
          if (this.aim && !this.keyboardAim) this.lowering = true;
          this.aim = this.keyboardAim;
          if (!this.aim) this.pendingTrigger = null;
        }
      }, { signal });
      ctx.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
      this.keydownHandler = (event) => {
        const target = event.target as HTMLElement | null;
        if (ctx.paused || event.repeat || event.ctrlKey || event.metaKey || event.altKey
          || target?.closest?.('button, input, select, textarea, [contenteditable="true"]')) return;
        if (event.code === 'KeyF' || event.key.toLowerCase() === 'f') {
          event.preventDefault();
          if (this.isReloading()) {
            // A flush mid-reload: finish the shell in hand and come up.
            this.cutReload(); this.keyboardAim = this.aim = true;
            return;
          }
          this.keyboardAim = !this.keyboardAim;
          this.aim = this.keyboardAim;
          if (this.aim) this.clearTriggerHint();
          if (!this.aim) this.pendingTrigger = null;
        } else if (event.code === 'Space' || event.key === ' ') {
          event.preventDefault();
          this.requestFire(ctx, 'keyboard');
        } else if (event.key.toLowerCase() === 'r') this.beginReload();
      };
      window.addEventListener('keydown', this.keydownHandler, { signal });
      ctx.events.addEventListener('hunt-action', ((event: CustomEvent) => {
        if (ctx.paused) return;
        // The adapter records the initiating pointer, including mouse previews
        // and keyboard activation. A visible touch HUD is not trigger provenance.
        const action = typeof event.detail === 'string' ? event.detail : event.detail?.action;
        const suppliedSource = typeof event.detail === 'object' ? event.detail?.source : undefined;
        const source: ShotTriggerSource = suppliedSource === 'touch' || suppliedSource === 'mouse'
          || suppliedSource === 'keyboard' || suppliedSource === 'pad' ? suppliedSource : 'other';
        if (action === 'touch-mount') {
          if (this.isReloading()) this.cutReload();
          else if (this.shells <= 0) { this.beginReload(); return; }
          this.touchHeld = true; this.touchLowerAt = null; this.aim = true; this.clearTriggerHint();
        } else if (action === 'touch-fire') {
          if (!this.touchHeld) return;
          this.touchHeld = false; this.touchLowerAt = ctx.time + 2.5;
          this.requestFire(ctx, source);
        } else if (action === 'mount') { this.touchLowerAt = null; this.aim = true; this.clearTriggerHint(); this.cutReload(); }
        else if (action === 'lower') {
          this.touchHeld = false; this.touchLowerAt = null;
          if (this.aim) this.lowering = true;
          this.aim = this.keyboardAim = false; this.pendingTrigger = null;
        }
        else if (action === 'reload') this.beginReload();
        else if (action === 'fire') this.requestFire(ctx, source);
      }) as EventListener, { signal });
      const lowerGun = () => {
        this.touchHeld = false; this.touchLowerAt = null;
        this.pendingTrigger = null;
        if (this.aim) this.lowering = true;
        this.keyboardAim = false;
        this.aim = false;
        document.querySelector('[data-action="aim"]')?.setAttribute('aria-pressed', 'false');
      };
      ctx.events.addEventListener('pause', lowerGun, { signal });
      ctx.events.addEventListener('input-reset', lowerGun, { signal });
      window.addEventListener('blur', lowerGun, { signal });
    } else {
      // CAPTURE HARNESS HANDLE (dog pattern: tooling only, never gameplay):
      // stage states, measure the mount clock and the recoil spring with
      // the SAME integrator update() runs — numbers, not claims.
      const stepHulls = (seconds: number) => {
        for (let t = 0; t < seconds - 1e-9; t += 1 / 120) this.hulls?.step(Math.min(1 / 120, seconds - t), this.groundAt);
        const out = [];
        for (let i = 0; i < (this.hulls?.capacity ?? 0); i++) { const hull = this.hulls?.hull(i); if (hull) out.push(hull); }
        return out;
      };
      (window as unknown as { __gunAudit?: unknown }).__gunAudit = {
        setState: (mode: 'carry' | 'mount' | 'ready') => {
          this.aim = mode === 'mount';
          this.readyOverride = mode === 'ready' ? 1 : 0;
          this.visualReloadPreview = null;
          this.mountT = this.aim ? 1 : 0;
          this.settleAge = 10;
          this.recZ = this.recVZ = this.recP = this.recVP = 0;
        },
        /** Pose the action this long after a shot (the pump or bolt stroke). */
        setCycle: (seconds: number) => {
          this.sporting?.fire();
          this.sporting?.update(0, 0, 0, 0, Math.max(0, seconds));
        },
        /** Throw this gun's hull(s) from the current pose and fly them for
         *  `seconds` against the real ground. Returns where they are. */
        ejectHulls: (seconds = 0) => {
          this.update(ctx, 0);
          const double = this.isDouble();
          for (let i = 0; i < (double ? this.gun.shells : 1); i++) this.ejectHull(i);
          return stepHulls(seconds);
        },
        stepHulls: (seconds: number) => stepHulls(seconds),
        /** Hold the delivery hand-off at this many seconds in (null releases). */
        handoffClock: (seconds: number | null) => { this.handoffClock = seconds; },
        handoff: () => this.handoff && { ...this.handoff, phase: this.handBeat.phase, k: this.handBeat.k },
        clearHulls: () => this.hulls?.clear(),
        setReloadPreview: (progress: number | null) => {
          this.visualReloadPreview = progress === null ? null : THREE.MathUtils.clamp(progress, 0, 1);
          this.aim = false;
          this.mountT = 0;
        },
        setVisible: (v: boolean) => {
          this.root.visible = v;
        },
        /** Live camera pose (world x/z + yaw/pitch degrees): the staging
         *  hook re-poses off this to slide the dog out from behind the
         *  mounted rib. Capture-only; allocation-free. */
        camPose: () => ({
          x: ctx.camera.position.x,
          z: ctx.camera.position.z,
          yawDeg: THREE.MathUtils.radToDeg(ctx.camera.rotation.y),
          pitchDeg: THREE.MathUtils.radToDeg(ctx.camera.rotation.x),
        }),
        viewmodel: () => {
          this.root.updateMatrixWorld(true);
          const bead = this.sporting ? this.sporting.bead.clone().applyMatrix4(this.rig.matrixWorld).project(ctx.camera) : null;
          return { model: this.sporting ? this.sporting.root.name : 'legacy-side-by-side', gunId: this.gun.id, capacity: this.gun.shells, fov: ctx.camera.fov, beadNdc: bead ? { x: bead.x, y: bead.y } : null, stagedReloadProgress: this.visualReloadPreview };
        },
        state: () => ({
          aim: this.aim,
          mountT: this.mountT,
          ready: this.readyK,
          safetyOff: this.safetyOff,
          recoil: { z: this.recZ, pitch: this.recP },
        }),
        /** Run the real mount integrator from rest: ms to 99% of the rise. */
        measureMount: () => {
          this.aim = true;
          this.mountT = 0;
          const dt = 1 / 240;
          let steps = 0;
          while (ease(this.mountT) < 0.99 && steps < 2400) {
            this.advance(dt);
            steps++;
          }
          const ms = (steps * 1000) / 240;
          this.mountT = 1;
          this.settleAge = 10;
          return { ms };
        },
        /** Kick the real spring: peak excursion + ms back inside deadband. */
        kickProbe: () => {
          this.recZ = this.recVZ = this.recP = this.recVP = 0;
          this.kick(1);
          const dt = 1 / 240;
          let peakZ = 0;
          let peakP = 0;
          let recoverMs = 0;
          for (let i = 1; i <= 480; i++) {
            this.advance(dt);
            if (this.recZ > peakZ) peakZ = this.recZ;
            if (this.recP > peakP) peakP = this.recP;
            const settled = Math.abs(this.recZ) < 0.002 && Math.abs(this.recP) < 0.006;
            if (!settled) recoverMs = (i * 1000) / 240;
          }
          this.recZ = this.recVZ = this.recP = this.recVP = 0;
          return { peakZ, peakPitchDeg: THREE.MathUtils.radToDeg(peakP), recoverMs };
        },
      };
    }
    this.update(ctx, 1 / 60);
  }

  /* --------------------------- public surface --------------------------- */

  /** RECOIL HOOK — the fx round calls this on the shot. Motion only.
   *  `lift` scales the muzzle flip separately (a double's two barrels). */
  kick(strength: number, lift = strength): void {
    this.recVZ += KICK_Z * strength;
    this.recVP += KICK_PITCH * lift;
    this.sporting?.fire();
    this.cycleElapsed = 0;
  }

  /** Live recoil excursion (rearward meters, muzzle-up radians) — the
   *  surface fx/hud consume. Same object every call; do not mutate. */
  recoilOffset(): { z: number; pitch: number } {
    this.recOut.z = this.recZ;
    this.recOut.pitch = this.recP;
    return this.recOut;
  }

  /** Mount progress 0..1 (eased) — hud/fx read the sight picture off it. */
  mountProgress(): number {
    return ease(this.mountT);
  }

  /** How far the hunter is looking closer at the dog (0-1). */
  private lookCloser(ctx: Ctx): number {
    try { return ctx.get<PlayerSystem>('player').lookCloser ?? 0; } catch { return 0; }
  }

  /** Steel and oiled wood mirror the hour's sky; made again when it changes. */
  private mirrorSky(ctx: Ctx): void {
    if (!this.sporting) return;
    let sky: SkySystem | undefined;
    try { sky = ctx.get<SkySystem>('sky'); } catch { return; }
    if (typeof sky?.light !== 'function' || !(ctx.renderer as Partial<THREE.WebGLRenderer>).extensions) return;
    if (sky.revision !== this.skySeen) {
      this.skySeen = sky.revision;
      this.skyMirror ??= new GunSky(ctx.renderer);
      this.skyTexture = this.skyMirror.write(sky.light());
      this.mirrored = null;
    }
    if (this.mirrored === this.sporting.root || !this.skyTexture) return;
    this.mirrored = this.sporting.root;
    this.sporting.root.traverse(object => {
      const material = (object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (material?.isMeshStandardMaterial) material.envMap = this.skyTexture;
    });
  }

  private createViewmodel(gun: GunConfig): SportingShotgun {
    const model = createSportingShotgun(gun.id === 'remington-870' ? 'pump'
      : gun.id === 'over-under' ? 'over-under'
      : gun.id === 'side-by-side' ? 'side-by-side' : 'semi-auto', { fine: true });
    exemptHeld(model.root);
    // Carried through shade, the gun goes dark with the hunter.
    model.root.traverse(object => { if (object instanceof THREE.Mesh) object.receiveShadow = true; });
    void loadGloves().then(gloves => { if (gloves) model.wearGloves(gloves); });
    return model;
  }

  equippedGunId(): string { return this.gun.id; }

  private isDouble(): boolean {
    return this.gun?.id === 'over-under' || this.gun?.id === 'side-by-side';
  }

  /** A double's barrels must agree with the shell count. Anything else (a
   *  fresh gun, a restored count) reads as the first barrels fired. */
  private syncBarrels(): ChamberState[] {
    if (!this.isDouble()) { this.barrels = []; return this.barrels; }
    const loaded = this.barrels.filter(state => state === 'loaded').length;
    if (this.barrels.length !== this.gun.shells || loaded !== this.shells) {
      const fired = this.gun.shells - this.shells;
      this.barrels = Array.from({ length: this.gun.shells }, (_, i) => i < fired ? 'fired' : 'loaded');
    }
    return this.barrels;
  }

  /** The barrels this reload fills, in the order the hunter fills them. */
  private fillOrder(): number[] {
    return (this.reloadChambers ?? []).map((state, i) => state === 'loaded' ? -1 : i).filter(i => i >= 0);
  }

  /** Count shells home as each one seats, so a reload cut short keeps them. */
  private creditShells(upTo: number): void {
    const order = this.fillOrder();
    while (this.reloadCredited < Math.min(upTo, this.reloadLoading)) {
      if (this.isDouble()) { const barrel = order[this.reloadCredited]; if (barrel !== undefined) this.barrels[barrel] = 'loaded'; }
      this.reloadCredited++;
      this.shells = Math.min(this.gun.shells, this.shells + 1);
    }
  }

  /** Shells seated by this point of the reload clock. */
  private seatedBy(elapsed: number): number {
    if (this.isDouble()) {
      const { loadStart, perShell } = doubleLoading(this.reloadDuration, this.reloadLoading);
      return Math.max(0, Math.floor((elapsed - loadStart) / perShell - DOUBLE_SEATED + 1));
    }
    return Math.max(0, Math.floor((elapsed - TUBE_LOADING.start) / TUBE_LOADING.perShell - TUBE_LOADING.inserted + 1));
  }

  /**
   * A bird gets up mid-reload. The hunter pushes home the shell already in
   * his fingers, closes the action and comes up with what is loaded. Still
   * opening the gun with a live round aboard, he simply closes it again.
   */
  private cutReload(): void {
    if (!this.isReloading()) return;
    const elapsed = this.reloadElapsed;
    if (this.isDouble()) {
      const { loadStart, perShell } = doubleLoading(this.reloadDuration, this.reloadLoading);
      const inHand = elapsed < loadStart ? (this.shells > 0 ? 0 : 1)
        : Math.min(this.reloadLoading, Math.floor((elapsed - loadStart) / perShell) + 1);
      this.reloadLoading = Math.min(this.reloadLoading, inHand);
      this.reloadDuration = this.reloadLoading > 0 ? loadStart + this.reloadLoading * perShell + .24 : Math.max(.4, elapsed) + .24;
    } else {
      const { start, perShell } = TUBE_LOADING;
      const inHand = elapsed < start ? (this.shells > 0 ? 0 : 1)
        : Math.min(this.reloadLoading, Math.floor((elapsed - start) / perShell) + 1);
      this.reloadLoading = Math.min(this.reloadLoading, inHand);
      this.reloadDuration = this.reloadLoading > 0 ? start + this.reloadLoading * perShell : elapsed + .2;
    }
  }

  /** Throw one fired hull clear of the action, into the world. */
  private ejectHull(index: number): void {
    if (!this.sporting || !this.hulls) return;
    const exit = this.sporting.ejection(index, this.hullExit);
    const root = this.sporting.root;
    root.updateWorldMatrix(true, false);
    const quaternion = root.getWorldQuaternion(new THREE.Quaternion());
    const position = exit.position.clone().applyMatrix4(root.matrixWorld);
    const r = () => Math.random();
    const velocity = new THREE.Vector3(), spin = new THREE.Vector3();
    if (this.isDouble()) {
      // Ejector springs kick the hulls straight out of the chambers, back
      // over the shoulder; tipped right so they clear the hunter's face.
      velocity.copy(exit.outward).multiplyScalar(3 + r() * .8).add(new THREE.Vector3(.9 + r() * .4, .5 + r() * .3, 0));
      spin.set((r() < .5 ? -1 : 1) * (16 + r() * 8), (r() - .5) * 6, (r() - .5) * 4);
    } else {
      // Out of the right-hand port: the Auto-5 throws harder than a pump
      // stroke flicks, tumbling end over end.
      const throwSpeed = this.gun.id === 'semi-auto' ? 2.9 + r() * .8 : 2.1 + r() * .6;
      velocity.copy(exit.outward).multiplyScalar(throwSpeed).add(new THREE.Vector3(0, 1 + r() * .5, this.gun.id === 'semi-auto' ? -.1 + r() * .3 : .2 + r() * .3));
      spin.set((r() - .5) * 8, (r() < .5 ? -1 : 1) * (14 + r() * 8), (r() - .5) * 6);
    }
    velocity.applyQuaternion(quaternion).add(this.camVelocity);
    spin.applyQuaternion(quaternion);
    this.hulls.emit({ position, velocity, spin, orientation: quaternion.multiply(exit.quaternion) });
    if (this.isDouble() && this.barrels[index] === 'fired') this.barrels[index] = 'empty';
  }

  /** Change equipment on the paused field, retaining the hunt and each gun's shells. */
  equipGun(ctx: Ctx, gunId: string): boolean {
    if (this.hunt.falconry) return false;
    const next = GUNS.find(gun => gun.id === gunId);
    if (!ctx.paused || !this.sporting || !next || this.hunt.huntState().fieldSessionEnded) return false;
    if (next.id === this.gun.id) return true;
    const model = this.createViewmodel(next);
    this.stowedShells.set(this.gun.id, this.shells);
    this.rig.remove(this.sporting.root);
    this.sporting.dispose();
    this.sporting = model; this.rig.add(model.root);
    this.fx?.attach(model.root, model.bead);
    this.gun = next;
    this.feel = gunFeel(next);
    this.shells = this.stowedShells.get(next.id) ?? next.shells;
    this.barrels = [];
    this.syncBarrels();
    this.reloadChambers = null; this.reloadCount = this.reloadLoading = this.reloadCredited = 0;
    this.shuffleIn = Infinity;
    this.hunt.huntState().gunId = next.id;
    if (!this.frozen) prepareGunSounds(next.id, this.hunt.areaConfig?.().id);
    this.aim = this.keyboardAim = false;
    this.lowering = false;
    this.pendingTrigger = null; this.mountT = 0;
    this.reloadElapsed = this.reloadDuration = 0;
    this.cycleElapsed = Infinity;
    this.visualReloadPreview = null;
    this.recZ = this.recVZ = this.recP = this.recVP = 0;
    this.wasMounted = false; this.settleAge = 10;
    this.hideCallout();
    document.querySelector?.('[data-action="aim"]')?.setAttribute('aria-pressed', 'false');
    this.update(ctx, 0);
    return true;
  }

  shellsRemaining(): number {
    return this.shells;
  }

  shellCapacity(): number {
    return this.gun.shells;
  }

  isReloading(): boolean {
    return this.reloadDuration > 0;
  }

  /** Readiness describes the real action, never whether a bird is available. */
  touchShotStatus(ctx: Ctx): string {
    if (this.isReloading()) return 'Reloading';
    if (this.shells <= 0) return 'Press to reload';
    if (!this.aim) return 'Hold · swing · release';
    if (this.mountT <= .7) return 'Raising gun';
    if (ctx.time * 1000 - this.lastShotMs < this.gun.cooldownMs) return 'Cycling action';
    return this.touchHeld ? 'Release to shoot' : 'Ready for next shot';
  }

  reloadProgress(): number {
    return this.reloadDuration > 0
      ? THREE.MathUtils.clamp(this.reloadElapsed / this.reloadDuration, 0, 1)
      : 0;
  }

  private beginReload(): boolean {
    this.touchHeld = false; this.touchLowerAt = null;
    this.pendingTrigger = null;
    if (this.isReloading() || this.shells >= this.gun.shells) return false;
    this.aim = false;
    this.keyboardAim = false;
    document.querySelector?.('[data-action="aim"]')?.setAttribute('aria-pressed', 'false');
    this.reloadElapsed = 0;
    this.reloadCount = this.reloadLoading = this.gun.shells - this.shells;
    this.reloadCredited = 0;
    this.reloadChambers = this.isDouble() ? this.syncBarrels().slice() : null;
    this.reloadDuration = RELOAD_OPEN_S + this.reloadCount * RELOAD_PER_SHELL_S;
    this.paintCallout(RELOAD_CUE, 'reload');
    this.shotCalloutUntil = Infinity;
    return true;
  }

  private requestFire(ctx: Ctx, source: ShotTriggerSource): void {
    if (ctx.paused) return;
    if (this.isReloading()) { this.cutReload(); return; }
    const feedbackSource = () => this.showTriggerFeedback(ctx, source, document.pointerLockElement === ctx.renderer.domElement);
    if (!this.aim && this.lowering) { feedbackSource(); return; }
    const request: ShotRequest = Object.freeze({ source, assistance: resolveShotAssistance(
      source === 'touch' || source === 'pad' ? this.hunt.getActiveChallenge() : 'balanced', shotAssistancePreference(), source,
    ) });
    if (this.mountT <= .7) {
      // Honor one deliberate trigger during this short mount, regardless of bird activity.
      if (this.aim) this.pendingTrigger ??= { until: ctx.time + .25, request };
      feedbackSource();
      return;
    }
    this.pendingTrigger = null;
    this.fire(ctx, request);
  }

  /** Show the exact next step for a trigger the gun cannot honor yet. One
   * lane, debounced by paintCallout (repeated clicks only extend its time). */
  private showTriggerFeedback(ctx: Ctx, source: ShotTriggerSource, pointerLocked: boolean): void {
    const cue = triggerCue({ aim: this.aim, mountT: this.mountT, isReloading: this.isReloading(), pointerLocked }, source);
    if (cue) this.showCallout(ctx, cue.text, cue.tone, cue.holdMs);
  }

  /** Paint text/tone on the existing single shot-callout; same cue already up
   * only extends its clock, so a repeated lowered click never flashes/restarts. */
  private paintCallout(text: string, tone: ShotFeedbackTone, pop = false): void {
    const el = this.shotCallout;
    this.shotCalloutTone = tone;
    if (!el) return;
    const same = !el.hidden && el.textContent === text && el.classList.contains(tone);
    if (same && !pop) return;
    el.textContent = text;
    for (const name of CALLOUT_TONES) el.classList.toggle(name, name === tone);
    el.hidden = false;
    if (pop) {
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    } else el.classList.remove('pop');
  }

  private showCallout(ctx: Ctx, text: string, tone: ShotFeedbackTone, holdMs: number, pop = false): void {
    this.paintCallout(text, tone, pop);
    this.shotCalloutUntil = ctx.time + holdMs;
  }

  private hideCallout(): void {
    if (this.shotCallout) {
      this.shotCallout.hidden = true;
      this.shotCallout.classList.remove('pop');
    }
    this.shotCalloutTone = null;
    this.shotCalloutUntil = 0;
  }

  /** Following a raise instruction makes the coaching prompt obsolete. */
  private clearTriggerHint(): void {
    if (this.shotCalloutTone === 'hint' || this.shotCalloutTone === 'raise') this.hideCallout();
  }

  private fire(ctx: Ctx, request: ShotRequest): void {
    if (this.hunt.training) return;
    if (this.hunt.falconry) return;
    if (ctx.paused || this.isReloading()) return;
    if (this.shells <= 0) {
      this.beginReload();
      return;
    }
    const nowMs = ctx.time * 1000;
    if (nowMs - this.lastShotMs < this.gun.cooldownMs) return;
    this.lastShotMs = nowMs;
    // A double fires its first loaded barrel in firing order: the under (or
    // right) barrel with the open choke, then the tighter one.
    const barrel = this.isDouble() ? Math.max(0, this.syncBarrels().indexOf('loaded')) : 0;
    const choke = this.isDouble() ? this.gun.chokes[barrel] ?? chokeForShot(this.gun, this.shells) : chokeForShot(this.gun, this.shells);
    const bores = boresFor(this.gun.id);
    const bore = bores[Math.min(barrel, bores.length - 1)] ?? bores[0];
    if (this.isDouble()) this.barrels[barrel] = 'fired';
    this.shells--;
    recordHuntShot(this.hunt.huntState?.());
    this.clearTriggerHint();
    // A new report owns the reticle ticks: clear any leftover hit from the previous barrel.
    if (this.hitMarker && !this.hitMarker.hidden) this.hitMarker.hidden = true;
    this.hitMarkerUntil = 0;
    // Weight sets the kick; reduced motion halves what the eye sees of it.
    const motion = this.reducedMotion ? .5 : 1;
    this.kick(this.feel.kick * motion, this.feel.kick * motion * (this.feel.flip[Math.min(barrel, this.feel.flip.length - 1)] ?? 1));
    this.shuffleIn = this.feel.shuffle ? this.feel.shuffle.delayS : Infinity;
    unlockAudio();
    playShot(this.gun.id, this.hunt.areaConfig?.().id);
    ctx.events?.dispatchEvent(new Event('gun-fired'));

    ctx.camera.getWorldDirection(this.fwd);
    let habitat: PropertyHabitatSystem | undefined;
    try { habitat = ctx.get<PropertyHabitatSystem>('property-habitat'); } catch { /* bespoke properties use their own scenery */ }
    let wetBottoms: WetBottomsSystem | undefined;
    try { wetBottoms = ctx.get<WetBottomsSystem>('woodcock-wet-bottoms'); } catch { /* other properties */ }
    let landmarks: LandmarksSystem | undefined;
    try { landmarks = ctx.get<LandmarksSystem>('landmarks'); } catch { /* properties without solid landmarks */ }
    let flora: Subsystem & { blocksShot?: (origin: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }) => boolean } | undefined;
    try { flora = ctx.get('flora'); } catch { /* properties without dedicated flora */ }
    let quail: typeof flora, chukar: typeof flora;
    try { quail = ctx.get('quail-environment'); } catch { /* other properties */ }
    try { chukar = ctx.get('chukar-environment'); } catch { /* other properties */ }
    let ranch: typeof flora;
    try { ranch = ctx.get('sharptail-ranch'); } catch { /* other properties */ }
    const presentationPhase = this.frozen ? 1 : THREE.MathUtils.clamp(ctx.fixedAlpha ?? 1, 0, 1);
    const targets = this.birds.shotTargets(presentationPhase);
    const pattern = new TravellingShot(ctx.camera.position, this.fwd, this.gun.spread * choke.pattern / 400,
      targets, request.assistance, WOUND_RANGE_M / Math.sqrt(choke.pattern));
    let glare = 0;
    try { glare = ctx.get<SunGlareSystem>('sun-glare').strength(); } catch { /* no glare system (tools) */ }
    const wind = this.hunt.huntState().wind;
    this.fx?.fire(bore, Math.cos(wind), Math.sin(wind), this.reducedMotion);
    const origin = pattern.origin;
    this.judgeShotSafety(ctx);
    this.shots.push({ pattern, presentationPhase, intoSun: targets.length > 0 && glare >= GLARE_MISS_THRESHOLD,
      visible: target => !terrainBlocksShot(origin, target, (x, z) => this.terrain.heightAt(x, z))
        && !habitat?.blocksShot?.(origin, target)
        && !wetBottoms?.blocksShot?.(origin, target)
        && !landmarks?.blocksShot?.(origin, target)
        && !flora?.blocksShot?.(origin, target)
        && !quail?.blocksShot?.(origin, target)
        && !chukar?.blocksShot?.(origin, target)
        && !ranch?.blocksShot?.(origin, target),
    });
  }

  /**
   * A shot with a dog in or near its line, or skimming the cover where a dog
   * may be working, counts against the hunter and is called out at once.
   */
  private judgeShotSafety(ctx: Ctx): void {
    const cam = ctx.camera.position, d = this.fwd;
    const hunt = this.hunt as Partial<Hunt3DSystem>;
    if (!hunt.dogCount || !hunt.dogWorld || !hunt.recordShotSafety) return;
    for (let slot = 0; slot < hunt.dogCount(); slot++) {
      const dog = this.hunt.dogWorld(this.dogProbe, slot);
      const dx = dog.x - cam.x, dz = dog.z - cam.z, dy = this.terrain.heightAt(dog.x, dog.z) + .45 - cam.y;
      const range = Math.hypot(dx, dy, dz);
      if (range > SHOT_RANGE_M + 5 || range < .5) continue;
      const along = (dx * d.x + dy * d.y + dz * d.z);
      if (along <= 0) continue;
      const off = Math.sqrt(Math.max(0, range * range - along * along));
      // A dog within about two metres of the line is in it.
      if (off < 1.2 + along * .035) {
        this.hunt.recordShotSafety('dog-in-line');
        ctx.events.dispatchEvent(new CustomEvent('dog-feedback', { detail: 'Dog in the line of fire · never swing through your dog' }));
        return;
      }
    }
    for (const distance of [12, 22, 32]) {
      const x = cam.x + d.x * distance, y = cam.y + d.y * distance, z = cam.z + d.z * distance;
      if (y - this.terrain.heightAt(x, z) < 1.1) {
        this.hunt.recordShotSafety('low');
        ctx.events.dispatchEvent(new CustomEvent('dog-feedback', { detail: 'Low shot · let the bird clear the cover' }));
        return;
      }
    }
  }

  // Birds advance first. Each shot samples successive fixed-tick spans at its
  // original displayed phase, avoiding a one-tick lead penalty from smoother
  // rendering or a timeline that changes with later display frame rates.
  fixedUpdate(ctx: Ctx, dtMs: number): void {
    if (ctx.paused || !this.shots.length) return;
    this.shots = this.shots.filter(shot => {
      const targets = this.birds.shotTargets(shot.presentationPhase);
      const birdId = shot.pattern.advance(dtMs / 1000, targets, shot.visible);
      if (!shot.pattern.done) return true;
      if (birdId !== null && this.birds.isAnchorable?.(birdId)) {
        // The second barrel into a towering, sailing or wing-tipped bird:
        // it folds where it is, and a wounded one won't run when it lands.
        const runner = !!this.hunt.huntState().birds.find(candidate => candidate.id === birdId)?.wounded;
        this.birds.anchorBird(birdId, { offset: shot.pattern.hitOffsetShare ?? 0, wounded: false, rangeM: 0 });
        (this.hunt as Partial<Hunt3DSystem>).anchorBird?.(birdId);
        this.showShotCall(ctx, anchorCall(runner), true, undefined, null, undefined, true);
        return false;
      }
      const hit = birdId !== null && (shot.pattern.wounding
        ? this.hunt.resolveBird(birdId, 'downed', undefined, { wounded: true }) : this.hunt.resolveBird(birdId, 'downed'));
      const impact = shot.pattern.impact, origin = shot.pattern.origin;
      const range = impact ? Math.hypot(impact.x - origin.x, impact.y - origin.y, impact.z - origin.z) : Infinity;
      // How squarely the pattern took the bird picks how it comes down.
      if (hit && birdId !== null) this.birds.downBird(birdId, impact ?? undefined,
        { offset: shot.pattern.hitOffsetShare ?? 0, wounded: shot.pattern.wounding, rangeM: range });
      // A coach's word, not a scoreboard: where a close miss went, and how a
      // hit bird is coming down.
      const reaction = hit && birdId !== null ? this.birds.hitReaction?.(birdId) : undefined;
      if (!hit && shot.intoSun) (this.hunt as Partial<Hunt3DSystem>).recordSunMiss?.();
      this.showShotCall(ctx, shotCall(!!hit, !!hit && shot.pattern.wounding, shot.pattern.nearMiss, range, reaction),
        !!hit, range, shot.pattern.nearMiss, reaction);
      return false;
    });
  }

  private showShotCall(ctx: Ctx, call: ShotCueInput['call'], hit: boolean, rangeM: number = Infinity,
    nearMiss: ShotCueInput['nearMiss'] = null, reaction?: ShotCueInput['reaction'], anchored = false): void {
    const cue = shotCue({ call, hit, rangeM, nearMiss, reaction, anchored });
    this.showCallout(ctx, cue.text, cue.tone, cue.holdMs / 1000, true);
    if (cue.markerTone === 'none') {
      if (this.hitMarker) this.hitMarker.hidden = true;
      this.hitMarkerUntil = 0;
    } else if (this.hitMarker) {
      const marker = this.hitMarker;
      marker.hidden = false;
      marker.classList?.toggle('hit', cue.markerTone === 'hit');
      marker.classList?.toggle('wound', cue.markerTone === 'wound');
      marker.classList?.remove('pop'); void marker.offsetWidth; marker.classList?.add('pop');
      this.hitMarkerUntil = ctx.time + cue.markerMs / 1000;
    }
  }

  /* ------------------------------ motion ------------------------------- */

  /**
   * The one integrator for mount timeline, settle clock and the recoil
   * spring — update() runs it per frame and the capture probes step it
   * directly, so a measured number IS the shipped motion.
   */
  private advance(dt: number): void {
    const before = this.mountT;
    // The gun cannot come up while the action is open.
    const target = this.aim && !this.isReloading() ? 1 : 0;
    if (target > 0) this.lowering = false;
    if (this.mountT !== target) {
      const rising = target > before;
      const step = dt / (this.feel.mountS * (rising ? 1 - READY_MOUNT * this.readyK : 1));
      this.mountT = THREE.MathUtils.clamp(this.mountT + (rising ? step : -step), 0, 1);
    }
    // Arm the sight-picture settle the instant the rise completes.
    if (this.mountT >= 1 && before < 1) {
      this.settleAge = 0;
      this.wasMounted = true;
    }
    if (this.mountT <= 0) { this.wasMounted = false; this.lowering = false; }
    this.settleAge += dt;
    // Exact damped spring step: a slow mobile frame must not reverse the
    // first kick or change recovery strength as Euler integration did.
    const damping = RECOIL_C / 2;
    const frequency = Math.sqrt(RECOIL_K - damping * damping);
    const decay = Math.exp(-damping * dt), c = Math.cos(frequency * dt), s = Math.sin(frequency * dt) / frequency;
    const z = this.recZ, vz = this.recVZ, p = this.recP, vp = this.recVP;
    this.recZ = decay * (z * c + (vz + damping * z) * s);
    this.recVZ = decay * (vz * c - (damping * vz + RECOIL_K * z) * s);
    this.recP = decay * (p * c + (vp + damping * p) * s);
    this.recVP = decay * (vp * c - (damping * vp + RECOIL_K * p) * s);
  }

  /** Apply field optics. Wide (and all non-reduced play) stays byte-for-byte
   * the shipped immediate FOV; reduced motion eases transitions without
   * altering targets, shot direction or optical look scaling. */
  private applyFieldFov(ctx: Ctx, target: number, dt: number, snap: boolean): void {
    const cam = ctx.camera;
    if (snap || !this.reducedMotion) {
      this.hasComfortFov = false;
      if (!snap && Math.abs(cam.fov - target) > .01) { cam.fov = target; cam.updateProjectionMatrix(); }
      return;
    }
    if (!this.hasComfortFov) { this.comfortFov = cam.fov; this.hasComfortFov = true; }
    this.comfortFov = smoothFieldFov(this.comfortFov, target, dt);
    if (Math.abs(cam.fov - this.comfortFov) > .001) { cam.fov = this.comfortFov; cam.updateProjectionMatrix(); }
  }

  update(ctx: Ctx, dt: number): void {
    if (this.hunt.training) {
      // No gun on the training ground, but the hunter can still study the dog.
      this.root.visible = false;
      const lookNow = this.frozen ? 0 : this.lookCloser(ctx);
      const target = cameraFieldFov(0, this.closerSight, ctx.camera.aspect, this.walkingFov, lookNow);
      this.applyFieldFov(ctx, target, dt, this.frozen);
      return;
    }
    if (this.hunt.falconry) return;
    this.mirrorSky(ctx);
    const cam = ctx.camera;
    const snap = this.frozen;
    if (this.touchLowerAt !== null && ctx.time >= this.touchLowerAt && !this.touchHeld) {
      this.touchLowerAt = null; this.aim = false; this.pendingTrigger = null;
    }

    // Use the same render intervals as the visible mechanism. The completion
    // frame still emits its final latch before clearing the reload clock.
    const mechanism = this.mechanism();
    const live = !snap && !ctx.paused && this.visualReloadPreview === null && dt > 0;
    this.ejectPending = false;
    if (this.isReloading()) {
      if (live) shotgunReloadCues(mechanism, this.reloadElapsed, this.reloadElapsed + dt,
        this.reloadDuration, this.reloadLoading, this.onCue);
      this.reloadElapsed += dt;
      this.creditShells(this.seatedBy(this.reloadElapsed));
      if (this.reloadElapsed >= this.reloadDuration) {
        this.creditShells(this.reloadLoading);
        this.reloadElapsed = 0;
        this.reloadDuration = 0;
        this.reloadChambers = null;
        this.reloadCount = this.reloadLoading = this.reloadCredited = 0;
        this.lastShotMs = -Infinity;
        this.showCallout(ctx, LOADED_CUE, 'loaded', LOADED_CUE_HOLD_S);
      }
    }
    if (this.shotCallout && !this.shotCallout.hidden && ctx.time >= this.shotCalloutUntil) {
      this.shotCallout.hidden = true;
      this.shotCalloutTone = null;
    }

    // Walking in on a point, or with birds in the air, the gun comes up.
    const readyTarget = this.readyOverride ?? this.walkInReady(ctx);
    this.readyK = approach(this.readyK, readyTarget, readyTarget > this.readyK ? 4.5 : 2.2, dt, snap);
    this.advance(dt);
    const touch = !!document.body?.classList.contains('touch-controls-active');
    document.body?.classList.toggle('touch-gun-raised', touch && this.aim && !ctx.paused);
    document.body?.classList.toggle('touch-gun-held', touch && this.touchHeld && !ctx.paused);
    // Walking view (optional 63° trial) -> mounted Wide/Closer sight -> manual
    // 30° Look Closer. The mounted sight picture always wins while aimed.
    const look = snap ? 0 : this.lookCloser(ctx);
    const mount = this.mountProgress();
    const fieldFov = cameraFieldFov(mount, this.closerSight, cam.aspect, this.walkingFov, look);
    this.applyFieldFov(ctx, fieldFov, dt, snap);
    const status = this.touchShotStatus(ctx);
    if (status !== this.touchStatus) {
      this.touchStatus = status;
      const label = document.getElementById('touch-shot-status');
      if (label) label.textContent = status;
    }
    // With the aiming ring off the hunter shoots off the gun's own bead.
    const ring = huntAssists().aimRing;
    if (this.reticle) this.reticle.hidden = this.frozen || ctx.paused || this.isReloading() || this.mountT < .35 || !ring;
    this.fx?.setHiVizBead(!ring);
    this.fx?.update(dt);
    if (this.hitMarker && !this.hitMarker.hidden && ctx.time >= this.hitMarkerUntil) this.hitMarker.hidden = true;
    if (this.pendingTrigger) {
      const pending = this.pendingTrigger;
      if (ctx.paused || !this.aim || this.isReloading() || ctx.time >= pending.until) this.pendingTrigger = null;
      else if (this.mountT > .7) {
        this.pendingTrigger = null;
        this.fire(ctx, pending.request);
      }
    }
    // The Auto-5's barrel runs home after the kick and jolts the stock.
    if (Number.isFinite(this.shuffleIn)) {
      this.shuffleIn -= dt;
      if (this.shuffleIn <= 0) {
        const shuffle = this.feel.shuffle, motion = this.reducedMotion ? .5 : 1;
        if (shuffle) { this.recVZ += KICK_Z * shuffle.z * this.feel.kick * motion; this.recVP += KICK_PITCH * shuffle.pitch * this.feel.kick * motion; }
        this.shuffleIn = Infinity;
      }
    }
    const oneHand = this.advanceHandoff(ctx, dt);
    const m = ease(this.mountT);
    const previewDuration = RELOAD_OPEN_S + this.gun.shells * RELOAD_PER_SHELL_S;
    const reloadArc = this.visualReloadPreview !== null
      ? reloadPose(this.visualReloadPreview * previewDuration, previewDuration)
      : reloadPose(this.reloadElapsed, this.reloadDuration);

    // Distance-driven walk bob (never per-second): stride phase advances
    // per meter of camera travel; teleports (capture setPose) are ignored.
    let moved = 0;
    if (this.hasPrev) {
      const dx = cam.position.x - this.prevCam.x;
      const dz = cam.position.z - this.prevCam.z;
      moved = Math.hypot(dx, dz);
      if (moved > 0.5) moved = 0;
      // The hunter's own pace, for a hull thrown from a moving gun.
      if (moved > 0 && dt > 0) this.camVelocity.subVectors(cam.position, this.prevCam).divideScalar(dt);
      else if (dt > 0) this.camVelocity.set(0, 0, 0);
    }
    this.prevCam.copy(cam.position);
    this.hasPrev = true;
    if (!snap) {
      this.stridePhase = (this.stridePhase + (moved / STRIDE_M) * Math.PI * 2) % (Math.PI * 2);
      this.speedK = approach(this.speedK, THREE.MathUtils.clamp(dt > 0 ? moved / dt / 2.2 : 0, 0, 1), 5, dt, false);
    } else {
      // Deterministic capture attitude: mid-stride, easy pace.
      this.stridePhase = 0.9;
      this.speedK = 0.4;
    }

    // View-lag sway — SWAY NEVER SWING: smoothed, hard-clamped, no spring.
    // A heavier gun, or one heavier toward the muzzle, lags further and
    // catches up more slowly as the hunter turns with it carried.
    this.fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const camYaw = Math.atan2(this.fwd.x, this.fwd.z);
    let dYaw = 0;
    if (this.hasLastYaw) dYaw = wrapAngle(camYaw - this.lastCamYaw);
    this.lastCamYaw = camYaw;
    this.hasLastYaw = true;
    const swayMax = this.feel.swayMax;
    const swayTarget = snap ? 0 : THREE.MathUtils.clamp((dt > 0 ? -dYaw / dt : 0) * 0.011 * (swayMax / SWAY_MAX) ** 2, -swayMax, swayMax);
    this.swayYaw = approach(this.swayYaw, swayTarget, this.feel.swayRate, dt, snap);
    this.swayPitch = approach(this.swayPitch, snap ? 0 : this.fwd.y * -0.015, 6, dt, snap);

    // ---- compose the camera-space pose (root rides the camera exactly).
    this.root.position.copy(cam.position);
    this.root.quaternion.copy(cam.quaternion);
    // Studying the dog, the hunter lets the gun down out of the narrowed view.
    const lookDrop = lookCloserGunDrop(look, m);
    if (lookDrop > 0) this.root.translateY(-lookDrop);

    const breakAction = this.isDouble();
    const ready = this.readyK;
    const carryK = 1 - m;
    // Reduced motion keeps the gun steadier in the hands.
    const calm = this.reducedMotion ? .4 : 1;
    // Walking in on a point the hunter steps softly: less bob at the ready.
    const bobAmp = this.speedK * (1 - m) * (1 - .55 * ready) * calm;
    const carryPos = SPORT_CARRY_POS, readyPos = SPORT_READY_POS;
    const mountPos = SPORT_MOUNT_POS;
    const carryRot = SPORT_CARRY_ROT, readyRot = SPORT_READY_ROT;
    const mountRot = SPORT_MOUNT_ROT;
    const lowX = carryPos.x + (readyPos.x - carryPos.x) * ready, lowY = carryPos.y + (readyPos.y - carryPos.y) * ready;
    const lowZ = carryPos.z + (readyPos.z - carryPos.z) * ready;
    const lowRx = carryRot.x + (readyRot.x - carryRot.x) * ready, lowRy = carryRot.y + (readyRot.y - carryRot.y) * ready;
    const lowRz = carryRot.z + (readyRot.z - carryRot.z) * ready;
    const carryMotion = carryK;
    const time = snap ? 0 : ctx.time;
    const breath = Math.sin(time * 1.8) * calm;
    // Sight-picture settle: one quick decaying nod after the rise lands; a
    // light gun quivers a little more than a heavy one.
    const settle = this.wasMounted ? 0.016 * this.feel.settle * calm * Math.exp(-9 * this.settleAge) * Math.sin(26 * this.settleAge) : 0;

    this.rig.position.set(
      lowX * carryK + mountPos.x * m + Math.sin(this.stridePhase) * 0.005 * bobAmp + reloadArc * .045,
      lowY * carryK + mountPos.y * m +
        Math.sin(this.stridePhase * 2) * 0.007 * bobAmp +
        breath * 0.0025 * (1 - 0.6 * m) * carryMotion + reloadArc * (breakAction ? .13 : .075),
      lowZ * carryK + mountPos.z * m + this.recZ,
    );
    this.rig.rotation.order = 'YXZ';
    this.rig.rotation.set(
      lowRx * carryK + mountRot.x * m +
        this.swayPitch * carryMotion + breath * .0012 * carryMotion + settle + this.recP +
        reloadArc * (breakAction ? -.18 : .08),
      lowRy * carryK + mountRot.y * m + this.swayYaw * carryMotion,
      lowRz * carryK + mountRot.z * m +
        Math.sin(this.stridePhase) * .012 * bobAmp + reloadArc * (breakAction ? .28 : -1.05),
    );
    if (oneHand > 0) {
      // Right hand alone: the gun hangs in the hunter's body frame, not his
      // head's, so bending to the dog never swings its muzzle at the dog.
      this.handQ.setFromAxisAngle(X_AXIS, -cam.rotation.x);
      this.handA.copy(ONE_HAND_GUN.position).applyQuaternion(this.handQ);
      this.handQ2.setFromEuler(ONE_HAND_GUN.rotation).premultiply(this.handQ);
      this.rig.position.lerp(this.handA, oneHand);
      this.rig.quaternion.slerp(this.handQ2, oneHand);
    }
    if (this.handoff) { this.root.updateMatrixWorld(true); this.poseHandoff(ctx); }
    else this.sporting?.holdHand(null);
    if (Number.isFinite(this.cycleElapsed)) {
      if (live) shotgunCycleCues(mechanism, this.cycleElapsed, this.cycleElapsed + dt, this.onCue);
      this.cycleElapsed += dt;
      if (this.cycleElapsed > .5) this.cycleElapsed = Infinity;
    }
    // The thumb pushes the safety off as the gun comes up, and back on once
    // it is down again.
    const safetyTarget = this.aim || this.mountT > .3 ? 1 : 0;
    this.safetyOff = snap ? safetyTarget : THREE.MathUtils.clamp(this.safetyOff + Math.sign(safetyTarget - this.safetyOff) * dt / .08, 0, 1);
    this.sporting?.setSafety(this.safetyOff);
    const previewing = this.visualReloadPreview !== null;
    this.sporting?.update(
      previewing ? this.visualReloadPreview! * previewDuration : this.reloadElapsed,
      previewing ? previewDuration : this.reloadDuration,
      previewing ? this.gun.shells : this.reloadCount, this.recZ, dt,
      previewing ? undefined : { chambers: this.reloadChambers ?? undefined, loading: this.reloadLoading },
    );
    if (this.ejectPending && live) {
      if (breakAction) {
        // Both barrels' ejectors trip as the gun opens: only fired hulls fly.
        (this.reloadChambers ?? []).forEach((state, i) => { if (state === 'fired') this.ejectHull(i); });
      } else this.ejectHull(0);
    }
    if (!ctx.paused && dt > 0) this.hulls?.step(dt, this.groundAt, this.hullLanded);
  }

  /** The renderer's mouth point for a dog slot, in world space. */
  private dogMouth(ctx: Ctx, slot: number, out: THREE.Vector3): boolean {
    try {
      return ctx.get<Subsystem & { mouthWorld?: (out: THREE.Vector3) => boolean }>(dogRendererId(slot)).mouthWorld?.(out) ?? false;
    } catch { return false; }
  }

  /**
   * Delivery to hand. A dog presenting a bird at a stride starts it; a
   * mount, a reload, or the dog moving off before it gives ends it. Returns
   * how fully the gun is carried in the right hand alone. The player keeps
   * the camera throughout: this only moves the free hand and the bird.
   */
  private advanceHandoff(ctx: Ctx, dt: number): number {
    if (!this.sporting) return 0;
    const hunt = this.hunt as Partial<Hunt3DSystem>;
    if (!this.handoff && !this.aim && !this.isReloading() && this.mountT <= .02 && hunt.dog && hunt.dogCount) {
      for (let slot = 0; slot < hunt.dogCount(); slot++) {
        const dog = hunt.dog(slot);
        if (dog.state !== 'retrieving' || dog.carryingBirdId === null || dog.gait !== 'still'
          || !((dog.retrieveHoldTimeMs?.() ?? 0) > 0)) continue;
        const eye = ctx.camera.position;
        if (!this.dogMouth(ctx, slot, this.handMouth) || this.handMouth.distanceTo(eye) > HANDOFF.reachM) continue;
        this.handoff = { simId: dog.carryingBirdId, slot, t: 0, releasedAt: null,
          takeFrom: this.handMouth.clone(), stowed: false };
        this.handLiftReady = false;
        (this.birds as Partial<BirdsSystem>).claimForHand?.(dog.carryingBirdId, true);
        break;
      }
    }
    const h = this.handoff;
    if (!h) return 0;
    if (this.aim || this.isReloading()) { this.endHandoff(ctx); return 0; }
    h.t = this.handoffClock ?? h.t + Math.max(0, dt);
    const bird = this.hunt.huntState().birds.find(candidate => candidate.id === h.simId);
    if (h.releasedAt === null && bird?.state === 'retrieved') {
      // Lift from the exact place the bird was last drawn in the dog's mouth.
      h.releasedAt = Math.max(h.t, HANDOFF.reachS);
      h.takeFrom.copy(this.handMouth);
    } else if (h.releasedAt === null && this.dogMouth(ctx, h.slot, this.handA)) {
      // Follow the offered bird as the dog settles its head; no camera move.
      this.handMouth.copy(this.handA);
    }
    if (h.releasedAt === null && (hunt.dog?.(h.slot)?.carryingBirdId !== h.simId || h.t > HANDOFF.waitMaxS)) {
      this.endHandoff(ctx); return 0;
    }
    this.handBeat = handoffBeat(h.t, h.releasedAt);
    if (this.handBeat.phase === 'done') { this.endHandoff(ctx); return 0; }
    return oneHanded(this.handBeat);
  }

  private endHandoff(ctx: Ctx): void {
    const h = this.handoff;
    if (!h) return;
    // A bird already in hand goes straight into the bag; one still in the
    // dog's mouth stays with the dog.
    if (h.releasedAt !== null && !h.stowed) (this.birds as Partial<BirdsSystem>).releaseFromHand?.(h.simId);
    else if (h.releasedAt === null) (this.birds as Partial<BirdsSystem>).claimForHand?.(h.simId, false);
    this.handoff = null;
    this.handBeat = { phase: 'done', k: 1 };
    this.handLiftReady = false;
    this.sporting?.holdHand(null);
  }

  /** Place the free hand for this beat, and the bird in it once given. */
  private poseHandoff(ctx: Ctx): void {
    const h = this.handoff, sporting = this.sporting;
    if (!h || !sporting) return;
    const root = sporting.root, beat = this.handBeat, smooth = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);
    const k = this.handKeys, narrow = handoffAspectScale(ctx.camera.aspect);
    const canvasHeight = (ctx.renderer?.domElement as { clientHeight?: number } | undefined)?.clientHeight;
    const windowHeight = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
    const short = handoffShortViewport(canvasHeight || windowHeight || 0);
    const receivePose = short ? RECEIVE_HAND_SHORT : RECEIVE_HAND;
    const admirePose = short ? ADMIRE_HAND_SHORT : ADMIRE_HAND;
    // Rest: the grip on the forend, in the gun's own space.
    k.restPosition.copy(sporting.handGrip); k.restQuaternion.identity();
    // Looking it over and stowing are set in the head's frame, so they hold
    // their place on screen whatever the one-handed gun is doing.
    const rigInverse = this.handM.copy(this.rig.matrix).invert(), rigTurn = this.handQ2.copy(this.rig.quaternion).invert();
    k.receiveQuaternion.setFromEuler(receivePose.rotation).premultiply(rigTurn);
    k.admirePosition.copy(admirePose.position).setX(admirePose.position.x * narrow).applyMatrix4(rigInverse);
    k.admireQuaternion.setFromEuler(admirePose.rotation).premultiply(rigTurn);
    k.stowPosition.copy(STOW_HAND.position).applyMatrix4(rigInverse);
    k.stowQuaternion.setFromEuler(STOW_HAND.rotation).premultiply(rigTurn);
    // A slow turn of the wrist while he looks it over; still under reduced motion.
    if (beat.phase === 'admire' && !this.reducedMotion) {
      k.admireQuaternion.multiply(this.handQ2.setFromAxisAngle(Y_AXIS, Math.sin(beat.k * Math.PI) * .22));
    }
    root.updateMatrixWorld(true);
    this.handRootInverse.copy(root.matrixWorld).invert();
    root.getWorldQuaternion(this.handRootQuaternion);
    this.handRootQuaternionInverse.copy(this.handRootQuaternion).invert();
    // The offered bird stays in the dog's jaws until the hand arrives. Aim
    // the palm seat (the hand-local bird grip) at the actual mouth/bird in
    // world space; before release follow the moving mouth, and if the give
    // happens during the last of the reach finish at the captured take point.
    const targetWorld = h.releasedAt !== null ? h.takeFrom : this.handMouth;
    this.handA.copy(targetWorld).applyMatrix4(this.handRootInverse);
    this.handB.set(0, .04, 0).applyQuaternion(k.receiveQuaternion);
    k.offerPosition.copy(this.handA).sub(this.handB);
    const pose = this.handPose;
    const blend = (fromP: THREE.Vector3, fromQ: THREE.Quaternion, toP: THREE.Vector3, toQ: THREE.Quaternion, t: number) => {
      pose.position.lerpVectors(fromP, toP, smooth(t)); pose.quaternion.slerpQuaternions(fromQ, toQ, smooth(t));
    };
    if (beat.phase === 'reach') blend(k.restPosition, k.restQuaternion, k.offerPosition, k.receiveQuaternion, beat.k);
    else if (beat.phase === 'wait') { pose.position.copy(k.offerPosition); pose.quaternion.copy(k.receiveQuaternion); }
    else if (beat.phase === 'lift') {
      // Hand and bird travel back together from the fixed world offer pose
      // to the camera-relative admire pose; no separate bird tween exists.
      if (!this.handLiftReady) {
        this.handReleasePosition.copy(this.handOfferPosition);
        this.handReleaseQuaternion.copy(this.handOfferQuaternion);
        this.handLiftReady = true;
      }
      this.handAdmirePosition.copy(k.admirePosition).applyMatrix4(root.matrixWorld);
      this.handAdmireQuaternion.copy(this.handRootQuaternion).multiply(k.admireQuaternion);
      const liftMix = smooth(beat.k);
      this.handWorldPosition.lerpVectors(this.handReleasePosition, this.handAdmirePosition, liftMix);
      this.handWorldQuaternion.slerpQuaternions(this.handReleaseQuaternion, this.handAdmireQuaternion, liftMix);
      pose.position.copy(this.handWorldPosition).applyMatrix4(this.handRootInverse);
      pose.quaternion.copy(this.handRootQuaternionInverse).multiply(this.handWorldQuaternion);
    }
    else if (beat.phase === 'admire') { pose.position.copy(k.admirePosition); pose.quaternion.copy(k.admireQuaternion); }
    else if (beat.phase === 'stow') blend(k.admirePosition, k.admireQuaternion, k.stowPosition, k.stowQuaternion, beat.k);
    else blend(k.stowPosition, k.stowQuaternion, k.restPosition, k.restQuaternion, beat.k);
    if (beat.phase === 'reach' || beat.phase === 'wait') {
      this.handOfferPosition.copy(pose.position).applyMatrix4(root.matrixWorld);
      this.handOfferQuaternion.copy(this.handRootQuaternion).multiply(pose.quaternion);
    }
    // The free hand opens as it clears the forend, stays open to receive and
    // cradle the bird, then closes to the grip once the bird is in the bag.
    pose.open = beat.phase === 'wait' || beat.phase === 'lift' || beat.phase === 'admire'
      || (beat.phase === 'reach' && beat.k > .45)
      || (beat.phase === 'stow' && beat.k < .72);
    sporting.holdHand(pose);
    if (h.releasedAt === null || h.stowed || beat.phase === 'reach' || beat.phase === 'wait') return;
    if (beat.phase === 'return' || (beat.phase === 'stow' && beat.k > .8)) {
      // Into the game bag.
      (this.birds as Partial<BirdsSystem>).releaseFromHand?.(h.simId);
      h.stowed = true;
      return;
    }
    // Cradled across the palm, head to the right: its side faces the eye.
    // The bird's position IS the palm's bird seat: from the give frame onward
    // it never detaches from the hand, and only its orientation eases from
    // the mouth grip into the hand's cradle.
    const grip = this.handA.copy(pose.position).applyMatrix4(root.matrixWorld);
    const handWorld = this.handQ2.copy(root.getWorldQuaternion(this.handQ2)).multiply(pose.quaternion);
    grip.add(this.handB.set(0, .04, 0).applyQuaternion(handWorld));
    const birdQuaternion = handWorld.multiply(this.handQ.setFromAxisAngle(Y_AXIS, Math.PI / 2));
    const lift = beat.phase === 'lift' ? smooth(Math.min(1, beat.k / LIFT_CONTACT_SHARE)) : 1;
    (this.birds as Partial<BirdsSystem>).holdInHand?.(h.simId, grip, birdQuaternion, lift);
  }

  /** The walk-in: a dog on point or going in to flush near the hunter, or birds in the air. */
  private walkInReady(ctx: Ctx): number {
    if (this.isReloading()) return 0;
    const cam = ctx.camera.position;
    const hunt = this.hunt as Partial<Hunt3DSystem>;
    const dogs = hunt.dogCount?.() ?? 0;
    if (hunt.dog && hunt.dogWorld) for (let slot = 0; slot < dogs; slot++) {
      const dog = hunt.dog(slot);
      if (dog?.state !== 'pointing' && dog?.state !== 'flushing') continue;
      const at = hunt.dogWorld(this.dogProbe, slot);
      if (Math.hypot(at.x - cam.x, at.z - cam.z) < READY_POINT_M) return 1;
    }
    const birds = (this.birds as Partial<BirdsSystem>).shotTargets?.(1);
    if (birds) for (const bird of birds) {
      if (bird.status === 'flying' && Math.hypot(bird.x - cam.x, bird.z - cam.z) < READY_FLIGHT_M) return 1;
    }
    return 0;
  }

  /** Sources for the boot-time shader prewarm: spent hulls and shot effects. */
  firstUsePrewarmTargets(): THREE.Object3D[] {
    const targets: THREE.Object3D[] = [];
    if (this.fx) targets.push(...this.fx.firstUsePrewarmTargets());
    if (this.hulls) targets.push(this.hulls.mesh);
    return targets;
  }

  dispose(ctx: Ctx): void {
    this.shots = [];
    this.pendingTrigger = null;
    this.inputAbort.abort();
    ctx.scene.remove(this.root);
    if (this.keydownHandler) window.removeEventListener('keydown', this.keydownHandler);
    this.keydownHandler = undefined;
    this.fx?.dispose();
    this.fx = null;
    this.hulls?.dispose();
    this.hulls = null;
    this.events = null;
    this.sporting?.dispose();
    this.sporting = undefined;
    this.skyMirror?.dispose(); this.skyMirror = null; this.skyTexture = null; this.mirrored = null; this.skySeen = -1;
    if (this.reticle) this.reticle.hidden = true;
    this.hideCallout();
    if (this.hitMarker) this.hitMarker.hidden = true;
  }
}
