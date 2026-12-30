import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isSculptedBird, parseBirdSculpt, SCULPT_NORMAL_GLSL } from '../src/three/assets/birdSculpt';
import { buildGamebird, WING_MORPHS } from '../src/three/assets/gamebird';
import { pheasantHeadLevel, pheasantWingLoad } from '../src/three/assets/pheasant';

const bytes = readFileSync(new URL('../src/three/assets/bird-ringneck.bin', import.meta.url));
const sculpt = parseBirdSculpt(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
const at = (g: THREE.BufferGeometry, name = '') => (name ? g.morphAttributes.position!.find(m => m.name === name) : g.getAttribute('position')) as THREE.BufferAttribute;
const extent = (a: THREE.BufferAttribute, axis: 0 | 1 | 2) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.count; i++) { const v = a.getComponent(i, axis); lo = Math.min(lo, v); hi = Math.max(hi, v); } return { lo, hi }; };
/** Shoulder pivot (birds.ts, the pheasant's shape). */
const SHOULDER = [.0339, .0168, .03696] as const;

describe('the sculpted rooster', () => {
  it('knows which birds have a sculpt, and refuses another file', () => {
    expect(isSculptedBird('ringneck')).toBe(true); expect(isSculptedBird('ringneck:hen')).toBe(false); expect(isSculptedBird('bobwhite')).toBe(false);
    expect(() => parseBirdSculpt(new ArrayBuffer(16))).toThrow('Not a bird file');
  });

  it.each([['high', 16500], ['lite', 4600]] as const)('is sound in every pose and within budget at %s', (quality, budget) => {
    const { colour, relief, ...level } = sculpt.levels[quality], drawn = [level.body, level.wingL, level.wingR, level.tail, level.legs];
    expect(drawn.reduce((n, g) => n + g.index!.count / 3, 0)).toBeLessThan(budget);
    for (const g of Object.values(level)) {
      const count = g.getAttribute('position').count; expect(Math.max(...(g.index!.array as Uint16Array))).toBeLessThan(count);
      for (const p of [g.getAttribute('position'), ...(g.morphAttributes.position ?? [])]) { expect(p.count).toBe(count); expect((p.array as Float32Array).every(v => Number.isFinite(v) && Math.abs(v) < .5)).toBe(true); }
      for (const n of [g.getAttribute('normal'), ...(g.morphAttributes.normal ?? [])]) for (let i = 0; i < count; i += 7) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 3);
    }
    for (const picture of [colour, relief]) { expect(new TextDecoder().decode(new Uint8Array(picture.userData.webp as ArrayBuffer, 8, 4))).toBe('WEBP'); expect(picture.flipY).toBe(false); }
  });

  it('carries every pose the plain bird does, in the same places, and one more', () => {
    const plain = buildGamebird('ringneck'), { body, wingL, wingR, tail } = sculpt.levels.high;
    expect(wingR.morphAttributes.position!.map(m => m.name)).toEqual([...WING_MORPHS, 'drive']);
    expect(body.morphAttributes.position!.map(m => m.name)).toEqual(plain.body.morphAttributes.position!.map(m => m.name));
    expect(tail.morphAttributes.position!.map(m => m.name)).toEqual(['fan']);
    for (const name of ['', ...WING_MORPHS]) expect(extent(at(wingL, name), 0).lo).toBeCloseTo(-extent(at(wingR, name), 0).hi, 4);
    // Nose to +Z about the same grip.
    expect(Math.abs(body.boundingBox!.max.z - plain.body.boundingBox!.max.z)).toBeLessThan(.02);
  });

  it('is an outside from every side', () => {
    const { body } = sculpt.levels.high, mesh = new THREE.Mesh(body, new THREE.MeshBasicMaterial({ side: THREE.FrontSide })), aim = new THREE.Vector3(.0013, .0017, .0021);
    for (const dir of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) {
      const from = new THREE.Vector3(...dir as [number, number, number]).multiplyScalar(.3).add(aim), hit = new THREE.Raycaster(from, aim.clone().sub(from).normalize()).intersectObject(mesh)[0];
      expect(hit).toBeDefined(); expect(hit.distance).toBeLessThan(.28);
    }
  });

  it('folds its wing on its flank, hangs it when carried, and bends it up under load', () => {
    const { body, wingR } = sculpt.levels.high, half = extent(at(body), 0).hi, folded = at(wingR, 'folded'), limp = at(wingR, 'carried-rest'), open = at(wingR), load = at(wingR, 'drive');
    expect(extent(folded, 0).hi + SHOULDER[0]).toBeLessThan(half + .012); expect(extent(folded, 0).lo + SHOULDER[0]).toBeGreaterThan(0);
    expect(extent(folded, 1).hi + SHOULDER[1]).toBeLessThan(extent(at(body), 1).hi);
    expect(extent(limp, 1).lo).toBeLessThan(-.09);
    let tip = 0; for (let i = 0; i < open.count; i++) if (open.getX(i) > open.getX(tip)) tip = i;
    expect(load.getY(tip) - open.getY(tip)).toBeGreaterThan(.04);
    for (let i = 0; i < open.count; i++) if (open.getX(i) < .03) expect(Math.abs(load.getY(i) - open.getY(i))).toBeLessThan(.002);
  });

  it('drops its neck when it is dead without moving the grip', () => {
    const { body } = sculpt.levels.high, base = at(body), limp = at(body, 'relaxed-neck'); let nose = 0;
    for (let i = 0; i < base.count; i++) { if (base.getZ(i) > base.getZ(nose)) nose = i; if (Math.abs(base.getZ(i)) < .035) expect(Math.abs(base.getY(i) - limp.getY(i))).toBeLessThan(1e-4); }
    expect(base.getY(nose) - limp.getY(nose)).toBeGreaterThan(.05);
  });

  it('keeps its head level on the climb and loads its wings on the downstroke only', () => {
    expect(pheasantHeadLevel(0)).toBe(0); expect(pheasantHeadLevel(-.4)).toBe(0); expect(pheasantHeadLevel(1.1)).toBeCloseTo(.52); expect(pheasantHeadLevel(3)).toBeCloseTo(.52);
    for (let i = 0; i < 200; i++) { const k = pheasantWingLoad(i / 90, 7, .3, false); expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThanOrEqual(1); }
    expect(pheasantWingLoad(2, 7, 0, true)).toBeCloseTo(.22);
  });

  it('reads its relief after the field\'s own shader chunk, not in place of it', () => {
    const birds = readFileSync(new URL('../src/three/subsystems/birds.ts', import.meta.url), 'utf8');
    expect(birds).toContain('`#include <normal_fragment_maps>\\n${relief}`'); expect(SCULPT_NORMAL_GLSL).toContain('discard');
  });
});
