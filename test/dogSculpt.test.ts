import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODELED_BREED_IDS } from '../src/game/dogCoats';
import { BODY_DROP, arrivedDogSculpt, loadDogSculpt, parseDogSculpt } from '../src/three/dogs/dogSculpt';
import { createGeneratedGsp, generatedCoatFor } from '../src/three/dogs/generatedGsp';
import { DEFAULT_DOG_STYLE } from '../src/three/dogs/dogStyle';

const file = (breed: string) => {
  const bytes = readFileSync(new URL(`../src/three/assets/dog-${breed}.bin`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
/** What each quality may spend on one dog, in triangles. */
const MOST = { high: 46_000, lite: 9_500 } as const;

afterEach(() => { vi.unstubAllGlobals(); });

describe.each(MODELED_BREED_IDS)('the sculpted %s', breed => {
  const sculpt = parseDogSculpt(file(breed));

  it.each(['high', 'lite'] as const)('has a whole, well-formed %s skin', detail => {
    const { geometry, skin, relief, hair } = sculpt.levels[detail], vertices = geometry.getAttribute('position').count, index = geometry.index!;
    expect(sculpt.breed).toBe(breed);
    expect((index.count + (sculpt.levels[detail].cards?.index!.count ?? 0)) / 3).toBeLessThanOrEqual(MOST[detail]);
    expect(skin).toBeLessThan(index.count); expect(skin % 3).toBe(0);
    for (let i = 0; i < index.count; i++) if (index.getX(i) >= vertices) throw new Error('An index runs past the vertices');
    const normal = geometry.getAttribute('normal'), tangent = geometry.getAttribute('coatTangent'), bone = geometry.getAttribute('skinIndex'), weight = geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
    let worst = 0;
    for (let i = 0; i < vertices; i++) {
      worst = Math.max(worst, Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1), Math.abs(Math.hypot(tangent.getX(i), tangent.getY(i), tangent.getZ(i)) - 1), Math.abs(Math.abs(tangent.getW(i)) - 1));
      let sum = 0;
      for (let k = 0; k < 4; k++) { sum += weight.array[i * 4 + k]; if (bone.getComponent(i, k) >= sculpt.bones.length) throw new Error('A weight names no bone'); }
      if (sum !== 255) throw new Error(`Weights at ${i} come to ${sum}`);
    }
    expect(worst).toBeLessThan(.03);
    // The pictures travel in the same file, as webp.
    for (const texture of [relief, hair]) {
      const bytes = new Uint8Array(texture.userData.webp as ArrayBuffer), text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
      expect(text(0) + text(8)).toBe('RIFFWEBP'); expect(texture.flipY).toBe(false);
    }
  });

  it.each(['high', 'lite'] as const)('keeps the %s skin joined across every seam of the picture', detail => {
    // Points split for the picture sit together in the bind pose, so they must follow the same bones.
    const { geometry } = sculpt.levels[detail], at = geometry.getAttribute('position'), bone = geometry.getAttribute('skinIndex'), weight = geometry.getAttribute('skinWeight') as THREE.BufferAttribute, surface = geometry.getAttribute('coatSurface');
    const seen = new Map<string, number[]>(); let worst = 0;
    for (let i = 0; i < at.count; i++) {
      if (surface.getY(i) > .5) continue;
      const key = [at.getX(i), at.getY(i), at.getZ(i)].map(v => v.toFixed(6)).join(), own = new Array<number>(sculpt.bones.length).fill(0);
      for (let k = 0; k < 4; k++) own[bone.getComponent(i, k)] += weight.array[i * 4 + k];
      const other = seen.get(key);
      if (other) worst = Math.max(worst, ...own.map((w, b) => Math.abs(w - other[b]))); else seen.set(key, own);
    }
    expect(worst).toBeLessThanOrEqual(6);
  });

  it.each(['high', 'lite'] as const)('lays its long hair on in whole, well-hung ribbons on the %s dog', detail => {
    const { cards } = sculpt.levels[detail];
    // The shorthair has none.
    if (['gsp', 'english-pointer', 'vizsla'].includes(breed)) { expect(cards).toBeNull(); return; }
    const at = cards!.getAttribute('position'), uv = cards!.getAttribute('coatUv'), surface = cards!.getAttribute('coatSurface'), weight = cards!.getAttribute('skinWeight') as THREE.BufferAttribute, bone = cards!.getAttribute('skinIndex'), index = cards!.index!;
    expect(index.count).toBeGreaterThan(detail === 'high' ? 9_000 : 1_800);
    for (let i = 0; i < index.count; i++) if (index.getX(i) >= at.count) throw new Error('An index runs past the vertices');
    for (let i = 0; i < at.count; i++) {
      expect(surface.getW(i)).toBe(1); expect(at.getY(i)).toBeGreaterThan(-.005);
      let sum = 0; for (let k = 0; k < 4; k++) { sum += weight.array[i * 4 + k]; if (bone.getComponent(i, k) >= sculpt.bones.length) throw new Error('A weight names no bone'); } if (sum !== 255) throw new Error('Weights do not come to one');
    }
    // Each triangle keeps to one lock of the picture.
    for (let i = 0; i < index.count; i += 3) { const tiles = [0, 1, 2].map(k => Math.min(3, Math.floor(uv.getX(index.getX(i + k)) * 4))); expect(new Set(tiles).size).toBe(1); }
  });

  it.each(['high', 'lite'] as const)('has all four legs whole in the %s skin', detail => {
    const { geometry, skin } = sculpt.levels[detail], at = geometry.getAttribute('position'), index = geometry.index!, thin: string[] = [];
    for (const side of [-1, 1]) for (const fore of [true, false]) for (let height = .04; height < .42; height += .01) {
      // How deep the leg is, front to back, where a level plane cuts it.
      let low = Infinity, high = -Infinity;
      for (let i = 0; i < skin; i += 3) {
        const p = [0, 1, 2].map(k => index.getX(i + k)), y = p.map(v => at.getY(v)), z = p.map(v => at.getZ(v));
        if (Math.min(...y) > height || Math.max(...y) < height || p.some(v => at.getX(v) * side < .02) || (z[0] > 0) !== fore) continue;
        low = Math.min(low, ...z); high = Math.max(high, ...z);
      }
      if (!(high - low > .018)) thin.push(`${side < 0 ? 'left' : 'right'} ${fore ? 'fore' : 'hind'} at ${height.toFixed(2)}`);
    }
    expect(thin).toEqual([]);
  });

  it.each(['high', 'lite'] as const)('leaves no hole in the %s skin for a bent joint to open', detail => {
    // Only the rims under the collar and the roots of hanging hair may be open.
    const { geometry, skin } = sculpt.levels[detail], at = geometry.getAttribute('position'), surface = geometry.getAttribute('coatSurface'), index = geometry.index!;
    const key = (i: number) => [at.getX(i), at.getY(i), at.getZ(i)].map(v => (v + 0).toFixed(5).replace('-0.00000', '0.00000')).join(), edges = new Map<string, { count: number; ends: [number, number] }>();
    const hidden = (i: number) => surface.getW(i) > .5 || Math.abs((at.getY(i) + BODY_DROP[breed] - .647) * .6735 + (at.getZ(i) - .282) * .7392) < .014 && at.getZ(i) > .19;
    for (let i = 0; i < skin; i += 3) for (let k = 0; k < 3; k++) {
      const a = index.getX(i + k), b = index.getX(i + (k + 1) % 3), name = [key(a), key(b)].sort().join('|'), edge = edges.get(name);
      if (edge) edge.count++; else edges.set(name, { count: 1, ends: [a, b] });
    }
    const open = [...edges.values()].filter(e => e.count === 1 && !e.ends.every(hidden)).map(e => e.ends.map(key).join(' to '));
    expect(open).toEqual([]);
  });

  it.each(['high', 'lite'] as const)('is worn over the %s skeleton and stands on its feet', detail => {
    const dog = createGeneratedGsp(detail, false, generatedCoatFor(breed, undefined), DEFAULT_DOG_STYLE[breed]);
    expect(dog.wearSculpt(sculpt)).toBe(true);
    // A dog changes its skin once.
    expect(dog.wearSculpt(sculpt)).toBe(false);
    dog.root.updateMatrixWorld(true);
    const position = dog.skin.geometry.getAttribute('position'), bone = dog.skin.geometry.getAttribute('skinIndex'), p = new THREE.Vector3(); let low = Infinity;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i); dog.skin.applyBoneTransform(i, p); low = Math.min(low, p.y);
      if (bone.getX(i) >= dog.skeleton.bones.length) throw new Error('A bone was not renumbered');
    }
    expect(low).toBeGreaterThan(-.02); expect(low).toBeLessThan(.03);
    expect(dog.stats.triangles).toBe((dog.skin.geometry.index!.count + (dog.silk?.geometry.index!.count ?? 0)) / 3);
    expect(dog.silk !== null).toBe(!['gsp', 'english-pointer', 'vizsla'].includes(breed));
    // Its long hair answers the same breath and swing as its coat.
    if (dog.silk) expect((dog.silk.material as THREE.Material).userData.motion).toBe(dog.coatMotion);
    // Fine metalwork is for High; the webbing lies on the coat for both.
    expect(dog.collarStats.triangles).toBeLessThan(detail === 'high' ? 3_400 : 700); expect(dog.collarStats.materials).toBe(detail === 'high' ? 2 : 1);
    const band = dog.collar.geometry.getAttribute('position');
    dog.collar.geometry.computeBoundingSphere(); const { center, radius } = dog.collar.geometry.boundingSphere!, neck: THREE.Triangle[] = [], corners = dog.skin.geometry.index!, corner = (k: number) => new THREE.Vector3().fromBufferAttribute(position, corners.getX(k));
    for (let i = 0; i < corners.count; i += 3) if (corner(i).distanceTo(center) < radius + .05) neck.push(new THREE.Triangle(corner(i), corner(i + 1), corner(i + 2)));
    const on = new THREE.Vector3(); let widest = 0;
    for (let i = 0; i < band.count; i += 3) { p.fromBufferAttribute(band, i); let near = Infinity; for (const triangle of neck) near = Math.min(near, triangle.closestPointToPoint(p, on).distanceTo(p)); widest = Math.max(widest, near); }
    // It rests on the ends of a griffon's wire.
    expect(widest).toBeLessThan(breed === 'griffon' ? .022 : .012);
    // Another dog of the breed still finds the shared file as it was written.
    expect((sculpt.levels[detail].geometry.getAttribute('skinIndex').array as Uint8Array).reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(sculpt.bones.length);
    dog.dispose();
  });
});

describe('fetching a dog', () => {
  it('refuses anything that is not a dog file', () => {
    expect(() => parseDogSculpt(new ArrayBuffer(4))).toThrow(); expect(() => parseDogSculpt(new ArrayBuffer(64))).toThrow('Not a dog file');
  });

  it('keeps the plain dog when the file or its pictures cannot be had, and asks again', async () => {
    const fetches = vi.fn(async () => new Response(null, { status: 503 })); vi.stubGlobal('fetch', fetches);
    expect(await loadDogSculpt('gsp', 'lite')).toBeNull(); expect(arrivedDogSculpt('gsp', 'lite')).toBeNull();
    vi.stubGlobal('fetch', async () => new Response(file('gsp'))); vi.stubGlobal('createImageBitmap', async () => { throw new Error('No webp here'); });
    expect(await loadDogSculpt('gsp', 'lite')).toBeNull(); expect(arrivedDogSculpt('gsp', 'lite')).toBeNull();
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 4, close() {} }));
    expect((await loadDogSculpt('gsp', 'lite'))?.breed).toBe('gsp'); expect(arrivedDogSculpt('gsp', 'lite')?.breed).toBe('gsp');
    // Only the quality in use is decoded.
    expect(arrivedDogSculpt('gsp', 'high')).toBeNull();
  });
});
