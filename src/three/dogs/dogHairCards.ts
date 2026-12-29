import * as THREE from 'three';

/**
 * The strands printed on the ribbons that long hair is made of
 * (tools3d/assets/dogs/cards.py): four locks side by side, each a few dozen
 * hairs that leave the skin as one, drift apart and end at their own lengths.
 *
 * Red is the strand itself, 1 along its middle and .5 at its edge, so the
 * outline stays sharp however near the eye comes; green is how pale that hair
 * is. Drawn once for all dogs, at no cost to the download.
 */
export const HAIR_CARD_TILES = 4;
const WIDE = 512, HIGH = 256, STRANDS = 38;

export function paintStrands(): Uint8Array {
  const data = new Uint8Array(WIDE * HIGH * 4), span = WIDE / HAIR_CARD_TILES;
  let seed = 0x6c078965;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let tile = 0; tile < HAIR_CARD_TILES; tile++) {
    // The lock gathers toward two or three points as it falls.
    const points = Array.from({ length: 2 + tile % 2 }, (_, i) => (i + .5 + (random() - .5) * .5) / (2 + tile % 2) * .76 + .12);
    const strands = Array.from({ length: STRANDS }, (_, i) => {
      const root = .05 + .90 * (i + random()) / STRANDS, head = points.reduce((a, b) => Math.abs(b - root) < Math.abs(a - root) ? b : a);
      // The outer hairs are the shorter ones, so a lock narrows as it ends.
      const edge = Math.abs(root - .5) * 2;
      return { root, head, pull: .12 + .42 * random(), wave: (random() - .5) * .05, phase: random() * 6.28, long: (1 - .30 * edge * edge) * (.46 + .53 * Math.pow(random(), .6)), wide: .011 + .009 * random(), tone: random(), stray: (random() - .5) * (random() < .25 ? .30 : .10) };
    });
    for (let y = 0; y < HIGH; y++) {
      const v = (y + .5) / HIGH, row = new Float32Array(span), tone = new Float32Array(span).fill(-1), held = new Float32Array(span).fill(1e3);
      for (const s of strands) {
        const t = v / s.long;
        if (t >= 1) continue;
        const x = s.root + (s.head - s.root) * s.pull * v * v + s.wave * Math.sin(s.phase + v * 5) * v + s.stray * v * v;
        const half = s.wide * (1 + 1.1 * Math.max(0, 1 - v / .18)) * Math.pow(1 - t * t * t, .7) + .0015;
        for (let i = 0; i < span; i++) {
          const off = Math.abs((i + .5) / span - x), inside = Math.max(0, 1 - .5 * off / half);
          if (inside > row[i]) row[i] = inside;
          // Between strands the nearest one lends its colour, so no edge is ever framed in another.
          if (off / half < held[i]) { held[i] = off / half; tone[i] = s.tone; }
        }
      }
      for (let i = 0; i < span; i++) {
        const at = (y * WIDE + tile * span + i) * 4, rim = Math.min(i, span - 1 - i) < 2 ? 0 : 1;
        data[at] = Math.round(row[i] * rim * 255); data[at + 1] = Math.round((tone[i] < 0 ? .5 : tone[i]) * 255); data[at + 3] = 255;
      }
    }
  }
  return data;
}

let shared: THREE.DataTexture | null = null;
export function hairCardStrands(): THREE.DataTexture {
  if (shared) return shared;
  shared = new THREE.DataTexture(paintStrands(), WIDE, HIGH, THREE.RGBAFormat); shared.name = 'dog-hair-strands';
  shared.generateMipmaps = true; shared.minFilter = THREE.LinearMipmapLinearFilter; shared.magFilter = THREE.LinearFilter; shared.anisotropy = 4; shared.needsUpdate = true;
  return shared;
}
