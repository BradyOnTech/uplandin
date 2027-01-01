import * as THREE from 'three';
/**
 * Cut-outs for the menu scenes (render-menu-scenes.mjs). Something flat is
 * drawn twice in two greys; wherever the picture changes between them, it is
 * seen, and wherever it does not, something stands in front of it.
 */
const flat = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false, side: THREE.DoubleSide });
const GROUND = /terrain|horizon ground|worn routes|far country|track|ground$|prairie$|burn|creek bed|margin|access|trails|Near turf|near floor|basal mat|sheet water|litter|Quail Fields$/i;
const OFF = 1 << 30;
let undo: (() => void)[] = [];
export function restore(): void { for (const step of undo.reverse()) step(); undo = []; }
/** By layer: the field's own systems switch `visible` back on as they update. */
const hide = (o: THREE.Object3D) => { const was = o.layers.mask; if (was === OFF) return; o.layers.mask = OFF; undo.push(() => { o.layers.mask = was; }); };
function animals(scene: THREE.Scene): void {
  scene.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh || /collar|chaff|gsp|grip|glove|forearm|Walnut|Bolt and|Safety/i.test(o.name)) hide(o); });
}
export function dress(scene: THREE.Scene): void { restore(); animals(scene); }
/** The sky, without its clouds, flat. `alone` leaves nothing in front of it. */
export function sky(scene: THREE.Scene, grey: number, alone: boolean): void {
  restore(); animals(scene); flat.color.setScalar(grey); flat.depthTest = flat.depthWrite = false;
  scene.traverse(o => {
    const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
    if (mesh.renderOrder === -30) { const was = mesh.material; mesh.material = flat; undo.push(() => { mesh.material = was; }); }
    else if (mesh.renderOrder === -20 || alone) hide(mesh);
  });
}
/** A flat screen standing where the dog stands, the bare ground taken away. */
export function screen(scene: THREE.Scene, grey: number, alone: boolean, at: [number, number, number], yaw: number): void {
  restore(); animals(scene); flat.color.setScalar(grey); flat.depthTest = flat.depthWrite = true;
  scene.traverse(o => { if ((o as THREE.Mesh).isMesh && (alone || GROUND.test(o.name) || GROUND.test(o.parent?.name ?? '') && !o.name)) hide(o); });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), flat); board.position.set(...at); board.rotation.y = yaw; board.frustumCulled = false; scene.add(board);
  undo.push(() => { scene.remove(board); board.geometry.dispose(); });
}
