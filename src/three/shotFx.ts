import * as THREE from 'three';
import { sportingBores } from './assets/shotgun';

/**
 * Presentation of the shot at the gun: a one-frame muzzle flash at the
 * barrel that fired, a faint wisp of smokeless-powder smoke left hanging in
 * the world, and a bright fibre-optic bead for shooting without the ring.
 * Purely cosmetic; nothing here reads or changes the hunt.
 */
const FLASH_S = .068;
const REDUCED_FLASH_S = .045;
const RING_S = .085;
const SMOKE_S = .9;

type Shade = readonly [r: number, g: number, b: number, a: number];
/**
 * A soft round spot, worked out here rather than painted on a canvas: the
 * first canvas a page hands to the graphics chip can hold everything up for
 * half a second, and this one was first needed at the first shot.
 */
function radialTexture(inner: Shade, outer: Shade): THREE.DataTexture {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0, at = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + .5 - size / 2, y + .5 - size / 2) / (size / 2), t = Math.min(1, Math.max(0, (r - .35) / .65));
    for (let c = 0; c < 4; c++) data[at++] = Math.round(inner[c] + (outer[c] - inner[c]) * t);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** A four-point star with a hot core: reads as a flash, not a ball of light. */
function flashGeometry(): THREE.BufferGeometry {
  const points: number[] = [], rays = 5;
  for (let i = 0; i < rays * 2; i++) {
    const a = i / (rays * 2) * Math.PI * 2, r = i % 2 === 0 ? 1 : .32;
    points.push(Math.cos(a) * r, Math.sin(a) * r, 0);
  }
  const positions: number[] = [];
  for (let i = 0; i < rays * 2; i++) {
    const j = (i + 1) % (rays * 2);
    positions.push(0, 0, 0, points[i * 3], points[i * 3 + 1], 0, points[j * 3], points[j * 3 + 1], 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export class ShotFx {
  private flash: THREE.Mesh;
  private glow: THREE.Mesh;
  private ring: THREE.Mesh;
  private flashAge = Infinity;
  private flashLife = FLASH_S;
  private ringAge = Infinity;
  private ringBase = .09;
  private ringAlpha = .4;
  private smoke: THREE.Sprite;
  private smokeAge = Infinity;
  private smokeDrift = new THREE.Vector3();
  private bead: THREE.Mesh;
  private muzzleWorld = new THREE.Vector3();

  constructor(private readonly scene: THREE.Object3D, private gunRoot: THREE.Object3D, private beadLocal: THREE.Vector3) {
    this.flash = new THREE.Mesh(flashGeometry(), new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false }));
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialTexture([255, 214, 140, 255], [255, 160, 60, 0]),
      transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(.62, 1, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd38a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false }));
    this.flash.renderOrder = this.glow.renderOrder = this.ring.renderOrder = 1000;
    this.flash.visible = this.glow.visible = this.ring.visible = false;
    this.flash.frustumCulled = this.glow.frustumCulled = this.ring.frustumCulled = false;
    this.smoke = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture([222, 220, 212, 230], [222, 220, 212, 0]),
      transparent: true, opacity: 0, depthWrite: false }));
    this.smoke.visible = false;
    scene.add(this.smoke);
    // A fibre-optic bead: ivory, unlit, a touch larger than the brass bead
    // it sits on. Shown when the aiming ring is off.
    this.bead = new THREE.Mesh(new THREE.SphereGeometry(.0034, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff4d2, fog: false }));
    this.bead.visible = false;
    this.attach(gunRoot, beadLocal);
  }

  /** Follow a newly equipped viewmodel. */
  attach(gunRoot: THREE.Object3D, beadLocal: THREE.Vector3): void {
    this.gunRoot = gunRoot; this.beadLocal = beadLocal;
    gunRoot.add(this.flash, this.glow, this.ring, this.bead);
    this.bead.position.copy(beadLocal).add(new THREE.Vector3(0, .0009, 0));
  }

  setHiVizBead(visible: boolean): void { this.bead.visible = visible; }

  /** Flash at the bore that fired, in the gun's own coordinates. */
  fire(bore: { x: number; y: number }, windX: number, windZ: number, reducedMotion: boolean): void {
    this.flash.position.set(bore.x, bore.y, this.beadLocal.z - .03);
    this.glow.position.copy(this.flash.position);
    this.ring.position.set(bore.x, bore.y, this.beadLocal.z - .025);
    this.flash.rotation.z = reducedMotion ? 0 : Math.random() * Math.PI;
    const scale = reducedMotion ? .032 : .052 + Math.random() * .014;
    this.flash.scale.setScalar(scale); this.glow.scale.setScalar(scale * 2.5);
    this.flashLife = reducedMotion ? REDUCED_FLASH_S : FLASH_S;
    this.flashAge = 0; this.ringAge = 0;
    this.ringBase = reducedMotion ? .058 : .098;
    this.ringAlpha = reducedMotion ? .2 : .46;
    this.ring.scale.setScalar(this.ringBase * .72);
    (this.flash.material as THREE.MeshBasicMaterial).opacity = reducedMotion ? .8 : .96;
    (this.glow.material as THREE.MeshBasicMaterial).opacity = reducedMotion ? .42 : .68;
    (this.ring.material as THREE.MeshBasicMaterial).opacity = this.ringAlpha;
    this.flash.visible = this.glow.visible = this.ring.visible = true;
    this.gunRoot.updateWorldMatrix(true, false);
    this.muzzleWorld.copy(this.flash.position).applyMatrix4(this.gunRoot.matrixWorld);
    this.smoke.position.copy(this.muzzleWorld);
    this.smokeDrift.set(windX * .6, .12, windZ * .6);
    this.smokeAge = 0;
    this.smoke.visible = true;
  }

  update(dt: number): void {
    if (this.flashAge < this.flashLife) {
      this.flashAge += dt;
      const k = 1 - Math.min(1, this.flashAge / this.flashLife);
      (this.flash.material as THREE.MeshBasicMaterial).opacity = k * .96;
      (this.glow.material as THREE.MeshBasicMaterial).opacity = k * .68;
      if (this.flashAge >= this.flashLife) this.flash.visible = this.glow.visible = false;
    }
    if (this.ringAge < RING_S) {
      this.ringAge += dt;
      const t = Math.min(1, this.ringAge / RING_S);
      this.ring.scale.setScalar(this.ringBase * (.72 + .5 * t));
      (this.ring.material as THREE.MeshBasicMaterial).opacity = this.ringAlpha * Math.pow(1 - t, 1.6);
      if (t >= 1) this.ring.visible = false;
    }
    if (this.smokeAge < SMOKE_S) {
      this.smokeAge += dt;
      const t = Math.min(1, this.smokeAge / SMOKE_S);
      this.smoke.position.addScaledVector(this.smokeDrift, dt);
      this.smoke.scale.setScalar(.12 + t * .75);
      (this.smoke.material as THREE.SpriteMaterial).opacity = .22 * (1 - t) * Math.min(1, this.smokeAge * 12);
      if (t >= 1) this.smoke.visible = false;
    }
  }

  /** Hidden shot-effect objects whose materials should compile ahead of the first shot. */
  firstUsePrewarmTargets(): THREE.Object3D[] {
    return [this.flash, this.glow, this.ring, this.smoke, this.bead];
  }

  dispose(): void {
    this.flash.removeFromParent(); this.glow.removeFromParent(); this.ring.removeFromParent(); this.bead.removeFromParent(); this.smoke.removeFromParent();
    for (const mesh of [this.flash, this.glow, this.ring, this.bead]) {
      mesh.geometry.dispose(); (mesh.material as THREE.MeshBasicMaterial).map?.dispose(); (mesh.material as THREE.Material).dispose();
    }
    (this.smoke.material as THREE.SpriteMaterial).map?.dispose(); this.smoke.material.dispose();
  }
}

/** A coach's word on the shot, for the callout under the sight. */
/** Inside this range (metres) a clean hit puts the whole pattern in the bird. */
export const TOO_CLOSE_M = 9;

export function shotCall(hit: boolean, wounded: boolean, miss: { call: 'behind' | 'ahead' | 'high' | 'low'; margin: number } | null,
  rangeM = Infinity, reaction?: 'fold' | 'tower' | 'sail' | 'spiral'): { text: string; tone: 'hit' | 'wound' | 'miss' } {
  // A rooster shot at his feet is the hunter's lesson in patience: let it get out.
  if (hit && !wounded && rangeM < TOO_CLOSE_M) return { text: 'BIRD DOWN · SHOT UP, TOO CLOSE', tone: 'hit' };
  // What a hunter calls as he watches the bird: each one asks something of him.
  if (hit && reaction === 'tower') return { text: 'HIT · HE\'S TOWERING', tone: 'hit' };
  if (hit && reaction === 'sail') return { text: 'HIT · LEGS DOWN · MARK HIM', tone: wounded ? 'wound' : 'hit' };
  if (hit && reaction === 'spiral') return { text: 'WING-TIPPED · HE\'LL RUN', tone: 'wound' };
  if (hit) return wounded ? { text: 'HIT · BIRD DOWN RUNNING', tone: 'wound' } : { text: 'BIRD DOWN', tone: 'hit' };
  if (!miss || miss.margin > 3) return { text: 'MISS', tone: 'miss' };
  const where = { behind: 'BEHIND IT', ahead: 'IN FRONT OF IT', high: 'OVER IT', low: 'UNDER IT' }[miss.call];
  return { text: `MISS · ${where}`, tone: 'miss' };
}

/** The call when a second shot anchors a bird already hit and still in the
 * air; a wounded one, that would have run on landing, now won't. */
export function anchorCall(runner: boolean): { text: string; tone: 'hit' } {
  return { text: runner ? 'ANCHORED · HE WON\'T RUN' : 'ANCHORED', tone: 'hit' };
}

/** Rig-local bore centres per action in firing order, matching the viewmodels. */
export function boresFor(gunId: string): { x: number; y: number }[] {
  return sportingBores(gunId === 'side-by-side' || gunId === 'over-under' || gunId === 'semi-auto' ? gunId : 'pump');
}
