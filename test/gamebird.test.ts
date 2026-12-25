import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildGamebird, gamebirdTexture, WING_MORPHS, type GamebirdId } from '../src/three/assets/gamebird';
import { ATLAS_H, ATLAS_W, CELLS } from '../src/three/assets/gamebirdCoats';

const IDS: GamebirdId[] = ['ringneck', 'ringneck:hen', 'bobwhite', 'sharptail', 'prairie-chicken', 'hun', 'chukar'];
/** Shoulder pivot (birds.ts) and the wing the flight model was tuned with. */
const FRAME: Record<string, { span: number; shoulder: [number, number, number] }> = {
  ringneck: { span: .158, shoulder: [.0339, .0168, .03696] }, 'ringneck:hen': { span: .158, shoulder: [.0339, .0168, .03696] },
  bobwhite: { span: .124, shoulder: [.03, .016, .028] }, sharptail: { span: .186, shoulder: [.0354, .01792, .0336] }, 'prairie-chicken': { span: .186, shoulder: [.0354, .01792, .0336] },
  hun: { span: .15376, shoulder: [.0366, .01888, .03136] }, chukar: { span: .15872, shoulder: [.0348, .01792, .02856] },
};
const parts = (id: GamebirdId, detail: 'high' | 'lite' = 'high') => { const b = buildGamebird(id, detail); return [b.body, b.wingL, b.wingR, ...(b.tail ? [b.tail] : [])]; };
const triangles = (g: THREE.BufferGeometry) => g.index!.count / 3;
const extent = (a: THREE.BufferAttribute, axis: 0 | 1 | 2) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.count; i++) { const v = a.getComponent(i, axis); lo = Math.min(lo, v); hi = Math.max(hi, v); } return { lo, hi }; };
const morph = (g: THREE.BufferGeometry, name: string) => g.morphAttributes.position!.find(m => m.name === name) as THREE.BufferAttribute;

describe('the painted gamebirds', () => {
  it.each(IDS)('%s has sound surfaces in every pose, on both tiers, within budget', id => {
    for (const [detail, budget] of [['high', 6000], ['lite', 2900]] as const) {
      const list = parts(id, detail);
      expect(list.reduce((n, g) => n + triangles(g), 0)).toBeLessThan(budget);
      for (const g of list) {
        const count = g.getAttribute('position').count;
        expect(g.groups).toHaveLength(0);
        for (const name of ['normal', 'uv', 'color']) expect(g.getAttribute(name).count).toBe(count);
        for (const p of [g.getAttribute('position'), ...g.morphAttributes.position!]) { expect(p.count).toBe(count); expect(Array.from(p.array as Float32Array).every(Number.isFinite)).toBe(true); }
        for (const n of [g.getAttribute('normal'), ...g.morphAttributes.normal!]) for (let i = 0; i < count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 3);
        const uv = g.getAttribute('uv').array as Float32Array;
        expect(Array.from(uv).every(v => v > 0 && v < 1)).toBe(true);
        g.dispose();
      }
    }
  });

  it.each(IDS)('%s keeps the span, body and grip its flight was tuned with', id => {
    const { body, wingL, wingR } = buildGamebird(id), { span } = FRAME[id];
    expect(extent(wingR.getAttribute('position') as THREE.BufferAttribute, 0).hi).toBeGreaterThan(span * .97);
    expect(extent(wingR.getAttribute('position') as THREE.BufferAttribute, 0).hi).toBeLessThan(span * 1.02);
    expect(wingL.boundingBox!.min.x).toBeCloseTo(-wingR.boundingBox!.max.x, 6);
    // Built about the carry grip, nose to +Z.
    expect(body.boundingBox!.max.z).toBeGreaterThan(.11); expect(body.boundingBox!.max.z).toBeLessThan(.185);
    const x = extent(body.getAttribute('position') as THREE.BufferAttribute, 0);
    expect(x.hi - x.lo).toBeLessThan(.11); expect(Math.abs(x.hi + x.lo)).toBeLessThan(.002);
  });

  it.each(IDS)('%s shows an outside from every side', id => {
    const { body, wingR } = buildGamebird(id), skin = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
    const hits = (g: THREE.BufferGeometry, from: THREE.Vector3, to: THREE.Vector3) => new THREE.Raycaster(from, to.clone().sub(from).normalize()).intersectObject(new THREE.Mesh(g, skin));
    for (const dir of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) expect(hits(body, new THREE.Vector3(...dir as [number, number, number]).multiplyScalar(.3).add(new THREE.Vector3(.0013, .0017, .0021)), new THREE.Vector3(.0013, .0017, .0021)).length).toBeGreaterThan(0);
    const { span } = FRAME[id];
    for (const s of [.2, .45, .7]) for (const [y, cells] of [[.2, ['covert', 'secondary', 'primary']], [-.2, ['lining', 'under']]] as const) {
      const at = new THREE.Vector3(s * span, 0, -.004), hit = hits(wingR, at.clone().setY(y), at)[0];
      expect(hit).toBeDefined();
      // Plumage above, pale lining below: never the wrong way out.
      const u = hit.uv!.x * ATLAS_W, v = hit.uv!.y * ATLAS_H;
      expect(cells.some(name => { const c = CELLS[name]; return u >= c.x && u <= c.x + c.w && v >= c.y && v <= c.y + c.h; })).toBe(true);
    }
  });

  it.each(IDS)('%s folds its hand on the upstroke about a still arm', id => {
    const { wingL, wingR } = buildGamebird(id), { span } = FRAME[id];
    for (const [side, wing] of [[-1, wingL], [1, wingR]] as const) {
      expect(wing.morphAttributes.position!.map(m => m.name)).toEqual([...WING_MORPHS]);
      const base = wing.getAttribute('position') as THREE.BufferAttribute, fold = morph(wing, 'recovery-fold');
      let open = 0, closed = 0;
      for (let i = 0; i < base.count; i++) {
        open = Math.max(open, side * base.getX(i)); closed = Math.max(closed, side * fold.getX(i));
        if (side * base.getX(i) < span * .3 && base.getZ(i) > 0) expect(Math.hypot(base.getX(i) - fold.getX(i), base.getY(i) - fold.getY(i), base.getZ(i) - fold.getZ(i))).toBeLessThan(.004);
        if (side * base.getX(i) > span * .9) expect(fold.getZ(i)).toBeLessThan(base.getZ(i) - span * .18);
      }
      expect(closed / open).toBeLessThan(.86);
    }
  });

  it.each(IDS)('%s lays its folded wing on its flank, and lets it hang when carried', id => {
    const { body, wingR } = buildGamebird(id), { shoulder } = FRAME[id];
    const folded = morph(wingR, 'folded'), limp = morph(wingR, 'carried-rest'), base = body.getAttribute('position') as THREE.BufferAttribute;
    const half = extent(base, 0).hi;
    const x = extent(folded, 0), y = extent(folded, 1), z = extent(folded, 2);
    expect(x.hi + shoulder[0]).toBeLessThan(half + .009);
    expect(x.lo + shoulder[0]).toBeGreaterThan(0);
    expect(y.hi + shoulder[1]).toBeLessThan(extent(base, 1).hi);
    expect(z.hi + shoulder[2]).toBeLessThan(.06); expect(z.lo + shoulder[2]).toBeLessThan(-.05); expect(z.lo + shoulder[2]).toBeGreaterThan(-.16);
    // Limp, the hand drops well below the shoulder and stays near the body.
    expect(extent(limp, 1).lo).toBeLessThan(-.07); expect(extent(limp, 0).hi).toBeLessThan(.07);
  });

  it.each(IDS)('%s relaxes its neck without moving the grip', id => {
    const { body } = buildGamebird(id), base = body.getAttribute('position') as THREE.BufferAttribute, limp = morph(body, id.startsWith('ringneck') ? 'relaxed-neck' : 'carried-rest');
    expect(body.morphAttributes.position![0].name).toBe(id.startsWith('ringneck') ? 'relaxed-neck' : 'tail-fan');
    let drop = 0, nose = -Infinity, at = 0;
    for (let i = 0; i < base.count; i++) {
      if (Math.abs(base.getZ(i)) < .035) expect(Math.hypot(base.getX(i) - limp.getX(i), base.getY(i) - limp.getY(i), base.getZ(i) - limp.getZ(i))).toBeLessThan(1e-6);
      if (base.getZ(i) > nose) { nose = base.getZ(i); at = i; }
    }
    drop = base.getY(at) - limp.getY(at);
    expect(drop).toBeGreaterThan(.05);
  });

  it('gives each bird its own tail: a rooster\'s streamers, a hen\'s shorter, a sharptail\'s point, a square fan for the rest', () => {
    const long = (id: GamebirdId) => -extent(buildGamebird(id).tail!.getAttribute('position') as THREE.BufferAttribute, 2).lo;
    expect(long('ringneck')).toBeGreaterThan(long('ringneck:hen') * 1.4);
    const width = (id: GamebirdId) => {
      const { body } = buildGamebird(id), fan = morph(body, 'tail-fan'), end = extent(fan, 2).lo; let wide = 0;
      for (let i = 0; i < fan.count; i++) if (fan.getZ(i) < end + .012) wide = Math.max(wide, Math.abs(fan.getX(i)));
      return wide;
    };
    expect(width('sharptail')).toBeLessThan(.014);
    for (const id of ['bobwhite', 'prairie-chicken', 'hun', 'chukar'] as const) expect(width(id)).toBeGreaterThan(.018);
    for (const id of IDS) { const b = buildGamebird(id), g = b.tail ?? b.body, name = b.tail ? 'fan' : 'tail-fan';
      const rear = (a: THREE.BufferAttribute) => { let wide = 0; const base = g.getAttribute('position'); for (let i = 0; i < a.count; i++) if (base.getZ(i) < (b.tail ? -.06 : -.115)) wide = Math.max(wide, Math.abs(a.getX(i))); return wide; };
      expect(rear(morph(g, name))).toBeGreaterThan(rear(g.getAttribute('position') as THREE.BufferAttribute) * 1.4); }
  });
});

describe('their plumage', () => {
  /** Mean sRGB colour of a patch of an atlas cell, 0..1 across the cell. */
  const paints = new Map<GamebirdId, THREE.DataTexture>();
  const mean = (id: GamebirdId, cell: keyof typeof CELLS, x0: number, x1: number, y0: number, y1: number) => {
    if (!paints.has(id)) paints.set(id, gamebirdTexture(id));
    const { data, width } = paints.get(id)!.image as { data: Uint8Array; width: number }, c = CELLS[cell], sum = [0, 0, 0]; let n = 0;
    for (let y = Math.floor(c.y + y0 * c.h); y < c.y + y1 * c.h; y++) for (let x = Math.floor(c.x + x0 * c.w); x < c.x + x1 * c.w; x++) { for (let k = 0; k < 3; k++) sum[k] += data[(y * width + x) * 4 + k]; n++; }
    return { r: sum[0] / n, g: sum[1] / n, b: sum[2] / n, light: (sum[0] * .3 + sum[1] * .59 + sum[2] * .11) / n };
  };
  // Across the body cell the back is .5 and the belly 0 and 1; along it, 0 is the rump and 1 the bill.
  const back = (id: GamebirdId) => mean(id, 'body', .42, .58, .25, .5), belly = (id: GamebirdId) => mean(id, 'body', 0, .08, .3, .5);

  it('tells the birds apart by the marks a hunter knows them by', () => {
    const at = (z: number) => (z + .108) / .273;
    const head = mean('ringneck', 'body', .3, .34, at(.108), at(.118)), ring = mean('ringneck', 'body', .4, .6, at(.079), at(.084)), breast = mean('ringneck', 'body', .15, .25, at(.03), at(.045));
    expect(head.g).toBeGreaterThan(head.r * 1.5); expect(ring.light).toBeGreaterThan(190); expect(breast.r).toBeGreaterThan(breast.g * 1.7);
    const hen = mean('ringneck:hen', 'body', .4, .6, .66, .72); expect(hen.light).toBeLessThan(180); expect(hen.r).toBeGreaterThan(hen.g);
    // White throat under a chestnut crown.
    expect(mean('bobwhite', 'body', .1, .16, .86, .93).light).toBeGreaterThan(mean('bobwhite', 'body', .46, .54, .86, .93).light + 60);
    expect(back('chukar').b).toBeGreaterThan(back('hun').b + 20);
    // Rust outer tails on the Hun and chukar; white on a sharptail, dark on a prairie chicken.
    for (const id of ['hun', 'chukar'] as const) { const t = mean(id, 'tailOuter', .2, .8, .2, .8); expect(t.r).toBeGreaterThan(t.b * 2); }
    expect(mean('sharptail', 'tailOuter', .2, .8, .2, .8).light).toBeGreaterThan(200); expect(mean('prairie-chicken', 'tailOuter', .2, .8, .2, .8).light).toBeLessThan(70);
    // From below a sharptail is a pale bird and a rooster a dark one.
    expect(belly('sharptail').light).toBeGreaterThan(back('sharptail').light + 40); expect(belly('ringneck').light).toBeLessThan(70);
  });

  it('keeps every underwing pale and every sheet fully opaque', () => {
    for (const id of IDS) {
      expect(mean(id, 'lining', .1, .9, .1, .9).light).toBeGreaterThan(130);
      const { data } = paints.get(id)!.image as { data: Uint8Array }; let clear = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) clear++;
      expect(clear).toBe(0);
      const plain = mean(id, 'plain', .1, .9, .1, .9); expect(plain.light).toBeGreaterThan(240);
    }
  });

  it('paints a quarter-size sheet for phones, the same bird', () => {
    for (const id of ['ringneck', 'chukar'] as const) {
      const lite = gamebirdTexture(id, 'lite').image as { data: Uint8Array; width: number; height: number };
      expect([lite.width, lite.height]).toEqual([ATLAS_W / 2, ATLAS_H / 2]);
      let a = 0, b = 0; for (let i = 0; i < lite.data.length; i += 4) a += lite.data[i + 1]; const full = paints.get(id)!.image as { data: Uint8Array }; for (let i = 0; i < full.data.length; i += 4) b += full.data[i + 1];
      expect(Math.abs(a / lite.data.length - b / full.data.length) * 4).toBeLessThan(4);
    }
  });
});
