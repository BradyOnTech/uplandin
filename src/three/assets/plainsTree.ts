import * as THREE from 'three';
import { mulberry32 } from '../../game/math';

/**
 * Faceted plains hardwoods for the pheasant farm. Each tree starts from its
 * crown: a few overlapping lobes set the species' silhouette, leaf clumps
 * fill them, and scaffold limbs grow from the trunk to carry every clump.
 * Late October thins the crowns, so limbs show through the gaps, which is
 * what separates a plains cottonwood from a lollipop or an acacia.
 *
 * Wood and foliage come back as separate geometries (unit height, base at
 * the origin) so they can be instanced with their own materials.
 */
export type PlainsTreeSpecies = 'cottonwood' | 'ash' | 'elm' | 'boxelder' | 'poplar';

interface SpeciesShape {
  /** Crown base and top as fractions of height. */
  base: number; top: number;
  /** Crown half-width as a fraction of height. */
  width: number;
  trunk: number; limbs: [number, number]; clumps: number; clump: number; drop: number;
  lean: number; bark: number; leaves: readonly number[];
}

const SPECIES: Record<PlainsTreeSpecies, SpeciesShape> = {
  // Massive, ragged and broad, with heavy limbs; gold in October.
  cottonwood: { base: .3, top: 1, width: .42, trunk: .034, limbs: [5, 6], clumps: 46, clump: .1, drop: .16, lean: .08,
    bark: 0x8a8173, leaves: [0xd7ac46, 0xc9973a, 0xe0c060, 0xa9a24e] },
  // Upright oval that drops early: thin crowns, bronze and yellow.
  ash: { base: .34, top: 1, width: .3, trunk: .026, limbs: [4, 5], clumps: 34, clump: .1, drop: .32, lean: .05,
    bark: 0x7c7466, leaves: [0xb88a4a, 0x9c7048, 0xc9a55a, 0x8f8a4c] },
  // Vase-shaped and arching, yellow-green.
  elm: { base: .36, top: 1, width: .38, trunk: .027, limbs: [4, 5], clumps: 38, clump: .1, drop: .2, lean: .06,
    bark: 0x746b5d, leaves: [0xb4a64e, 0x9aa052, 0xc8b45c, 0x87904a] },
  // Tall, narrow shelterbelt poplar: a columnar gold crown on a straight
  // leader, the northern prairie's landmark tree.
  poplar: { base: .22, top: 1, width: .17, trunk: .026, limbs: [4, 5], clumps: 30, clump: .075, drop: .2, lean: .04,
    bark: 0x8c877a, leaves: [0xcdb24e, 0xbca445, 0xa3a150, 0xdac56c] },
  // Short, crooked windbreak filler, still greenish and low-crowned.
  boxelder: { base: .3, top: 1, width: .44, trunk: .034, limbs: [3, 5], clumps: 30, clump: .13, drop: .12, lean: .14,
    bark: 0x7e7667, leaves: [0x8e9a4e, 0xa7a355, 0x7f8c48, 0xb59c4c] },
};

/** One mass of leaves in a crown, at unit height, and where its faces are. */
export interface LeafMass { center: THREE.Vector3; radius: number; color: THREE.Color; shade: number; firstVertex: number; vertices: number }
export interface PlainsTreeGeometry { wood: THREE.BufferGeometry; foliage: THREE.BufferGeometry; triangles: number;
  masses: LeafMass[]; /** Middle of the crown. */ middle: THREE.Vector3; leaves: readonly number[]; trunk: number }

export function buildPlainsTree(species: PlainsTreeSpecies, seed: number, detail: 'full' | 'distant' = 'full'): PlainsTreeGeometry {
  const shape = SPECIES[species], rng = mulberry32(seed);
  const distant = detail === 'distant';
  const wood: number[] = [], woodColor: number[] = [], leaves: number[] = [], leafColor: number[] = [];
  const bark = new THREE.Color(shape.bark), tone = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);

  const tri = (out: number[], colors: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color) => {
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  };
  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number) => {
    const axis = to.clone().sub(from).normalize();
    const side = Math.abs(axis.y) > .95 ? new THREE.Vector3(1, 0, 0) : up;
    const u = side.clone().cross(axis).normalize(), v = axis.clone().cross(u).normalize(), twist = rng() * Math.PI;
    const ring = (c: THREE.Vector3, r: number) => Array.from({ length: sides }, (_, i) => {
      const a = i / sides * Math.PI * 2 + twist;
      return c.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r);
    });
    const lo = ring(from, r0), hi = ring(to, r1);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      tone.copy(bark).multiplyScalar(.8 + (i % 2) * .12 + rng() * .08);
      tri(wood, woodColor, lo[i], lo[j], hi[j], tone);
      tri(wood, woodColor, lo[i], hi[j], hi[i], tone);
    }
  };
  // A bent limb: two segments with a kink, so no limb is a straight rod.
  const bentLimb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number, sag: number) => {
    const mid = from.clone().lerp(to, .5);
    mid.y += from.distanceTo(to) * sag;
    mid.x += (rng() - .5) * from.distanceTo(to) * .12; mid.z += (rng() - .5) * from.distanceTo(to) * .12;
    limb(from, mid, r0, (r0 + r1) / 2, sides);
    limb(mid, to, (r0 + r1) / 2, r1, sides);
  };

  const masses: LeafMass[] = [];
  const ico = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
  const icoPos = ico.getAttribute('position') as THREE.BufferAttribute;
  const clump = (center: THREE.Vector3, radius: number, crownCenter: THREE.Vector3) => {
    const base = new THREE.Color(shape.leaves[Math.floor(rng() * shape.leaves.length)]).multiplyScalar(.9 + rng() * .16);
    // Clumps deep in the crown or on its shaded underside are darker.
    const outward = center.clone().sub(crownCenter);
    const exposure = THREE.MathUtils.clamp(.55 + outward.y * 1.6 + outward.length() * 1.1, .55, 1.08);
    masses.push({ center: center.clone(), radius, color: base.clone(), shade: exposure, firstVertex: leaves.length / 3, vertices: icoPos.count });
    const jitter = new Map<string, THREE.Vector3>();
    const vertex = (i: number) => {
      const p = new THREE.Vector3().fromBufferAttribute(icoPos, i);
      const key = `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
      let j = jitter.get(key);
      if (!j) { j = new THREE.Vector3((rng() - .5) * .36, (rng() - .5) * .3, (rng() - .5) * .36); jitter.set(key, j); }
      return p.add(j).multiply(new THREE.Vector3(radius, radius * .82, radius)).add(center);
    };
    for (let i = 0; i < icoPos.count; i += 3) {
      const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
      const ny = ((a.y + b.y + c.y) / 3 - center.y) / radius;
      tone.copy(base).multiplyScalar(exposure * THREE.MathUtils.lerp(.7, 1.08, THREE.MathUtils.smoothstep(ny, -.8, .7)));
      tri(leaves, leafColor, a, b, c, tone);
    }
  };

  // Trunk and leader, with a slight lean the whole crown follows.
  const lean = new THREE.Vector3((rng() - .5) * shape.lean, 0, (rng() - .5) * shape.lean);
  const crownBase = shape.base * (.9 + rng() * .2), crownTop = shape.top;
  const crownMid = (crownBase + crownTop) / 2, crownHalf = (crownTop - crownBase) / 2;
  const center = new THREE.Vector3(lean.x * crownMid, crownMid, lean.z * crownMid);
  const trunkTop = new THREE.Vector3(lean.x * crownBase, crownBase, lean.z * crownBase);
  const leaderTop = new THREE.Vector3(lean.x * (crownTop - .2), crownTop - .2, lean.z * (crownTop - .2));
  limb(new THREE.Vector3(0, -.03, 0), trunkTop, shape.trunk * 1.25, shape.trunk, 7);
  if (species !== 'boxelder') bentLimb(trunkTop, leaderTop, shape.trunk, shape.trunk * .35, 6, .03);

  // Two to three overlapping lobes make each silhouette irregular.
  const lobes = Array.from({ length: 2 + Math.floor(rng() * 2) }, (_, i) => {
    const a = rng() * Math.PI * 2, off = shape.width * (.18 + rng() * .22) * (i ? 1 : .3);
    return { c: new THREE.Vector3(center.x + Math.cos(a) * off, center.y + (rng() - .45) * crownHalf * .35, center.z + Math.sin(a) * off),
      rx: shape.width * (.7 + rng() * .3), ry: crownHalf * (.78 + rng() * .25), rz: shape.width * (.7 + rng() * .3) };
  });

  // Scaffold limbs spread evenly around the trunk, rising at stagger.
  const [minLimbs, maxLimbs] = shape.limbs;
  const limbCount = distant ? Math.max(3, minLimbs - 1) : minLimbs + Math.floor(rng() * (maxLimbs - minLimbs + 1));
  const around = rng() * Math.PI * 2;
  const scaffolds = Array.from({ length: limbCount }, (_, i) => {
    const azimuth = around + i / limbCount * Math.PI * 2 + (rng() - .5) * .6;
    const start = trunkTop.clone().lerp(leaderTop, Math.min(.85, i / limbCount * .7 + rng() * .15));
    const reach = shape.width * (.62 + rng() * .25);
    const end = new THREE.Vector3(center.x + Math.cos(azimuth) * reach, start.y + crownHalf * (.35 + rng() * .45), center.z + Math.sin(azimuth) * reach);
    bentLimb(start, end, shape.trunk * .62, shape.trunk * .22, distant ? 4 : 5, .08);
    return { azimuth, start, end };
  });

  // Core masses fill each lobe so the crown reads as one body with a
  // broken edge, not a cluster of separate balls.
  for (const l of lobes) for (let k = 0; k < (distant ? 1 : 2); k++) {
    const p = new THREE.Vector3(l.c.x + (rng() - .5) * l.rx * .5, l.c.y + (rng() - .3) * l.ry * .4, l.c.z + (rng() - .5) * l.rz * .5);
    clump(p, Math.min(l.rx, l.ry) * (.55 + rng() * .15), center);
  }
  const inLobe = (p: THREE.Vector3) => lobes.some(l => ((p.x - l.c.x) / l.rx) ** 2 + ((p.y - l.c.y) / l.ry) ** 2 + ((p.z - l.c.z) / l.rz) ** 2 <= 1);
  const count = distant ? Math.round(shape.clumps * .35) : shape.clumps;
  const size = shape.clump * (distant ? 1.55 : 1.12);
  let placed = 0, tries = 0;
  while (placed < count && tries++ < count * 20) {
    const l = lobes[Math.floor(rng() * lobes.length)];
    // Bias clumps to the crown's shell; the interior is shade and limbs.
    const d = new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
    if (d.lengthSq() > 1 || d.lengthSq() < .01) continue;
    d.normalize().multiplyScalar(.62 + rng() * .38);
    const p = new THREE.Vector3(l.c.x + d.x * l.rx, l.c.y + d.y * l.ry, l.c.z + d.z * l.rz);
    if (p.y < crownBase + size * .4 || !inLobe(p)) continue;
    placed++;
    if (rng() < shape.drop) continue;
    clump(p, size * (.75 + rng() * .55), center);
    // A twig from the nearest scaffold carries the clump, when visible.
    if (!distant && rng() < .55) {
      const azimuth = Math.atan2(p.z - center.z, p.x - center.x);
      const owner = scaffolds.reduce((best, s) => Math.abs(Math.atan2(Math.sin(s.azimuth - azimuth), Math.cos(s.azimuth - azimuth)))
        < Math.abs(Math.atan2(Math.sin(best.azimuth - azimuth), Math.cos(best.azimuth - azimuth))) ? s : best);
      const from = owner.start.clone().lerp(owner.end, .45 + rng() * .5);
      limb(from, p, shape.trunk * .2, shape.trunk * .08, 4);
    }
  }
  ico.dispose();

  const top = Math.max(.01, ...leaves.filter((_, i) => i % 3 === 1), ...wood.filter((_, i) => i % 3 === 1));
  const build = (positions: number[], colors: number[]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions.map(p => p / top), 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  for (const mass of masses) { mass.center.divideScalar(top); mass.radius /= top; }
  return { wood: build(wood, woodColor), foliage: build(leaves, leafColor), triangles: (wood.length + leaves.length) / 9,
    masses, middle: center.divideScalar(top), leaves: shape.leaves, trunk: shape.trunk * 1.25 / top };
}

/** Let each leaf mass take light as a round body of leaves: the facets stay
 * in the outline and stop reading as cut stone. */
export function roundCrown(tree: PlainsTreeGeometry, roundness = .72): void {
  const at = tree.foliage.getAttribute('position'), normals = tree.foliage.getAttribute('normal');
  const p = new THREE.Vector3(), n = new THREE.Vector3(), out = new THREE.Vector3();
  // Where each mass draws in to when its leaves take over beside the eye.
  const middles = new Float32Array(at.count * 3);
  tree.foliage.setAttribute('massAt', new THREE.BufferAttribute(middles, 3));
  for (const mass of tree.masses) for (let i = mass.firstVertex; i < mass.firstVertex + mass.vertices; i++) {
    p.fromBufferAttribute(at, i); n.fromBufferAttribute(normals, i); mass.center.toArray(middles, i * 3);
    out.copy(p).sub(mass.center).normalize().multiplyScalar(.65).add(p.sub(tree.middle).normalize().multiplyScalar(.35)).normalize();
    n.lerp(out, roundness).normalize(); normals.setXYZ(i, n.x, n.y, n.z);
  }
}

/** Sprays of leaves standing out of the leaf masses, for the trees near the
 * eye. Each vertex knows where its spray is rooted (`sprayRoot`), so the
 * material can grow it out of the crown as the eye comes near. `leafM` is a
 * leaf cluster's length for a tree of `heightM`. */
export function leafSprays(tree: PlainsTreeGeometry, seed: number, heightM: number, perMass: number, leafM = .30): THREE.BufferGeometry {
  const rng = mulberry32(seed), size = leafM / heightM;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], root: number[] = [];
  const d = new THREE.Vector3(), from = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), normal = new THREE.Vector3(), tone = new THREE.Color(), drop = new THREE.Vector3(0, -1, 0), rib = new THREE.Vector3();
  const ribs: number[] = [];
  const typical = tree.masses.reduce((sum, mass) => sum + mass.radius, 0) / Math.max(1, tree.masses.length);
  const vertex = (p: THREE.Vector3, shade: number) => { pos.push(p.x, p.y, p.z); nor.push(normal.x, normal.y, normal.z); col.push(tone.r * shade, tone.g * shade, tone.b * shade); root.push(from.x, from.y, from.z); ribs.push(rib.x, rib.y, rib.z); };
  for (const mass of tree.masses) {
    const count = Math.round(perMass * THREE.MathUtils.clamp((mass.radius / typical) ** 2, .5, 2.6));
    for (let i = 0; i < count; i++) {
      do d.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1); while (d.lengthSq() > 1 || d.lengthSq() < .02);
      d.normalize();
      from.set(d.x * mass.radius, d.y * mass.radius * .82, d.z * mass.radius).multiplyScalar(.60 + rng() * .32).add(mass.center);
      // Nothing grows where another mass already covers it.
      if (tree.masses.some(other => other !== mass && other.center.distanceTo(from) < other.radius * .66)) continue;
      normal.copy(from).sub(tree.middle).normalize().multiplyScalar(.4).addScaledVector(d, .75).normalize();
      const twig = new THREE.Vector3(rng() - .5, rng() - .5, rng() - .5).multiplyScalar(2.3).add(d).addScaledVector(drop, .25).normalize();
      tone.copy(mass.color).lerp(new THREE.Color(tree.leaves[Math.floor(rng() * tree.leaves.length)]), .35);
      const shade = mass.shade * THREE.MathUtils.lerp(.72, 1.12, THREE.MathUtils.smoothstep(d.y, -.8, .7)) * (.86 + rng() * .3);
      // Three leaves to a spray: one leading, one off each side of the twig.
      for (let leaf = 0; leaf < 3; leaf++) {
        const long = size * (.72 + rng() * .56) * (leaf ? .82 : 1);
        side.set(rng() - .5, rng() - .5, rng() - .5).cross(twig).normalize();
        way.copy(twig).addScaledVector(side, leaf ? (leaf === 1 ? .9 : -.9) : 0).normalize();
        const base = from.clone().addScaledVector(twig, size * (leaf ? .15 + rng() * .5 : .55)), across = new THREE.Vector3().crossVectors(way, normal).normalize();
        across.addScaledVector(normal, (rng() - .5) * .9).normalize();
        const mid = base.clone().addScaledVector(way, long * .46), tip = base.clone().addScaledVector(way, long).addScaledVector(drop, long * .12), wide = long * .30;
        const left = mid.clone().addScaledVector(across, wide), right = mid.clone().addScaledVector(across, -wide), light = shade * (.88 + rng() * .24);
        // Each corner's place on the leaf's rib, where it goes when the leaf falls and leaves its twig.
        const corner = (p: THREE.Vector3, on: THREE.Vector3, light: number) => { rib.copy(on); vertex(p, light); };
        corner(base, base, light * .8); corner(left, mid, light); corner(tip, tip, light * 1.08);
        corner(base, base, light * .8); corner(tip, tip, light * 1.08); corner(right, mid, light * .94);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geometry.setAttribute('sprayRoot', new THREE.Float32BufferAttribute(root, 3));
  geometry.setAttribute('leafRib', new THREE.Float32BufferAttribute(ribs, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Eastern red cedar at unit height and unit base radius: a dense dark spire,
 * branched to the ground, its outline broken by upswept sprays. */
export function buildRedCedar(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed), pos: number[] = [], nor: number[] = [], col: number[] = [];
  const DARK = new THREE.Color(0x435039), GREEN = new THREE.Color(0x66754a), RUST = new THREE.Color(0x8c7850), tone = new THREE.Color();
  const root: number[] = [], reach = cedarReach(rng() * 9);
  const put = (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, k: number, from = p) => { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(c.r * k, c.g * k, c.b * k); root.push(from.x, from.y, from.z); };
  const RINGS = 9, SIDES = 11;
  const ring = (r: number, k: number) => { const y = r / RINGS, a = (k % SIDES) / SIDES * Math.PI * 2 + (r % 2) * .28, w = reach(y, a) * .90; return new THREE.Vector3(Math.cos(a) * w, y, Math.sin(a) * w); };
  // Unit height is several times unit radius once scaled, so light the spire as the slim thing it is.
  const facing = (p: THREE.Vector3) => new THREE.Vector3(p.x, .30 * Math.hypot(p.x, p.z) + .02, p.z).normalize();
  for (let r = 0; r < RINGS; r++) for (let k = 0; k < SIDES; k++) {
    const a = ring(r, k), b = ring(r, k + 1), c = ring(r + 1, k), d = ring(r + 1, k + 1), dark = .74 + rng() * .30;
    for (const [i, j, l] of [[a, c, b], [b, c, d]]) for (const v of [i, j, l]) put(v, facing(v), DARK, dark * (.8 + v.y * .35));
  }
  const SPRAYS = 210;
  for (let i = 0; i < SPRAYS; i++) {
    const y = Math.pow(rng(), 1.25) * .95, a = rng() * Math.PI * 2, w = reach(y, a), out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), side = new THREE.Vector3(-out.z, 0, out.x);
    const base = out.clone().multiplyScalar(w * .80).setY(y), long = (.20 + rng() * .16) * (.45 + w * .6), rise = .055 + rng() * .05, n = facing(base).addScaledVector(side, (rng() - .5) * .8).normalize();
    const tip = base.clone().addScaledVector(out, long).addScaledVector(side, (rng() - .5) * long * .8); tip.y += rise;
    const low = base.clone().addScaledVector(out, long * .5).addScaledVector(side, long * .34), high = base.clone().addScaledVector(out, long * .42).addScaledVector(side, -long * .34); low.y += rise * .15; high.y += rise * .62;
    tone.copy(DARK).lerp(GREEN, .35 + rng() * .65).lerp(RUST, rng() < .3 ? rng() * .55 : 0);
    const k = .86 + rng() * .3;
    put(base, n, tone, k * .68, base); put(low, n, tone, k * .92, base); put(tip, n, tone, k * 1.14, base);
    put(base, n, tone, k * .68, base); put(tip, n, tone, k * 1.14, base); put(high, n, tone, k, base);
  }
  return rooted(pos, nor, col, root);
}

/** Skirt drawn in at the ground, fullest a quarter of the way up. */
function cedarReach(phase: number): (y: number, a: number) => number {
  return (y, a) => (THREE.MathUtils.smoothstep(y, -.08, .16) * .35 + .65) * Math.pow(Math.max(0, 1 - y), .78)
    * (.92 + .10 * Math.sin(a * 3 + phase + y * 7) + .07 * Math.sin(a * 5 - phase + y * 17));
}

/** Vertices that each know the point they grow from, for the near and far forms to trade places by. */
function rooted(pos: number[], nor: number[], col: number[], root: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, list] of [['position', pos], ['normal', nor], ['color', col], ['sprayRoot', root]] as const) geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** The feathery fronds of the cedar `buildRedCedar(seed)`, for beside the eye:
 * a slim stem with slivers either side, sweeping up and out of the spire. */
export function cedarFronds(seed: number, count: number, size = 1): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], root: number[] = [];
  const reach = cedarReach(mulberry32(seed)() * 9), rng = mulberry32(seed ^ 0x3f0d), tone = new THREE.Color();
  const DARK = new THREE.Color(0x3d4a34), GREEN = new THREE.Color(0x74845a), RUST = new THREE.Color(0x8c7850);
  // A cedar stands a little over four times as tall as its radius.
  const TALL = 4.4, at = (p: THREE.Vector3) => new THREE.Vector3(p.x, p.y / TALL, p.z);
  for (let i = 0; i < count; i++) {
    // Evenly over the spire's surface, by rejection on its girth.
    let y = rng() * .97; const a = rng() * Math.PI * 2; while (rng() > .12 + reach(y, a)) y = rng() * .97;
    const w = reach(y, a), out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), across = new THREE.Vector3(-out.z, 0, out.x);
    const base = out.clone().multiplyScalar(w * (.66 + rng() * .20)).setY(y * TALL);
    const along = out.clone().addScaledVector(across, (rng() - .5) * 1.1).setY(.35 + rng() * .9 + y * .7).normalize();
    const flat = new THREE.Vector3().crossVectors(along, out.clone().applyAxisAngle(along, (rng() - .5) * 2.2)).normalize();
    const long = (.32 + rng() * .24) * (.42 + w * .58) * size, normal = new THREE.Vector3(out.x, .3, out.z).addScaledVector(across, (rng() - .5) * .9).normalize();
    tone.copy(DARK).lerp(GREEN, .25 + rng() * .75).lerp(RUST, rng() < .22 ? rng() * .5 : 0);
    const from = at(base), light = .82 + rng() * .32;
    const point = (t: number, s: number) => at(base.clone().addScaledVector(along, long * t).addScaledVector(flat, long * s).setY(base.y + along.y * long * t + flat.y * long * s - long * .16 * t * t));
    const sliver = (t0: number, s0: number, t1: number, s1: number, t2: number, s2: number) => {
      for (const [t, s] of [[t0, s0], [t1, s1], [t2, s2]]) {
        const p = point(t, s), k = light * (.5 + .72 * t);
        pos.push(p.x, p.y, p.z); nor.push(normal.x, normal.y, normal.z); col.push(tone.r * k, tone.g * k, tone.b * k); root.push(from.x, from.y, from.z);
      }
    };
    sliver(0, -.075, 0, .075, 1, 0);
    for (const side of [-1, 1]) for (const t of [.16, .42]) sliver(t, 0, t + .22, 0, t + .36, side * (.30 - t * .22));
  }
  return rooted(pos, nor, col, root);
}
