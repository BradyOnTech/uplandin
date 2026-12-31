import * as THREE from 'three';

/**
 * Pre-compiles the handful of materials that first become visible during a
 * hunt (the flying birds, the covey eruption, shot effects and hit feathers).
 * WebGL links and introspects a program on first draw; on the first flush that
 * shows up as a multi-frame hitch. We prime only those objects, into a detached
 * proxy group, once the field is settled and the player is on the arrival
 * screen. Nothing is drawn or added to the scene.
 */
export type PrewarmOutcome = 'completed' | 'skipped' | 'cancelled' | 'timeout' | 'failed';

export interface FirstUsePrewarmOptions {
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  /** The real field scene, used only to match lights/fog/environment. */
  scene: THREE.Scene;
  /** Objects/materials to compile, or a lazy provider evaluated off the hot path. */
  targets: readonly (THREE.Object3D | null | undefined)[] | (() => readonly (THREE.Object3D | null | undefined)[]);
  /** High-tier HDR target, when the field renders through PostEffects. */
  renderTarget?: THREE.WebGLRenderTarget | null;
  signal?: AbortSignal;
  /** Override for deterministic tests; defaults to setTimeout(0). */
  schedule?: (run: () => void) => void;
  timeoutMs?: number;
  /** Hands over a step to run before each of the next frames until it returns
   * false: it draws a few stand-ins at a time (`drawUnseen`). */
  beforeFrames?: (step: () => boolean) => void;
  onError?: (error: unknown) => void;
}

export interface FirstUsePrewarmHandle {
  readonly promise: Promise<PrewarmOutcome>;
  cancel(): void;
}

function copyRenderFlags(source: THREE.Object3D, target: THREE.Object3D): THREE.Object3D {
  target.name = source.name;
  target.layers.mask = source.layers.mask;
  target.castShadow = source.castShadow;
  target.receiveShadow = source.receiveShadow;
  return target;
}

/**
 * A detached stand-in carrying the exact same geometry/material references as
 * the live object. Object-level shader variants (instancing, instance colour,
 * morph targets, point/sprite/line type) come from the proxy itself, so they
 * must mirror the source. Sprites need their material passed explicitly:
 * `Sprite.copy` shares it, while a bare Sprite constructor would allocate a
 * fresh default material.
 */
export function firstUseProxy(source: THREE.Object3D): THREE.Object3D | null {
  const sprite = source as THREE.Sprite;
  if (sprite.isSprite) {
    const proxy = new THREE.Sprite(sprite.material);
    proxy.center.copy(sprite.center);
    return copyRenderFlags(source, proxy);
  }
  const instanced = source as THREE.InstancedMesh;
  if (instanced.isInstancedMesh) {
    // One is enough to choose the program; a field layer can hold thousands.
    const proxy = new THREE.InstancedMesh(instanced.geometry, instanced.material, 1);
    if (instanced.instanceColor) proxy.instanceColor = instanced.instanceColor;
    if (instanced.morphTexture) proxy.morphTexture = instanced.morphTexture;
    return copyRenderFlags(source, proxy);
  }
  const mesh = source as THREE.Mesh;
  if (mesh.isMesh) {
    const proxy = new THREE.Mesh(mesh.geometry, mesh.material);
    if (mesh.morphTargetInfluences) proxy.morphTargetInfluences = mesh.morphTargetInfluences.slice();
    if (mesh.morphTargetDictionary) proxy.morphTargetDictionary = { ...mesh.morphTargetDictionary };
    return copyRenderFlags(source, proxy);
  }
  const points = source as THREE.Points;
  if (points.isPoints) return copyRenderFlags(source, new THREE.Points(points.geometry, points.material));
  const line = source as THREE.Line;
  if (line.isLine) return copyRenderFlags(source, line.clone(false));
  const group = source as THREE.Group;
  if (group.isGroup) {
    const proxyGroup = new THREE.Group();
    proxyGroup.name = group.name;
    for (const child of group.children) {
      const proxy = firstUseProxy(child);
      if (proxy) proxyGroup.add(proxy);
    }
    return proxyGroup;
  }
  return null;
}

/**
 * One object for each way the standing field draws a material, wherever it
 * stands. A program is otherwise built when its first object comes into view:
 * the bale rows, the duck blind and the wet margin on Cattail Coverts each
 * froze the picture for a quarter of a second the first time someone turned
 * to them. Things still hidden count too: the sage sprigs round the hunter's
 * boots wait for the first bush he walks up to, and froze it for half a
 * second. Whatever is already built costs a lookup.
 */
export function standingFieldTargets(scene: THREE.Object3D): THREE.Object3D[] {
  const found = new Map<string, THREE.Object3D>();
  scene.traverse(object => {
    const mesh = object as THREE.InstancedMesh & THREE.SkinnedMesh;
    if (!mesh.isMesh || mesh.isSkinnedMesh || !mesh.geometry) return;
    const { color, normal } = mesh.geometry.attributes;
    const how = [mesh.isInstancedMesh ? 1 : 0, mesh.instanceColor ? 1 : 0, mesh.receiveShadow ? 1 : 0, color?.itemSize ?? 0, normal ? 1 : 0].join();
    const key = `${(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map(one => one.uuid).join()}|${how}`;
    if (!found.has(key)) found.set(key, mesh);
  });
  return [...found.values()];
}

/**
 * Build every program the opening picture needs side by side, before drawing
 * it. Drawn cold, each is built only once the one before has finished.
 */
export async function readyFirstPicture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, limitMs = 20_000): Promise<void> {
  if (typeof renderer.compileAsync !== 'function' || renderer.getContext?.()?.isContextLost?.()) return;
  const previous = renderer.getRenderTarget();
  let built: Promise<unknown>;
  try {
    if (target) renderer.setRenderTarget(target);
    built = compileReady(renderer, scene, camera);
  } catch { return; } finally { renderer.setRenderTarget(previous); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([built.catch(() => undefined), new Promise(done => { timer = setTimeout(done, limitMs); })]);
  clearTimeout(timer);
}

/**
 * three's own `compileAsync` waits on every material it was given, and throws
 * inside its timer, never to answer, if one is thrown away meanwhile (a field
 * layer rebuilt while loading). Then the field would wait out the whole limit.
 * Here a material that is gone is simply finished with.
 */
export function compileReady(renderer: THREE.WebGLRenderer, object: THREE.Object3D, camera: THREE.Camera, scene?: THREE.Scene): Promise<unknown> {
  type Program = { isReady(): boolean };
  const known = (renderer as unknown as { properties?: { get(material: THREE.Material): { currentProgram?: Program; programs?: Map<string, Program> } } }).properties;
  if (typeof renderer.compile !== 'function' || !known) return renderer.compileAsync(object, camera, scene);
  const waiting = [...(renderer.compile(object, camera, scene) as unknown as Set<THREE.Material>)];
  // One material can have a program for each way it is drawn (each face, instanced
  // or not); three asks only after the last of them.
  const building = (material: THREE.Material) => {
    const { programs, currentProgram } = known.get(material);
    return programs ? [...programs.values()].some(program => !program.isReady()) : currentProgram?.isReady() === false;
  };
  return new Promise<void>(done => {
    const look = () => {
      for (let i = waiting.length - 1; i >= 0; i--) if (!building(waiting[i])) waiting.splice(i, 1);
      if (waiting.length && !renderer.getContext().isContextLost()) setTimeout(look, 10); else done();
    };
    // Without parallel compiling the first question would block: leave a breath first.
    setTimeout(look, 10);
  });
}

const UNSEEN_LAYER = 31, UNSEEN_A_FRAME = 2;
/**
 * Built is not yet drawn. An iPhone's graphics driver finishes a program only
 * when something is first drawn with it, in the middle of that frame, and so
 * do some Windows ones. So each stand-in is drawn once, a few to a frame, into
 * one pixel that the frame itself then paints over. Returns the step to run
 * before a frame; false when all are done.
 */
export function drawUnseen(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, proxies: THREE.Object3D[], target: THREE.WebGLRenderTarget | null, signal?: AbortSignal): () => boolean {
  const eye = new THREE.PerspectiveCamera(), group = new THREE.Group(), box = new THREE.Vector4();
  eye.layers.set(UNSEEN_LAYER); group.name = 'first-use-unseen';
  for (const proxy of proxies) proxy.traverse(object => { object.layers.set(UNSEEN_LAYER); object.frustumCulled = false; object.castShadow = false; });
  return () => {
    if (signal?.aborted || !proxies.length || renderer.getContext().isContextLost()) { proxies.length = 0; return false; }
    const { autoClear } = renderer, shadows = renderer.shadowMap.autoUpdate, refresh = renderer.shadowMap.needsUpdate, scissored = renderer.getScissorTest(), previous = renderer.getRenderTarget();
    group.add(...proxies.splice(0, UNSEEN_A_FRAME));
    // The same lights as the field, or it would be a different program.
    scene.traverse(object => { if ((object as THREE.Light).isLight) object.layers.enable(UNSEEN_LAYER); });
    camera.getWorldPosition(eye.position); group.position.copy(eye.position); group.position.z -= 5;
    scene.add(group);
    renderer.getScissor(box);
    try {
      renderer.autoClear = false; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(target);
      renderer.setScissor(0, 0, 1, 1); renderer.setScissorTest(true);
      renderer.render(scene, eye);
    } catch { proxies.length = 0; } finally {
      renderer.setScissor(box); renderer.setScissorTest(scissored); renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear; renderer.shadowMap.autoUpdate = shadows; renderer.shadowMap.needsUpdate = refresh;
      scene.remove(group); group.clear();
    }
    return proxies.length > 0;
  };
}

const defaultSchedule = (run: () => void): void => { setTimeout(run, 0); };

/**
 * Schedule a one-shot, detached shader prewarm. The initial synchronous
 * `compile()` work and proxy construction happen in the scheduled task, not
 * in the caller's frame. Missing APIs, unsupported contexts, rejections and
 * timeouts all resolve quietly and leave the normal lazy-compile path intact.
 */
export function startFirstUsePrewarm(options: FirstUsePrewarmOptions): FirstUsePrewarmHandle {
  let settle!: (outcome: PrewarmOutcome) => void;
  const promise = new Promise<PrewarmOutcome>((resolve) => { settle = resolve; });
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warmGroup: THREE.Group | undefined;
  const signal = options.signal;

  const cleanup = () => {
    if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
    signal?.removeEventListener('abort', onAbort);
    warmGroup?.clear();
    warmGroup = undefined;
  };
  const finish = (outcome: PrewarmOutcome) => {
    if (settled) return;
    settled = true;
    cleanup();
    settle(outcome);
  };
  function onAbort() { finish('cancelled'); }

  if (signal?.aborted) {
    settled = true;
    settle('cancelled');
    return { promise, cancel: () => {} };
  }
  signal?.addEventListener('abort', onAbort, { once: true });

  const run = () => {
    if (settled) return;
    if (signal?.aborted) { finish('cancelled'); return; }
    const renderer = options.renderer;
    if (!renderer || typeof renderer.compileAsync !== 'function') { finish('skipped'); return; }
    const context = renderer.getContext?.() as WebGLRenderingContext | undefined;
    if (context?.isContextLost?.()) { finish('skipped'); return; }

    const group = new THREE.Group();
    group.name = 'first-use-prewarm';
    const sources = typeof options.targets === 'function' ? options.targets() : options.targets;
    for (const target of sources ?? []) {
      if (!target) continue;
      const proxy = firstUseProxy(target);
      if (proxy) group.add(proxy);
    }
    if (group.children.length === 0) { finish('skipped'); return; }
    warmGroup = group;

    let previousTarget: THREE.WebGLRenderTarget | null = null;
    let boundTarget = false;
    try {
      if (options.renderTarget) {
        previousTarget = renderer.getRenderTarget();
        renderer.setRenderTarget(options.renderTarget);
        boundTarget = true;
      }
      let pending: Promise<unknown>;
      try {
        // compile() consumes the detached group synchronously before the
        // ready-polling promise is returned; the sources stay untouched.
        pending = compileReady(renderer, group, options.camera, options.scene);
      } finally {
        if (boundTarget) renderer.setRenderTarget(previousTarget);
      }
      if (!pending || typeof pending.then !== 'function') { finish('skipped'); return; }
      const timeoutMs = options.timeoutMs ?? 5000;
      if (timeoutMs > 0) timer = setTimeout(() => finish('timeout'), timeoutMs);
      pending.then(
        () => {
          if (!settled && options.beforeFrames) options.beforeFrames(drawUnseen(renderer, options.scene, options.camera, [...group.children], options.renderTarget ?? null, signal));
          finish('completed');
        },
        (error) => {
          if (!settled) options.onError?.(error);
          finish('failed');
        },
      );
    } catch (error) {
      if (boundTarget) {
        try { renderer.setRenderTarget(previousTarget); } catch { /* renderer already gone */ }
      }
      options.onError?.(error);
      finish('failed');
    }
  };

  const schedule = options.schedule ?? defaultSchedule;
  try { schedule(run); }
  catch (error) { options.onError?.(error); finish('failed'); }

  return {
    promise,
    cancel() { finish('cancelled'); },
  };
}
