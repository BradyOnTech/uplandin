import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GloveSet } from './gloves';
import { finishMaterial, type GripBands } from './gunFinish';
import { DOUBLE_EJECT_S, doubleLoading, SHOTGUN_CYCLE, TUBE_LOADING } from '../shotgunActionTiming';

/** Low-poly sporting shotgun viewmodels with one shared field sight line.
 * Metres, +Y up, muzzle down -Z. Cosmetic parts never own ammunition or input.
 */
export interface SportingShotgun {
  root: THREE.Group;
  /** Rig-local bead position, used to verify the camera's actual sight line. */
  bead: THREE.Vector3;
  /** Cosmetic action clock starts on the shot, independently of frame rate. */
  fire(): void;
  update(reloadElapsed: number, reloadDuration: number, missingShells: number, recoil: number, dt: number, plan?: ReloadPlan): void;
  /** Safety catch: 0 is on (safe), 1 is off (ready to fire). */
  setSafety(off: number): void;
  /**
   * Where a fired hull leaves the action, in the gun's own space for its
   * current pose: the ejection port for a repeater, or a fired chamber's
   * mouth for a double. `outward` is the direction the hull is thrown.
   */
  ejection(index: number, out: HullExit): HullExit;
  /**
   * Take the support hand off the gun to hold something (taking a bird from
   * the dog): `pose` places the hand's grip in the gun's own space. Null
   * returns it to the forend.
   */
  holdHand(pose: { position: THREE.Vector3; quaternion: THREE.Quaternion; open?: boolean } | null): void;
  /** Put the sculpted gloves on (gloves.ts); the plain hands stay otherwise. */
  wearGloves(gloves: GloveSet): void;
  /** Where the support hand grips, in its own space: the forend's axis. */
  readonly handGrip: THREE.Vector3;
  dispose(): void;
}

export type ChamberState = 'fired' | 'loaded' | 'empty';
/** What a reload does, when it is not simply "replace every missing shell". */
export interface ReloadPlan {
  /** A double's barrels in firing order as the action opens. */
  chambers?: readonly ChamberState[];
  /** Rounds this reload inserts; a reload cut short by a flush inserts fewer. */
  loading?: number;
}
export interface HullExit { position: THREE.Vector3; quaternion: THREE.Quaternion; outward: THREE.Vector3 }

/**
 * Bore centres in firing order, in the gun's own space. The 686 fires its
 * under barrel first; a side-by-side's first (front) trigger fires the right
 * barrel. The open choke is in the first barrel of both doubles.
 */
export function sportingBores(action: SportingAction): { x: number; y: number }[] {
  return action === 'side-by-side' ? [{ x: .0124, y: .007 }, { x: -.0124, y: .007 }]
    : action === 'over-under' ? [{ x: 0, y: -.0185 }, { x: 0, y: .007 }] : [{ x: 0, y: .007 }];
}

type V3 = readonly [number, number, number];
type Ring = { z: number; y: number; width: number; height: number; x?: number };

/** How much rounder this gun is built than the plain one. Set by every build. */
let roundness = 1;

/** The same profile with rings between its rings: a comb or a sleeve curves
 * where the plain one bends. */
function eased(sections: readonly Ring[], steps: number): Ring[] {
  const out: Ring[] = [], at = (i: number) => sections[Math.min(sections.length - 1, Math.max(0, i))];
  const tangent = (i: number, key: 'y' | 'width' | 'height' | 'x') => {
    const a = at(i - 1), b = at(i), c = at(i + 1), v = (r: Ring) => r[key] ?? 0;
    const left = (v(b) - v(a)) / ((b.z - a.z) || 1), right = (v(c) - v(b)) / ((c.z - b.z) || 1);
    // Flat where the profile turns, so no ring overshoots the drawn one.
    if (i <= 0) return right; if (i >= sections.length - 1) return left;
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  };
  for (let i = 0; i < sections.length - 1; i++) for (let k = 0; k < steps; k++) {
    const a = sections[i], b = sections[i + 1], t = k / steps, span = b.z - a.z;
    const h0 = 2 * t ** 3 - 3 * t * t + 1, h1 = t ** 3 - 2 * t * t + t, h2 = 3 * t * t - 2 * t ** 3, h3 = t ** 3 - t * t;
    const value = (key: 'y' | 'width' | 'height' | 'x') => h0 * (a[key] ?? 0) + h1 * span * tangent(i, key) + h2 * (b[key] ?? 0) + h3 * span * tangent(i + 1, key);
    out.push({ z: a.z + span * t, y: value('y'), width: value('width'), height: value('height'), x: value('x') });
  }
  out.push(sections[sections.length - 1]);
  return out;
}

/** Rounded section lofts retain deliberate broad planes with bevel-like edges. */
function loft(profile: readonly Ring[], sides = 12, square = false, curved = false): THREE.BufferGeometry {
  const fine = roundness > 1, sections = fine && curved ? eased(profile, 6) : profile;
  sides *= roundness;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const section of sections) {
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      const shape = square ? 0.44 : 1;
      positions.push((section.x ?? 0) + Math.sign(c) * Math.abs(c) ** shape * section.width,
        section.y + Math.sign(s) * Math.abs(s) ** shape * section.height, section.z);
    }
  }
  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      indices.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }
  for (const end of [0, sections.length - 1]) {
    const section = sections[end];
    // A finely built end keeps its own ring, so its edge stays crisp.
    const ring = fine ? positions.length / 3 : end * sides;
    if (fine) positions.push(...positions.slice(end * sides * 3, (end + 1) * sides * 3));
    const center = positions.length / 3;
    positions.push(section.x ?? 0, section.y, section.z);
    for (let j = 0; j < sides; j++) {
      const a = ring + j, b = ring + (j + 1) % sides;
      indices.push(...(end === 0 ? [center, b, a] : [center, a, b]));
    }
  }
  if (sections.at(-1)!.z < sections[0].z) {
    for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Curved, tapered finger/guard paths, with one consistent orientation. */
function tube(points: readonly V3[], radii: readonly number[], sides = 8): THREE.BufferGeometry {
  sides *= roundness;
  if (roundness > 1) {
    const curve = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point))), count = (points.length - 1) * 5;
    const at = Array.from({ length: count + 1 }, (_, i) => i / count);
    radii = at.map(t => { const k = t * (radii.length - 1), i = Math.min(radii.length - 2, Math.floor(k)); return THREE.MathUtils.lerp(radii[i], radii[i + 1], k - i); });
    points = at.map(t => curve.getPoint(t).toArray() as V3);
  }
  const p = points.map((point) => new THREE.Vector3(...point));
  const vertices: number[] = [], indices: number[] = [];
  const tangent = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < p.length; i++) {
    tangent.subVectors(p[Math.min(i + 1, p.length - 1)], p[Math.max(0, i - 1)]).normalize();
    u.crossVectors(tangent, Math.abs(tangent.z) < .9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)).normalize();
    w.crossVectors(tangent, u).normalize();
    for (let j = 0; j < sides; j++) {
      const a = j / sides * Math.PI * 2;
      vertices.push(p[i].x + radii[i] * (u.x * Math.cos(a) + w.x * Math.sin(a)),
        p[i].y + radii[i] * (u.y * Math.cos(a) + w.y * Math.sin(a)),
        p[i].z + radii[i] * (u.z * Math.cos(a) + w.z * Math.sin(a)));
      if (i < p.length - 1) {
        const k = i * sides + j, next = i * sides + (j + 1) % sides;
        indices.push(k, next, next + sides, k, next + sides, k + sides);
      }
    }
  }
  for (const i of [0, p.length - 1]) {
    const center = vertices.length / 3; vertices.push(p[i].x, p[i].y, p[i].z);
    for (let j = 0; j < sides; j++) indices.push(center, i * sides + j, i * sides + (j + 1) % sides);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

type GeometryTint = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => readonly [number, number, number];

/** Bake subtle procedural finish variation into vertex colour, at setup only.
 * No texture, extra material or per-frame work is introduced. */
function applyGeometryTint(geometry: THREE.BufferGeometry, tint: GeometryTint): void {
  const position = geometry.getAttribute('position');
  if (!position) return;
  const normal = geometry.getAttribute('normal');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const c = tint(position.getX(i), position.getY(i), position.getZ(i),
      normal?.getX(i) ?? 0, normal?.getY(i) ?? 0, normal?.getZ(i) ?? 0);
    colors[i * 3] = c[0]; colors[i * 3 + 1] = c[1]; colors[i * 3 + 2] = c[2];
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function tinted<T extends THREE.BufferGeometry>(geometry: T, tint: GeometryTint): T {
  geometry.userData.tint = tint;
  return geometry;
}

// Actual linear colours for the single vertex-coloured glove/trim material.
const LEATHER_BASE = new THREE.Color(0x947954);
const LEATHER_LIGHT = new THREE.Color(0xab8e63);
const LEATHER_DARK = new THREE.Color(0x665238);
const TRIM_DARK = new THREE.Color(0x453727);
const GLOVE_TINT: GeometryTint = (x, y, z, _nx, ny) => {
  const nap = Math.sin(x * 260 + y * 205 + z * 235) * .5 + .5;
  const wear = Math.sin(z * 118 - x * 72 + y * 86) * .5 + .5;
  const light = .84 + .12 * nap + .08 * wear + .12 * Math.max(0, ny) - .08 * Math.max(0, -ny);
  const base = light > .94 ? LEATHER_LIGHT : LEATHER_BASE;
  const blend = THREE.MathUtils.clamp((light - .9) * 2.5, 0, 1);
  return [
    THREE.MathUtils.lerp(base.r, LEATHER_LIGHT.r, blend) * light,
    THREE.MathUtils.lerp(base.g, LEATHER_LIGHT.g, blend) * light,
    THREE.MathUtils.lerp(base.b, LEATHER_LIGHT.b, blend) * light,
  ];
};
const TRIM_TINT: GeometryTint = (x, y, z, _nx, ny) => {
  const stitch = Math.sin(x * 320 + z * 280 + y * 190) * .5 + .5;
  const k = .78 + .22 * stitch + .08 * Math.max(0, ny);
  return [TRIM_DARK.r * k, TRIM_DARK.g * k, TRIM_DARK.b * k];
};
const DARK_LEATHER_TINT: GeometryTint = (x, y, z, _nx, ny) => {
  const grain = Math.sin(x * 290 + z * 240 + y * 180) * .5 + .5;
  const k = .82 + .16 * grain + .1 * Math.max(0, ny);
  return [LEATHER_DARK.r * k, LEATHER_DARK.g * k, LEATHER_DARK.b * k];
};
// Multipliers over the material's own albedo.
const WOOD_TINT: GeometryTint = (x, y, z, _nx, ny, nz) => {
  const figure = Math.sin(z * 43 + x * 94 + y * 46 + Math.sin(z * 15) * 1.15);
  const fine = Math.sin(z * 168 - y * 82 + x * 62);
  const k = .9 + .095 * figure + .028 * fine + .055 * Math.max(0, ny) + .018 * Math.max(0, nz) - .02 * Math.max(0, -ny);
  return [k * 1.025, k, k * .955];
};
const METAL_TINT: GeometryTint = (x, y, z, nx, ny) => {
  const patina = Math.sin(z * 72 + x * 150 + y * 90) * .5 + .5;
  const edge = Math.max(0, Math.abs(ny) * .55 + Math.abs(nx) * .45);
  const k = .9 + .075 * patina + .055 * edge;
  return [k * .98, k, k * 1.025];
};
const CLOTH_TINT: GeometryTint = (x, y, z, _nx, ny) => {
  const weave = (Math.sin(x * 290 + z * 240) * Math.sin(y * 260 + z * 310)) * .5 + .5;
  const fold = .5 + .5 * Math.sin(z * 48 + x * 20 + y * 18);
  const k = .82 + .16 * weave + .06 * fold + .1 * Math.max(0, ny) - .07 * Math.max(0, -ny);
  return [k, k, k];
};

class Batch {
  private groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(geometry: THREE.BufferGeometry, material: THREE.Material, position?: V3, rotation?: V3): void {
    if (rotation) geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation)));
    if (position) geometry.translate(...position);
    const tint = (geometry.userData.tint ?? (material.userData as { tint?: GeometryTint }).tint) as GeometryTint | undefined;
    if (tint) applyGeometryTint(geometry, tint);
    const list = this.groups.get(material) ?? [];
    list.push(geometry); this.groups.set(material, list);
  }
  box(size: V3, at: V3, material: THREE.Material): void { this.add(new THREE.BoxGeometry(...size), material, at); }
  cylinder(radius: number, length: number, at: V3, material: THREE.Material, sides = 12): void {
    this.add(new THREE.CylinderGeometry(radius, radius, length, sides * roundness, 1), material, at, [Math.PI / 2, 0, 0]);
  }
  sphere(scale: V3, at: V3, material: THREE.Material): void {
    this.add(new THREE.SphereGeometry(1, 10 * roundness, 6 * roundness).scale(...scale), material, at);
  }
  build(name: string): THREE.Group {
    const group = new THREE.Group(); group.name = name;
    for (const [material, geometries] of this.groups) {
      // Match attributes: these materials deliberately use no texture UVs.
      for (const geometry of geometries) geometry.deleteAttribute('uv');
      const geometry = mergeGeometries(geometries, false)!;
      geometries.forEach((source) => source.dispose());
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
      group.add(mesh);
    }
    return group;
  }
}

export type SportingAction = 'pump' | 'semi-auto' | 'over-under' | 'side-by-side';

/** Where each gun is checkered: the wrist and the forend, along its length. */
const CHECKERING: Record<SportingAction, GripBands> = {
  // The pump's forend is ribbed, not checkered.
  pump: { stock: [.092, .168], fore: [1, 1] }, 'semi-auto': { stock: [.092, .168], fore: [-.335, -.185] },
  'over-under': { stock: [.108, .186], fore: [-.300, -.160] }, 'side-by-side': { stock: [.078, .168], fore: [-.300, -.165] },
};

/** Cloth over an arm: rumples gathered at the bends, not a smooth cone. */
function rumple(geometry: THREE.BufferGeometry, length: number): void {
  const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i) * length, around = Math.atan2(y, x);
    const gather = .55 + .45 * Math.sin(z * 11 + 1.2);
    const fold = Math.sin(z * 92 + Math.sin(around + .4) * 2.4 + Math.sin(z * 31) * 1.7) * .0032 * gather + Math.sin(z * 41 - around * 2) * .0024;
    p.setXYZ(i, x + n.getX(i) * fold, y + n.getY(i) * fold, p.getZ(i));
  }
  geometry.computeVertexNormals();
}

export function createSportingShotgun(action: SportingAction, options: { hands?: boolean; fine?: boolean } = {}): SportingShotgun {
  const fine = options.fine === true;
  roundness = fine ? 3 : 1;
  const double = action === 'over-under' || action === 'side-by-side';
  const sideBySide = action === 'side-by-side';
  const hands = options.hands !== false;
  const root = new THREE.Group(); root.name = {
    pump: 'Sporting pump', 'semi-auto': 'Sporting semiautomatic',
    'over-under': 'Sporting over/under', 'side-by-side': 'Sporting side-by-side',
  }[action];
  const materials = {
    steel: new THREE.MeshStandardMaterial({ name: 'Blued steel', color: 0x2c353a, metalness: .42, roughness: .4, flatShading: false, vertexColors: true }),
    edge: new THREE.MeshStandardMaterial({ name: 'Worn steel edge', color: 0x4c5659, metalness: .5, roughness: .34, flatShading: false, vertexColors: true }),
    black: new THREE.MeshStandardMaterial({ color: 0x141a1b, metalness: .2, roughness: .64, flatShading: false }),
    wood: new THREE.MeshStandardMaterial({ name: 'Walnut', color: sideBySide ? 0x4a2c22 : 0x6b4531,
      roughness: sideBySide ? .42 : .5, metalness: 0, flatShading: false, vertexColors: true }),
    grain: new THREE.MeshStandardMaterial({ name: 'Walnut grain', color: sideBySide ? 0x2b1813 : 0x3a2218,
      roughness: sideBySide ? .56 : .62, metalness: 0, flatShading: false }),
    // One vertex-coloured material carries leather, reinforcement and stitch
    // tones, keeping both hand groups to one draw each.
    glove: new THREE.MeshStandardMaterial({ name: 'Glove leather and trim', color: 0xffffff, roughness: .8, metalness: 0,
      flatShading: false, vertexColors: true }),
    cuff: new THREE.MeshStandardMaterial({ name: 'Canvas cuff', color: 0x414b3d, roughness: .94, metalness: 0,
      flatShading: false, vertexColors: true }),
    brass: new THREE.MeshStandardMaterial({ color: 0xd0ac59, metalness: .58, roughness: .34 }),
    shell: new THREE.MeshStandardMaterial({ color: 0xab3b2e, roughness: .5 }),
    // The safety catch: one small painted part (blued steel, a red band).
    safety: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .25, roughness: .6, flatShading: true }),
    ...(double ? { receiver: new THREE.MeshStandardMaterial({ name: 'Silver action',
      color: sideBySide ? 0x9da49e : 0xbcc3be, metalness: .46, roughness: .34, flatShading: false, vertexColors: true,
    }) } : {}),
  };
  (materials.steel.userData as { tint?: GeometryTint }).tint = METAL_TINT;
  (materials.edge.userData as { tint?: GeometryTint }).tint = METAL_TINT;
  (materials.wood.userData as { tint?: GeometryTint }).tint = WOOD_TINT;
  (materials.glove.userData as { tint?: GeometryTint }).tint = GLOVE_TINT;
  (materials.cuff.userData as { tint?: GeometryTint }).tint = CLOTH_TINT;
  if (materials.receiver) (materials.receiver.userData as { tint?: GeometryTint }).tint = METAL_TINT;
  if (fine) for (const material of Object.values(materials)) finishMaterial(material, CHECKERING[action]);
  const actionMetal = materials.receiver ?? materials.edge;
  const b = new Batch();
  const barrelBatch = double ? new Batch() : b;
  const bores = sportingBores(action);
  const muzzleBatch = new Batch();
  for (const bore of bores) {
    barrelBatch.cylinder(.0118, .65, [bore.x, bore.y, -.448], materials.steel, 14);
    (double ? muzzleBatch : b).cylinder(.0086, .0015, [bore.x, bore.y, -.774], materials.black, 14);
    barrelBatch.cylinder(.0123, .009, [bore.x, bore.y, -.769], materials.edge, 14);
    if (double) barrelBatch.cylinder(.0092, .0015, [bore.x, bore.y, -.12275], materials.black, 14);
  }
  if (!double) {
    b.cylinder(.010, .27, [0, -.022, -.275], materials.steel);
    b.cylinder(.013, .011, [0, -.022, -.413], materials.black);
  }
  // The paired barrels share a restrained rib; the bead remains on the
  // same local sight line for every action and the same gameplay camera.
  // The Venus carries a solid center rib between its parallel barrels;
  // the Silver Pigeon's ventilated rib remains above the stacked pair.
  barrelBatch.box([sideBySide ? .007 : .0045, sideBySide ? .021 : .0028, .635], [0, sideBySide ? .0169 : .026, -.455], materials.steel);
  if (!sideBySide) for (let i = 0; i < 7; i++) barrelBatch.box([.004, .007, .008], [0, .021, -.17 - i * .088], materials.steel);
  const bead = new THREE.Vector3(0, .030, -.766);
  barrelBatch.sphere([.0025, .0025, .0025], [bead.x, bead.y, bead.z], materials.brass);
  // The A5's flat elevated sight plane ends in a square rear step above
  // the wrist; it is a humpback profile, not a rounded autoloader shoulder.
  const receiverProfile: Ring[] = sideBySide ? [
    { z: .059, y: -.006, width: .016, height: .019 },
    { z: .018, y: -.005, width: .0265, height: .025 },
    { z: -.066, y: -.005, width: .027, height: .025 },
    { z: -.105, y: -.006, width: .0255, height: .023 },
    { z: -.132, y: -.009, width: .023, height: .020 },
  ] : double ? [
    { z: .059, y: -.004, width: .017, height: .022 },
    { z: .023, y: -.007, width: .021, height: .032 },
    { z: -.090, y: -.007, width: .021, height: .032 },
    { z: -.117, y: -.007, width: .020, height: .030 },
    { z: -.132, y: -.011, width: .018, height: .025 },
  ] : action === 'semi-auto' ? [
    { z: .073, y: -.004, width: .020, height: .023 },
    { z: .070, y: .010, width: .024, height: .040 },
    { z: -.088, y: .010, width: .024, height: .040 },
    { z: -.127, y: .0005, width: .023, height: .0305 },
    { z: -.154, y: .001, width: .019, height: .027 },
  ] : [
    { z: .075, y: -.001, width: .020, height: .021 },
    { z: .045, y: .002, width: .023, height: .026 },
    { z: -.100, y: .002, width: .024, height: .026 },
    { z: -.130, y: .003, width: .019, height: .020 },
  ];
  b.add(loft(receiverProfile, 12, !sideBySide), double ? actionMetal : materials.steel);
  if (!double) {
  b.box([.002, .019, .078], [.0245, .006, -.037], materials.black);
  b.box([.028, .0015, .061], [0, -.0255, -.015], materials.black);
  b.box([.018, .001, .048], [0, -.0266, -.014], materials.edge);
  // Machined port lips, a thin left-flank rib and a cross-pin give the flat
  // receiver faces a readable edge under field light without a new draw.
  b.box([.0012, .0088, .082], [-.0241, .0046, -.025], materials.edge);
  b.add(new THREE.CylinderGeometry(.0023, .0023, .0015, 8), materials.edge,
    [-.0236, .0015, -.059], [0, 0, Math.PI / 2]);
  b.box([.0013, .017, .003], [.0252, .006, .0035], materials.edge);
  b.box([.0013, .017, .003], [.0252, .006, -.0775], materials.edge);
  const bandZ = action === 'pump' ? -.379 : -.397;
  b.cylinder(.013, .012, [0, .007, bandZ], materials.edge, 12);
  b.cylinder(.0114, .012, [0, -.022, bandZ], materials.edge, 10);
  b.box([.005, .012, .011], [0, -.0077, bandZ], materials.edge);
  } else {
    // Rounded action knuckles replace the old rectangular cheek blocks.
    // The shallow Venus is a round-body boxlock; the 686 has a narrow,
    // deeper silver action wrapped around the lower barrel's hinge.
    b.add(loft(sideBySide ? [
      { z: -.105, y: -.018, width: .023, height: .012 },
      { z: -.129, y: -.017, width: .023, height: .010 },
      { z: -.151, y: -.016, width: .021, height: .008 },
      { z: -.164, y: -.014, width: .018, height: .006 },
    ] : [
      { z: -.110, y: -.026, width: .017, height: .013 },
      { z: -.144, y: -.030, width: .019, height: .013 },
      { z: -.160, y: -.032, width: .015, height: .008 },
    ], 12), actionMetal);
    for (const side of [-1, 1]) {
      b.add(new THREE.CylinderGeometry(sideBySide ? .0048 : .007, sideBySide ? .0048 : .007, .0015, 10), materials.edge,
        [side * (sideBySide ? .0225 : .0185), sideBySide ? -.020 : -.029, sideBySide ? -.129 : -.143], [0, 0, Math.PI / 2]);
      // Restrained scroll-shaped cuts catch light at rack distance without
      // a photorealistic texture or a dark rectangular imitation sideplate.
      const onAction = (y: number, z: number): V3 => {
        const i = receiverProfile.findIndex((ring, index) => index > 0 && ring.z <= z);
        const a = receiverProfile[Math.max(0, i - 1)], c = receiverProfile[Math.max(1, i)];
        const t = THREE.MathUtils.clamp((z - a.z) / (c.z - a.z), 0, 1);
        const width = THREE.MathUtils.lerp(a.width, c.width, t);
        const height = THREE.MathUtils.lerp(a.height, c.height, t);
        const normalizedY = Math.abs((y - THREE.MathUtils.lerp(a.y, c.y, t)) / height);
        const power = sideBySide ? 1 : .44;
        // Follow the actual twelve-sided loft face rather than an ellipse
        // approximation, so the engraving cannot float over a rounded cheek.
        const ys = [0, .5 ** power, (Math.sqrt(3) / 2) ** power, 1];
        const xs = [1, (Math.sqrt(3) / 2) ** power, .5 ** power, 0];
        let face = 0;
        while (face < 2 && normalizedY > ys[face + 1]) face++;
        const x = width * THREE.MathUtils.lerp(xs[face], xs[face + 1],
          THREE.MathUtils.clamp((normalizedY - ys[face]) / (ys[face + 1] - ys[face]), 0, 1));
        return [side * (x + .00012), y, z];
      };
      if (!fine) for (const z of [-.019, -.066]) b.add(tube([
        onAction(-.003, z + .012), onAction(.000, z + .005), onAction(-.004, z - .006),
        onAction(-.012, z - .008), onAction(-.015, z), onAction(-.010, z + .004),
      ], [.00042, .00045, .00042, .00038, .00038, .0003], 4), materials.edge);
      // A fine lower border frames the action cheeks and turns with the loft.
      if (!fine) b.add(tube([
        onAction(-.018, .006), onAction(-.022, -.026), onAction(-.024, -.072), onAction(-.022, -.102),
      ], [.00036, .00042, .00042, .00034], 4), materials.edge);
    }
  }
  // Walnut joins the action with a slim wrist and a dropped comb.
  const stockProfile: Ring[] = sideBySide ? [
    { z: .052, y: -.006, width: .0175, height: .019 },
    { z: .084, y: -.012, width: .0145, height: .017 },
    { z: .132, y: -.021, width: .016, height: .017 },
    { z: .171, y: -.027, width: .018, height: .020 },
    { z: .204, y: -.021, width: .022, height: .032 },
    { z: .228, y: -.026, width: .024, height: .039 },
    { z: .320, y: -.046, width: .026, height: .049 },
    { z: .408, y: -.063, width: .026, height: .060 },
    { z: .449, y: -.067, width: .0245, height: .058 },
  ] : [
    { z: .052, y: -.004, width: .019, height: .020 },
    { z: .085, y: -.014, width: .017, height: .023 },
    { z: .125, y: -.033, width: .019, height: .026 },
    { z: .165, y: -.034, width: .023, height: .030 },
    { z: .26, y: -.041, width: .025, height: .041 },
    { z: .42, y: -.065, width: .025, height: .062 },
    { z: .447, y: -.066, width: .025, height: .061 },
  ];
  b.add(loft(stockProfile, 12, false, true), materials.wood);
  if (action === 'over-under') {
    // The field 686's swept pistol grip drops behind the trigger hand;
    // the Venus keeps an uninterrupted English wrist instead.
    b.add(loft([
      { z: .123, y: -.043, width: .017, height: .012 },
      { z: .148, y: -.063, width: .021, height: .033 },
      { z: .169, y: -.065, width: .0215, height: .029 },
      { z: .190, y: -.047, width: .022, height: .018 },
    ], 12, false, true), materials.wood);
    if (!fine) for (const side of [-1, 1]) b.add(tube([
      [side * .0191, -.046, .138], [side * .0211, -.057, .155],
      [side * .0214, -.064, .174], [side * .0210, -.053, .188],
    ], [.00045, .00055, .0005, .00038], 4), materials.grain);
  }
  b.add(loft(sideBySide ? [
    { z: .448, y: -.067, width: .025, height: .059 },
    { z: .459, y: -.067, width: .025, height: .059 },
  ] : [{ z: .446, y: -.066, width: .026, height: .063 }, { z: .459, y: -.066, width: .026, height: .062 }], 12), materials.black);
  const foreBatch = new Batch();
  const foreSections: Ring[] = action === 'pump' ? [
    { z: -.180, y: -.025, width: .021, height: .021 },
    { z: -.192, y: -.025, width: .028, height: .027 },
    { z: -.309, y: -.023, width: .027, height: .025 },
    { z: -.334, y: -.022, width: .019, height: .019 },
  ] : sideBySide ? [
    { z: -.124, y: -.009, width: .024, height: .012 },
    { z: -.170, y: -.014, width: .025, height: .015 },
    { z: -.267, y: -.011, width: .0225, height: .013 },
    { z: -.330, y: -.003, width: .018, height: .009 },
    { z: -.352, y: .002, width: .008, height: .005 },
  ] : double ? [
    { z: -.124, y: -.032, width: .019, height: .017 },
    { z: -.170, y: -.038, width: .023, height: .022 },
    { z: -.275, y: -.035, width: .023, height: .020 },
    { z: -.324, y: -.022, width: .016, height: .013 },
    { z: -.344, y: -.025, width: .017, height: .014 },
    { z: -.354, y: -.015, width: .011, height: .008 },
  ] : [
    { z: -.133, y: -.026, width: .023, height: .023 },
    { z: -.157, y: -.027, width: .027, height: .027 },
    { z: -.25, y: -.025, width: .026, height: .025 },
    { z: -.367, y: -.021, width: .021, height: .021 },
    { z: -.39, y: -.021, width: .016, height: .016 },
  ];
  const foreOffset = action === 'pump' ? -.034 : 0;
  // Bed the broad upper shoulders into the supporting metal. Round oval
  // grips touched on their centerline but left daylight along their sides.
  const seated = foreSections.map(section => {
    const bottom = section.y - section.height;
    const top = action === 'over-under' ? -.007 : .007;
    return { ...section, z: section.z + foreOffset, y: (top + bottom) * .5, height: (top - bottom) * .5 };
  });
  foreBatch.add(loft(seated, 12, true, true), materials.wood);
  // Three restrained inlaid grain lines and shallow grip grooves add scale
  // without a noisy or photorealistic texture in the painted landscape.
  for (const side of sideBySide || fine ? [] : [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      b.add(tube([[side * .025, -.03 - i * .008, .19], [side * .0259, -.035 - i * .011, .28], [side * .0245, -.046 - i * .011, .411]], [.00055, .00065, .0004], 4), materials.grain);
      if (!double) foreBatch.add(tube([[side * .023, -.016 - i * .008, (action === 'pump' ? -.198 : -.165) + foreOffset], [side * .0265, -.014 - i * .008, -.24 + foreOffset], [side * .0225, -.012 - i * .006, (action === 'pump' ? -.315 : -.34) + foreOffset]], [.0005, .00065, .0004], 4), materials.grain);
    }
  }
  if (sideBySide && !fine) {
    // Wide, tapered figure follows the stock and foreend surfaces. These
    // irregular ribbons read as walnut growth rather than three black cuts;
    // they share one existing material and require no texture or shader.
    const addWalnutFigure = (batch: Batch, rings: Ring[], from: number, to: number, count: number, squared: boolean) => {
      const positions: number[] = [], indices: number[] = [];
      const point = (z: number, ny: number, side: number): V3 => {
        let index = rings.findIndex((ring, i) => i > 0 && z >= Math.min(ring.z, rings[i - 1].z) && z <= Math.max(ring.z, rings[i - 1].z));
        if (index < 1) index = rings.length - 1;
        const a = rings[index - 1], c = rings[index];
        const t = THREE.MathUtils.clamp((z - a.z) / (c.z - a.z), 0, 1);
        const height = THREE.MathUtils.lerp(a.height, c.height, t);
        const power = squared ? .44 : 1;
        const ys = [0, .5 ** power, (Math.sqrt(3) / 2) ** power, 1];
        const xs = [1, (Math.sqrt(3) / 2) ** power, .5 ** power, 0];
        let face = 0;
        while (face < 2 && Math.abs(ny) > ys[face + 1]) face++;
        const x = THREE.MathUtils.lerp(a.width, c.width, t) * THREE.MathUtils.lerp(xs[face], xs[face + 1],
          (Math.abs(ny) - ys[face]) / (ys[face + 1] - ys[face]));
        return [side * (x + .00010), THREE.MathUtils.lerp(a.y, c.y, t) + height * ny, z];
      };
      for (const side of [-1, 1]) for (let stripe = 0; stripe < count; stripe++) {
        const start = from + (to - from) * (.012 + (stripe % 3) * .027);
        const end = to - (to - from) * (.014 + ((stripe + 1) % 3) * .012);
        const base = -.69 + stripe * 1.35 / (count - 1);
        const offset = positions.length / 3;
        // Include every stock profile break: a ribbon must turn with the
        // comb and wrist instead of bridging across them in open air.
        const samples = [...new Set([...Array.from({ length: 13 }, (_, i) => i / 12),
          ...rings.map(ring => (ring.z - start) / (end - start)).filter(t => t > 0 && t < 1)])].sort((a, c) => a - c);
        for (let segment = 0; segment < samples.length; segment++) {
          const t = samples[segment], z = THREE.MathUtils.lerp(start, end, t);
          const center = base + .105 * Math.sin(t * Math.PI + stripe * .64) + .04 * Math.sin(t * Math.PI * 2 + stripe);
          const half = (.014 + (stripe % 3) * .009) * Math.sin(t * Math.PI) * (.65 + .35 * Math.sin(t * Math.PI + stripe) ** 2);
          positions.push(...point(z, center - half, side), ...point(z, center + half, side));
          if (segment < samples.length - 1) {
            const a = offset + segment * 2;
            if (side * Math.sign(to - from) > 0) indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
            else indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          }
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(indices); geometry.computeVertexNormals();
      batch.add(geometry, materials.grain);
    };
    addWalnutFigure(b, stockProfile, .072, .445, 7, false);
    addWalnutFigure(foreBatch, seated, -.130, -.337, 5, true);
  }
  b.add(tube([[0, -.025, .017], [0, -.047, .018], [0, -.059, .032], [0, -.062, .072], [0, -.044, .096]], [.004, .0035, .003, .0032, .004], 8), materials.black);
  b.add(tube([[0, -.028, .04], [0, -.044, .038], [0, -.052, .047]], [.002, .002, .002], 6), action === 'over-under' ? materials.brass : materials.edge);
  if (sideBySide) b.add(tube([[0, -.028, .062], [0, -.044, .060], [0, -.052, .069]], [.002, .002, .002], 6), materials.edge);
  root.add(b.build('Walnut stock, vented rib, blued steel'));
  const hinge = new THREE.Group(); hinge.name = 'Break-action hinge';
  const barrelAssembly = new THREE.Group(); barrelAssembly.name = 'Break-action barrel assembly';
  const topLever = new THREE.Group(); topLever.name = 'Top lever';
  if (double) {
    hinge.position.set(0, -.030, -.154); root.add(hinge);
    barrelAssembly.position.copy(hinge.position).negate(); hinge.add(barrelAssembly);
    barrelAssembly.add(barrelBatch.build('Paired barrels and rib'), muzzleBatch.build('Muzzle faces'));
    const lever = new Batch();
    lever.add(tube([[0, 0, 0], [0, .002, .029], [0, 0, .047]], [.004, .0045, .006], 8), materials.steel);
    topLever.position.set(0, .025, -.028); topLever.add(lever.build('Opening lever')); root.add(topLever);
  }
  if (action === 'pump') {
    // Five low-sided grip ribs follow the oval forend. A triangular tube
    // section keeps the same read at half the triangles of the old rings.
    for (let i = 0; i < 5; i++) foreBatch.add(
      new THREE.TorusGeometry(.0274, .0007, 3 * roundness, 10 * roundness).scale(1, .94, 1), materials.grain,
      [0, -.0245, -.198 - i * .026 + foreOffset]);
  }
  if (sideBySide) foreBatch.add(new THREE.BoxGeometry(.009, .0018, .013), materials.brass,
    [0, -.0102, -.335], [0, Math.PI / 4, 0]);
  else if (double) foreBatch.add(new THREE.BoxGeometry(.008, .0014, .012), materials.edge,
    [0, -.0383, -.338], [0, Math.PI / 4, 0]);
  const forend = foreBatch.build('Walnut forend'); (double ? barrelAssembly : root).add(forend);

  const boltBatch = new Batch();
  boltBatch.box([.0015, .015, .048], [.0255, .006, -.052], materials.edge);
  // The Auto-5 is cocked by a handle on its bolt. The 870's action bars work
  // the bolt from the forend, so its port shows only the sliding bolt.
  if (action === 'semi-auto') boltBatch.add(new THREE.CylinderGeometry(.0038, .005, .016, 8), materials.edge, [.034, .005, -.065], [0, 0, Math.PI / 2]);
  const bolt = boltBatch.build('Bolt and handle'); root.add(bolt); bolt.visible = !double;

  // Safety catch. A double's tang safety slides on the top strap behind the
  // lever, under the thumb; the repeaters' cross-bolt runs through the trigger
  // guard (behind the trigger on the 870, ahead of it on the Auto-5) and
  // shows a red band on the left side when it is off.
  const safety = new THREE.Group(); safety.name = 'Safety catch'; root.add(safety);
  const safetyBatch = new Batch();
  const painted = (geometry: THREE.BufferGeometry, color: number) => {
    const colour = new THREE.Color(color), count = geometry.getAttribute('position').count, data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colour.toArray(data, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
    return geometry;
  };
  const safetyAt = new THREE.Vector3();
  if (double) {
    safetyAt.set(0, sideBySide ? .0195 : .0255, .034);
    safetyBatch.add(painted(new THREE.BoxGeometry(.0068, .0032, .0105), 0x2b3235), materials.safety);
    for (let i = 0; i < 3; i++) safetyBatch.add(painted(new THREE.BoxGeometry(.0072, .0008, .0011), 0x51585a), materials.safety, [0, .0018, -.003 + i * .003]);
  } else {
    safetyAt.set(0, action === 'pump' ? -.0265 : -.0325, action === 'pump' ? .061 : .021);
    safetyBatch.add(painted(new THREE.CylinderGeometry(.0034, .0034, .036, 8), 0x161b1c), materials.safety, [0, 0, 0], [0, 0, Math.PI / 2]);
    safetyBatch.add(painted(new THREE.CylinderGeometry(.00355, .00355, .0028, 8), 0xb3261c), materials.safety, [-.0155, 0, 0], [0, 0, Math.PI / 2]);
  }
  safety.add(safetyBatch.build('Safety')); safety.position.copy(safetyAt);
  let safetyOff = 0;
  const placeSafety = () => {
    // Tang: back is safe, a thumb-width forward fires. Cross-bolt: pushed
    // through to the right is safe; to the left it shows its red band.
    if (double) safety.position.set(safetyAt.x, safetyAt.y, safetyAt.z - .0055 * safetyOff);
    else safety.position.set(safetyAt.x + .0045 - .009 * safetyOff, safetyAt.y, safetyAt.z);
  };
  placeSafety();

  const trim = (geometry: THREE.BufferGeometry) => tinted(geometry, TRIM_TINT);
  const patch = (geometry: THREE.BufferGeometry) => tinted(geometry, DARK_LEATHER_TINT);

  // Support grip and the open receiving hand share one outer group, one
  // glove material and the same wrist anchor. Only one variant is visible at
  // a time, so the forend grip pays no extra draw or triangles.
  const supportGrip = new Batch();
  const palmLift = sideBySide ? .010 : 0;
  const forendTop = action === 'over-under' ? -.007 : .007;
  supportGrip.add(loft([
    { z: -.188, y: -.058 + palmLift, width: .025, height: .015 },
    { z: -.208, y: -.055 + palmLift, width: .032, height: .018 },
    { z: -.244, y: -.052 + palmLift, width: .034, height: .019 },
    { z: -.282, y: -.047 + palmLift, width: .023, height: .013 },
  ], 10), materials.glove);
  for (let i = 0; i < 4; i++) {
    const z = -.276 + i * .021;
    const lift = i === 0 ? -.0015 : i === 3 ? .0015 : 0;
    supportGrip.add(tube([
      [.012, -.058 + palmLift, z],
      [.028, -.057 + palmLift, z],
      [.0345, -.039 + palmLift * .5, z + .0005],
      [.0345 + lift, -.016 + palmLift * .25, z + .0015],
      [.022, forendTop + .0042, z + .003],
    ], [.0094, .0091, .0085, .0074, .0058], 8), materials.glove);
    supportGrip.add(trim(tube([
      [.031, -.054 + palmLift, z - .002], [.038, -.039 + palmLift * .5, z - .002],
      [.0425, -.018 + palmLift * .25, z - .001],
    ], [.00085, .00095, .00075], 4)), materials.glove);
  }
  supportGrip.add(tube([
    [-.015, -.058 + palmLift, -.202], [-.028, -.052 + palmLift, -.212],
    [-.0335, -.036 + palmLift * .55, -.228], [-.0335, -.019 + palmLift * .3, -.244],
    [-.0305, -.004, -.255],
  ], [.0115, .0105, .0092, .0078, .0062], 8), materials.glove);
  supportGrip.add(trim(tube([
    [-.023, -.058 + palmLift, -.206], [-.037, -.050 + palmLift, -.215], [-.0405, -.032 + palmLift * .55, -.229],
  ], [.00085, .00095, .0008], 4)), materials.glove);
  supportGrip.add(patch(loft([
    { z: -.196, y: -.063, width: .028, height: .020 },
    { z: -.176, y: -.072, width: .033, height: .026 },
    { z: -.158, y: -.077, width: .035, height: .028 },
  ], 10)), materials.glove);
  supportGrip.add(trim(loft([
    { z: -.199, y: -.061, width: .029, height: .021 },
    { z: -.192, y: -.064, width: .031, height: .023 },
  ], 10)), materials.glove);

  // The open hand replaces the forend wrap for a delivery: palm up, fingers
  // fanned and lightly curled, thumb clear to the left, leather palm patch.
  const open = new Batch();
  open.add(loft([
    { z: -.176, y: -.056, width: .024, height: .017 },
    { z: -.208, y: -.046, width: .033, height: .016 },
    { z: -.240, y: -.038, width: .036, height: .014 },
    { z: -.262, y: -.035, width: .032, height: .011 },
  ], 10), materials.glove);
  const fingerX = [-.0145, -.0048, .0049, .0145];
  const fingerLen = [.050, .060, .055, .043];
  for (let i = 0; i < 4; i++) {
    const x = fingerX[i], len = fingerLen[i], startZ = -.257, fan = x * .1;
    open.add(tube([
      [x, -.035, startZ],
      [x + fan * .3, -.032, startZ - len * .32],
      [x + fan * .7, -.026, startZ - len * .62],
      [x + fan, -.016, startZ - len * .84],
      [x + fan * 1.1, -.005, startZ - len],
    ], [.0080, .0078, .0073, .0065, .0050], 8), materials.glove);
    open.add(trim(tube([
      [x + fan * .2, -.0265, startZ - len * .2],
      [x + fan * .6, -.019, startZ - len * .58],
      [x + fan, -.0105, startZ - len * .84],
    ], [.0008, .00085, .0007], 4)), materials.glove);
  }
  open.add(tube([
    [-.019, -.044, -.204], [-.033, -.039, -.216], [-.042, -.031, -.234],
    [-.043, -.021, -.252], [-.034, -.010, -.266],
  ], [.0115, .0105, .0092, .0078, .0060], 8), materials.glove);
  open.add(patch(loft([
    { z: -.251, y: -.0238, width: .021, height: .0028 },
    { z: -.232, y: -.0250, width: .025, height: .0032 },
    { z: -.213, y: -.0284, width: .019, height: .0028 },
  ], 8)), materials.glove);
  open.add(patch(loft([
    { z: -.196, y: -.063, width: .028, height: .020 },
    { z: -.176, y: -.072, width: .033, height: .026 },
    { z: -.158, y: -.077, width: .035, height: .028 },
  ], 10)), materials.glove);
  open.add(trim(loft([
    { z: -.199, y: -.061, width: .029, height: .021 },
    { z: -.192, y: -.064, width: .031, height: .023 },
  ], 10)), materials.glove);

  const left = new THREE.Group(); left.name = 'Left glove and canvas cuff';
  const supportGripHand = supportGrip.build('Support grip hand');
  const supportOpenHand = open.build('Support open hand');
  supportOpenHand.visible = false;
  left.add(supportGripHand, supportOpenHand);
  left.visible = hands; (double ? barrelAssembly : root).add(left);

  const h = new Batch();
  h.add(loft([
    { z: .076, y: -.035, x: .026, width: .013, height: .016 },
    { z: .096, y: -.040, x: .029, width: .018, height: .023 },
    { z: .126, y: -.048, x: .030, width: .020, height: .027 },
    { z: .158, y: -.056, x: .027, width: .014, height: .019 },
  ], 10), materials.glove);
  // Three curled grip fingers hug the underside of the wrist, with a
  // distinct index alongside the guard.
  for (let i = 0; i < 3; i++) {
    const z = .098 + i * .018, under = -.052 - i * .007;
    h.add(tube([[.033, -.027, z], [.040, -.044, z], [.024, under, z], [.005, under + .002, z]],
      [.009, .0088, .0078, .0062], 8), materials.glove);
    h.add(trim(tube([[.0405, -.022, z], [.0475, -.038, z], [.033, under + .004, z - .001]],
      [.00085, .00095, .0008], 3)), materials.glove);
  }
  h.add(tube([[.032, -.021, .098], [.031, -.027, .074], [.021, -.035, .054], [.008, -.042, .049]],
    [.009, .0085, .0078, .007], 8), materials.glove);
  // Thumb lies over the top strap and down the left flank of the wrist;
  // it never crosses through the stock volume.
  h.add(tube([[.021, -.018, .138], [.008, .003, .126], [-.010, .006, .114],
    [-.024, -.009, .104], [-.023, -.024, .092]],
    [.0105, .0098, .0090, .0078, .0058], 8), materials.glove);
  h.add(patch(loft([
    { z: .152, y: -.054, x: .0275, width: .024, height: .023 },
    { z: .180, y: -.067, x: .028, width: .034, height: .030 },
  ], 10)), materials.glove);
  h.add(trim(loft([
    { z: .148, y: -.052, x: .0275, width: .025, height: .024 },
    { z: .157, y: -.057, x: .0278, width: .029, height: .027 },
  ], 8)), materials.glove);
  // The sleeve continues past the cuff to the elbow, out to the right and
  // down, so no capped stump can hang in view at any pose or aspect.
  h.add(loft([{ z: .18, y: -.067, width: .025, height: .023, x: .028 },
    { z: .28, y: -.108, width: .043, height: .034, x: .044 },
    { z: .46, y: -.19, width: .055, height: .047, x: .10 },
    { z: .70, y: -.30, width: .062, height: .054, x: .19 }], 10, false, true), materials.cuff);
  const right = h.build('Right glove and canvas cuff');
  if (fine) for (const child of right.children) if (child instanceof THREE.Mesh && child.material === materials.cuff) rumple(child.geometry, 1); right.visible = hands; root.add(right);

  // A separate pinching grip holds a horizontal shell beneath the loading
  // port. Reusing the broad forend grip here made the shell float in an open claw.
  const loading = new THREE.Group(); loading.name = 'Loading grip'; (double ? barrelAssembly : root).add(loading);
  const lh = new Batch();
  lh.add(loft([
    { z: .033, y: -.025, x: -.029, width: .019, height: .020 },
    { z: -.003, y: -.019, x: -.025, width: .023, height: .018 },
    { z: -.025, y: -.017, x: -.018, width: .017, height: .014 },
  ], 8), materials.glove);
  for (let i = 0; i < 3; i++) {
    const z = -.019 + i * .014;
    lh.add(tube([[-.019, -.017, z], [.000, -.0153, z], [.0120, -.0095, z], [.0142, -.001, z]],
      [.0076, .0074, .0068, .0058], 8), materials.glove);
    lh.add(trim(tube([[-.014, -.0242, z - .001], [.000, -.0223, z - .001], [.010, -.0158, z - .001]],
      [.0007, .0008, .00065], 3)), materials.glove);
  }
  lh.add(tube([[-.034, -.012, .021], [-.022, .001, .024], [-.010, .010, .027], [.002, .0145, .030]],
    [.010, .009, .0075, .006], 8), materials.glove);
  lh.add(patch(loft([
    { z: .031, y: -.028, x: -.029, width: .024, height: .022 },
    { z: .054, y: -.036, x: -.0355, width: .030, height: .028 },
  ], 8)), materials.glove);
  lh.add(trim(loft([
    { z: .029, y: -.027, x: -.0285, width: .025, height: .023 },
    { z: .036, y: -.030, x: -.031, width: .027, height: .025 },
  ], 8)), materials.glove);
  const loadingHand = lh.build('Shell-loading left glove'); loadingHand.visible = hands; loading.add(loadingHand);
  // The hand and shell follow the chamber, but the forearm returns toward
  // the hunter. Parenting a short capped sleeve to opening barrels aimed
  // its cut end at the camera and obscured the whole breech.
  // The wrist rings sit inside the glove gauntlets so the cuff—not a flat
  // sleeve cap—is what reads at the wrist in every pose.
  const forearmGeometry = loft([
    { z: 0, y: 0, width: .020, height: .017 },
    { z: .06, y: 0, width: .024, height: .020 },
    { z: .18, y: 0, width: .033, height: .028 },
    { z: .40, y: 0, width: .046, height: .039 },
    { z: 1, y: 0, width: .060, height: .051 },
  ], 10, false, true);
  if (fine) rumple(forearmGeometry, .85);
  applyGeometryTint(forearmGeometry, CLOTH_TINT);
  const loadingForearm = new THREE.Mesh(forearmGeometry, materials.cuff);
  loadingForearm.name = 'Loading forearm'; loadingForearm.frustumCulled = false;
  loadingForearm.visible = false; root.add(loadingForearm);
  const supportForearm = new THREE.Mesh(forearmGeometry, materials.cuff);
  supportForearm.name = 'Support forearm'; supportForearm.frustumCulled = false;
  supportForearm.visible = hands; root.add(supportForearm);
  const wrist = new THREE.Vector3(), forearmDirection = new THREE.Vector3();
  const loadingShoulder = new THREE.Vector3(double ? -.45 : .10, -.50, .70);
  const supportShoulder = new THREE.Vector3(double ? -.45 : -.22, -.50, .70);
  const forearmAxis = new THREE.Vector3(0, 0, 1);
  const placeForearm = (sleeve: THREE.Mesh, hand: THREE.Group, shoulder: THREE.Vector3, wx: number, wy: number, wz: number) => {
    sleeve.visible = hands && hand.visible;
    if (!sleeve.visible) return;
    hand.updateMatrix();
    wrist.set(wx, wy, wz).applyMatrix4(hand.matrix);
    if (double) {
      barrelAssembly.updateMatrix(); hinge.updateMatrix();
      wrist.applyMatrix4(barrelAssembly.matrix).applyMatrix4(hinge.matrix);
    }
    forearmDirection.subVectors(shoulder, wrist);
    sleeve.position.copy(wrist);
    sleeve.scale.set(1, 1, forearmDirection.length());
    sleeve.quaternion.setFromUnitVectors(forearmAxis, forearmDirection.normalize());
  };
  const updateForearms = () => {
    placeForearm(loadingForearm, loading, loadingShoulder, -.035, -.035, .053);
    placeForearm(supportForearm, left, supportShoulder, 0, -.075, -.168);
  };
  const shellBatch = new Batch();
  shellBatch.cylinder(.0084, .046, [0, 0, 0], materials.shell);
  shellBatch.cylinder(.0088, .009, [0, 0, .027], materials.brass);
  const shell = shellBatch.build('Visible loading shell'); loading.add(shell);
  const chamberRounds = double ? bores.map((bore, i) => {
    const round = shell.clone(true); round.name = `Chamber round ${i + 1}`;
    round.position.set(bore.x, bore.y, -.15); round.visible = false;
    barrelAssembly.add(round); return round;
  }) : [];
  loading.visible = false;
  updateForearms();
  let pumpAge = 10;
  const smooth = (n: number) => { const t = THREE.MathUtils.clamp(n, 0, 1); return t * t * (3 - 2 * t); };
  const exitMatrix = new THREE.Matrix4();
  // The support hand can leave the gun to take a bird from the dog.
  const handGrip = new THREE.Vector3(0, -.03, -.245);
  let handPose: { position: THREE.Vector3; quaternion: THREE.Quaternion; open: boolean } | null = null;
  const handMatrix = new THREE.Matrix4(), parentInverse = new THREE.Matrix4(), gripShift = new THREE.Matrix4();
  const unit = new THREE.Vector3(1, 1, 1), handScale = new THREE.Vector3();
  const applyHandPose = () => {
    const openHand = !!handPose && handPose.open;
    supportOpenHand.visible = openHand;
    supportGripHand.visible = !openHand;
    if (!handPose) return;
    left.visible = hands; loading.visible = false;
    handMatrix.compose(handPose.position, handPose.quaternion, unit)
      .multiply(gripShift.makeTranslation(-handGrip.x, -handGrip.y, -handGrip.z));
    if (double) {
      hinge.updateMatrix(); barrelAssembly.updateMatrix();
      handMatrix.premultiply(parentInverse.multiplyMatrices(hinge.matrix, barrelAssembly.matrix).invert());
    }
    handMatrix.decompose(left.position, left.quaternion, handScale);
  };
  return {
    root, bead,
    fire() { pumpAge = 0; },
    wearGloves(gloves) {
      const wear = (group: THREE.Object3D, name: string) => {
        const geometry = gloves.get(name);
        const mesh = group.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.material === materials.glove);
        if (!geometry || !mesh || mesh.geometry === geometry) return;
        mesh.geometry.dispose(); mesh.geometry = geometry;
      };
      wear(supportGripHand, `support:${action}`); wear(supportOpenHand, 'open'); wear(right, 'trigger'); wear(loadingHand, 'loading');
    },
    setSafety(off) { safetyOff = THREE.MathUtils.clamp(off, 0, 1); placeSafety(); },
    handGrip,
    holdHand(pose) {
      if (!pose) {
        handPose = null;
        supportOpenHand.visible = false;
        supportGripHand.visible = true;
        return;
      }
      handPose ??= { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), open: true };
      handPose.position.copy(pose.position); handPose.quaternion.copy(pose.quaternion);
      handPose.open = pose.open !== false;
    },
    ejection(index, out) {
      if (!double) {
        // The port on the receiver's right side; the bolt face sits in it.
        out.position.set(.031, .007, -.036);
        out.quaternion.identity();
        out.outward.set(1, 0, 0);
        return out;
      }
      hinge.updateMatrix(); barrelAssembly.updateMatrix();
      exitMatrix.multiplyMatrices(hinge.matrix, barrelAssembly.matrix);
      const bore = bores[Math.min(bores.length - 1, Math.max(0, index))];
      out.position.set(bore.x, bore.y, -.138).applyMatrix4(exitMatrix);
      out.quaternion.copy(hinge.quaternion).multiply(barrelAssembly.quaternion);
      // Ejectors throw straight back out of the chamber.
      out.outward.set(0, 0, 1).applyQuaternion(out.quaternion);
      return out;
    },
    update(elapsed, duration, missing, recoil, dt, plan) {
      pumpAge += dt;
      if (double) {
        // The authoritative reload budget owns this complete sequence. The
        // ejectors throw the fired hulls clear as the gun opens; the hunter
        // fills the empty barrels in firing order, or as many as a reload
        // cut short by a flush allows. Cosmetics never refill ammunition.
        // Fixed two-slot derivation: idle and active updates allocate nothing,
        // and the fill order stays barrel 0 then barrel 1 exactly as before.
        const ordered = plan?.chambers;
        const chamber0: ChamberState = ordered ? ordered[0] : (0 < missing ? 'fired' : 'loaded');
        const chamber1: ChamberState = ordered ? ordered[1] : (1 < missing ? 'fired' : 'loaded');
        const fill0 = chamber0 !== 'loaded', fill1 = chamber1 !== 'loaded';
        const fillCount = (fill0 ? 1 : 0) + (fill1 ? 1 : 0);
        const count = Math.min(fillCount, plan?.loading ?? fillCount);
        const firstBore = fill0 ? 0 : fill1 ? 1 : -1;
        const secondBore = fill0 && fill1 ? 1 : -1;
        // Fill-order position of each chamber: barrel 0 always first.
        const chamberSlot0 = fill0 ? 0 : -1;
        const chamberSlot1 = fill1 ? (fill0 ? 1 : 0) : -1;
        const { closeStart, loadStart, perShell } = doubleLoading(duration, count);
        const reloading = duration > 0 && elapsed >= 0 && elapsed < duration;
        const closing = smooth((elapsed - closeStart) / Math.max(.01, duration - closeStart));
        const open = reloading ? smooth(elapsed / .30) * (1 - closing) : 0;
        hinge.rotation.x = -.78 * open;
        topLever.rotation.y = reloading ? -.42 * smooth(elapsed / .09) * (1 - smooth((elapsed - .23) / .14)) : 0;
        const shellTime = (elapsed - loadStart) / perShell;
        const index = Math.min(count - 1, Math.max(0, Math.floor(shellTime)));
        const phase = shellTime - Math.floor(shellTime);
        const loadingShell = reloading && count > 0 && elapsed >= loadStart && elapsed < closeStart;
        const insert = smooth(phase / .68), withdraw = smooth((phase - .80) / .20);
        const bore = bores[Math.max(0, index === 0 ? firstBore : index === 1 ? secondBore : -1)] ?? bores[0];
        const lastShell = index === count - 1;
        loading.visible = loadingShell;
        // The last empty grip reaches forward to support the barrels before
        // they close. Earlier beats return toward the shell pocket instead.
        loading.position.set(bore.x - .045 * (1 - insert) + (lastShell ? .025 : -.045) * withdraw,
          bore.y - .018 * (1 - insert) + (lastShell ? -.035 - bore.y : -.018) * withdraw,
          -.075 - .075 * insert + (lastShell ? -.075 : .085) * withdraw);
        // Roll the loading hand out from behind the open action/forend so the
        // glove reads clearly while the shell still enters along the bore.
        loading.rotation.set(0, 0, -.75 - .12 * (1 - insert));
        shell.position.set(0, 0, 0);
        shell.visible = loadingShell && phase < .80;
        left.visible = hands && !loadingShell;
        left.rotation.set(0, 0, 0);
        const reaching = reloading && elapsed < loadStart ? smooth(elapsed / loadStart) : 0;
        left.position.set(-.06 * reaching, .025 * reaching, .14 * reaching);
        forend.position.set(0, 0, 0);
        for (let i = 0; i < chamberRounds.length; i++) {
          const round = chamberRounds[i];
          const slot = i === 0 ? chamberSlot0 : chamberSlot1;
          const state = i === 0 ? chamber0 : chamber1;
          const loaded = slot >= 0 && slot < count && elapsed >= loadStart + (slot + .80) * perShell;
          // The extractor lifts a fired hull clear of the chamber; then the
          // ejector throws it, and the world takes it (see `ejection`).
          const extracting = state === 'fired' && elapsed < DOUBLE_EJECT_S;
          round.visible = open > .04 && (state === 'loaded' || extracting || loaded);
          round.position.set(bores[i].x, bores[i].y, -.15);
          round.rotation.set(0, 0, 0);
          if (extracting) round.position.z += .012 * smooth((elapsed - .12) / .14);
        }
        applyHandPose();
        updateForearms();
        return;
      }
      const pump = action === 'pump' ? .078 * (smooth((pumpAge - SHOTGUN_CYCLE.pumpStart) / (SHOTGUN_CYCLE.pumpBack - SHOTGUN_CYCLE.pumpStart))
        - smooth((pumpAge - SHOTGUN_CYCLE.pumpBack) / (SHOTGUN_CYCLE.pumpClosed - SHOTGUN_CYCLE.pumpBack))) : 0;
      forend.position.z = pump;
      const reloading = duration > 0;
      const count = plan?.loading ?? missing;
      // Time-based ramps: a reload cut short by a flush keeps its pace.
      const lift = reloading ? Math.max(0, Math.min(1, elapsed / .3, (duration - elapsed) / .2)) : 0;
      const shellPhase = (elapsed - TUBE_LOADING.start) / TUBE_LOADING.perShell;
      const loadingShell = reloading && shellPhase >= 0 && shellPhase < count;
      const phase = shellPhase - Math.floor(shellPhase);
      const insert = smooth(phase / TUBE_LOADING.inserted);
      const withdraw = smooth((phase - TUBE_LOADING.withdraw) / (1 - TUBE_LOADING.withdraw));
      const returning = reloading && count > 0 && shellPhase >= count - .22;
      const returnMix = smooth((shellPhase - count + .22) / .22);
      left.visible = hands && (!loadingShell || returning);
      left.position.set(-.055 * lift, -.13 * lift, .15 * lift + (reloading ? 0 : pump));
      left.rotation.set(0, 0, -.22 * lift);
      // After the final insertion the open support grip returns from the
      // port to the forend, finishing at the exact ready pose before the
      // gameplay reload clock clears. There is no last-frame hand teleport.
      if (returning) {
        left.position.set(-.025 * (1 - returnMix), 0, .23 * (1 - returnMix));
        left.rotation.set(0, 0, 0);
      }
      loading.visible = loadingShell && !returning;
      loading.position.set(-.065 * (1 - insert + withdraw), -.14 + .106 * insert - .10 * withdraw,
        .09 - .10 * insert + .06 * withdraw);
      loading.rotation.set(.12 * (1 - insert), 0, -.18 * (1 - insert));
      shell.visible = phase < TUBE_LOADING.withdraw;
      shell.position.set(0, .008 * smooth((phase - .55) / .23), -.022 * smooth((phase - .55) / .23));
      bolt.position.z = reloading ? .03 * Math.max(0, 1 - elapsed / .4) : action === 'pump' ? pump * .65
        : .055 * (smooth(pumpAge / SHOTGUN_CYCLE.semiBack)
          - smooth((pumpAge - SHOTGUN_CYCLE.semiBack) / (SHOTGUN_CYCLE.semiClosed - SHOTGUN_CYCLE.semiBack)));
      applyHandPose();
      updateForearms();
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      root.traverse((object) => { if (object instanceof THREE.Mesh) geometries.add(object.geometry); });
      geometries.forEach(geometry => geometry.dispose());
      Object.values(materials).forEach((material) => material.dispose());
    },
  };
}
