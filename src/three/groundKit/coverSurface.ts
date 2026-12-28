import * as THREE from 'three';
import type { CoverMap } from './coverMap';
import type { CoverColorField } from './coverPalette';
import { KIT_SHEEN_GLSL } from './kitShader';
import { GROUND_DETAIL_GLSL, groundDetailStyle, groundReliefFragment, type GroundDetailStyle } from './groundDetail';

/**
 * THE FAR BAND: the cover map painted into the terrain itself. One RGBA
 * texture over the ground (a texel per cover cell) carries each cell's
 * canopy colour as it reads from a distance, with its density in alpha.
 * Near the hunter the terrain shows the darker litter between plants; with
 * distance it turns to the canopy colour, reaching it just where the middle
 * band's masses dither out, so the mosaic carries to the horizon on every
 * tier with no ring and no extra draw.
 *
 * On grounds with their own floor map (Quail's red sand), that map's RGB
 * carries the floor colour and its otherwise-unused alpha carries the
 * Quail-only root-contact field. That reuses the existing floor sample, so
 * contact shade adds no sampler, fetch, draw or texture; non-floor grounds
 * keep their shader and sampler count unchanged.
 */

/** Shared uniforms the kit system drives each frame (wind, clock). */
export interface CoverSurfaceUniforms {
  uCoverMap: { value: THREE.DataTexture };
  /** The floor between plants, on grounds whose palette has floors. */
  uCoverFloor?: { value: THREE.DataTexture };
  /** Map origin and size in property yards. */
  uCoverRect: { value: THREE.Vector4 };
  /** Floor-to-canopy handover (metres): litter before x, canopy past y. */
  uCoverBand: { value: THREE.Vector2 };
  uKitTime: { value: number };
  uKitWind: { value: THREE.Vector2 };
  uKitWindStrength: { value: number };
  /** Per-ground tactile detail: grain, dry litter, pebbles, broad mottle. */
  uGroundDetail: { value: THREE.Vector4 };
  /** Dry-stem accent colour for this ground (linear RGB). */
  uGroundTint: { value: THREE.Color };
  [key: string]: { value: unknown } | undefined;
}

/** Darkness of the floor beneath a full canopy, near the hunter. */
const FLOOR_SHADE = .84;
/** How far the floor leans toward cured litter (pale straw thatch). */
const LITTER_MIX = .42;
const LITTER = new THREE.Color(0x87775a);

/**
 * `rootContact` is one byte per cover cell, packed into the floor map's
 * unused alpha (0 where no contact). Canopy alpha stays cover density.
 */
export function coverSurfaceTexture(field: CoverColorField, source: 'canopy' | 'floor' = 'canopy', rootContact?: Uint8Array): THREE.DataTexture {
  const { map } = field, color = new THREE.Color(), rgb = source === 'floor' && field.floor ? field.floor : field.rgb;
  const data = new Uint8Array(map.cols * map.rows * 4);
  for (let i = 0; i < map.cols * map.rows; i++) {
    color.setRGB(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]).convertLinearToSRGB();
    data[i * 4] = Math.round(color.r * 255);
    data[i * 4 + 1] = Math.round(color.g * 255);
    data[i * 4 + 2] = Math.round(color.b * 255);
    data[i * 4 + 3] = source === 'floor' ? rootContact?.[i] ?? 0 : map.density[i];
  }
  const texture = new THREE.DataTexture(data, map.cols, map.rows);
  texture.name = source === 'floor' ? 'Ground kit floor map' : 'Ground kit cover map';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function coverSurfaceUniforms(field: CoverColorField, band: readonly [number, number], style: GroundDetailStyle = groundDetailStyle(''), rootContact?: Uint8Array): CoverSurfaceUniforms {
  const map: CoverMap = field.map;
  return {
    uCoverMap: { value: coverSurfaceTexture(field) },
    ...(field.floor ? { uCoverFloor: { value: coverSurfaceTexture(field, 'floor', rootContact) } } : {}),
    uCoverRect: { value: new THREE.Vector4(map.x0, map.y0, map.cols * map.cell, map.rows * map.cell) },
    uCoverBand: { value: new THREE.Vector2(band[0], band[1]) },
    uKitTime: { value: 0 },
    uKitWind: { value: new THREE.Vector2(1, 0) },
    uKitWindStrength: { value: 0 },
    uGroundDetail: { value: new THREE.Vector4(style.grain, style.litter, style.pebbles, style.mottle) },
    uGroundTint: { value: new THREE.Color(style.tint) },
  };
}

export const coverSurfaceDeclarations = (floors: boolean): string => /* glsl */ `
uniform sampler2D uCoverMap;
${floors ? 'uniform sampler2D uCoverFloor;' : ''}
uniform vec4 uCoverRect;
uniform vec2 uCoverBand;
uniform float uKitTime;
uniform vec2 uKitWind;
uniform float uKitWindStrength;
uniform vec4 uGroundDetail;
uniform vec3 uGroundTint;
${KIT_SHEEN_GLSL}
${GROUND_DETAIL_GLSL}
float coverThatchHash(vec2 p) {
  uvec2 cell = uvec2(ivec2(floor(p)) + 65536);
  uint h = (cell.x * 374761393u) ^ (cell.y * 668265263u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967295.0;
}
/** Cured litter: short strands lying every which way, one per cell, the
 * strand's lit body over the shaded gaps between. 0 gap .. 1 strand. */
float coverThatchStrands(vec2 p) {
  vec2 cell = floor(p), local = fract(p) - .5;
  // Wind-laid: most strands lie roughly one way, a few cross them.
  float seed = coverThatchHash(cell), angle = .6 + (seed - .5) * (seed > .8 ? 6.2832 : 1.6);
  vec2 axis = vec2(cos(angle), sin(angle));
  float along = dot(local, axis), across = dot(local, vec2(-axis.y, axis.x));
  return smoothstep(.2, .02, abs(across)) * smoothstep(.62, .2, abs(along)) * (.5 + .5 * coverThatchHash(cell + 17.0));
}
`;

/**
 * Terrain colour from the cover map. Needs vPropertyWorld (world position)
 * and uPropertyFloorOrigin (world position of property 0,0). Replaces the
 * base colour; the terrain's own light, drench and cloud shade follow it.
 * With `floors`, the floor between plants comes from the palette's own
 * floor field (Quail's red sand) instead of the canopy sunk into litter.
 */
export const coverSurfaceFragment = (floors: boolean): string => /* glsl */ `
vec2 coverYards = (vPropertyWorld.xz - uPropertyFloorOrigin) / .9144;
vec2 coverUV = (coverYards - uCoverRect.xy) / uCoverRect.zw;
vec4 coverTexel = texture2D(uCoverMap, coverUV);
vec2 coverEdge = min(coverUV, 1.0 - coverUV);
float coverInside = smoothstep(0.0, .04, min(coverEdge.x, coverEdge.y));
float coverDistance = distance(vPropertyWorld.xz, cameraPosition.xz);
float coverCanopy = smoothstep(uCoverBand.x, uCoverBand.y, coverDistance);
// Under the grass near the hunter: cured litter and thatch, the plants'
// own colour sunk toward pale straw, broken at two small scales.
// Each scale fades as it shrinks below a pixel, so it never ripples.
${floors ? `vec4 coverFloorSample = texture2D(uCoverFloor, coverUV);
vec3 coverFloor = coverFloorSample.rgb;`
    : `vec3 coverFloor = mix(coverTexel.rgb * mix(1.0, ${FLOOR_SHADE.toFixed(2)}, coverTexel.a), vec3(${LITTER.r.toFixed(4)}, ${LITTER.g.toFixed(4)}, ${LITTER.b.toFixed(4)}), ${LITTER_MIX.toFixed(2)} * coverTexel.a);`}
vec2 thatchWorld = vPropertyWorld.xz * mat2(.8, -.6, .6, .8);
float thatchSpan = max(fwidth(thatchWorld).x, fwidth(thatchWorld).y);
// Two interleaved strand grids (about 0.3 m strands) fade out as a strand
// shrinks toward a pixel, so the floor never ripples at grazing angles.
float thatch = 0.0;
if (thatchSpan < .09) {
  float thatchFine = max(coverThatchStrands(thatchWorld * 4.4), coverThatchStrands(thatchWorld * 4.4 + vec2(.5, .27)))
    * .6 + coverThatchStrands(thatchWorld * 2.1 + vec2(.21, .73)) * .4;
  thatch = (thatchFine - .3) * (1.0 - smoothstep(.025, .09, thatchSpan));
}
// On a sandy floor the strands are litter blown between the bunches.
coverFloor *= 1.0 + thatch * ${floors ? '.1 * coverTexel.a' : '.16'};
vec3 coverColor = mix(coverFloor, coverTexel.rgb, coverCanopy);
// The wind's sheen rolls across the far sward as well as the near plants.
coverColor *= 1.0 + kitSheen(vPropertyWorld.xz, uKitWind, uKitWindStrength, uKitTime) * .10 * coverCanopy * coverTexel.a;
// Cells the kit leaves alone (density 0) keep the ground's own paint.
vec3 coverBase = mix(diffuseColor.rgb, coverColor, coverInside * smoothstep(.02, .1, coverTexel.a));
${floors ? `// Root-contact shade rides the floor map's unused alpha (Quail only):
// a broad, soft pool with a tighter core at the lone woody roots that place
// the kit's sage, mesquite and upland trees, broken by existing ground
// noise so it reads as shaded earth rather than a coin. Applied before the
// ground detail pass; no extra sampler or fetch.
float coverRootContact = coverFloorSample.a * coverInside;
float coverRootBreak = gdNoise(vPropertyWorld.xz * .53 + vec2(7.1, 23.9), 47.0);
float coverRootFade = 1.0 - smoothstep(90.0, 180.0, coverDistance);
coverRootContact *= mix(1.0, .78 + .22 * coverRootBreak, coverRootFade);
coverBase *= mix(vec3(1.0), vec3(0.58, 0.63, 0.71), min(1.0, coverRootContact));` : ''}
// One shared, pixel-filtered ground-detail pass on the finished terrain
// colour: earth grain, short wind-laid litter, small stones, broad mottles
// and a subtle worn fringe where cover density thins. No extra texture read
// or material variant; solid ground only, never the plant instances over it.
vec2 detailP = vPropertyWorld.xz - uPropertyFloorOrigin;
diffuseColor.rgb = groundDetail(coverBase, detailP, coverDistance, fwidth(detailP), coverTexel.a, uGroundTint, uGroundDetail);
${groundReliefFragment('coverDistance', 'uGroundDetail.x', 'uGroundDetail.z')}`;
