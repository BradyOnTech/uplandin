import type { Engine } from './engine';
import { PlayRecorder, type PlaySample } from './playRecorder';
import { keepReport, sendReport, sendWaitingReports } from './playReports';
import { thisBuild } from './gameVersion';
import { usesTouchControls } from './inputMode';
import { graphicsLimits, LAYER_COLUMNS, layerDetail, memoryDetail } from './sceneDetail';
import { loadDetail, troubles } from './troubleLog';
import { runSpeedTest, type SpeedTestPart, type Timing } from './speedTest';

/**
 * Record performance, in the pause menu: starts a PlayRecorder, shows that it is
 * running, and sends what it wrote when the player stops, the hunt ends or
 * ten minutes are up. A copy is put by every so often, so a phone that shuts
 * the game down part way still tells us what led up to it.
 */
const MOST_SECONDS = 600;
const PUT_BY_MS = 15_000;
/** A picture at the start, at the first few pauses and at the end. */
const MOST_PICTURES = 6, PICTURE_WIDTH = 720;
type Ended = 'speed test' | 'unfinished' | 'stopped' | 'hunt finished' | 'time up';

/** 20270101T174205-1a2b3c4d: in order of time, and not to be guessed. */
export function recordingId(now = new Date(), random = crypto.getRandomValues(new Uint32Array(1))[0]): string {
  return `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}-${random.toString(16).padStart(8, '0')}`;
}

export const clockText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface RecordingHost {
  engine: Engine;
  /** What the hunt is doing now; the picture's own numbers are added here. */
  hunt: () => Pick<PlaySample, 'dog' | 'dogM' | 'flushed' | 'downed'>;
  /** Where and how this hunt is being played. */
  about: () => { area: string } & Record<string, unknown>;
  /** Close the menu and play on. */
  play: () => void;
  /** The speed test opens this hunt again part way: not for a hunt that counts. */
  restarts: boolean;
  /** Stand the hunter here, looking this way (degrees). */
  stand: (x: number, z: number, yaw: number, pitch: number) => void;
}

/** Between the speed test's parts, for this window only: where to stand, or that it is done. */
const SPEED_KEY = 'uplandin.speed-test.v1';
interface SpeedStop { stand?: [number, number, number, number]; said?: string }
function speedStop(): SpeedStop | null {
  try { return JSON.parse(sessionStorage.getItem(SPEED_KEY) ?? 'null') as SpeedStop | null; } catch { return null; }
}
/** The page is opening for the speed test's second part, without edge smoothing. */
export const speedTestWaiting = (): boolean => !!speedStop()?.stand;

export function mountPlayRecording({ engine, hunt, about, play, restarts, stand }: RecordingHost): void {
  const button = document.getElementById('performance-record') as HTMLButtonElement | null;
  if (!button) return;
  const { renderer, camera, events, scene } = engine.ctx;
  let now: { id: string; recorder: PlayRecorder; head: Record<string, unknown>; timers: number[]; pictures: [number, string][]; memory: unknown[] } | null = null;
  let noteTimer = 0;

  const badge = document.createElement('button');
  badge.type = 'button'; badge.id = 'recording-badge'; badge.hidden = true;
  document.body.append(badge);
  const note = document.createElement('p');
  note.id = 'recording-note'; note.hidden = true; note.setAttribute('role', 'status');
  document.body.append(note);
  const say = (text: string) => {
    clearTimeout(noteTimer); note.textContent = text; note.hidden = false;
    noteTimer = window.setTimeout(() => { note.hidden = true; }, 6000);
  };
  const label = () => { button.textContent = now ? 'Stop recording' : 'Record performance'; };

  const sample = (): PlaySample => {
    const { info } = renderer, picture = engine.picture3d();
    return { scale: picture.scale, thirty: picture.thirty, calls: picture.calls, triangles: picture.triangles, geometries: info.memory.geometries, textures: info.memory.textures,
      programs: info.programs?.length ?? 0, x: camera.position.x, z: camera.position.z,
      yaw: camera.rotation.y * 180 / Math.PI, pitch: camera.rotation.x * 180 / Math.PI, ...hunt() };
  };
  /** Small, and only ever taken while the game is standing still: drawing and
   * packing a picture would be a stutter of its own. */
  const still = () => {
    if (!now || document.hidden || renderer.getContext().isContextLost()) return;
    now.memory.push({ t: Math.round(now.recorder.seconds), ...memoryDetail(scene, renderer) });
    if (now.memory.length > 3) now.memory.splice(1, 1);
    // The last place is kept for the end.
    if (now.pictures.length >= MOST_PICTURES) return;
    engine.renderOnce();
    const { domElement } = renderer, page = document.createElement('canvas');
    page.width = Math.min(PICTURE_WIDTH, domElement.width); page.height = Math.round(page.width * domElement.height / Math.max(1, domElement.width));
    page.getContext('2d')?.drawImage(domElement, 0, 0, page.width, page.height);
    now.pictures.push([Number(now.recorder.seconds.toFixed(1)), page.toDataURL('image/jpeg', .6)]);
  };
  const report = (ended: Ended, whole = false) => ({ ...now!.head, id: now!.id, ended, ...now!.recorder.report(), layerColumns: LAYER_COLUMNS,
    memory: now!.memory, loading: loadDetail(), troubles: troubles(), pictures: whole ? now!.pictures : [] });
  const putBy = () => { if (now) keepReport(report('unfinished')); };

  const head = () => {
    const gl = renderer.getContext(), named = gl.getExtension('WEBGL_debug_renderer_info');
    return {
        schema: 'uplandin-recording-v1', startedAt: new Date().toISOString(), build: thisBuild().commit, ...about(),
        device: {
          agent: navigator.userAgent, chip: String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''),
          cores: navigator.hardwareConcurrency ?? null, touchPoints: navigator.maxTouchPoints ?? null,
          screen: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, picture: engine.picture3d(),
          installed: matchMedia('(display-mode: standalone)').matches, graphics: graphicsLimits(renderer),
        },
        // Loading, in ms since the page was opened.
        readyAtMs: Math.round(engine.telemetry().loading.systemsReadySinceNavigationMs ?? 0),
    };
  };

  const start = () => {
    const recorder = new PlayRecorder(sample, () => layerDetail(scene, camera));
    now = {
      id: recordingId(), recorder, pictures: [], memory: [], head: head(),
      timers: [window.setInterval(putBy, PUT_BY_MS), window.setInterval(() => {
        if (!now) return;
        badge.textContent = `${clockText(now.recorder.seconds)} · ${usesTouchControls() ? 'Stop' : 'Recording'}`;
        if (now.recorder.seconds >= MOST_SECONDS) void stop('time up');
      }, 500)],
    };
    still();
    engine.clock = recorder.clock;
    engine.onFrame = (elapsed, fixed, update, draw) => recorder.frame(elapsed, fixed, update, draw);
    badge.textContent = `0:00 · ${usesTouchControls() ? 'Stop' : 'Recording'}`; badge.setAttribute('aria-label', 'Stop recording and send it');
    badge.hidden = false; label();
    say('Recording. If something looks wrong, pause on it: that takes a picture. When you stop, how the game ran, pictures of the field and your type of device are sent. No name.');
  };

  const stop = async (ended: Ended): Promise<void> => {
    if (!now) return;
    engine.onFrame = null; engine.clock = null;
    now.timers.forEach(timer => clearInterval(timer));
    now.recorder.writeDetail(); still();
    const finished = report(ended, true);
    now = null;
    badge.hidden = true; label();
    say('Sending the recording…');
    let outcome = await sendReport(finished);
    // Too big to keep with its pictures: the numbers matter more.
    if (outcome === 'lost' && keepReport({ ...finished, pictures: [] })) outcome = 'waiting';
    say(outcome === 'sent' ? 'Recording sent. Thank you.'
      : outcome === 'waiting' ? 'No connection. The recording will go the next time you open the game.'
      : 'The recording could not be sent.');
  };

  const speed = document.getElementById('performance-speed') as HTMLButtonElement | null;
  let testing = false;
  /** Part one, then the page again without edge smoothing, then back as it was. */
  const speedTest = async (part: SpeedTestPart, from?: SpeedStop['stand']) => {
    if (now || testing) return;
    testing = true; if (speed) speed.disabled = true; button.disabled = true;
    play();
    const { position, rotation } = camera, degrees = 180 / Math.PI;
    if (from) { await new Promise(done => setTimeout(done, 1200)); document.querySelector<HTMLButtonElement>('#hunt-arrival button')?.click(); await new Promise(done => setTimeout(done, 400)); stand(...from); await new Promise(done => setTimeout(done, 1500)); }
    const at: NonNullable<SpeedStop['stand']> = [position.x, position.z, rotation.y * degrees, rotation.x * degrees];
    // Nobody touches the screen for a minute and a half, and a phone would lock itself.
    const awake = await navigator.wakeLock?.request('screen').catch(() => null);
    badge.hidden = false; say('Speed test. Hold still for a minute and a half: the picture will flicker as parts of it are switched off.');
    const first = head(), layers = layerDetail(scene, camera);
    let left = false; const leave = () => { left = true; };
    events.addEventListener('pause', leave);
    const timings: Timing[] = await runSpeedTest(engine, part, share => {
      badge.textContent = `Testing ${Math.round((part === 1 ? share * .82 : .82 + share * .18) * 100)}%`;
    }, () => left);
    events.removeEventListener('pause', leave); void awake?.release().catch(() => undefined); badge.hidden = true; testing = false; if (speed) speed.disabled = false; button.disabled = false;
    if (left) { say('Speed test stopped.'); return; }
    const outcome = await sendReport({ ...first, id: recordingId(), ended: 'speed test', part, smoothEdges: part === 1, stood: at, timings, rows: [], seconds: timings.at(-1)?.[1] ?? 0,
      fps: Number((1000 / (timings[0]?.[3] || 1000)).toFixed(1)), layerColumns: LAYER_COLUMNS, layers, memory: [memoryDetail(scene, renderer)], troubles: troubles() } as { id: string });
    const next: SpeedStop = part === 1 ? { stand: at } : { said: outcome === 'sent' ? 'Speed test sent. Thank you.' : 'Speed test done. It will be sent when there is a connection.' };
    try { sessionStorage.setItem(SPEED_KEY, JSON.stringify(next)); } catch { say(next.said ?? 'Speed test sent. Thank you.'); return; }
    location.reload();
  };
  const stopAt = speedStop();
  try { sessionStorage.removeItem(SPEED_KEY); } catch { /* Nothing was kept. */ }
  if (stopAt?.said) say(stopAt.said);
  else if (stopAt?.stand) void speedTest(2, stopAt.stand);
  if (speed) { speed.hidden = !restarts; speed.addEventListener('click', () => void speedTest(1)); }

  button.addEventListener('click', () => { if (now) void stop('stopped'); else { start(); play(); } });
  badge.addEventListener('click', () => void stop('stopped'));
  events.addEventListener('pause', event => {
    if (!now) return;
    now.recorder.breakContinuity();
    const paused = (event as CustomEvent<boolean>).detail;
    now.recorder.note(paused ? 'pause' : 'resume');
    if (paused && now.pictures.length < MOST_PICTURES - 1) still();
    putBy();
  });
  events.addEventListener('hunt-complete', () => void stop('hunt finished'));
  renderer.domElement.addEventListener('webglcontextlost', () => { now?.recorder.note('graphics lost'); putBy(); });
  window.addEventListener('pagehide', () => { now?.recorder.note('page closed'); putBy(); });
  label(); button.hidden = false;
  // One from before, made with no signal or cut short.
  void sendWaitingReports();
}
