import { Cover, type CoverMap, type CoverSite } from './coverMap';
import type { GroundWoody, SitePlant } from './groundKit';
import type { WoodySpecies } from './woodyKit';

/**
 * Root-contact shade for Quail Fields' lone woody plants.
 *
 * The cover map already carries the exact roots of the recipe's site
 * lattices (`map.sites`), but until now those roots only placed plants:
 * the terrain under a lone sage, mesquite or upland hackberry stayed as
 * flat as the open dirt around it. This field turns those same roots into
 * one byte per 2-yard cover cell, packed into the unused alpha channel of
 * the ground kit's floor map on Quail (the only ground with a floor map).
 * No new sampler, draw call, texture or per-frame work.
 *
 * Values are evaluated at cover-cell centres, matching the cover map's UV
 * registration, and max-combined so overlapping roots never stack into a
 * black pool. The flat core is slightly wider than half a cell diagonal so
 * a root near a cell corner and one near a cell centre reach the same
 * peak; outside the radius the field is exactly zero.
 *
 * Only lone sites on open ground are included. Sites standing in dense
 * cover (`Cover.tree` creek timber or `Cover.shrub` thickets) are left to
 * the existing floor/canopy shading, so dense brush is not darkened twice.
 * Non-tree sites outside the property are not drawn by the kit and are
 * skipped; tree sites are drawn past the fence and keep their contact.
 */

/** Metres per property yard. */
const METRES_PER_YARD = .9144;

/**
 * Half the diagonal of a 2-yard cover cell, plus a small margin. Sampling
 * at cell centres then keeps the peak independent of where inside a cell
 * the root falls.
 */
export const ROOT_CONTACT_CORE_M = 1.35;

/** Cell diagonal in metres: bilinear reach from a stored cell centre. */
const CELL_REACH_M = 2 * .9144 * Math.SQRT2;

export interface RootContactTuning {
  /** Metres from the root to the outer edge of the broad soft halo. */
  radius: number;
  /** Peak strength at the root, 0..1 (before the shader's shade tint). */
  strength: number;
  /** Metres from the root to where the tighter dark core has faded out. */
  coreRadius: number;
  /** Peak strength of the broad halo, 0..1; below `strength`. */
  haloStrength: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Species- and height-scaled contact footprint: a tight dark core that sits
 * under the trunks/prongs, blended into a broader, softer halo that reads
 * from 25–40 m without turning into a dark coin at 2–8 m.
 */
export function rootContactTuning(species: WoodySpecies, height: number): RootContactTuning {
  const h = Math.max(0, height);
  switch (species) {
    case 'sand-sage':
      return {
        coreRadius: clamp(1.55 + .35 * h, 1.8, 2.0),
        radius: clamp(1.55 + .95 * h, 2.2, 2.75),
        strength: clamp(.68 + .18 * h, .74, .86),
        haloStrength: clamp(.18 + .07 * h, .22, .27),
      };
    case 'mesquite':
      return {
        coreRadius: clamp(1.55 + .18 * h, 1.95, 2.3),
        radius: clamp(3.4 + .35 * h, 4.3, 4.8),
        strength: .96,
        haloStrength: clamp(.32 + .015 * h, .35, .39),
      };
    case 'hackberry':
      return {
        coreRadius: clamp(1.7 + .09 * h, 2.1, 2.5),
        radius: clamp(4.0 + .18 * h, 4.8, 5.6),
        strength: .98,
        haloStrength: clamp(.35 + .008 * h, .38, .42),
      };
    default:
      // Cottonwood/elm and any future site species: a broad, restrained
      // root pool; creek timber is normally skipped in dense tree cover.
      return { coreRadius: 2.2, radius: 4.6, strength: .9, haloStrength: .36 };
  }
}

export type SitePlantLookup = (site: CoverSite, woody: GroundWoody) => SitePlant | null;
/** Metres from a property point to the nearest track/trail centreline. */
export type RouteDistanceLookup = (x: number, y: number) => number;

/**
 * Bake the contact field over a cover map. Deterministic, synchronous and
 * allocation-light: one Uint8Array over the map's cells, stamped only in
 * each root's small cell neighbourhood.
 *
 * `routeDistance`, when supplied, trims a root's halo so its bilinear
 * footprint cannot touch a track/trail (including the cell-reach margin).
 */
export function buildRootContactField(
  map: CoverMap,
  woody: GroundWoody,
  sitePlant: SitePlantLookup,
  inside: (x: number, y: number) => boolean,
  routeDistance?: RouteDistanceLookup,
): Uint8Array {
  const field = new Uint8Array(map.cols * map.rows);
  const trees = new Set(woody.trees ?? []);
  const cell = map.cell;
  const dense = (cls: number): boolean => cls === Cover.tree || cls === Cover.shrub || cls === Cover.water;
  for (const site of map.sites) {
    // Mirrors GroundKitSystem.fillSites: lone brush is drawn only inside
    // the property, while tree sites carry on into the margin.
    if (!trees.has(site.group) && !inside(site.x, site.y)) continue;
    // Dense creek timber and thickets already have broad cover shading;
    // skip their sites rather than darkening dense cover a second time.
    if (dense(map.cls[map.index(site.x, site.y)])) continue;
    const plant = sitePlant(site, woody);
    if (!plant) continue;
    const tuning = rootContactTuning(plant.species, plant.height);
    let { radius } = tuning;
    if (routeDistance) {
      const trackM = routeDistance(site.x, site.y);
      if (Number.isFinite(trackM)) {
        // Stored cells stay inside `radius`; bilinear filtering reaches at
        // most one cell diagonal beyond them. Keep the whole footprint short
        // of the track centreline so no contact stripe can appear on a road.
        radius = Math.min(radius, Math.max(ROOT_CONTACT_CORE_M + .25, trackM - CELL_REACH_M - .05));
      }
    }
    const coreSpan = Math.max(1e-3, tuning.coreRadius - ROOT_CONTACT_CORE_M);
    const haloSpan = Math.max(1e-3, radius - ROOT_CONTACT_CORE_M);
    const radiusYards = radius / METRES_PER_YARD;
    const c0 = Math.max(0, Math.floor((site.x - radiusYards - map.x0) / cell) - 1);
    const c1 = Math.min(map.cols - 1, Math.ceil((site.x + radiusYards - map.x0) / cell));
    const r0 = Math.max(0, Math.floor((site.y - radiusYards - map.y0) / cell) - 1);
    const r1 = Math.min(map.rows - 1, Math.ceil((site.y + radiusYards - map.y0) / cell));
    const corePeak = Math.round(clamp(tuning.strength, 0, 1) * 255);
    const haloPeak = Math.round(clamp(tuning.haloStrength, 0, 1) * 255);
    for (let r = r0; r <= r1; r++) {
      const cy = map.y0 + (r + .5) * cell;
      for (let c = c0; c <= c1; c++) {
        const i = r * map.cols + c;
        // A lone root beside a thicket never spills contact into the dense
        // cover, where the floor/canopy shading already does that work.
        if (dense(map.cls[i])) continue;
        const cx = map.x0 + (c + .5) * cell;
        const d = Math.hypot(cx - site.x, cy - site.y) * METRES_PER_YARD;
        if (d >= radius) continue;
        const coreT = clamp((d - ROOT_CONTACT_CORE_M) / coreSpan, 0, 1);
        const core = corePeak * (1 - coreT * coreT * (3 - 2 * coreT));
        const haloT = clamp((d - ROOT_CONTACT_CORE_M) / haloSpan, 0, 1);
        const halo = haloPeak * (1 - haloT * haloT * (3 - 2 * haloT));
        const value = Math.round(Math.max(core, halo));
        if (value > field[i]) field[i] = value;
      }
    }
  }
  return field;
}

/**
 * Bilinear sample matching the GPU's clamped LinearFilter lookup of the
 * floor map's alpha, in property yards. Used by tests and review probes;
 * the shader does the same lookup via `coverUV` and the floor sampler.
 */
export function sampleRootContact(field: Uint8Array, map: CoverMap, x: number, y: number): number {
  if (!field.length) return 0;
  const gx = clamp((x - map.x0) / map.cell - .5, 0, map.cols - 1);
  const gy = clamp((y - map.y0) / map.cell - .5, 0, map.rows - 1);
  const c0 = Math.floor(gx), r0 = Math.floor(gy);
  const c1 = Math.min(map.cols - 1, c0 + 1), r1 = Math.min(map.rows - 1, r0 + 1);
  const fx = gx - c0, fy = gy - r0;
  const top = field[r0 * map.cols + c0] * (1 - fx) + field[r0 * map.cols + c1] * fx;
  const bottom = field[r1 * map.cols + c0] * (1 - fx) + field[r1 * map.cols + c1] * fx;
  return (top * (1 - fy) + bottom * fy) / 255;
}
