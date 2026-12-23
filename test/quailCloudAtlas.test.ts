import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import type { Ctx } from '../src/three/engine';
import { SkySystem } from '../src/three/subsystems/sky';
import {
  CLOUD_BANKS, CLOUD_BANK_COUNT, buildQuailCloudAtlasData, createQuailCloudAtlas, EMPTY_QUAIL_CLOUD_TEXTURE, QUAIL_CLOUD_ATLAS_GLSL,
  QUAIL_CLOUD_ATLAS_HEIGHT, QUAIL_CLOUD_ATLAS_WIDTH, QUAIL_CLOUD_BANKS, quailCloudAtlasData,
} from '../src/three/subsystems/quailCloudAtlas';

function fixture(areaId: string) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1, .05, 1600);
  const ctx = { scene, camera, quality: 'lite', timeOfDay: 'morning', time: 0, events: new EventTarget(),
    renderer: { toneMappingExposure: 1 } } as unknown as Ctx;
  const sky = new SkySystem(new LandscapeModel(getArea(areaId)));
  sky.init(ctx);
  const dome = scene.children.find((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.geometry instanceof THREE.SphereGeometry)!;
  return { scene, ctx, sky, dome, material: dome.material as THREE.ShaderMaterial };
}

describe('deterministic cumulus atlas', () => {
  it('builds one stable 768×384 data set and places clouds over every ground', () => {
    const data = quailCloudAtlasData();
    expect(data).toBe(quailCloudAtlasData());
    expect(data.length).toBe(QUAIL_CLOUD_ATLAS_WIDTH * QUAIL_CLOUD_ATLAS_HEIGHT * 4);
    // Hash guards the procedural authoring result against accidental changes.
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < data.length; i++) { hash ^= data[i]; hash = Math.imul(hash, 16777619) >>> 0; }
    expect(hash.toString(16)).toBe('60edd961');
    for (const banks of Object.values(CLOUD_BANKS)) {
      expect(banks).toHaveLength(CLOUD_BANK_COUNT);
      // Clear of the horizon fade below and the pinched zenith above.
      for (const bank of banks) {
        expect(bank.el).toBeGreaterThan(.12);
        expect(bank.el + bank.spanEl / 2).toBeLessThan(.75);
      }
    }
    expect(new Set(QUAIL_CLOUD_BANKS.map(bank => `${bank.col},${bank.row}`)).size).toBe(4);
    expect(QUAIL_CLOUD_ATLAS_GLSL.match(/texture2D\(uQuailCloudAtlas/g)).toHaveLength(1);
    // The generator is deterministic fresh as well (same bytes on a second build).
    const fresh = buildQuailCloudAtlasData();
    let same = true;
    for (let i = 0; i < data.length; i++) if (fresh[i] !== data[i]) { same = false; break; }
    expect(same).toBe(true);
  });

  it('creates a linear-filtered per-system texture over the shared immutable data and disposes it', () => {
    const atlas = createQuailCloudAtlas();
    try {
      const texture = atlas.texture;
      expect(texture).toBeInstanceOf(THREE.DataTexture);
      expect(texture.image.width).toBe(QUAIL_CLOUD_ATLAS_WIDTH);
      expect(texture.image.height).toBe(QUAIL_CLOUD_ATLAS_HEIGHT);
      expect(texture.image.data).toBe(quailCloudAtlasData());
      expect(texture.flipY).toBe(false);
      expect(texture.generateMipmaps).toBe(false);
      expect(texture.magFilter).toBe(THREE.LinearFilter);
      expect(texture.minFilter).toBe(THREE.LinearFilter);
      expect(texture.wrapS).toBe(THREE.ClampToEdgeWrapping);
      expect(texture.wrapT).toBe(THREE.ClampToEdgeWrapping);
      let released = 0;
      texture.addEventListener('dispose', () => released++);
      atlas.dispose();
      expect(released).toBe(1);
    } finally { atlas.dispose(); }
  });

  it('binds the sprites on the grounds that share them and keeps the cloud field out of the procedural Quail path', () => {
    const quail = fixture('quail-fields');
    const other = fixture('sharptail-prairie');
    try {
      expect(quail.material.uniforms.uQuailCloudAtlas.value).toBeInstanceOf(THREE.DataTexture);
      expect(quail.material.uniforms.uQuailCloudAtlas.value).not.toBe(EMPTY_QUAIL_CLOUD_TEXTURE);
      expect(quail.material.fragmentShader).toContain('quailCloudAt(ae.x, ae.y)');
      expect(quail.material.fragmentShader).not.toContain('if (uQuail > 0.5)');
      expect(other.material.uniforms.uQuailCloudAtlas.value).toBe(EMPTY_QUAIL_CLOUD_TEXTURE);
      expect(other.material.fragmentShader).toContain('quailCloudAt(ae.x, ae.y)');
      const texture = quail.material.uniforms.uQuailCloudAtlas.value as THREE.DataTexture;
      let released = 0;
      texture.addEventListener('dispose', () => released++);
      quail.sky.dispose(quail.ctx);
      expect(released).toBe(1);
    } finally {
      other.sky.dispose(other.ctx);
      // quail was disposed above; avoid double-dispose side effects.
      if (quail.scene.children.includes(quail.dome)) quail.sky.dispose(quail.ctx);
    }
  });
});
