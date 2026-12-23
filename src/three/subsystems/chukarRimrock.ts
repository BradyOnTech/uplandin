import * as THREE from 'three';
import { CHUKAR_RIM_STEP, chukarRimModules, type ChukarRimModule } from '../../game/chukarCanyon';
import { CHUKAR_PLACES } from '../../game/chukarRidge';
import { PROPERTY_PX_TO_M, type LandscapeModel } from '../../game/landscape';
import { mulberry32 } from '../../game/math';
import { valueNoise } from '../../game/featureLandform';
import type { Quality } from '../engine';

const rimSwell = valueNoise(9133);
const rimGroup = valueNoise(9137);

/**
 * Chukar Ridge's rimrock: weathered clusters of columnar basalt following the
 * canyon's rim contours (game/chukarCanyon.ts). Placement, collision and the
 * survey map all read the same rim modules; the geometry here is visual only.
 *
 * Each module is a small, irregular outcrop of thick broken columns and low
 * stumps rather than a continuous palisade of capped shafts. The three
 * variants have different tall/low arrangements; smooth grouping noise along
 * the rim lets some stretches stand proud and others break down to short
 * stubs, so the skyline reads as eroded basalt flows and the warm terrain
 * cliff face shows through the gaps where the rock has weathered out.
 *
 * Draw cost stays fixed: one instanced far ridge for every module, three
 * instanced column variants refilled around the hunter, and one merged mesh
 * of small terrain-following rubble fans at the cliff foot.
 */
export const CHUKAR_RIM_DETAIL = {
  high: { range: 260, columns: 3, backRow: true, apronColumns: 3, apronRows: 2, apronReach: 2.8 },
  lite: { range: 150, columns: 2, backRow: false, apronColumns: 2, apronRows: 1, apronReach: 2.1 },
} as const;

const FRONT_ROW = 1.05; // metres out from the cliff mid-line, toward the talus
const BACK_ROW = -.7;
const BURY = .9; // clusters start this far below the talus foot
const LIP = .3; // and can finish this far above the bench edge
const MODULE_LENGTH = CHUKAR_RIM_STEP * PROPERTY_PX_TO_M;
const APRON_START = 1.46; // metres out from the rim mid-line, at the column feet

/** Weathered basalt: warm grey-browns keyed to the dry hillside and talus.
 * Crowns are only a shade lighter than the shafts so no pale clipped caps
 * read as separate teeth against the sky. */
const BASALT = [0x7a6f60, 0x716659, 0x807464, 0x6b6155, 0x776c5e, 0x6d6356];
const CROWN = [0x807464, 0x786d5d, 0x857867, 0x746a5a];
const RUBBLE = [0x72685b, 0x695f53, 0x796e5e, 0x61584e];
const LICHEN = 0x8a754d;

type Point = [number, number, number];

class FacetSurface {
  positions: number[] = [];
  colors: number[] = [];
  private c = new THREE.Color();
  tri(a: Point, b: Point, c: Point, color: number, value = 1): void {
    this.c.setHex(color).multiplyScalar(value);
    for (const p of [a, b, c]) { this.positions.push(...p); this.colors.push(this.c.r, this.c.g, this.c.b); }
  }
  quad(a: Point, b: Point, c: Point, d: Point, color: number, value = 1): void { this.tri(a, b, c, color, value); this.tri(a, c, d, color, value); }
  geometry(kind: string): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere();
    g.userData = { kind, triangles: this.positions.length / 9 };
    return g;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface PrismPlan {
  x: number; z: number; rx: number; rz: number; top: number; sides: number;
  colour: number; topColour?: number; shade?: number;
  leanX?: number; leanZ?: number; tiltX?: number; tiltZ?: number;
  topBreak?: number; base?: number; widen?: number; taper?: number;
  accent?: { face: number; colour: number };
}

/** One faceted, outward-oriented rock prism: a slightly canted polygonal
 * shaft with a broken, off-centre top plane. All side faces wind outward so
 * the shared Lambert light shades the rock like the terrain it stands on. */
function prism(surface: FacetSurface, rng: () => number, plan: PrismPlan): void {
  const sides = plan.sides, base = plan.base ?? -.14;
  const rotation = rng() * Math.PI * 2;
  // Angular jitter stays well inside one sector, so the ring never folds.
  const angles = Array.from({ length: sides }, (_, i) => rotation + i * Math.PI * 2 / sides + (rng() - .5) * .2);
  const radX = Array.from({ length: sides }, () => plan.rx * (.88 + rng() * .22));
  const radZ = Array.from({ length: sides }, () => plan.rz * (.88 + rng() * .22));
  const tiltX = plan.tiltX ?? 0, tiltZ = plan.tiltZ ?? 0, topBreak = plan.topBreak ?? .035;
  const tops = angles.map(a => clamp(plan.top + tiltX * Math.cos(a) + tiltZ * Math.sin(a) + (rng() - .5) * topBreak, .12, .992));
  const widen = plan.widen ?? 1.06, taper = plan.taper ?? .94;
  const leanX = plan.leanX ?? 0, leanZ = plan.leanZ ?? 0;
  const lo: Point[] = angles.map((a, i) => [plan.x + Math.cos(a) * radX[i] * widen, base, plan.z + Math.sin(a) * radZ[i] * widen]);
  const hi: Point[] = angles.map((a, i) => [
    plan.x + leanX * tops[i] + Math.cos(a) * radX[i] * taper,
    tops[i],
    plan.z + leanZ * tops[i] + Math.sin(a) * radZ[i] * taper,
  ]);
  const shade = plan.shade ?? 1;
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const mid = angles[i] + (angles[j] - angles[i]) * .5;
    const faceShade = .87 + .13 * Math.cos(mid + .45) + (rng() - .5) * .06;
    const stained = plan.accent && i === plan.accent.face;
    // Outward winding: up, around, down, back.
    surface.quad(lo[i], hi[i], hi[j], lo[j], stained ? plan.accent!.colour : plan.colour, shade * faceShade * (stained ? .88 : 1));
  }
  const cx = hi.reduce((s, p) => s + p[0], 0) / sides + (rng() - .5) * .05;
  const cz = hi.reduce((s, p) => s + p[2], 0) / sides + (rng() - .5) * .05;
  const cy = tops.reduce((a, b) => a + b, 0) / sides - .012 + (rng() - .5) * .012;
  const centre: Point = [cx, cy, cz];
  const topColour = plan.topColour ?? plan.colour;
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    // The slight off-centre low gives a canted fracture plane, not a bright
    // pyramid cap; the broken top stays within a few shades of the shaft.
    surface.tri(hi[i], centre, hi[j], topColour, shade * (.86 + (tops[i] - cy) * .8 + (rng() - .5) * .05));
  }
}

interface ColumnPlan {
  x: number; z: number; top: number; radius: number; sides: number; colour: number;
  leanX?: number; leanZ?: number; tiltX?: number; tiltZ?: number; topBreak?: number;
}

/** Per-variant outcrop plans: a few thick, canted columns with a low broken
 * stump or two; the lite tier keeps the three leading columns. */
const OUTCROPS: readonly {
  columns: readonly (ColumnPlan & { lite: boolean })[];
}[] = [
  {
    // West buttress falling away east through a broken low stump.
    columns: [
      { x: -.55, z: -.62, top: .96, radius: .86, sides: 6, colour: BASALT[0], tiltX: -.075, tiltZ: .055, leanX: -.12, leanZ: -.05, topBreak: .065, lite: true },
      { x: -.82, z: .62, top: .62, radius: .74, sides: 5, colour: BASALT[2], tiltX: .080, tiltZ: -.050, leanX: -.08, topBreak: .075, lite: true },
      { x: .35, z: .18, top: .84, radius: .80, sides: 6, colour: BASALT[1], tiltX: .060, tiltZ: .065, leanX: .05, topBreak: .060, lite: true },
      { x: .72, z: .86, top: .36, radius: .70, sides: 5, colour: BASALT[3], tiltX: .040, tiltZ: -.070, topBreak: .075, lite: false },
      { x: -1.26, z: -.05, top: .20, radius: .55, sides: 5, colour: BASALT[4], tiltX: -.050, tiltZ: .060, topBreak: .060, lite: false },
    ],
  },
  {
    // Two weathered clusters split by a low notch in the middle.
    columns: [
      { x: .55, z: -.55, top: .95, radius: .85, sides: 6, colour: BASALT[2], tiltX: .065, tiltZ: -.070, leanX: .12, leanZ: -.03, topBreak: .065, lite: true },
      { x: .95, z: .58, top: .66, radius: .72, sides: 5, colour: BASALT[0], tiltX: -.075, tiltZ: .050, topBreak: .075, lite: true },
      { x: -.85, z: .50, top: .72, radius: .75, sides: 5, colour: BASALT[1], tiltX: .070, tiltZ: -.050, leanX: -.06, topBreak: .070, lite: true },
      { x: -.45, z: -.12, top: .34, radius: .62, sides: 5, colour: BASALT[4], tiltX: .040, tiltZ: .060, topBreak: .080, lite: false },
      { x: .15, z: .68, top: .20, radius: .54, sides: 5, colour: BASALT[5], tiltX: .050, tiltZ: .040, topBreak: .060, lite: false },
    ],
  },
  {
    // A broad canted core pillar with lower shoulders shouldering into talus.
    columns: [
      { x: -.10, z: .10, top: .92, radius: .92, sides: 6, colour: BASALT[0], tiltX: -.085, tiltZ: .070, leanX: .05, leanZ: .02, topBreak: .055, lite: true },
      { x: -.62, z: -.55, top: .85, radius: .78, sides: 6, colour: BASALT[4], tiltX: .055, tiltZ: -.045, topBreak: .060, lite: true },
      { x: -1.05, z: .60, top: .62, radius: .74, sides: 5, colour: BASALT[2], tiltX: .075, tiltZ: .030, topBreak: .070, lite: true },
      { x: .72, z: .68, top: .45, radius: .72, sides: 5, colour: BASALT[3], tiltX: .040, tiltZ: -.075, topBreak: .080, lite: false },
      { x: .42, z: -.42, top: .21, radius: .55, sides: 5, colour: BASALT[5], tiltX: .060, tiltZ: -.040, topBreak: .060, lite: false },
    ],
  },
];

/**
 * One module in unit height: x along the rim (metres, centred), z out of the
 * cliff (metres), y from 0 (buried foot) to 1 (lip). High builds the full
 * cluster of broken columns and low stumps; lite keeps the three leading
 * columns, staying inside the old near-module triangle budget.
 */
export function chukarRimModuleGeometry(variant: number, quality: Quality): THREE.BufferGeometry {
  const rng = mulberry32(9100 + variant * 31), surface = new FacetSurface();
  const plan = OUTCROPS[((variant % OUTCROPS.length) + OUTCROPS.length) % OUTCROPS.length];
  const high = quality === 'high';
  for (const c of plan.columns) {
    if (!high && !c.lite) continue;
    prism(surface, rng, {
      x: c.x, z: c.z, rx: c.radius, rz: c.radius, top: c.top,
      sides: high ? c.sides : 5, colour: c.colour,
      topColour: CROWN[Math.abs(Math.round(c.x * 7 + c.z * 3 + variant)) % CROWN.length],
      leanX: c.leanX, leanZ: c.leanZ, tiltX: c.tiltX, tiltZ: c.tiltZ,
      topBreak: c.topBreak, shade: .95 + rng() * .08,
      accent: rng() < .16 ? { face: Math.floor(rng() * (high ? c.sides : 5)), colour: LICHEN } : undefined,
    });
  }
  return surface.geometry('chukar-rim-columns');
}

/**
 * The far ridge: an always-drawn broken rock shoulder just inside the
 * columns' envelope. Two unequal spans with different front and back heights
 * give a closed 16-triangle body (front, sloping top, back and two end
 * quads) whose crown sits lower than the near clusters, so distance reads as
 * weathered basalt rather than a repeating palisade.
 */
export function chukarRimSlabGeometry(): THREE.BufferGeometry {
  const surface = new FacetSurface(), hx = MODULE_LENGTH * .46, front = FRONT_ROW + .12, back = BACK_ROW * .82;
  const xs = [-hx, hx * .16, hx];
  const frontH = [.64, .81, .69], backH = [.57, .73, .64];
  for (let i = 0; i < 2; i++) {
    const xa = xs[i], xb = xs[i + 1], fa = frontH[i], fb = frontH[i + 1], ba = backH[i], bb = backH[i + 1];
    const base = BASALT[(i + 1) % BASALT.length], topTone = CROWN[(i + 2) % CROWN.length];
    surface.quad([xa, 0, front], [xb, 0, front], [xb, fb, front], [xa, fa, front], base, .92);
    surface.quad([xa, fa, front], [xb, fb, front], [xb, bb, back], [xa, ba, back], topTone, .98 + i * .03);
    surface.quad([xb, 0, back], [xa, 0, back], [xa, ba, back], [xb, bb, back], BASALT[(i + 3) % BASALT.length], .82);
  }
  // Closed ends keep shot blocking parity from every side.
  surface.quad([xs[0], 0, back], [xs[0], 0, front], [xs[0], frontH[0], front], [xs[0], backH[0], back], BASALT[3], .80);
  surface.quad([xs[2], 0, front], [xs[2], 0, back], [xs[2], backH[2], back], [xs[2], frontH[2], front], BASALT[2], .82);
  return surface.geometry('chukar-rim-slab');
}

/** Distance in property yards from a property point to the nearest trail. */
function trailDistanceYd(area: LandscapeModel['area'], x: number, y: number): number {
  let distance = Infinity;
  for (const trail of area.trails) for (let i = 1; i < trail.points.length; i++) {
    const a = trail.points[i - 1], b = trail.points[i], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    distance = Math.min(distance, Math.hypot(x - a.x - dx * t, y - a.y - dy * t));
  }
  return distance;
}

/**
 * Low faceted talus cones at the cliff foot: one small, ragged rubble mound
 * per qualifying rim module, sampled on the authoritative ground. A cone
 * hugs the slope and merges into the hillside instead of laying a pale,
 * continuous shingle staircase down the face.
 */
export function chukarRimApronGeometry(landscape: LandscapeModel, quality: Quality): THREE.BufferGeometry {
  const detail = CHUKAR_RIM_DETAIL[quality], segments = 5, rings = quality === 'high' ? 2 : 1;
  const positions: number[] = [], colors: number[] = [];
  const c = new THREE.Color(), world = { x: 0, z: 0 }, property = { x: 0, y: 0 };
  const tri = (a: Point, b: Point, d: Point, hex: number, shade: number) => {
    c.setHex(hex).multiplyScalar(shade);
    for (const p of [a, b, d]) { positions.push(...p); colors.push(c.r, c.g, c.b); }
  };
  for (const m of chukarRimModules()) {
    landscape.propertyToWorld(m.x, m.y, world);
    const jut = m.jut * PROPERTY_PX_TO_M;
    const rng = mulberry32((Math.imul(Math.round(m.x * 11), 73856093) ^ Math.imul(Math.round(m.y * 13), 19349663) ^ 9177) >>> 0);
    // Reach varies per module, so neighbouring cones stay distinct rather
    // than lining up into a continuous apron; decayed stretches spill farther.
    const reach = detail.apronReach * (.66 + rng() * .46) * (1 + m.decay * .16);
    const startX = world.x + m.nx * (jut + APRON_START), startZ = world.z + m.ny * (jut + APRON_START);
    let overTrack = false;
    for (const t of [0, .55, 1]) {
      const wx = startX + m.nx * reach * t, wz = startZ + m.ny * reach * t;
      landscape.worldToProperty(wx, wz, property);
      if (trailDistanceYd(landscape.area, property.x, property.y) * PROPERTY_PX_TO_M < 2.15) { overTrack = true; break; }
    }
    const toeX = startX + m.nx * reach, toeZ = startZ + m.ny * reach;
    const drop = landscape.heightAtWorld(startX, startZ) - landscape.heightAtWorld(toeX, toeZ);
    if (drop > reach * .72 || drop < .02 || overTrack || m.decay > .65) continue;
    const tx = -m.ny, tz = m.nx;
    const centreLift = .16 + m.decay * .03;
    const centre: Point = [startX, landscape.heightAtWorld(startX, startZ) + centreLift, startZ];
    const ringsPoints: Point[][] = [];
    for (let r = 0; r < rings; r++) {
      const f = rings === 1 ? 1 : (r + 1) / rings;
      const ring: Point[] = [];
      for (let k = 0; k < segments; k++) {
        const a = (k + (rng() - .5) * .34) / segments * Math.PI * 2;
        const radial = reach * f * (.72 + rng() * .50) * (r === rings - 1 ? .92 + rng() * .22 : 1);
        const wx = startX + m.nx * Math.cos(a) * radial + tx * Math.sin(a) * radial * .82;
        const wz = startZ + m.ny * Math.cos(a) * radial + tz * Math.sin(a) * radial * .82;
        const lift = rings === 1 ? .045 : r === 0 ? .105 : .045;
        ring.push([wx, landscape.heightAtWorld(wx, wz) + lift, wz]);
      }
      ringsPoints.push(ring);
    }
    const outer = ringsPoints[ringsPoints.length - 1];
    for (let k = 0; k < segments; k++) {
      const j = (k + 1) % segments;
      const tone = RUBBLE[(k + Math.round(m.variant * 5)) % RUBBLE.length];
      const shade = .92 + rng() * .10;
      if (rings === 1) tri(centre, outer[k], outer[j], tone, shade);
      else {
        const inner = ringsPoints[0];
        tri(centre, inner[k], inner[j], RUBBLE[(k + 1) % RUBBLE.length], shade * .96);
        tri(inner[k], outer[k], outer[j], tone, shade);
        tri(inner[k], outer[j], inner[j], RUBBLE[(k + 2) % RUBBLE.length], shade * .94);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  geometry.userData = { kind: 'chukar-talus-apron', triangles: positions.length / 9 };
  return geometry;
}

interface Placed { module: ChukarRimModule; matrix: THREE.Matrix4; farMatrix: THREE.Matrix4; x: number; z: number; variant: number }

/** Column height boost at Castle Rock: the middle rim's tower stands proud. */
function towerLift(m: ChukarRimModule): number {
  const d = Math.hypot(m.x - CHUKAR_PLACES.castleRock.x, m.y - CHUKAR_PLACES.castleRock.y);
  return m.rim === 'middle-rim' ? 1 + .18 * Math.max(0, 1 - d / 40) : 1;
}
const smooth01 = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

export class ChukarRimrock {
  readonly root = new THREE.Group();
  readonly far: THREE.InstancedMesh;
  readonly near: THREE.InstancedMesh[];
  readonly aprons: THREE.Mesh;
  private readonly placed: Placed[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private lastRefill = new THREE.Vector2(Infinity, Infinity);
  private readonly range: number;

  constructor(private readonly landscape: LandscapeModel, quality: Quality, material: THREE.Material) {
    this.root.name = 'Chukar columnar basalt rims';
    this.range = CHUKAR_RIM_DETAIL[quality].range;
    const modules = chukarRimModules();
    const slab = chukarRimSlabGeometry(), variants = [0, 1, 2].map(v => chukarRimModuleGeometry(v, quality));
    const apronGeometry = chukarRimApronGeometry(landscape, quality);
    this.geometries.push(slab, ...variants, apronGeometry);
    const world = { x: 0, z: 0 }, q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tilt = new THREE.Quaternion(), euler = new THREE.Euler();
    // A lone tall module reads as a post on the skyline. Group high modules
    // into contiguous outcrop runs of at least three neighbouring modules
    // along the same rim; isolated peaks weather down to low stubs.
    const rawGroup = modules.map(m => rimGroup(m.x * .038 + 2.7, m.y * .038 + 8.9));
    const clustered = modules.map((m, i) => {
      if (rawGroup[i] < .50) return false;
      let neighbours = 0;
      for (let j = 0; j < modules.length; j++) {
        if (j === i || rawGroup[j] < .50) continue;
        const n = modules[j];
        if (n.rim !== m.rim || Math.hypot(n.x - m.x, n.y - m.y) > 6.4) continue;
        if (++neighbours >= 2) return true;
      }
      return false;
    });
    for (let idx = 0; idx < modules.length; idx++) {
      const m = modules[idx];
      landscape.propertyToWorld(m.x, m.y, world);
      // Measure the real ground just below and above the face.
      const fx = m.x + m.nx * 2.2, fy = m.y + m.ny * 2.2, bx = m.x - m.nx * 2.2, by = m.y - m.ny * 2.2;
      const foot = Math.min(landscape.heightAtProperty(fx, fy), landscape.heightAtProperty(m.x, m.y));
      const lip = Math.max(landscape.heightAtProperty(bx, by), landscape.heightAtProperty(m.x, m.y));
      // Low-frequency grouping lets stretches of rim stand as a broken
      // buttress and others weather down to short stubs; solitary peaks not
      // part of an outcrop run stay low instead of forming isolated posts.
      const raw = rawGroup[idx];
      const group = clustered[idx] ? raw : Math.min(raw, .30);
      const crown = .19 + .81 * smooth01((group - .44) / .33);
      const rollA = rimSwell(m.x * .41 + 17.3, m.y * .41 + 3.1);
      const rollB = rimSwell(m.x * .67 + 5.9, m.y * .67 + 21.7);
      const rollC = rimSwell(m.x * .23 + 31.1, m.y * .23 + 7.3);
      // Upper-rim columns weather lower toward the rim flat so they read as
      // broken ledges on the wall rather than posts standing above the bench.
      const rimHeight = m.rim === 'upper-rim' ? .72 : 1;
      const height = Math.max(1.2, (lip - foot) * crown * rimHeight * (1 - m.decay * .38) * towerLift(m) * (.95 + rollC * .08));
      const yaw = Math.atan2(m.nx, m.ny) + (m.variant - .5) * .34 + (rollA - .5) * .24; // local +z points downhill
      q.setFromAxisAngle(up, yaw);
      // Rock settles and leans unevenly along and across the face.
      tilt.setFromEuler(euler.set((rollB - .5) * .10, 0, (m.variant - .5) * .10));
      q.multiply(tilt);
      const jut = m.jut * PROPERTY_PX_TO_M + (rollB - .5) * .20;
      const shift = (rollC - .5) * .38;
      const ox = world.x + m.nx * jut - m.ny * shift, oz = world.z + m.ny * jut + m.nx * shift;
      const scaleX = .82 + rollA * .30, scaleZ = .86 + rollB * .26, scaleY = height + BURY + LIP;
      const matrix = new THREE.Matrix4().compose(new THREE.Vector3(ox, foot - BURY, oz), q, new THREE.Vector3(scaleX, scaleY, scaleZ));
      // The always-drawn slab is a narrower buried shoulder inside the
      // clusters: gaps between its spans let the warm cliff face read through
      // instead of joining every module into one continuous horizontal wall.
      const farMatrix = new THREE.Matrix4().compose(new THREE.Vector3(ox, foot - BURY, oz), q, new THREE.Vector3(scaleX * .66, scaleY, scaleZ * .88));
      this.placed.push({ module: m, matrix, farMatrix, x: world.x, z: world.z, variant: ((Math.floor(m.variant * 3) % 3) + 3) % 3 });
    }
    this.far = new THREE.InstancedMesh(slab, material, this.placed.length);
    this.placed.forEach((p, i) => this.far.setMatrixAt(i, p.farMatrix));
    this.far.name = 'Chukar rim slabs (far)'; this.far.castShadow = true; this.far.receiveShadow = true;
    this.far.computeBoundingSphere();
    this.near = variants.map((geometry, v) => {
      const capacity = this.placed.filter(p => p.variant === v).length;
      const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, capacity));
      mesh.count = 0; mesh.name = `Chukar rim columns ${v}`; mesh.castShadow = true; mesh.receiveShadow = true;
      // Instances move with the hunter; bounds are refreshed on refill.
      mesh.frustumCulled = false;
      return mesh;
    });
    this.aprons = new THREE.Mesh(apronGeometry, material);
    this.aprons.name = 'Chukar talus aprons'; this.aprons.receiveShadow = true; this.aprons.castShadow = false;
    this.root.add(this.far, ...this.near, this.aprons);
  }

  /** Refill the column variants around the camera when it has moved. */
  update(camera: THREE.Vector3Like): void {
    if (Math.hypot(camera.x - this.lastRefill.x, camera.z - this.lastRefill.y) < 12) return;
    this.lastRefill.set(camera.x, camera.z);
    const counts = [0, 0, 0];
    for (const p of this.placed) {
      if (Math.hypot(p.x - camera.x, p.z - camera.z) > this.range) continue;
      this.near[p.variant].setMatrixAt(counts[p.variant]++, p.matrix);
    }
    this.near.forEach((mesh, v) => {
      mesh.count = counts[v];
      mesh.instanceMatrix.needsUpdate = true;
      // Shot rays read this mesh directly; keep its bounds current with the
      // refilled instance set (render culling remains off for moving lenses).
      if (mesh.count > 0) mesh.computeBoundingSphere();
      else mesh.boundingSphere = null;
    });
  }

  /** Triangles the rim would submit: every far ridge plus the nearby clusters and aprons. */
  stats(): { modules: number; farTriangles: number; nearTriangles: number[]; apronTriangles: number } {
    return { modules: this.placed.length, farTriangles: (this.far.geometry.userData.triangles as number) * this.placed.length,
      nearTriangles: this.near.map(mesh => (mesh.geometry.userData.triangles as number) * mesh.count),
      apronTriangles: this.aprons.geometry.userData.triangles as number };
  }

  dispose(): void {
    this.root.removeFromParent();
    this.far.dispose(); for (const mesh of this.near) mesh.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}
