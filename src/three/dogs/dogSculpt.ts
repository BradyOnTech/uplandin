import * as THREE from 'three';
import type { ModeledBreedId } from '../../game/dogCoats';
import { hairRegionOf } from './generatedFollowThrough';
import gspUrl from '../assets/dog-gsp.bin?url';
import setterUrl from '../assets/dog-english-setter.bin?url';
import griffonUrl from '../assets/dog-griffon.bin?url';
import cockerUrl from '../assets/dog-english-cocker.bin?url';
import pointerUrl from '../assets/dog-english-pointer.bin?url';
import vizslaUrl from '../assets/dog-vizsla.bin?url';
import brittanyUrl from '../assets/dog-american-brittany.bin?url';

/**
 * The sculpted dogs (tools3d/assets/dogs/build_dogs.py): one skin per breed
 * and quality, in the bind pose of the skeleton generatedGsp.ts poses, with
 * the high-resolution sculpt baked onto it as two pictures: its relief, and
 * what its hair is doing. The field waits for them to load; if they
 * never arrive, the dog keeps the plain body it was built with.
 */
export type SculptDetail = 'high' | 'lite';
interface MeshHeader {
  vertices: number; indices: number; centre: [number, number, number]; half: number;
  position: number; normal: number; lie: number; skinIndex: number; skinWeight: number; surface: number; shade: number; index: number;
  tangent: number; uv: number;
}
interface LevelHeader extends MeshHeader { quality: SculptDetail; skin: number; relief: [number, number]; hair: [number, number]; cards?: MeshHeader | null }
export interface DogSculptLevel {
  geometry: THREE.BufferGeometry;
  /** Indices of the skin itself, ahead of the eyes and the hanging hair. */
  skin: number;
  /** The sculpt's own surface, in the frame of the low one. */
  relief: THREE.Texture;
  /** Crevices, the paleness of each lock, and how high it stands. */
  hair: THREE.Texture;
  /** Silk and loose hair, as ribbons of strands (dogHairCards.ts), or null for a smooth dog. */
  cards: THREE.BufferGeometry | null;
}
export interface DogSculpt { breed: ModeledBreedId; bones: readonly string[]; levels: Readonly<Record<SculptDetail, DogSculptLevel>> }

export function parseDogSculpt(data: ArrayBuffer): DogSculpt {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, false) !== 0x55504447) throw new Error('Not a dog file');
  const length = view.getUint32(4, true), base = 8 + length;
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, length))) as { breed: ModeledBreedId; bones: string[]; levels: LevelHeader[] };
  const picture = ([at, size]: [number, number], rest: readonly [number, number, number]): THREE.Texture => {
    // A flat surface stands in until the picture is decoded, which happens off the main thread.
    const texture = new THREE.Texture(); texture.flipY = false; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.anisotropy = 4;
    texture.userData.rest = rest; texture.userData.webp = data.slice(base + at, base + at + size); return texture;
  };
  const mesh = (h: MeshHeader): THREE.BufferGeometry => {
    const packed = new Int16Array(data, base + h.position, h.vertices * 3), position = new Float32Array(h.vertices * 3);
    for (let i = 0; i < position.length; i++) position[i] = packed[i] / 32767 * h.half + h.centre[i % 3];
    const signed = (at: number) => new THREE.BufferAttribute(new Int8Array(data, base + at, h.vertices * 3).slice(), 3, true);
    const four = (at: number, normalized: boolean) => new THREE.BufferAttribute(new Uint8Array(data, base + at, h.vertices * 4).slice(), 4, normalized);
    const four8 = (at: number) => new THREE.BufferAttribute(new Int8Array(data, base + at, h.vertices * 4).slice(), 4, true);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', signed(h.normal));
    geometry.setAttribute('coatLie', signed(h.lie));
    geometry.setAttribute('skinIndex', four(h.skinIndex, false));
    geometry.setAttribute('skinWeight', four(h.skinWeight, true));
    geometry.setAttribute('coatSurface', four(h.surface, true));
    geometry.setAttribute('coatShade', four(h.shade, true));
    geometry.setAttribute('coatTangent', four8(h.tangent));
    geometry.setAttribute('coatUv', new THREE.BufferAttribute(new Uint16Array(data, base + h.uv, h.vertices * 2).slice(), 2, true));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(data, base + h.index, h.indices).slice(), 1));
    return geometry;
  };
  const level = (h: LevelHeader): DogSculptLevel => ({ geometry: mesh(h), skin: h.skin, relief: picture(h.relief, [128, 128, 255]), hair: picture(h.hair, [255, 128, 255]), cards: h.cards ? mesh(h.cards) : null });
  const levels = Object.fromEntries(header.levels.map(h => [h.quality, level(h)])) as Record<SculptDetail, DogSculptLevel>;
  if (!levels.high || !levels.lite) throw new Error('A dog file needs both qualities');
  return { breed: header.breed, bones: header.bones, levels };
}

/** How far each breed's body is let down between shorter legs than the rig's own (m): `DROP` in tools3d/assets/dogs/build_dogs.py. */
export const BODY_DROP: Record<ModeledBreedId, number> = { gsp: 0, 'english-setter': 0, griffon: 0, 'english-cocker': .065, 'english-pointer': 0, vizsla: 0, 'american-brittany': 0 };

/** Hair this far from any skin (m) swings freely. */
const LOOSE_M = .045;
/**
 * Work out, once for each quality, how loosely every point of hanging hair
 * hangs and what carries it. The file leaves two bytes of `coatShade` free
 * for them: y is the looseness (0 at the root, 1 at the ends) and z the
 * region (generatedFollowThrough.ts).
 */
export function loosenHair(sculpt: DogSculpt, detail: SculptDetail): void {
  const { geometry, cards } = sculpt.levels[detail];
  if (geometry.userData.loosened) return;
  geometry.userData.loosened = true;
  const drop = BODY_DROP[sculpt.breed as ModeledBreedId] ?? 0;
  const CELL = .015, REACH = 3, key = (x: number, y: number, z: number) => ((x + 128) * 256 + y + 64) * 256 + z + 128;
  // One point of bare skin a cell is plenty to measure from.
  const skin = new Map<number, number>(), bare = geometry.getAttribute('position').array, haired = geometry.getAttribute('coatSurface').array;
  for (let i = 0; i < bare.length / 3; i++) if (haired[i * 4 + 3] < 26) {
    const k = key(Math.floor(bare[i * 3] / CELL), Math.floor(bare[i * 3 + 1] / CELL), Math.floor(bare[i * 3 + 2] / CELL)); if (!skin.has(k)) skin.set(k, i);
  }
  for (const hair of cards ? [geometry, cards] : [geometry]) {
  const at = hair.getAttribute('position').array, surface = hair.getAttribute('coatSurface').array, shade = hair.getAttribute('coatShade').array as Uint8Array;
  const bone = hair.getAttribute('skinIndex').array, weight = hair.getAttribute('skinWeight').array, count = at.length / 3, done = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    if (surface[i * 4 + 3] < 128 || shade[i * 4 + 3] > 128) continue;
    const x = at[i * 3], y = at[i * 3 + 1], z = at[i * 3 + 2], own = `${x},${y},${z}`; let loose = done.get(own);
    if (loose === undefined) {
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL); let near = LOOSE_M * LOOSE_M;
      for (let a = -REACH; a <= REACH; a++) for (let b = -REACH; b <= REACH; b++) for (let c = -REACH; c <= REACH; c++) {
        const j = skin.get(key(cx + a, cy + b, cz + c)); if (j !== undefined) near = Math.min(near, (bare[j * 3] - x) ** 2 + (bare[j * 3 + 1] - y) ** 2 + (bare[j * 3 + 2] - z) ** 2);
      }
      loose = Math.sqrt(near) / LOOSE_M;
      // On the head only the beard hangs; the brows and the skull's rough coat stand.
      if (y + drop > .5 && z > .3) loose *= Math.min(1, Math.max(0, (.672 - y - drop) / .045));
      done.set(own, loose);
    }
    let held = 0; for (let k = 1; k < 4; k++) if (weight[i * 4 + k] > weight[i * 4 + held]) held = k;
    shade[i * 4 + 1] = Math.round(loose * 255); shade[i * 4 + 2] = hairRegionOf(sculpt.bones[bone[i * 4 + held]]);
  }
  hair.getAttribute('coatShade').needsUpdate = true;
  }
}

/** Decodes a level's pictures, once; resolves false where the browser cannot. */
function develop(level: DogSculptLevel): Promise<boolean> {
  const decode = async (texture: THREE.Texture) => {
    const webp = texture.userData.webp as ArrayBuffer | undefined;
    if (!webp) return;
    const image = await createImageBitmap(new Blob([webp], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    delete texture.userData.webp; texture.image = image; texture.needsUpdate = true;
  };
  return Promise.all([decode(level.relief), decode(level.hair)]).then(() => true, () => false);
}

const URLS: Record<ModeledBreedId, string> = { gsp: gspUrl, 'english-setter': setterUrl, griffon: griffonUrl, 'english-cocker': cockerUrl, 'english-pointer': pointerUrl, vizsla: vizslaUrl, 'american-brittany': brittanyUrl };
const pending = new Map<ModeledBreedId, Promise<DogSculpt | null>>(), ready = new Map<ModeledBreedId, DogSculpt>();

const developed = (level: DogSculptLevel) => level.relief.userData.webp === undefined && level.hair.userData.webp === undefined;

/** A breed that has already arrived, so a new dog can wear it from its first frame. */
export function arrivedDogSculpt(breed: ModeledBreedId, detail: SculptDetail): DogSculpt | null {
  const sculpt = ready.get(breed);
  return sculpt && developed(sculpt.levels[detail]) ? sculpt : null;
}

/** One download a visit for each breed; a failed one may be asked for again. */
export function loadDogSculpt(breed: ModeledBreedId, detail: SculptDetail): Promise<DogSculpt | null> {
  let load = pending.get(breed);
  if (!load) {
    load = Promise.resolve().then(() => fetch(URLS[breed])).then(response => {
      if (!response.ok) throw new Error(`Dog: ${response.status}`);
      return response.arrayBuffer();
    }).then(data => { const sculpt = parseDogSculpt(data); ready.set(breed, sculpt); return sculpt; })
      .catch(() => { pending.delete(breed); return null; });
    pending.set(breed, load);
  }
  return load.then(async sculpt => sculpt && await develop(sculpt.levels[detail]) ? sculpt : null);
}
