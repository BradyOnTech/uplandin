import * as THREE from 'three';

/**
 * A pup is its own breed's sculpt made young: the same skin, bones and coat,
 * reshaped point by point in the bind pose, so every breed and colour has its
 * pup without another download, and a dog can grow up a little at a time.
 *
 * `grown` runs from 0, a pup of ten weeks, to 1, a grown dog. In between it
 * is all legs, ears and feet: the legs come first, the barrel and the muzzle
 * later, and the head and the paws are ahead of the rest until the end.
 */
export interface Youth {
  grown: number;
  /** Its height beside the grown dog's. */
  size: number;
  /** How far the body is let down between shorter legs (m, at the rig's size). */
  drop: number;
  /** Length of the back behind the ribs. */
  back: number;
  /** The head and the reach of the neck, beside the grown dog's. */
  head: number;
  neck: number;
  /** Length of the muzzle; how much blunter it is; how far the lips hang; the rounding of the skull (m); the eye. */
  muzzle: number;
  blunt: number;
  lips: number;
  dome: number;
  eye: number;
  ear: number;
  /** Thickness of the lower leg, and the paw. */
  bone: number;
  paw: number;
  /** Width of the barrel, and how much of the tuck is filled by its belly (m). */
  barrel: number;
  belly: number;
  /** How much shallower the chest is (m), which leaves a half-grown dog all leg. */
  chest: number;
  /** Long hair beside the grown dog's, and how plainly muscle shows. */
  hair: number;
  lean: number;
  tail: number;
}

const mix = THREE.MathUtils.lerp, ease = THREE.MathUtils.smoothstep;

export function youthOf(grown: number): Youth | null {
  const g = THREE.MathUtils.clamp(Number.isFinite(grown) ? grown : 1, 0, 1);
  if (g >= .995) return null;
  const young = 1 - g, small = young * young;
  return {
    grown: g, size: mix(.47, 1, Math.pow(g, .85)), drop: .066 * small, back: 1 - .15 * young, head: 1 + .38 * Math.pow(young, 1.15), neck: 1 - .17 * young,
    muzzle: 1 - .36 * young, blunt: .05 * young, lips: 1 - .46 * young, dome: .0125 * young, eye: 1 + .13 * young, ear: 1 + .30 * g * young - .10 * small,
    bone: 1 + .34 * young, paw: 1 + .27 * Math.pow(young, .8), barrel: 1 + .13 * small - .10 * g * young, belly: .046 * small, chest: .105 * g * young,
    hair: mix(.22, 1, g), lean: mix(.15, 1, g * g), tail: 1 - .14 * young,
  };
}

/** Head space, as the sculpt was made in: `to_head` in tools3d/assets/dogs/build_dogs.py. */
const GROW = 1.15, HEAD_Y = .70975, HEAD_Z = .33125;
/** Where the breeds' eyes lie in it, near enough for all of them to share; each is measured before it is used. */
const EYE = new THREE.Vector3(.0375, .0218, .0640);
/** Ear root (head space). */
const EAR = new THREE.Vector3(.052, .060, -.006);
/** The line down the middle of a leg, as (height, along) before any drop: build_dogs.py `joints`. */
const FORE = [[.515, .205], [.320, .152], [.070, .210], [.022, .224]] as const, HIND = [[.515, 0], [.310, .090], [.140, -.020], [.023, -.004]] as const;

function along(line: readonly (readonly [number, number])[], y: number): number {
  if (y >= line[0][0]) return line[0][1];
  for (let i = 1; i < line.length; i++) if (y >= line[i][0]) return mix(line[i][1], line[i - 1][1], (y - line[i][0]) / (line[i - 1][0] - line[i][0]));
  return line[line.length - 1][1];
}

/** How much of a leg's own shortening a point `y` high on it takes (0..1), before any drop. */
const foreFall = (y: number) => THREE.MathUtils.clamp((y - .07) / .35, 0, 1), hindFall = (y: number) => THREE.MathUtils.clamp((y - .10) / .34, 0, 1);
/** The height a point had before the breed's own legs were shortened by `drop`. */
function raised(y: number, drop: number, fall: (y: number) => number): number {
  if (!drop) return y;
  let tall = y; for (let i = 0; i < 12; i++) tall = y + drop * fall(tall);
  return tall;
}

type Skin = { bone: ArrayLike<number>; weight: ArrayLike<number> };
interface Shares { fore: number; hind: number; head: number; ears: number; trunk: number; tail: number }

/** What each point belongs to, summed over its bones. */
function sharesOf(names: readonly string[]): (skin: Skin, i: number, out: Shares) => void {
  const part = names.map(name => name.startsWith('front') ? 'fore' : name.startsWith('hind') ? 'hind' : name.startsWith('ear') ? 'ears' : name === 'head' || name === 'jaw' ? 'head' : name.startsWith('tail') ? 'tail' : 'trunk');
  return ({ bone, weight }, i, out) => {
    out.fore = out.hind = out.head = out.ears = out.trunk = out.tail = 0; let sum = 0;
    for (let k = 0; k < 4; k++) { const w = weight[i * 4 + k]; if (!w) continue; out[part[bone[i * 4 + k]] as keyof Shares] += w; sum += w; }
    if (sum) for (const key of Object.keys(out) as (keyof Shares)[]) out[key] /= sum;
  };
}

/** Behind the ribs the trunk is shorter; the rig's own joints there are moved by the same rule. */
export const shorterBack = (z: number, back: number): number => z < -.05 ? -.05 + (z + .05) * back : z;

/** Let the body down between shorter legs, over whatever the breed's own drop is, and shorten its back. The rig's joints move by the same rules. `hip` is the grown dog's. */
export function letDown(geometry: THREE.BufferGeometry, names: readonly string[], { drop, back }: Youth, breedDrop: number, hip: number): void {
  const at = geometry.getAttribute('position') as THREE.BufferAttribute, skin = { bone: geometry.getAttribute('skinIndex').array, weight: geometry.getAttribute('skinWeight').array }, share = sharesOf(names), s = { fore: 0, hind: 0, head: 0, ears: 0, trunk: 0, tail: 0 };
  for (let i = 0; i < at.count; i++) {
    share(skin, i, s); const y = at.getY(i);
    at.setY(i, y - drop * (s.fore * foreFall(raised(y, breedDrop, foreFall)) + s.hind * hindFall(raised(y, breedDrop, hindFall)) + s.head + s.ears + s.trunk + s.tail));
    const z = at.getZ(i); at.setZ(i, z + s.trunk * (shorterBack(z, back) - z) + s.hind * (shorterBack(hip, back) - hip) + s.tail * (shorterBack(hip - .066, back) - hip + .066));
  }
  at.needsUpdate = true;
}

/** Long hair is drawn in toward the skin it grows from: found once for each shared mesh, as offsets from its points to that skin. */
const hairRoots = new WeakMap<THREE.BufferGeometry, Float32Array>();
function rootsOf(hair: THREE.BufferGeometry, body: THREE.BufferGeometry): Float32Array {
  let found = hairRoots.get(hair); if (found) return found;
  const CELL = .02, REACH = 6, key = (x: number, y: number, z: number) => ((x + 128) * 256 + y + 64) * 256 + z + 128;
  const bare = body.getAttribute('position').array, haired = body.getAttribute('coatSurface').array, skin = new Map<number, number[]>();
  for (let i = 0; i < bare.length / 3; i++) if (haired[i * 4 + 3] < 40) {
    const k = key(Math.floor(bare[i * 3] / CELL), Math.floor(bare[i * 3 + 1] / CELL), Math.floor(bare[i * 3 + 2] / CELL)), cell = skin.get(k);
    if (!cell) skin.set(k, [i]); else if (cell.length < 4) cell.push(i);
  }
  const at = hair.getAttribute('position').array, surface = hair.getAttribute('coatSurface').array, shade = hair.getAttribute('coatShade').array, count = at.length / 3, done = new Map<string, number>(); found = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // An ear's silk lies along its own leather, which is under it: it is shortened with the ear.
    if (surface[i * 4 + 3] < 40 || shade[i * 4 + 3] > 100) continue;
    const x = at[i * 3], y = at[i * 3 + 1], z = at[i * 3 + 2], own = `${x},${y},${z}`; let near = done.get(own);
    if (near === undefined) {
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL); let best = Infinity; near = -1;
      // Shell by shell, stopping once nothing farther out could be nearer.
      for (let r = 0; r <= REACH && (r - 1) * CELL < Math.sqrt(best); r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) {
        if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== r) continue;
        const cell = skin.get(key(cx + a, cy + b, cz + c)); if (!cell) continue;
        for (const j of cell) { const d = (bare[j * 3] - x) ** 2 + (bare[j * 3 + 1] - y) ** 2 + (bare[j * 3 + 2] - z) ** 2; if (d < best) { best = d; near = j; } }
      }
      done.set(own, near);
    }
    // Weight it in with the length of the hair's own mark, so no edge shows where long hair begins.
    if (near >= 0) { const w = ease(surface[i * 4 + 3], 40, 150); for (let c = 0; c < 3; c++) found[i * 3 + c] = (bare[near * 3 + c] - at[i * 3 + c]) * w; }
  }
  hairRoots.set(hair, found); return found;
}

/** A pup's ribs do not show under its puppy fat: each point of the flank eased to the run of skin around it. Offsets, then the even normal; found once for each shared mesh. */
const flanks = new WeakMap<THREE.BufferGeometry, { points: Int32Array; shift: Float32Array; normal: Float32Array }>();
function flankOf(body: THREE.BufferGeometry): { points: Int32Array; shift: Float32Array; normal: Float32Array } {
  let found = flanks.get(body); if (found) return found;
  const CELL = .036, at = body.getAttribute('position').array, normal = body.getAttribute('normal').array, cells = new Map<number, number[]>(), points: number[] = [], key = (y: number, z: number, side: number) => ((y + 64) * 256 + z + 128) * 2 + side;
  const cellOf = (i: number, dy = 0, dz = 0) => key(Math.floor(at[i * 3 + 1] / CELL) + dy, Math.floor(at[i * 3 + 2] / CELL) + dz, at[i * 3] < 0 ? 0 : 1);
  for (let i = 0; i < at.length / 3; i++) {
    const y = at[i * 3 + 1], z = at[i * 3 + 2]; if (z < -.30 || z > .24 || y < .30 || y > .66 || Math.abs(at[i * 3]) < .02) continue;
    const k = cellOf(i), cell = cells.get(k); if (cell) cell.push(i); else cells.set(k, [i]); points.push(i);
  }
  const shift = new Float32Array(points.length * 3), even = new Float32Array(points.length * 3);
  points.forEach((i, n) => {
    const x = at[i * 3], y = at[i * 3 + 1], z = at[i * 3 + 2]; let sum = 0, px = 0, nx = 0, ny = 0, nz = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of cells.get(cellOf(i, a, b)) ?? []) {
      // Only skin that faces the same way: a leg lies over the flank in front and behind.
      const gap = Math.abs(at[j * 3] - x), d = (at[j * 3 + 1] - y) ** 2 + (at[j * 3 + 2] - z) ** 2; if (gap > .02 || d > CELL * CELL) continue;
      const w = (1 - d / (CELL * CELL)) ** 2; sum += w; px += at[j * 3] * w; nx += normal[j * 3] * w; ny += normal[j * 3 + 1] * w; nz += normal[j * 3 + 2] * w;
    }
    const w = ease(z, -.30, -.20) * (1 - ease(z, .14, .24)) * ease(y, .30, .36) * (1 - ease(y, .58, .66)) * ease(Math.abs(x), .02, .045), long = Math.hypot(nx, ny, nz) || 1;
    shift[n * 3] = (px / sum - x) * w; even.set([nx / long * w, ny / long * w, nz / long * w], n * 3); shift[n * 3 + 1] = w;
  });
  found = { points: Int32Array.from(points), shift, normal: even }; flanks.set(body, found); return found;
}

/**
 * Reshape a mesh, already let down, into the young dog's. `shared` and
 * `sharedBody` are the breed's own files, whose resting shape also stays with
 * the mesh as `coatBind`, for the coat is painted by it.
 */
export function growYoung(own: THREE.BufferGeometry, shared: THREE.BufferGeometry, sharedBody: THREE.BufferGeometry, names: readonly string[], youth: Youth, breedDrop: number, hip: number, silky = false): void {
  const at = own.getAttribute('position') as THREE.BufferAttribute, normal = own.getAttribute('normal') as THREE.BufferAttribute, lie = own.getAttribute('coatLie') as THREE.BufferAttribute, tangent = own.getAttribute('coatTangent') as THREE.BufferAttribute;
  const surface = own.getAttribute('coatSurface'), skin = { bone: own.getAttribute('skinIndex').array, weight: own.getAttribute('skinWeight').array }, share = sharesOf(names), s: Shares = { fore: 0, hind: 0, head: 0, ears: 0, trunk: 0, tail: 0 };
  own.setAttribute('coatBind', shared.getAttribute('position').clone());
  const roots = youth.hair < 1 ? rootsOf(shared, sharedBody) : null, drop = youth.drop + breedDrop, shut = 1 - youth.hair;
  const plump = 1 - ease(youth.grown, .25, .90);
  if (plump > 0 && shared === sharedBody) {
    const flank = flankOf(shared);
    flank.points.forEach((i, k) => {
      share(skin, i, s); const w = plump * s.trunk, turned = flank.shift[k * 3 + 1] * w; if (turned <= 0) return;
      at.setX(i, at.getX(i) + flank.shift[k * 3] * w);
      const x = normal.getX(i) * (1 - turned) + flank.normal[k * 3] * w, y = normal.getY(i) * (1 - turned) + flank.normal[k * 3 + 1] * w, z = normal.getZ(i) * (1 - turned) + flank.normal[k * 3 + 2] * w, long = Math.hypot(x, y, z) || 1;
      normal.setXYZ(i, x / long, y / long, z / long);
    });
  }
  // The eyeballs are balls: each is moved and grown whole. Its place is measured from its own points.
  const eye = EYE.clone(); { const box = new THREE.Box3(), v = new THREE.Vector3(); for (let i = 0; i < at.count; i++) if (surface.getY(i) > .5 && at.getX(i) > 0) box.expandByPoint(v.fromBufferAttribute(at, i)); if (!box.isEmpty()) { box.getCenter(eye); eye.set(eye.x / GROW, (eye.y + drop - HEAD_Y) / GROW, (eye.z - HEAD_Z) / GROW); } }

  const ears = youth.ear * (silky ? mix(.80, 1, youth.grown) : 1), nose = 1 - .15 * (1 - youth.grown);
  /** Skull and muzzle, in head space, on the right side. */
  const face = (p: THREE.Vector3, ear: number): void => {
    const pad = 1 + (nose - 1) * (1 - ear) * ease(p.z, .124, .146) * ease(p.y, -.052, -.036), x = p.x * pad, y = -.030 + (p.y + .030) * pad, { z } = p;
    // The muzzle is shorter from under the eye forward, blunter and a little deeper at its end.
    const past = Math.max(0, z - .058), soft = past * past / (past + .012), front = ease(z, .062, .120);
    p.z = z - soft * (1 - youth.muzzle);
    p.x = x * (1 + youth.blunt * (.4 + .6 * front) * (1 - ear));
    // The lips do not hang yet.
    p.y = y < -.036 ? -.036 + (y + .036) * mix(1, youth.lips, ease(z, .010, .060) * (1 - ear)) : y;
    // Its line runs a little higher into a rounder forehead, with cheeks still full.
    const crown = ease(y, .018, .062) * ease(z, -.066, -.020) * (1 - ease(z, .040, .082));
    p.y += youth.dome * crown * (1 - .5 * Math.min(1, (x / .055) ** 2)) + .006 * (1 - youth.muzzle) * front * ease(y, -.055, -.010);
    p.x += youth.dome * .55 * ease(x, .020, .046) * (1 - ease(Math.abs(y - .008), .020, .050)) * (1 - ease(Math.abs(z - .010), .030, .062)) * (1 - ear);
  };
  const eyeMoved = eye.clone(); face(eyeMoved, 0);
  const q = new THREE.Vector3(), from = new THREE.Vector3();
  const warp = (px: number, py: number, pz: number, isEye: boolean, out: THREE.Vector3): THREE.Vector3 => {
    out.set(px, py, pz);
    const held = s.head + s.ears, side = px < 0 ? -1 : 1;
    if (held > .001) {
      q.set(Math.abs(px) / GROW, (py + drop - HEAD_Y) / GROW, (pz - HEAD_Z) / GROW); from.copy(q);
      if (isEye) q.sub(eye).multiplyScalar(youth.eye).add(eyeMoved);
      else {
        // An ear is broad and long for the head, and opens from its root.
        if (s.ears > 0) { const grow = 1 + (ears - 1) * s.ears / held; q.sub(EAR); q.y *= grow; q.z *= grow * (1 + (ears - 1) * .6 * s.ears / held); q.add(EAR); }
        const w = (1 - ease(from.distanceTo(eye), .0150, .0360)) * (1 - s.ears / held); face(q, s.ears / held);
        // The lids go with the eye they close on.
        if (w > 0) { from.sub(eye).multiplyScalar(youth.eye).add(eyeMoved); q.lerp(from, w); }
      }
      out.x += (side * q.x * GROW - px) * held; out.y += (q.y * GROW + HEAD_Y - drop - py) * held; out.z += (q.z * GROW + HEAD_Z - pz) * held;
    }
    if (s.trunk > .001 || s.tail > .001) {
      // A round barrel and a full belly, behind the shoulders and ahead of the hips.
      const y = py + drop, middle = ease(pz, -.36, -.16) * (1 - ease(pz, .06, .24)) * (1 - ease(y, .60, .70)), w = s.trunk;
      out.x += px * (youth.barrel - 1) * middle * w; out.y -= youth.belly * ease(pz, -.36, -.19) * (1 - ease(pz, -.04, .16)) * (1 - ease(y, .44, .56)) * w;
      out.y += youth.chest * ease(pz, -.14, .04) * (1 - ease(pz, .22, .30)) * (1 - ease(y, .35, .50)) * w;
      if (s.tail > 0) out.z += (hip - .074 - pz) * (1 - youth.tail) * s.tail;
    }
    for (const fore of [true, false]) {
      const w = fore ? s.fore : s.hind; if (w <= .001) continue;
      const tall = raised(py, drop, fore ? foreFall : hindFall), axisX = side * mix(.068, .073, ease(tall, .08, .32)), axisZ = fore ? along(FORE, tall) : hip + along(HIND, tall);
      // Heavy bone down the leg, and paws it has yet to grow into; they still stand on the same ground.
      const thick = 1 + (youth.bone - 1) * (1 - ease(tall, .20, .40)), foot = 1 - ease(tall, .045, .095), grow = mix(thick, youth.paw, foot);
      out.x += (px - axisX) * (grow - 1) * w; out.z += (pz - axisZ) * (grow - 1) * w; out.y += py * (youth.paw - 1) * .55 * (1 - ease(tall, .02, .075)) * w;
    }
    return out;
  };
  const base = new THREE.Vector3(), moved = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), E = .0012, turn = new THREE.Matrix3(), square = new THREE.Matrix3();
  for (let i = 0; i < at.count; i++) {
    share(skin, i, s); let x = at.getX(i), y = at.getY(i), z = at.getZ(i); const isEye = surface.getY(i) > .5;
    // A rough face has no bare skin to draw back to: its beard is shortened with the lips.
    if (roots) { const drawn = shut * (1 - s.head - s.ears); x += roots[i * 3] * drawn; y += roots[i * 3 + 1] * drawn; z += roots[i * 3 + 2] * drawn; }
    warp(x, y, z, isEye, moved); base.copy(moved); at.setXYZ(i, base.x, base.y, base.z);
    if (isEye) continue;
    // The skin's lie turns with it: how the shape stretches round this point.
    warp(x + E, y, z, false, a).sub(base).divideScalar(E); warp(x, y + E, z, false, b).sub(base).divideScalar(E); warp(x, y, z + E, false, c).sub(base).divideScalar(E);
    turn.set(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z);
    if (turn.determinant() > .05) {
      square.copy(turn).invert().transpose(); n.fromBufferAttribute(normal, i).applyMatrix3(square).normalize(); normal.setXYZ(i, n.x, n.y, n.z);
      n.fromBufferAttribute(lie, i).applyMatrix3(turn).normalize(); lie.setXYZ(i, n.x, n.y, n.z);
      n.set(tangent.getX(i), tangent.getY(i), tangent.getZ(i)).applyMatrix3(turn).normalize(); tangent.setXYZ(i, n.x, n.y, n.z);
    }
  }
  for (const attribute of [at, normal, lie, tangent]) attribute.needsUpdate = true;
}

/** Where a point of the muzzle's middle line (the jaw's frame) comes to lie: what the tongue has to clear. */
export function shorterReach(z: number, jawZ: number, youth: Youth): number {
  const p = (z + jawZ + .35 - HEAD_Z) / GROW, past = Math.max(0, p - .058);
  return z - past * past / (past + .012) * (1 - youth.muzzle) * GROW;
}
