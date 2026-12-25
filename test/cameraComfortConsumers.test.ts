import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mulberry32 } from '../src/game/math';
import { FeatherDrift, featherTones } from '../src/three/featherDrift';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';
import { getArea, getDropPoint } from '../src/game/areas';

vi.mock('../src/audio', () => ({
  playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn(),
  playThud: vi.fn(), playFall: vi.fn(), playFlush: vi.fn(), playPheasantFlush: vi.fn(),
  playBirdFlush: vi.fn(), playCoveyThunder: vi.fn(),
}));

const MOTION_KEY = 'uplandin.3d.motion';
const COMFORT_EVENT = 'uplandin:camera-comfort-change';
const cleanups: (() => void)[] = [];

afterEach(() => {
  cleanups.splice(0).reverse().forEach(cleanup => cleanup());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

/** Controlled storage + window comfort event + live media query, like a browser. */
function comfortEnvironment(options: { stored?: Record<string, string>; media?: boolean } = {}) {
  vi.resetModules();
  const data = new Map(Object.entries(options.stored ?? {}));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  });
  let media = !!options.media;
  const mediaListeners = new Set<() => void>();
  const mq = {
    get matches() { return media; },
    addEventListener: (_type: string, listener: () => void) => { mediaListeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { mediaListeners.delete(listener); },
  };
  const win = Object.assign(new EventTarget(), {
    matchMedia: () => mq as unknown as MediaQueryList,
    innerWidth: 844, innerHeight: 390, devicePixelRatio: 1,
  });
  const comfortListeners = new Set<EventListenerOrEventListenerObject>();
  const add = win.addEventListener.bind(win), remove = win.removeEventListener.bind(win);
  win.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => {
    if (type === COMFORT_EVENT) comfortListeners.add(listener);
    return add(type, listener, opts);
  }) as typeof win.addEventListener;
  win.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: EventListenerOptions | boolean) => {
    if (type === COMFORT_EVENT) comfortListeners.delete(listener);
    return remove(type, listener, opts);
  }) as typeof win.removeEventListener;
  vi.stubGlobal('window', win);
  vi.stubGlobal('location', { search: '' });
  return {
    data, win, mq, mediaListeners, comfortListeners,
    setMedia(next: boolean) { media = next; for (const listener of [...mediaListeners]) listener(); },
  };
}

describe('live reduced-motion feather behavior', () => {
  const calm = { x: 0, z: 0 }, flat = () => 0;
  const swing = (values: number[]) => Math.max(...values) - Math.min(...values);

  it('calms airborne loose feathers live, halves new bursts, and restores full motion without resetting them', () => {
    const full = new FeatherDrift(64), live = new FeatherDrift(64);
    try {
      for (let k = 0; k < 2; k++) {
        const at = { x: 0, y: 9, z: 0 }, velocity = { x: 4, y: 0, z: 0 };
        full.emit(at, velocity, 12, featherTones('ringneck', 'rooster'), mulberry32(21 + k));
        live.emit(at, velocity, 12, featherTones('ringneck', 'rooster'), mulberry32(21 + k));
      }
      expect(full.count).toBe(24); expect(live.count).toBe(24);
      for (let i = 0; i < 18; i++) { full.step(1 / 30, flat, calm); live.step(1 / 30, flat, calm); }

      live.setReducedMotion(true);
      const fullRolls: number[] = [], liveRolls: number[] = [], fullTurns: number[] = [], liveTurns: number[] = [];
      for (let i = 0; i < 45; i++) {
        full.step(1 / 30, flat, calm); live.step(1 / 30, flat, calm);
        const a = full.feather(0)!, b = live.feather(0)!;
        fullRolls.push(a.roll); liveRolls.push(b.roll);
        fullTurns.push(a.turn); liveTurns.push(b.turn);
        expect(b.roll).toBeGreaterThanOrEqual(.58 - 1e-6); expect(b.roll).toBeLessThanOrEqual(1);
      }
      expect(swing(liveRolls)).toBeLessThan(swing(fullRolls) * .7);
      expect(swing(liveTurns)).toBeLessThan(swing(fullTurns) * .35);

      // Existing feathers stay; new feathers use the current reduced count.
      const before = live.count;
      live.emit({ x: 0, y: 12, z: 0 }, { x: 0, y: 0, z: 0 }, 10, featherTones('bobwhite'), mulberry32(4));
      expect(live.count - before).toBe(5);

      // Restoring full motion widens the existing feathers again and future bursts.
      live.setReducedMotion(false);
      const restoredBefore = live.count;
      live.emit({ x: 0, y: 12, z: 0 }, { x: 0, y: 0, z: 0 }, 10, featherTones('bobwhite'), mulberry32(5));
      expect(live.count - restoredBefore).toBe(10);
      const rolls: number[] = [];
      for (let i = 0; i < 45; i++) { live.step(1 / 30, flat, calm); rolls.push(live.feather(0)!.roll); }
      expect(swing(rolls)).toBeGreaterThan(.45);
    } finally { full.dispose(); live.dispose(); }
  });

  it('follows the post-delivery settle live and skips it under reduced motion', () => {
    const settle = (reduce: boolean) => {
      const motion = new GeneratedFieldMotion('lite', () => 0);
      for (let i = 0; i < 30; i++) motion.update(0, 0, 0, 1 / 60, false, false, { stage: 'deliver', holdMs: 800 });
      motion.update(0, 0, 0, 1 / 60, false, false, undefined);
      if (reduce) motion.setReducedMotion(true);
      const angles: number[] = [];
      for (let i = 0; i < 20; i++) {
        motion.update(0, 0, 0, 1 / 60, false, false, undefined);
        angles.push(motion.asset.joints.head.rotation.y);
      }
      motion.dispose();
      return angles;
    };
    const full = settle(false), reduced = settle(true);
    expect(swing(full)).toBeGreaterThan(.03);
    expect(swing(reduced)).toBeLessThan(.02);
    expect(swing(reduced)).toBeLessThan(swing(full) * .3);
  });
});

describe('birds and loose feathers follow the shared motion helper', () => {
  async function birdsFixture(options: { stored?: Record<string, string>; media?: boolean } = {}) {
    const env = comfortEnvironment(options);
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      hidden: false, getElementById: () => null, querySelector: () => null,
    }));
    const { BirdsSystem } = await import('../src/three/subsystems/birds');
    const comfort = await import('../src/three/cameraComfort');
    const birds = new BirdsSystem();
    const internal = birds as unknown as Record<string, any>;
    const sim = { id: 1, state: 'downed', speciesId: 'chukar', pos: { x: 0, y: -35 } };
    const hunt = {
      areaConfig: () => ({ id: 'chukar-ridge', speciesMix: [{ speciesId: 'chukar', weight: 1 }] }),
      huntState: () => ({ areaId: 'chukar-ridge', gunId: 'over-under', birds: [sim], hunterPos: { x: 0, y: 0 }, wind: 0 }),
      simToWorld: (x: number, y: number, out: { x: number; z: number }) => Object.assign(out, { x, z: y }),
      coverPatches: () => [], surfaceAtWorld: () => ({ moisture: .2, vegetation: .4 }),
      riseSlopeApproach: () => null, resolveBird: vi.fn(() => true), recordFallWorld: vi.fn(),
    };
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 844 / 390, .05, 1000);
    camera.position.set(0, 1.62, 0); camera.lookAt(0, 1.62, -35); camera.updateMatrixWorld();
    const ctx = {
      scene, camera, renderer: { domElement: new EventTarget() }, events: new EventTarget(),
      quality: 'lite', timeOfDay: 'morning', time: 0, paused: false, fixedAlpha: 1,
      get: (id: string) => id === 'hunt3d' ? hunt : id === 'terrain' ? { heightAt: () => 0 } : id === 'birds' ? birds : undefined,
    } as unknown as import('../src/three/engine').Ctx;
    birds.init(ctx);
    cleanups.push(() => birds.dispose(ctx));
    return { ...env, comfort, birds, internal, ctx, camera };
  }
  const armHit = (f: Awaited<ReturnType<typeof birdsFixture>>, index: number, simId: number) => {
    const slot = f.internal.slots[index];
    Object.assign(slot, {
      simId, status: 'flying', x: 0, y: 6, z: -35, vxW: 14, vyW: 0, vzW: 0, airMs: 900, previousAirMs: 900 - 1000 / 30,
    });
    f.internal.listener = f.camera;
    return slot;
  };

  it('resolves explicit reduce over the device, updates bursts and loose feathers live, and disposes its listener', async () => {
    const f = await birdsFixture({ stored: { [MOTION_KEY]: 'reduce' }, media: false });
    expect(f.internal.reducedMotion).toBe(true);
    expect(f.comfortListeners.size).toBe(1); expect(f.mediaListeners.size).toBe(1);
    f.internal.lite = false; // read full count vs reduced count without Lite's own cap
    armHit(f, 0, 1);
    expect(f.birds.downBird(1)).toBe(true);
    expect(f.internal.featherActive).toBe(8);

    // Explicit choice still wins when the device query changes.
    f.setMedia(true); f.setMedia(false);
    expect(f.internal.reducedMotion).toBe(true);

    // Switching to explicit full updates the live system and existing loose feathers.
    f.comfort.saveMotionPreference('full');
    f.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(f.internal.reducedMotion).toBe(false);
    armHit(f, 1, 2);
    expect(f.birds.downBird(2)).toBe(true);
    expect(f.internal.featherActive).toBe(20);

    const loose = f.internal.loose as FeatherDrift;
    f.comfort.saveMotionPreference('reduce'); f.win.dispatchEvent(new Event(COMFORT_EVENT));
    const before = loose.count;
    loose.emit({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0 }, 10, featherTones('bobwhite'), mulberry32(8));
    expect(loose.count - before).toBe(5);

    f.birds.dispose(f.ctx);
    expect(f.comfortListeners.size).toBe(0); expect(f.mediaListeners.size).toBe(0);
    f.comfort.saveMotionPreference('full');
    f.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(f.internal.reducedMotion).toBe(true); // inert after dispose
  });

  it('follows the device query live when the preference is system, and cleans up on dispose', async () => {
    const f = await birdsFixture({ media: true });
    try {
      expect(f.internal.reducedMotion).toBe(true);
      f.setMedia(false);
      expect(f.internal.reducedMotion).toBe(false);
      f.internal.lite = false;
      armHit(f, 0, 1);
      expect(f.birds.downBird(1)).toBe(true);
      expect(f.internal.featherActive).toBe(20);
    } finally { f.birds.dispose(f.ctx); }
    expect(f.comfortListeners.size).toBe(0); expect(f.mediaListeners.size).toBe(0);
  });
});

describe('generated dog and arrival motion preference callsites', () => {
  it('injects explicit motion at generated-dog startup, applies live changes, and removes listeners', async () => {
    const env = comfortEnvironment({ stored: { [MOTION_KEY]: 'reduce' }, media: false });
    const { GeneratedDogSystem } = await import('../src/three/subsystems/generatedDog');
    const comfort = await import('../src/three/cameraComfort');
    vi.stubGlobal('window', env.win);
    const dog = Object.freeze({ state: 'heel', gait: 'still', scentStage: 'none', scentProgress: 0, carryingBirdId: null });
    const hunt = {
      areaConfig: () => getArea('quail-fields'), dropPoint: () => getDropPoint(getArea('quail-fields')),
      dog: () => dog, dogRenderWorld: (_alpha: number, out: { x: number; z: number }) => Object.assign(out, { x: 0, z: 0 }),
      dogRenderHeading: () => 0, dogRenderTravelHeading: () => 0,
    };
    const ctx = {
      scene: new THREE.Scene(), quality: 'lite', fixedAlpha: 1,
      get: (id: string) => id === 'hunt3d' ? hunt : { heightAt: () => 0 },
    } as unknown as import('../src/three/engine').Ctx;
    const system = new GeneratedDogSystem();
    system.init(ctx);
    const runtime = system as unknown as {
      motion: { reducedMotion: boolean; afterDeliver: number };
      stopComfort?: () => void;
    };
    expect(runtime.motion.reducedMotion).toBe(true);
    expect(env.comfortListeners.size).toBe(1); expect(env.mediaListeners.size).toBe(1);

    runtime.motion.afterDeliver = .4;
    comfort.saveMotionPreference('full');
    env.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(runtime.motion.reducedMotion).toBe(false);
    expect(runtime.motion.afterDeliver).toBe(.4);

    comfort.saveMotionPreference('reduce');
    env.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(runtime.motion.reducedMotion).toBe(true);
    expect(runtime.motion.afterDeliver).toBe(0);

    comfort.saveMotionPreference('system');
    env.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(runtime.motion.reducedMotion).toBe(false);
    env.setMedia(true);
    expect(runtime.motion.reducedMotion).toBe(true);

    system.dispose();
    expect(env.comfortListeners.size).toBe(0); expect(env.mediaListeners.size).toBe(0);
    expect(runtime.stopComfort).toBeUndefined();
    env.setMedia(false);
    env.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(env.comfortListeners.size).toBe(0); expect(env.mediaListeners.size).toBe(0);
  });

  class ElementStub extends EventTarget {
    id = ''; hidden = false; textContent = ''; parent: ElementStub | null = null;
    children: ElementStub[] = [];
    attributes = new Map<string, string>();
    private classes = new Set<string>();
    classList = {
      add: (name: string) => { this.classes.add(name); },
      remove: (name: string) => { this.classes.delete(name); },
      contains: (name: string) => this.classes.has(name),
    };
    constructor(readonly tag: string) { super(); }
    set innerHTML(markup: string) {
      for (const tag of ['p', 'button']) if (markup.includes(`<${tag}`)) this.append(new ElementStub(tag));
    }
    querySelector(tag: string) { return this.children.find(child => child.tag === tag) ?? null; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    append(child: ElementStub) { child.parent = this; this.children.push(child); }
    focus = vi.fn();
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
      this.parent = null;
    }
  }

  async function arrivalFixture(options: { stored?: Record<string, string>; media?: boolean } = {}) {
    const env = comfortEnvironment(options);
    const body = new ElementStub('body');
    const documentStub = Object.assign(new EventTarget(), { body, createElement: (tag: string) => new ElementStub(tag) });
    vi.stubGlobal('document', documentStub);
    let now = 1000, id = 0;
    const pending = new Map<number, FrameRequestCallback>();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const request = vi.fn((callback: FrameRequestCallback) => { pending.set(++id, callback); return id; });
    const cancel = vi.fn((handle: number) => { pending.delete(handle); });
    vi.stubGlobal('requestAnimationFrame', request); vi.stubGlobal('cancelAnimationFrame', cancel);
    const { HuntArrivalController } = await import('../src/three/huntArrivalController');
    const comfort = await import('../src/three/cameraComfort');
    const site = {
      crateFloor: { x: 8, y: 2.1, z: -3 }, boxThreshold: { x: 8.5, y: 2.1, z: -2.5 },
      tailgateEdge: { x: 9, y: 2.08, z: -2 }, landing: { x: 10, y: 1, z: -1 },
      releaseHeading: Math.PI / 4, fieldHeading: 1.1,
    };
    const release = vi.fn(() => true), done = vi.fn(), setArrivalPose = vi.fn();
    const actor = { id: 'dog', init() {}, setArrivalPose };
    const systems: Record<string, unknown> = {
      hunt3d: { id: 'hunt3d', init() {}, dogCount: () => 1, releaseFromTruck: release },
      landmarks: { id: 'landmarks', init() {}, arrivalSite: () => site, setTruckRelease: vi.fn() },
      terrain: { id: 'terrain', init() {}, heightAt: (x: number, z: number) => .07 * x - .04 * z },
      player: { id: 'player', init() {}, setPose: vi.fn() },
      gun: { id: 'gun', init() {}, setArrivalHidden: vi.fn() },
      dog: actor,
    };
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-7, 2, 11); camera.rotation.set(-.12, .4, 0);
    const engine = {
      ctx: { camera, get: (id: string) => systems[id] },
      pause: vi.fn(), renderOnce: vi.fn(),
    };
    const controller = new HuntArrivalController(engine as never);
    cleanups.push(() => controller.dispose());
    const step = () => { now += 1000 / 60; const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(cb => cb(now)); };
    return { ...env, comfort, controller, release, done, request, cancel, pending, step, body, actor };
  }

  it('skips the release for explicit reduce even when the device prefers full motion', async () => {
    const f = await arrivalFixture({ stored: { [MOTION_KEY]: 'reduce' }, media: false });
    expect(f.controller.start(f.done)).toBe(true);
    expect(f.controller.active).toBe(false);
    expect(f.request).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.done).toHaveBeenCalledOnce();
    expect(f.body.classList.contains('hunt-arriving')).toBe(false);
    expect(f.comfortListeners.size).toBe(0); expect(f.mediaListeners.size).toBe(0);
  });

  it('runs the release for explicit full even when the device prefers reduced motion', async () => {
    const f = await arrivalFixture({ stored: { [MOTION_KEY]: 'full' }, media: true });
    expect(f.controller.start(f.done)).toBe(true);
    expect(f.controller.active).toBe(true);
    expect(f.request).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
    expect(f.pending.size).toBe(1);
    expect(f.comfortListeners.size).toBe(1); expect(f.mediaListeners.size).toBe(1);
    f.controller.finish(true);
    expect(f.controller.active).toBe(false);
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.done).toHaveBeenCalledOnce();
    expect(f.comfortListeners.size).toBe(0); expect(f.mediaListeners.size).toBe(0);
  });

  it('finishes an active release live on explicit reduce or a device query change and removes listeners', async () => {
    const explicit = await arrivalFixture({ stored: { [MOTION_KEY]: 'full' }, media: false });
    expect(explicit.controller.start(explicit.done)).toBe(true);
    explicit.step();
    expect(explicit.controller.active).toBe(true);
    explicit.comfort.saveMotionPreference('reduce');
    explicit.win.dispatchEvent(new Event(COMFORT_EVENT));
    expect(explicit.controller.active).toBe(false);
    expect(explicit.release).toHaveBeenCalledOnce();
    expect(explicit.done).toHaveBeenCalledOnce();
    expect(explicit.pending.size).toBe(0);
    expect(explicit.comfortListeners.size).toBe(0); expect(explicit.mediaListeners.size).toBe(0);

    const device = await arrivalFixture({ media: false });
    expect(device.controller.start(device.done)).toBe(true);
    expect(device.controller.active).toBe(true);
    device.setMedia(true);
    expect(device.controller.active).toBe(false);
    expect(device.release).toHaveBeenCalledOnce();
    expect(device.done).toHaveBeenCalledOnce();
    expect(device.comfortListeners.size).toBe(0); expect(device.mediaListeners.size).toBe(0);
  });
});
