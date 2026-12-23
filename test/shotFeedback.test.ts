import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import { GunSystem } from '../src/three/subsystems/gun';
import {
  AIM_KEY_HINT, AIM_MOUSE_HINT, LOADED_CUE, RAISING_GUN_HINT, RELOAD_CUE,
  loweredFireHint, shotCue, triggerCue,
} from '../src/three/shotFeedback';
import type { ShotTriggerSource } from '../src/three/shotAssistance';

vi.mock('../src/audio', () => ({ playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn() }));

class FakeClassList {
  private readonly names = new Set<string>();
  add(...names: string[]) { for (const name of names) this.names.add(name); }
  remove(...names: string[]) { for (const name of names) this.names.delete(name); }
  contains(name: string) { return this.names.has(name); }
  toggle(name: string, force?: boolean) {
    const next = force ?? !this.names.has(name);
    if (next) this.names.add(name); else this.names.delete(name);
    return next;
  }
  toArray() { return [...this.names].sort(); }
}

class FakeElement {
  textContent = '';
  hidden = true;
  classList = new FakeClassList();
  reflows = 0;
  get offsetWidth() { this.reflows++; return 100; }
}

const emptyHuntState = () => ({
  gunId: 'remington-870', birds: [], wind: 0, areaId: 'quail-fields', fieldObservations: undefined as unknown,
});

function field(options: { locked?: boolean; falconry?: boolean; targets?: { simId: number; x: number; y: number; z: number; status: string }[] } = {}) {
  const canvas = new EventTarget() as EventTarget & { clientHeight: number };
  canvas.clientHeight = 720;
  const callout = new FakeElement();
  const marker = new FakeElement();
  const reticle = new FakeElement();
  const state = emptyHuntState();
  const targets = options.targets ?? [];
  const hunt = {
    falconry: !!options.falconry,
    huntState: () => state,
    dog: () => ({ state: 'quartering' }),
    dogCount: () => 1,
    resolveBird: vi.fn(() => true),
    areaConfig: () => ({ id: 'quail-fields' }),
    getActiveChallenge: () => 'balanced' as const,
  };
  const birds = {
    riseSequence: () => 0, isRiseActive: () => false,
    shotTargets: () => targets,
    downBird: vi.fn(() => { for (const target of targets) target.status = 'falling'; }),
    hitReaction: () => 'fold' as const,
  };
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('document', {
    body: { classList: { contains: () => false, toggle: () => {} } },
    getElementById: (id: string) => id === 'shot-callout' ? callout : id === 'hit-marker' ? marker : id === 'reticle' ? reticle : null,
    querySelector: () => null,
    pointerLockElement: options.locked === false ? null : options.locked ? canvas : canvas,
  });
  const blockers: Record<string, unknown> = { hunt3d: hunt, birds, terrain: { heightAt: () => 0 } };
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .1, 1000);
  camera.position.set(0, 2, 0); camera.updateMatrixWorld();
  const ctx = {
    scene: new THREE.Scene(), camera,
    renderer: { domElement: canvas }, events: new EventTarget(), quality: 'high', timeOfDay: 'noon',
    time: 1, paused: false, fixedAlpha: 1, get: (id: string) => blockers[id],
  } as unknown as Ctx;
  return { ctx, canvas, callout, marker, reticle, hunt, birds, state };
}

const mouse = (button: number, target: EventTarget) => {
  const event = Object.assign(new Event('mousedown'), { button });
  Object.defineProperty(event, 'target', { value: target });
  window.dispatchEvent(event);
};
const mouseUp = (button: number) => window.dispatchEvent(Object.assign(new Event('mouseup'), { button }));
const key = (code: string, value: string) => {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { code, key: value, repeat: false });
  window.dispatchEvent(event);
};
const step = (f: ReturnType<typeof field>, gun: GunSystem, dt: number) => { f.ctx.time += dt; gun.update(f.ctx, dt); };

describe('lowered trigger coaching', () => {
  it('names the live bindings and keeps the pointer-lock guard', () => {
    expect(loweredFireHint('mouse', true)).toBe(AIM_MOUSE_HINT);
    expect(loweredFireHint('mouse', false)).toBeNull();
    expect(loweredFireHint('keyboard', false)).toBe(AIM_KEY_HINT);
    expect(loweredFireHint('keyboard', true)).toBe(AIM_KEY_HINT);
    expect(loweredFireHint('other', false)).toBe(AIM_KEY_HINT);
    expect(loweredFireHint('touch', true)).toBeNull();
    expect(AIM_MOUSE_HINT).toContain('RIGHT MOUSE');
    expect(AIM_MOUSE_HINT).toContain('LEFT CLICK');
  });

  it('only teaches while down or rising, never over reload', () => {
    const down = { aim: false, mountT: 0, isReloading: false, pointerLocked: true };
    expect(triggerCue(down, 'mouse')).toEqual({ text: AIM_MOUSE_HINT, tone: 'hint', holdMs: 1.8 });
    // A released aim can still be visually lowering above .7: it is still down.
    expect(triggerCue({ ...down, mountT: .85 }, 'mouse')?.text).toBe(AIM_MOUSE_HINT);
    expect(triggerCue({ ...down, pointerLocked: false }, 'mouse')).toBeNull();
    expect(triggerCue({ ...down, aim: true, mountT: .3 }, 'mouse')).toEqual({ text: RAISING_GUN_HINT, tone: 'raise', holdMs: .95 });
    expect(triggerCue({ ...down, aim: true, mountT: 1 }, 'mouse')).toBeNull();
    expect(triggerCue({ ...down, isReloading: true }, 'mouse')).toBeNull();
    expect(triggerCue({ ...down, pointerLocked: false }, 'keyboard')?.text).toBe(AIM_KEY_HINT);
  });

  it('shot cue timing responds to distance, wounds, reactions and directional misses', () => {
    const near = shotCue({ call: { text: 'BIRD DOWN', tone: 'hit' }, hit: true, rangeM: 8 });
    const far = shotCue({ call: { text: 'BIRD DOWN', tone: 'hit' }, hit: true, rangeM: 48 });
    expect(far.holdMs).toBeGreaterThan(near.holdMs);
    expect(far.markerMs).toBeGreaterThan(near.markerMs);
    expect(near).toMatchObject({ tone: 'hit', markerTone: 'hit', directional: false, far: false });
    expect(far).toMatchObject({ markerTone: 'hit', far: true });
    const wounded = shotCue({ call: { text: 'WING-TIPPED · HE\'LL RUN', tone: 'wound' }, hit: true, rangeM: 30, reaction: 'spiral' });
    expect(wounded.markerTone).toBe('wound');
    expect(wounded.holdMs).toBeGreaterThan(shotCue({ call: { text: 'MISS', tone: 'miss' }, hit: false, rangeM: 30 }).holdMs);
    const behind = shotCue({ call: { text: 'MISS · BEHIND IT', tone: 'miss' }, hit: false, rangeM: 24, nearMiss: { call: 'behind', margin: 1.4 } });
    const plain = shotCue({ call: { text: 'MISS', tone: 'miss' }, hit: false, rangeM: 24, nearMiss: null });
    expect(behind).toMatchObject({ markerTone: 'none', markerMs: 0, directional: true });
    expect(behind.holdMs).toBeGreaterThan(plain.holdMs);
    expect(plain).toMatchObject({ markerTone: 'none', directional: false });
    const anchor = shotCue({ call: { text: 'ANCHORED', tone: 'hit' }, hit: true, rangeM: 20, anchored: true });
    expect(anchor.holdMs).toBeGreaterThan(shotCue({ call: { text: 'ANCHORED', tone: 'hit' }, hit: true, rangeM: 20 }).holdMs);
  });
});

describe('lowered click feedback in the gun', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('teaches hold-right / left-click on a pointer-locked lowered click without firing or raising', () => {
    const f = field();
    const gun = new GunSystem(); gun.init(f.ctx);
    expect(f.callout.classList.contains('shot-cue')).toBe(true);
    expect(f.marker.classList.contains('shot-hit-marker')).toBe(true);
    const capacity = gun.shellCapacity();
    mouse(0, f.canvas);
    expect(gun.shellsRemaining()).toBe(capacity);
    expect(gun.mountProgress()).toBe(0);
    expect(f.callout.hidden).toBe(false);
    expect(f.callout.textContent).toBe(AIM_MOUSE_HINT);
    expect(f.callout.classList.toArray()).toEqual(expect.arrayContaining(['shot-cue', 'hint']));
    expect(f.callout.classList.contains('miss')).toBe(false);
    expect(f.marker.hidden).toBe(true);
    // Repeated lowered clicks debounce: same cue, no reflow/animation restart, still down.
    const reflows = f.callout.reflows;
    mouse(0, f.canvas); mouse(0, f.canvas);
    expect(f.callout.textContent).toBe(AIM_MOUSE_HINT);
    expect(f.callout.reflows).toBe(reflows);
    expect(gun.shellsRemaining()).toBe(capacity);
    expect(gun.mountProgress()).toBe(0);
    // Paused or unlocked clicks stay silent and harmless.
    f.ctx.paused = true; mouse(0, f.canvas); expect(f.callout.hidden).toBe(false); // unchanged existing hint
    gun.dispose(f.ctx);
    const unlocked = field({ locked: false });
    const gun2 = new GunSystem(); gun2.init(unlocked.ctx);
    mouse(0, unlocked.canvas);
    expect(unlocked.callout.hidden).toBe(true);
    expect(gun2.shellsRemaining()).toBe(gun2.shellCapacity());
    expect(gun2.mountProgress()).toBe(0);
    // A different DOM target that is not the locked canvas is not a trigger either.
    vi.stubGlobal('document', { ...(document as unknown as object), pointerLockElement: null });
    mouse(0, new EventTarget());
    expect(unlocked.callout.hidden).toBe(true);
    gun2.dispose(unlocked.ctx);
  });

  it('keeps Space feedback on the keyboard binding and fires only after right aim is held', () => {
    const f = field();
    const gun = new GunSystem(); gun.init(f.ctx);
    key('Space', ' ');
    expect(gun.shellsRemaining()).toBe(gun.shellCapacity());
    expect(gun.mountProgress()).toBe(0);
    expect(f.callout.textContent).toBe(AIM_KEY_HINT);
    expect(f.callout.classList.contains('hint')).toBe(true);
    // Right mouse raises and clears the obsolete prompt, then a left click shoots one shell.
    mouse(2, f.canvas);
    expect(f.callout.hidden).toBe(true);
    step(f, gun, .25);
    expect(gun.mountProgress()).toBe(1);
    mouse(0, f.canvas);
    expect(gun.shellsRemaining()).toBe(gun.shellCapacity() - 1);
    // Releasing aim while the gun is still coming down must not let the next
    // left click fire a surprise shot; it teaches instead.
    mouseUp(2);
    mouse(0, f.canvas);
    expect(gun.shellsRemaining()).toBe(gun.shellCapacity() - 1);
    expect(f.callout.textContent).toBe(AIM_MOUSE_HINT);
    expect(f.callout.classList.contains('hint')).toBe(true);
    // Pause / input reset also puts the gun down and clears any pending shot.
    mouse(2, f.canvas); step(f, gun, .25);
    f.ctx.paused = true; f.ctx.events.dispatchEvent(new Event('pause'));
    f.ctx.paused = false; gun.update(f.ctx, 0);
    mouse(0, f.canvas);
    expect(gun.shellsRemaining()).toBe(gun.shellCapacity() - 1);
    gun.dispose(f.ctx);
  });

  it('does not paint the lowered hint over reload and restores LOADED cleanly', () => {
    const f = field();
    const gun = new GunSystem(); gun.init(f.ctx);
    key('r', 'r');
    expect(gun.isReloading()).toBe(false); // full gun has nothing to load
    key('Space', ' '); key('KeyF', 'f'); step(f, gun, .25);
    key('Space', ' '); // spend one
    expect(gun.shellsRemaining()).toBe(2);
    key('r', 'r');
    expect(gun.isReloading()).toBe(true);
    expect(f.callout.textContent).toBe(RELOAD_CUE);
    expect(f.callout.classList.contains('reload')).toBe(true);
    const reflows = f.callout.reflows;
    mouse(0, f.canvas);
    expect(f.callout.textContent).toBe(RELOAD_CUE);
    expect(f.callout.classList.contains('reload')).toBe(true);
    expect(gun.isReloading()).toBe(true);
    expect(f.callout.reflows).toBe(reflows);
    for (let i = 0; i < 90; i++) step(f, gun, 1 / 60);
    expect(gun.isReloading()).toBe(false);
    expect(f.callout.textContent).toBe(LOADED_CUE);
    expect(f.callout.classList.contains('loaded')).toBe(true);
    gun.dispose(f.ctx);
  });

  it('shows hit ticks and a tagged call on a real shot, then a clean miss call', () => {
    const target = { simId: 5, x: 0, y: 2, z: -30, status: 'flying' };
    const f = field({ targets: [target] });
    const gun = new GunSystem(); gun.init(f.ctx);
    mouse(2, f.canvas); step(f, gun, .25);
    mouse(0, f.canvas);
    for (let i = 0; i < 12 && f.callout.hidden; i++) {
      gun.fixedUpdate(f.ctx, 33); step(f, gun, .033);
    }
    expect(f.hunt.resolveBird).toHaveBeenCalledTimes(1);
    expect(f.callout.textContent).toBe('BIRD DOWN');
    expect(f.callout.classList.contains('hit')).toBe(true);
    expect(f.callout.classList.contains('pop')).toBe(true);
    expect(f.callout.classList.contains('miss')).toBe(false);
    expect(f.marker.hidden).toBe(false);
    expect(f.marker.classList.contains('hit')).toBe(true);
    expect(f.marker.classList.contains('pop')).toBe(true);
    f.ctx.time += 5; gun.update(f.ctx, .1);
    expect(f.callout.hidden).toBe(true);
    expect(f.marker.hidden).toBe(true);
    gun.dispose(f.ctx);

    const m = field({ targets: [] });
    const missGun = new GunSystem(); missGun.init(m.ctx);
    mouse(2, m.canvas); step(m, missGun, .25);
    mouse(0, m.canvas);
    for (let i = 0; i < 16 && m.callout.hidden; i++) {
      missGun.fixedUpdate(m.ctx, 33); step(m, missGun, .033);
    }
    expect(m.callout.textContent).toBe('MISS');
    expect(m.callout.classList.contains('miss')).toBe(true);
    expect(m.callout.classList.contains('hit')).toBe(false);
    expect(m.marker.hidden).toBe(true);
    missGun.dispose(m.ctx);
  });

  it('does not install gun listeners or feedback in falconry', () => {
    const f = field({ falconry: true });
    const gun = new GunSystem(); gun.init(f.ctx);
    mouse(0, f.canvas);
    expect(f.callout.hidden).toBe(true);
    expect(f.marker.hidden).toBe(true);
    gun.dispose(f.ctx);
  });
});
