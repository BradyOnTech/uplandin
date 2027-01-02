import * as THREE from 'three';
import type { Condition } from '../game/conditions';
import type { Month } from '../game/season';
import type { TimeOfDay, TodSpec } from './palette';
import { SHARPTAIL_FIELD_GLSL, SHARPTAIL_SEASON, SHARPTAIL_SNOW } from './sharptailField';

/**
 * The day on the ground: season, wetness, frost, snow and the wind's sheen,
 * read by every lit surface on both tiers.
 *
 * One shared set of values (the same shared-array scheme as the grade, fog
 * and ground light) and one include, applied in three's shared
 * `normal_fragment_maps` chunk before lighting, at each surface's world
 * position and normal. It reaches terrain, legacy and kit vegetation,
 * props and the far country without per-system hooks:
 *   - season: the month's colour ramp on vegetation (hue-picked from the
 *     surface's own colour: straw, grass and leaf, never soil, rock, paint
 *     or the dog), green swales in September, bleached grass by November;
 *   - wetness: rain darkens the ground and gives it a sky sheen;
 *   - frost: whitens upward faces and grass tips, burns off over the hunt
 *     where the sun reaches, and lingers in shade, north faces and low
 *     ground (read from the ground light's sky map, whose blue channel holds
 *     the ground's height);
 *   - snow: on upward faces, deeper on lee slopes, scoured off windward,
 *     broken into drifts, with grass blades (upright normals) poking through;
 *   - wind: bands of sheen rolling downwind across the grass at the speed of
 *     the hunt's one wind.
 * Surfaces are weathered only near the ground (within a few metres of the
 * map's height), never the skinned dog, never a material
 * marked with `exemptFromField` (the birds, and what the hunter holds).
 *
 * Every value is a departure from neutral, so zeros leave the scene as it
 * was. A shader of another kind can adopt the layer with `FIELD_GLSL` and
 * `fieldConditionsUniforms()` (it also needs the ground light's), calling
 * `uplandFieldColor(albedo, world, worldNormal, surface, plant, woody, wet)`
 * with surface 1 for lit things, plant 1 for instanced grass/cover, and woody
 * 1 for merged ground-kit woody crowns and bark.
 */

export const FIELD_UNIFORM = 'uplandField';
/** Defined by a material that takes its leaves through the year itself. */
export const OWN_LEAF_YEAR = 'UPLAND_OWN_LEAF_YEAR';
const SLOTS = 7;
export const FIELD_SLOTS = SLOTS;
/**
 * Slot layout (vec4 each): 0 vegetation tint - 1 (rgb), saturation - 1;
 * 1 bleach, September swales, slough ice (0 to 1), snow cover; 2 wetness, frost, frost
 * burn-off (0 to 1), wind sheen; 3 wind direction (x, z, toward), wind phase
 * (metres travelled), snow drift; 4 sky map height floor, height span, low
 * ground (cold-air pooling) height, map ready; 5 wet sheen colour; 6 the
 * sun's level direction (x, z), leaves' green-up and fall (0 to 1).
 */
export const FIELD = new Float32Array(SLOTS * 4);

export function fieldConditionsUniforms(): Record<string, THREE.IUniform> {
  return { [FIELD_UNIFORM]: { value: FIELD } };
}

/** The define that keeps a material out of the field's weather. */
export const FIELD_EXEMPT = 'UPLAND_FIELD_EXEMPT';

/** Keep a material out of the day's weather. Birds keep their own colours:
 * snow on a bird's back over snowy ground, or frost on a covey sitting in
 * the cover, would hide the bird. `kind` names what it is for review tools. */
export function exemptFromField<T extends THREE.Material>(material: T, kind = 'surface'): T {
  material.defines = { ...material.defines, [FIELD_EXEMPT]: '' };
  material.userData.fieldExempt = kind;
  return material;
}

/** Keep everything under `root` out of the day's weather: the gun, the glove
 * and the hawk are carried, not lain on. Call before it is first drawn. */
export function exemptHeld<T extends THREE.Object3D>(root: T): T {
  root.traverse(object => {
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const one of Array.isArray(material) ? material : material ? [material] : []) if (one.defines?.[FIELD_EXEMPT] === undefined) exemptFromField(one, 'held');
  });
  return root;
}

/** Needs `uplandSkyMap`, `uplandGround` and `uplandNoise` (groundLight.ts). */
export const FIELD_GLSL = /* glsl */`
#define UPLAND_FIELD_LIT
#ifndef UPLAND_LEAF_YEAR
uniform vec4 ${FIELD_UNIFORM}[${SLOTS}];
#endif
/** Vegetation by colour: yellow through green, with some chroma. */
float uplandVegetation(vec3 c) {
  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  return smoothstep(0.0, .07, c.g - c.b) * smoothstep(-.02, .05, c.g - c.r * .62) * smoothstep(.02, .07, chroma);
}
/** Leaves by colour (in a near-sRGB space): orange through gold to leaf
 * green with real chroma; never dark, greyed evergreens, red paint or rock. */
float uplandLeaf(vec3 c) {
  vec3 s = sqrt(max(c, vec3(0.0)));
  float chroma = max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b));
  return smoothstep(.07, .13, chroma) * smoothstep(.0, .05, s.g - s.b)
    * smoothstep(.40, .48, s.g / max(s.r, 1e-3)) * smoothstep(.42, .56, s.r / max(s.g, 1e-3));
}
/** A crown through the leaf year: September's summer green from the same
 * value, then turned russet, then bare grey-brown twigs a little darker. */
vec3 uplandCrown(vec3 c, float k, vec2 leaf) {
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = mix(c, vec3(.6, 1.2, .185) * l, k * leaf.x);
  vec3 gone = mix(vec3(1.93, .79, .29) * l * .85, vec3(1.16, .96, .91) * mix(l, .13, .65), smoothstep(.35, .9, leaf.y));
  return mix(c, gone, k * smoothstep(0.0, .5, leaf.y));
}
/** The ground's height, openness, map inside and crest here (x height,
 * y open, z inside map, w crest -1..1). */
vec4 uplandGroundAt(vec2 xz) {
  vec4 m = uplandGround[0];
  vec2 uv = (xz - m.xy) * m.zw;
  vec4 t = texture2D(uplandSkyMap, uv);
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0) * ${FIELD_UNIFORM}[4].w;
  return vec4(${FIELD_UNIFORM}[4].x + t.b * ${FIELD_UNIFORM}[4].y, mix(1.0, t.r, inside), inside,
    mix(0.0, t.g * 2.0 - 1.0, inside));
}
${SHARPTAIL_FIELD_GLSL}
vec3 uplandFieldColor(vec3 c, vec3 world, vec3 n, float surface, float plant, float woody, out float wet) {
  vec4 f0 = ${FIELD_UNIFORM}[0], f1 = ${FIELD_UNIFORM}[1], f2 = ${FIELD_UNIFORM}[2], f3 = ${FIELD_UNIFORM}[3], f4 = ${FIELD_UNIFORM}[4], f6 = ${FIELD_UNIFORM}[6];
  vec4 f5 = ${FIELD_UNIFORM}[5];
  vec4 g = uplandGroundAt(world.xz);
  float above = max(world.y - g.x, 0.0) * g.z;
  // Tree crowns over the ground layer keep the leaf year. Each part of the
  // day below is skipped on a day without it (the same for every fragment).
  // The ground kit's own shader does this for its leaves (kitShader.ts).
  #ifndef ${OWN_LEAF_YEAR}
  if (f6.z + f6.w > 0.0) {
    float crown = surface * smoothstep(3.5, 6.0, above) * uplandLeaf(c);
    if (crown > 0.0) c = uplandCrown(c, crown, f6.zw);
  }
  #endif
  surface *= 1.0 - smoothstep(3.0, 6.0, above);
  wet = 0.0;
  if (surface <= 0.0) return c;
  // Plants by their colour (straw to green), or any instanced plant.
  // Merged woody crowns keep their own warm leaf palette: the grass tint,
  // bleach and swale green never apply to them.
  float rawVeg = max(uplandVegetation(c), plant * smoothstep(.02, .07, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)))) * surface;
  float veg = rawVeg * (1.0 - woody);
  float lum = dot(c, vec3(.2126, .7152, .0722));
  // Season: the month's tint and saturation, bleaching, green swales.
  vec3 s = c * (1.0 + f0.rgb);
  s = mix(vec3(dot(s, vec3(.2126, .7152, .0722))), s, 1.0 + f0.a);
  s = mix(s, vec3(lum * 1.22), f1.x);
  float low = 1.0 - smoothstep(f4.z, f4.z + 6.0, world.y);
  // Green swales are the hollows and draws, not all low country.
  // Sharptail limits the September green to its swale pockets.
  float greenSwale = f1.y * clamp((1.0 - g.y) * 2.5 + low * .25, 0.0, 1.0);
  vec3 greenTint = vec3(.72, 1.06, .66);
  if (f5.a > .5) {
    greenSwale = f1.y * sharptailGreenPocket(g.y);
    greenTint = vec3(.68, 1.12, .60);
  }
  s = mix(s, s * greenTint, greenSwale);
  c = mix(c, s, veg);
  // Wind: bands of sheen rolling downwind across the grass.
  vec2 across = vec2(-f3.y, f3.x);
  float wave = uplandNoise(vec2((dot(world.xz, f3.xy) - f3.z) / 9.0, dot(world.xz, across) / 26.0));
  c *= 1.0 + f2.w * (wave - .5) * 2.0 * veg;
  // Sharptail's warm bleached tips: upper blades catch the pale straw sun
  // while roots keep the community colour.
  if (f5.a > .5) {
    float tip = sharptailWarmTip(above) * plant;
    c = mix(c, c * vec3(1.08, 1.07, .98) + vec3(.018, .017, .010), tip * (.42 + f1.x * .90));
  }
  // Wet ground darkens; the sheen is added with the light.
  if (f2.x > 0.0) {
    wet = f2.x * surface;
    c *= 1.0 - wet * (.38 - .14 * rawVeg);
    wet *= 1.0 - plant;
  }
  float facing = clamp(n.y, 0.0, 1.0);
  // Frost: burns off where the sun reaches; open level ground is in the sun,
  // while faces turned from it, hollows and the cold low ground keep it.
  if (f2.y > 0.0) {
    float sunward = clamp(n.y * .85 + dot(n.xz, f6.xy) * .7, 0.0, 1.0);
    float linger = max(max(1.0 - g.y * g.y, low), 1.0 - sunward);
    float frost = f2.y * (1.0 - f2.z * (1.0 - linger)) * surface;
    float frostNoise = .7 + .6 * uplandNoise(world.xz / 2.7 + vec2(5.0, 11.0));
    if (woody > 0.5) {
      // Woody crowns take a thin rime on leaf faces only; bark and lower
      // planes stay their own colour instead of turning white plates.
      float rime = frost * uplandLeaf(c) * (.30 + .34 * smoothstep(.55, .92, facing)) * frostNoise;
      c = mix(c, vec3(.7, .75, .8), clamp(rime, 0.0, 1.0) * .20);
    } else {
      // Hoar on the ground's open faces and a silver rime on the grass (plant
      // normals often point up, so they take a fixed share), broken, not paint.
      frost *= mix(.2 + .8 * smoothstep(.3, .95, facing), .62, plant);
      frost *= frostNoise;
      c = mix(c, vec3(.7, .75, .8), clamp(frost, 0.0, 1.0) * .36);
    }
  }
  // Snow: upward faces, deeper in the lee, broken into drifts, with the
  // grass standing through it. The fine drift detail settles to its mean
  // with distance so far snow does not sparkle.
  if (f1.w > 0.0) {
    if (woody > 0.5) {
      // Woody crowns and bark: only leaf faces take a light dusting, with
      // the drift broken across the crown; bark keeps its own colour.
      float drift = 1.0 + f3.w * dot(n.xz, f3.xy);
      float fine = mix(uplandNoise(world.xz / 2.3), .5, smoothstep(25.0, 90.0, length(world - cameraPosition)));
      float drifts = uplandNoise(world.xz / 7.0 + vec2(13.0, 3.0)) * .6 + fine * .4;
      float dust = uplandLeaf(c) * smoothstep(.62, .93, facing) * (.45 + .55 * drifts) * drift;
      c = mix(c, vec3(.82, .85, .9), clamp(f1.w * dust, 0.0, 1.0) * .18);
    } else if (f5.a > .5) {
      // Sharptail: scoured crowns, snow gathered in slope/lee hollows along
      // the wind, with cool blue in the hollows and shade.
      float slope = length(n.xz);
      float lee = dot(n.xz / max(slope, 1e-4), f3.xy) * smoothstep(.015, .075, slope);
      float along = dot(world.xz, f3.xy), acrossWind = dot(world.xz, across);
      float broad = uplandNoise(vec2(along / ${SHARPTAIL_SNOW.alongM.toFixed(1)}, acrossWind / ${SHARPTAIL_SNOW.acrossM.toFixed(1)}) + vec2(13.0, 3.0));
      float fine = mix(uplandNoise(vec2(along / ${SHARPTAIL_SNOW.fineAlongM.toFixed(1)}, acrossWind / ${SHARPTAIL_SNOW.fineAcrossM.toFixed(2)})), .5,
        smoothstep(25.0, 90.0, length(world - cameraPosition)));
      float driftN = broad * .62 + fine * .38;
      float snow = sharptailSnowCover(clamp(n.y, 0.0, 1.0), g.y, g.w, lee, driftN, f1.w, surface, plant);
      float sunward = clamp(n.y * .85 + dot(n.xz, f6.xy) * .7, 0.0, 1.0);
      c = mix(c, sharptailSnowColor(1.0 - smoothstep(.70, .865, g.y), sunward, g.w), clamp(snow, 0.0, 1.0));
    } else {
      float drift = 1.0 + f3.w * dot(n.xz, f3.xy);
      float fine = mix(uplandNoise(world.xz / 2.3), .5, smoothstep(25.0, 90.0, length(world - cameraPosition)));
      float drifts = uplandNoise(world.xz / 7.0 + vec2(13.0, 3.0)) * .6 + fine * .4;
      float snow = f1.w * smoothstep(.55, .86, facing) * drift;
      snow = smoothstep(.3, .7, snow + (drifts - .5) * .55) * surface * (1.0 - .78 * plant);
      c = mix(c, vec3(.82, .85, .9), clamp(snow, 0.0, 1.0));
    }
  }
  return c;
}`;

const SURFACE = /* glsl */`
float uplandWet = 0.0;
#if defined( USE_FOG ) && defined( UPLAND_FIELD_LIT ) && !defined( ${FIELD_EXEMPT} )
{
	// Not the skinned dog; instanced plants and merged woody crowns are
	// separate classes (2 grass, 3 woody). What the hunter holds opts out by
	// material, so the ground is weathered right up to a low eye.
	float uplandSurface = min( vUplandSurface, 1.0 );
	float uplandPlant = step( 1.5, vUplandSurface ) * step( vUplandSurface, 2.5 );
	float uplandWoody = step( 2.5, vUplandSurface );
	vec3 uplandWorldNormal = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
	diffuseColor.rgb = uplandFieldColor( diffuseColor.rgb, cameraPosition + vFogRay, uplandWorldNormal, uplandSurface, uplandPlant, uplandWoody, uplandWet );
	// Only open, upward ground takes a wet sheen; blades and rock faces do not.
	uplandWet *= smoothstep( .6, .95, uplandWorldNormal.y );
}
#endif`;
const SHEEN = /* glsl */`
// Wet ground catches the sky at a glancing angle.
reflectedLight.indirectDiffuse += ${FIELD_UNIFORM}[5].rgb * uplandWet * pow( 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 ), 5.0 ) * .16;`;
const MARK = '// upland field conditions';

/**
 * Patch three's normal-map and lights chunks and built-in uniforms. Must run
 * before any material compiles, after the atmosphere and ground light (it
 * uses their fog varyings and sky map). Returns false, leaving everything
 * alone, if three's chunks no longer read as expected.
 */
export function installFieldConditions(
  chunks: Record<string, string> = THREE.ShaderChunk as unknown as Record<string, string>,
  lib: Record<string, { uniforms: Record<string, THREE.IUniform> }> = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>,
): boolean {
  const maps = chunks.normal_fragment_maps, end = chunks.lights_fragment_end, pars = chunks.lights_pars_begin;
  if (maps === undefined || !end?.includes('reflectedLight') || !pars?.includes('uplandGroundLight')) return false;
  if (!maps.includes(MARK)) {
    chunks.lights_pars_begin = `${pars}\n${MARK}${FIELD_GLSL}`;
    chunks.normal_fragment_maps = `${maps}\n${MARK}${SURFACE}`;
    chunks.lights_fragment_end = `${end}\n${MARK}${SHEEN}`;
  }
  for (const shader of Object.values(lib)) Object.assign(shader.uniforms, fieldConditionsUniforms());
  return true;
}

/** A month's colours on one ground's vegetation. */
export interface SeasonLook {
  tint: readonly [number, number, number];
  saturation: number;
  bleach: number;
  swales: number;
  /** Snow lying on the ground whatever the day. */
  snow: number;
  /** Ice on the sloughs and stock dams, from the margins in. */
  ice: number;
  /** Tree crowns back toward summer green (0 the authored October crown). */
  leafGreen: number;
  /** Leaves turned and fallen: .5 russet, 1 bare twigs. */
  leafFall: number;
}

const SEASON: Readonly<Record<Month, SeasonLook>> = {
  // Still green in the swales and the trees, the uplands curing.
  September: { tint: [-.04, .03, -.05], saturation: .03, bleach: 0, swales: .6, snow: 0, ice: 0, leafGreen: .55, leafFall: 0 },
  // The colour peak: copper bluestem, gold cheat, red sumac, gold belts.
  October: { tint: [.03, 0, -.05], saturation: .14, bleach: 0, swales: .12, snow: 0, ice: 0, leafGreen: 0, leafFall: 0 },
  // Bleached and windy, the belts mostly bare.
  November: { tint: [.01, -.01, -.03], saturation: -.22, bleach: .16, swales: 0, snow: 0, ice: .3, leafGreen: 0, leafFall: .78 },
  // Winter: bleached straw under lying snow, bare crowns.
  December: { tint: [0, -.01, -.02], saturation: -.34, bleach: .26, swales: 0, snow: .4, ice: .85, leafGreen: 0, leafFall: 1 },
  January: { tint: [0, -.01, -.02], saturation: -.4, bleach: .3, swales: 0, snow: .55, ice: 1, leafGreen: 0, leafFall: 1 },
};

/** Each ground's departures from the plains year. */
const REGION_SEASON: Readonly<Record<string, Partial<Record<Month, Partial<SeasonLook>>>>> = {
  // Southern Plains: the creek timber turns late and winters are mostly open.
  'quail-fields': { September: { leafGreen: .7 }, October: { leafGreen: .3 }, November: { ice: 0, leafFall: .3 },
    December: { snow: 0, ice: .2, leafFall: .85 }, January: { snow: .1, ice: .35 } },
  // Cheatgrass cures by early summer, so September is the driest straw of
  // the year; it greens after the November rains.
  'chukar-ridge': { September: { tint: [.03, .005, -.05], saturation: -.05, bleach: .1, swales: 0, leafGreen: .4 },
    November: { tint: [-.04, .05, -.04], saturation: -.06, bleach: .04 }, December: { snow: .3 } },
  // The Coteau stays warm-cured in September with green swale pockets,
  // and whitens through winter (see sharptailField.ts).
  'sharptail-prairie': SHARPTAIL_SEASON,
  // Farm ground: September's stubble is straw; only the slough margins and
  // the CRP keep some green.
  'pheasant-coverts': { September: { tint: [-.02, .015, -.03], swales: .3 } },
};

/** Weather is rolled apart from the month, so a hunt can meet snow in any of
 * them: by the time it snows, the leaves are down. */
export function seasonLook(areaId: string, month: Month, condition?: Condition): SeasonLook {
  const look = { ...SEASON[month], ...(REGION_SEASON[areaId]?.[month] ?? {}) };
  return condition === 'snow' ? { ...look, leafGreen: 0, leafFall: Math.max(look.leafFall, .85) } : look;
}

const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The shader's leaf year (uplandLeaf, uplandCrown) for a crown colour in
 * linear light, for meshes built on the CPU (the far country's tree rows). */
export function crownColor(c: THREE.Color, green: number, fall: number): THREE.Color {
  const r = Math.sqrt(Math.max(0, c.r)), g = Math.sqrt(Math.max(0, c.g)), b = Math.sqrt(Math.max(0, c.b));
  const k = smoothstep(.07, .13, Math.max(r, g, b) - Math.min(r, g, b)) * smoothstep(0, .05, g - b)
    * smoothstep(.40, .48, g / Math.max(r, 1e-3)) * smoothstep(.42, .56, r / Math.max(g, 1e-3));
  if (!(k > 0)) return c;
  const l = .2126 * c.r + .7152 * c.g + .0722 * c.b;
  const mix = (x: number, y: number, t: number) => x + (y - x) * t;
  const kg = k * green, bare = smoothstep(.35, .9, fall), kf = k * smoothstep(0, .5, fall), twig = mix(l, .13, .65);
  const turned = [1.93 * l * .85, .79 * l * .85, .29 * l * .85], grey = [1.16 * twig, .96 * twig, .91 * twig];
  const leaf = [mix(c.r, .6 * l, kg), mix(c.g, 1.2 * l, kg), mix(c.b, .185 * l, kg)];
  return c.setRGB(mix(leaf[0], mix(turned[0], grey[0], bare), kf), mix(leaf[1], mix(turned[1], grey[1], bare), kf), mix(leaf[2], mix(turned[2], grey[2], bare), kf));
}

/** What a condition does to the ground and air. */
export interface WeatherLook {
  wetness: number;
  frost: number;
  snow: number;
  /** Overcast over the sky (0 clear to 1 full deck). */
  overcast: number;
  /** Scales the sun and the distance fog. */
  sun: number;
  fog: number;
  /** Extra bleach and dust (hot days). */
  dust: number;
}

const WEATHER: Readonly<Record<Condition, WeatherLook>> = {
  mild: { wetness: 0, frost: 0, snow: 0, overcast: 0, sun: 1, fog: 1, dust: 0 },
  frost: { wetness: 0, frost: 1, snow: 0, overcast: 0, sun: 1, fog: .9, dust: 0 },
  hot: { wetness: 0, frost: 0, snow: 0, overcast: 0, sun: 1.05, fog: 1.25, dust: .1 },
  rain: { wetness: .85, frost: 0, snow: 0, overcast: .92, sun: .4, fog: 1.6, dust: 0 },
  snow: { wetness: .15, frost: 0, snow: .92, overcast: .8, sun: .52, fog: 1.4, dust: 0 },
};

export function weatherLook(condition: Condition): WeatherLook { return WEATHER[condition]; }

const grey = new THREE.Color(), tmp = new THREE.Color();
const toward = (hex: number, target: number, t: number) => tmp.setHex(hex).lerp(grey.setHex(target), t).getHex();

/** The breezy day each hour's sky was authored for (vegetationWindStrength). */
export const AUTHORED_WIND = .65;

/**
 * The hour's light under a condition: an overcast deck greys and lowers the
 * sky, drops the sun and lifts the shade; fog thickens and greys in rain,
 * whitens in snow; heat hazes the far land warm. `wind` (0 calm to 1
 * strong) breaks up the sky on a wild day and clears it on a still one.
 */
export function weatherSpec(spec: TodSpec, condition: Condition, wind = AUTHORED_WIND): TodSpec {
  const w = WEATHER[condition];
  if (wind !== AUTHORED_WIND) spec = { ...spec, cloudAmount: Math.min(1, Math.max(0, spec.cloudAmount + (wind - AUTHORED_WIND) * .9)) };
  if (condition === 'mild') return spec;
  // A frost morning is clear, still air.
  if (condition === 'frost') return { ...spec, fogDensity: spec.fogDensity * w.fog };
  const deck = condition === 'snow' ? 0xaeb7c0 : 0x8e9aa2;
  const o = w.overcast;
  return {
    ...spec,
    skyTop: toward(spec.skyTop, condition === 'snow' ? 0x9eabb8 : 0x566774, o),
    skyMid: toward(spec.skyMid, deck, o),
    skyHorizon: toward(spec.skyHorizon, condition === 'snow' ? 0xd8dadd : 0xb0b1aa, o),
    hotStrength: spec.hotStrength * (1 - o), glowStrength: spec.glowStrength * (1 - o * .85),
    fogColor: condition === 'hot' ? toward(spec.fogColor, 0xb8a888, .35) : toward(spec.fogColor, condition === 'snow' ? 0xbac1c8 : 0x899398, o * .68),
    fogDensity: spec.fogDensity * w.fog,
    sunIntensity: spec.sunIntensity * w.sun,
    fillIntensity: spec.fillIntensity * (1 - o * .18),
    ambientIntensity: spec.ambientIntensity * (1 + o * .48),
    ambientSky: toward(spec.ambientSky, deck, o * .55),
    ambientGround: toward(spec.ambientGround, condition === 'snow' ? 0x7a7f88 : 0x6f7277, o * .35),
    cloudAmount: Math.max(spec.cloudAmount, o),
    groundSunK: spec.groundSunK * (1 - o), groundSunEmit: spec.groundSunEmit * (1 - o),
    exposure: spec.exposure * (1 + o * .10),
  };
}

/** Frost burns off over about a quarter of an hour where the sun reaches,
 * faster the higher the sun; an evening or noon hunt starts with most gone. */
export function frostBurn(tod: TimeOfDay, sunElevation: number, seconds: number): number {
  const start = tod === 'dawn' ? 0 : tod === 'morning' ? .15 : tod === 'lastlight' ? .3 : .85;
  const rate = Math.max(0, Math.sin(Math.max(0, sunElevation) * Math.PI / 180)) / (15 * 60 * .42);
  return Math.min(1, start + rate * seconds);
}

export interface FieldState {
  areaId: string;
  condition: Condition;
  month: Month;
  tod: TimeOfDay;
  sunElevation: number;
  /** Seconds since the field opened. */
  seconds: number;
  /** The hunt's wind: toward direction (world x, z) and 0 to 1 strength. */
  wind: { x: number; z: number; strength: number };
  /** Integrated wind travel in metres, for continuous sheen motion. If
   * omitted, the old strength × seconds phase is used. */
  windPhase?: number;
  /** The ground light's map: height floor and span, and the low ground. */
  ground: { minHeight: number; maxHeight: number; lowGround: number } | null;
  /** Sky colour wet ground reflects. */
  sky: THREE.Color;
  /** The sun's level direction (x, z, unit). */
  sun: { x: number; z: number };
}

/** Write the day into the shared values. */
export function writeFieldConditions(s: FieldState, out: Float32Array = FIELD): void {
  const season = seasonLook(s.areaId, s.month, s.condition), w = WEATHER[s.condition];
  out.fill(0);
  out[0] = season.tint[0]; out[1] = season.tint[1]; out[2] = season.tint[2]; out[3] = season.saturation - w.dust * .5;
  out[4] = Math.min(.6, season.bleach + w.dust); out[5] = s.condition === 'snow' ? 0 : season.swales;
  out[6] = season.ice; out[7] = Math.min(1, Math.max(season.snow, w.snow));
  out[8] = w.wetness; out[9] = w.frost; out[10] = frostBurn(s.tod, s.sunElevation, s.seconds);
  // Calm air barely stirs the grass; a strong wind rolls bright bands.
  out[11] = .025 + .15 * s.wind.strength;
  out[12] = s.wind.x; out[13] = s.wind.z; out[14] = s.windPhase ?? (2 + 9 * s.wind.strength) * s.seconds; out[15] = .45 + .5 * s.wind.strength;
  if (s.ground) { out[16] = s.ground.minHeight; out[17] = s.ground.maxHeight - s.ground.minHeight; out[18] = s.ground.lowGround; out[19] = 1; }
  out[20] = s.sky.r; out[21] = s.sky.g; out[22] = s.sky.b;
  out[23] = s.areaId === 'sharptail-prairie' ? 1 : 0;
  out[24] = s.sun.x; out[25] = s.sun.z; out[26] = season.leafGreen; out[27] = season.leafFall;
}
