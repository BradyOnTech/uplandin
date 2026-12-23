import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ShotFx } from '../src/three/shotFx';

type FxInternals = {
  flash: THREE.Mesh; glow: THREE.Mesh; ring: THREE.Mesh; smoke: THREE.Sprite;
  flashLife: number;
};

function fixture() {
  const scene = new THREE.Scene();
  const gunRoot = new THREE.Group();
  const bead = new THREE.Vector3(0, .02, -.5);
  const fx = new ShotFx(scene, gunRoot, bead);
  return { scene, gunRoot, fx, view: fx as unknown as FxInternals };
}

describe('shot muzzle FX', () => {
  it('adds a short shock ring to the bore flash and clears everything when done', () => {
    const f = fixture();
    expect(f.view.flash.visible).toBe(false);
    expect(f.view.ring.visible).toBe(false);
    expect(f.view.smoke.visible).toBe(false);
    f.fx.fire({ x: .03, y: .15 }, .3, -.2, false);
    expect(f.view.flash.visible).toBe(true);
    expect(f.view.glow.visible).toBe(true);
    expect(f.view.ring.visible).toBe(true);
    expect(f.view.smoke.visible).toBe(true);
    expect(f.view.flashLife).toBeGreaterThan(.05);
    const ringStart = f.view.ring.scale.x;
    f.fx.update(.05);
    expect(f.view.ring.scale.x).toBeGreaterThan(ringStart);
    expect(f.view.flash.visible).toBe(true); // still inside the 68 ms flash
    f.fx.update(.05);
    expect(f.view.flash.visible).toBe(false);
    expect(f.view.glow.visible).toBe(false);
    expect(f.view.ring.visible).toBe(false);
    expect(f.view.smoke.visible).toBe(true);
    f.fx.update(1);
    expect(f.view.smoke.visible).toBe(false);
    f.fx.dispose();
    expect(f.gunRoot.children.length).toBe(0);
    expect(f.scene.children.length).toBe(0);
  });

  it('halves flash/ring scale and uses a shorter flash under reduced motion', () => {
    const full = fixture(), reduced = fixture();
    full.fx.fire({ x: 0, y: 0 }, 0, 0, false);
    reduced.fx.fire({ x: 0, y: 0 }, 0, 0, true);
    expect(reduced.view.flashLife).toBeLessThan(full.view.flashLife);
    expect(reduced.view.flash.scale.x).toBeLessThan(full.view.flash.scale.x * .8);
    expect(reduced.view.ring.scale.x).toBeLessThan(full.view.ring.scale.x * .8);
    expect((reduced.view.ring.material as THREE.MeshBasicMaterial).opacity)
      .toBeLessThan((full.view.ring.material as THREE.MeshBasicMaterial).opacity);
    full.fx.dispose(); reduced.fx.dispose();
  });
});
