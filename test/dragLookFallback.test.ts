import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mouseLookFallbackActive } from '../src/three/mouseLook';
import type { Ctx } from '../src/three/engine';
import type { PlayerSystem } from '../src/three/subsystems/player';
import type { GunSystem } from '../src/three/subsystems/gun';

vi.mock('../src/audio', () => ({
  unlockAudio: vi.fn(), playFootstep: vi.fn(), playShot: vi.fn(), prepareGunSounds: vi.fn(), playActionClick: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

class FakeClassList {
  private readonly names = new Set<string>();
  contains(name: string) { return this.names.has(name); }
  add(...names: string[]) { for (const name of names) this.names.add(name); }
  remove(...names: string[]) { for (const name of names) this.names.delete(name); }
  toggle(name: string, force?: boolean) {
    const next = force ?? !this.names.has(name);
    if (next) this.names.add(name); else this.names.delete(name);
    return next;
  }
}

interface FakeDocument extends EventTarget {
  hidden: boolean;
  pointerLockElement: unknown;
  body: FakeElement;
  documentElement: FakeElement;
  createElement(tag: string): FakeElement;
  getElementById(id: string): FakeElement | null;
  querySelector(): null;
}

class FakeElement extends EventTarget {
  id = ''; textContent = ''; hidden = false; className = ''; value = '';
  classList = new FakeClassList();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  attributes = new Map<string, string>();
  readonly offsetWidth = 100;
  constructor(readonly tag = 'DIV') { super(); }
  append(...children: FakeElement[]) {
    for (const child of children) { child.parent = this; this.children.push(child); }
  }
  setAttribute(name: string, value: string) {
    if (name === 'id') this.id = String(value);
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string) { this.attributes.delete(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  querySelector(selector: string): FakeElement | null {
    const id = selector.startsWith('#') ? selector.slice(1) : null;
    if (!id) return null;
    const stack = [...this.children];
    while (stack.length) {
      const next = stack.shift()!;
      if (next.id === id) return next;
      stack.push(...next.children);
    }
    return null;
  }
}

async function fallbackFixture() {
  vi.resetModules();
  const windowStub = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720 });
  const documentStub = Object.assign(new EventTarget(), {
    hidden: false,
    pointerLockElement: null as unknown,
    body: new FakeElement('BODY'),
  }) as FakeDocument;
  const controls = new FakeElement('DIV'); controls.id = 'controls'; controls.hidden = true; // boot3d hints=false
  const canvas = Object.assign(new FakeElement('CANVAS'), {
    id: 'game3d',
    hasPointerCapture: () => false,
    releasePointerCapture: () => {},
    setPointerCapture: () => {},
    requestPointerLock: vi.fn(() => Promise.reject(new Error('Pointer lock unavailable'))),
  });
  const elements = new Map<string, FakeElement>([['controls', controls]]);
  for (const id of ['shot-callout', 'hit-marker', 'reticle']) {
    const element = new FakeElement('DIV'); element.id = id; element.hidden = true; elements.set(id, element);
  }
  const find = (root: FakeElement, id: string): FakeElement | null => {
    if (root.id === id) return root;
    for (const child of root.children) { const found = find(child, id); if (found) return found; }
    return null;
  };
  Object.assign(documentStub, {
    createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
    getElementById: (id: string) => elements.get(id) ?? find(controls, id),
    querySelector: () => null,
    documentElement: new FakeElement('HTML'),
  });
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('HTMLElement', class {});

  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .1, 1000);
  const state = {
    gunId: 'remington-870', birds: [], wind: 0, areaId: 'quail-fields',
    fieldObservations: undefined as { shotsFired?: number } | undefined,
  };
  const hunt = {
    falconry: false, training: undefined,
    huntState: () => state,
    dog: () => ({ state: 'quartering' }), dogCount: () => 1,
    areaConfig: () => ({ id: 'quail-fields' }),
    getActiveChallenge: () => 'balanced',
    resolveBird: vi.fn(() => true),
  };
  const birds = {
    shotTargets: () => [], riseSequence: () => 0, isRiseActive: () => false,
    downBird: vi.fn(), hitReaction: () => 'fold' as const,
  };
  const terrain = { heightAt: () => 4 };
  const { PlayerSystem: Player } = await import('../src/three/subsystems/player');
  const { GunSystem: Gun } = await import('../src/three/subsystems/gun');
  const player: PlayerSystem = new Player();
  const ctx = {
    scene: new THREE.Scene(), camera, renderer: { domElement: canvas }, events: new EventTarget(),
    quality: 'high', timeOfDay: 'morning', time: 0, paused: false, fixedAlpha: 1,
    get: (id: string) => ({ hunt3d: hunt, birds, terrain, player } as Record<string, unknown>)[id],
  } as unknown as Ctx;
  player.init(ctx);
  player.setPose(ctx, 0, 40, 0, 0);
  const gun: GunSystem = new Gun();
  gun.init(ctx);

  const mouseDown = (button: number, clientX = 200, clientY = 150) => {
    canvas.dispatchEvent(Object.assign(new Event('mousedown'), { button, clientX, clientY }));
    const event = Object.assign(new Event('mousedown'), { button, clientX, clientY });
    Object.defineProperty(event, 'target', { value: canvas });
    windowStub.dispatchEvent(event);
  };
  const mouseMove = (clientX: number, clientY: number, buttons: number) =>
    windowStub.dispatchEvent(Object.assign(new Event('mousemove'), { clientX, clientY, buttons }));
  const mouseUp = (button: number, buttons = 0) =>
    windowStub.dispatchEvent(Object.assign(new Event('mouseup'), { button, buttons }));
  const key = (code: string, key: string) =>
    windowStub.dispatchEvent(Object.assign(new Event('keydown'), { code, key, repeat: false }));
  const step = (dt = 1 / 60, frames = 1) => {
    for (let i = 0; i < frames; i++) {
      ctx.time += dt; player.update(ctx, dt); gun.update(ctx, dt);
    }
  };
  return {
    windowStub, documentStub, controls, canvas, camera, state, player, gun, ctx,
    mouseDown, mouseMove, mouseUp, key, step,
  };
}

describe('drag-look fallback notice and play', () => {
  it('shows the operational notice even with hints off, follows boot3d hint visibility, and clears on pointer capture', async () => {
    const f = await fallbackFixture();
    try {
      expect(f.controls.hidden).toBe(true); // Standard/Seasoned/Purist default from boot3d
      // A real failed capture request (rejected pointer lock) establishes the fallback.
      f.canvas.dispatchEvent(Object.assign(new Event('click'), { pointerType: 'mouse' }));
      await Promise.resolve(); await Promise.resolve();
      expect(f.canvas.requestPointerLock).toHaveBeenCalledOnce();
      const hint = f.documentStub.getElementById('mouse-look-fallback')!;
      expect(hint).not.toBeNull();
      expect(hint.hidden).toBe(false);
      expect(hint.textContent).toBe('Drag to look · F toggles aim · Space shoots');
      expect(f.controls.hidden).toBe(false);
      expect(mouseLookFallbackActive(f.controls as unknown as ParentNode)).toBe(true);

      // The boot3d visibility rule keeps the notice while optional hints are off.
      const applyHints = (hints: boolean, capture = false) => {
        f.controls.hidden = capture || (!hints && !mouseLookFallbackActive(f.controls as unknown as ParentNode));
      };
      f.controls.hidden = true; applyHints(false); expect(f.controls.hidden).toBe(false);
      applyHints(true); expect(f.controls.hidden).toBe(false);
      applyHints(false, true); expect(f.controls.hidden).toBe(true);

      // Once pointer lock succeeds, the operational notice disappears again;
      // no permanent legacy legend is reintroduced by the unhidden container.
      f.documentStub.pointerLockElement = f.canvas;
      f.documentStub.dispatchEvent(new Event('pointerlockchange'));
      expect(hint.hidden).toBe(true);
      expect(f.controls.hidden).toBe(true);
      expect(mouseLookFallbackActive(f.controls as unknown as ParentNode)).toBe(false);
    } finally { f.gun.dispose(f.ctx); f.player.dispose(); }
  });

  it('still shoots normally by mouse and keyboard after pointer lock is denied', async () => {
    const f = await fallbackFixture();
    try {
      f.canvas.dispatchEvent(Object.assign(new Event('click'), { pointerType: 'mouse' }));
      await Promise.resolve(); await Promise.resolve();
      expect(mouseLookFallbackActive(f.controls as unknown as ParentNode)).toBe(true);
      expect(f.controls.hidden).toBe(false);

      // Right-drag looks around while holding right aim; the gun mounts normally.
      const yaw = f.camera.rotation.y, pitch = f.camera.rotation.x;
      f.mouseDown(2, 200, 150);
      f.mouseMove(240, 130, 2);
      expect(f.camera.rotation.y).toBeLessThan(yaw - .05);
      expect(f.camera.rotation.x).toBeGreaterThan(pitch + .02);
      f.step(1 / 60, 25);
      expect(f.gun.mountProgress()).toBeGreaterThan(.99);

      // Left click fires while aim is held, without pointer lock.
      f.mouseDown(0, 240, 130);
      expect(f.gun.shellsRemaining()).toBe(2);
      expect(f.state.fieldObservations?.shotsFired).toBe(1);
      f.mouseUp(0, 2); // the right button stays held for tracking
      f.mouseUp(2, 0);
      f.step(.02, 35);
      expect(f.gun.mountProgress()).toBeLessThan(.02);

      // Keyboard aim (F) + Space fires normally in the same fallback session.
      f.key('KeyF', 'f');
      f.step(.02, 25);
      expect(f.gun.mountProgress()).toBeGreaterThan(.99);
      f.key('Space', ' ');
      expect(f.gun.shellsRemaining()).toBe(1);
      expect(f.state.fieldObservations?.shotsFired).toBe(2);
    } finally { f.gun.dispose(f.ctx); f.player.dispose(); }
  });
});
