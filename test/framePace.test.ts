import { describe, expect, it } from 'vitest';
import { FrameCap, FrameQueue, keepsItsOwnQueue, PHONE_START, ResolutionGovernor, SCALE_STEPS } from '../src/three/framePace';

/** Play `seconds` on a pretend phone; `cost` is a frame's time (ms) at a scale. */
function play(governor: ResolutionGovernor, seconds: number, cost: (scale: number, at: number) => number) {
  let at = 0, frames = 0, changes = 0;
  while (at < seconds * 1000) {
    const ms = Math.max(1000 / (governor.thirty ? 30 : 60), cost(governor.scale, at / 1000));
    at += ms; frames++;
    if (governor.record(ms) !== null) changes++;
  }
  return { fps: frames / seconds, changes, scale: governor.scale };
}
const pixels = (fixed: number, fill: number) => (scale: number) => fixed + fill * scale * scale;
const floor = SCALE_STEPS[SCALE_STEPS.length - 1];

describe('resolution governor', () => {
  it('leaves a phone that keeps up at full sharpness', () => {
    expect(play(new ResolutionGovernor(), 300, pixels(5, 9))).toMatchObject({ scale: 1, changes: 0 });
  });
  it('gives a slower phone just enough to reach sixty, then rarely moves', () => {
    const governor = new ResolutionGovernor(), before = 1000 / 24;
    play(governor, 20, pixels(6, 18));
    expect(governor.scale).toBeLessThan(1); expect(governor.scale).toBeGreaterThan(floor);
    const later = play(governor, 300, pixels(6, 18));
    // At .8 this phone takes 17.5 ms a frame: 57 a second is all it has.
    expect(later.fps).toBeGreaterThan(56); expect(later.fps).toBeGreaterThan(before); expect(later.changes).toBeLessThan(14);
  });
  it('keeps the floor on a phone that is still late there, if it bought frames', () => {
    const governor = new ResolutionGovernor(); play(governor, 30, pixels(10, 40));
    expect(governor.scale).toBe(floor);
  });
  it('does not blur the picture for a phone held at thirty, or short of processor', () => {
    for (const cost of [() => 1000 / 30, pixels(27, .5)]) {
      const governor = new ResolutionGovernor(); play(governor, 30, cost);
      expect(governor.scale).toBe(1);
      let soft = 0, at = 0; // and seldom goes back to check
      while (at < 600_000) { const ms = cost(governor.scale); at += ms; governor.record(ms); if (governor.scale < 1) soft += ms; }
      expect(soft / at).toBeLessThan(.1);
    }
  });
  it('starts a phone softer, and sharpens it within half a minute if it has the room', () => {
    const governor = new ResolutionGovernor(PHONE_START); expect(governor.scale).toBe(.8);
    play(governor, 32, pixels(5, 9)); expect(governor.scale).toBe(1);
  });
  it('sharpens a phone held at thirty by low-power mode, and eases one that is truly slow', () => {
    const held = new ResolutionGovernor(PHONE_START); play(held, 30, () => 1000 / 30); expect(held.scale).toBe(1);
    const slow = new ResolutionGovernor(PHONE_START); play(slow, 30, pixels(10, 40)); expect(slow.scale).toBeLessThanOrEqual(.8);
    expect(slow.thirty).toBe(true); expect(held.thirty).toBe(false);
  });
  it('holds a phone that wears out to a steady thirty, and seldom asks it for sixty again', () => {
    // As the iPhone 15 of January 2027: quick for half a minute of flat-out work, then a third as quick until it gets a rest.
    const governor = new ResolutionGovernor(PHONE_START); let tired = 0, at = 0, uneven = 0, sixties = 0;
    while (at < 600_000) {
      const work = (6 + 21 * governor.scale ** 2) * (tired > 26_000 ? 1.8 : 1), ms = Math.max(1000 / (governor.thirty ? 30 : 60), work);
      tired = work > ms * .8 ? Math.min(30_000, tired + ms) : Math.max(0, tired - ms * 10);
      at += ms; const was = governor.thirty; governor.record(ms);
      if (at > 60_000) { if (ms > 36) uneven += ms; if (was && !governor.thirty) sixties++; }
    }
    expect(uneven / at).toBeLessThan(.03); expect(sixties).toBeLessThan(7);
  });
  it('never gives a slow phone full sharpness, whatever a softer picture did for it', () => {
    const governor = new ResolutionGovernor(PHONE_START); let most = 0;
    for (let at = 0; at < 120_000; at += 21) { governor.record(21); most = Math.max(most, governor.scale); }
    expect(most).toBe(.8); expect(governor.thirty).toBe(false);
  });
  it('gives sixty back to a phone that has cooled, and never holds a computer to thirty', () => {
    const governor = new ResolutionGovernor(PHONE_START);
    play(governor, 60, pixels(12, 40)); expect(governor.thirty).toBe(true);
    expect(play(governor, 300, pixels(4, 8)).fps).toBeGreaterThan(50); expect(governor.thirty).toBe(false);
    const computer = new ResolutionGovernor(); play(computer, 60, pixels(20, 130)); expect(computer.thirty).toBe(false);
  });
  it('follows a phone down as it heats and back up as it cools', () => {
    const governor = new ResolutionGovernor();
    play(governor, 60, pixels(6, 9)); expect(governor.scale).toBe(1);
    play(governor, 30, pixels(8, 16)); expect(governor.scale).toBeLessThan(1);
    play(governor, 240, pixels(5, 8)); expect(governor.scale).toBe(1);
  });
  it('helps a machine so slow that every frame looks like a hitch', () => {
    const governor = new ResolutionGovernor(); play(governor, 60, pixels(20, 130));
    expect(governor.scale).toBe(floor);
  });
  it('eases a chip that freezes again and again between perfect frames, but not for one freeze', () => {
    const smooth = (governor: ResolutionGovernor, seconds: number) => { for (let i = 0; i < seconds * 60; i++) governor.record(1000 / 60); };
    const once = new ResolutionGovernor(); smooth(once, 5); once.record(200); smooth(once, 20); once.record(200); smooth(once, 20);
    expect(once.scale).toBe(1);
    const often = new ResolutionGovernor(); smooth(often, 5);
    for (let i = 0; i < 3; i++) { often.record(180); smooth(often, 2); }
    expect(often.scale).toBeLessThan(1);
  });
  it('ignores loading hitches and a pause', () => {
    const governor = new ResolutionGovernor();
    for (let i = 0; i < 40; i++) { for (let k = 0; k < 60; k++) governor.record(1000 / 60); governor.record(900); governor.breakContinuity(); }
    expect(governor.scale).toBe(1);
  });
});

describe('frame queue', () => {
  /** A browser that takes a frame every refresh, and a chip that needs `cost` for each. */
  function chip(cost: number | ((scale: number) => number), queued = true, governor?: ResolutionGovernor) {
    let now = 0, free = 0, lost = false; const deleted: unknown[] = [];
    const gl = {
      SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, isContextLost: () => lost, flush() {},
      fenceSync: () => { free = Math.max(free, now) + (typeof cost === 'number' ? cost : cost(governor?.scale ?? 1)); return { done: free }; },
      getSyncParameter: (fence: { done: number }) => fence.done <= now ? 3 : 0, deleteSync: (fence: unknown) => deleted.push(fence),
    };
    const queue = new FrameQueue(gl as unknown as ConstructorParameters<typeof FrameQueue>[0]);
    const run = (seconds: number) => {
      let frames = 0, behind = 0, last = now; const end = now + seconds * 1000;
      while (now < end) {
        now += 1000 / 60;
        if (queued && queue.full(now)) continue;
        queue.sent(now); frames++; behind = Math.max(behind, free - now); governor?.record(now - last); last = now;
      }
      return { fps: frames / seconds, behind };
    };
    return { run, deleted, lose: () => { lost = true; }, stall: () => { free = Infinity; } };
  }
  it('passes nothing up while the chip keeps pace', () => {
    const quick = chip(14).run(10); expect(quick.fps).toBeCloseTo(60, 0); expect(quick.behind).toBeCloseTo(14);
  });
  it('keeps a slow chip busy without letting frames pile up', () => {
    expect(chip(40, false).run(10).behind).toBeGreaterThan(10_000);
    const slow = chip(40).run(10);
    expect(slow.behind).toBeLessThanOrEqual(80); expect(slow.fps).toBeGreaterThan(24.5);
  });
  it('lets the resolution governor see a slow chip for what it is', () => {
    const blind = new ResolutionGovernor(); chip(pixels(14, 24), false, blind).run(20); expect(blind.scale).toBe(1);
    const sees = new ResolutionGovernor(); chip(pixels(6, 24), true, sees).run(20); expect(sees.scale).toBeLessThan(.8);
  });
  it('gives up on frames that never finish, and on a lost context', () => {
    // An iPhone on Cattail Coverts, December 2026: two frames a second, and
    // cover that grew a patch a frame hardly there. Two seconds is the most lost.
    const stuck = chip(5); stuck.stall(); stuck.run(3); expect(stuck.run(10).fps).toBeGreaterThanOrEqual(59);
    const lost = chip(5); lost.stall(); lost.run(.1); lost.lose(); expect(lost.run(1).fps).toBeGreaterThanOrEqual(59);
  });
});

describe('whose queue to keep', () => {
  const webkit = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  it('leaves Safari, and every browser on an iPhone, to its own', () => {
    for (const agent of [`${webkit} Version/18.5 Mobile/15E148 Safari/604.1`, `${webkit} Mobile/15E148`, `${webkit} CriOS/143.0 Mobile/15E148 Safari/604.1`,
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15']) expect(keepsItsOwnQueue(agent)).toBe(true);
  });
  it('keeps one for Chrome, Edge and Firefox', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    for (const agent of [chrome, `${chrome} Edg/143.0.0.0`, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0', '']) expect(keepsItsOwnQueue(agent)).toBe(false);
  });
});

describe('frame cap', () => {
  const drawn = (hz: number, jitter = 0) => {
    const cap = new FrameCap(); let now = 0, count = 0;
    for (let i = 0; i < hz * 10; i++) { now += 1000 / hz + (i % 2 ? jitter : -jitter); if (!cap.skip(now) && i >= hz * 2) count++; }
    return count / 8;
  };
  it('draws every refresh up to a hundred hertz, and half of a faster screen', () => {
    expect(drawn(60)).toBe(60); expect(drawn(60, 3)).toBe(60); expect(drawn(90)).toBe(90);
    expect(drawn(120)).toBeCloseTo(60, 0); expect(drawn(120, 1)).toBeCloseTo(60, 0);
  });
  it('draws a steady thirty when told to, on any screen, and every frame of a browser that gives no more', () => {
    for (const [hz, jitter] of [[60, 0], [60, 3], [120, 0], [120, 1], [30, 0], [30, 2]]) {
      const cap = new FrameCap(); let now = 0, count = 0;
      for (let i = 0; i < hz * 10; i++) { now += 1000 / hz + (i % 2 ? jitter : -jitter); if (!cap.skip(now, true) && i >= hz * 2) count++; }
      expect(Math.abs(count / 8 - 30)).toBeLessThan(1);
    }
  });
  it('passes nothing up once a fast screen is already running late', () => {
    const cap = new FrameCap(); let now = 0, skipped = 0;
    for (let i = 0; i < 400; i++) { now += 20; if (cap.skip(now)) skipped++; }
    expect(skipped).toBe(0);
  });
});
