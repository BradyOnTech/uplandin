import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EYE_CLEAR, installFoliageLight, lightThroughLeaves } from '../src/three/foliageLight';

const chunks = () => ({ ...(THREE.ShaderChunk as unknown as Record<string, string>) });
const lambert = () => ({ fragmentShader: THREE.ShaderLib.lambert.fragmentShader, uniforms: {} as Record<string, THREE.IUniform> });

describe('light through leaves', () => {
  it("still finds three's Lambert light, and patches it once", () => {
    const c = chunks();
    expect(installFoliageLight(c)).toBe(true);
    const once = { ...c };
    expect(c.lights_lambert_pars_fragment.indexOf('vec3 uplandThrough')).toBeLessThan(c.lights_lambert_pars_fragment.indexOf('void RE_Direct_Lambert'));
    expect(installFoliageLight(c)).toBe(true);
    expect(c).toEqual(once);
  });
  it('leaves the chunks alone when three no longer reads as expected', () => {
    const c = { ...chunks(), lights_lambert_pars_fragment: 'void RE_Direct_Lambert() {}' }, before = { ...c };
    expect(installFoliageLight(c)).toBe(false);
    expect(c).toEqual(before);
  });
  it('marks only plant shaders, once, before anything reads the mark', () => {
    const shader = lambert();
    lightThroughLeaves(shader, .4);
    lightThroughLeaves(shader, .6);
    expect(shader.fragmentShader.split('#define UPLAND_FOLIAGE').length).toBe(2);
    expect(shader.fragmentShader.startsWith('#define UPLAND_FOLIAGE')).toBe(true);
    expect(shader.uniforms.uLeafThrough.value).toBe(.6);
  });
  it("never thins cover past an arm's length and a half", () => {
    for (const [gone, whole] of Object.values(EYE_CLEAR)) {
      expect(gone).toBeLessThan(whole);
      expect(whole).toBeLessThan(2);
    }
  });
});
