import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import { GunSystem } from '../src/three/subsystems/gun';
import { GUNS, getGun } from '../src/game/guns';
import { gunFeel, swingInertia } from '../src/game/gunFeel';
import { HULL_RADIUS_M, HULL_REST_S, SpentHulls } from '../src/three/spentHulls';
import { boresFor } from '../src/three/shotFx';
import { createSportingShotgun } from '../src/three/assets/shotgun';

vi.mock('../src/audio', () => ({ playShot: vi.fn(), prepareGunSounds: vi.fn(), unlockAudio: vi.fn(), playActionClick: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

interface FieldOptions { dog?: { state: string; x: number; z: number }; birds?: { status: string; x: number; y: number; z: number }[] }

function field(gunId: string, options: FieldOptions = {}) {
  vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null });
  const dog = options.dog;
  const hunt = { huntState: () => ({ gunId, birds: [] }), dogCount: () => dog ? 1 : 0,
    dog: () => ({ state: dog?.state ?? 'quartering' }),
    dogWorld: (out: { x: number; z: number }) => { out.x = dog?.x ?? 0; out.z = dog?.z ?? 0; return out; } };
  const ctx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(70, 16 / 9, .05, 1000), renderer: { domElement: new EventTarget() },
    events: new EventTarget(), quality: 'high', timeOfDay: 'morning', time: 1, paused: false,
    get: (id: string) => ({ hunt3d: hunt, birds: { shotTargets: () => options.birds ?? [] }, terrain: { heightAt: () => 0 } }[id]),
  } as unknown as Ctx;
  ctx.camera.position.set(0, 1.6, 0); ctx.camera.updateMatrixWorld();
  const gun = new GunSystem(); gun.init(ctx);
  const step = (dt: number) => { ctx.time += dt; gun.update(ctx, dt); };
  const action = (detail: string) => ctx.events.dispatchEvent(Object.assign(new Event('hunt-action'), { detail }));
  const key = (code: string) => window.dispatchEvent(Object.assign(new Event('keydown'), { code, key: code === 'KeyF' ? 'f' : code === 'KeyR' ? 'r' : ' ' }));
  const inner = gun as unknown as { readyK: number; safetyOff: number; mountT: number; shells: number; hulls: SpentHulls;
    sporting: { root: THREE.Group }; rig: THREE.Group; barrels: string[]; recVZ: number; recVP: number };
  return { ctx, gun, step, action, key, inner };
}

/** Share of an NDC box the object's triangles cover, sampled on a fine grid. */
function screenCover(camera: THREE.PerspectiveCamera, object: THREE.Object3D, box: { x0: number; x1: number; y0: number; y1: number }): number {
  const W = 96, H = 96, grid = new Uint8Array(W * H), near = -camera.near * 1.2;
  const cell = (x: number, y: number) => [(x - box.x0) / (box.x1 - box.x0) * W, (y - box.y0) / (box.y1 - box.y0) * H];
  const v = new THREE.Vector3();
  object.traverseVisible(node => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
    const count = index ? index.count : position.count;
    const view = (k: number) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(k) : k)
      .applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    for (let t = 0; t + 2 < count; t += 3) {
      // Clip at the near plane, then fill the triangle fan.
      const corners = [view(t), view(t + 1), view(t + 2)], polygon: THREE.Vector3[] = [];
      corners.forEach((a, i) => {
        const b = corners[(i + 1) % 3];
        if (a.z < near) polygon.push(a);
        if ((a.z < near) !== (b.z < near)) polygon.push(a.clone().lerp(b, (near - a.z) / (b.z - a.z)));
      });
      const points = polygon.map(p => { v.copy(p).applyMatrix4(camera.projectionMatrix); return cell(v.x, v.y); });
      for (let f = 1; f + 1 < points.length; f++) {
        const [a, b, c] = [points[0], points[f], points[f + 1]];
        const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        if (Math.abs(area) < 1e-12) continue;
        const xs = [a[0], b[0], c[0]], ys = [a[1], b[1], c[1]];
        for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(H - 1, Math.ceil(Math.max(...ys))); y++) {
          for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(W - 1, Math.ceil(Math.max(...xs))); x++) {
            const px = x + .5, py = y + .5;
            const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area;
            const w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
            if (w0 >= 0 && w1 >= 0 && 1 - w0 - w1 >= 0) grid[y * W + x] = 1;
          }
        }
      }
    }
  });
  return grid.reduce((sum, value) => sum + value, 0) / grid.length;
}

describe('gun weight and balance', () => {
  it('keeps the 870 as the reference and orders the guns by swing weight', () => {
    const feel = Object.fromEntries(GUNS.map(gun => [gun.id, gunFeel(gun)]));
    expect(feel['remington-870']).toMatchObject({ mountS: .18, kick: 1, swayRate: 7, swayMax: .028, settle: 1 });
    // Heavier swings mount a touch slower and lag further when carried.
    const bySwing = [...GUNS].sort((a, b) => swingInertia(a.handling) - swingInertia(b.handling)).map(gun => gun.id);
    expect(bySwing).toEqual(['side-by-side', 'over-under', 'remington-870', 'semi-auto']);
    for (const [lighter, heavier] of [['side-by-side', 'over-under'], ['over-under', 'remington-870'], ['remington-870', 'semi-auto']]) {
      expect(feel[lighter].mountS).toBeLessThan(feel[heavier].mountS);
      expect(feel[lighter].swayRate).toBeGreaterThan(feel[heavier].swayRate);
    }
    // Every mount stays inside the 150-250 ms cheek-weld law.
    for (const gun of GUNS) expect(gunFeel(gun).mountS).toBeGreaterThan(.15), expect(gunFeel(gun).mountS).toBeLessThan(.21);
    // The light double kicks hardest, the heavy Auto-5 least, then shuffles.
    expect(feel['side-by-side'].kick).toBeGreaterThan(feel['over-under'].kick);
    expect(feel['semi-auto'].kick).toBeLessThan(1);
    expect(feel['semi-auto'].shuffle?.z).toBeLessThan(0);
    expect(feel['over-under'].flip[0]).toBeLessThan(feel['over-under'].flip[1]);
  });

  it('mounts the light double fastest without ever lagging the bead off the shot', () => {
    const timings: Record<string, number> = {};
    for (const gunId of ['side-by-side', 'semi-auto']) {
      const { ctx, gun, step, action } = field(gunId);
      action('mount');
      let t = 0;
      while (gun.mountProgress() < .99 && t < 1) { step(1 / 240); t += 1 / 240; }
      timings[gunId] = t;
      gun.dispose(ctx);
    }
    expect(timings['side-by-side']).toBeLessThan(timings['semi-auto']);
  });
});

describe('ready carry for the walk-in', () => {
  it('comes up while a dog points nearby or birds are in the air, and mounts quicker from there', () => {
    const near = field('remington-870', { dog: { state: 'pointing', x: 6, z: -18 } });
    for (let i = 0; i < 60; i++) near.step(1 / 60);
    expect(near.inner.readyK).toBeGreaterThan(.95);
    near.action('mount');
    let t = 0;
    while (near.gun.mountProgress() < .99) { near.step(1 / 240); t += 1 / 240; }
    expect(t).toBeLessThan(.15);
    near.gun.dispose(near.ctx);

    const far = field('remington-870', { dog: { state: 'pointing', x: 10, z: -80 } });
    for (let i = 0; i < 60; i++) far.step(1 / 60);
    expect(far.inner.readyK).toBeLessThan(.01);
    far.gun.dispose(far.ctx);

    const flush = field('over-under', { birds: [{ status: 'flying', x: 4, y: 3, z: -20 }] });
    for (let i = 0; i < 60; i++) flush.step(1 / 60);
    expect(flush.inner.readyK).toBeGreaterThan(.95);
    flush.gun.dispose(flush.ctx);
  });

  it('keeps the middle of the view clear for the dog on point', () => {
    // Where a pointing dog sits when looked at, or below the horizon line.
    const zone = { x0: -.25, x1: .25, y0: -.6, y1: .33 };
    for (const gunId of ['remington-870', 'semi-auto', 'over-under', 'side-by-side']) {
      const near = field(gunId, { dog: { state: 'pointing', x: 4, z: -14 } });
      for (let i = 0; i < 90; i++) near.step(1 / 60);
      expect(near.inner.readyK).toBeGreaterThan(.99);
      near.ctx.scene.updateMatrixWorld(true);
      expect(screenCover(near.ctx.camera, near.inner.sporting.root, zone)).toBeLessThan(.06);
      near.gun.dispose(near.ctx);
    }
  });

  it('pushes the safety off as the gun comes up and on again once it is down', () => {
    const { ctx, gun, step, action, inner } = field('over-under');
    step(.1); expect(inner.safetyOff).toBe(0);
    action('mount'); for (let i = 0; i < 30; i++) step(1 / 60);
    expect(inner.safetyOff).toBe(1);
    action('lower'); for (let i = 0; i < 60; i++) step(1 / 60);
    expect(inner.safetyOff).toBe(0);
    const safety = inner.sporting.root.getObjectByName('Safety catch')!;
    expect(safety).toBeDefined();
    gun.dispose(ctx);
  });
});

describe('reloading cut short by a flush', () => {
  it('pushes home the shell in hand, closes and comes up with what is loaded', () => {
    const { ctx, gun, step, key, inner } = field('remington-870');
    inner.shells = 0;
    key('KeyR'); expect(gun.isReloading()).toBe(true);
    // Partway into the second shell's beat the hunter sees a bird and mounts.
    for (let t = 0; t < .55 + .38 * 1.3; t += 1 / 60) step(1 / 60);
    expect(gun.shellsRemaining()).toBe(1);
    key('KeyF');
    expect(gun.isReloading()).toBe(true);
    for (let i = 0; i < 60 && gun.isReloading(); i++) step(1 / 60);
    expect(gun.isReloading()).toBe(false);
    expect(gun.shellsRemaining()).toBe(2);
    for (let i = 0; i < 30; i++) step(1 / 60);
    expect(gun.mountProgress()).toBeGreaterThan(.99);
    gun.dispose(ctx);
  });

  it('counts each shell as it seats, so the full reload still ends full', () => {
    const { ctx, gun, step, key, inner } = field('semi-auto');
    inner.shells = 0; key('KeyR');
    const seen: number[] = [];
    while (gun.isReloading()) { step(1 / 60); if (seen.at(-1) !== gun.shellsRemaining()) seen.push(gun.shellsRemaining()); }
    expect(seen).toEqual([0, 1, 2, 3]);
    gun.dispose(ctx);
  });

  it('closes a double at once if a barrel is still loaded', () => {
    const { ctx, gun, step, key, action, inner } = field('over-under');
    action('mount'); step(.3); key(' ');
    expect(gun.shellsRemaining()).toBe(1);
    expect(inner.barrels).toEqual(['fired', 'loaded']);
    action('lower'); step(.3);
    key('KeyR'); step(.1);
    action('mount');
    let t = 0;
    while (gun.isReloading()) { step(1 / 60); t += 1 / 60; }
    expect(t).toBeLessThan(.6);
    expect(gun.shellsRemaining()).toBe(1);
    // The live barrel fires next; its partner was emptied by the ejector.
    expect(inner.barrels).toEqual(['empty', 'loaded']);
    gun.dispose(ctx);
  });
});

describe('the doubles fire in their real order', () => {
  it('fires the 686 under barrel and the side-by-side right barrel first, open choke first', () => {
    expect(boresFor('over-under')[0].y).toBeLessThan(boresFor('over-under')[1].y);
    expect(boresFor('side-by-side')[0].x).toBeGreaterThan(0);
    for (const gunId of ['over-under', 'side-by-side']) {
      const { ctx, gun, step, action, key, inner } = field(gunId);
      action('mount'); step(.3);
      key(' '); expect(inner.barrels).toEqual(['fired', 'loaded']);
      step(.1); key(' '); expect(inner.barrels).toEqual(['fired', 'fired']);
      expect(getGun(gunId).chokes[0].name).toBe('Improved cylinder');
      gun.dispose(ctx);
    }
  });
});

describe('spent hulls', () => {
  it('throws a hull from the pump on the rack and one from the Auto-5 on the shot', () => {
    for (const gunId of ['remington-870', 'semi-auto']) {
      const { ctx, gun, step, action, key, inner } = field(gunId);
      action('mount'); step(.3);
      key(' ');
      expect(inner.hulls.count).toBe(0);
      for (let i = 0; i < 30; i++) step(1 / 60);
      expect(inner.hulls.count).toBe(1);
      // Out of the right-hand port: the hull heads to the hunter's right.
      const hull = inner.hulls.hull(0)!;
      expect(hull.x).toBeGreaterThan(.15);
      gun.dispose(ctx);
    }
  });

  it('reports each touchdown, the hardest first, for the field to play', () => {
    const { ctx, gun, step, action, key } = field('remington-870');
    const landings: { x: number; y: number; z: number; speed: number }[] = [];
    ctx.events.addEventListener('hull-landed', (event => landings.push((event as CustomEvent).detail)) as EventListener);
    action('mount'); step(.3); key(' ');
    for (let i = 0; i < 180; i++) step(1 / 60);
    expect(landings.length).toBeGreaterThanOrEqual(1);
    expect(landings.length).toBeLessThanOrEqual(4);
    expect(landings[0].speed).toBeGreaterThan(2);
    for (let i = 1; i < landings.length; i++) expect(landings[i].speed).toBeLessThan(landings[i - 1].speed);
    expect(landings[0].x).toBeGreaterThan(.15);
    expect(landings[0].y).toBeCloseTo(HULL_RADIUS_M, 3);
    gun.dispose(ctx);
  });

  it("kicks a double's fired hulls clear as it opens, never a live round", () => {
    const { ctx, gun, step, action, key, inner } = field('side-by-side');
    action('mount'); step(.3); key(' ');
    action('lower'); step(.3);
    key('KeyR');
    for (let i = 0; i < 30; i++) step(1 / 60);
    expect(inner.hulls.count).toBe(1);
    gun.dispose(ctx);
  });

  it('bounces, lies on its side on the ground, then is tidied away', () => {
    const hulls = new SpentHulls(4);
    hulls.emit({ position: new THREE.Vector3(0, 1.4, 0), velocity: new THREE.Vector3(2.4, 1.2, .2),
      orientation: new THREE.Quaternion(), spin: new THREE.Vector3(0, 18, 3) });
    const ground = (x: number) => x * .05;
    for (let i = 0; i < 240; i++) hulls.step(1 / 60, ground);
    const hull = hulls.hull(0)!;
    expect(hull.resting).toBe(true);
    expect(Math.abs(hull.axisY)).toBeLessThan(1e-6);
    expect(hull.y).toBeCloseTo(ground(hull.x) + HULL_RADIUS_M * .75, 4);
    expect(hull.x).toBeGreaterThan(1); expect(hull.x).toBeLessThan(4);
    for (let t = 0; t < HULL_REST_S + 1; t += .5) hulls.step(.5, ground);
    expect(hulls.count).toBe(0); expect(hulls.mesh.visible).toBe(false);
    // Past capacity the oldest hull is reused.
    for (let i = 0; i < 6; i++) hulls.emit({ position: new THREE.Vector3(i, 1, 0), velocity: new THREE.Vector3(),
      orientation: new THREE.Quaternion(), spin: new THREE.Vector3() });
    expect(hulls.count).toBe(4);
    hulls.dispose();
  });
});

describe('viewmodel details', () => {
  it('gives the 870 no charging handle and the Auto-5 one, within the draw budget', () => {
    const pump = createSportingShotgun('pump', { hands: false }), semi = createSportingShotgun('semi-auto', { hands: false });
    const bolt = (model: typeof pump) => model.root.getObjectByName('Bolt and handle')!;
    const size = (model: typeof pump) => new THREE.Box3().setFromObject(bolt(model)).getSize(new THREE.Vector3());
    expect(size(pump).x).toBeLessThan(.003);
    expect(size(semi).x).toBeGreaterThan(.01);
    expect(bolt(pump).children).toHaveLength(1); expect(bolt(semi).children).toHaveLength(1);
    pump.dispose(); semi.dispose();
  });

  it('slides each safety between safe and fire', () => {
    for (const action of ['pump', 'semi-auto', 'over-under', 'side-by-side'] as const) {
      const model = createSportingShotgun(action, { hands: false });
      const safety = model.root.getObjectByName('Safety catch')!;
      const safe = safety.position.clone();
      model.setSafety(1);
      const fire = safety.position.clone();
      expect(safe.distanceTo(fire)).toBeGreaterThan(.004);
      // A tang safety slides forward to fire; a cross-bolt pushes to the left.
      if (action === 'over-under' || action === 'side-by-side') expect(fire.z).toBeLessThan(safe.z);
      else expect(fire.x).toBeLessThan(safe.x);
      model.dispose();
    }
  });
});

describe('delivery to hand', () => {
  function delivery(gunId = 'remington-870', reducedMotion = false, mouthAt: readonly [number, number, number] = [.02, .72, -1.82], viewportHeight = 0) {
    const win = new EventTarget() as EventTarget & { matchMedia?: (query: string) => { matches: boolean }; innerHeight?: number };
    if (reducedMotion) win.matchMedia = () => ({ matches: true });
    if (viewportHeight > 0) win.innerHeight = viewportHeight;
    vi.stubGlobal('window', win); vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null });
    const bird = { id: 7, state: 'carried' };
    const dog = { state: 'retrieving', carryingBirdId: 7 as number | null, gait: 'still', hold: 1, retrieveHoldTimeMs: () => dog.hold };
    const hunt = { huntState: () => ({ gunId, birds: [bird] }), dogCount: () => 1, dog: () => dog,
      dogWorld: (out: { x: number; z: number }) => Object.assign(out, { x: 0, z: -1 }) };
    const held: { position: THREE.Vector3; quaternion: THREE.Quaternion; blend: number }[] = [];
    const birds = { shotTargets: () => [], holdInHand: vi.fn((_id: number, position: THREE.Vector3, q: THREE.Quaternion, blend: number) => {
        held.push({ position: position.clone(), quaternion: q.clone(), blend }); return true;
      }),
      releaseFromHand: vi.fn() };
    // A stride ahead of the handler, where the whole dog stays in view.
    const mouth = new THREE.Vector3(...mouthAt);
    const ctx = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(70, 16 / 9, .05, 1000), renderer: { domElement: new EventTarget() },
      events: new EventTarget(), quality: 'high', timeOfDay: 'morning', time: 1, paused: false,
      get: (id: string) => ({ hunt3d: hunt, birds, terrain: { heightAt: () => 0 },
        dog: { mouthWorld: (out: THREE.Vector3) => { out.copy(mouth); return true; } } } as Record<string, unknown>)[id],
    } as unknown as Ctx;
    ctx.camera.position.set(0, 1.62, 0); ctx.camera.rotation.order = 'YXZ'; ctx.camera.rotation.x = -.17;
    ctx.camera.updateMatrixWorld();
    const looks: (number | null)[] = [];
    ctx.events.addEventListener('look-assist', (event) => looks.push((event as CustomEvent).detail.pitch));
    const gun = new GunSystem(); gun.init(ctx);
    const step = (dt: number) => { ctx.time += dt; gun.update(ctx, dt); };
    const inner = gun as unknown as { handoff: { t: number } | null; sporting: { root: THREE.Group }; rig: THREE.Group };
    const seat = () => {
      const left = inner.sporting.root.getObjectByName('Left glove and canvas cuff')!;
      inner.sporting.root.updateMatrixWorld(true);
      return left.localToWorld(new THREE.Vector3(0, .01, -.245));
    };
    return { ctx, gun, step, bird, dog, birds, held, mouth, looks, inner, seat };
  }

  it('reaches the offered mouth before detachment and carries the bird on the palm through admire', () => {
    const { ctx, gun, step, bird, birds, held, mouth, looks, inner, seat } = delivery();
    const camera = { x: ctx.camera.rotation.x, y: ctx.camera.rotation.y, z: ctx.camera.rotation.z };
    step(1 / 60);
    expect(inner.handoff).not.toBeNull();
    expect(birds.holdInHand).not.toHaveBeenCalled();
    let previousSeat = seat(), maxReachStep = 0;
    for (let t = 0; t < HANDOFF_REACH; t += 1 / 60) {
      step(1 / 60);
      const now = seat();
      expect(Number.isFinite(now.x) && Number.isFinite(now.y) && Number.isFinite(now.z)).toBe(true);
      maxReachStep = Math.max(maxReachStep, now.distanceTo(previousSeat));
      previousSeat = now;
    }
    // The open palm reaches the real offered mouth before the bird detaches.
    expect(maxReachStep).toBeLessThan(.25);
    expect(previousSeat.distanceTo(mouth)).toBeLessThan(1e-4);
    expect(birds.holdInHand).not.toHaveBeenCalled();
    const root = inner.sporting.root;
    expect(root.getObjectByName('Support open hand')!.visible).toBe(true);
    expect(root.getObjectByName('Support grip hand')!.visible).toBe(false);
    const mouthNdc = mouth.clone().project(ctx.camera), palmNdc = seat().project(ctx.camera);
    expect(Math.abs(palmNdc.x - mouthNdc.x)).toBeLessThan(1e-6);
    expect(Math.abs(palmNdc.y - mouthNdc.y)).toBeLessThan(1e-6);
    expect(Math.abs(mouthNdc.x)).toBeLessThan(.85); expect(Math.abs(mouthNdc.y)).toBeLessThan(.9);
    // The dog gives: the bird attaches to the palm at the mouth with no tween.
    bird.state = 'retrieved';
    step(1 / 60);
    expect(birds.holdInHand).toHaveBeenCalled();
    expect(held[0].position.distanceTo(mouth)).toBeLessThan(1e-3);
    expect(held[0].position.distanceTo(seat())).toBeLessThan(1e-3);
    expect(held[0].blend).toBeLessThan(.05);
    let previous = held[0].position.clone(), maxStep = 0, path = 0;
    for (let i = 0; i < 32; i++) {
      step(1 / 60);
      const latest = held.at(-1)!;
      const palm = seat();
      expect(latest.position.distanceTo(palm)).toBeLessThan(1e-3);
      const stepM = latest.position.distanceTo(previous);
      maxStep = Math.max(maxStep, stepM); path += stepM; previous.copy(latest.position);
      const ndc = latest.position.clone().project(ctx.camera);
      expect(Math.abs(ndc.x)).toBeLessThan(.85); expect(Math.abs(ndc.y)).toBeLessThan(.9);
    }
    // The hand carries the bird back from the mouth to the admire pose.
    expect(path).toBeGreaterThan(.9); expect(maxStep).toBeLessThan(.25);
    expect(held.at(-1)!.position.distanceTo(seat())).toBeLessThan(1e-3);
    expect(held.at(-1)!.blend).toBeGreaterThan(.99);
    // The player's view is untouched throughout the reach, take and admire.
    expect(ctx.camera.rotation.x).toBe(camera.x);
    expect(ctx.camera.rotation.y).toBe(camera.y); expect(ctx.camera.rotation.z).toBe(camera.z);
    expect(looks).toHaveLength(0);
    for (let i = 0; i < 4 * 60 && inner.handoff; i++) step(1 / 60);
    expect(birds.releaseFromHand).toHaveBeenCalledWith(7);
    expect(inner.handoff).toBeNull();
    expect(ctx.camera.rotation.x).toBe(camera.x);
    gun.dispose(ctx);
  });

  it('tracks a moving off-axis mouth and keeps palm-bird anchoring through a turning give', () => {
    const { ctx, gun, step, bird, birds, held, mouth, looks, inner, seat } = delivery('remington-870', false, [.55, .55, -1.65]);
    step(1 / 60);
    for (let i = 0; i < 36; i++) step(1 / 60);
    expect(seat().distanceTo(mouth)).toBeLessThan(1e-4);
    // Turn and tilt the camera while the dog settles the offered bird.
    ctx.camera.rotation.y = .18; ctx.camera.rotation.x = -.25; ctx.camera.updateMatrixWorld(true);
    mouth.x -= .07; mouth.y += .04; mouth.z += .03;
    step(1 / 60);
    expect(birds.holdInHand).not.toHaveBeenCalled();
    expect(seat().distanceTo(mouth)).toBeLessThan(1e-4);
    const mouthNdc = mouth.clone().project(ctx.camera), palmNdc = seat().project(ctx.camera);
    expect(Math.abs(palmNdc.x - mouthNdc.x)).toBeLessThan(1e-6);
    expect(Math.abs(palmNdc.y - mouthNdc.y)).toBeLessThan(1e-6);
    expect(Math.abs(mouthNdc.x)).toBeLessThan(.85); expect(Math.abs(mouthNdc.y)).toBeLessThan(.9);
    bird.state = 'retrieved'; step(1 / 60);
    expect(held[0].position.distanceTo(seat())).toBeLessThan(1e-3);
    expect(held[0].position.distanceTo(mouth)).toBeLessThan(1e-3);
    const turned = { x: ctx.camera.rotation.x, y: ctx.camera.rotation.y };
    let previous = held[0].position.clone(), maxStep = 0;
    for (let i = 0; i < 30; i++) {
      ctx.camera.rotation.y += .002; ctx.camera.updateMatrixWorld(true);
      step(1 / 60);
      const latest = held.at(-1)!;
      expect(latest.position.distanceTo(seat())).toBeLessThan(1e-3);
      maxStep = Math.max(maxStep, latest.position.distanceTo(previous)); previous.copy(latest.position);
      const ndc = latest.position.clone().project(ctx.camera);
      expect(Math.abs(ndc.x)).toBeLessThan(.9); expect(Math.abs(ndc.y)).toBeLessThan(.95);
    }
    expect(maxStep).toBeLessThan(.25);
    // Only the test's own turn moves the camera; no auto-aim or view write.
    expect(ctx.camera.rotation.y).toBeCloseTo(turned.y + 30 * .002, 6);
    expect(ctx.camera.rotation.x).toBeCloseTo(turned.x, 10);
    expect(looks).toHaveLength(0);
    for (let i = 0; i < 4 * 60 && inner.handoff; i++) step(1 / 60);
    expect(birds.releaseFromHand).toHaveBeenCalledWith(7);
    gun.dispose(ctx);
  });

  it('raises the held bird clear of the lower edge on a phone-height viewport', () => {
    const sample = (height: number) => {
      const { ctx, gun, step, bird, held, seat } = delivery('remington-870', false, undefined, height);
      step(1 / 60);
      for (let i = 0; i < 36; i++) step(1 / 60);
      bird.state = 'retrieved';
      step(1 / 60);
      for (let i = 0; i < 24; i++) step(1 / 60);
      expect(held.at(-1)!.position.distanceTo(seat())).toBeLessThan(1e-3);
      const ndc = held.at(-1)!.position.clone().project(ctx.camera);
      const rotation = { x: ctx.camera.rotation.x, y: ctx.camera.rotation.y };
      gun.dispose(ctx);
      return { ndc, rotation };
    };
    const normal = sample(0), phone = sample(390);
    expect(phone.ndc.y).toBeGreaterThan(normal.ndc.y + .08);
    expect(phone.ndc.y).toBeGreaterThan(-.45);
    expect(Math.abs(phone.ndc.x)).toBeLessThan(.7);
    expect(phone.rotation.x).toBeCloseTo(normal.rotation.x, 10);
    expect(phone.rotation.y).toBeCloseTo(normal.rotation.y, 10);
  });

  it('seats the bird in the palm by 350 ms and keeps hand contact through the stow', () => {
    const { ctx, gun, step, bird, dog, birds, held, inner, seat } = delivery();
    step(1 / 60);
    for (let i = 0; i < 36; i++) step(1 / 60);
    bird.state = 'retrieved'; dog.state = 'quartering'; dog.gait = 'run'; dog.carryingBirdId = null;
    step(1 / 60); // release detected; lift begins
    for (let i = 0; i < 20; i++) step(1 / 60); // 0.35 s after release
    expect(held.at(-1)!.position.distanceTo(seat())).toBeLessThan(1e-3);
    expect(held.at(-1)!.blend).toBeGreaterThan(.9);
    expect(birds.releaseFromHand).not.toHaveBeenCalled();
    for (let i = 20; i < 101; i++) step(1 / 60); // to 1.68 s: admire
    expect(birds.releaseFromHand).not.toHaveBeenCalled();
    expect(held.at(-1)!.position.distanceTo(seat())).toBeLessThan(1e-3);
    let previous = held.at(-1)!.position.clone(), maxStep = 0;
    for (let i = 101; i < 127; i++) { // 1.70-2.12 s: stowing, still in the palm
      step(1 / 60);
      const latest = held.at(-1)!.position;
      maxStep = Math.max(maxStep, latest.distanceTo(previous)); previous.copy(latest);
      expect(latest.distanceTo(seat())).toBeLessThan(1e-3);
      expect(birds.releaseFromHand).not.toHaveBeenCalled();
    }
    expect(maxStep).toBeLessThan(.25);
    let releaseFrame = -1, callsAtRelease = 0;
    for (let i = 0; i < 30; i++) {
      step(1 / 60);
      if (releaseFrame < 0 && birds.releaseFromHand.mock.calls.length) { releaseFrame = i; callsAtRelease = held.length; }
    }
    // The take becomes the bag at about 2.2 s, after a 1.85 s admire.
    expect(releaseFrame).toBeGreaterThanOrEqual(0); expect(releaseFrame).toBeLessThanOrEqual(8);
    const exit = held[callsAtRelease - 1].position.clone().project(ctx.camera);
    expect(Math.abs(exit.x) > 1 || Math.abs(exit.y) > 1).toBe(true); // stowed out of view before the hand leaves
    for (let i = 0; i < 20; i++) step(1 / 60);
    expect(held.length).toBe(callsAtRelease); // no unsupported hold after release
    expect(inner.handoff).toBeNull();
    gun.dispose(ctx);
  });

  it('keeps the same delivery lifecycle under reduced motion without a forced view change', () => {
    const { ctx, gun, step, bird, birds, held, looks, inner, seat, mouth } = delivery('remington-870', true);
    const pitch = ctx.camera.rotation.x;
    step(1 / 60);
    for (let i = 0; i < 36; i++) step(1 / 60);
    expect(seat().distanceTo(mouth)).toBeLessThan(1e-4);
    bird.state = 'retrieved';
    for (let i = 0; i < 35; i++) step(1 / 60);
    expect(birds.holdInHand).toHaveBeenCalled();
    expect(held.at(-1)!.position.distanceTo(seat())).toBeLessThan(1e-3);
    expect(held.at(-1)!.position.clone().project(ctx.camera).y).toBeGreaterThan(-1);
    for (let i = 0; i < 140 && inner.handoff; i++) step(1 / 60);
    expect(birds.releaseFromHand).toHaveBeenCalledWith(7);
    expect(ctx.camera.rotation.x).toBe(pitch);
    expect(looks).toHaveLength(0);
    gun.dispose(ctx);
  });

  it('opens the free hand for the offer and returns it closed to the forend', () => {
    const { ctx, gun, step, bird, inner } = delivery();
    const root = inner.sporting.root;
    const grip = root.getObjectByName('Support grip hand')!;
    const open = root.getObjectByName('Support open hand')!;
    step(1 / 60);
    for (let i = 0; i < 20; i++) step(1 / 60);
    expect(inner.handoff).not.toBeNull();
    expect(open.visible).toBe(true); expect(grip.visible).toBe(false);
    bird.state = 'retrieved';
    step(1 / 60);
    for (let i = 0; i < 24; i++) step(1 / 60);
    expect(open.visible).toBe(true); expect(grip.visible).toBe(false);
    let sawReturnGrip = false;
    for (let i = 0; i < 4 * 60 && inner.handoff; i++) {
      step(1 / 60);
      if (inner.handoff && grip.visible) sawReturnGrip = true;
    }
    expect(sawReturnGrip).toBe(true);
    expect(inner.handoff).toBeNull();
    expect(grip.visible).toBe(true); expect(open.visible).toBe(false);
    gun.dispose(ctx);
  });

  it('keeps the muzzle off the dog while the hand is away', () => {
    const { ctx, gun, step, inner, mouth } = delivery('over-under');
    ctx.camera.rotation.x = -.75; ctx.camera.updateMatrixWorld();
    for (let i = 0; i < 40; i++) step(1 / 60);
    inner.rig.updateMatrixWorld(true);
    const muzzle = new THREE.Vector3(0, 0, -1).applyQuaternion(inner.rig.getWorldQuaternion(new THREE.Quaternion()));
    const breech = inner.rig.getWorldPosition(new THREE.Vector3());
    const toDog = mouth.clone().sub(breech).normalize();
    // Muzzle stays up and away from the dog even while the pitch is low.
    expect(muzzle.dot(toDog)).toBeLessThan(.4);
    expect(muzzle.y).toBeGreaterThan(.3);
    gun.dispose(ctx);
  });

  it('drops it all for a mount: the bird into the bag, the hand back on the gun', () => {
    const { ctx, gun, step, bird, birds, inner, looks } = delivery();
    const camera = { x: ctx.camera.rotation.x, y: ctx.camera.rotation.y };
    for (let i = 0; i < 40; i++) step(1 / 60);
    bird.state = 'retrieved';
    for (let i = 0; i < 30; i++) step(1 / 60);
    ctx.events.dispatchEvent(Object.assign(new Event('hunt-action'), { detail: 'mount' }));
    step(1 / 60);
    expect(inner.handoff).toBeNull();
    expect(birds.releaseFromHand).toHaveBeenCalledWith(7);
    expect(looks).toHaveLength(0);
    expect(ctx.camera.rotation.x).toBe(camera.x); expect(ctx.camera.rotation.y).toBe(camera.y);
    for (let i = 0; i < 20; i++) step(1 / 60);
    expect(gun.mountProgress()).toBeGreaterThan(.99);
    gun.dispose(ctx);
  });

  it('lets the dog be if it moves off before giving', () => {
    const { ctx, gun, step, dog, birds, inner } = delivery();
    for (let i = 0; i < 20; i++) step(1 / 60);
    dog.carryingBirdId = null;
    step(1 / 60);
    expect(inner.handoff).toBeNull();
    expect(birds.releaseFromHand).not.toHaveBeenCalled();
    gun.dispose(ctx);
  });

  it('does not start a take beyond the delivery reach', () => {
    const { ctx, gun, step, inner } = delivery('remington-870', false, [.02, .72, -3.3]);
    for (let i = 0; i < 12; i++) step(1 / 60);
    expect(inner.handoff).toBeNull();
    gun.dispose(ctx);
  });
});
const HANDOFF_REACH = .62;
