import { FIELD, FIELD_SLOTS, FIELD_UNIFORM } from './fieldConditions';

/**
 * Crowns after the leaves are down. A crown is a few faceted masses; in winter
 * those faces open into the twigs that held the leaves, with sky and limbs
 * between them. The twigs are drawn finer beside the eye and coarser far off,
 * so they always stay about as wide as the screen can show and a far tree
 * keeps a haze of branches instead of closing up into a brown ball.
 */
export const BARE_CROWN_GLSL = /* glsl */`
float crownHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// How far a point is from the nearest of three crossing families of twigs.
float crownTwigs(vec2 p) {
  float best = 1.0;
  for (int k = 0; k < 3; k++) {
    float a = (float(k) - 1.0) * .62, x = p.x * cos(a) - p.y * sin(a), y = p.x * sin(a) + p.y * cos(a);
    x += sin(y * 1.3 + float(k) * 2.1) * .16 + float(k) * .37;
    // Twigs end: each is drawn in lengths, some missing, or the crown reads as wire mesh.
    float strand = floor(x), along = y * .42 + crownHash(vec2(strand, float(k) + 7.0)) * 5.0, cut = fract(along);
    float there = step(.36, crownHash(vec2(strand + floor(along) * 17.0, float(k) + 3.0)));
    best = min(best, abs(fract(x) - .3 - .4 * crownHash(vec2(strand, float(k)))) + (1.0 - there) + .07 * smoothstep(.6, 1.0, cut));
  }
  return best;
}
// Above zero between the twigs; \`at\` in metres on the crown, \`thick\` how close they stand.
float crownGap(vec3 at, vec3 view, float thick) {
  vec3 facet = abs(cross(dFdx(at), dFdy(at)));
  vec2 plane = facet.y > facet.x && facet.y > facet.z ? at.xz : facet.x > facet.z ? at.zy : at.xy;
  float pixel = max(length(fwidth(plane)), 1e-4), level = clamp(log2(.15 / pixel), -.5, 3.4), step0 = exp2(floor(level));
  float twig = mix(crownTwigs(plane * step0), crownTwigs(plane * step0 * 2.0 + 3.7), smoothstep(.25, .75, fract(level)));
  // Faces turned edge-on thin out, or the crown would keep a cut-glass outline.
  vec3 face = normalize(cross(dFdx(view), dFdy(view)));
  thick *= smoothstep(.02, .60, abs(dot(face, normalize(view))));
  return twig - (.028 + pixel * exp2(level) * .31) * thick;
}`;

/**
 * Crowns in leaf, past the reach of drawn leaves. A crown is a few rounded
 * masses, and at forty yards those read as balloons; here each breaks into
 * boughs and tufts, lit clusters over dark hollows, with a ragged outline the
 * sky shows through. Worked out in metres on the crown, and each size of it
 * goes before it is finer than the screen.
 */
export const CROWN_LEAFAGE_GLSL = /* glsl */`
float leafageHash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float leafageWave(vec3 p) {
  vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(leafageHash(i), leafageHash(i + vec3(1,0,0)), f.x), mix(leafageHash(i + vec3(0,1,0)), leafageHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(leafageHash(i + vec3(0,0,1)), leafageHash(i + vec3(1,0,1)), f.x), mix(leafageHash(i + vec3(0,1,1)), leafageHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// x: a multiplier for the leaf colour; y: below zero where the sky shows.
vec2 crownLeafage(vec3 at, float facing, float amount) {
  float pixel = max(length(fwidth(at)), 1e-4);
  float tuft = 1.0 - smoothstep(.20, .62, pixel), leaf = 1.0 - smoothstep(.07, .24, pixel);
  vec3 bent = at + .22 * vec3(sin(at.y * 3.1), sin(at.z * 2.7 + 1.3), sin(at.x * 2.9 + .7));
  float bough = leafageWave(bent * 1.7 + 11.3), high = bough;
  high = mix(high, leafageWave(bent * 4.3 + 5.1), .52 * tuft);
  if (leaf > 0.0) high = mix(high, leafageWave(at * 12.5 + 2.7), .42 * leaf);
  float edge = 1.0 - smoothstep(.10, .66, facing);
  float gap = high - (.20 + .42 * edge * edge) * amount;
  // Deep between the tufts it is dark; their tops catch the light.
  float tone = mix(.40, 1.42, smoothstep(.26, .72, high)) * (1.0 - .18 * edge);
  return vec2(mix(1.0, tone, amount), gap);
}`;
/** How squarely the crown's surface faces the eye, for either kind of shading. */
export const CROWN_FACING_GLSL = `
#ifdef FLAT_SHADED
float crownFacing = abs(dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), normalize(vViewPosition)));
#else
float crownFacing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
#endif`;

/** Bare wood from a leaf colour: greyer and darker, but never black, at any distance. */
export const bareWood = (bare: string, color = 'diffuseColor.rgb'): string => `float bareTone = dot(${color}, vec3(.2126, .7152, .0722));
${color} = mix(${color}, mix(${color} * .7, vec3(1.06, 1.0, .93) * max(bareTone * .85, .15), .78), ${bare});`;

/** For a vertex shader that needs the leaf year: declares the shared uniform. */
export const LEAF_YEAR_VERTEX_GLSL = `#define UPLAND_LEAF_YEAR
uniform vec4 ${FIELD_UNIFORM}[${FIELD_SLOTS}];`;
/** How bare a crown stands, 0 to 1, in either stage. */
export const BARE_GLSL = `smoothstep(.3, .85, ${FIELD_UNIFORM}[6].w)`;
/** The same, for the CPU: leafless masses must not cast solid shadows. */
export const crownsAreBare = (): boolean => FIELD[27] > .6;

/** Take a plain crown material through the leaf year and open it when bare.
 * For instanced, faceted crowns without a leaf shader of their own; the
 * material also needs the OWN_LEAF_YEAR define. */
export function openBareCrown(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCrownAt;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vCrownAt = position;
      #ifdef USE_INSTANCING
      vCrownAt *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      #endif`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCrownAt;${BARE_CROWN_GLSL}${CROWN_LEAFAGE_GLSL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
#ifdef UPLAND_FIELD_LIT
      float crownBare = ${BARE_GLSL};
      if (crownBare > 0.0 && crownGap(vCrownAt, vViewPosition, mix(3.4, 1.0, crownBare)) > 0.0) discard;
      ${CROWN_FACING_GLSL}
      vec2 crownLeaves = crownLeafage(vCrownAt, crownFacing, 1.0 - crownBare);
      if (crownLeaves.y < 0.0) discard;
      diffuseColor.rgb = uplandCrown(diffuseColor.rgb, 1.0, ${FIELD_UNIFORM}[6].zw) * crownLeaves.x;
      ${bareWood('crownBare')}
#endif`)
    // A twig is round and lit from the sky, whichever way the mass it stands in faces.
    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
#ifdef UPLAND_FIELD_LIT
      vec3 crownSky = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
      normal = normalize(mix(normal, crownSky, .7 * crownBare));
#endif`);
}
