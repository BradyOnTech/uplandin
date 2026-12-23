import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLARE_MISS_THRESHOLD, glareStrength, sunDirection, sunLowness, weatherGlareScale } from '../src/three/sunGlare';
import { fieldTimeOfDay } from '../src/three/palette';
import { weatherLook } from '../src/three/fieldConditions';
import { SunGlareSystem } from '../src/three/subsystems/sunGlareVeil';
import type { Ctx } from '../src/three/engine';
import type { Condition } from '../src/game/conditions';

afterEach(() => { vi.unstubAllGlobals(); });

const CORE_AREAS = ['quail-fields', 'pheasant-coverts', 'chukar-ridge', 'sharptail-prairie'];

/** A level view along a compass azimuth, in the sky's convention. */
function levelView(azimuthDeg: number) {
  return sunDirection(0, azimuthDeg);
}

describe('sun glare', () => {
  it('only a low sun glares', () => {
    expect(sunLowness(2)).toBe(1);
    expect(sunLowness(9)).toBeGreaterThan(0.5);
    expect(sunLowness(25)).toBe(0);
    expect(sunLowness(-6)).toBe(0);
  });

  it('looking into an evening sun glares; looking away does not', () => {
    for (const area of CORE_AREAS) {
      const { sunElevation, sunAzimuth } = fieldTimeOfDay(area, 'evening');
      const sun = sunDirection(sunElevation, sunAzimuth);
      expect(glareStrength(sunDirection(sunElevation, sunAzimuth), sun, sunElevation)).toBeGreaterThan(GLARE_MISS_THRESHOLD);
      expect(glareStrength(levelView(sunAzimuth + 180), sun, sunElevation)).toBe(0);
      expect(glareStrength(levelView(sunAzimuth + 60), sun, sunElevation)).toBe(0);
    }
  });

  it('glare falls off with the angle from the sun', () => {
    const sun = sunDirection(6, 52);
    const near = glareStrength(levelView(52), sun, 6);
    const off = glareStrength(levelView(72), sun, 6);
    expect(near).toBeGreaterThan(off);
    expect(off).toBeGreaterThan(0);
  });

  it('morning and midday hunts never glare on the core grounds', () => {
    for (const area of CORE_AREAS) for (const time of ['morning', 'noon'] as const) {
      const { sunElevation, sunAzimuth } = fieldTimeOfDay(area, time);
      const sun = sunDirection(sunElevation, sunAzimuth);
      expect(glareStrength(sun, sun, sunElevation)).toBe(0);
    }
  });

  it('scales low-sun glare off under rain and snow decks while keeping clear-day glare', () => {
    expect(weatherGlareScale(0)).toBe(1);
    for (const condition of ['rain', 'snow'] as const) {
      const scale = weatherGlareScale(weatherLook(condition).overcast);
      expect(scale).toBeLessThan(0.01);
      const { sunElevation, sunAzimuth } = fieldTimeOfDay('quail-fields', 'evening');
      const sun = sunDirection(sunElevation, sunAzimuth);
      expect(glareStrength(sun, sun, sunElevation) * scale).toBeLessThan(0.01);
    }
  });

  it('keeps the DOM veil and gun glare strength off in rain/snow and restores them on a clear hour', () => {
    let condition: Condition = 'mild';
    const props: Record<string, string> = {};
    const attrs: Record<string, string> = {};
    const veil = {
      id: '', hidden: true,
      style: {
        setProperty: (key: string, value: string) => { props[key] = value; },
        set opacity(value: string) { props.opacity = value; },
        get opacity() { return props.opacity ?? ''; },
      },
      setAttribute(key: string, value: string) { attrs[key] = value; },
      remove() {},
    };
    vi.stubGlobal('document', { createElement: () => veil });
    const camera = new THREE.PerspectiveCamera(70, 1, .05, 1600);
    const events = new EventTarget();
    const ctx = {
      camera, events, renderer: { domElement: { after() {} } }, timeOfDay: 'evening' as const,
      get: (id: string) => { if (id === 'hunt3d') return { condition: () => condition }; throw new Error(id); },
    } as unknown as Ctx;
    const spec = fieldTimeOfDay('quail-fields', 'evening');
    const sun = sunDirection(spec.sunElevation, spec.sunAzimuth);
    camera.lookAt(sun.x * 100, sun.y * 100, sun.z * 100);
    camera.updateMatrixWorld();
    const glare = new SunGlareSystem('quail-fields');
    try {
      expect(glare.id).toBe('sun-glare');
      glare.init(ctx);
      glare.update(ctx);
      expect(glare.strength()).toBeGreaterThan(GLARE_MISS_THRESHOLD);
      expect(veil.hidden).toBe(false);
      expect(Number(props.opacity)).toBeGreaterThan(GLARE_MISS_THRESHOLD);
      for (const wet of ['rain', 'snow'] as const) {
        condition = wet;
        events.dispatchEvent(new CustomEvent('tod', { detail: 'evening' }));
        glare.update(ctx);
        expect(glare.strength()).toBeLessThan(0.01);
        expect(veil.hidden).toBe(true);
      }
      condition = 'mild';
      events.dispatchEvent(new CustomEvent('tod', { detail: 'evening' }));
      glare.update(ctx);
      expect(glare.strength()).toBeGreaterThan(GLARE_MISS_THRESHOLD);
      expect(veil.hidden).toBe(false);
      events.dispatchEvent(new CustomEvent('tod', { detail: 'morning' }));
      glare.update(ctx);
      expect(glare.strength()).toBe(0);
      expect(veil.hidden).toBe(true);
    } finally { glare.dispose(); }
  });
});
