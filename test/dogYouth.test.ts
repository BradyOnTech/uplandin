import { existsSync, readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FIRST_SEASON_GROWN, addDogToKennel, advanceCareerWeeks, dogGrown, emptyCareer, rollToNextSeason } from '../src/game/career';
import { MODELED_BREED_IDS } from '../src/game/dogCoats';
import { SEASON_WEEKS } from '../src/game/season';
import { dogPortraits } from '../src/three/dogs/dogPortrait';
import { parseDogSculpt } from '../src/three/dogs/dogSculpt';
import { DEFAULT_DOG_STYLE } from '../src/three/dogs/dogStyle';
import { youthOf } from '../src/three/dogs/dogYouth';
import { createGeneratedGsp, generatedCoatFor } from '../src/three/dogs/generatedGsp';

const sculptOf = (breed: string) => {
  const bytes = readFileSync(new URL(`../src/three/assets/dog-${breed}.bin`, import.meta.url));
  return parseDogSculpt(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
};

describe('growing up', () => {
  it('is over at one, and for anything that is not an age', () => {
    expect(youthOf(1)).toBeNull(); expect(youthOf(4)).toBeNull(); expect(youthOf(Number.NaN)).toBeNull();
    expect(youthOf(-3)!.grown).toBe(0);
  });

  it('runs evenly from the pup to the grown dog, with no jump at the end', () => {
    let last = youthOf(0)!.size;
    for (let g = .05; g < .99; g += .05) { const { size } = youthOf(g)!; expect(size).toBeGreaterThan(last); last = size; }
    const nearly = youthOf(.99)!;
    for (const whole of [nearly.size, nearly.back, nearly.head, nearly.neck, nearly.muzzle, nearly.lips, nearly.eye, nearly.ear, nearly.bone, nearly.paw, nearly.barrel, nearly.hair, nearly.tail]) expect(Math.abs(whole - 1)).toBeLessThan(.03);
    for (const none of [nearly.drop, nearly.belly, nearly.chest, nearly.dome]) expect(none).toBeLessThan(.002);
  });

  it('takes a career dog its first season', () => {
    const added = addDogToKennel(emptyCareer(), 'Sage', 'gsp', 'liver-white'), { dog } = added; let { career } = added;
    expect(dogGrown(career, dog)).toBe(FIRST_SEASON_GROWN);
    let last = dogGrown(career, dog);
    for (let week = 1; week < SEASON_WEEKS; week++) { career = advanceCareerWeeks(career, 1); const now = dogGrown(career, career.kennel[0]); expect(now).toBeGreaterThan(last); expect(now).toBeLessThan(1); last = now; }
    career = rollToNextSeason(career);
    expect(dogGrown(career, career.kennel[0])).toBe(1);
  });
});

describe.each(MODELED_BREED_IDS)('the young %s', breed => {
  const sculpt = sculptOf(breed), coat = generatedCoatFor(breed, null);
  const make = (detail: 'high' | 'lite', grown?: number) => {
    const dog = createGeneratedGsp(detail, false, coat, DEFAULT_DOG_STYLE[breed], grown); expect(dog.wearSculpt(sculpt)).toBe(true); dog.setPose('stand'); dog.root.updateMatrixWorld(true); return dog;
  };
  const box = (dog: ReturnType<typeof make>) => { dog.skin.computeBoundingBox(); return dog.skin.boundingBox!; };

  it.each(['high', 'lite'] as const)('wears the breed\'s own %s skin, sound and standing on its feet', detail => {
    const source = sculpt.levels[detail].geometry, before = Float32Array.from(source.getAttribute('position').array);
    for (const grown of [0, FIRST_SEASON_GROWN, .7]) {
      const dog = make(detail, grown), { geometry } = dog.skin, at = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
      expect(at.count).toBe(source.getAttribute('position').count); expect(geometry.index!.count).toBe(source.index!.count);
      expect(geometry.getAttribute('coatBind').array).toEqual(source.getAttribute('position').array);
      let worst = 0;
      for (let i = 0; i < at.count; i++) { if (![at.getX(i), at.getY(i), at.getZ(i)].every(Number.isFinite)) throw new Error(`Point ${i} is nowhere`); worst = Math.max(worst, Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1)); }
      expect(worst).toBeLessThan(.03);
      expect(Math.abs(box(dog).min.y)).toBeLessThan(.02);
      dog.dispose();
    }
    // The file is every dog's of the breed: a pup must not reshape the grown dog beside it.
    expect(source.getAttribute('position').array).toEqual(before);
  });

  it('keeps its skin joined where the picture is cut', () => {
    const dog = make('high', 0), at = dog.skin.geometry.getAttribute('position'), bind = dog.skin.geometry.getAttribute('coatBind'), surface = dog.skin.geometry.getAttribute('coatSurface'), seen = new Map<string, number>(); let worst = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < at.count; i++) {
      if (surface.getY(i) > .5) continue;
      const key = [bind.getX(i), bind.getY(i), bind.getZ(i)].map(v => v.toFixed(6)).join(), other = seen.get(key);
      if (other === undefined) seen.set(key, i); else worst = Math.max(worst, a.fromBufferAttribute(at, i).distanceTo(b.fromBufferAttribute(at, other)));
    }
    expect(worst).toBeLessThan(.004); dog.dispose();
  });

  it('stands lower and shorter than the grown dog, which is left as it was', () => {
    const pup = make('high', 0), grown = make('high'), stated = make('high', 1), p = box(pup), g = box(grown);
    expect(p.max.z - p.min.z).toBeLessThan(g.max.z - g.min.z); expect(p.max.y).toBeLessThan(g.max.y);
    expect(grown.skin.geometry.getAttribute('coatBind')).toBeUndefined();
    expect(stated.skin.geometry.getAttribute('position').array).toEqual(grown.skin.geometry.getAttribute('position').array);
    for (const dog of [pup, grown, stated]) dog.dispose();
  });
});

describe('portraits of young dogs', () => {
  const folder = new URL('../public/art/menus3d/dogs/', import.meta.url);
  it('come first for a young dog and never for a grown one', () => {
    expect(dogPortraits('gsp', 'smooth', 'liver-white', .4)).toEqual(['gsp-smooth-liver-white-young', 'gsp-smooth-liver-white', 'gsp-smooth', 'gsp']);
    expect(dogPortraits('gsp', 'smooth', 'liver-white')[0]).toBe('gsp-smooth-liver-white');
  });
  it('are there for every coat drawn in its breed\'s own look', () => {
    for (const breed of MODELED_BREED_IDS) for (const name of readdirSync(folder).filter(n => n.startsWith(`${breed}-${DEFAULT_DOG_STYLE[breed]}-`) && !n.endsWith('-young.webp')))
      expect(existsSync(new URL(name.replace('.webp', '-young.webp'), folder)), name).toBe(true);
  });
});
