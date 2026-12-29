import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GeneratedCharacter, SHAKE_S, type CharacterInput } from '../src/three/dogs/generatedCharacter';
import { GeneratedFieldMotion } from '../src/three/dogs/generatedFieldMotion';
import { GeneratedAttention } from '../src/three/dogs/generatedAttention';
import { GeneratedSpray } from '../src/three/dogs/generatedSpray';
import type { GeneratedFieldIntent } from '../src/three/dogs/generatedScentMotion';

const input = (over: Partial<CharacterInput> = {}): CharacterInput => ({ performance: 'neutral', moving: false, speed: 0, presence: 0, mouthFull: false, exertion: 0, depth: 0, roading: false, whoa: false, idle: true, ...over });
const live = (mind: GeneratedCharacter, seconds: number, on: CharacterInput, each: (t: number) => void = () => {}, rate = 60) => { for (let i = 0; i < seconds * rate; i++) { mind.update(1 / rate, on); each(i / rate); } };
const pointing = (over: Partial<GeneratedFieldIntent> = {}) => ({ state: 'pointing', scentStage: 'locking', scentProgress: 1, intentYaw: 0, ...over }) as GeneratedFieldIntent;

describe('what a dog shows of itself', () => {
  it('blinks now and then, and does it the same way every time a hunt is replayed', () => {
    const blinks = (mind: GeneratedCharacter) => { const at: number[] = []; let shut = false; live(mind, 60, input(), t => { if (mind.lids > .95 && !shut) at.push(t); shut = mind.lids > .95; }); return at; };
    const first = blinks(new GeneratedCharacter('gsp')), again = blinks(new GeneratedCharacter('gsp'));
    expect(first.length).toBeGreaterThan(8); expect(first.length).toBeLessThan(45); expect(again).toEqual(first);
  });

  it('dares hardly a blink on point, and looks for its handler with its eyes alone', () => {
    const mind = new GeneratedCharacter('gsp'); let blinks = 0, shut = false, glanced = 0, turned = 0;
    live(mind, 40, input({ performance: 'point', presence: 1, idle: false }), () => { if (mind.lids > .95 && !shut) blinks++; shut = mind.lids > .95; if (mind.eyesBack) glanced++; if (mind.lookBack) turned++; });
    expect(blinks).toBeLessThan(7); expect(glanced).toBeGreaterThan(30); expect(turned).toBe(0);
    expect(mind.ears.left).toBeGreaterThan(.6);
  });

  it('pants after hard running, and shuts its mouth the moment it has scent', () => {
    const mind = new GeneratedCharacter('english-setter');
    live(mind, 2, input()); expect(mind.tongue).toBe(0);
    live(mind, 14, input({ performance: 'search', moving: true, speed: 6, exertion: 1, idle: false }));
    live(mind, 2.5, input({ exertion: .8 })); expect(mind.tongue).toBeGreaterThan(.8); expect(mind.jaw).toBeGreaterThan(.18);
    live(mind, .35, input({ performance: 'checking', idle: false })); expect(mind.tongue).toBeLessThan(.05); expect(mind.jaw).toBeLessThan(.02);
    // It cools down again, given time.
    live(mind, 60, input()); expect(mind.jaw).toBe(0);
  });

  it('shakes off once it is out of the water, but never over scent or under reduced motion', () => {
    for (const reduced of [false, true]) {
      const mind = new GeneratedCharacter('griffon'); mind.setReducedMotion(reduced);
      live(mind, 1, input({ depth: .4, moving: true, speed: 1 })); expect(mind.wet).toBeGreaterThan(.9); expect(mind.shakes).toBe(0);
      live(mind, 2, input({ performance: 'locating', idle: false })); expect(mind.shakes).toBe(0);
      live(mind, 1, input()); expect(mind.shakes).toBe(reduced ? 0 : 1);
      if (!reduced) { live(mind, SHAKE_S + 1, input()); expect(mind.wet).toBeLessThan(.6); }
    }
  });

  it('stands its first point in the classic way, and no two after it quite alike', () => {
    for (const breed of ['gsp', 'english-setter', 'griffon'] as const) {
      const mind = new GeneratedCharacter(breed), first = { ...mind.choosePoint(false, 0) };
      expect(first.paw).toBe(0);
      const styles = Array.from({ length: 24 }, () => ({ ...mind.choosePoint(false, .2) }));
      expect(new Set(styles.map(s => s.paw)).size).toBe(3); expect(new Set(styles.map(s => s.low.toFixed(4))).size).toBeGreaterThan(20);
      // A lifted paw is the picture of a point: more often than not, even close in and off a run.
      const many = Array.from({ length: 400 }, (_, i) => mind.choosePoint(i % 2 === 0, .8).paw); expect(many.filter(paw => paw >= 0).length / many.length, breed).toBeGreaterThan(.4);
      const easy = Array.from({ length: 400 }, () => mind.choosePoint(false, 0).paw); expect(easy.filter(paw => paw >= 0).length / easy.length, breed).toBeGreaterThan(.55);
    }
  });
});

describe('the water it shakes off', () => {
  it('is only ever built for a wet dog, flies outward, and is gone soon after', () => {
    const scene = new THREE.Scene(), spray = new GeneratedSpray(scene), part = new THREE.Object3D(); part.position.set(4, 1.6, -3); part.updateMatrixWorld(true);
    for (let i = 0; i < 30; i++) spray.update(1 / 60, 1, 0, [part], 1);
    expect(scene.children).toHaveLength(0);
    for (let i = 0; i < 40; i++) spray.update(1 / 60, 1, 1, [part], 1);
    expect(spray.flying).toBeGreaterThan(60);
    const mesh = scene.children[0] as THREE.InstancedMesh, at = new THREE.Vector3(), matrix = new THREE.Matrix4(); let far = 0;
    for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, matrix); at.setFromMatrixPosition(matrix); expect(at.y).toBeGreaterThanOrEqual(1); far = Math.max(far, at.distanceTo(part.position)); }
    expect(far).toBeGreaterThan(.6); expect(far).toBeLessThan(3.2);
    for (let i = 0; i < 60; i++) spray.update(1 / 60, 0, 1, [part], 1);
    expect(spray.flying).toBe(0); spray.dispose(); expect(scene.children).toHaveLength(0);
  });
});

describe('a dog in the field', () => {
  const stand = (motion: GeneratedFieldMotion, frames: number, point = false, field?: GeneratedFieldIntent, dt = 1 / 60) => { for (let i = 0; i < frames; i++) motion.update(0, 0, 0, dt, false, point, undefined, field); };
  const headAt = (motion: GeneratedFieldMotion) => { motion.asset.root.updateMatrixWorld(true); return motion.asset.joints.head.getWorldPosition(new THREE.Vector3()); };
  const facing = (motion: GeneratedFieldMotion) => { motion.asset.root.updateMatrixWorld(true); const d = new THREE.Vector3(0, 0, 1).applyQuaternion(motion.asset.joints.head.getWorldQuaternion(new THREE.Quaternion())); return Math.atan2(d.x, d.z); };

  it('shakes with every paw where it stood', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0); stand(motion, 60);
    const before = motion.feet.map(f => f.target.clone()); motion.character.wet = 1; let rolled = 0;
    for (let i = 0; i < 110; i++) {
      stand(motion, 1); rolled = Math.max(rolled, Math.abs(motion.asset.joints.head.rotation.z)); expect(motion.clamped).toBe(0);
      motion.contactSnapshot().forEach((foot, k) => { expect(foot.targetError).toBeLessThan(1e-4); expect(motion.feet[k].target.distanceTo(before[k])).toBeLessThan(1e-4); });
    }
    expect(motion.character.shakes).toBeGreaterThan(0); expect(rolled).toBeGreaterThan(.3); motion.dispose();
  });

  it('crouches to a bird under its nose and stands tall to one far out', () => {
    for (const coat of ['liver-white', 'orange-belton', 'steel-gray'] as const) {
      const height = (pointNear: number) => { const motion = new GeneratedFieldMotion('lite', () => 0, () => 0, coat); stand(motion, 30); stand(motion, 120, true, pointing({ pointNear })); expect(motion.clamped).toBe(0); const y = headAt(motion).y; motion.dispose(); return y; };
      expect(height(0) - height(1), coat).toBeGreaterThan(.04);
    }
  });

  it('walks its paws down to a bird below it on a hill, instead of lying down to reach', () => {
    for (const slope of [-.4, -.32, -.18]) {
      const motion = new GeneratedFieldMotion('lite', (_x, z) => slope * z); stand(motion, 60); const from = motion.feet.map(f => f.target.z), back: number[] = [];
      for (let i = 0; i < 70; i++) {
        motion.update(0, 0, 0, 1 / 60, false, false, { stage: 'pickup', holdMs: i * 1000 / 60, speciesId: 'chukar', target: { x: 0, y: slope * .62 + .06, z: .62 } }); expect(motion.clamped, `${slope}`).toBe(0);
        back.push(motion.asset.root.position.z);
      }
      // Every paw goes down the hill, the body never backs off, and the chest stays well up.
      motion.feet.forEach((f, i) => expect(f.target.z - from[i], `${slope} paw ${i}`).toBeGreaterThan(.12)); for (let i = 1; i < back.length; i++) expect(back[i]).toBeGreaterThanOrEqual(back[i - 1] - 1e-9);
      motion.asset.root.updateMatrixWorld(true); const neck = motion.asset.joints.neck.getWorldPosition(new THREE.Vector3()); expect(neck.y - slope * neck.z).toBeGreaterThan(.26); motion.dispose();
    }
  });

  it('turns its head to a bird off to one side and leaves its feet', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0); stand(motion, 30); stand(motion, 90, true, pointing());
    const feet = motion.feet.map(f => f.target.clone()), straight = facing(motion);
    stand(motion, 90, true, pointing({ intentYaw: .75 }));
    expect(facing(motion) - straight).toBeGreaterThan(.45); expect(motion.asset.root.rotation.y).toBe(0);
    motion.feet.forEach((f, i) => { if (f.locked) expect(f.target.distanceTo(feet[i])).toBeLessThan(.002); }); motion.dispose();
  });

  it('keeps its head moving without a jump through a run, a point, a release and a kind word, at any frame rate', () => {
    for (const rate of [30, 60, 144]) {
      const motion = new GeneratedFieldMotion('lite', () => 0); let z = 0, worst = 0; const last = new THREE.Quaternion(), now = new THREE.Quaternion(); let seen = false;
      const go = (seconds: number, speed: number, point: boolean, field?: GeneratedFieldIntent) => { for (let i = 0; i < seconds * rate; i++) {
        z += speed / rate; motion.update(0, z, 0, 1 / rate, speed > 0, point, undefined, field, speed); motion.asset.root.updateMatrixWorld(true); motion.asset.joints.head.getWorldQuaternion(now); if (seen) worst = Math.max(worst, last.angleTo(now) * rate); last.copy(now); seen = true; } };
      go(2, 5, false); go(1.5, 0, true, pointing({ pointNear: .8, intentYaw: .5 })); go(2, 1.2, false, { state: 'quartering', scentStage: 'none', scentProgress: 0, intentYaw: 0 } as unknown as GeneratedFieldIntent); go(1, 0, false); motion.praise(); go(2, 0, false);
      // A head can whip round in a shake; nothing else comes near this (rad/s).
      expect(worst, `${rate} fps`).toBeLessThan(14); motion.dispose();
    }
  });

  it('looks with its eyes toward a thing beside it, and not through the back of its head', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0); stand(motion, 10);
    const eyes = () => (motion as unknown as { eyes: { yaw: number; pitch: number } }).eyes, head = headAt(motion);
    const watch = (target: THREE.Vector3 | null) => { for (let i = 0; i < 30; i++) { stand(motion, 1); motion.look(target); } return eyes().yaw; };
    expect(watch(head.clone().add(new THREE.Vector3(1, 0, 2)))).toBeGreaterThan(.25); expect(watch(head.clone().add(new THREE.Vector3(-1, 0, 2)))).toBeLessThan(-.25);
    // What is behind it is for its neck to find; its eyes go back to their own wandering.
    const behind = watch(head.clone().add(new THREE.Vector3(.1, 0, -3))), own = (motion as unknown as { eyesTo: { yaw: number } }).eyesTo.yaw;
    expect(Math.abs(behind - own)).toBeLessThan(.15); motion.dispose();
  });

  it('looks back over one shoulder and stays on it while the handler stands straight behind', () => {
    const motion = new GeneratedFieldMotion('lite', () => 0), attention = new GeneratedAttention(), at = new THREE.Vector3(), limits = { maxYaw: 1.25, minPitch: -.14, maxPitch: .62, rate: 5.5, over: true }, yaws: number[] = [];
    for (let i = 0; i < 120; i++) { stand(motion, 1); attention.update(motion.asset, at.set(i % 20 < 10 ? .15 : -.15, 1.6, -4), 1 / 60, limits); if (i > 60) yaws.push(facing(motion)); }
    expect(Math.min(...yaws.map(Math.abs))).toBeGreaterThan(.8); expect(new Set(yaws.map(Math.sign)).size).toBe(1); motion.dispose();
  });
});
