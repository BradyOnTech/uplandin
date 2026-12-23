import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CAMERA_COMFORT_EVENT, CAMERA_COMFORT_KEYS, MOUSE_INVERT_KEY, MOUSE_LOOK_DEFAULT, MOUSE_LOOK_KEY, MOTION_KEY,
  WALKING_FOV_KEY, effectiveReducedMotion, normalizeCameraComfortSetting, normalizeMotionPreference, normalizeMouseInvert,
  normalizeMouseLook, normalizeWalkingFov, serializeMouseLook, type MotionPreference,
} from '../src/game/cameraComfort';
import { FIELD_ZOOM_SMOOTH_RATE, cameraFieldFov, fieldSightFov, smoothFieldFov } from '../src/three/cameraComfort';
import { mobileShotFov } from '../src/three/inputMode';
import { LOOK_CLOSER_FOV, lookCloserFov } from '../src/three/lookCloser';
import { CAREER_KEY, emptyCareer } from '../src/game/career';
import { SAVE_APP, SAVE_SETTING_KEYS, SAVE_VERSION, applySave, exportSave, parseSave } from '../src/game/saveFile';

const memory = (entries: Record<string, string> = {}) => {
  const data = { ...entries };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => { data[key] = value; },
  };
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

describe('camera comfort preferences', () => {
  it('keeps the engine-free preference core free of DOM, media and storage APIs', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/game/cameraComfort.ts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/\b(?:window|document|navigator|matchMedia|localStorage|sessionStorage|THREE)\b/);
    expect(source).toContain('effectiveReducedMotion');
  });

  it('validates and canonicalizes every persisted value; malformed input falls back', () => {
    expect(normalizeWalkingFov('wide')).toBe('wide');
    expect(normalizeWalkingFov('trial')).toBe('trial');
    expect(normalizeWalkingFov('63')).toBeNull();
    expect(normalizeMouseLook('.5')).toBe(.5);
    expect(normalizeMouseLook(2)).toBe(2);
    expect(normalizeMouseLook(1.26)).toBe(1.3);
    expect(normalizeMouseLook(0.49)).toBeNull();
    expect(normalizeMouseLook(2.01)).toBeNull();
    expect(normalizeMouseLook('fast')).toBeNull();
    expect(normalizeMouseLook(NaN)).toBeNull();
    expect(serializeMouseLook(1.6)).toBe('1.6');
    expect(normalizeMouseInvert('on')).toBe('on');
    expect(normalizeMouseInvert('off')).toBe('off');
    expect(normalizeMouseInvert(true)).toBeNull();
    expect(normalizeMotionPreference('system')).toBe('system');
    expect(normalizeMotionPreference('reduce')).toBe('reduce');
    expect(normalizeMotionPreference('full')).toBe('full');
    expect(normalizeMotionPreference('auto')).toBeNull();
    expect(normalizeCameraComfortSetting(WALKING_FOV_KEY, 'trial')).toBe('trial');
    expect(normalizeCameraComfortSetting(MOUSE_LOOK_KEY, '1.44')).toBe('1.4');
    expect(normalizeCameraComfortSetting(MOUSE_INVERT_KEY, 'on')).toBe('on');
    expect(normalizeCameraComfortSetting(MOTION_KEY, 'reduce')).toBe('reduce');
    expect(normalizeCameraComfortSetting('unknown', 'trial')).toBeNull();
    expect(CAMERA_COMFORT_KEYS).toEqual([WALKING_FOV_KEY, MOUSE_LOOK_KEY, MOUSE_INVERT_KEY, MOTION_KEY]);
    expect(effectiveReducedMotion('system', true)).toBe(true);
    expect(effectiveReducedMotion('system', false)).toBe(false);
    expect(effectiveReducedMotion('reduce', false)).toBe(true);
    expect(effectiveReducedMotion('full', true)).toBe(false);
  });

  it('keeps shipped defaults (Wide 70°, mouse 1.0×, invert off, system motion) when storage is missing or corrupt', async () => {
    vi.stubGlobal('localStorage', memory({ [WALKING_FOV_KEY]: '63', [MOUSE_LOOK_KEY]: '9', [MOUSE_INVERT_KEY]: 'yes', [MOTION_KEY]: 'sometimes' }));
    vi.stubGlobal('window', new EventTarget());
    const c = await import('../src/three/cameraComfort');
    expect(c.walkingFovPreference()).toBe('wide');
    expect(c.mouseLookSensitivity()).toBe(MOUSE_LOOK_DEFAULT);
    expect(c.invertMouseLook()).toBe(false);
    expect(c.motionPreference()).toBe('system');
    expect(c.reducedMotionActive()).toBe(false);
  });

  it('persists explicit choices, survives blocked storage for this visit, and reads them after reload', async () => {
    const data = memory();
    vi.stubGlobal('localStorage', data);
    vi.stubGlobal('window', new EventTarget());
    let c = await import('../src/three/cameraComfort');
    c.saveWalkingFovPreference('trial');
    c.saveMouseLookSensitivity(1.7);
    c.saveInvertMouseLook(true);
    c.saveMotionPreference('reduce');
    expect(data.data).toEqual({ [WALKING_FOV_KEY]: 'trial', [MOUSE_LOOK_KEY]: '1.7', [MOUSE_INVERT_KEY]: 'on', [MOTION_KEY]: 'reduce' });
    expect(c.walkingFovPreference()).toBe('trial');
    expect(c.mouseLookSensitivity()).toBe(1.7);
    expect(c.invertMouseLook()).toBe(true);
    expect(c.motionPreference()).toBe('reduce');
    expect(c.reducedMotionActive()).toBe(true);

    vi.resetModules();
    c = await import('../src/three/cameraComfort');
    expect(c.walkingFovPreference()).toBe('trial');
    expect(c.mouseLookSensitivity()).toBe(1.7);
    expect(c.invertMouseLook()).toBe(true);
    expect(c.motionPreference()).toBe('reduce');

    vi.resetModules();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    c = await import('../src/three/cameraComfort');
    expect(c.walkingFovPreference()).toBe('wide');
    expect(c.mouseLookSensitivity()).toBe(1);
    expect(c.invertMouseLook()).toBe(false);
    c.saveWalkingFovPreference('trial');
    c.saveMouseLookSensitivity(1.3);
    c.saveInvertMouseLook(true);
    c.saveMotionPreference('full');
    expect(c.walkingFovPreference()).toBe('trial');
    expect(c.mouseLookSensitivity()).toBe(1.3);
    expect(c.invertMouseLook()).toBe(true);
    expect(c.motionPreference()).toBe('full');
  });

  it('follows the device reduced-motion query until an explicit On/Off override, and broadcasts live changes', async () => {
    let media = true;
    const listeners = new Set<() => void>();
    const mq = {
      get matches() { return media; },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    const win = new EventTarget() as EventTarget & { matchMedia: (query: string) => MediaQueryList };
    win.matchMedia = () => mq as unknown as MediaQueryList;
    vi.stubGlobal('window', win);
    vi.stubGlobal('localStorage', memory());
    const c = await import('../src/three/cameraComfort');
    expect(c.motionPreference()).toBe('system');
    expect(c.reducedMotionActive()).toBe(true);
    media = false;
    for (const listener of [...listeners]) listener();
    expect(c.reducedMotionActive()).toBe(false);
    media = true;
    for (const listener of [...listeners]) listener();
    expect(c.reducedMotionActive()).toBe(true);

    c.saveMotionPreference('full');
    expect(c.motionPreference()).toBe('full');
    expect(c.reducedMotionActive()).toBe(false);
    c.saveMotionPreference('reduce'); media = false;
    for (const listener of [...listeners]) listener();
    expect(c.reducedMotionActive()).toBe(true);

    let calls = 0;
    const stop = c.onCameraComfortChange(() => { calls++; });
    win.dispatchEvent(new Event(CAMERA_COMFORT_EVENT));
    expect(calls).toBe(1);
    for (const listener of [...listeners]) listener();
    expect(calls).toBe(2);
    stop();
    win.dispatchEvent(new Event(CAMERA_COMFORT_EVENT));
    for (const listener of [...listeners]) listener();
    expect(calls).toBe(2);
    expect(listeners.size).toBe(0);
  });
});

describe('walking-field optics', () => {
  const aspects = [16 / 9, 844 / 390, 390 / 844, 3, 4 / 3];

  it('reproduces the shipped Wide formula exactly at every mount, aspect and Look Closer value', () => {
    for (const aspect of aspects) for (const closer of [true, false]) for (const mount of [0, .01, .5, .99, 1]) for (const look of [0, .25, .75, 1]) {
      const legacy = lookCloserFov(mobileShotFov(mount, closer, aspect), look, mount);
      expect(cameraFieldFov(mount, closer, aspect, 'wide', look), `aspect=${aspect} closer=${closer} mount=${mount} look=${look}`).toBeCloseTo(legacy, 10);
    }
  });

  it('starts Trial at 63° while walking, but mounted Wide (70°) and Closer (58°/capped) keep their exact targets', () => {
    for (const aspect of aspects) {
      expect(cameraFieldFov(0, true, aspect, 'wide', 0)).toBe(70);
      expect(cameraFieldFov(0, true, aspect, 'trial', 0)).toBe(63);
      expect(cameraFieldFov(0, false, aspect, 'trial', 0)).toBe(63);
      for (const closer of [true, false]) {
        const mounted = mobileShotFov(1, closer, aspect);
        expect(cameraFieldFov(1, closer, aspect, 'trial', 0)).toBeCloseTo(mounted, 10);
        expect(cameraFieldFov(1, closer, aspect, 'trial', 1)).toBeCloseTo(mounted, 10);
        expect(cameraFieldFov(1, closer, aspect, 'wide', 0)).toBeCloseTo(mounted, 10);
      }
    }
    // Desktop/portrait mounted values stay the established 70/58 pair.
    expect(cameraFieldFov(1, false, 16 / 9, 'trial', 0)).toBe(70);
    expect(cameraFieldFov(1, true, 16 / 9, 'trial', 0)).toBe(58);
    expect(cameraFieldFov(1, true, 844 / 390, 'trial', 0)).toBeLessThan(58);
    expect(cameraFieldFov(1, true, 844 / 390, 'trial', 0)).toBe(mobileShotFov(1, true, 844 / 390));
  });

  it('preserves manual 30° Look Closer, clamps edges and stays monotonic across the mount', () => {
    expect(LOOK_CLOSER_FOV).toBe(30);
    for (const mode of ['wide', 'trial'] as const) for (const closer of [true, false]) {
      expect(cameraFieldFov(0, closer, 16 / 9, mode, 1)).toBe(30);
      const a = cameraFieldFov(-2, closer, 16 / 9, mode, 0), b = cameraFieldFov(3, closer, 16 / 9, mode, 0);
      expect(a).toBe(cameraFieldFov(0, closer, 16 / 9, mode, 0));
      expect(b).toBe(cameraFieldFov(1, closer, 16 / 9, mode, 0));
      let previous = cameraFieldFov(0, closer, 16 / 9, mode, 0);
      for (const mount of [.05, .2, .4, .6, .8, .95, 1]) {
        const now = cameraFieldFov(mount, closer, 16 / 9, mode, 0);
        expect(Number.isFinite(now)).toBe(true);
        expect(now).toBeGreaterThanOrEqual(30); expect(now).toBeLessThanOrEqual(70 + 1e-9);
        if (closer) expect(now).toBeLessThanOrEqual(previous + 1e-9);
        previous = now;
      }
    }
    expect(fieldSightFov(0, true, Number.NaN, 'trial')).toBe(63);
    expect(fieldSightFov(.5, true, 16 / 9, 'not-a-mode' as never)).toBeCloseTo(fieldSightFov(.5, true, 16 / 9, 'wide'), 10);
  });

  it('smooths reduced-motion field zoom without changing targets or being inert to frame time', () => {
    expect(smoothFieldFov(70, 63, 0)).toBe(70);
    const first = smoothFieldFov(70, 63, 1 / 60);
    expect(first).toBeGreaterThan(63); expect(first).toBeLessThan(70);
    expect(70 - first).toBeCloseTo(7 * (1 - Math.exp(-FIELD_ZOOM_SMOOTH_RATE / 60)), 3);
    let smooth = 70;
    for (let i = 0; i < 60; i++) smooth = smoothFieldFov(smooth, 63, 1 / 120);
    for (let i = 0; i < 30; i++) smooth = smoothFieldFov(smooth, 63, 1 / 60);
    expect(smooth).toBe(63);
    expect(smoothFieldFov(70, 63, Number.NaN)).toBe(70);
    expect(smoothFieldFov(70, 63, -1)).toBe(70);
  });
});

describe('save transfer for camera comfort', () => {
  it('resolves an imported motion preference through the shared helper on a fresh startup', async () => {
    const device = memory({ [CAREER_KEY]: JSON.stringify(emptyCareer()), [MOTION_KEY]: 'reduce' });
    const save = exportSave(device);
    const imported = memory();
    expect(applySave(save, imported)).toBe(true);
    expect(imported.data[MOTION_KEY]).toBe('reduce');
    vi.stubGlobal('localStorage', imported);
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    }));
    // Fresh page module state mirrors startup after import/reload.
    const comfort = await import('../src/three/cameraComfort');
    expect(comfort.motionPreference()).toBe('reduce');
    expect(comfort.systemPrefersReducedMotion()).toBe(false);
    expect(comfort.reducedMotionActive()).toBe(true);
  });

  it('carries only valid camera comfort settings, canonicalizes values and leaves older saves valid', () => {
    const career = emptyCareer();
    const device = memory({
      [CAREER_KEY]: JSON.stringify(career),
      [WALKING_FOV_KEY]: 'trial', [MOUSE_LOOK_KEY]: '1.44', [MOUSE_INVERT_KEY]: 'on', [MOTION_KEY]: 'reduce',
      'uplandin.3d.sound': 'off',
    });
    const save = exportSave(device);
    expect(save.settings).toEqual({
      [WALKING_FOV_KEY]: 'trial', [MOUSE_LOOK_KEY]: '1.4', [MOUSE_INVERT_KEY]: 'on', [MOTION_KEY]: 'reduce', 'uplandin.3d.sound': 'off',
    });
    for (const key of [WALKING_FOV_KEY, MOUSE_LOOK_KEY, MOUSE_INVERT_KEY, MOTION_KEY]) expect(SAVE_SETTING_KEYS).toContain(key);
    const read = parseSave(JSON.stringify({ ...save, settings: { ...save.settings, [WALKING_FOV_KEY]: '63', [MOUSE_LOOK_KEY]: '9', [MOUSE_INVERT_KEY]: 'maybe', [MOTION_KEY]: 'sometimes' } }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.save.settings[WALKING_FOV_KEY]).toBeUndefined();
    expect(read.save.settings[MOUSE_LOOK_KEY]).toBeUndefined();
    expect(read.save.settings[MOUSE_INVERT_KEY]).toBeUndefined();
    expect(read.save.settings[MOTION_KEY]).toBeUndefined();
    expect(read.save.settings['uplandin.3d.sound']).toBe('off');

    const fresh = memory();
    expect(applySave(save, fresh)).toBe(true);
    expect(fresh.data[WALKING_FOV_KEY]).toBe('trial');
    expect(fresh.data[MOUSE_LOOK_KEY]).toBe('1.4');
    expect(fresh.data[MOUSE_INVERT_KEY]).toBe('on');
    expect(fresh.data[MOTION_KEY]).toBe('reduce');

    const older = parseSave(JSON.stringify({ app: SAVE_APP, version: SAVE_VERSION, exportedAt: save.exportedAt, career, settings: { 'uplandin.3d.sound': 'off' } }));
    expect(older.ok).toBe(true);
    if (older.ok) {
      const target = memory({ [WALKING_FOV_KEY]: 'trial', [MOUSE_LOOK_KEY]: '1.7' });
      expect(applySave(older.save, target)).toBe(true);
      expect(target.data[WALKING_FOV_KEY]).toBe('trial');
      expect(target.data[MOUSE_LOOK_KEY]).toBe('1.7');
    }
  });
});
