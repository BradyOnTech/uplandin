import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addTailFanMorph, addWingRecoveryMorph } from './birdMorphs';

// Northern Bobwhite (Colinus virginianus) field marks after the handoff
// read: warm rufous-chestnut crown and upperparts with subtle darker feather
// centres, a bold white supercilium and cheek/throat field, a narrow dark
// eye-stripe, a pale orbital ring for a readable eye, and a warm horn-dark
// bill. The upper wing is mottled chestnut/brown with narrow feather edges
// (the old chord-wise chestnut/buff strips looked like zebra bars on the
// drooped carried wing); the pale buff underwing is kept for the flush read.
const CHESTNUT = new THREE.Color(0x8b5e3c);
const UMBER = new THREE.Color(0x3f3024);
const CINNAMON = new THREE.Color(0xa9764a);
const BUFF = new THREE.Color(0xccb485);
const IVORY = new THREE.Color(0xf0e7d0);
const MASK = new THREE.Color(0x2e231a);
const INK = new THREE.Color(0x221e1a);
const BILL_BASE = new THREE.Color(0x5c5143);
const BILL_TIP = new THREE.Color(0x2e2822);

/** Fold the span aft along the flanks, with the feather surfaces against the body. */
export function poseBobwhiteFoldedWings(left: THREE.Group, right: THREE.Group): void {
  left.rotation.set(0.95, -1.36, 0.15, 'YXZ');
  right.rotation.set(0.95, 1.36, -0.15, 'YXZ');
}

function paint(geometry: THREE.BufferGeometry, colorAt: (x: number, y: number, z: number, out: THREE.Color) => void): THREE.BufferGeometry {
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    colorAt(position.getX(i), position.getY(i), position.getZ(i), color);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}
function ellipsoid(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.Color, segments = 12): THREE.BufferGeometry {
  return paint(new THREE.SphereGeometry(1, segments, 8).scale(sx, sy, sz).translate(x,y,z), (_x,_y,_z,out) => out.copy(color));
}
function combine(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const joined = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  joined.computeBoundingSphere();
  return joined;
}

/** Compact rounded gamebird, with a bobwhite's white brow and cheek field
 * over a narrow dark eye-stripe, and a warm rufous crown and back. */
export function buildBobwhiteBody(): THREE.BufferGeometry {
  const torso = paint(new THREE.SphereGeometry(1, 16, 10).scale(0.038,0.038,0.085).translate(0,0.002,-0.009), (x,y,z,out) => {
    const back = THREE.MathUtils.smoothstep(y, -0.013, 0.025);
    out.copy(BUFF).lerp(CHESTNUT, back);
    // Broad feather scallops and a low mantle mottle: fine enough at hand
    // distance, still warm chestnut/brown rather than a flat dark slab.
    const row = Math.sin(z * 165 + Math.abs(x) * 73);
    const mottle = Math.sin(z * 46 - Math.abs(x) * 95 + 1.3);
    if (row > 0.35) out.lerp(UMBER, 0.20 * (1 - back * 0.4));
    if (mottle > 0.25) out.lerp(UMBER, 0.08 * back);
    if (mottle < -0.35) out.lerp(CINNAMON, 0.10 * back);
    if (row < -0.7) out.lerp(IVORY, 0.14 * (1 - back * 0.3));
  });
  const neck = paint(new THREE.SphereGeometry(1, 16, 12).scale(0.025,0.029,0.031).translate(0,0.026,0.056), (x,y,z,out) => {
    // The white throat/cheek field carries onto the front of the neck; the
    // lower breast warms back into chestnut-buff.
    out.copy(BUFF).lerp(CHESTNUT, 0.22);
    if (z > 0.052 && y > 0.012) out.lerp(IVORY, 0.85);
    if (y < 0.008) out.lerp(CHESTNUT, 0.55);
  });
  const head = paint(new THREE.SphereGeometry(1, 16, 12).scale(0.026,0.028,0.032).translate(0,0.047,0.082), (x,y,z,out) => {
    // Rufous-chestnut crown with subtle dark feather centres; never a black cap.
    out.copy(CHESTNUT);
    const crownMottle = 0.5 + 0.5 * Math.sin(z * 170 + Math.abs(x) * 90 + 0.8);
    if (y > 0.058) out.lerp(UMBER, 0.12 + crownMottle * 0.14);
    if (Math.abs(x) > 0.005) {
      // Brow line sweeps from the bill, above the eye, to the nape.
      const line = 0.0505 + (z - 0.085) * 0.10;
      if (y > line + 0.003 && y < line + 0.015) out.copy(IVORY);
      // Narrow warm-dark eye-stripe through the eye.
      else if (y > line - 0.0055 && y <= line + 0.003) out.copy(MASK);
      // White cheek/throat field below the stripe, forward of the nape.
      else if (y <= line - 0.0055 && z > 0.069) out.copy(IVORY).lerp(BUFF, 0.12);
      // Warm chestnut nape behind/below the facial field.
      else if (y <= line - 0.0055 && z <= 0.069) out.copy(CHESTNUT).lerp(BUFF, 0.25);
      // Subtle pale orbital ring so the dark eye reads against the face.
      const ring = ((y - 0.0525) / 0.0085) ** 2 + ((z - 0.091) / 0.0105) ** 2;
      if (ring < 0.45) out.copy(IVORY).lerp(BUFF, 0.25);
    }
  });
  const bill = new THREE.ConeGeometry(0.01,0.024,8).rotateX(Math.PI / 2).translate(0,0.041,0.12);
  paint(bill, (_x,_y,z,out) => out.copy(BILL_BASE).lerp(BILL_TIP, THREE.MathUtils.smoothstep(z, 0.108, 0.132)));
  const parts = [torso, neck, head, bill];
  for (const side of [-1,1]) {
    parts.push(ellipsoid(side * 0.0245,0.052,0.090,0.0034,0.0035,0.0032,INK,8));
    // Feet lie tucked behind the belly during flight, never hanging like a songbird.
    parts.push(ellipsoid(side * 0.016,-0.027,-0.055,0.006,0.003,0.021,UMBER,8));
  }
  // A short rounded fan is central to the quail silhouette.
  const tailStart = parts.reduce((n, part) => n + part.getAttribute('position').count, 0);
  for (let feather = -2; feather <= 2; feather++) {
    const tail = ellipsoid(feather * 0.007,0,-0.094 - (2 - Math.abs(feather)) * 0.002,0.008,0.003,0.021,CHESTNUT,8);
    parts.push(tail);
  }
  const geometry = combine(parts);
  addTailFanMorph(geometry, { firstVertex: tailStart, rootZ: -0.082, spread: 0.42 });
  return geometry;
}

/** A cambered wing with short rounded primaries; origin matches the shared shoulder. */
export function buildBobwhiteWing(side: -1 | 1): THREE.BufferGeometry {
  const positions: number[] = []; const colors: number[] = [];
  const add = (a: number[], b: number[], c: number[], color: THREE.Color) => {
    for (const vertex of [a,b,c]) { positions.push(vertex[0] * side,vertex[1],vertex[2]); colors.push(color.r,color.g,color.b); }
  };
  const rows = [
    { x:0, front:0.036, back:-0.033, y:0 },
    { x:0.044, front:0.036, back:-0.048, y:0.006 },
    { x:0.079, front:0.028, back:-0.043, y:0.002 },
    { x:0.108, front:0.017, back:-0.03, y:-0.005 },
    { x:0.124, front:0.002, back:-0.01, y:-0.012 },
  ];
  const shade = new THREE.Color();
  for (let row = 0; row < rows.length - 1; row++) {
    const spanT = row / (rows.length - 2);
    const a = rows[row], b = rows[row + 1];
    for (let strip = 0; strip < 6; strip++) {
        const t = strip / 6, next = (strip + 1) / 6;
        const at = (r: typeof a, f: number, lower = false) => [r.x, r.y + Math.sin(f * Math.PI) * 0.004 - (lower ? 0.002 : 0), r.front + (r.back - r.front) * f];
        const p = at(a,t), q = at(b,t), r = at(b,next), s = at(a,next);
        // Upper surface: mottled warm chestnut/brown with subtle darker
        // feather centres, a warm leading edge and a narrow dark trailing
        // edge — no alternating pale bars draped down the folded wing.
        const mottle = 0.5 + 0.5 * Math.sin((strip + 0.5) * 2.15 + (row + 0.5) * 2.7 + 0.35);
        shade.copy(CHESTNUT).lerp(UMBER, 0.08 + spanT * 0.10 + mottle * 0.13 + (strip % 2) * 0.04);
        if (strip === 0) shade.lerp(CINNAMON, 0.30);
        if (strip === 5) shade.lerp(UMBER, 0.18);
        if (side === 1) { add(p,q,r,shade);add(p,r,s,shade); }
        else { add(r,q,p,shade);add(s,r,p,shade); }
        // Underside stays pale buff for the flush read, with fine darker
        // feather tips toward the hand and trailing edge.
        const u=at(a,t,true),v=at(b,t,true),w=at(b,next,true),x=at(a,next,true);
        shade.copy(BUFF).lerp(IVORY, 0.25);
        shade.lerp(UMBER, 0.07 + spanT * 0.08 + (strip % 2) * 0.045);
        if (strip === 5) shade.lerp(UMBER, 0.12);
        if (side === 1) { add(w,v,u,shade);add(x,w,u,shade); }
        else { add(u,v,w,shade);add(u,w,x,shade); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();geometry.computeBoundingSphere();
  addWingRecoveryMorph(geometry, side, { hinge: 0.055, full: 0.112, fold: 0.95, lift: 0.14 });
  return geometry;
}
