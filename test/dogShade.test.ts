import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { DOG_ROUND, DOG_ROUND_UNIFORM, DOG_SHADE, DOG_SHADE_MAP, DOG_SHADE_UNIFORM, DOG_SHADE_VIEW, aimDogShade, clearDogShade, installDogShade, ownShade, writeDogShade } from '../src/three/dogShade';
import { createGeneratedGsp } from '../src/three/dogs/generatedGsp';

const chunks = () => ({ ...THREE.ShaderChunk }) as unknown as Record<string, string>;
const lib = () => ({ lambert: { uniforms: {} as Record<string, THREE.IUniform> } });
const PER_DOG = DOG_SHADE.length / 2;
afterEach(() => { clearDogShade(0); clearDogShade(1); });

describe('dog shadow from its bones', () => {
  it('patches the one shadowed sun once, shares one live uniform, and leaves unknown chunks alone', () => {
    const c = chunks(), l = lib();
    expect(installDogShade(c, l)).toBe(true);
    const once = c.lights_fragment_begin, pars = c.lights_pars_begin;
    expect(once.match(/uplandPastDogs/g)).toHaveLength(1);
    expect(once.indexOf('uplandPastDogs')).toBeLessThan(once.indexOf('RE_Direct( directLight, geometryPosition', once.indexOf('DirectionalLightShadow')));
    expect(l.lambert.uniforms[DOG_SHADE_UNIFORM].value).toBe(DOG_SHADE_MAP);
    // Built-in materials take a clone of these; the live record must survive it.
    const own = THREE.UniformsUtils.clone(l.lambert.uniforms);
    expect(own[DOG_SHADE_UNIFORM].value).toBe(DOG_SHADE_MAP); expect(own[DOG_ROUND_UNIFORM].value).toBe(DOG_ROUND);
    expect(installDogShade(c, l)).toBe(true);
    expect(c.lights_fragment_begin).toBe(once); expect(c.lights_pars_begin).toBe(pars);
    const other = { lights_pars_begin: '', lights_fragment_begin: 'something else' };
    expect(installDogShade(other, l)).toBe(false); expect(other.lights_fragment_begin).toBe('something else');
  });

  it('keeps every part inside its sphere, its feet at the paws, and each dog in its own slot', () => {
    const dog = createGeneratedGsp('high', false, 'liver-white', 'smooth');
    dog.setPose('stand'); dog.root.position.set(12, 3, -7); dog.root.rotation.y = 1.1; dog.root.updateMatrixWorld(true);
    writeDogShade(1, dog.joints, dog.root);
    expect([...DOG_SHADE.subarray(0, PER_DOG)].every(value => value === 0)).toBe(true);
    const own = DOG_SHADE.subarray(PER_DOG), round = own.subarray(0, 4);
    expect(round[3]).toBeGreaterThan(.4); expect(round[3]).toBeLessThan(1.1);
    let lowest = Infinity;
    for (let i = 4; i < own.length; i += 4) {
      expect(own[i + 3]).toBeGreaterThan(0);
      expect(Math.hypot(own[i] - round[0], own[i + 1] - round[1], own[i + 2] - round[2]) + own[i + 3]).toBeLessThanOrEqual(round[3]);
      lowest = Math.min(lowest, own[i + 1] - own[i + 3]);
    }
    // The shadow starts at the ground it stands on, or the dog floats again.
    expect(Math.abs(lowest - 3)).toBeLessThan(.02);
    for (const paw of dog.paws) {
      const at = paw.getWorldPosition(new THREE.Vector3());
      let near = Infinity; for (let i = 4; i < own.length; i += 4) near = Math.min(near, Math.hypot(own[i] - at.x, own[i + 1] - at.y, own[i + 2] - at.z));
      expect(near).toBeLessThan(.03);
    }
    clearDogShade(1); expect(DOG_SHADE.every(value => value === 0)).toBe(true);
  });

  it('puts the same dog in the eye\'s own space, and drops one that has gone', () => {
    const dog = createGeneratedGsp('high', false, 'liver-white', 'smooth'), eye = new THREE.PerspectiveCamera();
    dog.setPose('stand'); dog.root.position.set(4, 1, 9); dog.root.updateMatrixWorld(true);
    writeDogShade(0, dog.joints, dog.root);
    eye.position.set(-3, 2, 14); eye.lookAt(4, 1, 9); eye.updateMatrixWorld(true); aimDogShade(eye);
    const world = new THREE.Vector3(), seen = new THREE.Vector3();
    for (let i = 0; i < PER_DOG; i += 4) {
      seen.fromArray(DOG_SHADE_VIEW, i).applyMatrix4(eye.matrixWorld); world.fromArray(DOG_SHADE, i);
      expect(seen.distanceTo(world)).toBeLessThan(1e-4); expect(DOG_SHADE_VIEW[i + 3]).toBe(DOG_SHADE[i + 3]);
    }
    expect(DOG_SHADE_VIEW[2]).toBeLessThan(0); expect([...DOG_ROUND.subarray(0, 4)]).toEqual([...DOG_SHADE_VIEW.subarray(0, 4)]);
    clearDogShade(0); aimDogShade(eye); expect(DOG_ROUND[3]).toBe(0);
  });

  it('marks a dog\'s own material once', () => {
    const material = new THREE.MeshLambertMaterial(); ownShade(material);
    const version = material.version; ownShade(material);
    expect(material.defines).toHaveProperty('UPLAND_OWN_SHADE'); expect(material.version).toBe(version);
  });
});
