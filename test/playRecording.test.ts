import { describe as group, expect, it, vi } from 'vitest';
import { PlayRecorder, COLUMNS, FREEZE_COLUMNS, type PlaySample } from '../src/three/playRecorder';
import { clockText, recordingId } from '../src/three/playRecording';
import { keepReport, sendReport, sendWaitingReports, waitingReports } from '../src/three/playReports';
import worker, { KEPT_SECONDS, MOST_BYTES, type Env } from '../worker/index';
// @ts-expect-error A plain script without types.
import { describe as inWords } from '../scripts/recordings.mjs';

const sample = (over: Partial<PlaySample> = {}): PlaySample => ({ scale: 1, calls: 200, triangles: 150_000, geometries: 90, textures: 40, programs: 30, x: 0, z: 0, dog: 'quartering', flushed: 0, downed: 0, ...over });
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
  it('notes what the dog and the birds did', () => {
    let now = sample();
    const recorder = new PlayRecorder(() => now), second = () => { for (let i = 0; i < 64; i++) recorder.frame(16, 1, 1, 1); };
    second(); now = sample({ dog: 'point' }); second(); now = sample({ dog: 'point', flushed: 2, downed: 1 }); second();
    expect(recorder.report().events.map(event => event.slice(1))).toEqual([['dog', 'quartering'], ['dog', 'point'], ['flush', '2'], ['downed', '1']]);
  });
  it('stays small enough to send after ten minutes of the worst play', () => {
    const recorder = new PlayRecorder(() => sample({ x: -123.4, z: 456.7 }));
    for (let i = 0; i < 6000; i++) { recorder.frame(100, 11.1, 22.2, 33.3); recorder.note('dog', 'quartering'); }
    expect(JSON.stringify(recorder.report()).length).toBeLessThan(MOST_BYTES / 2);
  });
  it('names each recording by its time and a number nobody can guess', () => {
    expect(recordingId(new Date('2027-01-01T17:42:05.123Z'), 0x1a2b3c4d)).toBe(ID);
    expect(recordingId()).toMatch(/^\d{8}T\d{6}-[0-9a-f]{8}$/);
    expect(clockText(125.9)).toBe('2:05');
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
