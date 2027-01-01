/**
 * The dogs standing in the menus' scenes (menuStage.ts): the field's own dog,
 * drawn on nothing, through the lens the picture behind it was taken with
 * (menuScenes.ts) and in the light of that ground and hour. Its feet are on
 * the picture's slope, and it trots to its mark and sets up as it would in
 * the field.
 *
 * Loaded on demand, so the menus open without WebGL.
 */
import * as THREE from 'three';
import { Dog } from '../game/dog';
import { getBreed } from '../game/breeds';
import { getArea } from '../game/areas';
import { mulberry32 } from '../game/math';
import type { ModeledBreedId } from '../game/dogCoats';
import type { Ctx, Quality } from './engine';
import { fieldTimeOfDay, type TimeOfDay } from './palette';
import { GeneratedDogSystem } from './subsystems/generatedDog';
import { reducedMotionActive } from './cameraComfort';
import { generatedCoatFor } from './dogs/generatedGsp';
import type { DogStyle } from './dogs/dogStyle';
import { SCENE_HEIGHT, SCENE_WIDTH, shotCamera, type MenuShot } from './menuScenes';

export interface MenuDogLook { breed: ModeledBreedId; coat: string; style: DogStyle; /** 0 a pup of ten weeks, 1 (or none) a grown dog. */ grown?: number }
export type MenuDogPose = 'stand' | 'point';
/** The part of the whole picture that shows: its size drawn (px) and the corner cut off. */
export interface MenuCrop { scale: number; x: number; y: number; width: number; height: number }
export interface MenuDogs {
  place(shot: MenuShot, area: string, tod: TimeOfDay): void;
  show(dogs: readonly MenuDogLook[]): void;
  setPose(pose: MenuDogPose): void;
  crop(crop: MenuCrop): void;
  /** Turn the lead dog where it stands (radians). */
  turn(by: number): void;
  setActive(active: boolean): void;
  dispose(): void;
}

const STEP = 1 / 60, TROT = 2.3, ENTRY = 2.9, SUN = 7;
/** The second dog backs the first: behind it and further from the lens (m, along its heading and away from the camera). */
const BACKING = [-1.02, .74] as const;
const AREA = getArea('quail-fields');

interface Actor {
  look: MenuDogLook; table: THREE.Group; ctx: Ctx; system: GeneratedDogSystem; dog: Dog;
  /** How far short of its mark it still is (m). */
  left: number; yaw: number; dressed: boolean;
}

export function createMenuDogs(host: HTMLElement, options: { quality: Quality; onReady?: () => void }): MenuDogs {
  const canvas = document.createElement('canvas'); canvas.className = 'stage-dogs'; canvas.setAttribute('aria-hidden', 'true');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  host.append(canvas);
  const lite = options.quality === 'lite';
  renderer.setPixelRatio(Math.min(devicePixelRatio, lite ? 1.5 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0, 0);

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, SCENE_WIDTH / SCENE_HEIGHT, .1, 30);
  const grassBounce = new THREE.Color(0xc08a52);
  const sun = new THREE.DirectionalLight(), fill = new THREE.DirectionalLight(), sky = new THREE.HemisphereLight();
  sun.castShadow = true; sun.shadow.mapSize.setScalar(lite ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -1.9, right: 1.9, top: 1.9, bottom: -1.9, near: .5, far: SUN * 2 });
  sun.shadow.bias = -.0003; sun.shadow.normalBias = .02; sun.shadow.radius = 3;
  const shade = new THREE.ShadowMaterial({ color: 0x140d08, opacity: .5 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), shade); floor.receiveShadow = true;
  scene.add(sun, sun.target, fill, sky, floor);

  let shot: MenuShot | null = null, actors: Actor[] = [], pose: MenuDogPose = 'stand';
  let active = true, raf = 0, previous = 0, owed = 0, time = 0, ready = false, skip = false;
  const up = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3();
  const heading = () => (shot?.from ?? 0) - 58 * Math.PI / 180;
  const ground = (x: number, z: number) => shot ? shot.slope[0] * x + shot.slope[1] * z : 0;

  function seat(actor: Actor, index: number): void {
    const h = heading(), away = (shot?.from ?? 0) + Math.PI, [along, back] = index ? BACKING : [0, 0];
    actor.table.position.set(Math.cos(h) * along + Math.cos(away) * back, 0, Math.sin(h) * along + Math.sin(away) * back);
    actor.table.rotation.y = actor.yaw; actor.dog.heading = h; actor.table.updateMatrixWorld(true);
  }
  function actor(look: MenuDogLook, index: number): Actor {
    const table = new THREE.Group(); scene.add(table);
    const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed(look.breed), level: 8, ageMult: 1 }, mulberry32(1881 + index));
    dog.state = 'heel'; dog.gait = 'still';
    const made = { look, table, dog, left: 0, yaw: 0, dressed: false } as unknown as Actor;
    const at = (out: { x: number; z: number }) => { const h = dog.heading; return Object.assign(out, { x: -Math.cos(h) * made.left, z: -Math.sin(h) * made.left }); };
    const hunt = {
      areaConfig: () => AREA, dropPoint: () => AREA.dropPoints[0], dog: () => dog,
      dogRenderWorld: (_alpha: number, out: { x: number; z: number }) => at(out), dogWorld: at,
      dogRenderHeading: () => dog.heading, dogRenderTravelHeading: () => dog.heading,
      huntState: () => ({ areaId: AREA.id, birds: [{ id: 1, speciesId: 'bobwhite', pos: { x: Math.cos(dog.heading) * 3, y: Math.sin(dog.heading) * 3 } }] }),
      simToWorld: (x: number, z: number, out: { x: number; z: number }) => Object.assign(out, { x, z }), coverPatches: () => [],
    };
    const spot = new THREE.Vector3();
    const terrain = { heightAt: (x: number, z: number) => { table.localToWorld(spot.set(x, 0, z)); return ground(spot.x, spot.z); } };
    const birds = { markingTarget: () => false, groundedTarget: () => false }, parts: Record<string, unknown> = { hunt3d: hunt, terrain, birds };
    made.ctx = { scene: table, camera, renderer, quality: options.quality, timeOfDay: 'morning', time: 0, fixedAlpha: 1, paused: false,
      rng: mulberry32(31 + index), events: new EventTarget(),
      get: (id: string) => { if (parts[id]) return parts[id]; throw new Error(`The menu dog has no subsystem: ${id}`); } } as unknown as Ctx;
    seat(made, index);
    made.system = new GeneratedDogSystem(generatedCoatFor(look.breed, look.coat), 0, look.style, look.grown);
    made.system.init(made.ctx);
    // In the field the ground draws the dog's shade (dogShade.ts); a picture cannot.
    table.traverse(object => { if (object instanceof THREE.SkinnedMesh) object.castShadow = true; });
    void made.system.dressed.then(() => { if (!actors.includes(made)) return; made.dressed = true; enter(made, index); start(); });
    return made;
  }
  /** Trot in to the mark, or stand on it where motion is unwelcome. */
  function enter(made: Actor, index: number): void {
    made.left = reducedMotionActive() ? 0 : ENTRY + index * .5;
    for (let i = 0; i < 40; i++) advance(made, STEP, true);
  }
  function advance(made: Actor, dt: number, held = false): void {
    const { dog } = made, speed = held ? 0 : Math.min(TROT, Math.sqrt(2 * 2.6 * made.left) + .12);
    const moving = made.left > 0;
    made.left = Math.max(0, made.left - speed * dt);
    const set = !moving && pose === 'point';
    dog.state = moving ? 'quartering' : set ? (dog.flusher || actors.indexOf(made) > 0 ? 'honoring' : 'pointing') : dog.flusher ? 'quartering' : 'heel';
    dog.gait = !moving ? 'still' : speed < 1.2 ? 'track' : 'trot';
    dog.pointedBirdId = dog.state === 'pointing' ? 1 : null; dog.scentStage = 'none'; dog.scentProgress = 0;
    made.ctx.time = time; made.system.update(made.ctx, dt);
  }
  function clear(): void {
    for (const made of actors) { made.system.dispose(); made.table.removeFromParent(); }
    actors = [];
  }
  function draw(): void {
    // Over nothing at all, long hair has to carry its own opacity into the picture.
    scene.traverse(node => {
      const material = (node as THREE.Mesh).material as THREE.Material | undefined;
      if (material?.name === 'Dog hair') { material.blendSrcAlpha = THREE.OneFactor; material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; }
    });
    renderer.render(scene, camera);
  }
  function frame(now: number): void {
    raf = 0; if (!active || document.hidden || !shot) return;
    raf = requestAnimationFrame(frame);
    // A phone draws the standing dog at half the rate.
    skip = lite && !skip && actors.every(made => !made.left); if (skip) return;
    owed = Math.min(.1, owed + (now - previous) / 1000); previous = now;
    while (owed >= STEP) { time += STEP; for (const made of actors) if (made.dressed) advance(made, STEP); owed -= STEP; }
    draw();
    if (!ready && actors.length && actors.every(made => made.dressed)) { ready = true; options.onReady?.(); }
  }
  function start(): void { if (!raf && active) { previous = performance.now(); raf = requestAnimationFrame(frame); } }
  const shown = () => { if (!document.hidden) start(); };
  document.addEventListener('visibilitychange', shown);

  return {
    place(next, area, tod) {
      shot = next;
      const { at, toward } = shotCamera(next), spec = fieldTimeOfDay(area, tod);
      camera.fov = next.fov; camera.position.set(...at); camera.lookAt(...toward);
      const az = THREE.MathUtils.degToRad(spec.sunAzimuth), el = THREE.MathUtils.degToRad(Math.max(9, spec.sunElevation));
      sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(SUN);
      sun.target.position.set(0, .35, 0); sun.color.setHex(spec.sunColor); sun.intensity = spec.sunIntensity;
      fill.position.set(-Math.sin(az) * .64, .77, -Math.cos(az) * .64); fill.color.setHex(spec.fillColor); fill.intensity = spec.fillIntensity;
      sky.color.setHex(spec.ambientSky); // Standing in sunlit grass, its shaded side takes the warm bounce, not the field's cool shadow.
      sky.groundColor.setHex(spec.ambientGround).lerp(grassBounce, .7); sky.intensity = spec.ambientIntensity * 1.15;
      renderer.toneMappingExposure = spec.exposure;
      const key = spec.sunIntensity * Math.sin(el); shade.opacity = THREE.MathUtils.clamp(key / (key + spec.ambientIntensity + spec.fillIntensity * .6), .2, .62);
      floor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.set(-next.slope[0], 1, -next.slope[1]).normalize());
      floor.position.copy(up).multiplyScalar(-.004);
      actors.forEach((made, index) => { seat(made, index); for (let i = 0; i < 30; i++) advance(made, STEP); });
      start();
    },
    show(dogs) {
      const same = dogs.length === actors.length && dogs.every((d, i) => { const was = actors[i].look; return d.breed === was.breed && d.coat === was.coat && d.style === was.style && (d.grown ?? 1) === (was.grown ?? 1); });
      if (same) return;
      clear(); ready = false; actors = dogs.slice(0, 2).map(actor); start();
    },
    setPose(next) { pose = next; start(); },
    crop({ scale, x, y, width, height }) {
      if (canvas.clientWidth !== width || canvas.clientHeight !== height || canvas.width !== Math.floor(width * renderer.getPixelRatio()) || canvas.height !== Math.floor(height * renderer.getPixelRatio())) renderer.setSize(width, height, false);
      camera.setViewOffset(SCENE_WIDTH * scale, SCENE_HEIGHT * scale, x, y, width, height);
      if (shot && actors.length) draw();
    },
    turn(by) { const lead = actors[0]; if (lead && !lead.left) { lead.yaw += by; seat(lead, 0); start(); } },
    setActive(value) { active = value; if (value) start(); else if (raf) { cancelAnimationFrame(raf); raf = 0; } },
    dispose() {
      active = false; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', shown);
      clear(); shade.dispose(); floor.geometry.dispose(); sun.dispose(); renderer.dispose(); canvas.remove();
    },
  };
}
