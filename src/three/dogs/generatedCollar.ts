import * as THREE from 'three';

/**
 * A blaze-orange field collar, the way real bird dogs wear one: snug around
 * the mid-neck, behind the ears. Hunters put dogs in orange so they can pick
 * them out of cover; fluorescent fabric keeps a little glow in low light.
 */
export const BLAZE_ORANGE = 0xff5a1c;
const COLLAR_WIDTH_M = 0.024;
const COLLAR_THICKNESS_M = 0.0045;
/** Clearance over the coat so the band never sinks into the neck. */
const COLLAR_GAP_M = 0.001;
const COLLAR_SEGMENTS = 20;

/**
 * Measure the neck in bind pose: cast rays inward from outside the neck,
 * around its axis, and return the surface distance from the axis per segment.
 */
export function measureNeck(surface: THREE.Object3D, center: THREE.Vector3, axis: THREE.Vector3, segments = COLLAR_SEGMENTS): number[] {
  const { side, up } = collarBasis(axis);
  const raycaster = new THREE.Raycaster();
  const direction = new THREE.Vector3(), origin = new THREE.Vector3();
  return Array.from({ length: segments }, (_, i) => {
    const a = i * Math.PI * 2 / segments;
    direction.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
    // Start just outside the neck so the first surface met is the neck itself.
    origin.copy(center).addScaledVector(direction, .15);
    raycaster.set(origin, direction.clone().negate());
    const hit = raycaster.intersectObject(surface, false)[0];
    return hit ? .15 - hit.distance : .045;
  });
}

/** A closed band (outer face, inner face and both rims) around the measured neck. */
export function createCollarGeometry(center: THREE.Vector3, axis: THREE.Vector3, radii: readonly number[]): THREE.BufferGeometry {
  const { side, up } = collarBasis(axis);
  const segments = radii.length;
  const positions: number[] = [], indices: number[] = [];
  const direction = new THREE.Vector3(), p = new THREE.Vector3();
  // Four rings of vertices per surface keep the outer and inner faces smooth
  // while the rims stay crisp: [outer back, outer front, inner back, inner front].
  const ring = (radiusOffset: number, along: number) => {
    const start = positions.length / 3;
    for (let i = 0; i < segments; i++) {
      const a = i * Math.PI * 2 / segments;
      direction.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      p.copy(center).addScaledVector(axis, along).addScaledVector(direction, radii[i] + radiusOffset);
      positions.push(p.x, p.y, p.z);
    }
    return start;
  };
  const half = COLLAR_WIDTH_M / 2, inner = COLLAR_GAP_M, outer = COLLAR_GAP_M + COLLAR_THICKNESS_M;
  const band = (a: number, b: number, flip: boolean) => {
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      if (flip) indices.push(a + i, b + i, a + j, a + j, b + i, b + j);
      else indices.push(a + i, a + j, b + i, a + j, b + j, b + i);
    }
  };
  // Outer face (normals out), inner face (normals in), then the two rims.
  band(ring(outer, -half), ring(outer, half), false);
  band(ring(inner, -half), ring(inner, half), true);
  band(ring(inner, half), ring(outer, half), true);
  band(ring(inner, -half), ring(outer, -half), false);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** The webbing a sculpted dog wears: narrower, thin, and lying on the coat rather than standing off it. */
const WEBBING_WIDTH_M = .0228, WEBBING_THICK_M = .0030, WEBBING_SINK_M = .0012, WEBBING_AROUND = 40;
/** Its cross-section: across the band (-1..1) and out from the coat (0..1). The edges are rounded over. */
const WEBBING_PROFILE = [[-.96, .0], [-1, .45], [-.93, .86], [-.62, 1], [.62, 1], [.93, .86], [1, .45], [.96, .0]] as const;

/** Where the collar lies on the neck, edge by edge, and how to stand something on it. */
export interface CollarFit { center: THREE.Vector3; axis: THREE.Vector3; back: readonly number[]; front: readonly number[] }

/** Fit the webbing: each edge finds the neck for itself, so the band lies flat on a neck that widens. */
export function fitWebbing(surface: THREE.Object3D, center: THREE.Vector3, axis: THREE.Vector3): CollarFit {
  const edge = (along: number) => {
    const raw = measureNeck(surface, center.clone().addScaledVector(axis, along), axis, WEBBING_AROUND), n = raw.length;
    // Webbing spans the hollows and is lifted by whatever stands out.
    return raw.map((r, i) => Math.max(r - .0008, (raw[(i + n - 2) % n] + 2 * raw[(i + n - 1) % n] + 3 * r + 2 * raw[(i + 1) % n] + raw[(i + 2) % n]) / 9));
  };
  const near = WEBBING_WIDTH_M * .42;
  return { center, axis, back: edge(-near), front: edge(near) };
}

function onCollar(fit: CollarFit, turn: number, across: number, out: number, target: THREE.Vector3): THREE.Vector3 {
  const { side, up } = collarBasis(fit.axis), n = fit.back.length, at = ((turn / (Math.PI * 2) % 1) + 1) % 1 * n, i = Math.floor(at) % n, f = at - Math.floor(at), j = (i + 1) % n;
  const back = THREE.MathUtils.lerp(fit.back[i], fit.back[j], f), front = THREE.MathUtils.lerp(fit.front[i], fit.front[j], f);
  const radius = THREE.MathUtils.lerp(back, front, across * .5 + .5) + out;
  return target.copy(fit.center).addScaledVector(fit.axis, across * WEBBING_WIDTH_M / 2).addScaledVector(side, Math.cos(turn) * radius).addScaledVector(up, Math.sin(turn) * radius);
}

export function createWebbingGeometry(fit: CollarFit): THREE.BufferGeometry {
  const n = fit.back.length, rows = WEBBING_PROFILE.length, positions: number[] = [], uvs: number[] = [], indices: number[] = [], p = new THREE.Vector3();
  // One column more than the turn has, so the weave runs right round.
  for (let i = 0; i <= n; i++) for (const [across, out] of WEBBING_PROFILE) {
    onCollar(fit, i / n * Math.PI * 2, across, out * (WEBBING_THICK_M + WEBBING_SINK_M) - WEBBING_SINK_M, p); positions.push(p.x, p.y, p.z); uvs.push(i / n * 44, across * .5 + .5);
  }
  for (let i = 0; i < n; i++) for (let k = 0; k + 1 < rows; k++) { const a = i * rows + k, b = a + rows; indices.push(a, b, a + 1, a + 1, b, b + 1); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); geometry.setIndex(indices); geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  for (let k = 0; k < rows; k++) { p.set(normal.getX(k) + normal.getX(n * rows + k), normal.getY(k) + normal.getY(n * rows + k), normal.getZ(k) + normal.getZ(n * rows + k)).normalize(); for (const at of [k, n * rows + k]) normal.setXYZ(at, p.x, p.y, p.z); }
  return geometry;
}

let weave: THREE.DataTexture | null = null;
/** Nylon webbing: a fine herringbone, two rows of stitching, and edges worn a little darker. */
export function webbingWeave(): THREE.DataTexture {
  if (weave) return weave;
  const wide = 16, high = 64, data = new Uint8Array(wide * high * 4);
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const v = (y + .5) / high, rib = Math.abs(((x + (y % 16 < 8 ? y : -y)) % 8 + 8) % 8 - 3.5) / 3.5, stitch = (Math.abs(v - .15) < .018 || Math.abs(v - .85) < .018) && x % 16 < 10;
    const light = stitch ? 1 : (.86 + .12 * rib) * (1 - .30 * Math.pow(Math.abs(v * 2 - 1), 6)) * (Math.abs(Math.abs(v - .5) - .35) < .045 ? .84 : 1), at = (y * wide + x) * 4;
    data[at] = Math.round(255 * light); data[at + 1] = Math.round(255 * (stitch ? 1 : light)); data[at + 2] = Math.round(255 * (stitch ? 1 : light)); data[at + 3] = 255;
  }
  weave = new THREE.DataTexture(data, wide, high, THREE.RGBAFormat); weave.name = 'collar-weave'; weave.colorSpace = THREE.SRGBColorSpace; weave.wrapS = THREE.RepeatWrapping; weave.generateMipmaps = true; weave.minFilter = THREE.LinearMipmapLinearFilter; weave.magFilter = THREE.LinearFilter; weave.anisotropy = 4; weave.needsUpdate = true;
  return weave;
}

const STEEL = new THREE.Color(0x9a9c9e), BRASS = new THREE.Color(0xb08a42);
/** The bottom of the neck, and either side of it, as turns round the collar. */
const THROAT = -Math.PI / 2;
export const BELL_DROP_M = .0085;

/** Every part carries its own colour; one metal draws them all. */
function merge(parts: readonly { geometry: THREE.BufferGeometry; color: THREE.Color }[]): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  for (const { geometry, color } of parts) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry, at = flat.getAttribute('position'), normal = flat.getAttribute('normal');
    for (let i = 0; i < at.count; i++) { positions.push(at.getX(i), at.getY(i), at.getZ(i)); normals.push(normal.getX(i), normal.getY(i), normal.getZ(i)); colors.push(color.r, color.g, color.b); }
    if (flat !== geometry) flat.dispose(); geometry.dispose();
  }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3)); out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return out;
}

/** Buckle and keeper on the near side, a brass name plate on the other, and the ring the bell hangs from: in the bind pose, like the webbing. */
export function createCollarHardware(fit: CollarFit): THREE.BufferGeometry {
  const parts: { geometry: THREE.BufferGeometry; color: THREE.Color }[] = [], at = new THREE.Vector3(), ahead = new THREE.Vector3(), out = new THREE.Vector3(), round = new THREE.Vector3(), across = new THREE.Vector3(), frame = new THREE.Matrix4();
  const place = (geometry: THREE.BufferGeometry, turn: number, lift: number, color: THREE.Color) => {
    onCollar(fit, turn, 0, lift, at); onCollar(fit, turn + .05, 0, lift, ahead); onCollar(fit, turn, 1, lift, across).sub(at).normalize(); round.copy(ahead).sub(at).addScaledVector(across, -ahead.dot(across) + at.dot(across)).normalize(); out.crossVectors(round, across);
    if (out.dot(at.clone().sub(fit.center)) < 0) { out.negate(); round.negate(); }
    geometry.applyMatrix4(frame.makeBasis(round, across, out).setPosition(at)); parts.push({ geometry, color });
  };
  const bar = (x: number, y: number, wide: number, high: number, thick = .0019) => new THREE.CapsuleGeometry(thick / 2, Math.max(wide, high) - thick, 2, 6).applyMatrix4(new THREE.Matrix4().makeRotationZ(wide > high ? Math.PI / 2 : 0).setPosition(x, y, 0));
  // Buckle: a steel frame with its tongue, and the keeper that holds the end down.
  const lift = WEBBING_THICK_M + .0006, tall = WEBBING_WIDTH_M + .0052, buckle = -.42;
  for (const g of [bar(-.0085, 0, .001, tall, .0024), bar(.0085, 0, .001, tall, .0024), bar(0, tall / 2 - .0012, .0194, .001, .0024), bar(0, .0012 - tall / 2, .0194, .001, .0024), bar(.0005, 0, .0170, .001, .0018)]) place(g, buckle, lift, STEEL);
  for (const y of [-1, 1]) place(bar(0, y * (WEBBING_WIDTH_M / 2 + .0008), .0042, .001, .0014), buckle + .42, lift, STEEL);
  place(bar(0, 0, .001, WEBBING_WIDTH_M + .0024, .0016), buckle + .42, lift, STEEL);
  // The name plate, bent to the neck and held by a rivet at each end.
  const plate = new THREE.BoxGeometry(.036, .0125, .0009, 8, 1, 1), p = plate.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getX(i) ** 2 * 7.5); plate.computeVertexNormals(); place(plate, Math.PI + .42, WEBBING_THICK_M + .0005, BRASS);
  for (const x of [-.0150, .0150]) place(new THREE.SphereGeometry(.0013, 6, 4).translate(x, 0, -x * x * 7.5), Math.PI + .42, WEBBING_THICK_M + .0010, STEEL);
  // The ring at the throat.
  place(new THREE.TorusGeometry(.0068, .0010, 5, 14).rotateY(Math.PI / 2).translate(0, 0, .0045), THROAT, WEBBING_THICK_M, STEEL);
  return merge(parts);
}

/** Where the bell hangs from, in the bind pose. */
export function bellAnchor(fit: CollarFit): THREE.Vector3 { return onCollar(fit, THROAT, 0, WEBBING_THICK_M + .0100, new THREE.Vector3()); }

/** A small brass field bell, its loop at the origin and its mouth below. */
export function createBellGeometry(): THREE.BufferGeometry {
  const y = -BELL_DROP_M, shape = [[.0008, 0], [.0052, -.0008], [.0072, -.0040], [.0080, -.0100], [.0092, -.0160], [.0112, -.0205], [.0118, -.0218], [.0104, -.0214], [.0074, -.0110], [.0008, -.0040]] as const;
  return merge([{ geometry: new THREE.LatheGeometry(shape.map(([r, h]) => new THREE.Vector2(r, y + h)), 14), color: BRASS }, { geometry: new THREE.TorusGeometry(.0044, .0009, 5, 10).translate(0, -.0046, 0), color: STEEL }, { geometry: new THREE.SphereGeometry(.0030, 7, 5).translate(0, y - .0210, 0), color: STEEL }]);
}

export function createHardwareMaterial(): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({ name: 'Collar metal', vertexColors: true, side: THREE.DoubleSide, specular: 0x9c9484, shininess: 46 });
}

/** The bell on its ring: a damped pendulum, shaken by the neck it hangs from. */
export class CollarBell {
  private at = new THREE.Vector3(); private was = new THREE.Vector3(); private speed = new THREE.Vector3(); private before = new THREE.Vector3();
  private hang = new THREE.Vector3(0, -1, 0); private rate = new THREE.Vector3(); private pull = new THREE.Vector3(); private turn = new THREE.Quaternion(); private down = new THREE.Vector3(0, -1, 0);
  private started = false;
  update(bell: THREE.Object3D, dt: number, reset: boolean): void {
    const parent = bell.parent!, seconds = Math.min(.05, Math.max(0, dt)); parent.updateWorldMatrix(true, false); parent.localToWorld(this.at.copy(bell.position));
    if (reset || !this.started) { this.was.copy(this.at); this.before.set(0, 0, 0); this.hang.set(0, -1, 0); this.rate.set(0, 0, 0); this.started = true; }
    else if (seconds > 0) {
      // Thrown by its anchor's change of speed, drawn down by its weight.
      this.speed.copy(this.at).sub(this.was).divideScalar(seconds); this.pull.copy(this.speed).sub(this.before).divideScalar(seconds).multiplyScalar(-1).clampLength(0, 40); this.pull.y -= 9.8; this.before.copy(this.speed); this.was.copy(this.at);
      const steps = Math.ceil(seconds / .006), h = seconds / steps;
      for (let i = 0; i < steps; i++) { this.rate.addScaledVector(this.pull, h * 34).multiplyScalar(Math.exp(-6.5 * h)); this.rate.addScaledVector(this.hang, -this.rate.dot(this.hang)); this.hang.addScaledVector(this.rate, h).normalize(); }
    }
    parent.getWorldQuaternion(this.turn).invert(); bell.quaternion.setFromUnitVectors(this.down, this.pull.copy(this.hang).applyQuaternion(this.turn).normalize());
  }
}

export function createCollarMaterial(faceted = false): THREE.MeshLambertMaterial {
  // Fluorescent blaze holds some of its color in shade and at dusk.
  return new THREE.MeshLambertMaterial({ color: BLAZE_ORANGE, emissive: BLAZE_ORANGE, emissiveIntensity: .22, flatShading: faceted });
}

/** Side (dog's left-right) and up-across-the-neck directions around the neck axis. */
function collarBasis(axis: THREE.Vector3): { side: THREE.Vector3; up: THREE.Vector3 } {
  const side = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3().crossVectors(axis, side).normalize();
  return { side, up };
}
