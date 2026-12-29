import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';

vi.mock('../src/audio', () => ({ unlockAudio: vi.fn(), playFootstep: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

async function field() {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const canvas = Object.assign(new EventTarget(), { hasPointerCapture: () => false, releasePointerCapture: () => {}, setPointerCapture: () => {} });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1280 }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    pointerLockElement: canvas, body: { classList: { contains: () => false, toggle: () => {} } }, getElementById: () => null,
  }));
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('HTMLElement', class {});
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .1, 1000);
  const hunt = { falconry: null as { phase?: string } | null, coverPatches: () => [] };
  const ctx = {
    paused: false, camera, renderer: { domElement: canvas }, events: new EventTarget(),
    get: (id: string) => (id === 'terrain' ? { heightAt: () => 4 } : id === 'hunt3d' ? hunt : undefined),
  } as unknown as Ctx;
  const { PlayerSystem } = await import('../src/three/subsystems/player');
  const player = new PlayerSystem();
  player.init(ctx); player.setPose(ctx, 0, 40, 0, 0);
  const press = (code: string, extra = {}) => window.dispatchEvent(Object.assign(new Event('keydown'), { code, key: code, ...extra }));
  const release = (code: string) => window.dispatchEvent(Object.assign(new Event('keyup'), { code, key: code }));
  /** Metres walked in the next half second. */
  const walked = () => {
    const from = camera.position.clone();
    for (let i = 0; i < 30; i++) player.update(ctx, 1 / 60);
    return Math.hypot(camera.position.x - from.x, camera.position.z - from.z);
  };
  return { ctx, player, camera, hunt, press, release, walked };
}

describe('keep walking', () => {
  it('walks on with no key held, as fast as holding W, and stops on the next press', async () => {
    const f = await field();
    expect(f.walked()).toBe(0);
    f.press('KeyW'); const held = f.walked(); f.release('KeyW');
    f.press('KeyB'); f.release('KeyB');
    expect(held).toBeGreaterThan(.3);
    expect(f.walked()).toBeCloseTo(held, 5);
    expect(f.player.isRunning()).toBe(false);
    f.press('ShiftLeft'); expect(f.player.isRunning()).toBe(true); f.release('ShiftLeft');
    f.press('KeyB'); f.release('KeyB');
    expect(f.walked()).toBe(0);
  });

  it('follows the view as the player looks round', async () => {
    const f = await field();
    f.press('KeyB'); f.release('KeyB');
    f.walked(); expect(f.camera.position.x).toBeCloseTo(0, 5);
    window.dispatchEvent(Object.assign(new Event('mousemove'), { movementX: 300, movementY: 0, buttons: 0 }));
    f.walked(); expect(f.camera.position.x).toBeGreaterThan(.1);
  });

  it('is not switched back by a held key repeating, nor by a browser shortcut', async () => {
    const f = await field();
    f.press('KeyB'); f.press('KeyB', { repeat: true });
    expect(f.walked()).toBeGreaterThan(0);
    f.press('KeyB'); f.press('KeyB', { ctrlKey: true });
    expect(f.walked()).toBe(0);
  });

  it.each(['KeyW', 'KeyS'])('gives the walk back to %s', async code => {
    const f = await field();
    f.press('KeyB'); f.release('KeyB');
    f.press(code); expect(f.walked()).toBeGreaterThan(0); f.release(code);
    expect(f.walked()).toBe(0);
  });

  it('stops for a pause, a lost window and picking up the hawk', async () => {
    const f = await field(), start = () => { f.press('KeyB'); f.release('KeyB'); expect(f.walked()).toBeGreaterThan(0); };
    start(); f.ctx.events.dispatchEvent(new Event('pause')); expect(f.walked()).toBe(0);
    start(); window.dispatchEvent(new Event('blur')); expect(f.walked()).toBe(0);
    start(); f.hunt.falconry = { phase: 'picking-up' }; f.walked(); f.hunt.falconry = null; expect(f.walked()).toBe(0);
  });
});
