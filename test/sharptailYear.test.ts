import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FIELD, installFieldConditions, seasonLook, writeFieldConditions, type FieldState } from '../src/three/fieldConditions';
import { installAtmosphere } from '../src/three/atmosphere';
import { installGroundLight } from '../src/three/groundLight';
import {
  SHARPTAIL_FIELD_GLSL, SHARPTAIL_SEASON, sharptailGreenPocket, sharptailSnowCool, sharptailSnowHold,
} from '../src/three/sharptailField';
import { SHARPTAIL_GRASS_STYLE, sharptailMassGeometry, sharptailTuftGeometry } from '../src/three/groundKit/sharptailKit';
import { kitMassGeometry } from '../src/three/groundKit/kitGeometry';

const chunks = () => Object.fromEntries(Object.entries(THREE.ShaderChunk)) as Record<string, string>;
const lib = () => Object.fromEntries(Object.entries(THREE.ShaderLib).map(([id, shader]) => [id, { uniforms: { ...shader.uniforms } }]));
const state = (over: Partial<FieldState> = {}): FieldState => ({
  areaId: 'sharptail-prairie', condition: 'mild', month: 'October', tod: 'morning', sunElevation: 25, seconds: 0,
  wind: { x: 1, z: 0, strength: .65 }, ground: { minHeight: 0, maxHeight: 40, lowGround: 8 }, sky: new THREE.Color(.6, .7, .8),
  sun: { x: 0, z: 1 }, ...over,
});

describe('Sharptail Prairie year and weather', () => {
  it('keeps September cured on the open shoulders while the swales still carry the greenest share', () => {
    const sep = seasonLook('sharptail-prairie', 'September'), oct = seasonLook('sharptail-prairie', 'October');
    expect(sep.swales).toBeGreaterThan(oct.swales);
    expect(sep.saturation).toBeLessThan(oct.saturation);
    expect(sep.bleach).toBeLessThan(.05);
    // Other grounds keep their own year.
    expect(seasonLook('quail-fields', 'September').swales).toBe(.6);
    expect(seasonLook('chukar-ridge', 'September').swales).toBe(0);
    expect(seasonLook('chukar-ridge', 'September').bleach).toBe(.1);
    expect(seasonLook('pheasant-coverts', 'September').swales).toBe(.3);
  });

  it('carries the prairie into winter with snow increasing and weather snow still honest', () => {
    const nov = seasonLook('sharptail-prairie', 'November'), dec = seasonLook('sharptail-prairie', 'December'), jan = seasonLook('sharptail-prairie', 'January');
    expect(dec.snow).toBeGreaterThan(nov.snow);
    expect(jan.snow).toBeGreaterThan(dec.snow);
    expect(SHARPTAIL_SEASON.September?.swales ?? 0).toBeGreaterThan(0);
    const values = new Float32Array(FIELD.length);
    writeFieldConditions(state({ month: 'January', condition: 'snow' }), values);
    expect(values[7]).toBeGreaterThan(jan.snow); // a snow day covers more than seasonal January
  });

  it('marks only Sharptail as the region-branched field and greens only its sheltered pockets', () => {
    for (const areaId of ['quail-fields', 'pheasant-coverts', 'chukar-ridge']) {
      const values = new Float32Array(FIELD.length);
      writeFieldConditions(state({ areaId }), values);
      expect(values[23]).toBe(0);
    }
    const values = new Float32Array(FIELD.length);
    writeFieldConditions(state(), values);
    expect(values[23]).toBe(1);
    // Open shoulders (openness ~.88+) stay cured; swales/draws (~.75) flush green.
    expect(sharptailGreenPocket(.99)).toBe(0);
    expect(sharptailGreenPocket(.92)).toBe(0);
    expect(sharptailGreenPocket(.75)).toBe(1);
    expect(sharptailGreenPocket(.70)).toBe(1);
    expect(sharptailGreenPocket(.80)).toBeGreaterThan(0);
    expect(sharptailGreenPocket(.80)).toBeLessThan(1);
  });

  it('scours exposed crowns, gathers snow on lee slopes and in hollows, and cools hollow shade', () => {
    const crown = sharptailSnowHold(.92, .30, -.6, 1);
    const hollow = sharptailSnowHold(.75, -.22, .6, 1);
    const lee = sharptailSnowHold(.83, 0, .7, 1);
    const windward = sharptailSnowHold(.83, 0, -.7, 1);
    expect(hollow).toBeGreaterThan(crown + .25);
    expect(lee).toBeGreaterThan(windward);
    expect(sharptailSnowCool(.75, -.22, .4)).toBeGreaterThan(sharptailSnowCool(.92, .30, .9));
  });

  it('compiles the Sharptail helpers into the one shared field chunk behind the region branch', () => {
    const c = chunks(), shaders = lib();
    installAtmosphere(c, shaders); installGroundLight(c, shaders);
    expect(installFieldConditions(c, shaders)).toBe(true);
    expect(c.lights_pars_begin).toContain(SHARPTAIL_FIELD_GLSL);
    expect(c.lights_pars_begin).toContain('if (f5.a > .5)');
    expect(c.lights_pars_begin).toContain('float greenSwale = f1.y * clamp((1.0 - g.y) * 2.5 + low * .25, 0.0, 1.0);');
    expect(c.normal_fragment_maps.match(/uplandFieldColor\(/g)).toHaveLength(1);
  });
});

describe('Sharptail kit geometry', () => {
  const bounds = (geometry: THREE.BufferGeometry) => {
    const position = geometry.getAttribute('position'), color = geometry.getAttribute('color');
    let minY = Infinity, maxY = -Infinity, radius = 0, warmest = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y); radius = Math.max(radius, Math.hypot(x, z));
    }
    if (color) for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < maxY * .5) continue;
      const r = color.getX(i), b = Math.max(1e-4, color.getZ(i));
      warmest = Math.max(warmest, r / b);
    }
    return { minY, maxY, radius, warmest, triangles: position.count / 3 };
  };

  it('keeps the High tuft budget and gives Lite a wider two-root clump with warm bleached tips', () => {
    for (const detail of ['high', 'lite'] as const) {
      const a = sharptailTuftGeometry(detail), b = sharptailTuftGeometry(detail);
      const info = bounds(a), position = a.getAttribute('position');
      expect(info.triangles).toBe(detail === 'high' ? 33 : 24);
      expect(info.minY).toBeGreaterThanOrEqual(0);
      expect(info.maxY).toBeGreaterThan(.65);
      expect(info.maxY).toBeLessThan(1.35);
      expect(info.warmest).toBeGreaterThan(1.05); expect(info.warmest).toBeLessThan(1.25); // bleached to straw, not amber
      expect(a.getAttribute('normal').count).toBe(position.count);
      expect(a.getAttribute('color').count).toBe(position.count);
      expect(Array.from(a.getAttribute('position').array)).toEqual(Array.from(b.getAttribute('position').array));
      a.dispose(); b.dispose();
    }
    const high = bounds(sharptailTuftGeometry('high')), lite = bounds(sharptailTuftGeometry('lite'));
    expect(lite.radius).toBeGreaterThan(high.radius * 1.08);
    expect(SHARPTAIL_GRASS_STYLE.garnishBunching.lite).toBeLessThan(.7);
    expect(SHARPTAIL_GRASS_STYLE.garnishBunching.lite).toBeGreaterThan(0);
    // Close enough together to read as prairie on a phone, no closer: it is most of what one draws here.
    expect(SHARPTAIL_GRASS_STYLE.tune.garnish.lite.step).toBeGreaterThan(.6);
  });

  it('keeps the shared mass triangle count while broadening the crown and bleaching its tips', () => {
    for (const sides of [5, 6, 7]) {
      const mass = sharptailMassGeometry(sides), shared = kitMassGeometry(sides);
      const info = bounds(mass), reference = bounds(shared);
      expect(info.triangles).toBe(7 * sides + 4);
      expect(info.triangles).toBe(reference.triangles);
      expect(info.minY).toBeGreaterThanOrEqual(-.06);
      expect(info.maxY).toBeGreaterThan(.85);
      expect(info.maxY).toBeLessThan(1.35);
      expect(info.radius).toBeGreaterThan(reference.radius);
      expect(info.warmest).toBeGreaterThan(1.05); expect(info.warmest).toBeLessThan(1.25); // bleached to straw, not amber
      mass.dispose(); shared.dispose();
    }
  });
});
