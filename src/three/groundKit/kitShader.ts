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
if (vKitFade < .999 && vKitFade <= kitBayer4(gl_FragCoord.xy) * .96 + .02) discard;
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
if (vKitLeaf > .25 && kitLeafNear > 0.0) {
  vec2 kitPlane = kitFacet.y > kitFacet.x && kitFacet.y > kitFacet.z ? vKitLeafAt.xz : kitFacet.x > kitFacet.z ? vKitLeafAt.zy : vKitLeafAt.xy;
  vec2 kitCell = kitLeaves(kitPlane * 11.0);
  // The gaps open onto the crown's dark cores, only on its outer cards.
  if (vKitLeaf > .75 && kitCell.x > mix(1.6, .66, kitLeafNear)) discard;
  float kitTone = (kitCell.y - .5) * .62 - smoothstep(.25, .75, kitCell.x) * .3 + .1;
  diffuseColor.rgb *= 1.0 + kitTone * kitLeafNear;
}
`;
