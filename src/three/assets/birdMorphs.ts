import * as THREE from 'three';

/**
 * Static, cache-friendly pose targets shared by the bird meshes.
 *
 * Every effect is a morph target on the existing body or wing geometry: no
 * extra mesh, draw call or material, and no per-frame vertex edits. Targets
 * are created once per species alongside its geometry and driven by a single
 * influence weight on the pooled slot.
 *
 * Model space matches the other bird assets: +Z forward, +Y up, the shoulder
 * pivot at x = 0 on each wing. `side` is -1 for the left wing and +1 for the
 * right, matching the winding the wing meshes already use.
 */

const smoothstep = (value: number, low: number, high: number): number => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

function pushMorph(geometry: THREE.BufferGeometry, target: THREE.BufferGeometry, name: string): void {
  const position = target.getAttribute('position').clone() as THREE.BufferAttribute;
  position.name = name;
  const normal = target.getAttribute('normal').clone() as THREE.BufferAttribute;
  (geometry.morphAttributes.position ??= []).push(position);
  (geometry.morphAttributes.normal ??= []).push(normal);
  geometry.morphTargetsRelative = false;
}

/** Copy the base geometry's position/normal and shape one morph target. */
function morphTarget(geometry: THREE.BufferGeometry, deform: (position: THREE.BufferAttribute) => void): THREE.BufferGeometry {
  const target = geometry.clone();
  const position = target.getAttribute('position') as THREE.BufferAttribute;
  deform(position);
  position.needsUpdate = true;
  target.computeVertexNormals();
  return target;
}

export interface WingRecoverySpec {
  /** Span (m) from the shoulder to the wrist; inside this the wing is fixed. */
  hinge: number;
  /** Span (m) where the recovery fold reaches full strength. */
  full: number;
  /** Maximum fold angle (radians) at the tip of the hand. */
  fold: number;
  /** Carpal lift as a fraction of the folded distance (0 = flat fold). */
  lift?: number;
}

/**
 * Append the outer-hand recovery fold as the wing's first morph target.
 * The shoulder and inner wing stay anchored; past the wrist the hand swings
 * aft, shortens in span and lifts slightly, the anatomical difference between
 * a stiff paddle and a wing that opens on the drive and closes on the return.
 */
export function addWingRecoveryMorph(geometry: THREE.BufferGeometry, side: -1 | 1, spec: WingRecoverySpec): void {
  const lift = spec.lift ?? 0.14;
  const target = morphTarget(geometry, position => {
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), span = side * x;
      if (span <= spec.hinge) continue;
      const beyond = span - spec.hinge;
      const angle = spec.fold * smoothstep(span, spec.hinge, spec.full);
      position.setX(i, side * (span - beyond * (1 - Math.cos(angle))));
      position.setY(i, position.getY(i) + beyond * Math.sin(angle) * lift);
      position.setZ(i, position.getZ(i) - beyond * Math.sin(angle));
    }
  });
  pushMorph(geometry, target, 'recovery-fold');
  target.dispose();
  geometry.computeBoundingSphere();
}

export interface TailFanSpec {
  /** Model-space z where the tail joins the body; vertices there stay put. */
  rootZ: number;
  /** Fan angle (radians) at the outer edges of the tail at full weight. */
  spread: number;
  /** First tail vertex in the merged geometry; omitted scans z < rootZ. */
  firstVertex?: number;
}

/**
 * Append a tail fan as a morph target. Tail vertices yaw outward about the
 * body's vertical axis in proportion to their lateral offset and distance
 * behind the tail root, so the centre feathers stay straight while the outer
 * feathers open like a fan; tips shorten slightly as they swing out, never
 * lengthen. The body and tail root stay fixed.
 */
export function addTailFanMorph(geometry: THREE.BufferGeometry, spec: TailFanSpec): void {
  const base = geometry.getAttribute('position');
  const start = spec.firstVertex ?? 0;
  // Normalise against the widest included tail vertex so every species fans
  // to the requested angle without species-specific scale constants.
  let maxAbsX = 0, maxDepth = 0;
  for (let i = start; i < base.count; i++) {
    const z = base.getZ(i);
    if (spec.firstVertex === undefined && z >= spec.rootZ) continue;
    const depth = Math.max(0, spec.rootZ - z);
    if (depth <= 0) continue;
    maxAbsX = Math.max(maxAbsX, Math.abs(base.getX(i)));
    maxDepth = Math.max(maxDepth, depth);
  }
  if (maxAbsX <= 1e-6 || maxDepth <= 1e-6) {
    // An empty target would still add a draw-time morph attribute; skip it.
    return;
  }
  const target = morphTarget(geometry, position => {
    for (let i = start; i < position.count; i++) {
      const z = position.getZ(i);
      if (spec.firstVertex === undefined && z >= spec.rootZ) continue;
      const depth = Math.max(0, spec.rootZ - z);
      const weight = smoothstep(depth, 0, maxDepth);
      if (weight <= 0) continue;
      const x = position.getX(i);
      // Opposite-sign yaw for each side swings the tip outward: right (+x)
      // turns toward -Y, left (-x) toward +Y.
      const yaw = -spec.spread * (x / maxAbsX) * weight;
      const dx = x, dz = z - spec.rootZ;
      position.setX(i, dx * Math.cos(yaw) + dz * Math.sin(yaw));
      position.setZ(i, spec.rootZ - dx * Math.sin(yaw) + dz * Math.cos(yaw));
    }
  });
  pushMorph(geometry, target, 'tail-fan');
  target.dispose();
  geometry.computeBoundingSphere();
}
