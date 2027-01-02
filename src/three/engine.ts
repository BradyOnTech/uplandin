import * as THREE from 'three';
import { mulberry32 } from '../game/math';
import type { TimeOfDay } from './palette';
import { FrameTelemetry } from './frameTelemetry';
import { sampleVertexColorsInside } from './centroidColors';
import { installGrade, setGradeViewport } from './grade';
import { installAtmosphere } from './atmosphere';
import { aimDogShade, installDogShade } from './dogShade';
import { installGroundLight } from './groundLight';
import { installCornerLight } from './cornerLight';
import { installNoiseMap } from './noiseMap';
import { FrameCap, FrameQueue, keepsItsOwnQueue, PHONE_START, ResolutionGovernor } from './framePace';
import { installGroundRelief } from './groundKit/groundDetail';
import { installFoliageLight } from './foliageLight';
import { installFieldConditions } from './fieldConditions';
import { viewCamera } from './viewCamera';
import type { FrameTotals } from './frameReadout';
import type { SystemClock } from './playRecorder';

export type Quality = 'high' | 'lite';
export interface Ctx {
  scene: THREE.Scene;
  /** The hunter's eyes. Movement, range and bearings read this one. */
  camera: THREE.PerspectiveCamera;
  /** A detached view to draw the frame from (viewCamera.ts), or none. */
  view?: THREE.PerspectiveCamera | null;
  /** Photo mode's camera, while the hunt stands still (photoMode.ts). */
  photo?: THREE.PerspectiveCamera | null;
  renderer: THREE.WebGLRenderer;
  rng: () => number;
  events: EventTarget;
  quality: Quality;
  timeOfDay: TimeOfDay;
  time: number;
  fixedAlpha: number;
  paused: boolean;
  get<T extends Subsystem>(id: string): T;
}
export interface Subsystem {
  readonly id: string;
  init(ctx: Ctx): void | Promise<void>;
  fixedUpdate?(ctx: Ctx, dtMs: number): void;
  update?(ctx: Ctx, dt: number): void;
  /** View models render after the world, with their own depth buffer. */
  renderOverlay?(ctx: Ctx): void;
  dispose?(ctx: Ctx): void;
}
const FIXED_MS = 1000 / 30;
/** The view reaches the far terrain's outer edge from anywhere on a ground
 * two to three times today's size. */
const CAMERA_FAR = 9000;

/** `?corners=off` lights the phone tier pixel by pixel, to compare the two. */
const cornersOff = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('corners') === 'off';

/** An optional screen-effects pipeline that replaces the plain scene render. */
export interface RenderPipeline {
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  /** Drawing-buffer size in pixels. */
  setSize(width: number, height: number): void;
  dispose(): void;
}

/** Finite backing resolution, independent of a Retina display's native DPR. */
export function renderPixelRatio(width: number, height: number, deviceRatio: number, quality: Quality): number {
  const pixelBudget = quality === 'lite' ? 1280 * 720 : 1920 * 1080;
  return Math.min(deviceRatio, Math.sqrt(pixelBudget / Math.max(1, width * height)));
}

export class Engine {
  readonly ctx: Ctx;
  private systems: Subsystem[] = [];
  private byId = new Map<string, Subsystem>();
  private accum = 0;
  private last = 0;
  private running = false;
  private disposed = false;
  private initialized: Subsystem[] = [];
  private frameId = 0;
  private abort = new AbortController();
  private frameTelemetry = new FrameTelemetry();
  private systemsReadyAtMs: number | null = null;
  private pipeline: RenderPipeline | null = null;
  private readonly drawingSize = new THREE.Vector2();
  private cap: FrameCap | null = null;
  private governor: ResolutionGovernor | null = null;
  private queue: FrameQueue | null = null;
  private rescale = false;
  private totals: FrameTotals = { frames: 0, skipped: 0, gameMs: 0, drawMs: 0, worstMs: 0 };
  private resize: () => void = () => undefined;

  constructor(canvas: HTMLCanvasElement, quality: Quality, seed = 1971, smoothEdges = true) {
    // Multisampled thin strips must not extrapolate their vertex colours
    // (centroidColors.ts); this runs before any material compiles.
    sampleVertexColorsInside();
    // Preserve thin vegetation edges even at the lightweight pixel budget.
    // The browser may decline multisampling; geometry and shadow savings
    // still distinguish the tiers independently of this context request.
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: smoothEdges, powerPreference: quality === 'high' ? 'high-performance' : 'low-power' });
    const gl = renderer.getContext?.() as WebGL2RenderingContext | undefined;
    if (gl?.fenceSync && !keepsItsOwnQueue()) this.queue = new FrameQueue(gl);
    // Asking whether each shader built stops the game until it has. Only a
    // developer reads the answer.
    if (renderer.debug) renderer.debug.checkShaderErrors = !!import.meta.env.DEV;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // ACES Filmic and then the field's colour grade, in every material
    // (grade.ts), fog driven from the sky (atmosphere.ts), and the ground's
    // sky occlusion and cloud shadows (groundLight.ts), and the day's season
    // and weather on the ground (fieldConditions.ts): both tiers render the
    // same light. All patch shared chunks before any compile.
    installGrade(renderer);
    installAtmosphere();
    installGroundLight();
    installFoliageLight(THREE.ShaderChunk as unknown as Record<string, string>);
    installFieldConditions();
    installGroundRelief(THREE.ShaderChunk as unknown as Record<string, string>, quality === 'lite');
    installDogShade();
    // On a phone that light is then worked out at the corners of things.
    if (quality === 'lite' && !cornersOff()) { installCornerLight(); installNoiseMap(); }
    renderer.shadowMap.enabled = true;
    // Filter both tiers: an unfiltered 1024 map turns a close dog's shadow
    // into large squares. Lite still uses one quarter of the shadow-map
    // texels and its smaller geometry/pixel budgets. Keep the broad coverage
    // for midground trees and rocks instead of shrinking it around the dog.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Far enough for the far country's outer edge (farTerrain.ts).
    const camera = new THREE.PerspectiveCamera(70, 1, 0.05, CAMERA_FAR);
    const self = this;
    this.ctx = {
      scene: new THREE.Scene(), camera, renderer, rng: mulberry32(seed),
      events: new EventTarget(), quality, timeOfDay: 'morning', time: 0, fixedAlpha: 1, paused: false,
      get<T extends Subsystem>(id: string): T {
        const sys = self.byId.get(id);
        if (!sys) throw new Error(`subsystem not registered: ${id}`);
        return sys as T;
      },
    };
    // Whatever eye draws the field: the hunter's, the hawk's, the tailgate's.
    this.ctx.scene.onBeforeRender = (_renderer, _scene, eye) => aimDogShade(eye);
    let previousWidth = 0, previousHeight = 0, previousRatio = 0;
    const resize = this.resize = () => {
      const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
      const ratio = renderPixelRatio(w, h, window.devicePixelRatio || 1, quality) * (this.trial?.scale ?? this.governor?.scale ?? 1);
      if (w === previousWidth && h === previousHeight && ratio === previousRatio) return;
      previousWidth = w; previousHeight = h; previousRatio = ratio;
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      // three's drawing-buffer size, for the grade's vignette.
      this.drawingSize.set(w * ratio, h * ratio).floor();
      setGradeViewport(this.drawingSize.x, this.drawingSize.y);
      this.pipeline?.setSize(this.drawingSize.x, this.drawingSize.y);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // Resizing clears the drawing buffer. A rotated, paused phone must
      // keep its field visible behind the menu without resuming the hunt.
      if (this.running && this.ctx.paused) this.renderOnce();
    };
    window.addEventListener('resize', resize, { signal: this.abort.signal });
    window.visualViewport?.addEventListener('resize', resize, { signal:this.abort.signal });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
      this.frameTelemetry.breakContinuity();
      this.governor?.breakContinuity();
    }, { signal: this.abort.signal });
    resize();
  }
  /** Hold a phone to sixty frames a second, and let the resolution follow
   * what the device can keep up with (framePace.ts). */
  ease(on: { cap: boolean; adapt: boolean; phone?: boolean }): void {
    this.cap = on.cap ? new FrameCap() : null;
    this.governor = on.adapt ? new ResolutionGovernor(on.phone ? PHONE_START : 0) : null;
    this.resize();
  }
  register(sys: Subsystem): void { this.systems.push(sys); this.byId.set(sys.id, sys); }
  /** Render through a screen-effects pipeline, or directly when null. The
   * caller keeps a detached pipeline; the engine disposes the active one. */
  setPipeline(pipeline: RenderPipeline | null): void {
    if (pipeline === this.pipeline) return;
    this.pipeline = pipeline;
    if (!pipeline) return;
    this.ctx.renderer.getDrawingBufferSize(this.drawingSize);
    pipeline.setSize(this.drawingSize.x, this.drawingSize.y);
  }
  async start(progress?: (id: string, current: number, total: number) => void): Promise<boolean> {
    if (this.disposed) return false;
    for (let i = 0; i < this.systems.length; i++) {
      const system = this.systems[i];
      progress?.(system.id, i, this.systems.length);
      try {
        await system.init(this.ctx);
      } catch (error) {
        // An async asset load may own partial resources even when it fails.
        system.dispose?.(this.ctx);
        if (this.disposed) return false;
        this.dispose();
        throw error;
      }
      if (this.disposed) {
        // Loading can finish after pagehide. Release that late asset instead
        // of reviving a renderer whose page has already been left.
        system.dispose?.(this.ctx);
        return false;
      }
      this.initialized.push(system);
    }
    progress?.('ready', this.systems.length, this.systems.length);
    this.running = true;
    this.last = performance.now();
    this.systemsReadyAtMs = this.last;
    this.resetTelemetry('startup');
    this.frameId = requestAnimationFrame(this.frame);
    return true;
  }
  private frame = (now: number): void => {
    if (!this.running) return;
    if (this.cap?.skip(now, !this.trial && this.governor?.thirty)) { this.frameId = requestAnimationFrame(this.frame); return; }
    // Time not drawn is not lost: the next frame moves the field by all of it.
    if (!this.ctx.paused && this.queue?.full(now)) { this.totals.skipped++; this.frameId = requestAnimationFrame(this.frame); return; }
    const elapsed = Math.max(0, now - this.last);
    this.last = now;
    if (!this.ctx.paused) {
      // Resizing clears the picture, so it comes just before a frame is drawn.
      if (this.rescale) { this.rescale = false; this.resize(); }
      const dt = Math.min(0.1, elapsed / 1000);
      const fixedStart = performance.now();
      this.ctx.time += dt;
      this.accum += dt * 1000;
      if (this.trial?.still) this.accum = 0;
      while (this.accum >= FIXED_MS) {
        this.accum -= FIXED_MS;
        if (this.clock) this.clock.each(this.systems, sys => sys.fixedUpdate?.(this.ctx, FIXED_MS));
        else for (const sys of this.systems) sys.fixedUpdate?.(this.ctx, FIXED_MS);
      }
      this.ctx.fixedAlpha = this.accum / FIXED_MS;
      const updateStart = performance.now();
      if (this.trial?.still) { /* Drawn as it stands. */ }
      else if (this.clock) this.clock.each(this.systems, sys => sys.update?.(this.ctx, dt));
      else for (const sys of this.systems) sys.update?.(this.ctx, dt);
      const renderStart = performance.now();
      this.renderFrame();
      this.queue?.sent(now);
      const { totals } = this;
      totals.frames++; totals.gameMs += renderStart - fixedStart; totals.drawMs += performance.now() - renderStart;
      totals.worstMs = Math.max(totals.worstMs, elapsed);
      const drawMs = performance.now() - renderStart;
      this.onFrame?.(elapsed, updateStart - fixedStart, renderStart - updateStart, drawMs);
      this.frameTelemetry.record(elapsed, updateStart - fixedStart, renderStart - updateStart, drawMs, this.ctx.renderer.info.render, this.ctx.renderer.info.memory,
        typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (!this.trial && this.governor?.record(elapsed)) this.rescale = true;
    }
    this.frameId = requestAnimationFrame(this.frame);
  };
  pause(paused: boolean): void {
    this.ctx.paused = paused;
    this.last = performance.now();
    this.frameTelemetry.breakContinuity();
    this.governor?.breakContinuity();
    this.ctx.events.dispatchEvent(new CustomEvent('pause', { detail: paused }));
  }
  /** Draw one still. With screen effects, `frames` averages that many
   * (temporalResolve.ts) so a staged view is as clean as a played one. */
  renderOnce(frames = 1): void {
    this.ctx.fixedAlpha = 1;
    for (const sys of this.systems) sys.update?.(this.ctx, 0);
    for (let i = this.pipeline ? Math.max(1, frames) : 1; i > 0; i--) this.renderFrame();
  }
  /** Take the view as a picture at least `width` pixels wide (0 keeps the
   * window's size), then put the drawing buffer back. */
  picture(width: number, frames: number): Promise<Blob | null> {
    const { renderer } = this.ctx, ratio = renderer.getPixelRatio(), scale = Math.max(1 / (this.governor?.scale ?? 1), width / Math.max(1, this.drawingSize.x));
    const limit = Math.min(renderer.capabilities.maxTextureSize, 8192) / Math.max(this.drawingSize.x, this.drawingSize.y);
    const size = (at: number) => {
      renderer.setPixelRatio(at);
      renderer.getDrawingBufferSize(this.drawingSize);
      setGradeViewport(this.drawingSize.x, this.drawingSize.y);
      this.pipeline?.setSize(this.drawingSize.x, this.drawingSize.y);
    };
    if (scale > 1) size(ratio * Math.min(scale, limit));
    this.renderOnce(frames);
    // The browser copies the canvas when asked, before the next frame clears it.
    const taken = new Promise<Blob | null>(done => renderer.domElement.toBlob(done, 'image/jpeg', .95));
    return taken.finally(() => { if (scale > 1 && !this.disposed) { size(ratio); this.renderOnce(); } });
  }
  private trial: { scale: number; still?: boolean } | null = null;
  /** Hold the sharpness, or the game, while the speed test times it (speedTest.ts). */
  holdTrial(trial: { scale: number; still?: boolean } | null): void {
    this.trial = trial; this.rescale = true;
    if (!trial) this.governor?.breakContinuity();
  }
  /** Times each part of the game by itself, while a recording runs (playRecorder.ts). */
  clock: SystemClock | null = null;
  /** Told of each frame played: the time since the last, then its own fixed steps, updates and drawing (ms). */
  onFrame: ((elapsed: number, fixed: number, update: number, draw: number) => void) | null = null;
  /** Work to do just before a frame is drawn, until it returns false. */
  beforeFrame: (() => boolean) | null = null;
  private renderFrame(): void {
    const { renderer, scene } = this.ctx, camera = viewCamera(this.ctx);
    if (this.beforeFrame && !this.beforeFrame()) this.beforeFrame = null;
    // A detached view takes the window's shape; resize only sets the hunter's.
    if (camera !== this.ctx.camera && camera.aspect !== this.ctx.camera.aspect) {
      camera.aspect = this.ctx.camera.aspect; camera.updateProjectionMatrix();
    }
    const autoReset = renderer.info.autoReset;
    renderer.info.autoReset = false;
    renderer.info.reset();
    try {
      if (this.pipeline) this.pipeline.render(renderer, scene, camera);
      else renderer.render(scene, camera);
      for (const sys of this.systems) sys.renderOverlay?.(this.ctx);
    } finally {
      renderer.info.autoReset = autoReset;
    }
  }
  /** What has been drawn since this was last asked (frameReadout.ts). */
  frameTotals(): FrameTotals {
    const { totals } = this;
    this.totals = { frames: 0, skipped: 0, gameMs: 0, drawMs: 0, worstMs: 0 };
    return totals;
  }
  /** The size and load of the picture now being drawn. */
  picture3d(): { width: number; height: number; scale: number; thirty: boolean; calls: number; triangles: number } {
    const { domElement, info } = this.ctx.renderer;
    return { width: domElement.width, height: domElement.height, scale: this.governor?.scale ?? 1, thirty: !!this.governor?.thirty, calls: info.render.calls, triangles: info.render.triangles };
  }
  resetTelemetry(label = 'manual'): void {
    this.frameTelemetry.reset(label, performance.now(), this.ctx.renderer.info.memory);
  }
  telemetry() {
    const measurement = this.frameTelemetry.snapshot(performance.now());
    const renderer = this.ctx.renderer;
    return {
      quality: this.ctx.quality, paused: this.ctx.paused,
      resolution: { width: renderer.domElement.width, height: renderer.domElement.height, dpr: renderer.getPixelRatio(), scale: this.governor?.scale ?? 1 },
      render: { ...renderer.info.render }, memory: { ...renderer.info.memory },
      frameMs: { ...measurement.frameMs, totalFrames: measurement.framesRecorded },
      measurement,
      loading: { systemsReadySinceNavigationMs: this.systemsReadyAtMs },
    };
  }
  setTimeOfDay(tod: TimeOfDay): void {
    this.ctx.timeOfDay = tod;
    this.ctx.events.dispatchEvent(new CustomEvent('tod', { detail: tod }));
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.abort.abort();
    for (let i = this.initialized.length - 1; i >= 0; i--) this.initialized[i].dispose?.(this.ctx);
    this.initialized.length = 0;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.ctx.renderer.dispose();
  }
}
