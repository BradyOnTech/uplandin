import * as THREE from 'three';
import type { AreaConfig } from '../../game/areas';
import { PROPERTY_PX_TO_M } from '../../game/worldUnits';
import { mulberry32 } from '../../game/math';
import type { Quality } from '../engine';
import { pheasantHomesteadYard } from '../../game/pheasantHabitat';
import { pheasantTrackDistance } from '../subsystems/pheasantLandscape';
import { quailTrackDistanceAt } from '../subsystems/quailTracks';
import { coverHash, coverNoise } from './coverMap';
import type { KitBand } from './kitLayer';

/**
 * What lies between the plants, round the boots: cured wisps, fallen leaves,
 * broken straw and small stones, all ankle-low, so bare ground reads as
 * ground and not as paint. It hides nothing: no piece stands taller than a
 * sitting quail's belly.
 */
export type FloorPiece = 'wisp' | 'leaves' | 'straw' | 'stone';

export interface NearFloorStyle {
  /** Share of each piece among the sites kept. */
  mix: Readonly<Record<FloorPiece, number>>;
  /** Share of sites kept at all. */
  keep: number;
  /** Colours (sRGB); wisps and straw also lean to the plants growing here. */
  leaves: readonly number[]; straw: readonly number[]; stone: readonly number[];
}

export const NEAR_FLOOR_STYLES: Readonly<Record<string, NearFloorStyle | undefined>> = {
  // Red sand: blown plum and shinnery leaves, curled grama, ironstone bits.
  'quail-fields': { mix: { wisp: .40, leaves: .16, straw: .22, stone: .22 }, keep: .74,
    leaves: [0x9a5a30, 0x86452c, 0xa87a40], straw: [0xb79f72, 0xa88c62], stone: [0x9a6e58, 0xa98672, 0x84604e] },
  // Farm ground: chaff and husks over everything, a few field stones.
  'pheasant-coverts': { mix: { wisp: .42, leaves: .14, straw: .38, stone: .06 }, keep: .8,
    leaves: [0xb29c6c, 0x9c8350, 0x8d6f42], straw: [0xc9b98c, 0xb8a676], stone: [0x958c7c, 0xa39a88] },
  // Mixed-grass thatch with glacial gravel.
  'sharptail-prairie': { mix: { wisp: .56, leaves: .05, straw: .24, stone: .15 }, keep: .78,
    leaves: [0x9c7a4c, 0x8d6644], straw: [0xbcae84, 0xa99a70], stone: [0x9a9382, 0x8b8474, 0xaca493] },
};

export interface NearFloorTuning { band: KitBand; step: number; chunk: number }
export const NEAR_FLOOR: Record<Quality, NearFloorTuning> = {
  high: { band: { in: [0, 0], out: [10, 15] }, step: .34, chunk: 12 },
  lite: { band: { in: [0, 0], out: [6.5, 10] }, step: .46, chunk: 12 },
};

/** Tallest a piece can stand (m). */
export const NEAR_FLOOR_TALLEST = .15;
/** Size range of each piece: [footprint radius, height], metres. */
const SIZE: Record<FloorPiece, { radius: readonly [number, number]; height: readonly [number, number] }> = {
  wisp: { radius: [.11, .24], height: [.055, NEAR_FLOOR_TALLEST] },
  leaves: { radius: [.18, .34], height: [.03, .05] },
  straw: { radius: [.18, .36], height: [.02, .035] },
  stone: { radius: [.018, .062], height: [.012, .042] },
};

type Triangles = { position: number[]; normal: number[]; color: number[] };
const tri = (t: Triangles, p: readonly THREE.Vector3[], shade: number, up: number): void => {
  const n = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).normalize();
  if (n.y < 0) n.negate();
  n.lerp(new THREE.Vector3(0, 1, 0), up).normalize();
  for (const v of p) { t.position.push(v.x, v.y, v.z); t.normal.push(n.x, n.y, n.z); t.color.push(shade, shade, shade); }
};
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** One piece at unit height and unit radius. */
export function floorPieceGeometry(piece: FloorPiece, quality: Quality, variant: number): THREE.BufferGeometry {
  const rng = mulberry32(0x51a7 + variant * 977 + piece.length * 131), lite = quality === 'lite';
  const t: Triangles = { position: [], normal: [], color: [] };
  if (piece === 'wisp') {
    const blades = lite ? 6 : 13;
    for (let i = 0; i < blades; i++) {
      const a = (i + rng() * .8) / blades * Math.PI * 2, root = .08 + rng() * .3, reach = .5 + rng() * .5, h = .4 + rng() * .6, w = (lite ? .05 : .03) + rng() * .02;
      const c = Math.cos(a), s = Math.sin(a), foot = v3(c * root, -.06, s * root), tip = v3(c * reach, h, s * reach);
      // A blade bends at the middle; one straight triangle reads as a spike.
      const knee = foot.clone().lerp(tip, .5).add(v3(0, h * .24, 0)), light = .82 + rng() * .3, side = v3(-s * w, 0, c * w);
      const l0 = foot.clone().add(side), r0 = foot.clone().sub(side), l1 = knee.clone().addScaledVector(side, .8), r1 = knee.clone().addScaledVector(side, -.8);
      if (lite) { tri(t, [l0, r0, tip], light, .8); continue; }
      tri(t, [l0, r0, r1], light * .8, .8); tri(t, [l0, r1, l1], light * .86, .8); tri(t, [l1, r1, tip], light * 1.06, .8);
    }
  } else if (piece === 'leaves') {
    for (let i = 0; i < (lite ? 2 : 3); i++) {
      // A dry leaf: two halves folded along the rib, one edge off the ground.
      const x = (rng() - .5) * 1.5, z = (rng() - .5) * 1.5, a = rng() * Math.PI * 2, l = .16 + rng() * .1, w = l * (.5 + rng() * .25), lift = .25 + rng() * .6;
      const at = (u: number, v: number, y: number) => v3(x + Math.cos(a) * u - Math.sin(a) * v, y, z + Math.sin(a) * u + Math.cos(a) * v);
      const stem = at(-l, 0, .12), tip = at(l, 0, .2), shade = .78 + rng() * .4;
      tri(t, [stem, tip, at(-l * .1, w, lift)], shade, .35); tri(t, [stem, at(-l * .1, -w, .3 + rng() * .4), tip], shade * .86, .35);
    }
  } else if (piece === 'straw') {
    for (let i = 0; i < (lite ? 3 : 7); i++) {
      const x = (rng() - .5) * 1.3, z = (rng() - .5) * 1.1, a = rng() * Math.PI, l = .24 + rng() * .4, w = .009 + rng() * .007, y0 = .2 + rng() * .3, y1 = .2 + rng() * .8;
      const c = Math.cos(a), s = Math.sin(a), shade = .8 + rng() * .35;
      const p = [v3(x - c * l - s * w, y0, z - s * l + c * w), v3(x - c * l + s * w, y0, z - s * l - c * w), v3(x + c * l + s * w, y1, z + s * l - c * w), v3(x + c * l - s * w, y1, z + s * l + c * w)];
      tri(t, [p[0], p[1], p[2]], shade, .6); tri(t, [p[0], p[2], p[3]], shade, .6);
    }
  } else {
    // A half-sunk stone: an uneven ring and an off-centre top facet.
    const sides = lite ? 4 : 5, low: THREE.Vector3[] = [], high: THREE.Vector3[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i + (rng() - .5) * .5) / sides * Math.PI * 2, r = .8 + rng() * .3, r1 = .42 + rng() * .24;
      low.push(v3(Math.cos(a) * r, -.25, Math.sin(a) * r)); high.push(v3(Math.cos(a) * r1 + .08, .75 + rng() * .25, Math.sin(a) * r1));
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides, shade = .82 + rng() * .22;
      tri(t, [low[i], high[j], low[j]], shade, .5); tri(t, [low[i], high[i], high[j]], shade, .5);
      if (i > 1) tri(t, [high[0], high[i], high[i - 1]], 1.08, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, data] of Object.entries(t)) geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, 3));
  return geometry;
}

export interface FloorSite { piece: FloorPiece; variant: number; x: number; y: number; radius: number; height: number; yaw: number; tone: number; pick: number }
export const FLOOR_VARIANTS = 3;

/** What lies at one lattice cell, or nothing. Property yards in, metres out. */
export function floorSite(style: NearFloorStyle, ix: number, iy: number, step: number): FloorSite | null {
  const x = (ix + .05 + coverHash(ix, iy, 511) * .9) * step, y = (iy + .05 + coverHash(ix, iy, 512) * .9) * step;
  // Litter gathers in drifts, with barer earth between.
  const drift = coverNoise(x / 2.6 + 3.1, y / 2.6 + 8.7, 513) * .65 + coverNoise(x / .9, y / .9, 514) * .35;
  if (coverHash(ix, iy, 515) > style.keep * Math.min(1, .35 + drift * 1.3)) return null;
  let roll = coverHash(ix, iy, 516), piece: FloorPiece = 'wisp';
  for (const name of Object.keys(style.mix) as FloorPiece[]) { piece = name; roll -= style.mix[name]; if (roll <= 0) break; }
  const size = SIZE[piece], big = coverHash(ix, iy, 517) ** (piece === 'stone' ? 2.4 : 1.2);
  return { piece, variant: Math.floor(coverHash(ix, iy, 518) * FLOOR_VARIANTS), x, y,
    radius: size.radius[0] + big * (size.radius[1] - size.radius[0]), height: size.height[0] + big * (size.height[1] - size.height[0]),
    yaw: coverHash(ix, iy, 519) * Math.PI * 2, tone: .84 + coverHash(ix, iy, 520) * .3, pick: coverHash(ix, iy, 521) };
}

/** Whether plants and litter may lie here: off the wheel tracks and yards.
 * Stones lie anywhere on dry ground. */
export function floorClear(area: AreaConfig, x: number, y: number): boolean {
  if (area.id === 'quail-fields') return quailTrackDistanceAt(area, x, y, 6) * PROPERTY_PX_TO_M > 1.7;
  if (area.id === 'pheasant-coverts') {
    const yard = pheasantHomesteadYard(area.landmarks);
    return pheasantTrackDistance(area, x, y, 1.8) >= 1.8 && !(yard && x >= yard.x && x <= yard.x + yard.w && y >= yard.y && y <= yard.y + yard.h);
  }
  for (const trail of area.trails) for (let i = 1; i < trail.points.length; i++) {
    const a = trail.points[i - 1], b = trail.points[i], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) * PROPERTY_PX_TO_M < 1.7) return false;
  }
  return true;
}
