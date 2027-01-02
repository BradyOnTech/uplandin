import * as THREE from 'three';

/**
 * Let triangles share the corners they have in common.
 *
 * Most of the field's plants and ground are built as loose triangles, three
 * corners each, so a chip works out the same corner up to six times. A phone
 * feels that more than anything drawn between them (cornerLight.ts). Only
 * corners alike in every way are shared, so nothing looks different. Changes
 * the geometry itself: call it before it is first drawn, and not on one whose
 * corners something later rewrites by number.
 */
export function shareCorners<T extends THREE.BufferGeometry>(geometry: T): T {
  const position = geometry.getAttribute('position');
  if (!position || geometry.index || Object.keys(geometry.morphAttributes).length) return geometry;
  // What belongs to each planted copy is not the corner's.
  const own = Object.entries(geometry.attributes).filter((entry): entry is [string, THREE.BufferAttribute] =>
    !(entry[1] as THREE.InstancedBufferAttribute).isInstancedBufferAttribute);
  if (own.some(([, a]) => (a as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || a.count !== position.count)) return geometry;
  const seen = new Map<string, number>(), kept: number[] = [], index = new Array<number>(position.count);
  for (let i = 0; i < position.count; i++) {
    let key = '';
    for (const [, { array, itemSize }] of own) for (let k = i * itemSize, end = k + itemSize; k < end; k++) key += `${Math.round(array[k] * 1e5)},`;
    let at = seen.get(key);
    if (at === undefined) { at = kept.length; seen.set(key, at); kept.push(i); }
    index[i] = at;
  }
  if (kept.length === position.count) return geometry;
  for (const [name, { array, itemSize, normalized }] of own) {
    const short = new (array.constructor as new (length: number) => typeof array)(kept.length * itemSize);
    kept.forEach((from, to) => { for (let k = 0; k < itemSize; k++) short[to * itemSize + k] = array[from * itemSize + k]; });
    geometry.setAttribute(name, new THREE.BufferAttribute(short, itemSize, normalized));
  }
  geometry.setIndex(index);
  return geometry;
}
