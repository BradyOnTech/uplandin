import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileReady, drawUnseen, firstUseProxy, readyFirstPicture, standingFieldTargets, startFirstUsePrewarm, type FirstUsePrewarmOptions } from '../src/three/firstUsePrewarm';
import { BirdsSystem } from '../src/three/subsystems/birds';
import { GunSystem } from '../src/three/subsystems/gun';
import { ShotFx } from '../src/three/shotFx';
import { SpentHulls } from '../src/three/spentHulls';

type FakeRenderer = THREE.WebGLRenderer & {
  compileAsync: ReturnType<typeof vi.fn>;
  getRenderTarget: ReturnType<typeof vi.fn>;
  setRenderTarget: ReturnType<typeof vi.fn>;
  getContext: ReturnType<typeof vi.fn>;
};

function fakeRenderer(compile?: (group: THREE.Group) => Promise<unknown>) {
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    compileAsync: vi.fn((group: THREE.Group, _camera: THREE.Camera, _scene: THREE.Scene) => compile ? compile(group) : Promise.resolve()),
    getRenderTarget: vi.fn(() => target),
    setRenderTarget: vi.fn((next: THREE.WebGLRenderTarget | null) => { target = next; }),
    getContext: vi.fn((): { isContextLost(): boolean } => ({ isContextLost: () => false })),
  };
  return { renderer: renderer as unknown as FakeRenderer, state: renderer, current: () => target };
}

function deferred() {
  let task: (() => void) | undefined;
  return {
    schedule: (run: () => void) => { task = run; },
    run: () => { const next = task; task = undefined; next?.(); },
    pending: () => task !== undefined,
  };
}

function options(overrides: Partial<FirstUsePrewarmOptions> = {}): FirstUsePrewarmOptions {
  const { renderer } = fakeRenderer();
  return { renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(), targets: [], ...overrides };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('first-use shader prewarm', () => {
  it('waits for every way a material is drawn, and for none that has been thrown away', async () => {
    const twoFaced = new THREE.MeshBasicMaterial(), gone = new THREE.MeshBasicMaterial(); let back = false;
    const known = new Map<THREE.Material, unknown>([[twoFaced, { currentProgram: { isReady: () => true }, programs: new Map([['a', { isReady: () => back }], ['b', { isReady: () => true }]]) }], [gone, {}]]);
    const renderer = { compile: () => new Set([twoFaced, gone]), properties: { get: (m: THREE.Material) => known.get(m) }, getContext: () => ({ isContextLost: () => false }) };
    let done = false; const ready = compileReady(renderer as unknown as THREE.WebGLRenderer, new THREE.Group(), new THREE.PerspectiveCamera()).then(() => { done = true; });
    await new Promise(r => setTimeout(r, 60)); expect(done).toBe(false);
    back = true; await ready; expect(done).toBe(true);
  });
  it('draws each stand-in once into one pixel, a few to a frame, and leaves the renderer and the field as they were', () => {
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(), target = new THREE.WebGLRenderTarget(4, 4); scene.add(sun);
    const drawn: string[] = [], state = { autoClear: true, test: false, box: new THREE.Vector4(0, 0, 800, 400), target: null as THREE.WebGLRenderTarget | null };
    const renderer = { autoClear: true, shadowMap: { autoUpdate: false, needsUpdate: true }, getContext: () => ({ isContextLost: () => false }),
      getScissorTest: () => state.test, setScissorTest: (on: boolean) => { state.test = on; }, getScissor: (out: THREE.Vector4) => out.copy(state.box),
      setScissor: (x: THREE.Vector4 | number, y = 0, w = 0, h = 0) => { if (typeof x === 'number') state.box.set(x, y, w, h); else state.box.copy(x); },
      getRenderTarget: () => state.target, setRenderTarget: (next: THREE.WebGLRenderTarget | null) => { state.target = next; },
      render: (field: THREE.Scene, eye: THREE.Camera) => { expect(state.box.toArray()).toEqual([0, 0, 1, 1]); expect(state.test).toBe(true); expect(state.target).toBe(target); expect(sun.layers.test(eye.layers)).toBe(true);
        expect(renderer.shadowMap.needsUpdate).toBe(false);
        field.getObjectByName('first-use-unseen')!.children.forEach(o => { expect(o.layers.test(eye.layers)).toBe(true); drawn.push(o.name); }); } };
    const proxies = Array.from({ length: 5 }, (_, i) => Object.assign(new THREE.Mesh(), { name: `p${i}` }));
    const step = drawUnseen(renderer as unknown as THREE.WebGLRenderer, scene, new THREE.PerspectiveCamera(), proxies, target);
    let frames = 1; while (step()) frames++;
    expect(drawn).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']); expect(frames).toBe(3);
    expect(scene.children).toEqual([sun]); expect(state).toMatchObject({ test: false, target: null }); expect(state.box.z).toBe(800);
    expect(renderer.autoClear).toBe(true); expect(renderer.shadowMap.needsUpdate).toBe(true);
  });
  it('takes one object for each way the standing field draws a material, in view or not', () => {
    const scene = new THREE.Scene(), box = new THREE.BoxGeometry(), wood = new THREE.MeshPhongMaterial(), leaf = new THREE.MeshLambertMaterial();
    const near = new THREE.Mesh(box, wood), far = new THREE.Mesh(box, wood), many = new THREE.InstancedMesh(box, wood, 5000), hidden = new THREE.Mesh(box, leaf), dog = new THREE.SkinnedMesh(box, leaf);
    far.position.set(0, 0, 900); hidden.visible = false; scene.add(near, far, many, hidden, dog);
    // Hidden things too: they are only waiting to be walked up to.
    expect(standingFieldTargets(scene)).toEqual([near, many, hidden]);
    expect((firstUseProxy(many) as THREE.InstancedMesh).count).toBe(1);
  });

  it('readies the opening picture for the target it is drawn into, and never holds it up for good', async () => {
    const { renderer, state, current } = fakeRenderer(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), target = new THREE.WebGLRenderTarget(4, 4);
    let during: unknown; state.compileAsync.mockImplementation(() => { during = current(); return Promise.resolve(); });
    await readyFirstPicture(renderer, scene, camera, target);
    expect(during).toBe(target); expect(current()).toBeNull();
    state.compileAsync.mockImplementation(() => Promise.reject(new Error('lost'))); await readyFirstPicture(renderer, scene, camera, null);
    state.compileAsync.mockImplementation(() => new Promise(() => undefined)); await readyFirstPicture(renderer, scene, camera, null, 5);
    state.compileAsync.mockImplementation(() => { throw new Error('gone'); }); await readyFirstPicture(renderer, scene, camera, target); expect(current()).toBeNull();
  });

  it('defers one detached proxy compile, binds the HDR target only while compiling and leaves the live scene untouched', async () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    scene.add(sun);
    const material = new THREE.MeshLambertMaterial({ color: 0xaa8844 });
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'hidden-bird';
    scene.add(mesh);
    const pointsMaterial = new THREE.PointsMaterial({ size: .1 });
    const pointsGeometry = new THREE.BufferGeometry();
    pointsGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    const points = new THREE.Points(pointsGeometry, pointsMaterial);
    scene.add(points);
    const spriteMaterial = new THREE.SpriteMaterial();
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.center.set(.25, .75);
    scene.add(sprite);
    const instances = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial(), 3);
    instances.setColorAt(0, new THREE.Color(0xff0000));
    instances.count = 2;
    scene.add(instances);
    const childrenBefore = [...scene.children];
    const versionBefore = material.version;

    const { renderer, state, current } = fakeRenderer();
    const previous = new THREE.WebGLRenderTarget(8, 8);
    const hdr = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
    state.setRenderTarget(previous);
    let targetDuringCompile: THREE.WebGLRenderTarget | null | undefined;
    let captured: { group: THREE.Group; camera: THREE.Camera; scene: THREE.Scene } | undefined;
    let release!: () => void;
    state.compileAsync.mockImplementation((group: THREE.Group, cam: THREE.Camera, targetScene: THREE.Scene) => {
      targetDuringCompile = current();
      captured = { group, camera: cam, scene: targetScene };
      return new Promise<void>(resolve => { release = resolve; });
    });
    const schedule = deferred();
    const handle = startFirstUsePrewarm({
      renderer, camera, scene, targets: [mesh, points, sprite, instances, null, undefined],
      renderTarget: hdr, schedule: schedule.schedule, timeoutMs: 0,
    });

    // Nothing happens on the arrival/ready frame.
    expect(schedule.pending()).toBe(true);
    expect(state.compileAsync).not.toHaveBeenCalled();
    expect(scene.children).toEqual(childrenBefore);
    expect(mesh.parent).toBe(scene);
    expect(material.version).toBe(versionBefore);

    schedule.run();
    expect(state.compileAsync).toHaveBeenCalledOnce();
    expect(targetDuringCompile).toBe(hdr);
    expect(current()).toBe(previous);
    expect(captured!.camera).toBe(camera);
    expect(captured!.scene).toBe(scene);
    expect(captured!.group.parent).toBeNull();
    expect(captured!.group.children).toHaveLength(4);
    expect(scene.children).toEqual(childrenBefore);
    expect(mesh.parent).toBe(scene);
    expect(material.version).toBe(versionBefore);

    const [meshProxy, pointsProxy, spriteProxy, instancesProxy] = captured!.group.children as [
      THREE.Mesh, THREE.Points, THREE.Sprite, THREE.InstancedMesh,
    ];
    expect(meshProxy).not.toBe(mesh);
    expect(meshProxy.material).toBe(material);
    expect(meshProxy.geometry).toBe(geometry);
    expect(meshProxy.name).toBe('hidden-bird');
    expect(meshProxy.castShadow).toBe(mesh.castShadow);
    expect(pointsProxy.material).toBe(pointsMaterial);
    expect(pointsProxy.geometry).toBe(pointsGeometry);
    expect(spriteProxy.material).toBe(spriteMaterial);
    expect(spriteProxy.center.toArray()).toEqual([.25, .75]);
    expect(instancesProxy.geometry).toBe(instances.geometry);
    expect(instancesProxy.material).toBe(instances.material);
    expect(instancesProxy.instanceColor).toBe(instances.instanceColor);
    expect(instancesProxy.count).toBe(1);
    // Proxies stay alive only until compileAsync settles, then are released.
    expect(captured!.group.children).toHaveLength(4);
    release();
    await expect(handle.promise).resolves.toBe('completed');
    expect(captured!.group.children).toHaveLength(0);
    expect(scene.children).toEqual(childrenBefore);
    expect(current()).toBe(previous);
  });

  it('evaluates a lazy target provider only inside the scheduled task and contains provider errors', async () => {
    const { renderer, state } = fakeRenderer();
    const schedule = deferred();
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const provider = vi.fn(() => [mesh]);
    const handle = startFirstUsePrewarm({ renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: provider, schedule: schedule.schedule, timeoutMs: 0 });
    expect(provider).not.toHaveBeenCalled();
    expect(state.compileAsync).not.toHaveBeenCalled();
    schedule.run();
    expect(provider).toHaveBeenCalledOnce();
    expect(state.compileAsync).toHaveBeenCalledOnce();
    await expect(handle.promise).resolves.toBe('completed');

    const onError = vi.fn();
    const failing = fakeRenderer();
    await expect(startFirstUsePrewarm({ renderer: failing.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: () => { throw new Error('provider failed'); }, schedule: run => run(), onError }).promise).resolves.toBe('failed');
    expect(failing.state.compileAsync).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('compiles against the direct screen path when no render target is supplied', async () => {
    const { renderer, state } = fakeRenderer();
    const schedule = deferred();
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const handle = startFirstUsePrewarm({ renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], schedule: schedule.schedule, timeoutMs: 0 });
    expect(state.setRenderTarget).not.toHaveBeenCalled();
    schedule.run();
    expect(state.compileAsync).toHaveBeenCalledOnce();
    expect(state.setRenderTarget).not.toHaveBeenCalled();
    await expect(handle.promise).resolves.toBe('completed');
  });

  it('skips quietly without compileAsync, with a lost context or with no usable targets', async () => {
    const noApi = { getRenderTarget: vi.fn(() => null), setRenderTarget: vi.fn(), getContext: vi.fn(() => ({ isContextLost: () => false })) } as unknown as THREE.WebGLRenderer;
    expect(await startFirstUsePrewarm({ renderer: noApi, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [new THREE.Object3D()], schedule: run => run() }).promise).toBe('skipped');

    const lost = fakeRenderer();
    lost.state.getContext.mockReturnValue({ isContextLost: () => true });
    expect(await startFirstUsePrewarm({ renderer: lost.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [new THREE.Object3D()], schedule: run => run() }).promise).toBe('skipped');
    expect(lost.state.compileAsync).not.toHaveBeenCalled();

    const empty = fakeRenderer();
    expect(await startFirstUsePrewarm({ renderer: empty.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [null, undefined, new THREE.Object3D()], schedule: run => run() }).promise).toBe('skipped');
    expect(empty.state.compileAsync).not.toHaveBeenCalled();
  });

  it('contains synchronous throws and async rejections, restoring the target each time', async () => {
    const previous = new THREE.WebGLRenderTarget(4, 4);
    const hdr = new THREE.WebGLRenderTarget(8, 8);
    const onError = vi.fn();
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());

    const throwing = fakeRenderer();
    throwing.state.setRenderTarget(previous);
    throwing.state.compileAsync.mockImplementation(() => { throw new Error('compile exploded'); });
    const throwHandle = startFirstUsePrewarm({ renderer: throwing.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], renderTarget: hdr, schedule: run => run(), onError, timeoutMs: 0 });
    await expect(throwHandle.promise).resolves.toBe('failed');
    expect(throwing.current()).toBe(previous);
    expect(onError).toHaveBeenCalledOnce();

    const rejecting = fakeRenderer(() => Promise.reject(new Error('link rejected')));
    rejecting.state.setRenderTarget(previous);
    const rejectHandle = startFirstUsePrewarm({ renderer: rejecting.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], renderTarget: hdr, schedule: run => run(), onError, timeoutMs: 0 });
    await expect(rejectHandle.promise).resolves.toBe('failed');
    expect(rejecting.current()).toBe(previous);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('cancels before start, on cancel or abort while waiting, and times out without leaking rejections', async () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const scheduled = deferred();
    const earlyRenderer = fakeRenderer();
    const cancelledBefore = startFirstUsePrewarm({ renderer: earlyRenderer.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], schedule: scheduled.schedule });
    cancelledBefore.cancel();
    await expect(cancelledBefore.promise).resolves.toBe('cancelled');
    scheduled.run();
    expect(earlyRenderer.state.compileAsync).not.toHaveBeenCalled();

    let rejectPending!: (error: Error) => void;
    const pendingRenderer = fakeRenderer(() => new Promise<void>((_, reject) => { rejectPending = reject; }));
    const onError = vi.fn();
    const aborting = new AbortController();
    const waiting = startFirstUsePrewarm({ renderer: pendingRenderer.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], signal: aborting.signal, schedule: run => run(), onError, timeoutMs: 0 });
    aborting.abort();
    await expect(waiting.promise).resolves.toBe('cancelled');
    rejectPending(new Error('late failure'));
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();

    let rejectLate!: (error: Error) => void;
    const timedRenderer = fakeRenderer(() => new Promise<void>((_, reject) => { rejectLate = reject; }));
    const timed = startFirstUsePrewarm({ renderer: timedRenderer.renderer, camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(),
      targets: [mesh], schedule: run => run(), onError, timeoutMs: 5 });
    await expect(timed.promise).resolves.toBe('timeout');
    rejectLate(new Error('too late'));
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();

    const alreadyAborted = new AbortController(); alreadyAborted.abort();
    const skip = startFirstUsePrewarm({ ...options({ targets: [mesh], signal: alreadyAborted.signal, schedule: run => run() }) });
    await expect(skip.promise).resolves.toBe('cancelled');
  });

  it('exposes the real bird/eruption/shot/hit sources through detached proxies', () => {
    vi.stubGlobal('document', undefined);
    // Shot and hit objects: ShotFx (including its Sprite smoke), spent hulls and feather points.
    const shotFx = new ShotFx(new THREE.Scene(), new THREE.Group(), new THREE.Vector3());
    const fxTargets = shotFx.firstUsePrewarmTargets();
    expect(fxTargets).toHaveLength(5);
    expect(fxTargets.some(target => (target as THREE.Sprite).isSprite)).toBe(true);
    const props = fxTargets.map(firstUseProxy);
    expect(props.every(Boolean)).toBe(true);
    expect((props.find(proxy => (proxy as THREE.Sprite)!.isSprite) as THREE.Sprite).material)
      .toBe((fxTargets.find(target => (target as THREE.Sprite).isSprite) as THREE.Sprite).material);

    const hulls = new SpentHulls();
    const gun = Object.create(GunSystem.prototype) as GunSystem;
    const gunInternals = gun as unknown as { fx: ShotFx | null; hulls: SpentHulls | null };
    gunInternals.fx = shotFx; gunInternals.hulls = hulls;
    const gunTargets = gun.firstUsePrewarmTargets();
    expect(gunTargets).toHaveLength(6);
    expect(gunTargets).toContain(hulls.mesh);
    expect((firstUseProxy(hulls.mesh) as THREE.InstancedMesh).geometry).toBe(hulls.mesh.geometry);

    // Bird geometries: one shared material, unique geometry variants and hidden effect meshes.
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    body.morphAttributes.position = [new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)];
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const launchCover = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1), new THREE.MeshLambertMaterial());
    const chaff = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshLambertMaterial());
    const feathers = new THREE.Points(wing, new THREE.PointsMaterial());
    const loose = new THREE.Points(wing, new THREE.PointsMaterial());
    const birds = Object.create(BirdsSystem.prototype) as BirdsSystem & Record<string, unknown>;
    Object.assign(birds, {
      mat: material,
      speciesGeos: new Map([
        ['bobwhite', { body, wingL: wing, wingR: wing, tail: undefined, legs: undefined, legL: undefined, legR: undefined, shape: {}, spanM: 1 }],
        ['pheasant', { body, wingL: wing, wingR: wing, tail: wing, legs: undefined, legL: undefined, legR: undefined, shape: {}, spanM: 1 }],
      ]),
      launchCover: { mesh: launchCover }, eruption: { puffMesh: puff, chaffMesh: chaff },
      featherPoints: feathers, loose: { points: loose },
    });
    const birdTargets = birds.firstUsePrewarmTargets();
    // Two unique geometry variants, two species sharing them, five hidden effect meshes, and the sign on the ground.
    expect(birdTargets).toHaveLength(8);
    for (const target of birdTargets.slice(0, 2)) {
      const mesh = target as THREE.Mesh;
      expect(mesh.material).toBe(material);
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(false);
    }
    expect(new Set(birdTargets.slice(0, 2).map(target => (target as THREE.Mesh).geometry))).toEqual(new Set([body, wing]));
    expect((birdTargets[0] as THREE.Mesh).morphTargetInfluences).toHaveLength(1);
    expect(birdTargets).toContain(launchCover); expect(birdTargets).toContain(puff); expect(birdTargets).toContain(chaff);
    expect(birdTargets).toContain(feathers); expect(birdTargets).toContain(loose);
  });
});
