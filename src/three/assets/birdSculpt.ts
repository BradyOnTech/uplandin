import * as THREE from 'three';
import ringneckUrl from './bird-ringneck.bin?url';
import ringneckHenUrl from './bird-ringneck-hen.bin?url';
import bobwhiteUrl from './bird-bobwhite.bin?url';
import chukarUrl from './bird-chukar.bin?url';
import hunUrl from './bird-hun.bin?url';
import sharptailUrl from './bird-sharptail.bin?url';
import prairieChickenUrl from './bird-prairie-chicken.bin?url';

/**
 * The sculpted gamebirds (tools3d/assets/birds/build_birds.py): the same parts
 * as gamebird.ts builds, in the same model space and with the same poses as
 * morph targets, so the flight, the fall and the carry move either one. The
 * field waits a moment for them; if they never arrive, the bird keeps the body
 * gamebird.ts gave it.
 */
export type SculptedBirdId = 'ringneck' | 'ringneck:hen' | 'bobwhite' | 'chukar' | 'hun' | 'sharptail' | 'prairie-chicken';
export type SculptDetail = 'high' | 'lite';
type PartName = 'body' | 'wing' | 'tail' | 'legs' | 'legL' | 'legR';
interface PartHeader {
  vertices: number; indices: number; centre: [number, number, number]; half: number; morphs: string[];
  position: number[]; normal: number[]; uv: number; color: number; index: number;
}
interface LevelHeader { quality: SculptDetail; parts: Record<PartName, PartHeader>; colour: [number, number]; relief: [number, number] }
export interface BirdSculptLevel {
  body: THREE.BufferGeometry; wingL: THREE.BufferGeometry; wingR: THREE.BufferGeometry; tail: THREE.BufferGeometry;
  legs: THREE.BufferGeometry; legL: THREE.BufferGeometry; legR: THREE.BufferGeometry;
  /** The plumage's colour. */
  colour: THREE.Texture;
  /** Normal x and y, and gloss: under .06 no feather at all, up to .5 only smooth, above that iridescent. */
  relief: THREE.Texture;
}
export interface BirdSculpt { species: SculptedBirdId; levels: Readonly<Record<SculptDetail, BirdSculptLevel>> }

export function parseBirdSculpt(data: ArrayBuffer): BirdSculpt {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, false) !== 0x55504244) throw new Error('Not a bird file');
  const length = view.getUint32(4, true), base = 8 + length;
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, length))) as { species: SculptedBirdId; levels: LevelHeader[] };
  const part = (h: PartHeader, mirror = false): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry(), flip = mirror ? -1 : 1;
    const positions = h.position.map((at, pose) => {
      const packed = new Int16Array(data, base + at, h.vertices * 3), out = new Float32Array(h.vertices * 3);
      for (let i = 0; i < out.length; i++) out[i] = (packed[i] / 32767 * h.half + h.centre[i % 3]) * (i % 3 ? 1 : flip);
      const attribute = new THREE.BufferAttribute(out, 3); attribute.name = pose ? h.morphs[pose - 1] : ''; return attribute;
    });
    const normals = h.normal.map(at => {
      const packed = new Int8Array(data, base + at, h.vertices * 3), out = new Float32Array(h.vertices * 3);
      for (let i = 0; i < out.length; i += 3) {
        const x = packed[i] * flip, y = packed[i + 1], z = packed[i + 2], size = Math.hypot(x, y, z) || 1; out[i] = x / size; out[i + 1] = y / size; out[i + 2] = z / size;
      }
      return new THREE.BufferAttribute(out, 3);
    });
    const shade = new Uint8Array(data, base + h.color, h.vertices * 3).slice(), index = new Uint16Array(data, base + h.index, h.indices).slice();
    if (mirror) for (let i = 0; i < index.length; i += 3) { const t = index[i + 1]; index[i + 1] = index[i + 2]; index[i + 2] = t; }
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setAttribute('position', positions[0]); geometry.setAttribute('normal', normals[0]);
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(data, base + h.uv, h.vertices * 2).slice(), 2, true));
    geometry.setAttribute('color', new THREE.BufferAttribute(shade, 3, true));
    if (positions.length > 1) { geometry.morphAttributes.position = positions.slice(1); geometry.morphAttributes.normal = normals.slice(1); }
    geometry.computeBoundingBox(); geometry.computeBoundingSphere(); geometry.userData.species = header.species;
    return geometry;
  };
  const picture = ([at, size]: [number, number], srgb: boolean): THREE.Texture => {
    const texture = new THREE.Texture(); texture.flipY = false; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.anisotropy = 4;
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.webp = data.slice(base + at, base + at + size); return texture;
  };
  const levels = Object.fromEntries(header.levels.map(({ quality, parts, colour, relief }): [SculptDetail, BirdSculptLevel] => [quality, {
    body: part(parts.body), wingR: part(parts.wing), wingL: part(parts.wing, true), tail: part(parts.tail),
    legs: part(parts.legs), legL: part(parts.legL), legR: part(parts.legR), colour: picture(colour, true), relief: picture(relief, false),
  }])) as Record<SculptDetail, BirdSculptLevel>;
  if (!levels.high || !levels.lite) throw new Error('A bird file needs both qualities');
  return { species: header.species, levels };
}

/** Decodes a level's pictures, once; resolves false where the browser cannot. */
function develop(level: BirdSculptLevel): Promise<boolean> {
  const decode = async (texture: THREE.Texture) => {
    const webp = texture.userData.webp as ArrayBuffer | undefined;
    if (!webp) return;
    const image = await createImageBitmap(new Blob([webp], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    delete texture.userData.webp; texture.image = image; texture.needsUpdate = true;
  };
  return Promise.all([decode(level.colour), decode(level.relief)]).then(() => true, () => false);
}

const URLS: Record<SculptedBirdId, string> = { ringneck: ringneckUrl, 'ringneck:hen': ringneckHenUrl, bobwhite: bobwhiteUrl, chukar: chukarUrl, hun: hunUrl, sharptail: sharptailUrl, 'prairie-chicken': prairieChickenUrl };
/** Where a sculpt's tail and legs hang from the body (y, z), model metres. */
export interface BirdMounts { tail: readonly [number, number]; hips: readonly [number, number] }
const PHEASANT_MOUNTS: BirdMounts = { tail: [.004, -.085], hips: [-.021, -.012] };
export const SCULPT_MOUNTS: Readonly<Record<SculptedBirdId, BirdMounts>> = {
  ringneck: PHEASANT_MOUNTS, 'ringneck:hen': PHEASANT_MOUNTS, bobwhite: { tail: [.006, -.072], hips: [-.029, -.010] },
  chukar: { tail: [.0068, -.0815], hips: [-.0325, -.0115] }, hun: { tail: [.0067, -.0806], hips: [-.0325, -.0112] },
  sharptail: { tail: [.0073, -.0878], hips: [-.0345, -.0122] }, 'prairie-chicken': { tail: [.0073, -.0878], hips: [-.0345, -.0122] },
};
export const isSculptedBird = (id: string): id is SculptedBirdId => id in URLS;
const pending = new Map<SculptedBirdId, Promise<BirdSculpt | null>>();

/** One download a visit for each bird; a failed one may be asked for again. */
export function loadBirdSculpt(id: SculptedBirdId, detail: SculptDetail): Promise<BirdSculptLevel | null> {
  let load = pending.get(id);
  if (!load) {
    load = Promise.resolve().then(() => fetch(URLS[id])).then(response => {
      if (!response.ok) throw new Error(`Bird: ${response.status}`);
      return response.arrayBuffer();
    }).then(parseBirdSculpt).catch(() => { pending.delete(id); return null; });
    pending.set(id, load);
  }
  return load.then(async sculpt => sculpt && await develop(sculpt.levels[detail]) ? sculpt.levels[detail] : null);
}

/**
 * The sculpt's relief and gloss for a lit material, read afresh after three's own
 * normal map: feathers that stand free are cut to their edge, smooth ones
 * shine, and the iridescent ones turn from green to violet as they turn away.
 */
export const SCULPT_NORMAL_GLSL = /* glsl */`
  vec3 birdRelief = texture2D( normalMap, vNormalMapUv ).xyz;
  if ( birdRelief.z < 0.07 ) discard;
  vec2 birdSlope = ( birdRelief.xy * 2.0 - 1.0 ) * normalScale;
  normal = normalize( tbn * vec3( birdSlope, sqrt( saturate( 1.0 - dot( birdSlope, birdSlope ) ) ) ) );
  float birdSmooth = saturate( birdRelief.z * 2.0 ), birdSheen = saturate( birdRelief.z * 2.0 - 1.0 );
  float birdFacing = saturate( dot( normal, normalize( vViewPosition ) ) );
  roughnessFactor = mix( 0.94, 0.46, birdSmooth );
  metalnessFactor = 0.24 * birdSheen;
  diffuseColor.rgb *= mix( vec3( 1.0 ), mix( vec3( 1.12, 0.70, 1.40 ), vec3( 0.80, 1.30, 0.95 ), smoothstep( 0.25, 0.95, birdFacing ) ), birdSheen * 0.75 );
`;
