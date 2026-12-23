import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { getArea } from '../src/game/areas';
import { addDogToKennel, emptyCareer, saveCareer, type StorageLike } from '../src/game/career';
import { getBreed } from '../src/game/breeds';
import { birdsScentingDog, type Bird } from '../src/game/birds';
import { castAimPoint, Dog, scentRange } from '../src/game/dog';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { HuntSimulation } from '../src/game/huntSimulation';
import { mulberry32 } from '../src/game/math';
import { defaultQuickConfig, saveQuickConfig } from '../src/game/quick';
import { createHunt } from '../src/game/state';
import {
  advanceWindFront,
  formatWindClock,
  normalizeAngle,
  rollWindFront,
  shortestAngleDelta,
  WIND_FRONT_CHANCE,
  WIND_FRONT_DURATION_MS,
  WIND_FRONT_MAX_TURNS_AT_MS,
  WIND_FRONT_MIN_TURNS_AT_MS,
  windFrontHudView,
  windFrontStatus,
  windFrontStrengthChangeDue,
  windMapText,
  windTowardCardinal,
  type WindFront,
} from '../src/game/windFront';
import { windMults, type WindStrength } from '../src/game/wind';
import { windArrowDeg } from '../src/three/fieldHudModel';
import { fieldCompassHeading } from '../src/three/dogLocator';
import { HuntHudSystem } from '../src/three/subsystems/huntHud';
import type { Ctx } from '../src/three/engine';

afterEach(() => { vi.unstubAllGlobals(); });

function memoryStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => { data[key] = value; },
    removeItem: (key) => { delete data[key]; },
  };
}

function bird(id: number, over: Partial<Bird> = {}): Bird {
  return {
    id, coveyId: id, speciesId: 'bobwhite', pos: { x: 600, y: 350 }, state: 'hidden',
    runs: false, runEnergy: 2500, restingMs: 0, nerveMs: 10_000, ...over,
  };
}

function fixtureFront(over: Partial<WindFront> = {}): WindFront {
  return {
    fromAngle: 0, toAngle: Math.PI / 2, fromStrength: 'calm', toStrength: 'breezy',
    turnsAtMs: 1000, durationMs: 2000, elapsedMs: 0, ...over,
  };
}

const ANGLES = [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, Math.PI, 3 * Math.PI / 2, 7 * Math.PI / 4, Math.PI * 2];

describe('passing wind front: deterministic forecast and schedule', () => {
  it('rolls a reproducible minority of days on an independent stream', () => {
    let fronts = 0;
    for (let seed = 0; seed < 500; seed++) {
      const front = rollWindFront(seed, 1.25, 'breezy');
      const replay = rollWindFront(seed, 1.25, 'breezy');
      expect(replay).toEqual(front);
      if (!front) continue;
      fronts++;
      expect(front.fromAngle).toBeCloseTo(1.25);
      expect(front.toAngle).toBeGreaterThanOrEqual(0);
      expect(front.toAngle).toBeLessThan(Math.PI * 2);
      expect(front.durationMs).toBe(WIND_FRONT_DURATION_MS);
      expect(front.elapsedMs).toBe(0);
      expect(front.turnsAtMs % 1000).toBe(0);
      expect(front.turnsAtMs).toBeGreaterThanOrEqual(WIND_FRONT_MIN_TURNS_AT_MS);
      expect(front.turnsAtMs).toBeLessThanOrEqual(WIND_FRONT_MAX_TURNS_AT_MS);
      const delta = Math.abs(shortestAngleDelta(front.fromAngle, front.toAngle)) * 180 / Math.PI;
      expect(delta).toBeGreaterThanOrEqual(75 - 1e-6);
      expect(delta).toBeLessThanOrEqual(135 + 1e-6);
      expect(windTowardCardinal(front.fromAngle)).not.toBe(windTowardCardinal(front.toAngle));
    }
    expect(fronts / 500).toBeGreaterThan(0.2);
    expect(fronts / 500).toBeLessThan(0.5);
    expect(fronts / 500).toBeCloseTo(WIND_FRONT_CHANCE, 1);
    expect(rollWindFront(1, 0, 'calm')).toMatchObject({ turnsAtMs: 182_000 });
    expect(rollWindFront(2, 0, 'calm')).toBeNull();
    expect(rollWindFront(1, 1.25, 'breezy')).toMatchObject({ fromAngle: 1.25, fromStrength: 'breezy' });
  });

  it('steps strength up once and never skips a calm to strong jump', () => {
    const from = (strength: WindStrength) => rollWindFront(1, 0, strength)!.toStrength;
    expect(from('calm')).toBe('breezy');
    expect(from('breezy')).toBe('strong');
    expect(from('strong')).toBe('strong');
  });

  it('keeps the existing compass and arrow conversion for every direction', () => {
    for (const angle of ANGLES) {
      expect(windTowardCardinal(angle)).toBe(fieldCompassHeading(-angle - Math.PI / 2).cardinal);
    }
    expect(windTowardCardinal(0)).toBe('E');
    expect(windTowardCardinal(Math.PI / 2)).toBe('S');
    expect(windTowardCardinal(Math.PI)).toBe('W');
    expect(windTowardCardinal(3 * Math.PI / 2)).toBe('N');
    expect(windArrowDeg(0, 0)).toBeCloseTo(90);
    expect(windArrowDeg(Math.PI / 2, 0)).toBeCloseTo(180);
  });

  it('has exact waiting, turning and settled boundaries with eased direction', () => {
    const front = fixtureFront({ fromAngle: 0, toAngle: Math.PI / 2, turnsAtMs: 1000, durationMs: 2000 });
    expect(windFrontStatus(front, 0)).toEqual({ phase: 'waiting', remainingMs: 1000, angle: 0, strength: 'calm' });
    expect(windFrontStatus(front, 999)).toEqual({ phase: 'waiting', remainingMs: 1, angle: 0, strength: 'calm' });
    expect(windFrontStatus(front, 1000)).toEqual({ phase: 'turning', remainingMs: 2000, angle: 0, strength: 'breezy' });
    const middle = windFrontStatus(front, 2000);
    expect(middle.phase).toBe('turning');
    expect(middle.remainingMs).toBe(1000);
    expect(middle.angle).toBeCloseTo(Math.PI / 4);
    expect(middle.strength).toBe('breezy');
    expect(windFrontStatus(front, 3000)).toEqual({ phase: 'settled', remainingMs: 0, angle: Math.PI / 2, strength: 'breezy' });
    expect(windFrontStatus(front, 5000)).toEqual({ phase: 'settled', remainingMs: 0, angle: Math.PI / 2, strength: 'breezy' });
    expect(windFrontStrengthChangeDue(front, 0)).toBe(false);
    expect(windFrontStrengthChangeDue(front, 999)).toBe(false);
    expect(windFrontStrengthChangeDue(front, 1000)).toBe(true);
    front.elapsedMs = 1000;
    expect(windFrontStrengthChangeDue(front, 500)).toBe(false);
    expect(windFrontStrengthChangeDue(fixtureFront({ fromStrength: 'breezy', toStrength: 'breezy' }), 1000)).toBe(false);
    expect(formatWindClock(0)).toBe('0:00');
    expect(formatWindClock(1)).toBe('0:01');
    expect(formatWindClock(250_000)).toBe('4:10');
    expect(formatWindClock(-100)).toBe('0:00');
    const wrap = fixtureFront({ fromAngle: 6.2, toAngle: 0.2, turnsAtMs: 0, durationMs: 1000 });
    const delta = shortestAngleDelta(wrap.fromAngle, wrap.toAngle);
    expect(windFrontStatus(wrap, 500).angle).toBeCloseTo(normalizeAngle(6.2 + delta * .5));
    expect(windFrontStatus(wrap, 1000).angle).toBeCloseTo(0.2);
  });

  it('keeps repeated hunts and replays independent from one another', () => {
    const a = createThreeHuntSetup('?play=quick&seed=1', mulberry32(1), null);
    const b = createThreeHuntSetup('?play=quick&seed=1', mulberry32(9), null);
    expect(b.hunt.windFront).toEqual(a.hunt.windFront);
    expect(b.hunt.windFront).not.toBe(a.hunt.windFront);
    a.hunt.windFront!.elapsedMs = 1234;
    a.hunt.wind = 1;
    advanceWindFront(a.hunt, 100);
    expect(a.hunt.windFront!.elapsedMs).toBe(1334);
    expect(b.hunt.windFront!.elapsedMs).toBe(0);
    expect(b.hunt.wind).toBeCloseTo(a.hunt.windFront!.fromAngle);
    const c = createThreeHuntSetup('?play=quick&seed=1', mulberry32(3), null);
    expect(c.hunt.windFront).toMatchObject({ turnsAtMs: 182_000, elapsedMs: 0 });
  });
});

describe('passing wind front: canonical state and active clock', () => {
  it('advances only with active ticks; pauses and ended hunts do nothing', () => {
    const hunt = createHunt(getArea('quail-fields'), mulberry32(5), { wind: 'calm', condition: 'mild' });
    hunt.wind = 0;
    hunt.windStrength = 'calm';
    hunt.windFront = fixtureFront();
    hunt.birds = [bird(1), bird(2)];
    const dog = new Dog({ x: 300, y: 300 }, { breed: getBreed('english-setter'), level: 8 }, mulberry32(6), getArea('quail-fields').world);
    const sim = new HuntSimulation({ hunt, dogs: [dog], area: getArea('quail-fields'), rng: mulberry32(7), continuousEncounter: true });
    const hunter = { ...hunt.hunterPos };
    sim.update(0, { hunterPos: hunter });
    expect(hunt.windFront.elapsedMs).toBe(0);
    expect(hunt.windStrength).toBe('calm');
    sim.update(500, { hunterPos: hunter });
    expect(hunt.windFront.elapsedMs).toBe(500);
    expect(hunt.windStrength).toBe('calm');
    // No update call is the paused/menu case: elapsed stays where it was.
    expect(hunt.windFront.elapsedMs).toBe(500);
    sim.update(500, { hunterPos: hunter });
    expect(hunt.windFront.elapsedMs).toBe(1000);
    expect(hunt.windStrength).toBe('breezy');
    hunt.fieldSessionEnded = true;
    const snapshot = { elapsedMs: hunt.windFront.elapsedMs, wind: hunt.wind, strength: hunt.windStrength };
    sim.update(5000, { hunterPos: hunter });
    expect({ elapsedMs: hunt.windFront.elapsedMs, wind: hunt.wind, strength: hunt.windStrength }).toEqual(snapshot);
  });

  it('applies the eased direction and scales unheld hidden nerve once, never a held point', () => {
    const hunt = createHunt(getArea('quail-fields'), mulberry32(5), { wind: 'calm', condition: 'mild' });
    hunt.wind = 0;
    hunt.windStrength = 'calm';
    hunt.windFront = fixtureFront();
    const unheld = bird(1);
    const held = bird(2);
    const downed = bird(3, { state: 'downed' });
    hunt.birds = [unheld, held, downed];
    advanceWindFront(hunt, 999, new Set([2]));
    expect(hunt.windFront.elapsedMs).toBe(999);
    expect(hunt.wind).toBe(0);
    expect(hunt.windStrength).toBe('calm');
    expect([unheld.nerveMs, held.nerveMs, downed.nerveMs]).toEqual([10_000, 10_000, 10_000]);

    advanceWindFront(hunt, 1, new Set([2]));
    const ratio = windMults('breezy').nerve / windMults('calm').nerve;
    expect(hunt.windFront.elapsedMs).toBe(1000);
    expect(hunt.wind).toBe(0);
    expect(hunt.windStrength).toBe('breezy');
    expect(unheld.nerveMs).toBeCloseTo(10_000 * ratio);
    expect(held.nerveMs).toBe(10_000);
    expect(downed.nerveMs).toBe(10_000);

    advanceWindFront(hunt, 1000, new Set([2]));
    expect(hunt.windFront.elapsedMs).toBe(2000);
    expect(hunt.wind).toBeCloseTo(Math.PI / 4);
    expect(unheld.nerveMs).toBeCloseTo(10_000 * ratio);
    advanceWindFront(hunt, 1000, new Set([2]));
    expect(hunt.windFront.elapsedMs).toBe(3000);
    expect(hunt.wind).toBeCloseTo(Math.PI / 2);
    advanceWindFront(hunt, 1000, new Set([2]));
    expect(unheld.nerveMs).toBeCloseTo(10_000 * ratio);
  });

  it('leaves a steady-strength turn direction-only and keeps unpointed bird nerve safe', () => {
    const hunt = createHunt(getArea('quail-fields'), mulberry32(5), { wind: 'strong', condition: 'mild' });
    hunt.wind = 0;
    hunt.windStrength = 'strong';
    hunt.windFront = fixtureFront({ fromStrength: 'strong', toStrength: 'strong', turnsAtMs: 500, durationMs: 1000 });
    const hidden = bird(1);
    hunt.birds = [hidden];
    advanceWindFront(hunt, 500);
    expect(hunt.windStrength).toBe('strong');
    expect(hidden.nerveMs).toBe(10_000);
    expect(hunt.wind).toBe(0);
    advanceWindFront(hunt, 500);
    expect(hunt.wind).toBeCloseTo(Math.PI / 4);
  });

  it('changes the real scent cone, cast edge and bird-scent flush direction', () => {
    const before = 0, after = Math.PI;
    expect(scentRange(before, 60, 0)).toBeLessThan(20); // bird east is downwind: dog smells poorly
    expect(scentRange(after, 60, 0)).toBeGreaterThan(60); // after the turn it is upwind
    const patch = { x: 0, y: 0, w: 30, h: 20 };
    expect(castAimPoint(patch, before, 1).x).toBeGreaterThan(15);
    expect(castAimPoint(patch, after, 1).x).toBeLessThan(15);
    const dog = { x: 100, y: 100 };
    const downwindBird = bird(1, { pos: { x: 125, y: 100 } });
    expect(birdsScentingDog([downwindBird], dog, before, 30)).toEqual([downwindBird]);
    expect(birdsScentingDog([downwindBird], dog, after, 30)).toEqual([]);
  });

  it('matches a no-front twin while keeping a held point free of a front penalty', () => {
    const make = (withFront: boolean) => {
      const hunt = createHunt(getArea('quail-fields'), mulberry32(11), { wind: 'calm', condition: 'mild' });
      hunt.wind = 0;
      hunt.windStrength = 'calm';
      if (withFront) hunt.windFront = fixtureFront({ turnsAtMs: 500, durationMs: 1000 });
      const held = bird(2, { pos: { x: 400, y: 300 } });
      const unheld = bird(1, { pos: { x: 700, y: 300 } });
      hunt.birds = [unheld, held];
      hunt.hunterPos = { x: 300, y: 300 };
      const dog = new Dog({ x: 412, y: 300 }, { breed: getBreed('english-setter'), level: 8 }, mulberry32(12), getArea('quail-fields').world);
      dog.state = 'pointing'; dog.gait = 'still'; dog.pointedBirdId = held.id;
      const sim = new HuntSimulation({ hunt, dogs: [dog], area: getArea('quail-fields'), rng: () => .999, continuousEncounter: true });
      return { hunt, sim };
    };
    const steady = make(false), front = make(true);
    steady.sim.update(500, { hunterPos: steady.hunt.hunterPos });
    front.sim.update(500, { hunterPos: front.hunt.hunterPos });
    expect(front.hunt.windStrength).toBe('breezy');
    expect(steady.hunt.windStrength).toBe('calm');
    const ratio = windMults('breezy').nerve / windMults('calm').nerve;
    expect(front.hunt.birds[0].nerveMs).toBeCloseTo(steady.hunt.birds[0].nerveMs * ratio);
    expect(front.hunt.birds[1].nerveMs).toBeCloseTo(steady.hunt.birds[1].nerveMs);

    // Run identical ticks again: the front must not scale the unheld bird twice.
    steady.sim.update(500, { hunterPos: steady.hunt.hunterPos });
    front.sim.update(500, { hunterPos: front.hunt.hunterPos });
    expect(front.hunt.birds[0].nerveMs).toBeCloseTo(steady.hunt.birds[0].nerveMs * ratio);
    expect(front.hunt.birds[0].nerveMs).not.toBeCloseTo(steady.hunt.birds[0].nerveMs * ratio * ratio);
    expect(front.hunt.birds[1].nerveMs).toBeCloseTo(steady.hunt.birds[1].nerveMs);
  });
});

describe('passing wind front: mode eligibility and no-front parity', () => {
  it('rolls only for ordinary Quick Any-wind and Career, never explicit wind or excluded modes', () => {
    const quickRandom = createThreeHuntSetup('?play=quick&seed=1', mulberry32(1), null);
    const quickFront = quickRandom.hunt.windFront!;
    expect(quickFront).toBeDefined();
    expect(quickFront.turnsAtMs).toBe(182_000);
    expect(quickFront.fromAngle).toBeCloseTo(quickRandom.hunt.wind);
    expect(quickFront.fromStrength).toBe(quickRandom.hunt.windStrength);
    expect(quickFront.fromStrength).toBe('breezy');
    expect(quickFront.toStrength).toBe('strong');
    expect(windTowardCardinal(quickFront.toAngle)).toBe('NW');
    expect(windFrontHudView(quickFront, 0, quickRandom.hunt.windStrength)).toEqual({
      text: 'BREEZY · NW 3:02',
      title: 'Wind toward E · breezy; turns NW and rising to strong in 3:02',
    });
    expect(windMapText(quickRandom.hunt)).toBe('Wind toward E · breezy · turns NW, strong in 3:02');

    for (const wind of ['calm', 'breezy', 'strong'] as const) {
      const storage = memoryStorage();
      saveQuickConfig({ ...defaultQuickConfig(), wind }, storage);
      const steady = createThreeHuntSetup('?play=quick&seed=1', mulberry32(1), storage);
      expect(steady.hunt.windStrength).toBe(wind);
      expect(steady.hunt.windFront).toBeUndefined();
    }

    const training = createThreeHuntSetup('?play=quick&training=planted-birds&trainingDifficulty=foundation&trainingCover=light&wind=calm&seed=1', mulberry32(1), null);
    expect(training.hunt.windFront).toBeUndefined();
    const card = createThreeHuntSetup('?play=quick&card=home-place', mulberry32(1), null);
    expect(card.hunt.windFront).toBeUndefined();
    const practice = createThreeHuntSetup('?play=quick&method=goshawk&practice=slip&seed=1', mulberry32(1), null);
    expect(practice.hunt.windFront).toBeUndefined();
    const goshawk = createThreeHuntSetup('?play=quick&method=goshawk&seed=1', mulberry32(1), null);
    expect(goshawk.hunt.windFront).toBeUndefined();
    const standalone = createThreeHuntSetup('?area=quail-fields&seed=1', mulberry32(1), null);
    expect(standalone.hunt.windFront).toBeUndefined();
    const capturedQuick = createThreeHuntSetup('?play=quick&seed=1&capture=1', mulberry32(1), null);
    expect(capturedQuick.hunt.windFront).toBeUndefined();

    const storage = memoryStorage();
    const added = addDogToKennel(emptyCareer(), 'Millie', 'gsp');
    saveCareer({ ...added.career, homeRegionId: 'southern-plains', date: { season: 2, week: 9 } }, storage);
    const career = createThreeHuntSetup('?play=career&area=quail-fields&seed=1', mulberry32(2), storage);
    expect(career.hunt.windFront).toBeDefined();
    const careerNoFront = createThreeHuntSetup('?play=career&area=quail-fields&seed=2', mulberry32(2), storage);
    expect(careerNoFront.hunt.windFront).toBeUndefined();
    const capturedCareer = createThreeHuntSetup('?play=career&area=quail-fields&seed=1&capture=1', mulberry32(2), storage);
    expect(capturedCareer.hunt.windFront).toBeUndefined();
  });

  it('keeps steady hunts exactly as they were when no front is present', () => {
    const hunt = createHunt(getArea('quail-fields'), mulberry32(5), { wind: 'calm', condition: 'mild' });
    hunt.wind = 1.25; hunt.windStrength = 'calm';
    const birds = hunt.birds.map(b => ({ ...b }));
    hunt.birds = birds;
    const before = birds.map(b => b.nerveMs);
    advanceWindFront(hunt, 5000);
    expect(hunt.wind).toBe(1.25);
    expect(hunt.windStrength).toBe('calm');
    expect(hunt.windFront).toBeUndefined();
    expect(birds.map(b => b.nerveMs)).toEqual(before);
  });
});

describe('passing wind front: existing HUD wind indicator and survey copy', () => {
  it('formats an honest forecast and reuses the normal strength text once settled', () => {
    const front = fixtureFront({
      fromAngle: 0, toAngle: Math.PI / 2, fromStrength: 'breezy', toStrength: 'strong',
      turnsAtMs: 250_000, durationMs: 45_000, elapsedMs: 0,
    });
    expect(windFrontHudView(undefined, 0, 'breezy')).toBeNull();
    expect(windFrontHudView(front, 0, 'breezy')).toEqual({
      text: 'BREEZY · S 4:10',
      title: 'Wind toward E · breezy; turns S and rising to strong in 4:10',
    });
    expect(windFrontHudView(front, 249_001, 'breezy')).toEqual({
      text: 'BREEZY · S 0:01',
      title: 'Wind toward E · breezy; turns S and rising to strong in 0:01',
    });
    expect(windFrontHudView(front, 250_000, 'strong')).toEqual({ text: 'TURNING S', title: 'Wind turning toward S · strong' });
    expect(windFrontHudView(front, 294_999, 'strong')).toEqual({ text: 'TURNING S', title: 'Wind turning toward S · strong' });
    expect(windFrontHudView(front, 295_000, 'strong')).toBeNull();
    expect(windMapText({ wind: 0, windStrength: 'breezy', windFront: front })).toBe('Wind toward E · breezy · turns S, strong in 4:10');
    expect(windMapText({ wind: Math.PI / 4, windStrength: 'strong', windFront: { ...front, elapsedMs: 260_000 } })).toBe('Wind turning toward S · strong');
    expect(windMapText({ wind: Math.PI / 2, windStrength: 'strong', windFront: { ...front, elapsedMs: 295_000 } })).toBe('Wind toward S · strong');
    expect(windMapText({ wind: 0, windStrength: 'breezy' })).toBe('Wind toward E · breezy');
  });

  it('updates the existing HUD wind text and title from the canonical state', () => {
    vi.stubGlobal('document', { getElementById: () => null, body: { classList: { contains: () => false } } });
    const state = createHunt(getArea('quail-fields'), () => .5);
    state.wind = 0;
    state.windStrength = 'breezy';
    state.windFront = fixtureFront({ fromStrength: 'breezy', toStrength: 'strong', turnsAtMs: 250_000, durationMs: 45_000 });
    const dog = { state: 'quartering', pos: { x: 10, y: 0 }, scentStage: 'none', heading: 0, carryingBirdId: null, searchAreaChecked: false, waitingForHandler: false, raptorDuty: null } as unknown as Dog;
    const birds = { isRiseActive: () => false, latestMark: () => null };
    const gun = { shellsRemaining: () => 3, shellCapacity: () => 3, isReloading: () => false, mountProgress: () => 0 };
    const hunt = {
      areaId: 'quail-fields', doubles: 0, training: null, falconry: null,
      dropPoint: () => ({ name: 'South Gate' }), dogCount: () => 1, dog: () => dog,
      huntState: () => state, simToWorld: (x: number, y: number, out: { x: number; z: number }) => Object.assign(out, { x, z: y }),
      truckWorld: (out: { x: number; z: number }) => Object.assign(out, { x: 1, z: 0 }), trackingGearTier: () => 3,
      riseLabel: () => 'BOBWHITE COVEY RISE',
    };
    const ctx = { camera: new THREE.PerspectiveCamera(), paused: false, get: (id: string) => ({ hunt3d: hunt, gun, birds })[id] } as unknown as Ctx;
    const el = () => ({ textContent: '', hidden: false, disabled: false, dataset: {} as Record<string, string>, style: { transform: '' }, classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }, setAttribute: vi.fn() });
    const nodes = Object.fromEntries(['panel', 'tally', 'phase', 'beacon', 'locator', 'dogDirection', 'dogStatus', 'dogDistance', 'guidance', 'endButton', 'dogCallout'].map(key => [key, el()]));
    nodes.endButton.disabled = true; nodes.dogCallout.hidden = true;
    const windStrength = el(), windParent = { title: '' }, windDirection = { style: { transform: '' }, parentElement: windParent };
    const hud = new HuntHudSystem();
    Object.assign(hud, { hunt, gun, birds, player: { isRunning: () => false }, ...nodes,
      windStrength, windDirection, windElement: windParent });
    hud.update(ctx, .2);
    expect(windStrength.textContent).toBe('BREEZY · S 4:10');
    expect(windParent.title).toContain('turns S and rising to strong');
    state.windFront.elapsedMs = 250_000;
    state.windStrength = 'strong';
    hud.update(ctx, .2);
    expect(windStrength.textContent).toBe('TURNING S');
    expect(windParent.title).toBe('Wind turning toward S · strong');
    state.windFront.elapsedMs = 295_000;
    state.wind = Math.PI / 2;
    hud.update(ctx, .2);
    expect(windStrength.textContent).toBe('STRONG');
    expect(windParent.title).toBe('Direction the wind is blowing');
  });
});
