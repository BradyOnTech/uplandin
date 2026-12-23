import * as THREE from 'three';
import { mulberry32 } from '../../game/math';

/*
 * Unit-height geometry for the kit's vegetation. Every piece is authored at
 * height 1 and footprint radius ~1 so instances scale to the cover map's
 * crown height and spacing, and position.y doubles as the wind bend weight.
 * Vertex colour carries only light and shade (root dark, tops lit); the
 * instance colour carries the species.
 */

function finish(positions: number[], normals: number[], colors: number[], kind: string): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  geometry.userData = { kind, triangles: positions.length / 9 };
  return geometry;
}

type Point = readonly [number, number, number];
type Tone = readonly [number, number, number];
const tone = (s: number): Tone => [s, s, s * .97];
const leafTone = (s: number): Tone => [s, s * 1.02, s * .86];
const warmTone = (s: number): Tone => [s, s * .9, s * .76];
function pushTri(positions: number[], normals: number[], colors: number[],
  a: Point, ca: Tone, b: Point, cb: Tone, c: Point, cc: Tone): void {
  positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
}
function pushQuad(positions: number[], normals: number[], colors: number[],
  a: Point, ca: Tone, b: Point, cb: Tone, c: Point, cc: Tone, d: Point, cd: Tone): void {
  pushTri(positions, normals, colors, a, ca, b, cb, c, cc);
  pushTri(positions, normals, colors, a, ca, c, cc, d, cd);
}
/** A narrow two-faced spikelet: base → bulged kite → tip. */
function pushKite(positions: number[], normals: number[], colors: number[],
  base: Point, dx: number, dy: number, dz: number, width: number, baseTone: Tone, tipTone: Tone): void {
  const length = Math.hypot(dx, dz) || 1;
  const px = -dz / length * width, pz = dx / length * width;
  const mid: Point = [base[0] + dx * .52, base[1] + dy * .52, base[2] + dz * .52];
  const tip: Point = [base[0] + dx, base[1] + dy, base[2] + dz];
  const left: Point = [mid[0] + px, mid[1], mid[2] + pz];
  const right: Point = [mid[0] - px, mid[1], mid[2] - pz];
  pushTri(positions, normals, colors, base, baseTone, left, tipTone, tip, tipTone);
  pushTri(positions, normals, colors, base, baseTone, tip, tipTone, right, tipTone);
}
/** One curved, tapering grass blade: root quad + tapered point (3 tris).
 * `ox/oz` is the outward direction the blade arches toward; `sideLean`
 * bends the tip sideways from that radial plane. */
function pushBlade(positions: number[], normals: number[], colors: number[],
  root: Point, ox: number, oz: number, sideLean: number, arch: number, height: number, width: number,
  rootTone: Tone, midTone: Tone, tipTone: Tone, tint: (t: Tone) => Tone = t => t, droop = 0): void {
  const sx = -oz, sz = ox;
  const midR = arch * .42;
  const midX = root[0] + ox * midR + sx * sideLean * .45, midY = root[1] + height * (.55 - droop * .18), midZ = root[2] + oz * midR + sz * sideLean * .45;
  const tip: Point = [root[0] + ox * arch + sx * sideLean, root[1] + height * (1 - droop), root[2] + oz * arch + sz * sideLean];

  const baseL: Point = [root[0] - sx * width, root[1], root[2] - sz * width];
  const baseR: Point = [root[0] + sx * width, root[1], root[2] + sz * width];
  const mw = width * .68;
  const midL: Point = [midX - sx * mw, midY, midZ - sz * mw];
  const midR2: Point = [midX + sx * mw, midY, midZ + sz * mw];
  pushQuad(positions, normals, colors, baseL, tint(rootTone), baseR, tint(rootTone), midR2, tint(midTone), midL, tint(midTone));
  pushTri(positions, normals, colors, midL, tint(midTone), midR2, tint(midTone), tip, tint(tipTone));
}

/** One narrow tapered filler leaf (single triangle), rooted at ground level. */
function pushSpear(positions: number[], normals: number[], colors: number[],
  root: Point, ox: number, oz: number, sideLean: number, arch: number, height: number, width: number,
  rootTone: Tone, tipTone: Tone): void {
  const sx = -oz, sz = ox;
  const bx = root[0] + ox * .01, bz = root[2] + oz * .01;
  positions.push(bx - sx * width, root[1], bz - sz * width,
    bx + sx * width, root[1], bz + sz * width,
    root[0] + ox * arch + sx * sideLean, root[1] + height, root[2] + oz * arch + sz * sideLean);
  normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  colors.push(...rootTone, ...rootTone, ...tipTone);
}

/**
 * A chunky grass tuft: broad tapered blades fanned from one crown, tips
 * arcing out. Blade-level garnish near the hunter and dog; normals point up
 * so the tuft shades like the ground beneath it.
 */
export function kitTuftGeometry(blades = 9, seed = 0x7af7): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const vertex = (x: number, y: number, z: number, shade: number) => {
    positions.push(x, y, z); normals.push(0, 1, 0); colors.push(shade, shade, shade * .96);
  };
  for (let i = 0; i < blades; i++) {
    // Inner blades stand, outer blades fountain out and droop: a bunch, not
    // a rosette of spikes.
    const outer = i / Math.max(1, blades - 1);
    const yaw = i * 2.39996 + rng() * .5;
    const ox = Math.cos(yaw), oz = Math.sin(yaw), sx = -oz, sz = ox;
    // A vase: blades rise from a broad crown and only the outer ones arch
    // over at the tip. Wide-flung blades read as a starfish, not a bunch.
    const root = .06 + rng() * .16, height = .76 + rng() * .28 - outer * .2;
    const width = .055 + rng() * .03, arc = .08 + outer * .32 + rng() * .12;
    // Three nodes along an arc: stiff at the root, bending through the top.
    const nodes = [0, .5, .82, 1].map(t => {
      const bend = arc * t * t;
      return { x: ox * (root + bend), y: height * (t - bend * .35 * t), z: oz * (root + bend), w: width * (1 - t * .78) };
    });
    // Roots match the sward floor beneath, so the field reads as one
    // continuous grass with lit tips, not tufts on bare ground.
    const dark = .74 + rng() * .06, tip = 1.02 + rng() * .1;
    const shade = (t: number) => dark + (tip - dark) * t;
    const levels = [0, .5, .82, 1];
    for (let k = 0; k < 3; k++) {
      const a = nodes[k], b = nodes[k + 1];
      const sa = shade(levels[k]), sb = shade(levels[k + 1]);
      if (k < 2) {
        vertex(a.x - sx * a.w, a.y, a.z - sz * a.w, sa); vertex(a.x + sx * a.w, a.y, a.z + sz * a.w, sa); vertex(b.x + sx * b.w, b.y, b.z + sz * b.w, sb);
        vertex(a.x - sx * a.w, a.y, a.z - sz * a.w, sa); vertex(b.x + sx * b.w, b.y, b.z + sz * b.w, sb); vertex(b.x - sx * b.w, b.y, b.z - sz * b.w, sb);
      } else {
        vertex(a.x - sx * a.w, a.y, a.z - sz * a.w, sa); vertex(a.x + sx * a.w, a.y, a.z + sz * a.w, sa); vertex(b.x, b.y, b.z, sb);
      }
    }
  }
  return finish(positions, normals, colors, 'kit-tuft');
}

/**
 * The low basal mat between bunches: brief curved blades gathered into low
 * cushions rather than a radial star of sharp needles. Each cluster carries
 * two tapered, arching blades leaning the same way, so overlaps read as a
 * soft short turf with litter between clumps. Same 4 triangles per cluster
 * as the former four 1-tri spikes; no alpha, no extra draw.
 */
export function kitMatGeometry(clusters = 3, blades = 4, seed = 0x3a7e): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const perCluster = Math.max(2, Math.min(2, blades));
  for (let c = 0; c < clusters; c++) {
    const a = c * 2.39996 + rng() * 1.6, r = Math.sqrt((c + .35) / clusters) * .7;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    // A shared, slowly varying lean makes each clump one small turf sweep,
    // rather than blades firing out in every compass direction.
    const lean = rng() * Math.PI * 2;
    for (let i = 0; i < perCluster; i++) {
      const dir = lean + (i - .5) * .82 + (rng() - .5) * .26;
      const ox = Math.cos(dir), oz = Math.sin(dir), sx = -oz, sz = ox;
      const rootR = rng() * .075, bx = cx + Math.cos(dir + 1.57) * (rng() - .5) * .11 + ox * rootR, bz = cz + Math.sin(dir + 1.57) * (rng() - .5) * .11 + oz * rootR;
      const height = .54 + rng() * .32 + i * .09, arch = .16 + rng() * .2 + i * .035, width = .026 + rng() * .016;
      const sideLean = (rng() - .5) * .12, tipW = width * (.15 + rng() * .06);
      const tx = bx + ox * arch + sx * sideLean, tz = bz + oz * arch + sz * sideLean;
      const ty = .006 + height;
      const rootTone = .70 + rng() * .06, tipTone = .99 + rng() * .1;
      positions.push(
        bx - sx * width, .006, bz - sz * width,
        bx + sx * width, .006, bz + sz * width,
        tx + sx * tipW, ty, tz + sz * tipW,
        bx - sx * width, .006, bz - sz * width,
        tx + sx * tipW, ty, tz + sz * tipW,
        tx - sx * tipW, ty, tz - sz * tipW,
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      for (const toneValue of [rootTone, rootTone, tipTone, rootTone, tipTone, tipTone]) colors.push(toneValue, toneValue * 1.01, toneValue * .94);
    }
  }
  return finish(positions, normals, colors, 'kit-mat');
}

/**
 * Flowering culms over the bunches: a few thin stalks, each carrying a
 * slim pale head (little bluestem fluff, needle-and-thread awns) that
 * catches the light above the sward. Garnish only.
 */
export function kitCulmGeometry(stalks = 3, seed = 0xc017): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const tri = (a: number[], sa: number, b: number[], sb: number, c: number[], sc: number) => {
    positions.push(...a, ...b, ...c); normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    colors.push(sa, sa, sa * .96, sb, sb, sb * .96, sc, sc, sc * .96);
  };
  for (let k = 0; k < stalks; k++) {
    const a = rng() * Math.PI * 2, r = rng() * .25, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const lean = rng() * Math.PI * 2, bend = .14 + rng() * .2, h = .82 + rng() * .18, w = .012;
    const tx = x + Math.cos(lean) * bend, tz = z + Math.sin(lean) * bend, sx = -Math.sin(lean), sz = Math.cos(lean);
    const head = h * .72;
    const hx = x + Math.cos(lean) * bend * .7, hz = z + Math.sin(lean) * bend * .7;
    tri([x - sx * w, 0, z - sz * w], .7, [x + sx * w, 0, z + sz * w], .7, [hx, head, hz], .95);
    // The head: a narrow pale lozenge continuing the stalk.
    const hw = .016 + rng() * .01;
    tri([hx - sx * hw, head, hz - sz * hw], 1.02, [hx + sx * hw, head, hz + sz * hw], 1.02, [tx, h, tz], 1.08);
  }
  return finish(positions, normals, colors, 'kit-culm');
}

/**
 * A faceted sward mass: a low tussock body whose crown breaks into a ring
 * of broad points. Overlapping masses close into a continuous sward with a
 * serrated top edge; facets catch the sun on one side and fall to shade on
 * the other. `sides` sets the facet count (fewer far away).
 */
export function kitMassGeometry(sides = 7, seed = 0x3a55): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  // Shade is light and shade only, by height: dark roots, lit points. The
  // whole mass takes the sky's normal, like the ground it covers, so it
  // reads as a soft sward volume and never as a faceted stone.
  const push = (p: THREE.Vector3, shade: number) => { positions.push(p.x, p.y, p.z); normals.push(0, 1, 0); colors.push(shade, shade, shade * .97); };
  const tri = (a: THREE.Vector3, sa: number, b: THREE.Vector3, sb: number, c: THREE.Vector3, sc: number) => { push(a, sa); push(b, sb); push(c, sc); };
  const base: THREE.Vector3[] = [], rim: THREE.Vector3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const r0 = .8 + rng() * .12, r1 = .86 + rng() * .1;
    base.push(new THREE.Vector3(Math.cos(a) * r0, -.05, Math.sin(a) * r0));
    // A zigzag rim: the skirt's top never reads as one smooth ribbon.
    rim.push(new THREE.Vector3(Math.cos(a) * r1, (i % 2 ? .16 : .38) + rng() * .08, Math.sin(a) * r1));
  }
  // A shallow cone closes the top: looking down into an open skirt from
  // eye height reads as a tray. Its blades hide it from the side.
  const heart = new THREE.Vector3(0, .34, 0);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    tri(base[i], .74, base[j], .74, rim[j], .84); tri(base[i], .74, rim[j], .84, rim[i], .84);
    // The cap sits in the bunch's own shade: from a crest a mass reads as
    // a tussock's dark heart under its blades, not as a lit pad.
    tri(rim[i], .8, rim[j], .8, heart, .66);
  }
  // Rings of narrow leaning blades break the top edge into grass: the outer
  // ring fountains past the skirt, the inner rings stand taller. Narrow and
  // tall, so even a wide, short mass keeps a grass silhouette.
  const rings = [{ n: sides * 2, r: .84, lean: .26, h: .86 }, { n: sides + 4, r: .52, lean: .16, h: 1.0 }, { n: sides, r: .24, lean: .08, h: 1.1 }];
  for (const ring of rings) for (let k = 0; k < ring.n; k++) {
    const a = (k / ring.n) * Math.PI * 2 + (rng() - .5) * .5;
    const r = ring.r * (.85 + rng() * .25), width = .045 + rng() * .02;
    const cx = Math.cos(a), cz = Math.sin(a), sx = -cz, sz = cx;
    const left = new THREE.Vector3(cx * r - sx * width, .12, cz * r - sz * width);
    const right = new THREE.Vector3(cx * r + sx * width, .12, cz * r + sz * width);
    const lean = ring.lean * (.7 + rng() * .6);
    const tip = new THREE.Vector3(cx * (r + lean) + sx * (rng() - .5) * .1, ring.h * (.85 + rng() * .25), cz * (r + lean) + sz * (rng() - .5) * .1);
    tri(left, .84, right, .84, tip, 1.04 + rng() * .06);
  }
  return finish(positions, normals, colors, `kit-mass-${sides}`);
}

/** Small shared cluster centres inside a bunchgrass footprint. */
function meadowHubs(rng: () => number, radius: number, count = 3): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const a = i * 2.39996 + rng() * .9, r = (i === 0 ? .1 : radius) * (.74 + rng() * .42);
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/**
 * Red Plains bunchgrass garnish: several low-rooted sub-clumps instead of a
 * single radial fan. Broad outer blades arch and droop over the soil, inner
 * blades stand taller, and single-triangle filler leaves thicken the base.
 * Unit height, 3 tris per main blade + 1 per filler (31 tris at High 8,
 * 24 at Lite 6) — the silhouette is a bunch, not a repeated sharp V.
 */
export function meadowTuftGeometry(blades = 8, seed = 0x7af8): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const hubs = meadowHubs(rng, .15, 3);
  const main = Math.min(11, blades + 1), fine = blades >= 8 ? 4 : 3;
  for (let i = 0; i < main; i++) {
    const hub = hubs[i % hubs.length], out = i % 4 < 2 ? 1 : .42;
    const yaw = Math.atan2(hub[1], hub[0]) + (i % 2 ? 1 : -1) * (.5 + rng() * .75) + (rng() - .5) * .35;
    const ox = Math.cos(yaw), oz = Math.sin(yaw);
    const rootR = .025 + rng() * .07;
    const rx = hub[0] + ox * rootR, rz = hub[1] + oz * rootR;
    const height = (out > .5 ? .56 : .68) + rng() * .24 + (out > .5 ? 0 : .08);
    const arch = .055 + out * (.15 + rng() * .12) + rng() * .05;
    const width = .018 + rng() * .012;
    const sideLean = (rng() - .5) * .24;
    const droop = out > .5 ? .09 + rng() * .17 : rng() * .045;
    const dry = i % 5 === 0 ? .05 : 0;
    const rootTone = tone(.62 + rng() * .06), midTone = tone(.79 + rng() * .05 + dry),
      tipTone = out > .5 ? leafTone(1.0 + rng() * .08) : tone(1.02 + rng() * .07);
    pushBlade(positions, normals, colors, [rx, 0, rz], ox, oz, sideLean, arch, height, width,
      rootTone, midTone, tipTone, t => t, droop);
  }
  for (let j = 0; j < fine; j++) {
    const hub = hubs[(j + 1) % hubs.length], yaw = rng() * Math.PI * 2 + j * 1.7;
    const ox = Math.cos(yaw), oz = Math.sin(yaw), rootR = .015 + rng() * .09;
    const height = .25 + rng() * .3, arch = .06 + rng() * .14, width = .011 + rng() * .01;
    pushSpear(positions, normals, colors, [hub[0] + ox * rootR, .004, hub[1] + oz * rootR], ox, oz, (rng() - .5) * .18,
      arch, height, width, tone(.61 + rng() * .06), tone(.93 + rng() * .1));
  }
  return finish(positions, normals, colors, 'meadow-tuft');
}

/**
 * A bunchgrass tussock for the middle distance: a low dark base under three
 * uneven sub-clumps of leaning, arching blades, with single-triangle filler
 * leaves at the roots. The outline is several soft separate points rather
 * than a radial star. 40 tris at 6 (same as the old 41), 44 at 7 (old 50).
 */
export function meadowMassGeometry(blades = 6, seed = 0x3a57): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  // Low closed heart hides the join from a crest; all but the lowest skirt
  // below is hidden by the surrounding blades.
  const sides = 4, ring: Point[] = [], heart: Point = [0, .15, 0];
  for (let i = 0; i < sides; i++) {
    const a = i / sides * Math.PI * 2 + rng() * .2, r = .19 + rng() * .07;
    ring.push([Math.cos(a) * r, -.015, Math.sin(a) * r]);
  }
  for (let i = 0; i < sides; i++) pushTri(positions, normals, colors, ring[i], tone(.53), ring[(i + 1) % sides], tone(.53), heart, tone(.63));
  const hubs = meadowHubs(rng, .4, 3);
  const main = blades + 4, fine = blades;
  for (let i = 0; i < main; i++) {
    const hub = hubs[i % hubs.length], tier = i % 5 < 2 ? 0 : i % 5 < 4 ? 1 : 2;
    const leanOut = Math.atan2(hub[1], hub[0]) + (tier === 2 ? (rng() - .5) * .9 : (i % 2 ? 1 : -1) * (.25 + rng() * .5));
    const ox = Math.cos(leanOut), oz = Math.sin(leanOut), sx = -oz, sz = ox;
    const rootR = .03 + rng() * .1, rx = hub[0] + ox * rootR, rz = hub[1] + oz * rootR;
    const height = (tier === 0 ? .44 : tier === 1 ? .68 : .84) + rng() * .18;
    // Outer blades lie over the crown at full tussock reach; inner blades
    // rise upright, so the mass keeps its broad soft footprint.
    const arch = tier === 0 ? .46 + rng() * .24 : tier === 1 ? .27 + rng() * .18 : .12 + rng() * .12;
    const width = .022 + rng() * .016;
    const sideLean = (tier === 2 ? (rng() - .5) * .18 : (rng() - .5) * .3);
    const droop = tier === 0 ? .2 + rng() * .16 : tier === 1 ? .07 + rng() * .08 : rng() * .05;
    const dry = i % 4 === 0 ? .04 : 0;
    pushBlade(positions, normals, colors, [rx, .008, rz], ox, oz, sideLean, arch, height, width,
      leafTone(.60 + rng() * .07), leafTone(.74 + rng() * .06 + dry), leafTone(.93 + rng() * .12),
      t => t, droop);
  }
  for (let j = 0; j < fine; j++) {
    const hub = hubs[(j + 2) % hubs.length], yaw = rng() * Math.PI * 2 + j * 1.31;
    const ox = Math.cos(yaw), oz = Math.sin(yaw), rootR = .02 + rng() * .13;
    const height = .24 + rng() * .32, arch = .2 + rng() * .32, width = .015 + rng() * .011;
    pushSpear(positions, normals, colors, [hub[0] + ox * rootR, .006, hub[1] + oz * rootR], ox, oz, (rng() - .5) * .22,
      arch, height, width, leafTone(.58 + rng() * .06), leafTone(.88 + rng() * .1));
  }
  const geometry = finish(positions, normals, colors, 'meadow-mass');
  geometry.userData.openBase = false;
  return geometry;
}

/**
 * Little-bluestem / sideoats seed stalks over the near bunches: three fine
 * culms, each carrying a loose three-branch panicle of pale spikelets.
 */
export function meadowCulmGeometry(stalks = 3, seed = 0xc018): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  for (let k = 0; k < stalks; k++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * .42;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const la = rng() * Math.PI * 2, ox = Math.cos(la), oz = Math.sin(la), sx = -oz, sz = ox;
    const bend = .1 + rng() * .13, h = .84 + rng() * .16, w = .009 + rng() * .004;
    const mid: Point = [x + ox * bend * .4, h * .55, z + oz * bend * .4];
    const tip: Point = [x + ox * bend, h, z + oz * bend];
    const baseL: Point = [x - sx * w, 0, z - sz * w], baseR: Point = [x + sx * w, 0, z + sz * w];
    const midL: Point = [mid[0] - sx * w * .7, mid[1], mid[2] - sz * w * .7], midR: Point = [mid[0] + sx * w * .7, mid[1], mid[2] + sz * w * .7];
    pushQuad(positions, normals, colors, baseL, tone(.7), baseR, tone(.7), midR, tone(.84), midL, tone(.84));
    pushTri(positions, normals, colors, midL, tone(.84), midR, tone(.84), tip, tone(.92));
    const j: Point = [x + ox * bend * .62, h * .72, z + oz * bend * .62];
    for (const branch of [-1, 0, 1]) {
      const ba = la + branch * .9 + (rng() - .5) * .28, len = .13 + rng() * .07;
      pushKite(positions, normals, colors, j, Math.cos(ba) * len, (branch === 0 ? .16 : .07) + rng() * .04, Math.sin(ba) * len,
        .017 + rng() * .005, warmTone(1.0), warmTone(1.12 + rng() * .06));
    }
  }
  return finish(positions, normals, colors, 'meadow-culm');
}

function clusterCentres(rng: () => number, count: number, radius: number): [number, number][] {
  const centres: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const a = i / count * Math.PI * 2 + rng() * .5, r = radius * (.82 + rng() * .32);
    centres.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return centres;
}

/**
 * CRP switchgrass and big bluestem, open at dog height: dark slender stems
 * and low arching tussock skirts under three sub-clumps, with pale loose
 * panicles held above the dog's back. Each sub-clump carries a low rosette
 * of darker leaves (all below y .24) so the stand reads as bunched grass at
 * mid/far range without closing the .24-.62 dog band. Each stalk carries a
 * three-kite panicle; High is 138 triangles (12 stems, 18 skirt blades, 8
 * heads), Lite 87 (7 stems, 12 skirt blades, 5 heads).
 */
export function kitStandGeometry(stems = 9, heads = 6, seed = 0x57a4): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  // Tussocks, not a continuous grass carpet: three tight clumps leave lanes
  // between them for the dog's shape to show through. Same stems per clump
  // and same map density, just gathered into natural bunches.
  const centres = clusterCentres(rng, 3, .18);
  const stalk: { x: number; z: number; ox: number; oz: number; y: number }[] = [];
  for (let k = 0; k < stems; k++) {
    const c = centres[k % centres.length];
    const a = rng() * Math.PI * 2, off = rng() * .1;
    const x = c[0] + Math.cos(a) * off, z = c[1] + Math.sin(a) * off;
    const la = Math.atan2(z, x) + (rng() - .5) * 1.05, ox = Math.cos(la), oz = Math.sin(la);
    const lean = .05 + rng() * .2, h = .65 + rng() * .19, w = .0065 + rng() * .0035;
    const side = (rng() - .5) * .1;
    pushBlade(positions, normals, colors, [x, 0, z], ox, oz, side, lean, h, w, tone(.38), tone(.5), tone(.64));
    stalk.push({ x: x + ox * lean - oz * side, z: z + oz * lean + ox * side, ox, oz, y: h });
  }
  // Low tussock skirts: one dark olive/umber rosette per sub-clump, its
  // broader leaves arching low under the dog's topline and stopping short
  // of the open band. High keeps 6 blades a clump, Lite 4.
  const skirt = stems >= 10 ? 6 : 4;
  for (let c = 0; c < centres.length; c++) {
    const centre = centres[c];
    for (let l = 0; l < skirt; l++) {
      const a = l / skirt * Math.PI * 2 + c * 1.1 + (rng() - .5) * .45;
      const ox = Math.cos(a), oz = Math.sin(a), r = .025 + rng() * .095;
      const x = centre[0] + ox * r, z = centre[1] + oz * r;
      const height = .12 + rng() * .095 + (l % 3 === 0 ? .012 : 0);
      const arch = .12 + rng() * .125, width = .036 + rng() * .026;
      pushBlade(positions, normals, colors, [x, .012, z], ox, oz, (rng() - .5) * .2,
        arch, height, width, leafTone(.44), leafTone(.58), leafTone(.76));
    }
  }
  // Panicles sit above the open band: three kite spikelets per stalk-top,
  // lifted and warmed toward pale straw so each sub-clump has a readable
  // head from mid and far range against the darker olive stand base.
  const plumes = Math.min(heads, stalk.length);
  for (let k = 0; k < plumes; k++) {
    const s = stalk[k];
    const base: Point = [s.x, s.y - .04, s.z];
    pushKite(positions, normals, colors, base, s.ox * .03, .21 + rng() * .075, s.oz * .03, .027 + rng() * .007,
      warmTone(1.9 + rng() * .25), warmTone(2.7 + rng() * .3));
    for (const side of [-1, 1]) {
      const reach = side * (.13 + rng() * .075);
      pushKite(positions, normals, colors, base,
        -s.oz * reach + s.ox * (.04 + rng() * .03), .075 + rng() * .05, s.ox * reach + s.oz * (.04 + rng() * .03),
        .023 + rng() * .006, warmTone(1.75), warmTone(2.45));
    }
  }
  const geometry = finish(positions, normals, colors, 'kit-stand');
  geometry.userData.openBand = [.24, .62];
  geometry.userData.stems = stems;
  geometry.userData.heads = plumes;
  geometry.userData.skirt = skirt * centres.length;
  return geometry;
}

/**
 * Cattail slough-margin reeds: broad olive sword leaves arching from a
 * narrow base, with a few chocolate-brown cylindrical seed heads on tall
 * stalks. Distinct brown heads are vertex-tinted so the swale's community
 * colour can stay olive-gold; one instance reads as cattail, not bluestem.
 */
export function cattailStandGeometry(stems = 4, seed = 0xca77): THREE.BufferGeometry {
  const rng = mulberry32(seed), lite = stems <= 3;
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const centres = clusterCentres(rng, 3, .27);
  const stalk: { x: number; z: number; y: number }[] = [];
  for (let k = 0; k < stems; k++) {
    const c = centres[k % centres.length];
    const x = c[0] + (rng() - .5) * .14, z = c[1] + (rng() - .5) * .14;
    const la = rng() * Math.PI * 2, ox = Math.cos(la), oz = Math.sin(la);
    const lean = .05 + rng() * .1, h = .8 + rng() * .14, side = (rng() - .5) * .06;
    pushBlade(positions, normals, colors, [x, 0, z], ox, oz, side, lean, h, .013 + rng() * .004,
      leafTone(.54), leafTone(.72), leafTone(.9));
    stalk.push({ x: x + ox * lean - oz * side, z: z + oz * lean + ox * side, y: h });
  }
  const leaves = lite ? 4 : 6;
  for (let l = 0; l < leaves; l++) {
    const c = centres[l % centres.length];
    const a = rng() * Math.PI * 2, r = .03 + rng() * .2;
    const x = c[0] + Math.cos(a) * r, z = c[1] + Math.sin(a) * r;
    pushBlade(positions, normals, colors, [x, .015, z], Math.cos(a), Math.sin(a), (rng() - .5) * .26,
      .24 + rng() * .26, .58 + rng() * .28, .032 + rng() * .018, leafTone(.52), leafTone(.74), leafTone(.94));
  }
  const spikes = Math.max(1, stems - 1);
  for (let k = 0; k < spikes; k++) {
    const s = stalk[k], r = .036 + rng() * .008, y0 = s.y - .19, y1 = s.y - .005;
    const ring = (y: number): Point[] => [0, 1, 2, 3].map(i => {
      const a = i / 4 * Math.PI * 2 + Math.PI / 4;
      return [s.x + Math.cos(a) * r, y, s.z + Math.sin(a) * r] as Point;
    });
    const bottom = ring(y0), top = ring(y1), lo = warmTone(.78), hi = warmTone(1.08);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      pushQuad(positions, normals, colors, bottom[i], lo, bottom[j], lo, top[j], hi, top[i], hi);
    }
    pushQuad(positions, normals, colors, top[0], hi, top[1], hi, top[2], hi, top[3], hi);
  }
  const geometry = finish(positions, normals, colors, 'cattail-stand');
  geometry.userData.openBand = [.24, .66];
  geometry.userData.stems = stems;
  geometry.userData.heads = spikes;
  return geometry;
}
