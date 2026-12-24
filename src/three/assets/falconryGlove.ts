import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Point = readonly [number, number, number];
/** A section of a limb: its centre, half-width across and half-depth. */
type Ring = readonly [at: Point, across: number, deep: number];
const SIDES = 20;

/** A limb swept through its rings, closed at either end unless `open`. `wear`
 * lightens it where it is rubbed; `fold` puts creases round it. */
function limb(rings: readonly Ring[], options: { steps?: number; square?: number; open?: boolean; wear?: (p: THREE.Vector3, n: THREE.Vector3) => number; fold?: (t: number, a: number) => number } = {}): THREE.BufferGeometry {
  const steps = options.steps ?? 14, spine = new THREE.CatmullRomCurve3(rings.map(r => new THREE.Vector3(...r[0]))), square = 2 / (options.square ?? 2);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], p = new THREE.Vector3();
  const size = (t: number, k: 1 | 2) => {
    const at = t * (rings.length - 1), i = Math.min(rings.length - 2, Math.floor(at)), f = at - i;
    return THREE.MathUtils.lerp(rings[i][k], rings[i + 1][k], f * f * (3 - 2 * f));
  };
  const total = options.open ? steps : steps + 6;
  for (let r = 0; r <= total; r++) {
    // Three extra rings at each closed end round it off.
    const cap = options.open ? 0 : r < 3 ? (3 - r) / 3 : r > total - 3 ? (r - total + 3) / 3 : 0, end = r < 3 ? -1 : 1;
    const t = options.open ? r / steps : THREE.MathUtils.clamp((r - 3) / steps, 0, 1);
    const centre = spine.getPoint(t), along = spine.getTangent(t), side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), along);
    if (side.lengthSq() < .02) side.set(-1, 0, 0);
    side.normalize(); if (side.x > 0) side.negate();
    const up = new THREE.Vector3().crossVectors(along, side).normalize();
    const shrink = Math.sqrt(Math.max(.0001, 1 - cap * cap)), across = size(t, 1) * shrink, deep = size(t, 2) * shrink;
    centre.addScaledVector(along, end * cap * Math.min(size(t, 1), size(t, 2)) * .9);
    for (let k = 0; k <= SIDES; k++) {
      const a = k / SIDES * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), out = 1 + (options.fold?.(t, a) ?? 0);
      p.copy(centre).addScaledVector(side, Math.sign(c) * Math.pow(Math.abs(c), square) * across * out).addScaledVector(up, Math.sign(s) * Math.pow(Math.abs(s), square) * deep * out);
      pos.push(p.x, p.y, p.z); uv.push(k / SIDES * 2, spine.getLength() * t * 9);
      if (r < total && k < SIDES) { const i = r * (SIDES + 1) + k; idx.push(i, i + 1, i + SIDES + 1, i + 1, i + SIDES + 2, i + SIDES + 1); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.setIndex(idx);
  geometry.computeVertexNormals();
  // One normal down the join, and all of them outward.
  const n = geometry.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
  const mid = (Math.floor(total / 2)) * (SIDES + 1), middle = spine.getPoint(.5);
  const inward = a.fromBufferAttribute(n, mid).dot(b.set(pos[mid * 3], pos[mid * 3 + 1], pos[mid * 3 + 2]).sub(middle)) < 0;
  if (inward) { for (let i = 0; i < n.array.length; i++) n.array[i] *= -1; for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]]; geometry.setIndex(idx); }
  const col: number[] = [];
  for (let r = 0; r <= total; r++) {
    const i = r * (SIDES + 1), j = i + SIDES; a.fromBufferAttribute(n, i).add(b.fromBufferAttribute(n, j)).normalize(); n.setXYZ(i, a.x, a.y, a.z); n.setXYZ(j, a.x, a.y, a.z);
  }
  for (let i = 0; i < n.count; i++) { const k = options.wear?.(p.fromBufferAttribute(geometry.attributes.position, i), a.fromBufferAttribute(n, i)) ?? 1; col.push(k, k, k * .98); }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geometry;
}

/** Hide grain, or with `woven` a coarse wool, as height for the light to catch. */
function grain(woven: boolean): THREE.DataTexture {
  const N = 128, data = new Uint8Array(N * N * 4), hash = (x: number, y: number) => { const v = Math.sin((x % N) * 12.9898 + (y % N) * 78.233) * 43758.5453; return v - Math.floor(v); };
  const soft = (x: number, y: number, cell: number) => {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell), wrap = N / cell, f = (x / cell) % 1, g = (y / cell) % 1, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
    const h = (i: number, j: number) => hash(((gx + i) % wrap) * 7 + cell, ((gy + j) % wrap) * 13);
    return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const pebble = soft(x, y, 4), crease = Math.abs(soft(x, y, 16) - .5) * 2;
    const k = woven ? .5 + .28 * Math.sin((x + y) * Math.PI / 4) + (hash(x, y) - .5) * .4 : pebble * .60 + Math.min(1, crease * 3) * .24 + hash(x, y) * .1;
    const i = (y * N + x) * 4; data[i] = data[i + 1] = data[i + 2] = 150 + THREE.MathUtils.clamp(k, 0, 1) * 105; data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, N, N); texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

/** A hawking gauntlet on the hunter's raised left fist: a closed hand of thick
 * hide, a long flared cuff stitched at its edge, and a wool sleeve. The hawk
 * stands on the back of the hand, a little above the origin. */
export function createFalconryGlove() {
  const root = new THREE.Group(), hide = grain(false), weave = grain(true);
  const leather = new THREE.MeshStandardMaterial({ color: 0x7d6a54, roughness: .86, vertexColors: true, map: hide, bumpMap: hide, bumpScale: 1.6 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x565d49, roughness: 1, vertexColors: true, map: weave, bumpMap: weave, bumpScale: 1.4, side: THREE.DoubleSide });
  const seam = new THREE.MeshStandardMaterial({ color: 0xb79f78, roughness: 1 });
  // Talons scuff the top of the hand pale; hands darken the sides.
  const wear = (p: THREE.Vector3, n: THREE.Vector3) => .80 + .30 * Math.max(0, n.y) * THREE.MathUtils.smoothstep(p.y, -.05, .02) - .12 * Math.max(0, -n.y);
  const hand: THREE.BufferGeometry[] = [
    limb([[[-.013, -.064, .092], .041, .037], [[-.004, -.034, .046], .059, .044], [[0, -.013, .002], .073, .045], [[0, -.013, -.036], .073, .036]], { square: 2.7, wear, steps: 16 }),
    limb([[[.022, -.050, .072], .021, .021], [[.079, -.036, .026], .024, .025], [[.080, -.022, -.018], .021, .022], [[.058, -.022, -.056], .018, .018]], { wear }),
  ];
  for (let finger = 0; finger < 4; finger++) {
    const x = -.055 + finger * .0365, long = [.004, 0, -.002, .003][finger];
    hand.push(limb([[[x, -.012, -.020], .0205, .021], [[x, -.007, -.056 + long], .0205, .021], [[x * .97, -.030, -.079 + long], .0195, .020], [[x * .94, -.060, -.066 + long], .018, .018], [[x * .92, -.066, -.030], .016, .016]], { wear, steps: 16 }));
  }
  const CUFF: readonly Ring[] = [[[-.010, -.058, .084], .043, .039], [[-.020, -.090, .118], .045, .042], [[-.036, -.140, .166], .058, .055], [[-.054, -.196, .218], .076, .072]];
  const crease = (t: number, a: number) => .035 * Math.exp(-((t - .22) ** 2) / .006) * Math.sin(a * 3 + 1) - .05 * Math.exp(-((t - .20) ** 2) / .0014) - .035 * Math.exp(-((t - .33) ** 2) / .0012);
  hand.push(limb(CUFF, { open: true, steps: 28, wear, fold: crease }));
  const spine = new THREE.CatmullRomCurve3(CUFF.map(r => new THREE.Vector3(...r[0]))), stitches: THREE.BufferGeometry[] = [];
  const ringAt = (t: number, across: number, deep: number) => {
    const centre = spine.getPoint(t), along = spine.getTangent(t), side = new THREE.Vector3(0, 1, 0).cross(along).normalize(), up = along.clone().cross(side).normalize();
    return new THREE.CatmullRomCurve3(Array.from({ length: 24 }, (_, k) => { const a = k / 24 * Math.PI * 2; return centre.clone().addScaledVector(side, Math.cos(a) * across).addScaledVector(up, Math.sin(a) * deep); }), true);
  };
  // The cuff is bound at its edge and stitched twice above the binding.
  const bound = new THREE.TubeGeometry(ringAt(1, .076, .072), 48, .0042, 7, true); bound.setAttribute('color', new THREE.Float32BufferAttribute(new Array(bound.attributes.position.count * 3).fill(.72), 3)); hand.push(bound);
  const sew = (curve: THREE.Curve<THREE.Vector3>, count: number) => {
    for (let i = 0; i < count; i++) {
      const at = curve.getPoint((i + .5) / count), turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), curve.getTangent((i + .5) / count));
      stitches.push(new THREE.BoxGeometry(.0016, .0016, curve.getLength() / count * .58).applyQuaternion(turn).translate(at.x, at.y, at.z));
    }
  };
  const swell = (t: number, k: 1 | 2) => { const at = t * 3, i = Math.min(2, Math.floor(at)), f = at - i; return THREE.MathUtils.lerp(CUFF[i][k], CUFF[i + 1][k], f * f * (3 - 2 * f)); };
  for (const t of [.90, .945]) sew(ringAt(t, swell(t, 1) + .0008, swell(t, 2) + .0008), 58);
  // Jesses: two thin straps from between the thumb and finger, hanging past the wrist.
  const straps = [-1, 1].map(side => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(.020 * side, .030, -.004), new THREE.Vector3(.056, .012, -.030), new THREE.Vector3(.078, -.052, -.030 + side * .006), new THREE.Vector3(.074 + side * .006, -.125, -.014), new THREE.Vector3(.070 + side * .012, -.205, .006)]), 22, .0021, 5, false));
  const wool = limb([[[-.040, -.152, .178], .056, .052], [[-.072, -.250, .268], .062, .058], [[-.120, -.380, .384], .068, .064], [[-.170, -.520, .500], .074, .070]], {
    open: true, steps: 40, wear: () => 1, fold: (t, a) => .045 * Math.sin(t * 38 + Math.sin(a + .6) * 2.2) * (.5 + .5 * Math.sin(a * 2 + t * 5)),
  });
  const own: THREE.BufferGeometry[] = [];
  for (const [parts, material, name] of [[hand, leather, 'Gauntlet'], [[wool], sleeve, 'Sleeve'], [[...stitches, ...straps], seam, 'Stitching and jesses']] as const) {
    const geometry = mergeGeometries([...parts])!; for (const part of parts) part.dispose();
    const mesh = new THREE.Mesh(geometry, material); mesh.name = name; own.push(geometry); root.add(mesh);
  }
  return { root, dispose() { for (const it of [...own, leather, sleeve, seam, hide, weave]) it.dispose(); } };
}
