import * as THREE from 'three';

/** Feathers for a bird seen from a yard away: one atlas of feather kinds, and
 * a quilt that lays them over a lofted body. Feathers take the shading of the
 * body they lie on, so plumage reads as one soft surface with markings, not
 * as a coat of scales. */

export type FeatherKind = 'breast' | 'mantle' | 'covert' | 'crown' | 'down' | 'quill' | 'under' | 'tail';
const KINDS: readonly FeatherKind[] = ['breast', 'mantle', 'covert', 'crown', 'down', 'quill', 'under', 'tail'];
const CELL_W = 96, CELL_H = 384;
const smooth = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp;

export const PLUMAGE = { cream: 0xe9e0cb, white: 0xf1ebdc, buff: 0xcdb892, taupe: 0x84725d, dark: 0x54432f, deep: 0x3b2f22 } as const;

/** Colour and opacity across one feather: u from -1 to 1, v from quill to tip. */
export function plumageAtlas(): THREE.DataTexture {
  const w = CELL_W * KINDS.length, data = new Uint8Array(w * CELL_H * 4);
  const tone = Object.fromEntries(Object.entries(PLUMAGE).map(([k, v]) => [k, new THREE.Color(v)])) as Record<keyof typeof PLUMAGE, THREE.Color>;
  const c = new THREE.Color();
  KINDS.forEach((kind, cell) => {
    const long = kind === 'quill' || kind === 'under' || kind === 'tail';
    for (let y = 0; y < CELL_H; y++) for (let x = 0; x < CELL_W; x++) {
      const u = x / (CELL_W - 1) * 2 - 1, v = y / (CELL_H - 1), a = Math.abs(u);
      const seed = Math.sin(x * 12.9898 + y * 78.233 + cell * 37.7) * 43758.5453, grain = seed - Math.floor(seed) - .5;
      // Barbs run out and up from the shaft; the web parts a little between them.
      const barb = Math.sin((v * (long ? 260 : 120) - a * (long ? 22 : 14)) * 1.9), clump = Math.sin(v * 41 - a * 9 + cell) * .5 + Math.sin(v * 97 - a * 17) * .5;
      let edge: number;
      if (long) {
        const tip = Math.max(0, (v - .93) / .07);
        edge = .95 * Math.sqrt(Math.max(0, 1 - tip * tip)) * (.55 + .45 * smooth(v, 0, .14)) + clump * .012;
      } else {
        const tip = Math.max(0, (v - .5) / .5), loose = kind === 'down' ? .11 : .055;
        edge = Math.pow(Math.max(0, 1 - Math.pow(tip, 2.4)), .5) * .95 + clump * loose * smooth(v, .35, 1) - loose * .6;
      }
      let mark = 0;
      if (kind === 'breast') {
        // One drop-shaped streak down the shaft, widest near the tip.
        const width = .30 * Math.pow(Math.max(0, Math.sin(Math.PI * clamp((v - .12) / .80, 0, 1))), .7) * (.6 + .5 * v);
        c.copy(tone.white).lerp(tone.cream, .35 + a * .4);
        mark = (1 - smooth(a + clump * .03, width * .62, width + .05)) * (width > .02 ? 1 : 0);
        c.lerp(tone.dark, mark * .86);
      } else if (kind === 'mantle' || kind === 'covert') {
        // Taupe centre, darker toward the tip, with a pale worn margin.
        const margin = smooth(a / Math.max(.05, edge) + smooth(v, .72, 1) * .42 + clump * .05, .66, .98);
        c.copy(tone.taupe).lerp(tone.dark, .06 + .46 * smooth(v, .25, .8) * (1 - a * .5));
        if (kind === 'covert') c.lerp(tone.buff, .5 * (1 - smooth(Math.abs(v - .45) + clump * .02, .05, .11)) * smooth(a, .16, .5));
        c.lerp(tone.cream, margin * .78);
        c.lerp(tone.deep, (1 - smooth(a, .015, .05)) * .5);
      } else if (kind === 'crown') {
        c.copy(tone.cream).lerp(tone.buff, .25);
        c.lerp(tone.dark, (1 - smooth(a + clump * .05, .30, .58)) * .82);
      } else if (kind === 'down') {
        c.copy(tone.white).lerp(tone.cream, .3 + grain * .2);
        c.lerp(tone.taupe, (1 - smooth(a, .03, .10)) * smooth(v, .3, .6) * .55);
      } else {
        // Broad dark bars with soft edges, on taupe above and cream below.
        const count = kind === 'tail' ? 4.4 : 6.2, phase = (v + a * .025 + clump * .004) * count, bar = Math.abs(phase - Math.floor(phase) - .5) * 2;
        const dark = 1 - smooth(bar, .34, .56);
        c.copy(kind === 'under' ? tone.white : tone.taupe).lerp(kind === 'under' ? tone.cream : tone.buff, kind === 'under' ? .5 : .10 + a * .16);
        c.lerp(kind === 'under' ? tone.taupe : tone.dark, dark * (kind === 'under' ? .58 : .80) * smooth(v, .06, .2));
        c.lerp(tone.dark, smooth(v, .86, .93) * .35);
        c.lerp(tone.white, smooth(v, .955, .99) * .85);
        const shaft = 1 - smooth(a, .02, .05);
        c.lerp(kind === 'under' ? tone.white : tone.deep, shaft * .7);
      }
      c.multiplyScalar(1 + grain * .05 + barb * .035 - Math.max(0, clump) * .03);
      c.convertLinearToSRGB();
      const i = (y * w + cell * CELL_W + x) * 4;
      data[i] = clamp(c.r, 0, 1) * 255; data[i + 1] = clamp(c.g, 0, 1) * 255; data[i + 2] = clamp(c.b, 0, 1) * 255;
      data[i + 3] = clamp((edge - a) * 14 + .5, 0, 1) * 255;
    }
  });
  const texture = new THREE.DataTexture(data, w, CELL_H);
  texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 4; texture.needsUpdate = true;
  return texture;
}

export interface SurfacePoint { p: THREE.Vector3; n: THREE.Vector3; radius: number }
/** A body surface: `s` runs round it in radians, `t` along it. */
export type Surface = (s: number, t: number) => SurfacePoint;

/** One section of a loft: where along the axis, half-width, reach to the front
 * and to the back, and how far forward the section sits. */
export type Section = readonly [at: number, width: number, front: number, back: number, shift?: number];

/** A smooth body through its sections. `axis` y stands it up with the front
 * at +Z; `axis` z lays it along +Z with the front upward. */
export function loft(sections: readonly Section[], axis: 'y' | 'z' = 'y', offset: readonly [number, number, number] = [0, 0, 0]): Surface {
  const sample = (t: number, k: 1 | 2 | 3 | 4): number => {
    const n = sections.length, value = (i: number) => sections[clamp(i, 0, n - 1)][k] ?? 0;
    let i = 0; while (i < n - 2 && t > sections[i + 1][0]) i++;
    const t0 = sections[i][0], t1 = sections[i + 1][0], f = clamp((t - t0) / (t1 - t0), 0, 1);
    const m0 = i ? (value(i + 1) - value(i - 1)) / (t1 - sections[i - 1][0]) * (t1 - t0) : value(i + 1) - value(i);
    const m1 = i < n - 2 ? (value(i + 2) - value(i)) / (sections[i + 2][0] - t0) * (t1 - t0) : value(i + 1) - value(i);
    const f2 = f * f, f3 = f2 * f;
    return (2 * f3 - 3 * f2 + 1) * value(i) + (f3 - 2 * f2 + f) * m0 + (3 * f2 - 2 * f3) * value(i + 1) + (f3 - f2) * m1;
  };
  const point = (s: number, t: number, out: THREE.Vector3) => {
    const deep = Math.sin(s), x = Math.cos(s) * Math.max(.0004, sample(t, 1)), z = sample(t, 4) + deep * Math.max(.0004, sample(t, deep > 0 ? 2 : 3));
    return axis === 'y' ? out.set(x + offset[0], t + offset[1], z + offset[2]) : out.set(x + offset[0], z + offset[1], t + offset[2]);
  };
  const lo = sections[0][0], hi = sections[sections.length - 1][0], du = new THREE.Vector3(), dv = new THREE.Vector3(), q = new THREE.Vector3();
  return (s, t) => {
    const p = point(s, t, new THREE.Vector3()), e = (hi - lo) * .01;
    point(s + .02, t, du); du.sub(point(s - .02, t, q));
    point(s, Math.min(hi, t + e), dv); dv.sub(point(s, Math.max(lo, t - e), q));
    const n = new THREE.Vector3().crossVectors(axis === 'y' ? dv : du, axis === 'y' ? du : dv);
    if (n.lengthSq() < 1e-16) n.set(0, axis === 'y' ? Math.sign(t - (lo + hi) / 2) : 0, axis === 'z' ? Math.sign(t - (lo + hi) / 2) : 0);
    return { p, n: n.normalize(), radius: Math.max(.003, du.length() / .04) };
  };
}

export interface FeatherLook { width: number; kind: FeatherKind; shade?: number; tint?: THREE.Color; lift?: number; tip?: number; rows?: number }

/** Everything of one joint that is feathered, gathered into a single mesh. */
export class Quilt {
  private readonly pos: number[] = []; private readonly nor: number[] = []; private readonly uv: number[] = [];
  private readonly col: number[] = []; private readonly idx: number[] = [];
  private readonly a = new THREE.Vector3(); private readonly b = new THREE.Vector3();

  private vertex(p: THREE.Vector3, n: THREE.Vector3, kind: FeatherKind, u: number, v: number, shade: number, tint?: THREE.Color): number {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z);
    this.uv.push((KINDS.indexOf(kind) + .5 + clamp(u, -.97, .97) * .5) / KINDS.length, clamp(v, .004, .996));
    this.col.push(shade * (tint?.r ?? 1), shade * (tint?.g ?? 1), shade * (tint?.b ?? 1));
    return this.pos.length / 3 - 1;
  }
  /** Wound so its front is the side its normals face, whichever side of the bird it is on. */
  private face(i: number, j: number, k: number): void {
    const at = (v: number, out: THREE.Vector3) => out.fromArray(this.pos, v * 3), o = at(i, new THREE.Vector3());
    const n = at(j, this.a).sub(o).cross(at(k, this.b).sub(o));
    const facing = n.x * this.nor[i * 3] + n.y * this.nor[i * 3 + 1] + n.z * this.nor[i * 3 + 2];
    if (facing < 0) this.idx.push(i, k, j); else this.idx.push(i, j, k);
  }
  private grid(rows: number, lanes: number, make: (row: number, lane: number) => number): void {
    const at: number[] = [];
    for (let r = 0; r <= rows; r++) for (let l = 0; l <= lanes; l++) at.push(make(r, l));
    for (let r = 0; r < rows; r++) for (let l = 0; l < lanes; l++) {
      const i = r * (lanes + 1) + l;
      this.face(at[i], at[i + lanes + 1], at[i + 1]); this.face(at[i + 1], at[i + lanes + 1], at[i + lanes + 2]);
    }
  }

  /** The skin under the feathers, in the plain web of a feather so a gap shows plumage. */
  skin(surface: Surface, t0: number, t1: number, kind: FeatherKind, shade: (s: number, t: number) => number, around = 20, along = 14, s0 = 0, s1 = Math.PI * 2): void {
    this.grid(along, around, (r, l) => {
      const s = s0 + (s1 - s0) * l / around, t = t0 + (t1 - t0) * r / along, { p, n } = surface(s, t);
      return this.vertex(p, n, kind, kind === 'mantle' ? .25 : .72, .3, shade(s, t));
    });
  }

  /** A feather lying on a surface from `from` to `to`, both (s, t). */
  lay(surface: Surface, from: readonly [number, number], to: readonly [number, number], look: FeatherLook): void {
    const rows = look.rows ?? 3, lift = look.lift ?? .001, tip = look.tip ?? .0024;
    this.grid(rows, 2, (r, l) => {
      const f = r / rows, side = l - 1, s = from[0] + (to[0] - from[0]) * f, t = from[1] + (to[1] - from[1]) * f;
      const centre = surface(s, t), at = side ? surface(s + side * look.width / centre.radius, t) : centre;
      const p = at.p.addScaledVector(at.n, lift + (tip * f) - Math.abs(side) * .0007);
      return this.vertex(p, at.n, look.kind, side, f, (look.shade ?? 1), look.tint);
    });
  }

  /** A free feather, for the wing and tail: straight from `a` to `b`, its web
   * across `up`, bowed a little toward the tip. */
  vane(a: THREE.Vector3, b: THREE.Vector3, up: THREE.Vector3, look: FeatherLook & { bow?: number; sweep?: number }): void {
    const along = b.clone().sub(a), length = along.length(), across = new THREE.Vector3().crossVectors(along, up).normalize();
    const rows = look.rows ?? 6;
    this.grid(rows, 2, (r, l) => {
      const f = r / rows, side = l - 1;
      const p = a.clone().addScaledVector(along, f).addScaledVector(across, side * look.width + (look.sweep ?? 0) * length * f * f);
      p.addScaledVector(up, -(look.bow ?? 0) * length * f * f - (side ? .0012 : 0));
      const n = up.clone().addScaledVector(across, side * .22).normalize();
      return this.vertex(p, n, look.kind, side, f, look.shade ?? 1, look.tint);
    });
  }

  build(material: THREE.Material, name: string): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geometry.setIndex(this.idx);
    const mesh = new THREE.Mesh(geometry, material); mesh.name = name; mesh.castShadow = true;
    return mesh;
  }
}
