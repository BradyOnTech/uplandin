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
#ifdef UPLAND_NOISE_MAP
  return uplandMapNoise(p, floor(vec2(salt * 7.3, salt * 11.9)));
#else
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = gdCellHash(i, salt), b = gdCellHash(i + vec2(1.0, 0.0), salt);
  float c = gdCellHash(i + vec2(0.0, 1.0), salt), d = gdCellHash(i + vec2(1.0, 1.0), salt);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
#endif
}

/** One jittered layer of short dry stems laid by the wind. Returns (mask, seed). */
vec2 gdStemLayer(vec2 p, vec2 footprint, float salt, float cell, float spread) {
  // Past this even the widest stem is thinner than a pixel, and fully faded.
  if (max(footprint.x, footprint.y) > .039 * cell) return vec2(0.0, .5);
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
  if (max(footprint.x, footprint.y) > .062 * cell) return vec2(0.0, .5);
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
    float allowD = 1.0 - smoothstep(.22, .86, px * 2.85);
    float allowE = 1.0 - smoothstep(.18, .75, px * 7.2);
    float nE = allowE > 0.0 ? gdNoise(mat2(.8, -.6, .6, .8) * p * 7.2 + vec2(2.3, 17.4), 29.0) : .5;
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

/** Smooth noise with its own slope: (height 0..1, d/dx, d/dy). */
vec3 gdWave(vec2 p, float salt) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = gdCellHash(i, salt), b = gdCellHash(i + vec2(1.0, 0.0), salt);
  float c = gdCellHash(i + vec2(0.0, 1.0), salt), d = gdCellHash(i + vec2(1.0, 1.0), salt);
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}
/** The stone or crumb p stands on, one to a cell at most: (slope of its
 * dome in x and y, how much of the pixel it covers, its own seed). */
vec4 gdGravel(vec2 p, float px, float salt, float cell, float density) {
  vec2 q = p / cell, c = floor(q), f = q - c;
  float h = gdCellHash(c, salt);
  if (h > density) return vec4(0.0);
  float k = fract(h * 917.31), m = fract(h * 5231.7), n = fract(h * 13757.3);
  float size = mix(.17, .40, k * k);
  // Kept inside its own cell, so no stone is ever cut off square.
  vec2 d = f - .5 - (vec2(m, n) - .5) * (1.0 - 2.0 * size) * .92;
  float turn = n * 6.2831853, ca = cos(turn), sa = sin(turn);
  vec2 l = vec2(ca * d.x + sa * d.y, (ca * d.y - sa * d.x) * mix(1.1, 1.75, m)) / size;
  // Broken, not round: a few flat faces struck off the edge.
  float around = atan(l.y, l.x), r = length(l) * (1.0 + .11 * sin(around * 3.0 + h * 91.0) + .06 * sin(around * 5.0 + m * 6.28));
  float aa = clamp(px / (cell * size), .02, 1.0), cover = 1.0 - smoothstep(1.0 - aa * 1.5, 1.0 + aa * .5, r);
  vec2 slope = -l * smoothstep(.25, 1.0, r) * 1.7;
  return vec4(ca * slope.x - sa * slope.y, sa * slope.x + ca * slope.y, cover, m);
}
/** The ground's own small shape under one light: rolls and hollows a hand
 * across, crumbled earth, and loose stones that catch the sun on one side
 * and throw a shadow on the other. Each size fades out before it is thinner
 * than a pixel, so nothing crawls. A colour multiplier around 1. */
vec3 groundRelief(vec2 p, float distanceM, vec2 footprint, float grain, float stones, vec3 toSun) {
  // Between a pixel's long and short side on the ground: judged by the long
  // one alone, everything a few steps ahead would be ironed flat.
  float across = length(dFdx(p)), away = length(dFdy(p));
  float px = min(max(footprint.x, footprint.y), pow(max(across, away), .62) * pow(max(min(across, away), 1e-6), .38));
#ifdef GROUND_RELIEF_LITE
  float reach = 1.0 - smoothstep(9.0, 20.0, distanceM);
#else
  float reach = 1.0 - smoothstep(20.0, 44.0, distanceM);
#endif
  if (reach <= .001) return vec3(1.0);
  vec2 slope = vec2(0.0), q = mat2(.8, -.6, .6, .8) * p; float hollow = 0.0;
  // Each size of roughness: (cells a metre, height in metres, sharpness).
  vec3 w = gdWave(q * 2.3 + vec2(5.1, 1.7), 53.0);
  slope += w.yz * 2.3 * .050; hollow += (w.x - .5) * .22;
  float seen = 1.0 - smoothstep(.16, .5, px * 7.0);
  if (seen > .001) { w = gdWave(q * 7.0 + w.yz * .35, 59.0); slope += w.yz * 7.0 * .021 * seen; hollow += (w.x - .5) * .24 * seen; }
#ifndef GROUND_RELIEF_LITE
  // Crumbled in some places, smoothed and trodden in others.
  float crumbled = .35 + .65 * smoothstep(.32, .68, gdNoise(p * 1.4 + vec2(3.3, 14.1), 71.0));
  seen = (1.0 - smoothstep(.16, .5, px * 21.0)) * crumbled;
  if (seen > .001) {
    // Turned and bent against the size above, so no break runs true for long.
    vec2 b = mat2(.31, .95, -.95, .31) * q * 21.0;
    b += .30 * vec2(sin(b.y * 1.31 + sin(b.x * .47) * 2.1), sin(b.x * 1.17 + sin(b.y * .59) * 2.1)) + w.yz * .3;
    w = gdWave(b, 61.0); w.yz = mat2(.31, -.95, .95, .31) * w.yz;
    // Folded once: ridges and pits, as earth breaks, not soft waves.
    float mid = w.x - .5, bent = sqrt(mid * mid + .004), fold = 1.0 - bent * 2.0;
    slope -= w.yz * 21.0 * .0078 * seen * mid / bent; hollow -= fold * fold * .15 * seen;
  }
  seen = (1.0 - smoothstep(.16, .5, px * 62.0)) * crumbled;
  if (seen > .001) { w = gdWave(mat2(.62, .78, -.78, .62) * q * 62.0 + w.yz, 67.0); slope += mat2(.62, -.78, .78, .62) * w.yz * 62.0 * .0034 * seen; hollow += (w.x - .5) * .22 * seen; }
#endif
  slope = mat2(.8, .6, -.6, .8) * slope * grain;
  vec3 tone = vec3(1.0 + hollow * grain);
  float sunny = 0.0; vec2 along = vec2(0.0);
  if (toSun.y > 0.0) { sunny = smoothstep(0.0, .12, toSun.y); along = -toSun.xz / max(toSun.y, .28); }
  // Loose stones in two sizes, thick in some places and missing in others.
  float strewn = stones * (.25 + 1.1 * smoothstep(.42, .8, gdNoise(p * .55 + vec2(21.0, 8.0), 73.0)));
#ifdef GROUND_RELIEF_LITE
  // The larger stones only, lit but casting nothing.
  seen = 1.0 - smoothstep(.10, .34, px / .115);
  if (seen > .001) {
    vec4 stone = gdGravel(p, px, 83.0, .115, strewn * .30);
    slope = mix(slope, stone.xy, stone.z * seen);
    tone = mix(tone, mix(vec3(.92, .95, 1.0), vec3(1.42, 1.38, 1.30), stone.w), stone.z * seen);
  }
#else
  for (int i = 0; i < 2; i++) {
    float cell = i == 0 ? .115 : .042, salt = i == 0 ? 83.0 : 89.0;
    seen = 1.0 - smoothstep(.10, .34, px / cell);
    if (seen <= .001) continue;
    float density = strewn * (i == 0 ? .30 : .52);
    // The shadow lies on the ground the far side from the sun.
    float shade = gdGravel(p - along * cell * .15, px * 2.0, salt, cell, density).z * sunny;
    vec4 stone = gdGravel(p, px, salt, cell, density);
    tone *= 1.0 - .42 * shade * seen * (1.0 - stone.z);
    slope = mix(slope, stone.xy, stone.z * seen);
    vec3 rock = mix(vec3(.92, .95, 1.0), vec3(1.42, 1.38, 1.30), stone.w);
    tone = mix(tone, rock, stone.z * seen);
  }
#endif
  // Lambert on the small slope against lambert on level ground.
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  float lit = max(dot(n, toSun), 0.0) / max(toSun.y, .16);
  float shape = mix(.88 + .12 * n.y, 1.0 + (min(lit, 2.1) - 1.0) * .62, sunny);
  return mix(vec3(1.0), clamp(tone * shape, .38, 1.75), reach);
}
`;

const LITE_RELIEF = '#define GROUND_RELIEF_LITE\n';
/** Lite draws the rolls, hollows and larger stones only, close in: a phone
 * has no pixels to spare for crumbs. Set before any material compiles. */
export function installGroundRelief(chunks: Record<string, string>, lite: boolean): void {
  const plain = chunks.common.replace(LITE_RELIEF, '');
  chunks.common = lite ? LITE_RELIEF + plain : plain;
}

/** Applies the relief with the scene's sun (three lists the shadow caster
 * first). Needs `detailP`; pass the distance and the grain and stone strengths. */
export const groundReliefFragment = (distance: string, grain: string, stones = '.6'): string => /* glsl */ `
#if NUM_DIR_LIGHTS > 0
diffuseColor.rgb *= groundRelief(detailP, ${distance}, fwidth(detailP), ${grain}, ${stones}, inverseTransformDirection(directionalLights[0].direction, viewMatrix));
#endif
`;

/** The same small shape on a trail's own ribbon, so worn earth is earth too,
 * with its soft edge crumbled into the ground beside it. Call after the
 * material's own replacements; `world` is its world xz varying. */
export function addTrailRelief(shader: { fragmentShader: string }, world: string, grain: number, stones: number): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${GROUND_DETAIL_GLSL}`)
    .replace('#include <alphamap_fragment>', `{
      vec2 detailP = ${world}; float trailDistance = length(${world} - cameraPosition.xz);
      ${groundReliefFragment('trailDistance', grain.toFixed(2), stones.toFixed(2))}
      float trailNear = 1.0 - smoothstep(14.0, 34.0, trailDistance);
      float trailBreak = gdNoise(detailP * 8.0, 97.0) * .6 + gdNoise(detailP * 23.0, 101.0) * .4 - .5;
      diffuseColor.a = clamp(diffuseColor.a + trailBreak * 3.2 * diffuseColor.a * (1.0 - diffuseColor.a) * trailNear, 0.0, 1.0);
    }
    #include <alphamap_fragment>`);
}
