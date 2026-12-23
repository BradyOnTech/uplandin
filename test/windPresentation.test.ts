import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx } from '../src/three/engine';
import { FIELD, weatherSpec } from '../src/three/fieldConditions';
import { GROUND } from '../src/three/groundLight';
import { fieldTimeOfDay } from '../src/three/palette';
import { SkySystem } from '../src/three/subsystems/sky';

afterEach(() => { vi.unstubAllGlobals(); });

describe('wind front presentation', () => {
  it('eases cloud cover and sheen travel with live wind strength while drift stays continuous', () => {
    vi.stubGlobal('location', { search: '' });
    const scene = new THREE.Scene();
    let wind = 0;
    let windStrength: 'calm' | 'breezy' | 'strong' = 'breezy';
    const hunt = {
      condition: () => 'mild' as const,
      month: () => 'October' as const,
      huntState: () => ({ condition: 'mild' as const, wind, windStrength }),
    };
    const ctx = { scene, camera: new THREE.PerspectiveCamera(), quality: 'lite', timeOfDay: 'morning', time: 0, events: new EventTarget(),
      renderer: { toneMappingExposure: 1 }, get: (id: string) => { if (id === 'hunt3d') return hunt; throw new Error(id); } } as unknown as Ctx;
    const sky = new SkySystem(new LandscapeModel(getArea('quail-fields')));
    try {
      sky.init(ctx);
      sky.update(ctx, 0);
      const dome = scene.children.find((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.geometry instanceof THREE.SphereGeometry)!;
      const material = dome.material as THREE.ShaderMaterial;
      const spec = fieldTimeOfDay('quail-fields', 'morning');
      const breezyAmount = weatherSpec(spec, 'mild', .65).cloudAmount;
      const strongAmount = weatherSpec(spec, 'mild', 1).cloudAmount;
      expect(material.uniforms.uCloudAmt.value).toBeCloseTo(breezyAmount, 5);
      const phase0 = FIELD[14], drift0 = [GROUND[8], GROUND[9]];

      // One frame after the front raises strength: cloud cover and sheen
      // travel ease rather than snapping to their strong-wind values.
      windStrength = 'strong';
      sky.update(ctx, 1 / 60);
      const amount1 = material.uniforms.uCloudAmt.value as number;
      expect(amount1).toBeGreaterThan(breezyAmount);
      expect(amount1).toBeLessThan(strongAmount);
      expect(amount1 - breezyAmount).toBeLessThan((strongAmount - breezyAmount) * .1);
      expect(FIELD[14] - phase0).toBeGreaterThan(0);
      expect(FIELD[14] - phase0).toBeLessThan(.25);
      expect(Math.abs(GROUND[8] - drift0[0])).toBeLessThan(.25);

      // The drift moves with the live wind's own step, not absolute elapsed time.
      const drift1 = [GROUND[8], GROUND[9]];
      wind = Math.PI / 2;
      sky.update(ctx, 1 / 60);
      expect(GROUND[8] - drift1[0]).toBeCloseTo(0, 5);
      expect(GROUND[9] - drift1[1]).toBeLessThan(0);
      expect(Math.abs(GROUND[9] - drift1[1])).toBeLessThan(.25);

      // After the short ease the sky reaches the strong-wind target and stays
      // there on a fixed wind.
      for (let i = 0; i < 240; i++) sky.update(ctx, 1 / 60);
      expect(material.uniforms.uCloudAmt.value).toBeCloseTo(strongAmount, 5);
      const settled = material.uniforms.uCloudAmt.value;
      sky.update(ctx, 1 / 60);
      expect(material.uniforms.uCloudAmt.value).toBe(settled);

      // Paused frames do not advance sheen travel or cloud-shadow drift.
      const phasePaused = FIELD[14], driftPaused = [GROUND[8], GROUND[9]];
      sky.update(ctx, 0);
      expect(FIELD[14]).toBe(phasePaused);
      expect([GROUND[8], GROUND[9]]).toEqual(driftPaused);
    } finally { sky.dispose(ctx); }
  });
});
