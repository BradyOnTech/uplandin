import * as THREE from 'three';

/**
 * Soft noise from a small picture, on the phone tier.
 *
 * The ground's blotches, grit and drifts are all one thing: random numbers on
 * a square grid, blended smoothly between. Each was worked out from four hashes
 * a pixel, a dozen times over. The same numbers in a little repeating picture
 * take one look each, and the chip does the blending. It repeats every 256
 * cells, which no single layer of it shows.
 */
const SIDE = 256;
export const NOISE_MAP = 'UPLAND_NOISE_MAP';
const UNIFORM = 'uplandNoiseMap';
const GLSL = /* glsl */`#define ${NOISE_MAP}
uniform sampler2D ${UNIFORM};
float uplandMapNoise(vec2 p, vec2 seed) {
  vec2 i = floor(p), f = fract(p);
  return textureLod(${UNIFORM}, (i + f * f * (3.0 - 2.0 * f) + seed + .5) / ${SIDE}.0, 0.0).r;
}
`;

let map: THREE.DataTexture | null = null;
function noiseMap(): THREE.DataTexture {
  if (map) return map;
  const data = new Uint8Array(SIDE * SIDE);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 | 0; data[i] = (seed ^ seed >>> 14) >>> 24; }
  map = new THREE.DataTexture(data, SIDE, SIDE, THREE.RedFormat);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  // Built-in materials clone their uniforms; one picture serves them all.
  const only = map; map.clone = () => only;
  return map;
}

/** Runs before any material compiles; every later one can read the picture. */
export function installNoiseMap(
  chunks: Record<string, string> = THREE.ShaderChunk as unknown as Record<string, string>,
  lib: Record<string, { uniforms: Record<string, THREE.IUniform> }> = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>,
): void {
  if (!chunks.common.includes(NOISE_MAP)) chunks.common += `\n${GLSL}`;
  for (const shader of Object.values(lib)) shader.uniforms[UNIFORM] = { value: noiseMap() };
}
