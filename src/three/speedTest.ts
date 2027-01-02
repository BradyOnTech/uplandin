import * as THREE from 'three';
import type { Engine } from './engine';
import { layerOf } from './sceneDetail';

/**
 * Speed test: finds what a device is slow at by taking one thing away at a
 * time and timing what is left. A recording says how slow a phone is but not
 * why: no phone's browser will say how long its graphics chip took, and the
 * chips we can measure here are nothing like it.
 *
 * The hunt plays on as it does for the player, who stands still. Each trial
 * lasts about a second, the untouched picture is timed again every few trials,
 * and the whole list is run a second time backwards, so a phone that slows
 * down as it heats does not blame whatever happened to come last.
 *
 * Edge smoothing can only be chosen as the page opens, so the page is opened
 * again without it for a short second part (`SpeedTestPart`).
 */
export type SpeedTestPart = 1 | 2;
export interface Trial { id: string; begin: () => () => void }
/** One timing: which trial, when it began (s), frames timed, mean and middle frame (ms). */
export type Timing = [id: string, at: number, frames: number, meanMs: number, middleMs: number];

export const PLAIN = 'as played';
const TRIAL_MS = 1100;
/** Frames already on their way, and the change itself, are not timed. */
const SETTLE_MS = 350, SETTLE_FRAMES = 4;
const BETWEEN_PLAIN = 4;

/** Out and back, with the untouched picture between every few. */
export function trialOrder(ids: readonly string[], between = BETWEEN_PLAIN): string[] {
  const order: string[] = [];
  for (const list of [ids, [...ids].reverse()]) list.forEach((id, i) => { if (i % between === 0) order.push(PLAIN); order.push(id); });
  return [...order, PLAIN];
}

export function timing(id: string, at: number, frames: readonly number[]): Timing {
  const sorted = [...frames].sort((a, b) => a - b), round = (ms: number) => Number(ms.toFixed(1));
  return [id, Number(at.toFixed(1)), frames.length, round(frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length)), round(sorted[sorted.length >> 1] ?? 0)];
}

type Drawn = THREE.Mesh | THREE.Points | THREE.Line;
const HELD = /glove|\bhand\b|forearm|forend|barrel|stock|\bbolt\b|safety|lever|\brib\b|sporting|loading shell/i;
const GROUND = /terrain|beyond property|far country|track|trail|apron|horizon ground|distant prairie|river|parcel/i;

/** What the scene is made of, in the parts worth taking away. */
export function partsOf(scene: THREE.Object3D, camera: THREE.Object3D): Map<string, Drawn[]> {
  const parts = new Map<string, Drawn[]>(), put = (part: string, object: Drawn) => { const list = parts.get(part); if (list) list.push(object); else parts.set(part, [object]); };
  const visit = (object: THREE.Object3D, held: boolean) => {
    held ||= object === camera;
    const drawn = object as Drawn;
    if ((drawn as THREE.Mesh).isMesh || (drawn as THREE.Points).isPoints || (drawn as THREE.Line).isLine) {
      const name = layerOf(object);
      // The sky's own pieces go unnamed.
      put(held || HELD.test(name) ? 'gun and hands' : (object as THREE.SkinnedMesh).isSkinnedMesh ? 'dog' : (object as THREE.InstancedMesh).isInstancedMesh ? 'plants and stones'
        : GROUND.test(name) ? 'ground' : /^Mesh$|sky|cloud|sun|moon|star|dome/i.test(name) ? 'sky' : (object as THREE.Points).isPoints || (object as THREE.Line).isLine ? 'weather' : 'everything else', drawn);
    }
    for (const child of object.children) visit(child, held);
  };
  visit(scene, false);
  return parts;
}

/** Hide by drawing layer: the field switches `visible` on and off for itself. */
function without(objects: readonly THREE.Object3D[]): () => void {
  const masks = objects.map(object => object.layers.mask);
  for (const object of objects) object.layers.mask = 0;
  return () => objects.forEach((object, i) => { object.layers.mask = masks[i]; });
}
/** Draw with a flat colour in place of the field's own shading. */
function painted(objects: readonly Drawn[], material: THREE.Material): () => void {
  const own = objects.map(object => object.material);
  for (const object of objects) object.material = material;
  return () => objects.forEach((object, i) => { object.material = own[i]; });
}
const pageClass = (name: string) => () => { document.body.classList.add(name); return () => document.body.classList.remove(name); };
const together = (...begin: (() => () => void)[]) => () => { const ends = begin.map(one => one()); return () => ends.reverse().forEach(end => end()); };

/** The heaviest layers, each taken away by itself. */
function heaviest(parts: Map<string, Drawn[]>, most: number): [string, Drawn[]][] {
  const layers = new Map<string, { objects: Drawn[]; triangles: number }>();
  for (const part of ['plants and stones', 'ground', 'everything else']) for (const object of parts.get(part) ?? []) {
    const name = layerOf(object), layer = layers.get(name) ?? { objects: [], triangles: 0 };
    const { index, attributes } = object.geometry;
    layer.objects.push(object);
    if (object.visible) layer.triangles += (index?.count ?? attributes.position?.count ?? 0) / 3 * ((object as THREE.InstancedMesh).isInstancedMesh ? (object as THREE.InstancedMesh).count : 1);
    layers.set(name, layer);
  }
  return [...layers].sort((a, b) => b[1].triangles - a[1].triangles).slice(0, most).map(([name, layer]) => [name, layer.objects]);
}

export function trials(engine: Engine, part: SpeedTestPart): Trial[] {
  const { scene, camera } = engine.ctx, parts = partsOf(scene, camera), all = [...parts.values()].flat();
  const flat = new THREE.MeshBasicMaterial({ color: 0x8a7048 });
  const held = (hold: Parameters<Engine['holdTrial']>[0]) => () => { engine.holdTrial(hold); return () => engine.holdTrial({ scale: 1 }); };
  const common: Trial[] = [
    { id: 'half sharpness', begin: held({ scale: .5 }) },
    { id: 'nothing drawn', begin: () => without(all) },
    { id: 'flat colours', begin: () => { scene.overrideMaterial = flat; return () => { scene.overrideMaterial = null; }; } },
  ];
  if (part === 2) return common;
  const suns: THREE.DirectionalLight[] = [];
  scene.traverse(object => { if ((object as THREE.DirectionalLight).isDirectionalLight && object.castShadow) suns.push(object as THREE.DirectionalLight); });
  return [
    ...common,
    { id: 'quarter sharpness', begin: held({ scale: .25 }) },
    { id: 'no page over it', begin: pageClass('trial-no-page') },
    { id: 'no glass blur', begin: pageClass('trial-no-glass') },
    { id: 'nothing drawn, no page', begin: together(() => without(all), pageClass('trial-no-page')) },
    { id: 'game standing still', begin: held({ scale: 1, still: true }) },
    { id: 'no shadow drawing', begin: () => { suns.forEach(sun => { sun.shadow.autoUpdate = false; }); return () => suns.forEach(sun => { sun.shadow.autoUpdate = true; }); } },
    ...[...parts].map(([name, objects]): Trial => ({ id: `no ${name}`, begin: () => without(objects) })),
    { id: 'flat ground', begin: () => painted(parts.get('ground') ?? [], flat) },
    { id: 'flat plants', begin: () => painted(parts.get('plants and stones') ?? [], flat) },
    ...heaviest(parts, 8).map(([name, objects]): Trial => ({ id: `no “${name}”`, begin: () => without(objects) })),
  ];
}

/** Run every trial; `progress` is told how far along it is (0 to 1). Stops
 * early, with what it has, when `stopped` says so. */
export async function runSpeedTest(engine: Engine, part: SpeedTestPart, progress: (share: number) => void, stopped: () => boolean): Promise<Timing[]> {
  const list = trials(engine, part), byId = new Map(list.map(trial => [trial.id, trial])), order = trialOrder(list.map(trial => trial.id));
  const began = performance.now(), results: Timing[] = [];
  let frames: number[] = [], seen = 0, from = 0;
  engine.holdTrial({ scale: 1 });
  engine.onFrame = elapsed => { if (++seen > SETTLE_FRAMES && performance.now() - from > SETTLE_MS) frames.push(elapsed); };
  try {
    for (let i = 0; i < order.length && !stopped(); i++) {
      progress(i / order.length);
      const end = byId.get(order[i])?.begin();
      frames = []; seen = 0; from = performance.now();
      await new Promise(done => setTimeout(done, TRIAL_MS));
      // A first look at a new shading is spent building it: give it longer.
      if (frames.length < 5) await new Promise(done => setTimeout(done, TRIAL_MS));
      const timed = frames;
      end?.();
      if (!stopped()) results.push(timing(order[i], (from - began) / 1000, timed));
    }
  } finally { engine.onFrame = null; engine.holdTrial(null); }
  return results;
}
