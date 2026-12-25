import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { installAtmosphere, UPLAND_WOODY } from '../src/three/atmosphere';
import { FIELD_EXEMPT, FIELD_GLSL, installFieldConditions, OWN_LEAF_YEAR } from '../src/three/fieldConditions';
import { installGroundLight } from '../src/three/groundLight';
import { kitVegetationMaterial, type KitMaterialOptions } from '../src/three/groundKit/kitLayer';
import type { VegetationWind } from '../src/three/subsystems/vegetationWind';

const root = resolve(__dirname, '..');

function compileMaterial(overrides: Partial<KitMaterialOptions> = {}) {
  const wind = { direction: new THREE.Vector2(1, 0), strength: { value: 0 } } as unknown as VegetationWind;
  const material = kitVegetationMaterial({
    band: { in: [0, 0], out: [26, 30] }, wind, clock: { value: 0 }, sway: .02, sheen: .05,
    upNormals: true, merged: true, ...overrides,
  });
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <clipping_planes_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <dithering_fragment>',
  };
  material.onBeforeCompile(shader as never, {} as never);
  return { material, vertex: shader.vertexShader, fragment: shader.fragmentShader };
}

const chunks = () => Object.fromEntries(Object.entries(THREE.ShaderChunk)) as Record<string, string>;
const lib = () => Object.fromEntries(Object.entries(THREE.ShaderLib).map(([id, shader]) => [id, { uniforms: { ...shader.uniforms } }]));

describe('woody vegetation weather class', () => {
  it('marks only merged ground-kit woody layers as class 3 without disturbing grass keys', () => {
    const woody = compileMaterial({ woody: true, nearDither: true, handoverOut: false });
    const grass = compileMaterial({ merged: false });
    const plainMerged = compileMaterial({});
    expect(woody.material.defines?.[UPLAND_WOODY]).toBe('');
    expect(grass.material.defines?.[UPLAND_WOODY]).toBeUndefined();
    expect(plainMerged.material.defines?.[UPLAND_WOODY]).toBeUndefined();
    expect(woody.material.customProgramCacheKey()).toContain('ground-kit-vegetation-v5-up-merged-in-solo-woody');
    expect(grass.material.customProgramCacheKey()).toBe('ground-kit-vegetation-v5-up-instanced-grow-solo');
    expect(plainMerged.material.customProgramCacheKey()).toBe('ground-kit-vegetation-v5-up-merged-grow-solo');
    // Existing fade/occlusion code paths and reserved-symbol handover stay intact.
    expect(woody.vertex).toContain('vKitNear = kitNear;');
    expect(woody.fragment).toContain('uOcclusionWeight');
    expect(woody.fragment).toContain('kitPixelThreshold(gl_FragCoord.xy)');
    expect(woody.material.customProgramCacheKey()).not.toBe(compileMaterial({ woody: true, nearDither: false, handoverOut: false }).material.customProgramCacheKey());
    expect(woody.material.customProgramCacheKey()).not.toBe(grass.material.customProgramCacheKey());
  });

  it('takes thicket leaves through the year in the kit itself, at any height, and trees elsewhere as before', () => {
    const woody = compileMaterial({ woody: true, nearDither: true }), grass = compileMaterial({ merged: false });
    expect(woody.material.defines?.[OWN_LEAF_YEAR]).toBe('');
    expect(grass.material.defines?.[OWN_LEAF_YEAR]).toBeUndefined();
    expect(grass.fragment).not.toContain('kitTurns');
    // Leaves only: bark (kitLeaf 0) never turns, and only a crown's outer cards open into twigs.
    expect(woody.fragment).toContain('kitTurns = step(.25, vKitLeaf)');
    expect(woody.fragment).toContain('if (vKitLeaf > .75 && kitTwig > kitWide) discard;');
    expect(woody.fragment).toContain('uplandCrown(diffuseColor.rgb, kitTurns, kitYear)');
    // The field's own rule for tall crowns steps aside, so no leaf turns twice.
    const own = FIELD_GLSL.indexOf(`#ifndef ${OWN_LEAF_YEAR}`), rule = FIELD_GLSL.indexOf('smoothstep(3.5, 6.0, above)');
    expect(own).toBeGreaterThan(0); expect(rule).toBeGreaterThan(own);
    expect(FIELD_GLSL.indexOf('#endif', own)).toBeGreaterThan(rule);
  });

  it('wires the explicit woody flag into addWoody while preserving the other lane\'s fade flags', () => {
    const source = readFileSync(resolve(root, 'src/three/groundKit/groundKitSystem.ts'), 'utf8');
    expect(source).toMatch(/merged: true, woody: true, nearDither, handoverOut, handoverJitter: WOODY_HANDOVER_JITTER, jitter/);
    expect(source).toMatch(/layer\(`Kit woody \$\{tier\.detail\}`, tier\.band, tier\.chunk, i > 0, !last,/);
    expect(source).toMatch(/layer\('Kit trees far', \{ in: handover, out: far\.out \}, far\.chunk, true, false,/);
  });

  it('sets merged woody surfaces to field class 3 in the fog vertex stage', () => {
    const c = chunks(), shaders = lib();
    expect(installAtmosphere(c, shaders)).toBe(true);
    expect(c.fog_vertex).toContain(`#elif defined( ${UPLAND_WOODY} )`);
    expect(c.fog_vertex).toContain('vUplandSurface = 3.0;');
    expect(c.fog_vertex.indexOf(`#elif defined( ${UPLAND_WOODY} )`)).toBeGreaterThan(c.fog_vertex.indexOf('#if defined( USE_SKINNING )'));
    expect(c.fog_vertex.indexOf(`#elif defined( ${UPLAND_WOODY} )`)).toBeLessThan(c.fog_vertex.indexOf('#elif defined( USE_INSTANCING )'));
    expect(c.fog_vertex).toContain('vUplandSurface = 0.0;');
    expect(c.fog_vertex).toContain('vUplandSurface = 2.0;');
    expect(c.fog_vertex).toContain('vUplandSurface = 1.0;');
  });

  it('decodes plant and woody as separate classes in the field shader', () => {
    const c = chunks(), shaders = lib();
    installAtmosphere(c, shaders); installGroundLight(c, shaders);
    expect(installFieldConditions(c, shaders)).toBe(true);
    expect(c.normal_fragment_maps).toContain('float uplandPlant = step( 1.5, vUplandSurface ) * step( vUplandSurface, 2.5 );');
    expect(c.normal_fragment_maps).toContain('float uplandWoody = step( 2.5, vUplandSurface );');
    expect(c.normal_fragment_maps).toMatch(/uplandFieldColor\( diffuseColor\.rgb, cameraPosition \+ vFogRay, uplandWorldNormal, uplandSurface, uplandPlant, uplandWoody, uplandWet \)/);
    expect(c.normal_fragment_maps).toContain(`!defined( ${FIELD_EXEMPT} )`);
  });

  it('keeps grass tint and wind off woody crowns while preserving rain darkening', () => {
    const c = chunks(), shaders = lib();
    installAtmosphere(c, shaders); installGroundLight(c, shaders); installFieldConditions(c, shaders);
    const glsl = c.lights_pars_begin;
    expect(glsl).toContain('float rawVeg = max(uplandVegetation(c), plant * smoothstep(.02, .07, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)))) * surface;');
    expect(glsl).toContain('float veg = rawVeg * (1.0 - woody);');
    expect(glsl).toContain('c *= 1.0 - wet * (.38 - .14 * rawVeg);');
    expect(glsl).toContain('wet *= 1.0 - plant;');
  });

  it('gives woody leaves a subtle, bounded snow dusting distinct from ground and grass snow', () => {
    const c = chunks(), shaders = lib();
    installAtmosphere(c, shaders); installGroundLight(c, shaders); installFieldConditions(c, shaders);
    const glsl = c.lights_pars_begin;
    const woody = glsl.indexOf('if (woody > 0.5) {\n      // Woody crowns and bark');
    const sharptail = glsl.indexOf('} else if (f5.a > .5) {', woody);
    expect(woody).toBeGreaterThan(-1);
    expect(sharptail).toBeGreaterThan(woody);
    const branch = glsl.slice(woody, sharptail);
    expect(branch).toContain('float dust = uplandLeaf(c) * smoothstep(.62, .93, facing) * (.45 + .55 * drifts) * drift;');
    expect(branch).toContain('c = mix(c, vec3(.82, .85, .9), clamp(f1.w * dust, 0.0, 1.0) * .18);');
    expect(branch).not.toContain('1.0 - .78 * plant');
    // Grass and terrain snow plus Sharptail snow remain on their own branches.
    expect(glsl).toContain('float snow = f1.w * smoothstep(.55, .86, facing) * drift;');
    expect(glsl).toContain('snow = smoothstep(.3, .7, snow + (drifts - .5) * .55) * surface * (1.0 - .78 * plant);');
    expect(glsl).toContain('c = mix(c, vec3(.82, .85, .9), clamp(snow, 0.0, 1.0));');
    expect(glsl).toContain('float snow = sharptailSnowCover(clamp(n.y, 0.0, 1.0), g.y, g.w, lee, driftN, f1.w, surface, plant);');
  });

  it('attenuates frost on woody leaves only and keeps the ground/grass frost path', () => {
    const c = chunks(), shaders = lib();
    installAtmosphere(c, shaders); installGroundLight(c, shaders); installFieldConditions(c, shaders);
    const glsl = c.lights_pars_begin;
    const woody = glsl.indexOf('if (woody > 0.5) {\n      // Woody crowns take a thin rime');
    expect(woody).toBeGreaterThan(-1);
    const branch = glsl.slice(woody, glsl.indexOf('} else {', woody));
    expect(branch).toContain('float rime = frost * uplandLeaf(c) * (.30 + .34 * smoothstep(.55, .92, facing)) * frostNoise;');
    expect(branch).toContain('c = mix(c, vec3(.7, .75, .8), clamp(rime, 0.0, 1.0) * .20);');
    expect(glsl).toContain('frost *= mix(.2 + .8 * smoothstep(.3, .95, facing), .62, plant);');
    expect(glsl).toContain('c = mix(c, vec3(.7, .75, .8), clamp(frost, 0.0, 1.0) * .36);');
  });
});
