import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/three/engine';
import { Dog, WHISTLE_RANGE, type DogState } from '../src/game/dog';
import { getArea } from '../src/game/areas';
import { getBreed } from '../src/game/breeds';
import { LandscapeModel } from '../src/game/landscape';
import { mulberry32 } from '../src/game/math';
import { parseDropPointId, resolveThreeHuntArea } from '../src/game/gameplayMode';
import { Hunt3DSystem } from '../src/three/subsystems/hunt3d';
import {
  DOG_CALLOUT_MS,
  UNMARKED_FALL_NOTICE,
  UNMARKED_FALL_PROMPT,
  deadBirdCommandAvailable,
  type DogFeedbackEvent,
  type DogFeedbackMeta,
} from '../src/three/dogFeedback';

vi.mock('../src/audio', () => ({ playWhistle: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DT = 1000 / 30;

function fixture(extra = '') {
  const search = `?breed=gsp&area=pheasant-coverts&drop=west-track&seed=1184004868${extra}`;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('location', { search });
  const area = resolveThreeHuntArea(search);
  const landscape = new LandscapeModel(area, parseDropPointId(search));
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, .05, 2000);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, landscape.heightAtWorld(0, 40) + 1.7, 40);
  camera.rotation.y = Math.PI;
  let rise = false;
  const queue: ('whoa' | 'release' | 'cast' | 'dead')[] = [];
  const player = {
    isRunning: () => false,
    consumeRecall: () => false,
    consumeCommands: () => queue.splice(0),
    setHuntHeading: (_ctx: Ctx, heading: number) => {
      camera.rotation.y = -heading - Math.PI / 2;
      camera.updateMatrixWorld(true);
    },
  };
  const birds = { isRiseActive: () => rise };
  const terrain = { heightAt: (x: number, z: number) => landscape.heightAtWorld(x, z) };
  const systems = new Map<string, unknown>([['player', player], ['birds', birds], ['terrain', terrain]]);
  const events = new EventTarget();
  const ctx = {
    camera, events, time: 0, paused: false,
    get: (id: string) => {
      if (!systems.has(id)) throw new Error(`subsystem not registered: ${id}`);
      return systems.get(id);
    },
  } as unknown as Ctx;
  const hunt = new Hunt3DSystem(landscape);
  hunt.init(ctx);
  hunt.fixedUpdate(ctx, DT);
  const state = hunt.huntState();
  const template = { ...state.birds[0] };
  state.birds = [];
  const said: { text: string; meta?: DogFeedbackMeta }[] = [];
  const capture = (event: Event) => {
    const e = event as DogFeedbackEvent;
    said.push({ text: e.detail, meta: e.dogFeedback });
  };
  events.addEventListener('dog-feedback', capture);
  events.addEventListener('hunt-milestone', capture);
  const base = { ...state.hunterPos };
  const setHunter = (sim: { x: number; y: number }) => {
    const world = hunt.simToWorld(sim.x, sim.y, { x: 0, z: 0 });
    camera.position.x = world.x;
    camera.position.z = world.z;
    camera.position.y = terrain.heightAt(world.x, world.z) + 1.7;
    camera.updateMatrixWorld(true);
    state.hunterPos = { ...sim };
  };
  const tick = (count = 1, dt = DT) => {
    for (let i = 0; i < count; i++) {
      ctx.time += dt / 1000;
      hunt.fixedUpdate(ctx, dt);
    }
  };
  const clearSaid = () => { said.length = 0; };
  const queueCommand = (kind: 'whoa' | 'release' | 'cast' | 'dead') => { queue.push(kind); };
  const addBird = (id: number, pos: { x: number; y: number }, birdState: 'hidden' | 'downed' | 'escaped' | 'retrieved', extra: Record<string, unknown> = {}) => {
    const bird = {
      ...template, id, pos: { ...pos }, state: birdState, runs: false, nerveMs: 1e9,
      fallPending: false, marked: false, lost: false, wounded: false, ...extra,
    };
    state.birds.push(bird);
    return bird;
  };
  const unmarkedEvents = () => said.filter(entry => entry.meta?.kind === 'unmarked-fall');
  const readyPrompts = () => unmarkedEvents().filter(entry => entry.meta?.kind === 'unmarked-fall' && entry.meta.stage === 'ready');
  const notices = () => unmarkedEvents().filter(entry => entry.meta?.kind === 'unmarked-fall' && entry.meta.stage === 'notice');
  return {
    hunt, ctx, camera, events, state, template, said, base, landscape,
    setHunter, tick, clearSaid, queueCommand, addBird, unmarkedEvents, readyPrompts, notices,
    setRise: (value: boolean) => { rise = value; },
  };
}

function recordUnmarkedFall(
  f: ReturnType<typeof fixture>,
  id: number,
  fall: { x: number; y: number },
  dog: { x: number; y: number },
  dogState: DogState = 'quartering',
) {
  const simDog = f.hunt.dog();
  simDog.pos = { ...dog };
  simDog.state = dogState;
  if (dogState !== 'pointing') simDog.pointedBirdId = null;
  const bird = f.addBird(id, fall, 'downed', { fallPending: true });
  const world = f.hunt.simToWorld(fall.x, fall.y, { x: 0, z: 0 });
  expect(f.hunt.recordFallWorld(id, world.x, world.z)).toBe(true);
  expect(bird.marked).toBe(false);
  return bird;
}

function pointDifferentBird(f: ReturnType<typeof fixture>) {
  const dog = f.hunt.dog();
  const dogPos = { x: f.base.x + 40, y: f.base.y };
  const hidden = f.addBird(501, { x: dogPos.x + 2, y: dogPos.y }, 'hidden');
  dog.pos = { ...dogPos };
  dog.state = 'pointing';
  dog.pointedBirdId = hidden.id;
  return { dogPos, hidden };
}

describe('unmarked fall live feedback', () => {
  it('matches the real Dead bird acceptance contract across states, range and gear', () => {
    const area = getArea('quail-fields');
    const states: DogState[] = ['marking', 'quartering', 'tracking', 'pointing', 'honoring', 'retrieving', 'recalled', 'heel', 'breaking', 'whoa', 'seeking'];
    for (const state of states) {
      for (const distance of [0, WHISTLE_RANGE, WHISTLE_RANGE + 1]) {
        for (const tier of [0, 3]) {
          const dog = new Dog({ x: 0, y: 0 }, { breed: getBreed('gsp'), level: 5 }, mulberry32(4), area.world);
          dog.state = state;
          dog.raptorDuty = null;
          const hunter = { x: distance, y: 0 };
          const available = deadBirdCommandAvailable(dog, hunter, tier);
          const response = dog.command({ kind: 'dead', target: { x: 0, y: 0 } }, [], hunter, tier >= 3 ? Infinity : WHISTLE_RANGE);
          expect(available, `${state} ${distance} ${tier}`).toBe(response === 'hunting-dead');
        }
      }
    }
    const raptor = new Dog({ x: 0, y: 0 }, { breed: getBreed('gsp'), level: 5 }, mulberry32(4), area.world);
    raptor.state = 'quartering'; raptor.raptorDuty = 'guarding';
    expect(deadBirdCommandAvailable(raptor, { x: 0, y: 0 }, 0)).toBe(false);
    expect(raptor.command({ kind: 'dead', target: { x: 0, y: 0 } }, [], { x: 0, y: 0 })).toBe('busy');
  });

  it('gives a neutral notice while pointing a different bird, then one actionable prompt when the dog can act', () => {
    const f = fixture();
    f.setHunter(f.base);
    const { hidden } = pointDifferentBird(f);
    f.clearSaid();
    recordUnmarkedFall(f, 601, { x: f.base.x + 120, y: f.base.y }, f.hunt.dog().pos, 'pointing');
    expect(f.notices().map(entry => entry.text)).toEqual([UNMARKED_FALL_NOTICE]);
    expect(f.readyPrompts()).toHaveLength(0);
    expect(f.said[0].text).not.toContain('V');
    expect(f.said[0].text).not.toContain('Dead bird');

    // Still pointing: even after the notice dwell and a long wait, no blind prompt.
    f.tick(Math.ceil(DOG_CALLOUT_MS / DT) + 20);
    expect(f.readyPrompts()).toHaveLength(0);
    expect(f.notices()).toHaveLength(1);

    // The point clears; the command is now really accepted by the dog.
    hidden.state = 'escaped';
    f.tick(1);
    expect(f.readyPrompts().map(entry => entry.text)).toEqual([UNMARKED_FALL_PROMPT]);
    expect(f.readyPrompts()[0].meta).toEqual({ kind: 'unmarked-fall', stage: 'ready' });
    f.tick(180);
    expect(f.readyPrompts()).toHaveLength(1);
    expect(f.notices()).toHaveLength(1);
  });

  it('keeps a busy Dead bird rejected, preserves the pending prompt, and fires it once when ready', () => {
    const f = fixture();
    f.setHunter(f.base);
    const { hidden } = pointDifferentBird(f);
    f.clearSaid();
    recordUnmarkedFall(f, 602, { x: f.base.x + 120, y: f.base.y }, f.hunt.dog().pos, 'pointing');
    f.queueCommand('dead');
    f.tick(1);
    const command = f.said.find(entry => entry.meta?.kind === 'command' && entry.meta.command === 'dead');
    expect(command?.meta).toMatchObject({ kind: 'command', command: 'dead', responses: ['busy'], states: ['pointing'] });
    expect(command?.text).toContain('is on point');
    expect(f.readyPrompts()).toHaveLength(0);

    f.tick(120);
    expect(f.readyPrompts()).toHaveLength(0);
    hidden.state = 'escaped';
    f.tick(1);
    expect(f.readyPrompts().map(entry => entry.text)).toEqual([UNMARKED_FALL_PROMPT]);
    f.tick(150);
    expect(f.readyPrompts()).toHaveLength(1);
  });

  it('cancels the pending prompt on an accepted search and on recovery or loss', () => {
    const accepted = fixture();
    accepted.setHunter(accepted.base);
    accepted.clearSaid();
    recordUnmarkedFall(accepted, 603, { x: accepted.base.x + 80, y: accepted.base.y }, { x: accepted.base.x + 10, y: accepted.base.y });
    expect(accepted.notices()).toHaveLength(1);
    accepted.queueCommand('dead');
    accepted.tick(1);
    expect(accepted.hunt.dog().state).toBe('seeking');
    const command = accepted.said.find(entry => entry.meta?.kind === 'command' && entry.meta.command === 'dead');
    expect(command?.meta).toMatchObject({ responses: ['hunting-dead'] });
    accepted.tick(150);
    expect(accepted.readyPrompts()).toHaveLength(0);

    for (const outcome of ['marked', 'retrieved', 'lost'] as const) {
      const f = fixture();
      f.setHunter(f.base);
      f.clearSaid();
      const bird = recordUnmarkedFall(f, 604, { x: f.base.x + 80, y: f.base.y }, { x: f.base.x + 10, y: f.base.y });
      expect(f.notices()).toHaveLength(1);
      if (outcome === 'marked') bird.marked = true;
      else if (outcome === 'retrieved') bird.state = 'retrieved';
      else bird.lost = true;
      f.tick(150);
      expect(f.readyPrompts(), outcome).toHaveLength(0);
    }
  });

  it('defers the actionable prompt behind a higher-priority bird callout', () => {
    const f = fixture();
    f.setHunter(f.base);
    f.clearSaid();
    recordUnmarkedFall(f, 605, { x: f.base.x + 80, y: f.base.y }, { x: f.base.x + 10, y: f.base.y }, 'whoa');
    expect(f.notices()).toHaveLength(1);
    f.tick(80);
    // A second, marked wounded fall raises its own callout just before the prompt would show.
    const dog = f.hunt.dog();
    const second = f.addBird(606, { x: dog.pos.x + 5, y: dog.pos.y }, 'downed', { fallPending: true, wounded: true });
    const world = f.hunt.simToWorld(second.pos.x, second.pos.y, { x: 0, z: 0 });
    expect(f.hunt.recordFallWorld(606, world.x, world.z)).toBe(true);
    expect(second.marked).toBe(true);
    expect(f.said.at(-1)?.text).toBe('Wounded bird down · it will run');
    second.state = 'escaped';
    f.tick(10);
    expect(f.readyPrompts()).toHaveLength(0);
    f.tick(100);
    expect(f.readyPrompts().map(entry => entry.text)).toEqual([UNMARKED_FALL_PROMPT]);
  });

  it('coalesces overlapping unmarked falls and starts a fresh episode only after all are resolved', () => {
    const f = fixture();
    f.setHunter(f.base);
    const { hidden } = pointDifferentBird(f);
    f.clearSaid();
    const first = recordUnmarkedFall(f, 607, { x: f.base.x + 120, y: f.base.y }, f.hunt.dog().pos, 'pointing');
    const second = recordUnmarkedFall(f, 608, { x: f.base.x + 150, y: f.base.y + 10 }, f.hunt.dog().pos, 'pointing');
    expect(f.notices()).toHaveLength(1);
    f.tick(120);
    hidden.state = 'escaped';
    f.tick(1);
    expect(f.readyPrompts()).toHaveLength(1);
    f.hunt.dog().state = 'whoa';
    f.tick(150);
    expect(f.readyPrompts()).toHaveLength(1);

    first.state = 'retrieved';
    f.tick(1);
    expect(f.readyPrompts()).toHaveLength(1);
    second.state = 'retrieved';
    f.tick(1);

    const third = recordUnmarkedFall(f, 609, { x: f.base.x + 90, y: f.base.y }, { x: f.base.x + 10, y: f.base.y }, 'whoa');
    expect(f.notices()).toHaveLength(2);
    f.tick(100);
    expect(f.readyPrompts()).toHaveLength(2);
    expect(third.marked).toBe(false);
  });

  it('cancels pending prompts on pause, end, and restart, and stays silent for marked falls', () => {
    const paused = fixture();
    paused.setHunter(paused.base);
    paused.clearSaid();
    recordUnmarkedFall(paused, 610, { x: paused.base.x + 80, y: paused.base.y }, { x: paused.base.x + 10, y: paused.base.y });
    expect(paused.notices()).toHaveLength(1);
    paused.events.dispatchEvent(new CustomEvent('pause', { detail: true }));
    paused.tick(150);
    expect(paused.readyPrompts()).toHaveLength(0);

    const ended = fixture();
    ended.setHunter(ended.base);
    ended.clearSaid();
    recordUnmarkedFall(ended, 611, { x: ended.base.x + 80, y: ended.base.y }, { x: ended.base.x + 10, y: ended.base.y });
    ended.hunt.endHunt();
    ended.tick(150);
    expect(ended.readyPrompts()).toHaveLength(0);

    const restarted = fixture();
    restarted.setHunter(restarted.base);
    restarted.clearSaid();
    recordUnmarkedFall(restarted, 612, { x: restarted.base.x + 80, y: restarted.base.y }, { x: restarted.base.x + 10, y: restarted.base.y });
    expect(restarted.notices()).toHaveLength(1);
    restarted.hunt.init(restarted.ctx);
    restarted.hunt.fixedUpdate(restarted.ctx, DT);
    restarted.hunt.huntState().birds = [];
    restarted.clearSaid();
    restarted.tick(150);
    expect(restarted.unmarkedEvents()).toHaveLength(0);

    const marked = fixture();
    marked.setHunter(marked.base);
    marked.clearSaid();
    const dog = marked.hunt.dog();
    dog.pos = { x: marked.base.x + 10, y: marked.base.y };
    dog.state = 'quartering';
    const bird = marked.addBird(613, { x: marked.base.x + 15, y: marked.base.y }, 'downed', { fallPending: true });
    const world = marked.hunt.simToWorld(bird.pos.x, bird.pos.y, { x: 0, z: 0 });
    expect(marked.hunt.recordFallWorld(613, world.x, world.z)).toBe(true);
    expect(bird.marked).toBe(true);
    marked.tick(150);
    expect(marked.unmarkedEvents()).toHaveLength(0);
  });

  it('waits for whistle range and rise readiness using the real availability contract', () => {
    const f = fixture('&assists=purist');
    f.setHunter(f.base);
    f.clearSaid();
    // Dog is stopped in an accepting state but far beyond the bell-kit whistle; the fall is out of its sight.
    const farDog = { x: f.base.x + WHISTLE_RANGE + 40, y: f.base.y };
    const fall = recordUnmarkedFall(f, 614, { x: f.base.x + 80, y: f.base.y }, farDog, 'whoa');
    expect(f.notices()).toHaveLength(1);
    f.tick(150);
    expect(f.readyPrompts()).toHaveLength(0);
    // Bring the dog into range and set a rise; the prompt still waits for a settled sky.
    f.hunt.dog().pos = { x: f.base.x + 10, y: f.base.y };
    f.setRise(true);
    f.tick(10);
    expect(f.readyPrompts()).toHaveLength(0);
    f.setRise(false);
    f.tick(1);
    expect(f.readyPrompts().map(entry => entry.text)).toEqual([UNMARKED_FALL_PROMPT]);
    expect(fall.marked).toBe(false);
  });
});
