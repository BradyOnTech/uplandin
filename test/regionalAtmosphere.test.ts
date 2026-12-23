import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { fieldTimeOfDay, quailTimeOfDay, type TimeOfDay } from '../src/three/palette';
import { weatherSpec } from '../src/three/fieldConditions';
import { SkySystem } from '../src/three/subsystems/sky';
import type { Ctx } from '../src/three/engine';

const regions = ['quail-fields', 'sharptail-prairie'] as const;

describe('Southern Plains and northern prairie atmosphere', () => {
  it.each(regions)('keeps %s to one small backdrop band beyond its far country', area => {
    const scene = new THREE.Scene();
    const ctx = { scene, camera: new THREE.PerspectiveCamera(), quality: 'lite', timeOfDay: 'noon', events: new EventTarget(), renderer: {toneMappingExposure: 1} } as unknown as Ctx;
    const sky = new SkySystem(new LandscapeModel(getArea(area)));
    try {
      sky.init(ctx);
      const rings = scene.children.filter((node): node is THREE.Mesh => node instanceof THREE.Mesh && node.geometry.hasAttribute('aHaze'));
      expect(rings).toHaveLength(1);
      const triangles = rings.reduce((sum, node) => sum + node.geometry.getIndex()!.count / 3, 0);
      expect(triangles).toBeLessThanOrEqual(1100);
    } finally { sky.dispose(ctx); }
  });

  it('keeps daylight readable and warmer in Quail, with a separate dim lastlight rather than a global tint', () => {
    for (const tod of ['morning', 'noon'] as TimeOfDay[]) {
      const quail = fieldTimeOfDay('quail-fields', tod), sharp = fieldTimeOfDay('sharptail-prairie', tod);
      expect(quailTimeOfDay(tod)).toBe(quail);
      expect(quail.sunColor & 255).toBeLessThan(sharp.sunColor & 255);
      expect(quail.cloudAmount).toBeGreaterThan(sharp.cloudAmount);
      for (const area of regions) {
        const day = fieldTimeOfDay(area, tod), dusk = fieldTimeOfDay(area, 'lastlight');
        expect(day.sunIntensity).toBeGreaterThan(2.5);
        expect(day.ambientIntensity).toBeGreaterThan(.6);
        expect(dusk.sunIntensity).toBeLessThan(day.sunIntensity / 2);
        expect(dusk.skyTop).not.toBe(day.skyTop);
      }
    }
  });

  it('gives Quail Fields directional open-air light: cool zenith and fill against warm sun and horizon, and readable overcast', () => {
    const blueOverRed = (hex: number) => (hex & 255) / Math.max(1, (hex >> 16) & 255);
    for (const tod of ['dawn', 'morning', 'noon', 'evening', 'lastlight'] as TimeOfDay[]) {
      const spec = fieldTimeOfDay('quail-fields', tod);
      // The sky cools upward and warms toward the horizon; cloud cover stays
      // present rather than collapsing to an empty gradient.
      expect(blueOverRed(spec.skyTop)).toBeGreaterThan(blueOverRed(spec.skyHorizon) * 1.4);
      expect(spec.cloudAmount).toBeGreaterThan(.2);
    }
    for (const tod of ['morning', 'noon'] as TimeOfDay[]) {
      const spec = fieldTimeOfDay('quail-fields', tod);
      // Cool sky ambient and fill model the shade sides; the key stays warm
      // and strong enough to carry the field and its long shadows.
      expect(blueOverRed(spec.ambientSky)).toBeGreaterThan(blueOverRed(spec.ambientGround));
      expect(blueOverRed(spec.fillColor)).toBeGreaterThan(blueOverRed(spec.sunColor));
      expect(spec.sunIntensity).toBeGreaterThan(2.5);
      expect(spec.ambientIntensity).toBeGreaterThanOrEqual(.85);
      expect(spec.exposure).toBeGreaterThanOrEqual(1);
      expect(spec.sunElevation).toBeGreaterThanOrEqual(20);
    }
    // Overcast keeps a soft directional key and fill so the field models
    // rather than flattening, while still lowering the sun and lifting shade.
    const spec = fieldTimeOfDay('quail-fields', 'morning');
    for (const condition of ['rain', 'snow'] as const) {
      const day = weatherSpec(spec, condition);
      expect(day.sunIntensity).toBeGreaterThan(spec.sunIntensity * .3);
      expect(day.sunIntensity).toBeLessThan(spec.sunIntensity * .6);
      expect(day.fillIntensity).toBeGreaterThan(spec.fillIntensity * .6);
      expect(day.ambientIntensity).toBeGreaterThan(spec.ambientIntensity);
      expect(day.ambientIntensity).toBeLessThan(spec.ambientIntensity * 1.8);
      expect(day.cloudAmount).toBeGreaterThan(.7);
    }
  });
});
