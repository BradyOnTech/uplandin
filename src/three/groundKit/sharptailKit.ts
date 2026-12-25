import * as THREE from 'three';
import { mulberry32 } from '../../game/math';

/**
 * Sharptail Prairie's own kit geometry and grass style. Kept outside the
 * shared kitGeometry.ts so the other grounds' silhouettes and palettes are
 * untouched: warm bleached tips, a broader wind-laid mass profile and, on
 * Lightweight, a two-root tussock clump that reads as connected grass rather
 * than a field of repeated single tufts. Triangle counts stay at the
 * existing shared-geometry budgets (same ratios per part).
 */

export const SHARPTAIL_GRASS_STYLE = {
  // Lite spreads its tufts more evenly over the sward instead of leaving
  // isolated single clumps; the slightly larger lattice step offsets the
  // extra kept sites so the instance count stays close.
  garnishBunching: { high: .15, lite: .42 },
  mat: { high: 1, lite: 1 },
  culms: true,
  tune: { garnish: { lite: { step: .76 } } },
};

type Point = [number, number, number];
type Tone = [number, number, number];

const rootTone = (s: number): Tone => [s * .96, s * .95, s * .88];
const midTone = (s: number): Tone => [s * 1.01, s, s * .95];
const tipTone = (s: number): Tone => [s * 1.12, s * 1.08, s * .98];

function pushTri(positions: number[], normals: number[], colors: number[],
  a: Point, ca: Tone, b: Point, cb: Tone, c: Point, cc: Tone): void {
  positions.push(...a, ...b, ...c);
  normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  colors.push(...ca, ...cb, ...cc);
}

function pushQuad(positions: number[], normals: number[], colors: number[],
  a: Point, ca: Tone, b: Point, cb: Tone, c: Point, cc: Tone, d: Point, cd: Tone): void {
  pushTri(positions, normals, colors, a, ca, b, cb, c, cc);
  pushTri(positions, normals, colors, a, ca, c, cc, d, cd);
}

/** One curved tapered blade (3 tris): root quad + point. `droop` lowers the
 * outer tip below its shoulder so broad blades lie over rather than spear
 * up around the crown. */
function pushBlade(positions: number[], normals: number[], colors: number[],
  x: number, z: number, ox: number, oz: number, sideLean: number, arch: number,
  height: number, width: number, shade: number, droop = 0): void {
  const sx = -oz, sz = ox;
  const midX = x + ox * arch * .42 + sx * sideLean * .45;
  const midY = height * (.55 - droop * .16);
  const midZ = z + oz * arch * .42 + sz * sideLean * .45;
  const tipX = x + ox * arch + sx * sideLean;
  const tipZ = z + oz * arch + sz * sideLean;
  const tipY = height * (1 - droop);
  const baseL: Point = [x - sx * width, 0, z - sz * width];
  const baseR: Point = [x + sx * width, 0, z + sz * width];
  const mw = width * .68;
  const midL: Point = [midX - sx * mw, midY, midZ - sz * mw];
  const midR: Point = [midX + sx * mw, midY, midZ + sz * mw];
  const tip: Point = [tipX, tipY, tipZ];
  pushQuad(positions, normals, colors, baseL, rootTone(shade), baseR, rootTone(shade), midR, midTone(shade), midL, midTone(shade));
  pushTri(positions, normals, colors, midL, midTone(shade), midR, midTone(shade), tip, tipTone(shade * 1.02));
}

/** One narrow filler leaf (1 tri), rooted low in the tussock. */
function pushSpear(positions: number[], normals: number[], colors: number[],
  x: number, z: number, ox: number, oz: number, sideLean: number, arch: number,
  height: number, width: number, shade: number): void {
  const sx = -oz, sz = ox;
  positions.push(
    x - sx * width, 0, z - sz * width,
    x + sx * width, 0, z + sz * width,
    x + ox * arch + sx * sideLean, height, z + oz * arch + sz * sideLean,
  );
  normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  colors.push(...rootTone(shade), ...rootTone(shade), ...tipTone(shade));
}

function finish(positions: number[], normals: number[], colors: number[], kind: string): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  geometry.userData = { kind, triangles: positions.length / 9 };
  return geometry;
}

/** Small rooted sub-clumps inside one tussock. High keeps three tighter
 * hubs; Lite spreads two hubs wider so its outline is a connected clump,
 * never one radial star. */
function hubs(rng: () => number, detail: 'high' | 'lite'): [number, number][] {
  const count = detail === 'high' ? 3 : 2, spread = detail === 'high' ? .085 : .235;
  return Array.from({ length: count }, (_, i) => {
    const a = i * 2.39996 + rng() * .8, r = spread * (i === 0 ? .55 : .82 + rng() * .3);
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** Near bunchgrass: warm bleached tips over a shaded root. High keeps the
 * shared 33-triangle budget as eleven curved blades over three tight root
 * sub-clumps; Lite builds a connected two-root tussock clump of eight
 * curved blades (24 tris) spanning a wider footprint. */
export function sharptailTuftGeometry(detail: 'high' | 'lite'): THREE.BufferGeometry {
  const high = detail === 'high';
  const rng = mulberry32(high ? 0x5a7a71 : 0x5a7a72);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const roots = hubs(rng, detail), blades = high ? 11 : 8;
  for (let i = 0; i < blades; i++) {
    const hub = roots[i % roots.length], rank = i / Math.max(1, blades - 1);
    const outer = i % 3 === 0 ? 1 : .35 + rank * .4;
    const yaw = Math.atan2(hub[1], hub[0]) + (i % 2 ? 1 : -1) * (.35 + rng() * .95) + (rng() - .5) * .35;
    const ox = Math.cos(yaw), oz = Math.sin(yaw), rootR = .025 + rng() * (high ? .065 : .095);
    const height = (outer > .6 ? .68 : .82) + rng() * .22;
    const arch = .11 + outer * (.26 + rng() * .13) + rng() * .06;
    const width = (high ? .040 : .047) + rng() * .026;
    const sideLean = (rng() - .5) * .24, shade = .90 + rng() * .12;
    pushBlade(positions, normals, colors, hub[0] + ox * rootR, hub[1] + oz * rootR, ox, oz, sideLean, arch, height, width,
      shade, outer > .75 ? .12 + rng() * .12 : .02 + rng() * .05);
  }
  return finish(positions, normals, colors, `sharptail-kit-tuft-${detail}`);
}

/** Middle/far sward mass: a low shaded thatch skirt under three uneven
 * sub-clumps of arching main blades and finer one-triangle filler leaves.
 * Same exact 7*sides+4 triangle budget as before and a wider crown than the
 * shared kit mass; the serrated rim comes from separate leaning blades, not
 * a radial star. */
export function sharptailMassGeometry(sides = 6, seed = 0x5a55): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  // Low closed thatch disk (one triangle per side): hides any see-through
  // gap from a crest without a faceted tray showing above the blades.
  const ring: Point[] = [], heart: Point = [0, .035, 0];
  for (let i = 0; i < sides; i++) {
    const a = i / sides * Math.PI * 2 + rng() * .25, r = .62 + rng() * .12;
    ring.push([Math.cos(a) * r, -.015, Math.sin(a) * r]);
  }
  for (let i = 0; i < sides; i++) pushTri(positions, normals, colors, ring[i], rootTone(.66), ring[(i + 1) % sides], rootTone(.66), heart, rootTone(.82));
  // Root sub-clumps at three unequal points round the crown.
  const centres: [number, number][] = Array.from({ length: 3 }, (_, i) => {
    const a = i * 2.39996 + rng() * .7, r = .24 + rng() * .13;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const main = sides + 3, fine = 3 * sides - 5;
  for (let i = 0; i < main; i++) {
    const hub = centres[i % centres.length], tier = i % 3;
    const outward = Math.atan2(hub[1], hub[0]), yaw = outward + (tier === 2 ? (rng() - .5) * 1.3 : (i % 2 ? 1 : -1) * (.22 + rng() * .58));
    const ox = Math.cos(yaw), oz = Math.sin(yaw), sx = -oz, sz = ox;
    const rootR = .02 + rng() * .1, rx = hub[0] + ox * rootR + sx * (rng() - .5) * .07, rz = hub[1] + oz * rootR + sz * (rng() - .5) * .07;
    // Outer tier lies over a broad crown (keeps the wider-than-shared
    // footprint); inner blades stand knee-high to give the mass height.
    const outer = tier === 0;
    const height = (outer ? .5 : tier === 1 ? .68 : .86) + rng() * .18;
    const arch = (outer ? 1.02 + rng() * .24 : tier === 1 ? .48 + rng() * .22 : .13 + rng() * .15);
    const width = (outer ? .035 : .032) + rng() * .018;
    const sideLean = (outer ? (rng() - .5) * .32 : (rng() - .5) * .22);
    const droop = outer ? .28 + rng() * .16 : .05 + rng() * .08;
    const shade = .90 + rng() * .11;
    pushBlade(positions, normals, colors, rx, rz, ox, oz, sideLean, arch, height, width, shade, droop);
  }
  for (let j = 0; j < fine; j++) {
    const hub = centres[(j + 1) % centres.length], yaw = rng() * Math.PI * 2 + j * 1.7;
    const ox = Math.cos(yaw), oz = Math.sin(yaw), rootR = .02 + rng() * .13;
    const height = .34 + rng() * .34, arch = .16 + rng() * .5, width = .020 + rng() * .014;
    pushSpear(positions, normals, colors, hub[0] + ox * rootR, hub[1] + oz * rootR, ox, oz, (rng() - .5) * .24,
      arch, height, width, .88 + rng() * .12);
  }
  return finish(positions, normals, colors, `sharptail-kit-mass-${sides}`);
}
