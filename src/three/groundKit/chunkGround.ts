import type { LandscapeModel } from '../../game/landscape';
import type { Quality } from '../engine';
import { QUAIL_GROUND_DIVISIONS, quailGroundTileAt, sampleQuailGroundHeights } from '../subsystems/quailGroundGeometry';

const TERRAIN_DIVISIONS: Record<Quality, { near: number; far: number }> = { high: { near: 48, far: 14 }, lite: { near: 24, far: 14 } };
/** Quail Fields keeps its own terrain, one grid on both tiers. */
const terrainDivisions = (areaId: string, quality: Quality) => areaId === 'quail-fields' ? QUAIL_GROUND_DIVISIONS : TERRAIN_DIVISIONS[quality];

const GROUND_STEP = 4;

function groundVertex(landscape: LandscapeModel, divisions: { near: number; far: number }, x0: number, y0: number, i: number, j: number): number {
  const area = landscape.area.world;
  const px = Math.min(area.x + area.w, Math.max(area.x, x0 + i * GROUND_STEP));
  const py = Math.min(area.y + area.h, Math.max(area.y, y0 + j * GROUND_STEP));
  const tile = quailGroundTileAt(landscape, px, py);
  const g = sampleQuailGroundHeights(landscape, px, py, tile, divisions);
  // The dense grid stores vertices in a Float32Array; rounding here keeps
  // lazy sampling bit-identical to a value read back from that grid.
  return Math.fround(Math.min(landscape.heightAtProperty(px, py), g.nearY, g.farY));
}

function gridIndex(x0: number, y0: number, n: number, x: number, y: number): { ix: number; iy: number; tx: number; ty: number } {
  const gx = Math.min(n - 1.001, Math.max(0, (x - x0) / GROUND_STEP));
  const gy = Math.min(n - 1.001, Math.max(0, (y - y0) / GROUND_STEP));
  const ix = Math.floor(gx), iy = Math.floor(gy);
  return { ix, iy, tx: gx - ix, ty: gy - iy };
}

/** The full 4-yard lower-envelope grid under one chunk. Dense grass and
 * woody layers evaluate many positions across the chunk, so build it once. */
export function denseChunkGround(landscape: LandscapeModel, quality: Quality, x0: number, y0: number, size: number): (x: number, y: number) => number {
  const n = Math.ceil(size / GROUND_STEP) + 1, grid = new Float32Array(n * n), divisions = terrainDivisions(landscape.area.id, quality);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid[j * n + i] = groundVertex(landscape, divisions, x0, y0, i, j);
  return (x, y) => {
    const { ix, iy, tx, ty } = gridIndex(x0, y0, n, x, y), k = iy * n + ix;
    return (grid[k] + (grid[k + 1] - grid[k]) * tx) * (1 - ty) + (grid[k + n] + (grid[k + n + 1] - grid[k + n]) * tx) * ty;
  };
}

/** Same grid and bilinear interpolation as `denseChunkGround`, but samples
 * only the four vertices a position needs, with a bounded per-chunk cache.
 * Sparse lone plants use this instead of paying for the whole chunk grid
 * (a far-tree chunk is 257x257 vertices for a handful of sites). */
export function lazyChunkGround(landscape: LandscapeModel, quality: Quality, x0: number, y0: number, size: number): (x: number, y: number) => number {
  const n = Math.ceil(size / GROUND_STEP) + 1, vertices = new Map<number, number>(), divisions = terrainDivisions(landscape.area.id, quality);
  const at = (i: number, j: number): number => {
    const key = j * n + i; let value = vertices.get(key);
    if (value === undefined) {
      value = groundVertex(landscape, divisions, x0, y0, i, j);
      vertices.set(key, value);
    }
    return value;
  };
  return (x, y) => {
    const { ix, iy, tx, ty } = gridIndex(x0, y0, n, x, y);
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}

/** The near terrain exactly as it is drawn round the eye, for things that lie
 * flat on it: no lower envelope, so nothing sinks where the far detail dips. */
export function nearGround(landscape: LandscapeModel, quality: Quality): (x: number, y: number) => number {
  const divisions = terrainDivisions(landscape.area.id, quality);
  return (x, y) => sampleQuailGroundHeights(landscape, x, y, quailGroundTileAt(landscape, x, y), divisions).nearY;
}
