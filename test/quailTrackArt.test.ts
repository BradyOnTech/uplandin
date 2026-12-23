import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { buildQuailTrackGeometry } from '../src/three/subsystems/quailTracks';
import { applyQuailSurfaceDetail } from '../src/three/subsystems/quailTerrain';
import { applyQuailTrackGroundLod } from '../src/three/subsystems/quailGroundGeometry';

function shaderFor(material: THREE.MeshLambertMaterial) {
  const shader = {
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    uniforms: {} as Record<string, { value: unknown }>,
  };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
}

describe('Quail two-track ground finish', () => {
  const landscape = new LandscapeModel(getArea('quail-fields'));

  it('carries actual lateral and along-route metres through terrain-seam clipping', () => {
    // Establish the physical outer boundary on the unclipped route: the outer
    // rail is offset 1.9 m scaled by the route's per-vertex width sway.
    const raw = buildQuailTrackGeometry(landscape, 'red-plains', false);
    const rawRoute = raw.getAttribute('quailRoute'), rawColor = raw.getAttribute('color');
    let rawOuter = 0;
    for (let i = 0; i < rawRoute.count; i++) {
      const lateral = rawRoute.getX(i);
      if (Math.abs(lateral) >= 3) continue;
      if (Math.abs(lateral) >= 1.9 * (1 - .035) - 1e-4) {
        rawOuter++; expect(rawColor.getW(i)).toBe(0);
      }
    }
    expect(rawOuter).toBeGreaterThan(0);
    raw.dispose();

    const geometry = buildQuailTrackGeometry(landscape, 'red-plains');
    const position = geometry.getAttribute('position'), route = geometry.getAttribute('quailRoute'), color = geometry.getAttribute('color');
    expect(route.count).toBe(position.count);
    expect(route.itemSize).toBe(2);
    // The route attribute is small next to the existing road mesh and adds no
    // generated texture or extra draw batch.
    expect(route.array.byteLength).toBeLessThan(320 * 1024);
    expect(geometry.userData.quailGroundFit.splitOriginalTriangles).toBeGreaterThan(0);

    let median = 0, wheel = 0, shoulder = 0, branch = 0, outerZero = 0, seamInterpolated = 0, maxInteriorAlpha = 0;
    for (let i = 0; i < route.count; i++) {
      const lateral = route.getX(i), along = route.getY(i), alpha = color.getW(i);
      expect(Number.isFinite(lateral)).toBe(true);
      expect(Number.isFinite(along)).toBe(true);
      expect(Number.isFinite(alpha)).toBe(true);
      expect(along).toBeGreaterThanOrEqual(0);
      if (Math.abs(lateral) >= 3) { branch++; expect(lateral).toBe(99); continue; }
      const across = Math.abs(lateral);
      if (across <= .4) median++;
      else if (across >= .52 && across <= 1.15) wheel++;
      else if (across >= 1.25) shoulder++;
      // Interior offsets stop at 1.3 m + 3.5% sway; anything beyond that is
      // either an outer-rail vertex (zero) or a seam-cut interpolation from
      // one (kept as smooth partial alpha across the LOD boundary).
      if (across > 1.3 * (1 + .035) + 1e-4) {
        if (alpha === 0) outerZero++; else if (alpha < .65) seamInterpolated++;
      }
      if (across <= 1.1) maxInteriorAlpha = Math.max(maxInteriorAlpha, alpha);
    }
    expect(median).toBeGreaterThan(0);
    expect(wheel).toBeGreaterThan(0);
    expect(shoulder).toBeGreaterThan(0);
    expect(branch).toBeGreaterThan(0);
    expect(outerZero).toBeGreaterThan(0);
    expect(seamInterpolated).toBeGreaterThan(0);
    expect(maxInteriorAlpha).toBeGreaterThan(.99);
    geometry.dispose();
  });

  it('builds broken ruts, ghost margins and median stubble without a new sampler or uniform', () => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    applyQuailSurfaceDetail(material, landscape, false, undefined, undefined, true);
    applyQuailTrackGroundLod(material, 'lite');
    expect(material.customProgramCacheKey()).toContain('-route-v3');
    expect(material.customProgramCacheKey()).toContain('|quail-road-ground-lod-v1');
    const shader = shaderFor(material), again = new THREE.MeshLambertMaterial();
    applyQuailSurfaceDetail(again, landscape, false, undefined, undefined, true);
    applyQuailTrackGroundLod(again, 'lite');
    const repeat = shaderFor(again);
    expect(repeat.vertexShader).toBe(shader.vertexShader);
    expect(repeat.fragmentShader).toBe(shader.fragmentShader);
    expect(shader.vertexShader).toContain('attribute vec2 quailRoute;');
    expect(shader.vertexShader).toContain('vQuailRoute = quailRoute;');
    expect(shader.fragmentShader).toContain('varying vec2 vQuailRoute;');
    for (const piece of ['abs(vQuailRoute.x) < 3.0', 'float wheelAlpha', 'float dryDirt', 'float marginAlpha',
      'float medianAlpha', 'float detailFade', 'float routeWear', 'float routeStubble',
      'float wheelAlpha = wheel * (0.20 + 0.72 * wear);', 'wear = mix(0.52, wear, detailFade);',
      'float snowCover = clamp(uplandField[1].w, 0.0, 1.0);', 'float snowBlend = smoothstep(0.25, 0.75, snowCover);',
      'float vertexAlpha = diffuseColor.a;', 'float snowPattern = wheel * (0.28 + 0.46 * snowWear);',
      'diffuseColor.a = mix(diffuseColor.a, vertexAlpha * snowPattern, snowBlend);',
      'float packedSnow = wheel * (0.55 + 0.45 * snowWear);',
      'diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.89, 0.94), packedSnow * snowBlend);']) {
      expect(shader.fragmentShader).toContain(piece);
    }
    // Stubble keyed to the unsigned distance mirrors about the centreline
    // and reads as ink blots at the spawn point.
    const stubble = shader.fragmentShader.split('float routeStubble')[1].split(';')[0];
    expect(stubble).toContain('lateral');
    expect(stubble).not.toContain('across');
    // Snow shading is applied after the shared field-condition snow mix,
    // within the existing normal-map include, and adds no new uniforms.
    expect(shader.fragmentShader.match(/#include <normal_fragment_maps>/g)).toHaveLength(1);
    expect(shader.fragmentShader.indexOf('packedSnow')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <normal_fragment_maps>'));
    expect(Object.keys(shader.uniforms)).toEqual(['uFieldGround', 'uPropertyOrigin', 'uQuailGroundNearDistance']);
    expect((shader.fragmentShader.match(/sampler2D/g) ?? []).length)
      .toBe((THREE.ShaderLib.lambert.fragmentShader.match(/sampler2D/g) ?? []).length);
    material.dispose(); again.dispose();
  });

  it('leaves the shared terrain material path without route attributes or route code', () => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    applyQuailSurfaceDetail(material, landscape);
    const shader = shaderFor(material);
    expect(material.customProgramCacheKey()).toBe('field-surface-v4-track-procedural-kit0');
    expect(shader.vertexShader).not.toContain('quailRoute');
    expect(shader.fragmentShader).not.toContain('vQuailRoute');
    expect(shader.fragmentShader).not.toContain('float wheelAlpha');
    expect(shader.fragmentShader).not.toContain('packedSnow');
    expect(shader.fragmentShader.match(/#include <normal_fragment_maps>/g)).toHaveLength(1);
    material.dispose();
  });
});
