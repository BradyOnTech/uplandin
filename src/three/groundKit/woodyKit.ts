import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * THE SHARED WOODY KIT: low-poly brush and trees authored in the headless
 * Blender pipeline (tools3d/assets/woody-kit/build.py), one GLB per species
 * and detail: high and lite for the near band, far for the distance.
 *
 * Loaded geometry is flattened to one non-indexed mesh per asset with its
 * vertex paint, normalised to unit height (position.y doubles as the wind
 * bend weight). Foliage normals are softened toward the crown's own
 * roundness so a thicket reads as foliage, not as faceted stone; wood
 * keeps its facets.
 *
 * If a GLB cannot be fetched or decoded, that species gets a cheap,
 * deterministic low-poly silhouette instead of disappearing. The fallback
 * keeps the same site heights and includes a visible trunk at the same
 * radii the ground kit's collision trunks use, so a failed asset never
 * leaves invisible solids for the hunter, dog or shot.
 */
export type WoodySpecies =
  | 'buckbrush' | 'chokecherry' | 'buffaloberry' | 'wild-rose'
  | 'sand-plum' | 'shinnery' | 'sand-sage'
  | 'mesquite' | 'hackberry' | 'elm' | 'cottonwood';
export type WoodyDetail = 'high' | 'lite' | 'far';

export interface WoodyAsset {
  /** Geometry at unit height for the species' tallest loaded detail: position, normal, color. */
  geometry: THREE.BufferGeometry;
  /** Authored height of that tallest detail, metres. */
  height: number;
}

export type WoodyKit = Map<string, WoodyAsset>;
export const woodyKey = (species: WoodySpecies, detail: WoodyDetail): string => `${species}-${detail}`;

export interface WoodyLoadOptions {
  /** Called once when one or more species fall back to their simple silhouette. */
  onFallback?: (species: readonly WoodySpecies[], error: unknown) => void;
}

/** How far foliage normals lean from their facet toward the crown's own
 * roundness (0 = faceted, 1 = a smooth ball). Lobe cores exported as their
 * own 'foliage-core' mesh are fully round. */
const FOLIAGE_ROUNDNESS = .6;

interface FallbackCrown {
  top: number;
  x: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  color: number;
}
interface FallbackShape {
  /** Base radius ratio for tree trunks, matching groundKit.ts TRUNK_RADIUS.
   * The prism is widened by TRUNK_COVER so its inscribed footprint still
   * contains the registered collision circle after every site's aspect,
   * depth and yaw scaling. */
  trunkRatio?: number;
  trunkTop?: number;
  crowns: readonly FallbackCrown[];
}

/** A six-sided trunk's inradius is cos(30°)=.866 of its vertex radius, and
 * site planting scales width/depth by as little as .88. 1.32 x ratio keeps
 * the visible trunk surrounding the registered solid at every tree site. */
const TRUNK_SIDES = 6;
const TRUNK_COVER = 1.32;

const FALLBACK_SHAPES: Readonly<Record<WoodySpecies, FallbackShape>> = {
  buckbrush: {
    trunkRatio: .012, trunkTop: .2, crowns: [
      { top: 1, x: 0, z: 0, rx: .34, ry: .44, rz: .32, color: 0x6f8150 },
      { top: .82, x: .22, z: .08, rx: .26, ry: .32, rz: .24, color: 0x788a58 },
      { top: .7, x: -.18, z: -.12, rx: .24, ry: .28, rz: .24, color: 0x65774b },
    ],
  },
  chokecherry: {
    trunkRatio: .018, trunkTop: .24, crowns: [
      { top: 1, x: 0, z: 0, rx: .36, ry: .46, rz: .34, color: 0x58704a },
      { top: .86, x: .24, z: .1, rx: .26, ry: .34, rz: .25, color: 0x62794f },
    ],
  },
  buffaloberry: {
    trunkRatio: .015, trunkTop: .22, crowns: [
      { top: 1, x: 0, z: 0, rx: .3, ry: .45, rz: .28, color: 0x829060 },
      { top: .76, x: -.2, z: .12, rx: .24, ry: .3, rz: .23, color: 0x748357 },
    ],
  },
  'wild-rose': {
    trunkRatio: .01, trunkTop: .16, crowns: [
      { top: 1, x: 0, z: 0, rx: .5, ry: .45, rz: .46, color: 0x6b7d4c },
      { top: .72, x: .28, z: .1, rx: .3, ry: .27, rz: .28, color: 0x778653 },
    ],
  },
  'sand-plum': {
    trunkRatio: .014, trunkTop: .22, crowns: [
      { top: 1, x: 0, z: 0, rx: .44, ry: .36, rz: .4, color: 0x536f4d },
      { top: .78, x: .3, z: .12, rx: .3, ry: .28, rz: .27, color: 0x617b52 },
    ],
  },
  shinnery: {
    trunkRatio: .012, trunkTop: .18, crowns: [
      { top: 1, x: 0, z: 0, rx: .44, ry: .42, rz: .38, color: 0x62784e },
      { top: .74, x: -.28, z: .12, rx: .28, ry: .27, rz: .25, color: 0x6d8254 },
    ],
  },
  'sand-sage': {
    trunkRatio: .013, trunkTop: .26, crowns: [
      { top: 1, x: 0, z: 0, rx: .26, ry: .44, rz: .25, color: 0x8a9470 },
      { top: .84, x: .14, z: -.08, rx: .2, ry: .3, rz: .19, color: 0x7f8865 },
    ],
  },
  mesquite: {
    trunkRatio: .07, trunkTop: .45, crowns: [
      { top: 1, x: 0, z: 0, rx: .46, ry: .28, rz: .42, color: 0x5c6f49 },
      { top: .82, x: .34, z: .1, rx: .28, ry: .22, rz: .26, color: 0x687a50 },
    ],
  },
  hackberry: {
    trunkRatio: .03, trunkTop: .45, crowns: [
      { top: 1, x: 0, z: 0, rx: .27, ry: .31, rz: .27, color: 0x5b704e },
      { top: .76, x: .18, z: -.1, rx: .22, ry: .24, rz: .21, color: 0x687d55 },
    ],
  },
  elm: {
    trunkRatio: .026, trunkTop: .45, crowns: [
      { top: 1, x: 0, z: 0, rx: .19, ry: .35, rz: .19, color: 0x62784d },
      { top: .84, x: .14, z: .08, rx: .2, ry: .27, rz: .18, color: 0x6d8254 },
    ],
  },
  cottonwood: {
    trunkRatio: .03, trunkTop: .48, crowns: [
      { top: 1, x: 0, z: 0, rx: .25, ry: .34, rz: .25, color: 0x6e8150 },
      { top: .82, x: .19, z: -.08, rx: .23, ry: .29, rz: .22, color: 0x778a58 },
    ],
  },
};

const FALLBACK_BARK = 0x6b5a46;

/** A cheap, deterministic low-poly plant for a failed kit GLB. */
export function fallbackWoodyAsset(species: WoodySpecies, detail: WoodyDetail): WoodyAsset {
  const shape = FALLBACK_SHAPES[species];
  const pieces: THREE.BufferGeometry[] = [];
  const paint = (source: THREE.BufferGeometry, color: number) => {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute('uv');
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3), tint = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(geometry);
  };
  if (shape.trunkRatio && shape.trunkTop) {
    const radius = shape.trunkRatio * TRUNK_COVER;
    const trunk = new THREE.CylinderGeometry(radius, radius, shape.trunkTop, TRUNK_SIDES, 1);
    trunk.translate(0, shape.trunkTop / 2, 0);
    paint(trunk, FALLBACK_BARK);
  }
  const crownDetail = detail === 'high' ? 1 : 0;
  for (const crown of shape.crowns) {
    const geometry = new THREE.IcosahedronGeometry(1, crownDetail);
    geometry.scale(crown.rx, crown.ry, crown.rz);
    geometry.computeBoundingBox();
    geometry.translate(crown.x, crown.top - geometry.boundingBox!.max.y, crown.z);
    paint(geometry, crown.color);
  }
  let total = 0;
  for (const piece of pieces) total += piece.getAttribute('position').count;
  const positions = new Float32Array(total * 3), colors = new Float32Array(total * 3);
  let offset = 0;
  for (const piece of pieces) {
    positions.set(piece.getAttribute('position').array as Float32Array, offset * 3);
    colors.set(piece.getAttribute('color').array as Float32Array, offset * 3);
    offset += piece.getAttribute('position').count;
    piece.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const height = Math.max(.01, geometry.boundingBox!.max.y);
  if (Math.abs(height - 1) > 1e-5) geometry.scale(1 / height, 1 / height, 1 / height);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, height: 1 };
}

export async function loadWoodyKit(
  species: readonly WoodySpecies[],
  details: readonly WoodyDetail[],
  options: WoodyLoadOptions = {},
): Promise<WoodyKit> {
  const loader = new GLTFLoader(), kit: WoodyKit = new Map();
  const jobs = species.flatMap(name => details.map(detail => ({ name, detail })));
  const results = await Promise.allSettled(jobs.map(job => loader.loadAsync(`${import.meta.env.BASE_URL}models/woody-kit/${job.name}-${job.detail}.glb`)));
  const failed: WoodySpecies[] = [];
  let firstError: unknown;
  try {
    for (const name of species) {
      try {
        for (const [index, job] of jobs.entries()) {
          if (job.name !== name) continue;
          const result = results[index];
          if (!result || result.status === 'rejected') throw result?.reason ?? new Error(`Missing woody asset ${name}-${job.detail}`);
          const asset = flattenWoody(result.value.scene);
          if (!(asset.height > 0) || !Number.isFinite(asset.height)) throw new Error(`Invalid woody asset ${name}-${job.detail}`);
          kit.set(woodyKey(name, job.detail), asset);
        }
      } catch (error) {
        if (firstError === undefined) firstError = error;
        if (!failed.includes(name)) failed.push(name);
        // Replace every detail of this species together so the fallback keeps
        // one consistent height and silhouette across near and far bands.
        for (const detail of details) {
          const key = woodyKey(name, detail);
          kit.get(key)?.geometry.dispose();
          kit.delete(key);
          kit.set(key, fallbackWoodyAsset(name, detail));
        }
      }
    }
    if (failed.length) options.onFallback?.(failed, firstError);
    // One species' details share a scale: a far mass without the twigs that
    // top the near detail stays as low as the near detail's foliage.
    for (const name of species) {
      const assets = details.map(detail => kit.get(woodyKey(name, detail))!);
      const reference = Math.max(...assets.map(asset => asset.height));
      for (const asset of assets) {
        asset.geometry.scale(asset.height / reference, asset.height / reference, asset.height / reference);
        asset.height = reference;
      }
    }
    return kit;
  } catch (error) {
    for (const asset of kit.values()) asset.geometry.dispose();
    throw error;
  } finally {
    for (const result of results) if (result.status === 'fulfilled') result.value.scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry.dispose();
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) m.dispose();
    });
  }
}

/** One loaded asset scene into a single painted, unit-height geometry. */
export function flattenWoody(scene: THREE.Object3D): WoodyAsset {
  scene.updateMatrixWorld(true);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], leaves: number[] = [];
  const parts: { mesh: THREE.Mesh; foliage: boolean; core: boolean }[] = [];
  scene.traverse(node => {
    if (node instanceof THREE.Mesh) parts.push({ mesh: node, foliage: /foliage/.test(node.name) || /foliage/.test(node.parent?.name ?? ''),
      core: /foliage-core/.test(node.name) });
  });
  let height = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), r = new THREE.Vector3(), facet = new THREE.Vector3();
  for (const { mesh, foliage, core } of parts) {
    // A crown's lobe cores (and a far detail's masses) are its shade, not
    // its surface: fully round, so they never light up as faceted stone.
    const roundness = core ? 1 : FOLIAGE_ROUNDNESS;
    const source = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    const p = geometry.getAttribute('position'), paint = geometry.getAttribute('color');
    const tint = (mesh.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1);
    // The crown's centre, for foliage roundness.
    const centre = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { centre.x += p.getX(i); centre.y += p.getY(i); centre.z += p.getZ(i); }
    centre.multiplyScalar(1 / Math.max(1, p.count));
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
      for (const [k, v] of [a, b, c].entries()) {
        positions.push(v.x, v.y, v.z);
        height = Math.max(height, v.y);
        leaves.push(core ? .5 : foliage ? 1 : 0);
        if (foliage) {
          r.subVectors(v, centre); r.y *= 1.6;
          r.normalize();
          // A loose leaf card has no inside; its facet always faces out.
          facet.copy(n);
          if (facet.dot(r) < 0) facet.negate();
          r.lerp(facet, 1 - roundness).normalize();
          normals.push(r.x, r.y, r.z);
        } else normals.push(n.x, n.y, n.z);
        const j = i + k;
        colors.push((paint ? paint.getX(j) : 1) * tint.r, (paint ? paint.getY(j) : 1) * tint.g, (paint ? paint.getZ(j) : 1) * tint.b);
      }
    }
    geometry.dispose();
  }
  const scale = 1 / Math.max(.01, height);
  for (let i = 0; i < positions.length; i++) positions[i] *= scale;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  // Which surface this is: 0 wood, .5 a crown's shaded core, 1 its leaves.
  geometry.setAttribute('kitLeaf', new THREE.Float32BufferAttribute(leaves, 1));
  geometry.computeBoundingSphere();
  return { geometry, height };
}
