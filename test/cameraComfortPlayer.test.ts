import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import type { PlayerSystem } from '../src/three/subsystems/player';

vi.mock('../src/audio', () => ({ unlockAudio: vi.fn(), playFootstep: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

interface FixtureOptions {
  stored?: Record<string, string>;
  media?: boolean;
  fov?: number;
}

async function fixture(options: FixtureOptions = {}) {
  vi.resetModules();
  const data = new Map(Object.entries(options.stored ?? {}));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  });
  const canvas = Object.assign(new EventTarget(), {
    hasPointerCapture: () => false, releasePointerCapture: () => {}, setPointerCapture: () => {},
  });
  const win = Object.assign(new EventTarget(), { innerWidth: 844 }) as EventTarget & {
    innerWidth: number;
    matchMedia?: (query: string) => MediaQueryList;
  };
  if (options.media !== undefined) {
    win.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? !!options.media : false,
      addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as (query: string) => MediaQueryList;
  }
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    pointerLockElement: canvas,
    body: { classList: { contains: () => false, toggle: () => {} } },
    getElementById: () => null,
  }));
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('HTMLElement', class {});
  const camera = new THREE.PerspectiveCamera(options.fov ?? 70, 16 / 9, .1, 1000);
  const hunt = { falconry: null as { phase?: string } | null, coverPatches: () => [] as { cx: number; cz: number; hx: number; hz: number }[] };
  const terrain = { heightAt: () => 4 };
  const ctx = {
    paused: false, camera, renderer: { domElement: canvas }, events: new EventTarget(),
    get: (id: string) => (id === 'terrain' ? terrain : id === 'hunt3d' ? hunt : undefined),
  } as unknown as Ctx;
  const { PlayerSystem: Player } = await import('../src/three/subsystems/player');
  const comfort = await import('../src/three/cameraComfort');
  const player: PlayerSystem = new Player();
  player.init(ctx);
  player.setPose(ctx, 0, 40, 0, 0);
  const key = (code: string, down: boolean) => window.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code, key: code }));
  const mouse = (dx: number, dy: number) => window.dispatchEvent(Object.assign(new Event('mousemove'), { movementX: dx, movementY: dy, buttons: 0 }));
  const touch = (type: string, id: number, x: number, y: number) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
    { pointerType: 'touch', pointerId: id, isPrimary: id === 1, clientX: x, clientY: y, button: 0 }));
  const frame = (dt = 1 / 60) => player.update(ctx, dt);
  return { ctx, camera, canvas, win, player, comfort, data, key, mouse, touch, frame, hunt };
}

describe('independent mouse look and invert', () => {
  it('scales mouse yaw/pitch independently of touch look and swing, inverts only mouse Y when chosen', async () => {
    const f = await fixture({ stored: {
      'uplandin.3d.touch.look': '0.5', 'uplandin.3d.touch.swing': '1.2',
      'uplandin.3d.mouse.look': '1.5', 'uplandin.3d.mouse.invert': 'on',
    } });
    try {
      f.mouse(20, -10);
      expect(f.camera.rotation.y).toBeCloseTo(-20 * .0022 * 1.5, 6);
      expect(f.camera.rotation.x).toBeCloseTo(-(-10) * .0022 * 1.5 * -1, 6);
      // Touch drag keeps its own sensitivity and natural (non-inverted) vertical direction.
      f.player.setPose(f.ctx, 0, 40, 0, 0);
      f.touch('pointerdown', 2, 500, 300); f.touch('pointermove', 2, 520, 290);
      f.player.update(f.ctx, 0);
      expect(f.camera.rotation.y).toBeCloseTo(-20 * .004 * .5, 6);
      expect(f.camera.rotation.x).toBeCloseTo(10 * .004 * .5, 6);
      f.touch('pointerup', 2, 520, 290);

      // The sneak shot-trigger/aim swing path still uses its own swing setting, not mouse look.
      f.player.setPose(f.ctx, 0, 40, 0, 0);
      f.ctx.events.dispatchEvent(new CustomEvent('hunt-touch-look', { detail: { dx: 10, dy: -10 } }));
      expect(f.camera.rotation.y).toBeCloseTo(-10 * .004 * 1.2, 6);
      expect(f.camera.rotation.x).toBeCloseTo(10 * .004 * 1.2, 6);
    } finally { f.player.dispose(); }
  });

  it('applies new mouse sensitivity/invert immediately on the shared event, without relock', async () => {
    const f = await fixture();
    try {
      f.mouse(10, -10);
      expect(f.camera.rotation.y).toBeCloseTo(-10 * .0022, 6);
      expect(f.camera.rotation.x).toBeCloseTo(10 * .0022, 6);
      f.comfort.saveMouseLookSensitivity(2);
      f.comfort.saveInvertMouseLook(true);
      f.win.dispatchEvent(new Event(f.comfort.CAMERA_COMFORT_EVENT));
      f.player.setPose(f.ctx, 0, 40, 0, 0);
      f.mouse(10, -10);
      expect(f.camera.rotation.y).toBeCloseTo(-10 * .0022 * 2, 6);
      expect(f.camera.rotation.x).toBeCloseTo(-10 * .0022 * 2, 6);
      // Independent from touch preferences: changing mouse look never rewrites touch keys.
      expect(f.data.size).toBe(2);
    } finally { f.player.dispose(); }
  });

  it('keeps the existing optical scale response at a trial walking FOV', async () => {
    const projectedTurn = async (fov: number) => {
      const f = await fixture({ fov });
      try {
        f.camera.updateMatrixWorld(true);
        const target = new THREE.Vector3(0, 0, -30).applyMatrix4(f.camera.matrixWorld);
        f.mouse(30, 0);
        f.camera.updateMatrixWorld(true);
        return { yaw: f.camera.rotation.y, x: Math.abs(target.project(f.camera).x) };
      } finally { f.player.dispose(); }
    };
    const at70 = await projectedTurn(70), at63 = await projectedTurn(63);
    expect(at70.yaw).not.toBeCloseTo(at63.yaw, 4);
    expect(at63.x).toBeCloseTo(at70.x, 3);
  });
});

describe('reduced motion in the player camera', () => {
  it('suppresses walking bob while normal motion keeps it', async () => {
    const normal = await fixture({ media: false });
    const heights: number[] = [];
    try {
      normal.key('KeyW', true);
      for (let i = 0; i < 45; i++) { normal.frame(); heights.push(normal.camera.position.y); }
      expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(.01);
    } finally { normal.player.dispose(); }
    const reduced = await fixture({ media: true });
    try {
      reduced.key('KeyW', true);
      for (let i = 0; i < 45; i++) { reduced.frame(); expect(reduced.camera.position.y).toBeCloseTo(4 + 1.62, 10); }
    } finally { reduced.player.dispose(); }
  });

  it('suppresses the close-flush flinch under system or explicit reduced motion but keeps it normally', async () => {
    const normal = await fixture({ media: false });
    try {
      normal.ctx.events.dispatchEvent(new CustomEvent('close-flush', { detail: { intensity: 1 } }));
      normal.frame(.04);
      expect(Math.abs(normal.camera.rotation.x) + Math.abs(normal.camera.rotation.z)).toBeGreaterThan(.01);
    } finally { normal.player.dispose(); }
    for (const opts of [{ media: true }, { media: false, stored: { 'uplandin.3d.motion': 'reduce' } }]) {
      const reduced = await fixture(opts);
      try {
        reduced.ctx.events.dispatchEvent(new CustomEvent('close-flush', { detail: { intensity: 1 } }));
        for (const dt of [.016, .016, .04, .04]) { reduced.frame(dt); expect(reduced.camera.rotation.x).toBe(0); expect(reduced.camera.rotation.z).toBe(0); }
      } finally { reduced.player.dispose(); }
    }
    const full = await fixture({ media: true, stored: { 'uplandin.3d.motion': 'full' } });
    try {
      full.ctx.events.dispatchEvent(new CustomEvent('close-flush', { detail: { intensity: 1 } }));
      full.frame(.04);
      expect(Math.abs(full.camera.rotation.x) + Math.abs(full.camera.rotation.z)).toBeGreaterThan(.01);
    } finally { full.player.dispose(); }
  });

  it('drops an active flinch and stops bob immediately when the comfort preference switches to reduce', async () => {
    const f = await fixture({ media: false });
    try {
      f.key('KeyW', true);
      for (let i = 0; i < 20; i++) f.frame();
      f.ctx.events.dispatchEvent(new CustomEvent('close-flush', { detail: { intensity: 1 } }));
      f.frame(.04);
      expect(Math.abs(f.camera.rotation.x) + Math.abs(f.camera.rotation.z)).toBeGreaterThan(.01);
      f.comfort.saveMotionPreference('reduce');
      f.win.dispatchEvent(new Event(f.comfort.CAMERA_COMFORT_EVENT));
      f.frame(.016);
      expect(f.camera.rotation.x).toBe(0); expect(f.camera.rotation.z).toBe(0);
      expect(f.camera.position.y).toBeCloseTo(4 + 1.62, 10);
    } finally { f.player.dispose(); }
  });
});

describe('obsolete forced view assist', () => {
  it('ignores stale look-assist events: pitch and eye height stay entirely player-controlled', async () => {
    const f = await fixture();
    try {
      f.ctx.events.dispatchEvent(new CustomEvent('look-assist', { detail: { pitch: .8, stoop: .4 } }));
      for (let i = 0; i < 90; i++) f.frame();
      expect(f.camera.rotation.x).toBe(0);
      expect(f.camera.position.y).toBeCloseTo(4 + 1.62, 10);
    } finally { f.player.dispose(); }
  });
});
