/**
 * Tactile ground detail shared by the terrain materials. Pure GLSL evaluated
 * in the existing terrain fragment pass: no textures, extra draws, passes or
 * per-frame work. The same world-space field is used on every ground, with a
 * per-ground strength and dry-straw tint so Quail's red loam, Cattail's pale
 * residue, Sharptail's cured prairie and Chukar's dusty bench keep their own
 * identities.
 *
 * Detail is deliberately bounded: coarse litter and colour mottles carry the
 * middle distance; fine grain, short dry stems and small pebbles fade out as
 * their cells approach a screen pixel, so grazing views never shimmer or turn
 * into a uniform noise wall.
 */

export interface GroundDetailStyle {
  /** Fine earth grain and clod contrast. */
  grain: number;
  /** Dry stem / leaf-litter density. */
  litter: number;
  /** Small stone and clod density. */
  pebbles: number;
  /** Broad sward/earth patchwork contrast. */
  mottle: number;
  /** Dry straw accent (sRGB hex, converted by THREE.Color at upload). */
  tint: number;
}

export const GROUND_DETAIL_STYLES: Readonly<Record<string, GroundDetailStyle>> = {
  // Red sandy loam under cured bunchgrass: crisp granular soil, straw, pebbles.
  'quail-fields': { grain: 1.15, litter: 1.0, pebbles: .78, mottle: 1.0, tint: 0xd0ae7d },
  // Pale CRP residue: chopped stalks and chaff dominate; few stones.
  'pheasant-coverts': { grain: .82, litter: 1.18, pebbles: .26, mottle: .72, tint: 0xd8c698 },
  // Cured prairie: matted thatch, granular crowns and scattered gravel.
  'sharptail-prairie': { grain: .96, litter: .92, pebbles: .74, mottle: 1.04, tint: 0xccb884 },
  // Great Basin bench: mineral grain and broken scree over sparse dry law.
  'chukar-ridge': { grain: 1.2, litter: .5, pebbles: 1.12, mottle: .92, tint: 0xd0bd95 },
};
export const DEFAULT_GROUND_DETAIL_STYLE: GroundDetailStyle = { grain: .9, litter: .85, pebbles: .7, mottle: .9, tint: 0xd6c39a };

export function groundDetailStyle(areaId: string): GroundDetailStyle {
  return GROUND_DETAIL_STYLES[areaId] ?? DEFAULT_GROUND_DETAIL_STYLE;
}

/**
 * Shared GLSL. `groundDetail` takes the current terrain illumination colour
 * (after the cover map and scene paint), a world-metre ground position, the
 * view distance, screen-space footprint and cover density (0 where cover is
 * absent) plus the ground tint and strength vector (grain, litter, pebble,
 * mottle). It returns the modulated colour; it never changes geometry or
 * alpha and adds no sampler.
 */
export const GROUND_DETAIL_GLSL = /* glsl */ `
uint gdHash(uint x) {
  x ^= x >> 16u; x *= 0x7feb352dU;
  x ^= x >> 15u; x *= 0x846ca68bU;
  x ^= x >> 16u; return x;
}
float gdCellHash(vec2 cell, float salt) {
  ivec2 c = ivec2(cell);
  uint h = uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ uint(int(salt) + 31) * 83492791u;
  return float(gdHash(h)) / 4294967295.0;
}
float gdNoise(vec2 p, float salt) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = gdCellHash(i, salt), b = gdCellHash(i + vec2(1.0, 0.0), salt);
  float c = gdCellHash(i + vec2(0.0, 1.0), salt), d = gdCellHash(i + vec2(1.0, 1.0), salt);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

/** One jittered layer of short dry stems laid by the wind. Returns (mask, seed). */
vec2 gdStemLayer(vec2 p, vec2 footprint, float salt, float cell, float spread) {
  vec2 q = p / cell + vec2(salt * .137, salt * .291);
  vec2 ci = floor(q), f = fract(q) - .5;
  float h1 = gdCellHash(ci, salt), h2 = gdCellHash(ci, salt + 11.0);
  float h3 = gdCellHash(ci, salt + 23.0), h4 = gdCellHash(ci, salt + 37.0);
  vec2 local = f - vec2((h2 - .5) * .28, (h3 - .5) * .28);
  float angle = -.42 + (h4 - .5) * 1.2 + salt * .29;
  float ca = cos(angle), sa = sin(angle);
  float u = dot(local, vec2(ca, sa)), v = dot(local, vec2(-sa, ca));
  float len = mix(.38, .68, h2), arc = (h3 - .5) * .22;
  float bend = u / max(len, .001);
  float vv = v - arc * bend * bend;
  float halfWidth = mix(.013, .026, h3);
  float line = 1.0 - smoothstep(halfWidth * .32, halfWidth, abs(vv));
  float taper = 1.0 - smoothstep(len * .56, len * .68, abs(u));
  float cellPx = max(footprint.x, footprint.y) / cell;
  float resolved = 1.0 - smoothstep(.42, 1.5, cellPx / max(halfWidth, .001));
  float present = smoothstep(.58, .68, h1) * step(abs(u), len * .68);
  return vec2(present * line * taper * resolved * spread, h4);
}

/** Small broken stones and clods. Returns (mask, light 0..1). */
vec2 gdPebbleLayer(vec2 p, vec2 footprint, float salt, float cell, float density) {
  vec2 q = p / cell + vec2(salt * .173, salt * .317);
  vec2 ci = floor(q), f = fract(q) - .5;
  float h1 = gdCellHash(ci, salt), h2 = gdCellHash(ci, salt + 13.0);
  float h3 = gdCellHash(ci, salt + 29.0), h4 = gdCellHash(ci, salt + 41.0);
  vec2 local = f - vec2((h2 - .5) * .66, (h3 - .5) * .66);
  float angle = h4 * 6.2831853, ca = cos(angle), sa = sin(angle);
  local = vec2(ca * local.x - sa * local.y, sa * local.x + ca * local.y);
  float rx = .050 + h1 * .080, ry = .035 + h2 * .065;
  float shape = length(local / vec2(rx, ry));
  shape *= 1.0 + .16 * sin(atan(local.y, local.x) * 3.0 + h4 * 6.2831853 + local.x * 4.0);
  float px = max(footprint.x, footprint.y) / cell;
  float aa = max(px / min(rx, ry), .001);
  float mask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, shape);
  float resolved = 1.0 - smoothstep(.22, .62, px / min(rx, ry));
  float present = smoothstep(1.0 - density - .03, 1.0 - density + .03, h1);
  float light = clamp(.54 + (local.x * .55 + local.y * .70) / max(rx, ry) * .28, 0.0, 1.0);
  return vec2(mask * present * resolved, light);
}

vec3 groundDetail(vec3 base, vec2 p, float distanceM, vec2 footprint, float coverDensity, vec3 tint, vec4 strength) {
  float px = max(footprint.x, footprint.y);
  float broad = (1.0 - smoothstep(110.0, 330.0, distanceM)) * strength.w;
  float nearBlend = 1.0 - smoothstep(17.0, 42.0, distanceM);
  vec3 c = base;
  float nA = 0.0, nB = 0.0;
  if (broad > 0.001) {
    // Rotated world scale breaks tile/row alignment; very broad colour pools
    // carry the ground's patchwork even after fine detail fades.
    vec2 wp = mat2(.8, -.6, .6, .8) * p;
    nA = gdNoise(wp * .155 + vec2(4.3, 19.7), 3.0);
    nB = gdNoise(wp * .46 + vec2(27.1, 8.4), 11.0);
    float patchMix = nA * .58 + nB * .42;
    c *= 1.0 + (patchMix - .5) * .22 * broad;
    c = mix(c, c * vec3(1.06, 1.03, .97), smoothstep(.55, .88, nA) * .24 * broad);
    c = mix(c, c * vec3(.86, .885, .89), smoothstep(.55, .86, 1.0 - nB) * .18 * broad);
  }
  if (nearBlend > 0.001) {
    // Earth clods, grit and worn bare patches at sub-metre to metre scale.
    float nC = gdNoise(mat2(.76, -.65, .65, .76) * p * 1.12 + vec2(7.1, 31.2), 17.0);
    float nD = gdNoise(p * 2.85 + vec2(13.7, 5.9), 23.0);
    float nE = gdNoise(mat2(.8, -.6, .6, .8) * p * 7.2 + vec2(2.3, 17.4), 29.0);
    float allowD = 1.0 - smoothstep(.22, .86, px * 2.85);
    float allowE = 1.0 - smoothstep(.18, .75, px * 7.2);
    float earth = ((nC - .5) * .25 + (nD - .5) * .17 * allowD + (nE - .5) * .21 * allowE) * nearBlend * strength.x;
    c *= 1.0 + earth;
    c = mix(c, c * vec3(1.075, 1.05, .99), smoothstep(.58, .86, nC * .6 + nD * .4) * .26 * nearBlend * strength.x);
    c = mix(c, c * vec3(.84, .87, .89), smoothstep(.60, .88, 1.0 - (nC * .55 + nD * .45)) * .20 * nearBlend * strength.x);

    // Wind-laid litter: one pale straw layer and one darker flattened layer.
    vec2 s1 = gdStemLayer(p + vec2(1.7, 3.1), footprint, 7.0, .33, .60 * strength.y);
    vec2 s2 = gdStemLayer(p * 1.07 + vec2(11.2, 5.3), footprint, 19.0, .49, .42 * strength.y);
    vec3 pale = tint * (.68 + s1.y * .24);
    c = mix(c, mix(base * vec3(.80, .78, .73), pale, .58), s1.x * nearBlend);
    vec3 dark = mix(base, tint, .16) * .68;
    c = mix(c, dark, s2.x * .72 * nearBlend);

    // Sparse broken clods/stones; small, irregular and close to the earth
    // colour so they read as grit in the soil, never bright coin confetti.
    vec2 pb = gdPebbleLayer(p + vec2(5.3, 1.9), footprint, 31.0, .35, .125 * strength.z);
    vec3 stone = mix(base * vec3(.80, .80, .80), tint, .28) * (.88 + pb.y * .22);
    c = mix(c, stone, pb.x * .54 * nearBlend);
  }
  // Thin sward edges and track fringes: where cover is breaking, lift the dust
  // slightly and add a touch of dry litter without drawing an outline.
  float edge = smoothstep(.05, .24, coverDensity) * (1.0 - smoothstep(.30, .60, coverDensity));
  c *= 1.0 + edge * (0.055 + 0.035 * gdNoise(p * 3.4 + vec2(9.1, 1.3), 43.0)) * nearBlend;
  return c;
}

/** The clod p stands on: irregular flat-topped pieces of earth, one per
 * jittered cell. Returns (a random tilt, how near its broken edge). */
vec3 gdClod(vec2 p, float salt) {
  // The four nearest cells are enough while no piece strays far from its own.
  vec2 c = floor(p - .5), f = p - c, tilt = vec2(0.0);
  float best = 9.0, next = 9.0;
  for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    float h = gdCellHash(c + o, salt), k = fract(h * 71.37);
    vec2 d = o + .5 + .7 * (vec2(h, k) - .5) - f;
    float m = dot(d, d);
    if (m < best) { next = best; best = m; tilt = vec2(fract(h * 211.7), fract(h * 437.3)) - .5; } else next = min(next, m);
  }
  return vec3(tilt, 1.0 - smoothstep(.0, .16, sqrt(next) - sqrt(best)));
}
/** Clods in relief, for one light: each flat piece turned to the sun is lit
 * and each turned away is shaded, more the lower the sun, with a little dark
 * in the breaks between. A multiplier around 1; 1 once a clod nears a pixel. */
float groundRelief(vec2 p, float distanceM, vec2 footprint, float grain, vec3 toSun) {
  float px = max(footprint.x, footprint.y);
  float seen = (1.0 - smoothstep(.10, .42, px * 17.0)) * (1.0 - smoothstep(8.0, 18.0, distanceM));
  if (seen <= .001 || toSun.y <= 0.0) return 1.0;
  float flat_ = max(length(toSun.xz), .0001), low = min(flat_ / max(toSun.y, .2), 2.4) + .35;
  // Crumbled in some places, smoothed and trodden in others.
  seen *= .45 + .55 * smoothstep(.35, .65, gdNoise(p * 1.9 + vec2(3.3, 14.1), 71.0));
  // Bent a little, so the pieces vary in size and never line up like tiles.
  vec2 q = mat2(.8, -.6, .6, .8) * p * 17.0;
  q += .42 * vec2(sin(q.y * 1.13 + sin(q.x * .41) * 2.0), sin(q.x * .97 + sin(q.y * .53) * 2.0));
  vec3 clod = gdClod(q, 61.0);
  float lift = dot(clod.xy, mat2(.8, -.6, .6, .8) * (toSun.xz / flat_)) * low * .15;
  return clamp(1.0 + (lift - clod.z * .05) * grain * seen, .74, 1.24);
}
`;

/** Applies the relief with the scene's sun (three lists the shadow caster
 * first). Needs `detailP`; pass the distance and the grain strength. */
export const groundReliefFragment = (distance: string, grain: string): string => /* glsl */ `
#if NUM_DIR_LIGHTS > 0
diffuseColor.rgb *= groundRelief(detailP, ${distance}, fwidth(detailP), ${grain}, inverseTransformDirection(directionalLights[0].direction, viewMatrix));
#endif
`;
