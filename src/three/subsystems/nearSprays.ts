import * as THREE from 'three';

/** The leaf sprays of the trees around the eye. Every tree of one kind shares
 * a geometry; only those within `reach` metres are instanced, and the list is
 * refilled when the eye has moved a few metres. The material has already
 * shrunk a tree's sprays to nothing at that reach, so refilling never shows. */
export class NearSprays {
  readonly mesh: THREE.InstancedMesh;
  private readonly from = new THREE.Vector3(Infinity, 0, 0);
  private static readonly STEP = 3;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, private readonly trees: readonly THREE.Matrix4[], private readonly reach: number, name: string) {
    this.mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, trees.length));
    this.mesh.name = name; this.mesh.count = 0; this.mesh.visible = false; this.mesh.receiveShadow = true;
    // The set follows the eye; a whole-farm bounding sphere would say nothing.
    this.mesh.frustumCulled = false;
  }

  update(eye: THREE.Vector3): void {
    if (Math.hypot(eye.x - this.from.x, eye.z - this.from.z) < NearSprays.STEP) return;
    this.from.copy(eye);
    let n = 0;
    for (const tree of this.trees) {
      const e = tree.elements;
      if (Math.hypot(e[12] - eye.x, e[14] - eye.z) < this.reach + NearSprays.STEP) this.mesh.setMatrixAt(n++, tree);
    }
    this.mesh.count = n; this.mesh.visible = n > 0; this.mesh.instanceMatrix.needsUpdate = true;
  }
}
