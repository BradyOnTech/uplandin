import * as THREE from 'three';
import type { AreaConfig } from '../../game/areas';
import type { Vec2 } from '../../game/types';
import { PROPERTY_PX_TO_M, type LandscapeModel } from '../../game/landscape';
import { distanceToLine, quailDrainageAt, trailDistanceAt } from '../../game/quailLandscape';
import { deriveQuailEntrances } from './quailEntrances';
import { groundQuailTrackGeometry } from './quailGroundGeometry';

interface TrackNode { point: Vec2; neighbors: Set<TrackNode> }
interface TrackNetwork { paths: Vec2[][]; branches: Vec2[] }
const networks = new WeakMap<AreaConfig, TrackNetwork>();
const entrances = new WeakMap<AreaConfig, ReturnType<typeof deriveQuailEntrances>>();
function approaches(area: AreaConfig) {
  let saved = entrances.get(area);
  if (!saved) { saved = deriveQuailEntrances(area); entrances.set(area, saved); }
  return saved;
}

/** Extra approach wear stays a render concern; shared hunt trails are untouched. */
export function quailTrackDistanceAt(area: AreaConfig, x: number, y: number, limit = Infinity): number {
  let distance = trailDistanceAt(area, x, y, limit);
  for (const entrance of approaches(area)) distance = Math.min(distance, distanceToLine(x, y, entrance.centerline));
  return distance <= limit ? distance : Infinity;
}

/** Join degree-two endpoints before making ribbons, so each road has a single
 * cross section through the truck apron and windmill service bend. */
export function quailTrackNetwork(area: AreaConfig): TrackNetwork {
  const saved = networks.get(area); if (saved) return saved;
  const nodes = new Map<string, TrackNode>();
  const node = (point: Vec2) => {
    const key = `${point.x.toFixed(6)},${point.y.toFixed(6)}`;
    let value = nodes.get(key);
    if (!value) { value = { point, neighbors: new Set() }; nodes.set(key, value); }
    return value;
  };
  for (const points of [...area.trails.map(t => t.points), ...approaches(area).map(e => e.centerline)]) {
    for (let i = 1; i < points.length; i++) {
      const a = node(points[i - 1]), b = node(points[i]);
      if (a === b) continue;
      a.neighbors.add(b); b.neighbors.add(a);
    }
  }
  const visited = new Map<TrackNode, Set<TrackNode>>();
  const seen = (a: TrackNode, b: TrackNode) => visited.get(a)?.has(b);
  const visit = (a: TrackNode, b: TrackNode) => {
    if (!visited.has(a)) visited.set(a, new Set());
    if (!visited.has(b)) visited.set(b, new Set());
    visited.get(a)!.add(b); visited.get(b)!.add(a);
  };
  const paths: Vec2[][] = [];
  const walk = (first: TrackNode, second: TrackNode) => {
    const points = [first.point]; let previous = first, current = second;
    while (!seen(previous, current)) {
      visit(previous, current); points.push(current.point);
      if (current.neighbors.size !== 2 || current === first) break;
      const next = [...current.neighbors].find(n => n !== previous)!;
      previous = current; current = next;
    }
    paths.push(points);
  };
  for (const n of nodes.values()) if (n.neighbors.size !== 2) for (const next of n.neighbors) if (!seen(n, next)) walk(n, next);
  for (const n of nodes.values()) for (const next of n.neighbors) if (!seen(n, next)) walk(n, next);
  const result = { paths, branches: [...nodes.values()].filter(n => n.neighbors.size > 2).map(n => n.point) };
  networks.set(area, result); return result;
}

const smooth = (low: number, high: number, value: number) => {
  const t = THREE.MathUtils.clamp((value - low) / (high - low), 0, 1); return t * t * (3 - 2 * t);
};

/** Metres, not point indices: weathering continues through every joined bend
 * and stays identical from either property entrance. Unequal wheel samples
 * interrupt wear independently instead of repeating two painted stripes. */
function trackWeather(x: number, z: number, scale: number): number {
  const px = x / scale, pz = z / scale, ix = Math.floor(px), iz = Math.floor(pz);
  const fx = px - ix, fz = pz - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const hash = (a: number, b: number) => {
    let h = Math.imul(a ^ 0x2d57, 374761393) ^ Math.imul(b ^ 0x78a1, 668265263);
    h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967295;
  };
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(hash(ix, iz), hash(ix + 1, iz), u),
    THREE.MathUtils.lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), u), v);
}

/** Common worn ground replaces stacked ribbon ends at a branch. Its footprint
 * follows the roads, leaving irregular shoulders rather than a circular pad. */
export function quailJunctionWearAt(area: AreaConfig, x: number, y: number): number {
  let wear = 0;
  for (const branch of quailTrackNetwork(area).branches) {
    const radius = Math.hypot(x - branch.x, y - branch.y) * PROPERTY_PX_TO_M;
    if (radius >= 4.4) continue;
    const road = quailTrackDistanceAt(area, x, y, 8) * PROPERTY_PX_TO_M;
    // Keep one fully covered center, but confine the shoulders to the actual
    // track corridor. A six-metre-wide pale apron made each branch a crossbar.
    wear = Math.max(wear, (1 - smooth(1.25, 4.4, radius)) * (1 - smooth(1.05, 1.95, road)));
  }
  return wear;
}

/** Track colours: compacted earth and pale silt ground out of the red soil,
 * with broken dry stubble in the median rather than a painted pale band. */
const TRACK_PALETTES = {
  field: { dryWheel: 0xb99a73, compacted: 0x97795a, wheelHighlight: 0xcdb08b, dampEarth: 0x75634c, lowGrowth: 0x87815f, dryMedian: 0xa28c68, verge: 0x947c5e, stubble: 0xc6b185 },
  'red-plains': { dryWheel: 0xc19a72, compacted: 0xa27b5b, wheelHighlight: 0xd6b68d, dampEarth: 0x775742, lowGrowth: 0x8d7d61, dryMedian: 0xa88763, verge: 0x9a7357, stubble: 0xccb388 },
} as const;

/** One terrain-following mesh contains continuous road shoulders and their
 * shared aprons. The two rut strips, their ghost margins and median stubble
 * are shaped from route coordinates in the material so both compression wear
 * and broken edges stay crisp without extra geometry or draw calls. Branch
 * surfaces keep a single worn center and block mixing from the ribbons. */
export function buildQuailTrackGeometry(landscape: LandscapeModel, palette: keyof typeof TRACK_PALETTES = 'field', clipTerrain = true): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [], routes: number[] = [];
  const world = { x: 0, z: 0 }, color = new THREE.Color(), paint = TRACK_PALETTES[palette];
  const dryWheel = new THREE.Color(paint.dryWheel), compacted = new THREE.Color(paint.compacted);
  const wheelHighlight = new THREE.Color(paint.wheelHighlight);
  const dampEarth = new THREE.Color(paint.dampEarth), lowGrowth = new THREE.Color(paint.lowGrowth);
  const dryMedian = new THREE.Color(paint.dryMedian), verge = new THREE.Color(paint.verge);
  const stubble = new THREE.Color(paint.stubble);
  const network = quailTrackNetwork(landscape.area);
  const offsets = [-1.9, -1.3, -1.08, -.94, -.52, -.4, -.34, 0, .34, .4, .52, .94, 1.08, 1.3, 1.9];
  // Geometry only carries the soft corridor envelope; vertex alpha falls off
  // outside the wear pattern. The fragment builds the actual two rut strips.
  const opacity = [0, .65, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, .65, 0];
  const vertex = (px: number, py: number, alpha: number, lateral = 99, along = 0) => {
    landscape.propertyToWorld(px, py, world);
    positions.push(world.x, 0, world.z);
    colors.push(color.r, color.g, color.b, alpha);
    routes.push(lateral, along);
  };
  for (const points of network.paths) {
    let along = 0;
    for (let segment = 1; segment < points.length; segment++) {
      const a = points[segment - 1], b = points[segment];
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      const previous = points[Math.max(0, segment - 2)], next = points[Math.min(points.length - 1, segment + 1)];
      const before = Math.hypot(a.x - previous.x, a.y - previous.y) || 1;
      const after = Math.hypot(next.x - b.x, next.y - b.y) || 1;
      const ax = dx / length + (a.x - previous.x) / before, ay = dy / length + (a.y - previous.y) / before;
      const bx = dx / length + (next.x - b.x) / after, by = dy / length + (next.y - b.y) / after;
      const al = Math.hypot(ax, ay), bl = Math.hypot(bx, by);
      const meterLength = length * PROPERTY_PX_TO_M;
      const steps = Math.ceil(length / 1.1), start = positions.length / 3;
      for (let n = 0; n <= steps; n++) {
        const t = n / steps, cx = a.x + dx * t, cy = a.y + dy * t;
        const tx = ax / al * (1 - t) + bx / bl * t, ty = ay / al * (1 - t) + by / bl * t, tl = Math.hypot(tx, ty);
        const mx = cx * PROPERTY_PX_TO_M, mz = cy * PROPERTY_PX_TO_M;
        const draw = quailDrainageAt(cx, cy);
        const regrowth = trackWeather(mx + 47, mz - 29, 5.8);
        const weather = trackWeather(mx, mz, 13);
        const leftWear = smooth(.20, .78, trackWeather(mx - 19, mz + 37, 3.3));
        const rightWear = smooth(.20, .78, trackWeather(mx + 19, mz - 37, 3.3));
        for (let k = 0; k < offsets.length; k++) {
          const sway = 1 + Math.sin((cx + cy) * .65) * .035;
          const lateral = offsets[k] * sway;
          const offset = lateral / PROPERTY_PX_TO_M;
          const px = cx - ty / tl * offset, py = cy + tx / tl * offset;
          const center = Math.abs(offsets[k]) <= .4;
          const wheel = Math.abs(offsets[k]) >= .52 && Math.abs(offsets[k]) <= 1.08;
          // Route vertices mix compacted earth, dry silt and low-growth
          // vegetation; the material turns those swatches into two broken
          // wheel strips with ghost margins and median stubble.
          const worn = offsets[k] < 0 ? leftWear : rightWear;
          if (center) {
            color.copy(dryMedian).lerp(stubble, .34 + regrowth * .32).lerp(lowGrowth, .14 + draw * .18);
          } else if (wheel) {
            color.copy(dryWheel).lerp(compacted, .24 + weather * .22 + (1 - worn) * .20 + draw * .10);
            color.lerp(lowGrowth, (1 - worn) * regrowth * .12);
            color.lerp(dampEarth, draw * .08);
            color.lerp(wheelHighlight, worn * .22 + weather * .08);
          } else {
            color.copy(verge).lerp(dryWheel, weather * .12).lerp(lowGrowth, regrowth * .14).lerp(dampEarth, .12 + draw * .20);
          }
          vertex(px, py, opacity[k] * (1 - quailJunctionWearAt(landscape.area, px, py)), lateral, along + meterLength * t);
          if (n < steps && k < offsets.length - 1) {
            const p = start + n * offsets.length + k;
            indices.push(p, p + 1, p + offsets.length, p + 1, p + offsets.length + 1, p + offsets.length);
          }
        }
      }
      along += meterLength;
    }
  }
  // Appended after the faded ribbons so one material batch has deterministic
  // blending order at every junction. Vertices sample the same terrain.
  const radius = 5.5 / PROPERTY_PX_TO_M, divisions = 28;
  for (const branch of network.branches) {
    const start = positions.length / 3;
    for (let y = 0; y <= divisions; y++) for (let x = 0; x <= divisions; x++) {
      const px = branch.x - radius + 2 * radius * x / divisions;
      const py = branch.y - radius + 2 * radius * y / divisions;
      const wear = quailJunctionWearAt(landscape.area, px, py);
      const weather = trackWeather(px * PROPERTY_PX_TO_M + 19, py * PROPERTY_PX_TO_M - 37, 3.3);
      color.copy(compacted).lerp(dryWheel, .45 + weather * .25)
        .lerp(stubble, .08 + weather * .08)
        .lerp(dampEarth, quailDrainageAt(px, py) * .24);
      vertex(px, py, wear);
    }
    for (let y = 0; y < divisions; y++) for (let x = 0; x < divisions; x++) {
      const p = start + y * (divisions + 1) + x;
      indices.push(p, p + divisions + 1, p + 1, p + 1, p + divisions + 1, p + divisions + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setAttribute('quailRoute', new THREE.Float32BufferAttribute(routes, 2));
  geometry.setIndex(indices);
  if (!clipTerrain) return geometry;
  const grounded = groundQuailTrackGeometry(landscape, geometry); geometry.dispose(); return grounded;
}
