import * as THREE from 'three';
import { addTailFanMorph, addWingRecoveryMorph } from './birdMorphs';
import { BirdMesh, birdPatcher, birdRings, facetAngle, type BirdPoint, type BirdSection } from './birdLoft';

/**
 * Field-readable models for the quail, grouse, woodcock and pigeon species
 * that share the generic rig (everything except the authored bobwhite,
 * ringneck, sharptail, Hun, chukar and prairie-chicken).
 *
 * At shooting range a bird is 12–30 px across: fine feather patterns average
 * to grey, so each species carries its identity in broad blocks that survive
 * the shrink — a face mask and crest, a scaled or spotted flank, a ruff, a
 * wing bar, a pale belly against a dark back. Every mark is painted onto the
 * same lofted body and wing meshes (vertex colors, one shared material); the
 * crest, bill and tail are still part of the body geometry, and there are no
 * new draw calls or runtime assets.
 *
 * Model space matches the other bird assets: +Z forward, +Y up, the carry
 * grip at the origin. `shape` supplies the existing family/species
 * proportions so sizes and flight envelopes do not change.
 */

export interface FieldBirdShape {
  bodyLength: number;
  bodyWidth: number;
  bodyDepth: number;
  wingSpan: number;
  wingChord: number;
  tailLength: number;
  tailWidth: number;
  billLength: number;
}

interface FieldWingPattern {
  covert: number;
  secondary: number;
  primary: number;
  under: number;
  underTip: number;
  leading?: number;
  band?: number;
  /** Normalised span intervals (0 shoulder .. 1 tip) painted in `band`. */
  bandSpans?: readonly (readonly [number, number])[];
}

interface FieldPattern {
  back: number;
  backDark: number;
  scapular: number;
  breast: number;
  belly: number;
  flank: number;
  crown: number;
  face: number;
  throat: number;
  neck?: number;
  bill: number;
  tail: number;
  tailBand?: number;
  tailTip?: number;
  wing: FieldWingPattern;
  crest?: 'droop' | 'pair' | 'short';
  crestColor?: number;
  crestTip?: number;
  tailSpread: number;
}

const CREAM = 0xe8e1cf;
const WHITE = 0xece6d8;
const INK = 0x1b1a18;

const PATTERNS: Readonly<Record<string, FieldPattern>> = {
  // California Quail: blue-grey body, dark face, white eyebrow, chestnut
  // crown, forward-drooping topknot and pale scalloped belly.
  'california-quail': {
    back: 0x655f55, backDark: 0x4f4a42, scapular: 0x786f61, breast: 0x6c6a65, belly: 0x978e7d, flank: 0x6e695f,
    crown: 0x8a5a36, face: 0x292622, throat: 0x262320, neck: 0x716e67, bill: 0x3b3731,
    tail: 0x54504a, wing: { covert: 0x71695c, secondary: 0x5d574d, primary: 0x433f39, under: 0xc9c2b2, underTip: 0x8d877b },
    crest: 'droop', crestColor: 0x272420, tailSpread: 0.38,
  },
  // Gambel's Quail: grey body, chestnut flanks, black belly patch and
  // face, white stripes and a larger drooping topknot.
  'gambels-quail': {
    back: 0x8a765d, backDark: 0x6d5c47, scapular: 0x9b866b, breast: 0x8c877d, belly: 0xb0a38c, flank: 0x8a6a49,
    crown: 0x7a3f25, face: 0x27231f, throat: 0x25221f, neck: 0x9a9489, bill: 0x3a332c,
    tail: 0x7a6a50, wing: { covert: 0x8b7b64, secondary: 0x72624e, primary: 0x52483c, under: 0xd2c9b6, underTip: 0x9b9080 },
    crest: 'droop', crestColor: 0x211e1b, tailSpread: 0.38,
  },
  // Scaled Quail: pale blue-grey with white-tipped scalloped feathers and a
  // short upright cotton-top crest.
  'scaled-quail': {
    back: 0x8d97a1, backDark: 0x6f7a85, scapular: 0xb4b2a6, breast: 0xa6a7a2, belly: 0xd0c8b4, flank: 0xaaa99f,
    crown: 0xd6d0c2, face: 0xc9c2b2, throat: 0xe0dbce, neck: 0xb6b4a8, bill: 0x4a443c,
    tail: 0x767c84, tailTip: 0xe2ded0,
    wing: { covert: 0xa8aba9, secondary: 0x8b9299, primary: 0x646c75, under: 0xd8d3c5, underTip: 0xa7a8a1 },
    crest: 'short', crestColor: 0xd9d2c3, crestTip: 0xf0eadc, tailSpread: 0.38,
  },
  // Montezuma (Mearns) Quail: chestnut body, black-and-white harlequin face
  // and bold white flank spots.
  'mearns-quail': {
    back: 0x6b4b33, backDark: 0x523927, scapular: 0x78573d, breast: 0x77533b, belly: 0x503a2d, flank: 0x6e4d35,
    crown: 0x7a5236, face: 0x262320, throat: 0x4a3124, neck: 0x7a583d, bill: 0x2f2b27,
    tail: 0x352a20,
    wing: { covert: 0x6f4f38, secondary: 0x5a3f2c, primary: 0x403024, under: 0xcabda6, underTip: 0x8e8170 },
    tailSpread: 0.38,
  },
  // Mountain Quail: dark slate body, chestnut throat outlined in white,
  // bold white vertical flank bars and two straight upright plumes.
  'mountain-quail': {
    back: 0x585b64, backDark: 0x444851, scapular: 0x696e77, breast: 0x66727a, belly: 0x7b756e, flank: 0x596671,
    crown: 0x4d525b, face: 0x727c84, throat: 0x8a4d32, neck: 0x646b73, bill: 0x2d2b29,
    tail: 0x54423a, wing: { covert: 0x646b74, secondary: 0x535b65, primary: 0x3c434c, under: 0xc6c4bc, underTip: 0x8c8f90 },
    crest: 'pair', crestColor: 0x3e4148, tailSpread: 0.38,
  },
  // Ruffed Grouse: warm brown, dark neck ruff, barred flanks and a broad tail
  // with a dark subterminal band and pale tip.
  'ruffed-grouse': {
    back: 0x77593e, backDark: 0x58402c, scapular: 0x88694a, breast: 0x9a8264, belly: 0xc6b28d, flank: 0x8a7253,
    crown: 0x6a5037, face: 0x967a58, throat: 0xb8a482, neck: 0x7e6447, bill: 0x3a322a,
    tail: 0x6a4c33, tailBand: 0x2f251d, tailTip: 0xc9b28c,
    wing: { covert: 0x856648, secondary: 0x70563d, primary: 0x4a3a2c, under: 0xcfc0a4, underTip: 0x978870 },
    crest: 'short', crestColor: 0x6a4f36, tailSpread: 0.42,
  },
  // Blue (Dusky) Grouse: dark slate body with paler grey throat/breast and
  // pale outer tail feathers; broad dark wings.
  'blue-grouse': {
    back: 0x4d545e, backDark: 0x3b4149, scapular: 0x5b636e, breast: 0x757d86, belly: 0x989a95, flank: 0x5a626d,
    crown: 0x555d69, face: 0x707a86, throat: 0x979b9d, neck: 0x68727d, bill: 0x2f3236,
    tail: 0x3e4550, tailTip: 0x9aa0a1,
    wing: { covert: 0x59616c, secondary: 0x4b535e, primary: 0x343b44, under: 0xb7b9b7, underTip: 0x7e858a },
    tailSpread: 0.42,
  },
  // American Woodcock: warm rufous-brown with bold dark barring on the
  // crown, back, flanks and round wings; the long bill carries the silhouette.
  woodcock: {
    back: 0x7d5639, backDark: 0x5d3f2a, scapular: 0x8d6040, breast: 0xa16a46, belly: 0xc9a47e, flank: 0x966545,
    crown: 0x523823, face: 0x9a704e, throat: 0xc9a47e, neck: 0x8f6545, bill: 0x3a2c22,
    tail: 0x5e4534, tailBand: 0x392a20, tailTip: 0x9a958b,
    wing: { covert: 0x875c3c, secondary: 0x714b30, primary: 0x483324, leading: 0xa77b54, under: 0xcdb393, underTip: 0x8e7965,
      band: 0x3d2b1e, bandSpans: [[0.28, 0.50], [0.60, 0.80]] },
    tailSpread: 0.26,
  },
  // Training pigeon: blue-grey with a darker head, pale belly, two dark wing
  // bars and a dark tail band.
  'training-pigeon': {
    back: 0x8b98a4, backDark: 0x6d7b88, scapular: 0x9da8b2, breast: 0x8d9096, belly: 0xb9bab5, flank: 0x7e8994,
    crown: 0x4c576b, face: 0x5b667a, throat: 0x69758a, neck: 0x5d6b7e, bill: 0x3e434a,
    tail: 0x596674, tailBand: 0x2f3a46, tailTip: 0x8a96a1,
    wing: { covert: 0x909ba5, secondary: 0x778490, primary: 0x3f4a56, leading: 0xa9b2b9, under: 0xc4c6c1, underTip: 0x8f989f,
      band: 0x36404b, bandSpans: [[0.33, 0.47], [0.59, 0.73]] },
    tailSpread: 0.30,
  },
};

export function isFieldBird(speciesId: string): boolean {
  return Object.prototype.hasOwnProperty.call(PATTERNS, speciesId);
}

const SIDES = 10;

/** Body loft relative to the carry grip; x by bodyWidth, y by bodyDepth,
 * z by bodyLength. Overall length and girth stay inside the old generic
 * envelope; the extra rings only shape the neck, head and tail root. */
const SECTIONS: readonly BirdSection[] = [
  { z: -.084, y: .006, w: .016, h: .015 },
  { z: -.066, y: .003, w: .031, h: .029 },
  { z: -.042, y: .001, w: .042, h: .038 },
  { z: -.012, y: .000, w: .044, h: .040 },
  { z: .018, y: .004, w: .040, h: .038 },
  { z: .042, y: .013, w: .032, h: .031 },
  { z: .060, y: .024, w: .025, h: .027 },
  { z: .077, y: .034, w: .022, h: .024 },
  { z: .091, y: .039, w: .021, h: .023 },
  { z: .100, y: .037, w: .017, h: .019 },
  { z: .106, y: .034, w: .008, h: .010 },
];

function bodyFacet(p: FieldPattern, row: number, up: number, z: number): number {
  if (z > .066) {
    if (z > .086) return up > .38 ? p.crown : up > -.35 ? p.face : p.throat;
    return up > .45 ? p.scapular : up < -.45 ? p.breast : (p.neck ?? p.breast);
  }
  if (up > .56) return up > .9 ? p.back : row <= 1 ? p.backDark : p.scapular;
  if (up < -.56) return p.belly;
  return up > .22 ? p.flank : p.breast;
}

/** Broad, distance-readable species marks painted over the loft. Unit y/z
 * (the painter scales them with bodyDepth/bodyLength). */
function paintMarks(speciesId: string, p: FieldPattern, shape: FieldBirdShape, patch: ReturnType<typeof birdPatcher>): void {
  const mark = (side: number, points: readonly (readonly number[])[], color: number, lift = 0.00018): void =>
    patch(side, points.map(([y, z]): [number, number] => [y * shape.bodyDepth, z * shape.bodyLength]), color, lift);
  const spot = (side: number, cy: number, cz: number, ry: number, rz: number, color: number): void => {
    const points = Array.from({ length: 8 }, (_, i): [number, number] => {
      const a = i * Math.PI / 4;
      return [cy + Math.sin(a) * ry, cz + Math.cos(a) * rz];
    });
    mark(side, points, color, 0.00024);
  };
  for (const side of [-1, 1]) {
    switch (speciesId) {
      case 'california-quail': {
        // White eyebrow over the dark face and a white chin line below it.
        mark(side, [[.048,.079],[.055,.085],[.057,.096],[.053,.102],[.049,.095],[.046,.085]], CREAM, 0.00028);
        mark(side, [[.014,.088],[.022,.093],[.034,.103],[.040,.111],[.034,.113],[.024,.104],[.016,.095]], CREAM, 0.00028);
        // Pale scalloped belly/flank rows.
        for (let i = 0; i < 4; i++) {
          const z = .006 - i * .021;
          mark(side, [[-.004,z+.007],[-.020,z+.011],[-.034,z+.004],[-.036,z-.005],[-.023,z-.003],[-.006,z-.008]], 0xd0c7b2, 0.00020);
        }
        break;
      }
      case 'gambels-quail': {
        mark(side, [[.048,.079],[.056,.085],[.058,.097],[.053,.103],[.049,.095],[.045,.085]], CREAM, 0.00028);
        // Chestnut flank patch with pale dashes, and the black belly patch.
        mark(side, [[.000,-.052],[-.020,-.044],[-.032,-.018],[-.024,.008],[.004,-.010]], 0x9a6b42, 0.00020);
        for (let i = 0; i < 3; i++) {
          const z = -.038 + i * .013;
          mark(side, [[-.008,z+.003],[-.024,z+.006],[-.028,z+.001],[-.026,z-.003],[-.010,z-.003]], CREAM, 0.00028);
        }
        mark(side, [[-.024,-.038],[-.036,-.018],[-.034,.008],[-.020,.016],[-.010,.004],[-.014,-.022]], 0x24211e, 0.00024);
        break;
      }
      case 'scaled-quail': {
        // White-tipped scalloped rows keep the pale scaled read at distance.
        for (let i = 0; i < 4; i++) {
          const z = .018 - i * .024;
          mark(side, [[.010,z+.008],[.000,z+.012],[-.030,z+.010],[-.038,z+.002],[-.024,z-.002],[-.004,z-.006],[.008,z-.002]], 0xe4ddd0, 0.00024);
        }
        break;
      }
      case 'mearns-quail': {
        // Harlequin face: white brow, cheek and throat crescents over black.
        mark(side, [[.046,.078],[.055,.084],[.058,.096],[.053,.105],[.047,.099],[.044,.088]], WHITE, 0.00030);
        mark(side, [[.022,.078],[.032,.080],[.040,.092],[.042,.102],[.035,.104],[.026,.094],[.018,.086]], WHITE, 0.00028);
        mark(side, [[.042,.106],[.048,.109],[.040,.115],[.030,.115],[.028,.110]], 0x25221f, 0.00034);
        for (let i = 0; i < 4; i++) spot(side, -.010 - (i % 2) * .012, .014 - i * .023, .0058, .0072, WHITE);
        break;
      }
      case 'mountain-quail': {
        // Chestnut throat framed in white; bold white vertical flank bars.
        mark(side, [[.050,.078],[.057,.085],[.058,.097],[.053,.103],[.049,.096],[.046,.084]], WHITE, 0.00028);
        mark(side, [[.000,.078],[.012,.084],[.024,.096],[.034,.107],[.040,.112],[.032,.115],[.018,.102],[.004,.090]], WHITE, 0.00028);
        mark(side, [[.018,.092],[.030,.098],[.040,.108],[.036,.113],[.024,.104],[.014,.096]], 0x8a4d32, 0.00034);
        for (let i = 0; i < 5; i++) {
          const z = -.052 + i * .023;
          mark(side, [[.004,z+.004],[-.010,z+.006],[-.026,z+.004],[-.030,z-.003],[-.012,z-.003],[.002,z-.001]], WHITE, 0.00026);
        }
        break;
      }
      case 'ruffed-grouse': {
        // Dark neck ruff and broad flank chevrons over the warm brown body.
        mark(side, [[.010,.044],[.030,.046],[.040,.054],[.038,.067],[.018,.066],[.004,.058]], 0x382b20, 0.00026);
        for (let i = 0; i < 4; i++) {
          const z = .028 - i * .023;
          mark(side, [[.008,z+.004],[-.016,z+.009],[-.036,z+.004],[-.034,z-.002],[-.014,z+.002],[.006,z-.004]], 0x3c2e21, 0.00024);
        }
        break;
      }
      case 'blue-grouse': {
        // A paler grey throat and upper breast break the dark slate body.
        mark(side, [[.016,.070],[.028,.064],[.036,.052],[.038,.034],[.026,.040],[.014,.058]], 0x8f959b, 0.00022);
        spot(side, -.008, .004, .0042, .0075, 0xc2c2bd);
        spot(side, -.016, -.028, .0040, .0070, 0xc2c2bd);
        break;
      }
      case 'woodcock': {
        // Dark crown/back bars and flank barring over warm rufous; dark eye
        // line with a pale supercilium.
        mark(side, [[.048,.076],[.056,.083],[.058,.095],[.052,.102],[.048,.094],[.044,.084]], 0xc9b18e, 0.00028);
        mark(side, [[.042,.086],[.054,.088],[.062,.096],[.056,.100],[.046,.094]], 0x3d2b1e, 0.00034);
        for (let i = 0; i < 4; i++) {
          const z = .030 - i * .023;
          mark(side, [[.012,z+.006],[-.010,z+.010],[-.038,z+.004],[-.036,z-.003],[-.010,z+.002],[.010,z-.003]], 0x43301f, 0.00024);
        }
        mark(side, [[-.010,-.040],[-.030,-.022],[-.034,.006],[-.020,.020],[-.008,.002],[-.010,-.020]], 0x4a3322, 0.00022);
        break;
      }
      case 'training-pigeon': {
        // Soft neck sheen and dark wing bars carry the pigeon read.
        mark(side, [[.030,.052],[.040,.060],[.040,.075],[.028,.078],[.020,.066],[.022,.055]], 0x566b7c, 0.00024);
        break;
      }
    }
    // A small matte eye on every species; the same patch recipe as the
    // authored models, never a bright sticker.
    spot(side, .047, .099, .0034, .0038, 0x1e1d1b);
  }
  void p;
}

function addCourseBill(mesh: BirdMesh, p: FieldPattern, shape: FieldBirdShape): void {
  const baseZ = .108 * shape.bodyLength;
  const tipZ = .118 * shape.bodyLength + .045 * (shape.billLength - 1);
  const by = .034 * shape.bodyDepth;
  const bw = .0048 * shape.bodyWidth, bh = .0042 * shape.bodyDepth;
  const base: BirdPoint[] = [[0, by + bh, baseZ], [bw, by, baseZ], [0, by - bh, baseZ], [-bw, by, baseZ]];
  const tip: BirdPoint = [0, by - .0015 * shape.bodyDepth, tipZ];
  for (let i = 0; i < base.length; i++) {
    const a = base[i], b = base[(i + 1) % base.length];
    const out: BirdPoint = [(a[0] + b[0]) * .5 + (i === 0 || i === 2 ? 0 : Math.sign(a[0] + b[0])), (a[1] + b[1]) * .5 - by + (i === 0 ? 1 : i === 2 ? -1 : 0), .4];
    mesh.face([a, b, tip], p.bill, out);
  }
}

function addCrest(mesh: BirdMesh, p: FieldPattern, shape: FieldBirdShape): void {
  if (!p.crest) return;
  const color = p.crestColor ?? p.crown, tipColor = p.crestTip ?? color;
  const ribbon = (x0: number, center: readonly (readonly number[])[], widths: readonly number[], tipCol: number): void => {
    for (let i = 0; i < center.length - 1; i++) {
      const [y0, z0] = [center[i][0], center[i][1]], [y1, z1] = [center[i + 1][0], center[i + 1][1]];
      const xa = x0 + center[i][2], xb = x0 + center[i + 1][2];
      const hw0 = widths[i] * shape.bodyWidth, hw1 = widths[i + 1] * shape.bodyWidth;
      const tone = i >= center.length - 2 ? tipCol : color;
      const a: BirdPoint = [xa - hw0, y0 * shape.bodyDepth, z0 * shape.bodyLength];
      const b: BirdPoint = [xa + hw0, y0 * shape.bodyDepth, z0 * shape.bodyLength];
      const c: BirdPoint = [xb + hw1, y1 * shape.bodyDepth, z1 * shape.bodyLength];
      const d: BirdPoint = [xb - hw1, y1 * shape.bodyDepth, z1 * shape.bodyLength];
      mesh.face([a, b, c, d], tone, [1, 0, 0]);
      mesh.face([a, b, c, d], tone, [-1, 0, 0]);
    }
  };
  if (p.crest === 'droop') {
    // Forward-drooping teardrop topknot over the crown.
    ribbon(0,
      [[.054, .070, 0], [.068, .084, 0], [.075, .102, 0], [.067, .119, 0]],
      [.0016, .0028, .0026, .0012], tipColor);
  } else if (p.crest === 'short') {
    // Short upright cotton-top crest.
    ribbon(0,
      [[.052, .080, 0], [.063, .086, 0], [.072, .091, 0]],
      [.0018, .0024, .0010], tipColor);
  } else {
    // Two straight upright mountain-quail plumes.
    ribbon(-.0035, [[.050, .072, 0], [.069, .076, 0], [.094, .082, 0]], [.0018, .0022, .0010], tipColor);
    ribbon(.0035, [[.052, .078, 0], [.071, .083, 0], [.096, .090, 0]], [.0018, .0022, .0010], tipColor);
  }
}

function addTail(mesh: BirdMesh, p: FieldPattern, shape: FieldBirdShape): { start: number; rootZ: number } {
  const rootZ = -.070 * shape.bodyLength;
  const tipZ = rootZ - .050 * shape.tailLength;
  const tw = shape.tailWidth;
  const start = mesh.positions.length / 3;
  const ys = shape.bodyDepth;
  for (const feather of [-2, -1, 0, 1, 2]) {
    const outer = Math.abs(feather);
    const rootX = feather * .0078 * tw;
    const tipX = feather * .0125 * tw;
    const featherTip = tipZ + outer * .005 * shape.tailLength;
    const widthRoot = .0042 * tw, widthTip = .0048 * tw;
    const stops = p.tailBand ? [0, .55, .82, 1] : p.tailTip ? [0, .8, 1] : [0, 1];
    for (let i = 0; i < stops.length - 1; i++) {
      const t0 = stops[i], t1 = stops[i + 1];
      let tone = p.tail;
      if (p.tailBand) tone = i === 1 ? p.tailBand : i >= 2 ? (p.tailTip ?? p.tailBand) : p.tail;
      else if (p.tailTip) tone = i === stops.length - 2 ? p.tailTip : p.tail;
      const at = (t: number, edge: -1 | 1, under: boolean): BirdPoint => {
        const x = rootX + (tipX - rootX) * t + edge * (widthRoot + (widthTip - widthRoot) * t);
        return [x, (.010 * (1 - t) + .001 * t) * ys - (under ? .0012 * ys : 0), rootZ + (featherTip - rootZ) * t];
      };
      const top = [at(t0, -1, false), at(t0, 1, false), at(t1, 1, false), at(t1, -1, false)];
      const low = [at(t0, -1, true), at(t0, 1, true), at(t1, 1, true), at(t1, -1, true)];
      mesh.face(top, tone, [0, 1, 0]);
      mesh.face(low, tone, [0, -1, 0]);
    }
  }
  return { start, rootZ };
}

/** Body + tucked feet + crest + bill + tail in one vertex-colored geometry. */
export function buildFieldBirdBody(speciesId: string, shape: FieldBirdShape): THREE.BufferGeometry {
  const p = PATTERNS[speciesId] ?? PATTERNS['california-quail'];
  const mesh = new BirdMesh();
  const rings = birdRings(SECTIONS.map(s => ({
    z: s.z * shape.bodyLength, y: s.y * shape.bodyDepth,
    w: s.w * shape.bodyWidth, h: s.h * shape.bodyDepth,
  })), SIDES);
  for (let row = 0; row < rings.length - 1; row++) {
    const z = (SECTIONS[row].z + SECTIONS[row + 1].z) * .5;
    for (let side = 0; side < SIDES; side++) {
      const next = (side + 1) % SIDES, angle = facetAngle(side, SIDES);
      mesh.face([rings[row][side], rings[row][next], rings[row + 1][next], rings[row + 1][side]],
        bodyFacet(p, row, Math.sin(angle), z), [Math.cos(angle), Math.sin(angle), 0]);
    }
  }
  for (let side = 0; side < SIDES; side++) {
    const next = (side + 1) % SIDES;
    mesh.face([[0, .006 * shape.bodyDepth, -.094 * shape.bodyLength], rings[0][side], rings[0][next]],
      p.backDark, [0, 0, -1]);
    mesh.face([rings.at(-1)![side], rings.at(-1)![next], [0, .034 * shape.bodyDepth, .112 * shape.bodyLength]],
      p.face, [0, 0, 1]);
  }
  const patch = birdPatcher(mesh);
  paintMarks(speciesId, p, shape, patch);
  // Tucked legs lie flat against the belly in the body's own shape.
  for (const side of [-1, 1]) {
    const sx = side * .011 * shape.bodyWidth, dx = .007 * shape.bodyWidth;
    const y = -.031 * shape.bodyDepth, z0 = -.030 * shape.bodyLength, z1 = -.076 * shape.bodyLength;
    mesh.face([[sx - dx, y, z0], [sx + dx, y, z0], [sx + dx * .6, y - .002 * shape.bodyDepth, z1], [sx - dx * .6, y - .002 * shape.bodyDepth, z1]],
      0x6e6254, [0, -1, 0]);
  }
  addCrest(mesh, p, shape);
  addCourseBill(mesh, p, shape);
  const tail = addTail(mesh, p, shape);
  const geometry = mesh.build(speciesId);
  addTailFanMorph(geometry, { firstVertex: tail.start, rootZ: tail.rootZ, spread: p.tailSpread });
  return geometry;
}

const WING_ROWS = [
  { x: 0, y: 0, front: .036, back: -.034 },
  { x: .042, y: .006, front: .038, back: -.046 },
  { x: .074, y: .005, front: .032, back: -.048 },
  { x: .100, y: .000, front: .020, back: -.036 },
  { x: .118, y: -.007, front: .006, back: -.018 },
  { x: .124, y: -.012, front: -.004, back: -.008 },
] as const;

function wingTone(p: FieldPattern, span: number, chordBand: number, upper: boolean): number {
  if (!upper) return span > .72 ? p.wing.underTip : p.wing.under;
  if (p.wing.band !== undefined && p.wing.bandSpans?.some(([a, b]) => span >= a && span <= b)) return p.wing.band;
  if (p.wing.leading !== undefined && chordBand === 0 && span < .78) return p.wing.leading;
  if (span > .72) return p.wing.primary;
  if (span > .36) return p.wing.secondary;
  return p.wing.covert;
}

/** One wing with broad feather tracts and a recovery-fold morph. The base
 * span stays .124 * wingSpan, so hit centres and size modes do not move. */
export function buildFieldBirdWing(side: -1 | 1, speciesId: string, shape: FieldBirdShape): THREE.BufferGeometry {
  const p = PATTERNS[speciesId] ?? PATTERNS['california-quail'];
  const mesh = new BirdMesh();
  const CHORD_BANDS = 4;
  const at = (row: (typeof WING_ROWS)[number], t: number, span: number, under: boolean): BirdPoint => [
    side * row.x * shape.wingSpan,
    (row.y + Math.sin(t * Math.PI) * .004 - (under ? .002 : 0)) * shape.bodyDepth,
    (row.front + (row.back - row.front) * t) * shape.wingChord,
  ];
  for (let row = 0; row < WING_ROWS.length - 1; row++) {
    const a = WING_ROWS[row], b = WING_ROWS[row + 1];
    const span0 = a.x / .124, span1 = b.x / .124;
    for (let band = 0; band < CHORD_BANDS; band++) {
      const t0 = band / CHORD_BANDS, t1 = (band + 1) / CHORD_BANDS;
      const span = (span0 + span1) * .5;
      const top = [at(a, t0, span, false), at(b, t0, span, false), at(b, t1, span, false), at(a, t1, span, false)];
      const low = [at(a, t0, span, true), at(b, t0, span, true), at(b, t1, span, true), at(a, t1, span, true)];
      mesh.face(top, wingTone(p, span, band, true), [0, 1, 0]);
      mesh.face(low, wingTone(p, span, band, false), [0, -1, 0]);
    }
  }
  const geometry = mesh.build(speciesId);
  geometry.computeBoundingBox();
  addWingRecoveryMorph(geometry, side, {
    hinge: 0.058 * shape.wingSpan, full: 0.112 * shape.wingSpan, fold: 0.95, lift: 0.14,
  });
  return geometry;
}
