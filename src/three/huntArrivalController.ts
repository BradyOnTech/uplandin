import type { Engine, Subsystem } from './engine';
import {
  ARRIVAL_REST_SECONDS, arrivalCameraPose, arrivalDriftDeg, HUNT_ARRIVAL_DURATION, sampleHuntArrival,
  type HuntArrivalCameraPose, type HuntArrivalFrame, type HuntArrivalSite,
} from './huntArrival';
import { dogRendererId } from './dogs/rendererId';
import type { Hunt3DSystem } from './subsystems/hunt3d';
import type { LandmarksSystem } from './subsystems/landmarks';
import type { PlayerSystem } from './subsystems/player';
import type { TerrainSystem } from './subsystems/terrain';
import type { GunSystem } from './subsystems/gun';
import { onCameraComfortChange, reducedMotionActive } from './cameraComfort';
import './huntArrival.css';

type ArrivalDog = Subsystem & { setArrivalPose?(pose: HuntArrivalFrame['dog'] | null, elapsed?: number, dt?: number): void };
interface CameraPose { x: number; z: number; yaw: number; pitch: number }

/** Runs only presentation frames while the hunt clock is paused. Completion,
 * interruption and skip all perform the same one-time simulation handoff. */
export class HuntArrivalController {
  private raf = 0;
  private elapsed = 0;
  private last = 0;
  private sites: HuntArrivalSite[] = [];
  private actors: ArrivalDog[] = [];
  private original: CameraPose | null = null;
  private panel: HTMLElement;
  private label: HTMLElement;
  private done: (() => void) | null = null;
  private stopComfort: (() => void) | null = null;
  private presenting = false;
  private driftRaf = 0;
  private driftStart = 0;
  private driftElapsed = 0;
  private driftPose: HuntArrivalCameraPose | null = null;
  private stopDriftComfort: (() => void) | null = null;
  private played = false;
  active = false;
  constructor(private engine: Engine) {
    this.panel = document.createElement('section');
    this.panel.id = 'hunt-arrival'; this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Releasing your dog');
    this.panel.innerHTML = '<div><span class="arrival-kicker">THE DAY BEGINS</span><p id="arrival-label" aria-live="polite">Ready to hunt.</p></div><button type="button">Skip release <span aria-hidden="true">↗</span></button>';
    this.label = this.panel.querySelector('p')!;
    this.panel.querySelector('button')!.addEventListener('click', () => this.finish(true));
    document.body.append(this.panel);
  }

  /** Pose the live field behind the arrival card: tailgate hunter-eye view,
   * slow yaw drift unless reduced motion, gun stowed. Presentation only; the
   * simulation stays paused and untouched. */
  present(): boolean {
    if (this.presenting || this.active || this.played) return false;
    const ctx = this.engine.ctx;
    this.presenting = true;
    this.engine.pause(true);
    if (!this.original) this.original = this.capturePose();
    ctx.get<GunSystem>('gun').setArrivalHidden(true);
    const site = ctx.get<LandmarksSystem>('landmarks').arrivalSite();
    if (site) {
      const terrain = ctx.get<TerrainSystem>('terrain');
      this.driftPose = arrivalCameraPose(site, (x, z) => terrain.heightAt(x, z));
      this.applyDriftPose(0);
      // The dogs are still in the box, watching the hunter through the bars.
      if (this.loadDogs(site)) this.holdDogs(0, 0);
      this.startDrift();
    }
    this.engine.renderOnce();
    return true;
  }

  /** Find the dogs and each one's own line out of the box. False when a rig
   * cannot be posed (explicit imported-rig review keeps its own start). */
  private loadDogs(site: HuntArrivalSite): boolean {
    const ctx = this.engine.ctx, hunt = ctx.get<Hunt3DSystem>('hunt3d'), terrain = ctx.get<TerrainSystem>('terrain');
    this.actors = Array.from({ length: hunt.dogCount() }, (_, i) => ctx.get<ArrivalDog>(dogRendererId(i)));
    if (this.actors.some(actor => !actor.setArrivalPose)) { this.actors = []; this.sites = []; return false; }
    const sideX = -Math.sin(site.releaseHeading), sideZ = Math.cos(site.releaseHeading);
    this.sites = this.actors.map((_, slot) => {
      const offset = this.actors.length === 1 ? 0 : (slot === 0 ? -.28 : .28);
      const shift = (p: { x: number; y: number; z: number }) => ({ x: p.x + sideX * offset, y: p.y, z: p.z + sideZ * offset });
      const landing = shift(site.landing); landing.y = terrain.heightAt(landing.x, landing.z);
      return { ...site, crateFloor: shift(site.crateFloor), boxThreshold: shift(site.boxThreshold), tailgateEdge: shift(site.tailgateEdge), landing };
    });
    return true;
  }

  private holdDogs(elapsed: number, dt: number): void {
    this.sites.forEach((site, slot) => this.actors[slot].setArrivalPose!({ ...sampleHuntArrival(site, 0).dog, excitement: .5 }, elapsed, dt));
  }

  start(done: () => void): boolean {
    if (this.played || this.active) return false;
    const ctx = this.engine.ctx;
    const landmarks = ctx.get<LandmarksSystem>('landmarks'), site = landmarks.arrivalSite();
    if (!site) { this.endPresentation(); return false; }
    if (!this.loadDogs(site)) { this.endPresentation(); return false; }
    this.played = true; this.done = done;
    const terrain = ctx.get<TerrainSystem>('terrain');
    if (!this.original) this.original = this.capturePose();
    const wasPresenting = this.presenting;
    this.stopDrift(false);
    this.presenting = false; this.driftPose = null;
    this.engine.pause(true); this.active = true; this.elapsed = 0;
    if (reducedMotionActive()) { this.finish(true); return true; }
    document.body.classList.add('hunt-arriving'); this.panel.hidden = false;
    ctx.get<GunSystem>('gun').setArrivalHidden(true);
    // A stationary hunter-eye view beside the tailgate includes the box and
    // landing. Restore the authored field view before simulation resumes.
    const pose = arrivalCameraPose(site, (x, z) => terrain.heightAt(x, z));
    // Continue from the arrival card's current heading so Enter has no cut.
    const yaw = wasPresenting ? ctx.camera.rotation.y * 180 / Math.PI : pose.yawDeg;
    ctx.get<PlayerSystem>('player').setPose(ctx, pose.x, pose.z, yaw, pose.pitchDeg);
    this.draw(0); this.panel.querySelector('button')!.focus();
    // The Skip release button remains the explicit control; a live switch to
    // reduce motion finishes the same handoff immediately and cleans up.
    this.stopComfort = onCameraComfortChange(() => {
      if (this.active && reducedMotionActive()) this.finish(true);
    });
    this.last = performance.now(); this.raf = requestAnimationFrame(this.frame);
    return true;
  }

  private capturePose(): CameraPose {
    const camera = this.engine.ctx.camera;
    return { x: camera.position.x, z: camera.position.z,
      yaw: camera.rotation.y * 180 / Math.PI, pitch: camera.rotation.x * 180 / Math.PI };
  }

  private applyDriftPose(offsetDeg: number): void {
    if (!this.driftPose) return;
    const ctx = this.engine.ctx;
    ctx.get<PlayerSystem>('player').setPose(ctx, this.driftPose.x, this.driftPose.z, this.driftPose.yawDeg + offsetDeg, this.driftPose.pitchDeg);
  }

  private startDrift(): void {
    this.stopDrift(false);
    if (!this.driftPose || reducedMotionActive()) return;
    this.driftStart = performance.now(); this.driftElapsed = 0;
    this.stopDriftComfort = onCameraComfortChange(() => {
      if (this.presenting && reducedMotionActive()) this.stopDrift(true);
    });
    this.driftRaf = requestAnimationFrame(this.driftFrame);
  }

  private stopDrift(reset: boolean): void {
    if (this.driftRaf) cancelAnimationFrame(this.driftRaf);
    this.driftRaf = 0;
    this.stopDriftComfort?.(); this.stopDriftComfort = null;
    if (reset && this.presenting && this.driftPose) {
      this.applyDriftPose(0);
      this.engine.renderOnce();
    }
  }

  private driftFrame = (now: number) => {
    this.driftRaf = 0;
    if (!this.presenting || !this.driftPose) return;
    if (reducedMotionActive()) { this.stopDrift(true); return; }
    const elapsed = Math.max(0, (now - this.driftStart) / 1000);
    this.holdDogs(elapsed, Math.min(.08, Math.max(0, elapsed - this.driftElapsed))); this.driftElapsed = elapsed;
    this.applyDriftPose(arrivalDriftDeg(elapsed));
    this.engine.renderOnce();
    if (elapsed < ARRIVAL_REST_SECONDS) this.driftRaf = requestAnimationFrame(this.driftFrame);
  };

  /** Close the arrival card presentation and give back the gun and authored
   * field pose unless a release is taking over from it. */
  private endPresentation(): void {
    this.stopDrift(false);
    if (!this.presenting) return;
    this.presenting = false; this.driftPose = null;
    this.actors.forEach(actor => actor.setArrivalPose!(null)); this.actors = [];
    const ctx = this.engine.ctx;
    ctx.get<GunSystem>('gun').setArrivalHidden(false);
    if (this.original) {
      ctx.get<PlayerSystem>('player').setPose(ctx, this.original.x, this.original.z, this.original.yaw, this.original.pitch);
      this.engine.renderOnce();
    }
  }

  private frame = (now: number) => {
    if (!this.active) return;
    const dt = Math.min(.08, Math.max(0, (now - this.last) / 1000)); this.last = now;
    this.elapsed += dt;
    if (this.elapsed >= HUNT_ARRIVAL_DURATION + (this.actors.length - 1) * .65) { this.finish(true); return; }
    this.draw(dt); this.raf = requestAnimationFrame(this.frame);
  };
  private draw(dt: number): void {
    const landmarks = this.engine.ctx.get<LandmarksSystem>('landmarks');
    this.sites.forEach((site, slot) => {
      const elapsed = Math.max(0, this.elapsed - slot * .65), frame = sampleHuntArrival(site, elapsed);
      if (slot === 0) {
        landmarks.setTruckRelease(frame);
        const text = frame.phase === 'anticipating' || frame.phase === 'opening' ? 'A little anticipation.' : frame.phase === 'landing' || frame.phase === 'ready' ? 'Together, into the field.' : 'Let’s go find birds.';
        if (this.label.textContent !== text) this.label.textContent = text;
      }
      this.actors[slot].setArrivalPose!(frame.dog, elapsed, dt);
    });
    this.engine.renderOnce();
  }
  finish(resume = false): void {
    if (!this.active) { this.endPresentation(); return; }
    this.stopComfort?.(); this.stopComfort = null;
    this.stopDrift(false);
    cancelAnimationFrame(this.raf); this.active = false; this.presenting = false; this.driftPose = null;
    const ctx = this.engine.ctx;
    if (this.original) ctx.get<PlayerSystem>('player').setPose(ctx, this.original.x, this.original.z, this.original.yaw, this.original.pitch);
    ctx.get<LandmarksSystem>('landmarks').setTruckRelease({ crateDoor: 1, tailgate: 1 });
    const positions = this.sites.map(site => sampleHuntArrival(site, HUNT_ARRIVAL_DURATION).dog);
    ctx.get<Hunt3DSystem>('hunt3d').releaseFromTruck(ctx, positions);
    this.actors.forEach(actor => actor.setArrivalPose!(null));
    ctx.get<GunSystem>('gun').setArrivalHidden(false);
    this.panel.hidden = true; document.body.classList.remove('hunt-arriving');
    this.engine.renderOnce();
    const done = this.done; this.done = null;
    if (resume) done?.();
  }
  dispose(): void { this.finish(false); this.panel.remove(); }
}
