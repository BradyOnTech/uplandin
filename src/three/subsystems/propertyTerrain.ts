import { wetPondLayout, wetPondRadius } from '../../game/wetPonds';
import * as THREE from 'three';
import { lightAtCorners } from '../cornerLight';
import { PaintedGround } from '../paintedGround';
import type { TerrainKind } from '../../game/areas';
import { PROPERTY_PX_TO_M, type GroundSample, type LandscapeModel } from '../../game/landscape';
import type { Ctx, Quality } from '../engine';
import { buildQuailTerrainGeometry } from './quailTerrain';
import { buildSharptailHorizonGeometries } from './sharptailHorizonGeometry';
import { drawnQuailGroundHeight, quailGroundNearDistance, quailGroundTiles, quailGroundUsesNear, type QuailGroundTile } from './quailGroundGeometry';
import { PHEASANT_MATERIALS, type TimeOfDay, type TodSpec } from '../palette';
import { pheasantFields, pheasantNeighbourFields, pheasantPonds, samplePheasantHarvest, type PheasantHarvestSample } from './pheasantLandscape';
import { createPheasantFarmPainter } from './pheasantFarmSurface';
import { sharptailCommunityAt, tintSharptailCommunity, type SharptailCommunitySample } from './sharptailCommunities';
import { createPheasantFarmMap, pheasantHarvestOnSoil, PHEASANT_FARM_DECLARATIONS, PHEASANT_FARM_FRAGMENT } from './pheasantCropSurface';
import { createPheasantHomesteadGround } from '../../game/pheasantHomesteadGround';
import { sharptailGroundZones } from '../../game/sharptailLandscape';
import { sharptailAccentGroundAt } from './sharptailAccents';
import { sharptailMeadowAt, SHARPTAIL_MEADOW_COLORS } from './sharptailMeadow';
import { sharptailBandSurfaceTexture, SHARPTAIL_BAND_SURFACE_FRAGMENT } from './sharptailBandSurface';
import { sharptailMeadowNormalTexture, SHARPTAIL_SURFACE_COLOR_FRAGMENT, SHARPTAIL_SURFACE_NORMAL_FRAGMENT } from './sharptailMeadowSurface';
import { groundKitPaint, groundKitStyle, groundKitSurface, type GroundKitSurface } from '../groundKit/groundKit';
import { GroundWeather, groundCloudShade } from './groundWeather';
import { viewCamera } from '../viewCamera';

type Paint = (landscape: LandscapeModel, x: number, y: number, out: THREE.Color) => THREE.Color;

/** A caller-owned material sharing this ground's loaded texture/uniform
 * references. The terrain retains ownership of those shared resources. */
export interface PrairieCanopySurface {
  material: THREE.MeshLambertMaterial;
  paint(x: number, y: number, out: THREE.Color): THREE.Color;
}

const PALETTE = {
  prairie: { dark: new THREE.Color(0x6e5d3b), mid: new THREE.Color(0xa78e5d), light: new THREE.Color(0xcdbb83), wet: new THREE.Color(0x697052) },
  wetland: { dark: new THREE.Color(0x5d5637), mid: new THREE.Color(0x9f8752), light: new THREE.Color(0xcab278), wet: new THREE.Color(0x596b58) },
  woods: { dark: new THREE.Color(0x39442d), mid: new THREE.Color(0x68704a), light: new THREE.Color(0x9b9662), wet: new THREE.Color(0x425b4d) },
  rimrock: { dark: new THREE.Color(0x5e5144), mid: new THREE.Color(0x95816b), light: new THREE.Color(0xb9a887), wet: new THREE.Color(0x697261) },
  desert: { dark: new THREE.Color(0x71543b), mid: new THREE.Color(0xa57d51), light: new THREE.Color(0xd0a873), wet: new THREE.Color(0x6d7050) },
  canyon: { dark: new THREE.Color(0x5d3f34), mid: new THREE.Color(0x95624a), light: new THREE.Color(0xc28a61), wet: new THREE.Color(0x62584b) },
  alpine: { dark: new THREE.Color(0x4c514d), mid: new THREE.Color(0x7d8578), light: new THREE.Color(0xb5ae93), wet: new THREE.Color(0x61746a) },
  'oak-savanna': { dark: new THREE.Color(0x5f5030), mid: new THREE.Color(0x9d834a), light: new THREE.Color(0xc3a66a), wet: new THREE.Color(0x5b6945) },
} as const;

/**
 * Terrain kind is the broad geological family; the property still gets the
 * final art direction.  Keeping these small overrides here prevents two
 * maps with the same landform (Hun/Chukar rimrock and pheasant/woodcock
 * wetland) from opening on the same ground color before their bespoke cover
 * systems have had a chance to establish the scene.
 */
const AREA_PALETTE_OVERRIDES: Record<string, Partial<Record<'dark' | 'mid' | 'light' | 'wet', number>>> = {
  'pheasant-coverts': { dark: 0x545b46, mid: 0xa28e63, light: 0xd0b98a, wet: 0x49645a },
  'woodcock-bottoms': { dark: 0x494a38, mid: 0x77755a, light: 0x9c9772, wet: 0x48594b },
  'grouse-woods': { dark: 0x625540, mid: 0x8c815d, light: 0xb5a376, wet: 0x56684b },
  'sharptail-prairie': { dark: 0x535e48, mid: 0x858967, light: 0xb9ad7b, wet: 0x4d715e },
  'hun-benches': { dark: 0x625640, mid: 0x9e8b66, light: 0xc8b98f, wet: 0x72745d },
  'chukar-ridge': { dark: 0x514b43, mid: 0x81786b, light: 0xa99c83, wet: 0x626b61 },
  'mearns-canyons': { dark: 0x5c3a2e, mid: 0x8e5943, light: 0xc1875e, wet: 0x5a5545 },
};

/** The generic property ground has its own restrained surface response. It
 * shares the Firewatch-style sun drench with the tuned fields, but does not
 * inherit Quail's litter, stone, and sward assumptions. */
const propertySurfaceDeclarations = (prairie: boolean) => /* glsl */ `
uniform vec2 uSunXZ;
uniform vec3 uSunTint;
uniform float uSunK;
uniform float uSunEmit;
uniform vec2 uSunRange;
uniform vec3 uCoolTint;
uniform float uCoolK;
uniform float uCloudShK;
uniform float uCloudT;
varying vec3 vPropertyWorld;

float propertyHash(vec2 p) {
${prairie ? `
  // Integer lattice hashing has no directional float precision bands at
  // exterior-world coordinates. This field is supported by WebGL2.
  uvec2 cell = uvec2(ivec2(p));
  uint h = (cell.x * 374761393u) ^ (cell.y * 668265263u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967295.0;
` : `
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
`}
}
float propertyNoise(vec2 p) {
#ifdef UPLAND_NOISE_MAP
  return uplandMapNoise(p, vec2(0.0));
#else
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(propertyHash(i), propertyHash(i + vec2(1.0, 0.0)), f.x),
             mix(propertyHash(i + vec2(0.0, 1.0)), propertyHash(i + vec2(1.0, 1.0)), f.x), f.y);
#endif
}
`;

/** The ground's sunward glow, below, for a corner (cornerLight.ts). */
const SUNWARD_GLOW = /* glsl */ `
uniform vec2 uSunXZ;
uniform vec3 uSunTint;
uniform float uSunK;
uniform float uSunEmit;
uniform vec2 uSunRange;
uniform vec3 uCoolTint;
uniform float uCoolK;
/** x: toward the sun and far enough to catch it; y: squarely toward it. */
vec2 sunward(vec2 away) {
  float far = length(away), azimuth = clamp(dot(away / max(far, 1e-3), uSunXZ), 0.0, 1.0);
  return vec2(azimuth * azimuth * smoothstep(uSunRange.x, uSunRange.y, far) * uSunK, azimuth);
}
/** The same drench and cool on a corner's own colour, where the ground's picture has neither (paintedGround.ts); hidden is how much of that picture they cover. */
vec3 sunwardTint(vec3 c, vec2 away, out float hidden) {
  const vec3 LUMA = vec3(.2126, .7152, .0722);
  float lobe = sunward(away).x, warm = min(lobe * .52, .46), cool = uCoolK * (1.0 - min(lobe * 2.2, 1.0)) * .72;
  vec3 tinted = mix(mix(c, uSunTint, warm), uCoolTint, cool);
  hidden = 1.0 - clamp(dot(c, LUMA) * (1.0 - warm) * (1.0 - cool) / max(dot(tinted, LUMA), 1e-4), 0.0, 1.0);
  return tinted;
}
vec3 sunwardGlow(vec2 away) {
  vec2 at = sunward(away); float lobe = at.x, azimuth = at.y;
  return uSunTint * (lobe * .34 + azimuth * azimuth * azimuth * azimuth * lobe * .62) * uSunEmit;
}
`;

// Broad surface variation supports the painted litter on northern prairie.
// Keep fine procedural noise subdued; mipmapped art supplies nearby detail
// without high-contrast subpixel noise in the long grazing-angle view.
const propertySurfaceFragment = (prairie: boolean, filtered = prairie, dapple = true) => /* glsl */ `
vec2 pNoise = ${filtered ? 'mat2(.8,-.6,.6,.8) * (vPropertyWorld.xz - uPropertyFloorOrigin)' : 'vPropertyWorld.xz'};
float pFine = propertyNoise(pNoise * 0.62);
float pMeso = propertyNoise(pNoise * 0.095 + vec2(19.0, 47.0));
float pMacro = propertyNoise(pNoise * 0.021 + vec2(71.0, 11.0));
${filtered ? `
// Fine ground noise must average out at grazing angles. The larger painted
// canopy below carries distance; unresolved cells must not turn into bands.
vec2 pFootprint = fwidth(vPropertyWorld.xz);
float pSpan = max(pFootprint.x, pFootprint.y);
pFine = mix(.5, pFine, 1.0 - smoothstep(.15, .6, pSpan * .62));
pMeso = mix(.5, pMeso, 1.0 - smoothstep(.15, .6, pSpan * .095));
` : ''}
float pDetail = pFine * 0.42 + pMeso * 0.38 + pMacro * 0.20;
diffuseColor.rgb *= ${prairie ? '0.88 + pDetail * 0.24' : '0.93 + pDetail * 0.14'};
diffuseColor.rgb *= 1.0 + (pMeso - 0.5) * 0.08;

${prairie ? SHARPTAIL_BAND_SURFACE_FRAGMENT : ''}
vec2 pToSun = vPropertyWorld.xz - cameraPosition.xz;
float pDistance = length(pToSun);
float pAzimuth = clamp(dot(pToSun / max(pDistance, 1e-3), uSunXZ), 0.0, 1.0);
float pLobe = pAzimuth * pAzimuth * smoothstep(uSunRange.x, uSunRange.y, pDistance) * uSunK;
float pBloom = pAzimuth * pAzimuth * pAzimuth * pAzimuth * pLobe;
diffuseColor.rgb = mix(diffuseColor.rgb, uSunTint, min(pLobe * 0.52, 0.46));
float pCool = uCoolK * (1.0 - min(pLobe * 2.2, 1.0));
diffuseColor.rgb = mix(diffuseColor.rgb, uCoolTint, pCool * 0.72);

${dapple ? `float pCloud = ${prairie ? 'propertyNoise(pNoise * .012 + vec2(uCloudT * .05, uCloudT * .02))' : `sin(vPropertyWorld.x * 0.081 + uCloudT)
  * sin(vPropertyWorld.z * 0.057 + 1.4 + uCloudT * 0.71)`};
diffuseColor.rgb *= 1.0 - 0.16 * smoothstep(0.28, 0.78, pCloud) * uCloudShK;` : '// The ground light\'s wind-driven cloud shadows shade this ground.'}
`;

function hash(x: number, y: number, seed: number): number {
  let h = seed ^ Math.imul(Math.floor(x), 374761393) ^ Math.imul(Math.floor(y), 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Continuous in property coordinates, including tile edges and drop changes.
 * Broad color masses should survive a change in terrain tessellation. */
function groundNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

interface GroundFinish {
  soil: number;
  stone: number;
  litter: number;
  soilStrength: number;
  stoneStrength: number;
  litterStrength: number;
  wetStrength: number;
}

/** Material identities stay restrained within the existing art palette.
 * These are baked colors, with no extra render passes or texture downloads. */
const GROUND_FINISH: Record<TerrainKind, GroundFinish> = {
  prairie: { soil: 0x95805c, stone: 0xaca18a, litter: 0xa28b57, soilStrength: .23, stoneStrength: .2, litterStrength: .22, wetStrength: .4 },
  wetland: { soil: 0x62513d, stone: 0x858778, litter: 0x978454, soilStrength: .2, stoneStrength: .15, litterStrength: .33, wetStrength: .65 },
  woods: { soil: 0x55483a, stone: 0x81857a, litter: 0x8a704d, soilStrength: .3, stoneStrength: .32, litterStrength: .42, wetStrength: .42 },
  rimrock: { soil: 0xa39172, stone: 0xb0a28c, litter: 0x958453, soilStrength: .4, stoneStrength: .65, litterStrength: .18, wetStrength: .25 },
  desert: { soil: 0xc49e71, stone: 0xa28a70, litter: 0x847044, soilStrength: .55, stoneStrength: .46, litterStrength: .2, wetStrength: .3 },
  canyon: { soil: 0xa66f50, stone: 0xb58e6e, litter: 0x78613c, soilStrength: .4, stoneStrength: .55, litterStrength: .4, wetStrength: .28 },
  alpine: { soil: 0x7b7462, stone: 0xb0b2a5, litter: 0x665a43, soilStrength: .25, stoneStrength: .66, litterStrength: .33, wetStrength: .4 },
  'oak-savanna': { soil: 0xb39662, stone: 0x9f947b, litter: 0x79623b, soilStrength: .4, stoneStrength: .3, litterStrength: .42, wetStrength: .28 },
};

function paintFor(property: LandscapeModel): Paint {
  const { kind, seed } = property.area.terrain;
  const areaId = property.area.id;
  const base = PALETTE[kind];
  const overrides = AREA_PALETTE_OVERRIDES[areaId];
  const palette = {
    dark: overrides?.dark === undefined ? base.dark : new THREE.Color(overrides.dark),
    mid: overrides?.mid === undefined ? base.mid : new THREE.Color(overrides.mid),
    light: overrides?.light === undefined ? base.light : new THREE.Color(overrides.light),
    wet: overrides?.wet === undefined ? base.wet : new THREE.Color(overrides.wet),
  };
  const finish = GROUND_FINISH[kind];
  const soil = new THREE.Color(areaId === 'sharptail-prairie' ? 0x807761 : finish.soil);
  const stone = new THREE.Color(finish.stone);
  const litter = new THREE.Color(areaId === 'woodcock-bottoms' ? 0x65583f : areaId === 'sharptail-prairie' ? 0xaaa078 : finish.litter);
  const fields = areaId === 'pheasant-coverts' ? pheasantFields(property.area) : [];
  const neighbours = areaId === 'pheasant-coverts' ? pheasantNeighbourFields(property.area) : [];
  const world = property.area.world;
  const wetPools = areaId === 'woodcock-bottoms' ? wetPondLayout(property.area) : [];
  const ponds = areaId === 'pheasant-coverts' ? pheasantPonds(property) : [];
  const farmPaint = createPheasantFarmPainter(property.area);
  const harvestSample: PheasantHarvestSample = { amount: 0, row: 0, angle: 0 };
  const crops = {
    corn: [new THREE.Color(PHEASANT_MATERIALS.cornSoil), new THREE.Color(PHEASANT_MATERIALS.cornResidue), .58],
    beans: [new THREE.Color(PHEASANT_MATERIALS.beanSoil), new THREE.Color(PHEASANT_MATERIALS.beanChaff), .4],
    wheat: [new THREE.Color(PHEASANT_MATERIALS.wheatShade), new THREE.Color(PHEASANT_MATERIALS.wheatStraw), .62],
    hay: [new THREE.Color(PHEASANT_MATERIALS.hayGreen), new THREE.Color(PHEASANT_MATERIALS.hayCured), .46],
  } as const;
  const cropColor = new THREE.Color();
  const verge = new THREE.Color(PHEASANT_MATERIALS.verge), vergeDry = new THREE.Color(PHEASANT_MATERIALS.vergeDry);
  const vergeColor = new THREE.Color();
  const bankMud = new THREE.Color(areaId === 'pheasant-coverts' ? PHEASANT_MATERIALS.bankMud : 0x514936);
  const reedLitter = new THREE.Color(PHEASANT_MATERIALS.reedLitter);
  const standingGrass = new THREE.Color(PHEASANT_MATERIALS.standingFloor);
  const prairieZones = { swale: 0, stand: 0 };
  const prairieExposure = new THREE.Color(SHARPTAIL_MEADOW_COLORS.exposed);
  const prairieMeadow = { crown: 0, hollow: 0, cured: 0, exposed: 0 };
  const prairieCommunity: SharptailCommunitySample = { bluestem: 0, bigBluestem: 0, wheatgrass: 0, needle: 0 };
  // Crowns carry a litter-dark sward floor so the cured blades above them
  // stand out; only the authored exposed faces show pale till.
  const prairieCrown = new THREE.Color(SHARPTAIL_MEADOW_COLORS.crown).multiplyScalar(.74);
  const prairieHollow = new THREE.Color(SHARPTAIL_MEADOW_COLORS.hollow).multiplyScalar(.81);
  const prairieCured = new THREE.Color(SHARPTAIL_MEADOW_COLORS.cured).multiplyScalar(.78);
  const nativeLitter = new THREE.Color(0xb2aa80), swaleSward = new THREE.Color(0x627d63);
  const prairieDryLitter = new THREE.Color(0x827958), prairieSageFloor = new THREE.Color(0x596c50);
  const prairiePocketFloor = new THREE.Color();
  // Geometry construction is synchronous; reuse one sampler per painter.
  const surface: GroundSample = { height: 0, slope: 0, gradeX: 0, gradeZ: 0, rockiness: 0, vegetation: 0, moisture: 0 };
  return (landscape, x, y, out) => {
    landscape.surfaceAtProperty(x, y, surface);
    const broad = groundNoise(x * .012 + 12, y * .012 + 41, seed);
    const meso = groundNoise(x * .052 + 73, y * .052 + 19, seed ^ 0x2e15);
    const slope = THREE.MathUtils.clamp(surface.slope * 1.15, 0, 1);
    const rock = THREE.MathUtils.clamp(surface.rockiness * 0.88 + slope * 0.16, 0, 1);
    const moisture = THREE.MathUtils.clamp(surface.moisture, 0, 1);
    const fertility = THREE.MathUtils.clamp(surface.vegetation, 0, 1);
    out.copy(palette.dark).lerp(palette.mid, 0.32 + broad * 0.46);
    out.lerp(palette.light, fertility * (0.12 + meso * 0.18));
    // Bare openings, accumulated litter, and exposed shoulders respond to
    // the same ground sample that places habitat. Keep fine grain in the
    // fragment shader, where it is independent of the near/far vertex grid.
    const dry = 1 - moisture;
    const exposure = THREE.MathUtils.smoothstep(rock, .2, .8);
    out.lerp(soil, dry * (1 - fertility) * finish.soilStrength);
    out.lerp(litter, fertility * dry * (1 - slope) * (.35 + meso * .65) * finish.litterStrength);
    out.lerp(palette.wet, moisture * (.45 + (1 - broad) * .55) * finish.wetStrength);
    out.lerp(stone, exposure * finish.stoneStrength);
    if (areaId === 'sharptail-prairie') {
      // Large native stands and cool swales remain legible past the blade
      // distance. This uses the same property-space zones as grass placement.
      sharptailGroundZones(x, y, prairieZones);
      // Straw shoulders sit above deeper sage-green lee ground. Avoid a
      // uniform pale floor: broad value masses must read between the plants.
      const dryShoulder = (1 - prairieZones.swale) * (1 - prairieZones.stand * .45);
      out.lerp(nativeLitter, (.08 + prairieZones.stand * .12 + dryShoulder * .24) * (.65 + meso * .35));
      out.lerp(swaleSward, prairieZones.swale * (.48 + broad * .18));
      out.multiplyScalar(.88 + broad * .20 + meso * .05);
      // Low crown / tall hollow is one continuous authored meadow, even
      // after individual blades dissolve beyond the local vegetation ring.
      // These masses follow the same shoulders as the physical terrain;
      // adding random high-frequency paint would flatten that relationship.
      sharptailMeadowAt(x, y, prairieZones.swale, prairieMeadow);
      out.lerp(prairieCrown, prairieMeadow.crown * .76);
      out.lerp(prairieHollow, prairieMeadow.hollow * .86);
      out.lerp(prairieCured, prairieMeadow.cured * .66);
      out.lerp(prairieExposure, prairieMeadow.exposed * .92);
      // The ground beneath each plant community takes a little of its hue,
      // so the colony mosaic survives past the blade distance.
      tintSharptailCommunity(out, sharptailCommunityAt(x, y, prairieMeadow, prairieCommunity), .34);
      // Root authored sage/forb pockets in accumulated litter. Shared masks
      // place these value masses beneath the actual vegetation, not random
      // decorative spots; geometry bakes this once with no new shader work.
      const pocket = sharptailAccentGroundAt(x, y);
      const sageMix = THREE.MathUtils.smoothstep(prairieZones.swale, .18, .55);
      prairiePocketFloor.copy(prairieDryLitter).lerp(prairieSageFloor, sageMix);
      out.lerp(prairiePocketFloor, pocket * .38);
      out.multiplyScalar(1 - pocket * .05);
    }
    if (fields.length > 0) {
      // Standing habitat retains a cooler grass-and-litter base even where
      // individual blades disappear at distance. Feather the rectangle edge
      // over a broad verge rather than outlining the encounter volume.
      let coverDistanceSquared = Infinity;
      for (const patch of landscape.area.patches) {
        const dx = Math.max(patch.x - x, 0, x - patch.x - patch.w);
        const dy = Math.max(patch.y - y, 0, y - patch.y - patch.h);
        coverDistanceSquared = Math.min(coverDistanceSquared, dx * dx + dy * dy);
        if (coverDistanceSquared === 0) break;
      }
      const standing = 1 - THREE.MathUtils.smoothstep(Math.sqrt(coverDistanceSquared) * PROPERTY_PX_TO_M, 0, 4.5);
      // Broad cool litter beneath the standing crop separates the habitat
      // from sunlit harvested soil even as individual stems recede in view.
      out.lerp(standingGrass, standing * (.75 + meso * .18));
      const outside = x < world.x || y < world.y || x > world.x + world.w || y > world.y + world.h;
      samplePheasantHarvest(landscape.area, x, y, outside ? neighbours : fields, harvestSample);
      // Match the dry-ground cutoff used by stubble placement, feathered
      // into the wet fringe so harvested rectangles do not paint over mud.
      const harvest = pheasantHarvestOnSoil(harvestSample.amount, moisture);
      // Grass verges own every dry yard that is neither crop nor cover: the
      // headlands, fence lines and field roads between harvested parcels.
      const dryVerge = (1 - harvest) * (1 - standing) * (1 - THREE.MathUtils.smoothstep(moisture, .3, .55));
      vergeColor.copy(verge).lerp(vergeDry, .35 + meso * .45);
      out.lerp(vergeColor, dryVerge * .78);
      if (harvestSample.crop) {
        const [soilTone, residueTone, cover] = crops[harvestSample.crop];
        // Long machine swaths follow each field's rows. Their large scale
        // survives the distant terrain grid; the shader draws the rows.
        const swath = .5 + .5 * Math.sin(harvestSample.row * Math.PI / 24);
        cropColor.copy(soilTone).lerp(residueTone, THREE.MathUtils.clamp(cover + (meso - .5) * .3 + (swath - .5) * .16, 0, 1));
        out.lerp(cropColor, harvest * .92);
      }
    }
    for (const pond of ponds) {
      const radius = Math.hypot((x - pond.x) * PROPERTY_PX_TO_M / pond.rx,
        (y - pond.y) * PROPERTY_PX_TO_M / pond.ry);
      const footprint = 1 - THREE.MathUtils.smoothstep(radius, 1.08, 1.48);
      if (footprint <= 0) continue;
      const aboveWater = surface.height - pond.waterY;
      const mud = 1 - THREE.MathUtils.smoothstep(aboveWater, -.15, 1.05);
      // Follow the elevation of the real bank. Water remains level while
      // its mud and reed-litter fringe follows the sloping basin shoulders.
      out.lerp(bankMud, footprint * mud * .84);
      const fringe = THREE.MathUtils.smoothstep(aboveWater, .1, .7)
        * (1 - THREE.MathUtils.smoothstep(aboveWater, 1.2, 2.4));
      out.lerp(reedLitter, footprint * fringe * .48);
    }
    for (const pond of wetPools) {
      const radius = wetPondRadius(pond, x, y);
      const edge = 1 - THREE.MathUtils.smoothstep(radius, 1.0, 1.65);
      out.lerp(bankMud, edge * .8);
    }
    farmPaint?.(x, y, meso, out);
    out.multiplyScalar(.96 + meso * .08);
    return out;
  };
}

/** Full-property terrain for every non-specialized map. It replaces the old
 * drop-centered 480 m plate with the same tiled heightfield used by the tuned
 * fields, so the authored world remains continuous while the camera travels. */
export class PropertyTerrain {
  private tiles: { near: THREE.Mesh; far: THREE.Mesh; x: number; z: number }[] = [];
  /** Each tile's grid, near and far, so a contact can find the triangles it is drawn with. */
  private divisions = new Map<QuailGroundTile, { near: number; far: number }>();
  private horizon: THREE.Mesh[] = [];
  private painted: PaintedGround | null = null;
  private material: THREE.MeshLambertMaterial;
  private paint: Paint;
  private nearDistance: number;
  private abort = new AbortController();
  private soil = { value: null as THREE.Texture | null };
  private soilStrength = { value: 0 };
  private prairieSurface = { value: null as THREE.DataTexture | null };
  private prairieBands = { value: null as THREE.DataTexture | null };
  private farmMap = { value: null as THREE.DataTexture | null };
  private farmReady = { value: 0 };
  private farmSize = { value: new THREE.Vector2(1, 1) };
  /** The shared ground kit's far band, when this ground is on the kit. */
  private kit?: GroundKitSurface;
  private light = {
    uSunXZ: { value: new THREE.Vector2(1, 0) },
    uSunTint: { value: new THREE.Color() },
    uSunK: { value: 0 },
    uSunEmit: { value: 0 },
    uSunRange: { value: new THREE.Vector2(20, 80) },
    uCoolTint: { value: new THREE.Color() },
    uCoolK: { value: 0 },
    uCloudShK: { value: 0 },
    uCloudT: { value: 0 },
  };
  private readonly weather = new GroundWeather();

  prairieCanopySurface(): PrairieCanopySurface | undefined {
    if (this.landscape.area.id !== 'sharptail-prairie') return undefined;
    const material = this.material.clone();
    // Three's clone does not copy the shader callback. Preserve the same
    // light response, ground paint and meadow normals on the raised sward.
    material.onBeforeCompile = this.material.onBeforeCompile;
    material.customProgramCacheKey = this.material.customProgramCacheKey;
    return { material, paint: (x, y, out) => this.paint(this.landscape, x, y, out) };
  }

  constructor(private readonly landscape: LandscapeModel) {
    const base = paintFor(landscape), kitPaint = groundKitStyle(landscape.area.id) ? groundKitPaint(landscape) : undefined;
    // On the kit, vertex paint carries the cover mosaic out to the horizon.
    this.paint = kitPaint ? (l, x, y, out) => kitPaint(x, y, out) ? out : base(l, x, y, out) : base;
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const uniforms = this.light;
    const wetSoil = landscape.area.id === 'woodcock-bottoms';
    // A ground on the shared kit takes its colour from the cover map instead
    // of its own bespoke prairie paint.
    const kit = groundKitStyle(landscape.area.id) !== null;
    const prairie = landscape.area.id === 'sharptail-prairie' && !kit;
    // The kit draws its own litter floor; the fine sward texture rippled
    // like sand under it at grazing angles.
    const sward = prairie;
    const painted = landscape.area.id === 'pheasant-coverts' || wetSoil || prairie;
    const woodland = landscape.area.id === 'grouse-woods';
    const farm = landscape.area.id === 'pheasant-coverts';
    const origin = landscape.propertyToWorld(0, 0, { x: 0, z: 0 });
    this.material.customProgramCacheKey = () => `property-surface-v${prairie ? 13 : 6}-${landscape.area.terrain.kind}-${painted}-${woodland}-${wetSoil}-${prairie}-farm${farm ? 1 : 0}-kit${this.kit ? this.kit.fragment.length : 0}`;
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      if (this.kit) Object.assign(shader.uniforms, this.kit.uniforms);
      shader.uniforms.uPropertyFloorOrigin = { value: new THREE.Vector2(origin.x, origin.z) };
      if (prairie) {
        shader.uniforms.uPrairieSurfaceNormal = this.prairieSurface;
        shader.uniforms.uPrairieBands = this.prairieBands;
      }
      if (farm) {
        shader.uniforms.uFarmMap = this.farmMap;
        shader.uniforms.uFarmSize = this.farmSize;
        shader.uniforms.uFarmReady = this.farmReady;
        shader.uniforms.uFarmOrigin = { value: new THREE.Vector2(origin.x, origin.z) };
      }
      if (painted) {
        shader.uniforms.uPropertySoil = this.soil;
        shader.uniforms.uPropertySoilStrength = this.soilStrength;
        shader.uniforms.uPropertySoilOrigin = { value: new THREE.Vector2(origin.x, origin.z) };
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPropertyWorld;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n\tvPropertyWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uPropertyFloorOrigin;\n' + (this.kit?.declarations ?? '') + propertySurfaceDeclarations(prairie || kit) + (farm ? PHEASANT_FARM_DECLARATIONS : '') + (painted ? '\nuniform sampler2D uPropertySoil; uniform float uPropertySoilStrength; uniform vec2 uPropertySoilOrigin;' : '') + (prairie ? '\nuniform sampler2D uPrairieSurfaceNormal; uniform sampler2D uPrairieBands;' : ''))
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + (this.kit?.fragment ?? '') + propertySurfaceFragment(prairie, prairie || kit, !kit) + (prairie ? SHARPTAIL_SURFACE_COLOR_FRAGMENT : '') + (painted ? `
          vec2 soilUV = (vPropertyWorld.xz - uPropertySoilOrigin) / ${sward ? '1.6' : '4.8'};
          vec3 soilA = texture2D(uPropertySoil, soilUV).rgb;
          ${sward ? `
          // Fine interwoven native sward closes the ground between bunches.
          // Luminance keeps the authored dry crown / green lee palette intact.
          float soilValue = dot(soilA, vec3(.2126,.7152,.0722));
          ` : `
          vec3 soilB = texture2D(uPropertySoil, mat2(.8,-.6,.6,.8) * soilUV * .57 + vec2(.31,.67)).rgb;
          // Keep the property's wet/dry palette authoritative. Luminance
          // adds painted grit and litter without imposing Quail's hue.
          float soilValue = dot(mix(soilA, soilB, .24), vec3(.2126,.7152,.0722));
          `}
          float soilDetail = clamp(soilValue / ${wetSoil ? ".052" : sward ? "0.1740556" : ".33"}, ${wetSoil ? ".78, 1.25" : sward ? ".60, 1.4" : ".55, 1.55"});
          float soilFade = 1.0 - smoothstep(${sward ? '30.0, 110.0' : '24.0, 90.0'}, distance(vPropertyWorld.xz, cameraPosition.xz));
          diffuseColor.rgb *= mix(1.0, soilDetail, soilFade * uPropertySoilStrength);
          ${prairie ? `
          // Stand-scale basal litter remains legible between middle-distance
          // plants. Upscaling the fine straw atlas to 60m created long watery
          // streaks; nested, filtered patches have no imposed stripe direction.
          vec2 prairieGround = pNoise;
          float standNoise = propertyNoise(prairieGround * .16 + vec2(3.7, 11.3));
          float standEdge = propertyNoise(prairieGround * .62 + vec2(27.1, 9.2));
          float standResolved = 1.0 - smoothstep(.08, .55, pSpan * .16);
          float standGrain = mix(.5, standEdge, 1.0 - smoothstep(.12, .55, pSpan * .62));
          float standMass = smoothstep(.30, .68, standNoise * .72 + standGrain * .28);
          float standRange = smoothstep(8.0, 40.0, pDistance) * (1.0 - smoothstep(380.0, 750.0, pDistance));
          diffuseColor.rgb *= mix(1.0, mix(.90, 1.08, standMass), standRange * standResolved);
          ` : ''}
        ` : '') + (farm ? PHEASANT_FARM_FRAGMENT : '') + (woodland ? `
          vec2 duffPosition = vPropertyWorld.xz - uPropertyFloorOrigin;
          float duff = propertyNoise(duffPosition * 9.0);
          float duffMass = propertyNoise(duffPosition * .43);
          float duffFade = 1.0 - smoothstep(12.0, 48.0, pDistance);
          float duffDetail = mix(.9, 1.08, smoothstep(.22, .76, duff));
          diffuseColor.rgb *= mix(1.0, duffDetail, duffFade * .6);
          diffuseColor.rgb *= .96 + .08 * duffMass;
        ` : ''))
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (prairie ? SHARPTAIL_SURFACE_NORMAL_FRAGMENT : ''))
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += uSunTint * ( pLobe * 0.34 + pBloom * 0.62 ) * uSunEmit;');
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${SUNWARD_GLOW}`);
      lightAtCorners(shader, { detail: true, year: 'c = sunwardTint( c, vFogRay.xz, cornerFlat );', glow: 'sunwardGlow( vFogRay.xz )' });
    };
    this.nearDistance = quailGroundNearDistance('high');
  }

  async init(ctx: Ctx): Promise<void> {
    const wetSoil = this.landscape.area.id === 'woodcock-bottoms';
    this.kit = groundKitSurface(this.landscape, ctx.quality);
    const prairie = this.landscape.area.id === 'sharptail-prairie' && !this.kit;
    const sward = prairie;
    if (this.landscape.area.id === 'pheasant-coverts' || wetSoil || prairie) {
      try {
        const texture = await new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}textures/terrain/${wetSoil ? "wet-alder-painted" : sward ? "sharptail-sward-v2" : "prairie-painted"}.webp`);
        if (this.abort.signal.aborted) { texture.dispose(); return; }
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = ctx.quality === 'high' ? 4 : 2;
        texture.needsUpdate = true;
        this.soil.value = texture;
        // Ground identity comes from broad habitat paint; keep the repeating
        // grit subordinate so the farm and open cut fields retain clear masses.
        this.soilStrength.value = wetSoil ? .32 : sward ? .30 : .40;
      } catch (error) {
        // The baked habitat paint remains usable if an optional art asset
        // cannot load; a missing texture must not prevent entering a hunt.
        console.warn(`${this.landscape.area.name} soil detail unavailable; using habitat paint.`, error);
      }
    }
    if (this.abort.signal.aborted) return;
    if (this.landscape.area.id === 'pheasant-coverts') {
      const map = createPheasantFarmMap(this.landscape);
      this.farmMap.value = map.texture;
      this.farmSize.value.copy(map.size);
      this.farmReady.value = 1;
    }
    if (prairie) {
      this.prairieSurface.value = sharptailMeadowNormalTexture();
      this.prairieBands.value = sharptailBandSurfaceTexture();
    }
    this.nearDistance = quailGroundNearDistance(ctx.quality as Quality);
    this.weather.start(this.landscape.area.id, ctx.timeOfDay, this.writeWeather);
    ctx.events.addEventListener('tod', (event) => {
      const tod = (event as CustomEvent<TimeOfDay>).detail;
      this.weather.setTod(ctx, tod, this.writeWeather);
    }, { signal: this.abort.signal });
    const wetPools = this.landscape.area.id === 'woodcock-bottoms' ? wetPondLayout(this.landscape.area) : [];
    const farmGround = createPheasantHomesteadGround(this.landscape.area)?.bounds;
    for (const tile of quailGroundTiles(this.landscape)) {
      // Spend terrain vertices around small basins, where a coarse grid
      // otherwise cuts across the shore. Open ground keeps its usual budget.
      const basinTile = wetPools.some(pond => {
        const margin = Math.max(pond.rx, pond.rz) * 1.6;
        return pond.px + margin > tile.x && pond.px - margin < tile.x + tile.width
          && pond.py + margin > tile.y && pond.py - margin < tile.y + tile.depth;
      });
      const farmTile = !!farmGround && farmGround.x < tile.x + tile.width && farmGround.x + farmGround.w > tile.x
        && farmGround.y < tile.y + tile.depth && farmGround.y + farmGround.h > tile.y;
      const nearDivisions = basinTile || farmTile ? (ctx.quality === 'high' ? 96 : 64) : (ctx.quality === 'high' ? 48 : 24);
      const farDivisions = basinTile || farmTile ? 32 : 14;
      this.divisions.set(tile, { near: nearDivisions, far: farDivisions });
      const near = new THREE.Mesh(buildQuailTerrainGeometry(this.landscape, tile.x, tile.y, tile.width, tile.depth, nearDivisions, this.paint), this.material);
      const far = new THREE.Mesh(buildQuailTerrainGeometry(this.landscape, tile.x, tile.y, tile.width, tile.depth, farDivisions, this.paint), this.material);
      near.name = `${this.landscape.area.name} near terrain`;
      far.name = `${this.landscape.area.name} distant terrain`;
      near.receiveShadow = far.receiveShadow = true;
      this.tiles.push({ near, far, x: tile.centerX, z: tile.centerZ });
      ctx.scene.add(near, far);
    }
    const bounds = this.landscape.area.world;
    const margin = 1000;
    const strips: [number, number, number, number][] = [
      [bounds.x - margin, bounds.y - margin, bounds.w + margin * 2, margin],
      [bounds.x - margin, bounds.y + bounds.h, bounds.w + margin * 2, margin],
      [bounds.x - margin, bounds.y, margin, bounds.h],
      [bounds.x + bounds.w, bounds.y, margin, bounds.h],
    ];
    const horizonGeometries = this.landscape.area.id === 'sharptail-prairie' ? buildSharptailHorizonGeometries(this.landscape, this.paint)
      // The farm's neighbours carry a field patchwork, so the pheasant
      // horizon needs enough vertices to hold a field's edges.
      : strips.map(([x, y, width, depth]) => buildQuailTerrainGeometry(this.landscape, x, y, width, depth,
        this.landscape.area.id === 'pheasant-coverts' ? 80 : 42, this.paint));
    for (const geometry of horizonGeometries) {
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.name = `${this.landscape.area.name} horizon ground`;
      mesh.receiveShadow = true;
      this.horizon.push(mesh);
      ctx.scene.add(mesh);
    }
    this.painted = PaintedGround.over(ctx, this.material, [...this.tiles.map(tile => tile.near), ...this.horizon], [...this.tiles.map(tile => tile.far), ...this.horizon], this.nearDistance);
    this.update(ctx);
  }

  /** Write one live weather day to the ground-light uniforms (no allocation). */
  private readonly writeWeather = (spec: TodSpec, overcast: number): void => {
    const azimuth = THREE.MathUtils.degToRad(spec.sunAzimuth);
    this.light.uSunXZ.value.set(Math.sin(azimuth), Math.cos(azimuth));
    this.light.uSunTint.value.setHex(spec.groundSunTint);
    this.light.uSunK.value = spec.groundSunK;
    this.light.uSunEmit.value = spec.groundSunEmit;
    this.light.uSunRange.value.set(spec.groundSunNear, spec.groundSunFar);
    this.light.uCoolTint.value.setHex(spec.groundCoolTint);
    this.light.uCoolK.value = spec.groundCoolK;
    this.light.uCloudShK.value = groundCloudShade(spec, overcast);
  };

  /** The drawn ground under a point, as a viewer at (viewX, viewZ) sees it. */
  surfaceHeightAt(x: number, z: number, viewX: number, viewZ: number): number {
    return drawnQuailGroundHeight(this.landscape, x, z, viewX, viewZ, this.nearDistance,
      tile => this.divisions.get(tile) ?? { near: 48, far: 14 });
  }

  update(ctx: Ctx, dt = 0): void {
    this.weather.update(ctx, ctx.timeOfDay, dt, this.writeWeather);
    this.light.uCloudT.value = ctx.time;
    for (const tile of this.tiles) {
      const near = quailGroundUsesNear(tile.x, tile.z, viewCamera(ctx).position.x, viewCamera(ctx).position.z, this.nearDistance);
      tile.near.visible = near;
      tile.far.visible = !near;
    }
    this.painted?.update(ctx);
  }

  dispose(ctx: Ctx): void {
    this.painted?.dispose();
    this.painted = null;
    this.abort.abort();
    for (const tile of this.tiles) {
      ctx.scene.remove(tile.near, tile.far);
      tile.near.geometry.dispose();
      tile.far.geometry.dispose();
    }
    for (const mesh of this.horizon) {
      ctx.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this.material.dispose();
    this.kit?.uniforms.uCoverMap.value.dispose();
    this.soil.value?.dispose();
    this.soil.value = null;
    this.prairieSurface.value?.dispose();
    this.prairieSurface.value = null;
    this.prairieBands.value?.dispose();
    this.prairieBands.value = null;
    this.farmMap.value?.dispose();
    this.farmMap.value = null;
    this.farmReady.value = 0;
    this.tiles.length = 0;
    this.horizon.length = 0;
  }
}
