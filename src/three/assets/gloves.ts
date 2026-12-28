import * as THREE from 'three';
import glovesUrl from './gloves.bin?url';

/**
 * The hunter's sculpted gloves (tools3d/assets/gloves/build_gloves.py): one
 * mesh per pose, in the gun's own space, with the hide's colour and contact
 * shade in the vertices. They load beside the field; until then, or if they
 * never arrive, the gun keeps the plain hands it was built with.
 */
export interface GloveHeader {
  name: string; vertices: number; indices: number; centre: [number, number, number]; half: number;
  position: number; normal: number; color: number; index: number;
}
export type GloveSet = ReadonlyMap<string, THREE.BufferGeometry>;

export function parseGloves(data: ArrayBuffer): GloveSet {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, false) !== 0x5550474c) throw new Error('Not a glove file');
  const length = view.getUint32(4, true), base = 8 + length;
  const headers = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, length))) as GloveHeader[];
  const set = new Map<string, THREE.BufferGeometry>();
  for (const h of headers) {
    const packed = new Int16Array(data, base + h.position, h.vertices * 3), position = new Float32Array(h.vertices * 3);
    const shade = new Uint8Array(data, base + h.color, h.vertices * 3), color = new Float32Array(h.vertices * 3);
    for (let i = 0; i < position.length; i++) {
      position[i] = packed[i] / 32767 * h.half + h.centre[i % 3];
      color[i] = (shade[i] / 255) ** 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(data, base + h.normal, h.vertices * 3).slice(), 3, true));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(data, base + h.index, h.indices).slice(), 1));
    set.set(h.name, geometry);
  }
  return set;
}

let pending: Promise<GloveSet | null> | null = null;
/** One download for the visit; a failed one may be asked for again. */
export function loadGloves(): Promise<GloveSet | null> {
  pending ??= fetch(glovesUrl).then(response => {
    if (!response.ok) throw new Error(`Gloves: ${response.status}`);
    return response.arrayBuffer();
  }).then(parseGloves).catch(() => { pending = null; return null; });
  return pending;
}
