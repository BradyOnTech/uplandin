/**
 * A stretch of real play written down as numbers, for finding out why a field
 * runs slowly on a device nobody here can hold. Once a second of play: how
 * many pictures were drawn and where the time went. Every long freeze: when,
 * and what the game was doing just before it. And what the hunt was doing, so
 * a long walk with no birds shows as plainly as a stutter.
 *
 * No browser and no renderer in here, so it is tested against pretend frames.
 */
export interface PlaySample {
  /** Share of full sharpness, 0 to 1. */
  scale: number; calls: number; triangles: number;
  /** Held to a steady thirty frames a second (framePace.ts). */
  thirty?: boolean;
  geometries: number; textures: number; programs: number;
  x: number; z: number;
  /** Where the hunter looks, in degrees, and how far off the dog is (m). */
  yaw: number; pitch: number; dogM: number;
  dog: string; flushed: number; downed: number;
}
export const COLUMNS = ['t', 'frames', 'worstMs', 'fixedMs', 'updateMs', 'drawMs', 'scale', 'calls', 'kTriangles', 'geometries', 'textures', 'programs', 'x', 'z', 'yaw', 'pitch', 'dogM', 'thirty'] as const;
export const FREEZE_COLUMNS = ['t', 'ms', 'fixedMs', 'updateMs', 'drawMs', 'textures', 'programs', 'slowest', 'slowestMs'] as const;
/** Frames are counted by length, up to each of these (ms), then the rest. */
export const FRAME_EDGES = [9, 17.5, 20, 25, 34.5, 50, 75, 100, 250] as const;
/** A frame longer than this (ms) is written down by itself. */
export const FREEZE_MS = 50;
const MOST_ROWS = 900, MOST_FREEZES = 300, MOST_EVENTS = 400;
/** What the field is made of is written down this often (s). */
const DETAIL_EVERY = 10, MOST_DETAILS = 61;
const round = (value: number, places = 1) => Number(value.toFixed(places));

/** Time spent in each part of the game: birds, dog, grass and the rest. A
 * phone's clock may only tick in whole milliseconds, so one reading means
 * little; thousands average out. */
export class SystemClock {
  private readonly parts = new Map<string, { total: number; worst: number; frame: number }>();
  private frames = 0;
  each<T extends { id: string }>(systems: readonly T[], run: (system: T) => void): void {
    let from = performance.now();
    for (const system of systems) {
      run(system);
      const to = performance.now();
      let part = this.parts.get(system.id);
      if (!part) this.parts.set(system.id, part = { total: 0, worst: 0, frame: 0 });
      part.frame += to - from; from = to;
    }
  }
  /** Close a frame: the part that took longest in it. */
  close(): [string, number] {
    let slowest: [string, number] = ['', 0];
    this.frames++;
    for (const [id, part] of this.parts) {
      part.total += part.frame; part.worst = Math.max(part.worst, part.frame);
      if (part.frame > slowest[1]) slowest = [id, part.frame];
      part.frame = 0;
    }
    return slowest;
  }
  /** [part, mean ms a frame, worst ms], dearest first. */
  report(): [string, number, number][] {
    const frames = Math.max(1, this.frames);
    return [...this.parts].map(([id, part]) => [id, round(part.total / frames, 3), round(part.worst)] as [string, number, number])
      .filter(([, mean, worst]) => mean > .001 || worst >= 1).sort((a, b) => b[1] - a[1]);
  }
}

export class PlayRecorder {
  private readonly rows: number[][] = [];
  private readonly freezes: (number | string)[][] = [];
  private readonly layers: string[] = [];
  private readonly details: { t: number; tookMs: number; rows: number[][] }[] = [];
  private nextDetail = 2;
  readonly clock = new SystemClock();
  private readonly events: [number, string, string?][] = [];
  private readonly lengths = new Array<number>(FRAME_EDGES.length + 1).fill(0);
  private ms = 0; private frames = 0; private freezeCount = 0;
  // The second now being counted.
  private start = 0; private count = 0; private worst = 0; private fixed = 0; private update = 0; private draw = 0;
  // The last frame's own work. The wait before this frame was spent on it.
  private before = [0, 0, 0];
  private slowest: [string, number] = ['', 0];
  private joined = false;
  private last: Pick<PlaySample, 'dog' | 'flushed' | 'downed'> | null = null;

  /** `detail` is one line a layer: its name, then counts (sceneDetail.ts). */
  constructor(private readonly sample: () => PlaySample, private readonly detail?: () => (string | number)[][]) {}

  get seconds(): number { return this.ms / 1000; }
  get fps(): number { return this.ms ? round(this.frames * 1000 / this.ms) : 0; }

  /** One frame: the time since the last one began, and its own work (ms). */
  frame(elapsed: number, fixed: number, update: number, draw: number): void {
    const before = this.before, slowest = this.slowest;
    this.before = [fixed, update, draw]; this.slowest = this.clock.close();
    // The first frame after a pause follows nothing.
    if (!this.joined) { this.joined = true; return; }
    if (!(elapsed > 0)) return;
    this.ms += elapsed; this.frames++; this.count++;
    this.worst = Math.max(this.worst, elapsed);
    this.fixed += fixed; this.update += update; this.draw += draw;
    const edge = FRAME_EDGES.findIndex(most => elapsed <= most);
    this.lengths[edge < 0 ? FRAME_EDGES.length : edge]++;
    if (elapsed > FREEZE_MS && ++this.freezeCount <= MOST_FREEZES) {
      const { textures, programs } = this.sample();
      this.freezes.push([round(this.seconds), Math.round(elapsed), ...before.map(part => round(part)), textures, programs, slowest[0], round(slowest[1])]);
    }
    if (this.ms - this.start >= 1000) this.closeRow();
  }

  private closeRow(): void {
    const now = this.sample(), each = Math.max(1, this.count);
    if (this.rows.length < MOST_ROWS) {
      this.rows.push([round(this.seconds), this.count, Math.round(this.worst), round(this.fixed / each), round(this.update / each), round(this.draw / each),
        round(now.scale, 2), now.calls, Math.round(now.triangles / 1000), now.geometries, now.textures, now.programs, round(now.x), round(now.z), Math.round(now.yaw), Math.round(now.pitch), Math.round(now.dogM), now.thirty ? 1 : 0]);
    }
    if (now.dog !== this.last?.dog) this.note('dog', now.dog);
    if (this.last && now.flushed > this.last.flushed) this.note('flush', String(now.flushed));
    if (this.last && now.downed > this.last.downed) this.note('downed', String(now.downed));
    this.last = { dog: now.dog, flushed: now.flushed, downed: now.downed };
    if (this.seconds >= this.nextDetail) { this.nextDetail = this.seconds + DETAIL_EVERY; this.writeDetail(); }
    this.start = this.ms; this.count = this.worst = this.fixed = this.update = this.draw = 0;
  }

  /** Names are written once, and each later line points at its name. */
  writeDetail(): void {
    if (!this.detail || this.details.length >= MOST_DETAILS) return;
    const from = performance.now(), lines = this.detail(), tookMs = round(performance.now() - from);
    this.details.push({ t: round(this.seconds), tookMs, rows: lines.map(([name, ...counts]) => {
      let index = this.layers.indexOf(String(name));
      if (index < 0) index = this.layers.push(String(name)) - 1;
      return [index, ...counts as number[]];
    }) });
  }

  /** Something worth a line of its own. */
  note(kind: string, detail?: string): void {
    if (this.events.length < MOST_EVENTS) this.events.push(detail === undefined ? [round(this.seconds), kind] : [round(this.seconds), kind, detail.slice(0, 200)]);
  }

  /** A pause: the next frame does not follow the last. */
  breakContinuity(): void { this.joined = false; }

  report() {
    return {
      seconds: round(this.seconds), frames: this.frames, fps: this.fps,
      frameLengths: { upToMs: [...FRAME_EDGES], counts: [...this.lengths] },
      columns: COLUMNS, rows: this.rows,
      freezeCount: this.freezeCount, freezeColumns: FREEZE_COLUMNS, freezes: this.freezes,
      events: this.events,
      systems: this.clock.report(), layers: this.layers, details: this.details,
    };
  }
}
