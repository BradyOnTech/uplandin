import * as THREE from 'three';
import { createGeneratedGriffonHead, createGeneratedGspHead, createGeneratedSetterHead } from './generatedGspHead';
import { pasternLean, swingSolePitch, BOUND_STRIDE, createLocomotionPose, writeLocomotionPose, type GallopLead, type LocomotionGait, type FootTuple } from './locomotion';
import { createTwoBoneSolution, solveTwoBone } from './legIk';
import { SPINE_JOINTS, TAIL_JOINTS, EAR_TIP_DROP, earChain, joinLips, shareAlongChains, spineChain, tailChain, type Chain } from './generatedSpine';
import type { CoatMotion } from './generatedFollowThrough';
import type { PointStyle } from './generatedCharacter';
import { createTongue, type DogTongue } from './generatedTongue';
import { bellAnchor, CollarBell, createBellGeometry, createCollarGeometry, createCollarHardware, createCollarMaterial, createHardwareMaterial, createWebbingGeometry, fitWebbing, measureNeck, webbingWeave } from './generatedCollar';
import { createSculptedCoat } from './dogCoat';
import { BODY_DROP, loosenHair, type DogSculpt } from './dogSculpt';
import { growYoung, letDown, shorterBack, shorterReach, youthOf } from './dogYouth';
import { isGspCoatId, type GspCoatId } from './germanShorthairedPointer';
import { isEnglishSetterCoatId, type EnglishSetterCoatId } from './englishSetter';
import { griffonAppearance, griffonHash, griffonMarkerTone, isGriffonCoatId, type GriffonCoatId } from './griffon';
import { isEnglishCockerCoatId, type EnglishCockerCoatId } from './englishCocker';
import { isEnglishPointerCoatId, type EnglishPointerCoatId } from './englishPointer';
import { isVizslaCoatId, type VizslaCoatId } from './vizsla';
import { isBrittanyCoatId, type BrittanyCoatId } from './brittany';
import { featheredAppearance, smoothAppearance, type FeatheredCoatId, type SmoothCoatId } from './coatFamilies';
import { resolveCoatFor, type ModeledBreedId } from '../../game/dogCoats';

/** Coat ids are disjoint between breeds, so a coat also names its breed. */
export type GeneratedCoatId = GspCoatId | EnglishSetterCoatId | GriffonCoatId | EnglishCockerCoatId | EnglishPointerCoatId | VizslaCoatId | BrittanyCoatId;
export type GeneratedBreed = ModeledBreedId;
export function generatedBreedForCoat(coatId: GeneratedCoatId): GeneratedBreed {
  return isEnglishSetterCoatId(coatId) ? 'english-setter' : isGriffonCoatId(coatId) ? 'griffon' : isEnglishCockerCoatId(coatId) ? 'english-cocker'
    : isEnglishPointerCoatId(coatId) ? 'english-pointer' : isVizslaCoatId(coatId) ? 'vizsla' : isBrittanyCoatId(coatId) ? 'american-brittany' : 'gsp';
}
/** How big each breed stands beside the rig it is posed on, a GSP's; a cocker is the same dog's bones made small, under a larger head. */
export const GENERATED_SIZE: Record<GeneratedBreed, number> = { gsp: 1, 'english-setter': 1, griffon: 1, 'english-cocker': .74, 'english-pointer': 1.03, vizsla: .95, 'american-brittany': .82 };
/** The length of the body behind the ribs beside the rig's own: `back` in tools3d/assets/dogs/build_dogs.py. A Brittany is the shortest coupled, a setter the longest. */
const COUPLING: Record<GeneratedBreed, number> = { gsp: .915, 'english-setter': .96, griffon: .945, 'english-cocker': .935, 'english-pointer': .93, vizsla: .91, 'american-brittany': .885 };
/** From the root of the tail to its tip (m): `tail_path` in the same file. Only the setter and the pointer keep theirs whole. */
const TAIL_LENGTH: Record<GeneratedBreed, number> = { gsp: .25, 'english-setter': .42, griffon: .265, 'english-cocker': .165, 'english-pointer': .412, vizsla: .292, 'american-brittany': .112 };
/** How high the tail stands on point (rad): a flag near twelve o'clock on the setter and the pointer, a firm docked tail nearer the topline on the rest. */
const POINT_TAIL: Record<GeneratedBreed, number> = { gsp: .20, 'english-setter': 1.2, griffon: .08, 'english-cocker': .3, 'english-pointer': 1.30, vizsla: .34, 'american-brittany': .42 };
const COCKER_HEAD = 1.13;
export function isGeneratedCoatId(value: string | null | undefined): value is GeneratedCoatId {
  return isGspCoatId(value) || isEnglishSetterCoatId(value) || isGriffonCoatId(value) || isEnglishCockerCoatId(value)
    || isEnglishPointerCoatId(value) || isVizslaCoatId(value) || isBrittanyCoatId(value);
}
/** A coat of this breed's model: the requested one if it belongs, else the default. */
export function generatedCoatFor(breed: GeneratedBreed, coatId: string | null | undefined): GeneratedCoatId {
  return resolveCoatFor(breed, coatId) as GeneratedCoatId;
}

/** Authored in metres, +Z nose. Geometry is generated once, never per frame. */
type Ring = readonly [x: number, y: number, z: number, width: number, height: number, underside?: number];
type Point = readonly [number, number, number];
export const GENERATED_STRIDE_SCALE: Record<LocomotionGait,number> = {walk:.72,trot:.95,canter:.95,gallop:1,bound:1};
/** Metres per cycle; a bound's stride is set per leap (this is its reference). */
export const GENERATED_STRIDE: Record<LocomotionGait,number> = {walk:.72*.72,trot:.94*.95,canter:1.38*.95,gallop:1.9,bound:BOUND_STRIDE};
/** Transverse gallop touchdowns (FL, FR, HL, HR) with the -x fore and hind
 * leading ('left' in the shared sampler's naming), and its mirror. */
const GENERATED_GALLOP_TOUCHDOWN: Record<GallopLead, FootTuple<number>> = { left: [.58,.50,.08,0], right: [.50,.58,0,.08] };
const WHITE = 0xd1cdc1, LIVER = 0x51382e;
/** Head-relative grip: the mandible moves around it, never drives the bird. */
export const GENERATED_MOUTH_GRIP: Point = [0, -.065, .125];

/** Coat coordinates stay in the bind pose so pigment follows the skin. */
function applyGspCoat(material: THREE.MeshLambertMaterial, coatId: SmoothCoatId): void {
  const appearance = smoothAppearance(coatId);
  material.onBeforeCompile = shader => {
    withCoatLighting(shader);
    shader.uniforms.gspWhite = { value: new THREE.Color(coatId === 'liver-white' ? WHITE : appearance.ground) };
    shader.uniforms.gspLiver = { value: new THREE.Color(coatId === 'liver-white' ? LIVER : appearance.primary) };
    shader.uniforms.gspRoan = { value: appearance.pattern === 'roan' ? 1 : 0 };
    shader.uniforms.gspSolid = { value: appearance.pattern === 'solid' ? 1 : 0 };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vGspBindPosition;
varying float vGspWhiteSurface;`).replace('#include <begin_vertex>', `#include <begin_vertex>
vGspBindPosition = position;
vGspWhiteSurface = step(0.25, min(color.r, min(color.g, color.b)));`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vGspBindPosition;
varying float vGspWhiteSurface;
uniform vec3 gspWhite;
uniform vec3 gspLiver;
uniform float gspRoan;
uniform float gspSolid;
float gspIsland(vec3 point, vec3 center, vec3 radius) {
  vec3 p = (point - center) / radius;
  float edge = length(p) + 0.075 * sin(point.z * 53.0 + point.y * 31.0)
    + 0.045 * sin(point.x * 91.0 - point.y * 61.0);
  return 1.0 - smoothstep(0.96, 1.025, edge);
}
float gspHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}`).replace('#include <color_fragment>', `#include <color_fragment>
if (vGspWhiteSurface > 0.5) {
  vec3 p = vGspBindPosition;
  float liverArea = max(gspIsland(p, vec3(-0.085, 0.55, 0.125), vec3(0.15, 0.155, 0.175)),
    gspIsland(p, vec3(0.105, 0.57, -0.31), vec3(0.16, 0.13, 0.14)));
  liverArea = max(liverArea, gspIsland(p, vec3(0.095, 0.555, 0.24), vec3(0.115, 0.115, 0.10)));
  // Sparse, small ticking breaks up the white without a noisy roan texture.
  vec3 cell = floor(p * 91.0);
  float choice = gspHash(cell);
  vec3 center = vec3(gspHash(cell + 3.1), gspHash(cell + 7.7), gspHash(cell + 11.3));
  float spot = (1.0 - smoothstep(0.10, 0.23, length(fract(p * 91.0) - center))) * step(mix(0.76, 0.32, gspRoan), choice);
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  spot *= 1.0 - smoothstep(0.0025, 0.009, footprint);
  float underside = 1.0 - smoothstep(0.26, 0.56, p.y);
  vec3 cleanCoat = gspWhite * (1.0 - underside * 0.025);
  diffuseColor.rgb = mix(cleanCoat, gspLiver, max(gspSolid, max(liverArea, spot * mix(0.70, 0.92, gspRoan))));
}`);
  };
  material.customProgramCacheKey = () => 'generated-gsp-bind-coat-v4';
}

/**
 * Belton coat for the smooth English Setter. White ground carries fine,
 * dense flecking that resolves to an even tint at field distance rather than
 * shimmering, plus a few soft patches and optional tricolour tan points.
 */
function applySetterCoat(material: THREE.MeshLambertMaterial, coatId: FeatheredCoatId, faceted = false): void {
  const a = featheredAppearance(coatId);
  material.onBeforeCompile = shader => {
    withCoatLighting(shader);
    shader.uniforms.setterGround = { value: new THREE.Color(a.ground).lerp(new THREE.Color(0xe2dccf), .20) };
    shader.uniforms.setterPrimary = { value: new THREE.Color(a.primary) };
    shader.uniforms.setterTan = { value: new THREE.Color(a.tanPoint ?? a.primary) };
    shader.uniforms.setterTanAmount = { value: a.tanPoint === undefined ? 0 : 1 };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vSetterBindPosition;
varying float vSetterCoatSurface;`).replace('#include <begin_vertex>', `#include <begin_vertex>
vSetterBindPosition = position;
vSetterCoatSurface = step(0.25, min(color.r, min(color.g, color.b)));`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vSetterBindPosition;
varying float vSetterCoatSurface;
uniform vec3 setterGround;
uniform vec3 setterPrimary;
uniform vec3 setterTan;
uniform float setterTanAmount;
float setterIsland(vec3 point, vec3 center, vec3 radius) {
  vec3 p = (point - center) / radius;
  float edge = length(p) + 0.09 * sin(point.z * 61.0 + point.y * 37.0) + 0.05 * sin(point.x * 83.0 - point.y * 57.0);
  return 1.0 - smoothstep(0.95, 1.03, edge);
}
float setterHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}`).replace('#include <color_fragment>', `#include <color_fragment>
if (vSetterCoatSurface > 0.5) {
  vec3 p = vSetterBindPosition;
  // A soft patch behind the ears, continuous with the coloured hood. Two
  // broad belton drifts over the loin and forequarter gather denser ticking
  // and a faint warm cast so the white body never reads as a flat cylinder,
  // without painting a solid saddle patch over the belton ground.
  float markPatch = setterIsland(p, vec3(0.0, 0.665, 0.425), vec3(0.07, 0.055, 0.055));
  float bodyDrift = max(
    setterIsland(p, vec3(0.12, 0.56, -0.17), vec3(0.10, 0.105, 0.19)),
    setterIsland(p, vec3(-0.10, 0.55, 0.035), vec3(0.095, 0.09, 0.16)));
  // Belton flecking: many small ticks, denser down the legs and muzzle.
  vec3 cell = floor(p * SETTER_FLECK_SCALE);
  float choice = setterHash(cell);
  vec3 center = vec3(setterHash(cell + 3.1), setterHash(cell + 7.7), setterHash(cell + 11.3)) * 0.7 + 0.15;
  float legs = 1.0 - smoothstep(0.18, 0.34, p.y);
  // Low-frequency clustering: belton ticking gathers in drifts, not an even grid.
  float drift = 0.5 + 0.5 * sin(p.z * 23.0 + sin(p.y * 17.0) * 2.0) * sin(p.y * 29.0 - p.x * 21.0);
  float density = mix(SETTER_FLECK_DENSITY + bodyDrift * 0.24, SETTER_FLECK_DENSITY - 0.10, legs) + (0.5 - drift) * 0.34;
  vec3 offset = fract(p * SETTER_FLECK_SCALE) - center;
  #ifdef SETTER_FACETED
  // Faceted coat: crisp diamond flecks, the way the sculpted dog was painted.
  float tick = (1.0 - step(0.2, abs(offset.x) + abs(offset.y) + abs(offset.z) * 0.6)) * step(density, choice);
  #else
  float tick = (1.0 - smoothstep(0.12, 0.26, length(offset))) * step(density, choice);
  #endif
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  float resolve = 1.0 - smoothstep(0.002, 0.008, footprint);
  // Beyond the resolving distance the ticks average to a light roan tint.
  float coverage = mix(0.16 + bodyDrift * 0.22, 0.24, legs);
  float fleck = mix(coverage, tick * 0.88, resolve);
  float underside = 1.0 - smoothstep(0.26, 0.56, p.y);
  vec3 ground = mix(setterGround * (1.0 - underside * 0.03), setterPrimary, bodyDrift * 0.10);
  vec3 coat = mix(ground, setterPrimary, max(markPatch * 0.82, fleck));
  // Tan points shade in gradually over the pasterns and feet.
  float tanLegs = setterTanAmount * (1.0 - smoothstep(0.03, 0.15, p.y));
  diffuseColor.rgb = mix(coat, setterTan * 0.9, tanLegs * 0.62);
}`);
  };
  material.defines = { ...material.defines, SETTER_FLECK_SCALE: faceted ? '40.0' : '104.0', SETTER_FLECK_DENSITY: faceted ? '0.62' : '0.62',
    ...(faceted ? { SETTER_FACETED: '' } : {}) };
  material.customProgramCacheKey = () => `generated-setter-bind-coat-v5${faceted ? '-faceted' : ''}`;
}

/**
 * Steel gray with brown markings for the Griffon. Brown runs back from the
 * brown head over the nape, lies in a saddle over the back and at the tail
 * set, with a patch on the near shoulder. Everywhere else the harsh coat is
 * grizzled: each facet is its own lock of hair, a shade darker or lighter
 * steel gray and now and then brown-gray (the coat marker carries its tone),
 * with short wiry strokes of pale and brown hair inside the facets close up.
 * The beard, moustache and lower legs are a little browner.
 */
function applyGriffonCoat(material: THREE.MeshLambertMaterial, coatId: GriffonCoatId, faceted = false): void {
  const a = griffonAppearance(coatId);
  material.onBeforeCompile = shader => {
    withCoatLighting(shader);
    shader.uniforms.griffonGray = { value: new THREE.Color(a.ground) };
    shader.uniforms.griffonPale = { value: new THREE.Color(a.grizzle) };
    shader.uniforms.griffonBrown = { value: new THREE.Color(a.primary) };
    shader.uniforms.griffonBrownDeep = { value: new THREE.Color(a.primaryDeep) };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vGriffonBindPosition;
varying float vGriffonCoatSurface;
varying float vGriffonTone;`).replace('#include <begin_vertex>', `#include <begin_vertex>
vGriffonBindPosition = position;
vGriffonCoatSurface = step(0.25, min(color.r, min(color.g, color.b)));
vGriffonTone = color.r;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vGriffonBindPosition;
varying float vGriffonCoatSurface;
varying float vGriffonTone;
uniform vec3 griffonGray;
uniform vec3 griffonPale;
uniform vec3 griffonBrown;
uniform vec3 griffonBrownDeep;
float griffonIsland(vec3 point, vec3 center, vec3 radius) {
  vec3 p = (point - center) / radius;
  float edge = length(p) + 0.11 * sin(point.z * 57.0 + point.y * 33.0) + 0.06 * sin(point.x * 89.0 - point.y * 63.0);
  return 1.0 - smoothstep(0.95, 1.03, edge);
}
float griffonHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}`).replace('#include <color_fragment>', `#include <color_fragment>
if (vGriffonCoatSurface > 0.5) {
  vec3 p = vGriffonBindPosition;
  // The facet's own lock of hair, carried in the marker's brightness.
  float lock = clamp((vGriffonTone - GRIFFON_TONE_LOW) / GRIFFON_TONE_SPAN, 0.0, 1.0);
  float marks = max(griffonIsland(p, vec3(0.0, 0.715, 0.295), vec3(0.064, 0.072, 0.085)),
    griffonIsland(p, vec3(0.0, 0.645, -0.12), vec3(0.115, 0.075, 0.165)));
  marks = max(marks, griffonIsland(p, vec3(0.0, 0.6, -0.335), vec3(0.095, 0.075, 0.085)));
  marks = max(marks, griffonIsland(p, vec3(-0.1, 0.55, 0.165), vec3(0.052, 0.07, 0.07)));
  // Wiry strokes, longer down the hair's fall than across it.
  vec3 q = p * vec3(GRIFFON_STROKE_SCALE, GRIFFON_STROKE_SCALE * 0.5, GRIFFON_STROKE_SCALE);
  vec3 cell = floor(q);
  float pick = griffonHash(cell);
  vec3 offset = fract(q) - (vec3(griffonHash(cell + 3.1), griffonHash(cell + 7.7), griffonHash(cell + 11.3)) * 0.6 + 0.2);
  #ifdef GRIFFON_FACETED
  float stroke = 1.0 - step(0.24, abs(offset.x) + abs(offset.y) * 0.45 + abs(offset.z));
  #else
  float stroke = 1.0 - smoothstep(0.13, 0.25, length(offset * vec3(1.0, 0.45, 1.0)));
  #endif
  float footprint = max(length(dFdx(p)), length(dFdy(p)));
  // Strokes only where they resolve; farther off the locks carry the grizzle.
  float resolve = 1.0 - smoothstep(0.002, 0.008, footprint);
  float pale = stroke * step(0.6, pick) * resolve;
  float dark = stroke * step(pick, 0.2) * resolve;
  // Steel grays, darker and lighter lock by lock, and now and then a
  // brown-gray one.
  vec3 grizzle = mix(griffonGray * 0.9, mix(griffonGray, griffonPale, 0.3), lock);
  grizzle = mix(grizzle, mix(griffonGray, griffonBrown, 0.5), step(lock, 0.13));
  grizzle = mix(grizzle, griffonPale, pale * 0.45);
  grizzle = mix(grizzle, griffonBrownDeep, dark * 0.5);
  // The grizzle browns a little down the legs to the feet, and in the
  // furnishings of the face.
  float legs = 1.0 - smoothstep(0.1, 0.3, p.y);
  float face = smoothstep(0.4, 0.43, p.z);
  grizzle = mix(grizzle, griffonBrown, max(legs * 0.22, face * 0.3));
  vec3 brown = mix(griffonBrownDeep, griffonBrown, 0.55 + 0.45 * lock);
  brown = mix(brown, griffonBrownDeep, dark * 0.4);
  float underside = 1.0 - smoothstep(0.26, 0.56, p.y);
  diffuseColor.rgb = mix(grizzle * (1.0 - underside * 0.04), brown, marks);
}`);
  };
  // The marker's red channel at the darkest and lightest lock, as stored (linear).
  const red = (tone: number) => new THREE.Color(griffonMarkerTone(WHITE, tone)).r;
  material.defines = { ...material.defines, GRIFFON_STROKE_SCALE: faceted ? '56.0' : '112.0',
    GRIFFON_TONE_LOW: red(0).toFixed(5), GRIFFON_TONE_SPAN: (red(1) - red(0)).toFixed(5), ...(faceted ? { GRIFFON_FACETED: '' } : {}) };
  material.customProgramCacheKey = () => `generated-griffon-bind-coat-v2${faceted ? '-faceted' : ''}`;
}

/** Shared smooth-coat lighting: baked occlusion and a soft sky rim. */
function withCoatLighting(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
attribute float occlusion;
varying float vCoatOcclusion;`).replace('#include <begin_vertex>', `#include <begin_vertex>
vCoatOcclusion = occlusion;`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying float vCoatOcclusion;`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
diffuseColor.rgb *= vCoatOcclusion;
// A thin, soft rim separates the silhouette from grass and sky without
// reading as a glossy highlight. Strongest on the lit, sky-facing coat.
float coatRim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
totalEmissiveRadiance += diffuseColor.rgb * coatRim * (0.16 + 0.1 * clamp(normal.y, 0.0, 1.0)) * vCoatOcclusion;`);
}

/** Loin skin weight: the ribcage holds to its last rib, the croup and the
 * hips follow the pelvis, and the flank between them shares the bend. */
function loinSkinBlend(p: THREE.Vector3): number {
  return THREE.MathUtils.smoothstep(-p.z, .07, .20);
}

/**
 * Neck skin weight: keep the sternum on the chest while the throat above it
 * follows the cervical column. The nape begins turning above the shoulder;
 * the upper throat reaches full neck weight before meeting the head.
 */
function neckSkinBlend(p: THREE.Vector3, drop = 0): number {
  const nape = THREE.MathUtils.smoothstep(p.z, .2, .33) * THREE.MathUtils.smoothstep(p.y + drop, .5, .68);
  const throat = THREE.MathUtils.smoothstep(p.z, .25, .345);
  return Math.max(nape, throat);
}

class Surface {
  private positions: number[] = [];
  private colors: number[] = [];
  constructor(private sides: number) {}
  loft(rings: readonly Ring[], color: number | ((p: THREE.Vector3) => number), axis: 'z' | 'y' = 'z'): void {
    const vertices = rings.map(([x, y, z, w, h, underside = h]) => Array.from({ length: this.sides }, (_, i) => {
      const a = i * Math.PI * 2 / this.sides;
      const height = Math.sin(a) < 0 ? underside : h;
      return new THREE.Vector3(x + Math.cos(a) * w, y + (axis === 'z' ? Math.sin(a) * height : 0), z + (axis === 'y' ? -Math.sin(a) * height : 0));
    }));
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
      const center = a.clone().add(b).add(c).multiplyScalar(1 / 3);
      const shade = new THREE.Color(typeof color === 'number' ? color : color(center));
      for (const v of [a, b, c]) { this.positions.push(v.x, v.y, v.z); this.colors.push(shade.r, shade.g, shade.b); }
    };
    for (let r = 1; r < rings.length; r++) for (let i = 0; i < this.sides; i++) {
      const j = (i + 1) % this.sides;
      tri(vertices[r - 1][i], vertices[r - 1][j], vertices[r][i]);
      tri(vertices[r - 1][j], vertices[r][j], vertices[r][i]);
    }
    for (let i = 0; i < this.sides; i++) {
      const j = (i + 1) % this.sides;
      tri(vertices[0][j], vertices[0][i], new THREE.Vector3(...rings[0].slice(0, 3) as [number, number, number]));
      const last = rings.length - 1;
      tri(vertices[last][i], vertices[last][j], new THREE.Vector3(...rings[last].slice(0, 3) as [number, number, number]));
    }
  }
  geometry(softness = 0): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.computeVertexNormals();
    if (softness > 0) {
      // Blend lighting across duplicated loft vertices without changing the
      // faceted silhouette or introducing extra geometry/materials.
      const normal = g.getAttribute('normal');
      const sums = new Map<string, THREE.Vector3>();
      const keys = this.positions.reduce<string[]>((result, _, i) => {
        if (i % 3 === 0) result.push(this.positions.slice(i, i + 3).map(v => v.toFixed(6)).join(','));
        return result;
      }, []);
      keys.forEach((key, i) => {
        const sum = sums.get(key) ?? new THREE.Vector3();
        sum.add(new THREE.Vector3().fromBufferAttribute(normal, i)); sums.set(key, sum);
      });
      for (const sum of sums.values()) sum.normalize();
      const blended = new THREE.Vector3();
      keys.forEach((key, i) => {
        blended.fromBufferAttribute(normal, i).lerp(sums.get(key)!, softness).normalize();
        normal.setXYZ(i, blended.x, blended.y, blended.z);
      });
    }
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

export type GeneratedLook = 'smooth' | 'faceted';

/** The breed's own picture of a point: the left forepaw up, tail and nose where the breed carries them. */
const CLASSIC_POINT = { paw: 0, tail: 0, nose: 0 } as const;

export function createGeneratedGsp(detail: 'high' | 'lite' = 'high', live = false, coatId: GeneratedCoatId = 'liver-white', look: GeneratedLook = 'smooth', grown = 1) {
  // The faceted look keeps every loft triangle flat, with fewer, broader
  // planes: the sculpted low-poly dog on the same skinned rig and motion.
  const faceted = look === 'faceted';
  const sides = detail === 'high' ? (faceted ? 8 : 10) : 6;
  const breed = generatedBreedForCoat(coatId), cocker = breed === 'english-cocker', griffon = breed === 'griffon';
  // Until its own sculpt arrives a cocker or a Brittany borrows the setter's plain body, and a pointer or a Vizsla the shorthair's.
  const stub = cocker || breed === 'american-brittany', setter = breed === 'english-setter' || stub;
  const root = new THREE.Group(); root.name = `generated-${breed}`;
  const label = setter ? featheredAppearance(coatId as FeatheredCoatId).label
    : griffon ? griffonAppearance(coatId as GriffonCoatId).label : smoothAppearance(coatId as SmoothCoatId).label;
  root.userData.coatId = coatId; root.userData.coatLabel = label; root.userData.breedId = breed; root.userData.look = look;
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (faceted) material.flatShading = true;
  // Coat surfaces carry the marker. The Griffon's carries each facet's own
  // lock of hair in its brightness (griffon.ts); the other coats are even.
  const coat: number | ((p: THREE.Vector3) => number) = griffon ? p => griffonMarkerTone(WHITE, griffonHash(p.x, p.y, p.z)) : WHITE;
  // A few hairs of grizzled brown, darker than the coat marker so they keep
  // their own colour: the Griffon's eyebrows.
  const brow = (p: THREE.Vector3) => [0x958979, 0x837767, 0x726656][Math.floor(griffonHash(p.z, p.y, p.x) * 3)];
  if (setter) applySetterCoat(material, coatId as FeatheredCoatId, faceted);
  else if (griffon) applyGriffonCoat(material, coatId as GriffonCoatId, faceted);
  else applyGspCoat(material, coatId as SmoothCoatId);
  const geometries: THREE.BufferGeometry[] = [];
  const joints: Record<string, THREE.Bone> = {};
  const joint = (name: string, parent: THREE.Object3D, position: Point) => {
    const group = new THREE.Bone(); group.name = name; group.position.set(...position); parent.add(group); joints[name] = group; return group;
  };
  const surface = (parent: THREE.Object3D, author: (s: Surface) => void, softness = 0, ringSides = sides) => {
    const s = new Surface(ringSides); author(s); const geometry = s.geometry(faceted ? 0 : softness); geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };
  // A cocker's body is let down between shorter legs; the bones above them are the same.
  const youth = youthOf(grown), drop = BODY_DROP[breed] + (youth?.drop ?? 0);
  const body = joint('body', root, [0, -drop, 0]);
  // Behind the ribcage the trunk is compressed toward a square outline: a
  // GSP is barely longer than tall, a setter a little longer, and a Griffon
  // slightly longer than tall, with a moderate tuck-up.
  const grownRear = (z: number) => z < -.05 ? -.05 + (z + .05) * COUPLING[breed] : z, rear = (z: number) => shorterBack(grownRear(z), youth?.back ?? 1);
  // The back: the hindquarters hang from the ribcage by a chain that runs
  // where the backbone does, so a bend rounds the whole loin instead of
  // folding at one hinge. It carries the gallop's gather and stretch, the
  // walk's hip sway and the turn's curve. At rest every link is the identity,
  // so the bind pose is unchanged.
  const after = (name: 'spine' | 'loin' | 'pelvis', from?: 'spine' | 'loin'): Point => SPINE_JOINTS[name].map((v, i) => v - (from ? SPINE_JOINTS[from][i] : 0)) as unknown as Point;
  const spine = joint('spine', body, after('spine')), loin = joint('loin', spine, after('loin', 'spine'));
  const pelvis = joint('pelvis', loin, after('pelvis', 'loin'));
  /** A point authored in body space, expressed under the pelvis. */
  const underPelvis = (point: Point): Point => [point[0] - SPINE_JOINTS.pelvis[0], point[1] - SPINE_JOINTS.pelvis[1], point[2] - SPINE_JOINTS.pelvis[2]];
  const tuck = setter ? .089 : griffon ? .086 : .079;
  // The neck grows gently up toward the head so the throat stays full at
  // the collar and meets the skull without a pinched stalk. The Griffon's
  // rough coat stands off a little more.
  const neckGrow = setter ? [1.03, 1.07, 1.11, 1.15, 1.16, 1.13]
    : griffon ? [1.09, 1.13, 1.17, 1.21, 1.22, 1.18]
      : [1.10, 1.15, 1.20, 1.26, 1.28, 1.26];
  const torsoMesh = surface(body, s => s.loft(([
    // A continuous ribcage tapers into a tucked loin, a short sloping croup
    // and a high tail set; the withers are the top of the outline.
    [0,.522,-.39,.040,.064,.062], [0,.526,-.355,.070,.086,.088], [0,.532,-.30,.093,.096,.104],
    [0,.546,-.23,.090,.086,.100], [0,.552,-.16,.082,.086,tuck], [0,.536,-.08,.093,.105,.108],
    [0,.52,0,.112,.13,.14], [0,.512,.08,.121,.143,.162], [0,.516,.16,.12,.152,.172],
  ] as Ring[]).map(([x, y, z, w, h, u], i) => {
    // A harsh coat breaks the clean outline a little, ring by ring.
    const rough = griffon ? (k: number) => 1 + .04 * Math.sin(i * 12.9898 + k * 78.233) : () => 1;
    let W = w, H = h, U = u ?? h, Y = y;
    if (setter) {
      // Lighter, longer barrel: clean tuck behind the ribcage and a deeper
      // forechest where the setter carries its weight on point.
      W *= .955; H *= .99;
      U *= z > -.05 ? 1.05 : z > -.22 ? .958 : 1.015;
    } else if (griffon) {
      // Stockier, broader barrel and a deeper sternum under the rough coat.
      W *= 1.055; H *= 1.02; U *= 1.045; Y -= .003;
    }
    return [x, Y, rear(z), W * rough(1), H * rough(2), U * rough(3)] as Ring;
  }).concat([
    [0,.531,.23,.099,.132,.173], [0,.55,.25,.092,.12,.15],
    // A clean, slightly arched neck carries the head well above the withers.
    ...([[0,.59,.268,.082,.098,.13], [0,.63,.29,.068,.08,.09],
    [0,.662,.312,.057,.063,.062], [0,.69,.335,.048,.05,.052],
    [0,.703,.357,.042,.04,.045], [0,.707,.375,.037,.034,.038]] as Ring[]).map(([x, y, z, w, h, u], i) => {
      const k = neckGrow[i];
      return [x, y, z, w * k, h * k, (u ?? h) * k] as Ring;
    }),
  ]), coat), .88);
  const neck = joint('neck', body, [0,.51,.245]);
  torsoMesh.userData.neckJoint = neck;
  const head = joint('head', neck, [0,.19,.105]);
  if (cocker) head.scale.setScalar(COCKER_HEAD);
  // A modest uniform head grown about the mouth socket keeps the carry grip
  // fixed while giving the skull, nose and jaw more presence on the body.
  const gripPivot = new THREE.Vector3(...GENERATED_MOUTH_GRIP);
  const headGrow = 1.15;
  const growHeadPoint = (p: Point): Point => [
    gripPivot.x + (p[0] - gripPivot.x) * headGrow,
    gripPivot.y + (p[1] - gripPivot.y) * headGrow,
    gripPivot.z + (p[2] - gripPivot.z) * headGrow,
  ];
  const growHeadMesh = (mesh: THREE.Mesh) => {
    mesh.scale.setScalar(headGrow);
    mesh.position.copy(gripPivot).multiplyScalar(1 - headGrow);
    return mesh;
  };
  const jaw = joint('jaw', head, growHeadPoint([0,-.027,.026]));
  const leftEar = joint('ear-left', head, growHeadPoint([-.052,.019,-.012]));
  const rightEar = joint('ear-right', head, growHeadPoint([.052,.019,-.012]));
  // The lower half of each ear flops after the upper.
  joint('ear-left-tip', leftEar, [0, -EAR_TIP_DROP, 0]); joint('ear-right-tip', rightEar, [0, -EAR_TIP_DROP, 0]);
  // The faceted head uses the coarser authored surface: broader planes that
  // match the body's.
  const headDetail = faceted ? 'lite' : detail;
  const headGeometry = setter ? createGeneratedSetterHead(headDetail, coatId as FeatheredCoatId, faceted)
    : griffon ? createGeneratedGriffonHead(headDetail, coatId as GriffonCoatId, faceted)
    : createGeneratedGspHead(headDetail, coatId as SmoothCoatId, faceted);
  // The hanging ear leather turns out from its attachment a little so the
  // collar band sits cleanly under the ears instead of clipping through the
  // leather in three-quarter and close views. Rigid turn, no extra geometry.
  {
    const earSplay = .38;
    const position = headGeometry.getAttribute('position'), normal = headGeometry.getAttribute('normal');
    const owner = headGeometry.getAttribute('headBone');
    for (let i = 0; i < position.count; i++) {
      const side = owner.getX(i) === 3 ? 1 : owner.getX(i) === 2 ? -1 : 0;
      if (!side) continue;
      const px = side * .052, py = .019, angle = side * earSplay;
      const c = Math.cos(angle), s = Math.sin(angle);
      const dx = position.getX(i) - px, dy = position.getY(i) - py;
      position.setXY(i, px + c * dx - s * dy, py + s * dx + c * dy);
      const nx = normal.getX(i), ny = normal.getY(i);
      normal.setXY(i, c * nx - s * ny, s * nx + c * ny);
    }
    position.needsUpdate = true; normal.needsUpdate = true;
  }
  geometries.push(headGeometry);
  const headMesh = growHeadMesh(new THREE.Mesh(headGeometry, material));
  headMesh.castShadow = true; headMesh.receiveShadow = true;
  headMesh.userData.headSkinJoints = [head, jaw, leftEar, rightEar];
  head.add(headMesh);
  const tail = joint('tail', pelvis, underPelvis([0,.576,rear(-.366)]));
  // Three more links let the tail whip and follow through (generatedFollowThrough.ts).
  const tailLength = TAIL_LENGTH[breed];
  TAIL_JOINTS.slice(1).forEach((name, i) => joint(name, joints[TAIL_JOINTS[i]], [0, [.006, .006, .002][i], -tailLength / 4]));
  if (stub) {
    const k = tailLength / .165;
    surface(tail, s => s.loft([[0,.012,-.17*k,.008,.009],[0,.010,-.12*k,.014,.015,.030],[0,.004,-.06*k,.018,.019,.028],[0,0,0,.022,.024]], coat), .8);
  } else if (setter) {
    // A long, tapering setter tail carried near the topline. Its underside
    // carries a layered flag of feathering that is longest through the middle
    // third and sweeps a little back from the curved shaft.
    surface(tail, s => s.loft([[0,.011,-.425,.0025,.0025,.006],[0,.017,-.385,.0045,.0045,.026],[0,.018,-.325,.0065,.0065,.052],
      [0,.014,-.255,.0085,.0085,.068],[0,.008,-.18,.0105,.0105,.060],[0,.002,-.105,.0125,.0125,.044],
      [0,-.001,-.045,.0155,.0165,.024],[0,0,0,.020,.022,.022]], WHITE), .85);
  } else if (griffon) {
    // Docked by about a third, and as rough as the coat: thicker and blunt.
    surface(tail, s => s.loft([[0,.018,-.27,.008,.009],[0,.022,-.226,.013,.014],[0,.016,-.14,.017,.018],[0,.007,-.06,.021,.022],[0,0,0,.024,.026]], coat), .8);
  } else {
    const k = tailLength / .25;
    surface(tail, s => s.loft([[0,.017,-.25*k,.005,.006],[0,.02,-.205*k,.009,.01],[0,.014,-.125*k,.014,.015],[0,.006,-.055*k,.019,.02],[0,0,0,.022,.024]], WHITE), .8);
  }
  // Hanging hair: thin vertical blades with a scalloped lower edge read as
  // hair, not bulk. Each path point is [x, y, z, hang] in the parent's frame.
  const fringe = (parent: THREE.Object3D, path: readonly (readonly [number, number, number, number])[], x: number, thickness: number, top = .012) => {
    const rings: Ring[] = [];
    for (let k = 0; k < path.length - 1; k++) for (let j = 0; j < 2; j++) {
      const u = j / 2, a = path[k], b = path[k + 1], i = k * 2 + j;
      const hang = THREE.MathUtils.lerp(a[3], b[3], u) * (i % 2 ? .88 : 1.05);
      rings.push([x + THREE.MathUtils.lerp(a[0], b[0], u), THREE.MathUtils.lerp(a[1], b[1], u), THREE.MathUtils.lerp(a[2], b[2], u), thickness, top, hang]);
    }
    const last = path[path.length - 1]; rings.push([x + last[0], last[1], last[2], thickness, top, last[3]]);
    // A diamond cross-section is enough for a thin hanging blade.
    surface(parent, s => s.loft(rings, coat), .55, 4);
  };
  // Layered tail feathering: a long central plume and two shorter side
  // streamers make the setter flag and the Griffon's rough scut read as hair
  // rather than a single machined cone. All belong to the same one skin.
  if (setter && !stub) {
    const plume = (x: number, drop: number, thickness: number) => fringe(tail, [
      [0, -.012, -.372, .010], [0, -.008, -.312, .052 + drop * .35],
      [0, -.004, -.245, .084 + drop], [0, -.002, -.175, .091 + drop],
      [0, 0, -.105, .068 + drop * .7], [0, .002, -.045, .030],
    ], x, thickness);
    plume(0, .012, .026); plume(-.016, .002, .013); plume(.016, .002, .013);
  } else if (griffon) {
    fringe(tail, [[0, .004, -.22, .008], [0, .004, -.16, .028], [0, .001, -.10, .035], [0, 0, -.05, .020]], 0, .022);
  }
  if (setter) {
    // Brisket feathering hangs below the sternum between the elbows, and a
    // light fringe follows each side of the belly toward the flank.
    fringe(body, [[0,.43,-.04,.012],[0,.395,.03,.036],[0,.372,.09,.050],[0,.364,.15,.055],[0,.37,.2,.042],[0,.39,.235,.021],[0,.43,.262,.009]], 0, .032);
    for (const side of [-1, 1]) fringe(body, [[0,.478,rear(-.20),.014],[0,.462,rear(-.14),.032],[0,.438,rear(-.07),.046],[0,.414,0,.052],[0,.394,.06,.039],[0,.386,.10,.014]], side * .042, .012);
  }
  if (griffon) {
    // The harsh coat leaves a short, ragged edge under the chest, not a
    // setter's feathering.
    fringe(body, [[0,.43,-.04,.006],[0,.396,.03,.017],[0,.374,.09,.024],[0,.366,.15,.026],[0,.372,.2,.019],[0,.392,.235,.011],[0,.43,.262,.005]], 0, .03);
    // Furnishings. Eyebrows: a short, bushy wedge from the brow ridge out
    // over each eye.
    for (const side of [-1, 1]) growHeadMesh(surface(head, s => s.loft([[side*.026,.045,.048,.012,.006,.006],[side*.030,.043,.064,.010,.006,.005],[side*.033,.040,.079,.003,.002,.002]], brow), .5, 4));
    // The moustache and beard belong to the head surface, skinned across the
    // head and jaw (generatedGspHead.ts).
  }
  const paws: THREE.Bone[] = [];
  for (let i = 0; i < 4; i++) {
    const fore = i < 2, side = i % 2 ? 1 : -1, prefix = `${fore ? 'front' : 'hind'}-${side < 0 ? 'left' : 'right'}`;
    const upper = fore ? joint(prefix, body, [side*.068,.515,.205]) : joint(prefix, pelvis, underPelvis([side*.068,.515,rear(-.292)]));
    // Each joint of a shorter leg, where the same drop leaves it (`settle` in build_dogs.py).
    const fall = (y: number) => drop * THREE.MathUtils.clamp(fore ? (y - .07) / .35 : (y - .10) / .34, 0, 1);
    const heights = (fore ? [.515, .320, .070, .022] : [.515, .310, .140, .023]).map((y, k) => y - (k ? fall(y) : drop));
    const upperEnd: Point = [0,heights[1] - heights[0],fore ? -.055 : .090];
    const lowerEnd: Point = [0,heights[2] - heights[1],fore ? .062 : -.110];
    const distalEnd: Point = [0,heights[3] - heights[2],fore ? .012 : .016];
    const lower = joint(prefix+'-lower', upper, upperEnd);
    const distal = joint(prefix+'-distal', lower, lowerEnd);
    const paw = joint(prefix+'-paw', distal, distalEnd); paws.push(paw);
    // A continuous leg envelope spans the joints. Skin weights bend the
    // envelope; separate rigid tubes would expose caps during a stride.
    const wristY = upperEnd[1] + lowerEnd[1], wristZ = upperEnd[2] + lowerEnd[2];
    const ankleY = wristY + distalEnd[1], ankleZ = wristZ + distalEnd[2];
    // Setter furnishings: feathering behind the forearm and full breeches
    // down the back of the thigh deepen only the rear contour of the limb.
    // The Griffon's harsher coat is a little fuller and rougher all round.
    const fb = setter
      ? (fore ? [1.15, 1.45, 1.78, 1.66, 1.38] : [1.28, 1.32, 1.46, 1.52, 1.44])
      : griffon
        ? (fore ? [1.05, 1.18, 1.28, 1.30, 1.18] : [1.12, 1.16, 1.22, 1.26, 1.20])
        : (fore ? [1, 1, 1, 1, 1] : [1, 1, 1, 1, 1]);
    const at = (t: number): [number, number] => [upperEnd[1] + lowerEnd[1] * t, upperEnd[2] + lowerEnd[2] * t];
    const [lowY, lowZ] = at(.62), [highY, highZ] = at(.2);
    // A tapered envelope shared with the torso blend, from paw to shoulder.
    // Fore: pastern, wrist, cannon, forearm, elbow, upper arm, shoulder.
    // Hind: metatarsus, hock, gaskin, stifle, thigh. Keeping one continuous
    // ring sequence lets the skin weights round every joint without exposed
    // end rings or knuckle spikes at the chest and stifle.
    const legMesh = surface(upper, s => s.loft(fore ? [
      [0, ankleY - .004, ankleZ, .0185, .019, .02],
      [0, (ankleY + wristY) * .5, (ankleZ + wristZ) * .5, .018, .019, .021],
      [0, wristY, wristZ, .022, .025 * fb[0], .023],
      [0, wristY + .032, wristZ - .004, .0195, .022 * fb[1], .022],
      [0, lowY, lowZ, .021, .024 * fb[2], .025],
      [0, highY, highZ, .028, .03 * fb[3], .034],
      [0, upperEnd[1], upperEnd[2], .031, .047 * fb[4], .036],
      [side * .005, upperEnd[1] * .6, upperEnd[2] * .6 - .006, .038, .056, .050],
      [side * .006, -.054, -.002, .040, .058, .058],
      [side * .003, .008, -.042, .037, .058, .050],
      [0, .062, -.06, .024, .035],
    ] : [
      [0, ankleY - .004, ankleZ, .018, .019, .02],
      [0, (ankleY + wristY) * .5, (ankleZ + wristZ) * .5, .0175, .02, .019],
      [0, wristY, wristZ - .004, .02, .035 * fb[0], .021],
      [0, wristY + .03, wristZ, .019, .026 * fb[1], .02],
      [0, lowY, lowZ, .023, .037 * fb[2], .026],
      [0, highY, highZ, .03, .046 * fb[3], .031],
      [0, upperEnd[1], upperEnd[2], .036, .05 * fb[4], .044],
      [side * .006, upperEnd[1] * .64, .052, .056, .082, .07],
      [side * .008, -.054, .016, .062, .096, .07],
      [side * .003, .008, -.006, .052, .07, .055],
      [0, .062, -.014, .025, .037],
    ], coat, 'y'), .9);
    legMesh.userData.skinChain = [upper, lower, distal, paw];
    // A compact, arched foot: knuckles rise over the pads instead of a flat
    // slipper, and three short toe lobes close into a rounded front with a
    // real toe split instead of a single mitten tip.
    surface(paw, s => s.loft([[0,.003,-.024,.012,.012],[0,.008,-.008,.019,.022,.020],
      [0,.007,.010,.022,.024,.024],[0,.004,.026,.0215,.020,.021],[0,0,.038,.018,.014,.016]], coat), .78);
    const toes: readonly [number, number, number][] = [[-.0135, .010, .0078], [0, .016, .0088], [.0135, .010, .0078]];
    for (const [tx, extra, wid] of toes) surface(paw, s => s.loft([
      [tx, -.0030, .028, wid * .80, .0068, .0062],
      [tx, -.0040, .036 + extra * .55, wid, .0068, .0062],
      [tx, -.0065, .036 + extra, wid * .56, .0042, .0039],
    ], coat), .70, 4);
  }
  // Bake bind-space geometry into one draw call, retaining code-authored bones.
  root.updateMatrixWorld(true);
  // The field collar is fitted to the bind-pose neck before the parts merge:
  // mid-neck, behind the ears, square to the neck's rise.
  const collarAxis = new THREE.Vector3(0, .041, .045).normalize(), collarCenter = new THREE.Vector3(0, .647 - drop, .282).addScaledVector(collarAxis, youth ? -.030 * (1 - youth.grown) : 0);
  const collarRadii = measureNeck(torsoMesh, collarCenter, collarAxis);
  const chains: readonly Chain[] = [spineChain(), tailChain(tail.getWorldPosition(new THREE.Vector3()).z, tailLength),
    earChain('left', leftEar.getWorldPosition(new THREE.Vector3()).y), earChain('right', rightEar.getWorldPosition(new THREE.Vector3()).y)];
  const bones = Object.values(joints), boneNames = Object.keys(joints), positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [], weights: number[] = [], occlusion: number[] = [];
  const meshes: THREE.Mesh[] = []; root.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
  for (const mesh of meshes) {
    const geometry = mesh.geometry, pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), color = geometry.getAttribute('color');
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    const owner = mesh.parent as THREE.Bone;
    const chain = mesh.userData.skinChain as THREE.Bone[] | undefined;
    const chainY = chain?.map(bone => bone.getWorldPosition(new THREE.Vector3()).y);
    const chainZ = chain?.[0].getWorldPosition(new THREE.Vector3()).z;
    for (let i = 0; i < pos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
      const n = new THREE.Vector3().fromBufferAttribute(normal,i).applyMatrix3(normalMatrix).normalize();
      positions.push(p.x,p.y,p.z); normals.push(n.x,n.y,n.z); colors.push(color.getX(i),color.getY(i),color.getZ(i));
      // Baked contact occlusion from bind-pose shape: undersides of the body
      // and neck, the inner faces of the limbs where they meet the trunk, and
      // the armpit/groin creases. It models form without a runtime AO pass.
      {
        const down = THREE.MathUtils.smoothstep(-n.y, .15, .95);
        const inward = Math.max(0, -n.x * Math.sign(p.x || 1));
        const trunk = THREE.MathUtils.smoothstep(p.y, .26, .42);
        const crease = mesh.userData.skinChain ? THREE.MathUtils.smoothstep(p.y, .3, .46) * inward : 0;
        const sole = 1 - THREE.MathUtils.smoothstep(p.y, .005, .03);
        occlusion.push(THREE.MathUtils.clamp(1 - down * (.12 + .2 * trunk) - inward * .07 - crease * .16 - sole * .12, .55, 1));
      }
      let first = bones.indexOf(owner), second = first, blend = 0;
      if (mesh.userData.neckJoint) {
        second = bones.indexOf(mesh.userData.neckJoint);
        blend = neckSkinBlend(p, drop);
      }
      if (owner === body && blend === 0) {
        // Behind the last rib the trunk, and any coat on it, follows the pelvis.
        second = bones.indexOf(pelvis);
        blend = loinSkinBlend(p);
      }
      if (chain && chainY) {
        // The shoulder/hip surface stays attached to the torso while the
        // limb swings beneath it; a rigid proximal cap pokes through the back.
        first=bones.indexOf(chain[0].parent as THREE.Bone);second=bones.indexOf(chain[0]);
        if(chain[0].name.startsWith('front-')) {
          // Gently favor the ribcage on the upper/rear scapular plane,
          // retaining humeral support across the breast when a foreleg folds.
          const attachmentY=chainY[0]+.022+(p.z-chainZ!)*.35;
          const levelAttachment=THREE.MathUtils.smoothstep(chainY[0]+.035-p.y,0,.115);
          const scapularAttachment=THREE.MathUtils.smoothstep(attachmentY-p.y,0,.095);
          blend=THREE.MathUtils.lerp(levelAttachment,scapularAttachment,.45);
        } else blend=THREE.MathUtils.smoothstep(chainY[0]+.035-p.y,0,.115);
        // Narrow transition bands retain muscle volume while closing seams.
        for (let k=1;k<chain.length;k++) {
          const band = k === 1 ? .045 : .025;
          if (p.y < chainY[k] + band) {
            first = bones.indexOf(chain[k-1]); second = bones.indexOf(chain[k]);
            blend = THREE.MathUtils.smoothstep(chainY[k]+band-p.y,0,band*2);
          }
        }
      }
      const headJoints = mesh.userData.headSkinJoints as THREE.Bone[] | undefined;
      if (headJoints) {
        first = bones.indexOf(headJoints[0]);
        second = bones.indexOf(headJoints[geometry.getAttribute('headBone').getX(i)]);
        blend = geometry.getAttribute('headWeight').getX(i);
        if (blend > .5) { [first, second] = [second, first]; blend = 1 - blend; }
      }
      indices.push(first,second,0,0); weights.push(1-blend,blend,0,0);
    }
    mesh.removeFromParent(); geometry.dispose();
  }
  geometries.length = 0;
  const skinGeometry = new THREE.BufferGeometry();
  skinGeometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  skinGeometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  skinGeometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  skinGeometry.setAttribute('occlusion',new THREE.Float32BufferAttribute(occlusion,1));
  skinGeometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));
  skinGeometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  shareAlongChains(skinGeometry, boneNames, chains);
  geometries.push(skinGeometry);
  const skin = new THREE.SkinnedMesh(skinGeometry,material); skin.name = 'gsp-surface'; skin.castShadow = true; skin.receiveShadow = true;
  const skeleton = new THREE.Skeleton(bones); root.add(skin); skin.bind(skeleton);
  // The collar is its own small skinned band on the same skeleton, weighted
  // exactly like the neck under it, so it rides the neck through every pose.
  const fitCollar = (collarGeometry: THREE.BufferGeometry) => {
    const position = collarGeometry.getAttribute('position'), v = new THREE.Vector3(), skinIndex: number[] = [], skinWeight: number[] = [];
    const bodyIndex = bones.indexOf(body), neckIndex = bones.indexOf(neck);
    for (let i = 0; i < position.count; i++) {
      const blend = neckSkinBlend(v.fromBufferAttribute(position, i), drop);
      skinIndex.push(bodyIndex, neckIndex, 0, 0); skinWeight.push(1 - blend, blend, 0, 0);
    }
    collarGeometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    collarGeometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    return collarGeometry;
  };
  let collarGeometry = fitCollar(createCollarGeometry(collarCenter, collarAxis, collarRadii));
  const collarMaterial = createCollarMaterial(faceted);
  const collar = new THREE.SkinnedMesh(collarGeometry, collarMaterial); collar.name = 'field-collar'; collar.receiveShadow = true;
  root.add(collar); collar.bind(skeleton);
  // Runtime uses a conservative local envelope; do not reskin every vertex
  // on the CPU merely to update culling bounds each animation frame.
  // A pup's head is ahead of the rest of it, on a shorter neck. The bind pose is the grown dog's, so the skin grows with the bones.
  if (youth) { head.scale.multiplyScalar(youth.head); head.position.multiplyScalar(youth.neck); }
  if(live){skin.boundingBox=new THREE.Box3(new THREE.Vector3(-.8,-.4,-1),new THREE.Vector3(.8,1.3,1));skin.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,.4,0),1.6);
    collar.boundingBox=skin.boundingBox.clone();collar.boundingSphere=skin.boundingSphere.clone();}
  const rest = Object.values(joints).map(node => ({ node, position: node.position.clone(), rotation: node.quaternion.clone() }));
  // Keep the elbow bend on the same side as the gait/ground solver. The
  // former positive lower-arm fold forced a reversal during release.
  const liftPaw = (t: number, paw = 0) => {
    const name = paw === 1 ? 'front-right' : 'front-left';
    joints[name].rotation.x = .40 * t;
    joints[`${name}-lower`].rotation.x = -1.60 * t;
    joints[`${name}-distal`].rotation.x = 1.90 * t;
  };
  /** Over the current pose, raise only the pointing forefoot this far (0..1). */
  const liftPointingPaw = (t: number, paw = 0) => {
    liftPaw(THREE.MathUtils.clamp(t, 0, 1), paw);
    root.updateMatrixWorld(true); skeleton.update();
  };
  const pointTail = POINT_TAIL[breed];
  const setPose = (pose: 'stand' | 'point', presence = 1, style: Readonly<Pick<PointStyle, 'paw' | 'tail' | 'nose'>> = CLASSIC_POINT) => {
    lean.fill(0); sole.fill(0);
    for (const {node,position,rotation} of rest) { node.position.copy(position); node.quaternion.copy(rotation); }
    if (pose === 'point') {
      const t = THREE.MathUtils.clamp(presence, 0, 1);
      // Reach through the neck with a nearly level muzzle and a lifted,
      // still tail. The feet remain controlled by the field contact solver.
      // A setter stands up to its bird: the neck carried higher, the head
      // up and the muzzle level down the scent line.
      // A Griffon stands firm between the two, head a little high.
      neck.rotation.x = (setter && !stub || breed === 'english-pointer' ? .02 : griffon ? .1 : .16) * t;
      head.rotation.x = ((setter && !stub || breed === 'english-pointer' ? -.06 : griffon ? -.12 : -.16) - style.nose) * t;
      neck.position.z += .045 * t;
      // With every foot down it stands on a staggered base, one foreleg ahead.
      if (style.paw >= 0) liftPaw(t, style.paw);
      else { joints['front-left'].rotation.x = -.13 * t; joints['front-right'].rotation.x = .07 * t; }
      // Reference stance: the hind legs brace behind the pelvis rather
      // than stacking both paws under it. Slight asymmetry avoids a pose stamp.
      joints['hind-left'].rotation.x = (style.paw === 1 ? .22 : .32) * t;
      joints['hind-right'].rotation.x = (style.paw === 1 ? .32 : .22) * t;
      tail.rotation.x = (pointTail + style.tail) * t;
    }
    root.updateMatrixWorld(true); skeleton.update(); if(!live){skin.computeBoundingBox(); skin.computeBoundingSphere();}
  };
  const locomotion = createLocomotionPose(), solution = createTwoBoneSolution();
  /** Lean of each pastern from the ground's normal, and each sole's pitch from
   * the ground (rad; `pasternLean`). The gait sets them, a pose stands square. */
  const lean = [0, 0, 0, 0], sole = [0, 0, 0, 0];
  const limbs = paws.map(paw => {
    const distal = paw.parent as THREE.Bone, lower = distal.parent as THREE.Bone, upper = lower.parent as THREE.Bone;
    return { paw,distal,lower,upper,
      upperLength:lower.position.length(),lowerLength:distal.position.length(),distalLength:paw.position.length(),
      // Shoulder or hip height in the body frame, at rest (a hip hangs from the end of the back).
      baseY:upper.position.y+(upper.parent===body?0:SPINE_JOINTS.pelvis[1]),
      upperAngle:Math.atan2(lower.position.z,-lower.position.y),lowerAngle:Math.atan2(distal.position.z,-distal.position.y),distalAngle:Math.atan2(paw.position.z,-paw.position.y),
      footZ:lower.position.z+distal.position.z+paw.position.z,
    };
  });
  /** Ground-relative targets; travel must advance by the returned stride per
   * cycle. A bound may carry its own stride (m), set by the leap it makes;
   * other gaits may lengthen or shorten theirs by `scale` (the breed's reach
   * and the stride's own variation). Canter and gallop take a lead. */
  const setLocomotion = (gait: LocomotionGait, cycle: number, boundStride = BOUND_STRIDE, lead: GallopLead = 'left', scale = 1) => {
    for (const {node,position,rotation} of rest) { node.position.copy(position); node.quaternion.copy(rotation); }
    writeLocomotionPose(gait,cycle,lead,locomotion,gait==='bound'?boundStride/BOUND_STRIDE:scale,gait==='gallop'?GENERATED_GALLOP_TOUCHDOWN[lead]:undefined);
    const strideScale=gait==='bound'?1:GENERATED_STRIDE_SCALE[gait];
    body.position.y = (gait==='walk'?-.035:gait==='gallop'?-.076:gait==='bound'?-.09:-.06) + locomotion.bodyY*.25 - drop;
    let clamped = 0;
    limbs.forEach((leg,i) => {
      const foot=locomotion.feet[i], footY=.023+foot.lift;
      lean[i]=pasternLean(gait,i,foot);sole[i]=swingSolePitch(lean[i],foot);
      const shoulderTravel=i<2?locomotion.scapulaZ[i]*strideScale:0;
      leg.upper.position.z+=shoulderTravel;
      solveTwoBone(footY+leg.distalLength*Math.cos(lean[i])-leg.baseY-body.position.y,leg.footZ+foot.z*strideScale-shoulderTravel+leg.distalLength*Math.sin(lean[i]),leg.upperLength,leg.lowerLength,i<2?-1:1,solution);
      if(solution.clamped)clamped++;
      leg.upper.rotation.x=leg.upperAngle-solution.upper;
      leg.lower.rotation.x=leg.lowerAngle-solution.lowerAbsolute-leg.upper.rotation.x;
      leg.distal.rotation.x=leg.distalAngle+lean[i]-leg.upper.rotation.x-leg.lower.rotation.x;
      leg.paw.rotation.x=sole[i]-leg.upper.rotation.x-leg.lower.rotation.x-leg.distal.rotation.x;
    });
    // The raised standing carriage lowers into a working reach with speed.
    // A bounding dog carries its head up to see over the cover it leaps.
    neck.rotation.x=gait==='gallop'?.36:gait==='canter'?.29:gait==='trot'?.22:gait==='bound'?.12:.18;head.rotation.x=gait==='bound'?-.16:-.1;
    root.updateMatrixWorld(true);skeleton.update();if(!live){skin.computeBoundingBox();skin.computeBoundingSphere();}
    return {stride:locomotion.stride*strideScale,feet:locomotion.feet,clamped,rise:locomotion.rise,pitch:gait==='bound'?locomotion.chestPitch:0};
  };
  /** Submerged paddling targets: no stance phase or planted ground plane. */
  const setSwimming = (cycle: number) => {
    for (const {node,position,rotation} of rest) { node.position.copy(position); node.quaternion.copy(rotation); }
    body.position.y = -.025 - drop;
    let clamped = 0;
    limbs.forEach((leg,i) => {
      const phase = (cycle + [0, .5, .58, .08][i]) * Math.PI * 2;
      const reach = Math.sin(phase) * (i < 2 ? .105 : .075);
      const footY = .14 + (1 + Math.cos(phase)) * .055;
      solveTwoBone(footY + leg.distalLength - leg.baseY - body.position.y,
        leg.footZ + reach, leg.upperLength, leg.lowerLength, i < 2 ? -1 : 1, solution);
      if (solution.clamped) clamped++;
      leg.upper.rotation.x = leg.upperAngle - solution.upper;
      leg.lower.rotation.x = leg.lowerAngle - solution.lowerAbsolute - leg.upper.rotation.x;
      leg.distal.rotation.x = leg.distalAngle - leg.upper.rotation.x - leg.lower.rotation.x;
      leg.paw.rotation.x = -.18 * Math.sin(phase) - leg.upper.rotation.x - leg.lower.rotation.x - leg.distal.rotation.x;
    });
    neck.rotation.x = -.08; head.rotation.x = -.04;
    tail.rotation.x = -.08;
    root.updateMatrixWorld(true); skeleton.update();
    if (!live) { skin.computeBoundingBox(); skin.computeBoundingSphere(); }
    return clamped;
  };
  const hip=new THREE.Vector3(),wrist=new THREE.Vector3(),direction=new THREE.Vector3(),bendAxis=new THREE.Vector3(),elbow=new THREE.Vector3(),aim=new THREE.Vector3(),normalLocal=new THREE.Vector3();
  const inverse=new THREE.Quaternion(),parentWorld=new THREE.Quaternion(),desiredWorld=new THREE.Quaternion(),rootWorld=new THREE.Quaternion();
  const up=new THREE.Vector3(0,1,0),forward=new THREE.Vector3(0,0,1),across=new THREE.Vector3(1,0,0);
  const side=new THREE.Vector3(),pastern=new THREE.Vector3(),pitched=new THREE.Quaternion();
  /** Which way a paw's pastern stands off the ground, in the world. */
  const pasternOf=(i:number,normal:THREE.Vector3)=>{
    pastern.copy(normal);
    return lean[i]===0?pastern:pastern.applyAxisAngle(side.copy(across).applyQuaternion(root.getWorldQuaternion(rootWorld)),lean[i]);
  };
  /** Targets and normals are world-space; all limb joints retain their authored lengths. */
  const solveWorldFeet=(targets: readonly THREE.Vector3[], normals: readonly THREE.Vector3[], posedFoot = -1)=>{
    root.updateMatrixWorld(true);root.getWorldQuaternion(rootWorld);
    let clamped=0;
    limbs.forEach((leg,i)=>{
      if (i === posedFoot) return;
      const parent=leg.upper.parent as THREE.Bone;parent.getWorldQuaternion(parentWorld);
      hip.copy(leg.upper.position);
      wrist.copy(targets[i]).addScaledVector(pasternOf(i,normals[i]),leg.distalLength);parent.worldToLocal(wrist);
      direction.copy(wrist).sub(hip);const raw=direction.length();direction.normalize();
      const distance=THREE.MathUtils.clamp(raw,Math.abs(leg.upperLength-leg.lowerLength)+1e-5,leg.upperLength+leg.lowerLength-1e-5);
      if(Math.abs(distance-raw)>1e-5)clamped++;
      const along=(leg.upperLength**2-leg.lowerLength**2+distance**2)/(2*distance);
      const height=Math.sqrt(Math.max(0,leg.upperLength**2-along**2));
      bendAxis.copy(forward).addScaledVector(direction,-forward.dot(direction));if(bendAxis.lengthSq()<1e-8)bendAxis.copy(up);bendAxis.normalize();
      elbow.copy(direction).multiplyScalar(along).addScaledVector(bendAxis,(i<2?-1:1)*height);
      leg.upper.quaternion.setFromUnitVectors(aim.copy(leg.lower.position).normalize(),wrist.copy(elbow).normalize());
      aim.copy(direction).multiplyScalar(distance).sub(elbow).applyQuaternion(inverse.copy(leg.upper.quaternion).invert()).normalize();
      leg.lower.quaternion.setFromUnitVectors(bendAxis.copy(leg.distal.position).normalize(),aim);
      normalLocal.copy(pasternOf(i,normals[i])).applyQuaternion(inverse.copy(parentWorld).invert());
      inverse.copy(leg.upper.quaternion).multiply(leg.lower.quaternion).invert();
      aim.copy(normalLocal).negate().applyQuaternion(inverse);
      leg.distal.quaternion.setFromUnitVectors(bendAxis.copy(leg.paw.position).normalize(),aim);
      leg.distal.updateWorldMatrix(true,false);leg.distal.getWorldQuaternion(inverse).invert();
      desiredWorld.setFromUnitVectors(up,normals[i]).multiply(rootWorld);
      if(sole[i]!==0)desiredWorld.multiply(pitched.setFromAxisAngle(across,sole[i]));
      leg.paw.quaternion.copy(inverse).multiply(desiredWorld);
    });
    root.updateMatrixWorld(true);skeleton.update();if(!live){skin.computeBoundingBox();skin.computeBoundingSphere();}
    return clamped;
  };
  /** Reach a leg has left (m) to a world-space paw target and its ground
   * normal; negative when the paw cannot get there from where the body is. */
  const reachSlack=(i:number,target:THREE.Vector3,normal:THREE.Vector3)=>{
    const leg=limbs[i];root.updateMatrixWorld(true);
    wrist.copy(target).addScaledVector(pasternOf(i,normal),leg.distalLength);leg.upper.getWorldPosition(hip);
    return leg.upperLength+leg.lowerLength-wrist.distanceTo(hip);
  };
  /** Lower the supported body only as far as required by finite limb reach. */
  const fitBodyToFeet=(targets:readonly THREE.Vector3[],normals:readonly THREE.Vector3[],posedFoot = -1)=>{
    root.updateMatrixWorld(true);let allowed=body.position.y;
    limbs.forEach((leg,i)=>{
      if (i === posedFoot) return;
      wrist.copy(targets[i]).addScaledVector(pasternOf(i,normals[i]),leg.distalLength);root.worldToLocal(wrist);
      // A supported torso may pitch or bank. Measure the actual hip in the
      // root frame rather than assuming that every shoulder stays upright.
      leg.upper.getWorldPosition(hip);root.worldToLocal(hip);
      const dx=wrist.x-hip.x,dz=wrist.z-hip.z;
      const length=leg.upperLength+leg.lowerLength-.006;
      const vertical=Math.sqrt(Math.max(0,length*length-dx*dx-dz*dz));
      allowed=Math.min(allowed,body.position.y+wrist.y+vertical-hip.y);
    });
    body.position.y=Math.max(-.14-drop,allowed);root.updateMatrixWorld(true);return body.position.y;
  };
  setPose('stand');
  let worn: THREE.Material | null = null, coatMotion: CoatMotion | null = null, tongue: DogTongue | null = null, silk: THREE.SkinnedMesh | null = null, bell: { mesh: THREE.Mesh; swing: CollarBell } | null = null;
  const fittings: { dispose(): void }[] = [];
  const stats = { triangles: geometries.reduce((n,g) => n + g.getAttribute('position').count / 3,0), meshes: geometries.length, materials: 1, geometryBytes: geometries.reduce((n,g) => n + Object.values(g.attributes).reduce((s,a) => s + a.array.byteLength,0),0) };
  const collarStats = { triangles: (collarGeometry.index?.count ?? 0) / 3, materials: 1 };
  /**
   * Put on the sculpted body (dogSculpt.ts): the same bones and the same bind
   * pose under a finer skin, so every pose, contact and carried bird stands
   * as it did.
   */
  const wearSculpt = (sculpt: DogSculpt): boolean => {
    if (worn || sculpt.breed !== breed) return false;
    const { geometry, skin: skinCount } = sculpt.levels[detail]; loosenHair(sculpt, detail);
    const at = sculpt.bones.map(name => bones.findIndex(bone => bone.name === name));
    if (at.includes(-1)) return false;
    // The file is shared by every dog of the breed; this skeleton's own numbering is not.
    const mine = (shared: THREE.BufferGeometry) => {
      const own = shared.clone(), index = own.getAttribute('skinIndex') as THREE.BufferAttribute;
      for (let i = 0; i < index.array.length; i++) index.array[i] = at[index.array[i]];
      if (youth) letDown(own, boneNames, youth, BODY_DROP[breed], grownRear(-.292));
      shareAlongChains(own, boneNames, chains); return own;
    };
    const young = (own: THREE.BufferGeometry, shared: THREE.BufferGeometry) => { if (youth) growYoung(own, shared, geometry, boneNames, youth, BODY_DROP[breed], rear(-.292), setter); return own; };
    const own = mine(geometry); joinLips(own, boneNames, drop); young(own, geometry);
    // The dog may be out in the field in mid-stride by now. Whatever is hung on its bones takes the skin's own
    // bind matrix: left to find one, a mesh would call this pose the rest pose, and throw the skin off its bones.
    if (live) { own.boundingBox = skin.boundingBox!.clone(); own.boundingSphere = skin.boundingSphere!.clone(); }
    // The collar is fitted to the neck alone, under the ears and any hanging hair.
    const neckOnly = new THREE.BufferGeometry(), shade = own.getAttribute('coatShade'), where = own.getAttribute('position'), faces: number[] = [];
    for (let i = 0; i < skinCount; i += 3) {
      const a = own.index!.getX(i), b = own.index!.getX(i + 1), c = own.index!.getX(i + 2);
      if (Math.max(shade.getW(a), shade.getW(b), shade.getW(c)) < .1 && where.getZ(a) > .16 && where.getY(a) + drop > .52) faces.push(a, b, c);
    }
    neckOnly.setAttribute('position', where); neckOnly.setIndex(faces);
    const plain = new THREE.Mesh(neckOnly); plain.updateMatrixWorld(true);
    const fit = fitWebbing(plain, collarCenter, collarAxis);
    const coatMaterial = createSculptedCoat(coatId, detail, sculpt.levels[detail], undefined, youth);
    skin.geometry.dispose(); skin.geometry = own; geometries[0] = own; skin.material = coatMaterial;
    collarGeometry.dispose(); collarGeometry = fitCollar(createWebbingGeometry(fit)); collar.geometry = collarGeometry; collarStats.triangles = collarGeometry.index!.count / 3;
    collarMaterial.flatShading = false; collarMaterial.map = collarMaterial.emissiveMap = webbingWeave(); collarMaterial.needsUpdate = true;
    if (detail === 'high') {
      const metal = createHardwareMaterial(), hardware = new THREE.SkinnedMesh(fitCollar(createCollarHardware(fit)), metal); hardware.name = 'collar-hardware'; hardware.receiveShadow = true; root.add(hardware); hardware.bind(skeleton, skin.bindMatrix);
      if (live) { hardware.boundingBox = skin.boundingBox!.clone(); hardware.boundingSphere = skin.boundingSphere!.clone(); }
      // The bell swings from the neck itself.
      const swung = new THREE.Mesh(createBellGeometry(), metal); swung.name = 'collar-bell'; swung.receiveShadow = true; swung.position.copy(bellAnchor(fit)).applyMatrix4(skeleton.boneInverses[bones.indexOf(neck)]); neck.add(swung);
      bell = { mesh: swung, swing: new CollarBell() }; fittings.push(hardware.geometry, swung.geometry, metal); collarStats.triangles += (hardware.geometry.getAttribute('position').count + swung.geometry.getAttribute('position').count) / 3; collarStats.materials = 2;
    }
    worn = coatMaterial; coatMotion = coatMaterial.userData.motion as CoatMotion;
    // The tongue comes out only to pant; it wears the coat's own material, so it costs nothing until then.
    tongue = createTongue(breed, jaw, bones.indexOf(jaw), skeleton, coatMaterial, skin, youth ? z => shorterReach(z, jaw.position.z, youth) : undefined); root.add(tongue.mesh);
    stats.triangles = own.index!.count / 3; stats.geometryBytes = Object.values(own.attributes).reduce((s, a) => s + a.array.byteLength, 0) + own.index!.array.byteLength;
    // Long hair is a mesh of its own on the same bones, in the same paint.
    const { cards } = sculpt.levels[detail];
    // A pup has none yet: its silk comes in as it grows.
    if (cards && !(youth && youth.grown < .3)) {
      const hair = young(mine(cards), cards); silk = new THREE.SkinnedMesh(hair, createSculptedCoat(coatId, detail, sculpt.levels[detail], coatMotion, youth)); silk.name = 'dog-hair'; silk.castShadow = skin.castShadow; silk.receiveShadow = skin.receiveShadow;
      if (live) { hair.boundingBox = own.boundingBox!.clone(); hair.boundingSphere = own.boundingSphere!.clone(); }
      root.add(silk); silk.bind(skeleton, skin.bindMatrix); if (live) { silk.boundingBox = own.boundingBox!.clone(); silk.boundingSphere = own.boundingSphere!.clone(); }
      stats.triangles += hair.index!.count / 3; stats.meshes++; stats.geometryBytes += Object.values(hair.attributes).reduce((s, a) => s + a.array.byteLength, 0) + hair.index!.array.byteLength;
    }
    root.userData.sculpted = true;
    if (!live) { skin.computeBoundingBox(); skin.computeBoundingSphere(); }
    return true;
  };
  return { root, joints, paws, lean, sole, setPose, liftPointingPaw, setLocomotion, setSwimming, solveWorldFeet, fitBodyToFeet, reachSlack, pointTail, material, skin, skeleton, collar,
    stats, collarStats, wearSculpt,
    /** What the sculpted coat takes each frame: the breath and the swing of its hanging hair. */
    get coatMotion() { return coatMotion; },
    /** The tongue of a sculpted dog, which only a panting one shows. */
    get tongue() { return tongue; },
    /** Its long hair, on a breed that has any. */
    get silk() { return silk; },
    /** The bell on its collar, swung once the pose is finished. */
    swingBell(dt: number, reset: boolean) { bell?.swing.update(bell.mesh, dt, reset); },
    dispose() { fittings.forEach(f => f.dispose()); tongue?.dispose(); if (silk) { silk.geometry.dispose(); (silk.material as THREE.Material).dispose(); } geometries.forEach(g => g.dispose()); material.dispose(); worn?.dispose(); collarGeometry.dispose(); collarMaterial.dispose(); skeleton.dispose(); root.removeFromParent(); },
  };
}
