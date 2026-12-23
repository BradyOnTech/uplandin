import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import type { GunSystem } from '../src/three/subsystems/gun';
import { mobileShotFov } from '../src/three/inputMode';
import { lookCloserFov, stepLookCloser } from '../src/three/lookCloser';

vi.mock('../src/audio', () => ({ playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

interface Options {
  stored?: Record<string, string>;
  media?: boolean;
  aspect?: number;
  training?: boolean;
  touch?: boolean;
}

async function fixture(options: Options = {}) {
  vi.resetModules();
  const data = new Map(Object.entries(options.stored ?? {}));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  });
  const canvas = new EventTarget();
  const classes = new Set<string>(options.touch ? ['touch-controls-active'] : []);
  const win = new EventTarget() as EventTarget & { matchMedia?: (query: string) => MediaQueryList };
  if (options.media !== undefined) {
    win.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? !!options.media : false,
      addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as (query: string) => MediaQueryList;
  }
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', {
    body: { classList: { contains: (name: string) => classes.has(name), toggle: (name: string, on?: boolean) => { if (on) classes.add(name); else classes.delete(name); } } },
    getElementById: () => null, querySelector: () => null,
  });
  vi.stubGlobal('location', { search: '' });
  const state = { gunId: 'remington-870', birds: [], wind: 0, areaId: 'quail-fields', fieldObservations: undefined as unknown };
  const hunt = {
    falconry: false, training: !!options.training,
    huntState: () => state, dog: () => ({ state: 'quartering' }), dogCount: () => 1,
    areaConfig: () => ({ id: 'quail-fields' }), getActiveChallenge: () => 'balanced', resolveBird: vi.fn(() => true),
  };
  const birds = { shotTargets: () => [], riseSequence: () => 0, isRiseActive: () => false, downBird: vi.fn(), hitReaction: () => 'fold' };
  const terrain = { heightAt: () => 0 };
  const player = { lookCloser: 0 };
  const camera = new THREE.PerspectiveCamera(70, options.aspect ?? 16 / 9, .1, 1000);
  const ctx = {
    scene: new THREE.Scene(), camera, renderer: { domElement: canvas }, events: new EventTarget(),
    quality: 'high', timeOfDay: 'morning', time: 0, paused: false, fixedAlpha: 1,
    get: (id: string) => ({ hunt3d: hunt, birds, terrain, player } as Record<string, unknown>)[id],
  } as unknown as Ctx;
  const { GunSystem: Gun } = await import('../src/three/subsystems/gun');
  const comfort = await import('../src/three/cameraComfort');
  const gun: GunSystem = new Gun(); gun.init(ctx);
  const step = (dt = 1 / 60) => { ctx.time += dt; gun.update(ctx, dt); };
  const action = (detail: string) => ctx.events.dispatchEvent(Object.assign(new Event('hunt-action'), { detail }));
  const announce = () => win.dispatchEvent(new Event(comfort.CAMERA_COMFORT_EVENT));
  return { ctx, camera, gun, comfort, data, player, step, action, announce };
}

describe('walking FOV trial through real gun optics', () => {
  it('leaves default Wide and mounted Closer/Look Closer exactly on the shipped values', async () => {
    const f = await fixture();
    try {
      const aspect = f.camera.aspect;
      expect(f.camera.fov).toBe(70);
      expect(f.gun.shellsRemaining()).toBe(3);
      f.action('mount');
      for (const dt of [.05, .05, .05, .08, .1]) {
        f.step(dt);
        const mount = f.gun.mountProgress();
        expect(f.camera.fov).toBeCloseTo(lookCloserFov(mobileShotFov(mount, true, aspect), 0, mount), 7);
      }
      expect(f.camera.fov).toBeCloseTo(58, 5);
      f.player.lookCloser = 1; f.step();
      expect(f.camera.fov).toBeCloseTo(58, 5); // mounted sight wins
      f.action('lower'); for (let i = 0; i < 20; i++) f.step();
      expect(f.camera.fov).toBeCloseTo(lookCloserFov(70, 1, 0), 4);
      expect(f.camera.fov).toBeCloseTo(30, 4);
      f.player.lookCloser = 0; f.step();
      expect(f.camera.fov).toBe(70);
      expect(f.gun.shellsRemaining()).toBe(3);

      const wide = await fixture({ stored: { 'uplandin.3d.sight': 'wide' } });
      try {
        wide.action('mount'); for (let i = 0; i < 30; i++) wide.step();
        expect(wide.gun.mountProgress()).toBe(1);
        expect(wide.camera.fov).toBe(70);
      } finally { wide.gun.dispose(wide.ctx); }
    } finally { f.gun.dispose(f.ctx); }
  });

  it('starts Trial at 63° while walking, stays reversible, and hands mounted Wide/Closer their own view', async () => {
    const f = await fixture({ stored: { 'uplandin.3d.walking-fov': 'trial' } });
    try {
      expect(f.camera.fov).toBe(63);
      f.comfort.saveWalkingFovPreference('wide'); f.announce(); f.step();
      expect(f.camera.fov).toBe(70);
      f.comfort.saveWalkingFovPreference('trial'); f.announce(); f.step();
      expect(f.camera.fov).toBe(63);
      // Manual Look Closer still takes the walking trial to 30°.
      f.player.lookCloser = 1; f.step();
      expect(f.camera.fov).toBe(30);
      f.player.lookCloser = 0; f.step();
      expect(f.camera.fov).toBe(63);
      // Closer mounted view still lands on 58° and ignores Look Closer.
      f.action('mount'); for (let i = 0; i < 30; i++) f.step();
      expect(f.gun.mountProgress()).toBe(1);
      expect(f.camera.fov).toBe(58);
      f.player.lookCloser = 1; f.step();
      expect(f.camera.fov).toBe(58);
      expect(f.gun.shellsRemaining()).toBe(3);
      expect(f.gun.mountProgress()).toBe(1);
    } finally { f.gun.dispose(f.ctx); }

    const wide = await fixture({ aspect: 844 / 390, touch: true, stored: { 'uplandin.3d.sight': 'wide', 'uplandin.3d.walking-fov': 'trial' } });
    try {
      expect(wide.camera.fov).toBe(63);
      wide.action('touch-mount'); for (let i = 0; i < 30; i++) wide.step();
      expect(wide.gun.mountProgress()).toBe(1);
      expect(wide.camera.fov).toBe(70); // mounted Wide unchanged by trial
      wide.action('lower'); for (let i = 0; i < 30; i++) wide.step();
      expect(wide.camera.fov).toBe(63); // back to trial walking view
    } finally { wide.gun.dispose(wide.ctx); }

    const short = await fixture({ aspect: 844 / 390, touch: true, stored: { 'uplandin.3d.walking-fov': 'trial' } });
    try {
      expect(short.camera.fov).toBe(63);
      short.action('touch-mount'); for (let i = 0; i < 30; i++) short.step();
      expect(short.camera.fov).toBeCloseTo(mobileShotFov(1, true, 844 / 390), 5);
      expect(short.camera.fov).toBeGreaterThanOrEqual(46);
      expect(short.camera.fov).toBeLessThan(58);
    } finally { short.gun.dispose(short.ctx); }
  });

  it('applies the optional trial to Training Grounds walking view (no gun) and keeps Look Closer', async () => {
    const f = await fixture({ training: true, stored: { 'uplandin.3d.walking-fov': 'trial' } });
    try {
      expect(f.camera.fov).toBe(63);
      f.player.lookCloser = 1; f.step();
      expect(f.camera.fov).toBe(30);
      f.player.lookCloser = 0; f.step();
      expect(f.camera.fov).toBe(63);
    } finally { f.gun.dispose(f.ctx); }
  });
});

describe('reduced-motion zoom transitions', () => {
  it('eases Trial/Wide transitions and mount/Look Closer rather than snapping a frame', async () => {
    const f = await fixture({ media: true });
    try {
      expect(f.camera.fov).toBe(70);
      f.comfort.saveWalkingFovPreference('trial'); f.announce();
      const seen: number[] = [];
      for (let i = 0; i < 90; i++) { f.step(); seen.push(f.camera.fov); }
      expect(seen[0]).toBeLessThan(70); expect(seen[0]).toBeGreaterThan(63);
      expect(70 - seen[0]).toBeLessThan(5); // no 7° single-frame snap
      for (let i = 1; i < 30; i++) expect(seen[i]).toBeLessThanOrEqual(seen[i - 1] + 1e-9);
      expect(seen.every((v, i) => i === 0 || seen[i - 1] - v < 5)).toBe(true);
      expect(f.camera.fov).toBeCloseTo(63, 1);

      f.comfort.saveWalkingFovPreference('wide'); f.announce(); f.step();
      expect(f.camera.fov).toBeGreaterThan(63); expect(f.camera.fov).toBeLessThan(70);
      for (let i = 0; i < 90; i++) f.step();
      expect(f.camera.fov).toBeCloseTo(70, 1);

      // Mounted target still resolves to 58° with the gun fully mounted.
      f.action('mount'); for (let i = 0; i < 90; i++) f.step();
      expect(f.gun.mountProgress()).toBe(1);
      expect(f.camera.fov).toBeCloseTo(58, 1);
      f.player.lookCloser = 1; f.step();
      expect(f.camera.fov).toBe(58);
      f.player.lookCloser = 0;
      f.action('lower'); for (let i = 0; i < 90; i++) f.step();
      expect(f.camera.fov).toBeCloseTo(70, 1);

      // Actual player Look Closer ramps the target; the added smoothing keeps frame deltas small.
      f.player.lookCloser = 0;
      let previous = f.camera.fov, look = 0, maxStep = 0;
      for (let i = 0; i < 80; i++) {
        look = stepLookCloser(look, true, 1 / 60);
        f.player.lookCloser = look;
        f.step();
        maxStep = Math.max(maxStep, Math.abs(previous - f.camera.fov));
        previous = f.camera.fov;
      }
      expect(maxStep).toBeLessThan(4.5);
      expect(f.camera.fov).toBeGreaterThan(30); expect(f.camera.fov).toBeLessThan(32);
      for (let i = 0; i < 45; i++) { f.player.lookCloser = stepLookCloser(1, true, 1 / 60); f.step(); }
      expect(f.camera.fov).toBeLessThanOrEqual(30.1);
    } finally { f.gun.dispose(f.ctx); }
  });

  it('switches smoothing on/off live with the motion preference and system media query', async () => {
    const normal = await fixture({ media: false });
    try {
      normal.comfort.saveWalkingFovPreference('trial'); normal.announce(); normal.step();
      expect(normal.camera.fov).toBe(63); // default Wide behavior stays immediate
      normal.comfort.saveMotionPreference('reduce'); normal.announce();
      normal.comfort.saveWalkingFovPreference('wide'); normal.announce(); normal.step();
      expect(normal.camera.fov).toBeGreaterThan(63); expect(normal.camera.fov).toBeLessThan(70);
      normal.comfort.saveMotionPreference('full'); normal.announce(); normal.step();
      expect(normal.camera.fov).toBe(70);
    } finally { normal.gun.dispose(normal.ctx); }

    // System media reduction is honored on load when no explicit choice exists.
    const system = await fixture({ media: true, stored: { 'uplandin.3d.walking-fov': 'trial' } });
    try {
      // init() already ran one 1/60 step, so the first eased value is between 70 and 63.
      expect(system.camera.fov).toBeGreaterThan(63); expect(system.camera.fov).toBeLessThan(70);
      for (let i = 0; i < 90; i++) system.step();
      expect(system.camera.fov).toBeCloseTo(63, 1);
    } finally { system.gun.dispose(system.ctx); }
  });
});
