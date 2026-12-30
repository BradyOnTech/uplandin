/**
 * Live dog preview for the menus: the real in-game dog renderers (smooth and
 * faceted) standing in a small Quail Fields portrait vignette. It runs the
 * same runtime systems as the field, driven by a fixture hunt, so what the
 * player picks here is what walks out of the truck.
 *
 * The stage is deliberately self-contained and cheap: a procedural low-poly
 * ground bowl, brush line, fence, grass clumps and sky dome, one shadow-casting
 * key plus cool fill and warm rim. No game scenes, textures or models leak in.
 *
 * Loaded on demand (dynamic import) so the menus open without WebGL.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Dog } from '../game/dog';
import { getBreed } from '../game/breeds';
import { getArea } from '../game/areas';
import { mulberry32 } from '../game/math';
import type { Ctx, Quality, Subsystem } from './engine';
import { fieldTimeOfDay } from './palette';
import { GeneratedDogSystem } from './subsystems/generatedDog';
import { onCameraComfortChange, reducedMotionActive } from './cameraComfort';
import { generatedCoatFor } from './dogs/generatedGsp';
import type { DogStyle } from './dogs/dogStyle';
import { youthOf } from './dogs/dogYouth';
import type { ModeledBreedId } from '../game/dogCoats';

export type PreviewBreed = ModeledBreedId;
export type PreviewPose = 'stand' | 'point' | 'trot' | 'run';
export interface PreviewDog { breed: PreviewBreed; coat: string; style: DogStyle; label?: string; /** 0 a pup of ten weeks, 1 (or none) a grown dog. */ grown?: number }
export interface DogPreview {
  /** Show one dog, or several side by side (for comparing styles or a brace). */
  show(dogs: readonly PreviewDog[]): void;
  setPose(pose: PreviewPose): void;
  /** Suspend rendering while the preview is off screen. */
  setActive(active: boolean): void;
  dispose(): void;
}
export interface DogPreviewOptions {
  quality?: Quality;
  autoRotate?: boolean;
  /** Called once the first frame with dogs has been drawn. */
  onReady?: () => void;
  /** Draw the prairie vignette (default); false keeps a transparent dog-only
   * plate for the menu portrait renderer. */
  ground?: boolean;
}

const STEP = 1 / 60;
const PACE: Record<PreviewPose, number> = { stand: 0, point: 0, trot: 2, run: 5.2 };
const AREA = getArea('quail-fields');
const SPEC = fieldTimeOfDay(AREA.id, 'morning');
const GROUND_TILE = 5.2;
const TAU = Math.PI * 2;
const FOG_COLOR = new THREE.Color(SPEC.fogColor).lerp(new THREE.Color(SPEC.skyHorizon), .34);
const SUN_AZIMUTH = THREE.MathUtils.degToRad(SPEC.sunAzimuth + 10);
const SUN_ELEVATION = THREE.MathUtils.degToRad(42);
const KEY_OFFSET = new THREE.Vector3(
  Math.sin(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION),
  Math.sin(SUN_ELEVATION),
  Math.cos(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION),
).multiplyScalar(8.6);
const FILL_OFFSET = new THREE.Vector3(-3.6, 2.35, 4.3);
const RIM_OFFSET = new THREE.Vector3(-4.2, 2.9, -4.8);

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const cssHex = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;

export interface PreviewViewport { left: number; bottom: number; width: number; height: number; aspect: number }
export interface PreviewLayout { across: boolean; panels: PreviewViewport[] }

/** Viewport split for single, compare/brace panels. Wide-ish stages put two
 * dogs side by side; tall phone stages stack them. All values are CSS pixels
 * with WebGL's bottom-left origin. */
export function previewLayout(width: number, height: number, count: number): PreviewLayout {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 1));
  const n = Math.max(1, Math.round(Number.isFinite(count) ? count : 1));
  const across = n === 1 || w >= h * .92;
  if (across) {
    const base = Math.max(1, Math.floor(w / n));
    return {
      across,
      panels: Array.from({ length: n }, (_, i) => {
        const left = i * base;
        const pw = i === n - 1 ? Math.max(1, w - left) : base;
        return { left, bottom: 0, width: pw, height: h, aspect: pw / h };
      }),
    };
  }
  const base = Math.max(1, Math.floor(h / n));
  return {
    across,
    panels: Array.from({ length: n }, (_, i) => {
      const top = i * base, ph = i === n - 1 ? Math.max(1, h - top) : base;
      return { left: 0, bottom: Math.max(0, h - top - ph), width: w, height: ph, aspect: w / ph };
    }),
  };
}

export interface DogPreviewFraming {
  fov: number;
  distance: number;
  targetY: number;
  targetZ: number;
  /** Unit vector from the look target toward the camera. */
  direction: readonly [number, number, number];
}
/** Portrait framing constants: the standing dog is ~0.78 m to the ear tips.
 * Horizontal fill is capped so narrow phone stages keep the whole dog and
 * paws inside the frame. */
export const PREVIEW_SUBJECT = Object.freeze({ height: .78, width: .92, fov: 28, maxDistance: 10.5 });
const PORTRAIT_DIRECTION: readonly [number, number, number] = (() => {
  const v = new THREE.Vector3(.76, .12, .62).normalize();
  return [v.x, v.y, v.z] as const;
})();

export function previewFraming(aspect: number, count = 1, panelHeight = 420): DogPreviewFraming {
  const safeAspect = THREE.MathUtils.clamp(Number.isFinite(aspect) && aspect > 0 ? aspect : 1, .2, 3);
  const safeHeight = Number.isFinite(panelHeight) && panelHeight > 0 ? panelHeight : 420;
  // Overlaid pose buttons and labels take a larger share of a short stage.
  const compact = clamp01((280 - safeHeight) / 120);
  const fov = PREVIEW_SUBJECT.fov;
  const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  // Short stages reserve room for the pose buttons below and labels above,
  // so the dog scales down slightly and sits a little higher in the panel.
  const fillH = (count > 1 ? .55 : .58) - compact * (count > 1 ? .15 : .20);
  const fillW = .82;
  const vertical = PREVIEW_SUBJECT.height / (2 * tan * fillH);
  const horizontal = PREVIEW_SUBJECT.width / (2 * tan * safeAspect * fillW);
  const distance = THREE.MathUtils.clamp(Math.max(vertical, horizontal), 1.4, PREVIEW_SUBJECT.maxDistance);
  const visible = 2 * distance * tan;
  const centerFromTop = .5 - compact * .13;
  return {
    fov,
    distance,
    // Aim a touch under the dog's visual centre; on short stages lift it
    // further so paws clear the overlaid pose buttons with ground shadow.
    targetY: .39 - (.5 - centerFromTop) * visible - .015 - compact * .025,
    targetZ: -.02,
    direction: PORTRAIT_DIRECTION,
  };
}

/** Quiet ground rises gently beyond the clearing the dog stands on; the far
 * ring rolls into low hills so the horizon is a place, not a flat cutout. */
export function previewGroundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (!Number.isFinite(r)) return 0;
  if (r <= 2.2) return 0;
  const a = Math.atan2(z, x);
  const rise = smooth(2.2, 11, r), far = smooth(10, 46, r);
  const swells = rise * (.16 * Math.sin(a * 3 + .6) + .08 * Math.cos(a * 5 - 1.2));
  const ridge = 1 + .62 * Math.sin(a * 2 + .35) + .34 * Math.sin(a * 5 - .8) + .18 * Math.sin(a * 9 + 1.4);
  return swells + far * (.25 + Math.max(0, ridge) * 1.35) + far * far * .55;
}

/* ------------------------------------------------------------------------- */
/* Procedural textures and low-poly kit                                      */
/* ------------------------------------------------------------------------- */

const PALETTE = {
  grassDark: new THREE.Color(0x586842),
  grass: new THREE.Color(0x707e4e),
  grassDry: new THREE.Color(0x8b895a),
  earth: new THREE.Color(0x978867),
  earthDark: new THREE.Color(0x7c6f54),
  earthLight: new THREE.Color(0xa0916e),
  russet: new THREE.Color(0x876c52),
  far: new THREE.Color(0x647254),
};
const groundTmp = new THREE.Color(), groundTmpB = new THREE.Color();

function groundColorAt(x: number, z: number, out: THREE.Color): THREE.Color {
  const r = Math.hypot(x, z);
  const n1 = Math.sin(x * .73 + z * .41) + Math.cos(x * .31 - z * .67);
  const n2 = Math.sin(x * 1.37 - z * 1.13) + Math.sin(z * .83 + x * .51);
  out.copy(PALETTE.grassDark).lerp(PALETTE.grass, clamp01(.5 + n1 * .25));
  out.lerp(PALETTE.grassDry, clamp01(.5 + n2 * .22) * .48);
  const patch = smooth(.18, .9, clamp01(.5 + n2 * .3));
  if (patch > 0) out.lerp(PALETTE.russet, patch * .32);
  const clearing = 1 - smooth(1.8, 3.25, r);
  if (clearing > 0) {
    groundTmp.copy(PALETTE.earth)
      .lerp(PALETTE.earthDark, clamp01(.5 + n1 * .22))
      .lerp(PALETTE.earthLight, (1 - smooth(.45, 2.15, r)) * .34);
    out.lerp(groundTmp, clearing * .9);
  }
  out.lerp(PALETTE.far, smooth(18, 46, r) * .42);
  return out.multiplyScalar(.96 + .08 * clamp01(.5 + n1 * .32));
}

function createSkyTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 1024, h = 512, canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, cssHex(SPEC.skyTop));
  sky.addColorStop(.26, cssHex(SPEC.skyMid));
  sky.addColorStop(.455, cssHex(SPEC.skyHorizon));
  sky.addColorStop(.54, cssHex(SPEC.skyHorizon));
  sky.addColorStop(.64, cssHex(SPEC.fogColor));
  sky.addColorStop(1, cssHex(SPEC.fogColor));
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  // Restrained morning veils; long soft bands rather than busy cumulus.
  g.save(); g.beginPath(); g.rect(0, 0, w, h * .5); g.clip();
  const veil = (cx: number, cy: number, rx: number, ry: number, alpha: number, color: string) => {
    g.save(); g.translate(cx * w, cy * h); g.scale(rx, ry);
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    r.addColorStop(0, color.replace('ALPHA', String(alpha)));
    r.addColorStop(.55, color.replace('ALPHA', String(alpha * .45)));
    r.addColorStop(1, color.replace('ALPHA', '0'));
    g.fillStyle = r; g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill(); g.restore();
  };
  veil(.68, .455, .34, .13, .38, 'rgba(255,238,204,ALPHA)');
  veil(.31, .23, .26, .055, .12, 'rgba(248,242,226,ALPHA)');
  veil(.74, .31, .21, .045, .10, 'rgba(248,242,226,ALPHA)');
  veil(.50, .38, .30, .035, .07, 'rgba(176,190,194,ALPHA)');
  g.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

function createGroundTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 1024, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ece6d8'; g.fillRect(0, 0, size, size);
  const rng = mulberry32(0x51a7);
  // Soft tonal patches break the tile without becoming a spotlight.
  for (let i = 0; i < 46; i++) {
    const x = rng() * size, y = rng() * size, r = 28 + rng() * 110;
    const tone = rng() < .5 ? '133,124,101' : '247,241,226';
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
      const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grad.addColorStop(0, `rgba(${tone},.12)`); grad.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = grad; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  const colors = ['rgba(105,97,73,', 'rgba(240,232,208,', 'rgba(126,119,86,', 'rgba(170,151,114,'];
  // Fine dry-grass strokes and soil flecks; drawn wrapped so the tile repeats.
  for (let i = 0; i < 2600; i++) {
    const x = rng() * size, y = rng() * size, l = 3 + rng() * 12;
    const angle = -Math.PI / 2 + (rng() - .5) * 1.25;
    const dx = Math.cos(angle) * l, dy = Math.sin(angle) * l;
    const color = colors[Math.floor(rng() * colors.length)] + (.16 + rng() * .22).toFixed(3) + ')';
    g.strokeStyle = color; g.lineWidth = .55 + rng() * 1.1; g.lineCap = 'round';
    const spans = x < 16 || x > size - 16 ? [-size, 0, size] : [0];
    const vspans = y < 16 || y > size - 16 ? [-size, 0, size] : [0];
    for (const ox of spans) for (const oy of vspans) {
      g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + dx, y + oy + dy); g.stroke();
    }
  }
  for (let i = 0; i < 320; i++) {
    const x = rng() * size, y = rng() * size, r = .7 + rng() * 1.8;
    g.fillStyle = rng() < .55 ? `rgba(96,85,64,${.12 + rng() * .16})` : `rgba(246,238,218,${.12 + rng() * .16})`;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

function createContactTexture(): THREE.CanvasTexture {
  const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(24,20,14,.82)');
  grad.addColorStop(.36, 'rgba(24,20,14,.5)');
  grad.addColorStop(.7, 'rgba(24,20,14,.14)');
  grad.addColorStop(1, 'rgba(24,20,14,0)');
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildGroundGeometry(): THREE.BufferGeometry {
  const rings = [.55, 1.1, 1.7, 2.4, 3.2, 4.2, 5.4, 7, 9, 12, 16, 21, 28, 38, 52];
  const segments = 64;
  const positions: number[] = [0, 0, 0], colors: number[] = [], uvs: number[] = [0, 0], indices: number[] = [];
  const color = groundColorAt(0, 0, new THREE.Color());
  colors.push(color.r, color.g, color.b);
  const starts: number[] = [];
  for (const r of rings) {
    starts.push(positions.length / 3);
    for (let s = 0; s < segments; s++) {
      const a = s / segments * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r;
      positions.push(x, previewGroundHeight(x, z), z);
      groundColorAt(x, z, color); colors.push(color.r, color.g, color.b);
      uvs.push(x / GROUND_TILE, z / GROUND_TILE);
    }
  }
  const ring0 = starts[0];
  for (let s = 0; s < segments; s++) {
    const a = ring0 + s, b = ring0 + (s + 1) % segments;
    indices.push(0, b, a);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const inner = starts[i], outer = starts[i + 1];
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      const a = inner + s, b = inner + s1, c = outer + s, d = outer + s1;
      indices.push(a, b, d, a, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

interface InstanceSpec {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: number;
}

const SHRUB_COLORS = [0x455940, 0x516548, 0x5d6e4f, 0x697755, 0x75684f, 0x7d7357];
const TRUNK_COLORS = [0x4c4236, 0x574b3c, 0x615342];
const TUFT_COLORS = [0x8e8a5e, 0x9f976a, 0x788054, 0x857a58, 0xa49b6d];
const ROCK_COLORS = [0x8e8879, 0x7b766a, 0x99907d, 0x827d6e];
const FENCE_COLORS = [0x766b59, 0x6b6151, 0x7f7460];

interface SceneryKit {
  skyGeometry: THREE.SphereGeometry;
  skyMaterial: THREE.MeshBasicMaterial;
  skyTexture: THREE.CanvasTexture;
  groundGeometry: THREE.BufferGeometry;
  groundMaterial: THREE.MeshLambertMaterial;
  groundTexture: THREE.CanvasTexture;
  contactGeometry: THREE.PlaneGeometry;
  contactMaterial: THREE.MeshBasicMaterial;
  contactTexture: THREE.CanvasTexture;
  crownGeometry: THREE.IcosahedronGeometry;
  trunkGeometry: THREE.CylinderGeometry;
  tuftGeometry: THREE.ConeGeometry;
  rockGeometry: THREE.DodecahedronGeometry;
  fenceGeometry: THREE.BoxGeometry;
  propMaterial: THREE.MeshLambertMaterial;
  crowns: InstanceSpec[];
  trunks: InstanceSpec[];
  tufts: InstanceSpec[];
  rocks: InstanceSpec[];
  posts: InstanceSpec[];
  rails: InstanceSpec[];
  dispose(): void;
}

function createSceneryKit(anisotropy: number): SceneryKit {
  const rng = mulberry32(0x0c70b1);
  const crowns: InstanceSpec[] = [], trunks: InstanceSpec[] = [], tufts: InstanceSpec[] = [];
  const rocks: InstanceSpec[] = [], posts: InstanceSpec[] = [], rails: InstanceSpec[] = [];
  const push = (list: InstanceSpec[], p: [number, number, number], s: [number, number, number], color: number, r: [number, number, number] = [0, 0, 0]) =>
    list.push({ position: p, rotation: r, scale: s, color });

  const addShrub = (angle: number, radius: number, height: number, spread = 1) => {
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius, ground = previewGroundHeight(x, z);
    const wide = height > 2.15;
    const stems = wide ? 2 : 1;
    for (let s = 0; s < stems; s++) {
      const ox = s === 0 ? 0 : (rng() - .5) * height * .26, oz = s === 0 ? 0 : (rng() - .5) * height * .22;
      const th = height * (s === 0 ? .58 : .42), tr = (wide ? .07 : .048) * height * (.85 + rng() * .3);
      push(trunks, [x + ox, previewGroundHeight(x + ox, z + oz), z + oz], [tr, th, tr],
        TRUNK_COLORS[Math.floor(rng() * TRUNK_COLORS.length)], [0, rng() * TAU, (rng() - .5) * .16]);
    }
    const lobes = wide ? 4 : 3;
    for (let k = 0; k < lobes; k++) {
      const a = k === 0 ? 0 : rng() * TAU, r = k === 0 ? 0 : height * (.19 + rng() * .14) * spread;
      const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
      const cy = ground + height * (k === 0 ? .63 : .44 + rng() * .16);
      const kScale = k === 0 ? 1 : .66 + rng() * .14;
      const rx = height * (.38 + rng() * .08) * spread * kScale;
      const ry = height * (.24 + rng() * .05) * kScale;
      const rz = height * (.35 + rng() * .09) * spread * kScale;
      const paletteIndex = Math.floor(rng() * SHRUB_COLORS.length);
      push(crowns, [cx, cy, cz], [rx, ry, rz], SHRUB_COLORS[paletteIndex], [0, rng() * TAU, 0]);
    }
  };

  // Side thickets frame the default three-quarter view while leaving a clean
  // corridor of open horizon behind the dog's face. The ring fills any angle
  // the player turns to; clusters in the default corridor sit far back and low.
  addShrub(3.50, 9.5, 2.05, 1.12);
  addShrub(4.22, 9.7, 2.18, 1.14);
  addShrub(3.42, 10.6, 1.5, 1.0);
  addShrub(4.29, 10.4, 1.55, 1.0);
  const viewBack = 3.826;
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU + .22 + (rng() - .5) * .24;
    const delta = Math.abs(Math.atan2(Math.sin(a - viewBack), Math.cos(a - viewBack)));
    if (delta < .52) { addShrub(a, 20 + rng() * 5, .68 + rng() * .32, 1.0); continue; }
    const r = 8.8 + rng() * 6.2, h = 1.15 + rng() * 1.05;
    addShrub(a, r, h, .94 + rng() * .18);
  }

  // Low-poly bunchgrass clumps around the ground edge.
  for (let i = 0; i < 68; i++) {
    const a = rng() * TAU, r = 4.65 + Math.pow(rng(), .72) * 8.6;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const blades = 3 + (rng() < .35 ? 1 : 0);
    const baseColor = TUFT_COLORS[Math.floor(rng() * TUFT_COLORS.length)];
    for (let b = 0; b < blades; b++) {
      const ba = rng() * TAU, off = .035 + rng() * .105;
      const bx = x + Math.cos(ba) * off, bz = z + Math.sin(ba) * off;
      const h = .2 + rng() * .31, rad = .026 + rng() * .018, lean = .1 + rng() * .28;
      push(tufts, [bx, previewGroundHeight(bx, bz), bz], [rad, h, rad], baseColor,
        [Math.sin(ba) * lean, rng() * TAU, -Math.cos(ba) * lean]);
    }
  }

  // A few weathered stones at the clearing edge.
  for (let i = 0; i < 9; i++) {
    const a = 2.45 + rng() * 4.35, r = 4.75 + rng() * 4.6;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const s = .13 + rng() * .18;
    push(rocks, [x, previewGroundHeight(x, z) + s * .34, z], [s * (1.1 + rng() * .5), s * (.55 + rng() * .25), s],
      ROCK_COLORS[Math.floor(rng() * ROCK_COLORS.length)], [(rng() - .5) * .5, rng() * TAU, (rng() - .5) * .4]);
  }

  // Split-rail fencing frames the two sides of the clearing and stops before
  // the centre so no rail runs across the dog's neck from the default view.
  const addFenceArc = (start: number, end: number, count: number, radius: number) => {
    const points: { x: number; z: number; g: number }[] = [];
    for (let i = 0; i < count; i++) {
      const a = start + (end - start) * i / (count - 1);
      const r = radius + (i % 2 ? .08 : 0), x = Math.cos(a) * r, z = Math.sin(a) * r, g = previewGroundHeight(x, z);
      const h = 1.0 + rng() * .12;
      push(posts, [x, g + h / 2, z], [.105, h, .105], FENCE_COLORS[i % FENCE_COLORS.length],
        [(rng() - .5) * .05, (rng() - .5) * .16, (rng() - .5) * .05]);
      points.push({ x, z, g });
    }
    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i], p2 = points[i + 1];
      const dx = p2.x - p1.x, dz = p2.z - p1.z, len = Math.hypot(dx, dz), yaw = Math.atan2(-dz, dx);
      for (const height of [.42, .78]) {
        push(rails, [(p1.x + p2.x) / 2, (p1.g + p2.g) / 2 + height, (p1.z + p2.z) / 2],
          [len + .08, .075, .055], FENCE_COLORS[(i + 1) % FENCE_COLORS.length], [0, yaw, 0]);
      }
    }
  };
  addFenceArc(3.32, 3.56, 4, 11.8);
  addFenceArc(4.14, 4.38, 4, 11.8);

  const skyTexture = createSkyTexture(anisotropy), groundTexture = createGroundTexture(anisotropy), contactTexture = createContactTexture();
  const skyGeometry = new THREE.SphereGeometry(64, 40, 24);
  const skyMaterial = new THREE.MeshBasicMaterial({ map: skyTexture, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false });
  const groundGeometry = buildGroundGeometry();
  const groundMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, map: groundTexture });
  const contactGeometry = new THREE.PlaneGeometry(1, 1);
  const contactMaterial = new THREE.MeshBasicMaterial({ map: contactTexture, transparent: true, opacity: .72, depthWrite: false, toneMapped: false });
  const crownGeometry = new THREE.IcosahedronGeometry(1, 1);
  const trunkGeometry = new THREE.CylinderGeometry(.78, 1, 1, 5, 1); trunkGeometry.translate(0, .5, 0);
  const tuftGeometry = new THREE.ConeGeometry(1, 1, 3, 1, true); tuftGeometry.translate(0, .5, 0);
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const fenceGeometry = new THREE.BoxGeometry(1, 1, 1);
  const propMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  return {
    skyGeometry, skyMaterial, skyTexture, groundGeometry, groundMaterial, groundTexture,
    contactGeometry, contactMaterial, contactTexture, crownGeometry, trunkGeometry, tuftGeometry,
    rockGeometry, fenceGeometry, propMaterial, crowns, trunks, tufts, rocks, posts, rails,
    dispose() {
      for (const resource of [skyGeometry, skyMaterial, skyTexture, groundGeometry, groundMaterial, groundTexture,
        contactGeometry, contactMaterial, contactTexture, crownGeometry, trunkGeometry, tuftGeometry,
        rockGeometry, fenceGeometry, propMaterial]) resource.dispose();
    },
  };
}

function addInstances(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, specs: readonly InstanceSpec[],
  owned: THREE.InstancedMesh[]): void {
  if (!specs.length) return;
  const mesh = new THREE.InstancedMesh(geometry, material, specs.length);
  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scale = new THREE.Vector3();
  const euler = new THREE.Euler(), color = new THREE.Color();
  specs.forEach((spec, i) => {
    pos.fromArray(spec.position); euler.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
    quat.setFromEuler(euler); scale.fromArray(spec.scale);
    matrix.compose(pos, quat, scale); mesh.setMatrixAt(i, matrix);
    color.setHex(spec.color); mesh.setColorAt(i, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  group.add(mesh); owned.push(mesh);
}

function buildVignette(kit: SceneryKit): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group(); group.name = 'dog-preview-vignette';
  const sky = new THREE.Mesh(kit.skyGeometry, kit.skyMaterial);
  sky.name = 'preview-sky'; sky.frustumCulled = false; sky.renderOrder = -10;
  const ground = new THREE.Mesh(kit.groundGeometry, kit.groundMaterial);
  ground.name = 'preview-ground'; ground.receiveShadow = true;
  const contact = new THREE.Mesh(kit.contactGeometry, kit.contactMaterial);
  contact.name = 'preview-contact-shadow'; contact.rotation.x = -Math.PI / 2;
  contact.position.set(0, .012, -.02); contact.scale.set(.82, 1.3, 1); contact.renderOrder = 1;
  group.add(sky, ground, contact);
  const instances: THREE.InstancedMesh[] = [];
  addInstances(group, kit.trunkGeometry, kit.propMaterial, kit.trunks, instances);
  addInstances(group, kit.crownGeometry, kit.propMaterial, kit.crowns, instances);
  addInstances(group, kit.tuftGeometry, kit.propMaterial, kit.tufts, instances);
  addInstances(group, kit.rockGeometry, kit.propMaterial, kit.rocks, instances);
  addInstances(group, kit.fenceGeometry, kit.propMaterial, kit.posts, instances);
  addInstances(group, kit.fenceGeometry, kit.propMaterial, kit.rails, instances);
  return {
    group,
    dispose() {
      for (const mesh of instances) mesh.dispose();
      group.removeFromParent(); group.clear();
    },
  };
}

/* ------------------------------------------------------------------------- */
/* Preview runtime                                                           */
/* ------------------------------------------------------------------------- */

interface PanelLights {
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
}

interface Panel {
  spec: PreviewDog; scene: THREE.Scene; camera: THREE.PerspectiveCamera; ctx: Ctx;
  system: Subsystem & { update(ctx: Ctx, dt: number): void }; dog: Dog;
  /** The dog wears its finished body. */
  dressed: boolean;
  lights: PanelLights;
  vignette: { group: THREE.Group; dispose(): void } | null;
  legacyShadow: { mesh: THREE.Mesh; geometry: THREE.CircleGeometry; material: THREE.ShadowMaterial } | null;
}

function createPanelLights(scene: THREE.Scene, scenic: boolean, quality: Quality): PanelLights {
  const key = new THREE.DirectionalLight(scenic ? 0xffe9c8 : SPEC.sunColor, scenic ? 2.65 : SPEC.sunIntensity * 1.05);
  key.castShadow = true;
  const shadowSize = quality === 'high' ? 2048 : 1024;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  if (scenic) {
    Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.4, bottom: -2.2, near: .5, far: 24 });
    key.shadow.bias = -.0002; key.shadow.normalBias = .018; key.shadow.radius = 4.5; key.shadow.intensity = .72;
  } else {
    Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: .1, far: 30 });
    key.shadow.bias = -.0002; key.shadow.normalBias = .02; key.shadow.radius = 3;
  }
  const fill = new THREE.DirectionalLight(scenic ? 0xbcd3df : SPEC.fillColor, scenic ? .68 : SPEC.fillIntensity * 1.2);
  const rim = new THREE.DirectionalLight(0xffe0b7, scenic ? 1.05 : .55);
  const hemi = new THREE.HemisphereLight(scenic ? 0xb8ced9 : SPEC.ambientSky, scenic ? 0x6f6754 : SPEC.ambientGround,
    scenic ? .68 : SPEC.ambientIntensity * 1.1);
  scene.add(key, key.target, fill, fill.target, rim, rim.target, hemi);
  return { key, fill, rim, hemi };
}

export function createDogPreview(container: HTMLElement, options: DogPreviewOptions = {}): DogPreview {
  const quality: Quality = options.quality ?? (Math.min(innerWidth, innerHeight) < 700 ? 'lite' : 'high');
  const scenic = options.ground !== false;
  const canvas = document.createElement('canvas');
  canvas.className = 'dog-preview-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
  } catch (error) {
    canvas.remove();
    throw error;
  }
  container.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio, quality === 'high' ? 2 : 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = SPEC.exposure;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(scenic ? SPEC.skyHorizon : 0x000000, scenic ? 1 : 0);
  let kit: SceneryKit | null = null;
  try {
    if (scenic) kit = createSceneryKit(Math.min(4, renderer.capabilities.getMaxAnisotropy()));
  } catch (error) {
    renderer.dispose(); canvas.remove();
    throw error;
  }
  const camera = new THREE.PerspectiveCamera(scenic ? PREVIEW_SUBJECT.fov : 30, 1, .05, scenic ? 100 : 80);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false; controls.enableZoom = true;
  controls.enableDamping = true; controls.dampingFactor = .08;
  if (scenic) {
    controls.minDistance = 1.15; controls.maxDistance = 11.5; controls.minPolarAngle = .65; controls.maxPolarAngle = 1.52;
  } else {
    controls.minDistance = 1.6; controls.maxDistance = 6; controls.minPolarAngle = .5; controls.maxPolarAngle = 1.45;
  }
  const autoRotate = options.autoRotate ?? true;
  let reduced = reducedMotionActive();
  let interacting = false;
  controls.autoRotate = autoRotate && !reduced; controls.autoRotateSpeed = .45;
  let resumeTimer = 0;
  const resumeRotation = () => {
    clearTimeout(resumeTimer);
    if (autoRotate && !reduced && !interacting) resumeTimer = window.setTimeout(() => { controls.autoRotate = true; }, 5000);
  };
  controls.addEventListener('start', () => { interacting = true; controls.autoRotate = false; clearTimeout(resumeTimer); });
  controls.addEventListener('end', () => { interacting = false; resumeRotation(); });
  // The turntable is nonessential menu motion: follow the shared preference
  // (explicit or device) live, including after a save import/reload.
  const stopComfort = onCameraComfortChange(() => {
    const next = reducedMotionActive();
    if (next === reduced) return;
    reduced = next;
    if (reduced) { controls.autoRotate = false; clearTimeout(resumeTimer); }
    else if (autoRotate && !interacting) controls.autoRotate = true;
  });
  let panels: Panel[] = [], pose: PreviewPose = 'stand', travel = 0, time = 0, active = true, raf = 0, ready = false;
  let accumulator = 0, previous = performance.now();
  let layout: PreviewLayout = previewLayout(1, 1, 1);
  let layoutWidth = 1, layoutHeight = 1, layoutCount = 1;

  function refreshLayout(): boolean {
    const width = Math.max(1, Math.round(container.clientWidth || 1));
    const height = Math.max(1, Math.round(container.clientHeight || 1));
    const count = Math.max(1, panels.length);
    if (width === layoutWidth && height === layoutHeight && count === layoutCount) return false;
    layoutWidth = width; layoutHeight = height; layoutCount = count;
    layout = previewLayout(width, height, count);
    return true;
  }

  function makePanel(spec: PreviewDog, index: number): Panel {
    const scene = new THREE.Scene();
    if (scenic) scene.fog = new THREE.Fog(FOG_COLOR, 20, 58);
    const vignette = scenic && kit ? buildVignette(kit) : null;
    if (vignette) scene.add(vignette.group);
    let legacyShadow: Panel['legacyShadow'] = null;
    if (!scenic) {
      const geometry = new THREE.CircleGeometry(4, 64);
      const material = new THREE.ShadowMaterial({ opacity: .42, transparent: true });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = -.002; mesh.receiveShadow = true;
      scene.add(mesh); legacyShadow = { mesh, geometry, material };
    }
    const lights = createPanelLights(scene, scenic, quality);
    const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed(spec.breed), level: 8, ageMult: 1 }, mulberry32(1881 + index));
    dog.heading = Math.PI / 2; dog.state = 'heel'; dog.gait = 'still';
    const hunt = {
      areaConfig: () => AREA, dog: () => dog,
      dropPoint: () => AREA.dropPoints[0],
      dogRenderWorld: (_alpha: number, out: { x: number; z: number }) => Object.assign(out, { x: 0, z: travel }),
      dogWorld: (out: { x: number; z: number }) => Object.assign(out, { x: 0, z: travel }),
      dogRenderHeading: () => Math.PI / 2, dogRenderTravelHeading: () => Math.PI / 2,
      huntState: () => ({ areaId: AREA.id, birds: [{ id: 1, speciesId: 'bobwhite', pos: { x: 0, y: travel + 3 } }] }),
      simToWorld: (x: number, z: number, out: { x: number; z: number }) => Object.assign(out, { x, z }),
      coverPatches: () => [],
    };
    const terrain = { heightAt: () => 0 };
    const birds = { markingTarget: () => false, groundedTarget: () => false };
    const panelCamera = camera.clone();
    const ctx = { scene, camera: panelCamera, renderer, quality, timeOfDay: 'morning', time: 0, fixedAlpha: 1,
      paused: false, rng: mulberry32(31 + index), events: new EventTarget(),
      get: (id: string) => {
        if (id === 'hunt3d') return hunt;
        if (id === 'terrain') return terrain;
        if (id === 'birds') return birds;
        throw new Error(`Dog preview has no subsystem: ${id}`);
      },
    } as unknown as Ctx;
    // Both looks draw on the field's skinned rig, exactly as they hunt.
    const system = new GeneratedDogSystem(generatedCoatFor(spec.breed, spec.coat), 0,
      spec.style, spec.grown);
    system.init(ctx);
    // Out in the field the dog's shade is drawn by the ground (dogShade.ts); this stage has no such ground, so here it casts its own.
    scene.traverse(object => { if (object instanceof THREE.SkinnedMesh) object.castShadow = true; });
    const panel: Panel = { spec, scene, camera: panelCamera, ctx, system: system as unknown as Panel['system'], dog, dressed: false, lights, vignette, legacyShadow };
    void system.dressed.then(() => { panel.dressed = true; });
    return panel;
  }
  function placeLights(p: Panel): void {
    const { key, fill, rim } = p.lights;
    if (scenic) {
      const tx = 0, ty = .37, tz = travel;
      key.position.set(tx + KEY_OFFSET.x, ty + KEY_OFFSET.y, tz + KEY_OFFSET.z);
      fill.position.set(tx + FILL_OFFSET.x, ty + FILL_OFFSET.y, tz + FILL_OFFSET.z);
      rim.position.set(tx + RIM_OFFSET.x, ty + RIM_OFFSET.y, tz + RIM_OFFSET.z);
      key.target.position.set(tx, ty - .04, tz);
      fill.target.position.set(tx, ty, tz);
      rim.target.position.set(tx, ty + .08, tz);
      key.target.updateMatrixWorld(); fill.target.updateMatrixWorld(); rim.target.updateMatrixWorld();
      return;
    }
    const az = THREE.MathUtils.degToRad(SPEC.sunAzimuth + 35), el = THREE.MathUtils.degToRad(Math.max(46, SPEC.sunElevation));
    key.position.set(Math.sin(az) * Math.cos(el) * 8, Math.sin(el) * 8, travel + Math.cos(az) * Math.cos(el) * 8);
    key.target.position.set(0, 0, travel);
    fill.position.set(-Math.sin(az) * 6, 5, travel - Math.cos(az) * 6); fill.target.position.set(0, .3, travel);
    rim.position.set(-Math.sin(az) * 3, 3, travel + Math.cos(az) * -8); rim.target.position.set(0, .4, travel);
    key.target.updateMatrixWorld(); fill.target.updateMatrixWorld(); rim.target.updateMatrixWorld();
    if (p.legacyShadow) p.legacyShadow.mesh.position.z = travel;
  }
  function applyPose(speed: number): void {
    for (const p of panels) {
      // A flushing dog sits where the others point.
      p.dog.state = pose === 'point' ? (p.dog.flusher ? 'honoring' : 'pointing') : speed > .03 || p.dog.flusher ? 'quartering' : 'heel';
      p.dog.gait = speed <= .03 ? 'still' : speed < 1.4 ? 'track' : speed >= 4.8 ? 'run' : 'trot';
      p.dog.pointedBirdId = pose === 'point' ? 1 : null;
      p.dog.scentStage = 'none'; p.dog.scentProgress = 0;
    }
  }
  function advance(dt: number, move = true): void {
    const speed = move ? PACE[pose] : 0;
    applyPose(speed);
    const delta = speed * dt; time += dt; travel += delta;
    camera.position.z += delta; controls.target.z += delta;
    if (kit) kit.groundTexture.offset.y = travel / GROUND_TILE;
    for (const p of panels) {
      p.ctx.time = time; p.dog.pos.y = travel; p.system.update(p.ctx, dt);
      if (p.vignette) p.vignette.group.position.z = travel;
      placeLights(p);
    }
  }
  function frameCamera(): void {
    refreshLayout();
    const count = Math.max(1, panels.length);
    const view = layout.panels[0];
    const aspect = view?.aspect ?? 1;
    // A small dog by itself is looked at from nearer; beside a big one it shows its size.
    const near = panels.length === 1 ? (panels[0].dog.flusher ? .8 : 1) * Math.min(1, .12 + (youthOf(panels[0].spec.grown ?? 1)?.size ?? 1)) : 1;
    if (scenic) {
      const seen = previewFraming(aspect, count, view?.height ?? 420);
      const framing = { ...seen, distance: seen.distance * near, targetY: seen.targetY - .38 * (1 - near) };
      camera.fov = framing.fov;
      controls.target.set(0, framing.targetY, travel + framing.targetZ);
      camera.position.set(
        framing.direction[0] * framing.distance,
        framing.targetY + framing.direction[1] * framing.distance,
        travel + framing.targetZ + framing.direction[2] * framing.distance,
      );
    } else {
      const wide = panels.length > 1 && layoutHeight < layoutWidth * 1.2;
      const distance = (wide ? 3.3 : panels.length > 1 ? 3.1 : 2.7) * near;
      const direction = new THREE.Vector3(.72, .3, .64).normalize();
      controls.target.set(0, .42 * near, .12 * near + travel);
      camera.position.copy(controls.target).addScaledVector(direction, distance);
    }
    controls.update();
  }
  function disposePanels(): void {
    for (const p of panels) {
      p.system.dispose?.(p.ctx);
      p.vignette?.dispose();
      if (p.legacyShadow) { p.legacyShadow.geometry.dispose(); p.legacyShadow.material.dispose(); }
      for (const light of Object.values(p.lights)) light.dispose();
      p.scene.clear();
    }
    panels = [];
  }
  function render(): void {
    refreshLayout();
    const width = layoutWidth, height = layoutHeight;
    const ratio = renderer.getPixelRatio();
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) renderer.setSize(width, height, false);
    renderer.setScissorTest(true);
    layout.panels.forEach((view, i) => {
      const p = panels[i]; if (!p) return;
      // Over nothing at all, the long hair has to carry its own opacity into the picture.
      if (!scenic) p.scene.traverse(node => {
        const material = (node as THREE.Mesh).material as THREE.Material | undefined;
        if (material?.name === 'Dog hair') { material.blendSrcAlpha = THREE.OneFactor; material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; }
      });
      p.camera.position.copy(camera.position); p.camera.quaternion.copy(camera.quaternion);
      p.camera.fov = camera.fov; p.camera.aspect = view.aspect; p.camera.updateProjectionMatrix();
      renderer.setViewport(view.left, view.bottom, view.width, view.height);
      renderer.setScissor(view.left, view.bottom, view.width, view.height);
      renderer.render(p.scene, p.camera);
    });
  }
  function frame(now: number): void {
    raf = 0;
    if (!active || document.hidden) return;
    const dt = Math.min(.05, Math.max(0, (now - previous) / 1000)); previous = now;
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && steps < 4) { advance(STEP); accumulator -= STEP; steps++; }
    if (steps === 4) accumulator = 0;
    if (refreshLayout()) frameCamera();
    controls.update();
    render();
    if (!ready && panels.length && panels.every(p => p.dressed)) { ready = true; options.onReady?.(); }
    raf = requestAnimationFrame(frame);
  }
  function start(): void { if (!raf && active) { previous = performance.now(); raf = requestAnimationFrame(frame); } }
  const onVisibility = () => { if (!document.hidden) start(); };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    show(dogs) {
      const same = dogs.length === panels.length && dogs.every((d, i) =>
        d.breed === panels[i].spec.breed && d.coat === panels[i].spec.coat && d.style === panels[i].spec.style && (d.grown ?? 1) === (panels[i].spec.grown ?? 1));
      if (same) return;
      disposePanels(); travel = 0; time = 0;
      try {
        panels = dogs.map(makePanel);
      } catch (error) {
        disposePanels();
        throw error;
      }
      // Settle standing contact before the first visible frame.
      for (let i = 0; i < 50; i++) advance(STEP, false);
      frameCamera(); render(); start();
    },
    setPose(next) { pose = next; start(); },
    setActive(value) { active = value; if (value) start(); else if (raf) { cancelAnimationFrame(raf); raf = 0; } },
    dispose() {
      stopComfort();
      active = false; if (raf) cancelAnimationFrame(raf); clearTimeout(resumeTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      controls.dispose(); disposePanels(); kit?.dispose(); renderer.dispose(); canvas.remove();
    },
  };
}
