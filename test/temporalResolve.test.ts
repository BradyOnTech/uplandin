import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createSportingShotgun, type SportingAction } from '../src/three/assets/shotgun';
import { parseGloves } from '../src/three/assets/gloves';
import { CUT_METRES, isCut, jitterAt } from '../src/three/temporalResolve';
import { grainAt } from '../src/three/temporalGrain';
import { shaftStrength } from '../src/three/sunShafts';
import { GROUND_DETAIL_GLSL, installGroundRelief } from '../src/three/groundKit/groundDetail';

const ACTIONS: readonly SportingAction[] = ['pump', 'semi-auto', 'over-under', 'side-by-side'];

describe('temporal resolve', () => {
  it('jitters inside one pixel, evenly about its middle, and repeats', () => {
    const at = Array.from({ length: 16 }, (_, i) => jitterAt(i));
    for (const { x, y } of at) { expect(Math.abs(x)).toBeLessThanOrEqual(.5); expect(Math.abs(y)).toBeLessThanOrEqual(.5); }
    expect(Math.abs(at.reduce((sum, p) => sum + p.x, 0) / 16)).toBeLessThan(.06);
    expect(Math.abs(at.reduce((sum, p) => sum + p.y, 0) / 16)).toBeLessThan(.06);
    expect(new Set(at.map(p => `${p.x},${p.y}`)).size).toBe(16); expect(jitterAt(16)).toEqual(at[0]);
  });
  it('starts over on a cut, never on a stride or a quick swing', () => {
    const from = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, turn = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
    expect(isCut(from, new THREE.Vector3(.2, 0, 0), turn(.1))).toBe(false);
    expect(isCut(from, new THREE.Vector3(CUT_METRES + .1, 0, 0), turn(0))).toBe(true);
    expect(isCut(from, new THREE.Vector3(), turn(1.5))).toBe(true);
  });
  it('spreads the dither grain evenly over any few frames', () => {
    const grain = Array.from({ length: 8 }, (_, i) => grainAt(i)).sort((a, b) => a - b);
    for (let i = 1; i < grain.length; i++) expect(grain[i] - grain[i - 1]).toBeGreaterThan(.03);
    expect(grain[7]).toBeLessThan(1);
  });
  it('draws shafts for a low sun and none under a closed sky', () => {
    expect(shaftStrength(8, 0)).toBeGreaterThan(shaftStrength(60, 0));
    expect(shaftStrength(8, 1)).toBeLessThan(shaftStrength(8, 0) * .2);
  });
});

describe('gun and gloves', () => {
  const file = readFileSync(new URL('../src/three/assets/gloves.bin', import.meta.url));
  const gloves = parseGloves(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

  it('ships a glove for every hold, sized like a hand and lit from outside', () => {
    for (const name of [...ACTIONS.map(a => `support:${a}`), 'open', 'trigger', 'loading']) {
      const glove = gloves.get(name); expect(glove, name).toBeDefined();
      const position = glove!.getAttribute('position'), normal = glove!.getAttribute('normal');
      expect(position.count).toBe(normal.count);
      glove!.computeBoundingBox(); const size = glove!.boundingBox!.getSize(new THREE.Vector3());
      expect(Math.max(size.x, size.y, size.z), name).toBeGreaterThan(.08); expect(Math.max(size.x, size.y, size.z), name).toBeLessThan(.45);
      for (let i = 0; i < normal.count; i += 97) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 1);
    }
  });
  it('builds each fine gun to the plain gun\'s own shape and aim, with finite geometry', () => {
    for (const action of ACTIONS) {
      const plain = createSportingShotgun(action, { hands: false }), fine = createSportingShotgun(action, { hands: false, fine: true });
      const box = (gun: typeof plain) => new THREE.Box3().setFromObject(gun.root);
      expect(fine.bead.distanceTo(plain.bead), action).toBeLessThan(1e-6);
      expect(box(fine).min.distanceTo(box(plain).min), action).toBeLessThan(.02); expect(box(fine).max.distanceTo(box(plain).max), action).toBeLessThan(.02);
      fine.root.traverse(part => { if (part instanceof THREE.Mesh) for (const v of (part.geometry as THREE.BufferGeometry).getAttribute('position').array) if (!Number.isFinite(v)) throw new Error(`${action} ${part.name}`); });
      plain.dispose(); fine.dispose();
    }
  });
});

describe('ground relief on Lite', () => {
  it('asks for the lighter relief once, and takes it back for High', () => {
    const chunks = { common: '#define PI 3.14' };
    installGroundRelief(chunks, true); installGroundRelief(chunks, true);
    expect(chunks.common.match(/GROUND_RELIEF_LITE/g)).toHaveLength(1);
    installGroundRelief(chunks, false); expect(chunks.common).toBe('#define PI 3.14');
    expect(GROUND_DETAIL_GLSL.match(/#ifn?def GROUND_RELIEF_LITE/g)!.length).toBe(GROUND_DETAIL_GLSL.match(/#endif/g)!.length);
  });
});
