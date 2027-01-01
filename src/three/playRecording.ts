import type { Engine } from './engine';
import { PlayRecorder, type PlaySample } from './playRecorder';
import { keepReport, sendReport, sendWaitingReports } from './playReports';
import { thisBuild } from './gameVersion';
import { usesTouchControls } from './inputMode';

/**
 * Record performance, in the pause menu: starts a PlayRecorder, shows that it is
 * running, and sends what it wrote when the player stops, the hunt ends or
 * ten minutes are up. A copy is put by every so often, so a phone that shuts
 * the game down part way still tells us what led up to it.
 */
const MOST_SECONDS = 600;
const PUT_BY_MS = 15_000;
type Ended = 'unfinished' | 'stopped' | 'hunt finished' | 'time up';

/** 20270101T174205-1a2b3c4d: in order of time, and not to be guessed. */
export function recordingId(now = new Date(), random = crypto.getRandomValues(new Uint32Array(1))[0]): string {
  return `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}-${random.toString(16).padStart(8, '0')}`;
}

export const clockText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface RecordingHost {
  engine: Engine;
  /** What the hunt is doing now; the picture's own numbers are added here. */
  hunt: () => Pick<PlaySample, 'dog' | 'flushed' | 'downed'>;
  /** Where and how this hunt is being played. */
  about: () => { area: string } & Record<string, unknown>;
  /** Close the menu and play on. */
  play: () => void;
}

export function mountPlayRecording({ engine, hunt, about, play }: RecordingHost): void {
  const button = document.getElementById('performance-record') as HTMLButtonElement | null;
  if (!button) return;
  const { renderer, camera, events } = engine.ctx;
  let now: { id: string; recorder: PlayRecorder; head: Record<string, unknown>; timers: number[] } | null = null;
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
    return { scale: picture.scale, calls: picture.calls, triangles: picture.triangles, geometries: info.memory.geometries, textures: info.memory.textures,
      programs: info.programs?.length ?? 0, x: camera.position.x, z: camera.position.z, ...hunt() };
  };
  const report = (ended: Ended) => ({ ...now!.head, id: now!.id, ended, ...now!.recorder.report() });
  const putBy = () => { if (now) keepReport(report('unfinished')); };

  const start = () => {
    const gl = renderer.getContext(), named = gl.getExtension('WEBGL_debug_renderer_info');
    const recorder = new PlayRecorder(sample);
    now = {
      id: recordingId(), recorder,
      head: {
        schema: 'uplandin-recording-v1', startedAt: new Date().toISOString(), build: thisBuild().commit, ...about(),
        device: {
          agent: navigator.userAgent, chip: String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''),
          cores: navigator.hardwareConcurrency ?? null, touchPoints: navigator.maxTouchPoints ?? null,
          screen: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, picture: engine.picture3d(),
          installed: matchMedia('(display-mode: standalone)').matches,
        },
        // Loading, in ms since the page was opened.
        readyAtMs: Math.round(performance.now()),
      },
      timers: [window.setInterval(putBy, PUT_BY_MS), window.setInterval(() => {
        if (!now) return;
        badge.textContent = `${clockText(now.recorder.seconds)} · ${usesTouchControls() ? 'Stop' : 'Recording'}`;
        if (now.recorder.seconds >= MOST_SECONDS) void stop('time up');
      }, 500)],
    };
    engine.onFrame = (elapsed, fixed, update, draw) => recorder.frame(elapsed, fixed, update, draw);
    badge.textContent = `0:00 · ${usesTouchControls() ? 'Stop' : 'Recording'}`; badge.setAttribute('aria-label', 'Stop recording and send it');
    badge.hidden = false; label();
    say('Recording. Play as usual. When it stops, frame times, what the hunt was doing and your type of device are sent. No name.');
  };

  const stop = async (ended: Ended): Promise<void> => {
    if (!now) return;
    const finished = report(ended);
    now.timers.forEach(timer => clearInterval(timer));
    now = null; engine.onFrame = null;
    badge.hidden = true; label();
    say('Sending the recording…');
    const outcome = await sendReport(finished);
    say(outcome === 'sent' ? 'Recording sent. Thank you.'
      : outcome === 'waiting' ? 'No connection. The recording will go the next time you open the game.'
      : 'The recording could not be sent.');
  };

  button.addEventListener('click', () => { if (now) void stop('stopped'); else { start(); play(); } });
  badge.addEventListener('click', () => void stop('stopped'));
  events.addEventListener('pause', event => {
    if (!now) return;
    now.recorder.breakContinuity();
    now.recorder.note((event as CustomEvent<boolean>).detail ? 'pause' : 'resume');
    putBy();
  });
  events.addEventListener('hunt-complete', () => void stop('hunt finished'));
  renderer.domElement.addEventListener('webglcontextlost', () => { now?.recorder.note('graphics lost'); putBy(); });
  window.addEventListener('error', event => now?.recorder.note('error', event.message));
  window.addEventListener('pagehide', () => { now?.recorder.note('page closed'); putBy(); });
  label(); button.hidden = false;
  // One from before, made with no signal or cut short.
  void sendWaitingReports();
}
