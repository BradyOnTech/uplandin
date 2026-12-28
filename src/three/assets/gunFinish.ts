import * as THREE from 'three';
import type { TodSpec } from '../palette';

/**
 * What the gun and gloves are made of. The model carries shape and a broad
 * tint (shotgun.ts); these shaders add the walnut's growth rings and pores,
 * cut checkering, the drawn grain of blued steel, the pebble of hide and the
 * twill of a field coat, all worked out from the gun's own coordinates, so
 * nothing is downloaded and no seam shows. Steel and oiled wood then mirror
 * the field's sky (`GunSky`).
 */
type Surface = 'wood' | 'steel' | 'silver' | 'hide' | 'cloth';

const COMMON = /* glsl */`
varying vec3 vGunAt;
float gfHash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gfNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gfHash(i), gfHash(i + vec3(1, 0, 0)), f.x), mix(gfHash(i + vec3(0, 1, 0)), gfHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(gfHash(i + vec3(0, 0, 1)), gfHash(i + vec3(1, 0, 1)), f.x), mix(gfHash(i + vec3(0, 1, 1)), gfHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float gfRoll(vec3 p) { return gfNoise(p) * .5 + gfNoise(p * 2.03) * .3 + gfNoise(p * 4.1) * .2; }
// Fine detail gives way to its average before it is thinner than a pixel.
float gfSeen(float period) { return 1.0 - smoothstep(.25, .7, length(fwidth(vGunAt)) / period); }
// Surface relief from a height in metres, without texture coordinates.
vec3 gfRelief(vec3 n, vec3 at, float h) {
  vec3 dx = dFdx(at), dy = dFdy(at), r1 = cross(dy, n), r2 = cross(n, dx);
  float det = dot(dx, r1); det *= faceDirection;
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - g);
}
`;

/** `albedo` edits diffuseColor.rgb, `finish` edits roughnessFactor, `relief`
 * sets `float gfHeight` in metres. */
const SURFACES: Record<Surface, { albedo: string; finish: string; relief: string }> = {
  wood: {
    albedo: /* glsl */`
  vec3 gfW = vec3(vGunAt.x * 1.25, vGunAt.y + .035, vGunAt.z * .11);
  float gfWarp = gfRoll(gfW * 34.0) * 2.6 + gfRoll(vGunAt * vec3(16.0, 16.0, 5.0)) * 2.0;
  float gfRing = length(gfW.xy + vec2(.031, -.052)) * 330.0 + gfWarp * 2.3;
  float gfLate = smoothstep(.15, .95, sin(gfRing) * .5 + .5);
  // Crotch figure: slow bands of light and dark across the length.
  float gfFigure = gfRoll(vec3(vGunAt.xy * 22.0, vGunAt.z * 13.0) + gfWarp * .7);
  float gfPore = smoothstep(.70, .92, gfNoise(vec3(vGunAt.xy * 1500.0, vGunAt.z * 95.0))) * gfSeen(.0010);
  vec3 gfHoney = vec3(1.62, 1.44, 1.20), gfSmoke = vec3(.40, .33, .29);
  diffuseColor.rgb *= mix(gfSmoke, gfHoney, clamp(.62 - gfLate * .42 + (gfFigure - .5) * 1.1, 0.0, 1.0));
  diffuseColor.rgb *= 1.0 - gfPore * .42;`,
    finish: 'roughnessFactor = clamp(roughnessFactor - .12 + gfPore * .3 + gfCut * .28, .18, 1.0);',
    // Point-pattern checkering, cut where the hands go, inside a plain border.
    relief: /* glsl */`
  float gfAround = atan(vGunAt.x, -(vGunAt.y + uGripAxis)) * .026;
  float gfGrip = smoothstep(uGrip.x, uGrip.x + .0012, vGunAt.z) * (1.0 - smoothstep(uGrip.y - .0012, uGrip.y, vGunAt.z));
  float gfFore = smoothstep(uGrip.z, uGrip.z + .0012, vGunAt.z) * (1.0 - smoothstep(uGrip.w - .0012, uGrip.w, vGunAt.z));
  gfCut = (gfGrip + gfFore) * (1.0 - smoothstep(.040, .0412, abs(gfAround))) * smoothstep(.006, .0072, abs(gfAround));
  vec2 gfLay = vec2(gfAround * 1.75 + vGunAt.z, gfAround * 1.75 - vGunAt.z) / .0040;
  vec2 gfTooth = abs(fract(gfLay) - .5) * 2.0;
  float gfHeight = -gfCut * max(smoothstep(.55, 1.0, gfTooth.x), smoothstep(.55, 1.0, gfTooth.y)) * .00060 * gfSeen(.0036);
  diffuseColor.rgb *= 1.0 - gfCut * .34;
  gfHeight -= gfPore * .00003;`,
  },
  steel: {
    albedo: /* glsl */`
  float gfTemper = gfRoll(vGunAt * vec3(38.0, 38.0, 11.0));
  // Hot blueing: blue-black with a breath of plum, thin where hands rub.
  diffuseColor.rgb *= mix(vec3(.93, .97, 1.05), vec3(1.10, 1.0, .96), gfTemper);`,
    finish: /* glsl */`
  float gfDraw = gfNoise(vec3(vGunAt.xy * 2600.0, vGunAt.z * 30.0)) * gfSeen(.0006);
  roughnessFactor = clamp(roughnessFactor + (gfDraw - .5) * .10 + (gfRoll(vGunAt * 85.0) - .5) * .16, .14, 1.0);`,
    relief: 'float gfHeight = 0.0;',
  },
  silver: {
    albedo: /* glsl */`
  // Scroll engraving, cut dark, over the flats of the action.
  vec3 gfE = vGunAt * 62.0; vec2 gfCell = vec2(gfE.z, abs(gfSide.x) > abs(gfSide.y) ? gfE.y : gfE.x);
  vec2 gfId = floor(gfCell), gfIn = fract(gfCell) - .5; float gfScroll = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(float(i), float(j)); float k = gfHash(vec3(gfId + o, 3.0));
    vec2 q = gfIn - o - (vec2(gfHash(vec3(gfId + o, 7.0)), k) - .5) * .5; float r = length(q), a = atan(q.y, q.x) * (k > .5 ? 1.0 : -1.0);
    float arm = abs(fract(a / 6.2831853 + r * 3.1) - .5) * 2.0;
    gfScroll = max(gfScroll, smoothstep(.72, .95, arm) * smoothstep(.62, .45, r) * smoothstep(.03, .09, r));
  }
  gfScroll *= gfSeen(.0030);
  diffuseColor.rgb *= 1.0 - gfScroll * .72;`,
    finish: 'roughnessFactor = clamp(roughnessFactor + gfScroll * .3 + (gfRoll(vGunAt * 90.0) - .5) * .14, .12, 1.0);',
    relief: 'float gfHeight = -gfScroll * .00022;',
  },
  hide: {
    albedo: /* glsl */`
  float gfStain = gfRoll(vGunAt * 62.0);
  diffuseColor.rgb *= .80 + .40 * gfStain;`,
    finish: 'roughnessFactor = clamp(roughnessFactor - .10 + gfStain * .22, .3, 1.0);',
    relief: /* glsl */`
  float gfPebble = gfNoise(vGunAt * 1250.0) * .6 + gfNoise(vGunAt * 2300.0) * .4;
  float gfHeight = gfPebble * .00016 * gfSeen(.0011) + gfRoll(vGunAt * 210.0) * .00055;`,
  },
  cloth: {
    albedo: /* glsl */`
  float gfFade = gfRoll(vGunAt * 24.0);
  diffuseColor.rgb *= .68 + .62 * gfFade;`,
    finish: '',
    relief: /* glsl */`
  float gfTwill = sin((gfWeave.x + gfWeave.y) * 2900.0) * .5 + .5;
  float gfHeight = gfTwill * .00012 * gfSeen(.0022);
  diffuseColor.rgb *= 1.0 - (1.0 - gfTwill) * .16 * gfSeen(.0022);`,
  },
};

export interface GripBands { stock: readonly [number, number]; fore: readonly [number, number] }

const SURFACE_OF: Record<string, Surface> = {
  Walnut: 'wood', 'Blued steel': 'steel', 'Worn steel edge': 'steel', 'Silver action': 'silver',
  'Glove leather and trim': 'hide', 'Canvas cuff': 'cloth',
};

/** Real-world responses; the model's own values suit a scene with no sky. */
const RESPONSE: Record<string, { color?: number; metalness: number; roughness: number; sky: number }> = {
  Walnut: { metalness: 0, roughness: .46, sky: .55 },
  'Blued steel': { color: 0x3a3d42, metalness: .88, roughness: .41, sky: 1.2 },
  'Worn steel edge': { color: 0x7d868b, metalness: .92, roughness: .30, sky: 1.1 },
  'Silver action': { color: 0xb9bdb6, metalness: .94, roughness: .30, sky: 1 },
  'Glove leather and trim': { color: 0xc9b9a4, metalness: 0, roughness: .70, sky: .34 },
  'Canvas cuff': { color: 0x6b5a3e, metalness: 0, roughness: .92, sky: .30 },
};

export function finishMaterial(material: THREE.MeshStandardMaterial, grip: GripBands): void {
  const surface = SURFACE_OF[material.name], response = RESPONSE[material.name];
  if (response) {
    if (response.color !== undefined) material.color.setHex(response.color);
    material.metalness = response.metalness; material.roughness = response.roughness; material.envMapIntensity = response.sky;
  }
  if (!surface) return;
  const { albedo, finish, relief } = SURFACES[surface];
  const uGrip = { value: new THREE.Vector4(grip.stock[0], grip.stock[1], grip.fore[0], grip.fore[1]) };
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uGrip = uGrip; shader.uniforms.uGripAxis = { value: .022 };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGunAt;\nvarying vec3 vGunSide;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGunAt = position; vGunSide = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vGunSide;\nuniform vec4 uGrip;\nuniform float uGripAxis;`)
      .replace('#include <normal_pars_fragment>', `#include <normal_pars_fragment>\n${COMMON.replaceAll('faceDirection', '(gl_FrontFacing ? 1.0 : -1.0)')}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 gfSide = normalize(vGunSide); vec2 gfWeave = vec2(vGunAt.z, abs(gfSide.x) > abs(gfSide.y) ? vGunAt.y : vGunAt.x); float gfCut = 0.0;
${albedo}${relief}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${finish}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = gfRelief(normal, -vViewPosition, gfHeight);');
  };
  material.customProgramCacheKey = () => `${key}|gun-finish-1-${surface}`;
  material.needsUpdate = true;
}

/** The sky the gun mirrors: the hour's own dome, low sun and lit ground,
 * drawn small and blurred by three for every roughness. */
export class GunSky {
  private target: THREE.WebGLRenderTarget | null = null;
  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  write(spec: TodSpec): THREE.Texture {
    const width = 128, height = 64, data = new Float32Array(width * height * 4);
    const top = new THREE.Color(spec.skyTop), mid = new THREE.Color(spec.skyMid), low = new THREE.Color(spec.skyHorizon);
    const land = new THREE.Color(spec.ambientGround), hot = new THREE.Color(spec.hotBand), sun = new THREE.Color(spec.sunColor), c = new THREE.Color();
    const el = THREE.MathUtils.degToRad(Math.max(2, spec.sunElevation)), az = THREE.MathUtils.degToRad(spec.sunAzimuth);
    const s = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)), d = new THREE.Vector3();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      // three's equirectangular layout: u from atan(z, x), v up from below.
      const phi = ((x + .5) / width - .5) * Math.PI * 2, theta = ((y + .5) / height - .5) * Math.PI;
      d.set(Math.cos(phi) * Math.cos(theta), Math.sin(theta), Math.sin(phi) * Math.cos(theta));
      if (d.y > 0) {
        c.copy(low).lerp(mid, THREE.MathUtils.smoothstep(d.y, 0, .3)).lerp(top, THREE.MathUtils.smoothstep(d.y, .25, 1));
        c.lerp(hot, spec.hotStrength * Math.max(0, d.x * s.x + d.z * s.z) ** 3 * (1 - THREE.MathUtils.smoothstep(d.y, 0, .35)));
      } else c.copy(land).lerp(low, .16).multiplyScalar(.62 + .2 * d.y);
      // The field's sky is painted richer than air; bare steel would show it as dye.
      const grey = .2126 * c.r + .7152 * c.g + .0722 * c.b;
      c.setRGB(grey + (c.r - grey) * .45, grey + (c.g - grey) * .45, grey + (c.b - grey) * .45);
      const lit = Math.max(0, d.dot(s));
      const glow = lit ** 900 * 60 * spec.sunIntensity + lit ** 24 * .7 * spec.sunIntensity;
      const i = (y * width + x) * 4;
      data[i] = c.r + sun.r * glow; data[i + 1] = c.g + sun.g * glow; data[i + 2] = c.b + sun.b * glow; data[i + 3] = 1;
    }
    const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
    const maker = new THREE.PMREMGenerator(this.renderer), next = maker.fromEquirectangular(map);
    maker.dispose(); map.dispose(); this.target?.dispose(); this.target = next;
    return next.texture;
  }

  dispose(): void { this.target?.dispose(); this.target = null; }
}
