import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { KIT_BAYER_GLSL, KIT_DITHER_DISCARD_GLSL, KIT_PIXEL_THRESHOLD_GLSL } from '../src/three/groundKit/kitShader';
import { kitVegetationMaterial, type KitMaterialOptions } from '../src/three/groundKit/kitLayer';
import { QUAIL_LITE_FAR } from '../src/three/groundKit/groundKitSystem';
import type { VegetationWind } from '../src/three/subsystems/vegetationWind';

const root = resolve(__dirname, '..');

function compileMaterial(overrides: Partial<KitMaterialOptions> = {}) {
  const wind = { direction: new THREE.Vector2(1, 0), strength: { value: 0 } } as unknown as VegetationWind;
  const material = kitVegetationMaterial({
    band: { in: [0, 0], out: [38, 42] },
    wind, clock: { value: 0 }, sway: .02, sheen: .05, ...overrides,
  });
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <clipping_planes_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <dithering_fragment>',
  };
  material.onBeforeCompile(shader as never, {} as never);
  return { material, vertex: shader.vertexShader, fragment: shader.fragmentShader };
}

const fract = (x: number) => x - Math.floor(x);
/** JS mirror of kitPixelThreshold in kitShader.ts. */
const pixelThreshold = (x: number, y: number) => {
  let px = fract(x * .1031), py = fract(y * .1031), pz = fract(x * .1031);
  const dot = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += dot; py += dot; pz += dot;
  return fract((px + py) * pz) * .96 + .02;
};

describe('woody handover fade', () => {
  it('leaves grass and non-handover kit fades on the existing ordered discard', () => {
    const grass = compileMaterial({ merged: false, upNormals: true });
    expect(grass.fragment).toContain(KIT_BAYER_GLSL.trim());
    expect(grass.fragment).toContain(KIT_DITHER_DISCARD_GLSL.trim());
    expect(grass.fragment).not.toContain('kitPixelThreshold');
    expect(grass.vertex).not.toContain('vKitNear');
    expect(grass.material.customProgramCacheKey()).toContain('ground-kit-vegetation-v4-');
    expect(grass.material.customProgramCacheKey()).toContain('-grow-solo');
  });

  it('uses one stable screen-pixel threshold for every woody handover side', () => {
    const incoming = compileMaterial({ merged: true, upNormals: true, nearDither: true, handoverOut: false });
    const outgoing = compileMaterial({ merged: true, upNormals: true, nearDither: false, handoverOut: true });
    const middle = compileMaterial({ merged: true, upNormals: true, nearDither: true, handoverOut: true });
    for (const part of [incoming, outgoing, middle]) {
      expect(part.fragment).toContain('float kitDitherT = kitPixelThreshold(gl_FragCoord.xy);');
      expect(part.fragment).not.toContain('kitBayer4');
      expect(part.vertex).not.toContain('kitRoot.xz +');
      expect(part.vertex).toContain('vKitNear = kitNear;');
      expect(part.vertex).toContain('vKitFar = kitFar;');
    }
    // Same pixel sample, no time or root salt in the threshold itself.
    expect(KIT_PIXEL_THRESHOLD_GLSL).toContain('float kitPixelThreshold(vec2 p)');
    expect(KIT_PIXEL_THRESHOLD_GLSL).toContain('vec3 p3 = fract(vec3(p.xyx) * .1031);');
    expect(KIT_PIXEL_THRESHOLD_GLSL).toContain('p3 += dot(p3, p3.yzx + 33.33);');
    expect(KIT_PIXEL_THRESHOLD_GLSL).toContain('return fract((p3.x + p3.y) * p3.z) * .96 + .02;');
    expect(KIT_PIXEL_THRESHOLD_GLSL).not.toMatch(/uKitTime|unkitTime|kitHash|kitRoot|cameraPosition|gl_FragCoord/);
    // Incoming fades in below the threshold; outgoing keeps its complement.
    expect(incoming.fragment).toContain('if (vKitNear < .999 && kitDitherT >= vKitNear) discard;');
    expect(incoming.fragment).toContain('if (vKitFar < .999 && kitDitherT >= vKitFar) discard;');
    expect(outgoing.fragment).toContain('if (vKitFar < .999 && kitDitherT < 1.0 - vKitFar) discard;');
    expect(middle.fragment).toContain('if (vKitNear < .999 && kitDitherT >= vKitNear) discard;');
    expect(middle.fragment).toContain('if (vKitFar < .999 && kitDitherT < 1.0 - vKitFar) discard;');
    expect(incoming.vertex).toContain('vKitNear = kitNear;');
    expect(outgoing.vertex).toContain('vKitFar = kitFar;');
    expect(middle.vertex).toContain('vKitNear = kitNear;');
    expect(middle.vertex).toContain('vKitFar = kitFar;');
    // The combined alpha occlusion weight write is preserved on all handover materials.
    for (const part of [incoming, outgoing, middle]) {
      expect(part.fragment).toContain('gl_FragColor.a = mix(1.0, uOcclusionWeight, uOcclusionWeightActive);');
    }
  });

  it('gives each handover mode a distinct program cache key', () => {
    const keys = [
      compileMaterial({ merged: true, nearDither: false, handoverOut: false }).material.customProgramCacheKey(),
      compileMaterial({ merged: true, nearDither: true, handoverOut: false }).material.customProgramCacheKey(),
      compileMaterial({ merged: true, nearDither: false, handoverOut: true }).material.customProgramCacheKey(),
      compileMaterial({ merged: true, nearDither: true, handoverOut: true }).material.customProgramCacheKey(),
      compileMaterial({ merged: false, nearDither: true, handoverOut: false }).material.customProgramCacheKey(),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toContain('-grow-solo');
    expect(keys[1]).toContain('-in-solo');
    expect(keys[2]).toContain('-grow-out');
    expect(keys[3]).toContain('-in-out');
    // Bands are uniforms, so the program key depends only on shader flags.
    expect(compileMaterial({ merged: true, nearDither: true, handoverOut: true, band: { in: [92, 96], out: [340, 420] } })
      .material.customProgramCacheKey()).toBe(keys[3]);
  });

  it('has exact complementary coverage for a paired incoming/outgoing handover', () => {
    const width = 390, height = 844;
    const samples = new Float64Array(width * height);
    let k = 0, sum = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const t = pixelThreshold(x + .5, y + .5);
      expect(t).toBeGreaterThanOrEqual(.02);
      expect(t).toBeLessThan(.98);
      samples[k++] = t;
      sum += t;
    }
    // Uniform enough for dithering (no repeating 4x4/8x8 tile).
    expect(sum / samples.length).toBeGreaterThan(.47);
    expect(sum / samples.length).toBeLessThan(.53);
    const meanShift = (dx: number, dy: number) => {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      const n = 256 * 256;
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const u = pixelThreshold(x, y), v = pixelThreshold(x + dx, y + dy);
        sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v;
      }
      const ma = sa / n, mb = sb / n;
      return (sab / n - ma * mb) / Math.sqrt((saa / n - ma * ma) * (sbb / n - mb * mb));
    };
    for (const [dx, dy] of [[1, 0], [0, 1], [4, 0], [0, 4], [4, 4], [8, 0], [0, 8], [8, 8]]) {
      expect(Math.abs(meanShift(dx, dy))).toBeLessThan(.08);
    }

    const progress = [0, .01, .02, .1, .25, .37, .5, .63, .75, .9, .98, .99, 1];
    for (const p of progress) {
      let incoming = 0, outgoing = 0, both = 0, neither = 0;
      for (const t of samples) {
        const inLayer = t < p;                 // discard when vKitFade <= t
        const outLayer = t >= 1 - (1 - p);     // discard when t < 1 - vKitFade, fade = 1 - p
        if (inLayer) incoming++;
        if (outLayer) outgoing++;
        if (inLayer && outLayer) both++;
        if (!inLayer && !outLayer) neither++;
      }
      // Exact threshold partition: every pixel is covered by exactly one side.
      expect(both).toBe(0);
      expect(neither).toBe(0);
      expect(incoming + outgoing).toBe(samples.length);
      const expected = Math.max(0, Math.min(1, (p - .02) / .96));
      expect(Math.abs(incoming / samples.length - expected)).toBeLessThan(.0025);
      expect(Math.abs(outgoing / samples.length - (1 - expected))).toBeLessThan(.0025);
      if (p === .5) expect(incoming / samples.length).toBeGreaterThan(.48);
      if (p === .5) expect(incoming / samples.length).toBeLessThan(.52);
    }
    // Single-layer normal (incoming/final) fade preserves old coverage ramp.
    for (const fade of [0, .1, .5, .9, .98, 1]) {
      let visible = 0;
      for (const t of samples) if (t < fade) visible++;
      const expected = Math.max(0, Math.min(1, (fade - .02) / .96));
      expect(Math.abs(visible / samples.length - expected)).toBeLessThan(.0025);
    }
  });

  it('wires the outgoing flag to every non-final woody tier and not the tree far fade', () => {
    const source = readFileSync(resolve(root, 'src/three/groundKit/groundKitSystem.ts'), 'utf8');
    expect(source).toMatch(/merged: true, (?:woody: true, )?nearDither, handoverOut, handoverJitter: WOODY_HANDOVER_JITTER, jitter/);
    expect(source).toMatch(/layer\(`Kit woody \$\{tier\.detail\}`, tier\.band, tier\.chunk, i > 0, !last,/);
    expect(source).toMatch(/layer\('Kit trees far', \{ in: handover, out: far\.out \}, far\.chunk, true, false,/);
    expect(source).toContain('WOODY_HANDOVER_JITTER = 10');
    expect(source).toContain('tier.spread ?? 1, tier.share ?? 1, tier.tint');
  });

  it('reuses near-rooted Quail Lite thicket sites for far cover with softened spread and tone', () => {
    const nearStep = 3.0, nearSpread = 1.1, oldFarStep = 4.6, oldFarSpread = 1.6;
    const oldFarCount = (nearStep / oldFarStep) ** 2;
    const oldCoverage = oldFarCount * (oldFarSpread / nearSpread) ** 2;
    const newCoverage = QUAIL_LITE_FAR.share * (QUAIL_LITE_FAR.spread / nearSpread) ** 2;
    expect(oldCoverage).toBeCloseTo(.8998, 3);
    // Footprint cover preserved; instance cost bounded to the sparse far shrub layer.
    expect(newCoverage).toBeGreaterThanOrEqual(oldCoverage);
    expect(newCoverage).toBeLessThanOrEqual(oldCoverage * 1.02);
    const countRatio = QUAIL_LITE_FAR.share / oldFarCount;
    expect(countRatio).toBeGreaterThan(1);
    expect(countRatio).toBeLessThan(1.35);
    expect(QUAIL_LITE_FAR.spread).toBeLessThan(oldFarSpread);
    expect(QUAIL_LITE_FAR.spread).toBeGreaterThan(nearSpread);
    expect(QUAIL_LITE_FAR.tint['sand-plum']).toBe(1.2);
    expect(QUAIL_LITE_FAR.tint.shinnery).toBe(1.1);
    const source = readFileSync(resolve(root, 'src/three/groundKit/groundKitSystem.ts'), 'utf8');
    // Same 3 yd lattice as near Quail Lite, deterministic hash subset for far.
    expect(source).toContain("detail: 'far', band: { in: [38, 42], out: [190, 230] }, chunk: 256, step: 3.0,");
    expect(source).toContain('spread: QUAIL_LITE_FAR.spread, share: QUAIL_LITE_FAR.share, tint: QUAIL_LITE_FAR.tint,');
    expect(source).toMatch(/if \(share < 1 && coverHash\(ix, iy, 70\) > share\) continue;/);
    expect(source).toContain('const tone = tint?.[entry.species] ?? 1;');
    expect(source).toContain('multiplyScalar((.88 + coverHash(ix, iy, 69) * .22) * tone)');
    // High's three woody tiers remain unchanged (negative control).
    expect(source).toContain("{ detail: 'high', band: { in: [0, 0], out: [26, 30] }, chunk: 32, step: 2.7, spread: 1.1 },");
    expect(source).toContain("{ detail: 'lite', band: { in: [26, 30], out: [96, 102] }, chunk: 96, step: 2.7, spread: 1.1 },");
    expect(source).toContain("{ detail: 'far', band: { in: [96, 102], out: [360, 430] }, chunk: 384, step: 4.0, spread: 1.55 },");
  });
});
