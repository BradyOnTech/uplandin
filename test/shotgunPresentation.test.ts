import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createSportingShotgun } from '../src/three/assets/shotgun';

describe('sporting shotgun presentation', () => {
  it('cycles the pump and support grip from the shot event even when recoil samples are zero', () => {
    for (const fps of [10, 30, 60, 120]) {
      const model = createSportingShotgun('pump');
      const fore = model.root.getObjectByName('Walnut forend')!;
      const hand = model.root.getObjectByName('Left glove and canvas cuff')!;
      model.fire();
      let maximum = 0;
      for (let i = 0; i < fps / 2; i++) {
        model.update(0, 0, 0, 0, 1 / fps);
        maximum = Math.max(maximum, fore.position.z);
        expect(hand.position.z).toBeCloseTo(fore.position.z, 10);
      }
      expect(maximum).toBeGreaterThan(.07);
      expect(fore.position.z).toBeCloseTo(0, 10);
      model.dispose();
    }
  });

  it.each(['pump', 'semi-auto', 'over-under', 'side-by-side'] as const)('bakes smooth finish variation into the %s without adding materials or draw calls', action => {
    const model = createSportingShotgun(action);
    const materials = new Set<THREE.MeshStandardMaterial>();
    const finishNames = new Set(['Blued steel', 'Worn steel edge', 'Walnut', 'Glove leather and trim', 'Canvas cuff', 'Silver action']);
    let colouredMeshes = 0;
    model.root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const material = object.material as THREE.MeshStandardMaterial;
      materials.add(material);
      if (finishNames.has(material.name)) expect(material.flatShading, `${material.name} stays smooth`).toBe(false);
      if (!material.vertexColors) return;
      colouredMeshes++;
      const position = object.geometry.getAttribute('position');
      const color = object.geometry.getAttribute('color');
      if (!position || !color) throw new Error(`${material.name} is missing geometry attributes`);
      expect(color.count).toBe(position.count);
      if (!finishNames.has(material.name)) return;
      let min = Infinity, max = -Infinity;
      for (let i = 0; i < color.count; i++) {
        const light = color.getX(i) + color.getY(i) + color.getZ(i);
        min = Math.min(min, light); max = Math.max(max, light);
      }
      expect(max - min, `${material.name} finish variation`).toBeGreaterThan(.005);
    });
    expect(colouredMeshes).toBeGreaterThan(3);
    // Leather, trim, stitching and reinforcement patches share one material
    // per glove instead of adding a draw for every finish.
    expect([...materials].filter(material => material.name === 'Glove leather and trim')).toHaveLength(1);
    for (const name of ['Support grip hand', 'Support open hand', 'Right glove and canvas cuff', 'Shell-loading left glove']) {
      expect(model.root.getObjectByName(name), name).toBeDefined();
    }
    model.dispose();
  });

  it('swaps between the forend grip and a dedicated open receiving hand with one glove draw', () => {
    const model = createSportingShotgun('pump');
    const left = model.root.getObjectByName('Left glove and canvas cuff')!;
    const grip = model.root.getObjectByName('Support grip hand')!;
    const open = model.root.getObjectByName('Support open hand')!;
    const pose = { position: new THREE.Vector3(-.16, -.30, -.66),
      quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(.68, -.20, .10, 'YXZ')) };
    model.update(0, 0, 0, 0, 0);
    expect(grip.visible).toBe(true); expect(open.visible).toBe(false);
    model.holdHand({ ...pose, open: true }); model.update(0, 0, 0, 0, 0);
    expect(left.visible).toBe(true); expect(open.visible).toBe(true); expect(grip.visible).toBe(false);
    model.root.updateMatrixWorld(true);
    expect(left.localToWorld(model.handGrip.clone()).distanceTo(pose.position)).toBeLessThan(1e-6);
    // The open variant reaches forward in the palm's local space with fanned
    // fingers, rather than reusing the compact forend wrap.
    expect(new THREE.Box3().setFromObject(open).min.z).toBeLessThan(new THREE.Box3().setFromObject(grip).min.z - .02);
    let draws = 0;
    left.traverseVisible(object => { if (object instanceof THREE.Mesh) draws++; });
    expect(draws).toBe(1);
    model.holdHand({ ...pose, open: false }); model.update(0, 0, 0, 0, 0);
    expect(open.visible).toBe(false); expect(grip.visible).toBe(true);
    draws = 0; left.traverseVisible(object => { if (object instanceof THREE.Mesh) draws++; });
    expect(draws).toBe(1);
    model.holdHand(null); model.update(0, 0, 0, 0, 0);
    expect(grip.visible).toBe(true); expect(open.visible).toBe(false);
    expect(left.position.length()).toBe(0);
    model.dispose();
  });

  it.each(['pump', 'semi-auto'] as const)('holds loading shells in a dedicated grip and returns to ready within the existing %s budget', action => {
    const model = createSportingShotgun(action);
    const support = model.root.getObjectByName('Left glove and canvas cuff')!;
    const loading = model.root.getObjectByName('Loading grip')!;
    const shell = model.root.getObjectByName('Visible loading shell')!;
    for (const missing of [1, 2, 3]) {
      const duration = .55 + missing * .38;
      for (let i = 0; i < missing; i++) {
        model.update(.55 + (i + .6) * .38, duration, missing, 0, 0);
        expect(support.visible).toBe(false);
        expect(loading.visible).toBe(true);
        expect(shell.visible).toBe(true);
        expect(shell.parent).toBe(loading);
        const stats = { draws: 0, triangles: 0 };
        model.root.traverseVisible(o => {
          if (o instanceof THREE.Mesh) {
            stats.draws++;
            stats.triangles += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3;
          }
        });
        expect(stats.draws).toBeLessThanOrEqual(18);
        expect(stats.triangles).toBeLessThanOrEqual(3300);
      }
      model.update(duration - .04, duration, missing, 0, 0);
      expect(support.visible).toBe(true);
      expect(loading.visible).toBe(false);
      const returningDistance = support.position.length();
      model.update(duration - .01, duration, missing, 0, 0);
      expect(support.position.length()).toBeLessThan(returningDistance);
      model.update(0, 0, 0, 0, 0);
      expect(support.visible).toBe(true);
      expect(loading.visible).toBe(false);
      expect(support.position.length()).toBe(0);
    }
    model.dispose();
  });
});
