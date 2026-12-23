import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildBobwhiteBody, buildBobwhiteWing } from '../src/three/assets/bobwhite';

const lum = (r: number, g: number, b: number): number => .2126 * r + .7152 * g + .0722 * b;

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
}

function vertexLum(colors: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): number {
  return lum(colors.getX(i), colors.getY(i), colors.getZ(i));
}

describe('Northern Bobwhite held and at-distance field marks', () => {
  it('keeps the authored compact envelope, triangle budget and flight morphs', () => {
    const body = buildBobwhiteBody(), left = buildBobwhiteWing(-1), right = buildBobwhiteWing(1);
    // 2016 body + 2 × 96 wing triangles: unchanged topology from the previous
    // authored model; the readability pass only re-paints vertices.
    expect(triangles(body)).toBe(2016);
    expect(triangles(left)).toBe(96);
    expect(triangles(right)).toBe(96);
    const box = new THREE.Box3().setFromBufferAttribute(body.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.x).toBeCloseTo(-.038, 3);
    expect(box.max.x).toBeCloseTo(.038, 3);
    expect(box.min.z).toBeCloseTo(-.119, 3);
    expect(box.max.z).toBeCloseTo(.132, 3);
    left.computeBoundingBox();
    right.computeBoundingBox();
    expect(right.boundingBox!.max.x).toBeCloseTo(.124, 5);
    expect(left.boundingBox!.min.x).toBeCloseTo(-.124, 5);
    expect(body.morphAttributes.position?.[0]?.name).toBe('tail-fan');
    expect(right.morphAttributes.position?.[0]?.name).toBe('recovery-fold');
    for (const geometry of [body, left, right]) geometry.dispose();
  });

  it('mottles the upper wing warm chestnut/brown without pale zebra strips, keeping the pale underwing', () => {
    const wing = buildBobwhiteWing(1);
    const position = wing.getAttribute('position'), normal = wing.getAttribute('normal'), color = wing.getAttribute('color');
    const top = { n: 0, r: 0, g: 0, b: 0, l: 0, min: 1, max: 0 };
    const under = { n: 0, r: 0, g: 0, b: 0, l: 0, min: 1, max: 0 };
    for (let i = 0; i < position.count; i += 3) {
      const ny = (normal.getY(i) + normal.getY(i + 1) + normal.getY(i + 2)) / 3;
      const t = ny > 0 ? top : under;
      let r = 0, g = 0, b = 0, l = 0;
      for (let k = 0; k < 3; k++) {
        const cr = color.getX(i + k), cg = color.getY(i + k), cb = color.getZ(i + k);
        r += cr / 3; g += cg / 3; b += cb / 3; l += lum(cr, cg, cb) / 3;
      }
      t.n++; t.r += r; t.g += g; t.b += b; t.l += l; t.min = Math.min(t.min, l); t.max = Math.max(t.max, l);
    }
    expect(top.n).toBe(48); expect(under.n).toBe(48);
    const topMean = top.l / top.n, underMean = under.l / under.n;
    // Upper surface: clustered warm brown, low contrast — no broad pale bands.
    expect(top.max).toBeLessThan(.22);
    expect(top.max - top.min).toBeLessThan(.10);
    expect(topMean).toBeGreaterThan(.08); expect(topMean).toBeLessThan(.18);
    expect(top.r / top.n).toBeGreaterThan(top.g / top.n);
    expect(top.g / top.n).toBeGreaterThan(top.b / top.n);
    expect(top.r / top.n).toBeGreaterThan((top.b / top.n) * 2.5);
    // Underside: still the pale buff flight read, clearly lighter than the top.
    expect(under.min).toBeGreaterThan(.30);
    expect(underMean).toBeGreaterThan(.38);
    expect(underMean).toBeGreaterThan(topMean + .25);
    wing.dispose();
  });

  it('gives the head warm crown colour, a broad white brow/cheek/throat field, narrow dark stripe and pale eye ring', () => {
    const body = buildBobwhiteBody(), p = body.getAttribute('position'), c = body.getAttribute('color');
    const insideHead = (x: number, y: number, z: number) =>
      (x / .026) ** 2 + ((y - .047) / .028) ** 2 + ((z - .082) / .032) ** 2 <= 1.02;
    let headN = 0, headWhite = 0, lowerWhite = 0, paleEyeRing = 0, maskNearEye = 0;
    const crown: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), l = vertexLum(c, i);
      if (insideHead(x, y, z)) {
        headN++;
        if (l > .65) headWhite++;
        if (y < .052 && z > .070 && l > .65) lowerWhite++;
        const ring = ((y - .0525) / .0085) ** 2 + ((z - .091) / .0105) ** 2;
        if (Math.abs(x) > .005 && ring < .95 && l > .62) paleEyeRing++;
        if (Math.abs(x) > .005 && y > .035 && y < .065 && z > .070 && z < .115 && l < .05) maskNearEye++;
      }
      // Top centre of the crown (side facial paint does not reach |x| < .006).
      if (y > .065 && Math.abs(x) < .006) crown.push(l);
    }
    expect(headN).toBeGreaterThan(300);
    // A large clean pale field: brow, cheek and throat are no longer a thin line.
    expect(headWhite).toBeGreaterThan(60);
    expect(lowerWhite).toBeGreaterThan(30);
    // The top of the head is warm chestnut mottling, never a near-black helmet.
    expect(crown.length).toBeGreaterThan(10);
    expect(Math.min(...crown)).toBeGreaterThan(.09);
    expect(Math.max(...crown)).toBeLessThan(.22);
    // A narrow dark eye-stripe remains, and there are pale orbital-ring vertices.
    expect(maskNearEye).toBeGreaterThanOrEqual(6);
    expect(paleEyeRing).toBeGreaterThanOrEqual(2);
    body.dispose();
  });

  it('gives the bill a readable horn-brown base darkening to the tip without changing its bounds', () => {
    const body = buildBobwhiteBody(), p = body.getAttribute('position'), c = body.getAttribute('color');
    let tipLum = Infinity, baseLums: number[] = [], maxZ = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), l = vertexLum(c, i);
      maxZ = Math.max(maxZ, z);
      if (z > .131) tipLum = Math.min(tipLum, l);
      // Cone base ring around the face front; ignore the white head vertices
      // that sit near the same z by looking within the bill's radius.
      if (z > .1075 && z < .1095 && Math.abs(x) <= .0105 && y > .030 && y < .052 && l < .12) baseLums.push(l);
    }
    expect(maxZ).toBeCloseTo(.132, 4);
    expect(tipLum).toBeLessThan(.04);
    expect(baseLums.length).toBeGreaterThan(0);
    expect(Math.max(...baseLums)).toBeGreaterThan(.06);
    expect(Math.max(...baseLums)).toBeGreaterThan(tipLum * 2);
    body.dispose();
    void vertexLum;
  });
});
