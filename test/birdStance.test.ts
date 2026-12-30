import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BirdsSystem } from '../src/three/subsystems/birds';

/** The private poses, on a slot with a leg of a known length. */
type Poser = { poseSighting(s: unknown, camera: undefined): void; poseRunner(s: unknown, above: number): void; standLift(s: unknown, pitch: number, swing: number): number };

const LEG = .05, HIPS = [-.03, -.012] as const, GROUND = 3;
function bird() {
  const system = Object.create(BirdsSystem.prototype) as Poser & Record<string, unknown>;
  const legs = new THREE.BoxGeometry(.004, LEG, .004).translate(0, -LEG / 2, 0);
  Object.assign(system, { speciesGeos: new Map([['chukar', { legs, legL: legs, legR: legs, sculpted: true }]]), foldWings: () => undefined, viewHeight: () => 600 });
  const root = new THREE.Group(), legMesh = new THREE.Mesh(legs), legMeshR = new THREE.Mesh(legs);
  for (const leg of [legMesh, legMeshR]) { leg.position.set(0, ...HIPS); root.add(leg); }
  const slot = { root, legMesh, legMeshR, species: { id: 'chukar' }, visualScale: 1.12, x: 0, z: 0, y: GROUND + .02, running: false, stride: 0, runYaw: .7 };
  const lowest = () => { root.updateMatrixWorld(true); return Math.min(...[legMesh, legMeshR].filter(m => m.visible).map(m => new THREE.Box3().setFromObject(m, true).min.y)); };
  return { system, slot, lowest };
}

describe('a bird on the ground', () => {
  it('stands with its feet on the ground, not in it', () => {
    const { system, slot, lowest } = bird();
    system.poseSighting(slot, undefined);
    expect(Math.abs(lowest() - GROUND)).toBeLessThan(.006);
  });

  it('keeps a foot on the ground through its whole running stride', () => {
    const { system, slot, lowest } = bird(); slot.running = true;
    for (let k = 0; k < 24; k++) {
      slot.stride = k / 24 * Math.PI * 2; system.poseSighting(slot, undefined);
      expect(Math.abs(lowest() - GROUND)).toBeLessThan(.015);
    }
  });
});
