import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildBobwhiteBody, buildBobwhiteWing, poseBobwhiteFoldedWings } from '../src/three/assets/bobwhite';
import { addCarriedBirdPoses, poseCarriedBird } from '../src/three/carriedBirdPresentation';

/** Bounds of the vertices the renderer actually submits, including the mesh's
 * active morph weights. Geometry.applyMatrix4 transforms base attributes but
 * leaves morphAttributes in model space, and BufferGeometry.computeBoundingBox
 * includes every morph target whether it is weighted or not; measuring through
 * Mesh.getVertexPosition avoids both traps. */
function posedBounds(mesh: THREE.Mesh): THREE.Box3 {
  const box = new THREE.Box3(), point = new THREE.Vector3();
  const position = mesh.geometry.getAttribute('position');
  mesh.updateMatrixWorld(true);
  for (let i = 0; i < position.count; i++) {
    mesh.getVertexPosition(i, point);
    point.applyMatrix4(mesh.matrixWorld);
    box.expandByPoint(point);
  }
  return box;
}

describe('retrieved bobwhite silhouette', () => {
  it('keeps the actual folded wing geometry beside the torso and below the crown', () => {
    const body = buildBobwhiteBody();
    body.computeBoundingBox();
    const shoulder = [0.016, 0.028] as const;
    const bounds: THREE.Box3[] = [];
    for (const [side, x] of [[-1, -0.03], [1, 0.03]] as const) {
      const group = new THREE.Group();
      const other = new THREE.Group();
      group.position.set(x, shoulder[0], shoulder[1]);
      other.position.set(-x, shoulder[0], shoulder[1]);
      // The grounded/carried folded-wing fallback pose. Grounded birds reset
      // their flight recovery weight to zero in foldWings; no morph target is
      // active in this silhouette.
      poseBobwhiteFoldedWings(side < 0 ? group : other, side < 0 ? other : group);
      const geometry = buildBobwhiteWing(side);
      const mesh = new THREE.Mesh(geometry);
      mesh.morphTargetInfluences!.fill(0);
      group.add(mesh);
      group.updateMatrixWorld(true);
      const box = posedBounds(mesh);
      // A folded wing must not project above the entire head like a raised flight wing.
      expect(box.max.y).toBeLessThan(body.boundingBox!.max.y);
      // The span lies aft of the shoulder, along the body, instead of above it.
      expect(box.min.z).toBeLessThan(-0.08);
      expect(box.max.z).toBeLessThan(0.045);
      expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))).toBeLessThan(0.065);
      bounds.push(box);
      geometry.dispose();
    }
    expect(bounds[0].min.x).toBeCloseTo(-bounds[1].max.x, 6);
    expect(bounds[0].max.y).toBeCloseTo(bounds[1].max.y, 6);
    expect(bounds[0].min.z).toBeCloseTo(bounds[1].min.z, 6);
    body.dispose();
  });

  it('folds the carried wing via the carried-rest morph beside the torso and below the relaxed crown', () => {
    const body = buildBobwhiteBody();
    const left = buildBobwhiteWing(-1), right = buildBobwhiteWing(1);
    addCarriedBirdPoses(body, left, right, 'bobwhite');
    const bodyMesh = new THREE.Mesh(body);
    const leftGroup = new THREE.Group(), rightGroup = new THREE.Group();
    leftGroup.position.set(-0.03, 0.016, 0.028);
    rightGroup.position.set(0.03, 0.016, 0.028);
    const leftMesh = new THREE.Mesh(left), rightMesh = new THREE.Mesh(right);
    leftGroup.add(leftMesh); rightGroup.add(rightMesh);
    const root = new THREE.Group();
    root.add(bodyMesh, leftGroup, rightGroup);
    // The flattening carried pose (dog mouth / glove) runs after the folded
    // fallback and blends to the carried-rest weight at presence 1.
    poseBobwhiteFoldedWings(leftGroup, rightGroup);
    poseCarriedBird({ body: bodyMesh, wingL: leftGroup, wingR: rightGroup, wingLMesh: leftMesh, wingRMesh: rightMesh }, 1, 1, true);
    root.updateMatrixWorld(true);

    expect(bodyMesh.morphTargetInfluences![bodyMesh.morphTargetDictionary!['carried-rest']]).toBe(1);
    for (const mesh of [leftMesh, rightMesh]) {
      expect(mesh.morphTargetInfluences![mesh.morphTargetDictionary!['recovery-fold']]).toBe(0);
      expect(mesh.morphTargetInfluences![mesh.morphTargetDictionary!['carried-rest']]).toBe(1);
    }
    const bodyBox = posedBounds(bodyMesh), leftBox = posedBounds(leftMesh), rightBox = posedBounds(rightMesh);
    expect(leftBox.max.x).toBeLessThan(0);
    expect(rightBox.min.x).toBeGreaterThan(0);
    for (const box of [leftBox, rightBox]) {
      // Both carried wings stay beside their own flank, below the relaxed
      // crown, and within the compact resting width — never out like a plane.
      expect(box.max.y).toBeLessThan(bodyBox.max.y);
      expect(Math.min(Math.abs(box.min.x), Math.abs(box.max.x))).toBeGreaterThan(0.028);
      expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))).toBeLessThan(0.065);
      // The hanging hand stays a folded flap, not a wing extending below the
      // hand/body grip.
      expect(box.min.y).toBeGreaterThan(-0.11);
      expect(box.max.z).toBeLessThan(0.07);
      expect(box.min.z).toBeGreaterThan(-0.07);
    }
    for (const geometry of [body, left, right]) geometry.dispose();
  });
});
