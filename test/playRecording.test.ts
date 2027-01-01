import { describe as group, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { layerDetail, memoryDetail, textureBytes } from '../src/three/sceneDetail';
import { loadDetail, noteTrouble, troubles } from '../src/three/troubleLog';
import { PlayRecorder, COLUMNS, FREEZE_COLUMNS, type PlaySample } from '../src/three/playRecorder';
import { clockText, recordingId } from '../src/three/playRecording';
import { keepReport, sendReport, sendWaitingReports, waitingReports } from '../src/three/playReports';
import worker, { KEPT_SECONDS, MOST_BYTES, type Env } from '../worker/index';
// @ts-expect-error A plain script without types.
import { describe as inWords } from '../scripts/recordings.mjs';

const sample = (over: Partial<PlaySample> = {}): PlaySample => ({ scale: 1, calls: 200, triangles: 150_000, geometries: 90, textures: 40, programs: 30, x: 0, z: 0, yaw: 0, pitch: 0, dogM: 12, dog: 'quartering', flushed: 0, downed: 0, ...over });
const shelf = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
};
const ID = '20270101T174205-1a2b3c4d';
vi.stubGlobal('location', { href: 'https://game.test/index3d.html' });

group('a recording of play', () => {
  it('writes a row for each second played, with where the time went', () => {
    const recorder = new PlayRecorder(() => sample());
    for (let i = 0; i <= 180; i++) recorder.frame(1000 / 60, 1, 2, 3);
    const report = recorder.report(), row = Object.fromEntries(COLUMNS.map((name, i) => [name, report.rows[0][i]]));
    expect(report.rows.length).toBeGreaterThanOrEqual(2);
    expect(row).toMatchObject({ worstMs: 17, fixedMs: 1, updateMs: 2, drawMs: 3, calls: 200, kTriangles: 150 });
    expect(report.fps).toBeCloseTo(60, 0);
    expect(report.freezeCount).toBe(0);
  });
  it('blames a freeze on the frame before it, whose work it waited for', () => {
    const recorder = new PlayRecorder(() => sample());
    recorder.frame(16, 1, 1, 1); recorder.frame(16, 2, 400, 5); recorder.frame(420, 1, 1, 1);
    const freeze = Object.fromEntries(FREEZE_COLUMNS.map((name, i) => [name, recorder.report().freezes[0][i]]));
    expect(freeze).toMatchObject({ ms: 420, fixedMs: 2, updateMs: 400, drawMs: 5 });
  });
  it('does not take a pause for a freeze', () => {
    const recorder = new PlayRecorder(() => sample());
    recorder.frame(16, 1, 1, 1); recorder.frame(16, 1, 1, 1);
    recorder.breakContinuity(); recorder.frame(9000, 1, 1, 1);
    expect(recorder.report()).toMatchObject({ freezeCount: 0, frames: 1 });
  });
  it('says which part of the game a freeze was spent in', () => {
    const now = vi.spyOn(performance, 'now'), recorder = new PlayRecorder(() => sample());
    let clock = 0; now.mockImplementation(() => clock);
    const systems = [{ id: 'grass', ms: 2 }, { id: 'birds', ms: 90 }];
    recorder.frame(16, 0, 0, 0);
    recorder.clock.each(systems, system => { clock += system.ms; }); recorder.frame(16, 0, 92, 1);
    recorder.frame(110, 0, 1, 1); now.mockRestore();
    const { freezes, systems: parts } = recorder.report();
    expect(freezes[0].slice(-2)).toEqual(['birds', 90]);
    expect(parts.map(([id, , worst]) => [id, worst])).toEqual([['birds', 90], ['grass', 2]]);
  });
  it('writes what the field is made of every ten seconds', () => {
    const recorder = new PlayRecorder(() => sample(), () => [['grass', 1, 2, 3, 4, 5]]);
    for (let i = 0; i < 25 * 62; i++) recorder.frame(16, 1, 1, 1);
    const { details, layers } = recorder.report();
    expect(details.map(detail => Math.round(detail.t))).toEqual([2, 12, 22]);
    expect(layers).toEqual(['grass']); expect(details[0].rows).toEqual([[0, 1, 2, 3, 4, 5]]);
  });
  it('notes what the dog and the birds did', () => {
    let now = sample();
    const recorder = new PlayRecorder(() => now), second = () => { for (let i = 0; i < 64; i++) recorder.frame(16, 1, 1, 1); };
    second(); now = sample({ dog: 'point' }); second(); now = sample({ dog: 'point', flushed: 2, downed: 1 }); second();
    expect(recorder.report().events.map(event => event.slice(1))).toEqual([['dog', 'quartering'], ['dog', 'point'], ['flush', '2'], ['downed', '1']]);
  });
  it('stays small enough to send after ten minutes of the worst play', () => {
    const lines = Array.from({ length: 70 }, (_, i) => [`Sharptail rooted sward number ${i} of them`, 12, 40, 81, 12_345, 1_234_567]);
    const recorder = new PlayRecorder(() => sample({ x: -123.4, z: 456.7 }), () => lines);
    for (let i = 0; i < 6000; i++) { recorder.frame(100, 11.1, 22.2, 33.3); recorder.note('dog', 'quartering'); }
    expect(JSON.stringify(recorder.report()).length).toBeLessThan(250_000);
  });
  it('names each recording by its time and a number nobody can guess', () => {
    expect(recordingId(new Date('2027-01-01T17:42:05.123Z'), 0x1a2b3c4d)).toBe(ID);
    expect(recordingId()).toMatch(/^\d{8}T\d{6}-[0-9a-f]{8}$/);
    expect(clockText(125.9)).toBe('2:05');
  });
});

group('what the field is made of', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 100); camera.updateMatrixWorld(true);
  const box = new THREE.BoxGeometry(), paint = new THREE.MeshBasicMaterial();
  const copies = (name: string, count: number, z: number) => { const mesh = new THREE.InstancedMesh(box, paint, count); mesh.name = name; for (let i = 0; i < count; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, 0, z)); return mesh; };
  it('counts a layer once over all its tiles, and only what is in view', () => {
    const scene = new THREE.Scene(), hidden = copies('Turf 3,-4', 9, -5); hidden.visible = false;
    scene.add(copies('Turf 1,2', 10, -5), copies('Turf 1,-2', 7, 50), hidden); scene.updateMatrixWorld(true);
    expect(layerDetail(scene, camera)).toEqual([['Turf # ×12', 1, 2, 3, 10, 120]]);
  });
  it('still lists a layer that never appeared', () => {
    const scene = new THREE.Scene(); scene.add(copies('Cattails', 0, -5)); scene.updateMatrixWorld(true);
    expect(layerDetail(scene, camera)).toEqual([['Cattails ×12', 0, 0, 1, 0, 0]]);
  });
  it('tells near grass from far by the triangles in each copy', () => {
    const scene = new THREE.Scene(), far = new THREE.InstancedMesh(new THREE.PlaneGeometry(), paint, 4); far.name = 'Turf 9,9'; far.frustumCulled = false;
    scene.add(copies('Turf 1,2', 2, -5), far); scene.updateMatrixWorld(true);
    expect(layerDetail(scene, camera).map(row => row[0])).toEqual(['Turf # ×12', 'Turf # ×2']);
  });
  it('adds up textures once each, packed or not', () => {
    const map = new THREE.DataTexture(new Uint8Array(4 * 256 * 256), 256, 256), scene = new THREE.Scene();
    scene.add(new THREE.Mesh(box, new THREE.MeshBasicMaterial({ map })), new THREE.Mesh(box, new THREE.MeshBasicMaterial({ map })));
    expect(memoryDetail(scene)).toMatchObject({ textures: 1, texturesMB: .3, geometries: 1, materials: 2 });
    expect(textureBytes(new THREE.CompressedTexture([{ data: new Uint8Array(1000), width: 32, height: 32 }], 32, 32, THREE.RGBA_ASTC_4x4_Format))).toBe(1000);
  });
  it('keeps warnings, but the same one only once', () => {
    noteTrouble('warn', 'no model', new Error('gone')); noteTrouble('warn', 'no model', new Error('gone'));
    expect(troubles().map(entry => entry.slice(1))).toEqual([['warn', 'no model Error: gone']]);
    for (let i = 0; i < 80; i++) noteTrouble('warn', String(i));
    expect(troubles()).toHaveLength(30); expect(troubles()[0][2]).toContain('no model'); expect(troubles()[29][2]).toBe('79');
  });
  it('names the files that would not load', () => {
    const entry = { duration: 20, transferSize: 0, decodedBodySize: 1048576 };
    expect(loadDetail([{ ...entry, name: 'https://game.test/assets/a/dog.glb?x', responseStatus: 404 }, { ...entry, name: 'https://game.test/b.js', responseStatus: 200 }]))
      .toMatchObject({ files: 2, MB: 2, failed: ['404 a/dog.glb'] });
  });
});

group('sending a recording', () => {
  const ok = () => Promise.resolve(new Response('{}')), down = () => Promise.reject(new Error('offline'));
  it('lets it go once the server has it', async () => {
    const storage = shelf();
    expect(await sendReport({ id: ID }, ok, storage)).toBe('sent');
    expect(waitingReports(storage)).toEqual([]);
  });
  it('keeps it with no signal and sends it next time', async () => {
    const storage = shelf();
    expect(await sendReport({ id: ID }, down, storage)).toBe('waiting');
    expect(await sendWaitingReports(down, storage)).toBe(0);
    expect(waitingReports(storage)).toEqual([ID]);
    expect(await sendWaitingReports(ok, storage)).toBe(1);
    expect(waitingReports(storage)).toEqual([]);
  });
  it('keeps it when the server is busy, but not when it is refused', async () => {
    const storage = shelf();
    expect(await sendReport({ id: ID }, () => Promise.resolve(new Response('', { status: 503 })), storage)).toBe('waiting');
    expect(await sendReport({ id: ID }, () => Promise.resolve(new Response('', { status: 413 })), storage)).toBe('refused');
    expect(waitingReports(storage)).toEqual([]);
  });
  it('says when it could be neither sent nor kept', async () => {
    expect(await sendReport({ id: ID }, down, null)).toBe('lost');
  });
  it('keeps only the newest few', () => {
    const storage = shelf();
    for (let i = 1; i <= 8; i++) keepReport({ id: `2027010${i}T000000-00000000` }, storage);
    expect(waitingReports(storage).map(id => id[7])).toEqual(['4', '5', '6', '7', '8']);
  });
});

group('the server', () => {
  const setUp = (allowed = true) => {
    const put = vi.fn(async () => undefined);
    const env = { RECORDINGS: { put }, RECORDING_LIMIT: { limit: async () => ({ success: allowed }) }, ASSETS: { fetch: async () => new Response('a file') } } as unknown as Env;
    const send = (body: string, origin = 'https://game.test', path = '/api/recordings') => worker.fetch(new Request(`https://game.test${path}`, { method: 'POST', body, headers: { origin } }), env);
    return { put, env, send };
  };
  const good = { schema: 'uplandin-recording-v1', id: ID, area: 'quail-fields', build: 'abc1234', ended: 'stopped', seconds: 61.2, fps: 59.8, rows: [] };
  it('keeps a good recording for ninety days', async () => {
    const { put, send } = setUp(), body = JSON.stringify(good);
    expect((await send(body)).status).toBe(200);
    expect(put).toHaveBeenCalledExactlyOnceWith(`recording:${ID}`, body, { expirationTtl: KEPT_SECONDS,
      metadata: { area: 'quail-fields', build: 'abc1234', ended: 'stopped', seconds: 61, fps: 59.8 } });
  });
  it('turns away anything else', async () => {
    const { put, send } = setUp();
    expect((await send(JSON.stringify(good), 'https://elsewhere.test')).status).toBe(403);
    expect((await send('not json')).status).toBe(400);
    expect((await send('null')).status).toBe(400);
    expect((await send(JSON.stringify({ ...good, id: '../other' }))).status).toBe(400);
    expect((await send(JSON.stringify({ ...good, pad: 'x'.repeat(MOST_BYTES) }))).status).toBe(413);
    expect((await setUp(false).send(JSON.stringify(good))).status).toBe(429);
    expect(put).not.toHaveBeenCalled();
  });
  it('cannot be read from, and leaves the game’s files alone', async () => {
    const { env } = setUp();
    expect((await worker.fetch(new Request('https://game.test/api/recordings'), env)).status).toBe(405);
    expect(await (await worker.fetch(new Request('https://game.test/'), env)).text()).toBe('a file');
  });
});

it('reads back in words', () => {
  const recorder = new PlayRecorder(() => sample());
  for (let i = 0; i < 1500; i++) recorder.frame(i === 700 ? 300 : 16, 1, 1, 1);
  const text = inWords({ id: ID, area: 'quail-fields', quality: 'lite', timeOfDay: 'morning', controls: 'touch', build: 'abc', ended: 'stopped', readyAtMs: 9000,
    device: { agent: 'phone', chip: 'Apple GPU', screen: { width: 852, height: 393, dpr: 3 }, picture: { width: 1, height: 1 }, installed: true }, ...recorder.report() });
  expect(text).toContain('1 freezes over 50 ms'); expect(text).toContain('Apple GPU'); expect(text).toContain('0:10');
});
