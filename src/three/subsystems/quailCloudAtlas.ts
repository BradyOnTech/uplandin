import * as THREE from 'three';

/**
 * Deterministic procedural cumulus for Quail Fields, Pheasant Coverts and
 * Chukar Ridge (Sharptail Prairie has its own painted clouds).
 *
 * Four authored fair-weather cloud sprites (384×192 each in a
 * 768×384 RGBA DataTexture) are generated once in JavaScript at load — no
 * download, no dependency, no per-frame noise or raymarching. The channels
 * carry shape and lighting data rather than colour:
 *   R  density/alpha (body, torn edges, trailing wisps, detached fragments)
 *   G  height/thickness for a sunward slope sample
 *   B  interior billow light mask (bright lobes vs. shaded folds)
 *   A  dense/lower base mask (cooler, heavier undersides)
 * The dome shader samples this atlas twice (current point + a short step
 * toward the sun) and tints with the hour's cloudLit/cloudShade colours.
 */

const CELL_W = 384;
const CELL_H = 192;
const ATLAS_W = CELL_W * 2;
const ATLAS_H = CELL_H * 2;

interface CloudSprite {
  seed: number;
  /** Flat base height, and how far it tips along the sprite. */
  base: number;
  tilt: number;
  /** Heaps the puffs pile into: centre x, half width, crown height above the base. */
  heaps: readonly (readonly [number, number, number])[];
  /** Thin streaks torn off by the wind: x, y, half length, thickness. */
  wisps: readonly (readonly [number, number, number, number])[];
}

// Local sprite coordinates run x,y in [-1,1], y up; each sprite has a
// transparent guard margin and a distinct silhouette (no repeated decal).
const SPRITES: readonly CloudSprite[] = [
  { // A: a long broken bank, its tallest heap right of centre
    seed: 11, base: -.46, tilt: .05,
    heaps: [[-.62, .20, .34], [-.24, .30, .62], [.20, .34, 1.02], [.62, .22, .48]],
    wisps: [[.55, .42, .26, .035], [-.58, .22, .22, .03], [.1, .74, .2, .025]],
  },
  { // B: one towering heap with a low skirt
    seed: 23, base: -.56, tilt: -.03,
    heaps: [[-.48, .22, .42], [-.06, .36, 1.22], [.42, .28, .66]],
    wisps: [[.5, .36, .24, .03], [-.5, .12, .2, .028]],
  },
  { // C: a low line of separate small heaps, going away
    seed: 37, base: -.30, tilt: .02,
    heaps: [[-.72, .13, .26], [-.38, .20, .44], [.06, .16, .32], [.40, .22, .50], [.76, .12, .22]],
    wisps: [[-.1, .3, .3, .026], [.6, .34, .22, .024]],
  },
  { // D: a broad shelf stepping up to a ragged left shoulder
    seed: 53, base: -.50, tilt: .04,
    heaps: [[-.50, .30, .94], [-.02, .32, .64], [.40, .28, .44], [.72, .14, .24]],
    wisps: [[.28, .44, .32, .035], [-.3, .72, .22, .028], [.66, .12, .2, .026]],
  },
];

/** Authored placement around the dome: az/el in radians, spans in radians. */
export interface QuailCloudBank {
  az: number;
  el: number;
  spanAz: number;
  spanEl: number;
  mirror: number;
  col: number;
  row: number;
}
/** Every ground hangs this many: a few near masses, then small low ones going
 * away to the horizon, which is what gives a broken sky its depth. */
export const CLOUD_BANK_COUNT = 7;
const bank = (azDeg: number, elDeg: number, wide: number, mirror: number, sprite: number, tall = .5): QuailCloudBank => {
  const rad = THREE.MathUtils.degToRad;
  return { az: rad(azDeg), el: rad(elDeg), spanAz: rad(wide), spanEl: rad(wide * tall), mirror, col: sprite % 2, row: Math.floor(sprite / 2) };
};
export const QUAIL_CLOUD_BANKS: readonly QuailCloudBank[] = [
  bank(-148, 15.5, 54, 1, 0), bank(-176, 25, 28, -1, 1), bank(111, 14, 43, -1, 3),
  bank(153, 9.5, 31, 1, 2), bank(-96, 8, 22, -1, 2), bank(-30, 11, 30, 1, 1), bank(42, 8.5, 26, 1, 0),
];
/** Each ground that shares the sprites: Quail's tall plains heaps, the farm
 * country's level fleets of small cumulus, the canyon's few high ones. */
export const CLOUD_BANKS: Readonly<Record<string, readonly QuailCloudBank[]>> = {
  'quail-fields': QUAIL_CLOUD_BANKS,
  'pheasant-coverts': [
    bank(-135, 17, 46, 1, 3), bank(72, 21, 40, -1, 0), bank(-26, 13, 34, 1, 0),
    bank(-80, 9, 26, -1, 2), bank(22, 8.5, 24, 1, 2), bank(118, 9.5, 28, 1, 1, .42), bank(172, 10, 30, -1, 2),
  ],
  'chukar-ridge': [
    bank(-83, 27, 40, 1, 0), bank(120, 23, 34, -1, 3, .44), bank(24, 18, 28, 1, 2),
    bank(-150, 16, 30, -1, 2), bank(-20, 24, 22, -1, 0), bank(74, 14, 20, 1, 2), bank(168, 21, 20, 1, 0),
  ],
};
/** Bank placement as shader uniforms: centre and half spans; mirror and cell. */
export function cloudBankUniforms(areaId: string): { at: THREE.Vector4[]; cell: THREE.Vector4[] } {
  const banks = CLOUD_BANKS[areaId] ?? QUAIL_CLOUD_BANKS;
  return {
    at: banks.map(b => new THREE.Vector4(b.az, b.el, b.spanAz * .5, b.spanEl * .5)),
    cell: banks.map(b => new THREE.Vector4(b.mirror, b.col, b.row, 0)),
  };
}

/** The bank covering this direction, one read for each it falls inside. */
export const QUAIL_CLOUD_ATLAS_GLSL = /* glsl */ `
uniform sampler2D uQuailCloudAtlas;
uniform vec4 uCloudBankAt[${CLOUD_BANK_COUNT}];
uniform vec4 uCloudBankCell[${CLOUD_BANK_COUNT}];
vec4 quailCloudAt(float az, float h) {
  float el = asin(clamp(h, 0.0, 1.0));
  float ce = cos(el);
  vec4 best = vec4(0.0);
  for (int i = 0; i < ${CLOUD_BANK_COUNT}; i++) {
    vec4 at = uCloudBankAt[i], cell = uCloudBankCell[i];
    vec2 s = vec2((mod(az - at.x + 3.14159265, 6.28318531) - 3.14159265) * ce * cell.x / at.z, (el - at.y) / at.w) * 0.5 + 0.5;
    if (s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0) {
      vec4 c = texture2D(uQuailCloudAtlas, (cell.yz + s) * 0.5);
      if (c.r > best.r) best = c;
    }
  }
  return best;
}
`;

// --- deterministic noise / sprite authoring (standard library only) ---
function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x: number, y: number, oct: number, seed: number): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < oct; o++) {
    sum += amp * vnoise(x * f + o * 13.7, y * f + o * 7.3, seed + o * 101);
    norm += amp; amp *= .5; f *= 2;
  }
  return sum / norm;
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
interface Puff { x: number; y: number; r: number; front: number }

/** Pile round puffs into each heap: broad ones along the flat base, smaller
 * ones up the crown, so the outline boils the way fair-weather cumulus does. */
function pile(sp: CloudSprite): Puff[] {
  const puffs: Puff[] = [];
  sp.heaps.forEach(([hx, half, crown], heap) => {
    const count = Math.round(16 + half * 70 + crown * 14);
    for (let i = 0; i < count; i++) {
      const a = hash2(i, heap, sp.seed), b = hash2(i, heap, sp.seed + 7), c = hash2(i, heap, sp.seed + 13), d = hash2(i, heap, sp.seed + 19);
      const across = (a * 2 - 1) * (.55 + .45 * Math.abs(a * 2 - 1));
      // Under a dome-shaped envelope, thinning toward the shoulders.
      const top = crown * Math.pow(Math.max(0, 1 - across * across), .7), up = top * Math.pow(b, .85);
      const r = Math.min((.11 + .13 * c) * (.55 + half * 1.5) * (1.12 - .5 * (up / Math.max(.01, crown))), .06 + top * .5);
      puffs.push({ x: hx + across * half, y: sp.base + sp.tilt * hx + up * .92 + r * .25, r, front: d * .10 - up * .05 });
    }
  });
  return puffs;
}

/** Sprites are twice as wide as high on the sky: near-round puffs, a little broad. */
const STRETCH = 1.25;

function makeSprite(sp: CloudSprite): Uint8Array {
  const data = new Uint8Array(CELL_W * CELL_H * 4), puffs = pile(sp);
  const near: Puff[] = [], REACH = .09;
  for (let py = 0; py < CELL_H; py++) {
    const sy = (py + .5) / CELL_H, ny = sy * 2 - 1;
    near.length = 0;
    for (const p of puffs) if (Math.abs(ny - p.y) < p.r + REACH) near.push(p);
    const wisps = sp.wisps.filter(w => Math.abs(ny - w[1]) < w[3] * 5);
    if (!near.length && !wisps.length) continue;
    for (let px = 0; px < CELL_W; px++) {
      const sx = (px + .5) / CELL_W, nx = sx * 2 - 1;
      const guard = smoothstep(.018, .06, Math.min(sx, 1 - sx, sy, 1 - sy));
      if (guard <= 0) continue;
      // Most of a sprite is empty sky: skip the noise there.
      if (!wisps.length && !near.some(p => Math.abs(nx - p.x) * STRETCH < p.r + REACH)) continue;
      // Ragged at two scales, so no puff keeps a compass-drawn edge.
      const rag = fbm(nx * 9, ny * 5, 3, sp.seed + 3) - .5, fine = vnoise(nx * 46, ny * 24, sp.seed + 5) - .5;
      let inside = -1, front = -Infinity, dome = 0, slope = 0;
      for (const p of near) {
        const dx = (nx - p.x) * STRETCH, reach = p.r + REACH;
        if (dx > reach || dx < -reach) continue;
        const dy = ny - p.y, d = Math.sqrt(dx * dx + dy * dy) - rag * .11 - fine * .03;
        inside = Math.max(inside, p.r - d);
        if (d >= p.r) continue;
        // The puff nearest the eye is the one that shows.
        const z = Math.sqrt(p.r * p.r - Math.max(0, d) * Math.max(0, d)) + p.front;
        if (z > front) { front = z; dome = Math.max(0, z - p.front) / p.r; slope = dy / p.r; }
      }
      const baseLine = sp.base + sp.tilt * nx + (vnoise(nx * 5, 0, sp.seed + 9) - .5) * .05;
      let density = smoothstep(0, .045, inside) * smoothstep(baseLine - .05, baseLine + .07, ny);
      let wisp = 0;
      for (const [wx, wy, half, thick] of wisps) {
        const u = (nx - wx) / half; if (Math.abs(u) >= 1) continue;
        const v = (ny - wy - u * u * .03 - rag * .10) / (thick * (1.4 - Math.abs(u)));
        wisp = Math.max(wisp, (1 - u * u) * Math.exp(-v * v) * smoothstep(.30, .62, vnoise(nx * 9 + ny * 6, ny * 30, sp.seed + 21)) * .5);
      }
      const lift = clamp01((ny - baseLine) / .55);
      if (wisp > density) { density = wisp; dome = .5; slope = .3; }
      density *= guard;
      if (density <= .004) continue;
      const k = (py * CELL_W + px) * 4;
      data[k] = Math.round(clamp01(density) * 255);
      data[k + 1] = Math.round(clamp01(.18 + dome * .34 + lift * .46) * 255);
      data[k + 2] = Math.round(clamp01(.40 + slope * .34 + lift * .26 + fine * .10) * 255);
      data[k + 3] = Math.round(clamp01((1 - smoothstep(.0, .55, lift)) * (.62 - slope * .30)) * 255);
    }
  }
  return data;
}

/** Build the 768×384 RGBA cloud atlas data fresh (deterministic). */
export function buildQuailCloudAtlasData(): Uint8Array {
  const atlas = new Uint8Array(ATLAS_W * ATLAS_H * 4);
  for (let i = 0; i < SPRITES.length; i++) {
    const cell = makeSprite(SPRITES[i]);
    const col = i % 2, row = Math.floor(i / 2);
    for (let y = 0; y < CELL_H; y++) {
      const src = y * CELL_W * 4, dst = ((row * CELL_H + y) * ATLAS_W + col * CELL_W) * 4;
      atlas.set(cell.subarray(src, src + CELL_W * 4), dst);
    }
  }
  return atlas;
}

let cachedAtlas: Uint8Array | null = null;
/** Shared immutable atlas data; generated once per page/process. */
export function quailCloudAtlasData(): Uint8Array {
  return cachedAtlas ??= buildQuailCloudAtlasData();
}

export const QUAIL_CLOUD_ATLAS_WIDTH = ATLAS_W;
export const QUAIL_CLOUD_ATLAS_HEIGHT = ATLAS_H;

/** 1×1 empty cloud sampler for grounds without the sprites (never sampled there). */
export const EMPTY_QUAIL_CLOUD_TEXTURE = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
EMPTY_QUAIL_CLOUD_TEXTURE.needsUpdate = true;

/** Create the GPU texture for one SkySystem; shared data, per-system GPU upload. */
export function createQuailCloudAtlas(): { texture: THREE.DataTexture; dispose(): void } {
  const texture = new THREE.DataTexture(quailCloudAtlasData(), ATLAS_W, ATLAS_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'quail-cloud-atlas';
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return { texture, dispose() { texture.dispose(); } };
}
