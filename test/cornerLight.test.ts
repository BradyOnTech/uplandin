import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { installAtmosphere } from '../src/three/atmosphere';
import { CORNER, cornerLit, installCornerLight, lightAtCorners } from '../src/three/cornerLight';
import { installDogShade } from '../src/three/dogShade';
import { installFieldConditions } from '../src/three/fieldConditions';
import { installFoliageLight } from '../src/three/foliageLight';
import { installGrade } from '../src/three/grade';
import { installGroundLight } from '../src/three/groundLight';
import { installNoiseMap, NOISE_MAP } from '../src/three/noiseMap';
import { paintedSkyShader, skyChange } from '../src/three/paintedSky';
import { shareCorners } from '../src/three/sharedCorners';
import skySource from '../src/three/subsystems/sky.ts?raw';

const fresh = () => ({ ...THREE.ShaderChunk }) as Record<string, string>;
const lib = () => Object.fromEntries(Object.entries(THREE.ShaderLib).map(([id, shader]) => [id, { uniforms: { ...shader.uniforms } }]));
/** The engine's own order, on copies. */
const patched = () => {
  const c = fresh(), l = lib();
  installGrade({} as THREE.WebGLRenderer, c, l as never); installAtmosphere(c, l); installGroundLight(c, l); installFoliageLight(c); installFieldConditions(c, l); installDogShade(c, l as never);
  return c;
};
const balanced = (glsl: string) => (glsl.match(/#if/g) ?? []).length === (glsl.match(/#endif/g) ?? []).length;

describe('light at the corners (phone tier)', () => {
  it('goes on over the field\'s other light, once, and every chunk still closes', () => {
    const c = patched(), before = { ...c };
    expect(installCornerLight(c)).toBe(true);
    const after = { ...c };
    expect(installCornerLight(c)).toBe(true); expect(c).toEqual(after);
    const changed = Object.keys(c).filter(name => c[name] !== before[name]);
    expect(changed).toEqual(expect.arrayContaining(['fog_pars_vertex', 'fog_vertex', 'fog_pars_fragment', 'tonemapping_fragment', 'colorspace_fragment', 'shadowmap_pars_fragment']));
    for (const name of changed) expect(balanced(c[name]), name).toBe(true);
    // Five shadow samples, one turn of sine and cosine between them.
    expect(c.shadowmap_pars_fragment).not.toMatch(/vogelDiskSample\( \d, 5, phi \) \* radius/);
  });

  it('changes nothing at all when the chunks are not as expected', () => {
    const c = fresh(), before = { ...c };
    expect(installCornerLight(c)).toBe(false); expect(c).toEqual(before);
  });

  it('is asked for by a material, and only once; High leaves the shader alone', () => {
    const plain = () => ({ vertexShader: 'void main() {}', fragmentShader: 'void main() {}' });
    const high = plain(); lightAtCorners(high, { plant: true }, false); expect(high).toEqual(plain());
    const phone = plain(); lightAtCorners(phone, { plant: true, level: .5, year: 'c *= .5;\n  c += .1;', glow: 'c * .2' }, true);
    for (const text of [phone.vertexShader, phone.fragmentShader]) expect(text.startsWith(`#define ${CORNER}\n`)).toBe(true);
    expect(phone.vertexShader).toContain(`#define ${CORNER}_YEAR c *= .5; c += .1;\n`);
    expect(phone.vertexShader).toContain(`#define ${CORNER}_LEVEL 0.50\n`);
    const once = { ...phone }; lightAtCorners(phone, {}, true); expect(phone).toEqual(once);
  });

  it('keeps differently lit materials in different programs', () => {
    const key = (options: Parameters<typeof cornerLit>[1]) => cornerLit(new THREE.MeshLambertMaterial(), options).customProgramCacheKey();
    expect(key({ plant: true })).not.toBe(key({ detail: true }));
  });
});

describe('shared corners', () => {
  it('draws the same triangles from fewer corners, and leaves planted copies\' own data alone', () => {
    const geometry = new THREE.PlaneGeometry(4, 4, 6, 6).toNonIndexed(), loose = geometry.getAttribute('position').clone();
    geometry.setAttribute('root', new THREE.InstancedBufferAttribute(new Float32Array(9), 3));
    shareCorners(geometry);
    const position = geometry.getAttribute('position'), index = geometry.index!;
    expect(index.count).toBe(loose.count); expect(position.count).toBe(49);
    for (let i = 0; i < index.count; i++) expect([position.getX(index.getX(i)), position.getY(index.getX(i))]).toEqual([loose.getX(i), loose.getY(i)]);
    expect(geometry.getAttribute('root').count).toBe(3);
  });

  it('leaves alone corners that differ in any way, and geometry that already shares', () => {
    const flat = new THREE.BoxGeometry().toNonIndexed(); shareCorners(flat);
    expect(flat.getAttribute('position').count).toBe(24);
    const indexed = new THREE.BoxGeometry(), index = indexed.index; expect(shareCorners(indexed).index).toBe(index);
  });
});

describe('the painted sky', () => {
  it('paints with the dome\'s own shader, in finished colour', () => {
    const shader = /const FRAG = \/\* glsl \*\/ `([\s\S]*?)`;/.exec(skySource.replaceAll('\r\n', '\n'))![1];
    const painted = paintedSkyShader(shader);
    expect(painted).toContain('uplandGradeTone(gl_FragColor.rgb, uExposure)');
    expect(painted).not.toContain('<tonemapping_fragment>');
    expect(() => paintedSkyShader('void main() {}')).toThrow();
  });

  it('tells a new hour from a slow drift from nothing', () => {
    expect(skyChange([], [1, 2])).toBe(Infinity);
    expect(skyChange([1, 200], [1, 200])).toBe(0);
    expect(skyChange([.5, 200], [.51, 200])).toBeCloseTo(.01);
    expect(skyChange([.5, 200], [.5, 300])).toBeCloseTo(.5);
  });
});

describe('the noise picture', () => {
  it('is one picture every built-in material reads', () => {
    const c = { common: '#define PI 3.14' }, l = lib() as never as Record<string, { uniforms: Record<string, THREE.IUniform> }>;
    installNoiseMap(c, l); installNoiseMap(c, l);
    expect(c.common.match(new RegExp(`#define ${NOISE_MAP}`, 'g'))).toHaveLength(1);
    const a = THREE.UniformsUtils.clone(l.lambert.uniforms).uplandNoiseMap.value, b = THREE.UniformsUtils.clone(l.standard.uniforms).uplandNoiseMap.value;
    expect(a).toBe(b); expect(a.wrapS).toBe(THREE.RepeatWrapping);
    const data = a.image.data as Uint8Array; expect(data.reduce((sum, v) => sum + v, 0) / data.length).toBeGreaterThan(120);
  });
});
