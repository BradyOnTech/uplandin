import { CORNER_ON } from '../atmosphere';
import { bareWood, CROWN_FACING_GLSL } from '../bareCrown';
/**
 * Shared shader pieces for the ground kit's vegetation bands.
 *
 * Bands hand over with an ordered (Bayer) dither instead of a scale collapse
 * or an alpha blend: each instance's fragments drop out on a fixed screen
 * pattern as it crosses its band edge, with the edge jittered per instance,
 * so the handover reads as the next band's texture, never as a ring.
 */

/** Ordered 4x4 dither threshold in [0, 1). */
export const KIT_BAYER_GLSL = /* glsl */ `
float kitBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(.5, a.y * .75))); }
float kitBayer4(vec2 a) { return kitBayer2(.5 * a) * .25 + kitBayer2(a); }
`;

/** Pixel-scale handover threshold in [.02, .98).
 * Screen-position only: no time or per-instance salt, so paired incoming and
 * outgoing layers sample the identical threshold at the same pixel. A
 * two-round per-pixel hash gives 1 px grain with no repeating tile. */
export const KIT_PIXEL_THRESHOLD_GLSL = /* glsl */ `
float kitPixelThreshold(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) * .96 + .02;
}
`;

/** Band visibility: x..y fades in, z..w fades out (metres from the camera). */
export const KIT_FADE_GLSL = /* glsl */ `
float kitFade(float d, vec4 band) {
  return smoothstep(band.x, band.y, d) * (1.0 - smoothstep(band.z, band.w, d));
}
float kitHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

/** Discard a fading fragment on the dither pattern. */
export const KIT_DITHER_DISCARD_GLSL = /* glsl */ `
if (vKitFade < .999 && vKitFade <= uplandGrain(kitBayer4(gl_FragCoord.xy) * .96 + .02)) discard;
`;

/** Travelling wind sheen: broad bands of laid-over grass catch the light as
 * they roll downwind. The same field in every band and in the terrain. */
export const KIT_SHEEN_GLSL = /* glsl */ `
float kitSheen(vec2 world, vec2 wind, float strength, float time) {
  vec2 axis = normalize(wind + vec2(1e-4));
  float phase = dot(world, axis) * .045 - time * (1.0 + strength * .8);
  float swell = sin(dot(world, vec2(-axis.y, axis.x)) * .021 + time * .15) * .22;
  return smoothstep(.62, 1.0, sin(phase) * .5 + .5 + swell) * clamp(strength, 0.0, 1.6);
}
`;

/** Metres over which a crown's facets break into leaves. */
export const KIT_LEAF_REACH = [9, 24] as const;

/** A crown's facets are half a metre across. At a distance that is the
 * style; beside the hunter it reads as cardboard. Near the eye each facet
 * breaks into hand-sized leaves: scattered cells, laid on whichever plane
 * the facet faces, each its own value, with gaps along a card's edge. */
export const KIT_LEAF_GLSL = /* glsl */ `
varying float vKitLeaf;
varying vec3 vKitLeafAt;
vec2 kitLeafHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// x: distance to the nearest leaf's middle; y: that leaf's own number.
vec2 kitLeaves(vec2 p) {
  vec2 cell = floor(p - .5), best = vec2(9.0, 0.0);
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    vec2 c = cell + vec2(float(i), float(j)), h = kitLeafHash(c);
    vec2 d = p - c - .5 - (h - .5) * .7;
    float a = h.x * 6.2831853; d = vec2(d.x * cos(a) + d.y * sin(a), (d.y * cos(a) - d.x * sin(a)) * 1.7);
    float r = dot(d, d);
    if (r < best.x) best = vec2(r, h.y);
  }
  return vec2(sqrt(best.x), best.y);
}
`;
export const KIT_LEAF_PAINT_GLSL = /* glsl */ `
vec3 kitFacet = abs(cross(dFdx(vKitLeafAt), dFdy(vKitLeafAt)));
float kitLeafNear = 1.0 - smoothstep(${KIT_LEAF_REACH[0].toFixed(1)}, ${KIT_LEAF_REACH[1].toFixed(1)}, length(vViewPosition));
// The leaf year of whatever has leaves to turn: silver sage and the dark
// evergreens keep theirs. x is how green the month is, y how far they have
// fallen. Low thickets turn before the trees do, so only a September is green.
float kitBare = 0.0;
#ifdef UPLAND_FIELD_LIT
vec3 kitHue = sqrt(max(diffuseColor.rgb, vec3(0.0)));
vec2 kitYear = vec2(uplandField[6].z * smoothstep(.3, .55, uplandField[6].z), uplandField[6].w);
float kitTurns = step(.25, vKitLeaf) * smoothstep(.07, .13, max(kitHue.r, max(kitHue.g, kitHue.b)) - min(kitHue.r, min(kitHue.g, kitHue.b)))
  * smoothstep(-.02, .03, kitHue.g - kitHue.b) * smoothstep(.42, .56, kitHue.r / max(kitHue.g, 1e-3));
kitBare = kitTurns * smoothstep(.3, .85, kitYear.y);
#endif
// A tree's crown opens to its limbs and the sky. A thicket is a closer tangle:
// beside the eye its leaves go one by one (below), farther off it opens whole.
float kitTree = smoothstep(1.8, 2.6, vKitLeafAt.y), kitOpen = kitBare * max(kitTree, 1.0 - kitLeafNear);
if (kitOpen > 0.0 && crownGap(vKitLeafAt, vViewPosition, mix(3.4, mix(1.2, 1.0, kitTree), kitOpen)) > 0.0) discard;
if (vKitLeaf > .25 && kitLeafNear > 0.0) {
  vec2 kitPlane = kitFacet.y > kitFacet.x && kitFacet.y > kitFacet.z ? vKitLeafAt.xz : kitFacet.x > kitFacet.z ? vKitLeafAt.zy : vKitLeafAt.xy;
  vec2 kitCell = kitLeaves(kitPlane * 11.0);
  // The gaps open onto the crown's dark cores, only on its outer cards.
  if (vKitLeaf > .75 && kitBare * kitTree < .5 && kitCell.x > mix(1.6, .66, kitLeafNear)) discard;
  float kitTone = (kitCell.y - .5) * .62 - smoothstep(.25, .75, kitCell.x) * .3 + .1;
  diffuseColor.rgb *= 1.0 + kitTone * kitLeafNear;
  // A fallen leaf leaves the twigs that held it, and gaps between them.
  if (kitTree < .5 && kitCell.y < kitBare * .94 * kitLeafNear) {
    float kitTwig = crownTwigs(kitPlane * 13.0), kitWide = .035 + min(length(fwidth(kitPlane)) * 4.0, .12);
    if (vKitLeaf > .75 && kitTwig > kitWide) discard;
    diffuseColor.rgb *= mix(1.0, .42 + .68 * (1.0 - smoothstep(kitWide * .6, kitWide * 1.4, kitTwig)), kitLeafNear);
  }
}
// Past the reach of drawn leaves, a crown is boughs and tufts, not facets.
if (vKitLeaf > .25 && kitLeafNear < 1.0) {
  ${CROWN_FACING_GLSL}
  vec2 kitLeafage = crownLeafage(vKitLeafAt, crownFacing, (1.0 - kitLeafNear) * (1.0 - kitBare) * mix(.6, 1.0, kitTree));
  if (kitLeafage.y < 0.0) discard;
  diffuseColor.rgb *= kitLeafage.x;
}
#if defined( UPLAND_FIELD_LIT ) && ! defined( ${CORNER_ON} )
diffuseColor.rgb = uplandCrown(diffuseColor.rgb, kitTurns, kitYear);
${bareWood('kitBare')}
// Stems weather to grey in the same months; the warm bark belongs to leaf.
if (vKitLeaf < .25) diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)) * vec3(1.12, 1.0, .88), .7 * smoothstep(.3, .85, kitYear.y));
#endif
`;
/** The same leaf year on a corner's own colour `c`, where the phone tier lights
 * at the corners (cornerLight.ts). */
export const KIT_LEAF_YEAR_GLSL = /* glsl */ `
vec3 hue = sqrt(max(c, vec3(0.0)));
vec2 year = vec2(uplandField[6].z * smoothstep(.3, .55, uplandField[6].z), uplandField[6].w);
float turns = step(.25, vKitLeaf) * smoothstep(.07, .13, max(hue.r, max(hue.g, hue.b)) - min(hue.r, min(hue.g, hue.b)))
  * smoothstep(-.02, .03, hue.g - hue.b) * smoothstep(.42, .56, hue.r / max(hue.g, 1e-3));
c = uplandCrown(c, turns, year);
${bareWood('turns * smoothstep(.3, .85, year.y)', 'c')}
if (vKitLeaf < .25) c = mix(c, dot(c, vec3(.2126, .7152, .0722)) * vec3(1.12, 1.0, .88), .7 * smoothstep(.3, .85, year.y));`;
