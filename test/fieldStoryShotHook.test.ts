import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import { GunSystem } from '../src/three/subsystems/gun';

vi.mock('../src/audio', () => ({ playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

describe('gun -> field note observation hook', () => {
  it('records each fired shell on the current hunt, not on trigger attempts that do not fire', () => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null });
    const state = { gunId: 'over-under', birds: [] as unknown[] };
    const hunt = { huntState: () => state, dog: () => ({ state: 'quartering' }), dogCount: () => 1 };
    const ctx = {
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: { domElement: new EventTarget() },
      events: new EventTarget(), quality: 'lite', timeOfDay: 'morning', time: 1, paused: false,
      get: (id: string) => ({ hunt3d: hunt, birds: { shotTargets: () => [] }, terrain: { heightAt: () => 0 } }[id]),
    } as unknown as Ctx;
    const gun = new GunSystem(); gun.init(ctx);
    // Actual init path: a real 3D hunt starts with a known zero shot count
    // and a known empty rise list, not merely an absent shot field.
    expect((state as { fieldObservations?: { shotsFired?: number; rises?: unknown[] } }).fieldObservations)
      .toEqual({ shotsFired: 0, rises: [] });
    const action = (detail: string) => ctx.events.dispatchEvent(Object.assign(new Event('hunt-action'), { detail }));
    const step = (dt: number) => { ctx.time += dt; gun.update(ctx, dt); };
    action('touch-mount'); step(.2);
    action('touch-fire');
    expect(gun.shellsRemaining()).toBe(1);
    expect((state as { fieldObservations?: { shotsFired?: number } }).fieldObservations?.shotsFired).toBe(1);
    // Holding and releasing again during the action cycle must not count a shot.
    step(.2); action('touch-fire');
    expect((state as { fieldObservations?: { shotsFired?: number } }).fieldObservations?.shotsFired).toBe(1);
    step(1.2); action('touch-fire');
    expect((state as { fieldObservations?: { shotsFired?: number } }).fieldObservations?.shotsFired).toBe(1);
    action('touch-mount'); step(3); action('touch-fire');
    expect(gun.shellsRemaining()).toBe(0);
    expect((state as { fieldObservations?: { shotsFired?: number } }).fieldObservations?.shotsFired).toBe(2);
    gun.dispose(ctx);
  });
});
