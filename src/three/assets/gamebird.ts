import * as THREE from 'three';
import { loft, type Section } from './plumage';
import { ATLAS_H, ATLAS_W, CELLS, paintGamebird, type BodyMap, type CellName, type GamebirdId } from './gamebirdCoats';

/** The birds hunted on the four grounds. One kit builds all of them: a smooth
 * lofted body, wings of real flight feathers that fold at the wrist, a fanning
 * tail and the head's bare parts, over plumage from gamebirdCoats.ts.
 *
 * Model space is the flock's: +Z forward, +Y up, the carry grip at the origin.
 * Spans and shoulders are the ones the flight model was tuned with, so shots,
 * sizes and speeds do not depend on this file. Every pose is a morph target on
 * the same mesh: a bird is a body, two wings and (a pheasant) a tail. */

export type { GamebirdId };
export type GamebirdDetail = 'high' | 'lite';
export interface Gamebird { body: THREE.BufferGeometry; wingL: THREE.BufferGeometry; wingR: THREE.BufferGeometry; tail?: THREE.BufferGeometry; /** Shoulder to wingtip, model metres. */ span: number }

/** Morphs every wing carries, in order; the first is the upstroke's. */
export const WING_MORPHS = ['recovery-fold', 'folded', 'carried-rest'] as const;

interface Bare { z: number; y: number; rz: number; ry: number; bulge: number; color: number }
interface Plan {
  /** Rump to bill: place, half-width, reach up, reach down, height. */
  sections: readonly Section[];
  /** Where the small head and neck feathers begin. */
  head: number;
  eye: { z: number; y: number; r: number; lid: number; iris?: number };
  bill: { z: number; y: number; length: number; w: number; h: number; hook: number; color: number; tip: number };
  bare?: readonly Bare[];
  /** Long neck or ear feathers: how many a side, their length and colour. */
  plumes?: { count: number; z: number; y: number; length: number; width: number; rise: number; color: number };
  shoulder: readonly [number, number, number];
  span: number; chord: number;
  tail: { z: number; y: number; lengths: readonly number[]; width: number; gap: number; closed: number; open: number; centre: number; roof: number; apart?: boolean };
}

const GROUSE: readonly Section[] = [
  [-.114, .003, .003, .003, .008], [-.100, .021, .020, .019, .008], [-.073, .039, .033, .034, .004], [-.030, .0475, .041, .043, .001], [.014, .0465, .042, .046, .002],
  [.046, .038, .035, .040, .009], [.068, .0265, .026, .029, .021], [.086, .0195, .0195, .0205, .032], [.102, .0186, .0192, .0186, .038], [.116, .0172, .0176, .0160, .0395],
  [.127, .0118, .0125, .0110, .038], [.134, .0066, .0070, .0066, .036], [.137, .001, .001, .001, .035]];
const PARTRIDGE: readonly Section[] = [
  [-.104, .003, .003, .003, .008], [-.092, .018, .017, .017, .008], [-.066, .035, .031, .031, .005], [-.030, .0445, .039, .041, .002], [.006, .0450, .041, .045, .002],
  [.036, .0375, .036, .039, .010], [.056, .0275, .028, .030, .022], [.073, .0212, .0225, .0225, .034], [.090, .0205, .0212, .0198, .041], [.104, .0180, .0185, .0162, .042],
  [.114, .0122, .0130, .0112, .040], [.1205, .0068, .0072, .0068, .038], [.123, .001, .001, .001, .037]];
const PHEASANT: readonly Section[] = [
  [-.108, .003, .003, .003, .003], [-.094, .020, .018, .017, .002], [-.064, .0345, .031, .031, .002], [-.032, .0415, .037, .040, .001], [.000, .0425, .038, .044, .001],
  [.028, .0385, .035, .041, .005], [.050, .0300, .029, .032, .012], [.068, .0225, .0225, .0240, .021], [.084, .0182, .0184, .0188, .029], [.100, .0163, .0166, .0164, .0365],
  [.116, .0165, .0168, .0158, .043], [.131, .0178, .0178, .0156, .0475], [.144, .0166, .0164, .0136, .0485], [.155, .0118, .0122, .0100, .0468], [.162, .0066, .0070, .0062, .0448], [.165, .001, .001, .001, .0438]];
const QUAIL: readonly Section[] = [
  [-.098, .003, .003, .003, .004], [-.086, .017, .015, .015, .004], [-.062, .0305, .0275, .029, .002], [-.032, .0378, .0340, .038, .001], [.000, .0382, .0355, .040, .001],
  [.026, .0335, .0325, .0355, .007], [.045, .0258, .0265, .0275, .018], [.060, .0212, .0222, .0222, .030], [.076, .0205, .0212, .0200, .038], [.090, .0190, .0192, .0170, .041],
  [.101, .0138, .0145, .0122, .040], [.108, .0078, .0082, .0076, .038], [.111, .001, .001, .001, .037]];
const scaled = (sections: readonly Section[], width: number, depth: number): Section[] => sections.map(([z, w, u, d, y = 0]) => [z, w * width, u * depth, d * depth, y]);

const COCK: Plan = {
  sections: PHEASANT, head: .062, eye: { z: .1395, y: .0520, r: .0030, lid: 0xc9a13a, iris: 0x8a4c14 },
  bill: { z: .158, y: .0455, length: .021, w: .0058, h: .0062, hook: .006, color: 0xd9cda8, tip: 0xb8a878 },
  bare: [{ z: .1405, y: .0482, rz: .0148, ry: .0112, bulge: .0016, color: 0xb0141a }, { z: .1445, y: .0395, rz: .0072, ry: .0060, bulge: .0014, color: 0x9d1015 }],
  plumes: { count: 2, z: .124, y: .0605, length: .014, width: .0020, rise: .55, color: 0x123f2f },
  shoulder: [.0339, .0168, .03696], span: .158, chord: 1,
  tail: { z: 0, y: 0, lengths: [.262, .236, .190, .146, .110, .084], width: .0092, gap: .0030, closed: .030, open: .125, centre: 1, roof: .55, apart: true },
};
const PLANS: Record<GamebirdId, Plan> = {
  ringneck: COCK,
  'ringneck:hen': {
    ...COCK, sections: scaled(PHEASANT, .92, .94).map(([z, w, u, d, y]) => [z * .96, w, u, d, (y ?? 0) * .94]), head: .060,
    eye: { z: .1335, y: .0480, r: .0030, lid: 0xd9c8a0 }, bill: { ...COCK.bill, z: .1515, y: .0425, length: .018, color: 0xa79a7c, tip: 0x6f6450 }, bare: undefined, plumes: undefined,
    tail: { ...COCK.tail, lengths: [.166, .150, .128, .106, .086, .070], width: .0085 },
  },
  bobwhite: {
    sections: QUAIL, head: .050, eye: { z: .0905, y: .0440, r: .0029, lid: 0x4b3423 },
    bill: { z: .1040, y: .0372, length: .0150, w: .0056, h: .0066, hook: .005, color: 0x4a3f35, tip: 0x241f1a },
    shoulder: [.03, .016, .028], span: .124, chord: .84,
    tail: { z: -.078, y: .006, lengths: [.046, .046, .044, .041, .036], width: .0070, gap: .0032, closed: .045, open: .24, centre: 1, roof: .4 },
  },
  sharptail: {
    sections: GROUSE, head: .064, eye: { z: .1140, y: .0440, r: .0030, lid: 0xcdbb92 },
    bill: { z: .1300, y: .0355, length: .0145, w: .0060, h: .0068, hook: .006, color: 0x5a5042, tip: 0x2f2922 },
    bare: [{ z: .1135, y: .0505, rz: .0062, ry: .0017, bulge: .0011, color: 0xd6a72f }],
    shoulder: [.0354, .01792, .0336], span: .186, chord: 1.05,
    tail: { z: -.088, y: .009, lengths: [.088, .070, .054, .046, .040, .035], width: .0080, gap: .0036, closed: .040, open: .20, centre: 1, roof: .4 },
  },
  'prairie-chicken': {
    sections: scaled(GROUSE, 1.02, 1.03), head: .064, eye: { z: .1140, y: .0440, r: .0030, lid: 0xcdb88a },
    bill: { z: .1300, y: .0355, length: .0145, w: .0062, h: .0070, hook: .006, color: 0x5a4c39, tip: 0x2f2720 },
    bare: [{ z: .1140, y: .0512, rz: .0080, ry: .0021, bulge: .0014, color: 0xd98a24 }],
    plumes: { count: 4, z: .092, y: .040, length: .036, width: .0032, rise: -.10, color: 0x33241a },
    shoulder: [.0354, .01792, .0336], span: .186, chord: 1.05,
    tail: { z: -.086, y: .008, lengths: [.060, .060, .058, .055, .050, .044], width: .0088, gap: .0038, closed: .050, open: .24, centre: 6, roof: .4 },
  },
  hun: {
    sections: PARTRIDGE, head: .054, eye: { z: .1005, y: .0462, r: .0029, lid: 0x8a3a2a },
    bill: { z: .1165, y: .0378, length: .0140, w: .0056, h: .0064, hook: .005, color: 0x9aa09a, tip: 0x6b706b },
    shoulder: [.0366, .01888, .03136], span: .15376, chord: .94,
    tail: { z: -.080, y: .008, lengths: [.056, .056, .055, .053, .049], width: .0076, gap: .0035, closed: .045, open: .22, centre: 1, roof: .4 },
  },
  chukar: {
    sections: scaled(PARTRIDGE, 1.03, 1.03), head: .054, eye: { z: .1005, y: .0468, r: .0029, lid: 0xc0392b },
    bill: { z: .1155, y: .0378, length: .0170, w: .0062, h: .0072, hook: .006, color: 0xb93426, tip: 0x8e2a1f },
    shoulder: [.0348, .01792, .02856], span: .15872, chord: .98,
    tail: { z: -.080, y: .008, lengths: [.060, .060, .059, .057, .053], width: .0078, gap: .0036, closed: .045, open: .22, centre: 1, roof: .4 },
  },
};
export const isGamebird = (id: string): id is GamebirdId => id in PLANS;

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const lerp = THREE.MathUtils.lerp, smooth = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp;

/** The body as a lookup by distance along the bird. */
function bodyMap(plan: Plan): BodyMap {
  const surface = loft(plan.sections, 'z'), z0 = plan.sections[0][0], z1 = plan.sections[plan.sections.length - 1][0], count = 256;
  const table = Array.from({ length: count + 1 }, (_, i) => {
    const z = lerp(z0, z1, i / count), side = surface(0, z).p, y = side.y;
    return { w: side.x, y, up: surface(Math.PI / 2, z).p.y - y, down: y - surface(-Math.PI / 2, z).p.y };
  });
  return { z0, z1, head: plan.head, at: z => table[Math.round(clamp((z - z0) / (z1 - z0), 0, 1) * count)] };
}

/** A mesh in several poses at once: one topology, a position list per pose. */
class Posed {
  readonly pos: number[][]; readonly uv: number[] = []; readonly col: number[] = []; readonly idx: number[] = []; readonly weld: [number, number][] = [];
  constructor(readonly poses: number) { this.pos = Array.from({ length: poses }, () => []); }
  get count(): number { return this.uv.length / 2; }
  vertex(at: readonly THREE.Vector3[], cell: CellName, x: number, y: number, r = 1, g = r, b = r): number {
    for (let p = 0; p < this.poses; p++) { const v = at[p] ?? at[0]; this.pos[p].push(v.x, v.y, v.z); }
    const c = CELLS[cell];
    this.uv.push((c.x + clamp(x * c.w, 1.2, c.w - 1.2)) / ATLAS_W, (c.y + clamp(y * c.h, 1.2, c.h - 1.2)) / ATLAS_H);
    this.col.push(r, g, b);
    return this.count - 1;
  }
  /** A grid of vertices, wound so that rows x columns is the outside. */
  grid(rows: number, cols: number, make: (row: number, col: number) => number, flip = false): number[] {
    const at: number[] = [];
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) at.push(make(r, c));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = at[r * (cols + 1) + c], b = at[r * (cols + 1) + c + 1], d = at[(r + 1) * (cols + 1) + c], e = at[(r + 1) * (cols + 1) + c + 1];
      if (flip) this.idx.push(a, b, d, b, e, d); else this.idx.push(a, d, b, b, d, e);
    }
    return at;
  }
  build(names: readonly string[], mirror = false): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry(), index = this.idx.slice();
    if (mirror) for (let i = 0; i < index.length; i += 3) { const t = index[i + 1]; index[i + 1] = index[i + 2]; index[i + 2] = t; }
    const poses = this.pos.map((list, pose) => {
      const array = new Float32Array(list); if (mirror) for (let i = 0; i < array.length; i += 3) array[i] = -array[i];
      const normals = new Float32Array(array.length), a = V(0, 0, 0), b = V(0, 0, 0), c = V(0, 0, 0);
      for (let i = 0; i < index.length; i += 3) {
        a.fromArray(array, index[i] * 3); b.fromArray(array, index[i + 1] * 3).sub(a); c.fromArray(array, index[i + 2] * 3).sub(a); b.cross(c);
        for (let k = 0; k < 3; k++) { const v = index[i + k] * 3; normals[v] += b.x; normals[v + 1] += b.y; normals[v + 2] += b.z; }
      }
      for (const [i, j] of this.weld) for (let k = 0; k < 3; k++) normals[i * 3 + k] = normals[j * 3 + k] = normals[i * 3 + k] + normals[j * 3 + k];
      for (let i = 0; i < normals.length; i += 3) {
        const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
        // A feather folded to nothing in one pose still needs a sound normal.
        if (length < 1e-14) { normals[i] = mirror ? -1 : 1; normals[i + 1] = normals[i + 2] = 0; } else { normals[i] /= length; normals[i + 1] /= length; normals[i + 2] /= length; }
      }
      const position = new THREE.BufferAttribute(array, 3); position.name = pose ? names[pose - 1] : '';
      return { position, normal: new THREE.BufferAttribute(normals, 3) };
    });
    geometry.setIndex(index);
    geometry.setAttribute('position', poses[0].position); geometry.setAttribute('normal', poses[0].normal);
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (poses.length > 1) { geometry.morphAttributes.position = poses.slice(1).map(p => p.position); geometry.morphAttributes.normal = poses.slice(1).map(p => p.normal); }
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    return geometry;
  }
}

interface Feather { root: THREE.Vector3; dir: THREE.Vector3; up: THREE.Vector3; length: number; bow?: number }
const WIDTHS = { high: [[0, .60], [.30, .92], [.62, 1], [.84, .86], [.95, .52], [1, .10]], lite: [[0, .6], [.55, 1], [.88, .74], [1, .12]] } as const;

/** One flight or tail feather, both faces, in every pose. */
function vane(mesh: Posed, poses: readonly Feather[], half: number, top: CellName, under: CellName, shade: number, detail: GamebirdDetail,
  settle?: (p: THREE.Vector3, pose: number) => void, tint?: THREE.Color): void {
  const rows = WIDTHS[detail], frames = poses.map(f => ({ ...f, across: V(0, 0, 0).crossVectors(f.dir, f.up).normalize() }));
  for (const face of [1, -1]) mesh.grid(rows.length - 1, 2, (r, c) => {
    const side = c - 1, [f, wide] = rows[r];
    const at = frames.map((frame, pose) => {
      const p = frame.root.clone().addScaledVector(frame.dir, frame.length * f).addScaledVector(frame.across, side * half * wide);
      p.addScaledVector(frame.up, -(frame.bow ?? 0) * frame.length * f * f - (side ? half * .10 : 0) - (face < 0 ? .0007 : 0));
      settle?.(p, pose); return p;
    });
    return mesh.vertex(at, face > 0 ? top : under, f, .5 + side * .47, shade * (tint?.r ?? 1), shade * (tint?.g ?? 1), shade * (tint?.b ?? 1));
  }, face > 0);
}

const FAN = [.90, .96, 1, 1.03, 1.05, 1.05, 1.02, .98, .91, .82];
/** The right wing, shoulder at the origin, in its four poses. */
function buildWing(plan: Plan, body: BodyMap, detail: GamebirdDetail): Posed {
  const mesh = new Posed(1 + WING_MORPHS.length), S = plan.span, C = plan.chord, WRIST = .44, HAND = .64, SPLIT = .56;
  const [sx, sy, sz] = plan.shoulder, girth = body.at(0), tall = girth.up / .038;
  const A = V(0, 0, .036 * C), W = V(WRIST * S, .008, .042 * C), H = V(HAND * S, .004, .026 * C);
  const openAngle = (i: number) => lerp(.10, 1.17, Math.pow(i / 9, .9));
  /** Fold the hand by `t`: 0 spread for the downstroke, 1 closed for the upstroke. */
  const hand = (t: number) => {
    const turn = .95 * t, reach = H.clone().sub(W), out = V(reach.x * Math.cos(turn) + reach.z * Math.sin(turn), reach.y + reach.x * Math.sin(turn) * .3, reach.z * Math.cos(turn) - reach.x * Math.sin(turn));
    return { tip: W.clone().add(out), angle: (i: number) => lerp(openAngle(i), lerp(-.10, .22, i / 9), t) };
  };
  const primaryRoot = (i: number, tip: THREE.Vector3, back: number) => W.clone().lerp(tip, (i + .3) / 9.6).add(V(0, .001, -back * (1 - i / 14)));
  let k = Infinity;
  for (let i = 0; i < 10; i++) k = Math.min(k, (S - primaryRoot(i, H, .014 * C).x - .0025) / (Math.sin(openAngle(i)) * FAN[i]));
  k = Math.min(k, .115 * C);

  // --- how each pose lays out the arm, its coverts and its flight feathers
  type Layout = { lead(s: number): THREE.Vector3; chord(s: number): THREE.Vector3; second(i: number): Feather; prime(i: number): Feather; settle?: (p: THREE.Vector3, lift: number) => void };
  const up = V(0, 1, 0), secondLength = (i: number) => (.082 - .004 * Math.abs(i - 3) / 3) * C;
  const spread = (t: number): Layout => {
    const { tip, angle } = hand(t);
    const aim = (a: number, drop = .07) => V(Math.sin(a), -drop, -Math.cos(a)).normalize();
    return {
      lead: s => s < SPLIT ? A.clone().lerp(W, s / SPLIT) : W.clone().lerp(tip, (s - SPLIT) / (1 - SPLIT)),
      chord: s => aim(s < SPLIT ? .10 * s / SPLIT : lerp(.10, angle(9) * .8, Math.pow((s - SPLIT) / (1 - SPLIT), .8)), .02),
      second: i => ({ root: A.clone().lerp(W, (i + .4) / 10).add(V(0, .0022 - i * .00035, -.022 * C)), dir: aim(.02 + i * .009), up, length: secondLength(i), bow: .06 }),
      prime: i => ({ root: primaryRoot(i, tip, .014 * C).add(V(0, -.0018 - i * .00035, 0)), dir: aim(angle(i), .05), up, length: k * FAN[i], bow: .07 }),
    };
  };
  const open = spread(0), upstroke = spread(1);
  // Folded: wrist at the breast, coverts over the flank, the hand tucked under
  // the secondaries with its tips at the rump, all of it lying on the body.
  const flank = (y: number, z: number) => V(0, y * tall - sy, z - sz), out = V(1, 0, 0);
  const toward = (y0: number, z0: number, y1: number, z1: number) => flank(y1, z1).sub(flank(y0, z0)).normalize();
  const wide = girth.w;
  const folded: Layout = {
    lead: s => s < SPLIT ? flank(lerp(.026, -.010, s / SPLIT), .006 + .031 * Math.sin((.16 + .74 * s / SPLIT) * Math.PI)) : flank(lerp(-.010, -.018, (s - SPLIT) / (1 - SPLIT)), lerp(.0156, -.018, (s - SPLIT) / (1 - SPLIT))),
    chord: s => s < SPLIT ? toward(lerp(.027, -.006, s / SPLIT), .03, lerp(.022, -.010, s / SPLIT), -.05) : toward(-.012, .01, lerp(-.010, -.006, s), -.05),
    second: i => ({ root: flank(lerp(.021, -.010, i / 9), lerp(.004, .012, i / 9)), dir: toward(lerp(.021, -.010, i / 9), 0, lerp(.012, -.002, i / 9), -.09), up: out, length: secondLength(i) }),
    prime: i => ({ root: flank(lerp(-.004, -.013, i / 9), -.016), dir: toward(lerp(-.004, -.013, i / 9), 0, lerp(.004, .000, i / 9), -.09), up: out, length: k * FAN[9 - i] * lerp(1, .9, i / 9) }),
    settle: (p, lift) => {
      const at = body.at(p.z + sz), h = p.y + sy - at.y, reach = h > 0 ? at.up : at.down, d = clamp(h / Math.max(reach, .012), -.94, .94);
      p.x = Math.max(at.w, wide * lerp(.62, .30, smooth(-(p.z + sz), .06, .13))) * Math.sqrt(1 - d * d) + lift - sx;
    },
  };
  // Carried: half open and hanging, the way a limp wing falls from the shoulder.
  const limp = spread(.55), o = V(.24, -.80, -.42).normalize(), f = V(.10, -.42, .90), ahead = f.clone().addScaledVector(o, -f.dot(o)).normalize();
  const hang = new THREE.Matrix4().makeBasis(o, V(0, 0, 0).crossVectors(ahead, o), ahead);
  const turned = (feather: Feather): Feather => ({ root: feather.root.applyMatrix4(hang), dir: feather.dir.transformDirection(hang), up: feather.up.clone().transformDirection(hang), length: feather.length, bow: .10 });
  const carried: Layout = { lead: s => limp.lead(s).applyMatrix4(hang), chord: s => limp.chord(s).transformDirection(hang), second: i => turned(limp.second(i)), prime: i => turned(limp.prime(i)) };
  const layouts = [open, upstroke, folded, carried], ups = [up, up, out, up.clone().transformDirection(hang)];

  // --- coverts: a sleeve over the arm, closed along the leading edge
  const cols = detail === 'high' ? 14 : 8, rows = detail === 'high' ? 5 : 3;
  const depth = (s: number) => C * (s < SPLIT ? lerp(.056, .052, s / SPLIT) : lerp(.052, .020, (s - SPLIT) / (1 - SPLIT)));
  for (const face of [1, -1]) mesh.grid(rows, cols, (r, c) => {
    const s = c / cols, d = r / rows, reach = d * depth(s) * (face > 0 ? 1 : .86);
    const at = layouts.map((layout, pose) => {
      const p = layout.lead(s).addScaledVector(layout.chord(s), reach), belly = Math.sin(Math.PI * Math.min(1, d * 1.1)) * (1 - .55 * s);
      if (layout.settle) layout.settle(p, face > 0 ? lerp(.0002, .0034, smooth(d, 0, .35)) + belly * .0014 - (s > SPLIT ? .0018 * smooth(d, 0, .3) : 0) : -.0006);
      else p.addScaledVector(ups[pose], face > 0 ? belly * .0062 + d * .0012 : -belly * .0012 - d * .0026);
      return p;
    });
    return mesh.vertex(at, face > 0 ? 'covert' : 'lining', s, d);
  }, face > 0);
  const flight = (kind: 'second' | 'prime', i: number) => {
    const lifts = kind === 'second' ? .0024 - i * .00012 : .0009 - i * .00005;
    vane(mesh, layouts.map(layout => layout[kind](i)), (kind === 'second' ? .0092 : .0090) * C * (S / .158) ** .5, kind === 'second' ? 'secondary' : 'primary', 'under',
      .93 + ((i * 37) % 11) / 90, detail, (p, pose) => { if (layouts[pose].settle) layouts[pose].settle!(p, lifts); });
  };
  for (let i = 0; i < 10; i++) { flight('second', i); flight('prime', i); }
  return mesh;
}

/** The tail's feathers, closed and fanned. */
function buildTail(mesh: Posed, plan: Plan, detail: GamebirdDetail, fanPose: number): void {
  const t = plan.tail, last = t.lengths.length - 1;
  for (let i = -last; i <= last; i++) {
    const n = Math.abs(i), poses = Array.from({ length: mesh.poses }, (_, pose): Feather => {
      const fan = pose === fanPose, yaw = i * (fan ? t.open : t.closed), roll = (fan ? .12 : t.roof) * i / last;
      return { root: V(i * t.gap * (fan ? 1.2 : 1), t.y - n * (fan ? .0006 : .0016), t.z), dir: V(Math.sin(yaw), -.03, -Math.cos(yaw)).normalize(), up: V(Math.sin(roll), Math.cos(roll), 0), length: t.lengths[n], bow: t.apart ? .035 : .06 };
    });
    vane(mesh, poses, t.width * (1 - n * .02), n < t.centre ? 'tail' : 'tailOuter', n < t.centre && t.apart ? 'tailOuter' : 'tailUnder', 1 - n * .015, detail);
  }
}

function buildBody(plan: Plan, body: BodyMap, detail: GamebirdDetail): THREE.BufferGeometry {
  const apart = !!plan.tail.apart, names = apart ? ['relaxed-neck'] : ['tail-fan', 'carried-rest'];
  const mesh = new Posed(names.length + 1), limpPose = names.length, surface = loft(plan.sections, 'z');
  // The neck of a dead bird hangs from the shoulder; the grip never moves.
  const relax = (p: THREE.Vector3): THREE.Vector3 => {
    const q = p.clone(), amount = apart ? smooth(q.z, .045, .105) : smooth(q.z, .040, .105), pivotY = apart ? .015 : .012, pivotZ = apart ? .055 : .052;
    const a = amount * (apart ? 1.2 : 1.0), y = q.y - pivotY, z = q.z - pivotZ;
    if (amount > 0) q.set(q.x, pivotY + y * Math.cos(a) - z * Math.sin(a), pivotZ + y * Math.sin(a) + z * Math.cos(a));
    if (!apart && q.z < -.078) q.y -= (-q.z - .078) * .24;
    return q;
  };
  const poses = (p: THREE.Vector3) => { const out = Array.from({ length: mesh.poses }, () => p); out[limpPose] = relax(p); return out; };
  const around = detail === 'high' ? 26 : 16, along = detail === 'high' ? 34 : 20;
  const skin = mesh.grid(along, around, (r, c) => {
    const z = lerp(body.z0, body.z1, r / along), p = surface(-Math.PI / 2 + c / around * Math.PI * 2, z).p;
    return mesh.vertex(poses(p), 'body', c / around, r / along);
  }, true);
  for (let r = 0; r <= along; r++) mesh.weld.push([skin[r * (around + 1)], skin[r * (around + 1) + around]]);

  const tint = new THREE.Color();
  /** Bare skin laid over the face, following the head's own curve. */
  const patch = (side: number, spot: Bare, dark = .82) => {
    tint.setHex(spot.color); const rings = 2, segments = detail === 'high' ? 18 : 10;
    mesh.grid(rings, segments, (r, c) => {
      const f = 1 - r / rings, a = -side * c / segments * Math.PI * 2, z = spot.z + Math.cos(a) * spot.rz * f, y = spot.y + Math.sin(a) * spot.ry * f;
      const at = body.at(z), h = y - at.y, d = clamp(h / (h > 0 ? at.up : at.down), -.985, .985), x = at.w * Math.sqrt(1 - d * d) + (r ? spot.bulge * (1 - f * f * .55) : .0002);
      const k = r ? 1 : dark; return mesh.vertex(poses(V(side * x, y, z)), 'plain', .5, .5, tint.r * k, tint.g * k, tint.b * k);
    }, true);
  };
  const ball = (centre: THREE.Vector3, radius: number, color: number, rings: number, segments: number) => {
    tint.setHex(color); mesh.grid(rings, segments, (r, c) => {
      const lat = r / rings * Math.PI, lon = c / segments * Math.PI * 2;
      return mesh.vertex(poses(V(Math.sin(lat) * Math.cos(lon), Math.cos(lat), Math.sin(lat) * Math.sin(lon)).multiplyScalar(radius).add(centre)), 'plain', .5, .5, tint.r, tint.g, tint.b);
    }, true);
  };
  for (const side of [1, -1]) {
    for (const spot of plan.bare ?? []) patch(side, spot);
    const { z, y, r, lid, iris } = plan.eye, at = body.at(z), h = y - at.y, x = at.w * Math.sqrt(1 - clamp(h / (h > 0 ? at.up : at.down), -.98, .98) ** 2), proud = plan.bare?.[0] && plan.bare[0].ry > .008 ? .0015 : 0;
    patch(side, { z, y, rz: r * 1.42, ry: r * 1.30, bulge: .0005 + proud, color: lid }, .7);
    ball(V(side * (x + proud - r * .38), y, z), r, iris ?? 0x2a1a10, 5, 8);
    if (iris) ball(V(side * (x + proud + r * .22), y, z), r * .56, 0x0d0a08, 4, 8);
    ball(V(side * (x + proud + r * .42), y + r * .42, z + r * .34), r * .20, 0xffffff, 2, 4);
    const plumes = plan.plumes;
    if (plumes) for (let i = 0; i < plumes.count; i++) {
      const spread = i / Math.max(1, plumes.count - 1), root = V(side * (body.at(plumes.z).w * (plumes.rise > 0 ? .5 : .92) + i * .0004), plumes.y - spread * (plumes.rise > 0 ? 0 : .012), plumes.z - spread * .003);
      const dir = V(side * (.30 - spread * .1), plumes.rise - spread * .25, -1).normalize(), flat = V(side, .5, 0).normalize();
      const base: Feather = { root, dir, up: flat, length: plumes.length * (1 - spread * .25) }, all: Feather[] = Array.from({ length: mesh.poses }, () => base);
      const from = relax(root); all[limpPose] = { ...base, root: from, dir: relax(root.clone().addScaledVector(dir, base.length)).sub(from).normalize() };
      vane(mesh, all, plumes.width, 'plain', 'plain', 1, detail, undefined, new THREE.Color(plumes.color));
    }
  }
  // The bill: a short decurved cone, dark along the gape.
  const b = plan.bill, base = new THREE.Color(b.color), tip = new THREE.Color(b.tip), long = 4, round = detail === 'high' ? 10 : 6;
  mesh.grid(long, round, (r, c) => {
    const f = r / long, a = -Math.PI / 2 + c / round * Math.PI * 2, size = Math.pow(1 - f, .62), gape = 1 - .45 * Math.max(0, 1 - Math.abs(Math.sin(a) + .30) * 3.2);
    tint.copy(base).lerp(tip, f * f);
    return mesh.vertex(poses(V(Math.cos(a) * b.w * size, b.y + Math.sin(a) * b.h * size * (Math.sin(a) < 0 ? .72 : 1) - b.hook * f * f, b.z - .004 + (b.length + .004) * f)), 'plain', .5, .5, tint.r * gape, tint.g * gape, tint.b * gape);
  }, true);
  if (!apart) {
    const first = mesh.count; buildTail(mesh, plan, detail, 1);
    // A limp tail droops behind the grip with the rump.
    const limp = mesh.pos[limpPose], p = V(0, 0, 0);
    for (let i = first; i < mesh.count; i++) relax(p.fromArray(mesh.pos[0], i * 3)).toArray(limp, i * 3);
  }
  return mesh.build(names);
}

/** Build one bird. Pure geometry: call `gamebirdTexture` for its plumage. */
export function buildGamebird(id: GamebirdId, detail: GamebirdDetail = 'high'): Gamebird {
  const plan = PLANS[id], map = bodyMap(plan), wing = buildWing(plan, map, detail);
  const bird: Gamebird = { body: buildBody(plan, map, detail), wingR: wing.build(WING_MORPHS), wingL: wing.build(WING_MORPHS, true), span: plan.span };
  if (plan.tail.apart) { const tail = new Posed(2); buildTail(tail, plan, detail, 1); bird.tail = tail.build(['fan']); }
  for (const geometry of [bird.body, bird.wingL, bird.wingR, bird.tail]) if (geometry) geometry.userData.species = id;
  return bird;
}

/** The bird's painted plumage. */
export function gamebirdTexture(id: GamebirdId, detail: GamebirdDetail = 'high'): THREE.DataTexture {
  const { data, width, height } = paintGamebird(id, bodyMap(PLANS[id]), detail === 'high' ? 1 : .5);
  const texture = new THREE.DataTexture(data, width, height);
  texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 4; texture.needsUpdate = true; texture.name = `Plumage ${id}`;
  return texture;
}
