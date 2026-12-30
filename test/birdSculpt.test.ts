import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isSculptedBird, parseBirdSculpt, SCULPT_MOUNTS, SCULPT_NORMAL_GLSL } from '../src/three/assets/birdSculpt';
import { buildGamebird, WING_MORPHS } from '../src/three/assets/gamebird';
import { pheasantHeadLevel, pheasantWingLoad, wingLoad } from '../src/three/assets/pheasant';

const sculptOf = (file: string) => { const bytes = readFileSync(new URL(`../src/three/assets/bird-${file}.bin`, import.meta.url)); return parseBirdSculpt(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer); };
const cock = sculptOf('ringneck'), hen = sculptOf('ringneck-hen'), quail = sculptOf('bobwhite'), chukar = sculptOf('chukar'), hun = sculptOf('hun'), sharptail = sculptOf('sharptail'), chicken = sculptOf('prairie-chicken');
const at = (g: THREE.BufferGeometry, name = '') => (name ? g.morphAttributes.position!.find(m => m.name === name) : g.getAttribute('position')) as THREE.BufferAttribute;
const extent = (a: THREE.BufferAttribute, axis: 0 | 1 | 2) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.count; i++) { const v = a.getComponent(i, axis); lo = Math.min(lo, v); hi = Math.max(hi, v); } return { lo, hi }; };
/** Shoulder pivots (birds.ts, by each bird's shape); how far a limp wing hangs, the hand bends and the head drops. */
const PHEASANT = { shoulder: [.0339, .0168, .03696], hangs: .09, bends: .04, drops: .05 } as const;
const QUAIL = { shoulder: [.03, .016, .028], hangs: .06, bends: .025, drops: .035 } as const;
const GROUSE = { shoulder: [.0354, .01792, .0336], hangs: .08, bends: .03, drops: .04 } as const;
const HUN = { shoulder: [.0366, .01888, .03136], hangs: .07, bends: .03, drops: .04 } as const;
const CHUKAR = { shoulder: [.0348, .01792, .02856], hangs: .075, bends: .03, drops: .04 } as const;

describe('the sculpted birds', () => {
  it('are known by name, and refuse another file', () => {
    expect(isSculptedBird('ringneck')).toBe(true); expect(isSculptedBird('ringneck:hen')).toBe(true); expect(cock.species).toBe('ringneck'); expect(hen.species).toBe('ringneck:hen'); expect(isSculptedBird('bobwhite')).toBe(true); expect(quail.species).toBe('bobwhite'); expect(isSculptedBird('chukar')).toBe(true); expect(chukar.species).toBe('chukar'); expect(isSculptedBird('hun')).toBe(true); expect(hun.species).toBe('hun'); expect(sharptail.species).toBe('sharptail'); expect(chicken.species).toBe('prairie-chicken'); expect(isSculptedBird('woodcock')).toBe(false);
    expect(() => parseBirdSculpt(new ArrayBuffer(16))).toThrow('Not a bird file');
  });

  it('tell the two prairie grouse apart by the tail: one long and pointed, one short and square', () => {
    const long = (g: THREE.BufferGeometry) => g.boundingBox!.max.z - g.boundingBox!.min.z;
    expect(long(sharptail.levels.high.tail)).toBeGreaterThan(long(chicken.levels.high.tail) * 1.3);
  });

  it('tell the hen from the cock at a glance: smaller, and with a much shorter tail', () => {
    const c = cock.levels.high, h = hen.levels.high, long = (g: THREE.BufferGeometry) => g.boundingBox!.max.z - g.boundingBox!.min.z;
    expect(long(h.tail)).toBeLessThan(long(c.tail) * .65); expect(long(h.tail)).toBeGreaterThan(long(c.tail) * .45);
    expect(long(h.body)).toBeLessThan(long(c.body)); expect(long(h.body)).toBeGreaterThan(long(c.body) * .88);
    expect(h.wingR.boundingBox!.max.x).toBeLessThan(c.wingR.boundingBox!.max.x * .95);
  });
});

describe.each([['rooster', cock, 'ringneck', PHEASANT], ['hen', hen, 'ringneck:hen', PHEASANT], ['quail', quail, 'bobwhite', QUAIL], ['chukar', chukar, 'chukar', CHUKAR], ['partridge', hun, 'hun', HUN], ['sharptail', sharptail, 'sharptail', GROUSE], ['prairie chicken', chicken, 'prairie-chicken', GROUSE]] as const)('the sculpted %s', (_, sculpt, id, build) => {
  const SHOULDER = build.shoulder;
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
    const plain = buildGamebird(id), { body, wingL, wingR, tail } = sculpt.levels.high;
    expect(wingR.morphAttributes.position!.map(m => m.name)).toEqual([...WING_MORPHS, 'drive']);
    expect(body.morphAttributes.position!.map(m => m.name)).toEqual(['relaxed-neck']);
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
    expect(extent(limp, 1).lo).toBeLessThan(-build.hangs);
    let tip = 0; for (let i = 0; i < open.count; i++) if (open.getX(i) > open.getX(tip)) tip = i;
    expect(load.getY(tip) - open.getY(tip)).toBeGreaterThan(build.bends);
    for (let i = 0; i < open.count; i++) if (open.getX(i) < .03) expect(Math.abs(load.getY(i) - open.getY(i))).toBeLessThan(.002);
  });

  it('meets its tail and legs where they are mounted', () => {
    const { body, tail, legs } = sculpt.levels.high, { tail: [ty, tz], hips: [hy, hz] } = SCULPT_MOUNTS[id], b = body.boundingBox!;
    // The tail's root is inside the rump and its feathers reach out behind; the feet stand below the belly.
    expect(tz + tail.boundingBox!.max.z).toBeGreaterThan(b.min.z + .01); expect(tz + tail.boundingBox!.min.z).toBeLessThan(b.min.z); expect(Math.abs(ty)).toBeLessThan(.02);
    const skin = at(body); let belly = 0; for (let i = 0; i < skin.count; i++) if (Math.abs(skin.getZ(i) - hz) < .015) belly = Math.min(belly, skin.getY(i));
    expect(hy + legs.boundingBox!.max.y).toBeGreaterThan(belly + .01); expect(hy + legs.boundingBox!.min.y).toBeLessThan(belly - .01); expect(Math.abs(hz)).toBeLessThan(.03);
  });

  it('drops its neck when it is dead without moving the grip', () => {
    const { body } = sculpt.levels.high, base = at(body), limp = at(body, 'relaxed-neck'); let nose = 0;
    for (let i = 0; i < base.count; i++) { if (base.getZ(i) > base.getZ(nose)) nose = i; if (Math.abs(base.getZ(i)) < .035) expect(Math.abs(base.getY(i) - limp.getY(i))).toBeLessThan(1e-4); }
    expect(base.getY(nose) - limp.getY(nose)).toBeGreaterThan(build.drops);
  });

  it('keeps its head level on the climb and loads its wings on the downstroke only', () => {
    expect(pheasantHeadLevel(0)).toBe(0); expect(pheasantHeadLevel(-.4)).toBe(0); expect(pheasantHeadLevel(1.1)).toBeCloseTo(.52); expect(pheasantHeadLevel(3)).toBeCloseTo(.52);
    for (let i = 0; i < 200; i++) { const k = pheasantWingLoad(i / 90, 7, .3, false); expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThanOrEqual(1); }
    expect(pheasantWingLoad(2, 7, 0, true)).toBeCloseTo(.22);
    // The quail's own beat drives hardest halfway through its downstroke.
    expect(wingLoad(Math.PI, 0, false)).toBeCloseTo(1); expect(wingLoad(0, 0, false)).toBe(0); expect(wingLoad(1, 1, true)).toBeCloseTo(.22);
  });

  it('reads its relief after the field\'s own shader chunk, not in place of it', () => {
    const birds = readFileSync(new URL('../src/three/subsystems/birds.ts', import.meta.url), 'utf8');
    expect(birds).toContain('`#include <normal_fragment_maps>\\n${relief}`'); expect(SCULPT_NORMAL_GLSL).toContain('discard');
  });
});
