import { ShallowWater, wadingSpeedMultiplier } from '../../game/shallowWater';
import * as THREE from 'three';
import type { HandlerCommandKind } from '../../game/dog';
import { unlockAudio, playFootstep } from '../../audio';
import { onRoute, stepSurface } from '../sound/stepSounds';
import { PROPERTY_PX_TO_M, type GroundSample } from '../../game/landscape';
import type { LandscapeModel } from '../../game/landscape';
import type { Ctx, Subsystem } from '../engine';
import type { TerrainSystem } from './terrain';
import type { Hunt3DSystem } from './hunt3d';
import { ObstacleIndex } from '../../game/obstacleIndex';
import { bindMouseLook } from '../mouseLook';
import { touchMovement, touchSensitivity, opticalLookScale } from '../inputMode';
import { stepLookCloser } from '../lookCloser';
import { invertMouseLook, mouseLookSensitivity, onCameraComfortChange, reducedMotionActive } from '../cameraComfort';
import { HunterBreath, climbCosts, climbSpeedFactor } from '../../game/climbing';

const WALK_SPEED = 2.2;
const SPRINT_MULT = 1.9;
const EYE = 1.62;
const COLLISION_STEP_METERS = 0.09;

/** Keyboard/mouse and touch express the same movement and recall intent. */
/** The flinch: a 40 ms snap, then a quick settle; gone within half a second. */
const FLINCH_SECONDS = .5;
export function flinchEnvelope(age: number): number {
  if (age < 0 || age >= FLINCH_SECONDS) return 0;
  return age < .04 ? age / .04 : Math.exp(-(age - .04) / .1);
}

export class PlayerSystem implements Subsystem {
  readonly id = 'player';
  private keys = new Set<string>();
  private yaw = Math.PI;
  private pitch = -0.16;
  /** Camera comfort, kept current through CAMERA_COMFORT_EVENT/media changes. */
  private mouseSensitivity = 1;
  private invertMouseY = false;
  private reducedMotion = false;
  private pos = new THREE.Vector3(0, 0, 40);
  private vel = new THREE.Vector3();
  private bobPhase = 0;
  private reviewLift = 0;
  private stepDistance = 0;
  private captureMode = false;
  private recallPending = false;
  /** Looking closer at the dog: 0 (normal view) to 1 (fully narrowed). */
  lookCloser = 0;
  /** The controller's left stick (fieldPad.ts), forward negative like touch. */
  private pad = { x: 0, y: 0, running: false };
  padMove(x: number, y: number, running: boolean): void { this.pad.x = x; this.pad.y = y; this.pad.running = running; }
  /** Turn by stick, in radians at the walking view; the sight slows it. */
  padTurn(ctx: Ctx, yaw: number, pitch: number): void {
    if (ctx.paused || this.captureMode) return;
    const optics = opticalLookScale(ctx.camera.fov);
    this.yaw -= yaw * optics;
    this.pitch = THREE.MathUtils.clamp(this.pitch - pitch * optics, -1.4, 1.4);
    this.place(ctx);
  }
  /** Walking on without a key held. Laptops ignore the touchpad while a key is
   * down, so a held W would leave the player unable to look round. */
  private walkOn = false;
  private middleLook = false;
  private touchLookCloser = false;
  /** Dog commands pressed since the hunt last read them. */
  private commandQueue: Array<HandlerCommandKind> = [];
  private abort = new AbortController();
  private touchMove: { id: number; x: number; y: number; dx: number; dy: number; running:boolean } | null = null;
  private touchLook: { id: number; x: number; y: number } | null = null;
  private bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  private scenery?: Subsystem & { collisionCircles?: () => readonly { x: number; z: number; radius: number }[] };
  private landmarks?: Subsystem & { collisionCircles?: () => readonly { x: number; z: number; radius: number }[] };
  private hunt?: Hunt3DSystem;
  private obstacleIndex?: ObstacleIndex;
  private readonly water?: ShallowWater;
  private waterDepth = 0;
  private groundSample: GroundSample = { height: 0, slope: 0, gradeX: 0, gradeZ: 0, rockiness: 0, vegetation: 0, moisture: 0 };
  private propertyPoint = { x: 0, y: 0 };
  /** Breath spent climbing, on grounds where the climb is part of the hunt. */
  readonly breath = new HunterBreath();
  private readonly climbs: boolean;
  private propertyAt(land: LandscapeModel): [number, number] {
    land.worldToProperty(this.pos.x, this.pos.z, this.propertyPoint);
    return [this.propertyPoint.x, this.propertyPoint.y];
  }
  constructor(private readonly landscape?: LandscapeModel) {
    if (landscape) this.water = new ShallowWater(landscape);
    // Grounds built as a climb (Chukar Ridge) charge for it.
    this.climbs = !!landscape && climbCosts(landscape.area);
  }

  init(ctx: Ctx): void {
    this.captureMode = new URLSearchParams(location.search).has('capture');
    // All authored properties now use their full heightfield. Keep the hunter
    // inside the named parcel on every map, while specialized scenery still
    // contributes its own collision circles below.
    this.bounds = this.landscape ? this.landscape.worldBounds() : undefined;
    const canvas = ctx.renderer.domElement;
    const signal = this.abort.signal;
    let lookSensitivity = touchSensitivity('look'), swingSensitivity = touchSensitivity('swing');
    ctx.events.addEventListener('touch-sensitivity-change', () => {
      lookSensitivity = touchSensitivity('look'); swingSensitivity = touchSensitivity('swing');
    }, { signal });
    this.mouseSensitivity = mouseLookSensitivity();
    this.invertMouseY = invertMouseLook();
    this.reducedMotion = reducedMotionActive();
    const syncComfort = () => {
      this.mouseSensitivity = mouseLookSensitivity();
      this.invertMouseY = invertMouseLook();
      const reduced = reducedMotionActive();
      if (reduced && !this.reducedMotion) this.flinch = undefined;
      this.reducedMotion = reduced;
    };
    const stopComfort = onCameraComfortChange(syncComfort);
    signal.addEventListener('abort', stopComfort, { once: true });
    const clear = () => {
      const ids = [this.touchMove?.id, this.touchLook?.id];
      this.keys.clear(); this.walkOn = false; this.touchMove = null; this.touchLook = null; this.vel.set(0, 0, 0); this.showStick();
      this.middleLook = false; this.touchLookCloser = false; this.padMove(0, 0, false);
      for (const id of ids) if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    };
    ctx.events.addEventListener('pause', clear, { signal });
    ctx.events.addEventListener('input-reset', clear, { signal });
    window.addEventListener('resize', clear, { signal });
    signal.addEventListener('abort', clear, { once:true });
    ctx.events.addEventListener('hunt-action', ((event: CustomEvent) => {
      if (!ctx.paused && event.detail === 'recall') this.recallPending = true;
      if (!ctx.paused && ['whoa', 'release', 'cast', 'dead', 'flush'].includes(event.detail)) this.commandQueue.push(event.detail);
    }) as EventListener, { signal });
    window.addEventListener('blur', clear, { signal });
    // A bird erupting at the hunter's feet makes them flinch: a short jerk of
    // the head, gone before the gun comes up. Real time, never slow motion.
    ctx.events.addEventListener('close-flush', ((event: CustomEvent<{ intensity: number }>) => {
      if (this.captureMode || ctx.paused || this.reducedMotion) return;
      const intensity = Math.max(0, Math.min(1, event.detail.intensity));
      this.flinch = { age: 0, pitch: THREE.MathUtils.degToRad(2.6) * intensity, roll: THREE.MathUtils.degToRad(1.1) * intensity * (Math.random() < .5 ? -1 : 1) };
    }) as EventListener, { signal });
    ctx.events.addEventListener('hunt-touch-look', ((event: CustomEvent<{dx:number;dy:number}>) => {
      if (ctx.paused || this.captureMode) return;
      const optics = opticalLookScale(ctx.camera.fov);
      this.yaw -= event.detail.dx * .004 * swingSensitivity * optics;
      this.pitch = THREE.MathUtils.clamp(this.pitch - event.detail.dy * .004 * swingSensitivity * optics, -1.4, 1.4);
      // A release may arrive before the next frame; fire along the latest swing.
      this.place(ctx);
    }) as EventListener, { signal });
    if (!this.captureMode) {
      canvas.addEventListener('click', (event) => {
        if (ctx.paused || event.pointerType === 'touch') return;
        unlockAudio();
      }, { signal });
      const look = bindMouseLook(canvas, {
        signal, paused: () => ctx.paused || !!document.body?.classList.contains('touch-controls-active'),
        turn: (dx, dy) => {
          const optics = opticalLookScale(ctx.camera.fov);
          this.yaw -= dx * .0022 * optics * this.mouseSensitivity;
          this.pitch = THREE.MathUtils.clamp(this.pitch - dy * .0022 * optics * this.mouseSensitivity * (this.invertMouseY ? -1 : 1), -1.4, 1.4);
          // Mouse movement and a trigger can arrive in the same frame.
          // Match touch swing: the shot must see the latest camera direction.
          this.place(ctx);
        },
        fallbackChanged: active => {
          const controls = document.getElementById('controls');
          let hint = document.getElementById('mouse-look-fallback');
          if (!hint && active) {
            hint = document.createElement('div'); hint.id = 'mouse-look-fallback';
            hint.textContent = document.body.classList.contains('training-field') ? 'Drag to look · WASD to walk · Z whoa · X hunt on · C cast · V hunt dead · Q recall'
              : document.body.classList.contains('falconry-hunt') ? 'Drag to look · Space slips the hawk' : 'Drag to look · F toggles aim · Space shoots';
            (controls ?? document.body)?.append(hint);
          }
          if (hint) hint.hidden = !active;
          // The drag-look notice is operational, not optional coaching: clear
          // the retired legend's hidden flag only while this fallback is live.
          if (controls) controls.hidden = !active;
        },
      });
      ctx.events.addEventListener('pause', look.release, { signal });
      // Look closer: hold G or the middle mouse button (touch has its own Look button).
      canvas.addEventListener('mousedown', (event) => {
        if (event.button !== 1 || ctx.paused) return;
        event.preventDefault(); this.middleLook = true;
      }, { signal });
      window.addEventListener('mouseup', (event) => { if (event.button === 1) this.middleLook = false; }, { signal });
      window.addEventListener('blur', () => { this.middleLook = false; this.keys.delete('KeyG'); }, { signal });
      ctx.events.addEventListener('look-closer', ((event: CustomEvent<boolean>) => { this.touchLookCloser = !!event.detail; }) as EventListener, { signal });
      window.addEventListener('keydown', (event) => {
        if (ctx.paused || (event.target instanceof HTMLElement && /INPUT|SELECT|BUTTON/.test(event.target.tagName))) return;
        this.keys.add(event.code);
        if (event.code === 'KeyB' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) this.walkOn = !this.walkOn;
        else if (event.code === 'KeyW' || event.code === 'KeyS') this.walkOn = false;
        if (event.code === 'KeyQ' && !event.repeat) this.recallPending = true;
        if (event.code === 'KeyT' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) ctx.events.dispatchEvent(new CustomEvent('hunt-action', { detail: 'address' }));
        const command = ({ KeyZ: 'whoa', KeyX: 'release', KeyC: 'cast', KeyV: 'dead' } as const)[event.code as 'KeyZ'];
        if (command && !event.repeat && !document.body?.classList.contains('falconry-hunt')) this.commandQueue.push(command);
        if (['KeyW','KeyA','KeyS','KeyD','Space'].includes(event.code)) event.preventDefault();
      }, { signal });
      window.addEventListener('keyup', (event) => this.keys.delete(event.code), { signal });
      canvas.addEventListener('pointerdown', (event) => {
        const touch = event.pointerType === 'touch' || (event.pointerType === 'mouse' && document.body?.classList.contains('touch-controls-active'));
        if (!touch || ctx.paused || event.button > 0) return;
        event.preventDefault();
        unlockAudio();
        if (event.clientX < window.innerWidth * 0.45) {
          if (this.touchMove) return;
          this.touchMove = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, running:false };
        } else {
          if (this.touchLook) return;
          this.touchLook = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }
        // On a touchscreen laptop a finger can land while the mouse is captured,
        // and the browser refuses to track any other pointer until it is freed.
        if (!document.pointerLockElement) canvas.setPointerCapture(event.pointerId);
        this.showStick();
      }, { signal });
      canvas.addEventListener('pointermove', (event) => {
        if (ctx.paused) return;
        if (this.touchMove?.id === event.pointerId) {
          Object.assign(this.touchMove, touchMovement(event.clientX - this.touchMove.x, event.clientY - this.touchMove.y));
          this.showStick();
        } else if (this.touchLook?.id === event.pointerId) {
          this.yaw -= (event.clientX - this.touchLook.x) * 0.004 * lookSensitivity;
          this.pitch = THREE.MathUtils.clamp(this.pitch - (event.clientY - this.touchLook.y) * 0.004 * lookSensitivity, -1.4, 1.4);
          this.touchLook.x = event.clientX; this.touchLook.y = event.clientY;
        }
      }, { signal });
      const end = (event: PointerEvent) => {
        if (this.touchMove?.id === event.pointerId) this.touchMove = null;
        if (this.touchLook?.id === event.pointerId) this.touchLook = null;
        this.showStick();
      };
      canvas.addEventListener('pointerup', end, { signal });
      canvas.addEventListener('pointercancel', end, { signal });
      canvas.addEventListener('lostpointercapture', end, { signal });
    }
    this.place(ctx);
  }
  private showStick(): void {
    const stick = document.getElementById('move-stick');
    if (!stick) return;
    stick.hidden = !this.touchMove;
    stick.dataset.running = String(this.touchMove?.running ?? false);
    document.body?.classList.toggle('touch-moving', !!this.touchMove);
    if (this.touchMove) {
      stick.style.left = `${this.touchMove.x}px`; stick.style.top = `${this.touchMove.y}px`;
      stick.style.setProperty('--stick-x', `${this.touchMove.dx * 38}px`);
      stick.style.setProperty('--stick-y', `${this.touchMove.dy * 38}px`);
    }
  }
  isRunning(): boolean {
    const keyboardMoving = this.walkOn || this.keys.has('KeyW') || this.keys.has('KeyA') || this.keys.has('KeyS') || this.keys.has('KeyD');
    return this.waterDepth < .12 && (!this.climbs || this.breath.canRun())
      && ((keyboardMoving && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'))) || !!this.touchMove?.running || this.pad.running);
  }
  consumeRecall(): boolean { const pending = this.recallPending; this.recallPending = false; return pending; }
  consumeCommands(): Array<HandlerCommandKind> { return this.commandQueue.splice(0); }
  setHuntHeading(ctx: Ctx, heading: number): void { this.yaw = -heading - Math.PI / 2; this.place(ctx); }
  /** Capture and review poses. `lift` raises the eye above its standing
   * height for map-review overviews; ordinary play always passes zero. */
  setPose(ctx: Ctx, x: number, z: number, yawDeg: number, pitchDeg = 0, lift = 0): void {
    this.waterDepth = this.water?.depthAtWorld(x, z) ?? 0;
    // Capture review may also lower the eye, as a hunter bending to his dog.
    this.reviewLift = Math.max(-.5, lift);
    this.pos.set(x, 0, z); this.yaw = THREE.MathUtils.degToRad(yawDeg); this.pitch = THREE.MathUtils.degToRad(pitchDeg); this.place(ctx);
  }
  /** Optional handler-view tracking; movement and mouse look remain grounded. */
  watchWorld(ctx: Ctx, target: {x:number;y:number;z:number}, dt: number): void {
    const dx=target.x-ctx.camera.position.x,dz=target.z-ctx.camera.position.z;
    const yaw=Math.atan2(-dx,-dz),pitch=Math.atan2(target.y-ctx.camera.position.y,Math.hypot(dx,dz));
    const blend=1-Math.exp(-dt*7);
    this.yaw+=Math.atan2(Math.sin(yaw-this.yaw),Math.cos(yaw-this.yaw))*blend;
    this.pitch+=(THREE.MathUtils.clamp(pitch,-1.2,1.2)-this.pitch)*blend;
    this.place(ctx);
  }
  private place(ctx: Ctx): void {
    const ground = ctx.get<TerrainSystem>('terrain').heightAt(this.pos.x, this.pos.z);
    // Reduced motion keeps the eye level while walking and suppresses the flinch.
    const bob = this.reducedMotion ? 0 : Math.sin(this.bobPhase) * 0.018;
    ctx.camera.position.set(this.pos.x, ground + EYE + this.reviewLift + bob, this.pos.z);
    const kick = !this.reducedMotion && this.flinch ? flinchEnvelope(this.flinch.age) : 0;
    ctx.camera.rotation.set(this.pitch + (this.flinch?.pitch ?? 0) * kick, this.yaw, (this.flinch?.roll ?? 0) * kick, 'YXZ');
  }
  private flinch?: { age: number; pitch: number; roll: number };
  update(ctx: Ctx, dt: number): void {
    const lookHeld = !ctx.paused && !this.captureMode && (this.keys.has('KeyG') || this.middleLook || this.touchLookCloser);
    this.lookCloser = stepLookCloser(this.lookCloser, lookHeld, dt);
    if (this.flinch && dt > 0) {
      this.flinch.age += dt;
      if (this.flinch.age > FLINCH_SECONDS) this.flinch = undefined;
    }
    this.waterDepth = this.water?.depthAtWorld(this.pos.x, this.pos.z) ?? 0;
    this.hunt ??= ctx.get<Hunt3DSystem>('hunt3d');
    if (this.hunt.falconry?.phase === 'picking-up') this.walkOn = false;
    if (dt > 0 && !this.captureMode && !ctx.paused && this.hunt.falconry?.phase !== 'picking-up') {
      const f = (this.walkOn || this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) - (this.touchMove?.dy ?? 0) - this.pad.y;
      const s = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + (this.touchMove?.dx ?? 0) + this.pad.x;
      // Camera right is +X when yaw=0; movement matches the visible view.
      this.vel.set(-Math.sin(this.yaw) * f + Math.cos(this.yaw) * s, 0, -Math.cos(this.yaw) * f - Math.sin(this.yaw) * s);
      if (this.vel.lengthSq() > 0.0025) {
        this.vel.clampLength(0, 1).multiplyScalar(WALK_SPEED * wadingSpeedMultiplier(this.waterDepth) * (this.isRunning() ? SPRINT_MULT : 1));
        if (this.climbs && this.landscape) {
          // Slope slows the walk along the line of travel; trails ease it.
          const land = this.landscape, ground = land.surfaceAtWorld(this.pos.x, this.pos.z, this.groundSample);
          const speed = this.vel.length(), along = (ground.gradeX * this.vel.x + ground.gradeZ * this.vel.z) / (speed || 1);
          const trail = onRoute(land.area.trails, ...this.propertyAt(land), 1.6) ? 1 : 0;
          this.vel.multiplyScalar(climbSpeedFactor(along, trail) * this.breath.speedFactor());
        }
        const oldX = this.pos.x, oldZ = this.pos.z, oldGround = this.climbs ? ctx.get<TerrainSystem>('terrain').heightAt(oldX, oldZ) : 0;
        if (this.bounds) {
          if (!this.scenery) {
            try {
              const areaId = this.landscape?.area.id;
              if (areaId === 'chukar-ridge') this.scenery = ctx.get('chukar-environment');
              else if (areaId === 'quail-fields') this.scenery = ctx.get('quail-environment');
              else if (areaId === 'woodcock-bottoms') this.scenery = ctx.get('woodcock-wet-bottoms');
              else if (areaId === 'grouse-woods') this.scenery = ctx.get('property-habitat');
              else if (areaId === 'pheasant-coverts') this.scenery = ctx.get('flora');
              else if (areaId === 'sharptail-prairie') this.scenery = ctx.get('sharptail-ranch');
            } catch { /* environment initializes after input */ }
          }
          this.landmarks ??= ctx.get('landmarks');
          this.obstacleIndex ??= new ObstacleIndex([
            ...(this.scenery?.collisionCircles?.() ?? []), ...(this.landmarks.collisionCircles?.() ?? []),
          ].map(circle => ({ x: circle.x, y: circle.z, radius: circle.radius })));
          // A long frame can put both endpoints outside a thin fence. Resolve
          // along the movement path before a step can reach the opposite side.
          const steps = Math.max(1, Math.ceil(this.vel.length() * dt / COLLISION_STEP_METERS));
          for (let step = 0; step < steps; step++) {
            const stepX = this.pos.x, stepZ = this.pos.z;
            this.pos.addScaledVector(this.vel, dt / steps);
            this.pos.x = THREE.MathUtils.clamp(this.pos.x, this.bounds.minX + 1.5, this.bounds.maxX - 1.5);
            this.pos.z = THREE.MathUtils.clamp(this.pos.z, this.bounds.minZ + 1.5, this.bounds.maxZ - 1.5);
            // Adjacent fence circles overlap. A push from one must be checked
            // against its neighbor before the next movement step.
            for (let pass = 0; pass < 4; pass++) {
              let corrected = false;
              for (const circle of this.obstacleIndex.nearby(this.pos.x, this.pos.z, .32)) {
                const dx = this.pos.x - circle.x, dz = this.pos.z - circle.y;
                const distance = Math.hypot(dx, dz), radius = circle.radius + 0.32;
                if (distance < radius - 1e-7) {
                  if (distance < 0.001) { this.pos.x = stepX; this.pos.z = stepZ; }
                  else { this.pos.x = circle.x + dx / distance * radius; this.pos.z = circle.y + dz / distance * radius; }
                  corrected = true;
                }
              }
              if (!corrected) break;
            }
          }
        } else this.pos.addScaledVector(this.vel, dt);
        const moved = Math.hypot(this.pos.x - oldX, this.pos.z - oldZ);
        if (this.climbs) this.breath.step(dt, ctx.get<TerrainSystem>('terrain').heightAt(this.pos.x, this.pos.z) - oldGround, moved > 1e-4, this.isRunning());
        this.bobPhase += moved * 4.3;
        this.stepDistance += moved;
        if (moved > 0 && this.stepDistance >= 0.86) {
          this.stepDistance %= 0.86;
          this.hunt ??= ctx.get<Hunt3DSystem>('hunt3d');
          const inCover = this.hunt.coverPatches().some((patch) => Math.abs(this.pos.x - patch.cx) < patch.hx && Math.abs(this.pos.z - patch.cz) < patch.hz);
          // The ground underfoot: the land's own rock, plant and wet, cover and water,
          // and the bare dirt of a farm lane (a prairie two-track is grass).
          const land = this.landscape, ground = land?.surfaceAtWorld(this.pos.x, this.pos.z, this.groundSample);
          const lane = !!land && land.area.id !== 'sharptail-prairie'
            && onRoute(land.area.trails, ...this.propertyAt(land), 1 / PROPERTY_PX_TO_M);
          playFootstep(ground ? stepSurface(ground, inCover, this.waterDepth, lane) : inCover ? 'cover' : 'grass', 0.10, this.isRunning());
        }
      } else if (this.climbs) this.breath.step(dt, 0, false, false);
    }
    this.place(ctx);
  }
  dispose(): void { this.abort.abort(); this.keys.clear(); this.obstacleIndex = undefined; this.showStick(); }
}
