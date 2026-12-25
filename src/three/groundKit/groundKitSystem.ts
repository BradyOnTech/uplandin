import * as THREE from 'three';
import type { LandscapeModel } from '../../game/landscape';
import type { Ctx, Quality, Subsystem } from '../engine';
import { VegetationWind } from '../subsystems/vegetationWind';
import { denseChunkGround, lazyChunkGround, nearGround } from './chunkGround';
import { Cover, coverHash, coverNoise, coverSmooth, type CoverClass, type CoverMap, type CoverSiteIndex } from './coverMap';
import { coverCell, coverMapFor } from './coverRecipes';
import type { CoverColorField } from './coverPalette';
import {
  groundKitColors, groundKitSites, groundKitStyle, groundKitSurface, groundKitTallCoverOpen, groundKitWoody, siteWoody,
  type CoverStyle, type GroundWoody,
} from './groundKit';
import { InstanceSink, KitLayer, MergedSink, kitVegetationMaterial, type KitBand } from './kitLayer';
import {
  cattailStandGeometry, kitCulmGeometry, kitMassGeometry, kitMatGeometry, kitStandGeometry, kitTuftGeometry,
  meadowCulmGeometry, meadowMassGeometry, meadowTuftGeometry,
} from './kitGeometry';
import { FLOOR_VARIANTS, floorClear, floorPieceGeometry, floorSite, NEAR_FLOOR, NEAR_FLOOR_STYLES, type FloorPiece } from './nearFloor';
import { SHARPTAIL_GRASS_STYLE, sharptailMassGeometry, sharptailTuftGeometry } from './sharptailKit';
import { loadWoodyKit, woodyKey, type WoodyDetail, type WoodyKit, type WoodySpecies } from './woodyKit';

/*
 * The kit's vegetation bands on a ground. Every layer is filled from the
 * cover map alone, chunk by chunk as the hunter approaches, so a rebuilt or
 * larger ground dresses itself.
 */

interface LayerTuning {
  band: KitBand;
  /** Lattice step between candidate sites, yards. */
  step: number;
  chunk: number;
  /** World footprint radius range of one instance, metres. */
  radius: readonly [number, number];
  /** Height multiplier on the cover map's crown height. */
  height: readonly [number, number];
  /** Share of candidate sites kept at full density. */
  keep: number;
  /** Absolute height range (m) instead of a share of crown height. */
  fixedHeight?: readonly [number, number];
}

/** Garnish blades round the hunter and dog. Lightweight reaches a little
 * further so the masses grow out of blades rather than bare litter. */
const GARNISH: Record<Quality, LayerTuning> = {
  high: { band: { in: [0, 0], out: [12, 16] }, step: .5, chunk: 12, radius: [.38, .58], height: [.75, 1.15], keep: .97 },
  lite: { band: { in: [0, 0], out: [10, 13] }, step: .72, chunk: 16, radius: [.44, .64], height: [.75, 1.15], keep: .95 },
};

/** Seed culms over the near bunches: pale heads that catch the light. */
const CULMS: Record<'high', LayerTuning> = {
  high: { band: { in: [0, 0], out: [12, 16] }, step: 1.5, chunk: 12, radius: [.3, .4], height: [1.15, 1.45], keep: .55 },
};

/** The low mat at the boots, under the bunches. */
const MAT: Record<Quality, LayerTuning> = {
  high: { band: { in: [0, 0], out: [10, 13] }, step: .4, chunk: 8, radius: [.4, .55], height: [1, 1], keep: .98, fixedHeight: [.07, .15] },
  lite: { band: { in: [0, 0], out: [7, 10] }, step: .52, chunk: 12, radius: [.44, .6], height: [1, 1], keep: .96, fixedHeight: [.07, .15] },
};

/** Faceted sward masses through the middle distance, in two layers so
 * short shoulder grass and tall swale grass keep their own proportions
 * (radius follows crown height, within these bounds). Short masses are
 * bunch-sized and gathered into tussocks with litter between them. */
const MASSES_SHORT: Record<Quality, LayerTuning> = {
  high: { band: { in: [6, 9], out: [65, 90] }, step: 1.45, chunk: 24, radius: [.5, .95], height: [.85, 1.1], keep: 1 },
  lite: { band: { in: [7, 11], out: [42, 58] }, step: 1.85, chunk: 40, radius: [.6, 1.1], height: [.85, 1.1], keep: 1 },
};
const MASSES_TALL: Record<Quality, LayerTuning> = {
  high: { band: { in: [8, 12], out: [125, 165] }, step: 2.5, chunk: 40, radius: [1.15, 1.55], height: [.85, 1.08], keep: 1 },
  lite: { band: { in: [10, 14], out: [80, 105] }, step: 3.1, chunk: 56, radius: [1.4, 1.85], height: [.85, 1.08], keep: 1 },
};
const SHORT_CLASSES: readonly CoverClass[] = [Cover.short, Cover.crown, Cover.bare];
const TALL_CLASSES: readonly CoverClass[] = [Cover.swale, Cover.stand];

/** One distance tier of woody plants: a detail, its band, its chunk and
 * its planting lattice. `spread` widens each plant's footprint where a
 * far tier plants a wider lattice, so a thicket keeps its cover.
 * `share` reuses a deterministic subset of the same rooted lattice (used by
 * Quail Lite far thickets so the handover lands on the near plant);
 * `tint` lifts those far fallback masses toward the near leaf palette. */
interface WoodyTier {
  detail: WoodyDetail; band: KitBand; chunk: number; step: number; spread?: number;
  share?: number; tint?: Readonly<Partial<Record<WoodySpecies, number>>>;
}

/** Quail Lite's far thickets reuse the near 3 yd rooted lattice. Keeping 55%
 * of those roots with a 1.41x footprint preserves the former far cover
 * footprint (0.55 * (1.41/1.1)^2 = 0.904 vs the old 4.6 yd lattice's
 * 0.4253 * (1.6/1.1)^2 = 0.900), without increasing the sparse far shrub
 * instance count (0.55 vs 0.4253 of near roots). The far shrub GLBs are now
 * authored as stemmed multi-lobe thicket clusters with dark undersides and
 * varied autumn leaf tones at near-plant brightness; only a light value lift
 * is needed to settle them into the near palette (the former 1.8x/1.3x lift
 * over-brightened one-colour mounds into a yellow horizon wall). */
export const QUAIL_LITE_FAR = {
  share: .55,
  spread: 1.41,
  tint: { 'sand-plum': 1.2, shinnery: 1.1 } as Readonly<Partial<Record<WoodySpecies, number>>>,
} as const;

/** Woody plants from the shared kit: near detail to ~100 m (High) or ~50 m
 * (Lightweight), then the far detail, dithering across, to the horizon
 * band. All species merge into one mesh per chunk. */
const WOODY_TIERS: Record<Quality, readonly WoodyTier[]> = {
  high: [
    { detail: 'high', band: { in: [0, 0], out: [92, 96] }, chunk: 64, step: 2.1 },
    { detail: 'far', band: { in: [92, 96], out: [340, 420] }, chunk: 256, step: 2.1 },
  ],
  lite: [
    { detail: 'lite', band: { in: [0, 0], out: [46, 50] }, chunk: 64, step: 2.5 },
    { detail: 'far', band: { in: [46, 50], out: [210, 260] }, chunk: 256, step: 2.8 },
  ],
};

/** Quail's covey headquarters are whole clusters of thickets: High hands
 * its near plum to the lite detail at ~28 m and to broad far mounds on a
 * wider lattice past ~100 m, in chunks sized to each band, so the brush
 * that reads from across the property costs a fraction of the near
 * detail. */
const QUAIL_WOODY_TIERS: Record<Quality, readonly WoodyTier[]> = {
  high: [
    { detail: 'high', band: { in: [0, 0], out: [26, 30] }, chunk: 32, step: 2.7, spread: 1.1 },
    { detail: 'lite', band: { in: [26, 30], out: [96, 102] }, chunk: 96, step: 2.7, spread: 1.1 },
    { detail: 'far', band: { in: [96, 102], out: [360, 430] }, chunk: 384, step: 4.0, spread: 1.55 },
  ],
  lite: [
    { detail: 'lite', band: { in: [0, 0], out: [38, 42] }, chunk: 32, step: 3.0, spread: 1.1 },
    {
      detail: 'far', band: { in: [38, 42], out: [190, 230] }, chunk: 256, step: 3.0,
      spread: QUAIL_LITE_FAR.spread, share: QUAIL_LITE_FAR.share, tint: QUAIL_LITE_FAR.tint,
    },
  ],
};

const woodyTiers = (areaId: string, quality: Quality) => (areaId === 'quail-fields' ? QUAIL_WOODY_TIERS : WOODY_TIERS)[quality];

/** Trees carry far past the brush: a creek's timber and the scattered
 * mesquite are the horizon's landmarks. Their far detail runs to the edge
 * of the ground's own land, in large chunks. */
const TREES_FAR: Record<Quality, { out: readonly [number, number]; chunk: number }> = {
  high: { out: [820, 900], chunk: 1024 },
  lite: { out: [420, 470], chunk: 1024 },
};
/** Each plant hands from its near to its far detail at its own distance,
 * within this many metres of the band edge. */
const WOODY_HANDOVER_JITTER = 10;

/** How a ground's near grass gathers: the garnish's tussock bunching, and
 * the share of the basal mat kept. Quail's bunchgrass stands in tussocks
 * with red sand between them, near the boots as well as at 10-40 m. */
interface GrassStyle {
  garnishBunching: Record<Quality, number>;
  /** Share of the basal mat kept, per tier. */
  mat: Record<Quality, number>;
  /** Seed culms over the near bunches (High only). */
  culms: boolean;
  /** Share of culm sites kept, where sparse flowering stalks are wanted. */
  culmKeep?: number;
  /** Extra patchiness inside the bunch field (0..1): fuller/taller tussocks
   * in some patches and smaller/thinner ones between, on the same cover map. */
  clump?: Record<Quality, number>;
  /** Per-layer tuning by tier, where a ground trades a little streaming
   * granularity for fewer draws (chunk) or plants its masses wider (step). */
  tune?: Partial<Record<'mat' | 'garnish' | 'culms' | 'short' | 'tall', Partial<Record<Quality, Partial<Pick<LayerTuning, 'chunk' | 'step'>>>>>>;
}
const DEFAULT_GRASS_STYLE: GrassStyle = { garnishBunching: { high: .15, lite: .7 }, mat: { high: 1, lite: 1 }, culms: true };
const GRASS_STYLES: Readonly<Record<string, GrassStyle | undefined>> = {
  // Sharptail's mixed-grass: warm bleached blades, a two-root Lite tuft
  // spread over the sward instead of isolated single clumps.
  'sharptail-prairie': SHARPTAIL_GRASS_STYLE,
  // Quail spends its draws on the brush and trees: a sparse basal mat,
  // upright bunchgrass in larger chunks, and sparse pale flower stalks.
  'quail-fields': { garnishBunching: { high: .45, lite: .65 }, mat: { high: .68, lite: .5 }, culms: true, culmKeep: .34,
    clump: { high: .7, lite: .55 },
    tune: { mat: { high: { chunk: 32 } }, garnish: { high: { chunk: 24 } }, culms: { high: { chunk: 24, step: 2.05 } },
      short: { high: { chunk: 48 }, lite: { step: 2.05 } }, tall: { high: { chunk: 56 } } } },
  // Cattail's CRP stands are open at dog height: tall stems and pale
  // panicles above, a low basal mat only. It omits the near tuft layer,
  // which on tall cells would close the stand at dog height.
  'pheasant-coverts': { garnishBunching: { high: .4, lite: .65 }, mat: { high: .82, lite: .68 }, culms: false,
    tune: { mat: { high: { chunk: 32 }, lite: { chunk: 28 } },
      tall: { high: { chunk: 40 }, lite: { chunk: 56 } } } },
};

/** Tussocks: the size (yards) of the bunch field that gathers grass into
 * clumps with gaps of litter between them, at 10-40 m. */
const BUNCH_YARDS = 3.6;

/** Lattice sites owned by one chunk: an exact partition, so neighbouring
 * chunks never double a row or leave one out. */
export function* lattice(x0: number, y0: number, size: number, step: number): Generator<readonly [number, number]> {
  const ix0 = Math.ceil(x0 / step), ix1 = Math.ceil((x0 + size) / step);
  const iy0 = Math.ceil(y0 / step), iy1 = Math.ceil((y0 + size) / step);
  for (let iy = iy0; iy < iy1; iy++) for (let ix = ix0; ix < ix1; ix++) yield [ix, iy];
}

/** Classes the grass layers grow on (woody and water have their own). */
function grassy(cls: CoverClass): boolean {
  return cls === Cover.short || cls === Cover.crown || cls === Cover.swale || cls === Cover.stand || cls === Cover.bare;
}

/** How much of a cell's ground the bunch field puts under grass: denser
 * cover closes the gaps, thin cover leaves litter showing between tussocks.
 * Shared by the garnish and the masses so they agree on where bunches are. */
export function bunchAt(x: number, y: number, density: number): { keep: number; bunch: number } {
  const bunch = coverNoise(x / BUNCH_YARDS, y / BUNCH_YARDS, 91) * .72 + coverNoise(x / (BUNCH_YARDS * .38), y / (BUNCH_YARDS * .38), 92) * .28;
  return { keep: coverSmooth(.62 - density * .32, .82 - density * .25, bunch), bunch };
}

export class GroundKitSystem implements Subsystem {
  /** The ground's grass: the dog and the birds ask it for cover height. */
  readonly id = 'grass';
  private readonly wind = new VegetationWind();
  private readonly clock = { value: 0 };
  private readonly layers: KitLayer[] = [];
  private readonly owned: { dispose(): void }[] = [];
  private map!: CoverMap;
  private field!: CoverColorField;
  private style!: CoverStyle;
  private quality: Quality = 'high';
  private woody?: WoodyKit;

  constructor(private readonly landscape: LandscapeModel) {}

  async init(ctx: Ctx): Promise<void> {
    this.quality = ctx.quality;
    this.style = groundKitStyle(this.landscape.area.id) ?? 'masses';
    this.map = coverMapFor(this.landscape)!;
    this.field = groundKitColors(this.landscape)!;
    this.wind.connect(ctx);
    const q = ctx.quality;
    const add = (name: string, tuning: LayerTuning, geometry: THREE.BufferGeometry, upNormals: boolean, sway: number, sheen: number,
      fill: (x0: number, y0: number, size: number, sink: InstanceSink, tuning: LayerTuning) => void) => {
      const material = kitVegetationMaterial({ band: tuning.band, wind: this.wind, clock: this.clock, sway, sheen, upNormals,
        jitter: Math.max(2, (tuning.band.out[1] - tuning.band.out[0]) * .5) });
      this.owned.push(geometry, material);
      this.layers.push(new KitLayer(this.landscape, { name, chunkYards: tuning.chunk, range: tuning.band.out[1] + 4, geometry, material,
        fill: (x0, y0, size, sink) => fill(x0, y0, size, sink, tuning) }));
    };
    // 'bare' is the cost baseline: far band and woody plants only.
    if (this.style === 'masses') {
      // Blue grama and buffalograss: a continuous short turf the bunches
      // stand in, so the near ground reads as sward, not bare litter.
      const areaId = this.landscape.area.id;
      const meadow = areaId === 'quail-fields' || areaId === 'pheasant-coverts';
      const sharptail = areaId === 'sharptail-prairie';
      const grass = GRASS_STYLES[areaId] ?? DEFAULT_GRASS_STYLE;
      const clump = grass.clump?.[q] ?? 0;
      const tuned = (tuning: LayerTuning, layer: keyof NonNullable<GrassStyle['tune']>): LayerTuning => ({ ...tuning, ...grass.tune?.[layer]?.[q] });
      add('Kit basal mat', { ...tuned(MAT[q], 'mat'), keep: MAT[q].keep * grass.mat[q] }, kitMatGeometry(q === 'lite' ? 4 : 6), true, .1, .1,
        (...a) => this.fillGrass(...a));
      // Near blades lean into the tussocks but still fill the gaps; masses
      // gather fully, so the shoulder reads as bunches at 10-40 m.
      // Lightweight's fewer tufts gather into bunches with litter between,
      // so its near ground reads as tussocks rather than an even stipple.
      // Quail and Cattail use the slender upright bunchgrass tuft; Sharptail
      // keeps the established chunky blade. Cattail's stands omit this
      // near-tuft layer so tall cover stays open above the low basal mat;
      // a whole-field tuft layer would build a dog-height wall.
      if (areaId !== 'pheasant-coverts') add('Kit garnish', tuned(GARNISH[q], 'garnish'),
        meadow ? meadowTuftGeometry(q === 'lite' ? 6 : 8)
          : sharptail ? sharptailTuftGeometry(q === 'lite' ? 'lite' : 'high') : kitTuftGeometry(q === 'lite' ? 6 : 11),
        true, .18, .22, (...a) => this.fillGrass(...a, undefined, false, grass.garnishBunching[q], clump));
      // Seed culms are a High-tier grace note; phones spend the draw elsewhere.
      if (q === 'high' && grass.culms) {
        const culms = tuned(CULMS.high, 'culms');
        add('Kit seed culms', { ...culms, keep: grass.culmKeep ?? culms.keep }, meadow ? meadowCulmGeometry(3) : kitCulmGeometry(3),
          true, .3, .25, (...a) => this.fillGrass(...a, undefined, true, 1, clump));
      }
      // Cattail's bare fields have density 0 and are kept by the farm's crop
      // surface; its only short/stand cover is the tall CRP stand layer. Skip
      // the generic short-mass star tussocks there so they never read as flat
      // stubble over bare soil or clutter the dog's foreground.
      if (areaId !== 'pheasant-coverts') add('Kit short masses', tuned(MASSES_SHORT[q], 'short'), meadow ? meadowMassGeometry(q === 'lite' ? 5 : 6)
        : sharptail ? sharptailMassGeometry(q === 'lite' ? 5 : 6) : kitMassGeometry(q === 'lite' ? 5 : 6),
        true, .06, .18, (...a) => this.fillGrass(...a, SHORT_CLASSES, false, 1, clump));
      const open = groundKitTallCoverOpen(areaId);
      if (open) {
        // Cattail's CRP blocks and slough margins have different silhouettes:
        // airy bluestem/switchgrass panicles and broad-leaved cattail spikes.
        add('Kit stand masses', tuned(MASSES_TALL[q], 'tall'), kitStandGeometry(q === 'lite' ? 7 : 12, q === 'lite' ? 5 : 8),
          true, .06, .18, (...a) => this.fillGrass(...a, [Cover.stand]));
        add('Kit swale masses', tuned(MASSES_TALL[q], 'tall'), cattailStandGeometry(q === 'lite' ? 3 : 4),
          true, .05, .16, (...a) => this.fillGrass(...a, [Cover.swale]));
      } else {
        add('Kit tall masses', tuned(MASSES_TALL[q], 'tall'), meadow ? meadowMassGeometry(q === 'lite' ? 6 : 7, 0x3a56)
          : sharptail ? sharptailMassGeometry(q === 'lite' ? 6 : 7, 0x3a56) : kitMassGeometry(q === 'lite' ? 6 : 7, 0x3a56),
          true, .06, .18, (...a) => this.fillGrass(...a, TALL_CLASSES));
      }
    }
    if (this.style === 'masses') this.addNearFloor(q);
    await this.addWoody(ctx);
    this.update(ctx);
  }

  /** Wisps, leaves, straw and stones lying round the boots (nearFloor.ts). */
  private addNearFloor(quality: Quality): void {
    const { area } = this.landscape, style = NEAR_FLOOR_STYLES[area.id];
    if (!style) return;
    const { band, step, chunk } = NEAR_FLOOR[quality], ground = nearGround(this.landscape, quality), floorColor = new THREE.Color();
    const pieces = new Map<FloorPiece, THREE.BufferGeometry[]>();
    for (const piece of Object.keys(style.mix) as FloorPiece[]) {
      pieces.set(piece, Array.from({ length: FLOOR_VARIANTS }, (_, i) => floorPieceGeometry(piece, quality, i)));
      this.owned.push(...pieces.get(piece)!);
    }
    const material = kitVegetationMaterial({ band, wind: this.wind, clock: this.clock, sway: .05, sheen: .06, upNormals: true, merged: true, jitter: 3 });
    this.owned.push(material);
    const fillMerged = (x0: number, y0: number, size: number, sink: MergedSink) => {
      for (const [ix, iy] of lattice(x0, y0, size, step)) {
        const site = floorSite(style, ix, iy, step);
        if (!site || !this.inside(site.x, site.y)) continue;
        const { x, y, piece } = site;
        this.map.sample(x, y, this.cell);
        if (this.cell.cls === Cover.water || (piece !== 'stone' && !floorClear(area, x, y))) continue;
        this.landscape.propertyToWorld(x, y, this.world);
        const h = ground(x, y), e = .4;
        this.position.set(this.world.x, h, this.world.z);
        this.normal.set(-(ground(x + e, y) - ground(x - e, y)) / (2 * e * .9144), 1, -(ground(x, y + e) - ground(x, y - e)) / (2 * e * .9144)).normalize();
        this.rotation.setFromAxisAngle(this.up, site.yaw).premultiply(this.tilt.setFromUnitVectors(this.up, this.normal));
        this.scale.set(site.radius, site.height, site.radius);
        this.matrix.compose(this.position, this.rotation, this.scale);
        const own = piece === 'wisp' ? style.straw : style[piece];
        this.color.setHex(own[Math.floor(site.pick * own.length)]);
        if (piece === 'wisp' || piece === 'straw') this.color.lerp(this.field.plantSample(x, y, floorColor), piece === 'wisp' ? .72 : .35);
        sink.push(pieces.get(piece)![site.variant], this.matrix, this.color.multiplyScalar(site.tone), site.height);
      }
    };
    this.layers.push(new KitLayer(this.landscape, { name: 'Kit near floor', chunkYards: chunk, range: band.out[1] + 1, material, fillMerged }));
  }

  /** The ground's woody plants from the shared kit, near and far: thickets
   * where the map says shrub, lone plants at the recipe's sites, and trees
   * carried far past the brush. A failed GLB falls back to a cheap visible
   * silhouette that keeps the same trunks solid; a failure to build even
   * that stops field loading visibly rather than leaving invisible solids. */
  private async addWoody(ctx: Ctx): Promise<void> {
    const woody = groundKitWoody(this.landscape.area.id);
    if (!woody) return;
    const all = [...Object.values(woody.shrubs), ...Object.values(woody.sites ?? {})];
    const species = [...new Set(all.flatMap(group => group.map(entry => entry.species)))];
    const tiers = woodyTiers(this.landscape.area.id, ctx.quality);
    try {
      this.woody = await loadWoodyKit(species, [...new Set<WoodyDetail>([...tiers.map(tier => tier.detail), 'far'])], {
        onFallback: (failed, error) => {
          console.warn(`${this.landscape.area.name} woody kit unavailable (${failed.join(', ')}); using simple visible fallback.`, error);
        },
      });
    } catch (error) {
      console.error(`${this.landscape.area.name} woody kit could not be built.`, error);
      throw error;
    }
    for (const asset of this.woody.values()) this.owned.push(asset.geometry);
    const sites = groundKitSites(this.landscape), trees = new Set(woody.trees ?? []);
    const layer = (name: string, band: KitBand, chunk: number, nearDither: boolean, handoverOut: boolean, jitter: number,
      fill: (x0: number, y0: number, size: number, sink: MergedSink) => void) => {
      const material = kitVegetationMaterial({ band, wind: this.wind, clock: this.clock, sway: .02, sheen: .05, upNormals: true,
        merged: true, woody: true, nearDither, handoverOut, handoverJitter: WOODY_HANDOVER_JITTER, jitter });
      this.owned.push(material);
      this.layers.push(new KitLayer(this.landscape, { name, chunkYards: chunk, range: band.out[1] + 4, material, fillMerged: fill }));
    };
    tiers.forEach((tier, i) => {
      const last = i === tiers.length - 1;
      // Each tier hands over to the next at a few metres' jitter; the last
      // dithers out across its whole far band.
      layer(`Kit woody ${tier.detail}`, tier.band, tier.chunk, i > 0, !last, last ? (tier.band.out[1] - tier.band.out[0]) * .5 : WOODY_HANDOVER_JITTER,
        (x0, y0, size, sink) => {
          this.fillWoody(x0, y0, size, sink, woody, tier.detail, tier.step, tier.spread ?? 1, tier.share ?? 1, tier.tint);
          // Trees leave the brush's last tier for their own, longer one; far
          // away, every other lone shrub is enough.
          this.fillSites(x0, y0, size, sink, woody, sites, tier.detail, group => !last || !trees.has(group), last ? .5 : 1);
        });
    });
    if (trees.size) {
      const handover = tiers[tiers.length - 1].band.in, far = TREES_FAR[ctx.quality];
      layer('Kit trees far', { in: handover, out: far.out }, far.chunk, true, false, (far.out[1] - far.out[0]) * .5,
        (x0, y0, size, sink) => this.fillSites(x0, y0, size, sink, woody, sites, 'far', group => trees.has(group)));
    }
  }

  update(ctx: Ctx): void {
    this.clock.value = ctx.time;
    this.wind.update();
    const surface = groundKitSurface(this.landscape, this.quality);
    if (surface) {
      surface.uniforms.uKitTime.value = ctx.time;
      surface.uniforms.uKitWind.value.copy(this.wind.direction.value);
      surface.uniforms.uKitWindStrength.value = this.wind.strength.value;
    }
    for (const layer of this.layers) layer.update(ctx);
  }

  /** Crown height of the cover at a world point (the dog's bound and the
   * birds' launch read it), from the same map the plants grow from. */
  launchHeightAt(x: number, z: number): number {
    const p = this.landscape.worldToProperty(x, z, { x: 0, y: 0 });
    this.map.sample(p.x, p.y, this.cell);
    return this.cell.density > .05 ? this.cell.height : .15;
  }

  /** Drawn layer numbers, for review tools. */
  stats(): ReturnType<KitLayer['stats']>[] {
    return this.layers.map(layer => layer.stats());
  }

  dispose(ctx: Ctx): void {
    for (const layer of this.layers) layer.dispose(ctx);
    for (const item of this.owned) item.dispose();
    this.layers.length = 0; this.owned.length = 0;
  }

  /** Rendered ground under property points in one chunk: the lower of the
   * analytic surface and both terrain LODs, on a 4-yard grid, so a root
   * never floats over a coarse far tile. Dense layers build the whole grid;
   * lone sites lazily sample only the vertices their roots need. */
  private chunkGround(x0: number, y0: number, size: number): (x: number, y: number) => number {
    return denseChunkGround(this.landscape, this.quality, x0, y0, size);
  }

  private inside(x: number, y: number): boolean {
    const w = this.landscape.area.world;
    return x >= w.x && y >= w.y && x <= w.x + w.w && y <= w.y + w.h;
  }

  private readonly cell = coverCell();
  private readonly color = new THREE.Color();
  private readonly paleHead = new THREE.Color(0xcfc6aa);
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly normal = new THREE.Vector3();
  private readonly world = { x: 0, z: 0 };

  /** Grass on a jittered lattice: kept by density (gathered into tussocks
   * by the bunch field, by `bunching` from 0 to 1), sized by crown height,
   * coloured from the feathered community colour field. */
  private fillGrass(x0: number, y0: number, size: number, sink: InstanceSink, tuning: LayerTuning, classes?: readonly CoverClass[],
    culms = false, bunching = 0, clump = 0): void {
    const ground = this.chunkGround(x0, y0, size), step = tuning.step, masses = !!classes;
    const salt = Math.round(step * 100) + (masses ? 7 : 0);
    for (const [ix, iy] of lattice(x0, y0, size, step)) {
      const r1 = coverHash(ix, iy, salt), r2 = coverHash(ix, iy, salt + 1), r3 = coverHash(ix, iy, salt + 2), r4 = coverHash(ix, iy, salt + 3);
      const x = (ix + .1 + r1 * .8) * step, y = (iy + .1 + r2 * .8) * step;
      if (!this.inside(x, y)) continue;
      this.map.sample(x, y, this.cell);
      const cls = this.cell.cls;
      if (!grassy(cls) || (classes && !classes.includes(cls))) continue;
      const density = cls === Cover.bare ? this.cell.density * .5 : this.cell.density;
      // Tall cover stays continuous; short sward gathers into tussocks.
      const tussock = bunching > 0 && (cls === Cover.short || cls === Cover.crown || cls === Cover.bare) ? bunchAt(x, y, density) : undefined;
      let keep = tussock ? density + (tussock.keep - density) * bunching : density;
      let clumpScale = 1;
      if (tussock && clump > 0) {
        // Vary tussock fullness on two patch scales: some bunches are broader
        // and taller, others smaller with more litter between. Same static
        // cover map and density budget, never cleared at runtime.
        const patch = coverNoise(x / 6.8 + 11.3, y / 6.8 + 5.1, 96) * .62 +
          coverNoise(x / 2.2 + 3.7, y / 2.2 + 9.4, 97) * .38;
        const offset = (patch - .5) * clump;
        keep = Math.max(0, Math.min(1, keep * (1 + offset * .75)));
        clumpScale = 1 + offset * .8;
      }
      if (r3 > keep * tuning.keep) continue;
      let h = tuning.fixedHeight ? tuning.fixedHeight[0] + r4 * (tuning.fixedHeight[1] - tuning.fixedHeight[0]) * (.6 + this.cell.height)
        : this.cell.height * (tuning.height[0] + r4 * (tuning.height[1] - tuning.height[0]));
      if (tussock && !tuning.fixedHeight) h *= 1 + (tussock.bunch - .5) * .45 * bunching;
      if (tussock && clump > 0) h *= Math.max(.68, clumpScale);
      const spread = coverHash(ix, iy, salt + 4);
      // Masses keep a grass proportion: footprint follows crown height.
      // A tussock's heart is broader as well as taller than its fringe.
      const radius = (masses ? Math.min(tuning.radius[1], Math.max(tuning.radius[0], h * 1.7)) * (.88 + spread * .24)
        : tuning.radius[0] + spread * (tuning.radius[1] - tuning.radius[0]))
        * (tussock ? 1 + (tussock.bunch - .5) * .5 * bunching : 1)
        * (tussock && clump > 0 ? Math.sqrt(clumpScale) : 1);
      this.landscape.propertyToWorld(x, y, this.world);
      this.position.set(this.world.x, ground(x, y) - (masses ? .04 : .02), this.world.z);
      this.rotation.setFromAxisAngle(this.up, coverHash(ix, iy, salt + 5) * Math.PI * 2);
      if (masses) {
        // Masses lean with the slope a little, so a hillside sward does not
        // stand in steps.
        const e = 1.5;
        this.normal.set(-(ground(x + e, y) - ground(x - e, y)) / (2 * e * .9144), 1, -(ground(x, y + e) - ground(x, y - e)) / (2 * e * .9144)).normalize();
        this.normal.lerp(this.up, .5).normalize();
        this.tilt.setFromUnitVectors(this.up, this.normal);
        this.rotation.premultiply(this.tilt);
      }
      this.scale.set(radius, Math.max(.06, h), radius * (.8 + coverHash(ix, iy, salt + 6) * .35));
      this.matrix.compose(this.position, this.rotation, this.scale);
      // Colour from the feathered field, sampled a few yards off so
      // community edges break up plant by plant instead of on a line.
      this.field.plantSample(x + (coverHash(ix, iy, salt + 8) - .5) * 7, y + (coverHash(ix, iy, salt + 9) - .5) * 7, this.color);
      this.color.multiplyScalar(.88 + coverHash(ix, iy, salt + 7) * .22);
      // Ripe heads bleach toward pale straw and silver.
      if (culms) this.color.lerp(this.paleHead, .35);
      sink.push(this.matrix, this.color);
    }
  }

  /** Woody plants where the map says shrub, the species drawn from the
   * cell's woody group (thicket, buckbrush, rose...), merged per chunk. */
  private fillWoody(x0: number, y0: number, size: number, sink: MergedSink, woody: GroundWoody, detail: WoodyDetail,
    step: number, spread = 1, share = 1, tint?: Readonly<Partial<Record<WoodySpecies, number>>>): void {
    if (!this.woody) return;
    const groups = woody.shrubs;
    const ground = this.chunkGround(x0, y0, size);
    for (const [ix, iy] of lattice(x0, y0, size, step)) {
      if (share < 1 && coverHash(ix, iy, 70) > share) continue;
      const x = (ix + .15 + coverHash(ix, iy, 61) * .7) * step, y = (iy + .15 + coverHash(ix, iy, 62) * .7) * step;
      if (!this.inside(x, y)) continue;
      this.map.sample(x, y, this.cell);
      if (this.cell.cls !== Cover.shrub || coverHash(ix, iy, 63) > this.cell.density) continue;
      const group = groups[this.cell.variant] ?? groups[0];
      if (!group) continue;
      let pick = coverHash(ix, iy, 64) * group.reduce((sum, entry) => sum + entry.weight, 0), entry = group[0];
      for (const candidate of group) { pick -= candidate.weight; if (pick <= 0) { entry = candidate; break; } }
      const asset = this.woody.get(woodyKey(entry.species as WoodySpecies, detail));
      if (!asset) continue;
      const h = entry.height[0] + coverHash(ix, iy, 65) * (entry.height[1] - entry.height[0]);
      this.landscape.propertyToWorld(x, y, this.world);
      this.position.set(this.world.x, ground(x, y) - .06, this.world.z);
      this.rotation.setFromAxisAngle(this.up, coverHash(ix, iy, 66) * Math.PI * 2);
      const aspect = .85 + coverHash(ix, iy, 67) * .35;
      this.scale.set(h * aspect * spread, h, h * (.85 + coverHash(ix, iy, 68) * .35) * spread);
      this.matrix.compose(this.position, this.rotation, this.scale);
      const tone = tint?.[entry.species] ?? 1;
      this.color.setRGB(1, 1, 1).multiplyScalar((.88 + coverHash(ix, iy, 69) * .22) * tone);
      sink.push(asset.geometry, this.matrix, this.color, h);
    }
  }

  /** Lone plants at the recipe's sites inside one chunk: brush on the
   * ground, trees also in the margin past the fence, so the creek's timber
   * and the pasture's mesquite run on to the horizon. */
  private fillSites(x0: number, y0: number, size: number, sink: MergedSink, woody: GroundWoody, sites: CoverSiteIndex, detail: WoodyDetail,
    keep: (group: number) => boolean, share = 1): void {
    if (!this.woody || !woody.sites) return;
    const trees = new Set(woody.trees ?? []);
    const ground = lazyChunkGround(this.landscape, this.quality, x0, y0, size);
    for (const site of sites.within(x0, y0, size)) {
      if (!keep(site.group) || (!trees.has(site.group) && !this.inside(site.x, site.y))) continue;
      if (share < 1 && !trees.has(site.group) && coverHash(Math.round(site.x * 8), Math.round(site.y * 8), 411) > share) continue;
      const plant = siteWoody(site, woody);
      if (!plant) continue;
      const asset = this.woody.get(woodyKey(plant.species, detail));
      if (!asset) continue;
      this.landscape.propertyToWorld(site.x, site.y, this.world);
      // Past the fence the ground is the coarse horizon strip: sink a tree
      // a little into it rather than let it float.
      const y = this.inside(site.x, site.y) ? ground(site.x, site.y) - .08 : this.landscape.heightAtProperty(site.x, site.y) - .35;
      this.position.set(this.world.x, y, this.world.z);
      this.rotation.setFromAxisAngle(this.up, plant.yaw);
      this.scale.set(plant.height * plant.aspect, plant.height, plant.height * plant.depth);
      this.matrix.compose(this.position, this.rotation, this.scale);
      this.color.setRGB(1, 1, 1).multiplyScalar(plant.shade);
      sink.push(asset.geometry, this.matrix, this.color, plant.height);
    }
  }
}
